//! Host-supplied JSON Web Key Sets: strict parsing, a static set the host replaces to rotate, and a
//! cache over a host fetch function with a bounded refresh rate. The relay itself never opens a
//! network connection for keys.
use super::{IdentityClock, IdentityError, JwsAlgorithm};
use crate::{Error, Result};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::Deserialize;
use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex, RwLock},
    time::Duration,
};

const MAX_JWKS_BYTES: usize = 256 * 1024;
const MAX_KEYS: usize = 64;
const MAX_KID_BYTES: usize = 256;

#[derive(Deserialize)]
struct RawSet {
    keys: Vec<RawKey>,
}
#[derive(Deserialize)]
struct RawKey {
    kty: String,
    kid: Option<String>,
    #[serde(rename = "use")]
    usage: Option<String>,
    alg: Option<String>,
    key_ops: Option<Vec<String>>,
    crv: Option<String>,
    n: Option<String>,
    e: Option<String>,
    x: Option<String>,
    y: Option<String>,
    // Any private or symmetric member means the host published secret key material.
    d: Option<serde_json::Value>,
    k: Option<serde_json::Value>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum Material {
    Rsa { n: Vec<u8>, e: Vec<u8> },
    P256 { point: Vec<u8> },
}

/// One public verification key from a JWKS.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct JsonWebKey {
    algorithm: JwsAlgorithm,
    material: Material,
}
impl JsonWebKey {
    /// The only JWS algorithm this key verifies (from `kty`/`crv`, and `alg` when present).
    #[must_use]
    pub fn algorithm(&self) -> JwsAlgorithm {
        self.algorithm
    }
    /// Verify `signature` over `message` with this key.
    pub(super) fn verify(&self, message: &[u8], signature: &[u8]) -> bool {
        use ring::signature;
        match &self.material {
            Material::Rsa { n, e } => signature::RsaPublicKeyComponents { n, e }
                .verify(&signature::RSA_PKCS1_2048_8192_SHA256, message, signature)
                .is_ok(),
            Material::P256 { point } => {
                signature::UnparsedPublicKey::new(&signature::ECDSA_P256_SHA256_FIXED, point)
                    .verify(message, signature)
                    .is_ok()
            }
        }
    }
}

fn decode(value: Option<&String>) -> Result<Vec<u8>> {
    let value = value.ok_or(Error::Contract("JWK member missing"))?;
    URL_SAFE_NO_PAD.decode(value).map_err(|_| Error::Contract("JWK member encoding"))
}
fn trimmed(bytes: &[u8]) -> Vec<u8> {
    let start = bytes.iter().position(|b| *b != 0).unwrap_or(bytes.len());
    bytes[start..].to_vec()
}
/// `Ok(None)`: a well-formed key this relay never uses (other key types, encryption keys).
fn key(raw: &RawKey) -> Result<Option<JsonWebKey>> {
    if raw.d.is_some() || raw.k.is_some() {
        return Err(Error::Contract("JWKS must hold public keys only"));
    }
    if raw.usage.as_deref().is_some_and(|u| u != "sig")
        || raw.key_ops.as_ref().is_some_and(|ops| !ops.iter().any(|op| op == "verify"))
    {
        return Ok(None);
    }
    let declared = match raw.alg.as_deref() {
        None => None,
        Some("RS256") => Some(JwsAlgorithm::Rs256),
        Some("ES256") => Some(JwsAlgorithm::Es256),
        Some(_) => return Ok(None),
    };
    let (algorithm, material) = match (raw.kty.as_str(), raw.crv.as_deref()) {
        ("RSA", None) => {
            let (n, e) = (trimmed(&decode(raw.n.as_ref())?), trimmed(&decode(raw.e.as_ref())?));
            // 2048–8192-bit moduli only (the verifier enforces the same range).
            if !(256..=1024).contains(&n.len()) || e.is_empty() || e.len() > 4 {
                return Err(Error::Contract("RSA JWK size"));
            }
            (JwsAlgorithm::Rs256, Material::Rsa { n, e })
        }
        ("EC", Some("P-256")) => {
            let (x, y) = (decode(raw.x.as_ref())?, decode(raw.y.as_ref())?);
            if x.len() != 32 || y.len() != 32 {
                return Err(Error::Contract("P-256 JWK coordinates"));
            }
            let mut point = vec![4];
            point.extend_from_slice(&x);
            point.extend_from_slice(&y);
            (JwsAlgorithm::Es256, Material::P256 { point })
        }
        _ => return Ok(None),
    };
    if declared.is_some_and(|declared| declared != algorithm) {
        return Err(Error::Contract("JWK alg does not match its key type"));
    }
    Ok(Some(JsonWebKey { algorithm, material }))
}

