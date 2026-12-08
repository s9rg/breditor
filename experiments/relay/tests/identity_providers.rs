//! External identity providers over real HTTPS: a local test provider (the relay's own TLS
//! listener with a per-run test CA) serves OIDC discovery, a rotating JWKS and RFC 7662
//! introspection. Covers discovery issuer binding, certificate verification against host trust
//! roots, JWKS rotation through discovery, introspection decisions and caching, owner-only client
//! secrets, the reloadable revocation file and `serve-documents --identity` end to end over TLS.
#![cfg(all(feature = "server", unix))]
#![allow(clippy::too_many_lines)]
mod tls_fixtures;

use axum::{
    Router,
    extract::State,
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, post},
};
use base64::{
    Engine as _,
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
};
use breditor_collab_relay::server::{
    Credentials, FileRevocations, HttpsClient, HttpsRequest, HttpsUrl, IdentityAdapter as _,
    IdentityConfiguration, IdentityError, IntrospectionConfiguration, RevocationCheck as _,
    TlsCertificates, TlsListener, TokenIntrospectionAdapter, discover,
};
use ring::{
    rand::SystemRandom,
    signature::{self, EcdsaKeyPair, KeyPair as _},
};
use rustls::pki_types::pem::PemObject as _;
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::SocketAddr,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
const AUDIENCE: &str = "breditor-documents";
const CLIENT_ID: &str = "relay client";
const CLIENT_SECRET: &str = "s3cret:with&symbols";

struct Directory(PathBuf);
impl Directory {
    fn new() -> Result<Self> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_nanos();
        let path = std::env::temp_dir().join(format!(
            "breditor-identity-providers-{}-{nonce}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&path)?;
        Ok(Self(path))
    }
    fn file(&self, name: &str, contents: &str) -> Result<PathBuf> {
        let path = self.0.join(name);
        fs::write(&path, contents)?;
        Ok(path)
    }
}
impl Drop for Directory {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn b64(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}
struct Signer {
    kid: String,
    key: EcdsaKeyPair,
}
impl Signer {
    fn new(kid: &str) -> Result<Self> {
        let rng = SystemRandom::new();
        let alg = &signature::ECDSA_P256_SHA256_FIXED_SIGNING;
        let pkcs8 = EcdsaKeyPair::generate_pkcs8(alg, &rng).map_err(|e| e.to_string())?;
        let key = EcdsaKeyPair::from_pkcs8(alg, pkcs8.as_ref(), &rng).map_err(|e| e.to_string())?;
        Ok(Self { kid: kid.into(), key })
    }
    fn jwk(&self) -> Value {
        let p = self.key.public_key().as_ref();
        json!({"kty":"EC","crv":"P-256","kid":self.kid,"x":b64(&p[1..33]),"y":b64(&p[33..])})
    }
    fn sign(&self, claims: &Value) -> Result<String> {
        let header = json!({"alg":"ES256","kid":self.kid,"typ":"JWT"});
        let input = format!(
            "{}.{}",
            b64(header.to_string().as_bytes()),
            b64(claims.to_string().as_bytes())
        );
        let signature =
            self.key.sign(&SystemRandom::new(), input.as_bytes()).map_err(|e| e.to_string())?;
        Ok(format!("{input}.{}", b64(signature.as_ref())))
    }
}

fn now_seconds() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs())
}
fn system_clock() -> Arc<dyn Fn() -> u64 + Send + Sync> {
    Arc::new(|| {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
    })
}

/// The local identity provider's mutable state and request counters.
#[derive(Default)]
struct Provider {
    issuer: Mutex<String>,
    /// Issuer the discovery document claims (defaults to the real one).
    claimed_issuer: Mutex<Option<String>>,
    keys: Mutex<Vec<Value>>,
    /// Introspection answers by token.
    tokens: Mutex<BTreeMap<String, Value>>,
    discovery_requests: AtomicU64,
    jwks_requests: AtomicU64,
    introspection_requests: AtomicU64,
    /// Basic credentials the last introspection presented.
    last_authorization: Mutex<Option<String>>,
    /// Last introspection form body.
    last_form: Mutex<Option<String>>,
}
type Shared = Arc<Provider>;

