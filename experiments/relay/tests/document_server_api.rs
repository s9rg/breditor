//! Opt-in document server: authenticated REST reads, room creation/archival, server-side content
//! injection converging with a real connected WebSocket replica, stale refusal and signed webhooks
//! delivered to a local receiver with retries.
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
        Command, ReviewAnchorTarget, RichReplica, SharedRichProfile, VersionAssetReference,
        actions::{InsertBlocks, InsertText, RangeTextRun, ReplaceTextRange, SetHeading},
        selection::TextPoint,
    },
};
use breditor_collab_relay::{
    Error, Lease, ReviewAdmission, Role, Room,
    assets::{AssetRetentionPolicy, asset_id},
    server::{
        Authentication, ContentAddressedServerAssets, DocumentServer, DocumentServerConfiguration,
        ServerRecoveryAssetProvider, WEBHOOK_SIGNATURE_HEADER, verify_webhook_signature,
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
    time::{Duration, SystemTime},
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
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
        let request = [head.as_bytes(), body].concat();
        stream.write_all(&request).await.map_err(|e| format!("{method} {path} request: {e}"))?;
        read_http_response(stream)
            .await
            .map_err(|e| format!("{method} {path} response: {e}").into())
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

async fn read_http_response(stream: TcpStream) -> Result<(u16, Value)> {
    let mut stream = BufReader::new(stream);
    let mut head = String::new();
    while !head.ends_with("\r\n\r\n") {
        if stream.read_line(&mut head).await? == 0 {
            return Err("response ended before complete headers".into());
        }
    }
    let status = head.split_whitespace().nth(1).ok_or("status")?.parse()?;
    let length = head
        .lines()
        .filter_map(|line| line.split_once(':'))
        .find(|(name, _)| name.eq_ignore_ascii_case("content-length"))
        .map(|(_, length)| length.trim().parse::<usize>())
        .transpose()?;
    let body = if let Some(length) = length {
        // A complete length-delimited response needs no subsequent EOF from the peer.
        let mut body = vec![0; length];
        stream.read_exact(&mut body).await?;
        body
    } else {
        let mut body = Vec::new();
        stream.read_to_end(&mut body).await?;
        body
    };
    Ok((status, serde_json::from_slice(&body).unwrap_or(Value::Null)))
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

fn retention_raster(width: u32) -> Result<(String, Vec<u8>)> {
    let mut png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(width, 1).write_to(&mut png, image::ImageFormat::Png)?;
    let bytes = png.into_inner();
    Ok((asset_id(&bytes), bytes))
}

fn raster_request(accounts: &Accounts, path: &str, body: Body) -> Result<Request> {
    let mut request = rest_request(accounts, "PUT", path, Some("alice"), body)?;
    request.headers_mut().insert("origin", ORIGIN.parse()?);
    request.headers_mut().insert("content-type", "image/png".parse()?);
    Ok(request)
}

fn seed_traffic_room(directory: &Directory) -> Result {
    drop(Room::create_language_v4(
        &directory.0.join("first.log"),
        &configuration(),
        &document(&profile()?).to_string(),
        "alice",
    )?);
    Ok(())
}

async fn create_second_room(server: &DocumentServer, accounts: &Accounts) -> Result {
    let request = rest_request(
        accounts,
        "POST",
        "/documents/v1/rooms",
        Some("alice"),
        Body::from(create_body("second", false)?.to_string()),
    )?;
    assert_eq!(router_call(&mut server.router(), request).await.status(), StatusCode::CREATED);
    assert_eq!(server.rooms(), ["first", "second"]);
    Ok(())
}

fn socket_busy(error: &(dyn std::error::Error + 'static)) -> bool {
    use tokio_tungstenite::tungstenite::Error as SocketError;
    matches!(error.downcast_ref::<SocketError>(), Some(SocketError::Http(response)) if response.status() == StatusCode::SERVICE_UNAVAILABLE)
}

#[tokio::test]
async fn document_socket_budget_is_shared_between_loaded_and_new_rooms() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let mut config = api_config(&json!({}));
    config["limits"]["concurrentSockets"] = json!(1);
    seed_traffic_room(&directory)?;
    let (server, address) = serve(&directory, &accounts, &config).await?;
    create_second_room(&server, &accounts).await?;

    let (mut first, accepted) = connect(address, "first", &accounts).await?;
    assert!(payload(&accepted)["frame"].is_string());
    let registered = request(&mut first, "register", json!({"kind":"register"})).await?;
    let lease = &payload(&registered)["registration"]["lease"];
    let lease = Lease {
        writer: lease["writer"].as_str().ok_or("registered writer")?.into(),
        token: lease["token"].as_str().ok_or("registered lease token")?.into(),
    };
    let refused = connect(address, "second", &accounts).await.expect_err("host socket budget");
    assert!(socket_busy(refused.as_ref()), "{refused:?}");
    first.close(None).await?;
    drop(first);
    let (mut second, accepted) = tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            match connect(address, "second", &accounts).await {
                Err(error) if socket_busy(error.as_ref()) => {
                    tokio::time::sleep(Duration::from_millis(10)).await;
                }
                result => break result,
            }
        }
    })
    .await??;
    assert!(payload(&accepted)["frame"].is_string());
    assert!(matches!(
        server.with_room("first", move |room| room.validate_lease("alice", &lease)).await,
        Err(Error::Lease)
    ));
    second.close(None).await?;
    Ok(())
}

