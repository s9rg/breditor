//! Reference relay CLI: loopback by default; TLS plus --public for other addresses (`docs/RELAY_TLS.md`).
//! No deployment or publication is performed by this binary.
use breditor_collab_relay::{
    Room,
    assets::{AssetRetentionPolicy, AssetStore},
    event_log::RotatingEventLog,
    server::{
        self, AssetRetentionConfiguration, AssetRetentionHandle, Authentication,
        EventLogConfiguration, RelayOperationsConfiguration, ServerRecoveryAssetProvider,
    },
};
use serde_json::{Value, json};
use std::{
    fs::File,
    io::Read,
    net::SocketAddr,
    path::Path,
    sync::{Arc, Mutex},
    time::{Duration, SystemTime},
};

mod sealed_inspection;
// Loaded by path, as `examples/relay_segment_functional.rs` loads it too, so its `linux`
// submodule path resolves the same way in both crates.
#[cfg(unix)]
#[path = "worker_limits.rs"]
mod worker_limits;

/// Pass-through until a decode worker enables its heap cap (`worker_limits`).
#[cfg(unix)]
#[global_allocator]
static ALLOCATOR: breditor_relay_worker_allocator::CappedAllocator =
    breditor_relay_worker_allocator::CappedAllocator;

fn bounded(path: &str, max: u64) -> Result<String, Box<dyn std::error::Error>> {
    let mut value = String::new();
    File::open(path)?.take(max + 1).read_to_string(&mut value)?;
    if u64::try_from(value.len())? > max {
        return Err("configuration/input byte budget".into());
    }
    Ok(value)
}
/// Parsed `serve` options. TLS needs both files; `--public` is the explicit opt-in for a
/// non-loopback address (`docs/RELAY_TLS.md`).
#[derive(Default)]
struct ServeFlags<'a> {
    isolated: bool,
    operations: Option<&'a str>,
    tls_certificate: Option<&'a str>,
    tls_key: Option<&'a str>,
    public: bool,
    identity: Option<&'a str>,
    /// `serve --isolated-edits`: the room's confined mirror rehearses untrusted native decodes.
    isolated_edits: bool,
    /// `serve --edit-deadline-millis`: the mirror's per-request deadline (100 ms–10 s).
    edit_deadline: Option<std::time::Duration>,
    /// `--trusted-proxies CIDR[,CIDR...]`: reverse proxies whose forwarded headers name the client.
    trusted_proxies: Option<&'a str>,
    /// `--trusted-proxy-header forwarded|x-forwarded-for`: the one header read from them.
    trusted_proxy_header: Option<&'a str>,
    /// `--metrics-listen ADDRESS` (loopback, or any address with `--metrics-public`): serve
    /// Prometheus metrics on this separate listener.
    metrics: Option<SocketAddr>,
}

fn serve_flags<'a>(
    command: &str,
    flags: &[&'a str],
) -> Result<ServeFlags<'a>, Box<dyn std::error::Error>> {
    let (mut parsed, mut rest) = (ServeFlags::default(), flags);
    let (mut metrics, mut metrics_public) = (None, false);
    loop {
        match rest {
            [] => break,
            ["--isolated-raster", tail @ ..] if !parsed.isolated => {
                parsed.isolated = true;
                rest = tail;
            }
            ["--operations", path, tail @ ..] if parsed.operations.is_none() => {
                parsed.operations = Some(*path);
                rest = tail;
            }
            ["--tls-cert", path, tail @ ..] if parsed.tls_certificate.is_none() => {
                parsed.tls_certificate = Some(*path);
                rest = tail;
            }
            ["--tls-key", path, tail @ ..] if parsed.tls_key.is_none() => {
                parsed.tls_key = Some(*path);
                rest = tail;
            }
            ["--public", tail @ ..] if !parsed.public => {
                parsed.public = true;
                rest = tail;
            }
            ["--identity", path, tail @ ..]
                if command == "serve-documents" && parsed.identity.is_none() =>
            {
                parsed.identity = Some(*path);
                rest = tail;
            }
            // `serve-documents` configures this as `isolation.edits`.
            ["--isolated-edits", tail @ ..] if command == "serve" && !parsed.isolated_edits => {
                parsed.isolated_edits = true;
                rest = tail;
            }
            ["--edit-deadline-millis", millis, tail @ ..]
                if command == "serve" && parsed.edit_deadline.is_none() =>
            {
                let millis: u64 = millis.parse()?;
                if !(100..=10_000).contains(&millis) {
                    return Err("--edit-deadline-millis must be 100 to 10000".into());
                }
                parsed.edit_deadline = Some(std::time::Duration::from_millis(millis));
                rest = tail;
            }
            ["--trusted-proxies", list, tail @ ..] if parsed.trusted_proxies.is_none() => {
                parsed.trusted_proxies = Some(*list);
                rest = tail;
            }
            ["--trusted-proxy-header", header, tail @ ..]
                if parsed.trusted_proxy_header.is_none() =>
            {
                parsed.trusted_proxy_header = Some(*header);
                rest = tail;
            }
            ["--metrics-listen", address, tail @ ..] if metrics.is_none() => {
                metrics = Some(*address);
                rest = tail;
            }
            ["--metrics-public", tail @ ..] if !metrics_public => {
                metrics_public = true;
                rest = tail;
            }
            _ => return Err(format!("unsupported {command} flag").into()),
        }
    }
    if parsed.tls_certificate.is_some() != parsed.tls_key.is_some() {
        return Err("--tls-cert and --tls-key must be given together".into());
    }
    if parsed.edit_deadline.is_some() && !parsed.isolated_edits {
        return Err("--edit-deadline-millis requires --isolated-edits".into());
    }
    parsed.metrics = metrics_address(metrics, metrics_public)?;
    Ok(parsed)
}

