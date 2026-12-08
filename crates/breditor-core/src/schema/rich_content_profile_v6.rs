//! Explicit rich V6 (`docs/RICH_LANGUAGE_V6.md`): the V5 grammar and rules, including the
//! `safeLinkV2` link policy, plus the V1 parity grammar slices. V6 is not frozen while
//! its slices land: each slice changes this specification and therefore V6's
//! fingerprint. V1–V5 specifications and fingerprints stay exact.
//!
//! Slice 1 (list markers): ordered lists admit `decimal-leading-zero` (code 6), bullet
//! lists an optional stored marker (`breditor/bullet-style`) and list items an optional
//! explicit ordinal (`breditor/list-item-value`); those three element kinds move to
//! persisted type revision 2.
//!
//! Slice 14 (mention kinds and prefixes): the `breditor/mention` format admits an open kind
//! token and a required stored prefix (persisted type revision 2 of the format).
use super::{DeclarationOwner, InlineFormatSpec, PersistedTypeRevision, SchemaSpec};
use crate::{
    extension::{
        InlineFormatPropertyContractV1, InlineFormatPropertySpecV1, InlineFormatPropertyTypeV1,
        PropertyPresenceV1,
    },
    identity::QualifiedName,
};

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
    for format in &mut spec.inline_formats {
        if format.kind.as_str() == crate::rich_content::RICH_MENTION_FORMAT {
            *format = mention_format_v6();
        }
    }
    spec
}

/// V6 mention: four required strings; the open kind grammar, the prefix grammar and the
/// whole-unit immutability law are sealed V6 rich rules checked by validation.
fn mention_format_v6() -> InlineFormatSpec {
    use crate::rich_content::mention;
    let kind = QualifiedName::from_known_static(mention::RICH_MENTION_FORMAT);
    let string = |minimum, maximum| {
        InlineFormatPropertyTypeV1::try_string(minimum, maximum)
            .unwrap_or_else(|_| unreachable!("trusted mention bounds"))
    };
    let property = |name, value_type| {
        InlineFormatPropertySpecV1::new(
            QualifiedName::from_known_static(name),
            PropertyPresenceV1::Required,
            value_type,
        )
    };
    let contract = InlineFormatPropertyContractV1::new_core(
        kind.clone(),
        vec![
            property(
                mention::RICH_MENTION_ID_PROPERTY,
                string(1, mention::RICH_MENTION_ID_MAX_BYTES),
            ),
            property(
                mention::RICH_MENTION_KIND_PROPERTY,
                string(1, mention::RICH_MENTION_KIND_MAX_BYTES_V6),
            ),
            property(
                mention::RICH_MENTION_LABEL_PROPERTY,
                string(1, mention::RICH_MENTION_LABEL_MAX_BYTES),
            ),
            property(
                mention::RICH_MENTION_PREFIX_PROPERTY,
                string(1, mention::RICH_MENTION_PREFIX_MAX_BYTES),
            ),
        ],
    );
    InlineFormatSpec {
        kind,
        owner: DeclarationOwner::Breditor,
        revision: PersistedTypeRevision::try_new(2)
            .unwrap_or_else(|_| unreachable!("trusted nonzero mention revision")),
        property_contract: Some(contract),
    }
}