#[tokio::test]
async fn document_raster_budget_spans_rooms_until_upload_and_download_bytes_release() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let mut config = api_config(&json!({}));
    config["limits"]["concurrentAssetTransfers"] = json!(1);
    seed_traffic_room(&directory)?;
    let server = DocumentServer::open(
        &directory.0,
        Authentication::from_json(&accounts.json)?,
        DocumentServerConfiguration::from_json(&config.to_string())?,
    )?;
    create_second_room(&server, &accounts).await?;
    let mut router = server.router();
    let (asset, png) = retention_raster(2)?;
    let first = format!("/rooms/first/assets/{asset}");
    let second = format!("/rooms/second/assets/{asset}");
    let (entered, reading) = tokio::sync::oneshot::channel();
    let (send_png, pending_png) = tokio::sync::oneshot::channel();
    let body = Body::from_stream(stream::once(async move {
        let _ = entered.send(());
        pending_png.await.map_err(std::io::Error::other)
    }));
    let upload = raster_request(&accounts, &first, body)?;
    let mut first_router = server.router();
    let upload = tokio::spawn(async move { router_call(&mut first_router, upload).await });
    tokio::time::timeout(Duration::from_secs(5), reading).await??;
    let unpolled_body = || {
        Body::from_stream(stream::poll_fn::<std::result::Result<Bytes, Infallible>, _>(|_| {
            panic!("a saturated host must refuse before polling the body")
        }))
    };
    let refused =
        router_call(&mut router, raster_request(&accounts, &second, unpolled_body())?).await;
    assert_eq!(refused.status(), StatusCode::SERVICE_UNAVAILABLE);
    send_png.send(Bytes::copy_from_slice(&png)).map_err(|_| "upload dropped")?;
    assert_eq!(
        tokio::time::timeout(Duration::from_secs(5), upload).await??.status(),
        StatusCode::OK
    );

    let download = |path: &str| -> Result<Request> {
        let mut request = rest_request(&accounts, "GET", path, Some("alice"), Body::empty())?;
        request.headers_mut().insert("origin", ORIGIN.parse()?);
        Ok(request)
    };
    let response = router_call(&mut router, download(&first)?).await;
    assert_eq!(response.status(), StatusCode::OK);
    let payload = axum::body::to_bytes(response.into_body(), png.len()).await?;
    assert_eq!(payload.as_ref(), png);
    let retained = payload.clone();
    drop(payload);
    let refused = router_call(&mut router, download(&second)?).await;
    assert_eq!(refused.status(), StatusCode::SERVICE_UNAVAILABLE);
    let refused =
        router_call(&mut router, raster_request(&accounts, &second, unpolled_body())?).await;
    assert_eq!(refused.status(), StatusCode::SERVICE_UNAVAILABLE);

    drop(retained);
    let missing = router_call(&mut router, download(&second)?).await;
    assert_eq!(missing.status(), StatusCode::NOT_FOUND);
    let stored =
        router_call(&mut router, raster_request(&accounts, &second, Body::from(png))?).await;
    assert_eq!(stored.status(), StatusCode::OK);
    Ok(())
}

