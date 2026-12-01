//! Adapter, JWKS, revocation and gate unit tests. Every key is generated here or read from the
//! test-only fixtures; nothing touches the network.
use super::*;
use crate::server::Authentication;
use base64::{
    Engine as _,
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
};
use ring::{
    rand::SystemRandom,
    signature::{self, EcdsaKeyPair, KeyPair as _, RsaKeyPair},
};
use serde_json::{Value, json};
use std::sync::{
    Mutex,
    atomic::{AtomicU64, Ordering},
};
use std::time::Duration;

type TestResult = std::result::Result<(), Box<dyn std::error::Error>>;
const ISSUER: &str = "https://login.example.test/";
const AUDIENCE: &str = "breditor-documents";
const NOW_MS: u64 = 1_800_000_000_000;
const NOW: u64 = NOW_MS / 1000;

enum Key {
    Rsa(RsaKeyPair),
    Ec(EcdsaKeyPair),
}
struct Signer {
    kid: String,
    key: Key,
}
fn b64(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}
impl Signer {
    fn rsa(kid: &str, fixture: &str) -> std::result::Result<Self, Box<dyn std::error::Error>> {
        let der = STANDARD.decode(fixture.trim())?;
        Ok(Self {
            kid: kid.into(),
            key: Key::Rsa(RsaKeyPair::from_pkcs8(&der).map_err(|e| e.to_string())?),
        })
    }
    fn ec(kid: &str) -> std::result::Result<Self, Box<dyn std::error::Error>> {
        let rng = SystemRandom::new();
        let alg = &signature::ECDSA_P256_SHA256_FIXED_SIGNING;
        let pkcs8 = EcdsaKeyPair::generate_pkcs8(alg, &rng).map_err(|e| e.to_string())?;
        let key = EcdsaKeyPair::from_pkcs8(alg, pkcs8.as_ref(), &rng).map_err(|e| e.to_string())?;
        Ok(Self { kid: kid.into(), key: Key::Ec(key) })
    }
    fn alg(&self) -> &'static str {
        match self.key {
            Key::Rsa(_) => "RS256",
            Key::Ec(_) => "ES256",
        }
    }
    fn jwk(&self) -> Value {
        match &self.key {
            Key::Rsa(key) => {
                let c: signature::RsaPublicKeyComponents<Vec<u8>> = key.public().into();
                json!({"kty":"RSA","kid":self.kid,"use":"sig","alg":"RS256","n":b64(&c.n),"e":b64(&c.e)})
            }
            Key::Ec(key) => {
                let point = key.public_key().as_ref();
                json!({"kty":"EC","crv":"P-256","kid":self.kid,"x":b64(&point[1..33]),"y":b64(&point[33..])})
            }
        }
    }
    fn raw_signature(&self, message: &[u8]) -> Vec<u8> {
        let rng = SystemRandom::new();
        match &self.key {
            Key::Rsa(key) => {
                let mut out = vec![0; key.public().modulus_len()];
                key.sign(&signature::RSA_PKCS1_SHA256, &rng, message, &mut out).expect("sign");
                out
            }
            Key::Ec(key) => key.sign(&rng, message).expect("sign").as_ref().to_vec(),
        }
    }
    fn sign_with(&self, header: &Value, claims: &Value) -> String {
        let input = format!(
            "{}.{}",
            b64(header.to_string().as_bytes()),
            b64(claims.to_string().as_bytes())
        );
        let signature = self.raw_signature(input.as_bytes());
        format!("{input}.{}", b64(&signature))
    }
    fn sign(&self, claims: &Value) -> String {
        self.sign_with(&json!({"alg":self.alg(),"kid":self.kid,"typ":"JWT"}), claims)
    }
}
fn claims() -> Value {
    json!({"iss":ISSUER,"aud":AUDIENCE,"sub":"alice","exp":NOW + 300,"iat":NOW,"nbf":NOW,
        "jti":"token-1","sid":"session-1","name":"Alice Example"})
}
fn set(signers: &[&Signer]) -> std::result::Result<JsonWebKeySet, crate::Error> {
    JsonWebKeySet::from_json(
        &json!({"keys":signers.iter().map(|s| s.jwk()).collect::<Vec<_>>()}).to_string(),
    )
}
fn clock(at: &Arc<AtomicU64>) -> IdentityClock {
    let at = at.clone();
    Arc::new(move || at.load(Ordering::SeqCst))
}
fn adapter(keys: Arc<dyn JwksProvider>, now: &Arc<AtomicU64>) -> crate::Result<OidcJwtAdapter> {
    let config = OidcJwtConfiguration::new(ISSUER, AUDIENCE)?.with_display_name_claim("name")?;
    Ok(OidcJwtAdapter::new(config, keys, clock(now)))
}
fn bearer(token: &str) -> Credentials<'_> {
    Credentials { bearer: Some(token), claimed_principal: None }
}
fn rsa_a() -> std::result::Result<Signer, Box<dyn std::error::Error>> {
    Signer::rsa("rsa-a", include_str!("../../../tests/identity_fixtures/rsa-2048-a.pk8.b64"))
}

