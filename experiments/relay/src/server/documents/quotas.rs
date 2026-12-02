//! Per-tenant quotas and abuse limits for the document server: live rooms, stored bytes,
//! concurrent room sockets and an authenticated request-rate token bucket, with cumulative
//! refusal counters.
//!
//! A tenant is either a configured group of principals or, for every other principal, a
//! single-member tenant named `principal:<subject>`. The service principal is exempt from the
//! request-rate, connection and room-creation quotas of its own calls; storage is always charged
//! to the room owner's tenant, whoever writes.
use super::config::{bounded, principals};
use crate::{Error, Result};
use axum::{
    http::{HeaderValue, StatusCode},
    response::Response,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard},
};

/// One request costs this many bucket units; a tenant earns `requestsPerMinute` units per
/// millisecond, so the bucket arithmetic stays exact in integers.
const UNITS_PER_REQUEST: u64 = 60_000;
/// Fixed window behind `usage.requestsInWindow`.
const WINDOW_MILLIS: u64 = 60_000;
/// Tenant records kept before idle ones (no rooms, sockets or refusals) are forgotten.
const MAX_TRACKED_TENANTS: usize = 16_384;
const MAX_GROUPS: usize = 256;
/// Asset stores are shallow; deeper entries are not walked (and not counted).
const MAX_WALK_DEPTH: usize = 4;

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct RawTenants {
    #[serde(default)]
    defaults: RawTenantLimits,
    #[serde(default)]
    groups: Vec<RawGroup>,
}
#[derive(Deserialize, Default, Clone, Copy)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RawTenantLimits {
    max_rooms: Option<usize>,
    max_stored_bytes: Option<u64>,
    max_connections: Option<usize>,
    requests_per_minute: Option<u64>,
    request_burst: Option<u64>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RawGroup {
    id: String,
    principals: Vec<String>,
    #[serde(default)]
    limits: RawTenantLimits,
}

/// Compiled limits of one tenant.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct TenantLimits {
    pub max_rooms: usize,
    pub max_stored_bytes: u64,
    pub max_connections: usize,
    pub requests_per_minute: u64,
    pub request_burst: u64,
}
/// Built-in defaults, generous enough that a configuration without `tenants` behaves as before.
const DEFAULTS: TenantLimits = TenantLimits {
    max_rooms: 64,
    max_stored_bytes: 1024 * 1024 * 1024,
    max_connections: 256,
    requests_per_minute: 1200,
    request_burst: 600,
};
impl TenantLimits {
    fn compile(raw: RawTenantLimits, base: Self) -> Result<Self> {
        Ok(Self {
            max_rooms: bounded(raw.max_rooms, base.max_rooms, 1, 256)?,
            max_stored_bytes: bounded(raw.max_stored_bytes, base.max_stored_bytes, 4096, 1 << 40)?,
            max_connections: bounded(raw.max_connections, base.max_connections, 1, 4096)?,
            requests_per_minute: bounded(
                raw.requests_per_minute,
                base.requests_per_minute,
                1,
                100_000,
            )?,
            request_burst: bounded(raw.request_burst, base.request_burst, 1, 100_000)?,
        })
    }
    fn json(&self) -> Value {
        json!({"maxRooms":self.max_rooms,"maxStoredBytes":self.max_stored_bytes,
            "maxConnections":self.max_connections,"requestsPerMinute":self.requests_per_minute,
            "requestBurst":self.request_burst})
    }
}