fn json_response(value: &Value) -> axum::response::Response {
    ([("content-type", "application/json")], value.to_string()).into_response()
}
async fn discovery(State(provider): State<Shared>) -> impl IntoResponse {
    provider.discovery_requests.fetch_add(1, Ordering::Relaxed);
    let issuer = provider.issuer.lock().map(|i| i.clone()).unwrap_or_default();
    let claimed =
        provider.claimed_issuer.lock().ok().and_then(|c| c.clone()).unwrap_or(issuer.clone());
    let base = issuer.trim_end_matches('/');
    json_response(&json!({"issuer":claimed,"jwks_uri":format!("{base}/keys"),
        "introspection_endpoint":format!("{base}/introspect"),"authorization_endpoint":"https://x/"}))
}
async fn jwks(State(provider): State<Shared>) -> impl IntoResponse {
    provider.jwks_requests.fetch_add(1, Ordering::Relaxed);
    let keys = provider.keys.lock().map(|k| k.clone()).unwrap_or_default();
    json_response(&json!({"keys":keys}))
}
async fn introspect(
    State(provider): State<Shared>,
    headers: HeaderMap,
    body: String,
) -> axum::response::Response {
    provider.introspection_requests.fetch_add(1, Ordering::Relaxed);
    let authorization =
        headers.get("authorization").and_then(|v| v.to_str().ok()).map(str::to_owned);
    if let Ok(mut last) = provider.last_authorization.lock() {
        last.clone_from(&authorization);
    }
    if let Ok(mut last) = provider.last_form.lock() {
        *last = Some(body.clone());
    }
    let expected = format!(
        "Basic {}",
        STANDARD.encode(format!("{}:{}", "relay%20client", "s3cret%3Awith%26symbols"))
    );
    if authorization.as_deref() != Some(expected.as_str()) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let token = body
        .split('&')
        .find_map(|pair| pair.strip_prefix("token="))
        .map(|t| t.replace("%2E", ".").replace("%2D", "-"))
        .unwrap_or_default();
    let answer = provider
        .tokens
        .lock()
        .ok()
        .and_then(|tokens| tokens.get(&token).cloned())
        .unwrap_or(json!({"active":false}));
    json_response(&answer)
}

