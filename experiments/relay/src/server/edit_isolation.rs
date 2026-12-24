//! Opt-in isolation for a served room's stateful native decodes (`isolation.edits`).
//!
//! Each room keeps one persistent `room-mirror-v1` worker: the trusted relay executable in a
//! confined mode (the same process limits and Linux system-call filter as the one-shot decode
//! workers, without their lifetime CPU budget). The worker holds a replica-only mirror of the room
//! and rehearses each untrusted native decode before the relay runs it in-process:
//!
//! * journal replay: every durable record of the room log, of every kind, replayed by the relay's
//!   own replay code on a room with no storage, before the relay replays the log;
//! * WebSocket edit admission: each `submit` group from a writer with a valid lease;
//! * WebSocket presence: each `presence` and `documentPresence` frame, with its whiteboard
//!   sidecar, from a writer with a valid lease;
//! * WebSocket suggestions: each `suggestionPublish` packet and `suggestionRevisionPublish`
//!   revision from an account that may propose (the revision with its stored predecessor);
//! * WebSocket comments: each `reviewSubmit` frame from an author with a valid review lease,
//!   prepared against the mirror's copy of the room's review session;
//! * single-room HTTP publication: each version packet from an editor, and each new
//!   recovered-discussion packet (its record read and thread-birth lookup);
//! * recovered-discussion archive comparison (recovered segment routers): the retained original's
//!   restore, the packet's transcript check and the comparison with the accepted histories. The
//!   relay reads the original's exact bytes (at most [`MAX_MIRRORED_ARCHIVE_BYTES`]) and sends
//!   them as a second frame after the request; the mirror checks them against the pinned size
//!   and SHA-256 and never opens a file;
//! * version restore: the stored version's restore plan and application;
//! * restore preview: the stored version's comparison with the current content.
//!
//! Other WebSocket requests carry no untrusted bytes for a native decoder (typed JSON fields,
//! credentials checked by hash, cursors) or re-decode data the relay already admitted; the
//! relay documentation lists them.
//!
//! The relay's own code still decides every outcome, so responses and durable records are exactly
//! those of an unisolated relay. The mirror only has to survive: a worker that crashes, exceeds its
//! heap cap or misses the per-request deadline is killed and reaped, and the request is refused
//! before the relay decodes it (`invalid_request` for an edit, a failed restore, a refused room
//! open, a refused preview). The next request starts a fresh worker. A worker that cannot start or cannot restore the
//! room's own state refuses with `storage_unavailable`.
//!
//! After the load replay the mirror keeps only the replayed replica and review session. It stays
//! in step by comparing versions (the causal version, plus the review session's history family and
//! accepted batch count once review is enabled): after each rehearsed operation the relay
//! keeps the mirror only if the version it reports equals the room's. Any other change to the
//! room (an injection, a refused group the mirror adopted) makes the next rehearsal reseed the
//! mirror from the room's exact replica checkpoint.
//!
//! Protocol: each request and reply is a 4-byte big-endian length and one JSON value. A reply is
//! `{"version":V}`, `V` being the mirror's causal version or `null` before a successful seed. A
//! `recoveredDiscussion` request is followed by one more frame holding the original's raw bytes.
use super::super::{
    Error, Recovery, RelaySegmentClientJournalPin, Result, ReviewSource, Room,
    RoomParticipantInventoryMetadata,
    log::Record,
    room::{MirrorReplay, MirrorReplica, MirrorSeed},
};
use serde::{Deserialize, Serialize};
use std::{
    fs::File,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
    sync::{Arc, Mutex, PoisonError, mpsc},
    time::Duration,
};

/// The largest request: a seed carries the room's complete replica checkpoint.
const MAX_REQUEST_BYTES: u32 = 256 * 1024 * 1024;
/// Replies carry one causal version.
const MAX_REPLY_BYTES: u32 = 1024 * 1024;
/// The largest retained original a recovered segment router sends a mirror for a
/// recovered-discussion comparison. The mirror holds these bytes and the restored original's
/// histories next to the room's replica under its heap cap; a larger original is refused.
pub const MAX_MIRRORED_ARCHIVE_BYTES: u64 = 128 * 1024 * 1024;
#[allow(clippy::cast_possible_truncation)]
const MAX_ARCHIVE_FRAME_BYTES: u32 = MAX_MIRRORED_ARCHIVE_BYTES as u32;

