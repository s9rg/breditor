//! A recovered-discussion publication's archive comparison in the confined mirror: the relay sends
//! the retained original's exact bytes as a second frame, the real `room-mirror-v1` worker reads
//! them without opening a file, and a mirror killed or stopped mid-session refuses the publication
//! before the relay compares anything. A mirror that fails while it is seeded (a fresh worker's
//! first exchange, or a reseed) is counted but not charged to the requesting principal.
//! Recovered segment routers attach this isolation; their fixtures need client-produced
//! participant archives, so the relay side is driven here directly on a log-generation room with
//! the same rehearsal entry point the HTTP handler calls.
use super::{EditIsolation, EditWorkerStats, MAX_MIRRORED_ARCHIVE_BYTES};
use crate::{
    Error, RelaySegmentClientJournalPin, RelaySegmentJournalOwner, Room,
    RoomParticipantInventoryMetadata, room::segment_handover_test_source,
};
use sha2::{Digest, Sha256};
use std::{
    fmt::Write as _,
    fs,
    io::Write,
    os::unix::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

type TestResult<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

/// The deadline for exchanges these tests expect to succeed: only a guard against a hung worker.
/// A cold exchange includes the worker's process start, and the first start of a newly linked
/// executable can take seconds (macOS scans it before its first exec, longer for a large debug
/// build), so a tight deadline here would refuse the seed rather than the request under test.
const GUARD_DEADLINE: Duration = Duration::from_secs(60);
/// The deadline a stopped or silent mirror is killed at. Only exchanges that start no real relay
/// use it: one with a seeded, stopped mirror, or the seed of a scripted worker that never answers.
const STOPPED_DEADLINE: Duration = Duration::from_secs(1);

/// The relay executable Cargo builds next to this test binary (`target/<profile>/deps/`).
fn relay_executable() -> TestResult<PathBuf> {
    let deps = std::env::current_exe()?;
    let path = deps
        .parent()
        .and_then(Path::parent)
        .ok_or("test binary directory")?
        .join("breditor-collab-relay");
    if !path.is_file() {
        return Err(format!(
            "{} is missing: run the relay package's tests with its binary built (not --lib only)",
            path.display()
        )
        .into());
    }
    Ok(path)
}

/// A wrapper that records its process ID and `exec`s the real relay, so the ID is the mirror's.
fn recording_mirror(directory: &Path) -> TestResult<PathBuf> {
    let path = directory.join("mirror");
    let mut file = fs::OpenOptions::new().write(true).create_new(true).mode(0o700).open(&path)?;
    let relay = relay_executable()?;
    file.write_all(
        format!("#!/bin/sh\necho $$ >> \"$0.pids\"\nexec '{}' \"$@\"\n", relay.display())
            .as_bytes(),
    )?;
    Ok(path)
}

fn mirrors_started(directory: &Path) -> TestResult<usize> {
    Ok(fs::read_to_string(directory.join("mirror.pids"))?.lines().count())
}

fn signal_mirror(directory: &Path, signal: &str) -> TestResult {
    let pids = fs::read_to_string(directory.join("mirror.pids"))?;
    let pid = pids.lines().last().ok_or("mirror pid")?.trim().to_owned();
    let killed =
        crate::fork_barrier::output(std::process::Command::new("kill").args([signal, &pid]))?;
    assert!(killed.status.success(), "kill {signal} {pid}");
    Ok(())
}

/// A recovered-discussion packet of the right shape, so the mirror goes on to read the original.
fn packet(archive: &[u8]) -> TestResult<String> {
    use breditor_collab_feasibility::review::{ReviewActorId, ReviewEventId, ReviewThreadId};
    let thread = ReviewThreadId::from_event(ReviewEventId::try_new(
        ReviewActorId::try_new("owner.comments")?,
        1,
    )?);
    let digest = format!("sha256:{}", "1".repeat(64));
    let sha = Sha256::digest(archive).iter().fold(String::new(), |mut sha, byte| {
        let _ = write!(sha, "{byte:02x}");
        sha
    });
    Ok(serde_json::json!({
        "format":"breditor/recovered-discussion","formatVersion":1,
        "room":{"endpoint":"wss://relay.invalid/ws","room":"room","binding":"1".repeat(64)},
        "seed":{"writer":"1","through":"0","prefixDigest":digest},
        "original":{"archiveSha256":sha,"birthDigest":digest},
        "link":{"id":thread,"principal":"owner","digest":digest},
        "thread":{"id":thread},
        "events":[{}]
    })
    .to_string())
}

fn pin_of(archive: &[u8]) -> RelaySegmentClientJournalPin {
    RelaySegmentClientJournalPin {
        owner: RelaySegmentJournalOwner::IndependentParticipant {
            writer: "2".into(),
            actor: "owner.comments".into(),
        },
        bytes: archive.len() as u64,
        sha256: Sha256::digest(archive).into(),
    }
}

struct Fixture {
    _files: crate::room::SegmentHandoverTestFiles,
    workers: tempdir::Directory,
    room: Room,
    inventory: RoomParticipantInventoryMetadata,
    charged: Arc<Mutex<Vec<String>>>,
    isolation: EditIsolation,
}

mod tempdir {
    pub(super) struct Directory(pub(super) std::path::PathBuf);
    impl Directory {
        pub(super) fn new() -> std::io::Result<Self> {
            use std::sync::atomic::{AtomicU64, Ordering};
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let path = std::env::temp_dir().join(format!(
                "breditor-archive-mirror-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            std::fs::create_dir(&path)?;
            Ok(Self(path))
        }
    }
    impl Drop for Directory {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
}

/// A worker that records its process ID and then runs `body` instead of the relay's mirror.
fn scripted_mirror(directory: &Path, body: &str) -> TestResult<PathBuf> {
    let path = directory.join("mirror");
    let mut file = fs::OpenOptions::new().write(true).create_new(true).mode(0o700).open(&path)?;
    file.write_all(format!("#!/bin/sh\necho $$ >> \"$0.pids\"\n{body}\n").as_bytes())?;
    Ok(path)
}

impl Fixture {
    fn new(deadline: Duration) -> TestResult<Self> {
        Self::with_mirror(deadline, recording_mirror)
    }

    fn with_mirror(
        deadline: Duration,
        mirror: impl FnOnce(&Path) -> TestResult<PathBuf>,
    ) -> TestResult<Self> {
        let (files, room, _) = segment_handover_test_source(3, true, true)?;
        let inventory = room.recovered_discussion_source("owner")?.inventory().clone();
        let workers = tempdir::Directory::new()?;
        let charged = Arc::new(Mutex::new(Vec::new()));
        let recorder = charged.clone();
        let isolation = EditIsolation::new(mirror(&workers.0)?, deadline)?.with_failure_charge(
            Arc::new(move |principal: &str| {
                recorder
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                    .push(principal.into());
            }),
        );
        Ok(Self { _files: files, workers, room, inventory, charged, isolation })
    }

    fn compare<T>(
        &mut self,
        pin: &RelaySegmentClientJournalPin,
        archive: &[u8],
        next: impl FnOnce(&mut Room) -> T,
    ) -> TestResult<crate::Result<T>> {
        Ok(self.isolation.recovered_discussion(
            &mut self.room,
            "owner",
            &packet(archive)?,
            pin,
            &self.inventory,
            archive,
            next,
        ))
    }

    fn charged(&self) -> Vec<String> {
        self.charged.lock().unwrap_or_else(std::sync::PoisonError::into_inner).clone()
    }
}

#[test]
fn the_mirror_reads_the_original_bytes_in_frame_and_the_relay_still_decides() -> TestResult {
    let mut fixture = Fixture::new(GUARD_DEADLINE)?;
    let archive = b"BREDITOR-INDEPENDENT-DELIVERY-PARTICIPANT1\n not an archive".repeat(4096);
    let pin = pin_of(&archive);
    // The mirror refuses the original itself and survives; the relay's own code still runs.
    assert_eq!(fixture.compare(&pin, &archive, |_| 7)??, 7);
    // Bytes that do not match their pin are refused in the mirror before any decode.
    let wrong = RelaySegmentClientJournalPin { sha256: [0; 32], ..pin.clone() };
    assert_eq!(fixture.compare(&wrong, &archive, |_| 8)??, 8);
    let empty: &[u8] = &[];
    assert_eq!(fixture.compare(&pin_of(empty), empty, |_| 9)??, 9);
    // An ordinary rehearsal after the attachments: the same mirror is still in frame and in step.
    fixture.isolation.discussion(&mut fixture.room, "owner", "not a packet", |_| ())?;
    assert_eq!(
        fixture.isolation.stats(),
        EditWorkerStats { rehearsed: 4, seeded: 1, timed_out: 0, failed: 0 }
    );
    assert_eq!(mirrors_started(&fixture.workers.0)?, 1);
    assert!(fixture.charged().is_empty());
    Ok(())
}

#[test]
fn a_killed_or_stopped_mirror_refuses_the_comparison_and_charges_the_principal() -> TestResult {
    // Starting and seeding a worker is not under test: those exchanges get the guard deadline.
    // Only the exchange with the signalled mirror runs under the short one. That mirror is
    // already seeded and in step, so the exchange starts no process, and a stopped mirror never
    // replies: it is refused at that deadline however slowly the build runs.
    let mut fixture = Fixture::new(GUARD_DEADLINE)?;
    let archive = b"retained original".repeat(1024);
    let pin = pin_of(&archive);
    let mut expected = EditWorkerStats::default();
    for signal in ["-KILL", "-STOP"] {
        // A live mirror in step with the room.
        fixture.isolation.deadline = GUARD_DEADLINE;
        fixture.compare(&pin, &archive, |_| ())??;
        expected.rehearsed += 1;
        expected.seeded += 1;
        let version = fixture.room.mirror_version();
        signal_mirror(&fixture.workers.0, signal)?;
        // A killed mirror's closed pipe refuses without the watchdog; a stopped one never replies.
        if signal == "-STOP" {
            fixture.isolation.deadline = STOPPED_DEADLINE;
        }
        let started = Instant::now();
        let mut compared = false;
        let refused = fixture.compare(&pin, &archive, |_| compared = true)?;
        let elapsed = started.elapsed();
        if signal == "-STOP" {
            // Refused by the watchdog at the short deadline, not by a channel error or the guard.
            assert!(elapsed >= STOPPED_DEADLINE && elapsed < GUARD_DEADLINE, "{elapsed:?}");
        }
        assert!(
            matches!(refused, Err(Error::Contract("isolated native decode refused"))),
            "{signal}: {refused:?}"
        );
        assert!(!compared, "{signal}: the relay must not compare after a refused rehearsal");
        assert_eq!(fixture.room.mirror_version(), version, "{signal}");
        if signal == "-KILL" {
            expected.failed += 1;
        } else {
            expected.timed_out += 1;
        }
        assert_eq!(fixture.isolation.stats(), expected, "{signal}");
    }
    assert_eq!(fixture.charged(), ["owner", "owner"]);
    // The next publication starts a fresh mirror from the room's current replica.
    fixture.isolation.deadline = GUARD_DEADLINE;
    assert_eq!(fixture.compare(&pin, &archive, |_| 10)??, 10);
    expected.rehearsed += 1;
    expected.seeded += 1;
    assert_eq!(fixture.isolation.stats(), expected);
    assert_eq!(mirrors_started(&fixture.workers.0)?, 3);
    Ok(())
}

#[test]
fn a_fresh_mirror_that_misses_its_seed_deadline_or_crashes_is_counted_but_not_charged() -> TestResult
{
    // A worker that never answers: the seed exchange, its first, is killed at the deadline.
    // No real relay starts, so the short deadline is all the test waits.
    let mut fixture =
        Fixture::with_mirror(STOPPED_DEADLINE, |dir| scripted_mirror(dir, "exec sleep 600"))?;
    let archive = b"retained original".repeat(1024);
    let pin = pin_of(&archive);
    let version = fixture.room.mirror_version();
    let mut compared = false;
    let started = Instant::now();
    let refused = fixture.compare(&pin, &archive, |_| compared = true)?;
    assert!(started.elapsed() >= STOPPED_DEADLINE, "{:?}", started.elapsed());
    assert!(matches!(refused, Err(Error::NeedsRecovery)), "{refused:?}");
    assert!(!compared);
    assert_eq!(fixture.room.mirror_version(), version);
    assert_eq!(
        fixture.isolation.stats(),
        EditWorkerStats { timed_out: 1, ..EditWorkerStats::default() }
    );
    assert!(fixture.charged().is_empty(), "{:?}", fixture.charged());
    // The next request starts another fresh worker, which misses its seed deadline again.
    let refused = fixture.compare(&pin, &archive, |_| compared = true)?;
    assert!(matches!(refused, Err(Error::NeedsRecovery)), "{refused:?}");
    assert_eq!(
        fixture.isolation.stats(),
        EditWorkerStats { timed_out: 2, ..EditWorkerStats::default() }
    );
    assert_eq!(mirrors_started(&fixture.workers.0)?, 2);
    assert!(fixture.charged().is_empty(), "{:?}", fixture.charged());

    // A worker that exits as it starts fails its seed exchange: counted as failed, not charged.
    let mut fixture = Fixture::with_mirror(GUARD_DEADLINE, |dir| scripted_mirror(dir, "exit 3"))?;
    let refused = fixture.compare(&pin, &archive, |_| compared = true)?;
    assert!(matches!(refused, Err(Error::NeedsRecovery)), "{refused:?}");
    assert!(!compared);
    assert_eq!(
        fixture.isolation.stats(),
        EditWorkerStats { failed: 1, ..EditWorkerStats::default() }
    );
    assert!(fixture.charged().is_empty(), "{:?}", fixture.charged());
    Ok(())
}

#[test]
fn an_out_of_step_mirror_that_misses_its_reseed_deadline_is_counted_but_not_charged() -> TestResult
{
    let mut fixture = Fixture::new(GUARD_DEADLINE)?;
    let archive = b"retained original".repeat(1024);
    let pin = pin_of(&archive);
    fixture.compare(&pin, &archive, |_| ())??;
    let mut expected = EditWorkerStats { rehearsed: 1, seeded: 1, ..EditWorkerStats::default() };
    assert_eq!(fixture.isolation.stats(), expected);
    // The kept mirror falls out of step (as after a rehearsal whose version the room did not
    // adopt) and stops: the next request reseeds it, and the reseed misses the deadline.
    fixture
        .isolation
        .mirror
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .as_mut()
        .ok_or("kept mirror")?
        .synced = None;
    signal_mirror(&fixture.workers.0, "-STOP")?;
    fixture.isolation.deadline = STOPPED_DEADLINE;
    let mut compared = false;
    let refused = fixture.compare(&pin, &archive, |_| compared = true)?;
    assert!(matches!(refused, Err(Error::NeedsRecovery)), "{refused:?}");
    assert!(!compared);
    expected.timed_out += 1;
    assert_eq!(fixture.isolation.stats(), expected);
    assert!(fixture.charged().is_empty(), "{:?}", fixture.charged());
    // The stopped mirror is gone; the next request seeds a fresh one and rehearses.
    fixture.isolation.deadline = GUARD_DEADLINE;
    assert_eq!(fixture.compare(&pin, &archive, |_| 11)??, 11);
    expected.rehearsed += 1;
    expected.seeded += 1;
    assert_eq!(fixture.isolation.stats(), expected);
    assert_eq!(mirrors_started(&fixture.workers.0)?, 2);
    assert!(fixture.charged().is_empty(), "{:?}", fixture.charged());
    Ok(())
}

#[test]
fn an_original_over_the_mirror_budget_is_refused_before_any_mirror_work() -> TestResult {
    let (_files, mut room, _) = segment_handover_test_source(3, true, true)?;
    let inventory = room.recovered_discussion_source("owner")?.inventory().clone();
    // No worker could start from this path; the budget check comes first.
    let isolation = EditIsolation::new(
        PathBuf::from("/nonexistent/breditor-room-mirror"),
        Duration::from_secs(1),
    )?;
    let oversize = vec![0; usize::try_from(MAX_MIRRORED_ARCHIVE_BYTES)? + 1];
    let pin = pin_of(&oversize);
    let mut compared = false;
    let refused = isolation.recovered_discussion(
        &mut room,
        "owner",
        "not a packet",
        &pin,
        &inventory,
        &oversize,
        |_| compared = true,
    );
    assert!(matches!(
        refused,
        Err(Error::Contract("recovered discussion original exceeds the isolated rehearsal budget"))
    ));
    assert!(!compared);
    assert_eq!(isolation.stats(), EditWorkerStats::default());
    // At the budget the request goes to the (unavailable) worker as usual.
    let at_budget = &oversize[..oversize.len() - 1];
    let unavailable = isolation.recovered_discussion(
        &mut room,
        "owner",
        "not a packet",
        &pin_of(at_budget),
        &inventory,
        at_budget,
        |_| (),
    );
    assert!(matches!(unavailable, Err(Error::Io(_))), "{unavailable:?}");
    assert_eq!(isolation.stats(), EditWorkerStats { failed: 1, ..EditWorkerStats::default() });
    Ok(())
}
