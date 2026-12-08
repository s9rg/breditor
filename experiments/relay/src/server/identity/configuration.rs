//! `breditor/relay-identity` V1: the strict host file the `serve-documents --identity` flag reads
//! to wire an external identity provider, and the file-backed revocation list it can reload.
//!
//! ```json
//! { "format": "breditor/relay-identity", "formatVersion": 1,
//!   "trustRoots": "/etc/breditor/idp-ca.pem", "requestTimeoutSeconds": 10, "recheckSeconds": 5,
//!   "jwt": { "oidc": { "format": "breditor/relay-oidc", "formatVersion": 1, ... },
//!            "keys": "discovery" | { "jwksUri": "https://..." } | { "jwksFile": "keys.json" },
//!            "cache": { "maxAgeSeconds": 600, "minRefreshSeconds": 30, "staleGraceSeconds": 3600 } },
//!   "introspection": { "issuer": "...", "clientId": "...", "clientSecretFile": "secret",
//!                      "endpoint": "discovery" | "https://...", "audience": "...",
//!                      "subjectClaim": "sub", "cacheSeconds": 60, "clockSkewSeconds": 60,
//!                      "concurrency": 8 },
//!   "revocationFile": "revocations.json" }
//! ```
//!
//! Exactly one of `jwt` and `introspection`. `trustRoots` is required whenever the relay itself
//! makes HTTPS requests (discovery, `jwksUri`, introspection). Secrets never appear in this file:
//! the client secret is read from its own owner-only file.
use super::{
    AuthenticatedPrincipal, CachedJwks, CachedJwksPolicy, IdentityAdapter, IdentityClock,
    IdentityError, JwksProvider, OidcJwtAdapter, OidcJwtConfiguration, RevocationCheck, StaticJwks,
    https::{HttpsClient, HttpsUrl},
    provider::{
        HttpsIntrospection, HttpsJwksSource, IntrospectionConfiguration, TokenIntrospectionAdapter,
        discover,
    },
};
use crate::{Error, Result};
use serde::Deserialize;
use serde_json::Value;
use std::{
    collections::BTreeSet,
    path::{Path, PathBuf},
    sync::{Arc, PoisonError, RwLock},
    time::{Duration, SystemTime},
};

