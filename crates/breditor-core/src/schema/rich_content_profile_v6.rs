//! Explicit rich V6 (`docs/RICH_LANGUAGE_V6.md`): the V5 grammar and rules, including the
//! `safeLinkV2` link policy, plus the V1 parity grammar slices. V6 is not frozen while
//! its slices land: each slice changes this specification and therefore V6's
//! fingerprint. V1–V5 specifications and fingerprints stay exact.
//!
//! Slice 1 (list markers): ordered lists admit `decimal-leading-zero` (code 6), bullet
//! lists an optional stored marker (`breditor/bullet-style`) and list items an optional
//! explicit ordinal (`breditor/list-item-value`); those three element kinds move to
//! persisted type revision 2.
use super::{PersistedTypeRevision, SchemaSpec};

/// Persisted type revision of `breditor/bullet-list`, `breditor/ordered-list` and
/// `breditor/list-item` in V6: they gain the list-marker properties.
const LIST_MARKER_REVISION: u32 = 2;

pub(super) fn specification(spec: SchemaSpec) -> SchemaSpec {
    let mut spec = super::rich_content_profile_v5::specification(spec);
    spec.rich_content_contract = Some(6);
    for element in &mut spec.elements {
        if matches!(
            element.kind.as_str(),
            "breditor/bullet-list" | "breditor/ordered-list" | "breditor/list-item"
        ) {
            element.revision = PersistedTypeRevision::try_new(LIST_MARKER_REVISION)
                .unwrap_or_else(|_| unreachable!("trusted nonzero list revision"));
        }
    }
    spec
}