/// Compiled `tenants` configuration.
#[derive(Clone, Debug)]
pub(super) struct TenantConfig {
    pub defaults: TenantLimits,
    pub groups: BTreeMap<String, TenantLimits>,
    /// Principal → group id.
    pub members: BTreeMap<String, String>,
}
impl TenantConfig {
    /// # Errors
    /// Unknown fields (at parse), out-of-range limits, invalid or duplicate group ids, invalid
    /// principals, or a principal listed in two groups.
    pub(super) fn compile(raw: Option<RawTenants>) -> Result<Self> {
        let raw = raw.unwrap_or_default();
        let defaults = TenantLimits::compile(raw.defaults, DEFAULTS)?;
        if raw.groups.len() > MAX_GROUPS {
            return Err(Error::Contract("tenant group budget"));
        }
        let mut groups = BTreeMap::new();
        let mut members = BTreeMap::new();
        for group in raw.groups {
            if !super::valid_name(&group.id) || groups.contains_key(&group.id) {
                return Err(Error::Contract("tenant group identity"));
            }
            for principal in principals(group.principals)? {
                if members.insert(principal, group.id.clone()).is_some() {
                    return Err(Error::Contract("principal in two tenant groups"));
                }
            }
            groups.insert(group.id, TenantLimits::compile(group.limits, defaults)?);
        }
        Ok(Self { defaults, groups, members })
    }
}

/// Which quota refused.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Quota {
    Rooms,
    Bytes,
    Connections,
    Requests,
}
impl Quota {
    fn name(self) -> &'static str {
        match self {
            Self::Rooms => "rooms",
            Self::Bytes => "bytes",
            Self::Connections => "connections",
            Self::Requests => "requests",
        }
    }
}
/// A quota refusal: `403 quota_exceeded` or `429 rate_limited` with `Retry-After` seconds.
#[derive(Debug)]
pub(super) struct Refusal {
    quota: Quota,
    retry_after: u64,
}
impl Refusal {
    /// The wire body, shared by REST responses and socket replies.
    pub(super) fn body(&self) -> Value {
        if self.quota == Quota::Requests {
            json!({"kind":"error","code":"rate_limited","quota":"requests",
                "retryAfter":self.retry_after})
        } else {
            json!({"kind":"error","code":"quota_exceeded","quota":self.quota.name()})
        }
    }
    pub(super) fn response(&self) -> Response {
        let status = if self.quota == Quota::Requests {
            StatusCode::TOO_MANY_REQUESTS
        } else {
            StatusCode::FORBIDDEN
        };
        let mut response = super::reply(status, &self.body());
        if self.quota == Quota::Requests {
            response.headers_mut().insert("retry-after", HeaderValue::from(self.retry_after));
        }
        response
    }
}

#[derive(Default, Clone, Copy)]
struct Refusals {
    rooms: u64,
    bytes: u64,
    connections: u64,
    requests: u64,
}
impl Refusals {
    fn count(&mut self, quota: Quota) {
        let counter = match quota {
            Quota::Rooms => &mut self.rooms,
            Quota::Bytes => &mut self.bytes,
            Quota::Connections => &mut self.connections,
            Quota::Requests => &mut self.requests,
        };
        *counter = counter.saturating_add(1);
    }
    fn none(self) -> bool {
        self.rooms == 0 && self.bytes == 0 && self.connections == 0 && self.requests == 0
    }
}
#[derive(Default)]
struct TenantState {
    connections: usize,
    /// Bucket units and the clock reading they were computed at; `None` is a full bucket.
    bucket: Option<(u64, u64)>,
    window: (u64, u64),
    refusals: Refusals,
}
struct RoomUsage {
    tenant: String,
    log_bytes: u64,
    asset_bytes: u64,
}
#[derive(Default)]
struct State {
    rooms: BTreeMap<String, RoomUsage>,
    tenants: BTreeMap<String, TenantState>,
}
impl State {
    fn stored(&self, tenant: &str) -> u64 {
        self.rooms
            .values()
            .filter(|r| r.tenant == tenant)
            .fold(0_u64, |sum, r| sum.saturating_add(r.log_bytes).saturating_add(r.asset_bytes))
    }
    fn room_count(&self, tenant: &str) -> usize {
        self.rooms.values().filter(|r| r.tenant == tenant).count()
    }
    fn tenant(&mut self, tenant: &str) -> &mut TenantState {
        if !self.tenants.contains_key(tenant) && self.tenants.len() >= MAX_TRACKED_TENANTS {
            let rooms = &self.rooms;
            self.tenants.retain(|id, state| {
                state.connections > 0
                    || !state.refusals.none()
                    || rooms.values().any(|r| &r.tenant == id)
            });
        }
        self.tenants.entry(tenant.to_owned()).or_default()
    }
}

