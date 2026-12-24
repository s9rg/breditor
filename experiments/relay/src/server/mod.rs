//! Loopback reference WebSocket host. All native transactions and blocking fsync run off the
//! async I/O workers, inside the same serialized room authority. Public untrusted hosting still
//! requires the planned resource-limited import worker, TLS and deployment qualification.
mod abuse;
pub use abuse::{
    ConnectionGuard, ConnectionLimits, ForwardedHeader, GuardedConnection, GuardedListener,
    MAX_TRUSTED_PROXY_NETWORKS, PeerAddress, TrustedProxies,
};
mod asset_retention;
mod assets;
mod continued_assets;
pub use crate::room::{
    ContinuedRasterRoomBackupFiles, ContinuedRasterRoomClientArchives,
    RecoveredContinuedRasterRoom, RecoveredContinuedRasterRoomIdentity,
};
pub use continued_assets::{
    ContinuedAssetServerHandle, ContinuedRasterActivation, ContinuedRasterActivationApproval,
    ContinuedRasterNativeTailInspection, ContinuedRasterNativeTailOutcome,
    ContinuedRasterNativeTailPlan, ContinuedRasterNativeTailRepair, ContinuedRasterRestart,
    ContinuedRasterRoomBackupIdentity, ContinuedRasterRoomInputReport,
    ContinuedRasterRotationInspection, ContinuedRasterRotationPlan, ContinuedRasterRotationRepair,
    ContinuedRasterRotationRepairOutcome, ContinuedRasterSeal, ContinuedRasterSealing,
    ContinuedRasterUploadInspection, ContinuedRasterUploadPlan, ContinuedRasterUploadRepair,
    ContinuedRasterUploadRepairOutcome, SealedContinuedRasterActivation,
    router_with_continued_assets_and_deployment_lease,
};
mod authentication;
mod backup;
mod connection;
mod deployment_fence;
mod documents;
mod edit_isolation;
pub use edit_isolation::{
    EditWorkerStats, IsolatedEdits, MAX_MIRRORED_ARCHIVE_BYTES, run_room_mirror_worker,
};
mod generation_backup;
mod generation_recovery;
mod http;
mod identity;
mod metrics;
mod operations_configuration;
mod publication_connections;
mod recovered_discussions;
mod segment_handover;
mod serving_sessions;
mod tls;
mod versions;
#[cfg(test)]
mod websocket_drain_test;
mod wire;
pub use crate::log::generations::PendingNativeLogRotation;
use crate::{Error, Result, Room};
pub use asset_retention::{
    AssetRetentionHandle, router_with_asset_retention,
    router_with_asset_retention_and_isolated_edits, sweep_unreferenced_room_assets,
};
pub use authentication::{Authentication, STATIC_ACCOUNT_ISSUER};
use axum::{
    Extension, Router,
    extract::{State, WebSocketUpgrade},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
};
pub use backup::{
    ContentAddressedServerAssets, MAX_SERVER_ASSET_AVAILABILITY_BYTES, SealedServerHandover,
    ServerAssetAvailabilityCoverage, ServerAssetAvailabilityMissing, ServerAssetAvailabilityRead,
    ServerAssetRecoveryState, ServerAssetResolution, ServerBackupHandle,
    ServerRecoveryAssetCoverage, ServerRecoveryAssetProvider, ServerRecoveryContinuationCoverage,
    ServerRecoveryContinuationIdentity, ServerRecoveryCoverage, ServerRecoveryState,
    ServerRecoveryStateIdentity, VerifiedServerAssetAvailability, VerifiedServerRecoveryAssets,
    VerifiedServerRecoveryContinuation, VerifiedServerRecoveryState, router_with_server_backups,
    router_with_server_backups_and_deployment_lease,
};
pub use deployment_fence::{
    RoomDeploymentAuthority, RoomDeploymentIdentity, RoomDeploymentLease, RoomDeploymentSelection,
    router_with_assets_and_deployment_lease, router_with_deployment_lease,
};
#[doc(hidden)]
pub use documents::run_decode_worker as run_document_worker;
pub use documents::{
    AutomaticSnapshotCounters, DocumentServer, DocumentServerClock, DocumentServerConfiguration,
    DocumentServerIdentity, WEBHOOK_SIGNATURE_HEADER, sign_webhook, verify_webhook_signature,
};
pub use generation_backup::{
    LogGenerationHandoverStatus, LogGenerationServerBackupHandle, PreparedLogGenerationHandover,
    PreparedLogGenerationHandoverIdentity, SealedLogGenerationHandover,
    router_with_log_generation_backups_and_asset_retention,
    router_with_log_generation_backups_and_deployment_lease,
};
pub use generation_recovery::{
    ActivatedNativeLogGenerationHost, DurableNativeActivationControl,
    DurableNativeActivationControlIdentity, MAX_DELIVERY_PATH_ANCESTORS,
    MAX_DELIVERY_PATH_ARCHIVE_BYTES, NativeGenerationActivationCheckpointStatus,
    NativeGenerationActivationPrepareOptions, NativeLogGenerationActivationIdentity,
    NativeRoomPublication, NativeRoomPublicationBinding, NativeRoomPublicationIdentity,
    NativeRoomPublicationReceipt, NativeRoomPublicationRequest, PhysicalRoomRecoveryControl,
    PhysicalRoomRecoveryControlIdentity, PhysicalServerAssetAvailabilityRead,
    PhysicalServerAssetRecoveryState, PhysicalServerRecoveryAssetCoverage,
    PhysicalServerRoomRecoveryCoverage, PhysicalServerRoomRecoveryState,
    PhysicalServerRoomRecoveryStateIdentity, PreparedLogGenerationRecoveryHost,
    PreparedNativeGenerationActivation, PreparedNativeGenerationActivationIdentity,
    PreparedPhysicalRoomRecoveryHost, ReopenedSealedNativeRestartHost,
    SealedNativeRasterUploadInspection, SealedNativeRasterUploadRecoveryFiles,
    SealedNativeRestartBootstrap, SealedNativeRestartBootstrapCoverage,
    SealedNativeRestartHostCoverage, SealedNativeRestartSelection,
    SealedNativeRotationAndRasterCompletionFiles, SealedNativeRotationAndRasterInspection,
    SealedNativeRotationCompletionFiles, SealedNativeRotationInspection,
    SealedNativeTailAndRasterInspection, SealedNativeTailAndRasterRepairFiles,
    SealedNativeTailInspection, SealedNativeTailRepairFiles, SealedNativeTailRepairOutcome,
    ServerLogGenerationAssetAvailabilityRead, ServerLogGenerationAssetRecoveryState,
    ServerLogGenerationDeliveryContinuationIdentity, ServerLogGenerationDeliveryPathIdentity,
    ServerLogGenerationDeliveryPathRecoveryControl,
    ServerLogGenerationDeliveryPathRecoveryControlIdentity,
    ServerLogGenerationDeliveryRecoveryControl, ServerLogGenerationDeliveryRecoveryControlIdentity,
    ServerLogGenerationHandoverDeliveryPathIdentity,
    ServerLogGenerationHandoverDeliveryPathOptions,
    ServerLogGenerationHandoverDeliveryPathRecoveryControlIdentity,
    ServerLogGenerationRecoveryAssetCoverage, ServerLogGenerationRecoveryControl,
    ServerLogGenerationRecoveryControlIdentity, ServerLogGenerationRecoveryCoverage,
    ServerLogGenerationRecoveryState, ServerLogGenerationRecoveryStateIdentity,
    VerifiedPhysicalServerRecoveryAssets, VerifiedPhysicalServerRoomRecoveryState,
    VerifiedServerLogGenerationDeliveryContinuation, VerifiedServerLogGenerationDeliveryPath,
    VerifiedServerLogGenerationHandoverDeliveryPath, VerifiedServerLogGenerationRecoveryAssets,
    VerifiedServerLogGenerationRecoveryState, complete_sealed_native_rotation,
    complete_sealed_native_rotation_and_raster, inspect_sealed_native_raster_upload,
    inspect_sealed_native_restart, inspect_sealed_native_restart_to,
    inspect_sealed_native_rotation, inspect_sealed_native_rotation_and_raster,
    inspect_sealed_native_tail, inspect_sealed_native_tail_and_raster,
    open_sealed_native_restart_host, prepare_durable_native_activation_control,
    prepare_log_generation_delivery_path_recovery_control,
    prepare_log_generation_delivery_recovery_control,
    prepare_log_generation_handover_delivery_path_recovery_control,
    prepare_log_generation_recovery_control, prepare_log_generation_recovery_host,
    prepare_log_generation_recovery_host_file, prepare_native_room_publication,
    prepare_physical_room_recovery_control, prepare_physical_room_recovery_host,
    reconstruct_log_generation_recovery_host, reopen_sealed_native_restart_host,
    repair_sealed_native_tail, repair_sealed_native_tail_and_raster,
    retire_sealed_native_raster_upload,
};
pub use identity::{
    AuthenticatedPrincipal, BuiltIdentity, CachedJwks, CachedJwksPolicy, Credentials,
    FileRevocations, HttpsClient, HttpsError, HttpsIntrospection, HttpsJwksSource, HttpsRequest,
    HttpsUrl, IdentityAdapter, IdentityClock, IdentityConfiguration, IdentityError,
    IdentityKeySource, IntrospectionConfiguration, IntrospectionTransport, JsonWebKey,
    JsonWebKeySet, JwksProvider, JwksSource, JwsAlgorithm, MAX_CREDENTIAL_BYTES, OidcJwtAdapter,
    OidcJwtConfiguration, OidcProviderMetadata, RevocationCheck, RevocationList, StaticJwks,
    TokenIntrospectionAdapter, discover, discovery_url, read_client_secret,
};
#[doc(hidden)]
pub use metrics::{METRICS_CONTENT_TYPE, RelayMetrics};
pub use operations_configuration::{
    AssetRetentionConfiguration, DEFAULT_ASSET_RETENTION_INTERVAL_SECONDS,
    DEFAULT_EVENT_LOG_FILE_BYTES, DEFAULT_EVENT_LOG_FILES, EventLogConfiguration,
    MIN_ASSET_RETENTION_GRACE_SECONDS, MIN_ASSET_RETENTION_INTERVAL_SECONDS,
    RelayOperationsConfiguration,
};
pub use publication_connections::WebSocketDrain;
pub(crate) use segment_handover::router_with_recovered_segment;
pub use segment_handover::{
    RelaySegmentDiscussionBackup, RelaySegmentDiscussionBackupIdentity,
    RelaySegmentHandoverApproval, RelaySegmentHandoverInputCoverage,
    RelaySegmentHandoverInputReport, RelaySegmentParticipantBranchInspection,
    RelaySegmentPortableBackupIdentity, RelaySegmentPortableSeal, RelaySegmentRetainedBackup,
    RelaySegmentRetainedBackupIdentity, RelaySegmentRetiredHistorySelection,
    SealedRelayRasterRetirement, SealedRelaySegmentActivation, VerifiedRelaySegmentHandoverInputs,
};
use std::sync::{Arc, Mutex};
pub use tls::{
    MAX_TLS_CONNECTIONS, MAX_TLS_PEM_BYTES, TLS_HANDSHAKE_TIMEOUT, TlsCertificates, TlsConnection,
    TlsError, TlsListener, check_bind,
};
use tokio::sync::{OwnedSemaphorePermit, Semaphore, TryAcquireError, watch};