/// Serve the provider on `127.0.0.1` over TLS with the test CA's `a` leaf.
async fn provider() -> Result<(Shared, String, tokio::task::JoinHandle<()>)> {
    let state = Shared::default();
    let router = Router::new()
        .route("/.well-known/openid-configuration", get(discovery))
        .route("/keys", get(jwks))
        .route("/introspect", post(introspect))
        .route("/redirect", get(|| async { (StatusCode::FOUND, [("location", "/keys")]) }))
        .with_state(state.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
    let address: SocketAddr = listener.local_addr()?;
    let certificates =
        TlsCertificates::load(tls_fixtures::fixture("a.pem"), tls_fixtures::fixture("a.key"))?;
    let listener = TlsListener::new(listener, certificates.server_config()?)?;
    let served = tokio::spawn(async move {
        let _ = axum::serve(listener, router).await;
    });
    let issuer = format!("https://127.0.0.1:{}/", address.port());
    state.issuer.lock().map_err(|_| "poisoned")?.clone_from(&issuer);
    Ok((state, issuer, served))
}
fn client() -> std::result::Result<HttpsClient, String> {
    HttpsClient::from_trust_roots_file(&tls_fixtures::fixture("ca.pem")).map_err(|e| e.to_string())
}
/// Blocking calls (the adapters' contract) off the async workers.
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T> {
    Ok(tokio::task::spawn_blocking(f).await?)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn discovery_binds_the_issuer_and_https_verifies_against_host_roots() -> Result {
    let (provider, issuer, _served) = provider().await?;
    let found = {
        let issuer = issuer.clone();
        blocking(move || discover(&client()?, &issuer).map_err(|e| e.to_string())).await??
    };
    assert_eq!(found.issuer, issuer);
    assert_eq!(found.jwks_uri.as_str(), format!("{issuer}keys"));
    assert!(found.introspection_endpoint.is_some());

    // A discovery document naming another issuer is refused (OIDC Discovery §4.3).
    *provider.claimed_issuer.lock().map_err(|_| "poisoned")? = Some("https://evil.test/".into());
    let refused = {
        let issuer = issuer.clone();
        blocking(move || client().map(|c| discover(&c, &issuer).is_err())).await??
    };
    assert!(refused, "issuer mismatch must be refused");
    *provider.claimed_issuer.lock().map_err(|_| "poisoned")? = None;

    // Untrusted roots: the leaf itself is not a trust anchor for its own chain.
    let leaf_only = HttpsClient::from_trust_roots_file(&tls_fixtures::fixture("b.pem"))?;
    let refused = {
        let issuer = issuer.clone();
        blocking(move || discover(&leaf_only, &issuer).is_err()).await?
    };
    assert!(refused, "a provider certificate outside the host roots must be refused");
    // Redirects are never followed, and http is not https.
    let redirect = HttpsUrl::parse(&format!("{issuer}redirect"))?;
    assert!(
        blocking(move || client()?.send(&redirect, HttpsRequest::Get).map_err(|e| e.to_string()))
            .await?
            .is_err()
    );
    assert!(HttpsUrl::parse(&issuer.replace("https", "http")).is_err());
    // A trust-root file without certificates is refused up front.
    let directory = Directory::new()?;
    assert!(HttpsClient::from_trust_roots_file(&directory.file("empty.pem", "")?).is_err());
    Ok(())
}

fn identity_file(directory: &Directory, issuer: &str, extra: &Value) -> Result<String> {
    let mut config = json!({"format":"breditor/relay-identity","formatVersion":1,
        "trustRoots":tls_fixtures::fixture("ca.pem"),
        "jwt":{"oidc":{"format":"breditor/relay-oidc","formatVersion":1,"issuer":issuer,
            "audience":AUDIENCE,"algorithms":["ES256"]},
            "keys":"discovery",
            "cache":{"maxAgeSeconds":600,"minRefreshSeconds":1,"staleGraceSeconds":60}}});
    if let (Some(config), Some(extra)) = (config.as_object_mut(), extra.as_object()) {
        for (key, value) in extra {
            config.insert(key.clone(), value.clone());
        }
    }
    let path = directory.file("identity.json", &config.to_string())?;
    Ok(fs::read_to_string(path)?)
}
fn claims(issuer: &str, subject: &str, jti: &str) -> Value {
    json!({"iss":issuer,"aud":AUDIENCE,"sub":subject,"jti":jti,"exp":now_seconds() + 600,"iat":now_seconds()})
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn discovered_jwks_rotate_and_the_revocation_file_reloads() -> Result {
    let (provider, issuer, _served) = provider().await?;
    let old = Signer::new("old")?;
    let new = Signer::new("new")?;
    *provider.keys.lock().map_err(|_| "poisoned")? = vec![old.jwk()];
    let directory = Directory::new()?;
    let revocations = directory.file(
        "revocations.json",
        &json!({"format":"breditor/relay-revocations","formatVersion":1}).to_string(),
    )?;
    let text = identity_file(&directory, &issuer, &json!({"revocationFile":revocations}))?;
    let configuration = IdentityConfiguration::from_json(&text)?;
    let built =
        blocking(move || configuration.build(system_clock()).map_err(|e| e.to_string())).await??;
    assert_eq!(provider.discovery_requests.load(Ordering::Relaxed), 1);
    let adapter = built.adapter.clone();
    let identify = |token: String| {
        let adapter = adapter.clone();
        blocking(move || {
            adapter.identify(&Credentials { bearer: Some(&token), claimed_principal: None })
        })
    };
    let alice = identify(old.sign(&claims(&issuer, "alice", "t1"))?).await??;
    assert_eq!((alice.subject(), alice.issuer()), ("alice", issuer.as_str()));
    // Rotation: a token naming the new key refreshes the discovered JWKS.
    *provider.keys.lock().map_err(|_| "poisoned")? = vec![old.jwk(), new.jwk()];
    tokio::time::sleep(Duration::from_millis(1_100)).await;
    let bob = identify(new.sign(&claims(&issuer, "bob", "t2"))?).await??;
    assert_eq!(bob.subject(), "bob");
    // Wrong audience and wrong issuer from the same provider are still refused.
    let mut wrong = claims(&issuer, "carol", "t3");
    wrong["aud"] = json!("other");
    assert_eq!(identify(new.sign(&wrong)?).await?, Err(IdentityError::WrongAudience));
    wrong = claims("https://evil.test/", "carol", "t3");
    assert_eq!(identify(new.sign(&wrong)?).await?, Err(IdentityError::WrongIssuer));

    // Revocation file: reload replaces the set atomically; a broken file keeps the current one.
    let list = built.revocations.clone().ok_or("revocations")?;
    assert!(list.check(&alice).is_ok());
    fs::write(
        &revocations,
        json!({"format":"breditor/relay-revocations","formatVersion":1,"subjects":["alice"],"tokenIds":["t2"]})
            .to_string(),
    )?;
    assert!(list.reload()?);
    assert_eq!(list.check(&alice), Err(IdentityError::Revoked));
    assert_eq!(list.check(&bob), Err(IdentityError::Revoked));
    fs::write(&revocations, "{not json")?;
    assert!(list.reload().is_err());
    assert_eq!(list.check(&alice), Err(IdentityError::Revoked), "the last good set stays in force");
    fs::write(
        &revocations,
        json!({"format":"breditor/relay-revocations","formatVersion":1}).to_string(),
    )?;
    assert!(list.reload()?);
    assert!(list.check(&alice).is_ok() && list.is_empty());
    let too_long = "x".repeat(257);
    fs::write(
        &revocations,
        json!({"format":"breditor/relay-revocations","formatVersion":1,"subjects":[too_long]})
            .to_string(),
    )?;
    assert!(FileRevocations::open(&revocations).is_err());
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn introspection_decides_caches_and_bounds_provider_calls() -> Result {
    let (provider, issuer, _served) = provider().await?;
    let exp = now_seconds() + 600;
    {
        let mut tokens = provider.tokens.lock().map_err(|_| "poisoned")?;
        tokens.insert(
            "good.token-1".into(),
            json!({"active":true,"iss":issuer,"sub":"alice",
            "aud":[AUDIENCE,"other"],"exp":exp,"jti":"j1","sid":"s1","scope":"documents"}),
        );
        tokens.insert(
            "other-issuer".into(),
            json!({"active":true,"iss":"https://evil.test/","sub":"bob","aud":AUDIENCE,"exp":exp}),
        );
        tokens.insert(
            "no-expiry".into(),
            json!({"active":true,"iss":issuer,"sub":"bob","aud":AUDIENCE}),
        );
        tokens.insert(
            "wrong-audience".into(),
            json!({"active":true,"iss":issuer,"sub":"bob","aud":"x","exp":exp}),
        );
        tokens.insert(
            "expired".into(),
            json!({"active":true,"iss":issuer,"sub":"bob","aud":AUDIENCE,"exp":1_000}),
        );
        tokens.insert(
            "bad-subject".into(),
            json!({"active":true,"iss":issuer,"sub":"","aud":AUDIENCE,"exp":exp}),
        );
        tokens.insert(
            "bad-jti".into(),
            json!({"active":true,"iss":issuer,"sub":"bob","aud":AUDIENCE,"exp":exp,"jti":7}),
        );
        tokens.insert(
            "future".into(),
            json!({"active":true,"iss":issuer,"sub":"bob","aud":AUDIENCE,"exp":exp,"nbf":exp}),
        );
    }
    let directory = Directory::new()?;
    let secret = directory.file("secret", &format!("{CLIENT_SECRET}\n"))?;
    let config = json!({"format":"breditor/relay-identity","formatVersion":1,
        "trustRoots":tls_fixtures::fixture("ca.pem"),
        "introspection":{"issuer":issuer,"clientId":CLIENT_ID,"clientSecretFile":secret,
            "endpoint":"discovery","audience":AUDIENCE,"cacheSeconds":60}});
    // The client secret must be owner-only.
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&secret, fs::Permissions::from_mode(0o644))?;
        let configuration = IdentityConfiguration::from_json(&config.to_string())?;
        let refused = blocking(move || configuration.build(system_clock()).is_err()).await?;
        assert!(refused, "a group/world-readable client secret is refused");
        fs::set_permissions(&secret, fs::Permissions::from_mode(0o600))?;
    }
    let configuration = IdentityConfiguration::from_json(&config.to_string())?;
    let built =
        blocking(move || configuration.build(system_clock()).map_err(|e| e.to_string())).await??;
    let adapter = built.adapter.clone();
    let identify = |token: &str| {
        let (adapter, token) = (adapter.clone(), token.to_owned());
        blocking(move || {
            adapter.identify(&Credentials { bearer: Some(&token), claimed_principal: None })
        })
    };
    let alice = identify("good.token-1").await??;
    assert_eq!(
        (alice.subject(), alice.issuer(), alice.token_id(), alice.session_id()),
        ("alice", issuer.as_str(), Some("j1"), Some("s1"))
    );
    assert_eq!(provider.introspection_requests.load(Ordering::Relaxed), 1);
    let form = provider.last_form.lock().map_err(|_| "poisoned")?.clone().ok_or("form")?;
    assert_eq!(form, "token=good.token-1&token_type_hint=access_token");
    // Cached by digest: no second provider call.
    assert_eq!(identify("good.token-1").await??, alice);
    assert_eq!(provider.introspection_requests.load(Ordering::Relaxed), 1);
    for (token, expected) in [
        ("unknown", IdentityError::Rejected),
        ("other-issuer", IdentityError::WrongIssuer),
        ("no-expiry", IdentityError::Malformed),
        ("wrong-audience", IdentityError::WrongAudience),
        ("expired", IdentityError::Expired),
        ("bad-subject", IdentityError::Malformed),
        ("bad-jti", IdentityError::Malformed),
        ("future", IdentityError::NotYetValid),
    ] {
        assert_eq!(identify(token).await?, Err(expected), "{token}");
    }
    let calls = provider.introspection_requests.load(Ordering::Relaxed);
    // Refusals are cached briefly, so repeating a bad token does not reach the provider.
    assert_eq!(identify("unknown").await?, Err(IdentityError::Rejected));
    assert_eq!(provider.introspection_requests.load(Ordering::Relaxed), calls);
    // Tokens that are not visible ASCII never leave the relay.
    assert_eq!(identify("two words").await?, Err(IdentityError::Malformed));
    assert_eq!(identify("").await?, Err(IdentityError::Malformed));
    assert_eq!(provider.introspection_requests.load(Ordering::Relaxed), calls);

    // A provider that refuses the client's credentials is unavailability, not a false 401.
    let wrong_secret = directory.file("wrong", "nope")?;
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&wrong_secret, fs::Permissions::from_mode(0o600))?;
    }
    let mut wrong = config.clone();
    wrong["introspection"]["clientSecretFile"] = json!(wrong_secret);
    let configuration = IdentityConfiguration::from_json(&wrong.to_string())?;
    let built =
        blocking(move || configuration.build(system_clock()).map_err(|e| e.to_string())).await??;
    let adapter = built.adapter.clone();
    let refused = blocking(move || {
        adapter.identify(&Credentials { bearer: Some("good.token-1"), claimed_principal: None })
    })
    .await?;
    assert_eq!(refused, Err(IdentityError::Unavailable));
    Ok(())
}

