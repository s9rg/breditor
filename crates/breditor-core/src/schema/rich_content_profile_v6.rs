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
//! Slice 3 (skip-level list items): a list item may be a skip item whose only child is one
//! bullet or ordered list (persisted type revision 3 of `breditor/list-item`).
//! Slice 11 (contents block): the root flow additionally admits an atomic, content-free
//! `breditor/table-of-contents` block (persisted type revision 1) with an optional
//! `max-level` 1–6 checked by validation; its entries are derived, never stored.
//!
//! Slice 12 (embeds): every flow group that admits a horizontal rule additionally admits an
//! atomic, content-free `breditor/embed` (persisted type revision 1) whose closed kind and
//! canonical data are checked by validation.
//!
//! Slice 8 (inline bookmarks): the native `breditor/bookmark-anchor` inline format with one
//! required `breditor/name` in the V4 bookmark grammar; a name is a block bookmark or an
//! inline anchor, never both (checked by validation).
//! Slice 15 (custom block kinds): wherever an embed is admitted, an atomic, content-free
//! `breditor/custom-block` (persisted type revision 1) whose opaque kind, revision, canonical
//! attributes and fallback are checked by validation.
//!
//! Slice 9 (inline editable exceptions): the native `breditor/editable-range` inline format
//! with one required `breditor/range-id` (the content-identity grammar, checked by
//! validation); a span is each maximal stretch of runs carrying one id.
//!
//! Slice 13 (document title): the root's children gain a leading optional group of at
//! most one `breditor/document-title` plain-text block (persisted type revision 1); its
//! plain-text, line-break and byte laws are sealed V6 rich rules checked by validation.
//!
//! Slice 7 (per-run text direction): a new inline format `breditor/text-direction` with one
//! required integer `breditor/direction` (1 ltr, 2 rtl), independent of text language.
//!
//! Slice 16 (HTML comments): every flow group that admits a horizontal rule also admits an
//! atomic `breditor/html-comment` block (persisted type revision 1) whose required
//! `comment-text` follows the sealed V6 comment data law, and a new inline format
//! `breditor/html-comment-anchor` (identity, placement, comment data) carries comments
//! inside text.
//!
//! Slice 4 (table and cell presentation): `breditor/table` and `breditor/table-cell` move to
//! persisted type revision 2 and admit closed presentation tokens (`caption-side`,
//! `table-border`, `table-background`, `table-width`; `cell-vertical-align`, `cell-fill`,
//! `cell-padding`) checked by validation.
//! Slice 17 (General HTML Support): a `breditor/html-block` container (persisted type
//! revision 1) with a quote's container flow, admitted wherever a quote is (and inside
//! itself); a new inline format `breditor/html-inline` with one required
//! `breditor/html-stack`; the optional `breditor/html-attributes` on carriers and the
//! sealed element, attribute and style laws are V6 rich rules checked by validation.
//!
//! Slice 6 (image layout): `breditor/image` moves to persisted type revision 3 and admits
//! the closed `image-layout` token (1 block, 2 wrap-start, 3 wrap-end, 4 inline) checked by
//! validation.
//!
//! Slice 18 (rich footnotes and endnotes): a new inline format `breditor/note-reference`
//! (required note identity and kind) and a trailing optional root group of at most one
//! `breditor/notes` container (persisted type revision 1) of `breditor/note` blocks whose
//! children are a quote's container flow without tables; the identity, kind, container
//! identity and uniqueness laws are sealed V6 rich rules checked by validation.
//!
//! Slice 19 (merge fields and template slots): a new inline format `breditor/merge-field`
//! (required name and label, optional default) and a `breditor/template-slot` container
//! (persisted type revision 1) with a quote's container flow, admitted wherever a quote is;
//! the name, label and value laws, unique slot names, no nested slots and the whole-unit law
//! are sealed V6 rich rules checked by validation.
//! Slice 21 (whiteboards): the root, quote, section and HTML block flows admit a
//! `breditor/whiteboard` (persisted type revision 1) holding only `breditor/whiteboard-object`
//! children (revision 1, plain text children); the board value law, its bounds and the
//! 64-board document limit are checked by validation.
//!
//! Slice 5 (layout and nested tables): `breditor/table` admits `table-role` (1 data, 2 layout;
//! a layout table has no header cells) and `breditor/table-cell` admits a table in its flow,
//! two tables deep (both within type revision 2, which V6 introduced in slice 4).
//!
//! Slice 10 (running header, footer and page fields): `breditor/document` moves to persisted
//! type revision 2 and admits the optional root properties `page-header`, `page-footer`,
//! `page-first-different` (`true`) and, only with that flag, `page-first-header` and
//! `page-first-footer`; the running-text law is checked by validation.
//!
//! Slice 14 (mention kinds and prefixes): the `breditor/mention` format admits an open kind
//! token and a required stored prefix (persisted type revision 2 of the format).
use super::{
    ChildConstraint, ChildKind, DeclarationOwner, ElementSpec, InlineFormatSpec,
    PersistedTypeRevision, SchemaSpec,
};
use crate::schema::child_grammar::ChildGroup;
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