/// The opt-in metrics address: loopback, or any address with `--metrics-public` (the same
/// shape as `--public`). The metrics listener is plain HTTP without authentication
/// (`docs/PRIVATE_RELAY_DEPLOYMENT.md`).
fn metrics_address(
    address: Option<&str>,
    public: bool,
) -> Result<Option<SocketAddr>, Box<dyn std::error::Error>> {
    let Some(address) = address else {
        return if public {
            Err("--metrics-public requires --metrics-listen".into())
        } else {
            Ok(None)
        };
    };
    let address: SocketAddr = address.parse()?;
    match (address.ip().is_loopback(), public) {
        (true, false) | (false, true) => Ok(Some(address)),
        (true, true) => Err("--metrics-public is only for non-loopback metrics addresses".into()),
        (false, false) => {
            Err("--metrics-listen on a non-loopback address requires --metrics-public".into())
        }
    }
}

/// Process start time in Unix seconds, recorded first thing in `main`.
static STARTED: std::sync::OnceLock<u64> = std::sync::OnceLock::new();

/// Bind the metrics listener before `listening` is reported, so a bind failure stops startup.
async fn bind_metrics(
    address: Option<SocketAddr>,
) -> Result<Option<tokio::net::TcpListener>, Box<dyn std::error::Error>> {
    Ok(match address {
        Some(address) => Some(tokio::net::TcpListener::bind(address).await?),
        None => None,
    })
}

/// The metrics server task; dropping it stops the metrics listener.
struct MetricsTask(tokio::task::JoinHandle<()>);
impl Drop for MetricsTask {
    fn drop(&mut self) {
        self.0.abort();
    }
}

/// Metrics with the process series; the `with_*` sources follow.
fn relay_metrics() -> server::RelayMetrics {
    server::RelayMetrics::new(STARTED.get().copied().unwrap_or(0))
}

/// Serve `GET /metrics` from `metrics` until the task is dropped, behind the default
/// per-address connection cap and request-head deadline (the client listeners' guard, with its
/// default limits).
fn spawn_metrics(
    listener: Option<tokio::net::TcpListener>,
    metrics: &server::RelayMetrics,
) -> Option<MetricsTask> {
    let (listener, router) = (listener?, metrics.router());
    Some(MetricsTask(tokio::spawn(async move {
        let guard = server::ConnectionGuard::new(server::ConnectionLimits::default());
        let _ = axum::serve(guard.guarded_listener(listener), router).await;
    })))
}

/// The single served room's own metrics sources: its log, raster worker and mirror.
fn room_metrics(
    log: breditor_collab_relay::LogUsageHandle,
    raster: Option<&server::RasterWorkerMonitor>,
    edits: Option<&server::IsolatedEdits>,
) -> server::RelayMetrics {
    let metrics = relay_metrics().with_room_log(log);
    let metrics = match raster {
        Some(monitor) => metrics.with_raster(monitor),
        None => metrics,
    };
    match edits {
        Some(edits) => metrics.with_edits(edits),
        None => metrics,
    }
}

/// The host's environment variable equivalent of `--trusted-proxies`.
const TRUSTED_PROXIES_ENV: &str = "BREDITOR_RELAY_TRUSTED_PROXIES";
/// The host's environment variable equivalent of `--trusted-proxy-header`.
const TRUSTED_PROXY_HEADER_ENV: &str = "BREDITOR_RELAY_TRUSTED_PROXY_HEADER";

/// `flag`, or else the non-empty environment variable `name`; both given is an error.
fn flag_or_env(
    flag: Option<&str>,
    name: &str,
    flag_name: &str,
) -> Result<Option<String>, Box<dyn std::error::Error>> {
    let environment = std::env::var_os(name).filter(|value| !value.is_empty());
    match (flag, environment) {
        (Some(_), Some(_)) => Err(format!("give {flag_name} or {name}, not both").into()),
        (Some(value), None) => Ok(Some(value.to_owned())),
        (None, Some(value)) => {
            Ok(Some(value.into_string().map_err(|_| format!("{name} is not UTF-8"))?))
        }
        (None, None) => Ok(None),
    }
}

/// The trusted reverse proxies: `--trusted-proxies` or `BREDITOR_RELAY_TRUSTED_PROXIES` (not
/// both; unset or empty trusts none, and no forwarded header is read), and the one header read
/// from them: `--trusted-proxy-header` or `BREDITOR_RELAY_TRUSTED_PROXY_HEADER` (not both;
/// `x-forwarded-for` by default, or `forwarded`; any other value refuses to start).
fn trusted_proxies(
    flag: Option<&str>,
    header: Option<&str>,
) -> Result<server::TrustedProxies, Box<dyn std::error::Error>> {
    let list = flag_or_env(flag, TRUSTED_PROXIES_ENV, "--trusted-proxies")?.unwrap_or_default();
    let header = match flag_or_env(header, TRUSTED_PROXY_HEADER_ENV, "--trusted-proxy-header")? {
        Some(header) => server::ForwardedHeader::parse(&header)?,
        None => server::ForwardedHeader::default(),
    };
    Ok(server::TrustedProxies::parse(&list)?.with_header(header))
}