#[test]
fn introspection_concurrency_is_bounded_and_unavailability_is_not_cached() -> Result {
    let release = Arc::new((Mutex::new(false), std::sync::Condvar::new()));
    let calls = Arc::new(AtomicU64::new(0));
    let transport = {
        let (release, calls) = (release.clone(), calls.clone());
        move |token: &str| -> std::result::Result<Vec<u8>, IdentityError> {
            calls.fetch_add(1, Ordering::SeqCst);
            if token == "down" {
                return Err(IdentityError::Unavailable);
            }
            let (lock, signal) = &*release;
            let mut open = lock.lock().map_err(|_| IdentityError::Unavailable)?;
            while !*open {
                open = signal.wait(open).map_err(|_| IdentityError::Unavailable)?;
            }
            Ok(json!({"active":true,"sub":token,"exp":now_seconds() + 60}).to_string().into_bytes())
        }
    };
    let config =
        IntrospectionConfiguration::new("https://issuer.test/", "client")?.with_concurrency(1)?;
    let adapter =
        Arc::new(TokenIntrospectionAdapter::new(config, Arc::new(transport), system_clock()));
    let first = {
        let adapter = adapter.clone();
        std::thread::spawn(move || {
            adapter.identify(&Credentials { bearer: Some("first"), claimed_principal: None })
        })
    };
    while calls.load(Ordering::SeqCst) == 0 {
        std::thread::yield_now();
    }
    // The single slot is busy: a second cache miss is unavailable instead of queueing.
    assert_eq!(
        adapter.identify(&Credentials { bearer: Some("second"), claimed_principal: None }),
        Err(IdentityError::Unavailable)
    );
    *release.0.lock().map_err(|_| "poisoned")? = true;
    release.1.notify_all();
    assert_eq!(first.join().map_err(|_| "join")??.subject(), "first");
    // Unavailability is never cached: the next attempt asks again.
    let before = calls.load(Ordering::SeqCst);
    for _ in 0..2 {
        assert_eq!(
            adapter.identify(&Credentials { bearer: Some("down"), claimed_principal: None }),
            Err(IdentityError::Unavailable)
        );
    }
    assert_eq!(calls.load(Ordering::SeqCst), before + 2);
    Ok(())
}