/// Persisted type revision of `breditor/list-item` in V6 from slice 3: it gains the
/// skip-item shape (only child one nested list; a sealed V6 rich rule).
const SKIP_ITEM_REVISION: u32 = 3;

/// Persisted type revision of `breditor/table` and `breditor/table-cell` in V6 from slice 4:
/// they gain the closed presentation properties.
const TABLE_PRESENTATION_REVISION: u32 = 2;

/// Persisted type revision of `breditor/image` in V6 from slice 6: it gains the closed
/// `image-layout` property (V4 introduced revision 2 with image links).
const IMAGE_LAYOUT_REVISION: u32 = 3;

/// Persisted type revision of `breditor/document` in V6 from slice 10: the root gains the
/// running page content properties.
const PAGE_RUNNING_REVISION: u32 = 2;

/// Slice 10: the root's persisted revision records the running page content properties.
fn page_running(spec: &mut SchemaSpec) {
    for element in &mut spec.elements {
        if element.kind.as_str() == "breditor/document" {
            element.revision = PersistedTypeRevision::try_new(PAGE_RUNNING_REVISION)
                .unwrap_or_else(|_| unreachable!("trusted nonzero document revision"));
        }
    }
}

pub(super) fn specification(spec: SchemaSpec) -> SchemaSpec {
    let mut spec = super::rich_content_profile_v5::specification(spec);
    spec.rich_content_contract = Some(6);
    for element in &mut spec.elements {
        if matches!(
            element.kind.as_str(),
            "breditor/bullet-list" | "breditor/ordered-list" | "breditor/list-item"
        ) {
            // Slice 3: a list item may also be a skip item, so its revision moves again.
            let revision = if element.kind.as_str() == "breditor/list-item" {
                SKIP_ITEM_REVISION
            } else {
                LIST_MARKER_REVISION
            };
            element.revision = PersistedTypeRevision::try_new(revision)
                .unwrap_or_else(|_| unreachable!("trusted nonzero list revision"));
        }
    }
    // Slice 4: tables and cells gain the presentation properties.
    for element in &mut spec.elements {
        if matches!(element.kind.as_str(), "breditor/table" | "breditor/table-cell") {
            element.revision = PersistedTypeRevision::try_new(TABLE_PRESENTATION_REVISION)
                .unwrap_or_else(|_| unreachable!("trusted nonzero table revision"));
        }
    }
    // Slice 6: images gain the layout property.
    for element in &mut spec.elements {
        if element.kind.as_str() == "breditor/image" {
            element.revision = PersistedTypeRevision::try_new(IMAGE_LAYOUT_REVISION)
                .unwrap_or_else(|_| unreachable!("trusted nonzero image revision"));
        }
    }
    // Slice 10: the root gains running page content.
    page_running(&mut spec);
    // Slice 5: a table cell admits a table (nesting depth is a validation law).
    let table = ChildKind::Element(super::rich_content_profile::name("table"));
    for element in &mut spec.elements {
        if element.kind.as_str() == "breditor/table-cell"
            && let Some(flow) = element.children.groups.last_mut()
            && !flow.kinds.contains(&table)
        {
            flow.kinds.push(table.clone());
        }
    }
    let contents = super::rich_content_profile::name("table-of-contents");
    for element in &mut spec.elements {
        if element.kind.as_str() == "breditor/document"
            && let Some(flow) = element.children.groups.last_mut()
        {
            flow.kinds.push(ChildKind::Element(contents.clone()));
        }
    }
    spec.elements.push(ElementSpec {
        kind: contents,
        owner: DeclarationOwner::Breditor,
        revision: PersistedTypeRevision::one(),
        allows_properties: true,
        property_contract: None,
        allows_entity_id: false,
        children: ChildConstraint::repeated(ChildKind::Text, 0, Some(0)),
    });
    // Slice 12: an embed is admitted wherever a horizontal rule is.
    admit_atom_beside_rule(&mut spec, "embed");
    // Slice 15: a custom block is admitted wherever an embed is.
    admit_atom_beside_rule(&mut spec, "custom-block");
    let title = super::rich_content_profile::name("document-title");
    for element in &mut spec.elements {
        if element.kind.as_str() == "breditor/document" {
            element.children.groups.insert(
                0,
                ChildGroup {
                    kinds: vec![ChildKind::Element(title.clone())],
                    minimum: 0,
                    maximum: Some(1),
                },
            );
        }
    }
    spec.elements.push(ElementSpec {
        kind: title,
        owner: DeclarationOwner::Breditor,
        revision: PersistedTypeRevision::one(),
        allows_properties: true,
        property_contract: None,
        allows_entity_id: false,
        children: ChildConstraint::repeated(ChildKind::Text, 0, None),
    });
    for format in &mut spec.inline_formats {
        if format.kind.as_str() == crate::rich_content::RICH_MENTION_FORMAT {
            *format = mention_format_v6();
        }
    }
    spec.inline_formats.push(text_direction_format());
    // Slice 16: an atomic block comment wherever a horizontal rule is admitted (the root and
    // every container flow), and the inline comment anchor format.
    admit_atom_beside_rule(&mut spec, "html-comment");
    spec.inline_formats.push(html_comment_anchor_format());
    admit_html_block(&mut spec);
    spec.inline_formats.push(html_inline_format());
    admit_notes(&mut spec);
    admit_whiteboards(&mut spec);
    spec.inline_formats.push(note_reference_format());
    admit_template_slot(&mut spec);
    spec.inline_formats.push(merge_field_format());
    spec.inline_formats.push(inline_math_format());
    spec.inline_formats.push(editable_range_format());
    spec.inline_formats.push(bookmark_anchor_format());
    spec
}