/// A parsed public JWKS, indexed by `kid`. Only RSA (2048–8192 bit, RS256) and EC P-256 (ES256)
/// signature keys are retained; other key types and `use: enc` keys are ignored. Every key must
/// carry a unique `kid`. A set containing private (`d`) or symmetric (`k`) members is refused, so
/// a secret can never be configured as a verification key.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct JsonWebKeySet {
    keys: BTreeMap<String, JsonWebKey>,
}
impl JsonWebKeySet {
    /// Parse a `{ "keys": [...] }` document (at most 256 KiB and 64 keys).
    /// # Errors
    /// Rejects oversize or malformed JSON, missing/duplicate/over-long `kid`, bad key encodings
    /// or sizes, `alg` contradicting the key type, and any private or symmetric key material.
    pub fn from_json(input: &str) -> Result<Self> {
        if input.len() > MAX_JWKS_BYTES {
            return Err(Error::Contract("JWKS budget"));
        }
        let raw: RawSet = serde_json::from_str(input)?;
        if raw.keys.len() > MAX_KEYS {
            return Err(Error::Contract("JWKS budget"));
        }
        let mut keys = BTreeMap::new();
        for entry in &raw.keys {
            let kid = entry.kid.clone().ok_or(Error::Contract("JWK kid required"))?;
            if kid.is_empty() || kid.len() > MAX_KID_BYTES || keys.contains_key(&kid) {
                return Err(Error::Contract("JWK kid"));
            }
            if let Some(key) = key(entry)? {
                keys.insert(kid, key);
            }
        }
        Ok(Self { keys })
    }
    /// The key for `kid`, if present.
    #[must_use]
    pub fn key(&self, kid: &str) -> Option<&JsonWebKey> {
        self.keys.get(kid)
    }
    /// Key IDs in this set, in order.
    #[must_use]
    pub fn key_ids(&self) -> Vec<String> {
        self.keys.keys().cloned().collect()
    }
}

/// Where an [`super::OidcJwtAdapter`] finds verification keys.
pub trait JwksProvider: Send + Sync {
    /// The current key for `kid`. `Ok(None)` means the key is not (or no longer) trusted.
    /// # Errors
    /// [`IdentityError::Unavailable`] when no trustworthy key set is available.
    fn lookup(&self, kid: &str) -> std::result::Result<Option<JsonWebKey>, IdentityError>;
}

/// A fixed key set (for example read from a JWKS file at start-up). Rotate by calling
/// [`StaticJwks::replace`] with the new set: removed `kid`s stop verifying immediately.
pub struct StaticJwks {
    set: RwLock<Arc<JsonWebKeySet>>,
}
impl StaticJwks {
    /// Serve `set`.
    #[must_use]
    pub fn new(set: JsonWebKeySet) -> Self {
        Self { set: RwLock::new(Arc::new(set)) }
    }
    /// Parse and serve a JWKS document.
    /// # Errors
    /// As [`JsonWebKeySet::from_json`].
    pub fn from_json(input: &str) -> Result<Self> {
        JsonWebKeySet::from_json(input).map(Self::new)
    }
    /// Atomically replace the served set.
    pub fn replace(&self, set: JsonWebKeySet) {
        *self.set.write().unwrap_or_else(std::sync::PoisonError::into_inner) = Arc::new(set);
    }
}
impl JwksProvider for StaticJwks {
    fn lookup(&self, kid: &str) -> std::result::Result<Option<JsonWebKey>, IdentityError> {
        let set = self.set.read().unwrap_or_else(std::sync::PoisonError::into_inner).clone();
        Ok(set.key(kid).cloned())
    }
}

/// Host-owned retrieval of the current JWKS document (for example an HTTPS GET of the issuer's
/// `jwks_uri` through the host's own client). The relay never performs this I/O itself.
pub trait JwksSource: Send + Sync {
    /// Fetch the current JWKS JSON text.
    /// # Errors
    /// [`IdentityError::Unavailable`] when the source cannot be reached.
    fn fetch(&self) -> std::result::Result<String, IdentityError>;
}
impl<F> JwksSource for F
where
    F: Fn() -> std::result::Result<String, IdentityError> + Send + Sync,
{
    fn fetch(&self) -> std::result::Result<String, IdentityError> {
        self()
    }
}

