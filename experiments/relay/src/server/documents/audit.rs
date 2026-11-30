//! Append-only version-restore audit log: one JSON line per record in
//! `ROOMS_DIR/version-audit.jsonl` (0600), written and `sync_data`'d before the call returns.
//!
//! The log never reads a clock: every record takes `at` (Unix milliseconds) from the caller, which
//! takes it from the server's injected clock. The file is only ever opened for appending; nothing
//! here truncates, rewrites or compacts it. A crash can leave a torn final line, which readers skip.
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
/// A revision longer than this is recorded as `null` so every record stays bounded.
const MAX_REVISION_BYTES: usize = 64 * 1024;
/// Upper bound of one encoded record (two bounded revisions plus small bounded fields).
const MAX_RECORD_BYTES: u64 = 256 * 1024;

/// One audit record. `outcome` is `started` (an authorized restore is about to mutate the room),
/// or a terminal `restored`, `unchanged`, `denied`, `stale`, `not_found`, `rejected` or `failed`.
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
}
impl Record {
    pub(super) fn restore(at: u64, actor: &str, room: &str, version: &str) -> Self {
        Self {
            format: FORMAT.into(),
            format_version: 1,
            at,
            event: "version.restore".into(),
            actor: actor.into(),
            room: room.into(),
            version: Some(version.into()),
            from_revision: None,
            to_revision: None,
            outcome: String::new(),
            code: None,
        }
    }
    pub(super) fn base_revision(mut self, revision: &str) -> Self {
        self.from_revision = (revision.len() <= MAX_REVISION_BYTES).then(|| revision.into());
        self
    }
    pub(super) fn result_revision(mut self, revision: &str) -> Self {
        self.to_revision = (revision.len() <= MAX_REVISION_BYTES).then(|| revision.into());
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
    fn seal(file: &mut fs::File) -> Result<()> {
        use std::io::{Read, Seek, SeekFrom};
        let length = file.metadata()?.len();
        if length == 0 {
            return Ok(());
        }
        let window = length.min(MAX_RECORD_BYTES);
        file.seek(SeekFrom::Start(length - window))?;
        let mut tail = Vec::new();
        file.take(window).read_to_end(&mut tail)?;
        if tail.last() == Some(&b'\n') {
            return Ok(());
        }
        let keep = match tail.iter().rposition(|b| *b == b'\n') {
            Some(at) => length - window + at as u64 + 1,
            None if window == length => 0,
            None => return Err(Error::Contract("version audit log damaged")),
        };
        file.set_len(keep)?;
        file.sync_all()?;
        Ok(())
    }
    /// Append one record durably. A failed write drops the handle, so the next append reopens.
    /// # Errors
    /// Storage failures; the caller decides whether the guarded action may proceed.
    pub(super) fn append(&self, record: &Record) -> Result<()> {
        let mut line = serde_json::to_vec(record)?;
        line.push(b'\n');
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
        assert_eq!(read(&fs::read(&path)?)?, vec![first, second.clone(), second]);
        let mut damaged = b"garbage\n".to_vec();
        damaged.extend_from_slice(&fs::read(&path)?);
        assert!(read(&damaged).is_err());
        let _ = fs::remove_dir_all(&directory);
        Ok(())
    }
}
