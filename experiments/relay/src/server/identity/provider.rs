//! External identity-provider wiring over [`HttpsClient`]: OIDC discovery, an HTTPS [`JwksSource`]
//! and an RFC 7662 token-introspection [`IdentityAdapter`].
//!
//! Discovery (OIDC Discovery 1.0 §4) fetches `{issuer}/.well-known/openid-configuration`
//! once and requires its `issuer` to equal the configured issuer byte for byte (§4.3), so a
//! metadata document cannot substitute another issuer's keys. `jwks_uri` and
//! `introspection_endpoint` must themselves be plain `https` URLs.
use super::{
    AuthenticatedPrincipal, Credentials, IdentityAdapter, IdentityClock, IdentityError, JwksSource,
    MAX_CREDENTIAL_BYTES,
    https::{HttpsClient, HttpsError, HttpsRequest, HttpsUrl},
    valid_handle,
};
use crate::{Error, Result};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, VecDeque},
    sync::{Arc, Mutex, PoisonError},
    time::Duration,
};

/// The parts of an OIDC provider metadata document the relay uses.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OidcProviderMetadata {
    /// The verified issuer (equal to the configured one).
    pub issuer: String,
    /// The provider's key set URL.
    pub jwks_uri: HttpsUrl,
    /// RFC 8414/7662 introspection endpoint, when advertised.
    pub introspection_endpoint: Option<HttpsUrl>,
}

/// The discovery document URL for an issuer (`https` only; one trailing `/` is dropped).
/// # Errors
/// Rejects issuers that are not plain `https` URLs or carry a query.
pub fn discovery_url(issuer: &str) -> Result<HttpsUrl> {
    if issuer.contains('?') {
        return Err(Error::Contract("OIDC issuer must not carry a query"));
    }
    let base = issuer.strip_suffix('/').unwrap_or(issuer);
    HttpsUrl::parse(&format!("{base}/.well-known/openid-configuration"))
        .map_err(|_| Error::Contract("OIDC issuer must be a plain https URL"))
}

/// Fetch and verify an issuer's metadata.
/// # Errors
/// [`HttpsError`] for transport failures; [`HttpsError::Response`] when the document is not a
/// JSON object, names another issuer, or lacks an `https` `jwks_uri`.
pub fn discover(
    client: &HttpsClient,
    issuer: &str,
) -> std::result::Result<OidcProviderMetadata, HttpsError> {
    let url = discovery_url(issuer).map_err(|_| HttpsError::Url)?;
    let body = client.send(&url, HttpsRequest::Get)?;
    let Ok(Value::Object(document)) = serde_json::from_slice::<Value>(&body) else {
        return Err(HttpsError::Response("discovery document is not a JSON object"));
    };
    if document.get("issuer").and_then(Value::as_str) != Some(issuer) {
        return Err(HttpsError::Response("discovery issuer differs from the configured issuer"));
    }
    let url = |name: &str| -> std::result::Result<Option<HttpsUrl>, HttpsError> {
        match document.get(name) {
            None => Ok(None),
            Some(Value::String(text)) => HttpsUrl::parse(text).map(Some),
            Some(_) => Err(HttpsError::Url),
        }
    };
    Ok(OidcProviderMetadata {
        issuer: issuer.to_owned(),
        jwks_uri: url("jwks_uri")?.ok_or(HttpsError::Response("discovery has no jwks_uri"))?,
        introspection_endpoint: url("introspection_endpoint")?,
    })
}

/// A [`JwksSource`] that GETs one `https` URL. Every failure is [`IdentityError::Unavailable`];
/// [`super::CachedJwks`] then serves its last good set within the stale grace and bounds how
/// often this runs.
pub struct HttpsJwksSource {
    client: HttpsClient,
    url: HttpsUrl,
}
impl HttpsJwksSource {
    /// Fetch keys from `url` through `client`.
    #[must_use]
    pub fn new(client: HttpsClient, url: HttpsUrl) -> Self {
        Self { client, url }
    }
}
impl JwksSource for HttpsJwksSource {
    fn fetch(&self) -> std::result::Result<String, IdentityError> {
        let body = self
            .client
            .send(&self.url, HttpsRequest::Get)
            .map_err(|_| IdentityError::Unavailable)?;
        String::from_utf8(body).map_err(|_| IdentityError::Unavailable)
    }
}

