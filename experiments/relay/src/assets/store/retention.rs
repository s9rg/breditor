//! Explicit, deterministic removal of complete rasters outside a caller-proved retained set.
//!
//! The store never infers references itself. A caller supplies the complete canonical set that
//! every recoverable state still needs; anything in it, anything pinned, any staging file and any
//! asset admitted (uploaded or re-uploaded) within the grace period stays. Candidates are removed
//! in canonical key order. Each removal is one atomic unlink of an unreferenced file, so a crash
//! after any prefix leaves a valid store that still holds every retained asset.
use super::{AssetStore, sync_directory};
use crate::{Error, Result, assets::types::key};
use serde::Serialize;
use std::{
    collections::BTreeSet,
    fs::{self, OpenOptions},
    path::Path,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

/// Largest number of removals one sweep may perform. Equal to the store's asset count budget.
pub const MAX_ASSET_RETENTION_DELETIONS: usize = super::super::MAX_ASSETS;
/// Largest explicitly pinned canonical asset list.
pub const MAX_ASSET_RETENTION_PINS: usize = super::super::MAX_ASSETS;

/// Host-selected sweep policy. The default reports only and keeps a 30-day admission grace.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AssetRetentionPolicy {
    /// Remove candidates when true; otherwise only report them (dry run).
    pub delete: bool,
    /// Minimum age since an asset's last admission (upload or duplicate re-upload).
    pub grace: Duration,
    /// Removal ceiling for one sweep; remaining candidates are reported as deferred.
    pub max_deletions: usize,
    /// Canonical asset keys retained regardless of references, for host-known external holders.
    pub pinned: BTreeSet<String>,
}
impl Default for AssetRetentionPolicy {
    fn default() -> Self {
        Self {
            delete: false,
            grace: Duration::from_hours(30 * 24),
            max_deletions: 256,
            pinned: BTreeSet::new(),
        }
    }
}
impl AssetRetentionPolicy {
    /// Check bounds and canonical pins before any storage access.
    /// # Errors
    /// Rejects a zero or oversized deletion ceiling, too many pins and non-canonical pin keys.
    pub fn validate(&self) -> Result<()> {
        if self.max_deletions == 0 || self.max_deletions > MAX_ASSET_RETENTION_DELETIONS {
            return Err(Error::Contract("asset retention deletion ceiling"));
        }
        if self.pinned.len() > MAX_ASSET_RETENTION_PINS {
            return Err(Error::Contract("asset retention pin budget"));
        }
        for asset in &self.pinned {
            key(asset)?;
        }
        Ok(())
    }
}

/// One complete unreferenced asset older than the grace period.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetRetentionCandidate {
    /// Canonical content key.
    pub asset: String,
    /// Encoded payload bytes released by removing it.
    pub bytes: u64,
    /// Whole seconds since its last admission.
    pub age_seconds: u64,
}

/// Why a sweep removed nothing. A refusal never deletes and never returns a partial plan.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AssetRetentionRefusal {
    /// The server reference inventory is Pending: some packet dependency is unresolved.
    ReferencesPending,
    /// An opaque document asset ID has no current provider mapping to a canonical key.
    UnresolvedReference,
}

/// Detached sweep result. It is an operational report, not a backup or a deletion credential.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetRetentionReport {
    /// Independent report family.
    pub format: &'static str,
    /// Exact report revision.
    pub format_version: u32,
    /// `report` (dry run) or `delete`.
    pub mode: &'static str,
    /// Caller-supplied sweep time, whole seconds since the Unix epoch.
    pub now_unix_seconds: u64,
    /// Configured grace in whole seconds.
    pub grace_seconds: u64,
    /// Present when nothing could be planned or removed.
    pub refusal: Option<AssetRetentionRefusal>,
    /// Complete assets in the store before the sweep.
    pub stored_assets: usize,
    /// Encoded bytes in the store before the sweep.
    pub stored_bytes: u64,
    /// Stored assets retained because a recoverable state references them.
    pub referenced: usize,
    /// Canonical references whose bytes are not in this store (diagnostic only).
    pub referenced_missing: usize,
    /// Unreferenced stored assets retained because the host pinned them.
    pub pinned: usize,
    /// Unreferenced, unpinned assets admitted within the grace period (or with unknown age).
    pub within_grace: usize,
    /// Assets that are eligible for removal, in canonical key order.
    pub candidates: Vec<AssetRetentionCandidate>,
    /// Candidates actually removed and synced, in canonical key order.
    pub deleted: Vec<String>,
    /// Encoded bytes released by `deleted`.
    pub deleted_bytes: u64,
    /// Eligible candidates left for a later sweep by the deletion ceiling.
    pub deferred: usize,
}

impl AssetRetentionReport {
    pub(crate) fn refused(
        policy: &AssetRetentionPolicy,
        now: SystemTime,
        store: &AssetStore,
        refusal: AssetRetentionRefusal,
    ) -> Self {
        let mut report = Self::empty(policy, now, store);
        report.refusal = Some(refusal);
        report
    }

