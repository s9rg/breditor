//! Strict bounded `breditor/relay-document-api` V1 host configuration. Every capability is off
//! unless this file explicitly names it; there is no implicit creator, injector or webhook.
use super::super::{HOST_CONNECTIONS, assets::TRANSFER_SLOTS};
use crate::{Error, Result, access};
use serde::Deserialize;
use std::collections::BTreeSet;
const MIB: u64 = 1024 * 1024;

pub(super) const EVENTS: [&str; 5] =
    ["document.changed", "comment.created", "comment.resolved", "room.created", "room.deleted"];
/// Native command kinds the injection endpoint admits. Everything else is refused before any
/// replica work, so the server-side surface stays a small, reviewed subset of shared commands.
pub(super) const INJECTABLE: [&str; 11] = [
    "insert_blocks",
    "replace_text_range",
    "insert_text",
    "delete_text",
    "set_format",
    "set_heading",
    "set_block_layout",
    "set_task_checked",
    "set_code_language",
    "set_image_alt",
    "delete_block",
];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Raw {
    format: String,
    format_version: u32,
    #[serde(default)]
    service_principal: Option<String>,
    #[serde(default)]
    creators: Vec<String>,
    #[serde(default)]
    administrators: Vec<String>,
    #[serde(default)]
    injection: RawInjection,
    #[serde(default)]
    versions: RawVersions,
    #[serde(default)]
    review: RawReview,
    #[serde(default)]
    export: RawExport,
    #[serde(default)]
    limits: RawLimits,
    #[serde(default)]
    webhooks: RawWebhooks,
    #[serde(default)]
    tenants: Option<super::quotas::RawTenants>,
    #[serde(default)]
    isolation: RawIsolation,
}
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RawIsolation {
    #[serde(default)]
    decode: bool,
    #[serde(default)]
    edits: bool,
    deadline_millis: Option<u64>,
}
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RawInjection {
    #[serde(default)]
    enabled: bool,
    #[serde(default)]
    injectors: Vec<String>,
}
/// Compiled `review` options.
#[derive(Clone, Copy, Debug, Default)]
pub(super) struct ReviewOptions {
    /// `GET /documents/v1/rooms/{room}/review-export` is served.
    pub(super) export: bool,
}
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RawReview {
    /// `GET /documents/v1/rooms/{room}/review-export` (off by default).
    #[serde(default)]
    export: bool,
}
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RawExport {
    /// The image URL template (`image_urls.rs`); absent: images export as their alt text.
    image_urls: Option<String>,
}
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RawVersions {
    #[serde(default)]
    restore: bool,
    #[serde(default)]
    publish: bool,
    #[serde(default)]
    automatic_snapshots: Option<RawAutomaticSnapshots>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RawAutomaticSnapshots {
    after_changes: Option<u64>,
    after_seconds: Option<u64>,
}
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RawLimits {
    max_rooms: Option<usize>,
    max_request_bytes: Option<usize>,
    max_commands: Option<usize>,
    concurrent_operations: Option<usize>,
    concurrent_sockets: Option<usize>,
    concurrent_asset_transfers: Option<u32>,
    deadline_millis: Option<u64>,
    sockets_per_room: Option<usize>,
    connections_per_address: Option<usize>,
    request_head_timeout_millis: Option<u64>,
    auth_failures_per_minute: Option<u64>,
    auth_failure_burst: Option<u64>,
    ipv6_prefix_length: Option<u8>,
    tls_handshakes_per_address: Option<usize>,
    tls_handshake_timeout_millis: Option<u64>,
    socket_bytes_per_minute: Option<u64>,
    socket_byte_burst: Option<u64>,
}
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RawWebhooks {
    debounce_millis: Option<u64>,
    max_attempts: Option<u32>,
    retry_base_millis: Option<u64>,
    timeout_millis: Option<u64>,
    queue_capacity: Option<usize>,
    outbox: Option<String>,
    outbox_max_bytes: Option<u64>,
    max_age_millis: Option<u64>,
    #[serde(default)]
    endpoints: Vec<RawEndpoint>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RawEndpoint {
    id: String,
    url: String,
    secret: String,
    events: Vec<String>,
}

/// Bounded resource limits for the document API. Defaults are conservative correctness budgets,
/// not a public-host capacity claim.
#[derive(Clone, Debug)]
pub(super) struct Limits {
    pub max_rooms: usize,
    pub max_request_bytes: usize,
    pub max_commands: usize,
    pub concurrent_operations: usize,
    pub concurrent_sockets: usize,
    pub concurrent_asset_transfers: u32,
    pub deadline: std::time::Duration,
    /// Live `/rooms/{room}/ws` sockets one room holds (`503` at upgrade beyond it).
    pub sockets_per_room: usize,
    /// Per-peer-address connection, request-head and failed-authentication limits, enforced by
    /// [`super::super::GuardedListener`] and the router's address middleware.
    pub address: super::super::abuse::AddressLimits,
}
#[derive(Clone, Debug)]
pub(super) struct Endpoint {
    pub id: String,
    pub host: String,
    pub port: u16,
    pub path: String,
    pub secret: Vec<u8>,
    pub events: BTreeSet<String>,
}
#[derive(Clone, Debug)]
pub(super) struct Webhooks {
    pub debounce: std::time::Duration,
    pub max_attempts: u32,
    pub retry_base: std::time::Duration,
    pub timeout: std::time::Duration,
    /// Live (pending or dead-lettered) deliveries each endpoint may hold before new events for
    /// it are refused.
    pub queue_capacity: usize,
    /// `true`: crash-safe on-disk outbox under `ROOMS_DIR/webhook-outbox` (the default).
    pub durable: bool,
    /// Total retained live delivery bytes before new events are refused.
    pub outbox_max_bytes: u64,
    /// A delivery whose retry round is older than this is dead-lettered on its next failure.
    pub max_age: std::time::Duration,
    pub endpoints: Vec<Endpoint>,
}

/// Compiled opt-in document API configuration (`breditor/relay-document-api` V1).
#[derive(Clone, Debug)]
pub struct DocumentServerConfiguration {
    pub(super) service_principal: Option<String>,
    pub(super) creators: BTreeSet<String>,
    pub(super) administrators: BTreeSet<String>,
    pub(super) injection: bool,
    /// `review`: opt-in review endpoints.
    pub(super) review: ReviewOptions,
    /// `export.imageUrls`: the HTML/Markdown export image URL policy (absent: alt text).
    pub(super) export_images: Option<super::image_urls::ImageUrls>,
    pub(super) injectors: BTreeSet<String>,
    /// `versions.restore`: version restore through the service writer (off by default).
    pub(super) version_restore: bool,
    /// `versions.publish`: HTTP catalog enabling and version publication (off by default).
    pub(super) version_publish: bool,
    /// `versions.automaticSnapshots` (`automatic-version-snapshots-on-change@1`, off by default).
    pub(super) automatic_snapshots: Option<super::snapshots::Policy>,
    pub(super) limits: Limits,
    pub(super) webhooks: Webhooks,
    /// Per-tenant quotas (`tenants`; generous built-in defaults when absent).
    pub(super) tenants: super::quotas::TenantConfig,
    /// `isolation`: supervised decode worker (off by default).
    pub(super) isolation: Isolation,
}

/// `isolation.decode`: run creation/injection decode and asset uploads in supervised workers.
#[derive(Clone, Debug)]
pub(super) struct Isolation {
    pub decode: bool,
    /// `isolation.edits`: each room's persistent confined mirror rehearses journal replay,
    /// WebSocket edit admission and version restore. Requires `decode`.
    pub edits: bool,
    /// Per-worker deadline (`isolation.deadlineMillis`, 100 ms–10 s, default 10 s).
    pub deadline: std::time::Duration,
    /// Absolute worker executable; required when `decode` is on.
    pub executable: Option<std::path::PathBuf>,
}

pub(super) fn principals(values: Vec<String>) -> Result<BTreeSet<String>> {
    if values.len() > 1024 {
        return Err(Error::Contract("document API principal list budget"));
    }
    let mut set = BTreeSet::new();
    for value in values {
        access::principal(&value)?;
        if !set.insert(value) {
            return Err(Error::Contract("duplicate document API principal"));
        }
    }
    Ok(set)
}
pub(super) fn bounded<T: PartialOrd + Copy>(
    value: Option<T>,
    default: T,
    min: T,
    max: T,
) -> Result<T> {
    let value = value.unwrap_or(default);
    if value < min || value > max {
        return Err(Error::Contract("document API limit out of range"));
    }
    Ok(value)
}
/// `versions.automaticSnapshots`: off when absent; otherwise at least one bounded trigger
/// (1–100,000 accepted changes, 1–86,400 seconds) and a service principal to author snapshots.
fn compile_snapshots(
    raw: Option<RawAutomaticSnapshots>,
    service_principal: bool,
) -> Result<Option<super::snapshots::Policy>> {
    let Some(policy) = raw else { return Ok(None) };
    if !service_principal {
        return Err(Error::Contract("automatic snapshots require a service principal"));
    }
    if policy.after_changes.is_none() && policy.after_seconds.is_none() {
        return Err(Error::Contract("automatic snapshots need a trigger"));
    }
    Ok(Some(super::snapshots::Policy {
        after_changes: policy.after_changes.map(|n| bounded(Some(n), 1, 1, 100_000)).transpose()?,
        after_millis: policy
            .after_seconds
            .map(|t| bounded(Some(t), 1, 1, 86_400).map(|t| t * 1000))
            .transpose()?,
    }))
}
fn compile_limits(raw: &RawLimits) -> Result<Limits> {
    Ok(Limits {
        max_rooms: bounded(raw.max_rooms, 64, 1, 256)?,
        max_request_bytes: bounded(raw.max_request_bytes, 1024 * 1024, 1024, 4 * 1024 * 1024)?,
        max_commands: bounded(raw.max_commands, 32, 1, 64)?,
        concurrent_operations: bounded(raw.concurrent_operations, 4, 1, 16)?,
        concurrent_sockets: bounded(raw.concurrent_sockets, HOST_CONNECTIONS as usize, 1, 256)?,
        concurrent_asset_transfers: bounded(raw.concurrent_asset_transfers, TRANSFER_SLOTS, 1, 16)?,
        deadline: std::time::Duration::from_millis(bounded(
            raw.deadline_millis,
            10_000,
            100,
            60_000,
        )?),
        sockets_per_room: bounded(raw.sockets_per_room, HOST_CONNECTIONS as usize, 1, 64)?,
        address: super::super::abuse::AddressLimits {
            connections_per_address: bounded(raw.connections_per_address, 256, 1, 4096)?,
            request_head_timeout: std::time::Duration::from_millis(bounded(
                raw.request_head_timeout_millis,
                30_000,
                1_000,
                120_000,
            )?),
            auth_failures_per_minute: bounded(raw.auth_failures_per_minute, 60, 1, 100_000)?,
            auth_failure_burst: bounded(raw.auth_failure_burst, 30, 1, 100_000)?,
            ipv6_prefix_length: bounded(raw.ipv6_prefix_length, 64, 32, 128)?,
            tls_handshakes_per_address: bounded(raw.tls_handshakes_per_address, 16, 1, 4096)?,
            tls_handshake_timeout: std::time::Duration::from_millis(bounded(
                raw.tls_handshake_timeout_millis,
                10_000,
                1_000,
                60_000,
            )?),
            socket_bytes_per_minute: bounded(
                raw.socket_bytes_per_minute,
                64 * MIB,
                MIB,
                64 * 1024 * MIB,
            )?,
            socket_byte_burst: bounded(
                raw.socket_byte_burst,
                16 * MIB,
                super::super::abuse::MIN_BYTE_BURST,
                4 * 1024 * MIB,
            )?,
        },
    })
}

/// Plain `http://host[:port]/path` only. TLS termination belongs to a separate forwarder; the
/// reference relay never follows redirects or resolves caller-supplied URLs.
fn endpoint_url(url: &str) -> Result<(String, u16, String)> {
    let invalid = Error::Contract("webhook endpoint URL");
    if url.len() > 2048 || !url.is_ascii() || url.bytes().any(|b| b.is_ascii_control() || b == b' ')
    {
        return Err(invalid);
    }
    let rest = url.strip_prefix("http://").ok_or(Error::Contract("webhook endpoint URL"))?;
    let (authority, path) = rest.find('/').map_or((rest, "/"), |at| (&rest[..at], &rest[at..]));
    if authority.is_empty() || authority.contains('@') || path.contains('#') {
        return Err(invalid);
    }
    let (host, port) = match authority.rsplit_once(':') {
        Some((host, port)) if !host.ends_with(']') || host.starts_with('[') => {
            (host, port.parse::<u16>().map_err(|_| Error::Contract("webhook endpoint port"))?)
        }
        _ => (authority, 80),
    };
    if host.is_empty() || port == 0 {
        return Err(invalid);
    }
    Ok((host.into(), port, path.into()))
}

/// Validate every configured endpoint: identity, secret length, events and URL.
fn endpoints(raw: Vec<RawEndpoint>) -> Result<Vec<Endpoint>> {
    if raw.len() > 16 {
        return Err(Error::Contract("webhook endpoint budget"));
    }
    let mut ids = BTreeSet::new();
    let mut endpoints = Vec::new();
    for endpoint in raw {
        if endpoint.id.is_empty()
            || endpoint.id.len() > 64
            || !endpoint.id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            || !ids.insert(endpoint.id.clone())
        {
            return Err(Error::Contract("webhook endpoint identity"));
        }
        if endpoint.secret.len() < 32 || endpoint.secret.len() > 512 {
            return Err(Error::Contract("webhook secret must be 32 to 512 bytes"));
        }
        let mut events = BTreeSet::new();
        for event in endpoint.events {
            if !EVENTS.contains(&event.as_str()) || !events.insert(event) {
                return Err(Error::Contract("webhook event"));
            }
        }
        if events.is_empty() {
            return Err(Error::Contract("webhook event"));
        }
        let (host, port, path) = endpoint_url(&endpoint.url)?;
        endpoints.push(Endpoint {
            id: endpoint.id,
            host,
            port,
            path,
            secret: endpoint.secret.into_bytes(),
            events,
        });
    }
    Ok(endpoints)
}

impl DocumentServerConfiguration {
    /// Compile a bounded host-private configuration file.
    /// # Errors
    /// Rejects unknown fields/versions, invalid principals, out-of-range limits, invalid tenant
    /// groups (bad or duplicate ids, a principal in two groups), unsupported
    /// webhook URLs/events, short secrets, duplicate endpoints, or injection without a service
    /// principal.
    pub fn from_json(input: &str) -> Result<Self> {
        if input.len() > 256 * 1024 {
            return Err(Error::Contract("document API configuration budget"));
        }
        let raw: Raw = serde_json::from_str(input)?;
        if raw.format != "breditor/relay-document-api" || raw.format_version != 1 {
            return Err(Error::Contract("document API configuration"));
        }
        if let Some(service) = &raw.service_principal {
            access::principal(service)?;
        }
        if raw.injection.enabled && raw.service_principal.is_none() {
            return Err(Error::Contract("injection requires a service principal"));
        }
        if raw.versions.restore && raw.service_principal.is_none() {
            return Err(Error::Contract("version restore requires a service principal"));
        }
        let automatic_snapshots =
            compile_snapshots(raw.versions.automatic_snapshots, raw.service_principal.is_some())?;
        let limits = compile_limits(&raw.limits)?;
        let tenants = super::quotas::TenantConfig::compile(raw.tenants, limits.max_rooms)?;
        if raw.isolation.edits && !raw.isolation.decode {
            return Err(Error::Contract("isolation.edits requires isolation.decode"));
        }
        let isolation = Isolation {
            decode: raw.isolation.decode,
            edits: raw.isolation.edits,
            deadline: std::time::Duration::from_millis(bounded(
                raw.isolation.deadline_millis,
                10_000,
                100,
                // The worker's CPU rlimit is 10 s: a longer deadline would only turn CPU-bound
                // timeouts into `failed` kills.
                10_000,
            )?),
            executable: None,
        };
        let w = raw.webhooks;
        let endpoints = endpoints(w.endpoints)?;
        Ok(Self {
            service_principal: raw.service_principal,
            creators: principals(raw.creators)?,
            administrators: principals(raw.administrators)?,
            injection: raw.injection.enabled,
            review: ReviewOptions { export: raw.review.export },
            export_images: raw
                .export
                .image_urls
                .as_deref()
                .map(super::image_urls::ImageUrls::compile)
                .transpose()?,
            injectors: principals(raw.injection.injectors)?,
            version_restore: raw.versions.restore,
            version_publish: raw.versions.publish,
            automatic_snapshots,
            limits,
            tenants,
            isolation,
            webhooks: Webhooks {
                debounce: std::time::Duration::from_millis(bounded(
                    w.debounce_millis,
                    2_000,
                    0,
                    60_000,
                )?),
                max_attempts: bounded(w.max_attempts, 300, 1, 1000)?,
                retry_base: std::time::Duration::from_millis(bounded(
                    w.retry_base_millis,
                    1_000,
                    1,
                    60_000,
                )?),
                timeout: std::time::Duration::from_millis(bounded(
                    w.timeout_millis,
                    5_000,
                    50,
                    30_000,
                )?),
                queue_capacity: bounded(w.queue_capacity, 256, 1, 4096)?,
                durable: match w.outbox.as_deref() {
                    None | Some("durable") => true,
                    Some("memory") => false,
                    Some(_) => return Err(Error::Contract("webhook outbox mode")),
                },
                outbox_max_bytes: bounded(
                    w.outbox_max_bytes,
                    8 * 1024 * 1024,
                    64 * 1024,
                    256 * 1024 * 1024,
                )?,
                max_age: std::time::Duration::from_millis(bounded(
                    w.max_age_millis,
                    86_400_000,
                    1_000,
                    30 * 86_400_000,
                )?),
                endpoints,
            },
        })
    }
}

impl DocumentServerConfiguration {
    /// Whether the configuration asks for isolated decode (`isolation.decode`).
    #[must_use]
    pub fn decode_isolation(&self) -> bool {
        self.isolation.decode
    }
    /// Enable isolated decode with `executable` as the supervised worker: it must implement this
    /// release's `document-worker-v1` and `raster-worker-v1` modes (the relay binary itself does;
    /// the CLI passes its own executable). Required when the file sets `isolation.decode`.
    /// # Errors
    /// Rejects a relative path.
    pub fn with_decode_worker(mut self, executable: std::path::PathBuf) -> Result<Self> {
        if !executable.is_absolute() {
            return Err(Error::Contract("absolute decode worker executable required"));
        }
        self.isolation.decode = true;
        self.isolation.executable = Some(executable);
        Ok(self)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn base() -> serde_json::Value {
        json!({"format":"breditor/relay-document-api","formatVersion":1})
    }
    #[test]
    fn defaults_enable_nothing_and_invalid_inputs_reject() -> Result<()> {
        let config = DocumentServerConfiguration::from_json(&base().to_string())?;
        assert!(!config.injection && !config.version_restore && config.creators.is_empty());
        assert!(!config.version_publish && config.automatic_snapshots.is_none());
        assert!(config.webhooks.endpoints.is_empty());
        assert!(config.webhooks.durable, "hosts that configure nothing get the durable outbox");
        // Age is the primary bound: 300 attempts outlast 24 h at the 300 s backoff cap.
        assert_eq!(config.webhooks.max_attempts, 300);
        assert_eq!(config.webhooks.max_age.as_secs(), 86_400);
        let mut memory = base();
        memory["webhooks"] = json!({"outbox":"memory","maxAttempts":1000});
        let memory = DocumentServerConfiguration::from_json(&memory.to_string())?;
        assert!(!memory.webhooks.durable);
        assert_eq!(memory.webhooks.max_attempts, 1000);
        // Explicit values from earlier configurations keep their meaning.
        for attempts in [1, 5, 10] {
            let mut explicit = base();
            explicit["webhooks"] = json!({"maxAttempts":attempts});
            let explicit = DocumentServerConfiguration::from_json(&explicit.to_string())?;
            assert_eq!(explicit.webhooks.max_attempts, attempts);
        }
        for variant in 0..16 {
            let mut c = base();
            match variant {
                0 => c["formatVersion"] = json!(2),
                1 => c["extra"] = json!(1),
                2 => c["injection"] = json!({"enabled":true}),
                11 => c["versions"] = json!({"restore":true}),
                12 => c["versions"] = json!({"automaticSnapshots":{"afterChanges":5}}),
                13 => {
                    c["servicePrincipal"] = json!("service:documents");
                    c["versions"] = json!({"automaticSnapshots":{}});
                }
                14 => {
                    c["servicePrincipal"] = json!("service:documents");
                    c["versions"] = json!({"automaticSnapshots":{"afterChanges":0}});
                }
                15 => {
                    c["servicePrincipal"] = json!("service:documents");
                    c["versions"] = json!({"automaticSnapshots":{"afterSeconds":86_401}});
                }
                3 => c["limits"] = json!({"maxRooms":0}),
                4 => {
                    c["webhooks"] = json!({"endpoints":[{"id":"a","url":"https://x/","secret":"s".repeat(32),"events":["room.created"]}]});
                }
                5 => {
                    c["webhooks"] = json!({"endpoints":[{"id":"a","url":"http://x/","secret":"short","events":["room.created"]}]});
                }
                6 => {
                    c["webhooks"] = json!({"endpoints":[{"id":"a","url":"http://x/","secret":"s".repeat(32),"events":["unknown"]}]});
                }
                7 => c["webhooks"] = json!({"outbox":"disk"}),
                8 => c["webhooks"] = json!({"outboxMaxBytes":1024}),
                9 => c["webhooks"] = json!({"maxAttempts":1001}),
                _ => c["creators"] = json!(["a", "a"]),
            }
            assert!(DocumentServerConfiguration::from_json(&c.to_string()).is_err(), "{variant}");
        }
        Ok(())
    }
    #[test]
    fn automatic_snapshots_compile_bounded_triggers() -> Result<()> {
        let mut c = base();
        c["servicePrincipal"] = json!("service:documents");
        c["versions"] = json!({"publish":true,
            "automaticSnapshots":{"afterChanges":25,"afterSeconds":300}});
        let config = DocumentServerConfiguration::from_json(&c.to_string())?;
        assert!(config.version_publish);
        let policy = config.automatic_snapshots.ok_or(Error::Contract("policy"))?;
        assert_eq!((policy.after_changes, policy.after_millis), (Some(25), Some(300_000)));
        c["versions"] = json!({"automaticSnapshots":{"afterSeconds":1}});
        let config = DocumentServerConfiguration::from_json(&c.to_string())?;
        let policy = config.automatic_snapshots.ok_or(Error::Contract("policy"))?;
        assert_eq!((policy.after_changes, policy.after_millis), (None, Some(1_000)));
        Ok(())
    }
    #[test]
    fn endpoint_urls_are_plain_http_without_credentials() -> Result<()> {
        assert_eq!(
            endpoint_url("http://127.0.0.1:9/h?x=1")?,
            ("127.0.0.1".into(), 9, "/h?x=1".into())
        );
        assert_eq!(endpoint_url("http://example.test")?, ("example.test".into(), 80, "/".into()));
        assert!(endpoint_url("http://u:p@host/").is_err());
        assert!(endpoint_url("ftp://host/").is_err());
        assert!(endpoint_url("http://host:0/").is_err());
        Ok(())
    }
}