/// Strict `breditor/relay-introspection` V1 settings for [`TokenIntrospectionAdapter`].
#[derive(Clone, Debug)]
pub struct IntrospectionConfiguration {
    issuer: String,
    audience: Option<String>,
    client_id: String,
    subject_claim: String,
    cache_ttl: Duration,
    clock_skew: Duration,
    concurrency: usize,
}
const MAX_CACHE_ENTRIES: usize = 4096;
const NEGATIVE_TTL: Duration = Duration::from_secs(30);
const MAX_INTROSPECTION_BYTES: usize = 64 * 1024;
impl IntrospectionConfiguration {
    /// Accept active tokens the endpoint reports for `issuer` (exact match when the response
    /// carries `iss`), authenticating to it as `client_id`. Defaults: subject claim `sub`, no
    /// audience requirement, 60 s cache, 60 s skew, 8 concurrent introspections.
    /// # Errors
    /// Rejects empty or oversized values.
    pub fn new(issuer: impl Into<String>, client_id: impl Into<String>) -> Result<Self> {
        let (issuer, client_id) = (issuer.into(), client_id.into());
        if issuer.is_empty()
            || issuer.len() > 1024
            || client_id.is_empty()
            || client_id.len() > 1024
        {
            return Err(Error::Contract("introspection issuer and client ID are required"));
        }
        Ok(Self {
            issuer,
            audience: None,
            client_id,
            subject_claim: "sub".into(),
            cache_ttl: Duration::from_secs(60),
            clock_skew: Duration::from_secs(60),
            concurrency: 8,
        })
    }
    /// The trusted issuer.
    #[must_use]
    pub fn issuer(&self) -> &str {
        &self.issuer
    }
    /// The client ID presented to the introspection endpoint.
    #[must_use]
    pub fn client_id(&self) -> &str {
        &self.client_id
    }
    /// Require `aud` to equal or contain `audience`.
    /// # Errors
    /// Rejects an empty or oversized audience.
    pub fn with_audience(mut self, audience: impl Into<String>) -> Result<Self> {
        let audience = audience.into();
        if audience.is_empty() || audience.len() > 1024 {
            return Err(Error::Contract("introspection audience must be 1-1024 bytes"));
        }
        self.audience = Some(audience);
        Ok(self)
    }
    /// Read the subject from another string claim (for example `username`).
    /// # Errors
    /// Rejects an empty or oversized claim name.
    pub fn with_subject_claim(mut self, claim: impl Into<String>) -> Result<Self> {
        let claim = claim.into();
        if claim.is_empty() || claim.len() > 128 {
            return Err(Error::Contract("subject claim must be 1-128 bytes"));
        }
        self.subject_claim = claim;
        Ok(self)
    }
    /// Cache an active result for at most `ttl` (0–300 s; 0 disables positive caching) and never
    /// past the token's `exp`. Provider-side revocation takes effect after at most this long.
    /// # Errors
    /// Rejects values over 300 s.
    pub fn with_cache_ttl(mut self, ttl: Duration) -> Result<Self> {
        if ttl > Duration::from_secs(300) {
            return Err(Error::Contract("introspection cache TTL must be 0-300 seconds"));
        }
        self.cache_ttl = ttl;
        Ok(self)
    }
    /// Allowed clock skew for `exp`, `nbf` and `iat` (0–300 s).
    /// # Errors
    /// Rejects values over 300 s.
    pub fn with_clock_skew(mut self, skew: Duration) -> Result<Self> {
        if skew > Duration::from_secs(300) {
            return Err(Error::Contract("clock skew must be 0-300 seconds"));
        }
        self.clock_skew = skew;
        Ok(self)
    }
    /// At most `limit` (1–64) introspection requests in flight; more concurrent cache misses are
    /// [`IdentityError::Unavailable`] instead of queueing on the provider.
    /// # Errors
    /// Rejects values outside 1–64.
    pub fn with_concurrency(mut self, limit: usize) -> Result<Self> {
        if !(1..=64).contains(&limit) {
            return Err(Error::Contract("introspection concurrency must be 1-64"));
        }
        self.concurrency = limit;
        Ok(self)
    }
}

/// How the adapter reaches the provider's introspection endpoint. Tests and hosts with their own
/// HTTP stack can supply a closure: `(token) -> response JSON`.
pub trait IntrospectionTransport: Send + Sync {
    /// POST `token` to the endpoint with the client's credentials and return the response body.
    /// # Errors
    /// [`IdentityError::Unavailable`] when the endpoint cannot be reached or refuses the client.
    fn introspect(&self, token: &str) -> std::result::Result<Vec<u8>, IdentityError>;
}
impl<F> IntrospectionTransport for F
where
    F: Fn(&str) -> std::result::Result<Vec<u8>, IdentityError> + Send + Sync,
{
    fn introspect(&self, token: &str) -> std::result::Result<Vec<u8>, IdentityError> {
        self(token)
    }
}