/// `listening` with the trusted proxy network count, only when some are trusted, and the metrics
/// address, only when metrics are enabled.
fn listening_event(
    mut listening: Value,
    proxies: &server::TrustedProxies,
    metrics: Option<&tokio::net::TcpListener>,
) -> Result<Value, Box<dyn std::error::Error>> {
    if !proxies.is_empty() {
        listening["trustedProxies"] = json!(proxies.len());
        listening["trustedProxyHeader"] = json!(proxies.header().name());
    }
    if let Some(listener) = metrics {
        listening["metrics"] = json!(listener.local_addr()?.to_string());
    }
    Ok(listening)
}

/// SIGHUP, registered before the relay reports `listening` so an early signal never kills it.
#[cfg(unix)]
type Hangup = tokio::signal::unix::Signal;
#[cfg(not(unix))]
type Hangup = ();

#[cfg(unix)]
fn hangup() -> std::io::Result<Hangup> {
    tokio::signal::unix::signal(tokio::signal::unix::SignalKind::hangup())
}
#[cfg(not(unix))]
fn hangup() -> std::io::Result<Hangup> {
    Ok(())
}

/// Register SIGINT and SIGTERM before reporting `listening`. Axum polls the future from
/// a task after serving starts, so registering there leaves a window where the default
/// signal action would stop the process without running graceful shutdown.
#[cfg(unix)]
fn shutdown_signal() -> std::io::Result<impl std::future::Future<Output = ()>> {
    let mut interrupt = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::interrupt())?;
    let mut terminate = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())?;
    Ok(async move {
        tokio::select! {
            _ = interrupt.recv() => {},
            _ = terminate.recv() => {},
        }
    })
}
#[cfg(not(unix))]
fn shutdown_signal() -> std::io::Result<impl std::future::Future<Output = ()>> {
    Ok(async {
        let _ = tokio::signal::ctrl_c().await;
    })
}

/// Reload the certificate on SIGHUP (Unix) and whenever either file changes, checked every
/// minute. A failed reload keeps the current pair and is reported as an event.
async fn reload_certificates(
    certificates: Arc<server::TlsCertificates>,
    events: Events,
    mut hangup: Hangup,
) {
    let mut ticks = tokio::time::interval(Duration::from_secs(60));
    ticks.tick().await;
    loop {
        #[cfg(unix)]
        let forced = tokio::select! {
            _ = ticks.tick() => false,
            _ = hangup.recv() => true,
        };
        #[cfg(not(unix))]
        let forced = {
            let () = hangup;
            ticks.tick().await;
            false
        };
        let outcome = if forced {
            certificates.reload().map(|()| true)
        } else {
            certificates.reload_if_changed()
        };
        match outcome {
            Ok(true) => events.emit(&json!({"kind":"tls-certificate-reloaded","forced":forced})),
            Ok(false) => {}
            Err(error) => events
                .emit(&json!({"kind":"tls-certificate-reload-failed","error":error.to_string()})),
        }
    }
}

/// Operational JSON lines. With an event log they go to its bounded rotating files; without one
/// they stay on standard output. The `listening` line always reaches standard output too.
#[derive(Clone)]
struct Events(Option<Arc<Mutex<RotatingEventLog>>>);
impl Events {
    fn open(
        configuration: Option<&EventLogConfiguration>,
        log: &str,
    ) -> Result<Self, Box<dyn std::error::Error>> {
        Self::open_checked(configuration, |target| {
            let room = Path::new(log).canonicalize()?;
            let assets = Path::new(&format!("{log}.assets")).canonicalize().ok();
            if target == room || assets.is_some_and(|a| target.starts_with(a)) {
                return Err("event log must be outside the room log and its asset directory".into());
            }
            Ok(())
        })
    }

    fn open_checked(
        configuration: Option<&EventLogConfiguration>,
        check: impl FnOnce(&Path) -> Result<(), Box<dyn std::error::Error>>,
    ) -> Result<Self, Box<dyn std::error::Error>> {
        let Some(configuration) = configuration else { return Ok(Self(None)) };
        let path = &configuration.path;
        let parent = path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
        let target = parent.canonicalize()?.join(path.file_name().ok_or("event log file name")?);
        check(&target)?;
        let file =
            RotatingEventLog::open(&target, configuration.max_file_bytes, configuration.max_files)?;
        Ok(Self(Some(Arc::new(Mutex::new(file)))))
    }
    fn write(&self, value: &Value) -> bool {
        let Some(file) = &self.0 else { return false };
        let written = file
            .lock()
            .map_err(|_| ())
            .and_then(|mut f| f.append(&value.to_string()).map_err(|_| ()));
        if written.is_err() {
            eprintln!("{}", json!({"kind":"event-log-failed"}));
        }
        written.is_ok()
    }
    fn emit(&self, value: &Value) {
        if !self.write(value) {
            println!("{value}");
        }
    }
    fn listening(&self, value: &Value) {
        self.write(value);
        println!("{value}");
    }
}

