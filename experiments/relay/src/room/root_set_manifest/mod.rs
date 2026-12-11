//! Opt-in replicated root-set manifest (`breditor/relay-root-set-manifest` V1), sharing the
//! hosting room's ordered durable log. See `docs/ROOT_SET_MANIFEST.md`.
//!
//! A shared multi-root set is one room per root; one of those rooms (or a dedicated one) hosts the
//! set's manifest: which roots are live, in what order, and each root's label and attributes. The
//! relay serializes every operation in log order, so concurrent clients converge on the relay's
//! state: membership is add-wins (a remove names the add it observed and never cancels a newer
//! one), and order, labels and attributes are last-writer-wins by relay order. Removed roots stay
//! as detached entries with their metadata; their rooms are retained.
//!
//! Authority is the hosting room's: the owner enables the manifest, readers read it, editors
//! change it. Each change is validated and applied to a candidate before anything is appended; a
//! change that would do nothing appends nothing.
mod checkpoint;
#[cfg(test)]
mod tests;
mod types;
use super::Room;
use crate::{Error, Result, credentials, log::Event};
use breditor_core::rich_content::root_set::{RICH_ROOTS_MAX, RichRootId, RichRootMeta};
pub(in crate::room) use checkpoint::ManifestCheckpoint;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
pub use types::*;