/// RFC 7662 over [`HttpsClient`], authenticating with HTTP Basic client credentials.
pub struct HttpsIntrospection {
    client: HttpsClient,
    endpoint: HttpsUrl,
    client_id: String,
    client_secret: String,
}
impl HttpsIntrospection {
    /// POST tokens to `endpoint` as `client_id` / `client_secret`.
    #[must_use]
    pub fn new(
        client: HttpsClient,
        endpoint: HttpsUrl,
        client_id: String,
        client_secret: String,
    ) -> Self {
        Self { client, endpoint, client_id, client_secret }
    }
}
impl std::fmt::Debug for HttpsIntrospection {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("HttpsIntrospection")
            .field("endpoint", &self.endpoint.as_str())
            .field("client_id", &self.client_id)
            .finish_non_exhaustive()
    }
}
impl IntrospectionTransport for HttpsIntrospection {
    fn introspect(&self, token: &str) -> std::result::Result<Vec<u8>, IdentityError> {
        let fields = [("token", token), ("token_type_hint", "access_token")];
        self.client
            .send(
                &self.endpoint,
                HttpsRequest::Form {
                    fields: &fields,
                    basic: Some((&self.client_id, &self.client_secret)),
                },
            )
            .map_err(|_| IdentityError::Unavailable)
    }
}

#[derive(Clone)]
enum Cached {
    Active(AuthenticatedPrincipal),
    Refused(IdentityError),
}
#[derive(Default)]
struct Cache {
    entries: BTreeMap<[u8; 32], (u64, Cached)>,
    order: VecDeque<[u8; 32]>,
}
impl Cache {
    fn get(&mut self, key: &[u8; 32], now_ms: u64) -> Option<Cached> {
        match self.entries.get(key) {
            Some((until, value)) if now_ms < *until => Some(value.clone()),
            Some(_) => {
                self.entries.remove(key);
                None
            }
            None => None,
        }
    }
    fn put(&mut self, key: [u8; 32], until_ms: u64, value: Cached) {
        if self.entries.insert(key, (until_ms, value)).is_none() {
            self.order.push_back(key);
        }
        while self.entries.len() > MAX_CACHE_ENTRIES || self.order.len() > 2 * MAX_CACHE_ENTRIES {
            let Some(oldest) = self.order.pop_front() else { break };
            if self.order.iter().all(|key| *key != oldest) {
                self.entries.remove(&oldest);
            }
        }
    }
}