fn operations_configuration(
    path: Option<&str>,
) -> Result<RelayOperationsConfiguration, Box<dyn std::error::Error>> {
    Ok(match path {
        Some(path) => RelayOperationsConfiguration::from_json(&bounded(path, 256 * 1024)?)?,
        None => RelayOperationsConfiguration::default(),
    })
}

fn retention_ticks(interval: std::time::Duration) -> tokio::time::Interval {
    let mut ticks = tokio::time::interval_at(tokio::time::Instant::now() + interval, interval);
    ticks.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    ticks
}

/// Periodic live sweeps. The first runs one interval after startup, never at boot.
async fn retain_assets(
    handle: AssetRetentionHandle,
    configuration: AssetRetentionConfiguration,
    events: Events,
) {
    let provider: Arc<dyn ServerRecoveryAssetProvider> =
        Arc::new(server::ContentAddressedServerAssets);
    let mut ticks = retention_ticks(configuration.interval);
    loop {
        ticks.tick().await;
        let value = match handle
            .sweep(provider.clone(), configuration.policy.clone(), SystemTime::now())
            .await
        {
            Ok(report) => json!({"kind":"asset-retention","report":report}),
            Err(error) => json!({"kind":"asset-retention-failed","error":error.to_string()}),
        };
        events.emit(&value);
    }
}

async fn retain_document_assets(
    documents: server::DocumentServer,
    configuration: AssetRetentionConfiguration,
    events: Events,
) {
    let provider: Arc<dyn ServerRecoveryAssetProvider> =
        Arc::new(server::ContentAddressedServerAssets);
    let mut ticks = retention_ticks(configuration.interval);
    loop {
        ticks.tick().await;
        for room in documents.rooms() {
            let value = match documents
                .sweep_room_assets(
                    &room,
                    provider.clone(),
                    configuration.policy.clone(),
                    SystemTime::now(),
                )
                .await
            {
                Ok(report) => json!({"kind":"asset-retention","room":room,"report":report}),
                Err(error) => {
                    json!({"kind":"asset-retention-failed","room":room,"error":error.to_string()})
                }
            };
            events.emit(&value);
        }
    }
}

/// Fence upgrades before Axum stops accepting HTTP. The final drain reports tracker errors.
async fn stop_websockets_on_signal(
    signal: impl std::future::Future<Output = ()>,
    sockets: server::WebSocketDrain,
) {
    signal.await;
    let _ = sockets.stop();
}

async fn serve_documents(
    directory: &str,
    auth: &str,
    api: &str,
    bind: &str,
    flags: &[&str],
) -> Result<(), Box<dyn std::error::Error>> {
    let flags = serve_flags("serve-documents", flags)?;
    check_worker_confinement(flags.public)?;
    let operations = operations_configuration(flags.operations)?;
    if operations.limits_configured {
        return Err("serve-documents takes its limits from the document API configuration".into());
    }
    let address: SocketAddr = bind.parse()?;
    server::check_bind(address, flags.tls_certificate.is_some(), flags.public)?;
    let proxies = trusted_proxies(flags.trusted_proxies, flags.trusted_proxy_header)?;
    let certificates = match (flags.tls_certificate, flags.tls_key) {
        (Some(certificate), Some(key)) => Some(server::TlsCertificates::load(certificate, key)?),
        _ => None,
    };
    let auth = bounded(auth, 256 * 1024)?;
    let auth = if flags.identity.is_some() {
        Authentication::origins_from_json(&auth)?
    } else {
        Authentication::from_json(&auth)?
    };
    let mut api = server::DocumentServerConfiguration::from_json(&bounded(api, 256 * 1024)?)?;
    if api.decode_isolation() {
        api = api.with_decode_worker(std::env::current_exe()?)?;
    }
    let directory = Path::new(directory);
    let events = Events::open_checked(operations.event_log.as_ref(), |target| {
        if target.starts_with(directory.canonicalize()?) {
            return Err("document server event log must be outside the rooms directory".into());
        }
        Ok(())
    })?;
    // Discovery and file reads run before `listening`: a relay never serves without its identity.
    let identity = match flags.identity {
        Some(path) => {
            let configuration =
                server::IdentityConfiguration::from_json(&bounded(path, 64 * 1024)?)?;
            let clock: server::IdentityClock = Arc::new(system_millis);
            Some(tokio::task::spawn_blocking(move || configuration.build(clock)).await??)
        }
        None => None,
    };
    let record = operations.asset_retention.is_some();
    let (documents, raster_monitor, revocations, identity_event) =
        open_documents(directory, auth, api, flags.isolated, record, identity)?;
    let listener = tokio::net::TcpListener::bind(address).await?;
    let metrics = bind_metrics(flags.metrics).await?;
    let signal =
        if certificates.is_some() || revocations.is_some() { Some(hangup()?) } else { None };
    let shutdown = shutdown_signal()?;
    events.listening(&listening_event(
        json!({"kind":"listening","address":listener.local_addr()?.to_string(),
        "rooms":documents.rooms(),"tls":certificates.is_some(),"public":flags.public,
        "identity":identity_event.as_ref().map(|e| e["kind"].clone()),
        "issuer":identity_event.as_ref().map(|e| e["issuer"].clone())}),
        &proxies,
        metrics.as_ref(),
    )?);
    documents.set_trusted_proxies(proxies);
    let sockets = server::WebSocketDrain::default();
    let metrics =
        spawn_metrics(metrics, &relay_metrics().with_sockets(&sockets).with_documents(&documents));
    let shutdown = stop_websockets_on_signal(shutdown, sockets.clone());
    let router = sockets.attach(documents.router());
    let reloads = signal.map(|signal| {
        tokio::spawn(reload_documents(
            certificates.clone(),
            revocations.clone().map(|list| (list, documents.clone())),
            events.clone(),
            signal,
        ))
    });
    let sweeps = operations.asset_retention.map(|retention| {
        tokio::spawn(retain_document_assets(documents.clone(), retention, events.clone()))
    });
    // Per-address connection caps, request-head deadlines and failed-authentication budgets.
    let service = router.into_make_service_with_connect_info::<server::PeerAddress>();
    let served = if let Some(certificates) = certificates {
        // Per-address limits apply before each TLS handshake.
        let listener = documents.guarded_tls_listener(listener, certificates.server_config()?)?;
        axum::serve(listener, service).with_graceful_shutdown(shutdown).await
    } else {
        let listener = documents.guarded_listener(listener);
        axum::serve(listener, service).with_graceful_shutdown(shutdown).await
    };
    if let Some(reloads) = reloads {
        reloads.abort();
    }
    if let Some(sweeps) = sweeps {
        sweeps.abort();
    }
    drop(metrics);
    let sockets_closed = sockets.close().await;
    if let Some(stats) = documents.wait_for_decode_workers().await {
        events.emit(&json!({"kind":"document-worker-stats","stats":stats}));
    }
    if let Some(monitor) = raster_monitor {
        monitor.wait_for_idle().await;
        events.emit(&json!({"kind":"raster-worker-stats","stats":monitor.snapshot()}));
    }
    served?;
    sockets_closed?;
    Ok(())
}

