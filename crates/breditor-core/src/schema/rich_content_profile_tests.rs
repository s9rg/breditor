//! Fingerprint and capability isolation for the sealed rich rule revision.

use super::{
    CompiledSchemaDefinition, compiler_contract_version, fingerprint, supports_rich_content,
};
use crate::{
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    schema::{CompiledSchema, SchemaId, SchemaVersion},
};

type TestResult = Result<(), Box<dyn std::error::Error>>;

fn schemas() -> Result<(CompiledSchema, CompiledSchema, CompiledSchema), Box<dyn std::error::Error>>
{
    let id =
        SchemaId::new(QualifiedName::try_new("example/same-selector")?, SchemaVersion::try_new(1)?);
    let extensions = ExtensionSet::try_new(vec![], ExtensionLimits::default())?;
    Ok((
        CompiledSchema::try_compile_base_text_profile(id.clone(), &extensions)?,
        CompiledSchema::try_compile_nested_list_profile(id.clone(), &extensions)?,
        CompiledSchema::try_compile_rich_content_profile(id, &extensions)?,
    ))
}

#[test]
fn rich_rules_have_an_explicit_fingerprint_revision_without_changing_old_contracts() -> TestResult {
    let (base, nested, rich) = schemas()?;
    assert_eq!(compiler_contract_version(base.definition()), 1);
    assert_eq!(compiler_contract_version(nested.definition()), 5);
    assert_eq!(compiler_contract_version(rich.definition()), 6);
    assert_ne!(base.fingerprint(), rich.fingerprint());
    assert_ne!(nested.fingerprint(), rich.fingerprint());
    let mut next: CompiledSchemaDefinition = rich.definition().as_ref().clone();
    next.rich_content_contract = Some(2);
    assert_ne!(rich.fingerprint(), fingerprint(&next));
    assert!(!supports_rich_content(&next));
    let mut missing = rich.definition().as_ref().clone();
    missing.rich_content_contract = None;
    assert!(!supports_rich_content(&missing));
    assert_ne!(rich.fingerprint(), fingerprint(&missing));
    Ok(())
}

#[test]
fn rich_profile_does_not_grant_legacy_editing_capabilities() -> TestResult {
    let (base, nested, rich) = schemas()?;
    assert!(base.supports_text_splice_operations());
    assert!(nested.supports_nested_list_reframe());
    assert!(!rich.supports_text_splice_operations());
    assert!(!rich.supports_paragraph_structure_operations());
    assert!(!rich.supports_base_text_operations());
    assert!(!rich.supports_text_block_kind_operations());
    assert!(!rich.supports_flat_list_operations());
    assert!(!rich.supports_nested_list_reframe());
    assert!(!base.is_rich_content_profile());
    assert!(!nested.is_rich_content_profile());
    assert!(rich.is_rich_content_profile());
    assert_eq!(rich, schemas()?.2);
    Ok(())
}

#[test]
fn rich_rule_one_fixture_schema_fingerprint_is_locked() -> TestResult {
    let schema = CompiledSchema::try_compile_rich_content_profile(
        SchemaId::new(
            QualifiedName::try_new("breditor-probe/rich-content")?,
            SchemaVersion::try_new(1)?,
        ),
        &ExtensionSet::try_new(vec![], ExtensionLimits::default())?,
    )?;
    assert_eq!(
        schema.fingerprint().to_string(),
        "sha256:6b9ac97d51e454591c16ae61a95f2cdd2fb91df67fe217f490a5024000aed958"
    );
    Ok(())
}