/// Slice 21: a board in the root flow and in quote, section and HTML block flows (never in a
/// table cell, list item, note body or another board). Its children are only board objects, and
/// an object's children are its plain text (the value law checks kinds, fields and bounds).
fn admit_whiteboards(spec: &mut SchemaSpec) {
    let name = super::rich_content_profile::name;
    let board = name("whiteboard");
    let paragraph = ChildKind::Element(name("paragraph"));
    for element in &mut spec.elements {
        if matches!(
            element.kind.as_str(),
            "breditor/document"
                | "breditor/blockquote"
                | "breditor/details"
                | "breditor/html-block"
        ) {
            for group in &mut element.children.groups {
                if group.kinds.contains(&paragraph) {
                    group.kinds.push(ChildKind::Element(board.clone()));
                }
            }
        }
    }
    for (local, children) in [
        (
            "whiteboard",
            ChildConstraint::repeated(
                ChildKind::Element(name("whiteboard-object")),
                0,
                // `RICH_WHITEBOARD_OBJECTS`.
                Some(2000),
            ),
        ),
        ("whiteboard-object", ChildConstraint::repeated(ChildKind::Text, 0, None)),
    ] {
        spec.elements.push(ElementSpec {
            kind: name(local),
            owner: DeclarationOwner::Breditor,
            revision: PersistedTypeRevision::one(),
            allows_properties: true,
            property_contract: None,
            allows_entity_id: false,
            children,
        });
    }
}