#[test]
fn valid_rs256_and_es256_tokens_map_the_configured_claims() -> TestResult {
    let (rsa, ec) = (rsa_a()?, Signer::ec("ec-1")?);
    let now = Arc::new(AtomicU64::new(NOW_MS));
    let adapter = adapter(Arc::new(StaticJwks::new(set(&[&rsa, &ec])?)), &now)?;
    for signer in [&rsa, &ec] {
        let principal = adapter.identify(&bearer(&signer.sign(&claims())))?;
        assert_eq!(principal.subject(), "alice");
        assert_eq!(principal.issuer(), ISSUER);
        assert_eq!(principal.display_name(), Some("Alice Example"));
        assert_eq!(principal.token_id(), Some("token-1"));
        assert_eq!(principal.session_id(), Some("session-1"));
        assert_eq!(principal.expires_at_ms(), Some((NOW + 300 + 60) * 1000));
    }
    // `aud` may be an array; another claim may be the subject.
    let mut c = claims();
    c["aud"] = json!(["other", AUDIENCE]);
    c["email"] = json!("alice@example.test");
    let config = OidcJwtConfiguration::new(ISSUER, AUDIENCE)?.with_subject_claim("email")?;
    let by_email =
        OidcJwtAdapter::new(config, Arc::new(StaticJwks::new(set(&[&rsa])?)), clock(&now));
    assert_eq!(by_email.identify(&bearer(&rsa.sign(&c)))?.subject(), "alice@example.test");
    Ok(())
}

