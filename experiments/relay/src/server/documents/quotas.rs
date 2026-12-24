//! Per-tenant quotas and abuse limits for the document server: live rooms, stored bytes,
//! concurrent room sockets and an authenticated request-rate token bucket, with cumulative
//! refusal counters.
//!
//! A tenant is either a configured group of principals or, for every other principal, a
//! single-member tenant named `principal:<subject>`. The service principal is exempt from the
//! request-rate, connection and room-creation quotas of its own calls; storage is always charged
//! to the room owner's tenant, whoever writes.
//!
//! Rate quotas beyond requests (all token buckets, all `429 rate_limited` with `Retry-After`):
//! socket text messages (`messagesPerMinute`/`messageBurst`), socket text message bytes
//! (`messageBytesPerMinute`/`messageByteBurst`), room creations
//! (`roomCreationsPerHour`/`roomCreationBurst`) and supervised decode-worker failures
//! (`workerFailuresPerHour`/`workerFailureBurst`; a tenant whose inputs keep crashing or hanging
//! workers is refused further decode work until a token refills).
//!
//! Stored bytes are the room logs plus their raster stores. Every storage-changing path
//! re-measures its room as soon as the change is durable (socket and REST writes, version catalog
//! enabling and publication, automatic snapshots, host `with_room` transactions with one `stat` of
//! the log; raster uploads and retention sweeps with a walk of the raster store off the async
//! workers), so the figure always equals a cold-start measurement of the same files.
//!
//! Without a `tenants` block nothing is enforced (usage and counters are still reported), so
//! configurations written before tenants existed keep their behaviour.
use super::config::{bounded, principals};
use crate::server::abuse::{MESSAGE_BYTES, MIN_BYTE_BURST};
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
const MINUTE_MILLIS: u64 = 60_000;
const HOUR_MILLIS: u64 = 3_600_000;
/// Fixed window behind `usage.requestsInWindow`.
const WINDOW_MILLIS: u64 = 60_000;
/// Tenant records kept; beyond it the least recently used records without live sockets or owned
/// rooms are forgotten, `EVICTION_BATCH` at a time.
const MAX_TRACKED_TENANTS: usize = 16_384;
const EVICTION_BATCH: usize = MAX_TRACKED_TENANTS / 8;
const MAX_GROUPS: usize = 256;
/// Asset stores are shallow; deeper entries are not walked (and not counted).
const MAX_WALK_DEPTH: usize = 4;
const MIB: u64 = 1024 * 1024;
const MAX_MESSAGE_BYTES_PER_MINUTE: u64 = 64 * 1024 * MIB;
const MAX_MESSAGE_BYTE_BURST: u64 = 4 * 1024 * MIB;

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
    messages_per_minute: Option<u64>,
    message_burst: Option<u64>,
    message_bytes_per_minute: Option<u64>,
    message_byte_burst: Option<u64>,
    room_creations_per_hour: Option<u64>,
    room_creation_burst: Option<u64>,
    worker_failures_per_hour: Option<u64>,
    worker_failure_burst: Option<u64>,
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
    pub messages_per_minute: u64,
    pub message_burst: u64,
    pub message_bytes_per_minute: u64,
    pub message_byte_burst: u64,
    pub room_creations_per_hour: u64,
    pub room_creation_burst: u64,
    pub worker_failures_per_hour: u64,
    pub worker_failure_burst: u64,
}
/// Built-in defaults once a `tenants` block exists (`max_rooms` becomes the global `maxRooms`).
const DEFAULTS: TenantLimits = TenantLimits {
    max_rooms: 256,
    max_stored_bytes: 1024 * 1024 * 1024,
    max_connections: 256,
    requests_per_minute: 1200,
    request_burst: 600,
    messages_per_minute: 12_000,
    message_burst: 2_000,
    message_bytes_per_minute: 256 * MIB,
    message_byte_burst: 64 * MIB,
    room_creations_per_hour: 120,
    room_creation_burst: 32,
    worker_failures_per_hour: 60,
    worker_failure_burst: 8,
};
/// The range maxima, reported (but not enforced) without a `tenants` block.
const UNENFORCED: TenantLimits = TenantLimits {
    max_rooms: 256,
    max_stored_bytes: 1 << 40,
    max_connections: 4096,
    requests_per_minute: 100_000,
    request_burst: 100_000,
    messages_per_minute: 1_000_000,
    message_burst: 100_000,
    message_bytes_per_minute: MAX_MESSAGE_BYTES_PER_MINUTE,
    message_byte_burst: MAX_MESSAGE_BYTE_BURST,
    room_creations_per_hour: 100_000,
    room_creation_burst: 256,
    worker_failures_per_hour: 100_000,
    worker_failure_burst: 1_000,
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
            messages_per_minute: bounded(
                raw.messages_per_minute,
                base.messages_per_minute,
                1,
                1_000_000,
            )?,
            message_burst: bounded(raw.message_burst, base.message_burst, 1, 100_000)?,
            message_bytes_per_minute: bounded(
                raw.message_bytes_per_minute,
                base.message_bytes_per_minute,
                MIB,
                MAX_MESSAGE_BYTES_PER_MINUTE,
            )?,
            message_byte_burst: bounded(
                raw.message_byte_burst,
                base.message_byte_burst,
                MIN_BYTE_BURST,
                MAX_MESSAGE_BYTE_BURST,
            )?,
            room_creations_per_hour: bounded(
                raw.room_creations_per_hour,
                base.room_creations_per_hour,
                1,
                100_000,
            )?,
            room_creation_burst: bounded(
                raw.room_creation_burst,
                base.room_creation_burst,
                1,
                256,
            )?,
            worker_failures_per_hour: bounded(
                raw.worker_failures_per_hour,
                base.worker_failures_per_hour,
                1,
                100_000,
            )?,
            worker_failure_burst: bounded(
                raw.worker_failure_burst,
                base.worker_failure_burst,
                1,
                1_000,
            )?,
        })
    }
    fn json(&self) -> Value {
        json!({"maxRooms":self.max_rooms,"maxStoredBytes":self.max_stored_bytes,
            "maxConnections":self.max_connections,"requestsPerMinute":self.requests_per_minute,
            "requestBurst":self.request_burst,"messagesPerMinute":self.messages_per_minute,
            "messageBurst":self.message_burst,
            "messageBytesPerMinute":self.message_bytes_per_minute,
            "messageByteBurst":self.message_byte_burst,
            "roomCreationsPerHour":self.room_creations_per_hour,
            "roomCreationBurst":self.room_creation_burst,
            "workerFailuresPerHour":self.worker_failures_per_hour,
            "workerFailureBurst":self.worker_failure_burst})
    }
}