type OpenedDocuments = (
    server::DocumentServer,
    Option<server::RasterWorkerMonitor>,
    Option<Arc<server::FileRevocations>>,
    Option<Value>,
);
/// Open the document server with static accounts or the built external identity.
fn open_documents(
    directory: &Path,
    auth: Authentication,
    api: server::DocumentServerConfiguration,
    isolated: bool,
    record: bool,
    identity: Option<server::BuiltIdentity>,
) -> Result<OpenedDocuments, Box<dyn std::error::Error>> {
    Ok(if let Some(built) = identity {
        let mut gate = server::DocumentServerIdentity::new(built.adapter)
            .with_recheck_interval(built.recheck)?;
        if let Some(list) = &built.revocations {
            gate = gate.with_revocation(list.clone());
        }
        let clock: server::DocumentServerClock = Arc::new(system_millis);
        let event = json!({"kind":built.kind,"issuer":built.issuer});
        let (documents, monitor) = if isolated {
            let (documents, monitor) =
                server::DocumentServer::open_with_identity_and_isolated_assets(
                    directory,
                    auth,
                    gate,
                    api,
                    clock,
                    std::env::current_exe()?,
                    record,
                )?;
            (documents, Some(monitor))
        } else if record {
            (
                server::DocumentServer::open_with_identity_and_asset_retention(
                    directory, auth, gate, api, clock,
                )?,
                None,
            )
        } else {
            (server::DocumentServer::open_with_identity(directory, auth, gate, api, clock)?, None)
        };
        (documents, monitor, built.revocations, Some(event))
    } else if isolated {
        let (documents, monitor) = server::DocumentServer::open_with_observed_isolated_assets(
            directory,
            auth,
            api,
            std::env::current_exe()?,
            record,
        )?;
        (documents, Some(monitor), None, None)
    } else if record {
        (server::DocumentServer::open_with_asset_retention(directory, auth, api)?, None, None, None)
    } else {
        (server::DocumentServer::open(directory, auth, api)?, None, None, None)
    })
}

