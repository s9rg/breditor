//! Exact manifest state in a materialized relay checkpoint, revalidated on restore.
use super::{
    MAX_ROOT_SET_MANIFEST_BYTES, MAX_ROOT_SET_MANIFEST_ENTRIES, MAX_ROOT_SET_MANIFEST_LIVE_ROOTS,
    ManifestState, StoredRoot, metadata,
};
use crate::{Error, Result};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(in crate::room) struct ManifestCheckpoint {
    binding: String,
    set: String,
    enabled_at: u64,
    revision: u64,
    roots: BTreeMap<String, StoredRoot>,
    order: Vec<String>,
}

impl ManifestCheckpoint {
    pub(in crate::room) fn capture(state: &ManifestState) -> Self {
        Self {
            binding: state.binding.clone(),
            set: state.set.clone(),
            enabled_at: state.enabled_at,
            revision: state.revision,
            roots: state.roots.clone(),
            order: state.order.clone(),
        }
    }

    /// Restore a checkpoint taken before log sequence `end`.
    pub(in crate::room) fn restore(self, end: u64) -> Result<ManifestState> {
        let bounds = || Error::Contract("relay checkpoint root set manifest");
        let mut state = ManifestState::new(&self.binding, &self.set, self.enabled_at)?;
        if self.enabled_at == 0
            || self.revision < self.enabled_at
            || self.revision >= end
            || self.roots.len() > MAX_ROOT_SET_MANIFEST_ENTRIES
            || self.order.len() > MAX_ROOT_SET_MANIFEST_LIVE_ROOTS
        {
            return Err(bounds());
        }
        for (root, stored) in &self.roots {
            metadata(root, stored.label.as_ref(), &stored.attributes)?;
            if stored.added <= self.enabled_at || stored.added > self.revision {
                return Err(bounds());
            }
        }
        let live: BTreeSet<&String> =
            self.roots.iter().filter(|(_, stored)| stored.live).map(|(root, _)| root).collect();
        let ordered: BTreeSet<&String> = self.order.iter().collect();
        if ordered.len() != self.order.len() || ordered != live {
            return Err(bounds());
        }
        state.revision = self.revision;
        state.roots = self.roots;
        state.order = self.order;
        if state.bytes() > MAX_ROOT_SET_MANIFEST_BYTES {
            return Err(bounds());
        }
        Ok(state)
    }
}
