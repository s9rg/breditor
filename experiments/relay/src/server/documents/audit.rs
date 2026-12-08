//! Append-only audit log of server-authored mutations (version restore, injection and agent
//! proposals): one JSON line per record in `ROOMS_DIR/version-audit.jsonl` (0600, the file name
//! predates the other events), written and `sync_data`'d before the call returns.
//!
//! An authorized mutation writes `started` before it can change the room and a terminal record
//! after. A `started` record without a later terminal record for the same actor, room and event
//! means the process stopped (or the transaction panicked) mid-mutation: read the room to learn
//! whether it applied.
//!
//! The log never reads a clock: every record takes `at` (Unix milliseconds) from the caller, which
//! takes it from the server's injected clock. Records are only ever appended; complete lines are
//! never rewritten or compacted. A crash can leave a torn (unacknowledged) final line: readers skip
//! it and the next open cuts it back to the last complete line.
use crate::{Error, Result};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
};

/// File name of the audit log inside the rooms directory.
pub(super) const FILE: &str = "version-audit.jsonl";
/// The audit record format identifier.
pub(super) const FORMAT: &str = "breditor/relay-version-audit";
/// Caller-influenced values (version ID, revisions) longer than this, or containing anything but
/// printable ASCII, are recorded as `digest-sha256:<hex>` of their bytes, so every record stays
/// small and needs no JSON escaping beyond quotes and backslashes.
const MAX_VERBATIM_BYTES: usize = 128;
/// Upper bound of one encoded line. Fields are bounded far below this (actor ≤ 128 bytes from the
/// authenticated account, room ≤ 64, three ≤ 128-byte values, fixed strings), so `append` refusing
/// a longer line is a defensive invariant, never an expected outcome.
const MAX_RECORD_BYTES: usize = 8 * 1024;
/// Chunk size for scanning backwards to the last complete line when sealing a torn tail.
const SEAL_CHUNK: u64 = 64 * 1024;

fn bounded(value: &str) -> String {
    use sha2::Digest as _;
    if value.len() <= MAX_VERBATIM_BYTES && value.bytes().all(|b| (0x20..0x7f).contains(&b)) {
        return value.into();
    }
    let digest = sha2::Sha256::digest(value.as_bytes());
    let mut text = String::from("digest-sha256:");
    for byte in digest {
        text.push(char::from(b"0123456789abcdef"[usize::from(byte >> 4)]));
        text.push(char::from(b"0123456789abcdef"[usize::from(byte & 15)]));
    }
    text
}

/// One audit record. `outcome` is `started` (an authorized restore is about to mutate the room),
/// or a terminal `restored`, `unchanged`, `denied`, `stale`, `not_found`, `rejected`, `failed`
/// (nothing was applied) or `uncertain` (the transaction failed after the restore began).
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Record {
    pub format: String,
    pub format_version: u32,
    pub at: u64,
    pub event: String,
    pub actor: String,
    pub room: String,
    pub version: Option<String>,
    pub from_revision: Option<String>,
    pub to_revision: Option<String>,
    pub outcome: String,
    pub code: Option<String>,
    /// The proposal a `suggestion.propose` record published (absent for other events).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub suggestion: Option<String>,
}
impl Record {
    /// A server write other than version restore: `document.inject` or `suggestion.propose`.
    pub(super) fn write(event: &str, at: u64, actor: &str, room: &str) -> Self {
        Self {
            format: FORMAT.into(),
            format_version: 1,
            at,
            event: event.into(),
            actor: actor.into(),
            room: room.into(),
            version: None,
            from_revision: None,
            to_revision: None,
            outcome: String::new(),
            code: None,
            suggestion: None,
        }
    }
    pub(super) fn suggestion(mut self, id: &str) -> Self {
        self.suggestion = Some(bounded(id));
        self
    }
    pub(super) fn restore(at: u64, actor: &str, room: &str, version: &str) -> Self {
        Self {
            format: FORMAT.into(),
            format_version: 1,
            at,
            event: "version.restore".into(),
            actor: actor.into(),
            room: room.into(),
            version: Some(bounded(version)),
            from_revision: None,
            to_revision: None,
            outcome: String::new(),
            code: None,
            suggestion: None,
        }
    }
    pub(super) fn base_revision(mut self, revision: &str) -> Self {
        self.from_revision = Some(bounded(revision));
        self
    }
    /// Drop the caller-supplied base revision (for refused callers).
    pub(super) fn without_base(mut self) -> Self {
        self.from_revision = None;
        self
    }
    pub(super) fn result_revision(mut self, revision: &str) -> Self {
        self.to_revision = Some(bounded(revision));
        self
    }
    pub(super) fn outcome(mut self, outcome: &str, code: Option<&str>) -> Self {
        outcome.clone_into(&mut self.outcome);
        self.code = code.map(Into::into);
        self
    }
}

