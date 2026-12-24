//! Opt-in native scaling series for a cold relay restart (`Room::open_log_generations`).
//!
//! Each workload builds generation-log rooms of growing history, then times a cold reopen and a
//! phase breakdown of the same replay (log open, per-event replay, inventory check, finish). A
//! reopen must equal the live room's catch-up frame, descriptor and terminal digest exactly.
//!
//! ```sh
//! cd experiments/relay
//! BREDITOR_RELAY_RESTART_FIXTURES=/path/to/fixtures \
//!   cargo test --release --lib restart_scaling -- --ignored --nocapture --test-threads=1
//! ```
//!
//! `BREDITOR_RELAY_RESTART_FIXTURES` keeps the built rooms (and their expected cut) so the same
//! bytes can be reopened by another build; without it, rooms are built in a temporary directory.
//! `BREDITOR_RELAY_RESTART_ROLES` and `BREDITOR_RELAY_RESTART_GROUPS` override the record series
//! (comma-separated totals, seed included for roles).
use super::log_generations::tests::{Files, setup_profile};
use crate::{Role, Room, log::Event};
use breditor_collab_feasibility::rich_replica::{Command, RichReplica, actions::InsertText};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
type TestResult<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn ms(duration: Duration) -> f64 {
    (duration.as_secs_f64() * 1_000_000.0).round() / 1000.0
}
fn series(variable: &str, default: &[u64]) -> TestResult<Vec<u64>> {
    match std::env::var(variable) {
        Ok(value) => Ok(value.split(',').map(str::parse).collect::<Result<_, _>>()?),
        Err(_) => Ok(default.to_vec()),
    }
}
fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write;
    bytes.iter().fold(String::new(), |mut text, byte| {
        let _ = write!(text, "{byte:02x}");
        text
    })
}
/// The exact durable cut a reopen must reproduce.
fn cut(room: &Room) -> TestResult<Value> {
    let descriptor = room.log_generation_descriptor("owner")?;
    Ok(json!({
        "nextSequence":descriptor.next_sequence,
        "terminalDigest":serde_json::to_value(descriptor.terminal_digest)?,
        "catchupSha256":hex(&Sha256::digest(room.catchup("owner")?.as_bytes())),
        "document":hex(&Sha256::digest(room.replica.document_json().as_bytes())),
    }))
}
/// Copy a room directory, keeping each directory's private mode (log custody requires it).
fn copy_dir(from: &Path, to: &Path) -> TestResult {
    fs::create_dir_all(to)?;
    fs::set_permissions(to, fs::metadata(from)?.permissions())?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}
fn kind(event: &Event) -> &'static str {
    match event {
        Event::Commit { .. } => "commit",
        Event::Grant { .. } => "grant",
        Event::Register { .. } => "register",
        _ => "other",
    }
}

/// One cold reopen, then the same replay again with its phases timed separately.
fn measure(room: &Path, expected: &Value) -> TestResult<Value> {
    let scratch = Files::new()?;
    copy_dir(room, &scratch.room())?;
    let started = Instant::now();
    let (reopened, _) = Room::open_log_generations(&scratch.room())?;
    let total = started.elapsed();
    assert_eq!(&cut(&reopened)?, expected, "cold reopen differs from the live room");
    drop(reopened);

    let started = Instant::now();
    let (log, recovery) = crate::log::Log::open_generations(&scratch.room())?;
    let log_open = started.elapsed();
    let source = log.open_generation_replay()?;
    let mut opening = Some(log);
    let mut built = None;
    let mut per_kind: BTreeMap<&'static str, (u32, Duration)> = BTreeMap::new();
    let mut seed = Duration::ZERO;
    let mut slowest = Duration::ZERO;
    let visit_started = Instant::now();
    source.visit(|record| {
        let started = Instant::now();
        if let Some(log) = opening.take() {
            built = Some(Room::replay_seed(log, record)?);
            seed = started.elapsed();
            return Ok(());
        }
        let label = kind(&record.event);
        built.as_mut().ok_or(crate::Error::NeedsRecovery)?.replay(record)?;
        let elapsed = started.elapsed();
        slowest = slowest.max(elapsed);
        let entry = per_kind.entry(label).or_default();
        entry.0 += 1;
        entry.1 += elapsed;
        Ok(())
    })?;
    let visit = visit_started.elapsed();
    let mut built = built.ok_or("no seed")?;
    let started = Instant::now();
    built.log.check_generation_replay()?;
    built.abandon_suggestion_revision_preparation();
    let (built, _) = built.finish_replay(recovery, true)?;
    let finish = started.elapsed();
    assert_eq!(&cut(&built)?, expected, "phased reopen differs from the live room");
    let replayed: Duration = per_kind.values().map(|(_, time)| *time).sum::<Duration>() + seed;
    Ok(json!({
        "reopenMs":ms(total),
        "phases":{
            "logOpenMs":ms(log_open),
            "seedMs":ms(seed),
            "events":per_kind.iter().map(|(label, (count, time))| (label.to_string(),
                json!({"count":count,"totalMs":ms(*time),
                    "meanUs":(time.as_secs_f64()*1e6/f64::from((*count).max(1))*10.0).round()/10.0})))
                .collect::<serde_json::Map<_, _>>(),
            "slowestEventMs":ms(slowest),
            "readAndDecodeMs":ms(visit.saturating_sub(replayed)),
            "inventoryAndFinishMs":ms(finish),
        },
    }))
}

