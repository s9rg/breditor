//! Opt-in multi-room document server: authenticated REST reads, room creation/archival, bounded
//! server-side content injection through native shared commands, and signed webhooks.
//!
//! Nothing here is reachable from the existing single-room routers. A host must explicitly build a
//! [`DocumentServer`] from a `breditor/relay-document-api` V1 configuration; every capability in
//! that file defaults to off. Each room keeps its original [`Host`] authority, serialized room
//! transactions, writer leases, WebSocket protocol and asset store.
// Handlers short-circuit with an already-rendered HTTP response; boxing it buys nothing here.
#![allow(clippy::result_large_err)]
mod audit;
mod config;
mod injection;
mod outbox;
mod quotas;
mod retention;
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
use serde::Deserialize;
use serde_json::{Value, json};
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
    clock: DocumentServerClock,
    /// Every `/documents/v1` call authenticates through this gate.
    identity: Arc<IdentityGate>,
    /// Adapter mode only: the same gate, handed to each room's sockets and asset routes.
    room_identity: Option<Arc<IdentityGate>>,
    /// Per-tenant quotas and refusal counters.
    quotas: Arc<quotas::Quotas>,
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
            Some(worker.clone()),
            Arc::new(system_millis),
        )?;
        let monitor = server.observe_raster_worker(&worker);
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
            Some(worker.clone()),
        )?;
        let monitor = server.observe_raster_worker(&worker);
        Ok((server, monitor))
    }

    fn observe_raster_worker(&self, worker: &Worker) -> RasterWorkerMonitor {
        worker.monitor().with_transfer_slots(
            self.inner.traffic.asset_transfers.clone(),
            self.inner.config.limits.concurrent_asset_transfers,
        )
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
                    asset_transfers: Arc::new(Semaphore::new(
                        config.limits.concurrent_asset_transfers as usize,
                    )),
                },
                audit: audit::AuditLog::new(directory),
                revoked_denials: audit::RevokedDenials::default(),
                quotas: Arc::new(quotas::Quotas::new(
                    config.tenants.clone(),
                    config.service_principal.clone(),
                    directory,
                )),
                clock,
                config,
                raster_worker,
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
            let (room, _) = Room::open(&server.log(&name))?;
            let assets = AssetStore::open(&server.assets(&name), room.asset_binding())?;
            server.insert(&name, room, assets)?;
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
    fn insert(&self, name: &str, room: Room, mut assets: AssetStore) -> Result<()> {
        if self.inner.record_admissions {
            assets.record_admissions();
        }
        let owner = room.owner().to_owned();
        let mut host = create_shared_host(
            room,
            self.inner.authentication.clone(),
            Some(assets),
            Some(&self.inner.traffic),
            self.inner.raster_worker.clone(),
        );
        host.identity.clone_from(&self.inner.room_identity);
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
        if self.inner.webhooks.active() {
            watch::spawn(
                name.into(),
                host.clone(),
                self.inner.webhooks.clone(),
                self.inner.config.webhooks.debounce,
                stopped,
            );
        }
        rooms.insert(name.into(), Entry { host, service, stop: Arc::new(stop) });
        Ok(())
    }
    fn entry(&self, name: &str) -> Option<Entry> {
        self.inner.rooms.read().ok()?.get(name).filter(|entry| entry.serving()).cloned()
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
        entry.host.notify();
        entry.host.notify_review();
        entry.host.notify_document_versions();
        entry.host.notify_document_suggestions();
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
        self.inner.quotas.set_clock(clock);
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
            .route("/documents/v1/rooms/{room}/service-access", axum::routing::put(service_access))
            .route("/documents/v1/rooms/{room}/injections", axum::routing::post(inject))
            .route("/documents/v1/rooms/{room}/versions", get(versions::list))
            .route("/documents/v1/rooms/{room}/versions/{version}", get(versions::get))
            .route(
                "/documents/v1/rooms/{room}/versions/{version}/restore",
                axum::routing::post(versions::restore),
            )
            .route("/documents/v1/usage", get(usage))
            .route("/documents/v1/tenants/usage", get(tenants_usage))
            .route("/documents/v1/webhooks/deliveries", get(deliveries))
            .route("/documents/v1/webhooks/dead-letters", axum::routing::post(dead_letters))
            .layer(DefaultBodyLimit::max(self.inner.config.limits.max_request_bytes))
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

async fn room_socket(
    State(server): State<DocumentServer>,
    Path(room): Path<String>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Response {
    match server.entry(&room) {
        Some(entry) => super::upgrade(State(entry.host), headers, ws).await,
        None => StatusCode::NOT_FOUND.into_response(),
    }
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
mod restore_tests;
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
    match query(&uri, "format").as_deref() {
        None | Some("json") => {}
        // HTML/Markdown export is the TypeScript interchange package's job, run by the caller
        // over this canonical JSON; the Rust relay has no second exporter to drift from it.
        Some(_) => return code(StatusCode::NOT_ACCEPTABLE, "unsupported_format"),
    }
    let entry = room!(server, name);
    let snapshot = ran!(
        server.run(&entry.host, &permit, move |room| room.document_snapshot(&principal)).await
    );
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
struct CreateRequest {
    room: String,
    language_version: u32,
    #[serde(default)]
    standard: bool,
    configuration: Value,
    document: Value,
    #[serde(default)]
    service_access: bool,
}
fn create_room(path: &FsPath, request: &CreateRequest, owner: &str) -> Result<Room> {
    let configuration = request.configuration.to_string();
    let document = request.document.to_string();
    let (c, d) = (configuration.as_str(), document.as_str());
    match (request.language_version, request.standard) {
        (1, false) => Room::create(path, c, d, owner),
        (2, false) => Room::create_structural_v2(path, c, d, owner),
        (2, true) => Room::create_standard_structural_v2(path, c, d, owner),
        (3, false) => Room::create_layout_v3(path, c, d, owner),
        (3, true) => Room::create_standard_layout_v3(path, c, d, owner),
        (4, false) => Room::create_language_v4(path, c, d, owner),
        (4, true) => Room::create_standard_language_v4(path, c, d, owner),
        _ => Err(Error::Contract("rich language version")),
    }
}

fn persist_room(
    server: &DocumentServer,
    request: CreateRequest,
    owner: &str,
) -> std::result::Result<(String, Option<String>), Response> {
    // Keep the namespace and room-count checks coupled to durable creation and registration.
    let _creation = server.inner.creation.lock().map_err(|_| failure(&Error::NeedsRecovery))?;
    let (occupied, at_capacity) = {
        let rooms = server.inner.rooms.read().map_err(|_| failure(&Error::NeedsRecovery))?;
        (rooms.contains_key(&request.room), rooms.len() >= server.inner.config.limits.max_rooms)
    };
    let (log, assets) = (server.log(&request.room), server.assets(&request.room));
    let service_state = server.service_state(&request.room);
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
    let service = if request.service_access {
        match (&server.inner.config.service_principal, server.inner.config.injection) {
            (Some(service), true) => Some(service.as_str()),
            _ => return Err(code(StatusCode::BAD_REQUEST, "injection_disabled")),
        }
    } else {
        None
    };
    let reservation = match server.inner.quotas.reserve_room(&request.room, owner) {
        Ok(Some(reservation)) => reservation,
        Ok(None) => return Err(code(StatusCode::CONFLICT, "room_exists")),
        Err(refusal) => return Err(refusal.response()),
    };
    let mut room = create_room(&log, &request, owner).map_err(|error| failure(&error))?;
    if let Some(service) = service {
        room.grant(owner, service, Some(Role::Editor)).map_err(|error| failure(&error))?;
    }
    let assets =
        AssetStore::open(&assets, room.asset_binding()).map_err(|error| failure(&error))?;
    let revision = room.document_revision().ok();
    server.insert(&request.room, room, assets).map_err(|error| failure(&error))?;
    reservation.commit();
    Ok((request.room, revision))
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
    let request: CreateRequest = match serde_json::from_slice(&body) {
        Ok(request) => request,
        Err(error) => return failure(&error.into()),
    };
    if !valid_name(&request.room) {
        return code(StatusCode::BAD_REQUEST, "invalid_room_name");
    }
    // Once native creation starts, finish registration and event admission even if the client leaves.
    tokio::spawn(async move {
        let worker = server.clone();
        let owner = principal.clone();
        let work_permit = permit.clone();
        let created = tokio::task::spawn_blocking(move || {
            let _permit = work_permit;
            persist_room(&worker, request, &owner)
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
    reply(StatusCode::OK, &json!({"kind":"serviceAccess","editor":request.editor}))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct InjectRequest {
    base_revision: String,
    commands: Vec<Value>,
}
fn commands(values: Vec<Value>, max: usize) -> std::result::Result<Vec<Command>, Response> {
    if values.is_empty() || values.len() > max {
        return Err(code(StatusCode::BAD_REQUEST, "command_budget"));
    }
    values
        .into_iter()
        .map(|value| {
            if !value["kind"].as_str().is_some_and(|kind| config::INJECTABLE.contains(&kind)) {
                return Err(code(StatusCode::BAD_REQUEST, "command_not_injectable"));
            }
            serde_json::from_value(value).map_err(|error| failure(&error.into()))
        })
        .collect()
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
        return failure(&Error::Permission);
    }
    // Byte quota before the body is read (an unknown room still answers `404` below).
    if server.entry(&name).is_some()
        && let Err(refusal) = server.inner.quotas.admit_write(&name)
    {
        return refusal.response();
    }
    let body = ran!(server.read_body(request).await);
    let request: InjectRequest = match serde_json::from_slice(&body) {
        Ok(request) => request,
        Err(error) => return failure(&error.into()),
    };
    if request.base_revision.len() > 64 * 1024 {
        return code(StatusCode::BAD_REQUEST, "invalid_request");
    }
    let commands = ran!(commands(request.commands, config.limits.max_commands));
    let entry = room!(server, name);
    let Some(service) = entry.service.clone() else {
        return code(StatusCode::NOT_FOUND, "injection_disabled");
    };
    let base = request.base_revision;
    let store = HttpRasterStore::of(&entry.host);
    let quotas = server.inner.quotas.clone();
    let outcome = ran!(
        server
            .run(&entry.host, &permit, move |room| {
                // The calling account must itself currently hold Editor; the service principal
                // separately must hold Editor (checked by the service writer).
                room.require_editor(&principal)?;
                let mut writer = service.lock().map_err(|_| Error::NeedsRecovery)?;
                let outcome = match writer.inject(room, store.as_ref(), &base, commands) {
                    Ok(outcome) => {
                        if matches!(outcome, injection::Outcome::Durable(_)) {
                            quotas.refresh_log(&name);
                        }
                        Ok(outcome)
                    }
                    Err(injection::Failure::Refused(refusal)) => Err(refusal),
                    Err(injection::Failure::Relay(error)) => return Err(error),
                };
                Ok((outcome, room.document_revision()?))
            })
            .await
    );
    let (outcome, revision) = outcome;
    match outcome {
        Ok(injection::Outcome::Durable(receipt)) => {
            entry.host.notify();
            reply(
                StatusCode::OK,
                &json!({"kind":"injected","author":config.service_principal,
                    "revision":revision,"receipt":receipt}),
            )
        }
        Ok(injection::Outcome::Unchanged) => {
            reply(StatusCode::OK, &json!({"kind":"unchanged","revision":revision}))
        }
        Err(injection::Refusal::Stale) => reply(
            StatusCode::CONFLICT,
            &json!({"kind":"error","code":"stale_revision","revision":revision}),
        ),
        Err(injection::Refusal::AssetsRequired(assets)) => reply(
            StatusCode::CONFLICT,
            &json!({"kind":"error","code":"asset_bytes_required","revision":revision,"assets":assets}),
        ),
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
/// Every tenant's usage (administrators only).
async fn tenants_usage(State(server): State<DocumentServer>, headers: HeaderMap) -> Response {
    let (principal, _permit) = admitted!(server, headers);
    if !server.inner.config.administrators.contains(&principal) {
        return failure(&Error::Permission);
    }
    match server.inner.quotas.all_usage() {
        Ok(usage) => reply(StatusCode::OK, &usage),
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

const MAX_DEAD_LETTER_ITEMS: usize = 256;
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
