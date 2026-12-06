//! A fully copied continued-raster restore needs its synced completion record.
use super::{
    TestResult, auth, client_uploads::pending_raster_archive, segment_handover_test_source,
};
use crate::{
    Admission, ContinuedAssetStore, Error, RelaySegmentClientJournal, RelaySegmentClientJournalPin,
    RelaySegmentClientUploadArchive, RelaySegmentClientUploadPin,
    RelaySegmentDocumentJournalFamily, RelaySegmentJournalOwner,
    assets::{AssetStore, asset_id, prepare_asset},
    server::{
        Authentication, ContinuedRasterRoomBackupFiles, ContinuedRasterRoomClientArchives,
        RecoveredContinuedRasterRoom, RoomDeploymentAuthority,
        router_with_continued_assets_and_deployment_lease,
    },
};
use breditor_collab_feasibility::rich_replica::{
    Command,
    actions::{InsertText, ReplaceImage},
};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{Cursor, Read},
    path::Path,
};

const COMPLETION: &str = ".continued-raster-room-complete.json";
const CAPTURE_FILES: [&str; 4] = [
    "native.archive",
    "native.checkpoint",
    "rasters-predecessor.archive",
    "rasters-active.archive",
];

fn raster(width: u32) -> TestResult<Vec<u8>> {
    let mut bytes = Cursor::new(Vec::new());
    image::DynamicImage::new_rgba8(width, 1).write_to(&mut bytes, image::ImageFormat::Png)?;
    Ok(bytes.into_inner())
}

fn capture_bytes(directory: &Path) -> TestResult<Vec<Vec<u8>>> {
    CAPTURE_FILES.iter().map(|file| Ok(fs::read(directory.join(file))?)).collect()
}

fn assert_restored_inputs(
    target: &RecoveredContinuedRasterRoom,
    journal: &RelaySegmentClientJournalPin,
    uploads: &RelaySegmentClientUploadPin,
    queue: &[u8],
    rasters: [&[u8]; 3],
) -> TestResult<Vec<u8>> {
    assert_eq!(target.client_journal_pins(false)?.as_slice(), std::slice::from_ref(journal));
    assert_eq!(target.client_upload_pins()?.as_slice(), std::slice::from_ref(uploads));
    let mut retained = Vec::new();
    target
        .open_client_upload_archive(&uploads.writer)?
        .ok_or("retained pending upload queue")?
        .read_to_end(&mut retained)?;
    assert_eq!(retained, queue);
    for bytes in rasters {
        assert_eq!(target.asset(&asset_id(bytes))?.ok_or("restored raster")?.bytes, bytes);
    }
    let mut restored_journal = Vec::new();
    assert!(target.copy_client_archive(journal, false, &mut restored_journal)?);
    Ok(restored_journal)
}

