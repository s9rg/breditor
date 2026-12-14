//! Bounded admission in a trusted one-shot decoder process. The caller owns publication.
use super::{
    serving_sessions::{TaskCompletion, TaskCompletions},
    supervised_worker::ExchangeFailure,
};
use crate::{Error, Result, assets};
use serde::{Deserialize, Serialize};
use std::{
    io::{self, Read},
    path::PathBuf,
    sync::{Arc, Mutex, PoisonError},
    time::Duration,
};
use tokio::sync::Semaphore;

const WORKER_DEADLINE: Duration = Duration::from_secs(15);
const MAX_REPLY_BYTES: u64 = 1024;

#[derive(Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case", deny_unknown_fields)]
enum Reply {
    Admitted { info: assets::AssetInfo },
    Rejected,
}

/// Read one bounded encoded payload and write one closed admission receipt.
/// # Errors
/// Returns an error if the request bytes or response channel cannot be read or written.
pub fn run_worker(asset: &str, mime: &str) -> Result<()> {
    let mut bytes = Vec::new();
    io::stdin().lock().take(assets::MAX_ASSET_BYTES + 1).read_to_end(&mut bytes)?;
    let reply = match assets::prepare_asset(asset, mime, bytes) {
        Ok(admitted) => Reply::Admitted { info: admitted.info().clone() },
        Err(_) => Reply::Rejected,
    };
    serde_json::to_writer(io::stdout().lock(), &reply)?;
    Ok(())
}

/// Completed raster admission checks for one isolated relay or document server.
#[derive(Clone, Copy, Debug, Default, Serialize)]
pub struct RasterWorkerStats {
    /// Validated inputs eligible for the subsequent room publication check.
    pub admitted: u64,
    /// Encoded inputs refused by the asset contract.
    pub rejected: u64,
    /// Workers whose exchange exceeded the deadline.
    pub timed_out: u64,
    /// Failed worker exchanges, processes, or receipts.
    pub failed: u64,
}

/// A private, host-owned view of raster worker outcomes. No request data is retained.
#[derive(Clone, Default)]
pub struct RasterWorkerMonitor {
    stats: Arc<Mutex<RasterWorkerStats>>,
    transfers: Option<(Arc<Semaphore>, u32)>,
}

impl RasterWorkerMonitor {
    /// Copy the aggregate counters for this router instance.
    pub fn snapshot(&self) -> RasterWorkerStats {
        *self.stats.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(super) fn with_transfer_slots(mut self, transfers: Arc<Semaphore>, capacity: u32) -> Self {
        self.transfers = Some((transfers, capacity));
        self
    }

    /// After stopping HTTP ingress, wait for transfers and their detached workers to finish.
    /// The existing upload-body and worker deadlines continue to apply.
    pub async fn wait_for_idle(&self) {
        if let Some((transfers, capacity)) = &self.transfers {
            // A cancelled upload keeps its owned slot until the supervised worker is reaped.
            let _slots = transfers.acquire_many(*capacity).await;
        }
    }

    fn record(&self, result: &std::result::Result<assets::PreparedAsset, WorkerFailure>) {
        let mut stats = self.stats.lock().unwrap_or_else(PoisonError::into_inner);
        let count = match result {
            Ok(_) => &mut stats.admitted,
            Err(WorkerFailure::Rejected(_)) => &mut stats.rejected,
            Err(WorkerFailure::TimedOut) => &mut stats.timed_out,
            Err(WorkerFailure::Failed(_)) => &mut stats.failed,
        };
        *count = count.saturating_add(1);
    }
}

enum WorkerFailure {
    Rejected(Error),
    TimedOut,
    Failed(Error),
}

impl From<Error> for WorkerFailure {
    fn from(error: Error) -> Self {
        Self::Failed(error)
    }
}

pub(super) struct Worker {
    executable: PathBuf,
    deadline: Duration,
    monitor: RasterWorkerMonitor,
    /// Server-wide child slots (document-server isolated decode): held from before spawn until
    /// the child is reaped. `None` keeps the per-room transfer slots as the only bound.
    children: Option<Arc<Semaphore>>,
    completions: Option<TaskCompletions>,
}

impl Worker {
    pub(super) fn new(executable: PathBuf) -> Result<Self> {
        if !executable.is_absolute() {
            return Err(Error::Contract("absolute raster worker executable required"));
        }
        Ok(Self {
            executable,
            deadline: WORKER_DEADLINE,
            monitor: RasterWorkerMonitor::default(),
            children: None,
            completions: None,
        })
    }

    /// Share the document server's child budget and completion count.
    pub(super) fn bounded(
        mut self,
        deadline: Duration,
        children: Arc<Semaphore>,
        completions: TaskCompletions,
    ) -> Self {
        self.deadline = deadline;
        self.children = Some(children);
        self.completions = Some(completions);
        self
    }

    pub(super) fn track_job(&self) -> Option<TaskCompletion> {
        self.completions.as_ref().map(TaskCompletions::enter)
    }

