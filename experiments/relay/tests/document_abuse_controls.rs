//! Document-server abuse controls: per-address connection caps, request-head deadlines,
//! failed-authentication budgets, per-room socket budgets, per-socket and tenant socket byte
//! rates, per-socket ping rates, and the tenant socket-message, room-creation and worker-failure
//! rates. Each control is checked at its limit, one past it,
//! and after recovery.
#![cfg(feature = "server")]
#![allow(clippy::too_many_lines)]
mod metrics_exposition;
mod tls_fixtures;
use breditor_collab_feasibility::rich_replica::SharedRichProfile;
use breditor_collab_relay::{
    Role,
    server::{
        Authentication, DocumentServer, DocumentServerConfiguration, ForwardedHeader, PeerAddress,
        RelayMetrics, TrustedProxies,
    },
};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use std::{
    fs,
    net::{Ipv6Addr, SocketAddr, SocketAddrV6},
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
};
use tokio_tungstenite::tungstenite::{Message, client::IntoClientRequest};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

const ORIGIN: &str = "http://127.0.0.1:49810";

struct Directory(PathBuf);
impl Directory {
    fn new() -> Result<Self> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_nanos();
        let path = std::env::temp_dir().join(format!(
            "breditor-document-abuse-{}-{nonce}-{}",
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
        for principal in ["alice", "bob", "admin"] {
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
        self.tokens.iter().find(|(p, _)| p == principal).map_or("", |(_, t)| t)
    }
}

fn config(limits: &Value, tenants: Option<&Value>) -> Value {
    let mut config = json!({"format":"breditor/relay-document-api","formatVersion":1,
        "servicePrincipal":"service:documents",
        "creators":["alice","bob"],"administrators":["admin"],
        "injection":{"enabled":true,"injectors":["alice"]},
        "limits":{"maxRooms":8,"maxRequestBytes":65536,"maxCommands":4}});
    if let (Some(target), Some(source)) = (config["limits"].as_object_mut(), limits.as_object()) {
        target.extend(source.clone());
    }
    if let Some(tenants) = tenants {
        config["tenants"] = tenants.clone();
    }
    config
}

/// Serve through the guarded listener with peer-address connect info, as `serve-documents` does.
async fn serve(
    directory: &Directory,
    accounts: &Accounts,
    config: &Value,
    worker: Option<PathBuf>,
) -> Result<(DocumentServer, SocketAddr, Arc<AtomicU64>)> {
    serve_on(directory, accounts, config, worker, "127.0.0.1:0").await
}

/// [`serve`] on an explicit listen address.
async fn serve_on(
    directory: &Directory,
    accounts: &Accounts,
    config: &Value,
    worker: Option<PathBuf>,
    bind: &str,
) -> Result<(DocumentServer, SocketAddr, Arc<AtomicU64>)> {
    serve_behind(directory, accounts, config, worker, bind, "").await
}

/// [`serve_on`] with `--trusted-proxies proxies`.
async fn serve_behind(
    directory: &Directory,
    accounts: &Accounts,
    config: &Value,
    worker: Option<PathBuf>,
    bind: &str,
    proxies: &str,
) -> Result<(DocumentServer, SocketAddr, Arc<AtomicU64>)> {
    let mut configuration = DocumentServerConfiguration::from_json(&config.to_string())?;
    if let Some(worker) = worker {
        configuration = configuration.with_decode_worker(worker)?;
    }
    let server = DocumentServer::open(
        &directory.0,
        Authentication::from_json(&accounts.json)?,
        configuration,
    )?;
    let now = Arc::new(AtomicU64::new(0));
    let clock = now.clone();
    server.set_quota_clock(Arc::new(move || clock.load(Ordering::Relaxed)));
    // These tests forward clients with `Forwarded`; the default header is `X-Forwarded-For`.
    server.set_trusted_proxies(
        TrustedProxies::parse(proxies)?.with_header(ForwardedHeader::Forwarded),
    );
    let listener = TcpListener::bind(bind).await?;
    let address = listener.local_addr()?;
    let listener = server.guarded_listener(listener);
    let service = server.router().into_make_service_with_connect_info::<PeerAddress>();
    tokio::spawn(async move {
        let _ = axum::serve(listener, service).await;
    });
    Ok((server, address, now))
}

/// One `connection: close` HTTP/1.1 exchange; `token` overrides the principal's real token.
async fn call(
    address: SocketAddr,
    method: &str,
    path: &str,
    auth: Option<(&str, &str)>,
    body: &Value,
) -> Result<(u16, String, Value)> {
    exchange(TcpStream::connect(address).await?, method, path, auth, body).await
}
/// One `connection: close` HTTP/1.1 exchange on an open connection.
async fn exchange(
    mut stream: TcpStream,
    method: &str,
    path: &str,
    auth: Option<(&str, &str)>,
    body: &Value,
) -> Result<(u16, String, Value)> {
    let body = if body.is_null() { Vec::new() } else { serde_json::to_vec(body)? };
    let auth = auth.map_or(String::new(), |(principal, token)| {
        format!("authorization: Bearer {token}\r\nx-breditor-principal: {principal}\r\n")
    });
    let head = format!(
        "{method} {path} HTTP/1.1\r\nhost: 127.0.0.1\r\nconnection: close\r\n{auth}content-type: application/json\r\ncontent-length: {}\r\n\r\n",
        body.len()
    );
    stream.write_all(&[head.as_bytes(), &body].concat()).await?;
    let mut response = Vec::new();
    stream.read_to_end(&mut response).await?;
    let text = String::from_utf8_lossy(&response).into_owned();
    let status = text.split_whitespace().nth(1).ok_or("status")?.parse()?;
    let (head, body) = text.split_once("\r\n\r\n").unwrap_or((&text, ""));
    Ok((status, head.to_ascii_lowercase(), serde_json::from_str(body).unwrap_or(Value::Null)))
}
async fn as_user(
    address: SocketAddr,
    accounts: &Accounts,
    principal: &str,
    method: &str,
    path: &str,
    body: &Value,
) -> Result<(u16, Value)> {
    let (status, _, body) =
        call(address, method, path, Some((principal, accounts.token(principal))), body).await?;
    Ok((status, body))
}

fn configuration() -> String {
    json!({"format":"breditor/shared-rich-profile","formatVersion":4,"schema":{"name":"example/document-api","version":4},"extensions":[]}).to_string()
}
fn create_body(name: &str) -> Result<Value> {
    let profile = SharedRichProfile::from_configuration_json_v4(&configuration())?;
    let paragraph = json!({"kind":"element","type":"breditor/paragraph","entityId":null,
        "properties":{"breditor/block-id":"body"},"children":[{"kind":"text","text":"Hello","formats":[]}]});
    let root = json!({"kind":"element","type":"breditor/document","entityId":null,
        "properties":{"breditor/document-id":"notes"},"children":[paragraph]});
    Ok(json!({"room":name,"languageVersion":4,
        "configuration":serde_json::from_str::<Value>(&configuration())?,
        "document":{"format":"breditor/document","formatVersion":2,
            "schema":{"name":"example/document-api","version":4},
            "schemaFingerprint":profile.schema().fingerprint().to_string(),"root":root}}))
}
async fn admin_report(address: SocketAddr, accounts: &Accounts) -> Result<Value> {
    let (status, body) =
        as_user(address, accounts, "admin", "GET", "/documents/v1/tenants/usage", &Value::Null)
            .await?;
    if status != 200 {
        return Err(format!("tenants usage {status}: {body}").into());
    }
    Ok(body)
}
async fn usage(address: SocketAddr, accounts: &Accounts, principal: &str) -> Result<Value> {
    let (status, body) =
        as_user(address, accounts, principal, "GET", "/documents/v1/usage", &Value::Null).await?;
    if status != 200 {
        return Err(format!("usage {status}: {body}").into());
    }
    Ok(body)
}

type Socket = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<TcpStream>>;
async fn open_socket(address: SocketAddr, room: &str) -> Result<Socket> {
    let mut request = format!("ws://{address}/rooms/{room}/ws").into_client_request()?;
    request.headers_mut().insert("origin", ORIGIN.parse()?);
    Ok(tokio_tungstenite::connect_async(request).await?.0)
}
async fn request(socket: &mut Socket, id: &str, request: Value) -> Result<Value> {
    request_within(socket, id, request, Duration::from_secs(10)).await
}
async fn request_within(
    socket: &mut Socket,
    id: &str,
    request: Value,
    wait: Duration,
) -> Result<Value> {
    let envelope = json!({"format":"breditor/relay","formatVersion":1,"id":id,"request":request});
    socket.send(Message::Text(envelope.to_string().into())).await?;
    loop {
        let message = tokio::time::timeout(wait, socket.next()).await?.ok_or("socket closed")??;
        if let Message::Text(text) = message {
            let reply: Value = serde_json::from_str(&text)?;
            if reply["id"] == json!(id) {
                return Ok(reply["result"].clone());
            }
        }
    }
}
async fn authenticate(socket: &mut Socket, principal: &str, token: &str) -> Result<Value> {
    request(
        socket,
        "auth",
        json!({"kind":"authenticate","principal":principal,"token":token,"capabilities":[]}),
    )
    .await
}
/// `true` when the server closed the connection (EOF or reset) within `wait`.
async fn closed_within(stream: &mut TcpStream, wait: Duration) -> bool {
    let mut buffer = [0_u8; 256];
    loop {
        match tokio::time::timeout(wait, stream.read(&mut buffer)).await {
            Ok(Ok(0) | Err(_)) => return true,
            Ok(Ok(_)) => {}
            Err(_) => return false,
        }
    }
}
async fn health(stream: &mut TcpStream) -> Result<String> {
    stream.write_all(b"GET /health HTTP/1.1\r\nhost: 127.0.0.1\r\n\r\n").await?;
    let mut buffer = vec![0_u8; 1024];
    let read = tokio::time::timeout(Duration::from_secs(5), stream.read(&mut buffer)).await??;
    Ok(String::from_utf8_lossy(&buffer[..read]).into_owned())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn connections_per_address_are_capped_and_released_on_close() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let (_server, address, _) =
        serve(&directory, &accounts, &config(&json!({"connectionsPerAddress":2}), None), None)
            .await?;
    // At the limit: two open connections from one address are served.
    let mut first = TcpStream::connect(address).await?;
    let mut second = TcpStream::connect(address).await?;
    assert!(health(&mut first).await?.starts_with("HTTP/1.1 200"));
    assert!(health(&mut second).await?.starts_with("HTTP/1.1 200"));
    // One past it: the third is closed on accept without a response.
    let mut third = TcpStream::connect(address).await?;
    let _ = third.write_all(b"GET /health HTTP/1.1\r\nhost: 127.0.0.1\r\n\r\n").await;
    assert!(closed_within(&mut third, Duration::from_secs(5)).await);
    // Recovery: closing one frees its slot.
    drop(first);
    let mut again = None;
    for _ in 0..100 {
        let mut stream = TcpStream::connect(address).await?;
        if health(&mut stream).await.is_ok_and(|reply| reply.starts_with("HTTP/1.1 200")) {
            again = Some(stream);
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert!(again.is_some(), "a closed connection releases the address slot");
    drop((second, again));
    // The administrator report counts the refusals (the REST call needs its own slot).
    let mut report = Value::Null;
    for _ in 0..100 {
        if let Ok(body) = admin_report(address, &accounts).await {
            report = body;
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let refused = report["addresses"]["refusals"]["connectionsPerAddress"].as_u64();
    assert!(refused.is_some_and(|n| n >= 1), "{report}");
    assert_eq!(report["addresses"]["limits"]["connectionsPerAddress"], json!(2));
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn idle_and_slow_request_heads_are_closed_at_the_deadline_but_sockets_stay_open() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let limits = json!({"requestHeadTimeoutMillis":1000});
    let (server, address, _) = serve(&directory, &accounts, &config(&limits, None), None).await?;
    assert_eq!(
        as_user(address, &accounts, "alice", "POST", "/documents/v1/rooms", &create_body("notes")?)
            .await?
            .0,
        201
    );
    // An idle connection and a trickled request head are both closed after the deadline.
    let mut idle = TcpStream::connect(address).await?;
    let mut slow = TcpStream::connect(address).await?;
    slow.write_all(b"GET /health HTTP/1.1\r\nhost: 127.0.0.1\r\n").await?;
    let started = std::time::Instant::now();
    assert!(!closed_within(&mut slow, Duration::from_millis(600)).await, "within the deadline");
    slow.write_all(b"x-slow: 1\r\n").await?;
    assert!(closed_within(&mut slow, Duration::from_secs(5)).await);
    assert!(started.elapsed() < Duration::from_secs(3), "{:?}", started.elapsed());
    assert!(closed_within(&mut idle, Duration::from_secs(5)).await);
    // A keep-alive client that sends each head within the deadline keeps its connection: the
    // deadline restarts after each response.
    let mut kept = TcpStream::connect(address).await?;
    for _ in 0..3 {
        assert!(health(&mut kept).await?.starts_with("HTTP/1.1 200"));
        tokio::time::sleep(Duration::from_millis(600)).await;
    }
    // An authenticated WebSocket idles past the deadline and still answers.
    let mut socket = open_socket(address, "notes").await?;
    assert_eq!(
        authenticate(&mut socket, "alice", accounts.token("alice")).await?["kind"],
        json!("authenticated")
    );
    tokio::time::sleep(Duration::from_millis(1_500)).await;
    assert_eq!(request(&mut socket, "s", json!({"kind":"sync"})).await?["kind"], json!("catchup"));
    let report = server.address_report();
    assert_eq!(report["refusals"]["slowRequestHeadsClosed"], json!(1), "{report}");
    assert!(report["refusals"]["idleConnectionsClosed"].as_u64().is_some_and(|n| n >= 1));
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn failed_authentication_blocks_the_address_until_its_budget_refills() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let limits = json!({"authFailuresPerMinute":60,"authFailureBurst":3});
    let (_server, address, now) =
        serve(&directory, &accounts, &config(&limits, None), None).await?;
    assert_eq!(
        as_user(address, &accounts, "alice", "POST", "/documents/v1/rooms", &create_body("notes")?)
            .await?
            .0,
        201
    );
    let zeros = "0".repeat(64);
    let wrong = Some(("alice", zeros.as_str()));
    // Two refused REST credentials and one refused socket authentication spend the budget of 3;
    // until then the address is served.
    for _ in 0..2 {
        let (status, _, body) =
            call(address, "GET", "/documents/v1/rooms", wrong, &Value::Null).await?;
        assert_eq!((status, body["code"].as_str()), (403, Some("permission_denied")));
        assert_eq!(
            as_user(address, &accounts, "bob", "GET", "/documents/v1/rooms", &Value::Null).await?.0,
            200
        );
    }
    let mut socket = open_socket(address, "notes").await?;
    let refused = authenticate(&mut socket, "alice", &"0".repeat(64)).await?;
    assert_eq!(refused["kind"], json!("error"));
    drop(socket);
    // One past the budget: every request from the address is refused, even valid ones and
    // socket upgrades.
    let blocked =
        json!({"kind":"error","code":"rate_limited","quota":"authFailures","retryAfter":1});
    let mut answered = None;
    for _ in 0..100 {
        let (status, head, body) = call(
            address,
            "GET",
            "/documents/v1/rooms",
            Some(("bob", accounts.token("bob"))),
            &Value::Null,
        )
        .await?;
        if status == 429 {
            answered = Some((head, body));
            break;
        }
        // The socket's refusal is charged after its reply; wait for it.
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let (head, body) = answered.ok_or("the address was never blocked")?;
    assert_eq!(body, blocked);
    assert!(head.contains("\r\nretry-after: 1"), "{head}");
    assert!(open_socket(address, "notes").await.is_err(), "upgrades are refused too");
    // Recovery: one token refills after a second of injected time.
    now.store(999, Ordering::Relaxed);
    assert_eq!(
        as_user(address, &accounts, "bob", "GET", "/documents/v1/rooms", &Value::Null).await?.0,
        429
    );
    now.store(1_000, Ordering::Relaxed);
    let report = admin_report(address, &accounts).await?;
    let refusals = &report["addresses"]["refusals"];
    assert_eq!(refusals["authenticationFailures"], json!(3), "{report}");
    assert_eq!(refusals["blockedRequests"], json!(3), "{report}");
    assert_eq!(
        as_user(address, &accounts, "bob", "GET", "/documents/v1/rooms", &Value::Null).await?.0,
        200
    );
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn sockets_per_room_are_capped_and_released_on_close() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let (server, address, _) =
        serve(&directory, &accounts, &config(&json!({"socketsPerRoom":2}), None), None).await?;
    for room in ["notes", "other"] {
        assert_eq!(
            as_user(
                address,
                &accounts,
                "alice",
                "POST",
                "/documents/v1/rooms",
                &create_body(room)?
            )
            .await?
            .0,
            201
        );
    }
    let mut first = open_socket(address, "notes").await?;
    let _second = open_socket(address, "notes").await?;
    assert_eq!(
        authenticate(&mut first, "alice", accounts.token("alice")).await?["kind"],
        json!("authenticated")
    );
    // One past the room's budget: `503` at upgrade. Another room has its own budget.
    assert!(open_socket(address, "notes").await.is_err());
    let _other = open_socket(address, "other").await?;
    first.close(None).await?;
    drop(first);
    let mut reopened = false;
    for _ in 0..100 {
        if open_socket(address, "notes").await.is_ok() {
            reopened = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert!(reopened, "a closed socket releases the room slot");
    assert!(server.address_report()["refusals"]["socketsRefused"].as_u64().is_some_and(|n| n >= 1));
    // The default keeps the existing 64 sockets per room; the range is 1–64.
    for bad in [
        json!({"socketsPerRoom":0}),
        json!({"socketsPerRoom":65}),
        json!({"connectionsPerAddress":0}),
        json!({"requestHeadTimeoutMillis":999}),
        json!({"authFailureBurst":0}),
        json!({"ipv6PrefixLength":31}),
        json!({"ipv6PrefixLength":129}),
        json!({"tlsHandshakesPerAddress":0}),
        json!({"tlsHandshakesPerAddress":4097}),
        json!({"tlsHandshakeTimeoutMillis":999}),
        json!({"tlsHandshakeTimeoutMillis":60001}),
    ] {
        assert!(
            DocumentServerConfiguration::from_json(&config(&bad, None).to_string()).is_err(),
            "{bad}"
        );
    }
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn socket_messages_are_rate_limited_per_tenant_and_recover() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let tenants = json!({"defaults":{"messagesPerMinute":60,"messageBurst":3}});
    let (_server, address, now) =
        serve(&directory, &accounts, &config(&json!({}), Some(&tenants)), None).await?;
    assert_eq!(
        as_user(address, &accounts, "alice", "POST", "/documents/v1/rooms", &create_body("notes")?)
            .await?
            .0,
        201
    );
    let mut socket = open_socket(address, "notes").await?;
    assert_eq!(
        authenticate(&mut socket, "alice", accounts.token("alice")).await?["kind"],
        json!("authenticated")
    );
    // At the limit: three messages (the authentication message is not counted).
    for n in 0..3 {
        assert_eq!(
            request(&mut socket, &format!("s{n}"), json!({"kind":"sync"})).await?["kind"],
            json!("catchup")
        );
    }
    // One past it: the socket's error reply, and the socket stays open.
    let limited = json!({"kind":"error","code":"rate_limited","quota":"messages","retryAfter":1});
    assert_eq!(request(&mut socket, "s3", json!({"kind":"sync"})).await?, limited);
    now.store(999, Ordering::Relaxed);
    assert_eq!(request(&mut socket, "s4", json!({"kind":"sync"})).await?, limited);
    // Recovery after a second of injected time.
    now.store(1_000, Ordering::Relaxed);
    assert_eq!(request(&mut socket, "s5", json!({"kind":"sync"})).await?["kind"], json!("catchup"));
    let counted = usage(address, &accounts, "alice").await?;
    assert_eq!(counted["abuse"]["refusals"]["messages"], json!(2), "{counted}");
    assert_eq!(counted["limits"]["messageBurst"], json!(3));
    // The original refusal counters keep their shape.
    assert_eq!(counted["refusals"], json!({"rooms":0,"bytes":0,"connections":0,"requests":0}));
    Ok(())
}

const MIB: usize = 1024 * 1024;
/// Bytes each inbound frame costs on top of its payload.
const OVERHEAD: usize = 14;
/// A `submit` envelope (refused for want of a lease, so it reaches the room cheaply) padded to
/// exactly `bytes` bytes on the wire.
fn padded(id: &str, bytes: usize) -> Result<String> {
    let envelope = |group: &str| {
        json!({"format":"breditor/relay","formatVersion":1,"id":id,
            "request":{"kind":"submit","group":group}})
        .to_string()
    };
    let base = envelope("").len();
    let text = envelope(&"x".repeat(bytes.checked_sub(base).ok_or("padding")?));
    assert_eq!(text.len(), bytes);
    Ok(text)
}
/// Send `text` and return the result of the reply answering `id`.
async fn send_text(socket: &mut Socket, id: &str, text: String) -> Result<Value> {
    socket.send(Message::Text(text.into())).await?;
    loop {
        let message = tokio::time::timeout(Duration::from_secs(10), socket.next())
            .await?
            .ok_or("closed")??;
        if let Message::Text(text) = message {
            let reply: Value = serde_json::from_str(&text)?;
            if reply["id"] == json!(id) {
                return Ok(reply["result"].clone());
            }
        }
    }
}
/// `true` once the server has closed the socket.
async fn socket_closed(socket: &mut Socket) -> bool {
    loop {
        match tokio::time::timeout(Duration::from_secs(10), socket.next()).await {
            Ok(None | Some(Err(_) | Ok(Message::Close(_)))) => return true,
            Ok(Some(Ok(_))) => {}
            Err(_) => return false,
        }
    }
}
fn byte_limited(retry_after: u64) -> Value {
    json!({"kind":"error","code":"rate_limited","quota":"messageBytes","retryAfter":retry_after})
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn socket_bytes_are_rate_limited_per_socket_and_a_socket_that_keeps_sending_is_closed()
-> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    // 6 MiB per socket, refilled at 6 MiB per minute; no tenants block.
    let limits = json!({"socketBytesPerMinute":6 * MIB,"socketByteBurst":6 * MIB});
    let (server, address, now) = serve(&directory, &accounts, &config(&limits, None), None).await?;
    assert_eq!(server.address_report()["limits"]["socketByteBurst"], json!(6 * MIB));
    assert_eq!(
        as_user(address, &accounts, "alice", "POST", "/documents/v1/rooms", &create_body("notes")?)
            .await?
            .0,
        201
    );
    let mut socket = open_socket(address, "notes").await?;
    assert_eq!(
        authenticate(&mut socket, "alice", accounts.token("alice")).await?["kind"],
        json!("authenticated")
    );
    // At the limit: three messages of 2 MiB with their frame overhead (the authentication
    // message is not counted).
    for n in 0..3 {
        let id = format!("big-{n}");
        let answered = send_text(&mut socket, &id, padded(&id, 2 * MIB - OVERHEAD)?).await?;
        assert_eq!(answered["code"], json!("lease_rejected"), "{answered}");
    }
    // One past it: refused before decode work, 2 MiB refill in 20 s; the socket stays open.
    assert_eq!(
        send_text(&mut socket, "over", padded("over", 2 * MIB - OVERHEAD)?).await?,
        byte_limited(20)
    );
    // A second socket has its own bucket.
    let mut other = open_socket(address, "notes").await?;
    authenticate(&mut other, "alice", accounts.token("alice")).await?;
    let answered = send_text(&mut other, "own", padded("own", 2 * MIB - OVERHEAD)?).await?;
    assert_eq!(answered["code"], json!("lease_rejected"), "{answered}");
    // Recovery: 20 s of injected time refills 2 MiB.
    now.store(20_000, Ordering::Relaxed);
    let answered = send_text(&mut socket, "again", padded("again", 2 * MIB - OVERHEAD)?).await?;
    assert_eq!(answered["code"], json!("lease_rejected"), "{answered}");
    // A socket that keeps sending through its refusals is closed at the sixteenth in a row.
    for n in 0..15 {
        let id = format!("flood-{n}");
        assert_eq!(send_text(&mut socket, &id, padded(&id, 1024)?).await?, byte_limited(1));
    }
    assert_eq!(send_text(&mut socket, "last", padded("last", 1024)?).await?, byte_limited(1));
    assert!(socket_closed(&mut socket).await, "the flooding socket is closed");
    let report = server.address_report();
    assert_eq!(report["refusals"]["socketBytes"], json!(17), "{report}");
    assert_eq!(report["refusals"]["socketsClosedForBytes"], json!(1), "{report}");
    // The other socket is unaffected.
    assert_eq!(request(&mut other, "sync", json!({"kind":"sync"})).await?["kind"], "catchup");
    for bad in [
        json!({"socketBytesPerMinute":MIB - 1}),
        json!({"socketBytesPerMinute":64 * 1024 * MIB + 1}),
        json!({"socketByteBurst":6 * MIB - 1}),
        json!({"socketByteBurst":4 * 1024 * MIB + 1}),
    ] {
        assert!(
            DocumentServerConfiguration::from_json(&config(&bad, None).to_string()).is_err(),
            "{bad}"
        );
    }
    for bad in [
        json!({"defaults":{"messageBytesPerMinute":MIB - 1}}),
        json!({"defaults":{"messageByteBurst":6 * MIB - 1}}),
    ] {
        assert!(
            DocumentServerConfiguration::from_json(&config(&json!({}), Some(&bad)).to_string())
                .is_err(),
            "{bad}"
        );
    }
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn socket_bytes_are_rate_limited_per_tenant_across_sockets_and_recover() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let tenants = json!({"defaults":{"messageBytesPerMinute":6 * MIB,"messageByteBurst":6 * MIB}});
    let (server, address, now) =
        serve(&directory, &accounts, &config(&json!({}), Some(&tenants)), None).await?;
    assert_eq!(
        as_user(address, &accounts, "alice", "POST", "/documents/v1/rooms", &create_body("notes")?)
            .await?
            .0,
        201
    );
    let mut first = open_socket(address, "notes").await?;
    authenticate(&mut first, "alice", accounts.token("alice")).await?;
    let mut second = open_socket(address, "notes").await?;
    authenticate(&mut second, "alice", accounts.token("alice")).await?;
    // At the limit across the tenant's sockets: 6 MiB in all.
    for (n, on_first) in [true, false, true].into_iter().enumerate() {
        let id = format!("big-{n}");
        let socket = if on_first { &mut first } else { &mut second };
        let answered = send_text(socket, &id, padded(&id, 2 * MIB)?).await?;
        assert_eq!(answered["code"], json!("lease_rejected"), "{answered}");
    }
    // One past it, on either socket; neither socket is closed.
    assert_eq!(send_text(&mut second, "over", padded("over", 2 * MIB)?).await?, byte_limited(20));
    now.store(19_999, Ordering::Relaxed);
    assert_eq!(send_text(&mut first, "early", padded("early", 2 * MIB)?).await?, byte_limited(1));
    // Recovery.
    now.store(20_000, Ordering::Relaxed);
    let answered = send_text(&mut first, "again", padded("again", 2 * MIB)?).await?;
    assert_eq!(answered["code"], json!("lease_rejected"), "{answered}");
    // The bucket is empty again; even a small read waits for its bytes, then runs.
    let small = request(&mut second, "small", json!({"kind":"sync"})).await?;
    assert_eq!(small, byte_limited(1));
    now.store(21_000, Ordering::Relaxed);
    assert_eq!(request(&mut second, "sync", json!({"kind":"sync"})).await?["kind"], "catchup");
    let counted = usage(address, &accounts, "alice").await?;
    assert_eq!(counted["abuse"]["refusals"]["messageBytes"], json!(3), "{counted}");
    assert_eq!(counted["abuse"]["refusals"]["messages"], json!(0), "{counted}");
    assert_eq!(counted["limits"]["messageByteBurst"], json!(6 * MIB));
    // Tenant refusals are not the per-socket meter's.
    assert_eq!(server.address_report()["refusals"]["socketBytes"], json!(0));
    Ok(())
}

/// Send a ping, then a `sync` probe; `true` when the pong arrived before the probe's reply.
async fn ping_answered(socket: &mut Socket, payload: &[u8], probe: &str) -> Result<bool> {
    socket.send(Message::Ping(payload.to_vec().into())).await?;
    let envelope =
        json!({"format":"breditor/relay","formatVersion":1,"id":probe,"request":{"kind":"sync"}});
    socket.send(Message::Text(envelope.to_string().into())).await?;
    let mut answered = false;
    loop {
        let message = tokio::time::timeout(Duration::from_secs(10), socket.next())
            .await?
            .ok_or("closed")??;
        match message {
            Message::Pong(data) if data.as_ref() == payload => answered = true,
            Message::Text(text) => {
                let reply: Value = serde_json::from_str(&text)?;
                if reply["id"] == json!(probe) {
                    return Ok(answered);
                }
            }
            _ => {}
        }
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn ping_floods_are_rate_limited_per_socket_and_a_flooding_socket_is_closed() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let limits = json!({"socketPingsPerMinute":60,"socketPingBurst":4});
    let (server, address, now) = serve(&directory, &accounts, &config(&limits, None), None).await?;
    assert_eq!(server.address_report()["limits"]["socketPingBurst"], json!(4));
    assert_eq!(
        as_user(address, &accounts, "alice", "POST", "/documents/v1/rooms", &create_body("notes")?)
            .await?
            .0,
        201
    );
    let mut socket = open_socket(address, "notes").await?;
    authenticate(&mut socket, "alice", accounts.token("alice")).await?;
    // At the limit: four pings are answered.
    for n in 0..4_u8 {
        assert!(ping_answered(&mut socket, &[n], &format!("probe-{n}")).await?);
    }
    // One past it: refused and counted; the socket stays open and its requests still run.
    ping_answered(&mut socket, b"over", "probe-over").await?;
    assert_eq!(server.address_report()["refusals"]["socketPings"], json!(1));
    // A second socket has its own ping bucket.
    let mut other = open_socket(address, "notes").await?;
    authenticate(&mut other, "alice", accounts.token("alice")).await?;
    assert!(ping_answered(&mut other, b"own", "probe-own").await?);
    // Recovery: one ping per second.
    now.store(1_000, Ordering::Relaxed);
    assert!(ping_answered(&mut socket, b"again", "probe-again").await?);
    // A flood without any admitted text in between is closed at the sixteenth refusal.
    for n in 0..16_u8 {
        socket.send(Message::Ping(vec![n].into())).await?;
    }
    assert!(socket_closed(&mut socket).await, "the flooding socket is closed");
    let report = server.address_report();
    assert_eq!(report["refusals"]["socketPings"], json!(17), "{report}");
    assert_eq!(report["refusals"]["socketsClosedForPings"], json!(1), "{report}");
    assert_eq!(report["refusals"]["socketsClosedForBytes"], json!(0), "{report}");
    assert_eq!(request(&mut other, "sync", json!({"kind":"sync"})).await?["kind"], "catchup");
    for bad in [json!({"socketPingsPerMinute":0}), json!({"socketPingBurst":10_001})] {
        assert!(
            DocumentServerConfiguration::from_json(&config(&bad, None).to_string()).is_err(),
            "{bad}"
        );
    }
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn room_creation_is_rate_limited_per_tenant_across_archival() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let tenants = json!({"defaults":{"roomCreationsPerHour":1,"roomCreationBurst":2}});
    let (_server, address, now) =
        serve(&directory, &accounts, &config(&json!({}), Some(&tenants)), None).await?;
    let create = |room: &'static str| {
        let accounts = &accounts;
        async move {
            let (status, _, body) = call(
                address,
                "POST",
                "/documents/v1/rooms",
                Some(("alice", accounts.token("alice"))),
                &create_body(room)?,
            )
            .await?;
            Result::<(u16, Value)>::Ok((status, body))
        }
    };
    // At the limit: two creations. Archiving a room frees the room count, not the rate.
    assert_eq!(create("one").await?.0, 201);
    assert_eq!(create("two").await?.0, 201);
    assert_eq!(
        as_user(address, &accounts, "alice", "DELETE", "/documents/v1/rooms/one", &Value::Null)
            .await?
            .0,
        200
    );
    let limited =
        json!({"kind":"error","code":"rate_limited","quota":"roomCreations","retryAfter":3600});
    assert_eq!(create("three").await?, (429, limited));
    // Another tenant has its own bucket.
    assert_eq!(
        as_user(address, &accounts, "bob", "POST", "/documents/v1/rooms", &create_body("bobs")?)
            .await?
            .0,
        201
    );
    // Recovery: one token per hour of injected time.
    now.store(3_599_999, Ordering::Relaxed);
    assert_eq!(create("three").await?.0, 429);
    now.store(3_600_000, Ordering::Relaxed);
    assert_eq!(create("three").await?.0, 201);
    let counted = usage(address, &accounts, "alice").await?;
    assert_eq!(counted["abuse"]["refusals"]["roomCreations"], json!(2), "{counted}");
    Ok(())
}

/// A stand-in worker executable that crashes after reading its input.
#[cfg(unix)]
fn crashing_worker(directory: &Directory) -> Result<PathBuf> {
    use std::{io::Write, os::unix::fs::OpenOptionsExt};
    let path = directory.0.join("crash");
    let mut file = fs::OpenOptions::new().write(true).create_new(true).mode(0o700).open(&path)?;
    file.write_all(b"#!/bin/sh\nwhile IFS= read -r line; do :; done\nkill -SEGV $$\n")?;
    Ok(path)
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn repeated_worker_failures_pause_a_tenants_decode_work_until_refilled() -> Result {
    let directory = Directory::new()?;
    let stubs = Directory::new()?;
    let accounts = Accounts::new()?;
    let tenants = json!({"defaults":{"workerFailuresPerHour":1,"workerFailureBurst":2}});
    let mut config = config(&json!({}), Some(&tenants));
    config["isolation"] = json!({"decode":true,"deadlineMillis":5000});
    // A room injected into directly, so it needs no worker to exist.
    let profile = configuration();
    let document = create_body("notes")?["document"].to_string();
    let mut room = breditor_collab_relay::Room::create_language_v4(
        &directory.0.join("notes.log"),
        &profile,
        &document,
        "alice",
    )?;
    room.grant("alice", "service:documents", Some(Role::Editor))?;
    drop(room);
    let (server, address, now) =
        serve(&directory, &accounts, &config, Some(crashing_worker(&stubs)?)).await?;
    let metrics = RelayMetrics::new(0).with_documents(&server);
    let scraped = metrics_exposition::parse(&metrics.render())?;
    let failed = [("kind", "create"), ("outcome", "failed")];
    let charged = "breditor_relay_worker_failures_charged_total";
    let paused_quota = [("quota", "worker_failures")];
    assert_eq!(scraped.value("breditor_relay_decode_worker_outcomes_total", &failed), Some(0.0));
    assert_eq!(scraped.value(charged, &[]), Some(0.0));
    assert_eq!(scraped.value("breditor_relay_quota_refusals_total", &paused_quota), Some(0.0));
    let unavailable = (503, json!({"kind":"error","code":"decode_unavailable"}));
    // At the limit: two crashing inputs (creation, then injection) are each answered `503`.
    assert_eq!(
        as_user(address, &accounts, "alice", "POST", "/documents/v1/rooms", &create_body("a")?)
            .await?,
        unavailable
    );
    let injection = json!({"baseRevision":"0","commands":[]});
    let inject = "/documents/v1/rooms/notes/injections";
    assert_eq!(
        as_user(address, &accounts, "alice", "POST", inject, &injection).await?,
        unavailable
    );
    // One past it: refused before any worker starts.
    let paused =
        json!({"kind":"error","code":"rate_limited","quota":"workerFailures","retryAfter":3600});
    assert_eq!(
        as_user(address, &accounts, "alice", "POST", "/documents/v1/rooms", &create_body("b")?)
            .await?,
        (429, paused.clone())
    );
    assert_eq!(
        as_user(address, &accounts, "alice", "POST", inject, &injection).await?,
        (429, paused)
    );
    let (_, workers) =
        as_user(address, &accounts, "admin", "GET", "/documents/v1/workers", &Value::Null).await?;
    assert_eq!(workers["create"]["failed"], json!(1), "{workers}");
    assert_eq!(workers["inject"]["failed"], json!(1), "{workers}");
    // Another tenant still reaches the worker.
    assert_eq!(
        as_user(address, &accounts, "bob", "POST", "/documents/v1/rooms", &create_body("c")?)
            .await?,
        unavailable
    );
    // Recovery: one token per hour of injected time.
    now.store(3_600_000, Ordering::Relaxed);
    assert_eq!(
        as_user(address, &accounts, "alice", "POST", "/documents/v1/rooms", &create_body("d")?)
            .await?,
        unavailable
    );
    let counted = usage(address, &accounts, "alice").await?;
    assert_eq!(counted["abuse"]["refusals"]["workerFailures"], json!(2), "{counted}");
    assert_eq!(counted["abuse"]["failedWorkers"], json!(3), "{counted}");
    // The operator metrics count the same failures and refusals server-wide, naming no tenant,
    // principal or room. Bob's crashing creation is charged too.
    let text = metrics.render();
    let scraped = metrics_exposition::parse(&text)?;
    let series = "breditor_relay_decode_worker_outcomes_total";
    assert_eq!(scraped.value(series, &failed), Some(3.0), "{text}");
    assert_eq!(scraped.value(series, &[("kind", "inject"), ("outcome", "failed")]), Some(1.0));
    assert_eq!(scraped.value(charged, &[]), Some(4.0), "{text}");
    assert_eq!(scraped.value("breditor_relay_quota_refusals_total", &paused_quota), Some(2.0));
    assert_eq!(scraped.value("breditor_relay_rooms_loaded", &[]), Some(1.0));
    assert_eq!(scraped.value("breditor_relay_rooms_max", &[]), Some(8.0));
    for forbidden in ["alice", "bob", "admin", "notes", "service:documents", "principal:"] {
        assert!(!text.contains(forbidden), "{forbidden}: {text}");
    }
    Ok(())
}

/// A worker wrapper that records each process ID (the wrapper `exec`s the real relay, so the ID
/// is the worker's own) for one-shot decode workers and room mirrors alike.
#[cfg(unix)]
fn recording_worker(directory: &Directory) -> Result<(PathBuf, PathBuf)> {
    use std::{io::Write, os::unix::fs::OpenOptionsExt};
    let path = directory.0.join("worker");
    let relay = env!("CARGO_BIN_EXE_breditor-collab-relay");
    let mut file = fs::OpenOptions::new().write(true).create_new(true).mode(0o700).open(&path)?;
    file.write_all(
        format!("#!/bin/sh\necho $$ >> \"$0.pids\"\nexec '{relay}' \"$@\"\n").as_bytes(),
    )?;
    Ok((path.clone(), directory.0.join("worker.pids")))
}
/// A socket request whose mirror may first run into the 10-second worker deadline.
#[cfg(unix)]
async fn rehearse(socket: &mut Socket, id: &str, value: Value) -> Result<Value> {
    request_within(socket, id, value, Duration::from_secs(30)).await
}
#[cfg(unix)]
fn spawned(pids: &std::path::Path) -> usize {
    fs::read_to_string(pids).map_or(0, |text| text.lines().count())
}
#[cfg(unix)]
fn signal_latest(pids: &std::path::Path, signal: &str) -> Result {
    let pid = fs::read_to_string(pids)?.lines().last().ok_or("worker pid")?.trim().to_owned();
    let status = std::process::Command::new("kill").args([signal, &pid]).status()?;
    assert!(status.success(), "kill {signal} {pid}");
    Ok(())
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn crashed_or_hung_edit_mirrors_are_charged_and_pause_the_tenants_rehearsed_work() -> Result {
    let directory = Directory::new()?;
    let stubs = Directory::new()?;
    let accounts = Accounts::new()?;
    let tenants = json!({"defaults":{"workerFailuresPerHour":1,"workerFailureBurst":3}});
    let mut config = config(&json!({}), Some(&tenants));
    // Long enough for a fresh debug-build worker to start; a stopped mirror is killed then.
    config["isolation"] = json!({"decode":true,"edits":true,"deadlineMillis":10_000});
    let (worker, pids) = recording_worker(&stubs)?;
    let (_server, address, now) = serve(&directory, &accounts, &config, Some(worker)).await?;
    let created =
        as_user(address, &accounts, "alice", "POST", "/documents/v1/rooms", &create_body("notes")?)
            .await?;
    assert_eq!(created.0, 201, "{}", created.1);
    let mut socket = open_socket(address, "notes").await?;
    assert_eq!(
        authenticate(&mut socket, "alice", accounts.token("alice")).await?["kind"],
        json!("authenticated")
    );
    assert_eq!(
        request(&mut socket, "register", json!({"kind":"register"})).await?["kind"],
        "registered"
    );
    let submit = json!({"kind":"submit","group":"not a group"});
    // A surviving rehearsal is not charged; the relay answers the bad group itself.
    let answered = rehearse(&mut socket, "warm", submit.clone()).await?;
    assert_ne!(answered["quota"], json!("workerFailures"), "{answered}");
    let mirrors = spawned(&pids);
    // At the burst: a crash (as a heap-cap kill also ends), a deadline kill and another crash
    // each refuse their request and spend one token.
    for (n, signal) in ["-KILL", "-STOP", "-KILL"].into_iter().enumerate() {
        signal_latest(&pids, signal)?;
        let refused = rehearse(&mut socket, &format!("failed-{n}"), submit.clone()).await?;
        assert_eq!(refused["code"], json!("invalid_request"), "{signal}: {refused}");
        if n < 2 {
            // The next rehearsal starts a fresh mirror and survives, uncharged.
            let answered = rehearse(&mut socket, &format!("fresh-{n}"), submit.clone()).await?;
            assert_ne!(answered["quota"], json!("workerFailures"), "{signal}: {answered}");
            assert_eq!(spawned(&pids), mirrors + n + 1, "{signal}");
        }
    }
    let (_, workers) =
        as_user(address, &accounts, "admin", "GET", "/documents/v1/workers", &Value::Null).await?;
    assert_eq!(
        (&workers["edits"]["failed"], &workers["edits"]["timedOut"]),
        (&json!(2), &json!(1))
    );
    // One past the burst: every rehearsed request is refused before any mirror work.
    let paused =
        json!({"kind":"error","code":"rate_limited","quota":"workerFailures","retryAfter":3600});
    let before = spawned(&pids);
    for (n, rehearsed) in [
        submit.clone(),
        json!({"kind":"documentPresence","sequence":"1","frame":"x"}),
        json!({"kind":"presence","sequence":"1","frame":"x"}),
    ]
    .into_iter()
    .enumerate()
    {
        assert_eq!(rehearse(&mut socket, &format!("paused-{n}"), rehearsed).await?, paused);
    }
    let preview = "/documents/v1/rooms/notes/versions/v/restore-preview";
    assert_eq!(
        as_user(address, &accounts, "alice", "GET", preview, &Value::Null).await?,
        (429, paused)
    );
    // Requests the mirror does not rehearse still run; no mirror was started or charged.
    assert_eq!(rehearse(&mut socket, "sync", json!({"kind":"sync"})).await?["kind"], "catchup");
    assert_eq!(spawned(&pids), before);
    let counted = usage(address, &accounts, "alice").await?;
    assert_eq!(counted["abuse"]["failedWorkers"], json!(3), "{counted}");
    assert_eq!(counted["abuse"]["refusals"]["workerFailures"], json!(4), "{counted}");
    // Recovery: one token per hour of injected time lets a fresh mirror rehearse again.
    now.store(3_600_000, Ordering::Relaxed);
    let answered = rehearse(&mut socket, "recovered", submit).await?;
    assert_ne!(answered["quota"], json!("workerFailures"), "{answered}");
    assert_eq!(spawned(&pids), before + 1);
    Ok(())
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn crashed_or_hung_review_mirrors_are_charged_and_pause_the_tenants_review_frames() -> Result
{
    let directory = Directory::new()?;
    let stubs = Directory::new()?;
    let accounts = Accounts::new()?;
    let tenants = json!({"defaults":{"workerFailuresPerHour":1,"workerFailureBurst":2}});
    let mut config = config(&json!({}), Some(&tenants));
    // Long enough for a fresh debug-build worker to start; a stopped mirror is killed then.
    config["isolation"] = json!({"decode":true,"edits":true,"deadlineMillis":10_000});
    let (worker, pids) = recording_worker(&stubs)?;
    let (server, address, now) = serve(&directory, &accounts, &config, Some(worker)).await?;
    let created =
        as_user(address, &accounts, "alice", "POST", "/documents/v1/rooms", &create_body("notes")?)
            .await?;
    assert_eq!(created.0, 201, "{}", created.1);
    server.with_room("notes", |room| room.enable_review("alice").map(|_| ())).await?;
    let mut socket = open_socket(address, "notes").await?;
    let authenticated = request(
        &mut socket,
        "auth",
        json!({"kind":"authenticate","principal":"alice","token":accounts.token("alice"),
            "capabilities":["reviewV1"]}),
    )
    .await?;
    assert_eq!(authenticated["kind"], json!("authenticated"), "{authenticated}");
    let registered =
        request(&mut socket, "review", json!({"kind":"reviewRegister","actor":"alice.comments"}))
            .await?;
    assert_eq!(registered["kind"], "reviewRegistered", "{registered}");
    let frame = json!({"kind":"reviewSubmit","frame":"not a frame"});
    // A surviving rehearsal is not charged; the relay answers the bad frame itself.
    let answered = rehearse(&mut socket, "warm", frame.clone()).await?;
    assert_ne!(answered["quota"], json!("workerFailures"), "{answered}");
    let mirrors = spawned(&pids);
    // At the burst: a crashed mirror and a mirror killed at the deadline each refuse their
    // frame and spend one token.
    for (n, signal) in ["-KILL", "-STOP"].into_iter().enumerate() {
        signal_latest(&pids, signal)?;
        let refused = rehearse(&mut socket, &format!("failed-{n}"), frame.clone()).await?;
        assert_eq!(refused["code"], json!("invalid_request"), "{signal}: {refused}");
        if n == 0 {
            // The next frame starts a fresh mirror and survives, uncharged.
            let answered = rehearse(&mut socket, "fresh", frame.clone()).await?;
            assert_ne!(answered["quota"], json!("workerFailures"), "{signal}: {answered}");
            assert_eq!(spawned(&pids), mirrors + 1, "{signal}");
        }
    }
    let (_, workers) =
        as_user(address, &accounts, "admin", "GET", "/documents/v1/workers", &Value::Null).await?;
    assert_eq!(
        (&workers["edits"]["failed"], &workers["edits"]["timedOut"]),
        (&json!(1), &json!(1))
    );
    // One past the burst: further review frames are refused before any mirror work.
    let paused =
        json!({"kind":"error","code":"rate_limited","quota":"workerFailures","retryAfter":3600});
    let before = spawned(&pids);
    for n in 0..2 {
        assert_eq!(rehearse(&mut socket, &format!("paused-{n}"), frame.clone()).await?, paused);
    }
    // Requests the mirror does not rehearse still run; no mirror was started or charged.
    assert_eq!(rehearse(&mut socket, "sync", json!({"kind":"sync"})).await?["kind"], "catchup");
    let synced = rehearse(&mut socket, "review-sync", json!({"kind":"reviewSync"})).await?;
    assert_ne!(synced["code"], json!("rate_limited"), "{synced}");
    assert_eq!(spawned(&pids), before);
    let counted = usage(address, &accounts, "alice").await?;
    assert_eq!(counted["abuse"]["failedWorkers"], json!(2), "{counted}");
    assert_eq!(counted["abuse"]["refusals"]["workerFailures"], json!(2), "{counted}");
    // Recovery: one token per hour of injected time lets a fresh mirror rehearse again.
    now.store(3_600_000, Ordering::Relaxed);
    let answered = rehearse(&mut socket, "recovered", frame).await?;
    assert_ne!(answered["quota"], json!("workerFailures"), "{answered}");
    assert_eq!(spawned(&pids), before + 1);
    Ok(())
}

/// `serve` over the guarded TLS listener, as `serve-documents --tls-cert … --tls-key …` does.
async fn serve_tls(
    directory: &Directory,
    accounts: &Accounts,
    config: &Value,
) -> Result<(DocumentServer, SocketAddr)> {
    let configuration = DocumentServerConfiguration::from_json(&config.to_string())?;
    let server = DocumentServer::open(
        &directory.0,
        Authentication::from_json(&accounts.json)?,
        configuration,
    )?;
    let certificates = breditor_collab_relay::server::TlsCertificates::load(
        tls_fixtures::fixture("a.pem"),
        tls_fixtures::fixture("a.key"),
    )?;
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let address = listener.local_addr()?;
    let listener = server.guarded_tls_listener(listener, certificates.server_config()?)?;
    let service = server.router().into_make_service_with_connect_info::<PeerAddress>();
    tokio::spawn(async move {
        let _ = axum::serve(listener, service).await;
    });
    Ok((server, address))
}
type TlsStream = tokio_rustls::client::TlsStream<TcpStream>;
async fn tls_connect(address: SocketAddr) -> Result<TlsStream> {
    use rustls::pki_types::{CertificateDer, ServerName, pem::PemObject};
    let mut roots = rustls::RootCertStore::empty();
    roots.add(CertificateDer::from_pem_file(tls_fixtures::fixture("ca.pem"))?)?;
    let config = rustls::ClientConfig::builder_with_provider(Arc::new(
        rustls::crypto::ring::default_provider(),
    ))
    .with_safe_default_protocol_versions()?
    .with_root_certificates(roots)
    .with_no_client_auth();
    let tcp = TcpStream::connect(address).await?;
    let connector = tokio_rustls::TlsConnector::from(Arc::new(config));
    Ok(tokio::time::timeout(
        Duration::from_secs(5),
        connector.connect(ServerName::try_from("localhost")?, tcp),
    )
    .await??)
}
async fn tls_health(stream: &mut TlsStream) -> Result<String> {
    stream.write_all(b"GET /health HTTP/1.1\r\nhost: localhost\r\n\r\n").await?;
    let mut buffer = vec![0_u8; 1024];
    let read = tokio::time::timeout(Duration::from_secs(5), stream.read(&mut buffer)).await??;
    Ok(String::from_utf8_lossy(&buffer[..read]).into_owned())
}
/// Poll `report` until `ready` holds (the accept loop runs concurrently with the test).
async fn settled(server: &DocumentServer, ready: impl Fn(&Value) -> bool) -> Result<Value> {
    for _ in 0..200 {
        let report = server.address_report();
        if ready(&report) {
            return Ok(report);
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    Err(format!("address report never settled: {}", server.address_report()).into())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn tls_handshakes_are_capped_per_address_before_they_start_and_time_out() -> Result {
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let limits = json!({"connectionsPerAddress":3,"tlsHandshakesPerAddress":2,
        "tlsHandshakeTimeoutMillis":2000});
    let (server, address) = serve_tls(&directory, &accounts, &config(&limits, None)).await?;
    assert_eq!(server.address_report()["limits"]["tlsHandshakesPerAddress"], json!(2));
    // At the handshake limit: two silent clients hold handshakes (and connection slots).
    let started = std::time::Instant::now();
    let mut silent = [TcpStream::connect(address).await?, TcpStream::connect(address).await?];
    settled(&server, |r| r["usage"]["tlsHandshakes"] == json!(2)).await?;
    // One past it: closed on accept, before any handshake work and well before the deadline.
    let mut third = TcpStream::connect(address).await?;
    assert!(closed_within(&mut third, Duration::from_millis(1500)).await);
    assert!(tls_connect(address).await.is_err(), "a real client is refused too");
    let report = settled(&server, |r| r["refusals"]["tlsHandshakesPerAddress"] == json!(2)).await?;
    assert_eq!(report["usage"]["connections"], json!(2), "{report}");
    // The deadline closes the silent handshakes and frees their slots.
    for stream in &mut silent {
        assert!(closed_within(stream, Duration::from_secs(5)).await);
    }
    assert!(started.elapsed() >= Duration::from_millis(1900), "{:?}", started.elapsed());
    let report = settled(&server, |r| r["usage"]["connections"] == json!(0)).await?;
    assert_eq!(report["refusals"]["tlsHandshakesTimedOut"], json!(2), "{report}");
    assert_eq!(report["usage"]["tlsHandshakes"], json!(0), "{report}");
    // Established connections keep their slot: three at the connection limit are served...
    let mut open = Vec::new();
    for _ in 0..3 {
        let mut stream = tls_connect(address).await?;
        assert!(tls_health(&mut stream).await?.starts_with("HTTP/1.1 200"));
        open.push(stream);
    }
    // ...and a fourth TCP connection is closed before its handshake.
    let mut fourth = TcpStream::connect(address).await?;
    assert!(closed_within(&mut fourth, Duration::from_millis(1500)).await);
    let report = server.address_report();
    assert_eq!(report["refusals"]["connectionsPerAddress"], json!(1), "{report}");
    assert_eq!(report["usage"]["connections"], json!(3), "{report}");
    // Recovery: closing one frees its slot for a new handshake.
    drop(open.pop());
    settled(&server, |r| r["usage"]["connections"] == json!(2)).await?;
    let mut again = tls_connect(address).await?;
    assert!(tls_health(&mut again).await?.starts_with("HTTP/1.1 200"));
    Ok(())
}

/// How much real-IPv6 coverage the host must provide (`BREDITOR_REQUIRE_IPV6_PEERS`): unset skips
/// whatever the host cannot provide, `loopback` requires `::1`, and `prefix` also requires two
/// local addresses in one /64 (CI adds two ULAs to the loopback interface for this).
fn required_ipv6_coverage() -> Result<u8> {
    let value = match std::env::var("BREDITOR_REQUIRE_IPV6_PEERS") {
        Err(std::env::VarError::NotPresent) => String::new(),
        value => value?,
    };
    match value.as_str() {
        "" => Ok(0),
        "loopback" => Ok(1),
        "prefix" => Ok(2),
        other => {
            Err(format!("BREDITOR_REQUIRE_IPV6_PEERS={other:?}: use loopback or prefix").into())
        }
    }
}

/// The host's own IPv6 addresses with their interface scope: `::1` plus whatever the kernel lists
/// (`/proc/net/if_inet6` on Linux, `ifconfig` elsewhere). Unusable ones are filtered later.
fn listed_ipv6_addresses() -> Vec<SocketAddrV6> {
    let mut found = vec![SocketAddrV6::new(Ipv6Addr::LOCALHOST, 0, 0, 0)];
    let link_local = |ip: &Ipv6Addr| ip.segments()[0] & 0xffc0 == 0xfe80;
    if let Ok(table) = fs::read_to_string("/proc/net/if_inet6") {
        // `<32 hex digits> <ifindex> <prefix> <scope> <flags> <name>` per address.
        for line in table.lines() {
            let fields: Vec<&str> = line.split_whitespace().collect();
            let (Some(hex), Some(index)) = (fields.first(), fields.get(1)) else { continue };
            let (Ok(bits), Ok(index)) =
                (u128::from_str_radix(hex, 16), u32::from_str_radix(index, 16))
            else {
                continue;
            };
            let ip = Ipv6Addr::from(bits);
            found.push(SocketAddrV6::new(ip, 0, 0, if link_local(&ip) { index } else { 0 }));
        }
    } else if let Ok(output) = std::process::Command::new("/sbin/ifconfig").output() {
        // `inet6 <address>[%<interface>] prefixlen <n> ... [scopeid 0x<index>]` per address.
        for line in String::from_utf8_lossy(&output.stdout).lines() {
            let mut words = line.split_whitespace();
            if words.next() != Some("inet6") {
                continue;
            }
            let Some(Ok(ip)) =
                words.next().map(|word| word.split('%').next().unwrap_or(word).parse())
            else {
                continue;
            };
            let words: Vec<&str> = line.split_whitespace().collect();
            let scope = words
                .iter()
                .position(|word| *word == "scopeid")
                .and_then(|at| words.get(at + 1))
                .and_then(|hex| u32::from_str_radix(hex.trim_start_matches("0x"), 16).ok())
                .unwrap_or(0);
            found.push(SocketAddrV6::new(ip, 0, 0, if link_local(&ip) { scope } else { 0 }));
        }
    }
    found.sort_by_key(|address| (u128::from(*address.ip()), address.scope_id()));
    found.dedup_by_key(|address| *address.ip());
    found
}

/// A real TCP connection whose peer address is `source`, to the server on `port` at `source`.
async fn connect_from(source: SocketAddrV6, port: u16) -> Result<TcpStream> {
    let socket = tokio::net::TcpSocket::new_v6()?;
    socket.bind(SocketAddr::V6(SocketAddrV6::new(*source.ip(), 0, 0, source.scope_id())))?;
    let target = SocketAddr::V6(SocketAddrV6::new(*source.ip(), port, 0, source.scope_id()));
    Ok(tokio::time::timeout(Duration::from_secs(2), socket.connect(target)).await??)
}

/// The listed addresses this host can actually connect from and to on an `[::]` listener.
async fn usable_ipv6_addresses() -> Vec<SocketAddrV6> {
    let Ok(probe) = TcpListener::bind("[::]:0").await else { return Vec::new() };
    let Ok(port) = probe.local_addr().map(|address| address.port()) else { return Vec::new() };
    let mut usable = Vec::new();
    for address in listed_ipv6_addresses() {
        let accepted = async {
            let client = connect_from(address, port).await?;
            let (_server_side, peer) =
                tokio::time::timeout(Duration::from_secs(2), probe.accept()).await??;
            drop(client);
            Result::Ok(peer)
        };
        if let Ok(SocketAddr::V6(peer)) = accepted.await
            && peer.ip() == address.ip()
        {
            usable.push(address);
        }
    }
    usable
}

/// The relay's default address group of `address`: its /64 and, for link-local addresses only,
/// its interface scope.
fn group64(address: &SocketAddrV6) -> (u128, u32) {
    let link_local = address.ip().is_unicast_link_local();
    (u128::from(*address.ip()) >> 64, if link_local { address.scope_id() } else { 0 })
}

async fn served_from(source: SocketAddrV6, port: u16) -> Result<TcpStream> {
    let mut stream = connect_from(source, port).await?;
    let reply = health(&mut stream).await?;
    if !reply.starts_with("HTTP/1.1 200") {
        return Err(format!("{source} was not served: {reply}").into());
    }
    Ok(stream)
}

async fn refused_from(source: SocketAddrV6, port: u16) -> Result<bool> {
    let Ok(mut stream) = connect_from(source, port).await else { return Ok(true) };
    let _ = stream.write_all(b"GET /health HTTP/1.1\r\nhost: 127.0.0.1\r\n\r\n").await;
    Ok(closed_within(&mut stream, Duration::from_secs(5)).await)
}

/// Per-address limits from real IPv6 peers rather than synthetic addresses: the server listens on
/// `[::]` and every client binds a local IPv6 address of this host as its source, so the guarded
/// listener sees the kernel's real peer addresses. `::1` checks the connection cap at the limit,
/// one past it and after recovery. When the host has two addresses in one group (one /64, and
/// for link-local addresses one interface: the ULAs Linux PR CI adds to `lo`, or a global address
/// with its temporary addresses), they share one connection cap and one failed-authentication
/// budget while another group does not, and `ipv6PrefixLength: 128` separates them. Hosts
/// without IPv6 skip (see [`required_ipv6_coverage`]).
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn real_ipv6_peers_are_grouped_by_prefix_and_capped() -> Result {
    let required = required_ipv6_coverage()?;
    let usable = usable_ipv6_addresses().await;
    let loopback = SocketAddrV6::new(Ipv6Addr::LOCALHOST, 0, 0, 0);
    if !usable.contains(&loopback) {
        assert!(required == 0, "BREDITOR_REQUIRE_IPV6_PEERS: no usable IPv6 loopback");
        eprintln!("skipped: this host cannot connect over IPv6 loopback");
        return Ok(());
    }
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;

    // ::1 at the connection limit, one past it, and after recovery.
    let limits = json!({"connectionsPerAddress":2});
    let (server, address, _) =
        serve_on(&directory, &accounts, &config(&limits, None), None, "[::]:0").await?;
    let port = address.port();
    let first = served_from(loopback, port).await?;
    let second = served_from(loopback, port).await?;
    assert!(refused_from(loopback, port).await?, "a third ::1 connection is one past the cap");
    let report = settled(&server, |r| r["refusals"]["connectionsPerAddress"] == json!(1)).await?;
    assert_eq!(report["usage"]["connections"], json!(2), "{report}");
    assert_eq!(report["limits"]["ipv6PrefixLength"], json!(64), "{report}");
    drop(first);
    settled(&server, |r| r["usage"]["connections"] == json!(1)).await?;
    let again = served_from(loopback, port).await?;
    drop((second, again));
    settled(&server, |r| r["usage"]["connections"] == json!(0)).await?;
    drop(server);

    // Two addresses of one group, and an address in another group.
    let shared = usable.iter().find_map(|a| {
        usable.iter().find(|b| b.ip() != a.ip() && group64(a) == group64(b)).map(|b| (*a, *b))
    });
    let Some((a, b, other)) = shared
        .and_then(|(a, b)| usable.iter().find(|c| group64(c) != group64(&a)).map(|c| (a, b, *c)))
    else {
        assert!(
            required < 2,
            "BREDITOR_REQUIRE_IPV6_PEERS=prefix: no two usable addresses in one group ({usable:?})"
        );
        eprintln!(
            "skipped the shared-prefix half: no two usable addresses in one /64 on one interface \
             ({usable:?})"
        );
        return Ok(());
    };
    eprintln!("real IPv6 peers {a} and {b} share a group; {other} does not");

    let directory = Directory::new()?;
    let limits = json!({"connectionsPerAddress":2,"authFailuresPerMinute":60,"authFailureBurst":2});
    let (server, address, _) =
        serve_on(&directory, &accounts, &config(&limits, None), None, "[::]:0").await?;
    let port = address.port();
    // At the group's limit with one connection from each address; one past it from either.
    let held = [served_from(a, port).await?, served_from(b, port).await?];
    assert!(refused_from(a, port).await?, "{a} shares {b}'s /64 cap");
    assert!(refused_from(b, port).await?, "{b} shares {a}'s /64 cap");
    let outside = served_from(other, port).await?;
    let report = settled(&server, |r| r["refusals"]["connectionsPerAddress"] == json!(2)).await?;
    assert_eq!(report["usage"]["connections"], json!(3), "{report}");
    drop((held, outside));
    settled(&server, |r| r["usage"]["connections"] == json!(0)).await?;
    // Failed authentication from `a` spends the budget `b` shares; `other` keeps its own.
    let zeros = "0".repeat(64);
    for _ in 0..2 {
        let (status, _, _) = exchange(
            connect_from(a, port).await?,
            "GET",
            "/documents/v1/rooms",
            Some(("alice", zeros.as_str())),
            &Value::Null,
        )
        .await?;
        assert_eq!(status, 403);
    }
    let bob = Some(("bob", accounts.token("bob")));
    let mut blocked = false;
    for _ in 0..100 {
        let (status, _, _) =
            exchange(connect_from(b, port).await?, "GET", "/documents/v1/rooms", bob, &Value::Null)
                .await?;
        if status == 429 {
            blocked = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert!(blocked, "{b} is blocked by {a}'s refused credentials");
    let (status, _, _) =
        exchange(connect_from(other, port).await?, "GET", "/documents/v1/rooms", bob, &Value::Null)
            .await?;
    assert_eq!(status, 200, "{other} is in another /64");
    drop(server);

    // With ipv6PrefixLength 128 each address is its own group.
    let directory = Directory::new()?;
    let limits = json!({"connectionsPerAddress":2,"ipv6PrefixLength":128});
    let (server, address, _) =
        serve_on(&directory, &accounts, &config(&limits, None), None, "[::]:0").await?;
    let port = address.port();
    let held = [
        served_from(a, port).await?,
        served_from(a, port).await?,
        served_from(b, port).await?,
        served_from(b, port).await?,
    ];
    assert!(refused_from(a, port).await?);
    let report = settled(&server, |r| r["refusals"]["connectionsPerAddress"] == json!(1)).await?;
    assert_eq!(report["usage"]["connections"], json!(4), "{report}");
    assert_eq!(report["limits"]["ipv6PrefixLength"], json!(128), "{report}");
    drop(held);
    Ok(())
}

/// Link-local peers are grouped per interface: every link-local address is in `fe80::/64`, so
/// without the scope all of them (on every interface) would share one connection cap and one
/// failed-authentication budget. With real peers from two link-local addresses on different
/// interfaces of this host (macOS has `fe80::1%lo0` and one on each up interface), each gets its
/// own cap and budget. Skips, with the reason, on hosts without two usable link-local scopes
/// (Linux PR CI has no link-local address on `lo`).
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn real_ipv6_peers_on_two_link_local_interfaces_are_separate_groups() -> Result {
    let usable = usable_ipv6_addresses().await;
    let link_local: Vec<SocketAddrV6> = usable
        .iter()
        .filter(|a| a.ip().is_unicast_link_local() && a.scope_id() != 0)
        .copied()
        .collect();
    let pair = link_local
        .iter()
        .find_map(|a| link_local.iter().find(|b| b.scope_id() != a.scope_id()).map(|b| (*a, *b)));
    let Some((a, b)) = pair else {
        eprintln!(
            "skipped: this host has no two usable link-local addresses on different interfaces \
             ({usable:?})"
        );
        return Ok(());
    };
    eprintln!("real link-local peers {a} and {b} are on different interfaces");
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let limits = json!({"connectionsPerAddress":1,"authFailuresPerMinute":60,"authFailureBurst":1});
    let (server, address, _) =
        serve_on(&directory, &accounts, &config(&limits, None), None, "[::]:0").await?;
    let port = address.port();
    // One connection from each interface is at each group's cap; a second from either is past it.
    let held = [served_from(a, port).await?, served_from(b, port).await?];
    assert!(refused_from(a, port).await?, "{a} is one past its interface's cap");
    assert!(refused_from(b, port).await?, "{b} is one past its interface's cap");
    let report = settled(&server, |r| r["refusals"]["connectionsPerAddress"] == json!(2)).await?;
    assert_eq!(report["usage"]["connections"], json!(2), "{report}");
    drop(held);
    settled(&server, |r| r["usage"]["connections"] == json!(0)).await?;
    // Failed authentication from `a` spends only its interface's budget.
    let zeros = "0".repeat(64);
    let (status, _, _) = exchange(
        connect_from(a, port).await?,
        "GET",
        "/documents/v1/rooms",
        Some(("alice", zeros.as_str())),
        &Value::Null,
    )
    .await?;
    assert_eq!(status, 403);
    let bob = Some(("bob", accounts.token("bob")));
    let mut blocked = false;
    for _ in 0..100 {
        let (status, _, _) =
            exchange(connect_from(a, port).await?, "GET", "/documents/v1/rooms", bob, &Value::Null)
                .await?;
        if status == 429 {
            blocked = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert!(blocked, "{a} is blocked by its own refused credentials");
    let (status, _, _) =
        exchange(connect_from(b, port).await?, "GET", "/documents/v1/rooms", bob, &Value::Null)
            .await?;
    assert_eq!(status, 200, "{b} is on another interface");
    drop(server);
    Ok(())
}

/// Opt-in timing at the default 64 live sockets per room (`docs/SUPPORTED_LIMITS.md`, Peers): each
/// upgrade and authentication up to the limit, the `503` refusal one past it, and the released slot.
/// `cargo test --release --features server --test document_abuse_controls -- --ignored --nocapture`
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "opt-in native timing workload"]
async fn limit_costs_sockets_per_room() -> Result {
    const SOCKETS: usize = 64;
    let directory = Directory::new()?;
    let accounts = Accounts::new()?;
    let (server, address, _) =
        serve(&directory, &accounts, &config(&json!({}), None), None).await?;
    let created =
        as_user(address, &accounts, "alice", "POST", "/documents/v1/rooms", &create_body("notes")?)
            .await?;
    assert_eq!(created.0, 201);
    let millis = |started: std::time::Instant| started.elapsed().as_secs_f64() * 1000.0;
    let (mut upgrades, mut authentications, mut sockets) = (Vec::new(), Vec::new(), Vec::new());
    for _ in 0..SOCKETS {
        let started = std::time::Instant::now();
        let mut socket = open_socket(address, "notes").await?;
        upgrades.push(millis(started));
        let started = std::time::Instant::now();
        let reply = authenticate(&mut socket, "alice", accounts.token("alice")).await?;
        authentications.push(millis(started));
        assert_eq!(reply["kind"], json!("authenticated"), "{reply}");
        sockets.push(socket);
    }
    // One past the room's budget: the upgrade is refused with `503`, and the open sockets still work.
    let started = std::time::Instant::now();
    let refused = open_socket(address, "notes").await;
    let refusal_ms = millis(started);
    let refusal =
        refused.err().map(|error| error.to_string()).ok_or("the 65th upgrade must be refused")?;
    assert!(refusal.contains("503"), "{refusal}");
    let sync = request(&mut sockets[SOCKETS - 1], "s", json!({"kind":"sync"})).await?;
    assert_eq!(sync["kind"], json!("catchup"));
    let mut first = sockets.remove(0);
    first.close(None).await?;
    drop(first);
    let started = std::time::Instant::now();
    let mut released = None;
    for _ in 0..200 {
        if let Ok(socket) = open_socket(address, "notes").await {
            released = Some(socket);
            break;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    let release_ms = millis(started);
    assert!(released.is_some(), "a closed socket releases the room slot");
    let refused_count = server.address_report()["refusals"]["socketsRefused"].as_u64();
    let summary = |values: &mut Vec<f64>| {
        values.sort_by(f64::total_cmp);
        let at = |percent: usize| values[(values.len() * percent).div_ceil(100).max(1) - 1];
        json!({"samples":values.len(),"p50Ms":at(50),"p95Ms":at(95),"maxMs":values[values.len()-1]})
    };
    println!(
        "{}",
        json!({"format":"breditor/native-relay-limit-cost","formatVersion":1,"workload":"sockets-per-room",
            "limits":{"socketsPerRoom":SOCKETS},"upgrade":summary(&mut upgrades),
            "authenticate":summary(&mut authentications),
            "refusal":{"65th upgrade":refusal,"ms":refusal_ms,"socketsRefused":refused_count},
            "openSocketsStillServe":true,"releasedSlotReopenMs":release_ms})
    );
    Ok(())
}

/// `GET /documents/v1/rooms` as `principal` (with `token`) through a proxy that forwarded
/// `client`: the status and body.
async fn forwarded_rooms(
    address: SocketAddr,
    client: &str,
    principal: &str,
    token: &str,
) -> Result<(u16, Value)> {
    let mut stream = TcpStream::connect(address).await?;
    let head = format!(
        "GET /documents/v1/rooms HTTP/1.1\r\nhost: 127.0.0.1\r\nconnection: close\r\nforwarded: for=\"{client}\";proto=https\r\nauthorization: Bearer {token}\r\nx-breditor-principal: {principal}\r\n\r\n"
    );
    stream.write_all(head.as_bytes()).await?;
    let mut response = Vec::new();
    tokio::time::timeout(Duration::from_secs(5), stream.read_to_end(&mut response)).await??;
    let text = String::from_utf8_lossy(&response).into_owned();
    // A connection closed on accept (an address group past `connectionsPerAddress`) has no
    // response at all: name the request instead of failing to parse it.
    let status =
        text.split_whitespace().nth(1).and_then(|status| status.parse().ok()).ok_or_else(|| {
            format!(
                "{principal} as {client}: no HTTP status in {} response bytes: {text:?}",
                response.len()
            )
        })?;
    let body = text.split_once("\r\n\r\n").map_or("", |(_, body)| body);
    Ok((status, serde_json::from_str(body).unwrap_or(Value::Null)))
}
/// A room socket opened through a proxy that forwarded `client`.
async fn open_forwarded_socket(address: SocketAddr, room: &str, client: &str) -> Result<Socket> {
    let mut request = format!("ws://{address}/rooms/{room}/ws").into_client_request()?;
    request.headers_mut().insert("origin", ORIGIN.parse()?);
    request.headers_mut().insert("forwarded", format!("for=\"{client}\"").parse()?);
    Ok(tokio_tungstenite::connect_async(request).await?.0)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn document_clients_behind_a_trusted_proxy_have_their_own_limits_and_share_an_untrusted_one()
-> Result {
    let zeros = "0".repeat(64);
    for trusted in [true, false] {
        let directory = Directory::new()?;
        let accounts = Accounts::new()?;
        let proxies = if trusted { "127.0.0.0/8" } else { "10.0.0.0/8" };
        // Behind a trusted proxy a proxied client's slot is released before its response ends, so
        // one slot per client is deterministic. An untrusted proxy's slots are TCP connections,
        // released only when the server drops a closed connection, which can be after the client
        // read EOF (see `settled` above): a cap of 1 would refuse the next back-to-back request
        // on accept. That case checks the shared failure budget, so it keeps the default cap;
        // `serve_abuse_controls` checks the shared connection cap itself.
        let connections = if trusted { 1 } else { 256 };
        let limits = json!({"connectionsPerAddress":connections,"authFailureBurst":1,
            "authFailuresPerMinute":60});
        let (server, address, _) = serve_behind(
            &directory,
            &accounts,
            &config(&limits, None),
            None,
            "127.0.0.1:0",
            proxies,
        )
        .await?;
        let bob = accounts.token("bob");
        if !trusted {
            // Behind an untrusted proxy every client is the proxy: one refused credential from
            // one forwarded client blocks every other.
            let (status, _) = forwarded_rooms(address, "203.0.113.1", "alice", &zeros).await?;
            assert_eq!(status, 403);
            let (status, body) = forwarded_rooms(address, "[2001:db8::2]:443", "bob", bob).await?;
            assert_eq!((status, body["quota"].as_str()), (429, Some("authFailures")), "{body}");
            let report = server.address_report();
            assert_eq!(report["trustedProxies"]["forwardedRequests"], json!(0), "{report}");
            continue;
        }
        assert_eq!(
            as_user(
                address,
                &accounts,
                "alice",
                "POST",
                "/documents/v1/rooms",
                &create_body("notes")?
            )
            .await?
            .0,
            201
        );
        // A socket from one forwarded client holds that client's only slot.
        let mut socket = open_forwarded_socket(address, "notes", "203.0.113.1").await?;
        let (status, body) = forwarded_rooms(address, "203.0.113.1", "bob", bob).await?;
        assert_eq!(
            (status, body["quota"].as_str()),
            (429, Some("connectionsPerAddress")),
            "{body}"
        );
        assert_eq!(forwarded_rooms(address, "[2001:db8::2]:443", "bob", bob).await?.0, 200);
        // With `Forwarded` selected, a client-supplied `X-Forwarded-For` alone is not read: the
        // request is limited as the proxy (whose slot is free), not as the client at its cap.
        let mut stream = TcpStream::connect(address).await?;
        stream
            .write_all(
                format!("GET /documents/v1/rooms HTTP/1.1\r\nhost: 127.0.0.1\r\nconnection: close\r\nx-forwarded-for: 203.0.113.1\r\nauthorization: Bearer {bob}\r\nx-breditor-principal: bob\r\n\r\n")
                    .as_bytes(),
            )
            .await?;
        let mut reply = Vec::new();
        tokio::time::timeout(Duration::from_secs(5), stream.read_to_end(&mut reply)).await??;
        let reply = String::from_utf8_lossy(&reply);
        assert!(reply.starts_with("HTTP/1.1 200"), "{reply}");
        // A refused credential blocks its own client only: the IPv6 client's /64, not the
        // IPv4 client or another /64.
        assert_eq!(forwarded_rooms(address, "[2001:db8::2]:443", "alice", &zeros).await?.0, 403);
        let (status, body) = forwarded_rooms(address, "[2001:db8::3]", "bob", bob).await?;
        assert_eq!((status, body["quota"].as_str()), (429, Some("authFailures")), "{body}");
        assert_eq!(forwarded_rooms(address, "[2001:db8:0:1::3]", "bob", bob).await?.0, 200);
        let reply = authenticate(&mut socket, "alice", accounts.token("alice")).await?;
        assert_eq!(reply["kind"], "authenticated", "{reply}");
        // Recovery: closing the socket frees the first client's slot.
        drop(socket);
        let mut status = 0;
        for _ in 0..250 {
            status = forwarded_rooms(address, "203.0.113.1", "bob", bob).await?.0;
            if status == 200 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert_eq!(status, 200);
        let report = admin_report(address, &accounts).await?;
        let section = &report["addresses"]["trustedProxies"];
        assert_eq!(section["networks"], json!(1), "{report}");
        assert!(section["forwardedRequests"].as_u64().is_some_and(|n| n >= 6), "{report}");
        assert!(section["fallbackRequests"].as_u64().is_some_and(|n| n >= 3), "{report}");
        assert_eq!(section["header"], json!("forwarded"), "{report}");
    }
    Ok(())
}
