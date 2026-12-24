//! Opt-in multi-room document server: authenticated REST reads, room creation/archival, bounded
//! server-side content injection through native shared commands, and signed webhooks.
//!
//! Nothing here is reachable from the existing single-room routers. A host must explicitly build a
//! [`DocumentServer`] from a `breditor/relay-document-api` V1 configuration; every capability in
//! that file defaults to off. Each room keeps its original [`Host`] authority, serialized room
//! transactions, writer leases, WebSocket protocol and asset store.
// Handlers short-circuit with an already-rendered HTTP response; boxing it buys nothing here.
#![allow(clippy::result_large_err)]
mod agent;
mod audit;
mod config;
mod envelope;
mod export;
mod image_urls;
mod injection;
mod isolation;
mod outbox;
mod quotas;
pub(in crate::server) use quotas::QuotaMetrics;
mod retention;
mod snapshots;
mod watch;
mod webhooks;

use super::{
    Authentication, DocumentTrafficBudget, HOST_CONNECTIONS, Host, RasterWorkerMonitor,
    continued_assets::HttpRasterStore,
    create_shared_host, http,
    identity::{IdentityAdapter, IdentityGate, RevocationCheck},
    raster_worker::Worker,
};
use crate::{Error, Result, Role, Room, assets::AssetStore};
use axum::{
    Router,
    body::Bytes,
    extract::{DefaultBodyLimit, FromRequest, Path, Request, State, WebSocketUpgrade},
    http::{HeaderMap, StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::get,
};
use breditor_collab_feasibility::rich_replica::Command;
pub use config::DocumentServerConfiguration;
#[doc(hidden)]
pub use isolation::run_decode_worker;
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Value, json};
pub use snapshots::AutomaticSnapshotCounters;
use std::{
    collections::BTreeMap,
    path::{Path as FsPath, PathBuf},
    sync::{Arc, Mutex, RwLock},
};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};
pub use webhooks::{WEBHOOK_SIGNATURE_HEADER, sign_webhook, verify_webhook_signature};

#[derive(Clone)]
struct Entry {
    host: Host,
    /// The room log's retained size, read without the room lock (operator metrics).
    log: crate::LogUsageHandle,
    service: Option<Arc<Mutex<injection::ServiceWriter>>>,
    stop: Arc<tokio::sync::watch::Sender<bool>>,
}
impl Entry {
    fn serving(&self) -> bool {
        !*self.stop.borrow()
    }
}
struct Inner {
    directory: PathBuf,
    authentication: Arc<Authentication>,
    config: DocumentServerConfiguration,
    rooms: RwLock<BTreeMap<String, Entry>>,
    creation: Mutex<()>,
    webhooks: webhooks::Webhooks,
    _workers: webhooks::Workers,
    operations: Arc<Semaphore>,
    traffic: DocumentTrafficBudget,
    raster_worker: Option<Arc<Worker>>,
    record_admissions: bool,
    audit: audit::AuditLog,
    /// Bounds the `denied`/`revoked` restore records revoked identities can append.
    revoked_denials: audit::RevokedDenials,
    /// Rate limit of audited `denied` records for non-agent callers of agent write endpoints.
    write_denials: audit::RevokedDenials,
    clock: DocumentServerClock,
    /// Every `/documents/v1` call authenticates through this gate.
    identity: Arc<IdentityGate>,
    /// Adapter mode only: the same gate, handed to each room's sockets and asset routes.
    room_identity: Option<Arc<IdentityGate>>,
    /// Per-tenant quotas and refusal counters.
    quotas: Arc<quotas::Quotas>,
    /// `versions.automaticSnapshots` outcomes across rooms.
    snapshots: Arc<snapshots::Counters>,
    /// `isolation.decode`: the supervised decode workers and their counters.
    isolation: Option<Arc<isolation::Isolation>>,
    /// Per-peer-address connection, request-head and failed-authentication controls.
    address: Arc<super::abuse::AddressGuard>,
}

/// Identity for [`DocumentServer::open_with_identity`]: a host [`IdentityAdapter`], an optional
/// [`RevocationCheck`] and the live-socket recheck interval.
pub struct DocumentServerIdentity {
    adapter: Arc<dyn IdentityAdapter>,
    revocation: Option<Arc<dyn RevocationCheck>>,
    recheck: std::time::Duration,
}
impl DocumentServerIdentity {
    /// Authenticate every request through `adapter`, with no revocation check and a 5 s
    /// live-socket recheck (expiry) interval.
    #[must_use]
    pub fn new(adapter: Arc<dyn IdentityAdapter>) -> Self {
        Self { adapter, revocation: None, recheck: std::time::Duration::from_secs(5) }
    }
    /// Consult `check` on every request, every socket message and every live-socket recheck.
    #[must_use]
    pub fn with_revocation(mut self, check: Arc<dyn RevocationCheck>) -> Self {
        self.revocation = Some(check);
        self
    }
    /// How often each live socket rechecks expiry and revocation without a
    /// [`DocumentServer::revocations_changed`] signal (100 ms–60 s).
    /// # Errors
    /// Rejects values out of range.
    pub fn with_recheck_interval(mut self, interval: std::time::Duration) -> Result<Self> {
        let range = std::time::Duration::from_millis(100)..=std::time::Duration::from_secs(60);
        if !range.contains(&interval) {
            return Err(Error::Contract("identity recheck interval out of range"));
        }
        self.recheck = interval;
        Ok(self)
    }
}
/// An identity refusal already rendered for HTTP; `revoked` names a verified but revoked subject.
struct Refused {
    response: Response,
    revoked: Option<String>,
}

/// Host-supplied wall clock in Unix milliseconds, injected so audit timestamps are deterministic
/// under test and never read implicitly by request handling.
pub type DocumentServerClock = Arc<dyn Fn() -> u64 + Send + Sync>;
fn system_millis() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

/// Opt-in authenticated document server over a host-owned directory of room logs.
///
/// Room `NAME` is stored as `NAME.log` with its raster store at `NAME.log.assets` and, once the
/// service principal has injected, its service-writer state at `NAME.service.json`. Archival moves
/// these files under `archive/`; nothing is deleted. With webhooks configured, the durable
/// delivery outbox lives in `webhook-outbox/`.
#[derive(Clone)]
pub struct DocumentServer {
    inner: Arc<Inner>,
}

