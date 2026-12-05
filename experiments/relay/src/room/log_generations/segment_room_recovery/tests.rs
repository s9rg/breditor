use super::RelaySegmentRoomBackupFiles;
use crate::{
    Error, RelaySegmentBaseFile, Role, Room, RoomRecoveryPolicy,
    assets::{AssetStore, asset_id, prepare_asset},
    room::log_generations::tests::setup_profile,
};
use std::{
    fs::{self, File},
    io::Write,
    sync::Arc,
};

type TestResult = Result<(), Box<dyn std::error::Error>>;
const REACQUIRE: RoomRecoveryPolicy = RoomRecoveryPolicy::HostReacquired;

#[test]
#[expect(
    clippy::too_many_lines,
    reason = "Keep the scenario and its assertions in chronological order"
)]
fn segment_room_restore_survives_absent_source_directories_and_can_roll_over_again() -> TestResult {
    let (files, mut room, _) = setup_profile(3, true, true)?;
    let source = files.room();
    let first = files.recovery();
    let parent = source.parent().ok_or("fixture directory")?;
    let old_assets = parent.join("old-rasters");
    let mut assets = AssetStore::open(&old_assets, room.asset_binding())?;
    let mut png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgba8(1, 1).write_to(&mut png, image::ImageFormat::Png)?;
    let png = png.into_inner();
    let raster_id = asset_id(&png);
    room.put_asset("owner", &mut assets, prepare_asset(&raster_id, "image/png", png.clone())?)?;
    room.grant("owner", "old-reader", Some(Role::Reader))?;
    let archive = parent.join("base.wal");
    let checkpoint = parent.join("base.state");
    let id = room.write_relay_segment_base(
        "owner",
        &mut File::create_new(&archive)?,
        &mut File::create_new(&checkpoint)?,
    )?;
    let base =
        Arc::new(RelaySegmentBaseFile::open(File::open(archive)?, File::open(checkpoint)?, &id)?);
    let mut continued =
        room.continue_into_relay_segment("owner", &first, base.clone(), "continued")?;
    drop(room);
    continued.grant("owner", "continued-reader", Some(Role::Reader))?;
    let references = continued.relay_segment_retained_asset_references("owner")?;
    let native = parent.join("latest.wal");
    let state = parent.join("latest.state");
    let rasters = parent.join("latest.rasters");
    let identity = continued.write_relay_segment_room_backup(
        "owner",
        &assets,
        &mut File::create_new(&native)?,
        &mut File::create_new(&state)?,
        &mut File::create_new(&rasters)?,
    )?;
    let native = Arc::new(RelaySegmentBaseFile::open_linked(
        File::open(native)?,
        File::open(state)?,
        &identity.native,
        base,
    )?);
    let mut wrong = identity.clone();
    wrong.history_sha256[0] ^= 1;
    assert!(
        RelaySegmentRoomBackupFiles::open(native.clone(), File::open(&rasters)?, &wrong).is_err()
    );
    let damaged = parent.join("damaged.rasters");
    let mut bytes = fs::read(&rasters)?;
    bytes[0] ^= 1;
    fs::write(&damaged, bytes)?;
    assert!(
        RelaySegmentRoomBackupFiles::open(native.clone(), File::open(damaged)?, &identity).is_err()
    );
    let backup =
        RelaySegmentRoomBackupFiles::open(native.clone(), File::open(&rasters)?, &identity)?;
    let target = parent.join("reconstructed");
    assert!(backup.restore(&target, "continued", REACQUIRE).is_err());
    assert!(!target.exists());
    fs::create_dir(&target)?;
    fs::write(target.join("unrelated"), b"do not replace")?;
    assert!(backup.restore(&target, "restored", REACQUIRE).is_err());
    assert_eq!(fs::read(target.join("unrelated"))?, b"do not replace");
    fs::remove_file(target.join("unrelated"))?;
    fs::remove_dir(&target)?;

    drop(continued);
    drop(assets);
    for path in [&source, &first, &old_assets] {
        fs::remove_dir_all(path)?;
    }
    let mut restored = backup.restore(&target, "restored", REACQUIRE)?;
    assert!(matches!(backup.reopen(&target, REACQUIRE), Err(Error::Locked)));
    let (room, assets) = restored.components_mut();
    let recovered = room.relay_segment_retained_asset_references("owner")?;
    assert_eq!(recovered.sources, references.sources);
    assert_eq!(recovered.outcome, references.outcome);
    assert_eq!(room.log_generation_descriptor("owner")?.root, "root");
    assert_eq!(room.read_asset("owner", assets, &raster_id)?.ok_or("original raster")?.bytes, png);
    room.catchup("old-reader")?;
    room.catchup("continued-reader")?;
    room.grant("owner", "new-reader", Some(Role::Reader))?;
    drop(restored);
    let active = target.join("native").join(crate::log::generations::test_wal_name("restored"));
    fs::OpenOptions::new().append(true).open(&active)?.write_all(&[0; 9])?;
    let torn = fs::read(&active)?;
    assert!(backup.reopen(&target, REACQUIRE).is_err());
    assert_eq!(fs::read(&active)?, torn);
    // Revert only these fixture bytes to exercise the other cold tests.
    fs::OpenOptions::new().write(true).open(&active)?.set_len((torn.len() - 9) as u64)?;

    let raster_path = target.join("rasters").join(format!("{}.asset", &raster_id[7..]));
    let saved_path = parent.join("temporarily-missing.asset");
    fs::rename(&raster_path, &saved_path)?;
    assert!(backup.reopen(&target, REACQUIRE).is_err());
    assert!(!raster_path.exists());
    fs::rename(&saved_path, &raster_path)?;

    let mut restored = backup.reopen(&target, REACQUIRE)?;
    let (room, _) = restored.components_mut();
    room.catchup("new-reader")?;
    let archive = parent.join("rolled.wal");
    let checkpoint = parent.join("rolled.state");
    let id = room.write_relay_segment_base(
        "owner",
        &mut File::create_new(&archive)?,
        &mut File::create_new(&checkpoint)?,
    )?;
    let base = Arc::new(RelaySegmentBaseFile::open_linked(
        File::open(archive)?,
        File::open(checkpoint)?,
        &id,
        native,
    )?);
    let next = parent.join("next");
    let successor = room.continue_into_relay_segment("owner", &next, base.clone(), "new-cut")?;
    drop(successor);
    drop(restored);
    assert!(backup.reopen(&target, REACQUIRE).is_err());
    let (room, _) = Room::open_relay_segment_successor(&target.join("native"), &next, base)?;
    room.catchup("new-reader")?;
    Ok(())
}