/// RFC 7662 opaque-token adapter. The token is sent only to the configured endpoint, only as a
/// form field over verified HTTPS, and is cached only by its SHA-256 digest.
///
/// A response is admitted when it is a JSON object (≤ 64 KiB) with `active: true`, a numeric
/// `exp` (required here so live sockets can close at expiry), `nbf`/`iat` not in the future
/// beyond the skew, `iss` equal to the configured issuer when present, `aud` equal to or
/// containing the configured audience when one is configured, and a valid principal in the
/// subject claim. `jti` and `sid`, when present, must be revocation handles. `active: false` is
/// [`IdentityError::Rejected`]; any transport or framing failure is
/// [`IdentityError::Unavailable`].
///
/// Active results are cached until the earlier of the cache TTL and `exp`; refusals (not
/// unavailability) for 30 s, so a flood of one bad token cannot drive provider requests. At most
/// 4,096 digests are cached and at most the configured number of introspections run at once.
pub struct TokenIntrospectionAdapter {
    config: IntrospectionConfiguration,
    transport: Arc<dyn IntrospectionTransport>,
    clock: IdentityClock,
    cache: Mutex<Cache>,
    in_flight: Mutex<usize>,
}
struct Slot<'a>(&'a Mutex<usize>);
impl Drop for Slot<'_> {
    fn drop(&mut self) {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) -= 1;
    }
}
fn seconds(value: &Value) -> Option<u64> {
    value.as_u64().or_else(|| {
        value.as_f64().filter(|v| v.is_finite() && *v >= 0.0 && *v < 1.0e15).map(|v| {
            // Bounded above, non-negative: the cast is exact after `floor`.
            #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
            let whole = v.floor() as u64;
            whole
        })
    })
}
fn handle(
    claims: &Map<String, Value>,
    name: &str,
) -> std::result::Result<Option<String>, IdentityError> {
    match claims.get(name) {
        None => Ok(None),
        Some(Value::String(value)) if valid_handle(value) => Ok(Some(value.clone())),
        Some(_) => Err(IdentityError::Malformed),
    }
}
impl TokenIntrospectionAdapter {
    /// Introspect through `transport`, at times from `clock` (Unix ms).
    #[must_use]
    pub fn new(
        config: IntrospectionConfiguration,
        transport: Arc<dyn IntrospectionTransport>,
        clock: IdentityClock,
    ) -> Self {
        Self { config, transport, clock, cache: Mutex::default(), in_flight: Mutex::new(0) }
    }
    fn acquire(&self) -> Option<Slot<'_>> {
        let mut in_flight = self.in_flight.lock().unwrap_or_else(PoisonError::into_inner);
        if *in_flight >= self.config.concurrency {
            return None;
        }
        *in_flight += 1;
        Some(Slot(&self.in_flight))
    }
    fn decide(
        &self,
        body: &[u8],
        now_ms: u64,
    ) -> std::result::Result<AuthenticatedPrincipal, IdentityError> {
        if body.len() > MAX_INTROSPECTION_BYTES {
            return Err(IdentityError::Unavailable);
        }
        let Ok(Value::Object(claims)) = serde_json::from_slice::<Value>(body) else {
            return Err(IdentityError::Unavailable);
        };
        match claims.get("active") {
            Some(Value::Bool(true)) => {}
            Some(Value::Bool(false)) => return Err(IdentityError::Rejected),
            _ => return Err(IdentityError::Unavailable),
        }
        if let Some(issuer) = claims.get("iss")
            && issuer.as_str() != Some(self.config.issuer.as_str())
        {
            return Err(IdentityError::WrongIssuer);
        }
        if let Some(audience) = &self.config.audience {
            let ok = match claims.get("aud") {
                Some(Value::String(aud)) => aud == audience,
                Some(Value::Array(auds)) => {
                    auds.len() <= 16 && auds.iter().any(|aud| aud.as_str() == Some(audience))
                }
                _ => false,
            };
            if !ok {
                return Err(IdentityError::WrongAudience);
            }
        }
        let now = now_ms / 1000;
        let skew = self.config.clock_skew.as_secs();
        let exp = claims.get("exp").and_then(seconds).ok_or(IdentityError::Malformed)?;
        if now >= exp.saturating_add(skew) {
            return Err(IdentityError::Expired);
        }
        for name in ["nbf", "iat"] {
            if let Some(value) = claims.get(name) {
                let at = seconds(value).ok_or(IdentityError::Malformed)?;
                if at > now.saturating_add(skew) {
                    return Err(IdentityError::NotYetValid);
                }
            }
        }
        let subject = claims
            .get(&self.config.subject_claim)
            .and_then(Value::as_str)
            .ok_or(IdentityError::Malformed)?;
        let (token_id, session_id) = (handle(&claims, "jti")?, handle(&claims, "sid")?);
        Ok(AuthenticatedPrincipal::new(subject, self.config.issuer.clone())?
            .with_token_id(token_id)
            .with_session_id(session_id)
            .with_expiry_ms(Some(exp.saturating_add(skew).saturating_mul(1000))))
    }
}
impl IdentityAdapter for TokenIntrospectionAdapter {
    fn identify(
        &self,
        credentials: &Credentials<'_>,
    ) -> std::result::Result<AuthenticatedPrincipal, IdentityError> {
        let token = credentials.bearer.ok_or(IdentityError::Missing)?;
        if token.is_empty()
            || token.len() > MAX_CREDENTIAL_BYTES
            || !token.bytes().all(|b| b.is_ascii_graphic())
        {
            return Err(IdentityError::Malformed);
        }
        let key: [u8; 32] = Sha256::digest(token.as_bytes()).into();
        let now = (self.clock)();
        let cached = self.cache.lock().unwrap_or_else(PoisonError::into_inner).get(&key, now);
        match cached {
            Some(Cached::Active(principal)) => {
                // The cache never outlives `exp`, but the clock may have moved since insertion.
                if principal.expires_at_ms().is_some_and(|at| now >= at) {
                    return Err(IdentityError::Expired);
                }
                return Ok(principal);
            }
            Some(Cached::Refused(error)) => return Err(error),
            None => {}
        }
        let slot = self.acquire().ok_or(IdentityError::Unavailable)?;
        let body = self.transport.introspect(token);
        drop(slot);
        let decided = self.decide(&body?, now);
        let mut cache = self.cache.lock().unwrap_or_else(PoisonError::into_inner);
        match &decided {
            Ok(principal) => {
                let ttl = u64::try_from(self.config.cache_ttl.as_millis()).unwrap_or(u64::MAX);
                let until = now.saturating_add(ttl).min(principal.expires_at_ms().unwrap_or(now));
                if until > now {
                    cache.put(key, until, Cached::Active(principal.clone()));
                }
            }
            Err(error) if !error.is_unavailable() => {
                let until =
                    now.saturating_add(u64::try_from(NEGATIVE_TTL.as_millis()).unwrap_or(u64::MAX));
                cache.put(key, until, Cached::Refused(*error));
            }
            Err(_) => {}
        }
        decided
    }
}
