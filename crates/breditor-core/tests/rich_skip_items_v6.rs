//! Rich V6 skip-level list items (`docs/RICH_LANGUAGE_V6.md` slice 3): a list item whose only
//! child is one nested list. Indenting a list's first item wraps it into a fresh skip item,
//! an outdent that empties a skip item removes it, and both are exact single Undo steps.
//! Export writes `<li style="list-style-type:none">`; Markdown keeps HTML. V1–V5 refuse it.
#![cfg(feature = "experimental-rich-content")]
#[path = "support/coverage_fixture.rs"]
#[allow(dead_code)]
mod fixture;
use breditor_core::{
    block::OrderedListStart,
    codec::DocumentJsonCodecV2,
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, RichDocument, RichExportOptions, RichListKind, RichLocalSession,
        RichSelectionKind, RichTextPoint,
        actions::{IndentListItems, OutdentListItems, RichAction},
        export_rich_html, export_rich_markdown, standard_inline_extension_v1,
    },
    schema::{CompiledSchema, DocumentLimits, SchemaId, SchemaVersion},
    session::HistoryCapacity,
    state::EditorContext,
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn context(revision: u32) -> Result<EditorContext> {
    let id = SchemaId::new(QualifiedName::try_new("example/layout")?, SchemaVersion::try_new(1)?);
    let extensions =
        ExtensionSet::try_new(vec![standard_inline_extension_v1()], ExtensionLimits::default())?;
    let schema = match revision {
        5 => CompiledSchema::try_compile_rich_content_profile_v5(id, &extensions)?,
        6 => CompiledSchema::try_compile_rich_content_profile_v6(id, &extensions)?,
        _ => return Err("revision".into()),
    };
    Ok(EditorContext::new(schema, DocumentLimits::default()))
}
fn document_json(c: &EditorContext, root: &Value) -> String {
    let mut input = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/layout","version":1},"schemaFingerprint":c.schema().fingerprint().to_string(),"root":null});
    input["root"] = root.clone();
    input.to_string()
}
fn admit(c: &EditorContext, root: &Value) -> Result<RichDocument> {
    Ok(RichDocument::try_admit(
        c.schema(),
        DocumentJsonCodecV2::new(c.schema().clone()).decode(&document_json(c, root))?,
        c.limits(),
    )?)
}
fn encode(c: &EditorContext, d: &RichDocument) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(
        &DocumentJsonCodecV2::new(c.schema().clone()).encode(d.document())?,
    )?["root"]
        .clone())
}
fn item(id: &str, children: Vec<Value>) -> Value {
    fixture::element("list-item", id, children)
}
fn text_item(id: &str) -> Value {
    item(id, vec![fixture::paragraph(&format!("{id}-p"), id)])
}
fn ordered(id: &str, items: Vec<Value>) -> Value {
    let mut list = fixture::element("ordered-list", id, items);
    list["properties"]["breditor/start"] = json!(1);
    list
}
fn root(children: Vec<Value>) -> Value {
    let mut root = fixture::element("document", "unused", children);
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn id(value: &str) -> Result<BlockId> {
    Ok(BlockId::try_new(value)?)
}
fn session(c: &EditorContext, raw: &Value) -> Result<RichLocalSession> {
    let caret = RichTextPoint::new(id("a-p")?, TextOffset::ZERO, Affinity::After);
    Ok(RichLocalSession::try_new(
        c.clone(),
        admit(c, raw)?,
        Some(RichSelectionKind::TextRange { anchor: caret.clone(), focus: caret }),
        HistoryCapacity::default(),
    )?)
}

/// 1. (skip) 1. deep · 2. b — a level-2 item with no level-1 item before it.
fn skipped() -> Value {
    let skip = item("s", vec![ordered("deep", vec![text_item("a")])]);
    root(vec![ordered("num", vec![skip, text_item("b")])])
}

#[test]
fn v6_admits_a_skip_item_and_older_languages_refuse_it() -> Result {
    let v6 = context(6)?;
    assert!(v6.schema().supports_rich_skip_items());
    admit(&v6, &skipped())?;
    let v5 = context(5)?;
    assert!(!v5.schema().supports_rich_skip_items());
    assert!(admit(&v5, &skipped()).is_err());
    // A skip item holds exactly one list: no head, no second child, never a paragraph after it.
    for bad in [
        root(vec![ordered("num", vec![item("s", vec![]), text_item("b")])]),
        root(vec![ordered(
            "num",
            vec![item("s", vec![ordered("x", vec![text_item("a")]), fixture::paragraph("t", "t")])],
        )]),
        root(vec![ordered(
            "num",
            vec![item(
                "s",
                vec![ordered("x", vec![text_item("a")]), ordered("y", vec![text_item("c")])],
            )],
        )]),
    ] {
        assert!(admit(&v6, &bad).is_err(), "{bad}");
    }
    // Task items never skip.
    let task = fixture::element(
        "task-list",
        "tl",
        vec![{
            let mut task =
                fixture::element("task-item", "ti", vec![ordered("x", vec![text_item("a")])]);
            task["properties"]["breditor/checked"] = json!(false);
            task
        }],
    );
    assert!(admit(&v6, &root(vec![task])).is_err());
    Ok(())
}

#[test]
fn indenting_a_first_item_wraps_it_into_a_skip_item_and_outdent_removes_it() -> Result {
    let c = context(6)?;
    let raw = root(vec![ordered("num", vec![text_item("a"), text_item("b")])]);
    let mut a = session(&c, &raw)?;
    let start = OrderedListStart::try_new(1)?;
    // The ordinary indent refuses the first item; the skip capture wraps it.
    assert!(
        IndentListItems::capture(a.state().document(), &id("num")?, &id("a")?, &id("a")?, None)
            .is_err()
    );
    let indent = IndentListItems::capture_into_skip_item(
        a.state().document(),
        &id("num")?,
        &id("a")?,
        &id("a")?,
        &id("s")?,
        (id("deep")?, RichListKind::Ordered(start)),
    )?;
    a.dispatch(
        &a.snapshot(),
        &[RichAction::IndentListItems(indent)],
        breditor_core::rich_content::RichSelectionUpdate::Map,
    )?;
    assert_eq!(encode(&c, a.state().document())?, skipped());
    assert_eq!(a.undo_depth(), 1);
    // Outdenting the only item of the skip item's list removes the skip item.
    let outdent =
        OutdentListItems::capture(a.state().document(), &id("deep")?, &id("a")?, &id("a")?, None)?;
    a.dispatch(
        &a.snapshot(),
        &[RichAction::OutdentListItems(outdent)],
        breditor_core::rich_content::RichSelectionUpdate::Map,
    )?;
    assert_eq!(encode(&c, a.state().document())?, raw);
    // Exact inverses.
    a.undo(&a.snapshot())?;
    assert_eq!(encode(&c, a.state().document())?, skipped());
    a.undo(&a.snapshot())?;
    assert_eq!(encode(&c, a.state().document())?, raw);
    // Only the first item takes a skip item; V5 refuses the shape on apply.
    assert!(
        IndentListItems::capture_into_skip_item(
            a.state().document(),
            &id("num")?,
            &id("b")?,
            &id("b")?,
            &id("s")?,
            (id("deep")?, RichListKind::Ordered(start)),
        )
        .is_err()
    );
    let v5 = context(5)?;
    let mut old = session(&v5, &raw)?;
    let indent = IndentListItems::capture_into_skip_item(
        old.state().document(),
        &id("num")?,
        &id("a")?,
        &id("a")?,
        &id("s")?,
        (id("deep")?, RichListKind::Ordered(start)),
    )?;
    assert!(
        old.dispatch(
            &old.snapshot(),
            &[RichAction::IndentListItems(indent)],
            breditor_core::rich_content::RichSelectionUpdate::Map
        )
        .is_err()
    );
    Ok(())
}

#[test]
fn export_hides_the_skip_marker_and_markdown_keeps_html() -> Result {
    let c = context(6)?;
    let source = document_json(&c, &skipped());
    let html = export_rich_html(&source, RichExportOptions::default()).map_err(|_| "html")?;
    assert!(
        html.value
            .starts_with("<ol start=\"1\"><li style=\"list-style-type:none\"><ol start=\"1\">"),
        "{}",
        html.value
    );
    let markdown =
        export_rich_markdown(&source, RichExportOptions::default()).map_err(|_| "markdown")?;
    assert!(markdown.value.starts_with("<ol"), "{}", markdown.value);
    assert!(markdown.losses.iter().any(|loss| loss.code == "markdown-feature"));
    Ok(())
}

#[test]
fn a_range_delete_or_copy_over_part_of_a_skip_item_keeps_the_skip_item() -> Result {
    use breditor_core::rich_content::{RichClipboardFragment, RichSelection};
    let c = context(6)?;
    let deep = ordered("deep", vec![text_item("a"), text_item("c")]);
    let raw = root(vec![
        fixture::paragraph("intro", "Intro"),
        ordered("num", vec![item("s", vec![deep]), text_item("b")]),
    ]);
    let point = |block: &str, offset: u64| -> Result<RichTextPoint> {
        Ok(RichTextPoint::new(id(block)?, TextOffset::try_new(offset)?, Affinity::After))
    };
    // From the intro into the skip item's first nested item.
    let range =
        RichSelectionKind::TextRange { anchor: point("intro", 2)?, focus: point("a-p", 1)? };
    let document = admit(&c, &raw)?;
    let copy = RichClipboardFragment::copy_general_selection(
        &c,
        &document,
        &RichSelection::try_new(&document, range.clone())?,
    )?
    .ok_or("copy")?;
    let copied = encode(&c, copy.document())?;
    let list = &copied["children"][1];
    assert_eq!(list["children"][0]["children"].as_array().map(Vec::len), Some(1), "{copied}");
    assert_eq!(list["children"][0]["children"][0]["type"], "breditor/ordered-list");
    let mut a = session(&c, &raw)?;
    a.replace_general_range_plain_text(&a.snapshot(), &range, "", &[])?;
    let after = encode(&c, a.state().document())?;
    let skip = &after["children"][1]["children"][0];
    assert_eq!(skip["properties"]["breditor/block-id"], "s", "{after}");
    assert_eq!(skip["children"].as_array().map(Vec::len), Some(1), "{after}");
    assert_eq!(skip["children"][0]["type"], "breditor/ordered-list");
    Ok(())
}