fn valid_name(name: &str) -> bool {
    (1..=64).contains(&name.len())
        && name.bytes().next().is_some_and(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}
fn reply(status: StatusCode, value: &Value) -> Response {
    let mut response =
        (status, [("content-type", "application/json")], value.to_string()).into_response();
    response
        .headers_mut()
        .insert("cache-control", axum::http::HeaderValue::from_static("no-store"));
    response
}
fn code(status: StatusCode, code: &str) -> Response {
    reply(status, &json!({"kind":"error","code":code}))
}
fn failure(error: &Error) -> Response {
    http::failure(error)
}

enum RoomWorkFailure {
    Native(Error),
    Deadline,
}

impl IntoResponse for RoomWorkFailure {
    fn into_response(self) -> Response {
        match self {
            Self::Native(error) => failure(&error),
            Self::Deadline => code(StatusCode::SERVICE_UNAVAILABLE, "deadline_exceeded"),
        }
    }
}

impl DocumentServer {
    /// Open every `NAME.log` room (with its asset store) in an existing host-owned directory.
    /// Must be called inside a Tokio runtime: webhook workers and room observers are spawned.
    /// # Errors
    /// Rejects a missing runtime, a service principal that is also a login account, invalid room
    /// files, more rooms than the configured budget, a webhook outbox held by another server
    /// (`Locked`) or failing to recover, and storage failures.
    pub fn open(
        directory: &FsPath,
        authentication: Authentication,
        config: DocumentServerConfiguration,
    ) -> Result<Self> {
        Self::open_with_clock(directory, authentication, config, Arc::new(system_millis))
    }

    /// [`Self::open`] with an injected clock (Unix milliseconds) for version-restore audit records.
    /// # Errors
    /// As [`Self::open`].
    pub fn open_with_clock(
        directory: &FsPath,
        authentication: Authentication,
        config: DocumentServerConfiguration,
        clock: DocumentServerClock,
    ) -> Result<Self> {
        Self::open_rooms(directory, authentication, config, false, None, clock)
    }

    /// Open the document server and record duplicate raster admissions in every room from startup.
    /// Newly created rooms inherit recording. Sweeps use the host-only [`Self::sweep_room_assets`].
    /// # Errors
    /// As [`Self::open`].
    pub fn open_with_asset_retention(
        directory: &FsPath,
        authentication: Authentication,
        config: DocumentServerConfiguration,
    ) -> Result<Self> {
        Self::open_rooms(directory, authentication, config, true, None, Arc::new(system_millis))
    }

    /// Supervise raster uploads for existing and newly created rooms in one-shot processes.
    /// Use `record_admissions` to enable the admission tracking required by retention sweeps.
    /// The trusted executable must implement this release's `raster-worker-v1` mode.
    /// # Errors
    /// As [`Self::open`]. Also rejects a worker path that is not absolute.
    pub fn open_with_observed_isolated_assets(
        directory: &FsPath,
        authentication: Authentication,
        config: DocumentServerConfiguration,
        executable: PathBuf,
        record_admissions: bool,
    ) -> Result<(Self, RasterWorkerMonitor)> {
        let worker = Arc::new(Worker::new(executable)?);
        let server = Self::open_rooms(
            directory,
            authentication,
            config,
            record_admissions,
            Some(worker),
            Arc::new(system_millis),
        )?;
        let monitor = server.observe_raster_worker()?;
        Ok((server, monitor))
    }

    fn open_rooms(
        directory: &FsPath,
        authentication: Authentication,
        config: DocumentServerConfiguration,
        record_admissions: bool,
        raster_worker: Option<Arc<Worker>>,
        clock: DocumentServerClock,
    ) -> Result<Self> {
        let authentication = Arc::new(authentication);
        let adapter: Arc<dyn IdentityAdapter> = authentication.clone();
        let identity = IdentityGate::new(
            adapter,
            None,
            clock.clone(),
            config.service_principal.clone(),
            true,
            std::time::Duration::from_secs(5),
        );
        Self::start(
            directory,
            authentication,
            identity,
            config,
            clock,
            record_admissions,
            raster_worker,
        )
    }

    /// Open with identities from a host [`IdentityAdapter`] (for example
    /// [`super::OidcJwtAdapter`]) instead of static accounts. `origins` supplies the exact
    /// browser-Origin allowlist (see [`Authentication::origins_only`]); its static accounts, if
    /// any, are not used for login. REST refusals become `401 unauthenticated` /
    /// `503 identity_unavailable`; room sockets and asset routes authenticate through the same
    /// adapter, and live sockets are closed once their identity expires or is revoked.
    /// `clock` (Unix milliseconds) also times identity expiry.
    /// # Errors
    /// As [`DocumentServer::open`].
    pub fn open_with_identity(
        directory: &FsPath,
        origins: Authentication,
        identity: DocumentServerIdentity,
        config: DocumentServerConfiguration,
        clock: DocumentServerClock,
    ) -> Result<Self> {
        Self::open_identity_rooms(directory, origins, identity, config, clock, false, None)
    }

    /// [`Self::open_with_identity`] that also records duplicate raster admissions in every room
    /// from startup, for host retention sweeps ([`Self::open_with_asset_retention`]).
    /// # Errors
    /// As [`Self::open_with_identity`].
    pub fn open_with_identity_and_asset_retention(
        directory: &FsPath,
        origins: Authentication,
        identity: DocumentServerIdentity,
        config: DocumentServerConfiguration,
        clock: DocumentServerClock,
    ) -> Result<Self> {
        Self::open_identity_rooms(directory, origins, identity, config, clock, true, None)
    }

    /// Open with a host identity adapter and supervised one-shot raster admission in every room.
    /// The trusted executable must implement this release's `raster-worker-v1` mode.
    /// Use `record_admissions` to enable the admission tracking required by retention sweeps.
    /// The returned monitor tracks worker outcomes and drains the server's shared transfer slots.
    /// # Errors
    /// As [`Self::open_with_identity`]. Also rejects a worker path that is not absolute.
    pub fn open_with_identity_and_isolated_assets(
        directory: &FsPath,
        origins: Authentication,
        identity: DocumentServerIdentity,
        config: DocumentServerConfiguration,
        clock: DocumentServerClock,
        executable: PathBuf,
        record_admissions: bool,
    ) -> Result<(Self, RasterWorkerMonitor)> {
        let worker = Arc::new(Worker::new(executable)?);
        let server = Self::open_identity_rooms(
            directory,
            origins,
            identity,
            config,
            clock,
            record_admissions,
            Some(worker),
        )?;
        let monitor = server.observe_raster_worker()?;
        Ok((server, monitor))
    }

    /// After stopping all HTTP ingress, wait for configured decode workers and return the
    /// administrator worker report. This includes queued and detached create, inject and
    /// raster checks through child reaping and outcome accounting. It returns `None`
    /// when `isolation.decode` is disabled.
    ///
    /// The existing worker deadlines apply. Parent transactions and unrelated API work
    /// are outside this wait.
    pub async fn wait_for_decode_workers(&self) -> Option<Value> {
        let isolation = self.inner.isolation.as_ref()?;
        isolation.wait_for_idle().await;
        Some(self.worker_report())
    }

    /// `GET /documents/v1/workers`. With `isolation.edits` the report also sums the mirror
    /// counters of the currently loaded rooms.
    fn worker_report(&self) -> Value {
        let Some(isolation) = &self.inner.isolation else {
            return isolation::report_disabled();
        };
        let mut report = isolation.report();
        if self.inner.config.isolation.edits {
            let mut edits = super::EditWorkerStats::default();
            if let Ok(rooms) = self.inner.rooms.read() {
                for stats in rooms.values().filter_map(|entry| entry.host.edits.as_ref()) {
                    edits.add(stats.stats());
                }
            }
            report["isolation"]["edits"] = Value::Bool(true);
            report["edits"] = serde_json::to_value(edits).unwrap_or(Value::Null);
        }
        report
    }

    /// Aggregates for the operator metrics ([`super::RelayMetrics`]): no room name, tenant,
    /// principal or address. One pass over the loaded rooms (at most `limits.maxRooms`) under
    /// the room map's read lock; no room's own lock is taken.
    pub(in crate::server) fn metrics(&self) -> super::metrics::DocumentMetrics {
        let mut logs = Vec::new();
        let mut edits = self.inner.config.isolation.edits.then(super::EditWorkerStats::default);
        if let Ok(rooms) = self.inner.rooms.read() {
            for entry in rooms.values().filter(|entry| entry.serving()) {
                logs.push(entry.log.read());
                if let (Some(sum), Some(mirror)) = (edits.as_mut(), entry.host.edits.as_ref()) {
                    sum.add(mirror.stats());
                }
            }
        }
        let transfers = &self.inner.traffic.asset_transfers;
        let capacity = self.inner.config.limits.concurrent_asset_transfers;
        let free = u64::try_from(transfers.available_permits()).unwrap_or(u64::MAX);
        super::metrics::DocumentMetrics {
            max_rooms: u64::try_from(self.inner.config.limits.max_rooms).unwrap_or(u64::MAX),
            logs,
            address: self.inner.address.metrics(),
            quotas: self.inner.quotas.metrics().ok(),
            decode: self.inner.isolation.as_ref().map(|isolation| {
                let (create, inject) = isolation.counters();
                let row = |s: isolation::DecodeWorkerStats| {
                    [s.admitted, s.refused, s.timed_out, s.failed]
                };
                [("create", row(create)), ("inject", row(inject))]
            }),
            raster: self.inner.raster_worker.as_ref().map(|worker| worker.monitor().snapshot()),
            edits,
            snapshots: self.inner.snapshots.read(),
            raster_transfers: (u64::from(capacity).saturating_sub(free), u64::from(capacity)),
        }
    }

    fn observe_raster_worker(&self) -> Result<RasterWorkerMonitor> {
        let worker = self.inner.raster_worker.as_ref().ok_or(Error::NeedsRecovery)?;
        Ok(worker.monitor().with_transfer_slots(
            self.inner.traffic.asset_transfers.clone(),
            self.inner.config.limits.concurrent_asset_transfers,
        ))
    }

    fn open_identity_rooms(
        directory: &FsPath,
        origins: Authentication,
        identity: DocumentServerIdentity,
        config: DocumentServerConfiguration,
        clock: DocumentServerClock,
        record_admissions: bool,
        raster_worker: Option<Arc<Worker>>,
    ) -> Result<Self> {
        let gate = IdentityGate::new(
            identity.adapter,
            identity.revocation,
            clock.clone(),
            config.service_principal.clone(),
            false,
            identity.recheck,
        );
        Self::start(
            directory,
            Arc::new(origins),
            gate,
            config,
            clock,
            record_admissions,
            raster_worker,
        )
    }
    fn start(
        directory: &FsPath,
        authentication: Arc<Authentication>,
        identity: IdentityGate,
        config: DocumentServerConfiguration,
        clock: DocumentServerClock,
        record_admissions: bool,
        raster_worker: Option<Arc<Worker>>,
    ) -> Result<Self> {
        tokio::runtime::Handle::try_current()
            .map_err(|_| Error::Contract("document server requires a Tokio runtime"))?;
        if let Some(service) = &config.service_principal
            && authentication.has_account(service)
        {
            return Err(Error::Contract("service principal must not be a login account"));
        }
        let isolation = if config.isolation.decode {
            let executable = config.isolation.executable.clone().ok_or(Error::Contract(
                "decode isolation requires an absolute worker executable",
            ))?;
            Some(Arc::new(isolation::Isolation::new(
                executable,
                config.isolation.deadline,
                config.limits.concurrent_operations,
            )?))
        } else {
            None
        };
        let raster_worker = isolation.as_ref().map(|worker| worker.raster()).or(raster_worker);
        let identity = Arc::new(identity);
        let room_identity = (!identity.legacy()).then(|| identity.clone());
        let (webhooks, workers) = webhooks::Webhooks::start(&config.webhooks, directory)?;
        let server = Self {
            inner: Arc::new(Inner {
                directory: directory.to_path_buf(),
                identity,
                room_identity,
                authentication,
                webhooks,
                _workers: workers,
                operations: Arc::new(Semaphore::new(config.limits.concurrent_operations)),
                traffic: DocumentTrafficBudget {
                    sockets: Arc::new(Semaphore::new(config.limits.concurrent_sockets)),
                    room_sockets: config.limits.sockets_per_room,
                    asset_transfers: Arc::new(Semaphore::new(
                        config.limits.concurrent_asset_transfers as usize,
                    )),
                },
                audit: audit::AuditLog::new(directory),
                revoked_denials: audit::RevokedDenials::default(),
                write_denials: audit::RevokedDenials::default(),
                quotas: Arc::new(quotas::Quotas::new(
                    config.tenants.clone(),
                    config.service_principal.clone(),
                    directory,
                )),
                snapshots: Arc::default(),
                address: Arc::new(super::abuse::AddressGuard::new(config.limits.address)),
                clock,
                config,
                raster_worker,
                isolation,
                rooms: RwLock::new(BTreeMap::new()),
                creation: Mutex::new(()),
                record_admissions,
            }),
        };
        let mut names = Vec::new();
        for entry in std::fs::read_dir(directory)? {
            let path = entry?.path();
            if path.extension().is_some_and(|e| e == "log")
                && let Some(name) = path.file_stem().and_then(|s| s.to_str())
                && valid_name(name)
            {
                names.push(name.to_owned());
            }
        }
        names.sort();
        if names.len() > server.inner.config.limits.max_rooms {
            return Err(Error::Contract("document server room budget"));
        }
        for name in names {
            let edits = server.edit_isolation()?;
            let room = match &edits {
                Some(edits) => edits.open(&server.log(&name))?.0,
                None => Room::open(&server.log(&name))?.0,
            };
            let assets = AssetStore::open(&server.assets(&name), room.asset_binding())?;
            server.insert(&name, room, assets, edits)?;
        }
        Ok(server)
    }
    fn log(&self, name: &str) -> PathBuf {
        self.inner.directory.join(format!("{name}.log"))
    }
    fn assets(&self, name: &str) -> PathBuf {
        self.inner.directory.join(format!("{name}.log.assets"))
    }
    fn service_state(&self, name: &str) -> PathBuf {
        self.inner.directory.join(format!("{name}.service.json"))
    }
    /// A room's own mirror worker when `isolation.edits` is on.
    fn edit_isolation(&self) -> Result<Option<Arc<super::edit_isolation::EditIsolation>>> {
        let isolation = &self.inner.config.isolation;
        if !isolation.edits {
            return Ok(None);
        }
        let executable = isolation
            .executable
            .clone()
            .ok_or(Error::Contract("edit isolation requires an absolute worker executable"))?;
        // A mirror crash, heap-cap kill or timeout is charged to the tenant of the principal
        // whose request it was rehearsing, as for the one-shot decode workers. A mirror that
        // cannot start, or fails while it is seeded with the room's replica, is only counted.
        let quotas = self.inner.quotas.clone();
        Ok(Some(Arc::new(
            super::edit_isolation::EditIsolation::new(executable, isolation.deadline)?
                .with_failure_charge(Arc::new(move |principal| quotas.worker_failed(principal))),
        )))
    }
    fn insert(
        &self,
        name: &str,
        room: Room,
        mut assets: AssetStore,
        edits: Option<Arc<super::edit_isolation::EditIsolation>>,
    ) -> Result<()> {
        if self.inner.record_admissions {
            assets.record_admissions();
        }
        let owner = room.owner().to_owned();
        let log = room.log_usage();
        let mut host = create_shared_host(
            room,
            self.inner.authentication.clone(),
            Some(assets),
            Some(&self.inner.traffic),
            self.inner.raster_worker.clone(),
        );
        host.identity.clone_from(&self.inner.room_identity);
        host.edits = edits;
        host.quota = Some(Arc::new(quotas::RoomHandle {
            quotas: self.inner.quotas.clone(),
            room: name.into(),
        }));
        let service = self.inner.config.service_principal.clone().map(|principal| {
            Arc::new(Mutex::new(injection::ServiceWriter::new(self.service_state(name), principal)))
        });
        let (stop, stopped) = tokio::sync::watch::channel(false);
        let mut rooms = self.inner.rooms.write().map_err(|_| Error::NeedsRecovery)?;
        if rooms.contains_key(name) {
            return Err(Error::Contract("room already served"));
        }
        if rooms.len() >= self.inner.config.limits.max_rooms {
            return Err(Error::Contract("document server room budget"));
        }
        self.inner.quotas.track(name, &owner);
        if let (Some(policy), Some(principal)) =
            (self.inner.config.automatic_snapshots, &self.inner.config.service_principal)
        {
            snapshots::spawn(
                host.clone(),
                principal.clone(),
                policy,
                self.inner.clock.clone(),
                self.inner.snapshots.clone(),
                stopped.clone(),
            );
        }
        if self.inner.webhooks.active() {
            watch::spawn(
                name.into(),
                host.clone(),
                self.inner.webhooks.clone(),
                self.inner.config.webhooks.debounce,
                stopped,
            );
        }
        rooms.insert(name.into(), Entry { host, log, service, stop: Arc::new(stop) });
        Ok(())
    }
    fn entry(&self, name: &str) -> Option<Entry> {
        self.inner.rooms.read().ok()?.get(name).filter(|entry| entry.serving()).cloned()
    }
    /// Outcomes of `versions.automaticSnapshots` (`automatic-version-snapshots-on-change@1`)
    /// across every room since this server opened; all zero when the policy is off.
    #[must_use]
    pub fn automatic_snapshot_counters(&self) -> AutomaticSnapshotCounters {
        self.inner.snapshots.read()
    }
    /// Currently served room names, in order.
    #[must_use]
    pub fn rooms(&self) -> Vec<String> {
        self.inner
            .rooms
            .read()
            .map(|rooms| {
                rooms
                    .iter()
                    .filter(|(_, entry)| entry.serving())
                    .map(|(name, _)| name.clone())
                    .collect()
            })
            .unwrap_or_default()
    }
    /// Host-side administration inside one room's serialized transaction (for example enabling
    /// review or granting roles). Every room watch channel is notified afterwards, so connected
    /// sessions and webhook observers see the result exactly like a socket-originated change.
    /// # Errors
    /// Rejects an unknown room and returns the closure's own error.
    pub async fn with_room<T: Send + 'static>(
        &self,
        room: &str,
        f: impl FnOnce(&mut Room) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let entry = self.entry(room).ok_or(Error::Contract("unknown room"))?;
        let result = entry.host.transaction(f).await;
        // The host may have appended to the room log: re-measure it (one `stat`).
        self.inner.quotas.refresh_log(room);
        entry.host.notify();
        entry.host.notify_review();
        entry.host.notify_document_versions();
        entry.host.notify_document_suggestions();
        entry.host.notify_root_set_manifest();
        result
    }
    /// Tell every live room socket to recheck its identity now. Call it after revoking a subject,
    /// token or session in the host's [`RevocationCheck`]: affected sockets are refused and closed
    /// promptly instead of at their next periodic recheck. A no-op for static accounts.
    pub fn revocations_changed(&self) {
        self.inner.identity.notify();
    }
    /// Replace the monotonic millisecond clock behind the per-tenant request-rate buckets
    /// (default: process monotonic time). Tests inject one to refill buckets without sleeping.
    pub fn set_quota_clock(&self, clock: DocumentServerClock) {
        self.inner.quotas.set_clock(clock.clone());
        self.inner.address.set_clock(clock);
    }
    /// The per-address section of `GET /documents/v1/tenants/usage`: limits, open connections,
    /// blocked addresses and refusal counters (aggregates only; no address is listed).
    #[must_use]
    pub fn address_report(&self) -> Value {
        self.inner.address.report()
    }
    /// Read the client address from requests whose TCP peer is one of `proxies` (see
    /// [`super::TrustedProxies`]); the default, empty, reads no header. Every per-address limit
    /// then keys on the forwarded client.
    pub fn set_trusted_proxies(&self, proxies: super::TrustedProxies) {
        self.inner.address.set_trusted_proxies(proxies);
    }
    /// Wrap a listener with this server's per-address limits: at most
    /// `limits.connectionsPerAddress` open connections per peer address and a
    /// `limits.requestHeadTimeoutMillis` deadline for every HTTP/1 request head. Serve
    /// [`Self::router`] through it with
    /// `into_make_service_with_connect_info::<PeerAddress>()` so the router can also enforce the
    /// per-address failed-authentication budget.
    pub fn guarded_listener<L>(&self, listener: L) -> super::GuardedListener<L> {
        super::GuardedListener::new(listener, self.inner.address.clone())
    }
    /// [`Self::guarded_listener`] over TLS, with the per-address limits applied **before** each
    /// handshake: a pending handshake holds one of its address group's
    /// `limits.connectionsPerAddress` slots, at most `limits.tlsHandshakesPerAddress` may be
    /// pending per group, and each must finish within `limits.tlsHandshakeTimeoutMillis`.
    /// Clients over a limit are closed on accept. The listener keeps the
    /// [`super::MAX_TLS_CONNECTIONS`] server-wide cap of [`super::TlsListener::new`].
    /// # Errors
    /// The TCP listener's address error.
    pub fn guarded_tls_listener(
        &self,
        listener: tokio::net::TcpListener,
        config: Arc<rustls::ServerConfig>,
    ) -> std::io::Result<super::GuardedListener<super::TlsListener>> {
        let guard = self.inner.address.clone();
        let tls = super::TlsListener::with_address_guard(listener, config, guard.clone())?;
        Ok(super::GuardedListener::admitted(tls, guard))
    }
    /// Rotate the restore audit log: move `ROOMS_DIR/version-audit.jsonl` to `destination` (on
    /// the same file system; an existing file is never replaced) while holding the append lock,
    /// so every record lands complete in exactly one file. The next record starts a new log.
    /// Blocking file I/O: call it from a blocking context (for example
    /// `tokio::task::spawn_blocking`). Returns `false` when there is no log yet.
    /// # Errors
    /// An existing or cross-device destination, or storage failures; the log then stays in place.
    pub fn rotate_version_audit_log(&self, destination: &std::path::Path) -> Result<bool> {
        self.inner.audit.rotate(destination)
    }
    /// Build the routes: `/health`, per-room `/rooms/{room}/ws` and `/rooms/{room}/assets/{id}`,
    /// and the authenticated `/documents/v1/...` API.
    pub fn router(&self) -> Router {
        Router::new()
            .route("/health", get(|| async { "breditor-relay-v1" }))
            .route("/rooms/{room}/ws", get(room_socket))
            .route(
                "/rooms/{room}/assets/{asset}",
                get(asset_download).put(asset_upload).options(asset_preflight),
            )
            .route("/documents/v1/rooms", get(list).post(create))
            .route("/documents/v1/rooms/{room}", get(snapshot).delete(archive))
            .route("/documents/v1/rooms/{room}/threads", get(threads))
            .route(
                "/documents/v1/rooms/{room}/review",
                get(review_lane::status).post(review_lane::enable),
            )
            .route("/documents/v1/rooms/{room}/service-access", axum::routing::put(service_access))
            .route("/documents/v1/rooms/{room}/members", get(members))
            .route(
                "/documents/v1/rooms/{room}/members/{principal}",
                axum::routing::put(set_member_role),
            )
            .route(
                "/documents/v1/rooms/{room}/members/{principal}/review-role",
                axum::routing::put(review_lane::set_member_role),
            )
            .route(
                "/documents/v1/rooms/{room}/members/{principal}/suggestion-role",
                axum::routing::put(set_member_suggestion_role),
            )
            .route(
                "/documents/v1/rooms/{room}/suggestions",
                axum::routing::post(enable_suggestions),
            )
            .route(
                "/documents/v1/rooms/{room}/suggestions/permissions",
                get(suggestion_permissions),
            )
            .route("/documents/v1/rooms/{room}/review-export", get(review_export))
            .route(
                "/documents/v1/rooms/{room}/members/{principal}/restriction",
                get(member_restriction).put(set_member_restriction),
            )
            .route("/documents/v1/rooms/{room}/injections", axum::routing::post(inject))
            .route(
                "/documents/v1/rooms/{room}/suggestions/proposals",
                axum::routing::post(agent::propose),
            )
            .route(
                "/documents/v1/rooms/{room}/versions",
                get(versions::list).post(versions::publish),
            )
            .route(
                "/documents/v1/rooms/{room}/versions/catalog",
                axum::routing::post(versions::enable),
            )
            .route("/documents/v1/rooms/{room}/versions/{version}", get(versions::get))
            .route(
                "/documents/v1/rooms/{room}/versions/{version}/restore-preview",
                get(versions::preview),
            )
            .route(
                "/documents/v1/rooms/{room}/versions/{version}/restore",
                axum::routing::post(versions::restore),
            )
            .route("/documents/v1/usage", get(usage))
            .route("/documents/v1/workers", get(workers))
            .route("/documents/v1/tenants/usage", get(tenants_usage))
            .route("/documents/v1/webhooks/deliveries", get(deliveries))
            .route("/documents/v1/webhooks/dead-letters", get(dead_letter_page).post(dead_letters))
            .layer(DefaultBodyLimit::max(self.inner.config.limits.max_request_bytes))
            .layer(axum::middleware::from_fn_with_state(
                self.inner.address.clone(),
                super::abuse::guard_requests,
            ))
            .with_state(self.clone())
    }
    /// Authenticate an API call: a present Origin must be allowed (no CORS is offered; this is a
    /// server-to-server API), then the identity gate (adapter, claimed principal, revocation),
    /// then the caller's tenant request-rate bucket (`429 rate_limited`), then the bounded
    /// operation budget.
    async fn admit(
        &self,
        headers: &HeaderMap,
    ) -> std::result::Result<(String, Arc<OwnedSemaphorePermit>), Refused> {
        let plain = |response| Refused { response, revoked: None };
        if headers.get("origin").is_some_and(|origin| {
            origin.to_str().map_or(true, |o| !self.inner.authentication.origin(o))
        }) {
            return Err(plain(code(StatusCode::FORBIDDEN, "origin_rejected")));
        }
        let (bearer, claimed) = http::presented(headers);
        let principal = match self.inner.identity.admit(bearer, claimed).await {
            Ok(principal) => principal.subject().to_owned(),
            Err(refusal) => {
                return Err(Refused {
                    response: http::refused(&self.inner.identity, refusal.error),
                    revoked: refusal.revoked,
                });
            }
        };
        if let Err(refusal) = self.inner.quotas.admit_request(&principal) {
            return Err(plain(refusal.response()));
        }
        let permit = self
            .inner
            .operations
            .clone()
            .try_acquire_owned()
            .map_err(|_| plain(code(StatusCode::SERVICE_UNAVAILABLE, "busy")))?;
        Ok((principal, Arc::new(permit)))
    }
    /// Charge a crashed or timed-out decode worker (`503`) to the caller's tenant.
    fn charge_worker(
        &self,
        principal: &str,
        checked: std::result::Result<(), Response>,
    ) -> std::result::Result<(), Response> {
        if let Err(response) = &checked
            && response.status() == StatusCode::SERVICE_UNAVAILABLE
        {
            self.inner.quotas.worker_failed(principal);
        }
        checked
    }
    async fn read_body(&self, request: Request) -> std::result::Result<Bytes, Response> {
        // Keep Axum's route byte limit, and start collecting only after admission.
        match tokio::time::timeout(
            self.inner.config.limits.deadline,
            Bytes::from_request(request, self),
        )
        .await
        {
            Ok(Ok(bytes)) => Ok(bytes),
            Ok(Err(error)) => Err(error.into_response()),
            Err(_) => Err(code(StatusCode::REQUEST_TIMEOUT, "request_timeout")),
        }
    }
    async fn run<T: Send + 'static>(
        &self,
        host: &Host,
        permit: &Arc<OwnedSemaphorePermit>,
        f: impl FnOnce(&mut Room) -> Result<T> + Send + 'static,
    ) -> std::result::Result<T, RoomWorkFailure> {
        // The client can leave while blocking work is still waiting for the room or syncing disk.
        let work = host.transaction_with_permit(Some(permit.clone()), f);
        tokio::time::timeout(self.inner.config.limits.deadline, work)
            .await
            .map_err(|_| RoomWorkFailure::Deadline)?
            .map_err(RoomWorkFailure::Native)
    }
}

