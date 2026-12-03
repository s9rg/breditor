//! Opt-in document server: authenticated REST reads, room creation/archival, server-side content
//! injection converging with a real connected WebSocket replica, stale refusal and signed webhooks
//! delivered to a local receiver with retries. Version list/get/restore with pagination bounds,
//! non-leaking denials, restore-versus-edit conflicts and the append-only restore audit log.
#![cfg(feature = "server")]
// End-to-end scenarios read best as one flow per contract.
#![allow(
    clippy::too_many_lines,
    clippy::similar_names,
    clippy::type_complexity,
    clippy::case_sensitive_file_extension_comparisons
)]
use axum::{
    ServiceExt,
    body::{Body, Bytes},
    extract::Request,
    http::StatusCode,
    response::Response,
};
use breditor_collab_feasibility::{
    anchor::Affinity,
    review::{
        ReviewAccess, ReviewActorId, ReviewActorPolicy, ReviewOutcome, ReviewPrincipalId,
        ReviewThreadId,
        actions::{CreateReviewThread, ReviewAction, SetReviewThreadState},
    },
    rich_replica::{
        Command, ReviewAnchorTarget, RichReplica, SharedRichProfile,
        actions::{InsertBlocks, InsertText, RangeTextRun, ReplaceTextRange, SetHeading},
        selection::TextPoint,
    },
};
use breditor_collab_relay::{
    DocumentVersionAdmission, ReviewAdmission, Role,
    server::{
        Authentication, DocumentServer, DocumentServerClock, DocumentServerConfiguration,
        WEBHOOK_SIGNATURE_HEADER, verify_webhook_signature,
    },
};
use futures_util::{SinkExt, StreamExt, stream};
use serde_json::{Value, json};
use std::{
    convert::Infallible,
    fs,
    future::{Future, poll_fn},
    net::SocketAddr,
    path::PathBuf,
    pin::pin,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    task::Poll,
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
};
use tokio_tungstenite::tungstenite::{Message, client::IntoClientRequest};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

const ORIGIN: &str = "http://127.0.0.1:49810";
const SECRET: &str = "webhook-secret-0123456789abcdef-0123";

struct Directory(PathBuf);
impl Directory {
    fn new() -> Result<Self> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_nanos();
        let path = std::env::temp_dir().join(format!(
            "breditor-document-server-{}-{nonce}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&path)?;
        Ok(Self(path))
    }
}
impl Drop for Directory {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

struct Accounts {
    tokens: Vec<(String, String)>,
    json: String,
}
impl Accounts {
    fn new() -> Result<Self> {
        let mut tokens = Vec::new();
        let mut accounts = Vec::new();
        for principal in ["alice", "bob", "mallory", "admin"] {
            let (token, hash) = Authentication::issue_token()?;
            accounts.push(json!({"principal":principal,"tokenHash":hash}));
            tokens.push((principal.to_owned(), token));
        }
        let json = json!({"format":"breditor/relay-auth","formatVersion":1,"accounts":accounts,
            "origins":[ORIGIN]})
        .to_string();
        Ok(Self { tokens, json })
    }
    fn token(&self, principal: &str) -> &str {
        &self.tokens.iter().find(|(p, _)| p == principal).expect("test account").1
    }
}
fn api_config(webhooks: &Value) -> Value {
    json!({"format":"breditor/relay-document-api","formatVersion":1,
        "servicePrincipal":"service:documents",
        "creators":["alice"],"administrators":["admin"],
        "injection":{"enabled":true,"injectors":["alice","bob"]},
        "versions":{"restore":true},
        "limits":{"maxRooms":4,"maxRequestBytes":65536,"maxCommands":4},
        "webhooks":webhooks})
}
async fn serve(
    directory: &Directory,
    accounts: &Accounts,
    config: &Value,
) -> Result<(DocumentServer, SocketAddr)> {
    let server = DocumentServer::open(
        &directory.0,
        Authentication::from_json(&accounts.json)?,
        DocumentServerConfiguration::from_json(&config.to_string())?,
    )?;
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let address = listener.local_addr()?;
    let router = server.router();
    tokio::spawn(async move {
        let _ = axum::serve(listener, router).await;
    });
    Ok((server, address))
}

struct Client<'a> {
    address: SocketAddr,
    accounts: &'a Accounts,
}
impl Client<'_> {
    async fn raw(
        &self,
        method: &str,
        path: &str,
        principal: Option<&str>,
        extra: &str,
        body: &[u8],
    ) -> Result<(u16, Value)> {
        let (status, _, value) = self.exchange(method, path, principal, extra, body).await?;
        Ok((status, value))
    }
    /// [`Client::raw`] that also returns the response head (status line and headers).
    async fn exchange(
        &self,
        method: &str,
        path: &str,
        principal: Option<&str>,
        extra: &str,
        body: &[u8],
    ) -> Result<(u16, String, Value)> {
        let mut stream = TcpStream::connect(self.address).await?;
        let auth = principal.map_or(String::new(), |p| {
            format!(
                "authorization: Bearer {}\r\nx-breditor-principal: {p}\r\n",
                self.accounts.token(p)
            )
        });
        let head = format!(
            "{method} {path} HTTP/1.1\r\nhost: 127.0.0.1\r\nconnection: close\r\n{auth}{extra}content-type: application/json\r\ncontent-length: {}\r\n\r\n",
            body.len()
        );
        // One write, so a small request reaches the server whole and an early refusal leaves no
        // unread bytes behind (which would make the server's close a TCP reset).
        let mut request = head.into_bytes();
        request.extend_from_slice(body);
        // No write half-close: hyper treats it as the client going away and drops the response.
        let written = stream.write_all(&request).await;
        let mut response = Vec::new();
        let mut chunk = [0_u8; 8192];
        loop {
            match stream.read(&mut chunk).await {
                Ok(0) => break,
                Ok(n) => response.extend_from_slice(&chunk[..n]),
                // A server that refuses before reading a large body closes with unread bytes,
                // which resets the connection. The response it already sent is still valid.
                Err(error)
                    if error.kind() == std::io::ErrorKind::ConnectionReset
                        && response.windows(4).any(|w| w == b"\r\n\r\n") =>
                {
                    break;
                }
                Err(error) => return Err(error.into()),
            }
        }
        if response.is_empty() {
            written?;
        }
        let text = String::from_utf8_lossy(&response);
        let status = text.split_whitespace().nth(1).ok_or("status")?.parse()?;
        let (head, body) = text.split_once("\r\n\r\n").unwrap_or((&text, ""));
        Ok((status, head.to_ascii_lowercase(), serde_json::from_str(body).unwrap_or(Value::Null)))
    }
    async fn call(
        &self,
        method: &str,
        path: &str,
        principal: &str,
        body: &Value,
    ) -> Result<(u16, Value)> {
        let bytes = if body.is_null() { Vec::new() } else { serde_json::to_vec(body)? };
        self.raw(method, path, Some(principal), "", &bytes).await
    }
}

fn configuration() -> String {
    json!({"format":"breditor/shared-rich-profile","formatVersion":4,"schema":{"name":"example/document-api","version":4},"extensions":[]}).to_string()
}
fn el(kind: &str, id: &str, text: &str) -> Value {
    json!({"kind":"element","type":format!("breditor/{kind}"),"entityId":null,
        "properties":{"breditor/block-id":id},"children":[{"kind":"text","text":text,"formats":[]}]})
}
fn root() -> Value {
    let mut heading = el("heading", "title", "Draft");
    heading["properties"]["breditor/level"] = json!(1);
    json!({"kind":"element","type":"breditor/document","entityId":null,
        "properties":{"breditor/document-id":"notes"},
        "children":[heading, el("paragraph","body","Hello world")]})
}
fn profile() -> Result<SharedRichProfile> {
    Ok(SharedRichProfile::from_configuration_json_v4(&configuration())?)
}
fn document(profile: &SharedRichProfile) -> Value {
    json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/document-api","version":4},
        "schemaFingerprint":profile.schema().fingerprint().to_string(),"root":root()})
}
fn create_body(name: &str, service_access: bool) -> Result<Value> {
    Ok(
        json!({"room":name,"languageVersion":4,"configuration":serde_json::from_str::<Value>(&configuration())?,
        "document":document(&profile()?),"serviceAccess":service_access}),
    )
}
fn point(block: &str, offset: u32) -> TextPoint {
    TextPoint { block: block.into(), offset, affinity: Affinity::After }
}
fn injection(base: &Value) -> Result<Value> {
    let commands = vec![
        Command::InsertBlocks(InsertBlocks {
            parent: None,
            before: None,
            nodes: vec![el("paragraph", "summary", "Injected summary")],
        }),
        Command::ReplaceTextRange(ReplaceTextRange {
            anchor: point("title", 0),
            focus: point("title", 5),
            runs: vec![RangeTextRun { text: "Final".into(), formats: vec![] }],
        }),
        Command::SetHeading(SetHeading { block: "summary".into(), level: Some(2) }),
    ];
    Ok(json!({"baseRevision":base,"commands":serde_json::to_value(commands)?}))
}

type Socket = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<TcpStream>>;
async fn request(socket: &mut Socket, id: &str, request: Value) -> Result<Value> {
    socket
        .send(Message::Text(
            json!({"format":"breditor/relay","formatVersion":1,"id":id,"request":request})
                .to_string()
                .into(),
        ))
        .await?;
    loop {
        let reply = next(socket).await?;
        if reply["id"] == json!(id) {
            return Ok(reply);
        }
    }
}
async fn next(socket: &mut Socket) -> Result<Value> {
    loop {
        let message = tokio::time::timeout(Duration::from_secs(10), socket.next())
            .await?
            .ok_or("socket closed")??;
        if let Message::Text(text) = message {
            return Ok(serde_json::from_str(&text)?);
        }
    }
}
fn payload(reply: &Value) -> &Value {
    &reply["result"]
}
async fn connect(address: SocketAddr, room: &str, accounts: &Accounts) -> Result<(Socket, Value)> {
    let mut request = format!("ws://{address}/rooms/{room}/ws").into_client_request()?;
    request.headers_mut().insert("origin", ORIGIN.parse()?);
    let (mut socket, _) = tokio_tungstenite::connect_async(request).await?;
    let reply = self::request(
        &mut socket,
        "auth",
        json!({"kind":"authenticate","principal":"alice","token":accounts.token("alice"),"capabilities":[]}),
    )
    .await?;
    Ok((socket, reply))
}

fn rest_request(
    accounts: &Accounts,
    method: &str,
    path: &str,
    principal: Option<&str>,
    body: Body,
) -> Result<Request> {
    let mut builder = axum::http::Request::builder().method(method).uri(path);
    if let Some(principal) = principal {
        builder = builder
            .header("authorization", format!("Bearer {}", accounts.token(principal)))
            .header("x-breditor-principal", principal);
    }
    Ok(builder.body(body)?)
}

async fn router_call(
    router: &mut impl ServiceExt<Request, Response = Response, Error = Infallible>,
    request: Request,
) -> Response {
    poll_fn(|context| router.poll_ready(context)).await.expect("router ready");
    router.call(request).await.expect("router response")
}

#[tokio::test]
async fn document_write_admission_precedes_body_collection() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let server = DocumentServer::open(
        &directory.0,
        Authentication::from_json(&accounts.json)?,
        DocumentServerConfiguration::from_json(&api_config(&json!({})).to_string())?,
    )?;
    let mut router = server.router();
    for (method, path, principal) in [
        ("POST", "/documents/v1/rooms", None),
        ("POST", "/documents/v1/rooms", Some("mallory")),
        ("PUT", "/documents/v1/rooms/notes/service-access", None),
        ("POST", "/documents/v1/rooms/notes/injections", None),
        ("POST", "/documents/v1/rooms/notes/injections", Some("mallory")),
    ] {
        let body =
            Body::from_stream(stream::poll_fn::<std::result::Result<Bytes, Infallible>, _>(|_| {
                panic!("refused body must not be polled")
            }));
        let response =
            router_call(&mut router, rest_request(&accounts, method, path, principal, body)?).await;
        assert_eq!(response.status(), StatusCode::FORBIDDEN, "{method} {path}");
    }
    assert!(server.rooms().is_empty());
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_timed_out_restore_keeps_its_operation_slot_until_its_transaction_ends() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let mut config = api_config(&json!({}));
    config["limits"]["concurrentOperations"] = json!(1);
    config["limits"]["deadlineMillis"] = json!(100);
    let (server, address) = serve(&directory, &accounts, &config).await?;
    let client = Client { address, accounts: &accounts };
    assert_eq!(
        client.call("POST", "/documents/v1/rooms", "alice", &create_body("notes", true)?).await?.0,
        201
    );
    let version = publish_version(&server, "notes", "Initial").await?;
    let revision = client.call("GET", "/documents/v1/rooms/notes", "alice", &Value::Null).await?.1
        ["revision"]
        .clone();
    // Hold the room's serialized transaction so the restore cannot finish within its deadline.
    let (entered, held) = std::sync::mpsc::channel::<()>();
    let (release, released) = std::sync::mpsc::channel::<()>();
    let blocker = {
        let server = server.clone();
        tokio::spawn(async move {
            server
                .with_room("notes", move |_| {
                    let _ = entered.send(());
                    let _ = released.recv();
                    Ok(())
                })
                .await
        })
    };
    tokio::task::spawn_blocking(move || held.recv()).await??;
    let restore = format!("/documents/v1/rooms/notes/versions/{version}/restore");
    let (status, reply) =
        client.call("POST", &restore, "alice", &json!({"baseRevision":revision})).await?;
    assert_eq!((status, &reply["code"]), (503, &json!("deadline_exceeded")), "{reply}");
    // The restore task still owns the only operation slot while it waits for the room.
    let (status, reply) = client.call("GET", "/documents/v1/rooms", "alice", &Value::Null).await?;
    assert_eq!((status, &reply["code"]), (503, &json!("busy")), "{reply}");
    release.send(())?;
    blocker.await??;
    let mut status = 0;
    for _ in 0..200 {
        status = client.call("GET", "/documents/v1/rooms", "alice", &Value::Null).await?.0;
        if status == 200 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert_eq!(status, 200, "the slot is released once the restore task ends");
    // The restore ran after the caller gave up and wrote its own terminal record.
    let outcomes: Vec<Value> =
        audit_records(&directory)?.iter().map(|r| r["outcome"].clone()).collect();
    assert_eq!(outcomes, [json!("unchanged")]);
    Ok(())
}