    pub(super) fn monitor(&self) -> RasterWorkerMonitor {
        self.monitor.clone()
    }

    pub(super) async fn prepare(
        &self,
        asset: &str,
        mime: &str,
        bytes: Vec<u8>,
    ) -> Result<assets::PreparedAsset> {
        let result = self.admit(asset, mime, bytes).await;
        self.monitor.record(&result);
        result.map_err(|error| match error {
            WorkerFailure::Rejected(error) | WorkerFailure::Failed(error) => error,
            WorkerFailure::TimedOut => Error::NeedsRecovery,
        })
    }

    async fn admit(
        &self,
        asset: &str,
        mime: &str,
        bytes: Vec<u8>,
    ) -> std::result::Result<assets::PreparedAsset, WorkerFailure> {
        assets::encoded_input(asset, mime, bytes.len()).map_err(WorkerFailure::Rejected)?;
        let _child = match &self.children {
            Some(children) => Some(
                children
                    .clone()
                    .acquire_owned()
                    .await
                    .map_err(|_| WorkerFailure::Failed(Error::NeedsRecovery))?,
            ),
            None => None,
        };
        let reply = super::supervised_worker::exchange(
            &self.executable,
            &["raster-worker-v1", asset, mime],
            &bytes,
            self.deadline,
            MAX_REPLY_BYTES,
        )
        .await
        .map_err(|failure| match failure {
            ExchangeFailure::TimedOut => WorkerFailure::TimedOut,
            ExchangeFailure::Failed(error) => WorkerFailure::Failed(error),
        })?;
        match serde_json::from_slice(&reply).map_err(|_| Error::NeedsRecovery)? {
            Reply::Admitted { info } => {
                // Recheck the admission binding against the original parent-owned bytes.
                let asset = asset.to_owned();
                let mime = mime.to_owned();
                tokio::task::spawn_blocking(move || {
                    assets::PreparedAsset::from_worker(info, &asset, &mime, bytes)
                })
                .await
                .map_err(|_| Error::NeedsRecovery)?
                .map_err(WorkerFailure::Failed)
            }
            Reply::Rejected => Err(WorkerFailure::Rejected(Error::Contract(
                "raster worker rejected encoded image",
            ))),
        }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::OpenOptionsExt, time::Instant};

    #[tokio::test]
    async fn observes_failed_processes_separately_from_refused_input() -> Result<()> {
        let executable = std::env::current_exe()?.join("unavailable-raster-worker");
        let worker = Worker::new(executable)?;
        let bytes = b"fixture raster bytes".to_vec();
        let asset = assets::asset_id(&bytes);
        assert!(matches!(
            worker.prepare(&asset, "image/png", bytes.clone()).await,
            Err(Error::Io(_))
        ));
        assert!(matches!(
            worker.prepare(&asset, "image/tiff", bytes).await,
            Err(Error::Contract(_))
        ));
        let stats = worker.monitor().snapshot();
        assert_eq!((stats.admitted, stats.rejected, stats.timed_out, stats.failed), (0, 1, 0, 1));
        Ok(())
    }

    #[tokio::test]
    async fn times_out_and_reaps_a_worker_that_stops_responding() -> Result<()> {
        use std::io::Write;

        struct Cleanup(PathBuf);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                let _ = fs::remove_dir_all(&self.0);
            }
        }

        let dir =
            std::env::temp_dir().join(format!("breditor-raster-worker-{}", std::process::id()));
        fs::create_dir(&dir)?;
        let _cleanup = Cleanup(dir.clone());
        let executable = dir.join("wait-worker");
        let mut file =
            fs::OpenOptions::new().write(true).create_new(true).mode(0o700).open(&executable)?;
        file.write_all(b"#!/bin/sh\nprintf '%s\\n' \"$$\" > \"${0}.pid\"\nexec /bin/sleep 30\n")?;
        drop(file);
        let mut worker = Worker::new(executable)?;
        worker.deadline = Duration::from_millis(500);
        let bytes = b"fixture raster bytes".to_vec();
        let start = Instant::now();
        let result = worker.prepare(&assets::asset_id(&bytes), "image/png", bytes).await;
        assert!(matches!(result, Err(Error::NeedsRecovery)));
        let stats = worker.monitor().snapshot();
        assert_eq!((stats.admitted, stats.rejected, stats.timed_out, stats.failed), (0, 0, 1, 0));
        let elapsed = start.elapsed();
        assert!(elapsed >= worker.deadline && elapsed < Duration::from_secs(5));
        let pid: u32 = fs::read_to_string(dir.join("wait-worker.pid"))?
            .trim()
            .parse()
            .map_err(io::Error::other)?;
        assert!(pid > 0);
        let observed = crate::fork_barrier::output(
            std::process::Command::new("/bin/kill").args(["-0", &pid.to_string()]),
        )?;
        assert!(!observed.status.success(), "timed-out worker still exists");
        Ok(())
    }
}