#[test]
#[expect(clippy::too_many_lines, reason = "Keep the restore drill in operational order")]
fn continued_restore_without_completion_retries_with_exact_offline_history() -> TestResult {
    let (fixture, mut room, profile) = segment_handover_test_source(3, true, true)?;
    let room_path = fixture.room();
    let fixture_directory = room_path.parent().ok_or("fixture directory")?;
    let registered = room.register("owner")?;
    let writer = registered.lease.writer.clone();
    let mut client = profile.join_frame("room".into(), writer.clone(), &room.catchup("owner")?)?;
    let initial = client.document_json().to_owned();
    assert!(client.apply(vec![Command::InsertText(InsertText {
        block: "p".into(),
        offset: 0,
        text: "Accepted at the server cut. ".into(),
    })])?);
    let accepted = client.document_json().to_owned();
    let deliveries: Value =
        serde_json::from_str(&client.writer_groups_v2_guarded(&client.observe()?, "0")?)?;
    let groups = deliveries["groups"].as_array().ok_or("outbound groups")?;
    assert_eq!(groups.len(), 1);
    assert!(matches!(
        room.admit("owner", &registered.lease, groups[0].as_str().ok_or("writer group")?)?,
        Admission::Durable(_),
    ));
    let through = deliveries["through"].as_str().ok_or("accepted watermark")?;
    let accepted_frame = room.catchup("owner")?;
    let cut = room.log_generation_descriptor("owner")?;

    let inherited = raster(1)?;
    let active = raster(2)?;
    let queued = raster(3)?;
    let queued_id = asset_id(&queued);
    let mut predecessor =
        AssetStore::open(&fixture_directory.join("predecessor"), room.asset_binding())?;
    predecessor.put(prepare_asset(&asset_id(&inherited), "image/png", inherited.clone())?)?;
    let archive = fixture_directory.join("predecessor.archive");
    let raster_pin = predecessor.write_backup(&mut File::create_new(&archive)?)?;
    let mut assets = ContinuedAssetStore::create_from_backup(
        &fixture_directory.join("continued"),
        File::open(&archive)?,
        &raster_pin,
    )?;
    assets.put(prepare_asset(&asset_id(&active), "image/png", active.clone())?)?;

    // The selected journal has an outstanding edit and a redo that references the pending raster.
    assert!(client.apply(vec![Command::InsertText(InsertText {
        block: "p".into(),
        offset: 0,
        text: "Still offline. ".into(),
    })])?);
    let offline = client.document_json().to_owned();
    assert!(client.apply(vec![Command::ReplaceImage(ReplaceImage {
        block: "image-block".into(),
        asset: queued_id.clone(),
        generation: "offline-raster".into(),
    })])?);
    let with_raster = client.document_json().to_owned();
    assert!(client.undo()?);
    assert_eq!(client.document_json(), offline);
    let pending = client.writer_groups_v2_guarded(&client.observe()?, through)?;
    let pending_groups: Value = serde_json::from_str(&pending)?;
    assert!(!pending_groups["groups"].as_array().ok_or("pending groups")?.is_empty());

    let journal = client.checkpoint()?;
    let journal_path = fixture_directory.join("writer.journal");
    fs::write(&journal_path, &journal)?;
    let journal_pin = RelaySegmentClientJournalPin {
        owner: RelaySegmentJournalOwner::Document {
            writer: writer.clone(),
            family: RelaySegmentDocumentJournalFamily::Original,
        },
        bytes: journal.len() as u64,
        sha256: Sha256::digest(journal.as_bytes()).into(),
    };
    let journals =
        [RelaySegmentClientJournal::open(File::open(&journal_path)?, journal_pin.clone())?];
    let queue = pending_raster_archive(&queued, 3)?;
    let queue_path = fixture_directory.join("writer.uploads");
    fs::write(&queue_path, &queue)?;
    let upload_pin = RelaySegmentClientUploadPin {
        writer,
        bytes: queue.len() as u64,
        sha256: asset_id(&queue)[7..].into(),
    };
    let uploads =
        [RelaySegmentClientUploadArchive::open(File::open(&queue_path)?, upload_pin.clone())?];
    let inputs = ContinuedRasterRoomClientArchives {
        uploads: &uploads,
        journals: &journals,
        alternatives: &[],
    };

    let authority_path = fixture_directory.join("authority");
    let authority = RoomDeploymentAuthority::create_with_coordinated_recovery(
        &authority_path,
        &room.deployment_binding()?,
    )?;
    let lease = authority.claim(&authority.current_selection()?)?;
    let serving = lease.selection();
    let (token, _) = Authentication::issue_token()?;
    let (_, handle) =
        router_with_continued_assets_and_deployment_lease(room, auth(&token)?, assets, lease)?;
    let captured = fixture_directory.join("capture");
    let selection = handle.capture("owner", &token, &captured)?;
    let original_capture = capture_bytes(&captured)?;
    let backup = ContinuedRasterRoomBackupFiles::open(&captured, &selection, None)?;
    let staged = [queued_id];
    let incomplete_path = fixture_directory.join("incomplete");
    let incomplete = backup.restore_staging_client_rasters(
        &incomplete_path,
        "interrupted-copy",
        inputs,
        &staged,
    )?;
    let rejected_pin = incomplete.identity().clone();
    drop(incomplete);

    // Model the durable copy immediately before publishing completion.
    fs::remove_file(incomplete_path.join(COMPLETION))?;
    File::open(&incomplete_path)?.sync_all()?;
    assert!(matches!(
        backup.reopen(&incomplete_path, &rejected_pin),
        Err(Error::Io(error)) if error.kind() == std::io::ErrorKind::NotFound,
    ));
    assert!(
        backup
            .restore_staging_client_rasters(&incomplete_path, "fresh-copy", inputs, &staged)
            .is_err()
    );
    assert!(!incomplete_path.join(COMPLETION).exists());
    assert!(incomplete_path.join("native").is_dir());
    assert!(incomplete_path.join("rasters").is_dir());
    assert_eq!(authority.current_selection()?, serving);

    let retry_path = fixture_directory.join("retry");
    let retry =
        backup.restore_staging_client_rasters(&retry_path, "fresh-copy", inputs, &staged)?;
    let retry_pin = retry.identity().clone();
    assert_ne!(retry_pin, rejected_pin);
    drop(retry);
    drop(backup);
    drop(handle);
    let reopened = ContinuedRasterRoomBackupFiles::open(&captured, &selection, None)?
        .reopen(&retry_path, &retry_pin)?;
    assert_eq!(reopened.room().catchup("owner")?, accepted_frame);
    let recovered_cut = reopened.room().log_generation_descriptor("owner")?;
    assert_eq!(recovered_cut.next_sequence, cut.next_sequence);
    assert_eq!(recovered_cut.terminal_digest, cut.terminal_digest);
    assert_eq!(reopened.staged_rasters(), staged.as_slice());
    let original = assert_restored_inputs(
        &reopened,
        &journal_pin,
        &upload_pin,
        &queue,
        [&inherited, &active, &queued],
    )?;
    assert_eq!(original, journal.as_bytes());
    let mut client = profile.restore("room", std::str::from_utf8(&original)?)?;
    assert_eq!(client.document_json(), offline);
    assert_eq!(client.writer_groups_v2_guarded(&client.observe()?, through)?, pending);
    for expected in [&accepted, &initial] {
        assert!(client.undo()?);
        assert_eq!(client.document_json(), expected.as_str());
    }
    for expected in [&accepted, &offline, &with_raster] {
        assert!(client.redo()?);
        assert_eq!(client.document_json(), expected.as_str());
    }

    assert_eq!(capture_bytes(&captured)?, original_capture);
    assert_eq!(fs::read(journal_path)?, journal.as_bytes());
    assert_eq!(fs::read(queue_path)?, queue);
    assert_eq!(
        RoomDeploymentAuthority::open_at_least(&authority_path, &serving)?.current_selection()?,
        serving
    );
    assert!(!incomplete_path.join(COMPLETION).exists());
    Ok(())
}