const HOST_CONNECTIONS: u32 = 64;

mod raster_worker;
pub use serving_sessions::ServingSessions;
mod supervised_worker;
#[doc(hidden)]
pub use raster_worker::{RasterWorkerMonitor, RasterWorkerStats, run_worker as run_raster_worker};
pub use supervised_worker::WORKER_SANDBOX_ENV;

struct DocumentTrafficBudget {
    sockets: Arc<Semaphore>,
    /// Live sockets each room admits (`limits.socketsPerRoom`).
    room_sockets: usize,
    asset_transfers: Arc<Semaphore>,
}

struct TrafficBudget {
    room: Arc<Semaphore>,
    server: Option<Arc<Semaphore>>,
}

struct TrafficPermits {
    _room: OwnedSemaphorePermit,
    _server: Option<OwnedSemaphorePermit>,
}

impl TrafficBudget {
    fn new(room_limit: usize, server: Option<Arc<Semaphore>>) -> Self {
        Self { room: Arc::new(Semaphore::new(room_limit)), server }
    }

    fn acquire(&self) -> std::result::Result<TrafficPermits, TryAcquireError> {
        let room = self.room.clone().try_acquire_owned()?;
        let server =
            self.server.as_ref().map(|budget| budget.clone().try_acquire_owned()).transpose()?;
        Ok(TrafficPermits { _room: room, _server: server })
    }
}

