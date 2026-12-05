use super::{RelaySegmentBaseFile, Room};
use crate::{
    Admission, DurableReceipt, Error, Role,
    log::{
        Log,
        generations::{WalCompactionInterruption, test_wal_name},
    },
    room::log_generations::tests::{send, setup_profile},
};
use breditor_collab_feasibility::rich_replica::{Command, actions::InsertText};
use std::{
    fs,
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    sync::Arc,
};

type TestResult = Result<(), Box<dyn std::error::Error>>;

#[test]
fn compaction_reclaims_sealed_wals_without_changing_the_live_owner() -> TestResult {
    compact_at(None)
}

#[test]
fn cold_compaction_recovers_each_durable_boundary() -> TestResult {
    for stop in [
        WalCompactionInterruption::Intent,
        WalCompactionInterruption::Head,
        WalCompactionInterruption::Retired,
    ] {
        compact_at(Some(stop))?;
    }
    Ok(())
}

#[expect(
    clippy::too_many_lines,
    reason = "Keep the physical recovery sequence and native receipts together"
)]
fn compact_at(stop: Option<WalCompactionInterruption>) -> TestResult {
    let (files, mut room, profile) = setup_profile(3, true, true)?;
    let source = files.room();
    let owner_inode = fs::metadata(source.join(".owner"))?.ino();
    let parent = source.parent().ok_or("fixture directory")?;
    room.grant("owner", "alice", Some(Role::Editor))?;
    let registration = room.register("alice")?;
    let mut author = profile.join_frame(
        "room".into(),
        registration.lease.writer.clone(),
        &room.catchup("alice")?,
    )?;
    let edit = |text: &str| {
        vec![Command::InsertText(InsertText { block: "p".into(), offset: 0, text: text.into() })]
    };
    author.apply(edit("Retained "))?;
    let groups: serde_json::Value =
        serde_json::from_str(&author.writer_groups_v2_guarded(&author.observe()?, "0")?)?;
    let frame = groups["groups"][0].as_str().ok_or("original frame")?;
    let Admission::Durable(first) = room.admit("alice", &registration.lease, frame)? else {
        return Err("missing original receipt".into());
    };
    room.rotate_log_generation("owner", "two")?;
    assert!(room.pack_sealed_wal("owner", "root")?.packed);
    let materialized = room.materialize_relay_checkpoint("owner")?;
    room.archive_sealed_wal("owner", &materialized, "root")?;
    if stop.is_none() {
        for generation in 3..64 {
            room.grant("owner", "temporary-reader", Some(Role::Reader))?;
            room.rotate_log_generation("owner", &format!("file-{generation}"))?;
        }
        room.grant("owner", "last-wal-reader", Some(Role::Reader))?;
        assert!(room.rotate_log_generation("owner", "would-be-file-65").is_err());
    }
    let prior = room.log_generation_descriptor("owner")?;
    let original_state = room.catchup("alice")?;
    author.apply(edit("Offline "))?;

    let named = parent.join("compact.checkpoint");
    let mut output =
        fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&named)?;
    let identity = room.write_relay_segment_base_with_compactable_history(
        "owner",
        &mut std::io::sink(),
        &mut output,
    )?;
    drop(output);
    let base = Arc::new(RelaySegmentBaseFile::open_compacted_checkpoint(
        fs::File::open(&named)?,
        &identity,
        None,
    )?);
    let packed = source.join(".sealed-wals").join(test_wal_name("root"));
    let raw = source.join(test_wal_name("one"));
    let last_wal = source.join(test_wal_name(&prior.active));
    let marker = source.join(".compaction.json");
    let mut retired_bytes = fs::metadata(&packed)?.len();
    for entry in fs::read_dir(&source)? {
        let entry = entry?;
        if entry.file_name().to_string_lossy().starts_with("g-") {
            retired_bytes += entry.metadata()?.len();
        }
    }

    assert!(matches!(
        room.compact_relay_wals("alice", base.clone(), &named, "compact"),
        Err(Error::Permission)
    ));
    let wrong = parent.join("unselected.checkpoint");
    fs::copy(&named, &wrong)?;
    assert!(room.compact_relay_wals("owner", base.clone(), &wrong, "compact").is_err());
    assert!(room.compact_relay_wals("owner", base.clone(), &named, "one").is_err());
    assert!(packed.is_file() && raw.is_file() && last_wal.is_file());
    assert!(!marker.exists());

    let lease = if let Some(stop) = stop {
        let state = room.verify_live_segment_base("owner", &base)?;
        state.restore(Log::checkpoint_validation_log(&named, &base)?, &identity.checkpoint)?;
        assert!(matches!(
            room.log.compact_relay_wals(base.clone(), &named, "compact", Some(stop)),
            Err(Error::NeedsRecovery)
        ));
        drop(room);
        assert!(marker.is_file());
        assert!(Room::open_log_generations(&source).is_err());
        assert_eq!(packed.is_file(), stop != WalCompactionInterruption::Retired);
        assert_eq!(raw.is_file(), stop != WalCompactionInterruption::Retired);
        assert!(Room::open_compacted_relay_wals(&source, base.clone(), &named, "wrong").is_err());
        assert!(marker.is_file());
        (room, _) = Room::open_compacted_relay_wals(&source, base.clone(), &named, "compact")?;
        room.resume("alice", &registration.lease.writer, &registration.credential)?
    } else {
        let report = room.compact_relay_wals("owner", base.clone(), &named, "compact")?;
        assert_eq!(report.files, 64);
        assert_eq!(report.stored_bytes, retired_bytes);
        registration.lease.clone()
    };

    assert_eq!(fs::metadata(source.join(".owner"))?.ino(), owner_inode);
    assert!(!marker.exists() && !packed.exists() && !raw.exists() && !last_wal.exists());
    let head = room.log_generation_descriptor("owner")?;
    assert_eq!(head.next_sequence, prior.next_sequence);
    assert_eq!(head.terminal_digest, prior.terminal_digest);
    assert_eq!(head.sealed, 0);
    assert_eq!(room.catchup("alice")?, original_state);
    let Admission::Durable(retried) = room.admit("alice", &lease, frame)? else {
        return Err("missing duplicate receipt".into());
    };
    assert_eq!(retried, DurableReceipt { duplicate: true, ..first.clone() });
    let through = send(&mut room, &author, &lease, &first.receipt.through)?;
    room.rotate_log_generation("owner", "after-compaction")?;
    drop(room);

    let (mut room, recovery) = Room::open_compacted_relay_wals(&source, base, &named, "compact")?;
    assert_eq!(recovery.truncated_bytes, 0);
    let lease = room.resume("alice", &registration.lease.writer, &registration.credential)?;
    assert!(author.undo()?);
    let through = send(&mut room, &author, &lease, &through)?;
    assert!(author.redo()?);
    send(&mut room, &author, &lease, &through)?;
    assert_eq!(
        profile.join_frame("room".into(), "900".into(), &room.catchup("owner")?)?.document_json(),
        author.document_json()
    );
    Ok(())
}