/// Monotonic milliseconds for the request buckets (injectable under test).
pub(super) type QuotaClock = Arc<dyn Fn() -> u64 + Send + Sync>;
fn monotonic() -> QuotaClock {
    let start = std::time::Instant::now();
    Arc::new(move || u64::try_from(start.elapsed().as_millis()).unwrap_or(u64::MAX))
}

/// Live quota state shared by every route of one document server.
pub(super) struct Quotas {
    config: TenantConfig,
    service: Option<String>,
    directory: PathBuf,
    clock: Mutex<QuotaClock>,
    state: Mutex<State>,
}
impl Quotas {
    pub(super) fn new(config: TenantConfig, service: Option<String>, directory: &Path) -> Self {
        Self {
            config,
            service,
            directory: directory.to_path_buf(),
            clock: Mutex::new(monotonic()),
            state: Mutex::new(State::default()),
        }
    }
    fn state(&self) -> Result<MutexGuard<'_, State>> {
        self.state.lock().map_err(|_| Error::NeedsRecovery)
    }
    fn now(&self) -> u64 {
        self.clock.lock().map_or(0, |clock| clock())
    }
    pub(super) fn set_clock(&self, clock: QuotaClock) {
        if let Ok(mut current) = self.clock.lock() {
            *current = clock;
        }
    }
    pub(super) fn tenant_of(&self, principal: &str) -> String {
        self.config
            .members
            .get(principal)
            .cloned()
            .unwrap_or_else(|| format!("principal:{principal}"))
    }
    fn limits(&self, tenant: &str) -> TenantLimits {
        self.config.groups.get(tenant).copied().unwrap_or(self.config.defaults)
    }
    fn exempt(&self, principal: &str) -> bool {
        self.service.as_deref() == Some(principal)
    }
    fn refuse(state: &mut State, tenant: &str, quota: Quota, retry_after: u64) -> Refusal {
        state.tenant(tenant).refusals.count(quota);
        Refusal { quota, retry_after }
    }
    /// One token from `principal`'s tenant bucket (authenticated REST calls and socket opens).
    pub(super) fn admit_request(&self, principal: &str) -> std::result::Result<(), Refusal> {
        if self.exempt(principal) {
            return Ok(());
        }
        let tenant = self.tenant_of(principal);
        let limits = self.limits(&tenant);
        let now = self.now();
        let Ok(mut state) = self.state() else { return Ok(()) };
        let capacity = limits.request_burst.saturating_mul(UNITS_PER_REQUEST);
        let record = state.tenant(&tenant);
        let (units, at) = record.bucket.unwrap_or((capacity, now));
        let units = units
            .saturating_add(now.saturating_sub(at).saturating_mul(limits.requests_per_minute))
            .min(capacity);
        if units < UNITS_PER_REQUEST {
            record.bucket = Some((units, now));
            let wait = (UNITS_PER_REQUEST - units).div_ceil(limits.requests_per_minute);
            return Err(Self::refuse(
                &mut state,
                &tenant,
                Quota::Requests,
                wait.div_ceil(1000).max(1),
            ));
        }
        record.bucket = Some((units - UNITS_PER_REQUEST, now));
        if now.saturating_sub(record.window.0) >= WINDOW_MILLIS || record.window.1 == 0 {
            record.window = (now, 0);
        }
        record.window.1 += 1;
        Ok(())
    }
    /// Reserve a new room for `owner`'s tenant (room and byte quotas). Dropping the reservation
    /// without [`RoomReservation::commit`] releases it.
    pub(super) fn reserve_room(
        self: &Arc<Self>,
        room: &str,
        owner: &str,
    ) -> std::result::Result<RoomReservation, Refusal> {
        let tenant = self.tenant_of(owner);
        let limits = self.limits(&tenant);
        let Ok(mut state) = self.state() else {
            return Err(Refusal { quota: Quota::Rooms, retry_after: 0 });
        };
        // A concurrent creation of the same name holds it; the later file creation fails.
        if state.rooms.contains_key(room) {
            return Ok(RoomReservation {
                quotas: self.clone(),
                room: room.into(),
                committed: true,
            });
        }
        if !self.exempt(owner) {
            if state.room_count(&tenant) >= limits.max_rooms {
                return Err(Self::refuse(&mut state, &tenant, Quota::Rooms, 0));
            }
            if state.stored(&tenant) >= limits.max_stored_bytes {
                return Err(Self::refuse(&mut state, &tenant, Quota::Bytes, 0));
            }
        }
        state.rooms.insert(room.into(), RoomUsage { tenant, log_bytes: 0, asset_bytes: 0 });
        Ok(RoomReservation { quotas: self.clone(), room: room.into(), committed: false })
    }
    /// Track an opened room (start-up) without a quota check, and measure it.
    pub(super) fn track(&self, room: &str, owner: &str) {
        let tenant = self.tenant_of(owner);
        if let Ok(mut state) = self.state() {
            state.rooms.entry(room.into()).or_insert(RoomUsage {
                tenant,
                log_bytes: 0,
                asset_bytes: 0,
            });
        }
        self.refresh(room);
    }
    /// An archived room no longer counts.
    pub(super) fn forget(&self, room: &str) {
        if let Ok(mut state) = self.state() {
            state.rooms.remove(room);
        }
    }
    /// Refuse a storage-growing write into `room` once its owner tenant has reached
    /// `maxStoredBytes` (measured after earlier writes, so soft by at most one write).
    pub(super) fn admit_write(&self, room: &str) -> std::result::Result<(), Refusal> {
        let Ok(mut state) = self.state() else { return Ok(()) };
        let Some(tenant) = state.rooms.get(room).map(|r| r.tenant.clone()) else {
            return Ok(());
        };
        if state.stored(&tenant) >= self.limits(&tenant).max_stored_bytes {
            return Err(Self::refuse(&mut state, &tenant, Quota::Bytes, 0));
        }
        Ok(())
    }
    fn log_path(&self, room: &str) -> PathBuf {
        self.directory.join(format!("{room}.log"))
    }
    /// Re-measure the room log only (one `stat`), after socket and REST edits.
    pub(super) fn refresh_log(&self, room: &str) {
        let bytes = std::fs::metadata(self.log_path(room)).map_or(0, |m| m.len());
        if let Ok(mut state) = self.state()
            && let Some(usage) = state.rooms.get_mut(room)
        {
            usage.log_bytes = bytes;
        }
    }
    /// Re-measure the room log and its raster asset store. Blocking file-system walk.
    pub(super) fn refresh(&self, room: &str) {
        let assets = walk(&self.directory.join(format!("{room}.log.assets")), 0);
        self.refresh_log(room);
        if let Ok(mut state) = self.state()
            && let Some(usage) = state.rooms.get_mut(room)
        {
            usage.asset_bytes = assets;
        }
    }
    /// [`Quotas::refresh`] off the async workers.
    pub(super) async fn refresh_blocking(self: &Arc<Self>, room: &str) {
        let (quotas, room) = (self.clone(), room.to_owned());
        let _ = tokio::task::spawn_blocking(move || quotas.refresh(&room)).await;
    }
    /// Admit one room socket for `principal`: a request token, then a connection slot.
    pub(super) fn open_socket(
        self: &Arc<Self>,
        principal: &str,
    ) -> std::result::Result<SocketSlot, Refusal> {
        if self.exempt(principal) {
            return Ok(SocketSlot { quotas: self.clone(), tenant: None });
        }
        self.admit_request(principal)?;
        let tenant = self.tenant_of(principal);
        let limit = self.limits(&tenant).max_connections;
        let Ok(mut state) = self.state() else {
            return Err(Refusal { quota: Quota::Connections, retry_after: 0 });
        };
        let record = state.tenant(&tenant);
        if record.connections >= limit {
            return Err(Self::refuse(&mut state, &tenant, Quota::Connections, 0));
        }
        record.connections += 1;
        Ok(SocketSlot { quotas: self.clone(), tenant: Some(tenant) })
    }
    fn usage_of(&self, state: &State, tenant: &str, now: u64) -> Value {
        let record = state.tenants.get(tenant);
        let window = record
            .map(|r| r.window)
            .filter(|(start, count)| *count > 0 && now.saturating_sub(*start) < WINDOW_MILLIS)
            .map_or(0, |(_, count)| count);
        let refusals = record.map(|r| r.refusals).unwrap_or_default();
        json!({"format":"breditor/relay-tenant-usage","formatVersion":1,"tenant":tenant,
            "limits":self.limits(tenant).json(),
            "usage":{"rooms":state.room_count(tenant),"storedBytes":state.stored(tenant),
                "connections":record.map_or(0, |r| r.connections),"requestsInWindow":window},
            "refusals":{"rooms":refusals.rooms,"bytes":refusals.bytes,
                "connections":refusals.connections,"requests":refusals.requests}})
    }
    /// The caller's tenant usage.
    pub(super) fn usage(&self, principal: &str) -> Result<Value> {
        let tenant = self.tenant_of(principal);
        let now = self.now();
        let state = self.state()?;
        Ok(self.usage_of(&state, &tenant, now))
    }
    /// Every configured group and every tenant with tracked state, in id order.
    pub(super) fn all_usage(&self) -> Result<Value> {
        let now = self.now();
        let state = self.state()?;
        let mut ids: std::collections::BTreeSet<&str> =
            self.config.groups.keys().map(String::as_str).collect();
        ids.extend(state.tenants.keys().map(String::as_str));
        ids.extend(state.rooms.values().map(|r| r.tenant.as_str()));
        let tenants: Vec<Value> =
            ids.into_iter().map(|id| self.usage_of(&state, id, now)).collect();
        Ok(json!({"kind":"tenantUsage","tenants":tenants}))
    }
}