#[derive(Clone)]
pub(super) struct Host {
    room: Arc<Mutex<Room>>,
    authentication: Arc<Authentication>,
    changed: watch::Sender<u64>,
    connections: Arc<TrafficBudget>,
    assets: Option<Arc<Mutex<crate::assets::AssetStore>>>,
    continued_assets: Option<Arc<Mutex<crate::ContinuedAssetStore>>>,
    continued_custody: Option<Arc<crate::room::ContinuedServingCustody>>,
    assets_changed: watch::Sender<u64>,
    asset_operations: Arc<assets::Operations>,
    presence_changed: watch::Sender<u64>,
    review_changed: watch::Sender<u64>,
    versions_changed: watch::Sender<u64>,
    version_operations: Arc<Semaphore>,
    discussion_operations: Arc<Semaphore>,
    discussion_publications: Arc<Semaphore>,
    suggestions_changed: watch::Sender<u64>,
    root_set_manifest_changed: watch::Sender<u64>,
    generation_custody: Option<Arc<crate::room::GenerationOperationCustody>>,
    generation_serving:
        Arc<std::sync::OnceLock<generation_recovery::NativeGenerationServingCustody>>,
    publication_connections: Option<Arc<publication_connections::Connections>>,
    /// Upgraded WebSocket sessions holding a clone of this host; see [`ServingSessions`].
    sessions: ServingSessions,
    deployment: deployment_fence::HostDeployment,
    relay_segment_custody: Option<Arc<crate::room::RelaySegmentServingCustody>>,
    /// Document-server identity adapter mode only: sockets and assets authenticate through it
    /// and live sockets are rechecked for expiry and revocation. `None` keeps static accounts.
    identity: Option<Arc<identity::IdentityGate>>,
    /// Document-server tenant quotas for this room's sockets, socket edits and asset uploads.
    /// `None` (every other router) enforces none.
    quota: Option<Arc<dyn RoomQuota>>,
    /// Document-server `isolation.edits`: this room's confined mirror, which rehearses WebSocket
    /// edit admission and version restore. `None` decodes in-process only.
    edits: Option<Arc<edit_isolation::EditIsolation>>,
}
/// Per-room view of the document server's tenant quotas. Refusals are wire error values
/// (`{"kind":"error","code":"quota_exceeded"|"rate_limited","quota":…}`).
// The HTTP refusals are already-rendered responses, like the document handlers'.
#[allow(clippy::result_large_err)]
pub(super) trait RoomQuota: Send + Sync {
    /// Admit one authenticated socket for `principal` (request rate, then connection count);
    /// dropping the returned slot releases it.
    fn open_socket(
        &self,
        principal: &str,
    ) -> std::result::Result<Box<dyn Send + Sync>, serde_json::Value>;
    /// Refuse a storage-growing write once the room owner's tenant is at its byte quota.
    fn admit_write(&self) -> std::result::Result<(), serde_json::Value>;
    /// One token from `principal`'s tenant request bucket (`429 rate_limited` otherwise).
    fn admit_request(&self, principal: &str) -> std::result::Result<(), Response>;
    /// [`RoomQuota::admit_write`] rendered for HTTP (`403 quota_exceeded`).
    fn admit_upload(&self) -> std::result::Result<(), Response>;
    /// Re-measure the room log after a durable socket edit.
    fn log_written(&self);
    /// One token from `principal`'s tenant socket-message bucket and `bytes` from its socket-byte
    /// bucket, taken for every text message of an authenticated socket (`rate_limited`,
    /// `"quota": "messages"` or `"messageBytes"` otherwise).
    fn admit_message(
        &self,
        _principal: &str,
        _bytes: usize,
    ) -> std::result::Result<(), serde_json::Value> {
        Ok(())
    }
    /// A fresh per-socket inbound byte meter (document server only).
    fn byte_meter(&self) -> Option<abuse::SocketBytes> {
        None
    }
    /// The socket's first-message authentication refused its credentials.
    fn authentication_failed(&self) {}
    /// Refuse a request the room's edit-isolation mirror would rehearse while `principal`'s
    /// tenant worker-failure bucket is empty (`rate_limited`, `"quota": "workerFailures"`).
    fn admit_worker(&self, _principal: &str) -> std::result::Result<(), serde_json::Value> {
        Ok(())
    }
}
impl Host {
    pub async fn transaction<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut Room) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        self.transaction_with_permit(None, f).await
    }

    async fn transaction_with_permit<T: Send + 'static>(
        &self,
        permit: Option<Arc<OwnedSemaphorePermit>>,
        f: impl FnOnce(&mut Room) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let room = self.room.clone();
        let custody = self.generation_custody.clone();
        let assets = self.assets.clone();
        let continued = self.continued_assets.clone();
        let continued_custody = self.continued_custody.clone();
        let deployment = self.deployment.clone();
        let serving = self.generation_serving.clone();
        let segment = self.relay_segment_custody.clone();
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            deployment.transaction(|| {
                let _custody = custody;
                if let Some(held) = serving.get() {
                    held.check_retained()?;
                }
                if let Some(held) = &segment {
                    held.check()?;
                }
                let _assets = assets;
                let mut room = room.lock().map_err(|_| Error::NeedsRecovery)?;
                if let Some(assets) = &continued {
                    assets.lock().map_err(|_| Error::NeedsRecovery)?.guard()?;
                }
                if let Some(held) = &continued_custody {
                    held.check(&room)?;
                }
                let result = f(&mut room);
                if let Some(held) = &continued_custody {
                    held.check(&room)?;
                }
                if let Some(assets) = &continued {
                    assets.lock().map_err(|_| Error::NeedsRecovery)?.guard()?;
                }
                if let Some(held) = serving.get() {
                    held.check_retained()?;
                }
                if let Some(held) = &segment {
                    held.check()?;
                }
                result
            })
        })
        .await
        .map_err(|_| Error::NeedsRecovery)?
    }
    pub fn notify(&self) {
        self.changed.send_modify(|n| *n = n.wrapping_add(1));
        self.notify_presence();
    }
    pub fn notify_presence(&self) {
        self.presence_changed.send_modify(|n| *n = n.wrapping_add(1));
    }
    pub fn notify_review(&self) {
        self.review_changed.send_modify(|n| *n = n.wrapping_add(1));
    }
    pub fn notify_document_versions(&self) {
        self.versions_changed.send_modify(|n| *n = n.wrapping_add(1));
    }
    pub fn notify_document_suggestions(&self) {
        self.suggestions_changed.send_modify(|n| *n = n.wrapping_add(1));
    }
    pub fn notify_root_set_manifest(&self) {
        self.root_set_manifest_changed.send_modify(|n| *n = n.wrapping_add(1));
    }
}

