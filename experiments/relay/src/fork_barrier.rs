//! One owner for advisory file locks and child-process spawns.
//!
//! Relay locks are `flock` locks, which belong to an open file description rather than to a
//! process. Between fork and exec a child holds a copy of every descriptor its parent had open,
//! close-on-exec ones included, and that copy can outlive `spawn`. On Linux a `vfork`-style spawn
//! (glibc `posix_spawn`) resumes the parent from inside the child's `execve`, at `exec_mmap`, and
//! the kernel closes the child's close-on-exec descriptors only afterwards, in
//! `do_close_on_exec`; macOS shows the same race, less often.
//! A lock released by closing the parent's last descriptor therefore stays held until every
//! concurrently spawned child has finished exec'ing, however long the scheduler keeps it between
//! those two steps, and an immediate cold reopen in the parent sees `Locked`.
//!
//! A [`LockedFile`] therefore releases its lock with an explicit `LOCK_UN` when its last owner
//! drops, before the descriptor closes. `flock(2)` drops the lock of the whole open file
//! description on an explicit unlock through any of its descriptors, so copies a child still
//! holds no longer keep it. Spawns still hold the shared side of [`BARRIER`] until `spawn`
//! returns, and a lock attempt that finds its lock held tries once more after the spawns already
//! in flight. Locking and spawning outside these helpers is denied by
//! `clippy::disallowed_methods` (see `clippy.toml`).
use crate::{Error, Result};
use std::{
    fs::{File, TryLockError},
    sync::{Arc, PoisonError, RwLock},
};

static BARRIER: RwLock<()> = RwLock::new(());

fn acquire(attempt: impl Fn() -> std::result::Result<(), TryLockError>) -> Result<()> {
    let outcome = match attempt() {
        Err(TryLockError::WouldBlock) => {
            let _no_spawn_in_flight = BARRIER.write().unwrap_or_else(PoisonError::into_inner);
            attempt()
        }
        outcome => outcome,
    };
    outcome.map_err(|e| match e {
        TryLockError::WouldBlock => Error::Locked,
        TryLockError::Error(e) => Error::Io(e),
    })
}

/// Take `file`'s exclusive lock without blocking on a real holder.
/// # Errors
/// `Locked` while another descriptor holds the lock; `Io` when locking fails.
#[expect(clippy::disallowed_methods, reason = "the one place relay locks are tried")]
pub(crate) fn try_lock(file: File) -> Result<LockedFile> {
    acquire(|| file.try_lock())?;
    Ok(LockedFile::owning(file))
}

/// Take `file`'s exclusive or shared lock in place, for a holder that releases it with an
/// explicit `File::unlock` (a descriptor kept open across many lock lifetimes).
/// # Errors
/// `Locked` while another descriptor holds a conflicting lock; `Io` when locking fails.
#[cfg(feature = "server")]
#[expect(clippy::disallowed_methods, reason = "the one place relay locks are tried")]
pub(crate) fn try_lock_in_place(file: &File, exclusive: bool) -> Result<()> {
    if exclusive { acquire(|| file.try_lock()) } else { acquire(|| file.try_lock_shared()) }
}

/// A file whose `flock` is released by an explicit unlock when its last owner drops, so a
/// descriptor copy inherited by a child that is still exec'ing cannot keep it. [`Self::share`]
/// makes another owner, for a holder that must keep the lock alive on its own. A `File` made
/// with `try_clone` shares the open file description but not ownership: it reads and writes,
/// and the lock still ends with the last owner.
#[derive(Debug)]
pub(crate) struct LockedFile {
    file: File,
    /// Shared by every owner of this lock; `None` for an unlocked handle.
    owner: Option<Arc<()>>,
}

impl Drop for LockedFile {
    fn drop(&mut self) {
        // `Arc::into_inner` picks exactly one last owner even when owners drop concurrently.
        if let Some(owner) = self.owner.take()
            && Arc::into_inner(owner).is_some()
        {
            // Should unlocking fail, closing the descriptor below still releases the lock once
            // no inherited copy remains, as it did before.
            let _ = self.file.unlock();
        }
    }
}

impl LockedFile {
    fn owning(file: File) -> Self {
        Self { file, owner: Some(Arc::new(())) }
    }
    /// A handle opened without a lock, stored where an owner usually is (a read-only handle for
    /// an injected fault, an inactive base). Dropping it unlocks nothing.
    pub(crate) const fn unlocked(file: File) -> Self {
        Self { file, owner: None }
    }
    /// Another owner of the same lock, with its own descriptor and file position.
    /// # Errors
    /// The descriptor duplication failure.
    pub(crate) fn share(&self) -> std::io::Result<Self> {
        Ok(Self { file: self.file.try_clone()?, owner: self.owner.clone() })
    }
}

impl From<File> for LockedFile {
    fn from(file: File) -> Self {
        Self::unlocked(file)
    }
}

impl std::ops::Deref for LockedFile {
    type Target = File;
    fn deref(&self) -> &File {
        &self.file
    }
}