#[tokio::test]
async fn document_raster_workers_cover_loaded_and_created_rooms_and_drain_the_host() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let mut config = api_config(&json!({}));
    config["limits"]["concurrentAssetTransfers"] = json!(1);
    seed_traffic_room(&directory)?;
    let executable = PathBuf::from(env!("CARGO_BIN_EXE_breditor-collab-relay"));
    let (server, monitor) = DocumentServer::open_with_observed_isolated_assets(
        &directory.0,
        Authentication::from_json(&accounts.json)?,
        DocumentServerConfiguration::from_json(&config.to_string())?,
        executable,
        true,
    )?;
    create_second_room(&server, &accounts).await?;
    let mut router = server.router();
    let (asset, png) = retention_raster(2)?;
    let download = |path: &str| -> Result<Request> {
        let mut request = rest_request(&accounts, "GET", path, Some("alice"), Body::empty())?;
        request.headers_mut().insert("origin", ORIGIN.parse()?);
        Ok(request)
    };
    for room in ["first", "second"] {
        let path = format!("/rooms/{room}/assets/{asset}");
        let upload = raster_request(&accounts, &path, Body::from(png.clone()))?;
        assert_eq!(router_call(&mut router, upload).await.status(), StatusCode::OK);
        let response = router_call(&mut router, download(&path)?).await;
        assert_eq!(response.status(), StatusCode::OK);
        let retained = axum::body::to_bytes(response.into_body(), png.len()).await?;
        assert_eq!(retained.as_ref(), png);
        assert!(
            tokio::time::timeout(Duration::from_millis(50), monitor.wait_for_idle()).await.is_err()
        );
        drop(retained);
        tokio::time::timeout(Duration::from_secs(5), monitor.wait_for_idle()).await?;
    }

    let invalid = b"malformed raster fixture";
    let refused = format!("/rooms/second/assets/{}", asset_id(invalid));
    let upload = raster_request(&accounts, &refused, Body::from(&invalid[..]))?;
    assert_eq!(router_call(&mut router, upload).await.status(), StatusCode::BAD_REQUEST);
    assert_eq!(router_call(&mut router, download(&refused)?).await.status(), StatusCode::NOT_FOUND);
    let stats = monitor.snapshot();
    assert_eq!((stats.admitted, stats.rejected, stats.timed_out, stats.failed), (2, 1, 0, 0));
    Ok(())
}

#[tokio::test]
async fn document_raster_worker_start_failure_refuses_publication() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    seed_traffic_room(&directory)?;
    let (server, monitor) = DocumentServer::open_with_observed_isolated_assets(
        &directory.0,
        Authentication::from_json(&accounts.json)?,
        DocumentServerConfiguration::from_json(&api_config(&json!({})).to_string())?,
        directory.0.join("missing-worker"),
        false,
    )?;
    let (asset, png) = retention_raster(2)?;
    let path = format!("/rooms/first/assets/{asset}");
    let mut router = server.router();
    let upload = raster_request(&accounts, &path, Body::from(png))?;
    assert_eq!(router_call(&mut router, upload).await.status(), StatusCode::SERVICE_UNAVAILABLE);
    let mut read = rest_request(&accounts, "GET", &path, Some("alice"), Body::empty())?;
    read.headers_mut().insert("origin", ORIGIN.parse()?);
    assert_eq!(router_call(&mut router, read).await.status(), StatusCode::NOT_FOUND);
    let stats = monitor.snapshot();
    assert_eq!((stats.admitted, stats.rejected, stats.timed_out, stats.failed), (0, 0, 0, 1));
    Ok(())
}