/// Serialized appender. Each record is one `write_all` of a complete line, then `sync_data`.
pub(super) struct AuditLog {
    path: PathBuf,
    file: Mutex<Option<fs::File>>,
}
impl AuditLog {
    pub(super) fn new(directory: &Path) -> Self {
        Self { path: directory.join(FILE), file: Mutex::new(None) }
    }
    fn open(path: &Path) -> Result<fs::File> {
        let mut options = fs::OpenOptions::new();
        options.read(true).append(true).create(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let mut file = options.open(path)?;
        Self::seal(&mut file)?;
        if let Some(parent) = path.parent() {
            fs::File::open(parent)?.sync_all()?;
        }
        Ok(file)
    }
    /// Drop an unterminated final line left by a crash mid-append. That line was never
    /// acknowledged (its `sync_data` never returned), so removing it loses no audited outcome and
    /// keeps the next record from being glued onto it. Complete lines are never touched.
    /// Scans backwards in bounded chunks to the last newline, however long the torn tail is, so a
    /// damaged tail never blocks the log permanently.
    fn seal(file: &mut fs::File) -> Result<()> {
        use std::io::{Read, Seek, SeekFrom};
        let length = file.metadata()?.len();
        let mut end = length;
        let mut keep = 0;
        while end > 0 {
            let start = end.saturating_sub(SEAL_CHUNK);
            file.seek(SeekFrom::Start(start))?;
            let mut chunk = Vec::new();
            Read::by_ref(file).take(end - start).read_to_end(&mut chunk)?;
            if end == length && chunk.last() == Some(&b'\n') {
                return Ok(());
            }
            if let Some(at) = chunk.iter().rposition(|b| *b == b'\n') {
                keep = start + at as u64 + 1;
                break;
            }
            end = start;
        }
        if keep == length {
            return Ok(());
        }
        file.set_len(keep)?;
        file.sync_all()?;
        Ok(())
    }
    /// Append one record durably. A failed write drops the handle, so the next append reopens
    /// (and seals any partial line the failed write left).
    /// # Errors
    /// Storage failures; the caller decides whether the guarded action may proceed.
    pub(super) fn append(&self, record: &Record) -> Result<()> {
        let mut line = serde_json::to_vec(record)?;
        line.push(b'\n');
        if line.len() > MAX_RECORD_BYTES {
            return Err(Error::Contract("version audit record budget"));
        }
        let mut file = self.file.lock().map_err(|_| Error::NeedsRecovery)?;
        if file.is_none() {
            *file = Some(Self::open(&self.path)?);
        }
        let handle = file.as_mut().ok_or(Error::NeedsRecovery)?;
        let written = handle.write_all(&line).and_then(|()| handle.sync_data());
        if let Err(error) = written {
            *file = None;
            return Err(error.into());
        }
        Ok(())
    }
    /// Move the current log to `destination` (same file system, must not exist) under the append
    /// lock, so no record is lost or split between files; the next append starts a new log.
    /// `Ok(false)` when there is no log yet.
    /// # Errors
    /// An existing destination, a cross-device destination, or storage failures; the log then
    /// stays in place and appends continue into it.
    pub(super) fn rotate(&self, destination: &Path) -> Result<bool> {
        let mut file = self.file.lock().map_err(|_| Error::NeedsRecovery)?;
        if !self.path.try_exists()? {
            return Ok(false);
        }
        // A hard link never replaces an existing file; the original name is removed only after
        // the archive name durably exists.
        fs::hard_link(&self.path, destination)?;
        *file = None;
        fs::remove_file(&self.path)?;
        for directory in [destination.parent(), self.path.parent()].into_iter().flatten() {
            let directory =
                if directory.as_os_str().is_empty() { Path::new(".") } else { directory };
            fs::File::open(directory)?.sync_all()?;
        }
        Ok(true)
    }
}

/// A revoked identity records at most one `denied`/`revoked` record per this window.
const REVOKED_WINDOW_MS: u64 = 60_000;
/// At most this many revoked actors are tracked at once.
const MAX_REVOKED_ACTORS: usize = 1024;

/// Bounds the records a verified but revoked holder can append: one per actor per minute. Its
/// further attempts in that minute are refused exactly the same way but not recorded again. While
/// more than [`MAX_REVOKED_ACTORS`] distinct revoked actors are within their window, attempts by
/// actors not yet tracked are not recorded either, so neither the log nor this table grows without
/// bound under a flood of revoked credentials.
#[derive(Default)]
pub(super) struct RevokedDenials {
    last: Mutex<std::collections::BTreeMap<String, u64>>,
}
impl RevokedDenials {
    /// Whether a revoked attempt by `actor` at `at` should be recorded (and, if so, remember it).
    pub(super) fn admit(&self, actor: &str, at: u64) -> bool {
        // A poisoned table is still a valid map of timestamps.
        let mut last = self.last.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let fresh = |recorded: u64| at.saturating_sub(recorded) >= REVOKED_WINDOW_MS;
        if last.get(actor).is_some_and(|recorded| !fresh(*recorded)) {
            return false;
        }
        if !last.contains_key(actor) && last.len() >= MAX_REVOKED_ACTORS {
            last.retain(|_, recorded| !fresh(*recorded));
            if last.len() >= MAX_REVOKED_ACTORS {
                return false;
            }
        }
        last.insert(actor.to_owned(), at);
        true
    }
}

/// Parse an audit log's complete lines, skipping an unterminated (torn) final line.
/// # Errors
/// A complete line that does not parse is corruption, not a torn tail.
#[cfg(test)]
pub(super) fn read(bytes: &[u8]) -> Result<Vec<Record>> {
    let complete = bytes.iter().rposition(|b| *b == b'\n').map_or(&[][..], |at| &bytes[..at]);
    if complete.is_empty() {
        return Ok(Vec::new());
    }
    complete
        .split(|b| *b == b'\n')
        .map(|line| {
            serde_json::from_slice(line).map_err(|_| Error::Contract("version audit log damaged"))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn appends_are_ordered_lines_and_a_torn_tail_is_skipped() -> Result<()> {
        let directory = std::env::temp_dir().join(format!(
            "breditor-version-audit-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0, |d| d.as_nanos())
        ));
        fs::create_dir(&directory)?;
        let log = AuditLog::new(&directory);
        let first = Record::restore(7, "alice", "notes", "sha256:00")
            .base_revision("r1")
            .outcome("started", None);
        let second = first.clone().result_revision("r2").outcome("restored", None);
        log.append(&first)?;
        log.append(&second)?;
        let path = directory.join(FILE);
        #[cfg(unix)]
        assert_eq!(
            std::os::unix::fs::PermissionsExt::mode(&fs::metadata(&path)?.permissions()) & 0o777,
            0o600
        );
        let mut bytes = fs::read(&path)?;
        assert_eq!(read(&bytes)?, vec![first.clone(), second.clone()]);
        // A crash mid-append leaves an unterminated final line; readers ignore it.
        bytes.extend_from_slice(b"{\"format\":\"breditor/relay-ver");
        assert_eq!(read(&bytes)?, vec![first.clone(), second.clone()]);
        fs::write(&path, &bytes)?;
        // A new process seals the torn tail, then appends after every complete record.
        AuditLog::new(&directory).append(&second)?;
        assert_eq!(read(&fs::read(&path)?)?, vec![first, second.clone(), second.clone()]);
        let mut damaged = b"garbage\n".to_vec();
        damaged.extend_from_slice(&fs::read(&path)?);
        assert!(read(&damaged).is_err());
        // A torn tail longer than one scan chunk is still cut back to the last complete line.
        let complete = fs::read(&path)?;
        let mut torn = complete.clone();
        torn.extend(std::iter::repeat_n(b'x', 3 * 64 * 1024 + 5));
        fs::write(&path, &torn)?;
        AuditLog::new(&directory).append(&second)?;
        let mut expected = complete;
        expected.extend_from_slice(&serde_json::to_vec(&second)?);
        expected.push(b'\n');
        assert_eq!(fs::read(&path)?, expected);
        // A file holding only a torn line is emptied, then appended to.
        fs::write(&path, b"{\"torn")?;
        AuditLog::new(&directory).append(&second)?;
        assert_eq!(read(&fs::read(&path)?)?, vec![second]);
        let _ = fs::remove_dir_all(&directory);
        Ok(())
    }
    #[test]
    fn revoked_denials_are_recorded_once_per_actor_per_window() {
        let denials = RevokedDenials::default();
        assert!(denials.admit("bob", 1_000));
        assert!(!denials.admit("bob", 1_000));
        assert!(!denials.admit("bob", 60_999));
        assert!(denials.admit("carol", 2_000));
        assert!(denials.admit("bob", 61_000));
        // The table is bounded: once full of actors inside their window, new actors are not
        // recorded; expired entries are pruned to make room.
        let denials = RevokedDenials::default();
        for n in 0..MAX_REVOKED_ACTORS {
            assert!(denials.admit(&format!("a{n}"), 0));
        }
        assert!(!denials.admit("late", 59_999));
        assert!(denials.admit("late", 60_000));
        assert_eq!(denials.last.lock().map_or(0, |last| last.len()), 1);
    }
    #[test]
    fn rotation_moves_complete_logs_and_never_overwrites() -> Result<()> {
        let directory = std::env::temp_dir().join(format!(
            "breditor-version-audit-rotate-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0, |d| d.as_nanos())
        ));
        fs::create_dir(&directory)?;
        let log = AuditLog::new(&directory);
        let archive = directory.join("version-audit.1.jsonl");
        assert!(!log.rotate(&archive)?, "nothing to rotate yet");
        let first = Record::restore(1, "alice", "notes", "v").outcome("denied", None);
        let second = Record::restore(2, "bob", "notes", "v").outcome("denied", None);
        log.append(&first)?;
        assert!(log.rotate(&archive)?);
        log.append(&second)?;
        assert_eq!(read(&fs::read(&archive)?)?, vec![first]);
        assert_eq!(read(&fs::read(directory.join(FILE))?)?, vec![second.clone()]);
        // An existing archive is never replaced; the live log stays and keeps appending.
        assert!(log.rotate(&archive).is_err());
        log.append(&second)?;
        assert_eq!(read(&fs::read(directory.join(FILE))?)?.len(), 2);
        let _ = fs::remove_dir_all(&directory);
        Ok(())
    }
    #[test]
    fn caller_influenced_values_are_bounded() {
        let short = Record::restore(1, "alice", "notes", "sha256:ab").base_revision("rev-1");
        assert_eq!(short.version.as_deref(), Some("sha256:ab"));
        assert_eq!(short.from_revision.as_deref(), Some("rev-1"));
        let long = "r".repeat(129);
        let hashed = Record::restore(1, "alice", "notes", "x").base_revision(&long);
        let digest = hashed.from_revision.clone().unwrap_or_default();
        assert!(digest.starts_with("digest-sha256:") && digest.len() == 14 + 64, "{digest}");
        assert_eq!(bounded(&long), digest);
        assert_ne!(bounded("é"), "é");
        assert!(bounded("a\nb").starts_with("digest-sha256:"));
        assert_eq!(hashed.without_base().from_revision, None);
    }
}