#[test]
fn rich_language_two_does_not_grant_legacy_editing_or_accept_a_revision_only_lookalike()
-> TestResult {
    let schema = CompiledSchema::try_compile_rich_content_profile_v2(
        SchemaId::new(QualifiedName::try_new("example/structural")?, SchemaVersion::try_new(1)?),
        &ExtensionSet::try_new(vec![], ExtensionLimits::default())?,
    )?;
    assert_eq!(schema.rich_content_revision(), Some(2));
    assert!(!schema.supports_text_splice_operations());
    assert!(!schema.supports_paragraph_structure_operations());
    assert!(!schema.supports_base_text_operations());
    assert!(!schema.supports_text_block_kind_operations());
    assert!(!schema.supports_flat_list_operations());
    assert!(!schema.supports_nested_list_reframe());
    let mut unsupported = schema.definition().as_ref().clone();
    unsupported.rich_content_contract = Some(6);
    assert!(!supports_rich_content(&unsupported));
    assert_ne!(schema.fingerprint(), fingerprint(&unsupported));
    Ok(())
}

#[test]
fn explicit_rich_v3_keeps_legacy_editing_capabilities_sealed() -> TestResult {
    let schema = CompiledSchema::try_compile_rich_content_profile_v3(
        SchemaId::new(QualifiedName::try_new("example/layout")?, SchemaVersion::try_new(1)?),
        &ExtensionSet::try_new(vec![], ExtensionLimits::default())?,
    )?;
    assert_eq!(schema.rich_content_revision(), Some(3));
    assert!(!schema.supports_text_splice_operations());
    assert!(!schema.supports_paragraph_structure_operations());
    assert!(!schema.supports_base_text_operations());
    assert!(!schema.supports_text_block_kind_operations());
    assert!(!schema.supports_flat_list_operations());
    assert!(!schema.supports_nested_list_reframe());
    let mut future = schema.definition().as_ref().clone();
    future.rich_content_contract = Some(6);
    assert!(!supports_rich_content(&future));
    assert_ne!(schema.fingerprint(), fingerprint(&future));
    Ok(())
}