/// A retained original's pin, as the relay selected it.
type Pin = RelaySegmentClientJournalPin;
/// The owner's registrations an original is selected and compared against.
type Inventory = RoomParticipantInventoryMetadata;

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
enum Outgoing<'a> {
    Seed { seed: &'a MirrorSeed },
    ReplayRecord { record: &'a Record },
    Admit { writer: &'a str, frame: &'a str },
    RestoreVersion { packet: &'a str, prefix: &'a str },
    Presence { frame: &'a str, whiteboard: Option<&'a str>, document: bool },
    Suggestion { packet: &'a str, assets: bool },
    SuggestionRevision { previous: &'a str, revision: &'a str, assets: bool },
    CompareVersion { packet: &'a str },
    Review { source: &'a ReviewSource, frame: &'a str },
    VersionPublication { packet: &'a str, author: &'a str, assets: bool },
    Discussion { packet: &'a str },
    RecoveredDiscussion { packet: &'a str, pin: &'a Pin, inventory: &'a Inventory },
    Version,
}

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum Incoming {
    Seed { seed: MirrorSeed },
    ReplayRecord { record: Box<Record> },
    Admit { writer: String, frame: String },
    RestoreVersion { packet: String, prefix: String },
    Presence { frame: String, whiteboard: Option<String>, document: bool },
    Suggestion { packet: String, assets: bool },
    SuggestionRevision { previous: String, revision: String, assets: bool },
    CompareVersion { packet: String },
    Review { source: ReviewSource, frame: String },
    VersionPublication { packet: String, author: String, assets: bool },
    Discussion { packet: String },
    RecoveredDiscussion { packet: String, pin: Pin, inventory: Box<Inventory> },
    Version,
}

/// A worker's mirror.
enum State {
    Empty,
    /// The load replay so far; it becomes a [`MirrorReplica`] at the first other request.
    Replaying(MirrorReplay),
    Replica(Box<MirrorReplica>),
    /// A refused seed or replay: the mirror reports no version until it is seeded again.
    Refused,
}

impl State {
    fn version(&self) -> Option<String> {
        match self {
            Self::Replaying(replay) => Some(replay.version()),
            Self::Replica(mirror) => Some(mirror.version()),
            Self::Empty | Self::Refused => None,
        }
    }

    fn replay(self, record: Record, storage: &mut Option<File>) -> Self {
        let replayed = match self {
            Self::Empty => storage.take().map(|storage| MirrorReplay::seed(storage, record)),
            Self::Replaying(mut replay) => Some(replay.replay(record).map(|()| replay)),
            Self::Replica(_) | Self::Refused => None,
        };
        match replayed {
            Some(Ok(replay)) => Self::Replaying(replay),
            _ => Self::Refused,
        }
    }

    fn replica(&mut self) -> Option<&mut MirrorReplica> {
        if matches!(self, Self::Replaying(_))
            && let Self::Replaying(replay) = std::mem::replace(self, Self::Refused)
        {
            *self = Self::Replica(Box::new(replay.finish()));
        }
        match self {
            Self::Replica(mirror) => Some(mirror.as_mut()),
            _ => None,
        }
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Reply {
    version: Option<String>,
}

fn read_frame(input: &mut impl Read, max: u32) -> io::Result<Option<Vec<u8>>> {
    let mut header = [0; 4];
    match input.read_exact(&mut header) {
        Ok(()) => {}
        Err(error) if error.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(error) => return Err(error),
    }
    let size = u32::from_be_bytes(header);
    if size > max {
        return Err(io::Error::other("mirror frame exceeds its budget"));
    }
    let mut body = vec![0; size as usize];
    input.read_exact(&mut body)?;
    Ok(Some(body))
}

fn write_frame(output: &mut impl Write, body: &[u8], max: u32) -> io::Result<()> {
    let size = u32::try_from(body.len())
        .ok()
        .filter(|size| *size <= max)
        .ok_or_else(|| io::Error::other("mirror frame exceeds its budget"))?;
    output.write_all(&size.to_be_bytes())?;
    output.write_all(body)?;
    output.flush()
}

/// Worker entry point (`room-mirror-v1`): serve framed requests from stdin until it closes.
/// `storage` is a read-only handle to the null device, opened before confinement, that the load
/// replay's storage-less log holds (see `Log::detached`); no file is opened or written. A refused
/// decode leaves the mirror as it was and still replies.
/// # Errors
/// A malformed or over-budget frame, or a broken channel.
pub fn run_room_mirror_worker(storage: File) -> Result<()> {
    let mut input = io::stdin().lock();
    let mut output = io::stdout().lock();
    let mut storage = Some(storage);
    let mut state = State::Empty;
    while let Some(body) = read_frame(&mut input, MAX_REQUEST_BYTES)? {
        let request: Incoming = serde_json::from_slice(&body)?;
        drop(body);
        match request {
            Incoming::Seed { seed } => {
                state = MirrorReplica::seed(seed)
                    .map_or(State::Refused, |mirror| State::Replica(Box::new(mirror)));
            }
            Incoming::ReplayRecord { record } => {
                state = std::mem::replace(&mut state, State::Refused).replay(*record, &mut storage);
            }
            Incoming::Version => {}
            Incoming::RecoveredDiscussion { packet, pin, inventory } => {
                let archive = read_frame(&mut input, MAX_ARCHIVE_FRAME_BYTES)?
                    .ok_or_else(|| io::Error::other("mirror archive frame missing"))?;
                if let Some(mirror) = state.replica() {
                    let _ =
                        mirror.compare_recovered_discussion(&packet, &pin, &inventory, &archive);
                }
            }
            request => {
                if let Some(mirror) = state.replica() {
                    let _ = rehearse(mirror, request);
                }
            }
        }
        let reply = serde_json::to_vec(&Reply { version: state.version() })?;
        write_frame(&mut output, &reply, MAX_REPLY_BYTES)?;
    }
    Ok(())
}

/// Run one live decode on the mirror. Refusals are the relay's to report.
fn rehearse(mirror: &mut MirrorReplica, request: Incoming) -> Result<()> {
    match request {
        Incoming::Admit { writer, frame } => mirror.admit(&writer, &frame),
        Incoming::RestoreVersion { packet, prefix } => mirror.restore_version(&packet, &prefix),
        Incoming::Presence { frame, whiteboard, document } => {
            mirror.resolve_presence(&frame, whiteboard.as_deref(), document)
        }
        Incoming::Suggestion { packet, assets } => mirror.verify_suggestion(&packet, assets),
        Incoming::SuggestionRevision { previous, revision, assets } => {
            mirror.verify_suggestion_revision(&previous, &revision, assets)
        }
        Incoming::CompareVersion { packet } => mirror.compare_version(&packet),
        Incoming::Review { source, frame } => mirror.admit_review(&source, &frame),
        Incoming::VersionPublication { packet, author, assets } => {
            mirror.verify_version(&packet, &author, assets)
        }
        Incoming::Discussion { packet } => mirror.read_discussion(&packet),
        Incoming::Seed { .. }
        | Incoming::ReplayRecord { .. }
        | Incoming::RecoveredDiscussion { .. }
        | Incoming::Version => Ok(()),
    }
}

/// Aggregate outcomes of one room's mirror. No request data is retained.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditWorkerStats {
    /// Decodes the mirror survived; the relay then ran them itself.
    pub rehearsed: u64,
    /// Mirror seeds from the room's current state (first use and after the room moved on).
    pub seeded: u64,
    /// Workers killed at the per-request deadline.
    pub timed_out: u64,
    /// Workers that failed to start, crashed or replied unreadably.
    pub failed: u64,
}

impl EditWorkerStats {
    pub(super) fn add(&mut self, other: Self) {
        self.rehearsed = self.rehearsed.saturating_add(other.rehearsed);
        self.seeded = self.seeded.saturating_add(other.seeded);
        self.timed_out = self.timed_out.saturating_add(other.timed_out);
        self.failed = self.failed.saturating_add(other.failed);
    }
}

enum Failure {
    TimedOut,
    Failed,
}

struct Mirror {
    child: Arc<Mutex<Child>>,
    stdin: ChildStdin,
    stdout: ChildStdout,
    /// The room causal version this mirror is known to hold.
    synced: Option<String>,
}

impl Mirror {
    fn spawn(executable: &Path) -> io::Result<Self> {
        let mut child = crate::fork_barrier::spawn(
            Command::new(executable)
                .arg("room-mirror-v1")
                .env_clear()
                .envs(super::supervised_worker::forwarded_environment())
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null()),
        )?;
        let (Some(stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
            let _ = child.kill();
            let _ = child.wait();
            return Err(io::Error::other("mirror pipes"));
        };
        Ok(Self { child: Arc::new(Mutex::new(child)), stdin, stdout, synced: None })
    }

    fn send(&mut self, body: &[u8], attachment: Option<&[u8]>) -> io::Result<Vec<u8>> {
        write_frame(&mut self.stdin, body, MAX_REQUEST_BYTES)?;
        if let Some(attachment) = attachment {
            write_frame(&mut self.stdin, attachment, MAX_ARCHIVE_FRAME_BYTES)?;
        }
        read_frame(&mut self.stdout, MAX_REPLY_BYTES)?
            .ok_or_else(|| io::Error::other("mirror closed its reply channel"))
    }

    /// One request under `deadline`. A watchdog kills the worker at the deadline, which also
    /// unblocks a pipe read or write that is waiting on it.
    fn exchange(
        &mut self,
        request: &Outgoing<'_>,
        deadline: Duration,
    ) -> std::result::Result<Reply, Failure> {
        self.exchange_with(request, None, deadline)
    }

    /// [`Self::exchange`] with an optional raw frame after the request.
    fn exchange_with(
        &mut self,
        request: &Outgoing<'_>,
        attachment: Option<&[u8]>,
        deadline: Duration,
    ) -> std::result::Result<Reply, Failure> {
        let body = serde_json::to_vec(request).map_err(|_| Failure::Failed)?;
        let (finished, done) = mpsc::channel::<()>();
        let child = self.child.clone();
        let watchdog = std::thread::Builder::new()
            .name("room-mirror-deadline".into())
            .spawn(move || {
                if let Err(mpsc::RecvTimeoutError::Timeout) = done.recv_timeout(deadline) {
                    let _ = child.lock().unwrap_or_else(PoisonError::into_inner).kill();
                    return true;
                }
                false
            })
            .map_err(|_| Failure::Failed)?;
        let reply = self.send(&body, attachment);
        let _ = finished.send(());
        if watchdog.join().unwrap_or(true) {
            return Err(Failure::TimedOut);
        }
        serde_json::from_slice(&reply.map_err(|_| Failure::Failed)?).map_err(|_| Failure::Failed)
    }
}

impl Drop for Mirror {
    fn drop(&mut self) {
        let mut child = self.child.lock().unwrap_or_else(PoisonError::into_inner);
        let _ = child.kill();
        let _ = child.wait();
    }
}

#[cfg(all(test, unix))]
mod tests;

/// Charges one mirror crash, heap-cap kill or deadline kill to the principal whose request
/// the mirror was rehearsing (the document server's tenant `workerFailures` bucket). Only the
/// exchange carrying that request is charged: starting and seeding a mirror are not.
pub(super) type FailureCharge = Arc<dyn Fn(&str) + Send + Sync>;

/// One room's mirror worker and its counters.
pub(super) struct EditIsolation {
    executable: PathBuf,
    deadline: Duration,
    mirror: Mutex<Option<Mirror>>,
    stats: Mutex<EditWorkerStats>,
    charge: Option<FailureCharge>,
}

impl EditIsolation {
    pub(super) fn new(executable: PathBuf, deadline: Duration) -> Result<Self> {
        if !executable.is_absolute() {
            return Err(Error::Contract("absolute mirror worker executable required"));
        }
        Ok(Self {
            executable,
            deadline,
            mirror: Mutex::new(None),
            stats: Mutex::new(EditWorkerStats::default()),
            charge: None,
        })
    }

    /// Charge each rehearsal's crash or timeout to its principal through `charge`. Load replays
    /// (no principal) and workers that cannot start (the host's fault) are only counted. A
    /// worker cannot start when it fails to spawn, or crashes or misses the deadline while it is
    /// seeded with the room's already admitted replica, before it sees the principal's request.
    pub(super) fn with_failure_charge(mut self, charge: FailureCharge) -> Self {
        self.charge = Some(charge);
        self
    }

    pub(super) fn stats(&self) -> EditWorkerStats {
        *self.stats.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn count(&self, delta: EditWorkerStats) {
        self.stats.lock().unwrap_or_else(PoisonError::into_inner).add(delta);
    }

    fn count_failure(&self, failure: &Failure) {
        self.count(match failure {
            Failure::TimedOut => EditWorkerStats { timed_out: 1, ..EditWorkerStats::default() },
            Failure::Failed => EditWorkerStats { failed: 1, ..EditWorkerStats::default() },
        });
    }

    /// Count a mirror that crashed, was killed at its heap cap or missed the deadline while
    /// rehearsing `principal`'s own request, and charge it.
    fn rehearsal_failed(&self, failure: &Failure, principal: &str) {
        self.count_failure(failure);
        if let Some(charge) = &self.charge {
            charge(principal);
        }
    }

    fn spawn(&self) -> Result<Mirror> {
        Mirror::spawn(&self.executable).map_err(|error| {
            self.count(EditWorkerStats { failed: 1, ..EditWorkerStats::default() });
            Error::Io(error)
        })
    }

    /// Open a room log, replaying all of its durable records in a fresh mirror first. The mirror
    /// is kept for the room when it ends in step with the relay's own replay.
    pub(super) fn open(&self, path: &Path) -> Result<(Room, Recovery)> {
        let mut slot = self.mirror.lock().unwrap_or_else(PoisonError::into_inner);
        *slot = None;
        let (room, recovery) = Room::open_inspected(path, |records| {
            let mut mirror = self.spawn()?;
            self.replay(&mut mirror, records)?;
            *slot = Some(mirror);
            Ok(())
        })?;
        if let Some(mirror) = slot.as_mut() {
            let current = room.mirror_version();
            match mirror.exchange(&Outgoing::Version, self.deadline) {
                Ok(reply) => mirror.synced = reply.version.filter(|version| *version == current),
                Err(failure) => {
                    self.count_failure(&failure);
                    *slot = None;
                }
            }
        }
        Ok((room, recovery))
    }

    fn replay(&self, mirror: &mut Mirror, records: &[Record]) -> Result<()> {
        let refused = |failure: Failure| {
            self.count_failure(&failure);
            Error::Contract("isolated journal replay refused")
        };
        // One request per record, each under the deadline.
        for record in records {
            mirror.exchange(&Outgoing::ReplayRecord { record }, self.deadline).map_err(refused)?;
            self.count(EditWorkerStats { rehearsed: 1, ..EditWorkerStats::default() });
        }
        Ok(())
    }

    /// Rehearse one writer group from an already validated lease, then run `admit`.
    pub(super) fn admit<T>(
        &self,
        room: &mut Room,
        principal: &str,
        writer: &str,
        frame: &str,
        admit: impl FnOnce(&mut Room) -> T,
    ) -> Result<T> {
        self.guarded(room, principal, &Outgoing::Admit { writer, frame }, admit)
    }

    /// Rehearse one version restore, then run `restore`.
    pub(super) fn restore<T>(
        &self,
        room: &mut Room,
        principal: &str,
        packet: &str,
        prefix: &str,
        restore: impl FnOnce(&mut Room) -> T,
    ) -> Result<T> {
        self.guarded(room, principal, &Outgoing::RestoreVersion { packet, prefix }, restore)
    }

    /// Rehearse one presence frame and its optional whiteboard sidecar, then run `publish`.
    pub(super) fn presence<T>(
        &self,
        room: &mut Room,
        principal: &str,
        frame: &str,
        whiteboard: Option<&str>,
        document: bool,
        publish: impl FnOnce(&mut Room) -> T,
    ) -> Result<T> {
        self.guarded(room, principal, &Outgoing::Presence { frame, whiteboard, document }, publish)
    }

    /// Rehearse one suggestion packet's read and source proof, then run `publish`. `assets`
    /// selects the proof that also lists raster references, as the relay's own does.
    pub(super) fn suggestion<T>(
        &self,
        room: &mut Room,
        principal: &str,
        packet: &str,
        assets: bool,
        publish: impl FnOnce(&mut Room) -> T,
    ) -> Result<T> {
        self.guarded(room, principal, &Outgoing::Suggestion { packet, assets }, publish)
    }

    /// Rehearse one suggestion revision against its stored predecessor, then run `publish`.
    pub(super) fn suggestion_revision<T>(
        &self,
        room: &mut Room,
        principal: &str,
        previous: &str,
        revision: &str,
        assets: bool,
        publish: impl FnOnce(&mut Room) -> T,
    ) -> Result<T> {
        self.guarded(
            room,
            principal,
            &Outgoing::SuggestionRevision { previous, revision, assets },
            publish,
        )
    }

    /// Rehearse one stored version's comparison with the current content, then run `preview`.
    pub(super) fn compare_version<T>(
        &self,
        room: &mut Room,
        principal: &str,
        packet: &str,
        preview: impl FnOnce(&mut Room) -> T,
    ) -> Result<T> {
        self.guarded(room, principal, &Outgoing::CompareVersion { packet }, preview)
    }

    /// Rehearse one `reviewSubmit` comment frame from an already validated review lease, then
    /// run `admit`.
    pub(super) fn review<T>(
        &self,
        room: &mut Room,
        principal: &str,
        source: &ReviewSource,
        frame: &str,
        admit: impl FnOnce(&mut Room) -> T,
    ) -> Result<T> {
        self.guarded(room, principal, &Outgoing::Review { source, frame }, admit)
    }

    /// Rehearse one HTTP version packet's read and source proof for `author`, then run
    /// `publish`. `assets` selects the proof that also lists raster references.
    pub(super) fn version_publication<T>(
        &self,
        room: &mut Room,
        packet: &str,
        author: &str,
        assets: bool,
        publish: impl FnOnce(&mut Room) -> T,
    ) -> Result<T> {
        // The author is the requesting principal.
        self.guarded(
            room,
            author,
            &Outgoing::VersionPublication { packet, author, assets },
            publish,
        )
    }

    /// Rehearse one recovered-discussion packet's read and thread-birth lookup, then run `next`.
    pub(super) fn discussion<T>(
        &self,
        room: &mut Room,
        principal: &str,
        packet: &str,
        next: impl FnOnce(&mut Room) -> T,
    ) -> Result<T> {
        self.guarded(room, principal, &Outgoing::Discussion { packet }, next)
    }

    /// Rehearse one recovered-discussion publication's archive comparison on `archive`, the
    /// retained original's exact bytes, with the owner's registrations `inventory`, then run
    /// `next`. An original over [`MAX_MIRRORED_ARCHIVE_BYTES`] is refused before any mirror work.
    #[allow(clippy::too_many_arguments)]
    pub(super) fn recovered_discussion<T>(
        &self,
        room: &mut Room,
        principal: &str,
        packet: &str,
        pin: &Pin,
        inventory: &Inventory,
        archive: &[u8],
        next: impl FnOnce(&mut Room) -> T,
    ) -> Result<T> {
        if archive.len() as u64 > MAX_MIRRORED_ARCHIVE_BYTES {
            return Err(Error::Contract(
                "recovered discussion original exceeds the isolated rehearsal budget",
            ));
        }
        self.guarded_with(
            room,
            principal,
            &Outgoing::RecoveredDiscussion { packet, pin, inventory },
            Some(archive),
            next,
        )
    }

    fn guarded<T>(
        &self,
        room: &mut Room,
        principal: &str,
        request: &Outgoing<'_>,
        operation: impl FnOnce(&mut Room) -> T,
    ) -> Result<T> {
        self.guarded_with(room, principal, request, None, operation)
    }

    fn guarded_with<T>(
        &self,
        room: &mut Room,
        principal: &str,
        request: &Outgoing<'_>,
        attachment: Option<&[u8]>,
        operation: impl FnOnce(&mut Room) -> T,
    ) -> Result<T> {
        let mut slot = self.mirror.lock().unwrap_or_else(PoisonError::into_inner);
        let rehearsed =
            self.in_step(&mut slot, room)?.exchange_with(request, attachment, self.deadline);
        let reported = match rehearsed {
            Ok(reply) => reply.version,
            Err(failure) => {
                self.rehearsal_failed(&failure, principal);
                *slot = None;
                return Err(Error::Contract("isolated native decode refused"));
            }
        };
        self.count(EditWorkerStats { rehearsed: 1, ..EditWorkerStats::default() });
        let result = operation(room);
        if let Some(mirror) = slot.as_mut() {
            mirror.synced = reported.filter(|version| *version == room.mirror_version());
        }
        Ok(result)
    }

    /// A live mirror holding exactly `room`'s replica, reseeded from it when needed.
    ///
    /// Failures here are counted, never charged. The seed replays room state the relay already
    /// admitted, not the caller's request, so a fresh worker that crashes or misses the deadline
    /// on it failed to start (the host's or engine's fault), and a reused out-of-step mirror that
    /// fails on it fails on state every principal shares.
    fn in_step<'a>(&self, slot: &'a mut Option<Mirror>, room: &Room) -> Result<&'a mut Mirror> {
        let current = room.mirror_version();
        if slot.as_ref().is_some_and(|mirror| mirror.synced.as_deref() == Some(current.as_str())) {
            return slot.as_mut().ok_or(Error::NeedsRecovery);
        }
        let mut mirror = match slot.take() {
            Some(mirror) => mirror,
            None => self.spawn()?,
        };
        let seed = room.mirror_seed()?;
        match mirror.exchange(&Outgoing::Seed { seed: &seed }, self.deadline) {
            Ok(Reply { version: Some(version) }) if version == current => {
                self.count(EditWorkerStats { seeded: 1, ..EditWorkerStats::default() });
                mirror.synced = Some(version);
            }
            Ok(_) => {
                self.count(EditWorkerStats { failed: 1, ..EditWorkerStats::default() });
                return Err(Error::NeedsRecovery);
            }
            Err(failure) => {
                self.count_failure(&failure);
                return Err(Error::NeedsRecovery);
            }
        }
        Ok(slot.insert(mirror))
    }
}

/// Opt-in edit isolation for a single served room (the `serve` command's `--isolated-edits`):
/// the room's persistent confined mirror, as the document server's `isolation.edits` keeps one
/// per room. Pass it to [`super::router_with_isolated_edits`] or
/// [`super::router_with_asset_retention_and_isolated_edits`].
pub struct IsolatedEdits {
    mirror: Arc<EditIsolation>,
    binding: String,
}

impl IsolatedEdits {
    /// Open the room log at `path` after a fresh mirror worker, `executable` in its
    /// `room-mirror-v1` mode, replays all of its durable records, each within `deadline`.
    /// # Errors
    /// A worker path that is not absolute; a mirror that cannot start, exits or misses the
    /// deadline during the replay (nothing is replayed, trimmed or written then); and every
    /// error of an ordinary room open.
    pub fn open(
        path: &Path,
        executable: PathBuf,
        deadline: Duration,
    ) -> Result<(Room, Recovery, Self)> {
        let mirror = Arc::new(EditIsolation::new(executable, deadline)?);
        let (room, recovery) = mirror.open(path)?;
        let binding = room.asset_binding().to_owned();
        Ok((room, recovery, Self { mirror, binding }))
    }

    /// The mirror's aggregate outcomes so far.
    #[must_use]
    pub fn stats(&self) -> EditWorkerStats {
        self.mirror.stats()
    }

    /// The shared mirror, for [`super::RelayMetrics::with_edits`].
    pub(super) fn mirror(&self) -> Arc<EditIsolation> {
        self.mirror.clone()
    }

    /// Route `host`'s rehearsals through this mirror. Refuses another room's host.
    pub(super) fn attach(&self, host: &mut super::Host) -> Result<()> {
        if host.room.lock().map_err(|_| Error::NeedsRecovery)?.asset_binding() != self.binding {
            return Err(Error::Contract("isolated edits belong to another room"));
        }
        host.edits = Some(self.mirror.clone());
        Ok(())
    }
}
