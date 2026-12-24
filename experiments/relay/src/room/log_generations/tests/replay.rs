//! Exercise recovery ordering through sealed, packed, and active source files.
use super::{TestResult, setup, snapshot, torn_header};
use crate::{Error, Role, Room, log::Event};

#[test]
fn replaying_an_invalid_sealed_record_preserves_the_later_torn_tail() -> TestResult {
    let (files, mut room, _) = setup()?;
    room.grant("owner", "earlier-reader", Some(Role::Reader))?;
    room.rotate_log_generation("owner", "two")?;
    for i in 0..16 {
        room.grant("owner", &format!("reader-before-invalid-{i}"), Some(Role::Reader))?;
    }
    room.log.append(Event::Grant {
        actor: "not-owner".into(),
        principal: "unapproved-reader".into(),
        role: Some(Role::Reader),
    })?;
    room.rotate_log_generation("owner", "three")?;
    assert!(room.pack_sealed_wal("owner", "root")?.packed);
    assert!(room.pack_sealed_wal("owner", "two")?.packed);
    drop(room);
    torn_header(&files)?;
    let before = snapshot(&files)?;
    for _ in 0..2 {
        assert!(matches!(Room::open_log_generations(&files.room()), Err(Error::Permission)));
        assert_eq!(snapshot(&files)?, before);
    }
    Ok(())
}

/// Cold replay guards the log's custody when it opens and again before the room can be used, not
/// for every replayed record; a live room guards it for every operation again.
#[cfg(unix)]
#[test]
fn cold_replay_guards_custody_at_open_and_before_use_and_live_rooms_every_time() -> TestResult {
    use std::{fs, os::unix::fs::PermissionsExt};
    let (files, mut room, _) = setup()?;
    for i in 0..8 {
        room.grant("owner", &format!("reader-{i}"), Some(Role::Reader))?;
    }
    room.rotate_log_generation("owner", "two")?;
    room.grant("owner", "later-reader", Some(Role::Reader))?;
    let expected = room.catchup("owner")?;
    drop(room);
    let mode = |mode| fs::set_permissions(files.room(), fs::Permissions::from_mode(mode));
    // A custody change made while replay runs is refused before the replayed room is usable.
    let (log, _) = crate::log::Log::open_generations(&files.room())?;
    let source = log.open_generation_replay()?;
    let mut opening = Some(log);
    let mut replayed: Option<Room> = None;
    let mut records = 0;
    source.visit(|record| {
        if let Some(log) = opening.take() {
            replayed = Some(Room::replay_seed(log, record)?);
            mode(0o750)?;
            return Ok(());
        }
        records += 1;
        replayed.as_mut().ok_or(Error::NeedsRecovery)?.replay(record)
    })?;
    assert!(records >= 9, "{records}");
    let replayed = replayed.ok_or("no seed")?;
    assert!(matches!(
        replayed.log.check_generation_replay(),
        Err(Error::Contract("log generation directory owner differs"))
    ));
    drop(replayed);
    assert!(Room::open_log_generations(&files.room()).is_err());
    mode(0o700)?;
    let (mut room, _) = Room::open_log_generations(&files.room())?;
    assert_eq!(room.catchup("owner")?, expected);
    // After replay, every live operation runs the full guard again.
    mode(0o750)?;
    assert!(matches!(
        room.grant("owner", "after-open", Some(Role::Reader)),
        Err(Error::Contract("log generation directory owner differs"))
    ));
    mode(0o700)?;
    Ok(())
}