#[tokio::test]
async fn document_retention_requires_expired_raster_bytes_before_injection() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let open = || {
        DocumentServer::open_with_asset_retention(
            &directory.0,
            Authentication::from_json(&accounts.json)?,
            DocumentServerConfiguration::from_json(&api_config(&json!({})).to_string())?,
        )
    };
    let server = open()?;
    let mut router = server.router();
    let create = rest_request(
        &accounts,
        "POST",
        "/documents/v1/rooms",
        Some("alice"),
        Body::from(create_body("notes", true)?.to_string()),
    )?;
    assert_eq!(router_call(&mut router, create).await.status(), StatusCode::CREATED);

    let injection_path = "/documents/v1/rooms/notes/injections";
    let revision =
        server.with_room("notes", |room| room.document_snapshot("alice")).await?.revision;
    let initial = rest_request(
        &accounts,
        "POST",
        injection_path,
        Some("alice"),
        Body::from(injection(&json!(revision))?.to_string()),
    )?;
    let initial = router_call(&mut router, initial).await;
    assert_eq!(initial.status(), StatusCode::OK);
    let initial: Value =
        serde_json::from_slice(&axum::body::to_bytes(initial.into_body(), 4096).await?)?;
    let revision = &initial["revision"];

    let (asset, bytes) = retention_raster(2)?;
    let asset_path = format!("/rooms/notes/assets/{asset}");
    let upload = || raster_request(&accounts, &asset_path, Body::from(bytes.clone()));
    assert_eq!(router_call(&mut router, upload()?).await.status(), StatusCode::OK);
    let provider = Arc::new(ContentAddressedServerAssets);
    let grace = Duration::from_hours(24);
    let cutoff = SystemTime::now() + 2 * grace;
    let policy = AssetRetentionPolicy { delete: true, grace, ..AssetRetentionPolicy::default() };
    let report =
        server.sweep_room_assets("notes", provider.clone(), policy.clone(), cutoff).await?;
    assert_eq!(report.deleted.as_slice(), std::slice::from_ref(&asset));

    let commands = vec![
        Command::InsertBlocks(InsertBlocks {
            parent: None,
            before: None,
            nodes: vec![json!({
                "kind":"element","type":"breditor/image","entityId":null,
                "properties":{"breditor/block-id":"portrait","breditor/image-id":"image",
                    "breditor/asset-id":asset,"breditor/asset-generation":"original",
                    "breditor/decorative":false,"breditor/alt-text":"Portrait"},
                "children":[]
            })],
        }),
        Command::InsertText(InsertText {
            block: "title".into(),
            offset: 0,
            text: "Image: ".into(),
        }),
    ];
    let body = json!({"baseRevision":revision,"commands":commands});
    let inject = || {
        rest_request(&accounts, "POST", injection_path, Some("alice"), Body::from(body.to_string()))
    };
    let log = directory.0.join("notes.log");
    let exact = fs::read(&log)?;
    let service_file = directory.0.join("notes.service.json");
    let saved_writer = fs::read(&service_file)?;
    let before = server.with_room("notes", |room| room.backup_identity()).await?;
    let blocked = router_call(&mut router, inject()?).await;
    let status = blocked.status();
    let rejected: Value =
        serde_json::from_slice(&axum::body::to_bytes(blocked.into_body(), 4096).await?)?;
    assert_eq!(status, StatusCode::CONFLICT, "{rejected}");
    assert_eq!(
        rejected,
        json!({"kind":"error","code":"asset_bytes_required","revision":revision,"assets":[asset]})
    );
    assert_eq!(fs::read(&log)?, exact);
    assert_eq!(fs::read(&service_file)?, saved_writer);

    assert_eq!(router_call(&mut router, upload()?).await.status(), StatusCode::OK);
    let accepted = router_call(&mut router, inject()?).await;
    let status = accepted.status();
    let accepted: Value =
        serde_json::from_slice(&axum::body::to_bytes(accepted.into_body(), 4096).await?)?;
    assert_eq!(status, StatusCode::OK, "{accepted}");
    assert_eq!(accepted["kind"], "injected");
    assert_ne!(&accepted["revision"], revision);
    assert_eq!(accepted["receipt"]["receipt"]["writer"], initial["receipt"]["receipt"]["writer"]);
    assert_eq!(router_call(&mut router, inject()?).await.status(), StatusCode::CONFLICT);
    let after = server.with_room("notes", |room| room.backup_identity()).await?;
    assert_eq!(after.records, before.records + 1);
    let snapshot = server.with_room("notes", |room| room.document_snapshot("alice")).await?;
    drop(router);
    drop(server);

    let cold = open()?;
    let snapshot_after = cold.with_room("notes", |room| room.document_snapshot("alice")).await?;
    assert_eq!(snapshot_after.revision, snapshot.revision);
    assert_eq!(snapshot_after.document, snapshot.document);
    let report = cold.sweep_room_assets("notes", provider, policy, cutoff).await?;
    assert_eq!(report.referenced, 1);
    assert!(report.deleted.is_empty());
    let mut request = rest_request(&accounts, "GET", &asset_path, Some("alice"), Body::empty())?;
    request.headers_mut().insert("origin", ORIGIN.parse()?);
    let retained = router_call(&mut cold.router(), request).await;
    assert_eq!(retained.status(), StatusCode::OK);
    assert_eq!(axum::body::to_bytes(retained.into_body(), 4096).await?, bytes);
    Ok(())
}