#[tokio::test]
async fn document_body_deadline_releases_the_operation_slot() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let mut config = api_config(&json!({}));
    config["limits"]["concurrentOperations"] = json!(1);
    config["limits"]["deadlineMillis"] = json!(100);
    let server = DocumentServer::open(
        &directory.0,
        Authentication::from_json(&accounts.json)?,
        DocumentServerConfiguration::from_json(&config.to_string())?,
    )?;
    let (mut stalled_router, mut other_router) = (server.router(), server.router());
    let body = Body::from_stream(stream::pending::<std::result::Result<Bytes, Infallible>>());
    let mut stalled = pin!(router_call(
        &mut stalled_router,
        rest_request(&accounts, "POST", "/documents/v1/rooms", Some("alice"), body)?,
    ));
    poll_fn(|context| {
        assert!(stalled.as_mut().poll(context).is_pending());
        Poll::Ready(())
    })
    .await;
    let list =
        || rest_request(&accounts, "GET", "/documents/v1/rooms", Some("alice"), Body::empty());
    let response = router_call(&mut other_router, list()?).await;
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);

    let response = tokio::time::timeout(Duration::from_secs(5), stalled).await?;
    assert_eq!(response.status(), StatusCode::REQUEST_TIMEOUT);
    let body = axum::body::to_bytes(response.into_body(), 1024).await?;
    assert_eq!(serde_json::from_slice::<Value>(&body)?["code"], "request_timeout");
    assert_eq!(router_call(&mut other_router, list()?).await.status(), StatusCode::OK);
    assert!(server.rooms().is_empty());
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn api_refuses_unauthenticated_unauthorized_and_unbounded_requests() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let (server, address) = serve(&directory, &accounts, &api_config(&json!({}))).await?;
    let client = Client { address, accounts: &accounts };
    assert_eq!(client.raw("GET", "/documents/v1/rooms", None, "", b"").await?.0, 403);
    let forged = "authorization: Bearer 00\r\nx-breditor-principal: alice\r\n";
    assert_eq!(client.raw("GET", "/documents/v1/rooms", None, forged, b"").await?.0, 403);
    let origin = "origin: http://evil.test\r\n";
    assert_eq!(client.raw("GET", "/documents/v1/rooms", Some("alice"), origin, b"").await?.0, 403);
    // Only configured creators can create; the creator becomes the immutable owner.
    let (status, _) = client
        .call("POST", "/documents/v1/rooms", "mallory", &create_body("notes", false)?)
        .await?;
    assert_eq!(status, 403);
    assert_eq!(
        client
            .call("POST", "/documents/v1/rooms", "alice", &create_body("Bad/Name", false)?)
            .await?
            .0,
        400
    );
    let (status, created) =
        client.call("POST", "/documents/v1/rooms", "alice", &create_body("notes", false)?).await?;
    assert_eq!((status, created["kind"].as_str()), (201, Some("created")));
    assert_eq!(
        client.call("POST", "/documents/v1/rooms", "alice", &create_body("notes", false)?).await?.0,
        409
    );
    // Authentication grants no room role.
    assert_eq!(client.call("GET", "/documents/v1/rooms/notes", "bob", &Value::Null).await?.0, 403);
    assert_eq!(
        client.call("GET", "/documents/v1/rooms", "bob", &Value::Null).await?.1["rooms"],
        json!([])
    );
    assert_eq!(
        client.call("GET", "/documents/v1/rooms/missing", "alice", &Value::Null).await?.0,
        404
    );
    assert_eq!(
        client.call("GET", "/documents/v1/rooms/notes?format=html", "alice", &Value::Null).await?.0,
        406
    );
    server.with_room("notes", |room| room.grant("alice", "bob", Some(Role::Reader))).await?;
    let listed = client.call("GET", "/documents/v1/rooms", "bob", &Value::Null).await?.1;
    assert_eq!(listed["rooms"], json!([{"room":"notes","role":"reader"}]));
    let (status, snapshot) =
        client.call("GET", "/documents/v1/rooms/notes", "bob", &Value::Null).await?;
    assert_eq!(status, 200);
    let base = snapshot["revision"].clone();
    // A Reader cannot inject even if listed as an injector; an Editor cannot without service access.
    assert_eq!(
        client
            .call("POST", "/documents/v1/rooms/notes/injections", "bob", &injection(&base)?)
            .await?
            .0,
        403
    );
    assert_eq!(
        client
            .call("POST", "/documents/v1/rooms/notes/injections", "alice", &injection(&base)?)
            .await?
            .0,
        403
    );
    // Only the owner administers service access.
    assert_eq!(
        client
            .call("PUT", "/documents/v1/rooms/notes/service-access", "bob", &json!({"editor":true}))
            .await?
            .0,
        403
    );
    // Bounded body, command count and an explicit injectable-command allowlist.
    let huge = vec![b' '; 70_000];
    assert_eq!(
        client
            .raw("POST", "/documents/v1/rooms/notes/injections", Some("alice"), "", &huge)
            .await?
            .0,
        413
    );
    let mut many = injection(&base)?;
    let first = many["commands"][0].clone();
    many["commands"] = json!([first.clone(), first.clone(), first.clone(), first.clone(), first]);
    assert_eq!(
        client.call("POST", "/documents/v1/rooms/notes/injections", "alice", &many).await?.1["code"],
        "command_budget"
    );
    let foreign =
        json!({"baseRevision":base,"commands":[{"kind":"change_document_layout_v1","data":{}}]});
    assert_eq!(
        client.call("POST", "/documents/v1/rooms/notes/injections", "alice", &foreign).await?.1["code"],
        "command_not_injectable"
    );
    // Delivery logs are administrator-only; archival is owner-only.
    assert_eq!(
        client.call("GET", "/documents/v1/webhooks/deliveries", "alice", &Value::Null).await?.0,
        403
    );
    assert_eq!(
        client.call("GET", "/documents/v1/webhooks/deliveries", "admin", &Value::Null).await?.0,
        200
    );
    assert_eq!(
        client.call("DELETE", "/documents/v1/rooms/notes", "bob", &Value::Null).await?.0,
        403
    );
    // Nothing above appended document content: the revision is unchanged.
    assert_eq!(
        client.call("GET", "/documents/v1/rooms/notes", "alice", &Value::Null).await?.1["revision"],
        base
    );
    // The service principal can never be a login account.
    let mut colliding = api_config(&json!({}));
    colliding["servicePrincipal"] = json!("alice");
    assert!(
        DocumentServer::open(
            &directory.0,
            Authentication::from_json(&accounts.json)?,
            DocumentServerConfiguration::from_json(&colliding.to_string())?,
        )
        .is_err()
    );
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn injection_is_one_native_group_converging_with_a_connected_replica_and_refuses_stale_revisions()
-> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let config = api_config(&json!({}));
    let (_server, address) = serve(&directory, &accounts, &config).await?;
    let client = Client { address, accounts: &accounts };
    assert_eq!(
        client.call("POST", "/documents/v1/rooms", "alice", &create_body("notes", true)?).await?.0,
        201
    );
    // Snapshot is the canonical admitted document of the room.
    let snapshot = client.call("GET", "/documents/v1/rooms/notes", "alice", &Value::Null).await?.1;
    assert_eq!(snapshot["document"]["root"], root());
    assert_eq!(snapshot["documentId"], "notes");
    let stale = snapshot["revision"].clone();

    // A real browser-protocol client: authenticate, register a writer, edit and submit.
    let (mut socket, authenticated) = connect(address, "notes", &accounts).await?;
    let profile = profile()?;
    let frame = payload(&authenticated)["frame"].as_str().ok_or("frame")?.to_owned();
    let registered = request(&mut socket, "register", json!({"kind":"register"})).await?;
    let writer = payload(&registered)["registration"]["lease"]["writer"]
        .as_str()
        .ok_or("writer")?
        .to_owned();
    let mut replica: RichReplica = profile.join_frame("notes".into(), writer, &frame)?;
    replica.apply(vec![Command::InsertText(InsertText {
        block: "body".into(),
        offset: 0,
        text: "Client: ".into(),
    })])?;
    let groups: Value =
        serde_json::from_str(&replica.writer_groups_guarded(&replica.observe()?, "0")?)?;
    let submitted =
        request(&mut socket, "submit", json!({"kind":"submit","group":groups["groups"][0]}))
            .await?;
    assert_eq!(payload(&submitted)["kind"], "durable");

    // The pre-edit revision is now stale: refused without touching the room.
    let (status, refused) = client
        .call("POST", "/documents/v1/rooms/notes/injections", "alice", &injection(&stale)?)
        .await?;
    assert_eq!((status, refused["code"].as_str()), (409, Some("stale_revision")));
    let current = refused["revision"].clone();
    assert_ne!(current, stale);

    let (status, injected) = client
        .call("POST", "/documents/v1/rooms/notes/injections", "alice", &injection(&current)?)
        .await?;
    assert_eq!((status, injected["kind"].as_str()), (200, Some("injected")), "{injected}");
    assert_eq!(injected["author"], "service:documents");
    let service_writer = injected["receipt"]["receipt"]["writer"].clone();
    assert_ne!(service_writer, json!(replica.writer()));
    // Retrying the same request is refused as stale; it cannot double-apply.
    assert_eq!(
        client
            .call("POST", "/documents/v1/rooms/notes/injections", "alice", &injection(&current)?)
            .await?
            .0,
        409
    );

    // The connected client receives the injection as an ordinary remote catchup.
    let mut converged = false;
    for _ in 0..8 {
        let message = next(&mut socket).await?;
        if let Some(frame) = payload(&message)["frame"].as_str() {
            replica.receive_frame(frame)?;
            if replica.causal_version() == injected["revision"].as_str().unwrap_or_default() {
                converged = true;
                break;
            }
        }
    }
    assert!(converged, "client did not receive the injection");
    let rest = client.call("GET", "/documents/v1/rooms/notes", "alice", &Value::Null).await?.1;
    assert_eq!(serde_json::from_str::<Value>(replica.document_json())?, rest["document"]);
    let children = &rest["document"]["root"]["children"];
    assert_eq!(children[0]["children"][0]["text"], "Final");
    assert_eq!(children[1]["children"][0]["text"], "Client: Hello world");
    assert_eq!(children[2]["type"], "breditor/heading");
    assert_eq!(children[2]["properties"]["breditor/level"], 2);
    // A remote server edit never enters the client's own Undo history.
    assert_eq!(replica.undo_count(), 1);
    drop(socket);

    // Restart: the service writer resumes from its 0600 state file instead of allocating anew.
    let state = directory.0.join("notes.service.json");
    #[cfg(unix)]
    assert_eq!(
        std::os::unix::fs::PermissionsExt::mode(&fs::metadata(&state)?.permissions()) & 0o777,
        0o600
    );
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn service_writer_survives_restart_and_revocation_stops_injection() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let config = api_config(&json!({}));
    let writer;
    {
        let server = DocumentServer::open(
            &directory.0,
            Authentication::from_json(&accounts.json)?,
            DocumentServerConfiguration::from_json(&config.to_string())?,
        )?;
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let address = listener.local_addr()?;
        let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
        let served = tokio::spawn(
            axum::serve(listener, server.router())
                .with_graceful_shutdown(async {
                    let _ = stopped.await;
                })
                .into_future(),
        );
        let client = Client { address, accounts: &accounts };
        client.call("POST", "/documents/v1/rooms", "alice", &create_body("notes", true)?).await?;
        let base = client.call("GET", "/documents/v1/rooms/notes", "alice", &Value::Null).await?.1
            ["revision"]
            .clone();
        let injected = client
            .call("POST", "/documents/v1/rooms/notes/injections", "alice", &injection(&base)?)
            .await?
            .1;
        writer = injected["receipt"]["receipt"]["writer"].clone();
        let _ = stop.send(());
        served.await??;
        drop(server);
    }
    let (server, address) = serve(&directory, &accounts, &config).await?;
    assert_eq!(server.rooms(), ["notes"]);
    let client = Client { address, accounts: &accounts };
    let base =
        client.call("GET", "/documents/v1/rooms/notes", "alice", &Value::Null).await?.1["revision"]
            .clone();
    let text = json!({"baseRevision":base,"commands":[serde_json::to_value(Command::InsertText(InsertText{block:"summary".into(),offset:0,text:"Updated ".into()}))?]});
    let (status, injected) =
        client.call("POST", "/documents/v1/rooms/notes/injections", "alice", &text).await?;
    assert_eq!(status, 200, "{injected}");
    assert_eq!(injected["receipt"]["receipt"]["writer"], writer, "restart reused the same writer");
    // The owner revokes service access: injection is refused without touching content.
    let revision = injected["revision"].clone();
    assert_eq!(
        client
            .call(
                "PUT",
                "/documents/v1/rooms/notes/service-access",
                "alice",
                &json!({"editor":false})
            )
            .await?
            .0,
        200
    );
    let again = json!({"baseRevision":revision,"commands":text["commands"]});
    assert_eq!(
        client.call("POST", "/documents/v1/rooms/notes/injections", "alice", &again).await?.0,
        403
    );
    assert_eq!(
        client.call("GET", "/documents/v1/rooms/notes", "alice", &Value::Null).await?.1["revision"],
        revision
    );
    // Invalid native intent (unknown block) is refused and the room is unchanged.
    client
        .call("PUT", "/documents/v1/rooms/notes/service-access", "alice", &json!({"editor":true}))
        .await?;
    let unknown = json!({"baseRevision":revision,"commands":[serde_json::to_value(Command::InsertText(InsertText{block:"missing".into(),offset:0,text:"x".into()}))?]});
    assert_eq!(
        client.call("POST", "/documents/v1/rooms/notes/injections", "alice", &unknown).await?.0,
        400
    );
    assert_eq!(
        client.call("GET", "/documents/v1/rooms/notes", "alice", &Value::Null).await?.1["revision"],
        revision
    );
    // ... and the next valid injection still succeeds on the same service writer.
    let (status, after) =
        client.call("POST", "/documents/v1/rooms/notes/injections", "alice", &again).await?;
    assert_eq!(status, 200, "{after}");
    assert_eq!(after["receipt"]["receipt"]["writer"], writer);
    Ok(())
}