/// Refresh bounds for [`CachedJwks`].
#[derive(Clone, Copy, Debug)]
pub struct CachedJwksPolicy {
    max_age: Duration,
    min_refresh_interval: Duration,
    stale_grace: Duration,
    fetch_timeout: Duration,
}
const DEFAULT_FETCH_TIMEOUT: Duration = Duration::from_secs(60);
impl Default for CachedJwksPolicy {
    /// 10 minutes cache age, at most one refresh per 30 s, 1 hour stale grace, 60 s fetch timeout.
    fn default() -> Self {
        Self {
            max_age: Duration::from_secs(600),
            min_refresh_interval: Duration::from_secs(30),
            stale_grace: Duration::from_secs(3600),
            fetch_timeout: DEFAULT_FETCH_TIMEOUT,
        }
    }
}
impl CachedJwksPolicy {
    /// `max_age` (1 s–24 h): a set older than this is refreshed before use.
    /// `min_refresh_interval` (1 s–1 h, at most `max_age`): fetches are at least this far apart, so
    /// tokens naming unknown `kid`s cannot drive unbounded fetches.
    /// `stale_grace` (0–24 h): while the source fails, a set up to `max_age + stale_grace` old is
    /// still served; beyond that lookups are [`IdentityError::Unavailable`].
    /// # Errors
    /// Rejects values out of range.
    pub fn new(
        max_age: Duration,
        min_refresh_interval: Duration,
        stale_grace: Duration,
    ) -> Result<Self> {
        let day = Duration::from_hours(24);
        if !(Duration::from_secs(1)..=day).contains(&max_age)
            || !(Duration::from_secs(1)..=Duration::from_secs(3600)).contains(&min_refresh_interval)
            || min_refresh_interval > max_age
            || stale_grace > day
        {
            return Err(Error::Contract("JWKS cache policy out of range"));
        }
        Ok(Self {
            max_age,
            min_refresh_interval,
            stale_grace,
            fetch_timeout: DEFAULT_FETCH_TIMEOUT,
        })
    }
    /// `fetch_timeout` (1 s–1 h, default 60 s): a fetch still pending after this long (by the
    /// injected clock) no longer holds the single refresh slot, so a source call that never
    /// returns cannot block refreshes forever. The abandoned call keeps its blocking thread until
    /// it returns, and its late result is discarded; bound the fetch with the host's own HTTP
    /// timeout as well.
    /// # Errors
    /// Rejects values out of range.
    pub fn with_fetch_timeout(mut self, fetch_timeout: Duration) -> Result<Self> {
        if !(Duration::from_secs(1)..=Duration::from_secs(3600)).contains(&fetch_timeout) {
            return Err(Error::Contract("JWKS cache policy out of range"));
        }
        self.fetch_timeout = fetch_timeout;
        Ok(self)
    }
}