/// Slice 18: the trailing notes container and its note bodies (a quote's flow without
/// tables, so after the slice 17 HTML block joins the quote flow).
fn admit_notes(spec: &mut SchemaSpec) {
    let name = super::rich_content_profile::name;
    let table = ChildKind::Element(name("table"));
    let mut body = spec
        .elements
        .iter()
        .find(|element| element.kind.as_str() == "breditor/blockquote")
        .map_or_else(|| unreachable!("V2+ declares the quote"), |element| element.children.clone());
    for group in &mut body.groups {
        group.kinds.retain(|kind| kind != &table);
    }
    for element in &mut spec.elements {
        if element.kind.as_str() == "breditor/document" {
            element.children.groups.push(ChildGroup {
                kinds: vec![ChildKind::Element(name("notes"))],
                minimum: 0,
                maximum: Some(1),
            });
        }
    }
    for (local, children) in [
        ("notes", ChildConstraint::repeated(ChildKind::Element(name("note")), 0, None)),
        ("note", body),
    ] {
        spec.elements.push(ElementSpec {
            kind: name(local),
            owner: DeclarationOwner::Breditor,
            revision: PersistedTypeRevision::one(),
            allows_properties: true,
            property_contract: None,
            allows_entity_id: false,
            children,
        });
    }
}

/// Slice 18: a note reference, one required identity and one required kind (1–2).
fn note_reference_format() -> InlineFormatSpec {
    use crate::{document::PropertyInteger, rich_content::notes};
    let kind = QualifiedName::from_known_static(notes::RICH_NOTE_REFERENCE_FORMAT);
    let bound = |value| {
        PropertyInteger::try_new(value).unwrap_or_else(|_| unreachable!("trusted note kind"))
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
                notes::RICH_NOTE_ID_PROPERTY,
                InlineFormatPropertyTypeV1::try_string(1, notes::RICH_NOTE_ID_MAX_BYTES)
                    .unwrap_or_else(|_| unreachable!("trusted note id bounds")),
            ),
            property(
                notes::RICH_NOTE_KIND_PROPERTY,
                InlineFormatPropertyTypeV1::try_integer(Some(bound(1)), Some(bound(2)))
                    .unwrap_or_else(|_| unreachable!("trusted note kind bounds")),
            ),
        ],
    );
    InlineFormatSpec {
        kind,
        owner: DeclarationOwner::Breditor,
        revision: PersistedTypeRevision::one(),
        property_contract: Some(contract),
    }
}

/// Slice 19: a template slot has a quote's children and is admitted wherever a quote is
/// (after the notes, so a note body admits it too); slots never nest, which validation checks.
fn admit_template_slot(spec: &mut SchemaSpec) {
    let quote = ChildKind::Element(super::rich_content_profile::name("blockquote"));
    let kind = super::rich_content_profile::name("template-slot");
    let children = spec
        .elements
        .iter()
        .find(|element| element.kind.as_str() == "breditor/blockquote")
        .map_or_else(|| unreachable!("V2+ declares the quote"), |element| element.children.clone());
    spec.elements.push(ElementSpec {
        kind: kind.clone(),
        owner: DeclarationOwner::Breditor,
        revision: PersistedTypeRevision::one(),
        allows_properties: true,
        property_contract: None,
        allows_entity_id: false,
        children,
    });
    for element in &mut spec.elements {
        for group in &mut element.children.groups {
            if group.kinds.contains(&quote) {
                group.kinds.push(ChildKind::Element(kind.clone()));
            }
        }
    }
}