/// Sum of regular-file sizes below `path`, without following links.
fn walk(path: &Path, depth: usize) -> u64 {
    let Ok(entries) = std::fs::read_dir(path) else { return 0 };
    let mut total = 0_u64;
    for entry in entries.flatten() {
        let Ok(meta) = std::fs::symlink_metadata(entry.path()) else { continue };
        if meta.is_file() {
            total = total.saturating_add(meta.len());
        } else if meta.is_dir() && depth < MAX_WALK_DEPTH {
            total = total.saturating_add(walk(&entry.path(), depth + 1));
        }
    }
    total
}

/// A reserved room slot; released unless committed.
pub(super) struct RoomReservation {
    quotas: Arc<Quotas>,
    room: String,
    committed: bool,
}
impl RoomReservation {
    pub(super) fn commit(mut self) {
        self.committed = true;
    }
}
impl Drop for RoomReservation {
    fn drop(&mut self) {
        if !self.committed {
            self.quotas.forget(&self.room);
        }
    }
}

/// One admitted room socket; dropping it releases the tenant's connection slot.
pub(super) struct SocketSlot {
    quotas: Arc<Quotas>,
    tenant: Option<String>,
}
impl Drop for SocketSlot {
    fn drop(&mut self) {
        if let Some(tenant) = &self.tenant
            && let Ok(mut state) = self.quotas.state()
            && let Some(record) = state.tenants.get_mut(tenant)
        {
            record.connections = record.connections.saturating_sub(1);
        }
    }
}

