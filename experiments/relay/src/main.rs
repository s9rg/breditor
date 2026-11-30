//! Loopback-only reference relay CLI. No deployment or publication is performed by this binary.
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
    time::SystemTime,
};

#[cfg(unix)]
mod raster_worker_limits;
mod sealed_inspection;

fn bounded(path: &str, max: u64) -> Result<String, Box<dyn std::error::Error>> {
    let mut value = String::new();
    File::open(path)?.take(max + 1).read_to_string(&mut value)?;
    if u64::try_from(value.len())? > max {
        return Err("configuration/input byte budget".into());
    }
    Ok(value)
}
/// Trailing server flags, each at most once and in any order.
fn serve_flags<'a>(
    command: &str,
    flags: &[&'a str],
) -> Result<(bool, Option<&'a str>), Box<dyn std::error::Error>> {
    let (mut isolated, mut operations, mut rest) = (false, None, flags);
    loop {
        match rest {
            [] => return Ok((isolated, operations)),
            ["--isolated-raster", tail @ ..] if !isolated => {
                isolated = true;
                rest = tail;
            }
            ["--operations", path, tail @ ..] if operations.is_none() => {
                operations = Some(*path);
                rest = tail;
            }
            _ => return Err(format!("unsupported {command} flag").into()),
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

async fn serve_documents(
    directory: &str,
    auth: &str,
    api: &str,
    bind: &str,
    flags: &[&str],
) -> Result<(), Box<dyn std::error::Error>> {
    let (isolated, operations) = serve_flags("serve-documents", flags)?;
    let operations = operations_configuration(operations)?;
    let address: SocketAddr = bind.parse()?;
    if !address.ip().is_loopback() {
        return Err("reference relay currently requires loopback binding".into());
    }
    let auth = Authentication::from_json(&bounded(auth, 256 * 1024)?)?;
    let api = server::DocumentServerConfiguration::from_json(&bounded(api, 256 * 1024)?)?;
    let directory = Path::new(directory);
    let events = Events::open_checked(operations.event_log.as_ref(), |target| {
        if target.starts_with(directory.canonicalize()?) {
            return Err("document server event log must be outside the rooms directory".into());
        }
        Ok(())
    })?;
    let (documents, raster_monitor) = if isolated {
        let (documents, monitor) = server::DocumentServer::open_with_observed_isolated_assets(
            directory,
            auth,
            api,
            std::env::current_exe()?,
            operations.asset_retention.is_some(),
        )?;
        (documents, Some(monitor))
    } else if operations.asset_retention.is_some() {
        (server::DocumentServer::open_with_asset_retention(directory, auth, api)?, None)
    } else {
        (server::DocumentServer::open(directory, auth, api)?, None)
    };
    let listener = tokio::net::TcpListener::bind(address).await?;
    events.listening(&json!({"kind":"listening","address":listener.local_addr()?.to_string(),"rooms":documents.rooms()}));
    let router = documents.router();
    let sweeps = operations.asset_retention.map(|retention| {
        tokio::spawn(retain_document_assets(documents, retention, events.clone()))
    });
    let served = axum::serve(listener, router)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await;
    if let Some(sweeps) = sweeps {
        sweeps.abort();
    }
    if let Some(monitor) = raster_monitor {
        monitor.wait_for_idle().await;
        events.emit(&json!({"kind":"raster-worker-stats","stats":monitor.snapshot()}));
    }
    served?;
    Ok(())
}

/// `serve`: one room, its raster store, and the optional operations configuration.
async fn serve(
    log: &str,
    auth: &str,
    bind: &str,
    flags: &[&str],
) -> Result<(), Box<dyn std::error::Error>> {
    let (isolated, operations) = serve_flags("serve", flags)?;
    let address: SocketAddr = bind.parse()?;
    if !address.ip().is_loopback() {
        return Err("reference relay currently requires loopback binding".into());
    }
    let auth = Authentication::from_json(&bounded(auth, 256 * 1024)?)?;
    let operations = operations_configuration(operations)?;
    let events = Events::open(operations.event_log.as_ref(), log)?;
    let (room, recovery) = Room::open(Path::new(log))?;
    let assets = AssetStore::open(Path::new(&format!("{log}.assets")), room.asset_binding())?;
    let executable = if isolated { Some(std::env::current_exe()?) } else { None };
    let (router, raster_monitor, retention) = match (operations.asset_retention, executable) {
        (Some(retention), executable) => {
            let (router, handle, monitor) =
                server::router_with_asset_retention(room, auth, assets, executable)?;
            (router, monitor, Some((handle, retention)))
        }
        (None, Some(executable)) => {
            let (router, monitor) =
                server::router_with_observed_isolated_assets(room, auth, assets, executable)?;
            (router, Some(monitor), None)
        }
        (None, None) => (server::router_with_assets(room, auth, assets)?, None, None),
    };
    let listener = tokio::net::TcpListener::bind(address).await?;
    events.listening(&json!({"kind":"listening","address":listener.local_addr()?.to_string(),"recovery":recovery}));
    let sweeps = retention
        .map(|(handle, retention)| tokio::spawn(retain_assets(handle, retention, events.clone())));
    axum::serve(listener, router)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    if let Some(sweeps) = sweeps {
        sweeps.abort();
    }
    if let Some(monitor) = raster_monitor {
        monitor.wait_for_idle().await;
        events.emit(&json!({"kind":"raster-worker-stats","stats":monitor.snapshot()}));
    }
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

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    if let ["raster-worker-v1", asset, mime] = args.as_slice() {
        #[cfg(unix)]
        raster_worker_limits::apply()?;
        server::run_raster_worker(asset, mime)?;
        return Ok(());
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
        _ => return Err("usage: breditor-collab-relay token | init|init-v2|init-standard-v2|init-v3|init-standard-v3 LOG PROFILE_JSON DOCUMENT_JSON OWNER | serve LOG AUTH_JSON LOOPBACK_ADDRESS [--isolated-raster] [--operations OPERATIONS_JSON] | asset-retention-report LOG [OPERATIONS_JSON] | serve-documents ROOMS_DIR AUTH_JSON DOCUMENT_API_JSON LOOPBACK_ADDRESS [--isolated-raster] [--operations OPERATIONS_JSON] | inspect-sealed-room REQUEST_JSON AUTH_JSON NEW_EVIDENCE_DIR | repair-sealed-room REQUEST_JSON AUTH_JSON EVIDENCE_DIR SELECTION_SHA256 NEW_EVIDENCE_DIR".into()),
    }
    Ok(())
}