/// Slice 19: a merge field, a required name and label and an optional default; the name
/// token, the plain label and value laws and the whole-unit law are V6 rich rules checked by
/// validation.
fn merge_field_format() -> InlineFormatSpec {
    use crate::rich_content::templates;
    let kind = QualifiedName::from_known_static(templates::RICH_MERGE_FIELD_FORMAT);
    let string = |minimum, maximum| {
        InlineFormatPropertyTypeV1::try_string(minimum, maximum)
            .unwrap_or_else(|_| unreachable!("trusted merge field bounds"))
    };
    let property = |name, presence, value_type| {
        InlineFormatPropertySpecV1::new(
            QualifiedName::from_known_static(name),
            presence,
            value_type,
        )
    };
    let contract = InlineFormatPropertyContractV1::new_core(
        kind.clone(),
        vec![
            property(
                templates::RICH_FIELD_DEFAULT_PROPERTY,
                PropertyPresenceV1::Optional,
                string(0, templates::RICH_FIELD_DEFAULT_MAX_BYTES),
            ),
            property(
                templates::RICH_FIELD_LABEL_PROPERTY,
                PropertyPresenceV1::Required,
                string(1, templates::RICH_FIELD_LABEL_MAX_BYTES),
            ),
            property(
                templates::RICH_FIELD_NAME_PROPERTY,
                PropertyPresenceV1::Required,
                string(1, templates::RICH_FIELD_NAME_MAX_BYTES),
            ),
        ],
    );
    InlineFormatSpec {
        kind,
        owner: DeclarationOwner::Breditor,
        revision: PersistedTypeRevision::one(),
        property_contract: Some(contract),
    }
}

/// V6 slice 12: inline math, one required bounded source string; the single-line rule and the
/// whole-unit immutability law are sealed V6 rich rules checked by validation.
fn inline_math_format() -> InlineFormatSpec {
    use crate::rich_content::inline_math;
    let kind = QualifiedName::from_known_static(inline_math::RICH_INLINE_MATH_FORMAT);
    let value_type =
        InlineFormatPropertyTypeV1::try_string(1, inline_math::RICH_INLINE_MATH_SOURCE_BYTES)
            .unwrap_or_else(|_| unreachable!("trusted inline math bounds"));
    let contract = InlineFormatPropertyContractV1::new_core(
        kind.clone(),
        vec![InlineFormatPropertySpecV1::new(
            QualifiedName::from_known_static(inline_math::RICH_INLINE_MATH_SOURCE_PROPERTY),
            PropertyPresenceV1::Required,
            value_type,
        )],
    );
    InlineFormatSpec {
        kind,
        owner: DeclarationOwner::Breditor,
        revision: PersistedTypeRevision::one(),
        property_contract: Some(contract),
    }
}

/// Slice 17: an HTML block has a quote's children and is admitted wherever a quote is,
/// including inside itself.
fn admit_html_block(spec: &mut SchemaSpec) {
    let quote = ChildKind::Element(super::rich_content_profile::name("blockquote"));
    let kind = super::rich_content_profile::name("html-block");
    let children = spec
        .elements
        .iter()
        .find(|element| element.kind.as_str() == "breditor/blockquote")
        .map_or_else(|| unreachable!("V2+ declares the quote"), |element| element.children.clone());
    spec.elements.push(ElementSpec {
        kind: kind.clone(),
        owner: DeclarationOwner::Breditor,
        revision: PersistedTypeRevision::one(),
        allows_properties: true,
        property_contract: None,
        allows_entity_id: false,
        children,
    });
    for element in &mut spec.elements {
        for group in &mut element.children.groups {
            if group.kinds.contains(&quote) {
                group.kinds.push(ChildKind::Element(kind.clone()));
            }
        }
    }
}

fn html_inline_format() -> InlineFormatSpec {
    use crate::rich_content::{
        RICH_HTML_INLINE_FORMAT, RICH_HTML_STACK_MAX_BYTES, RICH_HTML_STACK_PROPERTY,
    };
    let kind = QualifiedName::from_known_static(RICH_HTML_INLINE_FORMAT);
    let contract = InlineFormatPropertyContractV1::new_core(
        kind.clone(),
        vec![InlineFormatPropertySpecV1::new(
            QualifiedName::from_known_static(RICH_HTML_STACK_PROPERTY),
            PropertyPresenceV1::Required,
            InlineFormatPropertyTypeV1::try_string(
                1,
                u32::try_from(RICH_HTML_STACK_MAX_BYTES)
                    .unwrap_or_else(|_| unreachable!("2048 fits")),
            )
            .unwrap_or_else(|_| unreachable!("trusted stack bounds")),
        )],
    );
    InlineFormatSpec {
        kind,
        owner: DeclarationOwner::Breditor,
        revision: PersistedTypeRevision::one(),
        property_contract: Some(contract),
    }
}