/// Build an authenticated, exact-Origin, bounded reference room router.
/// `/health` reveals only the live service version; `/ws` requires a first-message account handshake.
/// The server holds at most 64 live upgrades and coalesces catchup notifications without keeping
/// an unbounded per-peer frame queue. A newly authorized reader receives the latest full state.
pub fn router(room: Room, authentication: Authentication) -> Router {
    build(room, authentication, None)
}
/// Attach an explicitly opened durable asset store to the room. HTTP reads/writes authenticate
/// the same accounts and recheck current room roles; a digest URL never grants access by itself.
/// # Errors
/// Rejects a store bound to another immutable room seed/authority.
pub fn router_with_assets(
    room: Room,
    authentication: Authentication,
    assets: crate::assets::AssetStore,
) -> Result<Router> {
    if room.asset_binding() != assets.binding() {
        return Err(Error::Contract("asset store room binding"));
    }
    Ok(build(room, authentication, Some(assets)))
}

/// Use one trusted local decoder process per authenticated raster upload.
/// The executable must implement this release's `raster-worker-v1` mode.
/// # Errors
/// Rejects an incompatible store or a worker path that is not absolute.
pub fn router_with_isolated_assets(
    room: Room,
    authentication: Authentication,
    assets: crate::assets::AssetStore,
    executable: std::path::PathBuf,
) -> Result<Router> {
    router_with_observed_isolated_assets(room, authentication, assets, executable)
        .map(|(router, _)| router)
}