/// Most live roots, matching the local root-set limit.
pub const MAX_ROOT_SET_MANIFEST_LIVE_ROOTS: usize = RICH_ROOTS_MAX;
/// Most entries ever, live and detached together (detached roots are never purged).
pub const MAX_ROOT_SET_MANIFEST_ENTRIES: usize = 256;
/// Most manifest metadata bytes: ids, labels, attribute keys and values, 24 bytes per entry.
pub const MAX_ROOT_SET_MANIFEST_BYTES: usize = 1024 * 1024;
/// Most bytes of one serialized operation.
pub const MAX_ROOT_SET_MANIFEST_OPERATION_BYTES: usize = 64 * 1024;
const FORMAT: &str = "breditor/relay-root-set-manifest";
const ENTRY_OVERHEAD: usize = 24;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StoredRoot {
    added: u64,
    live: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    label: Option<String>,
    attributes: BTreeMap<String, String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct ManifestState {
    binding: String,
    set: String,
    enabled_at: u64,
    revision: u64,
    roots: BTreeMap<String, StoredRoot>,
    /// Live roots only, in set order.
    order: Vec<String>,
}

fn root_id(value: &str) -> Result<()> {
    RichRootId::try_new(value).map(drop).map_err(|_| Error::Contract("root set manifest root id"))
}
fn metadata(
    root: &str,
    label: Option<&String>,
    attributes: &BTreeMap<String, String>,
) -> Result<()> {
    let id = RichRootId::try_new(root).map_err(|_| Error::Contract("root set manifest root id"))?;
    RichRootMeta::try_new(id, label.cloned(), attributes.clone())
        .map(drop)
        .map_err(|_| Error::Contract("root set manifest root metadata"))
}

impl ManifestState {
    fn new(binding: &str, set: &str, enabled_at: u64) -> Result<Self> {
        credentials::hash(binding)?;
        RichRootId::try_new(set).map_err(|_| Error::Contract("root set manifest set id"))?;
        Ok(Self {
            binding: binding.into(),
            set: set.into(),
            enabled_at,
            revision: enabled_at,
            roots: BTreeMap::new(),
            order: Vec::new(),
        })
    }

    fn bytes(&self) -> usize {
        self.roots
            .iter()
            .map(|(root, stored)| {
                ENTRY_OVERHEAD
                    + root.len()
                    + stored.label.as_ref().map_or(0, String::len)
                    + stored.attributes.iter().map(|(k, v)| k.len() + v.len()).sum::<usize>()
            })
            .sum()
    }

    /// Insert a live root right after `after`, first for `None`, last when `after` is not live.
    fn place(&mut self, root: &str, after: Option<&str>) {
        let index = after.map_or(0, |anchor| {
            self.order.iter().position(|r| r == anchor).map_or(self.order.len(), |i| i + 1)
        });
        self.order.insert(index, root.to_owned());
    }

    /// Apply one operation as record `sequence`. `Ok(false)` changes nothing.
    fn apply(&mut self, operation: &RootSetManifestOperation, sequence: u64) -> Result<bool> {
        let changed = match operation {
            RootSetManifestOperation::Add { root, label, attributes, after } => {
                metadata(root, label.as_ref(), attributes)?;
                if let Some(after) = after {
                    root_id(after)?;
                }
                match self.roots.get(root) {
                    Some(stored) if stored.live => false,
                    existing => {
                        if existing.is_none() && self.roots.len() >= MAX_ROOT_SET_MANIFEST_ENTRIES {
                            return Err(Error::Contract("root set manifest entry budget"));
                        }
                        if self.order.len() >= MAX_ROOT_SET_MANIFEST_LIVE_ROOTS {
                            return Err(Error::Contract("root set manifest live root budget"));
                        }
                        let stored = StoredRoot {
                            added: sequence,
                            live: true,
                            label: label.clone(),
                            attributes: attributes.clone(),
                        };
                        self.roots.insert(root.clone(), stored);
                        self.place(root, after.as_deref());
                        true
                    }
                }
            }
            RootSetManifestOperation::Remove { root, observed } => {
                root_id(root)?;
                let observed = observed
                    .parse::<u64>()
                    .ok()
                    .filter(|value| value.to_string() == *observed)
                    .ok_or(Error::Contract("root set manifest observed add"))?;
                let stored = self
                    .roots
                    .get_mut(root)
                    .ok_or(Error::Contract("root set manifest unknown root"))?;
                // Add-wins: a remove cancels only the add it observed.
                if stored.live && stored.added == observed {
                    stored.live = false;
                    self.order.retain(|r| r != root);
                    true
                } else {
                    false
                }
            }
            RootSetManifestOperation::Move { root, after } => {
                root_id(root)?;
                if let Some(after) = after {
                    root_id(after)?;
                    if after == root {
                        return Err(Error::Contract("root set manifest moves a root after itself"));
                    }
                }
                let stored = self
                    .roots
                    .get(root)
                    .ok_or(Error::Contract("root set manifest unknown root"))?;
                if stored.live {
                    let before = self.order.clone();
                    self.order.retain(|r| r != root);
                    self.place(root, after.as_deref());
                    self.order != before
                } else {
                    false
                }
            }
            RootSetManifestOperation::SetAttributes { root, label, attributes } => {
                root_id(root)?;
                let stored = self
                    .roots
                    .get_mut(root)
                    .ok_or(Error::Contract("root set manifest unknown root"))?;
                let mut next = stored.clone();
                if let Some(label) = label {
                    next.label.clone_from(label);
                }
                for (key, value) in attributes {
                    root_id(key)?;
                    match value {
                        Some(value) => next.attributes.insert(key.clone(), value.clone()),
                        None => next.attributes.remove(key),
                    };
                }
                metadata(root, next.label.as_ref(), &next.attributes)?;
                if next == *stored {
                    false
                } else {
                    *stored = next;
                    true
                }
            }
        };
        if changed {
            if self.bytes() > MAX_ROOT_SET_MANIFEST_BYTES {
                return Err(Error::Contract("root set manifest byte budget"));
            }
            self.revision = sequence;
        }
        Ok(changed)
    }

    fn row(root: &str, stored: &StoredRoot) -> RootSetManifestRoot {
        RootSetManifestRoot {
            root: root.into(),
            added: stored.added.to_string(),
            label: stored.label.clone(),
            attributes: stored.attributes.clone(),
        }
    }
}

impl Room {
    fn root_set_manifest_state(&self) -> Result<&ManifestState> {
        self.log.ready()?;
        self.root_set_manifest.as_ref().ok_or(Error::Contract("root set manifest V1 not enabled"))
    }

    /// Owner-only: host the manifest of set `set` in this room, once. Repeating the same set
    /// returns the existing descriptor; another set is refused.
    /// # Errors
    /// Rejects non-owners, invalid set ids, a different set and uncertain storage.
    pub fn enable_root_set_manifest(
        &mut self,
        principal: &str,
        set: &str,
    ) -> Result<RootSetManifestDescriptor> {
        self.reader(principal)?;
        if principal != self.owner {
            return Err(Error::Permission);
        }
        match &self.root_set_manifest {
            Some(state) if state.set != set => {
                return Err(Error::Contract("root set manifest hosts another set"));
            }
            Some(_) => {}
            None => {
                let binding = credentials::issue()?;
                let mut state = ManifestState::new(&binding, set, 0)?;
                state.enabled_at = self.log.append(Event::EnableRootSetManifestV1 {
                    actor: principal.into(),
                    binding,
                    set: set.into(),
                })?;
                state.revision = state.enabled_at;
                self.root_set_manifest = Some(state);
            }
        }
        self.root_set_manifest_descriptor(principal)
    }

    /// Manifest identity under current read permission.
    /// # Errors
    /// Rejects denied readers, a disabled manifest and unavailable storage.
    pub fn root_set_manifest_descriptor(
        &self,
        principal: &str,
    ) -> Result<RootSetManifestDescriptor> {
        self.reader(principal)?;
        let state = self.root_set_manifest_state()?;
        Ok(RootSetManifestDescriptor {
            format: FORMAT,
            format_version: 1,
            set: state.set.clone(),
            binding: state.binding.clone(),
        })
    }

    /// Whether the owner enabled a manifest here, under current read permission.
    /// # Errors
    /// Rejects denied readers and unavailable storage.
    pub fn root_set_manifest_enabled(&self, principal: &str) -> Result<bool> {
        self.reader(principal)?;
        Ok(self.root_set_manifest.is_some())
    }

    /// Whether `principal` may change the manifest now; never a cached or payload role.
    /// # Errors
    /// Rejects denied readers, a disabled manifest and unavailable storage.
    pub fn root_set_manifest_can_edit(&self, principal: &str) -> Result<bool> {
        self.root_set_manifest_descriptor(principal)?;
        match self.editor(principal) {
            Ok(()) => Ok(true),
            Err(Error::Permission) => Ok(false),
            Err(error) => Err(error),
        }
    }

    /// The whole manifest under current read permission.
    /// # Errors
    /// Rejects denied readers, a disabled manifest and unavailable storage.
    pub fn root_set_manifest(&self, principal: &str) -> Result<RootSetManifest> {
        let descriptor = self.root_set_manifest_descriptor(principal)?;
        let state = self.root_set_manifest_state()?;
        let roots = state
            .order
            .iter()
            .map(|root| {
                state
                    .roots
                    .get(root)
                    .map(|stored| ManifestState::row(root, stored))
                    .ok_or(Error::NeedsRecovery)
            })
            .collect::<Result<_>>()?;
        let detached = state
            .roots
            .iter()
            .filter(|(_, stored)| !stored.live)
            .map(|(root, stored)| ManifestState::row(root, stored))
            .collect();
        Ok(RootSetManifest { descriptor, revision: state.revision.to_string(), roots, detached })
    }

    /// Apply one operation under current editor permission. The operation is validated and applied
    /// to a candidate first; only a change is appended (and synced) before it becomes visible.
    /// # Errors
    /// Rejects non-editors, a wrong binding, invalid or oversized operations, unknown roots,
    /// budgets and uncertain storage, all before anything is appended.
    pub fn apply_root_set_manifest(
        &mut self,
        principal: &str,
        binding: &str,
        operation: &RootSetManifestOperation,
    ) -> Result<RootSetManifestAdmission> {
        self.editor(principal)?;
        let state = self.root_set_manifest_state()?;
        if state.binding != binding {
            return Err(Error::Contract("root set manifest binding"));
        }
        if serde_json::to_vec(operation)?.len() > MAX_ROOT_SET_MANIFEST_OPERATION_BYTES {
            return Err(Error::Contract("root set manifest operation byte budget"));
        }
        let (sequence, _) = self.log.append_cut()?;
        let mut candidate = state.clone();
        if !candidate.apply(operation, sequence)? {
            return Ok(RootSetManifestAdmission {
                applied: false,
                manifest: self.root_set_manifest(principal)?,
            });
        }
        let appended = self.log.append(Event::ApplyRootSetManifestV1 {
            principal: principal.into(),
            operation: operation.clone(),
        })?;
        if appended != sequence {
            self.log.invalidate();
            return Err(Error::NeedsRecovery);
        }
        self.root_set_manifest = Some(candidate);
        Ok(RootSetManifestAdmission { applied: true, manifest: self.root_set_manifest(principal)? })
    }

    /// Rebuild the manifest in original log order under the roles in force at each record.
    pub(in crate::room) fn replay_root_set_manifest(
        &mut self,
        sequence: u64,
        event: Event,
    ) -> Result<()> {
        match event {
            Event::EnableRootSetManifestV1 { actor, binding, set } => {
                if actor != self.owner || self.root_set_manifest.is_some() {
                    return Err(Error::Contract("root set manifest activation lineage"));
                }
                self.root_set_manifest = Some(ManifestState::new(&binding, &set, sequence)?);
            }
            Event::ApplyRootSetManifestV1 { principal, operation } => {
                self.editor(&principal)?;
                let state = self
                    .root_set_manifest
                    .as_mut()
                    .ok_or(Error::Contract("root set manifest record before activation"))?;
                if !state.apply(&operation, sequence)? {
                    return Err(Error::Contract(
                        "durable root set manifest record changed nothing",
                    ));
                }
            }
            _ => return Err(Error::Contract("unexpected root set manifest replay record")),
        }
        Ok(())
    }
}