#[cfg(feature = "server")]
#[test]
#[expect(
    clippy::too_many_lines,
    reason = "Keep retirement refusals and cold reopen in the same custody scenario"
)]
fn approved_cut_can_export_a_smaller_raster_selection_and_cold_reopen_it() -> TestResult {
    use crate::server::{ContentAddressedServerAssets, ServerRecoveryAssetProvider};
    use breditor_collab_feasibility::rich_replica::VersionAssetReference;
    use std::collections::BTreeSet;

    struct Provider(String);
    impl ServerRecoveryAssetProvider for Provider {
        fn check(&self) -> crate::Result<()> {
            Ok(())
        }

        fn resolve(&self, reference: &VersionAssetReference) -> crate::Result<Option<String>> {
            Ok((reference.asset == "asset").then(|| self.0.clone()))
        }
    }

    let (files, mut room, _) = setup_profile(3, true, true)?;
    let source = files.room();
    let parent = source.parent().ok_or("fixture directory")?;
    let mut store = AssetStore::open(&parent.join("old-rasters"), room.asset_binding())?;
    let mut upload = |width| -> Result<String, Box<dyn std::error::Error>> {
        let mut bytes = std::io::Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(width, 1).write_to(&mut bytes, image::ImageFormat::Png)?;
        let bytes = bytes.into_inner();
        let id = asset_id(&bytes);
        room.put_asset("owner", &mut store, prepare_asset(&id, "image/png", bytes)?)?;
        Ok(id)
    };
    let referenced = upload(1)?;
    let pinned = upload(2)?;
    let obsolete = upload(3)?;
    let provider = Provider(referenced.clone());

    let archive = parent.join("retirement.wal");
    let checkpoint = parent.join("retirement.state");
    let rasters = parent.join("retirement.original");
    let identity = room.write_relay_segment_room_backup(
        "owner",
        &store,
        &mut File::create_new(&archive)?,
        &mut File::create_new(&checkpoint)?,
        &mut File::create_new(&rasters)?,
    )?;
    let native = Arc::new(RelaySegmentBaseFile::open(
        File::open(archive)?,
        File::open(checkpoint)?,
        &identity.native,
    )?);
    let original =
        RelaySegmentRoomBackupFiles::open(native.clone(), File::open(&rasters)?, &identity)?;
    let pins = BTreeSet::from([pinned.clone()]);
    let omissions = BTreeSet::from([obsolete.clone()]);
    let mut output = Vec::new();
    for (provider, omissions) in [
        (&provider as &dyn ServerRecoveryAssetProvider, BTreeSet::from([referenced.clone()])),
        (&provider as &dyn ServerRecoveryAssetProvider, BTreeSet::from([pinned.clone()])),
        (&ContentAddressedServerAssets as &dyn ServerRecoveryAssetProvider, omissions.clone()),
    ] {
        assert!(
            original
                .write_raster_retirement(
                    &mut room,
                    "owner",
                    provider,
                    &omissions,
                    &pins,
                    &mut output
                )
                .is_err()
        );
    }
    assert!(output.is_empty());

    // The same independently checked cut can be opened from its backup after the source advances.
    let restored_path = parent.join("before-retirement");
    let mut restored = original.restore(&restored_path, "retirement-check", REACQUIRE)?;
    room.grant("owner", "later-reader", Some(Role::Reader))?;
    assert!(
        original
            .write_raster_retirement(&mut room, "owner", &provider, &omissions, &pins, &mut output)
            .is_err()
    );
    assert!(output.is_empty());
    let replacement = parent.join("retirement.smaller");
    let (at_cut, _) = restored.components_mut();
    let selected = original.write_raster_retirement(
        at_cut,
        "owner",
        &provider,
        &omissions,
        &pins,
        &mut File::create_new(&replacement)?,
    )?;
    assert_eq!(selected.native, identity.native);
    assert_eq!(selected.history_sha256, identity.history_sha256);
    assert_eq!(selected.assets.assets, 2);
    assert!(fs::metadata(&replacement)?.len() < fs::metadata(&rasters)?.len());
    let selected = RelaySegmentRoomBackupFiles::open(native, File::open(replacement)?, &selected)?;
    let target = parent.join("after-retirement");
    drop(selected.restore(&target, "retirement-adopted", REACQUIRE)?);
    let mut cold = selected.reopen(&target, REACQUIRE)?;
    let (room, assets) = cold.components_mut();
    assert!(room.read_asset("owner", assets, &referenced)?.is_some());
    assert!(room.read_asset("owner", assets, &pinned)?.is_some());
    assert!(room.read_asset("owner", assets, &obsolete)?.is_none());
    drop(restored);
    let mut original = original.reopen(&restored_path, REACQUIRE)?;
    let (room, assets) = original.components_mut();
    assert!(room.read_asset("owner", assets, &obsolete)?.is_some());
    Ok(())
}