#[test]
fn every_error_class_is_reported() -> TestResult {
    use IdentityError as E;
    let (rsa, ec) = (rsa_a()?, Signer::ec("ec-1")?);
    let now = Arc::new(AtomicU64::new(NOW_MS));
    let adapter = adapter(Arc::new(StaticJwks::new(set(&[&rsa, &ec])?)), &now)?;
    let check = |token: &str| adapter.identify(&bearer(token)).err();
    assert_eq!(adapter.identify(&Credentials::default()).err(), Some(IdentityError::Missing));
    let with = |name: &str, value: Value| {
        let mut c = claims();
        if value.is_null() {
            c.as_object_mut().map(|m| m.remove(name));
        } else {
            c[name] = value;
        }
        c
    };
    // Time: expiry and not-before honour the 60 s skew exactly.
    assert_eq!(check(&rsa.sign(&with("exp", json!(NOW - 61)))), Some(E::Expired));
    assert_eq!(check(&rsa.sign(&with("exp", json!(NOW - 60)))), Some(E::Expired));
    assert_eq!(check(&rsa.sign(&with("exp", json!(NOW - 59)))), None);
    assert_eq!(check(&rsa.sign(&with("nbf", json!(NOW + 61)))), Some(E::NotYetValid));
    assert_eq!(check(&rsa.sign(&with("nbf", json!(NOW + 60)))), None);
    assert_eq!(check(&rsa.sign(&with("iat", json!(NOW + 120)))), Some(E::NotYetValid));
    assert_eq!(check(&rsa.sign(&with("exp", Value::Null))), Some(E::Malformed));
    assert_eq!(check(&rsa.sign(&with("exp", json!("soon")))), Some(E::Malformed));
    // Issuer and audience.
    assert_eq!(
        check(&rsa.sign(&with("iss", json!("https://evil.example.test/")))),
        Some(E::WrongIssuer)
    );
    assert_eq!(check(&rsa.sign(&with("iss", Value::Null))), Some(E::WrongIssuer));
    assert_eq!(check(&rsa.sign(&with("aud", json!("other")))), Some(E::WrongAudience));
    assert_eq!(check(&rsa.sign(&with("aud", json!(["a", "b"])))), Some(E::WrongAudience));
    assert_eq!(check(&rsa.sign(&with("aud", Value::Null))), Some(E::WrongAudience));
    // Subject claim.
    assert_eq!(check(&rsa.sign(&with("sub", Value::Null))), Some(E::Malformed));
    assert_eq!(check(&rsa.sign(&with("sub", json!("")))), Some(E::Malformed));
    assert_eq!(check(&rsa.sign(&with("sub", json!("x".repeat(129))))), Some(E::Malformed));
    // Structure and encoding.
    let good = rsa.sign(&claims());
    assert_eq!(check("not-a-token"), Some(E::Malformed));
    assert_eq!(check(&format!("{good}.extra")), Some(E::Malformed));
    assert_eq!(check(&format!("{good}=")), Some(E::Malformed), "padding is not base64url-no-pad");
    assert_eq!(check(&"a".repeat(MAX_CREDENTIAL_BYTES + 1)), Some(E::Malformed));
    let no_kid = rsa.sign_with(&json!({"alg":"RS256"}), &claims());
    assert_eq!(check(&no_kid), Some(E::Malformed));
    let crit = rsa.sign_with(&json!({"alg":"RS256","kid":"rsa-a","crit":["exp"]}), &claims());
    assert_eq!(check(&crit), Some(E::Malformed));
    for crit in [Value::Null, json!([]), json!({})] {
        let token = rsa.sign_with(&json!({"alg":"RS256","kid":"rsa-a","crit":crit}), &claims());
        assert_eq!(check(&token), Some(E::Malformed), "crit: {crit}");
    }
    // Revocation handles the list could never match are refused, not admitted unrevocably.
    for name in ["jti", "sid"] {
        for bad in [json!(42), json!(""), json!("x".repeat(257)), json!("a\nb"), json!(["a"])] {
            assert_eq!(check(&rsa.sign(&with(name, bad.clone()))), Some(E::Malformed), "{name}");
        }
        let longest = adapter.identify(&bearer(&rsa.sign(&with(name, json!("x".repeat(256))))))?;
        let carried = if name == "jti" { longest.token_id() } else { longest.session_id() };
        assert_eq!(carried.map(str::len), Some(256));
        let absent = adapter.identify(&bearer(&rsa.sign(&with(name, Value::Null))))?;
        assert_eq!(
            (absent.token_id().is_some(), absent.session_id().is_some()),
            (name != "jti", name != "sid")
        );
    }
    // Keys and signatures.
    let unknown = rsa.sign_with(&json!({"alg":"RS256","kid":"gone"}), &claims());
    assert_eq!(check(&unknown), Some(E::UnknownKey));
    let (head, rest) = good.split_once('.').ok_or("token")?;
    let (_, signature) = rest.split_once('.').ok_or("token")?;
    let mut forged = claims();
    forged["sub"] = json!("mallory");
    let tampered = format!("{head}.{}.{signature}", b64(forged.to_string().as_bytes()));
    assert_eq!(check(&tampered), Some(E::BadSignature));
    // Unsupported encoded claims behind a valid signature are malformed, not trusted.
    let array = rsa.sign_with(&json!({"alg":"RS256","kid":"rsa-a"}), &json!([1, 2]));
    assert_eq!(check(&array), Some(E::Malformed));
    Ok(())
}

