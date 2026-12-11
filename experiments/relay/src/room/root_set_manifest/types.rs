//! Wire types of the replicated root-set manifest (`breditor/relay-root-set-manifest` V1).
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::BTreeMap;

/// Public identity of one explicitly enabled manifest in one exact durable room log.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RootSetManifestDescriptor {
    /// Distinct from the local `breditor/rich-root-set` checkpoint and its interchange.
    pub format: &'static str,
    /// Explicit manifest wire revision.
    pub format_version: u32,
    /// Set id the owner chose at activation; the hosting room is only its authority.
    pub set: String,
    /// Random lineage binding, not an account token or credential.
    pub binding: String,
}

/// One root: live roots in set order, detached ones retained with their metadata.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RootSetManifestRoot {
    /// Stable root id (`[A-Za-z][A-Za-z0-9_-]{0,63}`).
    pub root: String,
    /// Canonical decimal log sequence of the add that made this root live; a remove must name
    /// it, so a remove never cancels an add it did not observe (add-wins).
    pub added: String,
    /// Accessible label, if any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// Host attributes.
    pub attributes: BTreeMap<String, String>,
}

/// Whole manifest state; small enough (at most 1 MiB) to send whole on every change.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RootSetManifest {
    /// Exact enabled manifest.
    pub descriptor: RootSetManifestDescriptor,
    /// Canonical decimal sequence of the last applied record (the activation when none).
    pub revision: String,
    /// Live roots in set order.
    pub roots: Vec<RootSetManifestRoot>,
    /// Removed roots, by id. Their rooms are retained; an add re-attaches them.
    pub detached: Vec<RootSetManifestRoot>,
}

#[expect(clippy::option_option, reason = "an absent label keeps it, `null` clears it")]
fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
    input: D,
) -> Result<Option<Option<T>>, D::Error> {
    Option::<T>::deserialize(input).map(Some)
}

/// One manifest change. Every operation is idempotent: repeating it, or applying it after a
/// concurrent change made it moot, appends nothing and reports `applied: false`.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum RootSetManifestOperation {
    /// Make a root live immediately after `after` (first when `None`; last when `after` is not
    /// live). Re-adding a detached root replaces its label and attributes; adding a live root
    /// changes nothing.
    Add {
        /// Root id.
        root: String,
        /// Accessible label.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        label: Option<String>,
        /// Host attributes.
        #[serde(default)]
        attributes: BTreeMap<String, String>,
        /// Live anchor root.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        after: Option<String>,
    },
    /// Detach a live root whose current add is `observed`; a newer concurrent add wins.
    Remove {
        /// Root id.
        root: String,
        /// The `added` sequence the client saw.
        observed: String,
    },
    /// Move a live root immediately after `after` (first when `None`; last when `after` is not
    /// live). Concurrent moves resolve by relay order (last writer wins).
    Move {
        /// Root id.
        root: String,
        /// Live anchor root, never the moved root.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        after: Option<String>,
    },
    /// Last-writer-wins metadata per field: `label` absent keeps it, `null` clears it; each
    /// attribute value replaces that key, `null` deletes it, and unnamed keys are kept. Applies to
    /// detached roots too, so a later re-add of the same root sees it.
    SetAttributes {
        /// Root id.
        root: String,
        /// New label, `null` to clear, absent to keep.
        #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
        label: Option<Option<String>>,
        /// Per-key replacements and deletions.
        #[serde(default)]
        attributes: BTreeMap<String, Option<String>>,
    },
}

/// Outcome of one operation; the manifest is the state after it.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RootSetManifestAdmission {
    /// A record was durably appended. `false` for an idempotent repeat or a moot operation.
    pub applied: bool,
    /// Manifest after this operation.
    pub manifest: RootSetManifest,
}
