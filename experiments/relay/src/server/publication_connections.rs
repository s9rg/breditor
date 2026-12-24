//! Opt-in shutdown tracks actual upgrade futures through their native cleanup.
//! Ordinary routers have no drain owner and retain their existing lifecycle.
use crate::{Error, Result};
use axum::{Extension, Router};
use std::sync::{Arc, Mutex};
use tokio::sync::{Notify, watch};

/// Opt-in WebSocket shutdown for the relay binary's HTTP listeners.
#[derive(Clone)]
pub struct WebSocketDrain(Arc<Connections>);

impl Default for WebSocketDrain {
    fn default() -> Self {
        Self(Connections::new())
    }
}

impl WebSocketDrain {
    /// Apply the same admission gate to every WebSocket route served by this router.
    pub fn attach(&self, router: Router) -> Router {
        router.layer(Extension(self.clone()))
    }

    /// Refuse new upgrades and signal existing sockets to close.
    /// # Errors
    /// Returns recovery required if the connection tracker is poisoned.
    pub fn stop(&self) -> Result<()> {
        self.0.stop()
    }

    /// Stop and wait until all admitted upgrades finish their native cleanup.
    /// # Errors
    /// Returns recovery required if a started connection failed to clean up.
    pub async fn close(&self) -> Result<()> {
        self.stop()?;
        self.0.drained().await
    }

    pub(super) fn connections(&self) -> &Arc<Connections> {
        &self.0
    }

    /// `(open, admitted)`: upgraded sockets not yet cleaned up, and every upgrade admitted
    /// since this drain was created (operator metrics). `None` if the tracker is poisoned.
    pub(super) fn counts(&self) -> Option<(u64, u64)> {
        let held = self.0.state.lock().ok()?;
        Some((u64::try_from(held.connections).unwrap_or(u64::MAX), held.admitted))
    }
}

#[derive(Default)]
struct State {
    stopped: bool,
    connections: usize,
    /// Upgrades admitted so far (monotonic).
    admitted: u64,
    failed: bool,
}
pub(super) struct Connections {
    state: Mutex<State>,
    stopped: watch::Sender<bool>,
    changed: Notify,
}
impl Connections {
    pub fn new() -> Arc<Self> {
        Arc::new(Self {
            state: Mutex::new(State::default()),
            stopped: watch::channel(false).0,
            changed: Notify::new(),
        })
    }
    pub fn enter(self: &Arc<Self>) -> Result<Connection> {
        let mut held = self.state.lock().map_err(|_| Error::NeedsRecovery)?;
        if held.stopped {
            return Err(Error::NeedsRecovery);
        }
        held.connections = held.connections.checked_add(1).ok_or(Error::NeedsRecovery)?;
        held.admitted = held.admitted.saturating_add(1);
        Ok(Connection { owner: self.clone(), started: false, finished: false })
    }
    pub fn stop(&self) -> Result<()> {
        let mut held = self.state.lock().map_err(|_| Error::NeedsRecovery)?;
        held.stopped = true;
        self.stopped.send_replace(true);
        Ok(())
    }
    pub fn is_stopped(&self) -> bool {
        *self.stopped.borrow()
    }
    pub async fn stopped(&self) {
        let mut receiver = self.stopped.subscribe();
        let _ = receiver.wait_for(|stopped| *stopped).await;
    }
    pub async fn drained(&self) -> Result<()> {
        loop {
            // Register before observing the real count. notify_waiters must not
            // be lost between that observation and this future's next poll.
            let changed = self.changed.notified();
            tokio::pin!(changed);
            changed.as_mut().enable();
            {
                let held = self.state.lock().map_err(|_| Error::NeedsRecovery)?;
                if !held.stopped {
                    return Err(Error::NeedsRecovery);
                }
                if held.connections == 0 {
                    return if held.failed { Err(Error::NeedsRecovery) } else { Ok(()) };
                }
            }
            changed.await;
        }
    }
    #[cfg(test)]
    pub fn count(&self) -> usize {
        self.state.lock().expect("actual publication connection count").connections
    }
}
pub(super) struct Connection {
    owner: Arc<Connections>,
    started: bool,
    finished: bool,
}
impl Connection {
    pub fn start(&mut self) {
        self.started = true;
    }
    pub fn finish(&mut self) {
        self.finished = true;
    }
}
impl Drop for Connection {
    fn drop(&mut self) {
        if let Ok(mut held) = self.owner.state.lock() {
            held.connections -= 1;
            held.failed |= self.started && !self.finished;
            self.owner.changed.notify_waiters();
        }
    }
}

/// Stop only socket waiting. Never cancel an actual admitted native dispatch;
/// the connection returns its ticket after `release_connection` has settled.
pub(super) async fn stopped(owner: Option<&Connections>) {
    if let Some(owner) = owner {
        owner.stopped().await;
    } else {
        std::future::pending::<()>().await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn native_publication_failed_upgrade_never_started_native_cleanup() -> Result<()> {
        let owner = Connections::new();
        let unstarted_upgrade = owner.enter()?;
        owner.stop()?;
        drop(unstarted_upgrade);
        owner.drained().await?;
        assert!(owner.enter().is_err());
        Ok(())
    }

    #[tokio::test]
    async fn native_publication_aborted_started_connection_never_certifies_clean_drain()
    -> Result<()> {
        let owner = Connections::new();
        let mut connection = owner.enter()?;
        let (entered, waiting) = tokio::sync::oneshot::channel();
        let task = tokio::spawn(async move {
            connection.start();
            let _ = entered.send(());
            std::future::pending::<()>().await;
            connection.finish();
        });
        waiting.await.map_err(|_| Error::NeedsRecovery)?;
        owner.stop()?;
        task.abort();
        assert!(task.await.expect_err("actual connection task cancelled").is_cancelled());
        assert_eq!(owner.count(), 0);
        assert!(matches!(owner.drained().await, Err(Error::NeedsRecovery)));
        assert!(matches!(owner.drained().await, Err(Error::NeedsRecovery)));
        Ok(())
    }
}
