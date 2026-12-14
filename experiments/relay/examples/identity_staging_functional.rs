//! Loopback document host for the tenant staging qualification.
use breditor_collab_feasibility::rich_replica::SharedRichProfile;
use breditor_collab_relay::server::{
    Authentication, DocumentServer, DocumentServerConfiguration, DocumentServerIdentity,
    JsonWebKeySet, OidcJwtAdapter, OidcJwtConfiguration, StaticJwks,
};
use serde_json::json;
use std::{
    env, fs,
    path::{Path, PathBuf},
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::net::TcpListener;

#[tokio::main(flavor = "multi_thread", worker_threads = 2)]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = env::args().skip(1).collect();
    let [directory, origin, issuer, audience, jwks, worker] = args.as_slice() else {
        return Err("Expected directory, origin, issuer, audience, JWKS, and worker".into());
    };
    let clock: Arc<dyn Fn() -> u64 + Send + Sync> = Arc::new(|| {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |elapsed| u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX))
    });
    let jwks = StaticJwks::new(JsonWebKeySet::from_json(&fs::read_to_string(jwks)?)?);
    let identity = DocumentServerIdentity::new(Arc::new(OidcJwtAdapter::new(
        OidcJwtConfiguration::new(issuer, audience)?,
        Arc::new(jwks),
        clock.clone(),
    )));
    let config = DocumentServerConfiguration::from_json(
        &json!({
            "format": "breditor/relay-document-api",
            "formatVersion": 1,
            "creators": ["alice"],
            "administrators": ["alice"],
            "servicePrincipal": "service:documents",
            "injection": {"enabled": true, "injectors": ["alice"]},
            "limits": {"maxRooms": 2, "concurrentAssetTransfers": 1}
        })
        .to_string(),
    )?
    .with_decode_worker(PathBuf::from(worker))?;
    let (server, monitor) = DocumentServer::open_with_identity_and_isolated_assets(
        Path::new(directory),
        Authentication::origins_only([origin.clone()])?,
        identity,
        config,
        clock,
        PathBuf::from(worker),
        true,
    )?;
    let profile_config = json!({
        "format": "breditor/shared-rich-profile",
        "formatVersion": 4,
        "schema": {"name": "example/document-api", "version": 4},
        "extensions": []
    });
    let profile = SharedRichProfile::from_configuration_json_v4(&profile_config.to_string())?;
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    println!(
        "{}",
        json!({
            "listening": listener.local_addr()?.port(),
            "configuration": profile_config,
            "fingerprint": profile.schema().fingerprint().to_string()
        })
    );
    axum::serve(listener, server.router())
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    let document_decode_stats = server
        .wait_for_decode_workers()
        .await
        .ok_or("Expected configured document decode workers")?;
    monitor.wait_for_idle().await;
    println!(
        "{}",
        json!({"workerStats": monitor.snapshot(), "documentDecodeStats": document_decode_stats})
    );
    Ok(())
}