/// The per-room view handed to the room's socket and asset routes.
pub(super) struct RoomHandle {
    pub quotas: Arc<Quotas>,
    pub room: String,
}
impl crate::server::RoomQuota for RoomHandle {
    fn open_socket(&self, principal: &str) -> std::result::Result<Box<dyn Send + Sync>, Value> {
        self.quotas
            .open_socket(principal)
            .map(|slot| Box::new(slot) as Box<dyn Send + Sync>)
            .map_err(|refusal| refusal.body())
    }
    fn admit_write(&self) -> std::result::Result<(), Value> {
        self.quotas.admit_write(&self.room).map_err(|refusal| refusal.body())
    }
    fn log_written(&self) {
        self.quotas.refresh_log(&self.room);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    fn quotas(raw: &str) -> Result<Arc<Quotas>> {
        let raw: RawTenants = serde_json::from_str(raw)?;
        Ok(Arc::new(Quotas::new(
            TenantConfig::compile(Some(raw))?,
            Some("service:documents".into()),
            &std::env::temp_dir(),
        )))
    }
    #[test]
    fn configuration_validates_and_merges_group_overrides() -> Result<()> {
        let config = TenantConfig::compile(None)?;
        assert_eq!(config.defaults, DEFAULTS);
        let raw: RawTenants = serde_json::from_str(
            r#"{"defaults":{"maxRooms":3},"groups":[{"id":"acme","principals":["alice","bob"],"limits":{"maxConnections":2}}]}"#,
        )?;
        let config = TenantConfig::compile(Some(raw))?;
        assert_eq!(config.defaults.max_rooms, 3);
        assert_eq!(config.groups["acme"].max_rooms, 3, "groups inherit the configured defaults");
        assert_eq!(config.groups["acme"].max_connections, 2);
        assert_eq!(config.members["bob"], "acme");
        for bad in [
            r#"{"unknown":1}"#,
            r#"{"defaults":{"maxRoom":1}}"#,
            r#"{"groups":[{"id":"a","principals":[],"extra":1}]}"#,
            r#"{"groups":[{"id":"Acme","principals":["a"]}]}"#,
            r#"{"groups":[{"id":"-a","principals":["a"]}]}"#,
            r#"{"groups":[{"id":"a","principals":["x"]},{"id":"a","principals":["y"]}]}"#,
            r#"{"groups":[{"id":"a","principals":["x"]},{"id":"b","principals":["x"]}]}"#,
            r#"{"groups":[{"id":"a","principals":["x","x"]}]}"#,
            r#"{"defaults":{"maxRooms":0}}"#,
            r#"{"defaults":{"maxRooms":257}}"#,
            r#"{"defaults":{"maxStoredBytes":4095}}"#,
            r#"{"defaults":{"maxConnections":4097}}"#,
            r#"{"defaults":{"requestsPerMinute":0}}"#,
            r#"{"defaults":{"requestBurst":100001}}"#,
        ] {
            let parsed = serde_json::from_str::<RawTenants>(bad)
                .map_err(Error::from)
                .and_then(|raw| TenantConfig::compile(Some(raw)));
            assert!(parsed.is_err(), "{bad}");
        }
        Ok(())
    }
    #[test]
    fn request_bucket_refuses_with_retry_after_and_refills_on_the_injected_clock() -> Result<()> {
        let quotas = quotas(r#"{"defaults":{"requestsPerMinute":60,"requestBurst":2}}"#)?;
        let now = Arc::new(AtomicU64::new(1_000));
        let clock = now.clone();
        quotas.set_clock(Arc::new(move || clock.load(Ordering::Relaxed)));
        quotas.admit_request("alice").map_err(|_| Error::Permission)?;
        quotas.admit_request("alice").map_err(|_| Error::Permission)?;
        let refused = quotas.admit_request("alice").err().ok_or(Error::Permission)?;
        assert_eq!(refused.body()["retryAfter"], json!(1));
        assert!(quotas.admit_request("bob").is_ok(), "another tenant has its own bucket");
        assert!(quotas.admit_request("service:documents").is_ok());
        now.fetch_add(999, Ordering::Relaxed);
        assert!(quotas.admit_request("alice").is_err());
        now.fetch_add(1, Ordering::Relaxed);
        assert!(quotas.admit_request("alice").is_ok());
        let usage = quotas.usage("alice")?;
        assert_eq!(usage["refusals"]["requests"], json!(2));
        assert_eq!(usage["usage"]["requestsInWindow"], json!(3));
        Ok(())
    }
}
