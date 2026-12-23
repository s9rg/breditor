//! Host-only per-room sweeps share the document server's native work budget.
use super::DocumentServer;
use crate::{
    Error, Result,
    assets::{AssetRetentionPolicy, AssetRetentionReport},
    server::{AssetRetentionHandle, ServerRecoveryAssetProvider},
};
use std::{sync::Arc, time::SystemTime};

impl DocumentServer {
    /// Sweep one live room under its room and raster locks. A blocking sweep retains its
    /// operation permit if the caller drops the future. Use a trusted provider for opaque IDs.
    /// # Errors
    /// Refuses unknown or retired rooms, disabled admission recording, a busy server,
    /// and the same policy and storage errors as [`AssetRetentionHandle::sweep`].
    pub async fn sweep_room_assets(
        &self,
        room: &str,
        provider: Arc<dyn ServerRecoveryAssetProvider>,
        policy: AssetRetentionPolicy,
        now: SystemTime,
    ) -> Result<AssetRetentionReport> {
        let entry = self.entry(room).ok_or(Error::Contract("unknown room"))?;
        let permit = self
            .inner
            .operations
            .clone()
            .try_acquire_owned()
            .map_err(|_| Error::Contract("document server operation budget"))?;
        let report = AssetRetentionHandle { host: entry.host }
            .sweep_with_permit(provider, policy, now, Some(permit))
            .await;
        // A deleting sweep shrinks the raster store: re-measure it, also after a partial failure.
        self.inner.quotas.refresh_blocking(room).await;
        report
    }
}