/// Compiled `tenants` configuration.
#[derive(Clone, Debug)]
pub(super) struct TenantConfig {
    /// `false` without a `tenants` block: nothing is refused, usage is still counted.
    pub enforced: bool,
    pub defaults: TenantLimits,
    pub groups: BTreeMap<String, TenantLimits>,
    /// Principal → group id.
    pub members: BTreeMap<String, String>,
}
impl TenantConfig {
    /// # Errors
    /// Unknown fields (at parse), out-of-range limits, invalid or duplicate group ids, invalid
    /// principals, or a principal listed in two groups.
    pub(super) fn compile(raw: Option<RawTenants>, global_max_rooms: usize) -> Result<Self> {
        let Some(raw) = raw else {
            let defaults = TenantLimits { max_rooms: global_max_rooms, ..UNENFORCED };
            return Ok(Self {
                enforced: false,
                defaults,
                groups: BTreeMap::new(),
                members: BTreeMap::new(),
            });
        };
        let base = TenantLimits { max_rooms: global_max_rooms, ..DEFAULTS };
        let defaults = TenantLimits::compile(raw.defaults, base)?;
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
        Ok(Self { enforced: true, defaults, groups, members })
    }
}

/// Which quota refused.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Quota {
    Rooms,
    Bytes,
    Connections,
    Requests,
    Messages,
    MessageBytes,
    RoomCreations,
    WorkerFailures,
}
impl Quota {
    fn name(self) -> &'static str {
        match self {
            Self::Rooms => "rooms",
            Self::Bytes => "bytes",
            Self::Connections => "connections",
            Self::Requests => "requests",
            Self::Messages => "messages",
            Self::MessageBytes => MESSAGE_BYTES,
            Self::RoomCreations => "roomCreations",
            Self::WorkerFailures => "workerFailures",
        }
    }
    /// Token-bucket quotas answer `429 rate_limited` with `retryAfter`.
    fn rate(self) -> bool {
        matches!(
            self,
            Self::Requests
                | Self::Messages
                | Self::MessageBytes
                | Self::RoomCreations
                | Self::WorkerFailures
        )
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
        if self.quota.rate() {
            json!({"kind":"error","code":"rate_limited","quota":self.quota.name(),
                "retryAfter":self.retry_after})
        } else {
            json!({"kind":"error","code":"quota_exceeded","quota":self.quota.name()})
        }
    }
    pub(super) fn response(&self) -> Response {
        let status =
            if self.quota.rate() { StatusCode::TOO_MANY_REQUESTS } else { StatusCode::FORBIDDEN };
        let mut response = super::reply(status, &self.body());
        if self.quota.rate() {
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
    messages: u64,
    message_bytes: u64,
    room_creations: u64,
    worker_failures: u64,
    /// Supervised decode workers that crashed or hung on this tenant's input (not refusals).
    failed_workers: u64,
}
impl Refusals {
    fn count(&mut self, quota: Quota) {
        let counter = match quota {
            Quota::Rooms => &mut self.rooms,
            Quota::Bytes => &mut self.bytes,
            Quota::Connections => &mut self.connections,
            Quota::Requests => &mut self.requests,
            Quota::Messages => &mut self.messages,
            Quota::MessageBytes => &mut self.message_bytes,
            Quota::RoomCreations => &mut self.room_creations,
            Quota::WorkerFailures => &mut self.worker_failures,
        };
        *counter = counter.saturating_add(1);
    }
}
/// One token bucket: `(units, clock reading)`, `None` while full. A token is `period` units and
/// `rate` units refill per millisecond, so `rate` tokens refill per `period`.
#[derive(Default, Clone, Copy)]
struct Bucket(Option<(u64, u64)>);
impl Bucket {
    fn units(self, burst: u64, rate: u64, period: u64, now: u64, enforced: bool) -> u64 {
        let capacity = burst.saturating_mul(period);
        match self.0 {
            Some((units, at)) if enforced => {
                units.saturating_add(now.saturating_sub(at).saturating_mul(rate)).min(capacity)
            }
            _ => capacity,
        }
    }
    /// Check for a token (and take it when `spend`); `Err(retry_after_seconds)` when empty.
    fn take(
        &mut self,
        shape: (u64, u64, u64),
        now: u64,
        enforced: bool,
        spend: bool,
    ) -> std::result::Result<(), u64> {
        self.take_many(shape, 1, now, enforced, spend)
    }
    /// [`Bucket::take`] for `tokens` tokens at once (all or none).
    fn take_many(
        &mut self,
        (burst, rate, period): (u64, u64, u64),
        tokens: u64,
        now: u64,
        enforced: bool,
        spend: bool,
    ) -> std::result::Result<(), u64> {
        let units = self.units(burst, rate, period, now, enforced);
        let cost = tokens.saturating_mul(period);
        if units < cost {
            self.0 = Some((units, now));
            let wait = (cost - units).div_ceil(rate);
            return Err(wait.div_ceil(1000).max(1));
        }
        self.0 = Some((if spend { units - cost } else { units }, now));
        Ok(())
    }
    /// Spend one token even when empty (the bucket floors at zero).
    fn charge(&mut self, (burst, rate, period): (u64, u64, u64), now: u64, enforced: bool) {
        let units = self.units(burst, rate, period, now, enforced);
        self.0 = Some((units.saturating_sub(period), now));
    }
}
#[derive(Default)]
struct TenantState {
    /// `State::tick` at the last use, for least-recently-used eviction.
    used: u64,
    connections: usize,
    /// Bucket units and the clock reading they were computed at; `None` is a full bucket.
    bucket: Option<(u64, u64)>,
    window: (u64, u64),
    refusals: Refusals,
    messages: Bucket,
    message_bytes: Bucket,
    creations: Bucket,
    worker_failures: Bucket,
}
struct RoomUsage {
    /// Which reservation (or tracking) inserted this record; a reservation only ever releases
    /// its own.
    generation: u64,
    tenant: String,
    log_bytes: u64,
    asset_bytes: u64,
}
#[derive(Default)]
struct State {
    rooms: BTreeMap<String, RoomUsage>,
    tenants: BTreeMap<String, TenantState>,
    /// Every tenant's refusals and charged worker failures since the server opened. Unlike a
    /// tenant record these are never evicted, so they only grow (operator metrics).
    totals: Refusals,
    tick: u64,
    generation: u64,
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
            self.evict();
        }
        self.tick += 1;
        let record = self.tenants.entry(tenant.to_owned()).or_default();
        record.used = self.tick;
        record
    }
    /// Forget the least recently used batch of records that hold no live socket and own no
    /// live room (their room and byte usage is derived from `rooms` anyway). One pass over the
    /// records and rooms per `EVICTION_BATCH` new tenants keeps the cost amortized.
    fn evict(&mut self) {
        let owners: std::collections::BTreeSet<&str> =
            self.rooms.values().map(|r| r.tenant.as_str()).collect();
        let mut idle: Vec<(u64, String)> = self
            .tenants
            .iter()
            .filter(|(id, record)| record.connections == 0 && !owners.contains(id.as_str()))
            .map(|(id, record)| (record.used, id.clone()))
            .collect();
        let batch = EVICTION_BATCH.min(idle.len());
        if batch == 0 {
            return;
        }
        idle.select_nth_unstable(batch - 1);
        for (_, id) in idle.into_iter().take(batch) {
            self.tenants.remove(&id);
        }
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
    fn enforced(&self) -> bool {
        self.config.enforced
    }
    fn refuse(state: &mut State, tenant: &str, quota: Quota, retry_after: u64) -> Refusal {
        state.tenant(tenant).refusals.count(quota);
        state.totals.count(quota);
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
        let enforced = self.enforced();
        let record = state.tenant(&tenant);
        let (units, at) = record.bucket.unwrap_or((capacity, now));
        let units = if enforced { units } else { capacity };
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
    /// Reserve a new room for `owner`'s tenant (room and byte quotas). `Ok(None)`: the name is
    /// already reserved or served (`409 room_exists`). Dropping the reservation without
    /// [`RoomReservation::commit`] releases exactly the record it inserted.
    pub(super) fn reserve_room(
        self: &Arc<Self>,
        room: &str,
        owner: &str,
    ) -> std::result::Result<Option<RoomReservation>, Refusal> {
        let tenant = self.tenant_of(owner);
        let limits = self.limits(&tenant);
        let Ok(mut state) = self.state() else {
            return Err(Refusal { quota: Quota::Rooms, retry_after: 0 });
        };
        if state.rooms.contains_key(room) {
            return Ok(None);
        }
        if self.enforced() && !self.exempt(owner) {
            if state.room_count(&tenant) >= limits.max_rooms {
                return Err(Self::refuse(&mut state, &tenant, Quota::Rooms, 0));
            }
            if state.stored(&tenant) >= limits.max_stored_bytes {
                return Err(Self::refuse(&mut state, &tenant, Quota::Bytes, 0));
            }
            let now = self.now();
            let shape = (limits.room_creation_burst, limits.room_creations_per_hour, HOUR_MILLIS);
            if let Err(wait) = state.tenant(&tenant).creations.take(shape, now, true, true) {
                return Err(Self::refuse(&mut state, &tenant, Quota::RoomCreations, wait));
            }
        }
        state.generation += 1;
        let generation = state.generation;
        state
            .rooms
            .insert(room.into(), RoomUsage { generation, tenant, log_bytes: 0, asset_bytes: 0 });
        Ok(Some(RoomReservation {
            quotas: self.clone(),
            room: room.into(),
            generation,
            committed: false,
        }))
    }
    /// Track a room about to be served, charged to its real owner's tenant (a reservation's
    /// record is kept, with its tenant set from the room itself), and measure it.
    pub(super) fn track(&self, room: &str, owner: &str) {
        let tenant = self.tenant_of(owner);
        if let Ok(mut state) = self.state() {
            state.generation += 1;
            let generation = state.generation;
            state
                .rooms
                .entry(room.into())
                .and_modify(|usage| usage.tenant.clone_from(&tenant))
                .or_insert(RoomUsage { generation, tenant, log_bytes: 0, asset_bytes: 0 });
        }
        self.refresh(room);
    }
    /// Release a reservation's own record, never one another caller inserted since.
    fn release(&self, room: &str, generation: u64) {
        if let Ok(mut state) = self.state()
            && state.rooms.get(room).is_some_and(|usage| usage.generation == generation)
        {
            state.rooms.remove(room);
        }
    }
    /// An archived room no longer counts.
    pub(super) fn forget(&self, room: &str) {
        if let Ok(mut state) = self.state() {
            state.rooms.remove(room);
        }
    }
    /// Refuse a storage-growing write into `room` once its owner tenant has reached
    /// `maxStoredBytes` (measured after earlier writes; see the module docs). Fails closed for
    /// a room the quotas do not track (an archived room an in-flight request still holds).
    pub(super) fn admit_write(&self, room: &str) -> std::result::Result<(), Refusal> {
        if !self.enforced() {
            return Ok(());
        }
        let bytes = Refusal { quota: Quota::Bytes, retry_after: 0 };
        let Ok(mut state) = self.state() else { return Err(bytes) };
        let Some(tenant) = state.rooms.get(room).map(|r| r.tenant.clone()) else {
            return Err(bytes);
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
        let enforced = self.enforced();
        let record = state.tenant(&tenant);
        if enforced && record.connections >= limit {
            return Err(Self::refuse(&mut state, &tenant, Quota::Connections, 0));
        }
        record.connections += 1;
        Ok(SocketSlot { quotas: self.clone(), tenant: Some(tenant) })
    }
    /// One token from `principal`'s tenant socket-message bucket and `bytes` tokens from its
    /// socket-byte bucket, both or neither (the message bucket is checked first).
    pub(super) fn admit_message(
        &self,
        principal: &str,
        bytes: usize,
    ) -> std::result::Result<(), Refusal> {
        if self.exempt(principal) {
            return Ok(());
        }
        let tenant = self.tenant_of(principal);
        let limits = self.limits(&tenant);
        let now = self.now();
        let Ok(mut state) = self.state() else { return Ok(()) };
        let shape = (limits.message_burst, limits.messages_per_minute, MINUTE_MILLIS);
        let byte_shape =
            (limits.message_byte_burst, limits.message_bytes_per_minute, MINUTE_MILLIS);
        let bytes = u64::try_from(bytes).unwrap_or(u64::MAX);
        let enforced = self.enforced();
        let record = state.tenant(&tenant);
        if let Err(wait) = record.messages.take(shape, now, enforced, false) {
            return Err(Self::refuse(&mut state, &tenant, Quota::Messages, wait));
        }
        if let Err(wait) = record.message_bytes.take_many(byte_shape, bytes, now, enforced, true) {
            return Err(Self::refuse(&mut state, &tenant, Quota::MessageBytes, wait));
        }
        let _ = record.messages.take(shape, now, enforced, true);
        Ok(())
    }
    fn worker_shape(limits: TenantLimits) -> (u64, u64, u64) {
        (limits.worker_failure_burst, limits.worker_failures_per_hour, HOUR_MILLIS)
    }
    /// Refuse decode work for `principal`'s tenant while its worker-failure bucket is empty.
    pub(super) fn admit_worker(&self, principal: &str) -> std::result::Result<(), Refusal> {
        if self.exempt(principal) || !self.enforced() {
            return Ok(());
        }
        let tenant = self.tenant_of(principal);
        let shape = Self::worker_shape(self.limits(&tenant));
        let now = self.now();
        let Ok(mut state) = self.state() else { return Ok(()) };
        if let Err(wait) = state.tenant(&tenant).worker_failures.take(shape, now, true, false) {
            return Err(Self::refuse(&mut state, &tenant, Quota::WorkerFailures, wait));
        }
        Ok(())
    }
    /// A supervised decode worker crashed or hung on `principal`'s input: spend one token.
    pub(super) fn worker_failed(&self, principal: &str) {
        if self.exempt(principal) {
            return;
        }
        let tenant = self.tenant_of(principal);
        let shape = Self::worker_shape(self.limits(&tenant));
        let now = self.now();
        let enforced = self.enforced();
        if let Ok(mut state) = self.state() {
            let record = state.tenant(&tenant);
            record.worker_failures.charge(shape, now, enforced);
            record.refusals.failed_workers = record.refusals.failed_workers.saturating_add(1);
            state.totals.failed_workers = state.totals.failed_workers.saturating_add(1);
        }
    }
    /// Server-wide aggregates for the operator metrics: no tenant, principal or room is named.
    pub(super) fn metrics(&self) -> Result<QuotaMetrics> {
        let state = self.state()?;
        let t = state.totals;
        Ok(QuotaMetrics {
            refusals: [
                ("rooms", t.rooms),
                ("bytes", t.bytes),
                ("connections", t.connections),
                ("requests", t.requests),
                ("messages", t.messages),
                ("message_bytes", t.message_bytes),
                ("room_creations", t.room_creations),
                ("worker_failures", t.worker_failures),
            ],
            failed_workers: t.failed_workers,
            stored_bytes: state.rooms.values().fold(0_u64, |sum, r| {
                sum.saturating_add(r.log_bytes).saturating_add(r.asset_bytes)
            }),
            tenant_connections: state.tenants.values().fold(0_u64, |sum, r| {
                sum.saturating_add(u64::try_from(r.connections).unwrap_or(u64::MAX))
            }),
            tracked_tenants: u64::try_from(state.tenants.len()).unwrap_or(u64::MAX),
        })
    }
    fn usage_of(&self, state: &State, tenant: &str, now: u64) -> Value {
        let record = state.tenants.get(tenant);
        let window = record
            .map(|r| r.window)
            .filter(|(start, count)| *count > 0 && now.saturating_sub(*start) < WINDOW_MILLIS)
            .map_or(0, |(_, count)| count);
        let refusals = record.map(|r| r.refusals).unwrap_or_default();
        json!({"format":"breditor/relay-tenant-usage","formatVersion":1,"tenant":tenant,
            "enforced":self.enforced(),"limits":self.limits(tenant).json(),
            "usage":{"rooms":state.room_count(tenant),"storedBytes":state.stored(tenant),
                "connections":record.map_or(0, |r| r.connections),"requestsInWindow":window},
            "refusals":{"rooms":refusals.rooms,"bytes":refusals.bytes,
                "connections":refusals.connections,"requests":refusals.requests},
            "abuse":{"refusals":{"messages":refusals.messages,
                "messageBytes":refusals.message_bytes,
                "roomCreations":refusals.room_creations,"workerFailures":refusals.worker_failures},
                "failedWorkers":refusals.failed_workers}})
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

/// [`Quotas::metrics`]: refusal totals by quota (a closed set of names) and usage aggregates.
#[derive(Clone, Copy, Debug)]
pub(in crate::server) struct QuotaMetrics {
    /// Refusals per quota since the server opened, in a fixed order.
    pub refusals: [(&'static str, u64); 8],
    /// Supervised worker failures charged to a tenant since the server opened.
    pub failed_workers: u64,
    /// Room logs plus raster stores, as charged to tenants.
    pub stored_bytes: u64,
    /// Room sockets held by tenants.
    pub tenant_connections: u64,
    /// Tenant records currently tracked (bounded by the eviction limit).
    pub tracked_tenants: u64,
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
    generation: u64,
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
            self.quotas.release(&self.room, self.generation);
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
    fn admit_request(&self, principal: &str) -> std::result::Result<(), Response> {
        self.quotas.admit_request(principal).map_err(|refusal| refusal.response())
    }
    fn admit_upload(&self) -> std::result::Result<(), Response> {
        self.quotas.admit_write(&self.room).map_err(|refusal| refusal.response())
    }
    fn log_written(&self) {
        self.quotas.refresh_log(&self.room);
    }
    fn admit_message(&self, principal: &str, bytes: usize) -> std::result::Result<(), Value> {
        self.quotas.admit_message(principal, bytes).map_err(|refusal| refusal.body())
    }
    fn admit_worker(&self, principal: &str) -> std::result::Result<(), Value> {
        self.quotas.admit_worker(principal).map_err(|refusal| refusal.body())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    fn quotas(raw: &str) -> Result<Arc<Quotas>> {
        let raw: RawTenants = serde_json::from_str(raw)?;
        Ok(Arc::new(Quotas::new(
            TenantConfig::compile(Some(raw), 64)?,
            Some("service:documents".into()),
            &std::env::temp_dir(),
        )))
    }
    #[test]
    fn configuration_validates_and_merges_group_overrides() -> Result<()> {
        let config = TenantConfig::compile(None, 70)?;
        assert!(!config.enforced);
        assert_eq!(config.defaults, TenantLimits { max_rooms: 70, ..UNENFORCED });
        let config = TenantConfig::compile(Some(RawTenants::default()), 70)?;
        assert!(config.enforced);
        assert_eq!(config.defaults, TenantLimits { max_rooms: 70, ..DEFAULTS });
        let raw: RawTenants = serde_json::from_str(
            r#"{"defaults":{"maxRooms":3},"groups":[{"id":"acme","principals":["alice","bob"],"limits":{"maxConnections":2}}]}"#,
        )?;
        let config = TenantConfig::compile(Some(raw), 64)?;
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
            r#"{"defaults":{"messageBurst":0}}"#,
            r#"{"defaults":{"messagesPerMinute":1000001}}"#,
            r#"{"defaults":{"roomCreationBurst":257}}"#,
            r#"{"defaults":{"roomCreationsPerHour":0}}"#,
            r#"{"defaults":{"workerFailureBurst":1001}}"#,
            r#"{"defaults":{"workerFailuresPerHour":0}}"#,
            r#"{"defaults":{"messageBytesPerMinute":1048575}}"#,
            r#"{"defaults":{"messageBytesPerMinute":68719476737}}"#,
            r#"{"defaults":{"messageByteBurst":6291455}}"#,
            r#"{"defaults":{"messageByteBurst":4294967297}}"#,
        ] {
            let parsed = serde_json::from_str::<RawTenants>(bad)
                .map_err(Error::from)
                .and_then(|raw| TenantConfig::compile(Some(raw), 64));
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
    #[test]
    fn message_byte_bucket_refuses_without_spending_messages_and_refills() -> Result<()> {
        let mib = 1024 * 1024;
        let quotas = quotas(&format!(
            r#"{{"defaults":{{"messageBytesPerMinute":{},"messageByteBurst":{}}}}}"#,
            6 * mib,
            6 * mib
        ))?;
        let now = Arc::new(AtomicU64::new(0));
        let clock = now.clone();
        quotas.set_clock(Arc::new(move || clock.load(Ordering::Relaxed)));
        let six = usize::try_from(6 * mib).map_err(|_| Error::Permission)?;
        // Under the limit: the whole burst in two messages; an empty message costs nothing.
        assert!(quotas.admit_message("alice", six - 10).is_ok());
        assert!(quotas.admit_message("alice", 10).is_ok());
        assert!(quotas.admit_message("alice", 0).is_ok());
        // Over it: refused with the whole seconds until the message fits (1 MiB refills in 10 s).
        let refused = quotas.admit_message("alice", usize::try_from(mib).unwrap_or(0));
        let body = refused.err().ok_or(Error::Permission)?.body();
        assert_eq!(
            body,
            json!({"kind":"error","code":"rate_limited","quota":"messageBytes","retryAfter":10})
        );
        // Another tenant and the service principal are unaffected.
        assert!(quotas.admit_message("bob", six).is_ok());
        assert!(quotas.admit_message("service:documents", six).is_ok());
        // Recovery on the injected clock.
        now.store(9_999, Ordering::Relaxed);
        assert!(quotas.admit_message("alice", usize::try_from(mib).unwrap_or(0)).is_err());
        now.store(10_000, Ordering::Relaxed);
        assert!(quotas.admit_message("alice", usize::try_from(mib).unwrap_or(0)).is_ok());
        let usage = quotas.usage("alice")?;
        assert_eq!(usage["abuse"]["refusals"]["messageBytes"], json!(2));
        assert_eq!(usage["abuse"]["refusals"]["messages"], json!(0));
        assert_eq!(usage["limits"]["messageByteBurst"], json!(6 * mib));
        // A byte refusal does not spend a message token, and a message refusal no bytes.
        let strict = self::quotas(r#"{"defaults":{"messageBurst":1}}"#)?;
        strict.set_clock(Arc::new(|| 0));
        assert!(strict.admit_message("alice", usize::MAX).is_err());
        assert!(strict.admit_message("alice", 1).is_ok());
        let refused = strict.admit_message("alice", 1).err().ok_or(Error::Permission)?;
        assert_eq!(refused.body()["quota"], json!("messages"));
        Ok(())
    }
    #[test]
    fn a_failed_reservation_releases_only_its_own_record() -> Result<()> {
        let quotas = quotas(r#"{"defaults":{"maxRooms":1}}"#)?;
        let first = quotas.reserve_room("notes", "alice").map_err(|_| Error::Permission)?;
        assert!(first.is_some());
        // The same name cannot be reserved twice (the caller answers `409 room_exists`).
        assert!(quotas.reserve_room("notes", "bob").map_err(|_| Error::Permission)?.is_none());
        // The winner is served: tracked under its real owner, then committed.
        quotas.track("notes", "alice");
        if let Some(first) = first {
            first.commit();
        }
        assert_eq!(quotas.usage("alice")?["usage"]["rooms"], json!(1));
        assert!(quotas.admit_write("notes").is_ok());
        // A stale reservation for an archived-then-recreated name never removes the new record.
        let stale = quotas.reserve_room("other", "bob").map_err(|_| Error::Permission)?;
        quotas.forget("other");
        quotas.track("other", "bob");
        drop(stale);
        assert_eq!(quotas.usage("bob")?["usage"]["rooms"], json!(1));
        // Unknown rooms fail closed.
        assert!(quotas.admit_write("missing").is_err());
        // The room quota refuses the owner's second room.
        let refused = quotas.reserve_room("more", "alice").err().ok_or(Error::Permission)?;
        assert_eq!(refused.body()["quota"], json!("rooms"));
        Ok(())
    }
    #[test]
    fn the_service_principal_is_exempt_and_nothing_is_enforced_without_tenants() -> Result<()> {
        let strict = quotas(r#"{"defaults":{"maxRooms":1,"maxConnections":1,"requestBurst":1}}"#)?;
        strict.set_clock(Arc::new(|| 0));
        let service = "service:documents";
        for _ in 0..3 {
            assert!(strict.admit_request(service).is_ok());
        }
        let _sockets = (strict.open_socket(service), strict.open_socket(service));
        assert!(strict.open_socket(service).is_ok());
        assert!(strict.reserve_room("a", service).map_err(|_| Error::Permission)?.is_some());
        assert!(strict.reserve_room("b", service).map_err(|_| Error::Permission)?.is_some());
        let open =
            Arc::new(Quotas::new(TenantConfig::compile(None, 64)?, None, &std::env::temp_dir()));
        open.set_clock(Arc::new(|| 0));
        for _ in 0..1000 {
            assert!(open.admit_request("alice").is_ok());
        }
        let sockets: Vec<_> = (0..300).map(|_| open.open_socket("alice")).collect();
        assert!(sockets.iter().all(std::result::Result::is_ok));
        let usage = open.usage("alice")?;
        assert_eq!(
            (usage["enforced"].clone(), usage["usage"]["connections"].clone()),
            (json!(false), json!(300))
        );
        Ok(())
    }
    #[test]
    fn eviction_keeps_the_record_cap_and_spares_live_sockets_and_owners() -> Result<()> {
        let quotas = quotas(r#"{"defaults":{"requestBurst":1}}"#)?;
        quotas.set_clock(Arc::new(|| 0));
        let _socket = quotas.open_socket("holder").map_err(|_| Error::Permission)?;
        quotas.track("owned", "owner");
        let _ = quotas.admit_request("refused");
        let _ = quotas.admit_request("refused");
        for n in 0..MAX_TRACKED_TENANTS + 10 {
            let _ = quotas.admit_request(&format!("p{n}"));
        }
        let state = quotas.state()?;
        assert!(state.tenants.len() <= MAX_TRACKED_TENANTS);
        assert!(state.tenants.contains_key("principal:holder"));
        assert!(!state.tenants.contains_key("principal:refused"), "refusals do not pin a record");
        assert!(state.tenants.contains_key(&format!("principal:p{}", MAX_TRACKED_TENANTS + 9)));
        Ok(())
    }
}