fn system_millis() -> u64 {
    SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

/// `serve-documents` reloads: the TLS pair (as `serve` does) and the revocation file, on SIGHUP and
/// whenever a file changes (certificates checked every minute, revocations every 10 s). A changed
/// revocation set closes newly revoked live sockets at once; a failed reload keeps what is in force.
async fn reload_documents(
    certificates: Option<Arc<server::TlsCertificates>>,
    revocations: Option<(Arc<server::FileRevocations>, server::DocumentServer)>,
    events: Events,
    mut hangup: Hangup,
) {
    let mut ticks = tokio::time::interval(Duration::from_secs(10));
    ticks.tick().await;
    let mut tick = 0_u64;
    loop {
        #[cfg(unix)]
        let forced = tokio::select! {
            _ = ticks.tick() => false,
            _ = hangup.recv() => true,
        };
        #[cfg(not(unix))]
        let forced = {
            let _ = &hangup;
            ticks.tick().await;
            false
        };
        tick += 1;
        if let Some(certificates) = &certificates
            && (forced || tick.is_multiple_of(6))
        {
            let outcome = if forced {
                certificates.reload().map(|()| true)
            } else {
                certificates.reload_if_changed()
            };
            match outcome {
                Ok(true) => {
                    events.emit(&json!({"kind":"tls-certificate-reloaded","forced":forced}));
                }
                Ok(false) => {}
                Err(error) => events.emit(
                    &json!({"kind":"tls-certificate-reload-failed","error":error.to_string()}),
                ),
            }
        }
        if let Some((list, documents)) = &revocations {
            let outcome = if forced { list.reload() } else { list.reload_if_changed() };
            match outcome {
                Ok(changed) => {
                    if changed {
                        documents.revocations_changed();
                    }
                    if changed || forced {
                        events.emit(&json!({"kind":"revocations-reloaded","forced":forced,
                            "changed":changed,"entries":list.len()}));
                    }
                }
                Err(error) => events
                    .emit(&json!({"kind":"revocations-reload-failed","error":error.to_string()})),
            }
        }
    }
}

/// `serve`: one room, its raster store, and the optional operations configuration.
async fn serve(
    log: &str,
    auth: &str,
    bind: &str,
    flags: &[&str],
) -> Result<(), Box<dyn std::error::Error>> {
    let flags = serve_flags("serve", flags)?;
    check_worker_confinement(flags.public)?;
    let (isolated, operations) = (flags.isolated, flags.operations);
    let address: SocketAddr = bind.parse()?;
    server::check_bind(address, flags.tls_certificate.is_some(), flags.public)?;
    let proxies = trusted_proxies(flags.trusted_proxies, flags.trusted_proxy_header)?;
    let certificates = match (flags.tls_certificate, flags.tls_key) {
        (Some(certificate), Some(key)) => Some(server::TlsCertificates::load(certificate, key)?),
        _ => None,
    };
    let auth = Authentication::from_json(&bounded(auth, 256 * 1024)?)?;
    let operations = operations_configuration(operations)?;
    let events = Events::open(operations.event_log.as_ref(), log)?;
    let (room, recovery, edits) = if flags.isolated_edits {
        let deadline = flags.edit_deadline.unwrap_or(std::time::Duration::from_secs(10));
        let (room, recovery, edits) =
            server::IsolatedEdits::open(Path::new(log), std::env::current_exe()?, deadline)?;
        (room, recovery, Some(edits))
    } else {
        let (room, recovery) = Room::open(Path::new(log))?;
        (room, recovery, None)
    };
    let assets = AssetStore::open(Path::new(&format!("{log}.assets")), room.asset_binding())?;
    let log_usage = room.log_usage();
    let executable = if isolated { Some(std::env::current_exe()?) } else { None };
    let (router, raster_monitor, retention) = match (operations.asset_retention, executable) {
        (Some(retention), executable) => {
            let (router, handle, monitor) = match &edits {
                Some(edits) => server::router_with_asset_retention_and_isolated_edits(
                    room, auth, assets, executable, edits,
                )?,
                None => server::router_with_asset_retention(room, auth, assets, executable)?,
            };
            (router, monitor, Some((handle, retention)))
        }
        (None, executable) if let Some(edits) = &edits => {
            let (router, monitor) =
                server::router_with_isolated_edits(room, auth, assets, executable, edits)?;
            (router, monitor, None)
        }
        (None, Some(executable)) => {
            let (router, monitor) =
                server::router_with_observed_isolated_assets(room, auth, assets, executable)?;
            (router, Some(monitor), None)
        }
        (None, None) => (server::router_with_assets(room, auth, assets)?, None, None),
    };
    let sources = room_metrics(log_usage, raster_monitor.as_ref(), edits.as_ref());
    let listener = tokio::net::TcpListener::bind(address).await?;
    let metrics = bind_metrics(flags.metrics).await?;
    let signal = if certificates.is_some() { Some(hangup()?) } else { None };
    let shutdown = shutdown_signal()?;
    events.listening(&listening_event(
        json!({"kind":"listening","address":listener.local_addr()?.to_string(),"recovery":recovery,
        "tls":certificates.is_some(),"public":flags.public}),
        &proxies,
        metrics.as_ref(),
    )?);
    let sockets = server::WebSocketDrain::default();
    let shutdown = stop_websockets_on_signal(shutdown, sockets.clone());
    let router = sockets.attach(router);
    let sweeps = retention
        .map(|(handle, retention)| tokio::spawn(retain_assets(handle, retention, events.clone())));
    // The same per-address connection caps, request-head deadlines, TLS handshake caps,
    // failed-authentication budgets and per-socket byte and ping rates as `serve-documents`.
    let guard = server::ConnectionGuard::new(operations.limits);
    guard.set_trusted_proxies(proxies);
    let sources = sources.with_sockets(&sockets).with_connection_guard(&guard);
    let metrics = spawn_metrics(metrics, &sources);
    let service = guard.attach(router).into_make_service_with_connect_info::<server::PeerAddress>();
    let served = if let Some(certificates) = certificates {
        let signal = signal.ok_or("TLS reload signal was not registered")?;
        let reloads =
            tokio::spawn(reload_certificates(certificates.clone(), events.clone(), signal));
        // Per-address limits apply before each TLS handshake.
        let listener = guard.guarded_tls_listener(listener, certificates.server_config()?)?;
        let served = axum::serve(listener, service).with_graceful_shutdown(shutdown).await;
        reloads.abort();
        served
    } else {
        let listener = guard.guarded_listener(listener);
        axum::serve(listener, service).with_graceful_shutdown(shutdown).await
    };
    events.emit(&json!({"kind":"address-limits","report":guard.report()}));
    if let Some(sweeps) = sweeps {
        sweeps.abort();
    }
    drop(metrics);
    let sockets_closed = sockets.close().await;
    if let Some(monitor) = raster_monitor {
        monitor.wait_for_idle().await;
        events.emit(&json!({"kind":"raster-worker-stats","stats":monitor.snapshot()}));
    }
    if let Some(edits) = &edits {
        events.emit(&json!({"kind":"edit-worker-stats","stats":edits.stats()}));
    }
    served?;
    sockets_closed?;
    Ok(())
}

/// Offline dry run against a stopped relay's files. Never removes anything.
fn report_asset_retention(
    log: &str,
    operations: Option<&str>,
) -> Result<(), Box<dyn std::error::Error>> {
    let mut policy = match operations {
        Some(path) => RelayOperationsConfiguration::from_json(&bounded(path, 256 * 1024)?)?
            .asset_retention
            .map(|retention| retention.policy)
            .unwrap_or_default(),
        None => AssetRetentionPolicy::default(),
    };
    // Offline reads never remove files: duplicate re-uploads before the last shutdown
    // are only visible to the live host that recorded them.
    policy.delete = false;
    let directory = format!("{log}.assets");
    if !Path::new(&directory).is_dir() {
        return Err("asset directory LOG.assets is absent".into());
    }
    let (mut room, _) = Room::open(Path::new(log))?;
    let mut store = AssetStore::open(Path::new(&directory), room.asset_binding())?;
    let report = server::sweep_unreferenced_room_assets(
        &mut room,
        &mut store,
        &server::ContentAddressedServerAssets,
        &policy,
        SystemTime::now(),
    )?;
    println!("{}", json!({"kind":"asset-retention","report":report}));
    Ok(())
}

/// A worker that cannot apply its limits or establish its sandbox refuses its job: it exits with
/// the typed error's status before reading a byte of its request.
#[cfg(unix)]
fn enter_worker(setup: Result<(), worker_limits::WorkerSetupError>) {
    if let Err(error) = setup {
        eprintln!("breditor-collab-relay worker refused its job: {error}");
        std::process::exit(error.exit_code());
    }
}

/// The `serve` and `serve-documents` worker confinement policy (owner decision 2026-12-23):
/// `--public` refuses the development opt-out, and public serving is supported on Linux only.
fn check_worker_confinement(public: bool) -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(unix)]
    let setting = worker_limits::sandbox_setting().map_err(|error| error.to_string())?;
    #[cfg(unix)]
    let checked = worker_limits::check_serving(setting, public, cfg!(target_os = "linux"));
    #[cfg(not(unix))]
    let checked: Result<Option<String>, String> = Ok(public.then(|| {
        "WARNING: public serving is supported on Linux only; on this platform the relay is for \
         development and its workers are not confined."
            .to_owned()
    }));
    if let Some(warning) = checked? {
        eprintln!("{warning}");
    }
    Ok(())
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let _ = STARTED.set(system_millis() / 1000);
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    // One-shot supervised workers run before (and without) the Tokio runtime, under lowered
    // process limits, and exit after one closed reply.
    match args.as_slice() {
        ["raster-worker-v1", asset, mime] => {
            #[cfg(unix)]
            enter_worker(worker_limits::apply());
            server::run_raster_worker(asset, mime)?;
            return Ok(());
        }
        ["document-worker-v1", kind] => {
            #[cfg(unix)]
            enter_worker(worker_limits::apply());
            server::run_document_worker(kind)?;
            return Ok(());
        }
        ["room-mirror-v1"] => {
            // The load replay's storage-less log holds this read-only handle; confinement
            // forbids opening it later.
            let storage = std::fs::File::open(if cfg!(unix) { "/dev/null" } else { "NUL" })?;
            #[cfg(unix)]
            enter_worker(worker_limits::apply_persistent());
            server::run_room_mirror_worker(storage)?;
            return Ok(());
        }
        _ => {}
    }
    // `to_string`: `main` reports an error with `Debug`, which would drop the variable's name.
    #[cfg(unix)]
    worker_limits::check_sandbox_setting().map_err(|error| error.to_string())?;
    #[cfg(not(unix))]
    if std::env::var_os(server::WORKER_SANDBOX_ENV).is_some_and(|value| value != "0") {
        return Err(format!(
            "{}=1 is supported on Linux and macOS only; it may only be unset or 0 here",
            server::WORKER_SANDBOX_ENV
        )
        .into());
    }
    run_reference_cli(&args)
}

