//! WebSocket sessions a router has upgraded, tracked until each one has released its host.
//!
//! An upgraded socket runs in its own task, outside the HTTP server: graceful shutdown of the
//! listener does not wait for it. Each such task owns a host clone, and with it the room, log
//! and asset locks, until it notices that its peer has gone. [`ServingSessions::closed`] lets an
//! owner stop its listener and then wait for exactly those tasks, so reopening the same storage
//! (a cold restart, a handover) never races a session that is still letting go.
use std::sync::Arc;
use tokio::sync::watch;

/// Every WebSocket session upgraded by one host's routers, through its cleanup.
#[derive(Clone)]
pub struct ServingSessions(TaskCompletions);

impl ServingSessions {
    pub(super) fn new() -> Self {
        Self(TaskCompletions::new())
    }
    /// Count one upgrade until the returned guard is dropped. The guard must outlive the host
    /// clone the session uses.
    pub(super) fn enter(&self) -> TaskCompletion {
        self.0.enter()
    }
    /// Resolve once no upgraded session holds this host any more. Stop every listener serving
    /// the host's routers first: a listener still accepting can upgrade new sessions.
    pub async fn closed(&self) {
        self.0.wait_for_idle().await;
    }
}

/// Count detached tasks independently of their admission permits.
#[derive(Clone)]
pub(super) struct TaskCompletions(Arc<watch::Sender<usize>>);

impl TaskCompletions {
    pub(super) fn new() -> Self {
        Self(Arc::new(watch::channel(0).0))
    }

    /// Enter before spawning, so even a task waiting to be polled is visible to the drain.
    pub(super) fn enter(&self) -> TaskCompletion {
        self.0.send_modify(|active| *active += 1);
        TaskCompletion(self.0.clone())
    }

    pub(super) async fn wait_for_idle(&self) {
        let mut active = self.0.subscribe();
        // The sender lives in `self`, so the channel cannot close while this waits.
        let _ = active.wait_for(|active| *active == 0).await;
    }
}

/// One detached task's place in [`TaskCompletions`].
pub(super) struct TaskCompletion(Arc<watch::Sender<usize>>);

impl Drop for TaskCompletion {
    fn drop(&mut self) {
        self.0.send_modify(|active| *active -= 1);
    }
}