/// A built room's directory and expected cut, reused when a fixtures directory is given.
struct Fixture {
    room: PathBuf,
    expected: Value,
    _files: Option<Files>,
}
fn fixture(
    name: &str,
    build: impl FnOnce() -> TestResult<(Files, Room)>,
) -> TestResult<(Fixture, Option<f64>)> {
    let kept = std::env::var_os("BREDITOR_RELAY_RESTART_FIXTURES").map(PathBuf::from);
    if let Some(root) = &kept {
        let room = root.join(name);
        let expected = root.join(format!("{name}.json"));
        if expected.exists() {
            let expected = serde_json::from_slice(&fs::read(expected)?)?;
            return Ok((Fixture { room, expected, _files: None }, None));
        }
    }
    let started = Instant::now();
    let (files, room) = build()?;
    let build_ms = ms(started.elapsed());
    let expected = cut(&room)?;
    drop(room);
    if let Some(root) = kept {
        fs::create_dir_all(&root)?;
        copy_dir(&files.room(), &root.join(name))?;
        fs::write(root.join(format!("{name}.json")), expected.to_string())?;
    }
    Ok((Fixture { room: files.room(), expected, _files: Some(files) }, Some(build_ms)))
}
fn emit(workload: &str, records: u64, build_ms: Option<f64>, measured: Value) {
    let mut line = json!({"format":"breditor/native-relay-restart-scaling","formatVersion":1,
        "workload":workload,"records":records,"buildMs":build_ms});
    if let (Some(target), Value::Object(source)) = (line.as_object_mut(), measured) {
        target.extend(source);
    }
    println!("{line}");
}

/// Grow `room` to `total` durable records with owner role changes (the smallest record).
fn roles(room: &mut Room, total: u64) -> TestResult {
    let mut role = Role::Reader;
    while room.log_generation_descriptor("owner")?.next_sequence.parse::<u64>()? < total {
        room.grant("owner", "filler", Some(role))?;
        role = if role == Role::Reader { Role::Editor } else { Role::Reader };
    }
    Ok(())
}

#[test]
#[ignore = "opt-in native timing workload"]
fn restart_scaling_role_changes() -> TestResult {
    for total in series("BREDITOR_RELAY_RESTART_ROLES", &[10_000, 20_000, 40_000, 80_000])? {
        let (fixture, build_ms) = fixture(&format!("roles-{total}"), || {
            let (files, mut room, _) = setup_profile(3, true, true)?;
            roles(&mut room, total)?;
            Ok((files, room))
        })?;
        emit("role-changes", total, build_ms, measure(&fixture.room, &fixture.expected)?);
    }
    Ok(())
}

struct Author {
    replica: RichReplica,
    lease: crate::Lease,
    principal: &'static str,
    block: &'static str,
    atomic: bool,
    through: String,
}
impl Author {
    fn send(&mut self, room: &mut Room, index: u64) -> TestResult {
        self.replica.apply(vec![Command::InsertText(InsertText {
            block: self.block.into(),
            offset: 0,
            text: format!("{index} "),
        })])?;
        let observed = self.replica.observe()?;
        let groups: Value = serde_json::from_str(&if self.atomic {
            self.replica.writer_groups_v2_guarded(&observed, &self.through)?
        } else {
            self.replica.writer_groups_guarded(&observed, &self.through)?
        })?;
        for group in groups["groups"].as_array().ok_or("groups")? {
            assert!(matches!(
                room.admit(self.principal, &self.lease, group.as_str().ok_or("frame")?)?,
                crate::Admission::Durable(_)
            ));
        }
        groups["through"].as_str().ok_or("through")?.clone_into(&mut self.through);
        Ok(())
    }
}
/// `groups` writer groups in the original or atomic version-two transport, alternating between `authors` writers (one principal and one block
/// each, so every group depends only on the seed and its own author's history).
fn groups(atomic: bool, authors: usize, groups: u64) -> TestResult<(Files, Room)> {
    let (files, mut room, profile) = setup_profile(3, true, atomic)?;
    let mut writers = Vec::new();
    for (principal, block) in [("alice", "p"), ("bob", "caption")].into_iter().take(authors) {
        room.grant("owner", principal, Some(Role::Editor))?;
        let registered = room.register(principal)?;
        let replica = profile.join_frame(
            "room".into(),
            registered.lease.writer.clone(),
            &room.catchup(principal)?,
        )?;
        writers.push(Author {
            replica,
            lease: registered.lease,
            principal,
            block,
            atomic,
            through: "0".into(),
        });
    }
    for index in 0..groups {
        let count = writers.len();
        writers[usize::try_from(index)? % count].send(&mut room, index)?;
    }
    Ok((files, room))
}

#[test]
#[ignore = "opt-in native timing workload"]
fn restart_scaling_writer_groups() -> TestResult {
    for count in series("BREDITOR_RELAY_RESTART_GROUPS", &[125, 250, 500, 900])? {
        for (transport, atomic) in [("original", false), ("atomic-v2", true)] {
            for authors in [1, 2] {
                let (fixture, build_ms) =
                    fixture(&format!("groups-{transport}-{authors}-{count}"), || {
                        groups(atomic, authors, count)
                    })?;
                emit(
                    &format!("writer-groups-{transport}-{authors}-author"),
                    count,
                    build_ms,
                    measure(&fixture.room, &fixture.expected)?,
                );
            }
        }
    }
    Ok(())
}
