//! Single-room relay (`serve`) abuse controls: the same per-address connection caps,
//! failed-authentication budgets, per-socket byte rates (every inbound frame, with its frame
//! overhead) and ping rates as the document server, through [`ConnectionGuard`] and its guarded
//! listener. Each control is checked at its limit, one past it, and after recovery.
#![cfg(feature = "server")]
#![allow(clippy::too_many_lines)]
use breditor_collab_feasibility::rich_replica::SharedRichProfile;
use breditor_collab_relay::{
    Room,
    server::{
        self, Authentication, ConnectionGuard, PeerAddress, RelayOperationsConfiguration,
        TrustedProxies,
    },
};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use std::{
    fs,
    net::SocketAddr,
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

const ORIGIN: &str = "http://127.0.0.1:49811";
const MIB: usize = 1024 * 1024;
/// Bytes each inbound frame costs on top of its payload.
const OVERHEAD: usize = 14;

struct Fixture {
    directory: PathBuf,
    token: String,
    authentication: String,
}
impl Fixture {
    fn new() -> Result<(Self, Room)> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_nanos();
        let directory = std::env::temp_dir().join(format!(
            "breditor-serve-abuse-{}-{nonce}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&directory)?;
        let (token, hash) = Authentication::issue_token()?;
        let authentication = json!({"format":"breditor/relay-auth","formatVersion":1,
            "origins":[ORIGIN],"accounts":[{"principal":"owner","tokenHash":hash}]})
        .to_string();
        let schema = json!({"name":"example/serve-abuse","version":1});
        let configuration = json!({"format":"breditor/shared-rich-profile","formatVersion":1,
            "schema":schema,"extensions":[]})
        .to_string();
        let profile = SharedRichProfile::from_configuration_json(&configuration)?;
        let document = json!({"format":"breditor/document","formatVersion":2,"schema":schema,
            "schemaFingerprint":profile.schema().fingerprint().to_string(),
            "root":{"kind":"element","type":"breditor/document","entityId":null,
                "properties":{"breditor/document-id":"room"},"children":[
                    {"kind":"element","type":"breditor/paragraph","entityId":null,
                    "properties":{"breditor/block-id":"p"},"children":[]}]}})
        .to_string();
        let room = Room::create(&directory.join("room.log"), &configuration, &document, "owner")?;
        Ok((Self { directory, token, authentication }, room))
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.directory);
    }
}

/// Serve the room as `serve` does: the operations file's `limits`, the guard attached to the
/// router, the guarded listener and peer-address connect info.
async fn serve(limits: &Value) -> Result<(Fixture, ConnectionGuard, SocketAddr, Arc<AtomicU64>)> {
    serve_behind(limits, "").await
}
/// [`serve`] with `--trusted-proxies proxies`.
async fn serve_behind(
    limits: &Value,
    proxies: &str,
) -> Result<(Fixture, ConnectionGuard, SocketAddr, Arc<AtomicU64>)> {
    let (fixture, room) = Fixture::new()?;
    let operations = RelayOperationsConfiguration::from_json(
        &json!({"format":"breditor/relay-operations","formatVersion":1,"limits":limits})
            .to_string(),
    )?;
    let guard = ConnectionGuard::new(operations.limits);
    guard.set_trusted_proxies(TrustedProxies::parse(proxies)?);
    let now = Arc::new(AtomicU64::new(0));
    let clock = now.clone();
    guard.set_clock(Arc::new(move || clock.load(Ordering::Relaxed)));
    let router = server::router(room, Authentication::from_json(&fixture.authentication)?);
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let address = listener.local_addr()?;
    let listener = guard.guarded_listener(listener);
    let service = guard.attach(router).into_make_service_with_connect_info::<PeerAddress>();
    tokio::spawn(async move {
        let _ = axum::serve(listener, service).await;
    });
    Ok((fixture, guard, address, now))
}

type Socket = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<TcpStream>>;
async fn open_socket(address: SocketAddr) -> Result<Socket> {
    let mut request = format!("ws://{address}/ws").into_client_request()?;
    request.headers_mut().insert("origin", ORIGIN.parse()?);
    Ok(tokio_tungstenite::connect_async(request).await?.0)
}
fn envelope(id: &str, request: &Value) -> String {
    json!({"format":"breditor/relay","formatVersion":1,"id":id,"request":request}).to_string()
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
async fn authenticate(socket: &mut Socket, token: &str) -> Result<Value> {
    let request = json!({"kind":"authenticate","principal":"owner","token":token});
    send_text(socket, "auth", envelope("auth", &request)).await
}
/// A `submit` envelope (refused for want of a lease, so it reaches the room cheaply) padded to
/// exactly `bytes` bytes.
fn padded(id: &str, bytes: usize) -> Result<String> {
    let text = |group: &str| envelope(id, &json!({"kind":"submit","group":group}));
    let base = text("").len();
    let padded = text(&"x".repeat(bytes.checked_sub(base).ok_or("padding")?));
    assert_eq!(padded.len(), bytes);
    Ok(padded)
}
fn byte_limited(retry_after: u64) -> Value {
    json!({"kind":"error","code":"rate_limited","quota":"messageBytes","retryAfter":retry_after})
}
/// The reply was not a byte-rate refusal (the room answered it).
fn ran(reply: &Value) -> bool {
    reply["kind"] == "error" && reply["code"] != "rate_limited"
}
/// Send a ping, then `probe` (text); `true` when a pong arrived before the probe's reply (the
/// relay's or the WebSocket library's automatic one). The probe's reply is returned too.
async fn ping_then(
    socket: &mut Socket,
    payload: &[u8],
    id: &str,
    probe: String,
) -> Result<(bool, Value)> {
    socket.send(Message::Ping(payload.to_vec().into())).await?;
    socket.send(Message::Text(probe.into())).await?;
    let mut answered = false;
    loop {
        let message = tokio::time::timeout(Duration::from_secs(10), socket.next())
            .await?
            .ok_or("closed")??;
        match message {
            Message::Pong(data) if data.as_ref() == payload => answered = true,
            Message::Text(text) => {
                let reply: Value = serde_json::from_str(&text)?;
                if reply["id"] == json!(id) {
                    return Ok((answered, reply["result"].clone()));
                }
            }
            _ => {}
        }
    }
}
async fn ping_answered(socket: &mut Socket, payload: &[u8], id: &str) -> Result<bool> {
    let probe = envelope(id, &json!({"kind":"sync"}));
    Ok(ping_then(socket, payload, id, probe).await?.0)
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
async fn health(stream: &mut TcpStream) -> Result<String> {
    stream.write_all(b"GET /health HTTP/1.1\r\nhost: 127.0.0.1\r\n\r\n").await?;
    let mut buffer = vec![0_u8; 1024];
    let read = tokio::time::timeout(Duration::from_secs(5), stream.read(&mut buffer)).await??;
    Ok(String::from_utf8_lossy(&buffer[..read]).into_owned())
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

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn connections_per_address_are_capped_and_released_on_close() -> Result {
    let (_fixture, guard, address, _) = serve(&json!({"connectionsPerAddress":2})).await?;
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
    let report = guard.report();
    assert!(report["refusals"]["connectionsPerAddress"].as_u64().is_some_and(|n| n >= 1));
    assert_eq!(report["limits"]["connectionsPerAddress"], json!(2));
    drop((second, again));
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn refused_socket_credentials_block_the_address_until_its_budget_refills() -> Result {
    let (fixture, guard, address, now) =
        serve(&json!({"authFailureBurst":2,"authFailuresPerMinute":60})).await?;
    // At the limit: two refused socket handshakes are answered.
    for _ in 0..2 {
        let mut socket = open_socket(address).await?;
        let refused = authenticate(&mut socket, &"0".repeat(64)).await?;
        assert_eq!(refused["kind"], "error", "{refused}");
    }
    // One past it: every request from the address is refused before routing.
    let mut stream = TcpStream::connect(address).await?;
    let reply = health(&mut stream).await?;
    assert!(reply.starts_with("HTTP/1.1 429"), "{reply}");
    assert!(reply.to_ascii_lowercase().contains("retry-after: 1"), "{reply}");
    assert!(reply.contains(r#""quota":"authFailures""#), "{reply}");
    assert!(open_socket(address).await.is_err(), "the upgrade is refused too");
    // Recovery: one failure refills per second.
    now.store(1_000, Ordering::Relaxed);
    let mut socket = open_socket(address).await?;
    assert_eq!(authenticate(&mut socket, &fixture.token).await?["kind"], "authenticated");
    let report = guard.report();
    assert_eq!(report["refusals"]["authenticationFailures"], json!(2), "{report}");
    assert!(report["refusals"]["blockedRequests"].as_u64().is_some_and(|n| n >= 2), "{report}");
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn socket_bytes_count_every_frame_and_a_socket_that_keeps_sending_is_closed() -> Result {
    // 6 MiB per socket, refilled at 6 MiB per minute.
    let (fixture, guard, address, now) =
        serve(&json!({"socketBytesPerMinute":6 * MIB,"socketByteBurst":6 * MIB})).await?;
    let mut socket = open_socket(address).await?;
    assert_eq!(authenticate(&mut socket, &fixture.token).await?["kind"], "authenticated");
    // At the limit: a 100-byte ping plus three messages, each with its frame overhead
    // (the authentication message is not counted).
    let ping = vec![7_u8; 100];
    let first = padded("big-0", 2 * MIB - 2 * OVERHEAD - ping.len())?;
    let (answered, reply) = ping_then(&mut socket, &ping, "big-0", first).await?;
    assert!(answered && ran(&reply), "{reply}");
    for n in 1..3 {
        let id = format!("big-{n}");
        let reply = send_text(&mut socket, &id, padded(&id, 2 * MIB - OVERHEAD)?).await?;
        assert!(ran(&reply), "{reply}");
    }
    // One past it: refused before the room sees it, 2 MiB refill in 20 s; the socket stays open.
    let over = padded("over", 2 * MIB - OVERHEAD)?;
    assert_eq!(send_text(&mut socket, "over", over).await?, byte_limited(20));
    // An empty bucket refuses pings too (and the probe after it).
    let probe = padded("probe", 1024)?;
    let (_, reply) = ping_then(&mut socket, b"refused", "probe", probe).await?;
    assert_eq!(reply, byte_limited(1));
    assert_eq!(guard.report()["refusals"]["socketBytes"], json!(3));
    // A second socket has its own bucket.
    let mut other = open_socket(address).await?;
    authenticate(&mut other, &fixture.token).await?;
    let reply = send_text(&mut other, "own", padded("own", 2 * MIB - OVERHEAD)?).await?;
    assert!(ran(&reply), "{reply}");
    // Recovery: 20 s of injected time refills 2 MiB.
    now.store(20_000, Ordering::Relaxed);
    let reply = send_text(&mut socket, "again", padded("again", 2 * MIB - OVERHEAD)?).await?;
    assert!(ran(&reply), "{reply}");
    // A socket that keeps sending through its refusals is closed at the sixteenth in a row.
    for n in 0..16 {
        let id = format!("flood-{n}");
        assert_eq!(send_text(&mut socket, &id, padded(&id, 1024)?).await?, byte_limited(1));
    }
    assert!(socket_closed(&mut socket).await, "the flooding socket is closed");
    let report = guard.report();
    // `over`, the refused ping, its probe and the sixteen flood messages.
    assert_eq!(report["refusals"]["socketBytes"], json!(19), "{report}");
    assert_eq!(report["refusals"]["socketsClosedForBytes"], json!(1), "{report}");
    assert_eq!(report["limits"]["socketByteBurst"], json!(6 * MIB));
    // The other socket is unaffected.
    assert!(ping_answered(&mut other, b"still", "sync").await?);
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn ping_floods_are_rate_limited_per_socket_and_a_flooding_socket_is_closed() -> Result {
    let (fixture, guard, address, now) =
        serve(&json!({"socketPingsPerMinute":60,"socketPingBurst":4})).await?;
    let mut socket = open_socket(address).await?;
    authenticate(&mut socket, &fixture.token).await?;
    // At the limit: four pings are answered.
    for n in 0..4_u8 {
        assert!(ping_answered(&mut socket, &[n], &format!("probe-{n}")).await?);
    }
    // One past it: refused and counted; the socket stays open and its requests still run.
    ping_answered(&mut socket, b"over", "probe-over").await?;
    assert_eq!(guard.report()["refusals"]["socketPings"], json!(1));
    // A second socket has its own ping bucket.
    let mut other = open_socket(address).await?;
    authenticate(&mut other, &fixture.token).await?;
    assert!(ping_answered(&mut other, b"own", "probe-own").await?);
    // Recovery: one ping per second.
    now.store(1_000, Ordering::Relaxed);
    assert!(ping_answered(&mut socket, b"again", "probe-again").await?);
    // A flood without any admitted text in between is closed at the sixteenth refusal.
    for n in 0..16_u8 {
        socket.send(Message::Ping(vec![n].into())).await?;
    }
    assert!(socket_closed(&mut socket).await, "the flooding socket is closed");
    let report = guard.report();
    assert_eq!(report["refusals"]["socketPings"], json!(17), "{report}");
    assert_eq!(report["refusals"]["socketsClosedForPings"], json!(1), "{report}");
    assert_eq!(report["refusals"]["socketsClosedForBytes"], json!(0), "{report}");
    assert!(ping_answered(&mut other, b"still", "sync").await?);
    Ok(())
}

#[test]
fn operations_limits_take_the_document_api_defaults_and_ranges() -> Result {
    let parse = |limits: Option<Value>| {
        let mut value = json!({"format":"breditor/relay-operations","formatVersion":1});
        if let Some(limits) = limits {
            value["limits"] = limits;
        }
        RelayOperationsConfiguration::from_json(&value.to_string())
    };
    let absent = parse(None)?;
    assert!(!absent.limits_configured);
    let defaults = absent.limits.json();
    assert_eq!(defaults["connectionsPerAddress"], json!(256));
    assert_eq!(defaults["socketBytesPerMinute"], json!(64 * MIB));
    assert_eq!(defaults["socketByteBurst"], json!(16 * MIB));
    assert_eq!(defaults["socketPingsPerMinute"], json!(60));
    assert_eq!(defaults["socketPingBurst"], json!(16));
    let empty = parse(Some(json!({})))?;
    assert!(empty.limits_configured);
    assert_eq!(empty.limits, absent.limits);
    let set = parse(Some(json!({"connectionsPerAddress":3,"socketByteBurst":6 * MIB})))?;
    assert_eq!(set.limits.json()["connectionsPerAddress"], json!(3));
    for bad in [
        json!({"connectionsPerAddress":0}),
        json!({"socketBytesPerMinute":MIB - 1}),
        json!({"socketByteBurst":6 * MIB - 1}),
        json!({"socketByteBurst":4 * 1024 * MIB + 1}),
        json!({"socketPingBurst":0}),
        json!({"maxRooms":2}),
    ] {
        assert!(parse(Some(bad.clone())).is_err(), "{bad}");
    }
    Ok(())
}

/// A socket opened through a proxy that forwarded `client` (`None`: no forwarded header).
async fn open_forwarded_socket(address: SocketAddr, client: Option<&str>) -> Result<Socket> {
    let mut request = format!("ws://{address}/ws").into_client_request()?;
    request.headers_mut().insert("origin", ORIGIN.parse()?);
    if let Some(client) = client {
        request.headers_mut().insert("x-forwarded-for", client.parse()?);
    }
    Ok(tokio_tungstenite::connect_async(request).await?.0)
}
/// One `/health` exchange on a fresh connection from the proxy, forwarding `client`.
async fn forwarded_health(address: SocketAddr, client: Option<&str>) -> Result<String> {
    let mut stream = TcpStream::connect(address).await?;
    let header = client.map_or(String::new(), |client| format!("x-forwarded-for: {client}\r\n"));
    stream
        .write_all(
            format!("GET /health HTTP/1.1\r\nhost: 127.0.0.1\r\nconnection: close\r\n{header}\r\n")
                .as_bytes(),
        )
        .await?;
    let mut reply = Vec::new();
    tokio::time::timeout(Duration::from_secs(5), stream.read_to_end(&mut reply)).await??;
    Ok(String::from_utf8_lossy(&reply).into_owned())
}
/// Wait until `client`'s `/health` reply contains `wanted` (slots are released, and refused
/// credentials charged, when the server finishes with a closed socket).
async fn settles(address: SocketAddr, client: Option<&str>, wanted: &str) -> Result<String> {
    let mut last = String::new();
    for _ in 0..250 {
        last = forwarded_health(address, client).await?;
        if last.contains(wanted) {
            return Ok(last);
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    Err(format!("never {wanted}: {last}").into())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn clients_behind_a_trusted_proxy_have_their_own_connection_caps_and_failure_budgets()
-> Result {
    let limits = json!({"connectionsPerAddress":1,"authFailureBurst":1,"authFailuresPerMinute":60});
    let (fixture, guard, address, now) = serve_behind(&limits, "127.0.0.1/32,::1/128").await?;
    // Two clients behind the one proxy address each hold their single connection slot.
    let mut first = open_forwarded_socket(address, Some("203.0.113.1")).await?;
    let mut second = open_forwarded_socket(address, Some("198.51.100.7, 203.0.113.2")).await?;
    assert_eq!(authenticate(&mut first, &fixture.token).await?["kind"], "authenticated");
    // One past the first client's cap: refused with a response (not by closing the proxy's
    // connection), while the proxy's own group and a third client are still served.
    let refused = forwarded_health(address, Some("203.0.113.1")).await?;
    assert!(refused.starts_with("HTTP/1.1 429"), "{refused}");
    assert!(refused.contains(r#""quota":"connectionsPerAddress""#), "{refused}");
    assert!(refused.to_ascii_lowercase().contains("retry-after: 1"), "{refused}");
    // A client spoofing its own hop cannot borrow another's slot: the rightmost hop counts.
    let spoofed = forwarded_health(address, Some("203.0.113.9, 203.0.113.1")).await?;
    assert!(spoofed.starts_with("HTTP/1.1 429"), "{spoofed}");
    assert!(forwarded_health(address, None).await?.starts_with("HTTP/1.1 200"));
    settles(address, Some("unknown"), "HTTP/1.1 200").await?;
    assert!(forwarded_health(address, Some("203.0.113.3")).await?.starts_with("HTTP/1.1 200"));
    // Only `X-Forwarded-For` (the default header) is read: a client-supplied `Forwarded` naming
    // the capped client, passed through by the proxy, is ignored.
    let mut stream = TcpStream::connect(address).await?;
    stream
        .write_all(b"GET /health HTTP/1.1\r\nhost: 127.0.0.1\r\nconnection: close\r\nforwarded: for=203.0.113.1\r\nx-forwarded-for: 203.0.113.5\r\n\r\n")
        .await?;
    let mut reply = Vec::new();
    tokio::time::timeout(Duration::from_secs(5), stream.read_to_end(&mut reply)).await??;
    assert!(String::from_utf8_lossy(&reply).starts_with("HTTP/1.1 200"));
    // The second client's refused credentials spend its own budget only.
    let refused = authenticate(&mut second, &"0".repeat(64)).await?;
    assert_eq!(refused["kind"], "error", "{refused}");
    drop(second);
    let blocked = settles(address, Some("203.0.113.2"), r#""quota":"authFailures""#).await?;
    assert!(blocked.starts_with("HTTP/1.1 429"), "{blocked}");
    assert!(forwarded_health(address, Some("203.0.113.4")).await?.starts_with("HTTP/1.1 200"));
    // The first client's socket still runs.
    let probe = envelope("sync", &json!({"kind":"sync"}));
    assert!(send_text(&mut first, "sync", probe).await?.is_object());
    // Recovery: closing the first client's socket frees its slot; a token refills the second's.
    drop(first);
    settles(address, Some("203.0.113.1"), "HTTP/1.1 200").await?;
    now.store(1_000, Ordering::Relaxed);
    settles(address, Some("203.0.113.2"), "HTTP/1.1 200").await?;
    let report = guard.report();
    assert_eq!(report["trustedProxies"]["networks"], json!(2), "{report}");
    assert_eq!(report["trustedProxies"]["header"], json!("x-forwarded-for"), "{report}");
    assert!(report["trustedProxies"]["forwardedRequests"].as_u64().is_some_and(|n| n >= 8));
    assert!(report["trustedProxies"]["fallbackRequests"].as_u64().is_some_and(|n| n >= 2));
    assert!(report["refusals"]["connectionsPerAddress"].as_u64().is_some_and(|n| n >= 2));
    assert_eq!(report["refusals"]["authenticationFailures"], json!(1), "{report}");
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn clients_behind_an_untrusted_proxy_share_its_limits_whatever_they_forward() -> Result {
    let limits = json!({"connectionsPerAddress":1,"authFailureBurst":1,"authFailuresPerMinute":60});
    // The loopback peer is not in the trusted network: its headers are never read.
    let (_fixture, guard, address, _) = serve_behind(&limits, "10.0.0.0/8").await?;
    let mut first = open_forwarded_socket(address, Some("203.0.113.1")).await?;
    // Another forwarded client shares the proxy's one slot: closed on accept, no response.
    let mut second = TcpStream::connect(address).await?;
    let _ = second
        .write_all(
            b"GET /health HTTP/1.1\r\nhost: 127.0.0.1\r\nx-forwarded-for: 203.0.113.2\r\n\r\n",
        )
        .await;
    assert!(closed_within(&mut second, Duration::from_secs(5)).await);
    // And its failure budget: the first client's refused credentials block every client.
    let refused = authenticate(&mut first, &"0".repeat(64)).await?;
    assert_eq!(refused["kind"], "error", "{refused}");
    drop(first);
    let blocked = settles(address, Some("203.0.113.3"), r#""quota":"authFailures""#).await?;
    assert!(blocked.starts_with("HTTP/1.1 429"), "{blocked}");
    let report = guard.report();
    assert_eq!(report["trustedProxies"]["forwardedRequests"], json!(0), "{report}");
    assert_eq!(report["trustedProxies"]["fallbackRequests"], json!(0), "{report}");
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn without_trusted_proxies_forwarded_headers_are_ignored_and_the_report_is_unchanged()
-> Result {
    let (_fixture, guard, address, _) = serve(&json!({"connectionsPerAddress":1})).await?;
    let _first = open_forwarded_socket(address, Some("203.0.113.1")).await?;
    let mut second = TcpStream::connect(address).await?;
    let _ = second
        .write_all(b"GET /health HTTP/1.1\r\nhost: 127.0.0.1\r\nforwarded: for=203.0.113.2\r\n\r\n")
        .await;
    assert!(closed_within(&mut second, Duration::from_secs(5)).await);
    assert!(guard.report().get("trustedProxies").is_none());
    Ok(())
}
