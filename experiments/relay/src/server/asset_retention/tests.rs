//! Real rooms, real raster files and real native histories. Nothing referenced may ever go.
#[cfg(unix)]
mod metadata_publication;
use super::*;
use crate::{
    Admission, AtomicTransportProfile, Lease, ServerLogGenerationOptions, assets as stored,
    server::ContentAddressedServerAssets,
};
#[cfg(unix)]
use crate::{
    RelaySegmentBaseFile,
    server::{
        RoomDeploymentAuthority,
        deployment_fence::{TestNetwork, TestSocket},
        router_with_log_generation_backups_and_asset_retention,
    },
};
use breditor_collab_feasibility::rich_replica::{
    Command, RichReplica, SharedRichProfile, VersionAssetReference,
    actions::{DeleteBlock, ReplaceImage},
};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    fs::{self, OpenOptions},
    io::Cursor,
    path::{Path, PathBuf},
    time::Duration,
};
type TestResult<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const DAY: Duration = Duration::from_hours(24);

struct Directory(PathBuf);
impl Directory {
    fn new() -> TestResult<Self> {
        let path = std::env::temp_dir()
            .join(format!("breditor-asset-retention-{}", crate::credentials::issue()?));
        fs::create_dir(&path)?;
        Ok(Self(path.canonicalize()?))
    }
    fn log(&self) -> PathBuf {
        self.0.join("room.log")
    }
    fn assets(&self) -> PathBuf {
        self.0.join("room.log.assets")
    }
}
impl Drop for Directory {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// Maps the fixture's opaque base image to one canonical stored raster.
struct Mapped(BTreeMap<String, String>);
impl ServerRecoveryAssetProvider for Mapped {
    fn check(&self) -> Result<()> {
        Ok(())
    }
    fn resolve(&self, reference: &VersionAssetReference) -> Result<Option<String>> {
        Ok(self.0.get(&reference.asset).cloned())
    }
}

fn room(directory: &Directory, generations: bool) -> TestResult<(SharedRichProfile, Room)> {
    let configuration = json!({"format":"breditor/shared-rich-profile","formatVersion":3,
        "schema":{"name":"example/asset-retention","version":1},"extensions":[]})
    .to_string();
    let profile = SharedRichProfile::from_standard_configuration_json_v3(&configuration)?;
    let mut tree: Value = serde_json::from_str(include_str!(
        "../../../../../crates/breditor-core/tests/fixtures/rich-local-root.json"
    ))?;
    let cell = &tree["children"][0]["children"][0]["children"][0];
    tree["children"] = json!([cell["children"][0].clone(), cell["children"][1].clone()]);
    let document = json!({"format":"breditor/document","formatVersion":2,
        "schema":{"name":"example/asset-retention","version":1},
        "schemaFingerprint":profile.schema().fingerprint().to_string(),"root":tree})
    .to_string();
    let transport = AtomicTransportProfile::LayoutV3 { standard_inline_v1: true };
    let room = if generations {
        Room::create_atomic_log_generations_v2(
            &directory.log(),
            &configuration,
            &document,
            "owner",
            transport,
            &ServerLogGenerationOptions { root: "root".into(), active: "first".into() },
        )?
    } else {
        Room::create_atomic_transport_v2(
            &directory.log(),
            &configuration,
            &document,
            "owner",
            transport,
        )?
    };
    Ok((profile, room))
}

fn image(asset: &str, generation: &str) -> Command {
    Command::ReplaceImage(ReplaceImage {
        block: "image-block".into(),
        asset: asset.into(),
        generation: generation.into(),
    })
}

fn flush(room: &mut Room, client: &RichReplica, lease: &Lease) -> TestResult {
    let groups: Value =
        serde_json::from_str(&client.writer_groups_v2_guarded(&client.observe()?, "0")?)?;
    for group in groups["groups"].as_array().ok_or("native groups")? {
        assert!(matches!(
            room.admit("owner", lease, group.as_str().ok_or("native group")?)?,
            Admission::Durable(_)
        ));
    }
    Ok(())
}

/// Distinct valid PNG bytes per size.
fn raster_bytes(width: u32) -> TestResult<Vec<u8>> {
    let mut encoded = Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(width, 1).write_to(&mut encoded, image::ImageFormat::Png)?;
    Ok(encoded.into_inner())
}

fn raster(width: u32) -> TestResult<stored::PreparedAsset> {
    let bytes = raster_bytes(width)?;
    Ok(stored::prepare_asset(&stored::asset_id(&bytes), "image/png", bytes)?)
}

fn put(store: &mut AssetStore, width: u32) -> TestResult<String> {
    let prepared = raster(width)?;
    let asset = prepared.info().asset.clone();
    store.put(prepared)?;
    Ok(asset)
}

/// Backdate one complete file's last admission.
fn backdate(directory: &Path, asset: &str, by: Duration) -> TestResult {
    let hex = asset.strip_prefix("sha256:").ok_or("canonical")?;
    let file = OpenOptions::new().write(true).open(directory.join(format!("{hex}.asset")))?;
    file.set_modified(SystemTime::now() - by)?;
    Ok(())
}

fn present(directory: &Path, asset: &str) -> bool {
    asset.strip_prefix("sha256:").is_some_and(|hex| directory.join(format!("{hex}.asset")).exists())
}

/// Room fixture: a base image mapped to `base`, then `first` and `second` applied and the image
/// block deleted. Nothing is visible any more, yet all three stay recoverable through Undo.
struct Fixture {
    directory: Directory,
    room: Room,
    store: AssetStore,
    provider: Mapped,
    referenced: Vec<String>,
}

fn fixture() -> TestResult<Fixture> {
    fixture_with_generations(false)
}

fn fixture_with_generations(generations: bool) -> TestResult<Fixture> {
    let directory = Directory::new()?;
    let (profile, mut room) = room(&directory, generations)?;
    let mut store = AssetStore::open(&directory.assets(), room.asset_binding())?;
    let base = put(&mut store, 1)?;
    let first = put(&mut store, 2)?;
    let second = put(&mut store, 3)?;
    let registered = room.register("owner")?;
    let mut client = profile.join_frame(
        "room".into(),
        registered.lease.writer.clone(),
        &room.catchup("owner")?,
    )?;
    client.apply(vec![
        image(&first, "g1"),
        image(&second, "g2"),
        Command::DeleteBlock(DeleteBlock { block: "image-block".into() }),
    ])?;
    flush(&mut room, &client, &registered.lease)?;
    assert!(!client.document_json().contains("breditor/image"));
    let provider = Mapped(BTreeMap::from([("asset".to_owned(), base.clone())]));
    let mut referenced = vec![base, first, second];
    referenced.sort();
    Ok(Fixture { directory, room, store, provider, referenced })
}

fn policy(delete: bool) -> AssetRetentionPolicy {
    AssetRetentionPolicy { delete, grace: DAY, ..AssetRetentionPolicy::default() }
}

#[cfg(unix)]
#[tokio::test]
async fn generation_host_sweep_guards_sealed_history_and_reuploads_under_the_serving_lease()
-> TestResult {
    let Fixture { directory, mut room, mut store, provider, referenced } =
        fixture_with_generations(true)?;
    room.rotate_log_generation("owner", "second")?;
    let orphan = put(&mut store, 10)?;
    let reupload = put(&mut store, 11)?;
    for asset in referenced.iter().chain([&orphan, &reupload]) {
        backdate(&directory.assets(), asset, 2 * DAY)?;
    }
    let authority = RoomDeploymentAuthority::create(
        &directory.0.join("authority"),
        &room.deployment_binding()?,
    )?;
    let lease = authority.claim(&authority.current_selection()?)?;
    let (token, hash) = Authentication::issue_token()?;
    let authentication = Authentication::from_json(
        &json!({"format":"breditor/relay-auth","formatVersion":1,
            "origins":["http://127.0.0.1:1"],"accounts":[{"principal":"owner","tokenHash":hash}]})
        .to_string(),
    )?;
    let (_router, backup, handle) = router_with_log_generation_backups_and_asset_retention(
        room,
        authentication,
        store,
        lease,
        "owner",
        &token,
    )
    .await?;
    let prepared = raster(11)?;
    let assets = handle.host.assets.clone().ok_or("live assets")?;
    let receipt = handle
        .host
        .transaction(move |room| {
            let mut store = assets.lock().map_err(|_| Error::NeedsRecovery)?;
            room.put_asset("owner", &mut store, prepared)
        })
        .await?;
    assert!(receipt.duplicate);
    let old_cut = backup.capture("owner", &token).await?.info()?.identity;
    let provider = Arc::new(provider);
    let report = handle.sweep(provider.clone(), policy(true), SystemTime::now()).await?;
    assert_eq!(report.refusal, None);
    assert_eq!(report.referenced, referenced.len());
    assert_eq!(report.within_grace, 1);
    assert_eq!(report.deleted.as_slice(), std::slice::from_ref(&orphan));
    for asset in referenced.iter().chain([&reupload]) {
        assert!(present(&directory.assets(), asset));
    }
    assert!(!present(&directory.assets(), &orphan));
    assert!(matches!(
        backup.seal_for_handover("owner", &token, old_cut).await,
        Err(Error::Contract("generation handover source cut changed"))
    ));

    let cut = backup.capture("owner", &token).await?.info()?.identity;
    let _sealed = backup.seal_for_handover("owner", &token, cut).await?;
    assert!(matches!(
        handle.sweep(provider, policy(true), SystemTime::now()).await,
        Err(Error::Lease)
    ));
    Ok(())
}

#[cfg(unix)]
#[test]
fn linked_sweep_keeps_predecessor_references_after_cold_reopen() -> TestResult {
    let Fixture { directory, mut room, store, provider, referenced } =
        fixture_with_generations(true)?;
    let archive = directory.0.join("base.archive");
    let checkpoint = directory.0.join("base.checkpoint");
    let mut archive_file = fs::File::create_new(&archive)?;
    let mut checkpoint_file = fs::File::create_new(&checkpoint)?;
    let identity =
        room.write_relay_segment_base("owner", &mut archive_file, &mut checkpoint_file)?;
    archive_file.sync_all()?;
    checkpoint_file.sync_all()?;
    let base = Arc::new(RelaySegmentBaseFile::open(
        fs::File::open(archive)?,
        fs::File::open(checkpoint)?,
        &identity,
    )?);
    let successor = directory.0.join("successor");
    drop(room.continue_into_relay_segment("owner", &successor, base.clone(), "next")?);
    drop(room);
    drop(store);
    let (mut room, _) = Room::open_relay_segment_successor(&directory.log(), &successor, base)?;
    let mut store = AssetStore::open(&directory.assets(), room.asset_binding())?;
    let orphan = put(&mut store, 10)?;
    for asset in referenced.iter().chain([&orphan]) {
        backdate(&directory.assets(), asset, 2 * DAY)?;
    }
    let now = SystemTime::now();
    let report =
        sweep_unreferenced_room_assets(&mut room, &mut store, &provider, &policy(true), now)?;
    assert_eq!(report.refusal, None);
    assert_eq!(report.referenced, referenced.len());
    assert_eq!(report.deleted, [orphan]);
    for asset in &referenced {
        assert!(store.get(asset)?.is_some());
    }
    Ok(())
}

#[test]
fn sweep_keeps_history_pins_and_fresh_uploads_and_removes_only_old_unreferenced_rasters()
-> TestResult {
    let Fixture { directory, mut room, mut store, provider, referenced } = fixture()?;
    let mut orphans = vec![put(&mut store, 10)?, put(&mut store, 11)?];
    orphans.sort();
    let pinned = put(&mut store, 12)?;
    let fresh = put(&mut store, 13)?;
    for asset in referenced.iter().chain(&orphans).chain([&pinned]) {
        backdate(&directory.assets(), asset, 2 * DAY)?;
    }
    let mut dry = policy(false);
    dry.pinned.insert(pinned.clone());
    let now = SystemTime::now();
    let report = sweep_unreferenced_room_assets(&mut room, &mut store, &provider, &dry, now)?;
    assert_eq!(report.refusal, None);
    assert_eq!(
        (report.stored_assets, report.referenced, report.pinned, report.within_grace),
        (7, 3, 1, 1)
    );
    assert_eq!(
        report.candidates.iter().map(|c| c.asset.clone()).collect::<Vec<_>>(),
        orphans,
        "candidates are exactly the old unreferenced rasters, in canonical order"
    );
    assert!(report.deleted.is_empty());
    assert_eq!(store.count(), 7, "a dry run changes nothing");

    let mut ceiling = dry.clone();
    ceiling.delete = true;
    ceiling.max_deletions = 1;
    let report = sweep_unreferenced_room_assets(&mut room, &mut store, &provider, &ceiling, now)?;
    assert_eq!((report.deleted.clone(), report.deferred), (vec![orphans[0].clone()], 1));

    let mut delete = dry;
    delete.delete = true;
    let report = sweep_unreferenced_room_assets(&mut room, &mut store, &provider, &delete, now)?;
    assert_eq!(report.deleted, vec![orphans[1].clone()]);
    for asset in referenced.iter().chain([&pinned, &fresh]) {
        assert!(store.get(asset)?.is_some(), "{asset} must be retained");
    }
    assert!(orphans.iter().all(|asset| !present(&directory.assets(), asset)));

    // Cold reopen agrees, and a repeat sweep is a no-op.
    drop(store);
    drop(room);
    let (mut room, _) = Room::open(&directory.log())?;
    let mut store = AssetStore::open(&directory.assets(), room.asset_binding())?;
    assert_eq!(store.count(), 5);
    let report = sweep_unreferenced_room_assets(&mut room, &mut store, &provider, &delete, now)?;
    assert!(report.candidates.is_empty() && report.deleted.is_empty());
    Ok(())
}

#[test]
fn unmapped_opaque_references_refuse_the_whole_sweep() -> TestResult {
    let Fixture { directory, mut room, mut store, referenced, .. } = fixture()?;
    let orphan = put(&mut store, 10)?;
    for asset in referenced.iter().chain([&orphan]) {
        backdate(&directory.assets(), asset, 2 * DAY)?;
    }
    // The fixture's base image is opaque: the content-addressed provider cannot map it.
    let report = sweep_unreferenced_room_assets(
        &mut room,
        &mut store,
        &ContentAddressedServerAssets,
        &policy(true),
        SystemTime::now(),
    )?;
    assert_eq!(report.refusal, Some(AssetRetentionRefusal::UnresolvedReference));
    assert!(report.candidates.is_empty() && report.deleted.is_empty());
    assert_eq!(store.count(), 4);
    assert!(present(&directory.assets(), &orphan));
    Ok(())
}

#[test]
fn crash_mid_sweep_keeps_every_reference_and_a_rerun_finishes_deterministically() -> TestResult {
    let Fixture { directory, mut room, mut store, provider, referenced } = fixture()?;
    let mut orphans = Vec::new();
    for width in 10..14 {
        orphans.push(put(&mut store, width)?);
    }
    orphans.sort();
    for asset in referenced.iter().chain(&orphans) {
        backdate(&directory.assets(), asset, 2 * DAY)?;
    }
    let now = SystemTime::now();
    let mut removals = 0;
    let interrupted =
        sweep_room(&mut room, &mut store, &provider, &policy(true), now, &|_| false, &mut |_| {
            removals += 1;
            if removals == 3 { Err(Error::Contract("injected crash")) } else { Ok(()) }
        });
    assert!(interrupted.is_err());
    assert!(matches!(store.get(&referenced[0]), Err(Error::NeedsRecovery)), "owner is fenced");
    // Process death: drop both owners without any cleanup, then cold reopen.
    drop(store);
    drop(room);
    let (mut room, recovery) = Room::open(&directory.log())?;
    assert_eq!(recovery.truncated_bytes, 0);
    let mut store = AssetStore::open(&directory.assets(), room.asset_binding())?;
    for asset in &referenced {
        assert!(store.get(asset)?.is_some(), "{asset} survived the crash");
    }
    assert_eq!(
        orphans.iter().filter(|a| present(&directory.assets(), a)).cloned().collect::<Vec<_>>(),
        orphans[2..],
        "exactly the canonical prefix was removed before the crash"
    );
    let report =
        sweep_unreferenced_room_assets(&mut room, &mut store, &provider, &policy(true), now)?;
    assert_eq!(report.deleted, orphans[2..]);
    assert_eq!(store.count(), referenced.len());
    Ok(())
}

#[test]
fn duplicate_reupload_refreshes_admission_only_when_retention_records_it() -> TestResult {
    let Fixture { directory, mut room, mut store, provider, referenced } = fixture()?;
    for asset in &referenced {
        backdate(&directory.assets(), asset, 2 * DAY)?;
    }
    let orphan = put(&mut store, 10)?;
    backdate(&directory.assets(), &orphan, 2 * DAY)?;
    // Without the retention host's admission recording, a duplicate leaves file metadata alone.
    assert!(store.put(raster(10)?)?.duplicate);
    let report = sweep_unreferenced_room_assets(
        &mut room,
        &mut store,
        &provider,
        &policy(false),
        SystemTime::now(),
    )?;
    assert_eq!(report.candidates.len(), 1);
    store.record_admissions();
    assert!(store.put(raster(10)?)?.duplicate);
    let report = sweep_unreferenced_room_assets(
        &mut room,
        &mut store,
        &provider,
        &policy(true),
        SystemTime::now(),
    )?;
    assert_eq!((report.within_grace, report.deleted.len()), (1, 0));
    assert!(present(&directory.assets(), &orphan));
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn live_sweeps_never_remove_concurrently_uploaded_or_reuploaded_rasters() -> TestResult {
    let Fixture { directory, room, mut store, provider, referenced } = fixture()?;
    let mut old = Vec::new();
    for width in 10..18 {
        old.push(put(&mut store, width)?);
    }
    for asset in referenced.iter().chain(&old) {
        backdate(&directory.assets(), asset, 2 * DAY)?;
    }
    let (_, auth_hash) = Authentication::issue_token()?;
    let authentication = Authentication::from_json(
        &json!({"format":"breditor/relay-auth","formatVersion":1,
            "origins":["http://127.0.0.1:1"],"accounts":[{"principal":"owner","tokenHash":auth_hash}]})
        .to_string(),
    )?;
    let (_router, handle, monitor) =
        router_with_asset_retention(room, authentication, store, None)?;
    assert!(monitor.is_none());
    let provider: Arc<dyn ServerRecoveryAssetProvider> = Arc::new(provider);
    let mut tasks = tokio::task::JoinSet::new();
    // New uploads plus duplicate re-uploads of half of the old orphans, racing sweeps.
    for width in (10..14).chain(30..46) {
        let host = handle.host.clone();
        tasks.spawn(async move {
            let prepared = raster(width).map_err(|_| Error::Contract("raster fixture"))?;
            let asset = prepared.info().asset.clone();
            let store = host.assets.clone().ok_or(Error::Contract("store"))?;
            host.transaction(move |room| {
                let mut store = store.lock().map_err(|_| Error::NeedsRecovery)?;
                room.put_asset("owner", &mut store, prepared)
            })
            .await?;
            Ok::<_, Error>(Some(asset))
        });
        let sweeper = handle.clone();
        let provider = provider.clone();
        tasks.spawn(async move {
            sweeper.sweep(provider, policy(true), SystemTime::now()).await?;
            Ok(None)
        });
    }
    let mut uploaded = Vec::new();
    while let Some(result) = tasks.join_next().await {
        if let Some(asset) = result?? {
            uploaded.push(asset);
        }
    }
    let final_report = handle.sweep(provider.clone(), policy(true), SystemTime::now()).await?;
    assert_eq!(final_report.refusal, None);
    let store = handle.host.assets.clone().ok_or("store")?;
    let store = store.lock().map_err(|_| "lock")?;
    for asset in referenced.iter().chain(&uploaded) {
        assert!(store.get(asset)?.is_some(), "{asset} was acknowledged or referenced");
    }
    // Only the four old orphans nobody re-uploaded are gone.
    let mut expected_removed = old.clone();
    expected_removed.retain(|asset| !uploaded.contains(asset));
    assert_eq!(expected_removed.len(), 4);
    assert!(expected_removed.iter().all(|asset| !present(&directory.assets(), asset)));
    assert_eq!(store.count(), referenced.len() + uploaded.len());
    Ok(())
}

#[cfg(unix)]
#[tokio::test]
async fn expired_offline_raster_prevents_publication_until_exact_reupload() -> TestResult {
    let directory = Directory::new()?;
    let (profile, mut room) = room(&directory, false)?;
    let mut store = AssetStore::open(&directory.assets(), room.asset_binding())?;
    let base = put(&mut store, 1)?;
    let provider = Arc::new(Mapped(BTreeMap::from([("asset".into(), base)])));
    let registration = room.register("owner")?;
    let mut offline = profile.join_frame(
        "room".into(),
        registration.lease.writer.clone(),
        &room.catchup("owner")?,
    )?;
    let (token, hash) = Authentication::issue_token()?;
    let authentication = Authentication::from_json(
        &json!({"format":"breditor/relay-auth","formatVersion":1,
            "origins":["http://127.0.0.1:4187"],"accounts":[{"principal":"owner","tokenHash":hash}]})
        .to_string(),
    )?;
    let (router, handle, _) = router_with_asset_retention(room, authentication, store, None)?;
    let network = TestNetwork::start(router).await?;

    let bytes = raster_bytes(8)?;
    let asset = stored::asset_id(&bytes);
    let path = format!("/assets/{asset}");
    assert_eq!(network.http("PUT", &path, &token, &bytes).await?.0, 200);
    offline.apply(vec![image(&asset, "offline-replacement")])?;
    let authored: Value =
        serde_json::from_str(&offline.writer_groups_v2_guarded(&offline.observe()?, "0")?)?;
    let group = authored["groups"][0].as_str().ok_or("offline group")?;
    let exact: Value = serde_json::from_str(group)?;

    let deleted = handle.sweep(provider.clone(), policy(true), SystemTime::now() + 2 * DAY).await?;
    assert_eq!(deleted.deleted.as_slice(), std::slice::from_ref(&asset));
    assert_eq!(network.http("GET", &path, &token, &[]).await?.0, 404);
    let mut writer = TestSocket::connect(network.address).await?;
    let authenticated = writer
        .request(json!({
            "kind":"authenticate","principal":"owner","token":token,
            "capabilities":["assets","writerTransportV2"]
        }))
        .await?;
    assert_eq!(authenticated["assetPublicationV1"], true);
    assert_eq!(writer.request(json!({
        "kind":"resume","writer":registration.lease.writer,"credential":registration.credential
    })).await?["kind"], "resumed");
    let before = fs::read(directory.log())?;
    let initial = writer.request(json!({"kind":"sync"})).await?;
    assert_eq!(
        writer.request(json!({"kind":"submit","group":group})).await?["code"],
        "invalid_request"
    );
    let submit = json!({"kind":"submit","group":group,"assetPublicationV1":true});
    assert_eq!(
        writer.request(submit.clone()).await?,
        json!({
            "kind":"assetsRequired","assets":[asset],"writer":exact["writer"],
            "from":exact["from"],"through":exact["through"],"groupDigest":exact["groupDigest"]
        })
    );
    assert_eq!(fs::read(directory.log())?, before);
    assert_eq!(writer.request(json!({"kind":"sync"})).await?, initial);
    assert_eq!(network.http("PUT", &path, &token, &bytes).await?.0, 200);
    let accepted = writer.request(submit.clone()).await?;
    assert_eq!(accepted["kind"], "durable");
    assert_eq!(accepted["receipt"]["groupDigest"], exact["groupDigest"]);
    let retry = writer.request(submit).await?;
    assert_eq!(retry["sequence"], accepted["sequence"]);
    assert_eq!(retry["duplicate"], true);
    let recovered = handle.sweep(provider, policy(true), SystemTime::now() + 2 * DAY).await?;
    assert!(recovered.deleted.is_empty());
    let stored = network.http("GET", &path, &token, &[]).await?;
    assert_eq!(stored, (200, bytes));
    drop(writer);
    network.stop().await?;
    Ok(())
}