/// V6 slice 8: one required bookmark name (the V4 bookmark grammar, checked by validation).
fn bookmark_anchor_format() -> InlineFormatSpec {
    use crate::rich_content::bookmark;
    let kind = QualifiedName::from_known_static(bookmark::RICH_BOOKMARK_ANCHOR_FORMAT);
    let value_type = InlineFormatPropertyTypeV1::try_string(
        1,
        u32::try_from(bookmark::RICH_BOOKMARK_NAME_MAX_BYTES)
            .unwrap_or_else(|_| unreachable!("trusted bookmark name bound")),
    )
    .unwrap_or_else(|_| unreachable!("trusted bookmark name bounds"));
    let contract = InlineFormatPropertyContractV1::new_core(
        kind.clone(),
        vec![InlineFormatPropertySpecV1::new(
            QualifiedName::from_known_static(bookmark::RICH_BOOKMARK_ANCHOR_NAME_PROPERTY),
            PropertyPresenceV1::Required,
            value_type,
        )],
    );
    InlineFormatSpec {
        kind,
        owner: DeclarationOwner::Breditor,
        revision: PersistedTypeRevision::one(),
        property_contract: Some(contract),
    }
}

/// A new atomic V6 block (no children), admitted in every child group that admits a horizontal
/// rule: the root and each container flow (slices 12 and 16).
fn admit_atom_beside_rule(spec: &mut SchemaSpec, local: &str) {
    let kind = super::rich_content_profile::name(local);
    let rule = ChildKind::Element(super::rich_content_profile::name("horizontal-rule"));
    for element in &mut spec.elements {
        for group in &mut element.children.groups {
            if group.kinds.contains(&rule) {
                group.kinds.push(ChildKind::Element(kind.clone()));
            }
        }
    }
    spec.elements.push(ElementSpec {
        kind,
        owner: DeclarationOwner::Breditor,
        revision: PersistedTypeRevision::one(),
        allows_properties: true,
        property_contract: None,
        allows_entity_id: false,
        children: ChildConstraint::repeated(ChildKind::Text, 0, Some(0)),
    });
}

/// V6 slice 9: one required range identity (the content-identity grammar) checked by validation.
fn editable_range_format() -> InlineFormatSpec {
    use crate::rich_content::editable_range;
    let kind = QualifiedName::from_known_static(editable_range::RICH_EDITABLE_RANGE_FORMAT);
    let value_type =
        InlineFormatPropertyTypeV1::try_string(1, editable_range::RICH_EDITABLE_RANGE_ID_MAX_BYTES)
            .unwrap_or_else(|_| unreachable!("trusted range-id bounds"));
    let contract = InlineFormatPropertyContractV1::new_core(
        kind.clone(),
        vec![InlineFormatPropertySpecV1::new(
            QualifiedName::from_known_static(editable_range::RICH_EDITABLE_RANGE_ID_PROPERTY),
            PropertyPresenceV1::Required,
            value_type,
        )],
    );
    InlineFormatSpec {
        kind,
        owner: DeclarationOwner::Breditor,
        revision: PersistedTypeRevision::one(),
        property_contract: Some(contract),
    }
}