#[test]
fn none_hmac_and_algorithm_confusion_are_rejected() -> TestResult {
    let (rsa, ec) = (rsa_a()?, Signer::ec("ec-1")?);
    let now = Arc::new(AtomicU64::new(NOW_MS));
    let adapter = adapter(Arc::new(StaticJwks::new(set(&[&rsa, &ec])?)), &now)?;
    let check = |token: &str| adapter.identify(&bearer(token)).err();
    let payload = b64(claims().to_string().as_bytes());
    // alg:none, with and without an empty signature segment.
    for alg in ["none", "None", "NONE"] {
        let header = b64(json!({"alg":alg,"kid":"rsa-a"}).to_string().as_bytes());
        assert_eq!(check(&format!("{header}.{payload}.")), Some(IdentityError::BadSignature));
    }
    // HS256 "signed" with the RSA public key's bytes (the classic confusion attack).
    let header = b64(json!({"alg":"HS256","kid":"rsa-a"}).to_string().as_bytes());
    let input = format!("{header}.{payload}");
    let secret = rsa.jwk().to_string();
    let tag = ring::hmac::sign(
        &ring::hmac::Key::new(ring::hmac::HMAC_SHA256, secret.as_bytes()),
        input.as_bytes(),
    );
    assert_eq!(check(&format!("{input}.{}", b64(tag.as_ref()))), Some(IdentityError::BadSignature));
    for alg in ["HS384", "HS512", "PS256", "RS512", "ES384", "EdDSA"] {
        let token = rsa.sign_with(&json!({"alg":alg,"kid":"rsa-a"}), &claims());
        assert_eq!(check(&token), Some(IdentityError::BadSignature), "{alg}");
    }
    // Another RSA key claiming the trusted kid.
    let impostor =
        Signer::rsa("rsa-a", include_str!("../../../tests/identity_fixtures/rsa-2048-b.pk8.b64"))?;
    assert_eq!(check(&impostor.sign(&claims())), Some(IdentityError::BadSignature));
    // A valid signature under one key type presented as the other algorithm.
    let rsa_as_es256 = rsa.sign_with(&json!({"alg":"ES256","kid":"rsa-a"}), &claims());
    assert_eq!(check(&rsa_as_es256), Some(IdentityError::BadSignature));
    let ec_as_rs256 = ec.sign_with(&json!({"alg":"RS256","kid":"ec-1"}), &claims());
    assert_eq!(check(&ec_as_rs256), Some(IdentityError::BadSignature));
    // A configured algorithm subset is enforced.
    let config =
        OidcJwtConfiguration::new(ISSUER, AUDIENCE)?.with_algorithms(&[JwsAlgorithm::Es256])?;
    let es_only =
        OidcJwtAdapter::new(config, Arc::new(StaticJwks::new(set(&[&rsa, &ec])?)), clock(&now));
    assert_eq!(
        es_only.identify(&bearer(&rsa.sign(&claims()))).err(),
        Some(IdentityError::BadSignature)
    );
    assert!(es_only.identify(&bearer(&ec.sign(&claims()))).is_ok());
    Ok(())
}