const MAX_CONFIGURATION_BYTES: usize = 64 * 1024;
const MAX_SECRET_BYTES: u64 = 4 * 1024;
const MAX_JWKS_FILE_BYTES: u64 = 256 * 1024;
const MAX_REVOCATION_BYTES: u64 = 4 * 1024 * 1024;
const MAX_REVOCATIONS: usize = 65_536;

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Raw {
    format: String,
    format_version: u32,
    trust_roots: Option<PathBuf>,
    request_timeout_seconds: Option<u64>,
    recheck_seconds: Option<u64>,
    jwt: Option<RawJwt>,
    introspection: Option<RawIntrospection>,
    revocation_file: Option<PathBuf>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct RawJwt {
    oidc: Value,
    keys: RawKeys,
    cache: Option<RawCache>,
}
#[derive(Deserialize)]
#[serde(untagged)]
enum RawKeys {
    Named(String),
    Uri {
        #[serde(rename = "jwksUri")]
        jwks_uri: String,
    },
    File {
        #[serde(rename = "jwksFile")]
        jwks_file: PathBuf,
    },
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
#[allow(clippy::struct_field_names)]
struct RawCache {
    max_age_seconds: u64,
    min_refresh_seconds: u64,
    stale_grace_seconds: u64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct RawIntrospection {
    issuer: String,
    client_id: String,
    client_secret_file: PathBuf,
    endpoint: String,
    audience: Option<String>,
    subject_claim: Option<String>,
    cache_seconds: Option<u64>,
    clock_skew_seconds: Option<u64>,
    concurrency: Option<usize>,
}

/// Where a JWT adapter's keys come from.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum IdentityKeySource {
    /// The issuer's discovery document names `jwks_uri`, fetched over HTTPS.
    Discovery,
    /// A fixed `https` JWKS URL.
    Uri(HttpsUrl),
    /// A local JWKS file, read once at start-up.
    File(PathBuf),
}
enum Mode {
    Jwt {
        oidc: OidcJwtConfiguration,
        keys: IdentityKeySource,
        cache: CachedJwksPolicy,
    },
    Introspection {
        config: IntrospectionConfiguration,
        client_secret_file: PathBuf,
        endpoint: Option<HttpsUrl>,
    },
}

/// A compiled `breditor/relay-identity` V1 file. Building it ([`Self::build`]) performs the
/// start-up network work (discovery) and reads the referenced files.
pub struct IdentityConfiguration {
    trust_roots: Option<PathBuf>,
    timeout: Duration,
    recheck: Duration,
    mode: Mode,
    revocation_file: Option<PathBuf>,
}
impl std::fmt::Debug for IdentityConfiguration {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("IdentityConfiguration")
            .field("recheck", &self.recheck)
            .field("revocation_file", &self.revocation_file)
            .finish_non_exhaustive()
    }
}

/// What [`IdentityConfiguration::build`] produces for the document server.
pub struct BuiltIdentity {
    /// The adapter the server authenticates with.
    pub adapter: Arc<dyn IdentityAdapter>,
    /// The reloadable revocation list, when a `revocationFile` is configured.
    pub revocations: Option<Arc<FileRevocations>>,
    /// The live-socket recheck interval.
    pub recheck: Duration,
    /// `jwt` or `introspection`, for the operational `listening` event.
    pub kind: &'static str,
    /// The trusted issuer, for the operational `listening` event.
    pub issuer: String,
}

fn bounded_seconds(
    value: Option<u64>,
    default: u64,
    range: std::ops::RangeInclusive<u64>,
    what: &'static str,
) -> Result<Duration> {
    let value = value.unwrap_or(default);
    if !range.contains(&value) {
        return Err(Error::Contract(what));
    }
    Ok(Duration::from_secs(value))
}

/// Read a small file, refusing anything larger than `max`.
fn read_bounded(path: &Path, max: u64, what: &'static str) -> Result<Vec<u8>> {
    let metadata = std::fs::metadata(path).map_err(|_| Error::Contract(what))?;
    if !metadata.is_file() || metadata.len() > max {
        return Err(Error::Contract(what));
    }
    std::fs::read(path).map_err(|_| Error::Contract(what))
}

/// Read the introspection client secret: owner-only (no group or other access on Unix), at most
/// 4 KiB, one line of visible ASCII after trimming a trailing newline.
/// # Errors
/// Rejects unreadable, oversized, shared-permission or malformed secret files.
pub fn read_client_secret(path: &Path) -> Result<String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(path).map_err(|_| Error::Contract("client secret file"))?;
        if mode.permissions().mode() & 0o077 != 0 {
            return Err(Error::Contract("client secret file must be readable by its owner only"));
        }
    }
    let bytes = read_bounded(path, MAX_SECRET_BYTES, "client secret file")?;
    let text = String::from_utf8(bytes).map_err(|_| Error::Contract("client secret file"))?;
    let secret = text.strip_suffix('\n').unwrap_or(&text);
    let secret = secret.strip_suffix('\r').unwrap_or(secret);
    if secret.is_empty() || !secret.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(Error::Contract("client secret file must hold one visible ASCII line"));
    }
    Ok(secret.to_owned())
}

