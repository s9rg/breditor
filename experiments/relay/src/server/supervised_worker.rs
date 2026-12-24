//! One supervised one-shot worker exchange shared by the raster and document decode workers.
//!
//! The relay re-executes a trusted absolute executable (normally itself) in a named worker mode
//! with an empty environment, writes one bounded request to its stdin, reads one bounded reply
//! from its stdout and waits for it to exit, all under one deadline. A worker that misses the
//! deadline, fails the exchange or exits unsuccessfully is killed and reaped before the caller
//! sees the outcome. The child lowers its own resource limits (`worker_limits` in the binary)
//! before reading the request. The only variable a worker inherits is the operator's
//! [`WORKER_SANDBOX_ENV`] setting, when the relay itself was started with it.
use crate::Error;
use std::{ffi::OsString, io, path::Path, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::Command,
};

/// Environment variable that sets the operating-system process sandbox of every decode and
/// mirror worker. Unset (the default since owner decision 2026-12-23): confined on Linux, the
/// supported public platform, and unconfined on macOS, a development platform. `1`: confined on
/// Linux and macOS (Seatbelt). `0`: a development opt-out that leaves workers unconfined; the
/// reference CLI refuses it with `--public`. The relay forwards the value it was started with to
/// each worker, whose environment is otherwise empty. A worker given any other value, started
/// with `1` on a platform without a supported sandbox, or unable to establish its sandbox refuses
/// to run, so the work it was asked to admit is refused; it never falls back to running
/// unconfined. See `experiments/relay/README.md`.
pub const WORKER_SANDBOX_ENV: &str = "BREDITOR_RELAY_WORKER_SANDBOX";

/// The worker sandbox setting to pass to a worker whose environment is otherwise cleared.
pub(super) fn forwarded_environment() -> Option<(&'static str, OsString)> {
    std::env::var_os(WORKER_SANDBOX_ENV).map(|value| (WORKER_SANDBOX_ENV, value))
}

/// Why an exchange produced no usable reply.
pub(super) enum ExchangeFailure {
    /// The deadline elapsed; the child was killed and reaped.
    TimedOut,
    /// Spawning, the exchange, the exit status or reaping failed.
    Failed(Error),
}

impl From<io::Error> for ExchangeFailure {
    fn from(error: io::Error) -> Self {
        Self::Failed(error.into())
    }
}

/// Run `executable args...` once: send `input`, collect at most `max_reply` bytes of reply, and
/// require a successful exit, all within `deadline`. Returns the raw reply bytes.
pub(super) async fn exchange(
    executable: &Path,
    args: &[&str],
    input: &[u8],
    deadline: Duration,
    max_reply: u64,
) -> std::result::Result<Vec<u8>, ExchangeFailure> {
    let mut child = crate::fork_barrier::spawn_tokio(
        Command::new(executable)
            .args(args)
            .env_clear()
            .envs(forwarded_environment())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true),
    )?;
    let mut stdin = child.stdin.take().ok_or(ExchangeFailure::Failed(Error::NeedsRecovery))?;
    let mut output = child
        .stdout
        .take()
        .ok_or(ExchangeFailure::Failed(Error::NeedsRecovery))?
        .take(max_reply + 1);
    let exchange = tokio::time::timeout(deadline, async {
        let send = async {
            stdin.write_all(input).await?;
            stdin.shutdown().await?;
            drop(stdin);
            Ok(())
        };
        let receive = async {
            let mut reply = Vec::new();
            let size = output.read_to_end(&mut reply).await?;
            if u64::try_from(size).unwrap_or(u64::MAX) > max_reply {
                return Err(io::Error::other("worker reply exceeds its budget"));
            }
            Ok(reply)
        };
        tokio::try_join!(send, receive, child.wait())
    })
    .await;
    let Ok(Ok(((), reply, status))) = exchange else {
        // Keep the caller's slot until the failed or timed-out process is reaped.
        let _ = child.kill().await;
        child.wait().await?;
        return Err(if exchange.is_err() {
            ExchangeFailure::TimedOut
        } else {
            ExchangeFailure::Failed(Error::NeedsRecovery)
        });
    };
    if !status.success() {
        return Err(ExchangeFailure::Failed(Error::NeedsRecovery));
    }
    Ok(reply)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    /// A worker's environment is empty except for the operator's sandbox opt-in, which is passed
    /// through unchanged. The parent re-runs this test with the opt-in set to cover both cases.
    #[test]
    fn workers_inherit_only_the_sandbox_opt_in() -> io::Result<()> {
        const CHILD: &str = "BREDITOR_SANDBOX_FORWARDING_TEST_CHILD";
        const NAME: &str =
            "server::supervised_worker::tests::workers_inherit_only_the_sandbox_opt_in";
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
        let reply = runtime.block_on(async {
            exchange(Path::new("/usr/bin/env"), &[], b"", Duration::from_secs(10), 4096).await
        });
        let Ok(reply) = reply else { panic!("the env worker failed") };
        let expected = std::env::var(WORKER_SANDBOX_ENV)
            .map(|value| format!("{WORKER_SANDBOX_ENV}={value}\n"))
            .unwrap_or_default();
        assert_eq!(String::from_utf8_lossy(&reply), expected);
        if std::env::var_os(CHILD).is_none() {
            let output = crate::fork_barrier::output(
                std::process::Command::new(std::env::current_exe()?)
                    .args(["--exact", NAME, "--test-threads=1"])
                    .env(CHILD, "1")
                    .env(WORKER_SANDBOX_ENV, "1"),
            )?;
            assert!(
                output.status.success()
                    && String::from_utf8_lossy(&output.stdout).contains("1 passed"),
                "forwarding child did not pass: {}",
                String::from_utf8_lossy(&output.stdout)
            );
        }
        Ok(())
    }
}
