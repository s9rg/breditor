//! Document server behind the reference OIDC/JWT identity adapter: every identity error class
//! answers a non-detailed `401`/`503`, every document endpoint (including the version endpoints)
//! enforces room roles for adapter identities, revoking an Editor mid-session refuses its writes
//! and drops its live socket (promptly when signalled, within the recheck interval otherwise), key
//! rotation through a cached host JWKS accepts new and rejects removed `kid`s, and denials are
//! audited where the server audits. Keys are generated locally or read from test-only fixtures;
//! no test touches the network.
#![cfg(feature = "server")]
#![allow(clippy::too_many_lines)]
use base64::{
    Engine as _,
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
};
use breditor_collab_feasibility::{review::ReviewPrincipalId, rich_replica::SharedRichProfile};
use breditor_collab_relay::{
    DocumentVersionAdmission, Role, Room,
    assets::asset_id,
    server::{
        Authentication, CachedJwks, CachedJwksPolicy, DocumentServer, DocumentServerConfiguration,
        DocumentServerIdentity, IdentityError, JwksProvider as _, OidcJwtAdapter,
        OidcJwtConfiguration, RasterWorkerMonitor, RevocationList,
    },
};
use futures_util::{SinkExt, StreamExt};
use ring::{
    rand::SystemRandom,
    signature::{self, EcdsaKeyPair, KeyPair as _, RsaKeyPair},
};
use serde_json::{Value, json};
use std::{
    fs,
    net::SocketAddr,
    path::PathBuf,
    sync::{
        Arc, Mutex,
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
const ISSUER: &str = "https://login.example.test/";
const AUDIENCE: &str = "breditor-documents";
const START_MS: u64 = 1_800_000_000_000;
const UNAUTHENTICATED: &str = r#"{"code":"unauthenticated","kind":"error"}"#;

struct Directory(PathBuf);
impl Directory {
    fn new() -> Result<Self> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_nanos();
        let path = std::env::temp_dir().join(format!(
            "breditor-identity-adapters-{}-{nonce}-{}",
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

enum Key {
    Rsa(RsaKeyPair),
    Ec(EcdsaKeyPair),
}
/// A test signer. RSA keys come from the test-only fixtures (ring cannot generate RSA keys);
/// P-256 keys are generated per run.
struct Signer {
    kid: &'static str,
    key: Key,
}
fn b64(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}
impl Signer {
    fn rsa(kid: &'static str, fixture: &str) -> Result<Self> {
        let der = STANDARD.decode(fixture.trim())?;
        Ok(Self { kid, key: Key::Rsa(RsaKeyPair::from_pkcs8(&der).map_err(|e| e.to_string())?) })
    }
    fn ec(kid: &'static str) -> Result<Self> {
        let rng = SystemRandom::new();
        let alg = &signature::ECDSA_P256_SHA256_FIXED_SIGNING;
        let pkcs8 = EcdsaKeyPair::generate_pkcs8(alg, &rng).map_err(|e| e.to_string())?;
        let key = EcdsaKeyPair::from_pkcs8(alg, pkcs8.as_ref(), &rng).map_err(|e| e.to_string())?;
        Ok(Self { kid, key: Key::Ec(key) })
    }
    fn jwk(&self) -> Value {
        match &self.key {
            Key::Rsa(key) => {
                let c: signature::RsaPublicKeyComponents<Vec<u8>> = key.public().into();
                json!({"kty":"RSA","kid":self.kid,"use":"sig","n":b64(&c.n),"e":b64(&c.e)})
            }
            Key::Ec(key) => {
                let p = key.public_key().as_ref();
                json!({"kty":"EC","crv":"P-256","kid":self.kid,"x":b64(&p[1..33]),"y":b64(&p[33..])})
            }
        }
    }
    fn sign(&self, claims: &Value) -> Result<String> {
        let alg = match self.key {
            Key::Rsa(_) => "RS256",
            Key::Ec(_) => "ES256",
        };
        let header = json!({"alg":alg,"kid":self.kid,"typ":"JWT"});
        let input = format!(
            "{}.{}",
            b64(header.to_string().as_bytes()),
            b64(claims.to_string().as_bytes())
        );
        let rng = SystemRandom::new();
        let signature = match &self.key {
            Key::Rsa(key) => {
                let mut out = vec![0; key.public().modulus_len()];
                key.sign(&signature::RSA_PKCS1_SHA256, &rng, input.as_bytes(), &mut out)
                    .map_err(|e| e.to_string())?;
                out
            }
            Key::Ec(key) => {
                key.sign(&rng, input.as_bytes()).map_err(|e| e.to_string())?.as_ref().to_vec()
            }
        };
        Ok(format!("{input}.{}", b64(&signature)))
    }
}

type Source = Arc<Mutex<std::result::Result<String, IdentityError>>>;
struct Fixture {
    directory: Directory,
    server: DocumentServer,
    address: SocketAddr,
    now: Arc<AtomicU64>,
    source: Source,
    cache: Arc<CachedJwks>,
    revocations: Arc<RevocationList>,
    a: Signer,
    b: Signer,
}
fn jwks(signers: &[&Signer]) -> String {
    json!({"keys":signers.iter().map(|s| s.jwk()).collect::<Vec<_>>()}).to_string()
}
async fn fixture(recheck: Duration) -> Result<Fixture> {
    Ok(fixture_with_worker(recheck, None).await?.0)
}

async fn fixture_with_worker(
    recheck: Duration,
    worker: Option<PathBuf>,
) -> Result<(Fixture, Option<RasterWorkerMonitor>)> {
    let directory = Directory::new()?;
    let a = Signer::rsa("rsa-a", include_str!("identity_fixtures/rsa-2048-a.pk8.b64"))?;
    let b = Signer::ec("ec-b")?;
    let now = Arc::new(AtomicU64::new(START_MS));
    let clock = {
        let now = now.clone();
        Arc::new(move || now.load(Ordering::SeqCst))
    };
    let source: Source = Arc::new(Mutex::new(Ok(jwks(&[&a]))));
    let fetch = source.clone();
    let cache = Arc::new(CachedJwks::new(
        Box::new(move || fetch.lock().map_err(|_| IdentityError::Unavailable)?.clone()),
        CachedJwksPolicy::new(Duration::from_secs(300), Duration::from_secs(5), Duration::ZERO)?,
        clock.clone(),
    ));
    let config = OidcJwtConfiguration::new(ISSUER, AUDIENCE)?.with_display_name_claim("name")?;
    let adapter = OidcJwtAdapter::new(config, cache.clone(), clock.clone());
    let revocations = Arc::new(RevocationList::new());
    let identity = DocumentServerIdentity::new(Arc::new(adapter))
        .with_revocation(revocations.clone())
        .with_recheck_interval(recheck)?;
    let config = json!({"format":"breditor/relay-document-api","formatVersion":1,
        "servicePrincipal":"service:documents","creators":["alice"],"administrators":["admin"],
        "injection":{"enabled":true,"injectors":["alice","bob","carol"]},
        "versions":{"restore":true},"limits":{"maxRooms":4,"maxRequestBytes":65536}});
    let origins = Authentication::origins_only([ORIGIN.to_owned()])?;
    let config = DocumentServerConfiguration::from_json(&config.to_string())?;
    let (server, monitor) = if let Some(worker) = worker {
        drop(Room::create_language_v4(
            &directory.0.join("loaded.log"),
            &configuration(),
            &document(&profile()?).to_string(),
            "alice",
        )?);
        let (server, monitor) = DocumentServer::open_with_identity_and_isolated_assets(
            &directory.0,
            origins,
            identity,
            config,
            clock,
            worker,
            true,
        )?;
        (server, Some(monitor))
    } else {
        (DocumentServer::open_with_identity(&directory.0, origins, identity, config, clock)?, None)
    };
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let address = listener.local_addr()?;
    let router = server.router();
    tokio::spawn(async move {
        let _ = axum::serve(listener, router).await;
    });
    Ok((Fixture { directory, server, address, now, source, cache, revocations, a, b }, monitor))
}
impl Fixture {
    fn seconds(&self) -> u64 {
        self.now.load(Ordering::SeqCst) / 1000
    }
    fn claims(&self, subject: &str) -> Value {
        let now = self.seconds();
        json!({"iss":ISSUER,"aud":AUDIENCE,"sub":subject,"iat":now,"nbf":now,"exp":now + 600,
            "jti":format!("{subject}-token"),"sid":format!("{subject}-session"),"name":subject})
    }
    fn token(&self, subject: &str) -> Result<String> {
        self.a.sign(&self.claims(subject))
    }
    /// Raw HTTP/1.1 so the exact status, headers and body bytes are observed.
    async fn raw(
        &self,
        method: &str,
        path: &str,
        token: Option<&str>,
        extra: &str,
        body: &Value,
    ) -> Result<(u16, String, String)> {
        let body = if body.is_null() { Vec::new() } else { serde_json::to_vec(body)? };
        let (status, head, body) =
            self.raw_bytes(method, path, token, extra, "application/json", &body).await?;
        Ok((status, head, String::from_utf8_lossy(&body).into_owned()))
    }

    async fn raw_bytes(
        &self,
        method: &str,
        path: &str,
        token: Option<&str>,
        extra: &str,
        media_type: &str,
        body: &[u8],
    ) -> Result<(u16, String, Vec<u8>)> {
        let mut stream = TcpStream::connect(self.address).await?;
        let auth = token.map_or(String::new(), |t| format!("authorization: Bearer {t}\r\n"));
        let mut request = format!(
            "{method} {path} HTTP/1.1\r\nhost: 127.0.0.1\r\nconnection: close\r\n{auth}{extra}content-type: {media_type}\r\ncontent-length: {}\r\n\r\n",
            body.len()
        )
        .into_bytes();
        request.extend_from_slice(body);
        stream.write_all(&request).await?;
        let mut response = Vec::new();
        stream.read_to_end(&mut response).await?;
        let boundary =
            response.windows(4).position(|window| window == b"\r\n\r\n").ok_or("response")?;
        let body = response.split_off(boundary + 4);
        let head = String::from_utf8_lossy(&response[..boundary]);
        let status = head.split_whitespace().nth(1).ok_or("status")?.parse()?;
        Ok((status, head.to_ascii_lowercase(), body))
    }
    async fn call(
        &self,
        method: &str,
        path: &str,
        token: &str,
        body: &Value,
    ) -> Result<(u16, Value)> {
        let (status, _, body) = self.raw(method, path, Some(token), "", body).await?;
        Ok((status, serde_json::from_str(&body).unwrap_or(Value::Null)))
    }
    /// A room owned by alice, with bob as Editor, carol as Reader and the service principal as
    /// Editor; mallory holds no role. One catalog version is published.
    async fn room(&self) -> Result<(String, String)> {
        let body = json!({"room":"notes","languageVersion":4,
            "configuration":serde_json::from_str::<Value>(&configuration())?,
            "document":document(&profile()?),"serviceAccess":true});
        let (status, created) =
            self.call("POST", "/documents/v1/rooms", &self.token("alice")?, &body).await?;
        assert_eq!(status, 201, "{created}");
        self.server
            .with_room("notes", |room| {
                room.grant("alice", "bob", Some(Role::Editor))?;
                room.grant("alice", "carol", Some(Role::Reader))
            })
            .await?;
        let version = publish_version(&self.server).await?;
        let (_, snapshot) = self
            .call("GET", "/documents/v1/rooms/notes", &self.token("alice")?, &Value::Null)
            .await?;
        Ok((version, snapshot["revision"].as_str().ok_or("revision")?.to_owned()))
    }
    fn audit(&self) -> Result<Vec<Value>> {
        let text =
            fs::read_to_string(self.directory.0.join("version-audit.jsonl")).unwrap_or_default();
        text.lines().map(|line| Ok(serde_json::from_str(line)?)).collect()
    }
}

fn configuration() -> String {
    json!({"format":"breditor/shared-rich-profile","formatVersion":4,"schema":{"name":"example/document-api","version":4},"extensions":[]}).to_string()
}
fn profile() -> Result<SharedRichProfile> {
    Ok(SharedRichProfile::from_configuration_json_v4(&configuration())?)
}
fn document(profile: &SharedRichProfile) -> Value {
    let paragraph = json!({"kind":"element","type":"breditor/paragraph","entityId":null,
        "properties":{"breditor/block-id":"body"},"children":[{"kind":"text","text":"Hello","formats":[]}]});
    json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/document-api","version":4},
        "schemaFingerprint":profile.schema().fingerprint().to_string(),
        "root":{"kind":"element","type":"breditor/document","entityId":null,
            "properties":{"breditor/document-id":"notes"},"children":[paragraph]}})
}
async fn publish_version(server: &DocumentServer) -> Result<String> {
    let (writer, frame) = server
        .with_room("notes", |room| {
            room.enable_document_versions("alice")?;
            let registration = room.register("alice")?;
            Ok((registration.lease.writer.clone(), room.catchup("alice")?))
        })
        .await?;
    let replica = profile()?.join_frame("notes".into(), writer, &frame)?;
    let packet = replica.capture_document_version_guarded(
        &replica.observe()?,
        "Draft",
        ReviewPrincipalId::try_new("alice")?,
        "1792200000000",
    )?;
    let admission = server
        .with_room("notes", move |room| room.publish_document_version("alice", &packet))
        .await?;
    let DocumentVersionAdmission::Durable(ack) = admission else {
        return Err("version publication pending".into());
    };
    Ok(ack.entry.version.id)
}

type Socket = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<TcpStream>>;
async fn send(socket: &mut Socket, id: &str, request: Value) -> Result {
    let envelope = json!({"format":"breditor/relay","formatVersion":1,"id":id,"request":request});
    socket.send(Message::Text(envelope.to_string().into())).await?;
    Ok(())
}
/// The reply to `id`, skipping unsolicited catch-up/presence frames.
async fn reply(socket: &mut Socket, id: &str) -> Result<Value> {
    loop {
        let message = tokio::time::timeout(Duration::from_secs(10), socket.next())
            .await?
            .ok_or("socket closed")??;
        if let Message::Text(text) = message {
            let value: Value = serde_json::from_str(&text)?;
            if value["id"] == json!(id) {
                return Ok(value);
            }
        }
    }
}
/// Read until the server closes the socket (within `within`); returns every text frame seen.
async fn closed(socket: &mut Socket, within: Duration) -> Result<Vec<Value>> {
    let mut frames = Vec::new();
    tokio::time::timeout(within, async {
        while let Some(message) = socket.next().await {
            match message {
                Ok(Message::Text(text)) => frames.push(serde_json::from_str(&text)?),
                Ok(Message::Close(_)) | Err(_) => break,
                Ok(_) => {}
            }
        }
        Ok::<_, Box<dyn std::error::Error + Send + Sync>>(())
    })
    .await
    .map_err(|_| "socket was not closed in time")??;
    Ok(frames)
}
async fn connect(address: SocketAddr, principal: &str, token: &str) -> Result<(Socket, Value)> {
    let mut request = format!("ws://{address}/rooms/notes/ws").into_client_request()?;
    request.headers_mut().insert("origin", ORIGIN.parse()?);
    let (mut socket, _) = tokio_tungstenite::connect_async(request).await?;
    let auth = json!({"kind":"authenticate","principal":principal,"token":token,"capabilities":[]});
    send(&mut socket, "auth", auth).await?;
    let reply = reply(&mut socket, "auth").await?;
    Ok((socket, reply))
}
fn is_refusal(frame: &Value) -> bool {
    frame["result"]["kind"] == "error" && frame["result"]["code"] == "unauthenticated"
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn identity_authorizes_isolated_raster_transfers_for_loaded_and_new_rooms() -> Result {
    let worker = PathBuf::from(env!("CARGO_BIN_EXE_breditor-collab-relay"));
    let (f, monitor) = fixture_with_worker(Duration::from_secs(60), Some(worker)).await?;
    let monitor = monitor.ok_or("missing raster worker monitor")?;
    f.room().await?;

    let mut encoded = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(2, 1).write_to(&mut encoded, image::ImageFormat::Png)?;
    let png = encoded.into_inner();
    let asset = asset_id(&png);
    let refused_path = format!("/rooms/notes/assets/{asset}");
    let origin = format!("origin: {ORIGIN}\r\n");
    let reader = f.token("carol")?;
    let owner = f.token("alice")?;
    for (token, expected) in [(None, 401), (Some(reader.as_str()), 403)] {
        let (status, _, _) =
            f.raw_bytes("PUT", &refused_path, token, &origin, "image/png", &png).await?;
        assert_eq!(status, expected);
    }
    let initial = monitor.snapshot();
    assert_eq!(
        (initial.admitted, initial.rejected, initial.timed_out, initial.failed),
        (0, 0, 0, 0)
    );

    for room in ["loaded", "notes"] {
        let path = format!("/rooms/{room}/assets/{asset}");
        let (status, _, _) =
            f.raw_bytes("PUT", &path, Some(&owner), &origin, "image/png", &png).await?;
        assert_eq!(status, 200, "upload to {room}");
        let (status, _, download) =
            f.raw_bytes("GET", &path, Some(&owner), &origin, "image/png", &[]).await?;
        assert_eq!(status, 200, "download from {room}");
        assert_eq!(download, png);
    }

    let invalid = b"non-raster test data";
    let invalid_path = format!("/rooms/notes/assets/{}", asset_id(invalid));
    let (status, _, _) =
        f.raw_bytes("PUT", &invalid_path, Some(&owner), &origin, "image/png", invalid).await?;
    assert_eq!(status, 400);
    let (status, _, _) =
        f.raw_bytes("GET", &invalid_path, Some(&owner), &origin, "image/png", &[]).await?;
    assert_eq!(status, 404);

    tokio::time::timeout(Duration::from_secs(5), monitor.wait_for_idle()).await?;
    let completed = monitor.snapshot();
    assert_eq!(
        (completed.admitted, completed.rejected, completed.timed_out, completed.failed),
        (2, 1, 0, 0)
    );
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn every_identity_error_class_is_a_non_detailed_401_or_503() -> Result {
    let f = fixture(Duration::from_secs(60)).await?;
    let path = "/documents/v1/rooms";
    let ok = f.token("alice")?;
    assert_eq!(f.call("GET", path, &ok, &Value::Null).await?.0, 200);
    let with = |name: &str, value: Value| -> Result<String> {
        let mut c = f.claims("alice");
        c[name] = value;
        f.a.sign(&c)
    };
    let now = f.seconds();
    let (head, rest) = ok.split_once('.').ok_or("token")?;
    let signature = rest.rsplit_once('.').ok_or("token")?.1;
    let forged = format!("{head}.{}.{signature}", b64(f.claims("mallory").to_string().as_bytes()));
    let unsigned = format!(
        "{}.{}.",
        b64(br#"{"alg":"none","kid":"rsa-a"}"#),
        rest.split_once('.').ok_or("token")?.0
    );
    f.revocations.revoke_token_id("revoked-token");
    let cases: Vec<(&str, Option<String>, &str)> = vec![
        ("missing", None, ""),
        ("not bearer", None, "authorization: Basic YWxpY2U6eA==\r\n"),
        ("malformed", Some("not.a.jwt".into()), ""),
        ("expired", Some(with("exp", json!(now - 120))?), ""),
        ("not yet valid", Some(with("nbf", json!(now + 120))?), ""),
        ("bad signature", Some(forged), ""),
        ("alg none", Some(unsigned), ""),
        ("unknown key", Some(f.b.sign(&f.claims("alice"))?), ""),
        ("wrong audience", Some(with("aud", json!("someone-else"))?), ""),
        ("wrong issuer", Some(with("iss", json!("https://evil.example.test/"))?), ""),
        ("revoked", Some(with("jti", json!("revoked-token"))?), ""),
        ("claimed principal mismatch", Some(ok.clone()), "x-breditor-principal: bob\r\n"),
        ("service principal", Some(f.token("service:documents")?), ""),
    ];
    for (name, token, extra) in cases {
        let (status, head, body) =
            f.raw("GET", path, token.as_deref(), extra, &Value::Null).await?;
        assert_eq!((status, body.as_str()), (401, UNAUTHENTICATED), "{name}");
        assert!(head.contains("www-authenticate: bearer\r\n"), "{name}: {head}");
        assert!(head.contains("cache-control: no-store"), "{name}");
    }
    // A matching claimed principal is accepted.
    let (status, _, _) =
        f.raw("GET", path, Some(&ok), "x-breditor-principal: alice\r\n", &Value::Null).await?;
    assert_eq!(status, 200);
    // Key source down beyond the cache's grace: 503, not a false 401.
    *f.source.lock().map_err(|_| "lock")? = Err(IdentityError::Unavailable);
    f.now.fetch_add(301_000, Ordering::SeqCst);
    let (status, head, body) =
        f.raw("GET", path, Some(&f.token("alice")?), "", &Value::Null).await?;
    assert_eq!((status, body.as_str()), (503, r#"{"code":"identity_unavailable","kind":"error"}"#));
    assert!(!head.contains("www-authenticate"));
    // Socket handshakes refuse with the same code and close.
    *f.source.lock().map_err(|_| "lock")? = Ok(jwks(&[&f.a]));
    f.now.fetch_add(10_000, Ordering::SeqCst);
    f.room().await?;
    let expired = with("exp", json!(f.seconds() - 120))?;
    let (mut socket, reply) = connect(f.address, "", &expired).await?;
    assert!(is_refusal(&reply), "{reply}");
    closed(&mut socket, Duration::from_secs(5)).await?;
    let (mut socket, reply) = connect(f.address, "bob", &f.token("alice")?).await?;
    assert!(is_refusal(&reply), "claimed principal mismatch: {reply}");
    closed(&mut socket, Duration::from_secs(5)).await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn every_document_endpoint_enforces_room_roles_for_adapter_identities() -> Result {
    let f = fixture(Duration::from_secs(60)).await?;
    let (version, revision) = f.room().await?;
    let denied = json!({"kind":"error","code":"permission_denied"});
    let create = json!({"room":"other","languageVersion":4,
        "configuration":serde_json::from_str::<Value>(&configuration())?,
        "document":document(&profile()?)});
    let inject = json!({"baseRevision":revision,"commands":[{"kind":"set_heading","data":{"block":"body","level":2}}]});
    let restore = json!({"baseRevision":revision});
    let versions = "/documents/v1/rooms/notes/versions".to_owned();
    let one = format!("{versions}/{version}");
    let restore_path = format!("{one}/restore");
    let dead = json!({"action":"discard","deliveries":[{"delivery":"x","endpoint":"y"}]});
    // (method, path, body, principals that must be denied with 403)
    let matrix: Vec<(&str, String, Value, Vec<&str>)> = vec![
        ("POST", "/documents/v1/rooms".into(), create, vec!["bob", "carol", "mallory"]),
        ("GET", "/documents/v1/rooms/notes".into(), Value::Null, vec!["mallory"]),
        (
            "DELETE",
            "/documents/v1/rooms/notes".into(),
            Value::Null,
            vec!["bob", "carol", "mallory"],
        ),
        ("GET", "/documents/v1/rooms/notes/threads".into(), Value::Null, vec!["mallory"]),
        (
            "PUT",
            "/documents/v1/rooms/notes/service-access".into(),
            json!({"editor":false}),
            vec!["bob", "carol", "mallory"],
        ),
        ("POST", "/documents/v1/rooms/notes/injections".into(), inject, vec!["carol", "mallory"]),
        (
            "GET",
            "/documents/v1/webhooks/deliveries".into(),
            Value::Null,
            vec!["alice", "bob", "carol", "mallory"],
        ),
        (
            "GET",
            "/documents/v1/webhooks/dead-letters".into(),
            Value::Null,
            vec!["alice", "bob", "carol", "mallory"],
        ),
        (
            "POST",
            "/documents/v1/webhooks/dead-letters".into(),
            dead,
            vec!["alice", "bob", "carol", "mallory"],
        ),
        ("GET", versions.clone(), Value::Null, vec!["mallory"]),
        ("GET", one.clone(), Value::Null, vec!["mallory"]),
        ("POST", restore_path.clone(), restore.clone(), vec!["carol", "mallory"]),
    ];
    let expired = {
        let mut c = f.claims("alice");
        c["exp"] = json!(f.seconds() - 120);
        f.a.sign(&c)?
    };
    for (method, path, body, refused) in &matrix {
        for principal in refused {
            let result = f.call(method, path, &f.token(principal)?, body).await?;
            assert_eq!(result, (403, denied.clone()), "{principal} {method} {path}");
        }
        // Unauthenticated callers never reach the role check.
        let (status, _, text) = f.raw(method, path, Some(&expired), "", body).await?;
        assert_eq!((status, text.as_str()), (401, UNAUTHENTICATED), "expired {method} {path}");
    }
    // Readers read, including the version endpoints; strangers see no rooms.
    for path in ["/documents/v1/rooms/notes", "/documents/v1/rooms/notes/threads", &versions, &one]
    {
        assert_eq!(f.call("GET", path, &f.token("carol")?, &Value::Null).await?.0, 200, "{path}");
    }
    let (_, listed) =
        f.call("GET", "/documents/v1/rooms", &f.token("mallory")?, &Value::Null).await?;
    assert_eq!(listed["rooms"], json!([]));
    let (_, listed) =
        f.call("GET", "/documents/v1/rooms", &f.token("carol")?, &Value::Null).await?;
    assert_eq!(listed["rooms"], json!([{"room":"notes","role":"reader"}]));
    // Room asset routes authenticate through the same adapter.
    let asset = format!("/rooms/notes/assets/sha256:{}", "0".repeat(64));
    let origin = format!("origin: {ORIGIN}\r\n");
    assert_eq!(
        f.raw("GET", &asset, Some(&f.token("mallory")?), &origin, &Value::Null).await?.0,
        403
    );
    assert_eq!(f.raw("GET", &asset, Some(&f.token("carol")?), &origin, &Value::Null).await?.0, 404);
    let (status, _, text) = f.raw("GET", &asset, Some(&expired), &origin, &Value::Null).await?;
    assert_eq!((status, text.as_str()), (401, UNAUTHENTICATED));
    // A stranger's socket authenticates but holds no room role.
    let (mut socket, reply) = connect(f.address, "", &f.token("mallory")?).await?;
    assert_eq!(reply["result"], denied, "{reply}");
    closed(&mut socket, Duration::from_secs(5)).await?;
    // The Editor's identity is the room principal end to end.
    let (status, injected) = f
        .call("POST", "/documents/v1/rooms/notes/injections", &f.token("bob")?,
            &json!({"baseRevision":revision,"commands":[{"kind":"set_heading","data":{"block":"body","level":2}}]}))
        .await?;
    assert_eq!((status, &injected["kind"]), (200, &json!("injected")), "{injected}");
    // Role denials of adapter identities are audited with the verified subject; unauthenticated
    // attempts are not (no verified actor).
    // Restore and injection share the server write audit log, one record per attempt per event.
    let records = f.audit()?;
    let of = |event: &str| -> Vec<(&str, &str, &str)> {
        records
            .iter()
            .filter(|r| r["event"] == event)
            .map(|r| {
                (
                    r["actor"].as_str().unwrap_or(""),
                    r["outcome"].as_str().unwrap_or(""),
                    r["code"].as_str().unwrap_or(""),
                )
            })
            .collect()
    };
    let denied =
        vec![("carol", "denied", "permission_denied"), ("mallory", "denied", "permission_denied")];
    assert_eq!(of("version.restore"), denied);
    let mut injections = denied;
    injections.extend([("bob", "started", ""), ("bob", "injected", "")]);
    assert_eq!(of("document.inject"), injections);
    assert_eq!(records.len(), 6);
    assert!(
        records.iter().filter(|r| r["outcome"] == "denied").all(|r| r["fromRevision"].is_null())
    );
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn revoking_an_editor_mid_session_refuses_writes_and_drops_live_sockets() -> Result {
    let f = fixture(Duration::from_secs(60)).await?;
    let (version, revision) = f.room().await?;
    let bob = f.token("bob")?;
    // Signalled revocation: the live socket is refused and closed without any client traffic.
    let (mut socket, reply) = connect(f.address, "", &bob).await?;
    assert_eq!(reply["result"]["kind"], "authenticated", "{reply}");
    send(&mut socket, "register", json!({"kind":"register"})).await?;
    assert_eq!(reply_kind(&mut socket, "register").await?, "registered");
    let (mut reader, reply) = connect(f.address, "", &f.token("carol")?).await?;
    assert_eq!(reply["result"]["kind"], "authenticated");
    f.revocations.revoke_subject("bob");
    let started = std::time::Instant::now();
    f.server.revocations_changed();
    let frames = closed(&mut socket, Duration::from_secs(5)).await?;
    assert!(started.elapsed() < Duration::from_secs(5));
    assert!(
        frames
            .iter()
            .any(|frame| frame["result"] == json!({"kind":"error","code":"unauthenticated"})),
        "{frames:?}"
    );
    // Other sessions are untouched.
    send(&mut reader, "sync", json!({"kind":"sync"})).await?;
    assert_eq!(reply_kind(&mut reader, "sync").await?, "catchup");
    // Every later write by the revoked Editor is refused: REST injection, restore, a new socket.
    let inject = json!({"baseRevision":revision,"commands":[{"kind":"set_heading","data":{"block":"body","level":2}}]});
    let (status, _, text) =
        f.raw("POST", "/documents/v1/rooms/notes/injections", Some(&bob), "", &inject).await?;
    assert_eq!((status, text.as_str()), (401, UNAUTHENTICATED));
    let restore = format!("/documents/v1/rooms/notes/versions/{version}/restore");
    let (status, _, text) =
        f.raw("POST", &restore, Some(&bob), "", &json!({"baseRevision":revision})).await?;
    assert_eq!((status, text.as_str()), (401, UNAUTHENTICATED));
    let (mut again, reply) = connect(f.address, "", &bob).await?;
    assert!(is_refusal(&reply), "{reply}");
    closed(&mut again, Duration::from_secs(5)).await?;
    // The revoked restore attempt is audited against the verified subject, without its input.
    let records = f.audit()?;
    assert_eq!(records.len(), 1, "{records:?}");
    assert_eq!(
        (
            &records[0]["actor"],
            &records[0]["outcome"],
            &records[0]["code"],
            &records[0]["fromRevision"]
        ),
        (&json!("bob"), &json!("denied"), &json!("revoked"), &Value::Null)
    );
    // Repeated attempts are refused alike but recorded at most once per actor per minute.
    for _ in 0..3 {
        let (status, _, text) =
            f.raw("POST", &restore, Some(&bob), "", &json!({"baseRevision":revision})).await?;
        assert_eq!((status, text.as_str()), (401, UNAUTHENTICATED));
    }
    assert_eq!(f.audit()?.len(), 1);
    f.now.fetch_add(60_000, Ordering::SeqCst);
    let (status, _, _) =
        f.raw("POST", &restore, Some(&bob), "", &json!({"baseRevision":revision})).await?;
    assert_eq!(status, 401);
    assert_eq!(f.audit()?.len(), 2);
    // Unsignalled revocation of one token: the very next message is refused and the socket closes.
    f.revocations.reinstate_subject("bob");
    let (mut socket, reply) = connect(f.address, "", &bob).await?;
    assert_eq!(reply["result"]["kind"], "authenticated", "{reply}");
    f.revocations.revoke_token_id("bob-token");
    send(&mut socket, "write", json!({"kind":"register"})).await?;
    let refused = self::reply(&mut socket, "write").await?;
    assert!(is_refusal(&refused), "{refused}");
    closed(&mut socket, Duration::from_secs(5)).await?;
    Ok(())
}
async fn reply_kind(socket: &mut Socket, id: &str) -> Result<String> {
    let value = reply(socket, id).await?;
    Ok(value["result"]["kind"].as_str().unwrap_or_default().to_owned())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn unsignalled_revocation_and_expiry_close_sockets_within_the_recheck_interval() -> Result {
    let f = fixture(Duration::from_millis(200)).await?;
    f.room().await?;
    let (mut socket, reply) = connect(f.address, "", &f.token("bob")?).await?;
    assert_eq!(reply["result"]["kind"], "authenticated", "{reply}");
    f.revocations.revoke_session("bob-session");
    let frames = closed(&mut socket, Duration::from_secs(5)).await?;
    assert!(frames.iter().any(|frame| frame["result"]["code"] == "unauthenticated"), "{frames:?}");
    // A token that expires mid-session ends the session once the injected clock passes exp+skew.
    let (mut socket, reply) = connect(f.address, "", &f.token("carol")?).await?;
    assert_eq!(reply["result"]["kind"], "authenticated", "{reply}");
    f.now.fetch_add(600_000 + 60_000, Ordering::SeqCst);
    closed(&mut socket, Duration::from_secs(5)).await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn key_rotation_accepts_new_kids_and_rejects_removed_ones() -> Result {
    let f = fixture(Duration::from_secs(60)).await?;
    let path = "/documents/v1/rooms";
    assert_eq!(f.call("GET", path, &f.token("alice")?, &Value::Null).await?.0, 200);
    assert_eq!(f.cache.fetches(), 1);
    // Overlap: the issuer publishes both keys; the new kid is fetched on first sight.
    *f.source.lock().map_err(|_| "lock")? = Ok(jwks(&[&f.a, &f.b]));
    f.now.fetch_add(6_000, Ordering::SeqCst);
    let new = f.b.sign(&f.claims("alice"))?;
    assert_eq!(f.call("GET", path, &new, &Value::Null).await?.0, 200);
    assert_eq!(f.call("GET", path, &f.token("alice")?, &Value::Null).await?.0, 200);
    assert_eq!(f.cache.fetches(), 2);
    // Removal: once refreshed, the old kid is rejected and the new one keeps working.
    *f.source.lock().map_err(|_| "lock")? = Ok(jwks(&[&f.b]));
    f.now.fetch_add(301_000, Ordering::SeqCst);
    let new = f.b.sign(&f.claims("alice"))?;
    assert_eq!(f.call("GET", path, &new, &Value::Null).await?.0, 200);
    let (status, _, text) = f.raw("GET", path, Some(&f.token("alice")?), "", &Value::Null).await?;
    assert_eq!((status, text.as_str()), (401, UNAUTHENTICATED));
    // Unknown-kid floods cannot drive fetches faster than the refresh interval.
    let fetches = f.cache.fetches();
    for _ in 0..20 {
        assert_eq!(f.raw("GET", path, Some(&f.token("alice")?), "", &Value::Null).await?.0, 401);
    }
    assert!(f.cache.fetches() <= fetches + 1, "{} fetches", f.cache.fetches());
    Ok(())
}

/// A source whose fetches can be held open, standing in for a hung identity provider.
struct GatedSource {
    body: Mutex<String>,
    hold: Mutex<bool>,
    released: std::sync::Condvar,
    entered: Mutex<std::sync::mpsc::Sender<()>>,
}
impl GatedSource {
    fn release(&self) -> Result {
        *self.hold.lock().map_err(|_| "lock")? = false;
        self.released.notify_all();
        Ok(())
    }
}
type Gated = (Arc<CachedJwks>, Arc<GatedSource>, Arc<AtomicU64>, std::sync::mpsc::Receiver<()>);
fn gated_cache(body: String, stale_grace: Duration) -> Result<Gated> {
    let (entered, entries) = std::sync::mpsc::channel();
    let gate = Arc::new(GatedSource {
        body: Mutex::new(body),
        hold: Mutex::new(false),
        released: std::sync::Condvar::new(),
        entered: Mutex::new(entered),
    });
    let now = Arc::new(AtomicU64::new(START_MS));
    let clock = {
        let now = now.clone();
        Arc::new(move || now.load(Ordering::SeqCst))
    };
    let source = gate.clone();
    let cache = Arc::new(CachedJwks::new(
        Box::new(move || {
            let _ = source.entered.lock().map_err(|_| IdentityError::Unavailable)?.send(());
            let mut hold = source.hold.lock().map_err(|_| IdentityError::Unavailable)?;
            while *hold {
                hold = source.released.wait(hold).map_err(|_| IdentityError::Unavailable)?;
            }
            drop(hold);
            Ok(source.body.lock().map_err(|_| IdentityError::Unavailable)?.clone())
        }),
        CachedJwksPolicy::new(Duration::from_secs(300), Duration::from_secs(5), stale_grace)?,
        clock,
    ));
    Ok((cache, gate, now, entries))
}

#[test]
fn a_hung_jwks_fetch_does_not_block_other_lookups() -> Result {
    let a = Signer::rsa("rsa-a", include_str!("identity_fixtures/rsa-2048-a.pk8.b64"))?;
    let (cache, gate, now, entries) = gated_cache(jwks(&[&a]), Duration::from_secs(600))?;
    assert!(cache.lookup("rsa-a")?.is_some());
    entries.recv_timeout(Duration::from_secs(1))?;
    // The set expires; the next refresh hangs.
    now.fetch_add(301_000, Ordering::SeqCst);
    *gate.hold.lock().map_err(|_| "lock")? = true;
    let pending = {
        let cache = cache.clone();
        std::thread::spawn(move || cache.lookup("rsa-a").map(|key| key.is_some()))
    };
    entries.recv_timeout(Duration::from_secs(5))?;
    // Meanwhile the stale set still answers, unknown kids are retryable without a second fetch
    // (the pending fetch may bring them), and nothing waits on the hung source.
    let started = std::time::Instant::now();
    for _ in 0..50 {
        assert!(cache.lookup("rsa-a")?.is_some());
        assert!(matches!(cache.lookup("unknown"), Err(IdentityError::Unavailable)));
    }
    assert!(started.elapsed() < Duration::from_secs(2), "{:?}", started.elapsed());
    assert_eq!(cache.fetches(), 2);
    assert!(entries.try_recv().is_err(), "a second fetch started while one was in flight");
    gate.release()?;
    assert!(pending.join().map_err(|_| "join")??);
    // The refreshed set is installed and the slot is free again.
    now.fetch_add(301_000, Ordering::SeqCst);
    assert!(cache.lookup("rsa-a")?.is_some());
    assert_eq!(cache.fetches(), 3);
    Ok(())
}

#[test]
fn a_cold_cache_fails_fast_while_the_first_fetch_hangs() -> Result {
    let a = Signer::rsa("rsa-a", include_str!("identity_fixtures/rsa-2048-a.pk8.b64"))?;
    let (cache, gate, _now, entries) = gated_cache(jwks(&[&a]), Duration::ZERO)?;
    *gate.hold.lock().map_err(|_| "lock")? = true;
    let pending = {
        let cache = cache.clone();
        std::thread::spawn(move || cache.lookup("rsa-a").map(|key| key.is_some()))
    };
    entries.recv_timeout(Duration::from_secs(5))?;
    assert!(matches!(cache.lookup("rsa-a"), Err(IdentityError::Unavailable)));
    gate.release()?;
    assert!(pending.join().map_err(|_| "join")??);
    assert!(cache.lookup("rsa-a")?.is_some());
    assert_eq!(cache.fetches(), 1);
    Ok(())
}
