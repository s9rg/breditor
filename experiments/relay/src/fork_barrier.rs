//! One barrier between advisory file locks and child-process spawns.
//!
//! Relay locks are `flock` locks, which belong to an open file description rather than to a
//! process. Between fork and exec a child holds a copy of every descriptor its parent had open,
//! close-on-exec ones included, and on Linux the standard library's `posix_spawn` path has that
//! window too while the parent's other threads keep running. A lock the parent releases by
//! dropping its last descriptor therefore stays held until a concurrently spawned child execs,
//! and an immediate reopen in the parent (a cold restart, a handover reacquire) sees `Locked`.
//!
//! Every spawn in this crate holds the shared side of [`BARRIER`] until `spawn` returns, which
//! the standard library does only after the child has exec'd or failed, so no inherited copy
//! survives the guard. A lock attempt that finds its lock held takes the exclusive side, which
//! waits only for spawns already in flight, then tries exactly once more: a second refusal comes
//! from a real holder. Spawning and locking outside these helpers is denied by
//! `clippy::disallowed_methods` (see `clippy.toml`).
use crate::{Error, Result};
use std::{
    fs::{File, TryLockError},
    sync::{PoisonError, RwLock},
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
pub(crate) fn try_lock(file: &File) -> Result<()> {
    acquire(|| file.try_lock())
}

/// Take `file`'s shared lock without blocking on a real exclusive holder.
/// # Errors
/// `Locked` while another descriptor holds the lock exclusively; `Io` when locking fails.
#[cfg(feature = "server")]
#[expect(clippy::disallowed_methods, reason = "the one place relay locks are tried")]
pub(crate) fn try_lock_shared(file: &File) -> Result<()> {
    acquire(|| file.try_lock_shared())
}

#[cfg(any(test, feature = "server"))]
fn spawning() -> std::sync::RwLockReadGuard<'static, ()> {
    BARRIER.read().unwrap_or_else(PoisonError::into_inner)
}

/// Spawn `command`; returns once the child has exec'd, so it no longer holds our descriptors.
/// # Errors
/// The spawn failure.
#[cfg(test)]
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

/// Spawn a Tokio `command`; returns once the child has exec'd, like [`spawn`].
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