    fn empty(policy: &AssetRetentionPolicy, now: SystemTime, store: &AssetStore) -> Self {
        Self {
            format: "breditor/relay-asset-retention",
            format_version: 1,
            mode: if policy.delete { "delete" } else { "report" },
            now_unix_seconds: now.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs()),
            grace_seconds: policy.grace.as_secs(),
            refusal: None,
            stored_assets: store.entries.len(),
            stored_bytes: store.bytes,
            referenced: 0,
            referenced_missing: 0,
            pinned: 0,
            within_grace: 0,
            candidates: Vec::new(),
            deleted: Vec::new(),
            deleted_bytes: 0,
            deferred: 0,
        }
    }
}

/// Last admission time of one complete file. Unknown or future times are treated as fresh.
fn age(path: &Path, now: SystemTime) -> Result<Option<Duration>> {
    let metadata = fs::symlink_metadata(path)?;
    if !metadata.is_file() {
        return Err(Error::Contract("asset directory entry type"));
    }
    Ok(metadata.modified().ok().and_then(|modified| now.duration_since(modified).ok()))
}

impl AssetStore {
    /// Mark duplicate uploads as fresh admissions. Only retention-enabled hosts select this, so
    /// other owners keep files whose metadata no retention policy reads.
    pub(crate) fn record_admissions(&mut self) {
        self.record_admissions = true;
    }

    pub(crate) const fn records_admissions(&self) -> bool {
        self.record_admissions
    }

    /// Preserve the selected restore cut, including rasters outside native references.
    pub(crate) fn retain_for_reopen(
        &mut self,
        assets: impl IntoIterator<Item = String>,
    ) -> Result<()> {
        let retained = assets.into_iter().collect::<BTreeSet<_>>();
        if retained.iter().any(|asset| !self.entries.contains_key(asset)) {
            return Err(Error::Contract("restored raster retention set differs"));
        }
        self.retained_for_reopen = retained;
        Ok(())
    }

    /// A duplicate upload is a new admission: sync a fresh modification time before the receipt.
    pub(super) fn touch_admission(&self, asset: &str) -> Result<()> {
        if !self.record_admissions {
            return Ok(());
        }
        let file = OpenOptions::new()
            .write(true)
            .open(self.root.join(format!("{}.asset", key(asset)?)))?;
        file.set_modified(SystemTime::now())?;
        file.sync_all()?;
        Ok(())
    }

    /// Plan, and with `policy.delete` remove, complete assets outside `retained` and the pins.
    /// `retained` must be the complete canonical set every recoverable state still references.
    /// # Errors
    /// Rejects invalid policy, poisoned stores, unexpected entries and I/O failures. A failure
    /// after the first removal fences this owner until reopen; every retained file stays.
    /// `before_removal` observes each removal before it happens; tests use it to interrupt.
    pub(crate) fn sweep_unreferenced_with(
        &mut self,
        retained: &BTreeSet<String>,
        policy: &AssetRetentionPolicy,
        now: SystemTime,
        before_removal: &mut dyn FnMut(&str) -> Result<()>,
    ) -> Result<AssetRetentionReport> {
        self.ready()?;
        policy.validate()?;
        for asset in retained {
            key(asset)?;
        }
        let mut report = AssetRetentionReport::empty(policy, now, self);
        report.referenced_missing =
            retained.iter().filter(|asset| !self.entries.contains_key(*asset)).count();
        for (asset, info) in &self.entries {
            if retained.contains(asset) {
                report.referenced += 1;
                continue;
            }
            if self.retained_for_reopen.contains(asset) || policy.pinned.contains(asset) {
                report.pinned += 1;
                continue;
            }
            match age(&self.root.join(format!("{}.asset", key(asset)?)), now)? {
                Some(age) if age >= policy.grace => {
                    report.candidates.push(AssetRetentionCandidate {
                        asset: asset.clone(),
                        bytes: info.bytes,
                        age_seconds: age.as_secs(),
                    });
                }
                _ => report.within_grace += 1,
            }
        }
        let selected = report.candidates.len().min(policy.max_deletions);
        report.deferred = report.candidates.len() - selected;
        if !policy.delete || selected == 0 {
            return Ok(report);
        }
        // Any failure from here on may leave a removal unsynced: fence until reopen.
        self.poisoned = true;
        for candidate in &report.candidates[..selected] {
            before_removal(&candidate.asset)?;
            let path = self.root.join(format!("{}.asset", key(&candidate.asset)?));
            // Recheck under the same exclusive owner: a newer admission keeps the file.
            if age(&path, now)?.is_none_or(|age| age < policy.grace) {
                continue;
            }
            fs::remove_file(&path)?;
            self.entries.remove(&candidate.asset);
            self.bytes -= candidate.bytes;
            report.deleted.push(candidate.asset.clone());
            report.deleted_bytes += candidate.bytes;
        }
        sync_directory(&self.root)?;
        self.poisoned = false;
        Ok(report)
    }
}