impl IdentityConfiguration {
    /// Compile a host file. No network or file access happens here.
    /// # Errors
    /// Rejects unknown fields or versions, both or neither mode, out-of-range values, invalid
    /// URLs, and remote key sources or introspection without `trustRoots`.
    pub fn from_json(input: &str) -> Result<Self> {
        if input.len() > MAX_CONFIGURATION_BYTES {
            return Err(Error::Contract("identity configuration budget"));
        }
        let raw: Raw = serde_json::from_str(input)?;
        if raw.format != "breditor/relay-identity" || raw.format_version != 1 {
            return Err(Error::Contract("identity configuration format"));
        }
        let timeout = bounded_seconds(
            raw.request_timeout_seconds,
            10,
            1..=60,
            "identity request timeout must be 1-60 seconds",
        )?;
        let recheck = bounded_seconds(
            raw.recheck_seconds,
            5,
            1..=60,
            "identity recheck must be 1-60 seconds",
        )?;
        let url = |text: &str| {
            HttpsUrl::parse(text)
                .map_err(|_| Error::Contract("identity provider URL must be a plain https URL"))
        };
        let mode = match (raw.jwt, raw.introspection) {
            (Some(jwt), None) => {
                let oidc = OidcJwtConfiguration::from_json(&jwt.oidc.to_string())?;
                let keys = match jwt.keys {
                    RawKeys::Named(name) if name == "discovery" => IdentityKeySource::Discovery,
                    RawKeys::Named(_) => return Err(Error::Contract("identity key source")),
                    RawKeys::Uri { jwks_uri } => IdentityKeySource::Uri(url(&jwks_uri)?),
                    RawKeys::File { jwks_file } => IdentityKeySource::File(jwks_file),
                };
                let cache = match jwt.cache {
                    None => CachedJwksPolicy::default(),
                    Some(cache) => CachedJwksPolicy::new(
                        Duration::from_secs(cache.max_age_seconds),
                        Duration::from_secs(cache.min_refresh_seconds),
                        Duration::from_secs(cache.stale_grace_seconds),
                    )?,
                };
                Mode::Jwt { oidc, keys, cache }
            }
            (None, Some(raw)) => {
                let mut config = IntrospectionConfiguration::new(raw.issuer, raw.client_id)?;
                if let Some(audience) = raw.audience {
                    config = config.with_audience(audience)?;
                }
                if let Some(claim) = raw.subject_claim {
                    config = config.with_subject_claim(claim)?;
                }
                if let Some(seconds) = raw.cache_seconds {
                    config = config.with_cache_ttl(Duration::from_secs(seconds))?;
                }
                if let Some(seconds) = raw.clock_skew_seconds {
                    config = config.with_clock_skew(Duration::from_secs(seconds))?;
                }
                if let Some(limit) = raw.concurrency {
                    config = config.with_concurrency(limit)?;
                }
                let endpoint =
                    if raw.endpoint == "discovery" { None } else { Some(url(&raw.endpoint)?) };
                Mode::Introspection { config, client_secret_file: raw.client_secret_file, endpoint }
            }
            _ => {
                return Err(Error::Contract(
                    "identity configuration needs exactly one of jwt and introspection",
                ));
            }
        };
        let remote = !matches!(&mode, Mode::Jwt { keys: IdentityKeySource::File(_), .. });
        if remote && raw.trust_roots.is_none() {
            return Err(Error::Contract("identity provider HTTPS requires trustRoots"));
        }
        Ok(Self {
            trust_roots: raw.trust_roots,
            timeout,
            recheck,
            mode,
            revocation_file: raw.revocation_file,
        })
    }
    /// The live-socket recheck interval.
    #[must_use]
    pub fn recheck(&self) -> Duration {
        self.recheck
    }
    fn client(&self) -> Result<HttpsClient> {
        let path = self
            .trust_roots
            .as_deref()
            .ok_or(Error::Contract("identity provider HTTPS requires trustRoots"))?;
        HttpsClient::from_trust_roots_file(path)
            .and_then(|client| client.with_timeout(self.timeout))
            .map_err(|_| Error::Contract("identity provider trust roots are unreadable or empty"))
    }
    /// Read the referenced files, perform discovery if configured, and build the adapter and
    /// optional revocation list. Times come from `clock` (Unix ms).
    /// # Errors
    /// Rejects unreadable files, a failed or mismatching discovery, and invalid key files. These
    /// are start-up failures: the relay does not serve without its identity provider.
    pub fn build(&self, clock: IdentityClock) -> Result<BuiltIdentity> {
        let revocations = match &self.revocation_file {
            Some(path) => Some(Arc::new(FileRevocations::open(path)?)),
            None => None,
        };
        let kind = match &self.mode {
            Mode::Jwt { .. } => "jwt",
            Mode::Introspection { .. } => "introspection",
        };
        let (adapter, issuer): (Arc<dyn IdentityAdapter>, String) = match &self.mode {
            Mode::Jwt { oidc, keys, cache } => {
                let issuer = oidc.issuer().to_owned();
                let provider: Arc<dyn JwksProvider> = match keys {
                    IdentityKeySource::File(path) => {
                        let text = String::from_utf8(read_bounded(
                            path,
                            MAX_JWKS_FILE_BYTES,
                            "JWKS file",
                        )?)
                        .map_err(|_| Error::Contract("JWKS file"))?;
                        Arc::new(StaticJwks::from_json(&text)?)
                    }
                    IdentityKeySource::Uri(url) => Arc::new(CachedJwks::new(
                        Box::new(HttpsJwksSource::new(self.client()?, url.clone())),
                        *cache,
                        clock.clone(),
                    )),
                    IdentityKeySource::Discovery => {
                        let client = self.client()?;
                        let metadata = discover(&client, &issuer).map_err(|_| {
                            Error::Contract("OIDC discovery failed or named another issuer")
                        })?;
                        Arc::new(CachedJwks::new(
                            Box::new(HttpsJwksSource::new(client, metadata.jwks_uri)),
                            *cache,
                            clock.clone(),
                        ))
                    }
                };
                (Arc::new(OidcJwtAdapter::new(oidc.clone(), provider, clock)), issuer)
            }
            Mode::Introspection { config, client_secret_file, endpoint } => {
                let client = self.client()?;
                let endpoint = match endpoint {
                    Some(endpoint) => endpoint.clone(),
                    None => discover(&client, config.issuer())
                        .map_err(|_| {
                            Error::Contract("OIDC discovery failed or named another issuer")
                        })?
                        .introspection_endpoint
                        .ok_or(Error::Contract("discovery has no introspection_endpoint"))?,
                };
                let secret = read_client_secret(client_secret_file)?;
                let transport = HttpsIntrospection::new(
                    client,
                    endpoint,
                    config.client_id().to_owned(),
                    secret,
                );
                (
                    Arc::new(TokenIntrospectionAdapter::new(
                        config.clone(),
                        Arc::new(transport),
                        clock,
                    )),
                    config.issuer().to_owned(),
                )
            }
        };
        Ok(BuiltIdentity { adapter, revocations, recheck: self.recheck, kind, issuer })
    }
}

