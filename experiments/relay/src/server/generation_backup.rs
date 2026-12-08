//! Actual live generation source capability, separate from inactive recovery hosts.
use super::Host;
mod capture;
pub(in crate::server) mod durable;
mod handover;
mod native_history;
mod pack_sealed_wal;
mod prepare;
mod storage_capacity;
pub use durable::{
    LogGenerationHandoverStatus, PreparedLogGenerationHandover,
    PreparedLogGenerationHandoverIdentity,
};
pub use handover::SealedLogGenerationHandover;
pub use prepare::{
    router_with_log_generation_backups_and_asset_retention,
    router_with_log_generation_backups_and_deployment_lease,
};

/// Host-only capture and fencing for the exact generation room actually served.
/// No archived identity, inactive prepared snapshot or account DTO constructs it.
/// This constructor does not approve recovered-room participant/provider closure.
/// Clones retain the actual native/raster owner and current deployment authority.
#[derive(Clone)]
pub struct LogGenerationServerBackupHandle {
    host: Host,
}
impl LogGenerationServerBackupHandle {
    /// WebSocket sessions upgraded by this host's routers. After stopping every listener that
    /// serves them, await [`closed`](crate::server::ServingSessions::closed) before reopening
    /// the same storage.
    #[must_use]
    pub fn serving_sessions(&self) -> super::ServingSessions {
        self.host.sessions.clone()
    }
}

#[cfg(test)]
mod tests;
