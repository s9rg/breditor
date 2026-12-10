//! Rich V6 contents block (`docs/RICH_LANGUAGE_V6.md` slice 11): a root-only atomic block with
//! an optional `max-level`. Its entries are derived from the current headings and never stored,
//! insert, move and delete are one history group each, V5 refuses it, and the HTML exporter
//! renders the entries with heading navigation ids.
#![cfg(feature = "experimental-rich-content")]
#[path = "support/coverage_fixture.rs"]
#[allow(dead_code)]
mod fixture;
use breditor_core::{
    codec::{DocumentJsonCodecV2, RichSessionJsonCodec},
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, RichDocument, RichExportOptions, RichFlowParent, RichFlowPosition,
        RichLocalOutcome, RichLocalSession, RichSelectionKind, RichSelectionUpdate,
        RichTableOfContentsError, RichTextPoint,
        actions::{MoveBlock, RichAction, RichActionError},
        export_rich_html, standard_inline_extension_v1, table_of_contents_entries,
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
fn input(c: &EditorContext, root: &Value) -> String {
    let mut input = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/layout","version":1},"schemaFingerprint":c.schema().fingerprint().to_string(),"root":null});
    input["root"] = root.clone();
    input.to_string()
}
fn admit(c: &EditorContext, root: &Value) -> Result<RichDocument> {
    Ok(RichDocument::try_admit(
        c.schema(),
        DocumentJsonCodecV2::new(c.schema().clone()).decode(&input(c, root))?,
        c.limits(),
    )?)
}
fn encode(c: &EditorContext, d: &RichDocument) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(
        &DocumentJsonCodecV2::new(c.schema().clone()).encode(d.document())?,
    )?["root"]
        .clone())
}
fn heading(id: &str, level: u8, text: &str) -> Value {
    let mut node = fixture::paragraph(id, text);
    node["type"] = json!("breditor/heading");
    node["properties"]["breditor/level"] = json!(level);
    node
}
fn contents(id: &str, level: Option<u8>) -> Value {
    let mut node = fixture::element("table-of-contents", id, vec![]);
    if let Some(level) = level {
        node["properties"]["breditor/max-level"] = json!(level);
    }
    node
}
fn root(children: Vec<Value>) -> Value {
    let mut root = fixture::element("document", "unused", children);
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn body() -> Vec<Value> {
    vec![
        heading("h1", 1, "Intro"),
        fixture::paragraph("p", "Text"),
        heading("h2", 2, "Details"),
        heading("h3", 3, "Deep"),
    ]
}
fn caret(block: &str) -> Result<RichSelectionKind> {
    let point =
        RichTextPoint::new(BlockId::try_new(block)?, TextOffset::try_new(0)?, Affinity::After);
    Ok(RichSelectionKind::TextRange { anchor: point.clone(), focus: point })
}
fn owner(c: &EditorContext, raw: &Value) -> Result<RichLocalSession> {
    Ok(RichLocalSession::try_new(
        c.clone(),
        admit(c, raw)?,
        Some(caret("p")?),
        HistoryCapacity::default(),
    )?)
}
fn kinds(c: &EditorContext, a: &RichLocalSession) -> Result<Vec<String>> {
    Ok(encode(c, a.state().document())?["children"]
        .as_array()
        .ok_or("children")?
        .iter()
        .map(|node| node["properties"]["breditor/block-id"].as_str().unwrap_or_default().to_owned())
        .collect())
}

#[test]
fn v6_admits_a_root_contents_block_with_a_bounded_level_and_v5_refuses_it() -> Result {
    let v6 = context(6)?;
    assert!(v6.schema().supports_rich_table_of_contents());
    for level in [None, Some(1), Some(6)] {
        let mut children = body();
        children.insert(0, contents("toc", level));
        admit(&v6, &root(children))?;
    }
    let mut quoted = fixture::element("blockquote", "q", vec![contents("toc", None)]);
    quoted["children"].as_array_mut().ok_or("q")?.push(fixture::paragraph("qp", "x"));
    let mut bad_level = contents("toc", None);
    bad_level["properties"]["breditor/max-level"] = json!(7);
    let mut with_child = contents("toc", None);
    with_child["children"] = json!([{"kind":"text","text":"x","formats":[]}]);
    for bad in [
        root(vec![quoted, fixture::paragraph("p", "")]),
        root(vec![bad_level, fixture::paragraph("p", "")]),
        root(vec![with_child, fixture::paragraph("p", "")]),
    ] {
        assert!(admit(&v6, &bad).is_err(), "{bad}");
    }
    let v5 = context(5)?;
    assert!(!v5.schema().supports_rich_table_of_contents());
    assert!(admit(&v5, &root(vec![contents("toc", None), fixture::paragraph("p", "")])).is_err());
    Ok(())
}

#[test]
fn entries_follow_the_current_headings_and_are_never_stored() -> Result {
    let c = context(6)?;
    let mut children = body();
    children.insert(0, contents("toc", Some(2)));
    let document = admit(&c, &root(children))?;
    let entries = table_of_contents_entries(&document, Some(2));
    let read: Vec<_> =
        entries.iter().map(|e| (e.block.as_str().to_owned(), e.level, e.text.clone())).collect();
    assert_eq!(read, vec![("h1".into(), 1, "Intro".into()), ("h2".into(), 2, "Details".into())]);
    assert_eq!(table_of_contents_entries(&document, None).len(), 3);
    // The stored block has no children: editing a heading never edits it.
    assert_eq!(encode(&c, &document)?["children"][0]["children"], json!([]));
    Ok(())
}

#[test]
fn insert_move_and_delete_are_one_history_group_each_and_restore_exactly() -> Result {
    let c = context(6)?;
    let mut a = owner(&c, &root(body()))?;
    let position = RichFlowPosition::new(RichFlowParent::Document, Some(BlockId::try_new("h2")?));
    assert_eq!(
        a.insert_table_of_contents(&a.snapshot(), &position, &BlockId::try_new("toc")?, Some(3))?,
        RichLocalOutcome::ContentCommitted
    );
    assert_eq!(a.undo_depth(), 1);
    assert_eq!(kinds(&c, &a)?, ["h1", "p", "toc", "h2", "h3"]);
    assert_eq!(
        encode(&c, a.state().document())?["children"][2]["properties"]["breditor/max-level"],
        3
    );
    // A level outside 1–6 and a non-root position are refused atomically.
    let nested = RichFlowPosition::new(RichFlowParent::Document, None);
    let error = a
        .insert_table_of_contents(&a.snapshot(), &nested, &BlockId::try_new("t2")?, Some(9))
        .err()
        .ok_or("refused")?;
    assert!(
        matches!(
            error,
            breditor_core::rich_content::RichLocalSessionError::Action(
                RichActionError::TableOfContents(RichTableOfContentsError::Level)
            )
        ),
        "{error:?}"
    );
    // Moving it to the start is an ordinary MoveBlock, one more history group.
    let moved = MoveBlock::capture(
        a.state().document(),
        &BlockId::try_new("toc")?,
        None,
        Some(&BlockId::try_new("h1")?),
    )?;
    a.dispatch(&a.snapshot(), &[RichAction::MoveBlock(moved)], RichSelectionUpdate::Map)?;
    assert_eq!(kinds(&c, &a)?, ["toc", "h1", "p", "h2", "h3"]);
    assert_eq!(a.undo_depth(), 2);
    // Delete is one more group and Undo restores the block exactly.
    let inserted = encode(&c, a.state().document())?;
    a.delete_table_of_contents(
        &a.snapshot(),
        &BlockId::try_new("toc")?,
        &BlockId::try_new("floor")?,
    )?;
    assert_eq!(kinds(&c, &a)?, ["h1", "p", "h2", "h3"]);
    assert_eq!(a.undo_depth(), 3);
    let codec = RichSessionJsonCodec::new(c.clone());
    let mut b = codec.decode(&codec.encode(&a)?)?;
    b.undo(&b.snapshot())?;
    assert_eq!(encode(&c, b.state().document())?, inserted);
    assert!(
        a.delete_table_of_contents(
            &a.snapshot(),
            &BlockId::try_new("h1")?,
            &BlockId::try_new("f2")?
        )
        .is_err()
    );
    Ok(())
}

#[test]
fn html_export_lists_the_headings_and_gives_them_navigation_ids() -> Result {
    let c = context(6)?;
    let mut children = body();
    children.insert(0, contents("toc", Some(2)));
    let html = export_rich_html(&input(&c, &root(children)), RichExportOptions::default())?.value;
    assert!(
        html.starts_with(r##"<nav data-breditor-table-of-contents data-max-level="2"><ol><li data-level="1"><a href="#toc-h1">Intro</a></li><li data-level="2"><a href="#toc-h2">Details</a></li></ol></nav>"##),
        "{html}"
    );
    assert!(html.contains(r#"<h1 id="toc-h1""#), "{html}");
    assert!(html.contains(r#"<h3 id="toc-h3""#), "{html}");
    // Without a contents block, headings keep their exact output.
    let plain = export_rich_html(&input(&c, &root(body())), RichExportOptions::default())?.value;
    assert!(!plain.contains("toc-"), "{plain}");
    Ok(())
}
