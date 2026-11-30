//! Retain the active restore cut and expose only its writable generation to a sweep.
use super::{ContinuedAssetBackupFiles, ContinuedAssetStore};
use crate::{Result, assets::AssetStore};

impl ContinuedAssetStore {
    /// Record duplicate admissions in the active generation from the start of serving.
    /// A host can then use its private asset retention handle to reclaim expired uploads.
    #[must_use]
    pub fn with_asset_retention(mut self) -> Self {
        self.active.record_admissions();
        self
    }

    pub(crate) const fn records_admissions(&self) -> bool {
        self.active.records_admissions()
    }

    pub(crate) fn with_active_retention<T>(
        &mut self,
        sweep: impl FnOnce(&mut AssetStore, &dyn Fn(&str) -> bool) -> Result<T>,
    ) -> Result<T> {
        self.guard()?;
        let retained = &self.retained;
        let report = sweep(&mut self.active, &|digest| retained.contains(digest))?;
        self.guard()?;
        Ok(report)
    }
}

impl ContinuedAssetBackupFiles {
    pub(in crate::room::log_generations) fn protect_active_restore_cut(
        &self,
        store: &mut ContinuedAssetStore,
        staged: &[String],
        rolled: bool,
    ) -> Result<()> {
        // A rollover already protects the original active records in the immutable pack.
        let original =
            self.active.keys().filter(|_| !rolled).map(|digest| format!("sha256:{digest}"));
        store.active.retain_for_reopen(original.chain(staged.iter().cloned()))
    }
}