#[derive(Default, PartialEq, Eq)]
struct RevokedSets {
    subjects: BTreeSet<String>,
    token_ids: BTreeSet<String>,
    sessions: BTreeSet<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct RawRevocations {
    format: String,
    format_version: u32,
    #[serde(default)]
    subjects: Vec<String>,
    #[serde(default)]
    token_ids: Vec<String>,
    #[serde(default)]
    sessions: Vec<String>,
}
type Stamp = Option<(SystemTime, u64)>;

/// A [`RevocationCheck`] read from a `breditor/relay-revocations` V1 file
/// (`{ "format", "formatVersion": 1, "subjects": [], "tokenIds": [], "sessions": [] }`, at most
/// 4 MiB and 65,536 entries of 1–256 bytes). [`Self::reload`] replaces the whole set atomically;
/// a file that fails to read or validate leaves the current set in force.
pub struct FileRevocations {
    path: PathBuf,
    current: RwLock<(RevokedSets, Stamp)>,
}
fn stamp(path: &Path) -> Stamp {
    let metadata = std::fs::metadata(path).ok()?;
    Some((metadata.modified().ok()?, metadata.len()))
}
fn parse_revocations(path: &Path) -> Result<RevokedSets> {
    let raw: RawRevocations =
        serde_json::from_slice(&read_bounded(path, MAX_REVOCATION_BYTES, "revocation file")?)?;
    if raw.format != "breditor/relay-revocations" || raw.format_version != 1 {
        return Err(Error::Contract("revocation file format"));
    }
    if raw.subjects.len() + raw.token_ids.len() + raw.sessions.len() > MAX_REVOCATIONS {
        return Err(Error::Contract("revocation file entry budget"));
    }
    let set = |values: Vec<String>| -> Result<BTreeSet<String>> {
        values
            .into_iter()
            .map(|value| {
                if super::valid_handle(&value) {
                    Ok(value)
                } else {
                    Err(Error::Contract("revocation entry"))
                }
            })
            .collect()
    };
    Ok(RevokedSets {
        subjects: set(raw.subjects)?,
        token_ids: set(raw.token_ids)?,
        sessions: set(raw.sessions)?,
    })
}
impl FileRevocations {
    /// Read the file once.
    /// # Errors
    /// Rejects an unreadable, oversized or invalid file.
    pub fn open(path: &Path) -> Result<Self> {
        let stamp = stamp(path);
        let sets = parse_revocations(path)?;
        Ok(Self { path: path.to_owned(), current: RwLock::new((sets, stamp)) })
    }
    /// Re-read the file. `Ok(true)` when the revoked set changed (the caller then signals
    /// `DocumentServer::revocations_changed`).
    /// # Errors
    /// The file failed to read or validate; the current set stays in force.
    pub fn reload(&self) -> Result<bool> {
        let stamp = stamp(&self.path);
        let sets = parse_revocations(&self.path)?;
        let mut current = self.current.write().unwrap_or_else(PoisonError::into_inner);
        let changed = current.0 != sets;
        *current = (sets, stamp);
        Ok(changed)
    }
    /// [`Self::reload`] only when the file's modification time or length changed.
    /// # Errors
    /// As [`Self::reload`].
    pub fn reload_if_changed(&self) -> Result<bool> {
        let unchanged =
            self.current.read().unwrap_or_else(PoisonError::into_inner).1 == stamp(&self.path);
        if unchanged { Ok(false) } else { self.reload() }
    }
    /// Number of revoked subjects, token IDs and sessions.
    #[must_use]
    pub fn len(&self) -> usize {
        let current = self.current.read().unwrap_or_else(PoisonError::into_inner);
        current.0.subjects.len() + current.0.token_ids.len() + current.0.sessions.len()
    }
    /// Whether nothing is revoked.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}
impl RevocationCheck for FileRevocations {
    fn check(&self, principal: &AuthenticatedPrincipal) -> std::result::Result<(), IdentityError> {
        let current = self.current.read().unwrap_or_else(PoisonError::into_inner);
        let sets = &current.0;
        if sets.subjects.contains(principal.subject())
            || principal.token_id().is_some_and(|id| sets.token_ids.contains(id))
            || principal.session_id().is_some_and(|id| sets.sessions.contains(id))
        {
            return Err(IdentityError::Revoked);
        }
        Ok(())
    }
}