#[test]
fn identity_files_are_strict() -> Result {
    let base = || {
        json!({"format":"breditor/relay-identity","formatVersion":1,"trustRoots":"ca.pem",
            "jwt":{"oidc":{"format":"breditor/relay-oidc","formatVersion":1,
                "issuer":"https://login.example.test/","audience":AUDIENCE},"keys":"discovery"}})
    };
    assert!(IdentityConfiguration::from_json(&base().to_string()).is_ok());
    let mut cases = Vec::new();
    let mut c = base();
    c["formatVersion"] = json!(2);
    cases.push(c);
    let mut c = base();
    c["extra"] = json!(true);
    cases.push(c);
    let mut c = base();
    c.as_object_mut().ok_or("object")?.remove("trustRoots");
    cases.push(c);
    let mut c = base();
    c["jwt"]["keys"] = json!({"jwksUri":"http://login.example.test/keys"});
    cases.push(c);
    let mut c = base();
    c["jwt"]["keys"] = json!("magic");
    cases.push(c);
    let mut c = base();
    c["introspection"] =
        json!({"issuer":"i","clientId":"c","clientSecretFile":"s","endpoint":"discovery"});
    cases.push(c);
    let mut c = base();
    c["recheckSeconds"] = json!(0);
    cases.push(c);
    let mut c = base();
    c["requestTimeoutSeconds"] = json!(61);
    cases.push(c);
    let mut c = base();
    c["jwt"]["oidc"]["algorithms"] = json!(["HS256"]);
    cases.push(c);
    let mut c = base();
    c.as_object_mut().ok_or("object")?.remove("jwt");
    cases.push(c);
    for case in cases {
        assert!(IdentityConfiguration::from_json(&case.to_string()).is_err(), "{case}");
    }
    // A local JWKS file needs no trust roots.
    let mut c = base();
    c.as_object_mut().ok_or("object")?.remove("trustRoots");
    c["jwt"]["keys"] = json!({"jwksFile":"keys.json"});
    assert!(IdentityConfiguration::from_json(&c.to_string()).is_ok());
    Ok(())
}