#[test]
fn jwks_holds_public_signature_keys_only() -> TestResult {
    let rsa = rsa_a()?;
    let mut private = rsa.jwk();
    private["d"] = json!("AQAB");
    assert!(JsonWebKeySet::from_json(&json!({"keys":[private]}).to_string()).is_err());
    let oct = json!({"kty":"oct","kid":"h","k":"c2VjcmV0"});
    assert!(JsonWebKeySet::from_json(&json!({"keys":[oct]}).to_string()).is_err());
    assert!(JsonWebKeySet::from_json(&json!({"keys":[rsa.jwk(), rsa.jwk()]}).to_string()).is_err());
    let mut no_kid = rsa.jwk();
    no_kid.as_object_mut().map(|m| m.remove("kid"));
    assert!(JsonWebKeySet::from_json(&json!({"keys":[no_kid]}).to_string()).is_err());
    let mut lying = rsa.jwk();
    lying["alg"] = json!("ES256");
    assert!(JsonWebKeySet::from_json(&json!({"keys":[lying]}).to_string()).is_err());
    let mut small = rsa.jwk();
    small["n"] = json!(b64(&[0xff; 128]));
    assert!(JsonWebKeySet::from_json(&json!({"keys":[small]}).to_string()).is_err());
    // Encryption keys and foreign key types are ignored, not trusted.
    let mut enc = rsa.jwk();
    enc["use"] = json!("enc");
    enc["kid"] = json!("enc");
    let okp = json!({"kty":"OKP","crv":"Ed25519","kid":"ed","x":"AAAA"});
    let parsed = JsonWebKeySet::from_json(&json!({"keys":[rsa.jwk(), enc, okp]}).to_string())?;
    assert_eq!(parsed.key_ids(), vec!["rsa-a".to_owned()]);
    Ok(())
}

#[test]
fn cached_jwks_rotates_with_bounded_refreshes_and_fails_closed() -> TestResult {
    let (a, b) = (rsa_a()?, Signer::ec("ec-b")?);
    let served = Arc::new(Mutex::new(Ok(json!({"keys":[a.jwk()]}).to_string())));
    let source = served.clone();
    let now = Arc::new(AtomicU64::new(NOW_MS));
    let policy = CachedJwksPolicy::new(
        Duration::from_secs(600),
        Duration::from_secs(30),
        Duration::from_secs(60),
    )?;
    let cache = Arc::new(CachedJwks::new(
        Box::new(move || source.lock().map_err(|_| IdentityError::Unavailable)?.clone()),
        policy,
        clock(&now),
    ));
    let adapter = adapter(cache.clone(), &now)?;
    assert!(adapter.identify(&bearer(&a.sign(&claims()))).is_ok());
    assert_eq!(cache.fetches(), 1);
    // Rotation: the source now serves only B. Within the refresh interval an unknown kid is
    // refused without fetching (no amplification).
    *served.lock().map_err(|_| "lock")? = Ok(json!({"keys":[b.jwk()]}).to_string());
    now.fetch_add(10_000, Ordering::SeqCst);
    for _ in 0..5 {
        assert_eq!(
            adapter.identify(&bearer(&b.sign(&claims()))).err(),
            Some(IdentityError::UnknownKey)
        );
    }
    assert_eq!(cache.fetches(), 1);
    // After the interval one refresh picks up B; A is gone from then on.
    now.fetch_add(30_000, Ordering::SeqCst);
    assert!(adapter.identify(&bearer(&b.sign(&claims()))).is_ok());
    assert_eq!(cache.fetches(), 2);
    assert_eq!(
        adapter.identify(&bearer(&a.sign(&claims()))).err(),
        Some(IdentityError::UnknownKey)
    );
    // Source down: the cached set is served up to max_age + stale_grace, then unavailable.
    *served.lock().map_err(|_| "lock")? = Err(IdentityError::Unavailable);
    now.fetch_add(600_000, Ordering::SeqCst);
    let mut c = claims();
    c["exp"] = json!(NOW + 7200);
    assert!(adapter.identify(&bearer(&b.sign(&c))).is_ok(), "stale grace");
    now.fetch_add(61_000, Ordering::SeqCst);
    assert_eq!(adapter.identify(&bearer(&b.sign(&c))).err(), Some(IdentityError::Unavailable));
    // A source serving garbage is unavailable too, never "no keys".
    *served.lock().map_err(|_| "lock")? = Ok("{\"keys\":".into());
    now.fetch_add(31_000, Ordering::SeqCst);
    assert_eq!(adapter.identify(&bearer(&b.sign(&c))).err(), Some(IdentityError::Unavailable));
    assert!(CachedJwksPolicy::new(Duration::ZERO, Duration::from_secs(1), Duration::ZERO).is_err());
    assert!(
        CachedJwksPolicy::new(Duration::from_secs(60), Duration::ZERO, Duration::ZERO).is_err()
    );
    let policy = CachedJwksPolicy::default();
    assert!(policy.with_fetch_timeout(Duration::ZERO).is_err());
    assert!(policy.with_fetch_timeout(Duration::from_secs(3601)).is_err());
    Ok(())
}