struct CacheState {
    set: Option<(Arc<JsonWebKeySet>, u64)>,
    last_attempt: Option<u64>,
    fetches: u64,
    /// The pending fetch's claim: its generation and when it was claimed.
    refreshing: Option<(u64, u64)>,
    generation: u64,
}
/// A JWKS cache over a host [`JwksSource`]. A set older than `max_age` is refreshed before use;
/// an unknown `kid` triggers a refresh only if the previous attempt was at least
/// `min_refresh_interval` ago, so new keys are picked up promptly after rotation and removed keys
/// stop verifying after the next refresh. Time comes from the injected clock.
///
/// At most one fetch is in flight (one pending longer than the policy's fetch timeout is
/// abandoned: the next due lookup claims a fresh one and the late result is discarded), and it runs without holding the cache lock: while it is
/// pending, other lookups answer from the cached set (still within `max_age + stale_grace`), or
/// fail fast with [`IdentityError::Unavailable`] when there is none, so a slow or hung source never
/// queues every authentication behind it. An unknown `kid` seen while a fetch is pending is also
/// `Unavailable` (retryable), since that fetch may bring it.
pub struct CachedJwks {
    source: Box<dyn JwksSource>,
    policy: CachedJwksPolicy,
    clock: IdentityClock,
    state: Mutex<CacheState>,
}
fn millis(duration: Duration) -> u64 {
    u64::try_from(duration.as_millis()).unwrap_or(u64::MAX)
}
/// Clears the in-flight claim even if the source panics, so a later lookup can refresh again. A
/// claim that was abandoned as stuck (and replaced) leaves its successor alone.
struct RefreshClaim<'a> {
    state: &'a Mutex<CacheState>,
    generation: u64,
}
impl Drop for RefreshClaim<'_> {
    fn drop(&mut self) {
        let mut state = match self.state.lock() {
            Ok(state) => state,
            Err(poisoned) => poisoned.into_inner(),
        };
        if state.refreshing.is_some_and(|(generation, _)| generation == self.generation) {
            state.refreshing = None;
        }
    }
}
impl CachedJwks {
    /// A cache that fetches lazily on first use.
    #[must_use]
    pub fn new(
        source: Box<dyn JwksSource>,
        policy: CachedJwksPolicy,
        clock: IdentityClock,
    ) -> Self {
        Self {
            source,
            policy,
            clock,
            state: Mutex::new(CacheState {
                set: None,
                last_attempt: None,
                fetches: 0,
                refreshing: None,
                generation: 0,
            }),
        }
    }
    /// How many times the source has been fetched (for host metrics and tests).
    #[must_use]
    pub fn fetches(&self) -> u64 {
        self.state.lock().map_or(0, |state| state.fetches)
    }
    /// Whether a fetch is in flight at `now` (a claim older than the fetch timeout is not).
    fn pending(&self, state: &CacheState, now: u64) -> bool {
        state
            .refreshing
            .is_some_and(|(_, at)| now.saturating_sub(at) < millis(self.policy.fetch_timeout))
    }
    /// Claims the single refresh slot when it is free (or its holder is stuck) and the rate limit
    /// allows, returning the claim's generation. The caller then fetches with the lock released.
    fn claim(&self, state: &mut CacheState, now: u64) -> Option<u64> {
        let due = state
            .last_attempt
            .is_none_or(|at| now.saturating_sub(at) >= millis(self.policy.min_refresh_interval));
        if self.pending(state, now) || !due {
            return None;
        }
        state.generation = state.generation.wrapping_add(1);
        state.refreshing = Some((state.generation, now));
        state.last_attempt = Some(now);
        state.fetches = state.fetches.saturating_add(1);
        Some(state.generation)
    }
    /// Fetches with no lock held, then installs the set unless the claim was abandoned meanwhile.
    fn refresh(&self, generation: u64, now: u64) -> std::result::Result<(), IdentityError> {
        let claim = RefreshClaim { state: &self.state, generation };
        let fetched = self.source.fetch().and_then(|text| {
            JsonWebKeySet::from_json(&text).map_err(|_| IdentityError::Unavailable)
        });
        let mut state = self.state.lock().map_err(|_| IdentityError::Unavailable)?;
        let current = state.refreshing.is_some_and(|(held, _)| held == generation);
        if let Ok(set) = fetched
            && current
        {
            state.set = Some((Arc::new(set), now));
        }
        drop(state);
        drop(claim);
        Ok(())
    }
    /// The current set if it is still usable at `now`.
    fn usable(&self, now: u64) -> std::result::Result<Option<Arc<JsonWebKeySet>>, IdentityError> {
        let state = self.state.lock().map_err(|_| IdentityError::Unavailable)?;
        let limit = millis(self.policy.max_age).saturating_add(millis(self.policy.stale_grace));
        Ok(state
            .set
            .as_ref()
            .filter(|(_, at)| now.saturating_sub(*at) < limit)
            .map(|(set, _)| set.clone()))
    }
}
impl JwksProvider for CachedJwks {
    fn lookup(&self, kid: &str) -> std::result::Result<Option<JsonWebKey>, IdentityError> {
        let now = (self.clock)();
        let expired = {
            let mut state = self.state.lock().map_err(|_| IdentityError::Unavailable)?;
            let expired = state
                .set
                .as_ref()
                .is_none_or(|(_, at)| now.saturating_sub(*at) >= millis(self.policy.max_age));
            if expired { self.claim(&mut state, now) } else { None }
        };
        if let Some(generation) = expired {
            self.refresh(generation, now)?;
        }
        let set = self.usable(now)?.ok_or(IdentityError::Unavailable)?;
        if let Some(key) = set.key(kid) {
            return Ok(Some(key.clone()));
        }
        let claimed = {
            let mut state = self.state.lock().map_err(|_| IdentityError::Unavailable)?;
            // A refresh may have finished since `usable` read the set: look again under the lock,
            // or a just-rotated kid would be refused by the rate limit below.
            let limit = millis(self.policy.max_age).saturating_add(millis(self.policy.stale_grace));
            if let Some((set, at)) = &state.set
                && now.saturating_sub(*at) < limit
                && let Some(key) = set.key(kid)
            {
                return Ok(Some(key.clone()));
            }
            if self.pending(&state, now) {
                // The fetch in flight may bring this kid (a rotation): retryable, not a bad token.
                return Err(IdentityError::Unavailable);
            }
            self.claim(&mut state, now)
        };
        let Some(generation) = claimed else {
            return Ok(None);
        };
        self.refresh(generation, now)?;
        Ok(self.usable(now)?.and_then(|set| set.key(kid).cloned()))
    }
}