impl std::ops::DerefMut for LockedFile {
    fn deref_mut(&mut self) -> &mut File {
        &mut self.file
    }
}

impl std::io::Read for LockedFile {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        self.file.read(buf)
    }
}

impl std::io::Read for &LockedFile {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        (&self.file).read(buf)
    }
}

impl std::io::Write for LockedFile {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.file.write(buf)
    }
    fn flush(&mut self) -> std::io::Result<()> {
        self.file.flush()
    }
}

impl std::io::Write for &LockedFile {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        (&self.file).write(buf)
    }
    fn flush(&mut self) -> std::io::Result<()> {
        (&self.file).flush()
    }
}

impl std::io::Seek for LockedFile {
    fn seek(&mut self, position: std::io::SeekFrom) -> std::io::Result<u64> {
        self.file.seek(position)
    }
}

impl std::io::Seek for &LockedFile {
    fn seek(&mut self, position: std::io::SeekFrom) -> std::io::Result<u64> {
        (&self.file).seek(position)
    }
}

#[cfg(any(feature = "server", all(test, target_os = "macos")))]
fn spawning() -> std::sync::RwLockReadGuard<'static, ()> {
    BARRIER.read().unwrap_or_else(PoisonError::into_inner)
}

/// Spawn `command`; returns once the child has exec'd, so it no longer holds our descriptors.
/// # Errors
/// The spawn failure.
#[cfg(any(feature = "server", all(test, target_os = "macos")))]
#[expect(clippy::disallowed_methods, reason = "the one place std children are spawned")]
pub(crate) fn spawn(command: &mut std::process::Command) -> std::io::Result<std::process::Child> {
    let _spawning = spawning();
    command.spawn()
}

/// [`std::process::Command::output`] through [`spawn`]: null stdin, captured stdout and stderr.
/// # Errors
/// The spawn or wait failure.
#[cfg(all(test, feature = "server"))]
pub(crate) fn output(command: &mut std::process::Command) -> std::io::Result<std::process::Output> {
    use std::process::Stdio;
    spawn(command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()))?
        .wait_with_output()
}

/// [`std::process::Command::status`] through [`spawn`], with inherited stdio.
/// # Errors
/// The spawn or wait failure.
#[cfg(all(test, target_os = "macos"))]
pub(crate) fn status(
    command: &mut std::process::Command,
) -> std::io::Result<std::process::ExitStatus> {
    spawn(command)?.wait()
}

/// Spawn a Tokio `command`; returns once the child has exec'd.
/// # Errors
/// The spawn failure.
#[cfg(feature = "server")]
#[expect(clippy::disallowed_methods, reason = "the one place Tokio children are spawned")]
pub(crate) fn spawn_tokio(
    command: &mut tokio::process::Command,
) -> std::io::Result<tokio::process::Child> {
    let _spawning = spawning();
    command.spawn()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs::OpenOptions, path::PathBuf};

    type TestResult = std::result::Result<(), Box<dyn std::error::Error>>;

    struct Lock(PathBuf);
    impl Lock {
        fn new() -> std::result::Result<Self, Box<dyn std::error::Error>> {
            let path = std::env::temp_dir()
                .join(format!("breditor-fork-barrier-{}.lock", crate::credentials::issue()?));
            File::create_new(&path)?;
            Ok(Self(path))
        }
        fn open(&self) -> std::io::Result<File> {
            OpenOptions::new().read(true).write(true).open(&self.0)
        }
    }
    impl Drop for Lock {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.0);
        }
    }

    /// A child between fork and the end of exec holds a copy of the locked description, as a
    /// duplicate descriptor does here. Releasing the owner must still release the lock.
    #[test]
    fn dropping_the_owner_releases_the_lock_while_a_descriptor_copy_stays_open() -> TestResult {
        let lock = Lock::new()?;
        let owner = try_lock(lock.open()?)?;
        let inherited = owner.try_clone()?;
        assert!(matches!(try_lock(lock.open()?), Err(Error::Locked)));
        drop(owner);
        let reopened = try_lock(lock.open()?)?;
        drop((inherited, reopened));
        Ok(())
    }

    #[test]
    fn shared_owners_keep_the_lock_until_the_last_one_drops() -> TestResult {
        let lock = Lock::new()?;
        let first = try_lock(lock.open()?)?;
        let second = first.share()?;
        let plain = second.try_clone()?;
        drop(first);
        assert!(matches!(try_lock(lock.open()?), Err(Error::Locked)));
        drop(second);
        try_lock(lock.open()?)?;
        drop(plain);
        Ok(())
    }

    #[test]
    fn an_unlocked_handle_never_releases_another_owners_lock() -> TestResult {
        let lock = Lock::new()?;
        let owner = try_lock(lock.open()?)?;
        drop(LockedFile::from(owner.try_clone()?));
        assert!(matches!(try_lock(lock.open()?), Err(Error::Locked)));
        drop(owner);
        try_lock(lock.open()?)?;
        Ok(())
    }
}
