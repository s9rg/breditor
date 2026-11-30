//! Size- and count-bounded operational event log. Diagnostic only: never a durability journal.
//!
//! Events are single JSON lines in `PATH`. When the next line would push `PATH` past
//! `max_bytes`, the oldest retained file is removed and `PATH.(n)` renames to `PATH.(n+1)`,
//! oldest first, then `PATH` to `PATH.1`; a new `PATH` is created and the directory synced.
//! Each rename is atomic, so a crash at any step leaves every line in exactly one file and at
//! most `max_files` files. Every appended line is synced before `append` returns. Only `PATH`
//! and `PATH.1` .. `PATH.(max_files - 1)` are ever touched; other names, including higher
//! numbered siblings left by a larger earlier configuration, are removed on open.
use crate::{Error, Result};
use std::{
    fs::{self, File, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
};

/// Smallest accepted per-file size.
pub const MIN_EVENT_LOG_FILE_BYTES: u64 = 4 * 1024;
/// Largest accepted per-file size.
pub const MAX_EVENT_LOG_FILE_BYTES: u64 = 1024 * 1024 * 1024;
/// Largest accepted file count, including the active file.
pub const MAX_EVENT_LOG_FILES: usize = 64;

/// One owner of a rotating JSON-lines file. The caller serializes appends.
pub struct RotatingEventLog {
    path: PathBuf,
    directory: PathBuf,
    max_bytes: u64,
    max_files: usize,
    file: File,
    bytes: u64,
}

fn open_active(path: &Path) -> Result<File> {
    let mut options = OpenOptions::new();
    options.append(true).create(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    Ok(options.open(path)?)
}

fn regular_or_absent(path: &Path) -> Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_file() => Ok(true),
        Ok(_) => Err(Error::Contract("event log entry must be a regular file")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.into()),
    }
}

fn sync_directory(directory: &Path) -> Result<()> {
    File::open(directory)?.sync_all()?;
    Ok(())
}

impl RotatingEventLog {
    /// Open or create `path` in an existing directory and drop siblings beyond `max_files`.
    /// # Errors
    /// Rejects out-of-range bounds, a missing parent, non-regular entries and I/O failures.
    pub fn open(path: &Path, max_bytes: u64, max_files: usize) -> Result<Self> {
        if !(MIN_EVENT_LOG_FILE_BYTES..=MAX_EVENT_LOG_FILE_BYTES).contains(&max_bytes) {
            return Err(Error::Contract("event log file byte bound"));
        }
        if !(1..=MAX_EVENT_LOG_FILES).contains(&max_files) {
            return Err(Error::Contract("event log file count bound"));
        }
        let name = path.file_name().ok_or(Error::Contract("event log file name"))?;
        let parent = path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
        if !fs::symlink_metadata(parent)?.is_dir() {
            return Err(Error::Contract("event log directory"));
        }
        let directory = parent.canonicalize()?;
        let path = directory.join(name);
        regular_or_absent(&path)?;
        let mut log =
            Self { file: open_active(&path)?, path, directory, max_bytes, max_files, bytes: 0 };
        log.bytes = log.file.metadata()?.len();
        log.trim_siblings()?;
        sync_directory(&log.directory)?;
        Ok(log)
    }

    fn sibling(&self, index: usize) -> PathBuf {
        let mut name = self.path.file_name().unwrap_or_default().to_os_string();
        name.push(format!(".{index}"));
        self.directory.join(name)
    }

    /// Remove numbered siblings a larger earlier `max_files` left behind. Stops at the first gap
    /// beyond the retained range so unrelated files are never scanned or removed.
    fn trim_siblings(&self) -> Result<()> {
        let mut index = self.max_files;
        while index <= MAX_EVENT_LOG_FILES && regular_or_absent(&self.sibling(index))? {
            fs::remove_file(self.sibling(index))?;
            index += 1;
        }
        Ok(())
    }

    /// Current active file path.
    #[must_use]
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Append one synced line, rotating first when it would not fit the active file.
    /// # Errors
    /// Rejects lines containing a newline or larger than one file, and I/O failures.
    pub fn append(&mut self, line: &str) -> Result<()> {
        if line.contains('\n') {
            return Err(Error::Contract("event log line contains a newline"));
        }
        let bytes = u64::try_from(line.len()).map_err(|_| Error::Contract("event log line"))? + 1;
        if bytes > self.max_bytes {
            return Err(Error::Contract("event log line exceeds one file"));
        }
        if self.bytes > 0 && self.bytes + bytes > self.max_bytes {
            self.rotate()?;
        }
        let mut record = Vec::with_capacity(line.len() + 1);
        record.extend_from_slice(line.as_bytes());
        record.push(b'\n');
        self.file.write_all(&record)?;
        self.file.sync_data()?;
        self.bytes += bytes;
        Ok(())
    }