/// Build an isolated raster router and retain a private operational counter handle.
/// # Errors
/// Rejects an incompatible store or a worker path that is not absolute.
pub fn router_with_observed_isolated_assets(
    room: Room,
    authentication: Authentication,
    assets: crate::assets::AssetStore,
    executable: std::path::PathBuf,
) -> Result<(Router, RasterWorkerMonitor)> {
    if room.asset_binding() != assets.binding() {
        return Err(Error::Contract("asset store room binding"));
    }
    let mut host = create_host(room, authentication, Some(assets));
    let worker = Arc::new(raster_worker::Worker::new(executable)?);
    let monitor = worker.monitor();
    host.asset_operations = Arc::new(assets::Operations::new(Some(worker), None));
    let monitor =
        monitor.with_transfer_slots(host.asset_operations.transfer_slots(), assets::TRANSFER_SLOTS);
    Ok((routes(host), monitor))
}
/// The ordinary raster router, optionally with supervised raster workers (`isolated_raster`, as
/// in [`router_with_observed_isolated_assets`]), whose room rehearses untrusted native decodes in
/// the confined mirror that `edits` opened it with; see [`IsolatedEdits`].
/// # Errors
/// Rejects an incompatible store, a raster worker path that is not absolute and a room that
/// `edits` did not open.
pub fn router_with_isolated_edits(
    room: Room,
    authentication: Authentication,
    assets: crate::assets::AssetStore,
    isolated_raster: Option<std::path::PathBuf>,
    edits: &IsolatedEdits,
) -> Result<(Router, Option<RasterWorkerMonitor>)> {
    if room.asset_binding() != assets.binding() {
        return Err(Error::Contract("asset store room binding"));
    }
    let mut host = create_host(room, authentication, Some(assets));
    edits.attach(&mut host)?;
    let monitor = match isolated_raster {
        Some(executable) => {
            let worker = Arc::new(raster_worker::Worker::new(executable)?);
            let monitor = worker.monitor();
            host.asset_operations = Arc::new(assets::Operations::new(Some(worker), None));
            Some(monitor.with_transfer_slots(
                host.asset_operations.transfer_slots(),
                assets::TRANSFER_SLOTS,
            ))
        }
        None => None,
    };
    Ok((routes(host), monitor))
}
fn build(
    room: Room,
    authentication: Authentication,
    assets: Option<crate::assets::AssetStore>,
) -> Router {
    routes(create_host(room, authentication, assets))
}
fn create_host(
    room: Room,
    authentication: Authentication,
    assets: Option<crate::assets::AssetStore>,
) -> Host {
    create_shared_host(room, Arc::new(authentication), assets, None, None)
}
fn create_shared_host(
    room: Room,
    authentication: Arc<Authentication>,
    assets: Option<crate::assets::AssetStore>,
    traffic: Option<&DocumentTrafficBudget>,
    raster_worker: Option<Arc<raster_worker::Worker>>,
) -> Host {
    let (changed, _) = watch::channel(0);
    let (assets_changed, _) = watch::channel(0);
    let (presence_changed, _) = watch::channel(0);
    let (review_changed, _) = watch::channel(0);
    let (versions_changed, _) = watch::channel(0);
    let (suggestions_changed, _) = watch::channel(0);
    let (root_set_manifest_changed, _) = watch::channel(0);
    Host {
        room: Arc::new(Mutex::new(room)),
        authentication,
        changed,
        connections: Arc::new(TrafficBudget::new(
            traffic.map_or(HOST_CONNECTIONS as usize, |budget| budget.room_sockets),
            traffic.map(|budget| budget.sockets.clone()),
        )),
        assets: assets.map(|store| Arc::new(Mutex::new(store))),
        continued_assets: None,
        continued_custody: None,
        assets_changed,
        asset_operations: Arc::new(assets::Operations::new(
            raster_worker,
            traffic.map(|budget| budget.asset_transfers.clone()),
        )),
        presence_changed,
        review_changed,
        versions_changed,
        version_operations: Arc::new(Semaphore::new(4)),
        discussion_operations: Arc::new(Semaphore::new(2)),
        discussion_publications: Arc::new(Semaphore::new(2)),
        suggestions_changed,
        root_set_manifest_changed,
        generation_custody: None,
        generation_serving: Arc::new(std::sync::OnceLock::new()),
        publication_connections: None,
        sessions: ServingSessions::new(),
        deployment: deployment_fence::HostDeployment::unfenced(),
        relay_segment_custody: None,
        identity: None,
        quota: None,
        edits: None,
    }
}
fn routes(host: Host) -> Router {
    Router::new()
        .route("/health", get(|| async { "breditor-relay-v1" }))
        .route("/ws", get(guarded_upgrade))
        .route(
            "/document-versions/v1/descriptor",
            get(versions::describe).options(versions::preflight),
        )
        .route(
            "/document-versions/v1/catalog",
            axum::routing::post(versions::list).options(versions::preflight),
        )
        .route(
            "/document-versions/v1/publish",
            axum::routing::post(versions::publish).options(versions::preflight),
        )
        .route(
            "/document-versions/v1/packets/{id}",
            get(versions::download).options(versions::preflight),
        )
        .route(
            "/recovered-discussions/v1/threads/{actor}/{counter}",
            get(recovered_discussions::discover)
                .post(recovered_discussions::publish)
                .options(recovered_discussions::preflight),
        )
        .route(
            "/recovered-discussions/v1/threads/{actor}/{counter}/file",
            get(recovered_discussions::download).options(recovered_discussions::preflight),
        )
        .route(
            "/assets/{asset}",
            get(assets::download).put(assets::upload).options(assets::preflight),
        )
        .with_state(host)
}
/// The single-room `/ws` route: behind a [`ConnectionGuard`] (as `serve` attaches one), the socket
/// is metered and its refused credentials are charged to the client's address (the peer, or the
/// client a trusted proxy forwarded, whose connection slot the socket then holds), as on the
/// document server.
async fn guarded_upgrade(
    State(mut host): State<Host>,
    headers: HeaderMap,
    drain: Option<Extension<WebSocketDrain>>,
    guard: Option<Extension<ConnectionGuard>>,
    client: Option<Extension<abuse::ClientAddress>>,
    ws: WebSocketUpgrade,
) -> Response {
    let Some(Extension(guard)) = guard else {
        return upgrade(State(host), &headers, drain, ws);
    };
    if host.quota.is_none() {
        host.quota = Some(guard.quota(client.map(|Extension(client)| client)));
    }
    let response = upgrade(State(host), &headers, drain, ws);
    if response.status() == StatusCode::SERVICE_UNAVAILABLE {
        guard.socket_refused();
    }
    response
}
fn upgrade(
    State(host): State<Host>,
    headers: &HeaderMap,
    drain: Option<Extension<WebSocketDrain>>,
    ws: WebSocketUpgrade,
) -> Response {
    if !headers
        .get("origin")
        .and_then(|h| h.to_str().ok())
        .is_some_and(|o| host.authentication.origin(o))
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    let Ok(permits) = host.connections.acquire() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let drain = drain.map(|Extension(drain)| drain);
    // Native publication owns its listener and has a separate close contract.
    if host.publication_connections.is_some() && drain.is_some() {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    }
    let connections =
        host.publication_connections.as_ref().or(drain.as_ref().map(WebSocketDrain::connections));
    let connection = match connections {
        Some(owner) => match owner.enter() {
            Ok(connection) => Some(connection),
            Err(_) => return StatusCode::SERVICE_UNAVAILABLE.into_response(),
        },
        None => None,
    };
    // Entered before the upgrade and dropped only after `connection::run` has consumed `host`.
    let session = host.sessions.enter();
    ws.max_message_size(wire::MAX_MESSAGE)
        .max_frame_size(wire::MAX_MESSAGE)
        .write_buffer_size(64 * 1024)
        .max_write_buffer_size(wire::MAX_MESSAGE + 64 * 1024)
        .on_upgrade(move |socket| async move {
            let mut actual_connection = connection;
            if let Some(actual) = &mut actual_connection {
                actual.start();
            }
            let cleanup = connection::run(host, socket, permits, drain).await;
            if cleanup.is_ok()
                && let Some(actual) = &mut actual_connection
            {
                actual.finish();
            }
            drop(session);
        })
}