#[test]
fn explicit_candidate_v4_is_v3_grammar_plus_sections_with_its_own_rule_revision() -> TestResult {
    let id = SchemaId::new(QualifiedName::try_new("example/v4")?, SchemaVersion::try_new(1)?);
    let extensions = ExtensionSet::try_new(vec![], ExtensionLimits::default())?;
    let v3 = CompiledSchema::try_compile_rich_content_profile_v3(id.clone(), &extensions)?;
    let v4 = CompiledSchema::try_compile_rich_content_profile_v4(id, &extensions)?;
    assert_eq!(v4.rich_content_revision(), Some(4));
    assert_eq!(compiler_contract_version(v4.definition()), 6);
    assert_ne!(v3.fingerprint(), v4.fingerprint());
    assert!(!v4.supports_text_splice_operations());
    assert!(!v4.supports_base_text_operations());
    assert!(!v4.supports_flat_list_operations());
    // The only differences from V3 are the sealed rule revision, the one
    // core-owned text-language inline format, the image element's persisted
    // type revision (2: optional link properties and the non-decorative law)
    // and the collapsible-section and table-caption grammar.
    let mut lookalike = v3.definition().as_ref().clone();
    lookalike.rich_content_contract = Some(4);
    let language = QualifiedName::try_new("breditor/text-language")?;
    let declared = v4.definition().inline_formats.get(&language).ok_or("format")?.clone();
    // Slice 5 adds the core-owned mention format.
    let mention = QualifiedName::try_new("breditor/mention")?;
    let mentions = v4.definition().inline_formats.get(&mention).ok_or("mention")?.clone();
    assert_eq!(v4.definition().inline_formats.len(), v3.definition().inline_formats.len() + 2);
    assert_ne!(fingerprint(&lookalike), v4.fingerprint());
    lookalike.inline_formats.insert(language, declared);
    assert_ne!(fingerprint(&lookalike), v4.fingerprint());
    lookalike.inline_formats.insert(mention, mentions);
    assert_ne!(fingerprint(&lookalike), v4.fingerprint());
    let image = QualifiedName::try_new("breditor/image")?;
    assert_eq!(v3.definition().elements.get(&image).ok_or("image")?.revision.get(), 1);
    let revised = v4.definition().elements.get(&image).ok_or("image")?.clone();
    assert_eq!(revised.revision.get(), 2);
    lookalike.elements.insert(image, revised);
    assert_ne!(fingerprint(&lookalike), v4.fingerprint());
    // Collapsible sections: two new elements, and every V2 flow container admits a section.
    // Table captions: a table admits one trailing caption paragraph after its rows.
    // Page breaks: one new atomic element admitted only by the document root.
    // Bookmarks: paragraph, heading and code block move to revision 2 (bookmark name).
    let mut changed = vec![];
    for (name, element) in &v4.definition().elements {
        if v3.definition().elements.get(name) != Some(element) && name.as_str() != "breditor/image"
        {
            changed.push(name.as_str().to_owned());
            lookalike.elements.insert(name.clone(), element.clone());
        }
    }
    changed.sort();
    assert_eq!(
        changed,
        [
            "breditor/blockquote",
            "breditor/code-block",
            "breditor/details",
            "breditor/details-summary",
            "breditor/document",
            "breditor/heading",
            "breditor/list-item",
            "breditor/page-break",
            "breditor/paragraph",
            "breditor/table",
            "breditor/table-cell",
            "breditor/task-item",
        ]
    );
    assert_eq!(fingerprint(&lookalike), v4.fingerprint());
    assert!(!v3.supports_rich_details() && v4.supports_rich_details());
    assert!(!v3.supports_rich_table_captions() && v4.supports_rich_table_captions());
    assert!(!v3.supports_rich_image_links() && v4.supports_rich_image_links());
    assert!(!v3.supports_rich_list_numbering());
    assert!(v4.supports_rich_list_numbering());
    assert!(!v3.supports_rich_text_language());
    assert!(v4.supports_rich_text_language());
    assert!(!v3.supports_rich_mentions() && v4.supports_rich_mentions());
    assert!(!v3.supports_rich_page_breaks() && v4.supports_rich_page_breaks());
    assert!(!v3.supports_rich_bookmarks() && v4.supports_rich_bookmarks());
    for kind in ["breditor/paragraph", "breditor/heading", "breditor/code-block"] {
        let name = QualifiedName::try_new(kind)?;
        assert_eq!(v3.definition().elements.get(&name).ok_or("text block")?.revision.get(), 1);
        assert_eq!(v4.definition().elements.get(&name).ok_or("text block")?.revision.get(), 2);
    }
    assert!(v3.supports_rich_block_layout() && v4.supports_rich_block_layout());
    Ok(())
}

#[test]
fn explicit_v5_is_exactly_v4_grammar_with_its_own_rule_revision_and_link_policy() -> TestResult {
    let id = SchemaId::new(QualifiedName::try_new("example/v5")?, SchemaVersion::try_new(1)?);
    let extensions = ExtensionSet::try_new(vec![], ExtensionLimits::default())?;
    let v4 = CompiledSchema::try_compile_rich_content_profile_v4(id.clone(), &extensions)?;
    let v5 = CompiledSchema::try_compile_rich_content_profile_v5(id, &extensions)?;
    assert_eq!(v5.rich_content_revision(), Some(5));
    assert_eq!(compiler_contract_version(v5.definition()), 6);
    assert_ne!(v4.fingerprint(), v5.fingerprint());
    // The only difference from V4 is the sealed rule revision (the safeLinkV2 law).
    let mut lookalike = v4.definition().as_ref().clone();
    assert_eq!(lookalike.elements, v5.definition().elements);
    assert_eq!(lookalike.inline_formats, v5.definition().inline_formats);
    lookalike.rich_content_contract = Some(5);
    assert_eq!(fingerprint(&lookalike), v5.fingerprint());
    lookalike.rich_content_contract = Some(6);
    assert!(!supports_rich_content(&lookalike));
    assert_eq!(v4.rich_link_policy_version(), Some(1));
    assert_eq!(v5.rich_link_policy_version(), Some(2));
    assert!(
        v5.supports_rich_block_layout()
            && v5.supports_rich_list_numbering()
            && v5.supports_rich_text_language()
            && v5.supports_rich_image_links()
            && v5.supports_rich_details()
            && v5.supports_rich_table_captions()
            && v5.supports_rich_page_breaks()
            && v5.supports_rich_bookmarks()
            && v5.supports_rich_mentions()
    );
    assert!(!v5.supports_rich_text_direction());
    assert!(!v5.supports_rich_table_of_contents());
    assert!(!v5.supports_rich_html_comments());
    assert!(!v5.supports_rich_inline_bookmarks());
    assert!(!v5.supports_rich_embeds());
    assert!(!v5.supports_text_splice_operations());
    assert!(!v5.supports_base_text_operations());
    assert!(!v5.supports_flat_list_operations());
    Ok(())
}