/// A room's tenant quotas plus the socket's per-socket byte meter and, when the router is served
/// with peer connect info, its client address (the peer, or the client a trusted proxy forwarded,
/// whose connection slot the socket then holds), so a refused first-message authentication is
/// charged to that address.
struct PeerRoomQuota {
    room: Arc<dyn super::RoomQuota>,
    address: Arc<super::abuse::AddressGuard>,
    client: Option<super::abuse::ClientAddress>,
}
impl super::RoomQuota for PeerRoomQuota {
    fn open_socket(&self, principal: &str) -> std::result::Result<Box<dyn Send + Sync>, Value> {
        self.room.open_socket(principal)
    }
    fn admit_write(&self) -> std::result::Result<(), Value> {
        self.room.admit_write()
    }
    fn admit_request(&self, principal: &str) -> std::result::Result<(), Response> {
        self.room.admit_request(principal)
    }
    fn admit_upload(&self) -> std::result::Result<(), Response> {
        self.room.admit_upload()
    }
    fn log_written(&self) {
        self.room.log_written();
    }
    fn admit_message(&self, principal: &str, bytes: usize) -> std::result::Result<(), Value> {
        self.room.admit_message(principal, bytes)
    }
    fn byte_meter(&self) -> Option<super::abuse::SocketBytes> {
        Some(self.address.byte_meter())
    }
    fn admit_worker(&self, principal: &str) -> std::result::Result<(), Value> {
        self.room.admit_worker(principal)
    }
    fn authentication_failed(&self) {
        if let Some(client) = &self.client {
            self.address.authentication_failed(client.address);
        }
    }
}
async fn room_socket(
    State(server): State<DocumentServer>,
    Path(room): Path<String>,
    headers: HeaderMap,
    drain: Option<axum::Extension<super::WebSocketDrain>>,
    client: Option<axum::Extension<super::abuse::ClientAddress>>,
    ws: WebSocketUpgrade,
) -> Response {
    let Some(entry) = server.entry(&room) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let mut host = entry.host;
    if let Some(quota) = host.quota.clone() {
        host.quota = Some(Arc::new(PeerRoomQuota {
            room: quota,
            address: server.inner.address.clone(),
            client: client.map(|axum::Extension(client)| client),
        }));
    }
    let response = super::upgrade(State(host), &headers, drain, ws);
    if response.status() == StatusCode::SERVICE_UNAVAILABLE {
        server.inner.address.socket_refused();
    }
    response
}
async fn asset_download(
    State(server): State<DocumentServer>,
    Path((room, asset)): Path<(String, String)>,
    headers: HeaderMap,
) -> Response {
    match server.entry(&room) {
        Some(entry) => super::assets::download(State(entry.host), Path(asset), headers).await,
        None => StatusCode::NOT_FOUND.into_response(),
    }
}
async fn asset_upload(
    State(server): State<DocumentServer>,
    Path((room, asset)): Path<(String, String)>,
    request: Request,
) -> Response {
    let Some(entry) = server.entry(&room) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let response = super::assets::upload(State(entry.host), Path(asset), request).await;
    if response.status() == StatusCode::OK {
        server.inner.quotas.refresh_blocking(&room).await;
    }
    response
}
async fn asset_preflight(
    State(server): State<DocumentServer>,
    Path((room, _)): Path<(String, String)>,
    headers: HeaderMap,
) -> Response {
    match server.entry(&room) {
        Some(entry) => super::assets::preflight(State(entry.host), headers).await,
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

macro_rules! admitted {
    ($server:expr, $headers:expr) => {
        match $server.admit(&$headers).await {
            Ok(admitted) => admitted,
            Err(refused) => return refused.response,
        }
    };
}
macro_rules! room {
    ($server:expr, $room:expr) => {
        match $server.entry(&$room) {
            Some(entry) => entry,
            None => return code(StatusCode::NOT_FOUND, "not_found"),
        }
    };
}
macro_rules! ran {
    ($value:expr) => {
        match $value {
            Ok(value) => value,
            Err(error) => return error.into_response(),
        }
    };
}
// Declared after the handler macros so the version handlers can use them.
#[cfg(test)]
mod agent_api_tests;
#[cfg(test)]
mod restore_tests;
#[cfg(test)]
mod restriction_api_tests;
#[cfg(test)]
mod review_api_tests;
mod review_lane;
#[cfg(test)]
mod version_api_tests;
mod versions;

async fn list(State(server): State<DocumentServer>, headers: HeaderMap) -> Response {
    let (principal, permit) = admitted!(server, headers);
    let entries: Vec<(String, Entry)> = server
        .inner
        .rooms
        .read()
        .map(|rooms| {
            rooms
                .iter()
                .filter(|(_, entry)| entry.serving())
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect()
        })
        .unwrap_or_default();
    let mut rooms = Vec::new();
    for (name, entry) in entries {
        let p = principal.clone();
        let result = server.run(&entry.host, &permit, move |room| Ok(room.account_role(&p))).await;
        if !entry.serving() && !matches!(result, Err(RoomWorkFailure::Deadline)) {
            continue;
        }
        let role = ran!(result);
        if let Some(role) = role {
            rooms.push(json!({"room":name,"role":role}));
        }
    }
    reply(StatusCode::OK, &json!({"kind":"rooms","rooms":rooms}))
}

fn query(uri: &Uri, key: &str) -> Option<String> {
    uri.query()?.split('&').find_map(|pair| {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        (k == key).then(|| v.to_owned())
    })
}
async fn snapshot(
    State(server): State<DocumentServer>,
    Path(name): Path<String>,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let (principal, permit) = admitted!(server, headers);
    // HTML and Markdown are the native interchange exporters, byte-identical to the TypeScript
    // `@breditor/interchange` ones (see `export.rs`); every other format is refused.
    let export = match query(&uri, "format").as_deref() {
        None | Some("json") => None,
        Some(format) => match export::ExportFormat::parse(format) {
            Some(format) => Some(format),
            None => return code(StatusCode::NOT_ACCEPTABLE, "unsupported_format"),
        },
    };
    let entry = room!(server, name);
    // The room language selects the export policy: bookmarks (V4/V5) and the link policy (V5).
    let (snapshot, options) = ran!(
        server
            .run(&entry.host, &permit, move |room| {
                let snapshot = room.document_snapshot(&principal)?;
                let schema = room.shared_profile().schema();
                Ok((snapshot, breditor_core::rich_content::RichExportOptions::for_schema(schema)))
            })
            .await
    );
    if let Some(format) = export {
        let images = server.inner.config.export_images.as_ref();
        return export::respond(&name, &snapshot, options, format, images);
    }
    let document: Value = match serde_json::from_str(&snapshot.document) {
        Ok(document) => document,
        Err(error) => return failure(&error.into()),
    };
    reply(
        StatusCode::OK,
        &json!({"format":"breditor/relay-document-snapshot","formatVersion":1,"room":name,
            "documentId":snapshot.document_id,"revision":snapshot.revision,
            "writerTransportVersion":snapshot.writer_transport_version,"document":document}),
    )
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct CreateRequest<Payload = Value> {
    room: String,
    language_version: u32,
    #[serde(default)]
    standard: bool,
    configuration: Payload,
    document: Payload,
    #[serde(default)]
    service_access: bool,
    /// `"atomic-v2"` creates an explicit writer-transport V2 room (required by the suggestion lane
    /// and tracked changes); absent keeps the original transport.
    #[serde(default)]
    writer_transport: Option<String>,
}
fn create_room(path: &FsPath, request: &CreateRequest, owner: &str) -> Result<Room> {
    let configuration = request.configuration.to_string();
    let document = request.document.to_string();
    let (c, d) = (configuration.as_str(), document.as_str());
    match request.writer_transport.as_deref() {
        None => {}
        Some("atomic-v2") => {
            use crate::AtomicTransportProfile as Profile;
            let standard_inline_v1 = request.standard;
            let profile = match (request.language_version, request.standard) {
                (1, false) => Profile::Original,
                (2, _) => Profile::StructuralV2 { standard_inline_v1 },
                (3, _) => Profile::LayoutV3 { standard_inline_v1 },
                (4, _) => Profile::LanguageV4 { standard_inline_v1 },
                (5, _) => Profile::LanguageV5 { standard_inline_v1 },
                (6, _) => Profile::LanguageV6 { standard_inline_v1 },
                _ => return Err(Error::Contract("rich language version")),
            };
            return Room::create_atomic_transport_v2(path, c, d, owner, profile);
        }
        Some(_) => return Err(Error::Contract("writer transport")),
    }
    match (request.language_version, request.standard) {
        (1, false) => Room::create(path, c, d, owner),
        (2, false) => Room::create_structural_v2(path, c, d, owner),
        (2, true) => Room::create_standard_structural_v2(path, c, d, owner),
        (3, false) => Room::create_layout_v3(path, c, d, owner),
        (3, true) => Room::create_standard_layout_v3(path, c, d, owner),
        (4, false) => Room::create_language_v4(path, c, d, owner),
        (4, true) => Room::create_standard_language_v4(path, c, d, owner),
        (5, false) => Room::create_language_v5(path, c, d, owner),
        (5, true) => Room::create_standard_language_v5(path, c, d, owner),
        (6, false) => Room::create_language_v6(path, c, d, owner),
        (6, true) => Room::create_standard_language_v6(path, c, d, owner),
        _ => Err(Error::Contract("rich language version")),
    }
}

fn check_room_creation<'a>(
    server: &'a DocumentServer,
    room: &str,
    service_access: bool,
) -> std::result::Result<Option<&'a str>, Response> {
    let (occupied, at_capacity) = {
        let rooms = server.inner.rooms.read().map_err(|_| failure(&Error::NeedsRecovery))?;
        (rooms.contains_key(room), rooms.len() >= server.inner.config.limits.max_rooms)
    };
    let (log, assets) = (server.log(room), server.assets(room));
    let service_state = server.service_state(room);
    // Require an absent destination so an incomplete archive or create cannot lend its files.
    let present = [&log, &assets, &service_state]
        .into_iter()
        .try_fold(false, |present, path| {
            std::fs::symlink_metadata(path).map(|_| true).or_else(|error| {
                if error.kind() == std::io::ErrorKind::NotFound { Ok(present) } else { Err(error) }
            })
        })
        .map_err(|error| failure(&error.into()))?;
    if occupied || present {
        return Err(code(StatusCode::CONFLICT, "room_exists"));
    }
    if at_capacity {
        return Err(code(StatusCode::INSUFFICIENT_STORAGE, "room_budget"));
    }
    if service_access {
        match (&server.inner.config.service_principal, server.inner.config.injection) {
            (Some(service), true) => Ok(Some(service.as_str())),
            _ => Err(code(StatusCode::BAD_REQUEST, "injection_disabled")),
        }
    } else {
        Ok(None)
    }
}

fn reserve_room_creation(
    server: &DocumentServer,
    name: &str,
    owner: &str,
) -> std::result::Result<quotas::RoomReservation, Response> {
    match server.inner.quotas.reserve_room(name, owner) {
        Ok(Some(reservation)) => Ok(reservation),
        Ok(None) => Err(code(StatusCode::CONFLICT, "room_exists")),
        Err(refusal) => Err(refusal.response()),
    }
}

fn persist_room(
    server: &DocumentServer,
    request: CreateRequest,
    owner: &str,
    reservation: Option<quotas::RoomReservation>,
) -> std::result::Result<(String, Option<String>), Response> {
    // Keep the namespace and room-count checks coupled to durable creation and registration.
    let _creation = server.inner.creation.lock().map_err(|_| failure(&Error::NeedsRecovery))?;
    let service = check_room_creation(server, &request.room, request.service_access)?;
    let reservation = match reservation {
        Some(reservation) => reservation,
        None => reserve_room_creation(server, &request.room, owner)?,
    };
    let (log, assets) = (server.log(&request.room), server.assets(&request.room));
    let mut room = create_room(&log, &request, owner).map_err(|error| failure(&error))?;
    if let Some(service) = service {
        room.grant(owner, service, Some(Role::Editor)).map_err(|error| failure(&error))?;
    }
    let assets =
        AssetStore::open(&assets, room.asset_binding()).map_err(|error| failure(&error))?;
    let revision = room.document_revision().ok();
    let edits = server.edit_isolation().map_err(|error| failure(&error))?;
    server.insert(&request.room, room, assets, edits).map_err(|error| failure(&error))?;
    reservation.commit();
    Ok((request.room, revision))
}

fn decode_request<T: DeserializeOwned>(body: &[u8]) -> std::result::Result<T, Response> {
    serde_json::from_slice(body).map_err(|error| failure(&error.into()))
}

fn decode_create_request<T: DeserializeOwned>(
    body: &[u8],
) -> std::result::Result<CreateRequest<T>, Response> {
    let request: CreateRequest<T> = decode_request(body)?;
    if !valid_name(&request.room) {
        return Err(code(StatusCode::BAD_REQUEST, "invalid_room_name"));
    }
    Ok(request)
}

async fn create(
    State(server): State<DocumentServer>,
    headers: HeaderMap,
    request: Request,
) -> Response {
    let (principal, permit) = admitted!(server, headers);
    if !server.inner.config.creators.contains(&principal) {
        return failure(&Error::Permission);
    }
    let body = ran!(server.read_body(request).await);
    let (request, reservation, parent_decode) = if let Some(isolation) = &server.inner.isolation {
        let envelope = ran!(decode_create_request::<envelope::JsonSyntax>(&body));
        ran!(check_room_creation(&server, &envelope.room, envelope.service_access));
        if let Err(refusal) = server.inner.quotas.admit_worker(&principal) {
            return refusal.response();
        }
        let reservation = ran!(reserve_room_creation(&server, &envelope.room, &principal));
        let checked = isolation.create(&principal, body.clone(), permit.clone()).await;
        ran!(server.charge_worker(&principal, checked));
        let parent_decode = ran!(isolation.parent_decode().await);
        (ran!(decode_request(&body)), Some(reservation), Some(parent_decode))
    } else {
        (ran!(decode_create_request(&body)), None, None)
    };
    drop(body);
    // Once native creation starts, finish registration and event admission even if the client leaves.
    tokio::spawn(async move {
        let worker = server.clone();
        let owner = principal.clone();
        let work_permit = permit.clone();
        let created = tokio::task::spawn_blocking(move || {
            let _permit = work_permit;
            let _parent_decode = parent_decode;
            persist_room(&worker, request, &owner, reservation)
        })
        .await;
        let (name, revision) = match created {
            Ok(Ok(created)) => created,
            Ok(Err(response)) => return response,
            Err(_) => return failure(&Error::NeedsRecovery),
        };
        // A refused or failed enqueue is counted in the outbox status; the room itself was created.
        let _ = server
            .inner
            .webhooks
            .emit("room.created", &name, &json!({"createdBy":principal}))
            .await;
        drop(permit);
        reply(StatusCode::CREATED, &json!({"kind":"created","room":name,"revision":revision}))
    })
    .await
    .unwrap_or_else(|_| failure(&Error::NeedsRecovery))
}

async fn archive(
    State(server): State<DocumentServer>,
    Path(name): Path<String>,
    headers: HeaderMap,
) -> Response {
    let (principal, permit) = admitted!(server, headers);
    let entry = room!(server, name);
    let worker = server.clone();
    let room = name.clone();
    match tokio::task::spawn_blocking(move || {
        let _permit = permit;
        archive_room(&worker, &room, &entry, &principal)
    })
    .await
    {
        Ok(Ok(())) => {}
        Ok(Err(Error::Contract("document room in use"))) => {
            return code(StatusCode::CONFLICT, "room_in_use");
        }
        Ok(Err(error)) => return failure(&error),
        Err(_) => return failure(&Error::NeedsRecovery),
    }
    let _ = server.inner.webhooks.emit("room.deleted", &name, &json!({"archived":true})).await;
    reply(StatusCode::OK, &json!({"kind":"archived","room":name}))
}

fn archive_room(server: &DocumentServer, name: &str, entry: &Entry, principal: &str) -> Result<()> {
    let directory = &server.inner.directory;
    let target = directory.join("archive");
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let archived_name = format!("{name}.{stamp}");
    let log = (server.log(name), target.join(format!("{archived_name}.log")));
    let mut moves = vec![(server.assets(name), target.join(format!("{archived_name}.log.assets")))];
    entry.host.deployment.retire_unfenced(|| {
        let room = entry.host.room.lock().map_err(|_| Error::NeedsRecovery)?;
        if !room.is_owner(principal)? {
            return Err(Error::Permission);
        }
        // Reserve the whole socket budget so an upgrade cannot enter after the check.
        let _sockets = entry
            .host
            .connections
            .room
            .clone()
            .try_acquire_many_owned(HOST_CONNECTIONS)
            .map_err(|_| Error::Contract("document room in use"))?;
        if let Some(service) = &entry.service {
            let service = service.lock().map_err(|_| Error::NeedsRecovery)?;
            if service.path().try_exists()? {
                moves.push((
                    service.path().to_owned(),
                    target.join(format!("{archived_name}.service.json")),
                ));
            }
        }
        std::fs::create_dir_all(&target)?;
        for (source, destination) in std::iter::once(&log).chain(&moves) {
            std::fs::symlink_metadata(source)?;
            if destination.try_exists()? {
                return Err(Error::Contract("document archive destination exists"));
            }
        }
        entry.host.connections.room.close();
        entry.stop.send_replace(true);
        Ok(())
    })?;
    // Keep the retired registry slot until the move is durable. A same-name create cannot
    // acquire files left at the old path during the move or after an uncertain failure.
    let sync_directories = || -> Result<()> {
        std::fs::File::open(&target)?.sync_all()?;
        std::fs::File::open(directory)?.sync_all()?;
        Ok(())
    };
    // A restart discovers rooms by their log names. Sync that move before moving the rasters.
    std::fs::rename(log.0, log.1)?;
    sync_directories()?;
    for (source, destination) in moves {
        std::fs::rename(source, destination)?;
    }
    sync_directories()?;
    let mut rooms = server.inner.rooms.write().map_err(|_| Error::NeedsRecovery)?;
    server.inner.quotas.forget(name);
    rooms.remove(name);
    Ok(())
}

async fn threads(
    State(server): State<DocumentServer>,
    Path(name): Path<String>,
    headers: HeaderMap,
) -> Response {
    let (principal, permit) = admitted!(server, headers);
    let entry = room!(server, name);
    let views =
        ran!(server.run(&entry.host, &permit, move |room| room.review_threads(&principal)).await);
    reply(
        StatusCode::OK,
        &json!({"kind":"threads","room":name,"enabled":views.is_some(),
            "threads":views.unwrap_or_default()}),
    )
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ServiceAccess {
    editor: bool,
}
async fn service_access(
    State(server): State<DocumentServer>,
    Path(name): Path<String>,
    headers: HeaderMap,
    request: Request,
) -> Response {
    let (principal, permit) = admitted!(server, headers);
    let Some(service) = server.inner.config.service_principal.clone() else {
        return code(StatusCode::NOT_FOUND, "injection_disabled");
    };
    // A grant appends to the room log, so it is a write under the byte quota.
    if server.entry(&name).is_some()
        && let Err(refusal) = server.inner.quotas.admit_write(&name)
    {
        return refusal.response();
    }
    let body = ran!(server.read_body(request).await);
    let request: ServiceAccess = match serde_json::from_slice(&body) {
        Ok(request) => request,
        Err(error) => return failure(&error.into()),
    };
    let entry = room!(server, name);
    let role = request.editor.then_some(Role::Editor);
    // `grant` itself refuses any actor except the immutable room owner.
    let quotas = server.inner.quotas.clone();
    ran!(
        server
            .run(&entry.host, &permit, move |room| {
                room.grant(&principal, &service, role)?;
                quotas.refresh_log(&name);
                Ok(())
            })
            .await
    );
    entry.host.notify();
    entry.host.notify_document_suggestions();
    entry.host.notify_root_set_manifest();
    reply(StatusCode::OK, &json!({"kind":"serviceAccess","editor":request.editor}))
}

fn member_list(room: &str, owner: &str, members: &[(String, &'static str)]) -> Response {
    let members: Vec<Value> = members
        .iter()
        .map(|(principal, role)| json!({"principal":principal,"role":role}))
        .collect();
    reply(
        StatusCode::OK,
        &json!({"format":"breditor/relay-room-members","formatVersion":1,"room":room,
            "owner":owner,"members":members}),
    )
}
/// The room's owner and current grants. Any current member (Reader or above) may list them.
async fn members(
    State(server): State<DocumentServer>,
    Path(name): Path<String>,
    headers: HeaderMap,
) -> Response {
    let (principal, permit) = admitted!(server, headers);
    let entry = room!(server, name);
    let (owner, members) = ran!(
        server
            .run(&entry.host, &permit, move |room| {
                Ok((room.owner().to_owned(), room.members(&principal)?))
            })
            .await
    );
    member_list(&name, &owner, &members)
}

/// The outcome of an owner's role change inside the room transaction.
enum MemberChange {
    Done(String, Vec<(String, &'static str)>),
    OwnerRole,
    Quota(quotas::Refusal),
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MemberRole {
    // Required: `null` revokes, an absent field is a malformed request.
    #[serde(deserialize_with = "Option::deserialize")]
    role: Option<Role>,
}
/// Owner-only role change (`null` revokes). Setting the current role appends nothing.
async fn set_member_role(
    State(server): State<DocumentServer>,
    Path((name, target)): Path<(String, String)>,
    headers: HeaderMap,
    request: Request,
) -> Response {
    let (principal, permit) = admitted!(server, headers);
    let body = ran!(server.read_body(request).await);
    let request: MemberRole = match serde_json::from_slice(&body) {
        Ok(request) => request,
        Err(error) => return failure(&error.into()),
    };
    if crate::access::principal(&target).is_err() {
        return code(StatusCode::BAD_REQUEST, "invalid_request");
    }
    // The service principal's access is administered only by `service-access`.
    if server.inner.config.service_principal.as_deref() == Some(target.as_str()) {
        return code(StatusCode::CONFLICT, "service_principal");
    }
    let entry = room!(server, name);
    let role = request.role;
    let (quotas, room_name) = (server.inner.quotas.clone(), name.clone());
    let host = entry.host.clone();
    let outcome = ran!(
        server
            .run(&entry.host, &permit, move |room| {
                // Ownership first: a non-owner learns nothing about the tenant's quota state.
                if !room.is_owner(&principal)? {
                    return Err(Error::Permission);
                }
                if target == room.owner() {
                    return Ok(MemberChange::OwnerRole);
                }
                let current = room.account_role(&target);
                let wanted = role.map(|r| if r == Role::Editor { "editor" } else { "reader" });
                let changed = current != wanted;
                // Only a grant is metered: revoking access (and a no-op) is never blocked by the
                // byte quota, so an owner at the storage limit can still remove a member.
                if changed
                    && role.is_some()
                    && let Err(refusal) = quotas.admit_write(&room_name)
                {
                    return Ok(MemberChange::Quota(refusal));
                }
                if changed {
                    room.grant(&principal, &target, role)?;
                    quotas.refresh_log(&room_name);
                    // Finish the durable change and wake sockets even if the caller left.
                    host.notify();
                    host.notify_document_suggestions();
                    host.notify_root_set_manifest();
                }
                Ok(MemberChange::Done(room.owner().to_owned(), room.members(&principal)?))
            })
            .await
    );
    let (owner, members) = match outcome {
        MemberChange::Done(owner, members) => (owner, members),
        MemberChange::OwnerRole => return code(StatusCode::CONFLICT, "owner_role"),
        MemberChange::Quota(refusal) => return refusal.response(),
    };
    member_list(&name, &owner, &members)
}

/// Owner-only: enable the room's suggestion lane (idempotent). `201` when newly enabled.
async fn enable_suggestions(
    State(server): State<DocumentServer>,
    Path(name): Path<String>,
    headers: HeaderMap,
) -> Response {
    let (principal, permit) = admitted!(server, headers);
    let entry = room!(server, name);
    let (host, quotas, room_name) = (entry.host.clone(), server.inner.quotas.clone(), name.clone());
    let outcome = ran!(
        server
            .run(&entry.host, &permit, move |room| {
                if !room.is_owner(&principal)? {
                    return Err(Error::Permission);
                }
                if room.document_suggestions_enabled(&principal)? {
                    return Ok(Ok(false));
                }
                if room.writer_transport_version() != 2 {
                    return Ok(Err(None));
                }
                // Enabling appends a durable record: metered like a role grant.
                if let Err(refusal) = quotas.admit_write(&room_name) {
                    return Ok(Err(Some(refusal)));
                }
                room.enable_document_suggestions(&principal)?;
                quotas.refresh_log(&room_name);
                host.notify_document_suggestions();
                Ok(Ok(true))
            })
            .await
    );
    match outcome {
        Ok(created) => reply(
            if created { StatusCode::CREATED } else { StatusCode::OK },
            &json!({"kind":"suggestions","enabled":true}),
        ),
        Err(None) => code(StatusCode::CONFLICT, "writer_transport_v2_required"),
        Err(Some(refusal)) => refusal.response(),
    }
}

/// The caller's own current suggestion rights (any member; disabled lanes answer 409).
async fn suggestion_permissions(
    State(server): State<DocumentServer>,
    Path(name): Path<String>,
    headers: HeaderMap,
) -> Response {
    let (principal, permit) = admitted!(server, headers);
    let entry = room!(server, name);
    let permissions = ran!(
        server
            .run(&entry.host, &permit, move |room| {
                if !room.document_suggestions_enabled(&principal)? {
                    return Ok(None);
                }
                Ok(Some(room.suggestion_permissions(&principal)?))
            })
            .await
    );
    match permissions {
        None => code(StatusCode::CONFLICT, "suggestions_not_enabled"),
        Some(permissions) => reply(
            StatusCode::OK,
            &json!({"kind":"suggestionPermissions","permissions":permissions}),
        ),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MemberSuggestionRole {
    // Required: `null` revokes, an absent field is a malformed request.
    #[serde(deserialize_with = "Option::deserialize")]
    role: Option<crate::SuggestionRole>,
}
/// Owner-only: grant (`propose` / `review`) or revoke (`null`) a member's suggestion role. Accept
/// still also requires the member's current Editor role. Setting the current role appends nothing.
async fn set_member_suggestion_role(
    State(server): State<DocumentServer>,
    Path((name, target)): Path<(String, String)>,
    headers: HeaderMap,
    request: Request,
) -> Response {
    let (principal, permit) = admitted!(server, headers);
    let body = ran!(server.read_body(request).await);
    let request: MemberSuggestionRole = match serde_json::from_slice(&body) {
        Ok(request) => request,
        Err(error) => return failure(&error.into()),
    };
    if crate::access::principal(&target).is_err() {
        return code(StatusCode::BAD_REQUEST, "invalid_request");
    }
    if server.inner.config.service_principal.as_deref() == Some(target.as_str()) {
        return code(StatusCode::CONFLICT, "service_principal");
    }
    let entry = room!(server, name);
    let role = request.role;
    let (host, quotas, room_name, lookup) =
        (entry.host.clone(), server.inner.quotas.clone(), name.clone(), target.clone());
    let outcome = ran!(
        server
            .run(&entry.host, &permit, move |room| {
                if !room.is_owner(&principal)? {
                    return Err(Error::Permission);
                }
                if lookup == room.owner() {
                    return Ok(None);
                }
                if !room.document_suggestions_enabled(&principal)? {
                    return Ok(Some(Err(StatusCode::CONFLICT)));
                }
                let current = room.suggestion_role(&lookup)?;
                if current != role {
                    if role.is_some()
                        && let Err(refusal) = quotas.admit_write(&room_name)
                    {
                        return Ok(Some(Ok(Err(refusal))));
                    }
                    room.grant_document_suggestions(&principal, &lookup, role)?;
                    quotas.refresh_log(&room_name);
                    host.notify_document_suggestions();
                }
                Ok(Some(Ok(Ok(room.suggestion_role(&lookup)?))))
            })
            .await
    );
    match outcome {
        None => code(StatusCode::CONFLICT, "owner_role"),
        Some(Err(_)) => code(StatusCode::CONFLICT, "suggestions_not_enabled"),
        Some(Ok(Err(refusal))) => refusal.response(),
        Some(Ok(Ok(role))) => reply(
            StatusCode::OK,
            &json!({"kind":"suggestionRole","room":name,"principal":target,"role":role}),
        ),
    }
}

/// Review-aware export (opt-in `review.export`): the accepted document and every proposal with
/// its state and attribution. Reader access. The accepted-only export stays `GET /rooms/{room}`.
async fn review_export(
    State(server): State<DocumentServer>,
    Path(name): Path<String>,
    headers: HeaderMap,
) -> Response {
    let (principal, permit) = admitted!(server, headers);
    if !server.inner.config.review.export {
        return code(StatusCode::NOT_FOUND, "not_found");
    }
    let entry = room!(server, name);
    let exported = ran!(
        server
            .run(&entry.host, &permit, move |room| {
                let snapshot = room.document_snapshot(&principal)?;
                let suggestions = if room.document_suggestions_enabled(&principal)? {
                    room.document_review_export(&principal)?
                } else {
                    Vec::new()
                };
                Ok((snapshot, suggestions))
            })
            .await
    );
    let (snapshot, suggestions) = exported;
    let document: Value = serde_json::from_str(&snapshot.document).unwrap_or(Value::Null);
    reply(
        StatusCode::OK,
        &json!({"format":"breditor/relay-review-export","formatVersion":1,"room":name,
            "revision":snapshot.revision,"document":document,"suggestions":suggestions}),
    )
}

fn restriction_reply(room: &str, principal: &str, policy: Option<&str>) -> Response {
    let policy = policy.and_then(|json| serde_json::from_str::<Value>(json).ok());
    reply(
        StatusCode::OK,
        &json!({"format":"breditor/relay-room-restriction","formatVersion":1,"room":room,
            "principal":principal,"policy":policy}),
    )
}
/// A member's room-authority restricted-editing policy (`null` when unrestricted). Readable by
/// the owner and by that member only.
async fn member_restriction(
    State(server): State<DocumentServer>,
    Path((name, target)): Path<(String, String)>,
    headers: HeaderMap,
) -> Response {
    let (principal, permit) = admitted!(server, headers);
    if crate::access::principal(&target).is_err() {
        return code(StatusCode::BAD_REQUEST, "invalid_request");
    }
    let entry = room!(server, name);
    let lookup = target.clone();
    let policy = ran!(
        server
            .run(&entry.host, &permit, move |room| room.editing_restriction(&principal, &lookup))
            .await
    );
    restriction_reply(&name, &target, policy.as_deref())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MemberRestriction {
    // Required: `null` lifts the restriction, an absent field is a malformed request.
    #[serde(deserialize_with = "Option::deserialize")]
    policy: Option<Value>,
}
/// Owner-only: restrict a member to editable regions (`breditor/rich-restricted-policy` V1) or
/// lift the restriction (`null`). Enforced by the room on every later writer group and accepted
/// suggestion effect of that member; the member's live writer leases are fenced. Repeating the
/// current policy appends nothing.
async fn set_member_restriction(
    State(server): State<DocumentServer>,
    Path((name, target)): Path<(String, String)>,
    headers: HeaderMap,
    request: Request,
) -> Response {
    let (principal, permit) = admitted!(server, headers);
    let body = ran!(server.read_body(request).await);
    let request: MemberRestriction = match serde_json::from_slice(&body) {
        Ok(request) => request,
        Err(error) => return failure(&error.into()),
    };
    if crate::access::principal(&target).is_err() {
        return code(StatusCode::BAD_REQUEST, "invalid_request");
    }
    if server.inner.config.service_principal.as_deref() == Some(target.as_str()) {
        return code(StatusCode::CONFLICT, "service_principal");
    }
    let policy = request.policy.map(|policy| policy.to_string());
    let entry = room!(server, name);
    let (host, quotas, room_name, lookup) =
        (entry.host.clone(), server.inner.quotas.clone(), name.clone(), target.clone());
    let outcome = ran!(
        server
            .run(&entry.host, &permit, move |room| {
                if !room.is_owner(&principal)? {
                    return Err(Error::Permission);
                }
                if lookup == room.owner() {
                    return Ok(None);
                }
                // Like a role grant, setting a policy is metered; lifting one, or repeating the
                // current policy in any equivalent spelling, never is.
                let wanted = match policy.as_deref() {
                    Some(json) => {
                        breditor_collab_feasibility::rich_replica::restricted_policy_from_json(
                            json,
                        )?
                        .map(|parsed| {
                            breditor_collab_feasibility::rich_replica::restricted_policy_json(
                                &parsed,
                            )
                        })
                    }
                    None => None,
                };
                if wanted.is_some()
                    && room.editing_restriction(&principal, &lookup)? != wanted
                    && let Err(refusal) = quotas.admit_write(&room_name)
                {
                    return Ok(Some(Err(refusal)));
                }
                if room.restrict_editing(&principal, &lookup, policy.as_deref())? {
                    quotas.refresh_log(&room_name);
                    // Wake fenced sockets even if the caller left.
                    host.notify();
                }
                Ok(Some(Ok(room.editing_restriction(&principal, &lookup)?)))
            })
            .await
    );
    match outcome {
        None => code(StatusCode::CONFLICT, "owner_role"),
        Some(Err(refusal)) => refusal.response(),
        Some(Ok(policy)) => restriction_reply(&name, &target, policy.as_deref()),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct InjectRequest<Commands = Vec<Value>> {
    base_revision: String,
    commands: Commands,
}
fn decode_inject_request<T: DeserializeOwned>(
    body: &[u8],
) -> std::result::Result<InjectRequest<T>, Response> {
    let request: InjectRequest<T> = decode_request(body)?;
    if request.base_revision.len() > 64 * 1024 {
        return Err(code(StatusCode::BAD_REQUEST, "invalid_request"));
    }
    Ok(request)
}

fn commands(values: Vec<Value>, max: usize) -> std::result::Result<Vec<Command>, Response> {
    isolation::decode_commands(values, max).map_err(isolation::Refusal::response)
}
async fn inject(
    State(server): State<DocumentServer>,
    Path(name): Path<String>,
    headers: HeaderMap,
    request: Request,
) -> Response {
    let (principal, permit) = admitted!(server, headers);
    let config = &server.inner.config;
    if !config.injection || !config.injectors.contains(&principal) {
        // A verified account refused on an existing room is audited; unknown rooms are not targets.
        // At most one record per actor per window, so refused accounts cannot grow the log freely.
        let at = (server.inner.clock)();
        if config.injection
            && server.entry(&name).is_some()
            && server.inner.write_denials.admit(&principal, at)
        {
            let record = audit::Record::write("document.inject", at, &principal, &name);
            let record = record.outcome("denied", Some("permission_denied"));
            return audit_response(&server, record, failure(&Error::Permission)).await;
        }
        return failure(&Error::Permission);
    }
    // Byte quota before the body is read (an unknown room still answers `404` below).
    if server.entry(&name).is_some()
        && let Err(refusal) = server.inner.quotas.admit_write(&name)
    {
        return refusal.response();
    }
    let body = ran!(server.read_body(request).await);
    let (request, parent_decode) = if let Some(isolation) = &server.inner.isolation {
        ran!(decode_inject_request::<envelope::JsonArraySyntax>(&body));
        if let Err(refusal) = server.inner.quotas.admit_worker(&principal) {
            return refusal.response();
        }
        let checked =
            isolation.inject(config.limits.max_commands, body.clone(), permit.clone()).await;
        ran!(server.charge_worker(&principal, checked));
        let parent_decode = ran!(isolation.parent_decode().await);
        (ran!(decode_request(&body)), Some(parent_decode))
    } else {
        (ran!(decode_inject_request(&body)), None)
    };
    drop(body);
    let commands = ran!(commands(request.commands, config.limits.max_commands));
    let entry = room!(server, name);
    let Some(service) = entry.service.clone() else {
        return code(StatusCode::NOT_FOUND, "injection_disabled");
    };
    let base = request.base_revision;
    let store = HttpRasterStore::of(&entry.host);
    let quotas = server.inner.quotas.clone();
    // Admitted requests on an existing room are audited (`document.inject`): `started` before the
    // service writer can change the room (fail closed), then one terminal record.
    let record = audit::Record::write("document.inject", (server.inner.clock)(), &principal, &name)
        .base_revision(&base);
    let run = InjectRun {
        log: server.clone(),
        principal,
        base,
        commands,
        record,
        service,
        store,
        quotas,
        name,
    };
    let outcome = ran!(
        server
            .run(&entry.host, &permit, move |room| {
                // Held until the admitted batch has been applied, even past the handler deadline.
                let _parent_decode = parent_decode;
                run.apply(room)
            })
            .await
    );
    let (outcome, revision, recorded) = outcome;
    let response = match outcome {
        Ok(injection::Outcome::Durable(receipt)) => {
            entry.host.notify();
            // Already durable: a failed terminal record does not turn it into an error.
            return reply(
                StatusCode::OK,
                &json!({"kind":"injected","author":config.service_principal,
                    "revision":revision,"receipt":receipt}),
            );
        }
        Ok(injection::Outcome::Unchanged) => {
            reply(StatusCode::OK, &json!({"kind":"unchanged","revision":revision}))
        }
        Err(InjectStep::Refused(injection::Refusal::Stale)) => reply(
            StatusCode::CONFLICT,
            &json!({"kind":"error","code":"stale_revision","revision":revision}),
        ),
        Err(InjectStep::Refused(injection::Refusal::AssetsRequired(assets))) => reply(
            StatusCode::CONFLICT,
            &json!({"kind":"error","code":"asset_bytes_required","revision":revision,"assets":assets}),
        ),
        Err(InjectStep::Failed(error)) => failure(&error),
        Err(InjectStep::AuditUnavailable) => {
            code(StatusCode::SERVICE_UNAVAILABLE, "audit_unavailable")
        }
    };
    if recorded { response } else { code(StatusCode::SERVICE_UNAVAILABLE, "audit_unavailable") }
}
enum InjectStep {
    Refused(injection::Refusal),
    Failed(Error),
    AuditUnavailable,
}
/// One audited injection inside the room transaction.
struct InjectRun {
    log: DocumentServer,
    principal: String,
    base: String,
    commands: Vec<Command>,
    record: audit::Record,
    service: Arc<std::sync::Mutex<injection::ServiceWriter>>,
    store: Option<HttpRasterStore>,
    quotas: Arc<quotas::Quotas>,
    name: String,
}
type InjectAnswer = (std::result::Result<injection::Outcome, InjectStep>, String, bool);
impl InjectRun {
    fn append(&self, record: &audit::Record) -> bool {
        self.log.inner.audit.append(record).is_ok()
    }
    fn apply(self, room: &mut Room) -> Result<InjectAnswer> {
        let record = self.record.clone();
        // The calling account must itself currently hold Editor; the service principal
        // separately must hold Editor (checked by the service writer).
        if let Err(error) = room.require_editor(&self.principal) {
            let refused = if matches!(error, Error::Permission) {
                record.without_base().outcome("denied", Some("permission_denied"))
            } else {
                record.outcome("failed", Some(&error_code(&error)))
            };
            return Ok((Err(InjectStep::Failed(error)), String::new(), self.append(&refused)));
        }
        let current = room.document_revision()?;
        if self.base != current {
            let stale = record.result_revision(&current).outcome("stale", Some("stale_revision"));
            let recorded = self.append(&stale);
            return Ok((Err(InjectStep::Refused(injection::Refusal::Stale)), current, recorded));
        }
        // Fail closed: the service writer never runs without a durable `started` record.
        if !self.append(&record.clone().outcome("started", None)) {
            return Ok((Err(InjectStep::AuditUnavailable), String::new(), false));
        }
        let mut writer = self.service.lock().map_err(|_| Error::NeedsRecovery)?;
        let outcome = writer.inject(
            room,
            &self.principal,
            self.store.as_ref(),
            &self.base,
            self.commands.clone(),
        );
        drop(writer);
        let revision = room.document_revision()?;
        let (outcome, terminal) = match outcome {
            Ok(injection::Outcome::Durable(receipt)) => {
                self.quotas.refresh_log(&self.name);
                let terminal = record.result_revision(&revision).outcome("injected", None);
                (Ok(injection::Outcome::Durable(receipt)), terminal)
            }
            Ok(injection::Outcome::Unchanged) => {
                let terminal = record.result_revision(&revision).outcome("unchanged", None);
                (Ok(injection::Outcome::Unchanged), terminal)
            }
            Err(injection::Failure::Refused(refusal)) => {
                let terminal = match &refusal {
                    injection::Refusal::Stale => {
                        record.result_revision(&revision).outcome("stale", Some("stale_revision"))
                    }
                    injection::Refusal::AssetsRequired(_) => {
                        record.outcome("failed", Some("asset_bytes_required"))
                    }
                };
                (Err(InjectStep::Refused(refusal)), terminal)
            }
            Err(injection::Failure::Relay(error)) => {
                let terminal = record.outcome("failed", Some(&error_code(&error)));
                (Err(InjectStep::Failed(error)), terminal)
            }
        };
        let recorded = self.append(&terminal);
        Ok((outcome, revision, recorded))
    }
}
fn error_code(error: &Error) -> String {
    super::wire::error(error)["code"].as_str().unwrap_or("invalid_request").to_owned()
}
/// Append one audit record on a blocking thread, then answer `response` (or `503` when the record
/// could not be written).
async fn audit_response(
    server: &DocumentServer,
    record: audit::Record,
    response: Response,
) -> Response {
    let log = server.clone();
    match tokio::task::spawn_blocking(move || log.inner.audit.append(&record)).await {
        Ok(Ok(())) => response,
        _ => code(StatusCode::SERVICE_UNAVAILABLE, "audit_unavailable"),
    }
}

/// The caller's tenant: limits, current usage and cumulative refusal counters.
async fn usage(State(server): State<DocumentServer>, headers: HeaderMap) -> Response {
    let (principal, _permit) = admitted!(server, headers);
    match server.inner.quotas.usage(&principal) {
        Ok(usage) => reply(StatusCode::OK, &usage),
        Err(error) => failure(&error),
    }
}
/// Supervised worker counters (administrators only).
async fn workers(State(server): State<DocumentServer>, headers: HeaderMap) -> Response {
    let (principal, _permit) = admitted!(server, headers);
    if !server.inner.config.administrators.contains(&principal) {
        return failure(&Error::Permission);
    }
    reply(StatusCode::OK, &server.worker_report())
}
/// Every tenant's usage (administrators only).
async fn tenants_usage(State(server): State<DocumentServer>, headers: HeaderMap) -> Response {
    let (principal, _permit) = admitted!(server, headers);
    if !server.inner.config.administrators.contains(&principal) {
        return failure(&Error::Permission);
    }
    match server.inner.quotas.all_usage() {
        Ok(mut usage) => {
            usage["addresses"] = server.address_report();
            reply(StatusCode::OK, &usage)
        }
        Err(error) => failure(&error),
    }
}

async fn deliveries(State(server): State<DocumentServer>, headers: HeaderMap) -> Response {
    let (principal, _permit) = admitted!(server, headers);
    if !server.inner.config.administrators.contains(&principal) {
        return failure(&Error::Permission);
    }
    match server.inner.webhooks.deliveries().await {
        Ok(deliveries) => reply(StatusCode::OK, &deliveries),
        Err(error) => failure(&error),
    }
}

const MAX_DEAD_LETTER_ITEMS: usize = outbox::MAX_LISTED_DEAD_LETTERS;
const DEFAULT_DEAD_LETTER_PAGE: usize = 64;
/// Opaque dead-letter cursor `<sequence>.<endpoint>` (endpoint ids are `[A-Za-z0-9_-]{1,64}`).
fn encode_dead_letter_cursor((sequence, endpoint): &outbox::DeadLetterPosition) -> String {
    format!("{sequence}.{endpoint}")
}
fn decode_dead_letter_cursor(text: &str) -> Option<outbox::DeadLetterPosition> {
    let (sequence, endpoint) = text.split_once('.')?;
    let valid = !sequence.is_empty()
        && sequence.len() <= 20
        && sequence.bytes().all(|b| b.is_ascii_digit())
        && !endpoint.is_empty()
        && endpoint.len() <= 64
        && endpoint.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    if !valid {
        return None;
    }
    Some((sequence.parse().ok()?, endpoint.into()))
}
/// `GET /documents/v1/webhooks/dead-letters?limit=N&cursor=C` (administrators): dead letters
/// oldest first in durable sequence order. A page holds at most 256 items, so a whole page can be
/// retried or discarded with one `POST` of its `delivery`/`endpoint` pairs.
async fn dead_letter_page(
    State(server): State<DocumentServer>,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let (principal, _permit) = admitted!(server, headers);
    if !server.inner.config.administrators.contains(&principal) {
        return failure(&Error::Permission);
    }
    let limit = match query(&uri, "limit").map(|l| l.parse::<usize>()) {
        None => DEFAULT_DEAD_LETTER_PAGE,
        Some(Ok(limit)) if (1..=MAX_DEAD_LETTER_ITEMS).contains(&limit) => limit,
        Some(_) => return code(StatusCode::BAD_REQUEST, "invalid_request"),
    };
    let after = match query(&uri, "cursor").map(|c| decode_dead_letter_cursor(&c)) {
        None => None,
        Some(Some(position)) => Some(position),
        Some(None) => return code(StatusCode::BAD_REQUEST, "invalid_request"),
    };
    match server.inner.webhooks.dead_letter_page(after, limit).await {
        Ok((items, next, total)) => reply(
            StatusCode::OK,
            &json!({"kind":"deadLetters","deadLetters":items,"total":total,
                "nextCursor":next.as_ref().map(encode_dead_letter_cursor)}),
        ),
        Err(error) => failure(&error),
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DeadLetterRequest {
    action: String,
    deliveries: Vec<DeadLetterItem>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DeadLetterItem {
    delivery: String,
    endpoint: String,
}
/// Administrator retry (a new attempt round, delivered in sequence order) or discard of dead
/// letters. The change is durable before the response; results are per item.
async fn dead_letters(
    State(server): State<DocumentServer>,
    headers: HeaderMap,
    request: Request,
) -> Response {
    let (principal, _permit) = admitted!(server, headers);
    if !server.inner.config.administrators.contains(&principal) {
        return failure(&Error::Permission);
    }
    let body = ran!(server.read_body(request).await);
    let request: DeadLetterRequest = match serde_json::from_slice(&body) {
        Ok(request) => request,
        Err(error) => return failure(&error.into()),
    };
    let action = match request.action.as_str() {
        "retry" => outbox::Action::Retry,
        "discard" => outbox::Action::Discard,
        _ => return code(StatusCode::BAD_REQUEST, "invalid_request"),
    };
    if request.deliveries.is_empty()
        || request.deliveries.len() > MAX_DEAD_LETTER_ITEMS
        || request.deliveries.iter().any(|d| d.delivery.len() > 128 || d.endpoint.len() > 64)
    {
        return code(StatusCode::BAD_REQUEST, "dead_letter_budget");
    }
    let items = request.deliveries.into_iter().map(|d| (d.delivery, d.endpoint)).collect();
    match server.inner.webhooks.administer(action, items).await {
        Ok(results) => reply(
            StatusCode::OK,
            &json!({"kind":"deadLetters","action":request.action,"results":results}),
        ),
        Err(error) => failure(&error),
    }
}