struct PausedSweep {
    entered: Mutex<Option<tokio::sync::oneshot::Sender<()>>>,
    resume: Mutex<std::sync::mpsc::Receiver<()>>,
}

impl ServerRecoveryAssetProvider for PausedSweep {
    fn check(&self) -> std::result::Result<(), Error> {
        if let Some(entered) = self.entered.lock().map_err(|_| Error::NeedsRecovery)?.take() {
            entered.send(()).map_err(|()| Error::Contract("test receiver dropped"))?;
            self.resume
                .lock()
                .map_err(|_| Error::NeedsRecovery)?
                .recv_timeout(Duration::from_secs(10))
                .map_err(|_| Error::Contract("test sweep release timed out"))?;
        }
        Ok(())
    }

    fn resolve(&self, _: &VersionAssetReference) -> std::result::Result<Option<String>, Error> {
        Ok(None)
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn document_retention_drains_before_archive_and_rejects_a_delayed_upload() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let mut config = api_config(&json!({}));
    config["limits"]["concurrentOperations"] = json!(2);
    let (referenced, referenced_bytes) = retention_raster(1)?;
    let mut initial = document(&profile()?);
    initial["root"]["children"].as_array_mut().ok_or("root children")?.push(json!({
        "kind":"element", "type":"breditor/image", "entityId":null,
        "properties":{"breditor/block-id":"portrait","breditor/image-id":"image",
            "breditor/asset-id":referenced,"breditor/asset-generation":"original",
            "breditor/decorative":false,"breditor/alt-text":"Portrait"},
        "children":[]
    }));
    drop(Room::create_language_v4(
        &directory.0.join("loaded.log"),
        &configuration(),
        &initial.to_string(),
        "alice",
    )?);
    let server = DocumentServer::open_with_asset_retention(
        &directory.0,
        Authentication::from_json(&accounts.json)?,
        DocumentServerConfiguration::from_json(&config.to_string())?,
    )?;
    let mut router = server.router();
    let create = rest_request(
        &accounts,
        "POST",
        "/documents/v1/rooms",
        Some("alice"),
        Body::from(create_body("notes", false)?.to_string()),
    )?;
    assert_eq!(router_call(&mut router, create).await.status(), StatusCode::CREATED);
    let (old, old_bytes) = retention_raster(2)?;
    let (refreshed, refreshed_bytes) = retention_raster(3)?;
    let route = |room: &str, asset: &str| format!("/rooms/{room}/assets/{asset}");
    let grace = Duration::from_hours(24);
    let policy = AssetRetentionPolicy { delete: true, grace, ..AssetRetentionPolicy::default() };
    let asset_file =
        |directory: PathBuf, asset: &str| directory.join(format!("{}.asset", &asset[7..]));
    for (room, asset, bytes) in [
        ("loaded", &referenced, referenced_bytes),
        ("notes", &old, old_bytes),
        ("notes", &refreshed, refreshed_bytes.clone()),
    ] {
        let response = router_call(
            &mut router,
            raster_request(&accounts, &route(room, asset), Body::from(bytes))?,
        )
        .await;
        assert_eq!(response.status(), StatusCode::OK);
        fs::OpenOptions::new()
            .write(true)
            .open(asset_file(directory.0.join(format!("{room}.log.assets")), asset))?
            .set_modified(SystemTime::now() - 2 * grace)?;
    }
    let provider = Arc::new(ContentAddressedServerAssets);
    let retained = server
        .sweep_room_assets("loaded", provider.clone(), policy.clone(), SystemTime::now())
        .await?;
    assert_eq!((retained.referenced, retained.deleted.len()), (1, 0));
    let duplicate = router_call(
        &mut router,
        raster_request(&accounts, &route("notes", &refreshed), Body::from(refreshed_bytes))?,
    )
    .await;
    assert_eq!(duplicate.status(), StatusCode::OK);
    let receipt = axum::body::to_bytes(duplicate.into_body(), 4096).await?;
    assert_eq!(serde_json::from_slice::<Value>(&receipt)?["duplicate"], true);

    // Admit an upload, then hold its request body across archival.
    let (late, late_bytes) = retention_raster(4)?;
    let (started, started_rx) = tokio::sync::oneshot::channel();
    let (body_ready, body_rx) = tokio::sync::oneshot::channel();
    let body = Body::from_stream(stream::once(async move {
        let _ = started.send(());
        body_rx.await.map_err(std::io::Error::other)
    }));
    let upload = raster_request(&accounts, &route("notes", &late), body)?;
    let mut upload_router = server.router();
    let upload =
        tokio::spawn(async move { router_call(&mut upload_router, upload).await.status() });
    tokio::time::timeout(Duration::from_secs(5), started_rx).await??;

    let (entered, entered_rx) = tokio::sync::oneshot::channel();
    let (resume, resume_rx) = std::sync::mpsc::channel();
    let paused =
        Arc::new(PausedSweep { entered: Mutex::new(Some(entered)), resume: Mutex::new(resume_rx) });
    let sweep_server = server.clone();
    let sweep_policy = policy.clone();
    let sweep = tokio::spawn(async move {
        sweep_server.sweep_room_assets("notes", paused, sweep_policy, SystemTime::now()).await
    });
    tokio::time::timeout(Duration::from_secs(5), entered_rx).await??;

    let mut archive_router = server.router();
    let request = rest_request(
        &accounts,
        "DELETE",
        "/documents/v1/rooms/notes",
        Some("alice"),
        Body::empty(),
    )?;
    let mut archive = pin!(router_call(&mut archive_router, request));
    assert!(tokio::time::timeout(Duration::from_millis(100), &mut archive).await.is_err());
    assert_eq!(server.rooms(), ["loaded", "notes"]);
    assert!(matches!(
        server
            .sweep_room_assets("loaded", provider.clone(), policy.clone(), SystemTime::now())
            .await,
        Err(Error::Contract("document server operation budget"))
    ));
    resume.send(())?;
    let swept = tokio::time::timeout(Duration::from_secs(10), sweep).await???;
    assert_eq!(swept.deleted.as_slice(), std::slice::from_ref(&old));
    assert_eq!(swept.within_grace, 1);
    assert_eq!(
        tokio::time::timeout(Duration::from_secs(10), archive).await?.status(),
        StatusCode::OK
    );
    body_ready.send(Bytes::from(late_bytes)).map_err(|_| "late upload body dropped")?;
    assert_eq!(
        tokio::time::timeout(Duration::from_secs(10), upload).await??,
        StatusCode::SERVICE_UNAVAILABLE
    );
    assert_eq!(server.rooms(), ["loaded"]);
    assert!(matches!(
        server.sweep_room_assets("notes", provider, policy, SystemTime::now()).await,
        Err(Error::Contract("unknown room"))
    ));
    let archived = fs::read_dir(directory.0.join("archive"))?
        .collect::<std::io::Result<Vec<_>>>()?
        .into_iter()
        .map(|entry| entry.path())
        .find(|path| path.extension().is_some_and(|extension| extension == "assets"))
        .ok_or("archived assets")?;
    assert!(asset_file(archived.clone(), &refreshed).is_file());
    assert!(!asset_file(archived.clone(), &old).exists());
    assert!(!asset_file(archived, &late).exists());
    Ok(())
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
async fn document_native_work_keeps_its_slot_after_timeout_or_cancellation() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let mut config = api_config(&json!({}));
    config["limits"]["concurrentOperations"] = json!(1);
    config["limits"]["deadlineMillis"] = json!(100);
    drop(Room::create_language_v4(
        &directory.0.join("notes.log"),
        &configuration(),
        &document(&profile()?).to_string(),
        "alice",
    )?);
    let server = DocumentServer::open(
        &directory.0,
        Authentication::from_json(&accounts.json)?,
        DocumentServerConfiguration::from_json(&config.to_string())?,
    )?;
    let snapshot = || {
        rest_request(&accounts, "GET", "/documents/v1/rooms/notes", Some("alice"), Body::empty())
    };
    let mut router = server.router();
    let mut waiting_router = server.router();
    for cancel in [false, true] {
        let (entered, entered_rx) = tokio::sync::oneshot::channel();
        let (release, release_rx) = std::sync::mpsc::channel();
        let background = server.clone();
        let occupied = tokio::spawn(async move {
            background
                .with_room("notes", move |_| {
                    entered.send(()).map_err(|()| Error::NeedsRecovery)?;
                    release_rx
                        .recv_timeout(Duration::from_secs(10))
                        .map_err(|_| Error::NeedsRecovery)
                })
                .await
        });
        tokio::time::timeout(Duration::from_secs(5), entered_rx).await??;
        if cancel {
            let mut waiting = pin!(router_call(&mut waiting_router, snapshot()?));
            poll_fn(|context| {
                assert!(waiting.as_mut().poll(context).is_pending());
                Poll::Ready(())
            })
            .await;
        } else {
            let response = router_call(&mut waiting_router, snapshot()?).await;
            assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
            let body = axum::body::to_bytes(response.into_body(), 1024).await?;
            assert_eq!(serde_json::from_slice::<Value>(&body)?["code"], "deadline_exceeded");
        }
        let response = router_call(&mut router, snapshot()?).await;
        let status = response.status();
        let body = axum::body::to_bytes(response.into_body(), 1024).await?;
        release.send(())?;
        tokio::time::timeout(Duration::from_secs(5), occupied).await???;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(serde_json::from_slice::<Value>(&body)?["code"], "busy");
        tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                let response = router_call(&mut router, snapshot()?).await;
                if response.status() == StatusCode::OK {
                    break Ok::<_, Box<dyn std::error::Error + Send + Sync>>(());
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await??;
    }
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn concurrent_room_creation_reserves_capacity_before_writing() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let mut config = api_config(&json!({}));
    config["limits"]["maxRooms"] = json!(1);
    let open = || {
        DocumentServer::open(
            &directory.0,
            Authentication::from_json(&accounts.json)?,
            DocumentServerConfiguration::from_json(&config.to_string())?,
        )
    };
    let server = open()?;
    let (mut first_router, mut second_router) = (server.router(), server.router());
    let create = |name| {
        rest_request(
            &accounts,
            "POST",
            "/documents/v1/rooms",
            Some("alice"),
            Body::from(create_body(name, false)?.to_string()),
        )
    };
    let (first, second) = tokio::join!(
        router_call(&mut first_router, create("first")?),
        router_call(&mut second_router, create("second")?),
    );
    let (winner, refused) = match (first.status(), second.status()) {
        (StatusCode::CREATED, StatusCode::INSUFFICIENT_STORAGE) => ("first", second),
        (StatusCode::INSUFFICIENT_STORAGE, StatusCode::CREATED) => ("second", first),
        statuses => panic!("expected one durable room and one budget refusal, got {statuses:?}"),
    };
    let body = axum::body::to_bytes(refused.into_body(), 1024).await?;
    assert_eq!(serde_json::from_slice::<Value>(&body)?["code"], "room_budget");
    assert_eq!(server.rooms(), [winner]);
    drop((first_router, second_router, server));
    assert_eq!(open()?.rooms(), [winner]);
    Ok(())
}

#[tokio::test]
async fn admitted_room_creation_registers_the_room_after_the_request_is_dropped() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let mut config = api_config(&json!({}));
    config["limits"]["concurrentOperations"] = json!(1);
    let open = || {
        DocumentServer::open(
            &directory.0,
            Authentication::from_json(&accounts.json)?,
            DocumentServerConfiguration::from_json(&config.to_string())?,
        )
    };
    let server = open()?;
    let mut router = server.router();
    let path = "/documents/v1/rooms";
    let create = rest_request(
        &accounts,
        "POST",
        path,
        Some("alice"),
        Body::from(create_body("notes", false)?.to_string()),
    )?;
    {
        // On the current-thread runtime a detached task cannot start during this first poll.
        let mut waiting = pin!(router_call(&mut router, create));
        poll_fn(|context| {
            assert!(waiting.as_mut().poll(context).is_pending());
            Poll::Ready(())
        })
        .await;
    }
    let list = || rest_request(&accounts, "GET", path, Some("alice"), Body::empty());
    let busy = router_call(&mut router, list()?).await;
    assert_eq!(busy.status(), StatusCode::SERVICE_UNAVAILABLE);
    let body = axum::body::to_bytes(busy.into_body(), 1024).await?;
    assert_eq!(serde_json::from_slice::<Value>(&body)?["code"], "busy");
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let response = router_call(&mut router, list()?).await;
            if response.status() == StatusCode::OK {
                let body = axum::body::to_bytes(response.into_body(), 1024).await?;
                let value = serde_json::from_slice::<Value>(&body)?;
                assert_eq!(value["rooms"], json!([{"room":"notes","role":"owner"}]));
                break Ok::<_, Box<dyn std::error::Error + Send + Sync>>(());
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await??;
    drop((router, server));
    assert_eq!(open()?.rooms(), ["notes"]);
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
    fs::create_dir(directory.0.join("interrupted.log.assets"))?;
    assert_eq!(
        client
            .call("POST", "/documents/v1/rooms", "alice", &create_body("interrupted", false)?)
            .await?
            .0,
        409
    );
    assert!(!directory.0.join("interrupted.log").exists());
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