/// Elements V6 revises beyond V5: the slice 16 comment and the flow containers that admit it,
/// plus slice 4's table and cell presentation.
const V6_REVISED_FLOW_ELEMENTS: [&str; 7] = [
    "breditor/html-comment",
    "breditor/list-item",
    "breditor/blockquote",
    "breditor/task-item",
    "breditor/table-cell",
    "breditor/table",
    "breditor/details",
];

#[test]
#[allow(clippy::too_many_lines)] // One exact step per V6 slice, in landing order.
fn explicit_v6_is_v5_with_its_own_rule_revision_and_the_list_marker_revisions() -> TestResult {
    let id = SchemaId::new(QualifiedName::try_new("example/v6")?, SchemaVersion::try_new(1)?);
    let extensions = ExtensionSet::try_new(vec![], ExtensionLimits::default())?;
    let v5 = CompiledSchema::try_compile_rich_content_profile_v5(id.clone(), &extensions)?;
    let v6 = CompiledSchema::try_compile_rich_content_profile_v6(id, &extensions)?;
    assert_eq!(v6.rich_content_revision(), Some(6));
    assert_eq!(compiler_contract_version(v6.definition()), 6);
    assert_ne!(v5.fingerprint(), v6.fingerprint());
    // V6 = V5 with rule revision 6 and persisted type revision 2 of both lists and the item.
    let mut lookalike = v5.definition().as_ref().clone();
    for kind in ["breditor/bullet-list", "breditor/ordered-list", "breditor/list-item"] {
        let name = QualifiedName::try_new(kind)?;
        let element = lookalike.elements.get_mut(&name).ok_or("list element")?;
        assert_eq!(element.revision.get(), 1);
        element.revision = crate::schema::PersistedTypeRevision::try_new(2)?;
    }
    // Slice 13: a new title element and the root's leading optional title group; slice 11: the
    // root-only contents block element, admitted in the root's flow group.
    for kind in ["breditor/document-title", "breditor/table-of-contents", "breditor/document"] {
        let name = QualifiedName::try_new(kind)?;
        let element = v6.definition().elements.get(&name).ok_or("title element")?.clone();
        assert_ne!(lookalike.elements.get(&name), Some(&element));
        lookalike.elements.insert(name, element);
    }
    // Slice 10: the root moves to revision 2 (running page content properties).
    let root = QualifiedName::try_new("breditor/document")?;
    assert_eq!(v5.definition().elements.get(&root).ok_or("root")?.revision.get(), 1);
    assert_eq!(v6.definition().elements.get(&root).ok_or("root")?.revision.get(), 2);
    // Slice 16: a new comment element in every rule flow group; slice 4: tables and cells at revision 2.
    for kind in V6_REVISED_FLOW_ELEMENTS {
        let name = QualifiedName::try_new(kind)?;
        let element = v6.definition().elements.get(&name).ok_or("comment flow element")?.clone();
        assert_ne!(lookalike.elements.get(&name), Some(&element), "{kind}");
        lookalike.elements.insert(name, element);
    }
    // Slice 12: the embed element, admitted in every flow group that admits a rule.
    let embed = QualifiedName::try_new("breditor/embed")?;
    // Slice 15: the generic custom block element, admitted exactly where the embed is.
    let custom = QualifiedName::try_new("breditor/custom-block")?;
    let mut widened = 0;
    for (name, element) in &v6.definition().elements {
        let admits = element.children.groups.iter().any(|group| {
            group.kinds.contains(&crate::schema::compiler::ChildKind::Element(embed.clone()))
        });
        // The root was already taken from V6 above (slices 11 and 13), and the container flows
        // that also admit a block comment by slice 16 (they include the embed already).
        if (*name == embed || *name == custom || admits) && name.as_str() != "breditor/document" {
            lookalike.elements.insert(name.clone(), element.clone());
            widened += 1;
        }
    }
    assert!(widened > 4, "embed admitted in root and container flow");
    // Slice 6: the image moves to revision 3 (layout and reference source properties).
    let image = QualifiedName::try_new("breditor/image")?;
    let v6_image = v6.definition().elements.get(&image).ok_or("image")?.clone();
    assert_eq!(v6_image.revision.get(), 3);
    lookalike.elements.insert(image, v6_image);
    // Slice 18: the notes container (its note bodies admit embeds, so the loop took them).
    let notes = QualifiedName::try_new(crate::rich_content::RICH_NOTES_KIND)?;
    assert!(
        lookalike
            .elements
            .contains_key(&QualifiedName::try_new(crate::rich_content::RICH_NOTE_KIND)?)
    );
    let v6_notes = v6.definition().elements.get(&notes).ok_or("notes container")?.clone();
    assert!(lookalike.elements.insert(notes, v6_notes).is_none());
    // Slice 21: the board and its object (every flow that admits a board also admits an embed,
    // so the loop above took those flows).
    for kind in [
        crate::rich_content::RICH_WHITEBOARD_KIND,
        crate::rich_content::RICH_WHITEBOARD_OBJECT_KIND,
    ] {
        let name = QualifiedName::try_new(kind)?;
        let definition = v6.definition().elements.get(&name).ok_or("whiteboard")?.clone();
        assert!(lookalike.elements.insert(name, definition).is_none());
    }
    // Slice 17: the HTML block (a quote's flow, admitted wherever a quote is) was taken by the
    // flow loop above, since its flow admits embeds.
    assert!(lookalike.elements.contains_key(&QualifiedName::try_new("breditor/html-block")?));
    assert_eq!(lookalike.elements, v6.definition().elements);
    // Slice 14: only the mention format changes (open kind, required prefix, revision 2).
    let mention = QualifiedName::try_new(crate::rich_content::RICH_MENTION_FORMAT)?;
    let v6_mention = v6.definition().inline_formats.get(&mention).ok_or("mention")?.clone();
    assert_eq!(v6_mention.revision.get(), 2);
    assert_ne!(lookalike.inline_formats.get(&mention), Some(&v6_mention));
    lookalike.inline_formats.insert(mention, v6_mention);
    // Slice 7: one new format, the explicit run direction.
    let direction = QualifiedName::try_new(crate::rich_content::RICH_TEXT_DIRECTION_FORMAT)?;
    assert!(!lookalike.inline_formats.contains_key(&direction));
    let v6_direction = v6.definition().inline_formats.get(&direction).ok_or("direction")?.clone();
    assert_eq!(v6_direction.revision.get(), 1);
    lookalike.inline_formats.insert(direction, v6_direction);
    // Slice 16: one new format, the inline HTML comment anchor.
    let comment = QualifiedName::try_new(crate::rich_content::RICH_HTML_COMMENT_ANCHOR_FORMAT)?;
    assert!(!lookalike.inline_formats.contains_key(&comment));
    let v6_comment = v6.definition().inline_formats.get(&comment).ok_or("comment")?.clone();
    lookalike.inline_formats.insert(comment, v6_comment);
    // Slice 12: one new format, inline math (one required source property).
    let math = QualifiedName::try_new(crate::rich_content::RICH_INLINE_MATH_FORMAT)?;
    assert!(!lookalike.inline_formats.contains_key(&math));
    let v6_math = v6.definition().inline_formats.get(&math).ok_or("inline math")?.clone();
    assert_eq!(v6_math.revision.get(), 1);
    assert!(v6_math.property_contract.is_some());
    lookalike.inline_formats.insert(math, v6_math);
    // Slice 9: one new format, the editable range (one required range id).
    let range = QualifiedName::try_new(crate::rich_content::RICH_EDITABLE_RANGE_FORMAT)?;
    assert!(!lookalike.inline_formats.contains_key(&range));
    let v6_range = v6.definition().inline_formats.get(&range).ok_or("editable range")?.clone();
    assert_eq!(v6_range.revision.get(), 1);
    lookalike.inline_formats.insert(range, v6_range);
    // Slice 17: one new format, the inline element stack (one required stack).
    let stack = QualifiedName::try_new(crate::rich_content::RICH_HTML_INLINE_FORMAT)?;
    assert!(!lookalike.inline_formats.contains_key(&stack));
    let v6_stack = v6.definition().inline_formats.get(&stack).ok_or("html inline")?.clone();
    assert!(v6_stack.property_contract.is_some());
    lookalike.inline_formats.insert(stack, v6_stack);
    // Slice 8: the inline bookmark anchor (one required name).
    let anchor = QualifiedName::try_new(crate::rich_content::RICH_BOOKMARK_ANCHOR_FORMAT)?;
    let v6_anchor = v6.definition().inline_formats.get(&anchor).ok_or("bookmark anchor")?;
    assert!(v6_anchor.revision.get() == 1 && v6_anchor.property_contract.is_some());
    assert!(lookalike.inline_formats.insert(anchor, v6_anchor.clone()).is_none());
    // Slice 18: the note reference (one required identity and kind).
    let note = QualifiedName::try_new(crate::rich_content::RICH_NOTE_REFERENCE_FORMAT)?;
    let v6_note = v6.definition().inline_formats.get(&note).ok_or("note reference")?;
    assert!(lookalike.inline_formats.insert(note, v6_note.clone()).is_none());
    // Slice 19: the merge field (a required name and label, an optional default). The template
    // slot flow admits embeds, so the element loop above took it.
    let field = QualifiedName::try_new(crate::rich_content::RICH_MERGE_FIELD_FORMAT)?;
    let v6_field = v6.definition().inline_formats.get(&field).ok_or("merge field")?;
    assert!(v6_field.revision.get() == 1 && v6_field.property_contract.is_some());
    assert!(lookalike.inline_formats.insert(field, v6_field.clone()).is_none());
    assert_eq!(lookalike.inline_formats, v6.definition().inline_formats);
    lookalike.rich_content_contract = Some(6);
    assert_eq!(fingerprint(&lookalike), v6.fingerprint());
    lookalike.rich_content_contract = Some(7);
    assert!(!supports_rich_content(&lookalike));
    // V6 keeps every V4/V5 capability and safeLinkV2; only V6 admits the list markers.
    assert_eq!(v6.rich_link_policy_version(), Some(2));
    assert!(
        v6.supports_rich_block_layout()
            && v6.supports_rich_list_numbering()
            && v6.supports_rich_text_language()
            && v6.supports_rich_text_direction()
            && v6.supports_rich_table_of_contents()
            && v6.supports_rich_html_comments()
            && v6.supports_rich_embeds()
            && v6.supports_rich_image_links()
            && v6.supports_rich_details()
            && v6.supports_rich_table_captions()
            && v6.supports_rich_page_breaks()
            && v6.supports_rich_bookmarks()
            && v6.supports_rich_mentions()
            && v6.supports_rich_list_markers()
    );
    assert!(!v5.supports_rich_list_markers());
    Ok(())
}