#[test]
fn cached_jwks_recovers_from_a_panicking_source() -> TestResult {
    let a = rsa_a()?;
    let document = json!({"keys":[a.jwk()]}).to_string();
    let calls = Arc::new(AtomicU64::new(0));
    let counted = calls.clone();
    let now = Arc::new(AtomicU64::new(NOW_MS));
    let cache = CachedJwks::new(
        Box::new(move || {
            assert!(counted.fetch_add(1, Ordering::SeqCst) > 0, "source panics on first fetch");
            Ok(document.clone())
        }),
        CachedJwksPolicy::default(),
        clock(&now),
    );
    let panicked = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| cache.lookup("rsa-a")));
    assert!(panicked.is_err());
    // The claim was released by the panic: once the rate limit allows, the next lookup fetches.
    assert_eq!(cache.lookup("rsa-a").err(), Some(IdentityError::Unavailable), "rate limited");
    assert_eq!(cache.fetches(), 1);
    now.fetch_add(30_000, Ordering::SeqCst);
    assert!(cache.lookup("rsa-a")?.is_some());
    assert_eq!((cache.fetches(), calls.load(Ordering::SeqCst)), (2, 2));
    Ok(())
}

#[test]
fn cached_jwks_abandons_a_fetch_that_never_returns() -> TestResult {
    let (a, b) = (rsa_a()?, Signer::ec("ec-b")?);
    let (good, late) =
        (json!({"keys":[a.jwk()]}).to_string(), json!({"keys":[b.jwk()]}).to_string());
    let (release, released) = std::sync::mpsc::channel::<()>();
    let released = Mutex::new(released);
    let calls = Arc::new(AtomicU64::new(0));
    let counted = calls.clone();
    let now = Arc::new(AtomicU64::new(NOW_MS));
    let policy = CachedJwksPolicy::default().with_fetch_timeout(Duration::from_secs(60))?;
    let cache = Arc::new(CachedJwks::new(
        Box::new(move || {
            if counted.fetch_add(1, Ordering::SeqCst) == 0 {
                // The first fetch hangs until the test releases it, then answers a stale set.
                let _ = released.lock().map_err(|_| IdentityError::Unavailable)?.recv();
                return Ok(late.clone());
            }
            Ok(good.clone())
        }),
        policy,
        clock(&now),
    ));
    let stuck = {
        let cache = cache.clone();
        std::thread::spawn(move || cache.lookup("rsa-a").map(|key| key.is_some()))
    };
    for _ in 0..500 {
        if calls.load(Ordering::SeqCst) > 0 {
            break;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(cache.fetches(), 1);
    // While the claim is younger than the fetch timeout, nothing else fetches.
    now.fetch_add(59_000, Ordering::SeqCst);
    assert_eq!(cache.lookup("rsa-a").err(), Some(IdentityError::Unavailable));
    assert_eq!(cache.fetches(), 1);
    // Past the timeout the stuck claim no longer blocks refresh.
    now.fetch_add(1_000, Ordering::SeqCst);
    assert!(cache.lookup("rsa-a")?.is_some());
    assert_eq!(cache.fetches(), 2);
    // The abandoned fetch returns late: its set is discarded, and it does not clear a newer claim.
    release.send(())?;
    assert_eq!(stuck.join().map_err(|_| "join")?, Ok(true));
    assert!(cache.lookup("rsa-a")?.is_some());
    assert_eq!(cache.lookup(&b.kid)?, None, "late result discarded; rate limited");
    assert_eq!(cache.fetches(), 2);
    Ok(())
}

#[test]
fn static_accounts_report_classes_and_keep_the_original_check() -> TestResult {
    let token = "a".repeat(64);
    let auth = Authentication::from_json(
        &json!({"format":"breditor/relay-auth","formatVersion":1,"origins":["http://127.0.0.1:1"],
            "accounts":[{"principal":"alice","tokenHash":crate::credentials::hash(&token)?}]})
        .to_string(),
    )?;
    let id = |principal: Option<&str>, bearer: Option<&str>| {
        auth.identify(&Credentials { bearer, claimed_principal: principal })
    };
    let alice = id(Some("alice"), Some(&token))?;
    assert_eq!((alice.subject(), alice.issuer()), ("alice", crate::server::STATIC_ACCOUNT_ISSUER));
    assert_eq!(id(None, Some(&token)).err(), Some(IdentityError::Missing));
    assert_eq!(id(Some("alice"), None).err(), Some(IdentityError::Missing));
    assert_eq!(id(Some("alice"), Some("short")).err(), Some(IdentityError::Malformed));
    assert_eq!(id(Some(""), Some(&token)).err(), Some(IdentityError::Malformed));
    assert_eq!(id(Some("alice"), Some(&"b".repeat(64))).err(), Some(IdentityError::Rejected));
    assert_eq!(id(Some("bob"), Some(&token)).err(), Some(IdentityError::Rejected));
    assert!(auth.authenticate("alice", &token).is_ok());
    assert!(matches!(auth.authenticate("alice", "short"), Err(crate::Error::Permission)));
    let origins = Authentication::origins_only(["http://127.0.0.1:1".to_owned()])?;
    assert!(origins.origin("http://127.0.0.1:1"));
    assert_eq!(
        origins
            .identify(&Credentials { bearer: Some(&token), claimed_principal: Some("alice") })
            .err(),
        Some(IdentityError::Rejected)
    );
    assert!(Authentication::origins_only(Vec::new()).is_err());
    assert!(Authentication::origins_only(["*".to_owned()]).is_err());
    Ok(())
}

struct Failing;
impl RevocationCheck for Failing {
    fn check(&self, _: &AuthenticatedPrincipal) -> std::result::Result<(), IdentityError> {
        Err(IdentityError::Malformed)
    }
}

#[tokio::test]
async fn gate_enforces_claims_reserved_principals_expiry_and_revocation() -> TestResult {
    let rsa = rsa_a()?;
    let now = Arc::new(AtomicU64::new(NOW_MS));
    let adapter: Arc<dyn IdentityAdapter> =
        Arc::new(adapter(Arc::new(StaticJwks::new(set(&[&rsa])?)), &now)?);
    let revocations = Arc::new(RevocationList::new());
    let gate = Arc::new(IdentityGate::new(
        adapter.clone(),
        Some(revocations.clone()),
        clock(&now),
        Some("service:documents".into()),
        false,
        Duration::from_secs(5),
    ));
    let token = rsa.sign(&claims());
    let admit = |claimed: Option<&str>, token: &str| {
        gate.admit(Some(token.to_owned()), claimed.map(str::to_owned))
    };
    let alice = admit(None, &token).await.map_err(|r| format!("{:?}", r.error))?;
    assert!(admit(Some(""), &token).await.is_ok());
    assert!(admit(Some("alice"), &token).await.is_ok());
    assert_eq!(
        admit(Some("bob"), &token).await.err().map(|r| r.error),
        Some(IdentityError::Rejected)
    );
    let mut service = claims();
    service["sub"] = json!("service:documents");
    assert_eq!(
        admit(None, &rsa.sign(&service)).await.err().map(|r| r.error),
        Some(IdentityError::Rejected)
    );
    // Revocation by token, session and subject; only a revoked refusal names the subject.
    revocations.revoke_token_id("token-1");
    let refused = admit(None, &token).await.err().ok_or("revoked")?;
    assert_eq!(
        (refused.error, refused.revoked.as_deref()),
        (IdentityError::Revoked, Some("alice"))
    );
    assert_eq!(gate.recheck(&alice).await, Err(IdentityError::Revoked));
    let mut other = claims();
    other["jti"] = json!("token-2");
    assert!(admit(None, &rsa.sign(&other)).await.is_ok());
    revocations.revoke_session("session-1");
    assert_eq!(
        admit(None, &rsa.sign(&other)).await.err().map(|r| r.error),
        Some(IdentityError::Revoked)
    );
    other["sid"] = json!("session-2");
    assert!(admit(None, &rsa.sign(&other)).await.is_ok());
    revocations.revoke_subject("alice");
    assert_eq!(
        admit(None, &rsa.sign(&other)).await.err().map(|r| r.error),
        Some(IdentityError::Revoked)
    );
    revocations.reinstate_subject("alice");
    let session = admit(None, &rsa.sign(&other)).await.map_err(|r| format!("{:?}", r.error))?;
    // Live sessions end when the token (plus skew) expires.
    assert_eq!(gate.recheck(&session).await, Ok(()));
    now.store((NOW + 360) * 1000, Ordering::SeqCst);
    assert_eq!(gate.recheck(&session).await, Err(IdentityError::Expired));
    // A misbehaving revocation check fails closed as unavailable.
    let failing = IdentityGate::new(
        adapter,
        Some(Arc::new(Failing)),
        clock(&now),
        None,
        false,
        Duration::from_secs(5),
    );
    now.store(NOW_MS, Ordering::SeqCst);
    assert_eq!(
        Arc::new(failing).admit(Some(token), None).await.err().map(|r| r.error),
        Some(IdentityError::Unavailable)
    );
    // Status mapping never distinguishes caller-side classes.
    for error in [
        IdentityError::Missing,
        IdentityError::Expired,
        IdentityError::Revoked,
        IdentityError::BadSignature,
    ] {
        assert_eq!((error.http_status(), error.code()), (401, "unauthenticated"));
    }
    assert_eq!(
        (IdentityError::Unavailable.http_status(), IdentityError::Unavailable.code()),
        (503, "identity_unavailable")
    );
    Ok(())
}

#[test]
fn configuration_files_are_strict_and_bounded() -> TestResult {
    let base = json!({"format":"breditor/relay-oidc","formatVersion":1,"issuer":ISSUER,"audience":AUDIENCE});
    OidcJwtConfiguration::from_json(&base.to_string())?;
    let mut full = base.clone();
    full["subjectClaim"] = json!("email");
    full["displayNameClaim"] = json!("name");
    full["algorithms"] = json!(["ES256"]);
    full["clockSkewSeconds"] = json!(300);
    OidcJwtConfiguration::from_json(&full.to_string())?;
    for (key, value) in [
        ("formatVersion", json!(2)),
        ("extra", json!(1)),
        ("algorithms", json!(["HS256"])),
        ("algorithms", json!(["none"])),
        ("algorithms", json!([])),
        ("clockSkewSeconds", json!(301)),
        ("issuer", json!("")),
        ("subjectClaim", json!("")),
    ] {
        let mut c = base.clone();
        c[key] = value;
        assert!(OidcJwtConfiguration::from_json(&c.to_string()).is_err(), "{key}");
    }
    Ok(())
}