#[derive(Clone, Default)]
/// Event, signature and body of every request, plus its lower-cased head.
struct Received(Arc<Mutex<Vec<(String, String, Vec<u8>)>>>, Arc<Mutex<Vec<String>>>);
/// Local webhook receiver: answers 500 to the first `failures` requests, then 204.
async fn receiver(failures: usize) -> Result<(SocketAddr, Received)> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let address = listener.local_addr()?;
    let received = Received::default();
    let log = received.clone();
    tokio::spawn(async move {
        let mut seen = 0;
        while let Ok((mut stream, _)) = listener.accept().await {
            let mut data = Vec::new();
            let mut buffer = [0_u8; 4096];
            let (head, body) = loop {
                let Ok(read) = stream.read(&mut buffer).await else {
                    break (String::new(), Vec::new());
                };
                if read == 0 {
                    break (String::new(), Vec::new());
                }
                data.extend_from_slice(&buffer[..read]);
                if let Some(end) = data.windows(4).position(|w| w == b"\r\n\r\n") {
                    let head = String::from_utf8_lossy(&data[..end]).to_lowercase();
                    let length: usize = head
                        .lines()
                        .find_map(|l| l.strip_prefix("content-length: "))
                        .and_then(|v| v.trim().parse().ok())
                        .unwrap_or(0);
                    while data.len() < end + 4 + length {
                        let Ok(read) = stream.read(&mut buffer).await else { break };
                        if read == 0 {
                            break;
                        }
                        data.extend_from_slice(&buffer[..read]);
                    }
                    break (head, data[end + 4..].to_vec());
                }
            };
            let signature = head
                .lines()
                .find_map(|l| l.strip_prefix(&format!("{WEBHOOK_SIGNATURE_HEADER}: ")))
                .unwrap_or("")
                .to_owned();
            let event = head
                .lines()
                .find_map(|l| l.strip_prefix("x-breditor-webhook-event: "))
                .unwrap_or("")
                .to_owned();
            seen += 1;
            let status =
                if seen <= failures { "500 Internal Server Error" } else { "204 No Content" };
            log.1.lock().expect("receiver heads").push(head);
            log.0.lock().expect("receiver log").push((event, signature, body));
            let _ = stream
                .write_all(format!("HTTP/1.1 {status}\r\ncontent-length: 0\r\n\r\n").as_bytes())
                .await;
        }
    });
    Ok((address, received))
}
async fn wait_for(received: &Received, event: &str, count: usize) -> Result {
    for _ in 0..100 {
        if received.0.lock().map_err(|_| "lock")?.iter().filter(|(e, _, _)| e == event).count()
            >= count
        {
            return Ok(());
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    Err(format!("timed out waiting for {event}").into())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn webhooks_are_signed_debounced_retried_logged_and_never_block() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let (hook, received) = receiver(1).await?;
    // A second endpoint that refuses connections: it must be abandoned without blocking anything.
    let dead = TcpListener::bind("127.0.0.1:0").await?.local_addr()?;
    let config = api_config(
        &json!({"debounceMillis":150,"maxAttempts":3,"retryBaseMillis":20,"timeoutMillis":500,
        "endpoints":[
            {"id":"local","url":format!("http://{hook}/hooks/breditor"),"secret":SECRET,
             "events":["document.changed","comment.created","comment.resolved","room.created","room.deleted"]},
            {"id":"dead","url":format!("http://{dead}/"),"secret":SECRET,"events":["room.created"]}
        ]}),
    );
    let (server, address) = serve(&directory, &accounts, &config).await?;
    let client = Client { address, accounts: &accounts };
    let started = std::time::Instant::now();
    assert_eq!(
        client.call("POST", "/documents/v1/rooms", "alice", &create_body("notes", true)?).await?.0,
        201
    );
    assert!(started.elapsed() < Duration::from_secs(2), "webhooks must not block the request");
    // First attempt answered 500; the bounded retry delivers the same signed event.
    wait_for(&received, "room.created", 2).await?;

    // Two quick injections coalesce into debounced change notifications naming the latest revision.
    let mut revision =
        client.call("GET", "/documents/v1/rooms/notes", "alice", &Value::Null).await?.1["revision"]
            .clone();
    for text in ["One ", "Two "] {
        let body = json!({"baseRevision":revision,"commands":[serde_json::to_value(Command::InsertText(InsertText{block:"body".into(),offset:0,text:text.into()}))?]});
        let injected =
            client.call("POST", "/documents/v1/rooms/notes/injections", "alice", &body).await?.1;
        revision = injected["revision"].clone();
    }
    wait_for(&received, "document.changed", 1).await?;
    tokio::time::sleep(Duration::from_millis(500)).await;

    // Comments: review authored through the native review lane, observed via the same channels.
    let profile = profile()?;
    let (session_frame, anchor) = server
        .with_room("notes", |room| {
            room.enable_review("alice")?;
            let registration = room.register_observer("alice")?;
            Ok((room.catchup("alice")?, registration.lease.writer))
        })
        .await?;
    let source = profile.join_frame("notes".into(), anchor, &session_frame)?;
    let policy = ReviewActorPolicy {
        actor: ReviewActorId::try_new("alice.comments")?,
        principal: ReviewPrincipalId::try_new("alice")?,
        access: ReviewAccess::Moderate,
    };
    let mut review = source.create_review_session(policy)?;
    let observed = review.observe();
    let ReviewOutcome::Committed(event) = source.dispatch_review_guarded(
        &source.observe()?,
        &mut review,
        &observed,
        ReviewAction::CreateThread(CreateReviewThread {
            anchor_json: source
                .capture_review_anchor_guarded(&source.observe()?, &ReviewAnchorTarget::Document)?,
            body: "Please confirm the summary".into(),
        }),
    )?
    else {
        return Err("thread".into());
    };
    let thread = ReviewThreadId::from_event(event);
    let first = review.export_frame(0)?;
    let lease = server
        .with_room("notes", move |room| {
            let registration = room.register_review(
                "alice",
                ReviewActorId::try_new("alice.comments")
                    .map_err(|_| breditor_collab_relay::Error::Contract("actor"))?,
            )?;
            assert!(matches!(
                room.admit_review("alice", &registration.lease, &first)?,
                ReviewAdmission::Durable(_)
            ));
            Ok(registration.lease)
        })
        .await?;
    wait_for(&received, "comment.created", 1).await?;
    let observed = review.observe();
    source.dispatch_review_guarded(
        &source.observe()?,
        &mut review,
        &observed,
        ReviewAction::SetThreadState(SetReviewThreadState { thread, resolved: true }),
    )?;
    let second = review.export_frame(1)?;
    server
        .with_room("notes", move |room| {
            assert!(matches!(
                room.admit_review("alice", &lease, &second)?,
                ReviewAdmission::Durable(_)
            ));
            Ok(())
        })
        .await?;
    wait_for(&received, "comment.resolved", 1).await?;
    let threads =
        client.call("GET", "/documents/v1/rooms/notes/threads", "alice", &Value::Null).await?.1;
    assert_eq!(threads["threads"][0]["state"], "resolved");
    assert_eq!(
        threads["threads"][0]["messages"][0]["versions"][0]["text"],
        "Please confirm the summary"
    );

    // Archival: owner-only, refused while a socket is live, retains every byte under archive/.
    let (socket, _) = connect(address, "notes", &accounts).await?;
    assert_eq!(
        client.call("DELETE", "/documents/v1/rooms/notes", "alice", &Value::Null).await?.1["code"],
        "room_in_use"
    );
    drop(socket);
    let mut archived = (0, Value::Null);
    for _ in 0..50 {
        archived =
            client.call("DELETE", "/documents/v1/rooms/notes", "alice", &Value::Null).await?;
        if archived.0 == 200 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(archived.0, 200, "{}", archived.1);
    wait_for(&received, "room.deleted", 1).await?;
    assert_eq!(
        client.call("GET", "/documents/v1/rooms/notes", "alice", &Value::Null).await?.0,
        404
    );
    assert!(!directory.0.join("notes.log").exists());
    let names: Vec<String> = fs::read_dir(directory.0.join("archive"))?
        .filter_map(|e| e.ok()?.file_name().into_string().ok())
        .collect();
    assert!(
        names.iter().any(|n| n.ends_with(".log"))
            && names.iter().any(|n| n.ends_with(".service.json"))
    );

    // Every delivery is verifiably signed; a replayed signature outside the window is refused.
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_secs();
    let deliveries = received.0.lock().map_err(|_| "lock")?.clone();
    for (event, signature, body) in &deliveries {
        assert!(verify_webhook_signature(SECRET.as_bytes(), signature, body, now, 300), "{event}");
        assert!(!verify_webhook_signature(SECRET.as_bytes(), signature, body, now + 3_600, 300));
        assert!(!verify_webhook_signature(
            b"wrong-secret-0123456789abcdef-0123",
            signature,
            body,
            now,
            300
        ));
        let payload: Value = serde_json::from_slice(body)?;
        assert_eq!(
            (payload["format"].as_str(), payload["event"].as_str(), payload["room"].as_str()),
            (Some("breditor/relay-webhook"), Some(event.as_str()), Some("notes"))
        );
        // Payloads carry identifiers, never document or comment content.
        assert!(!String::from_utf8_lossy(body).contains("Please confirm"));
    }
    let changed: Vec<Value> = deliveries
        .iter()
        .filter(|(e, _, _)| e == "document.changed")
        .map(|(_, _, b)| serde_json::from_slice::<Value>(b).map(|v| v["data"]["revision"].clone()))
        .collect::<std::result::Result<_, _>>()?;
    assert!(changed.len() <= 2, "debounced: {changed:?}");
    assert_eq!(changed.last(), Some(&revision));

    // The delivery log shows the retry, final delivery and the abandoned dead endpoint.
    let mut log = Value::Null;
    for _ in 0..60 {
        log =
            client.call("GET", "/documents/v1/webhooks/deliveries", "admin", &Value::Null).await?.1;
        if log["deliveries"]
            .as_array()
            .is_some_and(|d| d.iter().any(|r| r["outcome"] == "abandoned"))
        {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let records = log["deliveries"].as_array().ok_or("deliveries")?;
    let local_created: Vec<&Value> = records
        .iter()
        .filter(|r| r["endpoint"] == "local" && r["event"] == "room.created")
        .collect();
    assert_eq!(
        local_created.iter().map(|r| r["outcome"].as_str().unwrap_or("")).collect::<Vec<_>>(),
        ["retrying", "delivered"]
    );
    assert_eq!(local_created[0]["status"], 500);
    assert!(
        records
            .iter()
            .any(|r| r["endpoint"] == "dead" && r["outcome"] == "abandoned" && r["attempt"] == 3)
    );
    assert!(!log.to_string().contains(SECRET));
    Ok(())
}

/// Serve with graceful shutdown, so a test can stop one "process" and reopen its directory.
async fn serve_stoppable(
    server: &DocumentServer,
) -> Result<(
    SocketAddr,
    tokio::sync::oneshot::Sender<()>,
    tokio::task::JoinHandle<std::io::Result<()>>,
)> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let address = listener.local_addr()?;
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    let served = tokio::spawn(
        axum::serve(listener, server.router())
            .with_graceful_shutdown(async {
                let _ = stopped.await;
            })
            .into_future(),
    );
    Ok((address, stop, served))
}
/// Background workers release the outbox and room locks shortly after the last handle drops.
async fn reopen(
    directory: &Directory,
    accounts: &Accounts,
    config: &Value,
) -> Result<DocumentServer> {
    for _ in 0..100 {
        match DocumentServer::open(
            &directory.0,
            Authentication::from_json(&accounts.json)?,
            DocumentServerConfiguration::from_json(&config.to_string())?,
        ) {
            Err(breditor_collab_relay::Error::Locked) => {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            opened => return Ok(opened?),
        }
    }
    Err("outbox still locked".into())
}
async fn deliveries_until(client: &Client<'_>, done: impl Fn(&Value) -> bool) -> Result<Value> {
    let mut log = Value::Null;
    for _ in 0..100 {
        log =
            client.call("GET", "/documents/v1/webhooks/deliveries", "admin", &Value::Null).await?.1;
        if done(&log) {
            return Ok(log);
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    Err(format!("delivery state not reached: {log}").into())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn durable_webhooks_resume_after_restart_and_dead_letters_are_administered() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    // First "process": the receiver answers 500, so the delivery stays pending with a long backoff.
    let (failing, refused) = receiver(usize::MAX).await?;
    let first = api_config(&json!({"maxAttempts":5,"retryBaseMillis":60000,"timeoutMillis":500,
        "endpoints":[{"id":"crm","url":format!("http://{failing}/hooks"),"secret":SECRET,
                      "events":["room.created"]}]}));
    let server = reopen(&directory, &accounts, &first).await?;
    let (address, stop, served) = serve_stoppable(&server).await?;
    let client = Client { address, accounts: &accounts };
    assert_eq!(
        client.call("POST", "/documents/v1/rooms", "alice", &create_body("notes", false)?).await?.0,
        201
    );
    wait_for(&refused, "room.created", 1).await?;
    let log = deliveries_until(&client, |log| {
        log["deliveries"].as_array().is_some_and(|d| d.iter().any(|r| r["outcome"] == "retrying"))
    })
    .await?;
    assert_eq!(
        (&log["outbox"]["durable"], &log["outbox"]["pending"], &log["outbox"]["deadLetters"]),
        (&json!(true), &json!(1), &json!(0))
    );
    let sent: Value = serde_json::from_slice(&refused.0.lock().map_err(|_| "lock")?[0].2)?;
    let id = sent["id"].as_str().ok_or("id")?.to_owned();
    assert!(
        refused.1.lock().map_err(|_| "lock")?[0].contains(&format!("x-breditor-webhook-id: {id}"))
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let wal = directory.0.join("webhook-outbox/outbox.wal");
        assert_eq!(fs::metadata(&wal)?.permissions().mode() & 0o777, 0o600);
    }
    let _ = stop.send(());
    served.await??;
    drop(server);

    // Second "process": the endpoint id is unchanged (its URL moved), plus an unreachable one.
    let (healthy, received) = receiver(0).await?;
    let dead = TcpListener::bind("127.0.0.1:0").await?.local_addr()?;
    let second = api_config(&json!({"maxAttempts":1,"retryBaseMillis":20,"timeoutMillis":500,
    "endpoints":[
        {"id":"crm","url":format!("http://{healthy}/hooks"),"secret":SECRET,"events":["room.created"]},
        {"id":"dead","url":format!("http://{dead}/"),"secret":SECRET,"events":["room.created"]}
    ]}));
    let server = reopen(&directory, &accounts, &second).await?;
    let (address, _stop, _served) = serve_stoppable(&server).await?;
    let client = Client { address, accounts: &accounts };
    // Restart resumes the acknowledged delivery: same id, same body, the next attempt number.
    wait_for(&received, "room.created", 1).await?;
    {
        let bodies = received.0.lock().map_err(|_| "lock")?;
        assert_eq!(bodies[0].2, refused.0.lock().map_err(|_| "lock")?[0].2, "identical body");
        let head = &received.1.lock().map_err(|_| "lock")?[0];
        assert!(head.contains(&format!("x-breditor-webhook-id: {id}")), "{head}");
        assert!(head.contains("x-breditor-webhook-attempt: 2"), "{head}");
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_secs();
        assert!(verify_webhook_signature(SECRET.as_bytes(), &bodies[0].1, &bodies[0].2, now, 300));
    }
    // A new event reaches the healthy endpoint; the unreachable one dead-letters (maxAttempts 1).
    assert_eq!(
        client
            .call("POST", "/documents/v1/rooms", "alice", &create_body("second", false)?)
            .await?
            .0,
        201
    );
    wait_for(&received, "room.created", 2).await?;
    let log = deliveries_until(&client, |log| {
        log["deadLetters"].as_array().is_some_and(|d| d.len() == 1) && log["outbox"]["pending"] == 0
    })
    .await?;
    let letter = &log["deadLetters"][0];
    assert_eq!(
        (&letter["endpoint"], &letter["room"], &letter["attempts"]),
        (&json!("dead"), &json!("second"), &json!(1))
    );
    assert_eq!(letter["reason"], "maxAttempts");
    let delivery = letter["delivery"].clone();
    let path = "/documents/v1/webhooks/dead-letters";
    let item = json!([{"delivery":delivery,"endpoint":"dead"}]);
    // Administrator-only, strictly bounded.
    assert_eq!(
        client.call("POST", path, "alice", &json!({"action":"retry","deliveries":item})).await?.0,
        403
    );
    assert_eq!(
        client.call("POST", path, "admin", &json!({"action":"purge","deliveries":item})).await?.1["code"],
        "invalid_request"
    );
    assert_eq!(
        client.call("POST", path, "admin", &json!({"action":"retry","deliveries":[]})).await?.1["code"],
        "dead_letter_budget"
    );
    let many: Vec<Value> =
        (0..257).map(|n| json!({"delivery":format!("d{n}"),"endpoint":"dead"})).collect();
    assert_eq!(
        client.call("POST", path, "admin", &json!({"action":"retry","deliveries":many})).await?.1["code"],
        "dead_letter_budget"
    );
    // Retry: a new round runs at once, fails again and dead-letters with two attempts in total.
    let (status, retried) =
        client.call("POST", path, "admin", &json!({"action":"retry","deliveries":item})).await?;
    assert_eq!((status, &retried["results"][0]["result"]), (200, &json!("retried")), "{retried}");
    deliveries_until(&client, |log| {
        log["deadLetters"].as_array().is_some_and(|d| d.len() == 1 && d[0]["attempts"] == 2)
    })
    .await?;
    // Discard: durable removal, and the outbox is empty.
    let (status, discarded) =
        client.call("POST", path, "admin", &json!({"action":"discard","deliveries":item})).await?;
    assert_eq!((status, &discarded["results"][0]["result"]), (200, &json!("discarded")));
    let log = deliveries_until(&client, |log| log["outbox"]["events"] == 0).await?;
    assert_eq!(log["deadLetters"], json!([]));
    assert!(!log.to_string().contains(SECRET));
    Ok(())
}

async fn serve_clocked(
    directory: &Directory,
    accounts: &Accounts,
    config: &Value,
    clock: DocumentServerClock,
) -> Result<(DocumentServer, SocketAddr)> {
    let server = DocumentServer::open_with_clock(
        &directory.0,
        Authentication::from_json(&accounts.json)?,
        DocumentServerConfiguration::from_json(&config.to_string())?,
        clock,
    )?;
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let address = listener.local_addr()?;
    let router = server.router();
    tokio::spawn(async move {
        let _ = axum::serve(listener, router).await;
    });
    Ok((server, address))
}
/// Publish the room's current content as an immutable catalog version authored by owner `alice`,
/// through the room's ordinary native version admission.
async fn publish_version(server: &DocumentServer, room: &str, name: &str) -> Result<String> {
    let (writer, frame) = server
        .with_room(room, |room| {
            room.enable_document_versions("alice")?;
            let registration = room.register("alice")?;
            Ok((registration.lease.writer.clone(), room.catchup("alice")?))
        })
        .await?;
    let replica = profile()?.join_frame("notes".into(), writer, &frame)?;
    let packet = replica.capture_document_version_guarded(
        &replica.observe()?,
        name,
        ReviewPrincipalId::try_new("alice")?,
        "1792200000000",
    )?;
    let admission =
        server.with_room(room, move |room| room.publish_document_version("alice", &packet)).await?;
    let DocumentVersionAdmission::Durable(ack) = admission else {
        return Err("version publication pending".into());
    };
    Ok(ack.entry.version.id)
}
fn texts(document: &Value) -> Vec<String> {
    document["root"]["children"]
        .as_array()
        .map(|children| {
            children
                .iter()
                .map(|block| {
                    block["children"]
                        .as_array()
                        .map(|runs| runs.iter().filter_map(|r| r["text"].as_str()).collect())
                        .unwrap_or_default()
                })
                .collect()
        })
        .unwrap_or_default()
}
fn audit_records(directory: &Directory) -> Result<Vec<Value>> {
    let text = fs::read_to_string(directory.0.join("version-audit.jsonl")).unwrap_or_default();
    text.lines().map(|line| Ok(serde_json::from_str(line)?)).collect()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn version_list_and_get_are_bounded_paginated_and_never_leak_to_unauthorized_callers()
-> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let (server, address) = serve_clocked(
        &directory,
        &accounts,
        &api_config(&json!({})),
        Arc::new(|| 1_800_000_000_000),
    )
    .await?;
    let client = Client { address, accounts: &accounts };
    assert_eq!(
        client.call("POST", "/documents/v1/rooms", "alice", &create_body("notes", true)?).await?.0,
        201
    );
    let versions = "/documents/v1/rooms/notes/versions";
    let denied = json!({"kind":"error","code":"permission_denied"});
    // Before the owner enables the catalog, Readers see it disabled and strangers are denied.
    let (status, listed) = client.call("GET", versions, "alice", &Value::Null).await?;
    assert_eq!(status, 200);
    assert_eq!(
        listed,
        json!({"kind":"versions","room":"notes","enabled":false,"versions":[],"nextCursor":null})
    );
    assert_eq!(client.call("GET", versions, "bob", &Value::Null).await?, (403, denied.clone()));

    let mut ids = vec![publish_version(&server, "notes", "Initial").await?];
    let base =
        client.call("GET", "/documents/v1/rooms/notes", "alice", &Value::Null).await?.1["revision"]
            .clone();
    let (status, _) = client
        .call("POST", "/documents/v1/rooms/notes/injections", "alice", &injection(&base)?)
        .await?;
    assert_eq!(status, 200);
    for n in 2..=5 {
        ids.push(publish_version(&server, "notes", &format!("Version {n}")).await?);
    }

    // Pages are bounded by `limit` and frozen: a version published mid-way waits for a refresh.
    let mut path = format!("{versions}?limit=2");
    let (mut seen, mut pages, mut late) = (Vec::new(), 0, None);
    loop {
        let (status, page) = client.call("GET", &path, "alice", &Value::Null).await?;
        assert_eq!(status, 200, "{page}");
        let entries = page["versions"].as_array().ok_or("versions")?;
        assert!(entries.len() <= 2 && !entries.is_empty());
        seen.extend(entries.iter().filter_map(|v| v["id"].as_str().map(str::to_owned)));
        pages += 1;
        if pages == 1 {
            late = Some(publish_version(&server, "notes", "Late").await?);
        }
        match page["nextCursor"].as_str() {
            Some(cursor) => path = format!("{versions}?limit=2&cursor={cursor}"),
            None => break,
        }
    }
    assert_eq!((pages, &seen), (3, &ids));
    let (status, fresh) = client.call("GET", versions, "alice", &Value::Null).await?;
    assert_eq!(status, 200);
    let entries = fresh["versions"].as_array().ok_or("versions")?;
    assert_eq!(entries.len(), 6);
    assert_eq!(entries[5]["id"].as_str(), late.as_deref());
    assert_eq!(fresh["nextCursor"], Value::Null);
    let sequences: Vec<u64> =
        entries.iter().filter_map(|e| e["sequence"].as_str()?.parse().ok()).collect();
    assert!(sequences.windows(2).all(|w| w[0] < w[1]), "{sequences:?}");
    assert_eq!(entries[0]["name"], "Initial");
    assert_eq!(entries[0]["author"], "alice");
    for query in
        ["limit=0", "limit=65", "limit=x", "cursor=bad", "cursor=a.b.c", "cursor=00.1.2", "cursor="]
    {
        let (status, refused) =
            client.call("GET", &format!("{versions}?{query}"), "alice", &Value::Null).await?;
        assert_eq!((status, refused["code"].as_str()), (400, Some("invalid_request")), "{query}");
    }

    // One version's exact admitted document snapshot.
    let (status, first) =
        client.call("GET", &format!("{versions}/{}", ids[0]), "alice", &Value::Null).await?;
    assert_eq!(status, 200, "{first}");
    assert_eq!(first["format"], "breditor/relay-document-version");
    assert_eq!(first["formatVersion"], 1);
    assert_eq!((first["room"].as_str(), first["id"].as_str()), (Some("notes"), Some(&*ids[0])));
    assert_eq!(first["sequence"], entries[0]["sequence"]);
    assert_eq!(first["document"]["root"], root());
    let second =
        client.call("GET", &format!("{versions}/{}", ids[1]), "alice", &Value::Null).await?;
    assert_eq!(texts(&second.1["document"])[0], "Final");
    let unknown = format!("sha256:{}", "0".repeat(64));
    assert_eq!(
        client.call("GET", &format!("{versions}/{unknown}"), "alice", &Value::Null).await?,
        (404, json!({"kind":"error","code":"not_found"}))
    );
    assert_eq!(
        client.call("GET", &format!("{versions}/nope"), "alice", &Value::Null).await?.0,
        400
    );

    // Without Reader access every answer is the same denial: existing, unknown or malformed IDs.
    for id in [ids[0].as_str(), unknown.as_str(), "nope"] {
        let path = format!("{versions}/{id}");
        assert_eq!(client.call("GET", &path, "bob", &Value::Null).await?, (403, denied.clone()));
        assert_eq!(client.raw("GET", &path, None, "", b"").await?.0, 403);
    }
    assert_eq!(client.call("GET", versions, "bob", &Value::Null).await?, (403, denied.clone()));
    assert_eq!(client.raw("GET", versions, None, "", b"").await?.0, 403);
    // A Reader may list and read versions.
    server.with_room("notes", |room| room.grant("alice", "bob", Some(Role::Reader))).await?;
    assert_eq!(
        client.call("GET", versions, "bob", &Value::Null).await?.1["versions"]
            .as_array()
            .map(Vec::len),
        Some(6)
    );
    assert_eq!(
        client.call("GET", &format!("{versions}/{}", ids[0]), "bob", &Value::Null).await?.1["document"]
            ["root"],
        root()
    );
    // Reads are not audited.
    assert!(audit_records(&directory)?.is_empty());
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn version_restore_is_a_forward_edit_that_converges_refuses_stale_bases_and_is_audited()
-> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let ticks = Arc::new(AtomicU64::new(1_800_000_000_000));
    let clock = ticks.clone();
    let (server, address) = serve_clocked(
        &directory,
        &accounts,
        &api_config(&json!({})),
        Arc::new(move || clock.fetch_add(1, Ordering::Relaxed)),
    )
    .await?;
    let client = Client { address, accounts: &accounts };
    assert_eq!(
        client.call("POST", "/documents/v1/rooms", "alice", &create_body("notes", true)?).await?.0,
        201
    );
    let snapshot = || client.call("GET", "/documents/v1/rooms/notes", "alice", &Value::Null);
    let version = publish_version(&server, "notes", "Initial").await?;
    let restore = |id: &str| format!("/documents/v1/rooms/notes/versions/{id}/restore");
    // The document moves on after the version was saved.
    let base = snapshot().await?.1["revision"].clone();
    let (status, _) = client
        .call("POST", "/documents/v1/rooms/notes/injections", "alice", &injection(&base)?)
        .await?;
    assert_eq!(status, 200);

    // A connected browser-protocol client edits concurrently with the restore request.
    let observed = snapshot().await?.1["revision"].clone();
    let (mut socket, authenticated) = connect(address, "notes", &accounts).await?;
    let frame = payload(&authenticated)["frame"].as_str().ok_or("frame")?.to_owned();
    let registered = request(&mut socket, "register", json!({"kind":"register"})).await?;
    let writer = payload(&registered)["registration"]["lease"]["writer"]
        .as_str()
        .ok_or("writer")?
        .to_owned();
    let mut replica: RichReplica = profile()?.join_frame("notes".into(), writer, &frame)?;
    replica.apply(vec![Command::InsertText(InsertText {
        block: "body".into(),
        offset: 0,
        text: "Client: ".into(),
    })])?;
    let groups: Value =
        serde_json::from_str(&replica.writer_groups_guarded(&replica.observe()?, "0")?)?;
    let submitted =
        request(&mut socket, "submit", json!({"kind":"submit","group":groups["groups"][0]}))
            .await?;
    assert_eq!(payload(&submitted)["kind"], "durable");

    // The restore was prepared against the pre-edit revision: refused, so no update is lost.
    let (status, refused) =
        client.call("POST", &restore(&version), "alice", &json!({"baseRevision":observed})).await?;
    assert_eq!((status, refused["code"].as_str()), (409, Some("stale_revision")));
    let current = refused["revision"].clone();
    assert_ne!(current, observed);
    let edited = snapshot().await?.1;
    assert_eq!(edited["revision"], current);
    assert_eq!(texts(&edited["document"])[1], "Client: Hello world");

    // Restoring at the current revision appends one new forward edit.
    let log = directory.0.join("notes.log");
    let history = fs::read(&log)?;
    let (status, restored) =
        client.call("POST", &restore(&version), "alice", &json!({"baseRevision":current})).await?;
    assert_eq!((status, restored["kind"].as_str()), (200, Some("restored")), "{restored}");
    assert_eq!(restored["author"], "service:documents");
    assert_eq!(restored["version"].as_str(), Some(&*version));
    assert_eq!(restored["fromRevision"], current);
    assert_ne!(restored["revision"], current);
    let grown = fs::read(&log)?;
    assert!(grown.len() > history.len() && grown.starts_with(&history), "history was rewritten");
    let rest = snapshot().await?.1;
    assert_eq!(rest["revision"], restored["revision"]);
    assert_eq!(texts(&rest["document"]), ["Draft", "Hello world"]);
    // A retry with the same base cannot apply twice.
    assert_eq!(
        client.call("POST", &restore(&version), "alice", &json!({"baseRevision":current})).await?.0,
        409
    );

    // The client converges through ordinary catch-up and keeps editing on top of the restore.
    let target = restored["revision"].as_str().ok_or("revision")?.to_owned();
    let mut converged = false;
    for _ in 0..8 {
        let message = next(&mut socket).await?;
        if let Some(frame) = payload(&message)["frame"].as_str() {
            replica.receive_frame(frame)?;
            if replica.causal_version() == target {
                converged = true;
                break;
            }
        }
    }
    assert!(converged, "client did not receive the restore");
    assert_eq!(serde_json::from_str::<Value>(replica.document_json())?, rest["document"]);
    assert_eq!(replica.undo_count(), 1, "a server restore never enters the client's Undo");
    let block = rest["document"]["root"]["children"][1]["properties"]["breditor/block-id"]
        .as_str()
        .ok_or("restored block id")?
        .to_owned();
    assert_ne!(block, "body", "restore allocates fresh identities");
    replica.apply(vec![Command::InsertText(InsertText {
        block,
        offset: 0,
        text: "After: ".into(),
    })])?;
    let through = groups["through"].as_str().ok_or("through")?;
    let groups: Value =
        serde_json::from_str(&replica.writer_groups_guarded(&replica.observe()?, through)?)?;
    let submitted =
        request(&mut socket, "submit", json!({"kind":"submit","group":groups["groups"][0]}))
            .await?;
    assert_eq!(payload(&submitted)["kind"], "durable", "{submitted}");
    assert_eq!(texts(&snapshot().await?.1["document"])[1], "After: Hello world");
    drop(socket);

    // Write permission is required; denial is identical for existing and unknown versions.
    let unknown = format!("sha256:{}", "0".repeat(64));
    let current = snapshot().await?.1["revision"].clone();
    let body = json!({"baseRevision":current});
    let denied = json!({"kind":"error","code":"permission_denied"});
    server.with_room("notes", |room| room.grant("alice", "bob", Some(Role::Reader))).await?;
    assert_eq!(client.call("POST", &restore(&version), "bob", &body).await?, (403, denied.clone()));
    assert_eq!(client.call("POST", &restore(&unknown), "bob", &body).await?, (403, denied.clone()));
    assert_eq!(
        client.call("POST", &restore(&version), "mallory", &body).await?,
        (403, denied.clone())
    );
    assert_eq!(client.raw("POST", &restore(&version), None, "", b"{}").await?.0, 403);
    assert_eq!(
        client.call("POST", &restore(&unknown), "alice", &body).await?,
        (404, json!({"kind":"error","code":"not_found"}))
    );
    assert_eq!(
        client
            .call(
                "POST",
                &format!("/documents/v1/rooms/missing/versions/{version}/restore"),
                "alice",
                &body
            )
            .await?
            .0,
        404
    );
    assert_eq!(
        client.call("POST", &restore(&version), "alice", &json!({"base":current})).await?.0,
        400
    );
    // Without the service principal's Editor grant the restore fails and changes nothing.
    client
        .call("PUT", "/documents/v1/rooms/notes/service-access", "alice", &json!({"editor":false}))
        .await?;
    assert_eq!(client.call("POST", &restore(&version), "alice", &body).await?, (403, denied));
    assert_eq!(snapshot().await?.1["revision"], current);

    // Every authenticated attempt is in the append-only audit log, in order, with clock times.
    let records = audit_records(&directory)?;
    let summary: Vec<(&str, &str, Option<&str>)> = records
        .iter()
        .map(|r| {
            (
                r["actor"].as_str().unwrap_or_default(),
                r["outcome"].as_str().unwrap_or_default(),
                r["code"].as_str(),
            )
        })
        .collect();
    assert_eq!(
        summary,
        [
            ("alice", "stale", Some("stale_revision")),
            ("alice", "started", None),
            ("alice", "restored", None),
            ("alice", "stale", Some("stale_revision")),
            ("bob", "denied", Some("permission_denied")),
            ("bob", "denied", Some("permission_denied")),
            ("mallory", "denied", Some("permission_denied")),
            ("alice", "not_found", Some("not_found")),
            ("alice", "not_found", Some("not_found")),
            ("alice", "rejected", Some("invalid_request")),
            ("alice", "started", None),
            ("alice", "failed", Some("permission_denied")),
        ]
    );
    for record in &records {
        assert_eq!(record["format"], "breditor/relay-version-audit");
        assert_eq!(record["event"], "version.restore");
    }
    assert_eq!(records[0]["at"], 1_800_000_000_000_u64);
    assert_eq!(records[0]["fromRevision"], audited(&observed));
    assert_eq!(records[0]["toRevision"], audited(&restored["fromRevision"]));
    assert_eq!(records[0]["version"].as_str(), Some(&*version));
    assert_eq!(records[1]["at"], records[2]["at"]);
    assert_eq!(records[2]["fromRevision"], audited(&restored["fromRevision"]));
    assert_eq!(records[2]["toRevision"], audited(&restored["revision"]));
    assert_eq!(records[5]["version"].as_str(), Some(&*unknown));
    assert_eq!(records[8]["room"], "missing");
    let times: Vec<u64> = records.iter().filter_map(|r| r["at"].as_u64()).collect();
    assert!(times.windows(2).all(|w| w[0] <= w[1]));
    assert_eq!(ticks.load(Ordering::Relaxed), 1_800_000_000_000 + 10);
    // Restores do not add catalog versions.
    assert_eq!(
        client.call("GET", "/documents/v1/rooms/notes/versions", "alice", &Value::Null).await?.1
            ["versions"]
            .as_array()
            .map(Vec::len),
        Some(1)
    );
    Ok(())
}

/// How the audit log records a caller-influenced value: verbatim when short printable ASCII,
/// otherwise a SHA-256 digest.
fn audited(value: &Value) -> Value {
    use sha2::{Digest, Sha256};
    let text = value.as_str().unwrap_or_default();
    if text.len() <= 128 && text.bytes().all(|b| (0x20..0x7f).contains(&b)) {
        return json!(text);
    }
    let hex = Sha256::digest(text.as_bytes()).iter().fold(String::new(), |mut hex, b| {
        use std::fmt::Write as _;
        let _ = write!(hex, "{b:02x}");
        hex
    });
    json!(format!("digest-sha256:{hex}"))
}
fn create_body_with(name: &str, root: Value) -> Result<Value> {
    let mut body = create_body(name, true)?;
    body["document"]["root"] = root;
    Ok(body)
}
async fn current_revision(server: &DocumentServer) -> Result<Value> {
    Ok(server
        .with_room("notes", |room| Ok(json!(room.document_snapshot("alice")?.revision)))
        .await?)
}
async fn revision(client: &Client<'_>, room: &str) -> Result<Value> {
    let (status, snapshot) =
        client.call("GET", &format!("/documents/v1/rooms/{room}"), "alice", &Value::Null).await?;
    if status != 200 {
        return Err(format!("snapshot status {status}").into());
    }
    Ok(snapshot["revision"].clone())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn version_restore_is_gated_bounded_no_op_when_unchanged_and_all_or_nothing_over_limits()
-> Result {
    // Off unless the host enables it: the endpoint does nothing and records nothing.
    {
        let directory = Directory::new()?;
        let accounts = Accounts::new()?;
        let mut config = api_config(&json!({}));
        config.as_object_mut().ok_or("config")?.remove("versions");
        let (server, address) = serve(&directory, &accounts, &config).await?;
        let client = Client { address, accounts: &accounts };
        client.call("POST", "/documents/v1/rooms", "alice", &create_body("notes", true)?).await?;
        let version = publish_version(&server, "notes", "Initial").await?;
        let body = json!({"baseRevision":revision(&client, "notes").await?});
        let path = format!("/documents/v1/rooms/notes/versions/{version}/restore");
        assert_eq!(
            client.call("POST", &path, "alice", &body).await?,
            (404, json!({"kind":"error","code":"version_restore_disabled"}))
        );
        assert!(audit_records(&directory)?.is_empty());
    }
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let (server, address) = serve(&directory, &accounts, &api_config(&json!({}))).await?;
    let client = Client { address, accounts: &accounts };
    client.call("POST", "/documents/v1/rooms", "alice", &create_body("notes", true)?).await?;
    let version = publish_version(&server, "notes", "Initial").await?;
    let restore =
        |room: &str, id: &str| format!("/documents/v1/rooms/{room}/versions/{id}/restore");

    // Restoring content identical to the current document authors nothing.
    let log = directory.0.join("notes.log");
    let before = fs::read(&log)?;
    let base = revision(&client, "notes").await?;
    let (status, unchanged) = client
        .call("POST", &restore("notes", &version), "alice", &json!({"baseRevision":base}))
        .await?;
    assert_eq!((status, &unchanged), (200, &json!({"kind":"unchanged","revision":base})));
    assert_eq!(fs::read(&log)?, before);
    let records = audit_records(&directory)?;
    assert_eq!(records.len(), 1);
    assert_eq!(records[0]["outcome"], "unchanged");
    assert_eq!(records[0]["toRevision"], audited(&base));

    // Over-long IDs and impossible room names never reach a room and are not audited.
    let long = "a".repeat(129);
    let body = json!({"baseRevision":base});
    assert_eq!(client.call("POST", &restore("notes", &long), "alice", &body).await?.0, 400);
    assert_eq!(client.call("POST", &restore("Bad_Name", &version), "alice", &body).await?.0, 404);
    assert_eq!(client.call("POST", &restore("notes", &long), "mallory", &body).await?.0, 400);
    // A 128-byte malformed ID reaches the room: denied for strangers, invalid for Editors.
    let malformed = "b".repeat(128);
    assert_eq!(client.call("POST", &restore("notes", &malformed), "mallory", &body).await?.0, 403);
    assert_eq!(client.call("POST", &restore("notes", &malformed), "alice", &body).await?.0, 400);
    let records = audit_records(&directory)?;
    assert_eq!(records.len(), 3);
    assert_eq!(records[1]["outcome"], "denied");
    assert_eq!(records[1]["fromRevision"], Value::Null, "refused callers' input is not kept");
    assert_eq!(records[2]["outcome"], "failed");
    // A huge caller-supplied revision is recorded as a bounded digest.
    let huge = "r".repeat(60_000);
    let (status, _) = client
        .call("POST", &restore("notes", &version), "alice", &json!({"baseRevision":huge}))
        .await?;
    assert_eq!(status, 409);
    let records = audit_records(&directory)?;
    assert_eq!(records[3]["fromRevision"], audited(&json!(huge)));
    assert!(fs::metadata(directory.0.join("version-audit.jsonl"))?.len() < 8 * 1024);

    // A version over the native 64-command / 64-block restore limit is refused all-or-nothing.
    let mut root = root();
    let blocks: Vec<Value> = (0..70).map(|n| el("paragraph", &format!("p{n}"), "Line")).collect();
    root["children"] = json!(blocks);
    assert_eq!(
        client
            .call("POST", "/documents/v1/rooms", "alice", &create_body_with("large", root)?)
            .await?
            .0,
        201
    );
    let large = publish_version(&server, "large", "Seventy blocks").await?;
    let base = revision(&client, "large").await?;
    let edit = json!({"baseRevision":base,"commands":[serde_json::to_value(Command::InsertText(InsertText{block:"p0".into(),offset:0,text:"Edited ".into()}))?]});
    assert_eq!(
        client.call("POST", "/documents/v1/rooms/large/injections", "alice", &edit).await?.0,
        200
    );
    let base = revision(&client, "large").await?;
    let history = fs::read(directory.0.join("large.log"))?;
    let (status, refused) = client
        .call("POST", &restore("large", &large), "alice", &json!({"baseRevision":base}))
        .await?;
    assert_eq!(status, 400, "{refused}");
    assert_eq!(fs::read(directory.0.join("large.log"))?, history, "nothing was appended");
    assert_eq!(revision(&client, "large").await?, base);
    let records = audit_records(&directory)?;
    let tail: Vec<&str> =
        records[records.len() - 2..].iter().filter_map(|r| r["outcome"].as_str()).collect();
    assert_eq!(tail, ["started", "failed"]);
    // The service writer is still usable afterwards.
    let edit = json!({"baseRevision":base,"commands":[serde_json::to_value(Command::InsertText(InsertText{block:"p1".into(),offset:0,text:"Again ".into()}))?]});
    assert_eq!(
        client.call("POST", "/documents/v1/rooms/large/injections", "alice", &edit).await?.0,
        200
    );
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn version_restore_after_the_handler_deadline_is_still_audited_and_delivered() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let mut config = api_config(&json!({}));
    config["limits"]["deadlineMillis"] = json!(1000);
    let (server, address) =
        serve_clocked(&directory, &accounts, &config, Arc::new(|| 1_800_000_000_000)).await?;
    let client = Client { address, accounts: &accounts };
    client.call("POST", "/documents/v1/rooms", "alice", &create_body("notes", true)?).await?;
    // Setup avoids deadline-bound REST calls so a loaded machine cannot time them out: the
    // version and the later edit go through `with_room` and the socket, which have no deadline.
    let version = publish_version(&server, "notes", "Initial").await?;
    let (mut socket, authenticated) = connect(address, "notes", &accounts).await?;
    let frame = payload(&authenticated)["frame"].as_str().ok_or("frame")?.to_owned();
    let registered = request(&mut socket, "register", json!({"kind":"register"})).await?;
    let writer = payload(&registered)["registration"]["lease"]["writer"]
        .as_str()
        .ok_or("writer")?
        .to_owned();
    let mut replica: RichReplica = profile()?.join_frame("notes".into(), writer, &frame)?;
    replica.apply(vec![Command::InsertText(InsertText {
        block: "body".into(),
        offset: 0,
        text: "Edited ".into(),
    })])?;
    let groups: Value =
        serde_json::from_str(&replica.writer_groups_guarded(&replica.observe()?, "0")?)?;
    let submitted =
        request(&mut socket, "submit", json!({"kind":"submit","group":groups["groups"][0]}))
            .await?;
    assert_eq!(payload(&submitted)["kind"], "durable");
    let base = current_revision(&server).await?;

    // Another transaction holds the room well past the handler deadline.
    let holder = server.clone();
    let (held, holding) = tokio::sync::oneshot::channel();
    let hold = tokio::spawn(async move {
        holder
            .with_room("notes", move |_| {
                let _ = held.send(());
                std::thread::sleep(Duration::from_millis(4000));
                Ok(())
            })
            .await
    });
    holding.await?;
    let (status, timed_out) = client
        .call(
            "POST",
            &format!("/documents/v1/rooms/notes/versions/{version}/restore"),
            "alice",
            &json!({"baseRevision":base}),
        )
        .await?;
    assert_eq!((status, timed_out["code"].as_str()), (503, Some("deadline_exceeded")));
    hold.await??;

    // The restore is admitted once the room is free: clients are notified and converge, and the
    // audit log holds the real outcome, not a handler-side guess.
    // `with_room` queues behind the restore's transaction, so this reads its result.
    let mut target = None;
    for _ in 0..100 {
        let now = current_revision(&server).await?;
        if now != base {
            target = Some(now);
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let target = target.ok_or("restore never landed")?;
    let mut converged = false;
    for _ in 0..64 {
        let message = next(&mut socket).await?;
        if let Some(frame) = payload(&message)["frame"].as_str() {
            replica.receive_frame(frame)?;
            if json!(replica.causal_version()) == target {
                converged = true;
                break;
            }
        }
    }
    assert!(converged, "connected client was not notified of the late restore");
    let mut outcomes = Vec::new();
    for _ in 0..50 {
        outcomes = audit_records(&directory)?
            .iter()
            .filter_map(|r| r["outcome"].as_str().map(str::to_owned))
            .collect();
        if outcomes.len() == 2 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!(outcomes, ["started", "restored"]);
    assert_eq!(audit_records(&directory)?[1]["toRevision"], audited(&target));
    Ok(())
}

// ---- Per-tenant quotas -------------------------------------------------------------------------

fn quota_config(tenants: &Value) -> Value {
    let mut config = api_config(&json!({}));
    config["creators"] = json!(["alice", "bob", "mallory"]);
    config["tenants"] = tenants.clone();
    config
}
fn refused(quota: &str) -> Value {
    json!({"kind":"error","code":"quota_exceeded","quota":quota})
}
async fn usage(client: &Client<'_>, principal: &str) -> Result<Value> {
    let (status, usage) =
        client.call("GET", "/documents/v1/usage", principal, &Value::Null).await?;
    if status != 200 {
        return Err(format!("usage status {status}: {usage}").into());
    }
    Ok(usage)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn tenant_room_quota_is_shared_by_a_group_freed_by_archival_and_counted() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let tenants = json!({"defaults":{"maxRooms":1},
        "groups":[{"id":"acme","principals":["alice","bob"],"limits":{"maxRooms":2}}]});
    let (_server, address) = serve(&directory, &accounts, &quota_config(&tenants)).await?;
    let client = Client { address, accounts: &accounts };
    let create = |principal: &'static str, room: &'static str| {
        let client = &client;
        async move {
            client.call("POST", "/documents/v1/rooms", principal, &create_body(room, false)?).await
        }
    };
    // Two principals of one group share its room quota: at the limit succeeds, one over refuses.
    assert_eq!(create("alice", "one").await?.0, 201);
    assert_eq!(create("bob", "two").await?.0, 201);
    assert_eq!(create("alice", "three").await?, (403, refused("rooms")));
    assert_eq!(create("bob", "three").await?, (403, refused("rooms")));
    // An unlisted principal is its own tenant with the default limits.
    assert_eq!(create("mallory", "four").await?.0, 201);
    assert_eq!(create("mallory", "five").await?, (403, refused("rooms")));
    let acme = usage(&client, "bob").await?;
    assert_eq!(acme["format"], json!("breditor/relay-tenant-usage"));
    assert_eq!(acme["tenant"], json!("acme"));
    assert_eq!(acme["limits"]["maxRooms"], json!(2));
    assert_eq!(acme["usage"]["rooms"], json!(2));
    assert!(acme["usage"]["storedBytes"].as_u64().is_some_and(|bytes| bytes > 0));
    assert_eq!(acme["refusals"], json!({"rooms":2,"bytes":0,"connections":0,"requests":0}));
    let own = usage(&client, "mallory").await?;
    assert_eq!(own["tenant"], json!("principal:mallory"));
    assert_eq!(
        (own["usage"]["rooms"].clone(), own["refusals"]["rooms"].clone()),
        (json!(1), json!(1))
    );
    // The all-tenant listing is for administrators only.
    assert_eq!(
        client.call("GET", "/documents/v1/tenants/usage", "alice", &Value::Null).await?.0,
        403
    );
    let (status, all) =
        client.call("GET", "/documents/v1/tenants/usage", "admin", &Value::Null).await?;
    assert_eq!(status, 200);
    let ids: Vec<&str> = all["tenants"]
        .as_array()
        .ok_or("tenants")?
        .iter()
        .filter_map(|t| t["tenant"].as_str())
        .collect();
    assert!(ids.contains(&"acme") && ids.contains(&"principal:mallory"), "{all}");
    // Archived rooms no longer count.
    assert_eq!(
        client.call("DELETE", "/documents/v1/rooms/one", "alice", &Value::Null).await?.0,
        200
    );
    assert_eq!(usage(&client, "alice").await?["usage"]["rooms"], json!(1));
    assert_eq!(create("alice", "three").await?.0, 201);
    // Invalid tenant configurations are refused.
    for tenants in [
        json!({"groups":[{"id":"acme","principals":["alice"],"limits":{"maxRooms":1,"extra":1}}]}),
        json!({"groups":[{"id":"a","principals":["alice"]},{"id":"b","principals":["alice"]}]}),
        json!({"groups":[{"id":"Not_An_Id","principals":["alice"]}]}),
        json!({"defaults":{"maxConnections":0}}),
        json!({"defaults":{"requestsPerMinute":100_001}}),
        json!({"surprise":true}),
    ] {
        assert!(
            DocumentServerConfiguration::from_json(&quota_config(&tenants).to_string()).is_err(),
            "{tenants}"
        );
    }
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn tenant_byte_quota_refuses_injection_creation_and_asset_upload_once_reached() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let limit = 64 * 1024;
    let tenants = json!({"defaults":{"maxStoredBytes":limit}});
    let (_server, address) = serve(&directory, &accounts, &quota_config(&tenants)).await?;
    let client = Client { address, accounts: &accounts };
    assert_eq!(
        client.call("POST", "/documents/v1/rooms", "alice", &create_body("notes", true)?).await?.0,
        201
    );
    let bob = "/documents/v1/rooms/notes/members/bob";
    assert_eq!(client.call("PUT", bob, "alice", &json!({"role":"reader"})).await?.0, 200);
    // A connected editor can register a writer while the tenant is below its quota.
    let (mut socket, reply) = connect(address, "notes", &accounts).await?;
    assert_eq!(payload(&reply)["kind"], json!("authenticated"));
    let registered = request(&mut socket, "r1", json!({"kind":"register"})).await?;
    assert_eq!(payload(&registered)["kind"], json!("registered"));
    // Inject until the measured size reaches the quota: every write admitted below it succeeds,
    // the first one at or above it is refused.
    let mut admitted = 0;
    loop {
        let stored =
            usage(&client, "alice").await?["usage"]["storedBytes"].as_u64().ok_or("bytes")?;
        let base = revision(&client, "notes").await?;
        let text = "x".repeat(4096);
        let body = json!({"baseRevision":base,"commands":[serde_json::to_value(Command::InsertText(InsertText{block:"body".into(),offset:0,text}))?]});
        let (status, reply) =
            client.call("POST", "/documents/v1/rooms/notes/injections", "alice", &body).await?;
        if stored < limit {
            assert_eq!((status, reply["kind"].as_str()), (200, Some("injected")), "{stored}");
            admitted += 1;
            assert!(admitted < 64, "the log never reached the quota");
        } else {
            assert_eq!((status, reply), (403, refused("bytes")));
            break;
        }
    }
    assert!(admitted > 0);
    // Room creation and raster uploads are refused the same way (before reading any image bytes).
    assert_eq!(
        client.call("POST", "/documents/v1/rooms", "alice", &create_body("more", false)?).await?,
        (403, refused("bytes"))
    );
    let origin = format!("origin: {ORIGIN}\r\n");
    let asset = format!("/rooms/notes/assets/sha256:{}", "0".repeat(64));
    assert_eq!(
        client.raw("PUT", &asset, Some("alice"), &origin, b"not an image").await?,
        (403, refused("bytes"))
    );
    // Version restore and service-access grants append to the log too.
    let restore = "/documents/v1/rooms/notes/versions/v1/restore";
    let base = revision(&client, "notes").await?;
    assert_eq!(
        client.call("POST", restore, "alice", &json!({"baseRevision":base})).await?,
        (403, refused("bytes"))
    );
    let access = "/documents/v1/rooms/notes/service-access";
    assert_eq!(
        client.call("PUT", access, "alice", &json!({"editor":false})).await?,
        (403, refused("bytes"))
    );
    // Member changes: a non-owner learns nothing about the quota (plain permission denial), a
    // grant is refused at the limit, but revoking access is never blocked by storage.
    let denied = client.call("PUT", bob, "bob", &json!({"role":"editor"})).await?;
    assert_eq!((denied.0, denied.1["code"].clone()), (403, json!("permission_denied")));
    assert_eq!(
        client.call("PUT", bob, "alice", &json!({"role":"editor"})).await?,
        (403, refused("bytes"))
    );
    let revoked = client.call("PUT", bob, "alice", &json!({"role":null})).await?;
    assert_eq!(revoked.0, 200);
    assert!(
        revoked.1["members"]
            .as_array()
            .is_some_and(|members| members.iter().all(|m| m["principal"] != "bob"))
    );
    // Every socket request that can append to the log is refused before it runs (writer
    // registration, edits, review frames, suggestion publication); reads still work.
    for (id, request) in [
        ("w1", json!({"kind":"register"})),
        ("w2", json!({"kind":"submit","group":"opaque"})),
        ("w3", json!({"kind":"reviewSubmit","frame":"opaque"})),
        ("w4", json!({"kind":"suggestionPublish","binding":"lane","packet":"opaque"})),
    ] {
        let reply = self::request(&mut socket, id, request).await?;
        assert_eq!(payload(&reply), &refused("bytes"), "{id}");
    }
    let synced = request(&mut socket, "read", json!({"kind":"sync"})).await?;
    assert_eq!(payload(&synced)["kind"], json!("catchup"));
    let after = usage(&client, "alice").await?;
    assert_eq!(after["refusals"]["bytes"], json!(10));
    assert!(after["usage"]["storedBytes"].as_u64().is_some_and(|bytes| bytes >= limit));
    // Another tenant is unaffected.
    assert_eq!(
        client.call("POST", "/documents/v1/rooms", "bob", &create_body("bobs", false)?).await?.0,
        201
    );
    Ok(())
}

async fn connect_as(
    address: SocketAddr,
    room: &str,
    accounts: &Accounts,
    principal: &str,
) -> Result<(Socket, Value)> {
    let mut request = format!("ws://{address}/rooms/{room}/ws").into_client_request()?;
    request.headers_mut().insert("origin", ORIGIN.parse()?);
    let (mut socket, _) = tokio_tungstenite::connect_async(request).await?;
    let reply = self::request(
        &mut socket,
        "auth",
        json!({"kind":"authenticate","principal":principal,"token":accounts.token(principal),"capabilities":[]}),
    )
    .await?;
    Ok((socket, reply))
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn tenant_connection_quota_refuses_sockets_and_releases_on_close() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let tenants = json!({"groups":[{"id":"acme","principals":["alice","bob"],"limits":{"maxConnections":2}}]});
    let (server, address) = serve(&directory, &accounts, &quota_config(&tenants)).await?;
    let client = Client { address, accounts: &accounts };
    assert_eq!(
        client.call("POST", "/documents/v1/rooms", "alice", &create_body("notes", false)?).await?.0,
        201
    );
    server.with_room("notes", |room| room.grant("alice", "bob", Some(Role::Editor))).await?;
    let (first, reply) = connect(address, "notes", &accounts).await?;
    assert_eq!(payload(&reply)["kind"], json!("authenticated"));
    let (_second, reply) = connect_as(address, "notes", &accounts, "bob").await?;
    assert_eq!(payload(&reply)["kind"], json!("authenticated"));
    // The group's third socket is refused with the socket protocol's error reply.
    let (_third, reply) = connect(address, "notes", &accounts).await?;
    assert_eq!(payload(&reply), &refused("connections"));
    let counted = usage(&client, "alice").await?;
    assert_eq!(counted["usage"]["connections"], json!(2));
    assert_eq!(counted["refusals"]["connections"], json!(1));
    // Closing a socket releases its slot.
    let mut first = first;
    first.close(None).await?;
    drop(first);
    let mut released = false;
    for _ in 0..100 {
        if usage(&client, "alice").await?["usage"]["connections"] == json!(1) {
            released = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert!(released, "closing a socket releases the tenant slot");
    let (_again, reply) = connect(address, "notes", &accounts).await?;
    assert_eq!(payload(&reply)["kind"], json!("authenticated"));
    // Another tenant has its own budget.
    assert_eq!(usage(&client, "mallory").await?["usage"]["connections"], json!(0));
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn tenant_request_rate_is_limited_with_retry_after_and_recovers_on_the_injected_clock()
-> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let tenants = json!({"defaults":{"requestsPerMinute":60,"requestBurst":2}});
    let (server, address) = serve(&directory, &accounts, &quota_config(&tenants)).await?;
    let now = Arc::new(AtomicU64::new(0));
    let clock = now.clone();
    server.set_quota_clock(Arc::new(move || clock.load(Ordering::Relaxed)));
    let client = Client { address, accounts: &accounts };
    let rooms = || client.exchange("GET", "/documents/v1/rooms", Some("mallory"), "", b"");
    assert_eq!(rooms().await?.0, 200);
    assert_eq!(rooms().await?.0, 200);
    let (status, head, body) = rooms().await?;
    assert_eq!(status, 429);
    assert_eq!(
        body,
        json!({"kind":"error","code":"rate_limited","quota":"requests","retryAfter":1})
    );
    assert!(head.contains("\r\nretry-after: 1"), "{head}");
    // Unauthenticated calls are refused before the bucket and do not spend it; other tenants
    // have their own buckets.
    assert_eq!(client.raw("GET", "/documents/v1/rooms", None, "", b"").await?.0, 403);
    assert_eq!(client.call("GET", "/documents/v1/rooms", "bob", &Value::Null).await?.0, 200);
    // Socket opens spend the same bucket.
    assert_eq!(
        client.call("POST", "/documents/v1/rooms", "alice", &create_body("notes", false)?).await?.0,
        201
    );
    assert_eq!(client.call("GET", "/documents/v1/rooms", "alice", &Value::Null).await?.0, 200);
    let (_socket, reply) = connect(address, "notes", &accounts).await?;
    assert_eq!(payload(&reply)["code"], json!("rate_limited"));
    // One token refills after a second of injected time.
    now.store(999, Ordering::Relaxed);
    assert_eq!(rooms().await?.0, 429);
    now.store(1_000, Ordering::Relaxed);
    assert_eq!(rooms().await?.0, 200);
    now.store(120_000, Ordering::Relaxed);
    let counted = usage(&client, "mallory").await?;
    assert_eq!(counted["refusals"]["requests"], json!(2));
    assert_eq!(counted["usage"]["requestsInWindow"], json!(1));
    assert_eq!(usage(&client, "alice").await?["refusals"]["requests"], json!(1));
    // Asset uploads spend the bucket right after authentication, before the body is used.
    now.store(10_000_000, Ordering::Relaxed);
    let origin = format!("origin: {ORIGIN}\r\n");
    let asset = format!("/rooms/notes/assets/sha256:{}", "0".repeat(64));
    for _ in 0..2 {
        let (status, _, _) = client.exchange("PUT", &asset, Some("alice"), &origin, b"x").await?;
        assert_ne!(status, 429);
    }
    let (status, head, body) = client.exchange("PUT", &asset, Some("alice"), &origin, b"x").await?;
    assert_eq!((status, body["code"].as_str()), (429, Some("rate_limited")));
    assert!(head.contains("\r\nretry-after: 1"), "{head}");
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn without_tenants_nothing_is_enforced_beyond_the_global_limits() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let mut config = api_config(&json!({}));
    config["limits"]["maxRooms"] = json!(70);
    let (server, address) = serve(&directory, &accounts, &config).await?;
    // A frozen clock: an enforced bucket would never refill.
    server.set_quota_clock(Arc::new(|| 0));
    let client = Client { address, accounts: &accounts };
    // One backend principal may own every room the global budget allows.
    for n in 0..70 {
        let room = format!("room-{n}");
        let (status, reply) = client
            .call("POST", "/documents/v1/rooms", "alice", &create_body(&room, false)?)
            .await?;
        assert_eq!(status, 201, "{room}: {reply}");
    }
    assert_eq!(
        client.call("POST", "/documents/v1/rooms", "alice", &create_body("over", false)?).await?,
        (507, json!({"kind":"error","code":"room_budget"}))
    );
    // Far more calls than any default burst, without a refill: never rate-limited.
    for _ in 0..700 {
        assert_eq!(
            client.call("GET", "/documents/v1/rooms/room-0", "alice", &Value::Null).await?.0,
            200
        );
    }
    let counted = usage(&client, "alice").await?;
    assert_eq!(counted["enforced"], json!(false));
    assert_eq!(counted["limits"]["maxRooms"], json!(70));
    assert_eq!(counted["usage"]["rooms"], json!(70));
    assert_eq!(counted["refusals"], json!({"rooms":0,"bytes":0,"connections":0,"requests":0}));
    Ok(())
}

// ---- Isolated decode (`isolation.decode`) ----

fn isolated_config(deadline_millis: u64) -> Value {
    let mut config = api_config(&json!({}));
    config["isolation"] = json!({"decode":true,"deadlineMillis":deadline_millis});
    config
}
fn serve_isolated_with(
    directory: &Directory,
    accounts: &Accounts,
    config: &Value,
    executable: PathBuf,
) -> Result<DocumentServer> {
    Ok(DocumentServer::open(
        &directory.0,
        Authentication::from_json(&accounts.json)?,
        DocumentServerConfiguration::from_json(&config.to_string())?
            .with_decode_worker(executable)?,
    )?)
}
async fn listen(server: &DocumentServer) -> Result<SocketAddr> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let address = listener.local_addr()?;
    let router = server.router();
    tokio::spawn(async move {
        let _ = axum::serve(listener, router).await;
    });
    Ok(address)
}
fn relay_executable() -> PathBuf {
    PathBuf::from(env!("CARGO_BIN_EXE_breditor-collab-relay"))
}
fn png() -> Result<Vec<u8>> {
    let mut out = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(2, 3).write_to(&mut out, image::ImageFormat::Png)?;
    Ok(out.into_inner())
}

/// One raw `PUT` of encoded image bytes with an explicit media type, as alice from [`ORIGIN`].
async fn upload(
    client: &Client<'_>,
    path: &str,
    mime: &str,
    bytes: &[u8],
) -> Result<(u16, String, Value)> {
    let mut stream = TcpStream::connect(client.address).await?;
    let head = format!(
        "PUT {path} HTTP/1.1\r\nhost: 127.0.0.1\r\nconnection: close\r\norigin: {ORIGIN}\r\nauthorization: Bearer {}\r\nx-breditor-principal: alice\r\ncontent-type: {mime}\r\ncontent-length: {}\r\n\r\n",
        client.accounts.token("alice"),
        bytes.len()
    );
    let mut request = head.into_bytes();
    request.extend_from_slice(bytes);
    stream.write_all(&request).await?;
    let mut response = Vec::new();
    stream.read_to_end(&mut response).await?;
    let text = String::from_utf8_lossy(&response);
    let status = text.split_whitespace().nth(1).ok_or("status")?.parse()?;
    let (head, body) = text.split_once("\r\n\r\n").unwrap_or((&text, ""));
    Ok((status, head.to_ascii_lowercase(), serde_json::from_str(body).unwrap_or(Value::Null)))
}

/// Every decode path a caller can reach, in order; returns status, whether the response is
/// `no-store`, and the body of each response.
async fn decode_scenario(client: &Client<'_>) -> Result<Vec<(u16, bool, Value)>> {
    let mut results = Vec::new();
    let mut push = |(status, head, body): (u16, String, Value)| {
        results.push((status, head.contains("cache-control: no-store"), body));
    };
    let post = |body: &Value| serde_json::to_vec(body);
    let create = "/documents/v1/rooms";
    push(
        client
            .exchange("POST", create, Some("alice"), "", &post(&create_body("notes", true)?)?)
            .await?,
    );
    let mut wrong_fingerprint = create_body("bad-fingerprint", false)?;
    wrong_fingerprint["document"]["schemaFingerprint"] = json!("0".repeat(64));
    let mut wrong_configuration = create_body("bad-configuration", false)?;
    wrong_configuration["configuration"] = json!({"format":"nope"});
    let mut unknown_version = create_body("bad-version", false)?;
    unknown_version["languageVersion"] = json!(9);
    let mut standard_v1 = create_body("bad-standard", false)?;
    standard_v1["languageVersion"] = json!(1);
    standard_v1["standard"] = json!(true);
    let mut bad_root = create_body("bad-root", false)?;
    bad_root["document"]["root"] = json!(5);
    let mut mismatched = create_body("bad-profile", false)?;
    mismatched["languageVersion"] = json!(2);
    let mut bad_owner_room = create_body("bad-unknown-field", false)?;
    bad_owner_room["extra"] = json!(true);
    for body in
        [wrong_fingerprint, wrong_configuration, unknown_version, standard_v1, bad_root, mismatched]
    {
        push(client.exchange("POST", create, Some("alice"), "", &post(&body)?).await?);
    }
    // Refused by the parent's envelope parse before any worker runs.
    push(client.exchange("POST", create, Some("alice"), "", &post(&bad_owner_room)?).await?);
    let (_, _, snapshot) =
        client.exchange("GET", "/documents/v1/rooms/notes", Some("alice"), "", b"").await?;
    let base = snapshot["revision"].clone();
    let inject = "/documents/v1/rooms/notes/injections";
    let mut many = injection(&base)?;
    let first = many["commands"][0].clone();
    many["commands"] = json!([first.clone(), first.clone(), first.clone(), first.clone(), first]);
    let mut empty = injection(&base)?;
    empty["commands"] = json!([]);
    let foreign =
        json!({"baseRevision":base,"commands":[{"kind":"change_document_layout_v1","data":{}}]});
    let malformed =
        json!({"baseRevision":base,"commands":[{"kind":"insert_text","data":{"bogus":1}}]});
    for body in [many, empty, foreign, malformed] {
        push(client.exchange("POST", inject, Some("alice"), "", &post(&body)?).await?);
    }
    push(client.exchange("POST", inject, Some("alice"), "", &post(&injection(&base)?)?).await?);
    push(client.exchange("GET", "/documents/v1/rooms/notes", Some("alice"), "", b"").await?);
    for bytes in [png()?, b"not an image".to_vec()] {
        let asset =
            format!("/rooms/notes/assets/{}", breditor_collab_relay::assets::asset_id(&bytes));
        push(upload(client, &asset, "image/png", &bytes).await?);
    }
    Ok(results)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn isolated_decode_answers_exactly_like_in_process_decode_and_counts_outcomes() -> Result {
    let accounts = Accounts::new()?;
    let in_process = Directory::new()?;
    let (_plain, address) = serve(&in_process, &accounts, &api_config(&json!({}))).await?;
    let plain = Client { address, accounts: &accounts };
    let expected = decode_scenario(&plain).await?;
    assert_eq!(
        plain.call("GET", "/documents/v1/workers", "admin", &Value::Null).await?,
        (200, json!({"kind":"workers","isolation":{"decode":false}}))
    );

    let isolated_directory = Directory::new()?;
    let isolated = serve_isolated_with(
        &isolated_directory,
        &accounts,
        &isolated_config(10_000),
        relay_executable(),
    )?;
    let address = listen(&isolated).await?;
    let client = Client { address, accounts: &accounts };
    let observed = decode_scenario(&client).await?;
    assert_eq!(observed.len(), expected.len());
    for (index, (observed, expected)) in observed.iter().zip(&expected).enumerate() {
        assert_eq!(observed, expected, "request {index}");
    }
    // The scenario really exercised admissions and each refusal class.
    let codes: Vec<(u16, &Value)> = expected.iter().map(|(s, _, b)| (*s, &b["code"])).collect();
    assert_eq!(codes[0].0, 201);
    assert!(codes[1..8].iter().all(|(status, _)| *status == 400), "{codes:?}");
    assert_eq!(codes[8].1, "command_budget");
    assert_eq!(codes[9].1, "command_budget");
    assert_eq!(codes[10].1, "command_not_injectable");
    assert_eq!(codes[11].1, "invalid_request");
    assert_eq!(expected[12].2["kind"], "injected");
    assert_eq!(expected[13].2["document"]["root"]["children"][0]["children"][0]["text"], "Final");
    assert_eq!((expected[14].0, expected[15].0), (200, 400));

    assert_eq!(client.call("GET", "/documents/v1/workers", "alice", &Value::Null).await?.0, 403);
    let (status, workers) =
        client.call("GET", "/documents/v1/workers", "admin", &Value::Null).await?;
    assert_eq!(status, 200);
    assert_eq!(workers["isolation"], json!({"decode":true,"deadlineMillis":10_000}));
    let counters = |admitted: u64, refused: u64| json!({"admitted":admitted,"refused":refused,"timedOut":0,"failed":0});
    // Seven creations reached the worker (the unknown-field envelope never did).
    assert_eq!(workers["create"], counters(1, 6));
    assert_eq!(workers["inject"], counters(1, 4));
    assert_eq!(workers["raster"], counters(1, 1));
    Ok(())
}

#[test]
fn isolation_configuration_is_strict_and_needs_an_absolute_worker() -> Result {
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
    let _guard = runtime.enter();
    let accounts = Accounts::new()?;
    for isolation in [
        json!({"decode":true,"unknown":1}),
        json!({"decode":true,"deadlineMillis":50}),
        json!({"decode":true,"deadlineMillis":10_001}),
        json!({"decode":true,"deadlineMillis":15_000}),
        json!({"decode":"yes"}),
    ] {
        let mut config = api_config(&json!({}));
        config["isolation"] = isolation.clone();
        assert!(
            DocumentServerConfiguration::from_json(&config.to_string()).is_err(),
            "{isolation}"
        );
    }
    let parsed = DocumentServerConfiguration::from_json(&isolated_config(1_000).to_string())?;
    assert!(parsed.decode_isolation());
    assert!(parsed.clone().with_decode_worker(PathBuf::from("relative/relay")).is_err());
    // `isolation.decode` without a worker executable refuses to open.
    let directory = Directory::new()?;
    assert!(
        DocumentServer::open(&directory.0, Authentication::from_json(&accounts.json)?, parsed)
            .is_err()
    );
    // Absent `isolation` keeps it off.
    let plain = DocumentServerConfiguration::from_json(&api_config(&json!({})).to_string())?;
    assert!(!plain.decode_isolation());
    Ok(())
}

/// A stand-in worker executable for fault tests.
#[cfg(unix)]
fn stub_worker(directory: &Directory, name: &str, body: &str) -> Result<PathBuf> {
    use std::{io::Write, os::unix::fs::OpenOptionsExt};
    let path = directory.0.join(name);
    let mut file = fs::OpenOptions::new().write(true).create_new(true).mode(0o700).open(&path)?;
    file.write_all(format!("#!/bin/sh\n{body}\n").as_bytes())?;
    Ok(path)
}
/// A room the parent can inject into, created directly so no worker is involved.
fn seeded_room(directory: &Directory) -> Result {
    let configuration = configuration();
    let document = document(&profile()?).to_string();
    let mut room = breditor_collab_relay::Room::create_language_v4(
        &directory.0.join("notes.log"),
        &configuration,
        &document,
        "alice",
    )?;
    room.grant("alice", "service:documents", Some(Role::Editor))?;
    Ok(())
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_hanging_worker_is_killed_at_the_deadline_and_nothing_is_created_or_applied() -> Result {
    let accounts = Accounts::new()?;
    let stubs = Directory::new()?;
    let worker =
        stub_worker(&stubs, "hang", "printf '%s\\n' \"$$\" >> \"$0.pids\"\nexec /bin/sleep 30")?;
    let directory = Directory::new()?;
    seeded_room(&directory)?;
    let server =
        serve_isolated_with(&directory, &accounts, &isolated_config(1_500), worker.clone())?;
    let address = listen(&server).await?;
    let client = Client { address, accounts: &accounts };
    let started = std::time::Instant::now();
    let (status, body) =
        client.call("POST", "/documents/v1/rooms", "alice", &create_body("fresh", false)?).await?;
    let elapsed = started.elapsed();
    assert_eq!((status, &body), (503, &json!({"kind":"error","code":"decode_unavailable"})));
    assert!(
        elapsed >= Duration::from_millis(1_500) && elapsed < Duration::from_secs(10),
        "{elapsed:?}"
    );
    assert!(!directory.0.join("fresh.log").exists(), "no room file after a timed-out decode");
    assert_eq!(server.rooms(), vec!["notes".to_owned()]);
    let (_, snapshot) =
        client.call("GET", "/documents/v1/rooms/notes", "alice", &Value::Null).await?;
    let base = snapshot["revision"].clone();
    let (status, body) = client
        .call("POST", "/documents/v1/rooms/notes/injections", "alice", &injection(&base)?)
        .await?;
    assert_eq!((status, body["code"].as_str()), (503, Some("decode_unavailable")));
    assert_eq!(
        client.call("GET", "/documents/v1/rooms/notes", "alice", &Value::Null).await?.1["revision"],
        base
    );
    // Every worker was reaped: none of the recorded processes still exists.
    let pids = fs::read_to_string(worker.with_extension("pids"))?;
    let pids: Vec<&str> = pids.lines().collect();
    let (_, workers) = client.call("GET", "/documents/v1/workers", "admin", &Value::Null).await?;
    assert_eq!(pids.len(), 2, "{pids:?} {workers}");
    for pid in pids {
        let probe = std::process::Command::new("/bin/kill").args(["-0", pid]).output()?;
        assert!(!probe.status.success(), "worker {pid} still exists");
    }
    let (_, workers) = client.call("GET", "/documents/v1/workers", "admin", &Value::Null).await?;
    assert_eq!(workers["create"], json!({"admitted":0,"refused":0,"timedOut":1,"failed":0}));
    assert_eq!(workers["inject"], json!({"admitted":0,"refused":0,"timedOut":1,"failed":0}));
    Ok(())
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn crashing_garbage_and_oversized_workers_are_unavailable_and_the_parent_keeps_serving()
-> Result {
    let accounts = Accounts::new()?;
    let stubs = Directory::new()?;
    let directory = Directory::new()?;
    seeded_room(&directory)?;
    let mut servers = Vec::new();
    for (name, body) in [
        ("crash", "kill -SEGV $$"),
        ("exit", "cat > /dev/null\nexit 70"),
        ("garbage", "cat > /dev/null\nprintf 'not a receipt'"),
        ("oversized", "cat > /dev/null\nhead -c 100000 /dev/zero"),
        ("unknown", "cat > /dev/null\nprintf '{\"status\":\"refused\",\"code\":\"other\"}'"),
    ] {
        servers.push((name, stub_worker(&stubs, name, body)?));
    }
    for (name, worker) in servers {
        // One server at a time owns the room lock.
        let server = loop {
            match serve_isolated_with(
                &directory,
                &accounts,
                &isolated_config(5_000),
                worker.clone(),
            ) {
                Err(error) if error.to_string().contains("locked") => {
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
                opened => break opened?,
            }
        };
        let (address, stop, served) = serve_stoppable(&server).await?;
        let client = Client { address, accounts: &accounts };
        let unavailable = (503, json!({"kind":"error","code":"decode_unavailable"}));
        assert_eq!(
            client
                .call("POST", "/documents/v1/rooms", "alice", &create_body("fresh", false)?)
                .await?,
            unavailable,
            "{name}"
        );
        let (status, snapshot) =
            client.call("GET", "/documents/v1/rooms/notes", "alice", &Value::Null).await?;
        assert_eq!(status, 200, "{name}: the parent still serves");
        let base = snapshot["revision"].clone();
        assert_eq!(
            client
                .call("POST", "/documents/v1/rooms/notes/injections", "alice", &injection(&base)?)
                .await?,
            unavailable,
            "{name}"
        );
        assert!(!directory.0.join("fresh.log").exists());
        let (_, workers) =
            client.call("GET", "/documents/v1/workers", "admin", &Value::Null).await?;
        let failed = json!({"admitted":0,"refused":0,"timedOut":0,"failed":1});
        assert_eq!((&workers["create"], &workers["inject"]), (&failed, &failed), "{name}");
        let _ = stop.send(());
        served.await??;
        drop(server);
    }
    Ok(())
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn raster_and_decode_workers_share_one_server_wide_child_budget() -> Result {
    let accounts = Accounts::new()?;
    let stubs = Directory::new()?;
    let worker =
        stub_worker(&stubs, "hang", "printf '%s\\n' \"$$\" >> \"$0.pids\"\nexec /bin/sleep 30")?;
    let directory = Directory::new()?;
    seeded_room(&directory)?;
    let mut config = isolated_config(1_000);
    config["limits"]["concurrentOperations"] = json!(1);
    let server = serve_isolated_with(&directory, &accounts, &config, worker.clone())?;
    let address = listen(&server).await?;
    let client = Client { address, accounts: &accounts };
    let bytes = png()?;
    let asset = format!("/rooms/notes/assets/{}", breditor_collab_relay::assets::asset_id(&bytes));
    let pids = worker.with_extension("pids");
    let started = std::time::Instant::now();
    let (first, second, live) = tokio::join!(
        upload(&client, &asset, "image/png", &bytes),
        upload(&client, &asset, "image/png", &bytes),
        async {
            // Both uploads are past their transfer slots by now; only one child may exist.
            tokio::time::sleep(Duration::from_millis(700)).await;
            fs::read_to_string(&pids).map(|text| text.lines().count())
        }
    );
    assert_eq!(live?, 1, "a second raster child was spawned beyond concurrentOperations=1");
    assert_eq!((first?.0, second?.0), (503, 503));
    assert!(started.elapsed() >= Duration::from_secs(2), "the second child waited for the first");
    let recorded = fs::read_to_string(&pids)?;
    assert_eq!(recorded.lines().count(), 2);
    for pid in recorded.lines() {
        let probe = std::process::Command::new("/bin/kill").args(["-0", pid]).output()?;
        assert!(!probe.status.success(), "worker {pid} still exists");
    }
    let (_, workers) = client.call("GET", "/documents/v1/workers", "admin", &Value::Null).await?;
    assert_eq!(workers["raster"], json!({"admitted":0,"refused":0,"timedOut":2,"failed":0}));
    Ok(())
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_unavailable_decode_releases_the_room_reservation() -> Result {
    let accounts = Accounts::new()?;
    let stubs = Directory::new()?;
    // Crashes the first time, then behaves as the real relay worker.
    let worker = stub_worker(
        &stubs,
        "once",
        &format!(
            "if [ -e \"$0.used\" ]; then exec '{}' \"$@\"; fi\n: > \"$0.used\"\nexit 70",
            relay_executable().display()
        ),
    )?;
    let directory = Directory::new()?;
    let server = serve_isolated_with(&directory, &accounts, &isolated_config(10_000), worker)?;
    let address = listen(&server).await?;
    let client = Client { address, accounts: &accounts };
    let body = create_body("fresh", false)?;
    assert_eq!(client.call("POST", "/documents/v1/rooms", "alice", &body).await?.0, 503);
    assert!(!directory.0.join("fresh.log").exists());
    // The same name is free again: the reservation did not outlive the failed decode.
    let (status, created) = client.call("POST", "/documents/v1/rooms", "alice", &body).await?;
    assert_eq!((status, created["kind"].as_str()), (201, Some("created")), "{created}");
    let (_, workers) = client.call("GET", "/documents/v1/workers", "admin", &Value::Null).await?;
    assert_eq!(workers["create"], json!({"admitted":1,"refused":0,"timedOut":0,"failed":1}));
    Ok(())
}

fn members(owner: &str, rest: &[(&str, &str)]) -> Value {
    let mut all: Vec<(&str, &str)> = rest.to_vec();
    all.push((owner, "owner"));
    all.sort_unstable();
    let list: Vec<Value> = all.iter().map(|(p, r)| json!({"principal":p,"role":r})).collect();
    json!({"format":"breditor/relay-room-members","formatVersion":1,"room":"notes",
        "owner":owner,"members":list})
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn members_are_listed_to_members_and_only_the_owner_changes_roles_and_revocation_closes_sockets()
-> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let (_server, address) = serve(&directory, &accounts, &api_config(&json!({}))).await?;
    let client = Client { address, accounts: &accounts };
    client.call("POST", "/documents/v1/rooms", "alice", &create_body("notes", true)?).await?;
    let list = "/documents/v1/rooms/notes/members";
    let bob = "/documents/v1/rooms/notes/members/bob";
    // The owner lists; the granted service principal is shown; a non-member is denied.
    let (status, listed) = client.call("GET", list, "alice", &Value::Null).await?;
    assert_eq!(status, 200);
    assert_eq!(listed, members("alice", &[("service:documents", "editor")]));
    let (status, denied) = client.call("GET", list, "bob", &Value::Null).await?;
    assert_eq!((status, denied["code"].as_str()), (403, Some("permission_denied")));
    assert_eq!(
        client.call("GET", "/documents/v1/rooms/gone/members", "alice", &Value::Null).await?.0,
        404
    );
    // Grant Editor, then Reader; each answer and the listing reflect it; repeats are idempotent.
    let (status, granted) = client.call("PUT", bob, "alice", &json!({"role":"editor"})).await?;
    assert_eq!(status, 200);
    let expected = members("alice", &[("bob", "editor"), ("service:documents", "editor")]);
    assert_eq!(granted, expected);
    assert_eq!(client.call("PUT", bob, "alice", &json!({"role":"editor"})).await?, (200, expected));
    let (status, granted) = client.call("PUT", bob, "alice", &json!({"role":"reader"})).await?;
    assert_eq!(status, 200);
    let expected = members("alice", &[("bob", "reader"), ("service:documents", "editor")]);
    assert_eq!(granted, expected);
    assert_eq!(client.call("GET", list, "bob", &Value::Null).await?, (200, expected));
    // Readers, editors and non-members cannot change roles.
    for (actor, path) in [("bob", "/documents/v1/rooms/notes/members/mallory"), ("mallory", bob)] {
        let (status, refused) = client.call("PUT", path, actor, &json!({"role":"editor"})).await?;
        assert_eq!((status, refused["code"].as_str()), (403, Some("permission_denied")));
    }
    client
        .call(
            "PUT",
            "/documents/v1/rooms/notes/members/mallory",
            "alice",
            &json!({"role":"editor"}),
        )
        .await?;
    let (status, _) = client.call("PUT", bob, "mallory", &json!({"role":"editor"})).await?;
    assert_eq!(status, 403);
    client
        .call("PUT", "/documents/v1/rooms/notes/members/mallory", "alice", &json!({"role":null}))
        .await?;
    // The owner's own role, the service principal and malformed requests are refused.
    let own = "/documents/v1/rooms/notes/members/alice";
    let (status, refused) = client.call("PUT", own, "alice", &json!({"role":"reader"})).await?;
    assert_eq!((status, refused["code"].as_str()), (409, Some("owner_role")));
    let service = "/documents/v1/rooms/notes/members/service:documents";
    let (status, refused) = client.call("PUT", service, "alice", &json!({"role":null})).await?;
    assert_eq!((status, refused["code"].as_str()), (409, Some("service_principal")));
    for body in [json!({}), json!({"role":"owner"}), json!({"role":"reader","extra":1})] {
        let (status, refused) = client.call("PUT", bob, "alice", &body).await?;
        assert_eq!((status, refused["code"].as_str()), (400, Some("invalid_request")), "{body}");
    }
    let long = format!("/documents/v1/rooms/notes/members/{}", "x".repeat(129));
    let (status, refused) = client.call("PUT", &long, "alice", &json!({"role":"reader"})).await?;
    assert_eq!((status, refused["code"].as_str()), (400, Some("invalid_request")));
    let missing = "/documents/v1/rooms/gone/members/bob";
    assert_eq!(client.call("PUT", missing, "alice", &json!({"role":"reader"})).await?.0, 404);
    // Revocation: bob's open socket is refused and closed; his REST reads are denied.
    let (mut socket, reply) = connect_as(address, "notes", &accounts, "bob").await?;
    assert_ne!(payload(&reply)["kind"], "error", "{reply}");
    let synced = request(&mut socket, "sync", json!({"kind":"sync"})).await?;
    assert_ne!(payload(&synced)["kind"], "error", "{synced}");
    let (status, revoked) = client.call("PUT", bob, "alice", &json!({"role":null})).await?;
    assert_eq!(status, 200);
    assert_eq!(revoked, members("alice", &[("service:documents", "editor")]));
    let pushed = next(&mut socket).await?;
    assert_eq!(pushed["result"]["code"], "permission_denied", "{pushed}");
    let closed = tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            match socket.next().await {
                None | Some(Err(_) | Ok(Message::Close(_))) => return,
                Some(Ok(_)) => {}
            }
        }
    })
    .await;
    assert!(closed.is_ok(), "revoked socket stays open");
    assert_eq!(client.call("GET", "/documents/v1/rooms/notes", "bob", &Value::Null).await?.0, 403);
    assert_eq!(client.call("GET", list, "bob", &Value::Null).await?.0, 403);
    // A reconnect is refused too.
    if let Ok((mut socket, _)) = connect_as(address, "notes", &accounts, "bob").await {
        let reply = request(&mut socket, "sync", json!({"kind":"sync"})).await;
        assert!(reply.map_or(true, |r| payload(&r)["code"] == "permission_denied"));
    }
    Ok(())
}