#[tokio::main(worker_threads = 2)]
async fn run_reference_cli(args: &[&str]) -> Result<(), Box<dyn std::error::Error>> {
    match args {
        ["token"] => {
            let (token, hash) = Authentication::issue_token()?;
            println!("{}", json!({"token":token,"tokenHash":hash}));
        }
        ["init", log, config, document, owner] => {
            Room::create(Path::new(log), &bounded(config, 256 * 1024)?, &bounded(document, 4 * 1024 * 1024)?, owner)?;
            println!("{}", json!({"kind":"created"}));
        }
        ["init-v2", log, config, document, owner] => {
            Room::create_structural_v2(Path::new(log), &bounded(config, 256 * 1024)?, &bounded(document, 4 * 1024 * 1024)?, owner)?;
            println!("{}", json!({"kind":"created","richLanguageVersion":2}));
        }
        ["init-standard-v2", log, config, document, owner] => {
            Room::create_standard_structural_v2(Path::new(log), &bounded(config, 256 * 1024)?, &bounded(document, 4 * 1024 * 1024)?, owner)?;
            println!("{}", json!({"kind":"created","richLanguageVersion":2}));
        }
        ["init-v3", log, config, document, owner] => {
            Room::create_layout_v3(Path::new(log), &bounded(config, 256 * 1024)?, &bounded(document, 4 * 1024 * 1024)?, owner)?;
            println!("{}", json!({"kind":"created","richLanguageVersion":3}));
        }
        ["init-standard-v3", log, config, document, owner] => {
            Room::create_standard_layout_v3(Path::new(log), &bounded(config, 256 * 1024)?, &bounded(document, 4 * 1024 * 1024)?, owner)?;
            println!("{}", json!({"kind":"created","richLanguageVersion":3}));
        }
        ["init-v4", log, config, document, owner] => {
            Room::create_language_v4(Path::new(log), &bounded(config, 256 * 1024)?, &bounded(document, 4 * 1024 * 1024)?, owner)?;
            println!("{}", json!({"kind":"created","richLanguageVersion":4}));
        }
        ["init-standard-v4", log, config, document, owner] => {
            Room::create_standard_language_v4(Path::new(log), &bounded(config, 256 * 1024)?, &bounded(document, 4 * 1024 * 1024)?, owner)?;
            println!("{}", json!({"kind":"created","richLanguageVersion":4}));
        }
        ["init-v5", log, config, document, owner] => {
            Room::create_language_v5(Path::new(log), &bounded(config, 256 * 1024)?, &bounded(document, 4 * 1024 * 1024)?, owner)?;
            println!("{}", json!({"kind":"created","richLanguageVersion":5}));
        }
        ["init-standard-v5", log, config, document, owner] => {
            Room::create_standard_language_v5(Path::new(log), &bounded(config, 256 * 1024)?, &bounded(document, 4 * 1024 * 1024)?, owner)?;
            println!("{}", json!({"kind":"created","richLanguageVersion":5}));
        }
        ["init-v6", log, config, document, owner] => {
            Room::create_language_v6(Path::new(log), &bounded(config, 256 * 1024)?, &bounded(document, 4 * 1024 * 1024)?, owner)?;
            println!("{}", json!({"kind":"created","richLanguageVersion":6}));
        }
        ["init-standard-v6", log, config, document, owner] => {
            Room::create_standard_language_v6(Path::new(log), &bounded(config, 256 * 1024)?, &bounded(document, 4 * 1024 * 1024)?, owner)?;
            println!("{}", json!({"kind":"created","richLanguageVersion":6}));
        }
        ["serve", log, auth, bind, flags @ ..] => serve(log, auth, bind, flags).await?,
        ["asset-retention-report", log, operations @ ..] if operations.len() <= 1 => {
            report_asset_retention(log, operations.first().copied())?;
        }
        ["serve-documents", directory, auth, api, bind, flags @ ..] => serve_documents(directory, auth, api, bind, flags).await?,
        ["inspect-sealed-room", request, auth, output] => {
            sealed_inspection::run(Path::new(request), Path::new(auth), Path::new(output)).await?;
        }
        ["repair-sealed-room", request, auth, evidence, selection_sha256, output] => {
            sealed_inspection::repair(
                Path::new(request), Path::new(auth), Path::new(evidence),
                selection_sha256, Path::new(output),
            ).await?;
        }
        _ => return Err("usage: breditor-collab-relay token | init|init-v2|init-standard-v2|init-v3|init-standard-v3 LOG PROFILE_JSON DOCUMENT_JSON OWNER | serve LOG AUTH_JSON ADDRESS [--tls-cert CHAIN_PEM --tls-key KEY_PEM] [--public] [--isolated-raster] [--isolated-edits [--edit-deadline-millis MILLIS]] [--operations OPERATIONS_JSON] [--trusted-proxies CIDRS] [--trusted-proxy-header HEADER] [--metrics-listen ADDRESS [--metrics-public]] | asset-retention-report LOG [OPERATIONS_JSON] | serve-documents ROOMS_DIR AUTH_JSON DOCUMENT_API_JSON ADDRESS [--tls-cert CHAIN_PEM --tls-key KEY_PEM] [--public] [--identity IDENTITY_JSON] [--isolated-raster] [--operations OPERATIONS_JSON] [--trusted-proxies CIDRS] [--trusted-proxy-header HEADER] [--metrics-listen ADDRESS [--metrics-public]] | inspect-sealed-room REQUEST_JSON AUTH_JSON NEW_EVIDENCE_DIR | repair-sealed-room REQUEST_JSON AUTH_JSON EVIDENCE_DIR SELECTION_SHA256 NEW_EVIDENCE_DIR".into()),
    }
    Ok(())
}