/// A started `serve-documents` process and its event stream.
struct Relay {
    child: std::process::Child,
    stdout: BufReader<std::process::ChildStdout>,
    base: String,
    output: String,
}
impl Relay {
    fn start(directory: &Directory, rooms: &Path) -> Result<Self> {
        let path = |name: &str| directory.0.join(name).to_string_lossy().into_owned();
        let mut child = Command::new(env!("CARGO_BIN_EXE_breditor-collab-relay"))
            .args([
                "serve-documents",
                &rooms.to_string_lossy(),
                &path("auth.json"),
                &path("api.json"),
                "127.0.0.1:0",
                "--identity",
                &path("identity.json"),
                "--tls-cert",
                &tls_fixtures::fixture("b.pem").to_string_lossy(),
                "--tls-key",
                &tls_fixtures::fixture("b.key").to_string_lossy(),
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()?;
        let mut stdout = BufReader::new(child.stdout.take().ok_or("stdout")?);
        let mut line = String::new();
        stdout.read_line(&mut line)?;
        let listening: Value = serde_json::from_str(&line)?;
        assert_eq!(
            (&listening["kind"], &listening["tls"], &listening["identity"]),
            (&json!("listening"), &json!(true), &json!("jwt"))
        );
        let base = format!("https://{}", listening["address"].as_str().ok_or("address")?);
        Ok(Self { child, stdout, base, output: line })
    }
    /// Read events until one of `kind`.
    fn event(&mut self, kind: &str) -> Result<Value> {
        loop {
            let mut next = String::new();
            if self.stdout.read_line(&mut next)? == 0 {
                return Err(format!("relay exited before {kind}").into());
            }
            self.output.push_str(&next);
            let event: Value = serde_json::from_str(&next)?;
            if event["kind"] == kind {
                return Ok(event);
            }
        }
    }
    async fn call(
        &self,
        method: &'static str,
        path: &str,
        token: Option<&str>,
        body: Option<Value>,
    ) -> Result<(u16, Value)> {
        let url = HttpsUrl::parse(&format!("{}{path}", self.base))?;
        let authorization = token.map(|token| format!("Bearer {token}"));
        let (status, text) = blocking(move || {
            raw_request(method, &url, authorization.as_deref(), body.map(|b| b.to_string()))
        })
        .await??;
        Ok((status, serde_json::from_str(&text).unwrap_or(Value::Null)))
    }
    /// Stop the process and return everything it printed.
    fn stop(mut self) -> Result<String> {
        self.child.kill()?;
        let _ = self.child.wait();
        let mut rest = String::new();
        self.stdout.read_to_string(&mut rest)?;
        let mut errors = String::new();
        if let Some(mut stderr) = self.child.stderr.take() {
            stderr.read_to_string(&mut errors)?;
        }
        Ok(format!("{}{rest}{errors}", self.output))
    }
}

async fn check_isolation(relay: &Relay, alice: &str, bob: &str) -> Result {
    let (status, reply) = relay.call("GET", "/documents/v1/rooms", Some(alice), None).await?;
    assert_eq!((status, listed(&reply)), (200, vec!["acme-notes".to_owned()]), "{reply}");
    let (status, reply) = relay.call("GET", "/documents/v1/rooms", Some(bob), None).await?;
    assert_eq!((status, listed(&reply)), (200, vec!["globex-plan".to_owned()]), "{reply}");
    let (status, _) =
        relay.call("GET", "/documents/v1/rooms/acme-notes", Some(alice), None).await?;
    assert_eq!(status, 200);
    let (status, _) = relay.call("GET", "/documents/v1/rooms/acme-notes", Some(bob), None).await?;
    assert_eq!(status, 403, "another tenant cannot read the room");
    Ok(())
}
fn room_body(room: &str) -> Result<Value> {
    use breditor_collab_feasibility::rich_replica::SharedRichProfile;
    let configuration = json!({"format":"breditor/shared-rich-profile","formatVersion":4,
        "schema":{"name":"example/identity-providers","version":4},"extensions":[]});
    let profile = SharedRichProfile::from_configuration_json_v4(&configuration.to_string())?;
    let tree = json!({"kind":"element","type":"breditor/document","entityId":null,
        "properties":{"breditor/document-id":room},
        "children":[{"kind":"element","type":"breditor/paragraph","entityId":null,
            "properties":{"breditor/block-id":"body"},
            "children":[{"kind":"text","text":"Private","formats":[]}]}]});
    Ok(json!({"room":room,"languageVersion":4,"configuration":configuration,
        "document":{"format":"breditor/document","formatVersion":2,
            "schema":{"name":"example/identity-providers","version":4},
            "schemaFingerprint":profile.schema().fingerprint().to_string(),"root":tree}}))
}
fn listed(reply: &Value) -> Vec<String> {
    reply["rooms"]
        .as_array()
        .map(|rooms| {
            rooms
                .iter()
                .filter_map(|room| {
                    room["room"].as_str().or_else(|| room.as_str()).map(String::from)
                })
                .collect()
        })
        .unwrap_or_default()
}

/// `serve-documents --identity` as a private deployment: TLS, an external provider, two tenants
/// each creating a room, tenant-scoped listing and reads, a relay restart that keeps both rooms
/// and their isolation, the documented bare `401` for missing or invalid tokens, a
/// SIGHUP-reloaded revocation file, and no credential in anything the relay prints.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn serve_documents_identity_flag_runs_a_private_tenant_deployment() -> Result {
    let (provider, issuer, _served) = provider().await?;
    let signer = Signer::new("k1")?;
    *provider.keys.lock().map_err(|_| "poisoned")? = vec![signer.jwk()];
    let directory = Directory::new()?;
    let rooms = directory.0.join("rooms");
    fs::create_dir(&rooms)?;
    let revocations = directory.file(
        "revocations.json",
        &json!({"format":"breditor/relay-revocations","formatVersion":1}).to_string(),
    )?;
    identity_file(&directory, &issuer, &json!({"revocationFile":revocations}))?;
    directory.file(
        "auth.json",
        &json!({"format":"breditor/relay-auth","formatVersion":1,"accounts":[],
            "origins":["https://app.example.test"]})
        .to_string(),
    )?;
    directory.file(
        "api.json",
        &json!({"format":"breditor/relay-document-api","formatVersion":1,
            "creators":["alice","bob"],
            "tenants":{"groups":[{"id":"acme","principals":["alice"]},
                                 {"id":"globex","principals":["bob"]}]}})
        .to_string(),
    )?;
    let alice = signer.sign(&claims(&issuer, "alice", "cli-a"))?;
    let bob = signer.sign(&claims(&issuer, "bob", "cli-b"))?;

    let relay = Relay::start(&directory, &rooms)?;
    for (token, room) in [(&alice, "acme-notes"), (&bob, "globex-plan")] {
        let (status, reply) =
            relay.call("POST", "/documents/v1/rooms", Some(token), Some(room_body(room)?)).await?;
        assert_eq!(status, 201, "{reply}");
    }
    check_isolation(&relay, &alice, &bob).await?;
    let (status, body) = relay.call("GET", "/documents/v1/rooms", None, None).await?;
    assert_eq!((status, body), (401, json!({"code":"unauthenticated","kind":"error"})));
    let (status, _) = relay.call("GET", "/documents/v1/rooms", Some("not-a-jwt"), None).await?;
    assert_eq!(status, 401);

    // Restart: both rooms, their owners and the isolation come back from the same directory.
    let mut output = relay.stop()?;
    let mut relay = Relay::start(&directory, &rooms)?;
    check_isolation(&relay, &alice, &bob).await?;
    assert!(rooms.join("acme-notes.log").is_file() && rooms.join("globex-plan.log").is_file());

    // Revoke through the file and SIGHUP; the relay reports the reload and refuses alice.
    fs::write(
        &revocations,
        json!({"format":"breditor/relay-revocations","formatVersion":1,"subjects":["alice"]})
            .to_string(),
    )?;
    Command::new("kill").args(["-HUP", &relay.child.id().to_string()]).status()?;
    let event = relay.event("revocations-reloaded")?;
    assert_eq!((&event["changed"], &event["entries"]), (&json!(true), &json!(1)));
    let (status, _) = relay.call("GET", "/documents/v1/rooms", Some(&alice), None).await?;
    assert_eq!(status, 401);
    let (status, _) = relay.call("GET", "/documents/v1/rooms", Some(&bob), None).await?;
    assert_eq!(status, 200, "other identities are unaffected");
    output.push_str(&relay.stop()?);
    for token in [&alice, &bob] {
        assert!(!output.contains(token.as_str()), "credential leaked: {output}");
    }
    assert!(!output.contains("eyJ"), "credential leaked: {output}");
    for entry in fs::read_dir(&rooms)? {
        let path = entry?.path();
        if path.is_file() {
            let bytes = fs::read(&path)?;
            let text = String::from_utf8_lossy(&bytes);
            assert!(!text.contains(alice.as_str()) && !text.contains(bob.as_str()));
        }
    }
    Ok(())
}

/// One verified HTTPS request returning status and body, without the identity client's 200-only
/// rule.
fn raw_request(
    method: &str,
    url: &HttpsUrl,
    authorization: Option<&str>,
    body: Option<String>,
) -> std::result::Result<(u16, String), String> {
    let mut roots = rustls::RootCertStore::empty();
    for certificate in
        rustls::pki_types::CertificateDer::pem_file_iter(tls_fixtures::fixture("ca.pem"))
            .map_err(|e| e.to_string())?
    {
        roots.add(certificate.map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    }
    let config = rustls::ClientConfig::builder_with_provider(Arc::new(
        rustls::crypto::ring::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .map_err(|e| e.to_string())?
    .with_root_certificates(roots)
    .with_no_client_auth();
    let rest = url.as_str().strip_prefix("https://").ok_or("https")?;
    let (authority, path) = rest.split_at(rest.find('/').unwrap_or(rest.len()));
    let tcp = std::net::TcpStream::connect(authority).map_err(|e| e.to_string())?;
    tcp.set_read_timeout(Some(Duration::from_secs(10))).map_err(|e| e.to_string())?;
    let name = rustls::pki_types::ServerName::try_from("127.0.0.1").map_err(|e| e.to_string())?;
    let connection =
        rustls::ClientConnection::new(Arc::new(config), name).map_err(|e| e.to_string())?;
    let mut stream = rustls::StreamOwned::new(connection, tcp);
    let authorization =
        authorization.map_or_else(String::new, |value| format!("Authorization: {value}\r\n"));
    let body = body.unwrap_or_default();
    write!(
        stream,
        "{method} {path} HTTP/1.1\r\nHost: {authority}\r\n{authorization}\
         Content-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
    .map_err(|e| e.to_string())?;
    let mut response = Vec::new();
    let _ = stream.read_to_end(&mut response);
    let text = String::from_utf8_lossy(&response).into_owned();
    let status = text
        .get(9..12)
        .and_then(|s| s.parse().ok())
        .ok_or_else(|| format!("bad response: {text}"))?;
    let body = text.split_once("\r\n\r\n").map(|(_, body)| body.to_owned()).unwrap_or_default();
    Ok((status, body))
}