/// V6 slice 7: one required integer, 1 (ltr) or 2 (rtl).
fn text_direction_format() -> InlineFormatSpec {
    use crate::{document::PropertyInteger, rich_content::text_direction};
    let kind = QualifiedName::from_known_static(text_direction::RICH_TEXT_DIRECTION_FORMAT);
    let bound = |value| {
        PropertyInteger::try_new(value).unwrap_or_else(|_| unreachable!("trusted direction code"))
    };
    let value_type = InlineFormatPropertyTypeV1::try_integer(Some(bound(1)), Some(bound(2)))
        .unwrap_or_else(|_| unreachable!("trusted direction bounds"));
    let contract = InlineFormatPropertyContractV1::new_core(
        kind.clone(),
        vec![InlineFormatPropertySpecV1::new(
            QualifiedName::from_known_static(text_direction::RICH_TEXT_DIRECTION_PROPERTY),
            PropertyPresenceV1::Required,
            value_type,
        )],
    );
    InlineFormatSpec {
        kind,
        owner: DeclarationOwner::Breditor,
        revision: PersistedTypeRevision::one(),
        property_contract: Some(contract),
    }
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

/// V6 slice 16: the inline comment anchor (identity, placement 1–2, comment data).
fn html_comment_anchor_format() -> InlineFormatSpec {
    use crate::{
        document::PropertyInteger,
        rich_content::{
            RICH_HTML_COMMENT_ANCHOR_FORMAT, RICH_HTML_COMMENT_ID_MAX_BYTES,
            RICH_HTML_COMMENT_ID_PROPERTY, RICH_HTML_COMMENT_MAX_BYTES,
            RICH_HTML_COMMENT_PLACEMENT_PROPERTY, RICH_HTML_COMMENT_TEXT_PROPERTY,
        },
    };
    let kind = QualifiedName::from_known_static(RICH_HTML_COMMENT_ANCHOR_FORMAT);
    let string = |minimum, maximum| {
        InlineFormatPropertyTypeV1::try_string(minimum, maximum)
            .unwrap_or_else(|_| unreachable!("trusted comment bounds"))
    };
    let bound = |value| {
        PropertyInteger::try_new(value).unwrap_or_else(|_| unreachable!("trusted placement code"))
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
            property(RICH_HTML_COMMENT_ID_PROPERTY, string(1, RICH_HTML_COMMENT_ID_MAX_BYTES)),
            property(
                RICH_HTML_COMMENT_PLACEMENT_PROPERTY,
                InlineFormatPropertyTypeV1::try_integer(Some(bound(1)), Some(bound(2)))
                    .unwrap_or_else(|_| unreachable!("trusted placement bounds")),
            ),
            property(
                RICH_HTML_COMMENT_TEXT_PROPERTY,
                string(
                    0,
                    u32::try_from(RICH_HTML_COMMENT_MAX_BYTES)
                        .unwrap_or_else(|_| unreachable!("4096 fits")),
                ),
            ),
        ],
    );
    InlineFormatSpec {
        kind,
        owner: DeclarationOwner::Breditor,
        revision: PersistedTypeRevision::one(),
        property_contract: Some(contract),
    }
}

/// Slice 20: a stable target, a bounded display code and its cached text. `headings-v1` bounds
/// the display to text and number (its fingerprint is unchanged); `targets-v1` adds page and
/// relative displays.
pub(super) fn add_cross_references(
    spec: &mut SchemaSpec,
    grammar: crate::rich_content::RichCrossReferenceGrammar,
) {
    use crate::{document::PropertyInteger, rich_content::cross_references as xref};
    let name = QualifiedName::from_known_static;
    let string = |maximum| {
        InlineFormatPropertyTypeV1::try_string(1, maximum)
            .unwrap_or_else(|_| unreachable!("trusted cross-reference bounds"))
    };
    let bound = |value| {
        PropertyInteger::try_new(value)
            .unwrap_or_else(|_| unreachable!("trusted cross-reference display code"))
    };
    let maximum = match grammar {
        crate::rich_content::RichCrossReferenceGrammar::Headings => 2,
        crate::rich_content::RichCrossReferenceGrammar::Targets => 4,
    };
    let display = InlineFormatPropertyTypeV1::try_integer(Some(bound(1)), Some(bound(maximum)))
        .unwrap_or_else(|_| unreachable!("trusted cross-reference display bounds"));
    let required = |property, value| {
        InlineFormatPropertySpecV1::new(name(property), PropertyPresenceV1::Required, value)
    };
    let kind = name(xref::FORMAT);
    let contract = InlineFormatPropertyContractV1::new_core(
        kind.clone(),
        vec![
            required(xref::CACHED, string(xref::MAX_LABEL_BYTES)),
            required(xref::DISPLAY, display),
            required(xref::TARGET, string(xref::MAX_TARGET_BYTES)),
        ],
    );
    spec.inline_formats.push(InlineFormatSpec {
        kind,
        owner: DeclarationOwner::Breditor,
        revision: PersistedTypeRevision::one(),
        property_contract: Some(contract),
    });
}
