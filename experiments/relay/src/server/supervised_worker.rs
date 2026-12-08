//! One supervised one-shot worker exchange shared by the raster and document decode workers.
//!
//! The relay re-executes a trusted absolute executable (normally itself) in a named worker mode
//! with an empty environment, writes one bounded request to its stdin, reads one bounded reply
//! from its stdout and waits for it to exit, all under one deadline. A worker that misses the
//! deadline, fails the exchange or exits unsuccessfully is killed and reaped before the caller
//! sees the outcome. The child lowers its own resource limits (`worker_limits` in the binary)
//! before reading the request.
use crate::Error;
use std::{io, path::Path, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::Command,
};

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