    fn rotate(&mut self) -> Result<()> {
        if self.max_files == 1 {
            // One file only: start again from an empty file in place of the full one.
            fs::remove_file(&self.path)?;
        } else {
            let oldest = self.sibling(self.max_files - 1);
            if regular_or_absent(&oldest)? {
                fs::remove_file(&oldest)?;
            }
            for index in (1..self.max_files - 1).rev() {
                let from = self.sibling(index);
                if regular_or_absent(&from)? {
                    fs::rename(&from, self.sibling(index + 1))?;
                }
            }
            fs::rename(&self.path, self.sibling(1))?;
        }
        sync_directory(&self.directory)?;
        self.file = open_active(&self.path)?;
        self.bytes = self.file.metadata()?.len();
        sync_directory(&self.directory)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    type TestResult = std::result::Result<(), Box<dyn std::error::Error>>;

    struct Directory(PathBuf);
    impl Directory {
        fn new() -> std::result::Result<Self, Box<dyn std::error::Error>> {
            let path = std::env::temp_dir()
                .join(format!("breditor-event-log-{}", crate::credentials::issue()?));
            fs::create_dir(&path)?;
            Ok(Self(path.canonicalize()?))
        }
        fn names(&self) -> std::result::Result<Vec<String>, Box<dyn std::error::Error>> {
            let mut names = Vec::new();
            for entry in fs::read_dir(&self.0)? {
                names.push(entry?.file_name().into_string().map_err(|_| "name")?);
            }
            names.sort();
            Ok(names)
        }
    }
    impl Drop for Directory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn line(n: usize) -> String {
        format!("{{\"n\":\"{n:04}\",\"pad\":\"{}\"}}", "x".repeat(1000))
    }

    #[test]
    fn rotation_bounds_bytes_and_files_and_keeps_newest_lines_in_order() -> TestResult {
        let directory = Directory::new()?;
        let path = directory.0.join("events.log");
        let mut log = RotatingEventLog::open(&path, 4096, 3)?;
        for n in 0..40 {
            log.append(&line(n))?;
        }
        assert_eq!(directory.names()?, ["events.log", "events.log.1", "events.log.2"]);
        let mut seen = Vec::new();
        for name in ["events.log.2", "events.log.1", "events.log"] {
            let text = fs::read_to_string(directory.0.join(name))?;
            assert!(u64::try_from(text.len())? <= 4096);
            for l in text.lines() {
                seen.push(
                    serde_json::from_str::<serde_json::Value>(l)?["n"]
                        .as_str()
                        .ok_or("n")?
                        .parse::<u64>()?,
                );
            }
        }
        // Three files of four 1,020-byte lines: the newest twelve, contiguous and ordered.
        assert_eq!(seen, (28..40).collect::<Vec<_>>());
        Ok(())
    }

    #[test]
    fn reopen_continues_the_active_file_and_trims_siblings_beyond_a_smaller_count() -> TestResult {
        let directory = Directory::new()?;
        let path = directory.0.join("events.log");
        let mut log = RotatingEventLog::open(&path, 4096, 5)?;
        for n in 0..20 {
            log.append(&line(n))?;
        }
        assert_eq!(directory.names()?.len(), 5);
        drop(log);
        let active = fs::read(&path)?;
        let mut log = RotatingEventLog::open(&path, 4096, 2)?;
        assert_eq!(directory.names()?, ["events.log", "events.log.1"]);
        assert_eq!(fs::read(&path)?, active);
        log.append("{}")?;
        assert!(fs::read_to_string(&path)?.ends_with("{}\n"));
        fs::write(directory.0.join("unrelated.txt"), "keep")?;
        fs::write(directory.0.join("events.log.9"), "beyond a gap: not ours to scan")?;
        drop(log);
        RotatingEventLog::open(&path, 4096, 2)?;
        assert!(directory.0.join("unrelated.txt").exists());
        assert!(directory.0.join("events.log.9").exists());
        Ok(())
    }

    #[test]
    fn interrupted_rotation_reopens_without_losing_or_duplicating_lines() -> TestResult {
        let directory = Directory::new()?;
        let path = directory.0.join("events.log");
        let mut log = RotatingEventLog::open(&path, 4096, 3)?;
        for n in 0..6 {
            log.append(&line(n))?;
        }
        drop(log);
        // Simulate a crash after `PATH` -> `PATH.1` but before the new active file exists.
        fs::rename(directory.0.join("events.log.1"), directory.0.join("events.log.2"))?;
        fs::rename(&path, directory.0.join("events.log.1"))?;
        let mut log = RotatingEventLog::open(&path, 4096, 3)?;
        log.append(&line(6))?;
        let mut seen = Vec::new();
        for name in ["events.log.2", "events.log.1", "events.log"] {
            for l in fs::read_to_string(directory.0.join(name))?.lines() {
                seen.push(
                    serde_json::from_str::<serde_json::Value>(l)?["n"]
                        .as_str()
                        .ok_or("n")?
                        .parse::<u64>()?,
                );
            }
        }
        assert_eq!(seen, (0..7).collect::<Vec<_>>());
        Ok(())
    }

    #[test]
    fn single_file_and_invalid_inputs_are_bounded() -> TestResult {
        let directory = Directory::new()?;
        let path = directory.0.join("events.log");
        assert!(RotatingEventLog::open(&path, 1024, 2).is_err());
        assert!(RotatingEventLog::open(&path, 4096, 0).is_err());
        assert!(RotatingEventLog::open(&path, 4096, 65).is_err());
        assert!(RotatingEventLog::open(&directory.0.join("missing/events.log"), 4096, 2).is_err());
        let mut log = RotatingEventLog::open(&path, 4096, 1)?;
        for n in 0..10 {
            log.append(&line(n))?;
        }
        assert_eq!(directory.names()?, ["events.log"]);
        assert!(fs::metadata(&path)?.len() <= 4096);
        assert!(log.append("a\nb").is_err());
        assert!(log.append(&"x".repeat(5000)).is_err());
        fs::create_dir(directory.0.join("dir.log"))?;
        assert!(RotatingEventLog::open(&directory.0.join("dir.log"), 4096, 2).is_err());
        Ok(())
    }
}
