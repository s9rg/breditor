//! Rich V6 inline bookmarks (`docs/RICH_LANGUAGE_V6.md` slice 8): the
//! `breditor/bookmark-anchor` format marks characters as a bookmark. A name is a block
//! bookmark or an inline anchor, never both; one anchor name may mark several stretches
//! (splitting text keeps every piece valid) and its first stretch is the target. Internal
//! links reach it, rename rewrites every stretch and link, copies drop it, and HTML writes
//! one `<span id="bm-name">` around its first stretch.
#![cfg(feature = "experimental-rich-content")]
#[path = "support/coverage_fixture.rs"]
#[allow(dead_code)]
mod fixture;
use breditor_core::{
    codec::DocumentJsonCodecV2,
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, RichBookmarkIndex, RichBookmarkName, RichClipboardFragment, RichDocument,
        RichExportOptions, RichLocalSession, RichSelection, RichSelectionKind, RichSelectionUpdate,
        RichTextPoint,
        actions::{RichAction, SetBookmark, SplitTextBlock},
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
fn anchor(name: &str) -> Value {
    json!({"type":"breditor/bookmark-anchor","properties":{"breditor/name":name}})
}
fn link(name: &str) -> Value {
    json!({"type":"breditor-inline/link","properties":{"breditor-inline/href":format!("#{name}"),"breditor-inline/new-window":false}})
}
fn run(text: &str, formats: &[Value]) -> Value {
    json!({"kind":"text","text":text,"formats":formats})
}
fn root(blocks: Vec<Value>) -> Value {
    let mut root = fixture::element("document", "unused", blocks);
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn block(id: &str, runs: Vec<Value>) -> Value {
    fixture::element("paragraph", id, runs)
}
fn bookmarked(id: &str, name: &str, runs: Vec<Value>) -> Value {
    let mut b = block(id, runs);
    b["properties"]["breditor/bookmark"] = json!(name);
    b
}
/// "See the [clause] below." with "clause" anchored, and a link to it in another block.
fn contract() -> Value {
    root(vec![
        block(
            "p",
            vec![run("See the ", &[]), run("clause", &[anchor("terms")]), run(" below.", &[])],
        ),
        block("q", vec![run("Read ", &[]), run("it", &[link("terms")])]),
    ])
}
fn name(value: &str) -> Result<RichBookmarkName> {
    Ok(RichBookmarkName::try_new(value)?)
}
fn point(block: &str, offset: u64) -> Result<RichTextPoint> {
    Ok(RichTextPoint::new(BlockId::try_new(block)?, TextOffset::try_new(offset)?, Affinity::After))
}

#[test]
fn v6_admits_inline_anchors_and_refuses_a_name_that_is_also_a_block_bookmark() -> Result {
    let c = context(6)?;
    assert!(c.schema().supports_rich_inline_bookmarks());
    let document = admit(&c, &contract())?;
    let index = RichBookmarkIndex::read(&c, &document)?;
    let entry = index.bookmarks().first().ok_or("entry")?;
    assert_eq!(
        (entry.name().as_str(), entry.block().as_str(), entry.is_inline()),
        ("terms", "p", true)
    );
    assert!(index.broken_links().is_empty());
    // One name may mark several stretches, even across blocks: the first is the target.
    let split = root(vec![
        block("p", vec![run("a", &[anchor("terms")]), run("b", &[]), run("c", &[anchor("terms")])]),
        block("q", vec![run("d", &[anchor("terms")])]),
    ]);
    let index = RichBookmarkIndex::read(&c, &admit(&c, &split)?)?;
    assert_eq!(index.bookmarks().len(), 1);
    assert_eq!(index.block_of("terms").map(BlockId::as_str), Some("p"));
    // A name is a block bookmark or an inline anchor, never both (either order).
    for bad in [
        root(vec![
            bookmarked("p", "terms", vec![run("x", &[])]),
            block("q", vec![run("y", &[anchor("terms")])]),
        ]),
        root(vec![
            block("p", vec![run("y", &[anchor("terms")])]),
            bookmarked("q", "terms", vec![run("x", &[])]),
        ]),
        root(vec![block("p", vec![run("x", &[anchor("1bad")])])]),
    ] {
        assert!(admit(&c, &bad).is_err(), "{bad}");
    }
    assert!(admit(&context(5)?, &contract()).is_err());
    Ok(())
}

#[test]
fn rename_rewrites_every_stretch_and_link_and_a_block_bookmark_cannot_take_the_name() -> Result {
    let c = context(6)?;
    let document = admit(&c, &contract())?;
    // A block bookmark may not reuse an inline anchor name, even on the anchor's own block.
    for block_id in ["p", "q"] {
        assert!(
            SetBookmark::capture(&document, &BlockId::try_new(block_id)?, Some(&name("terms")?))
                .is_err()
        );
    }
    let mut a = RichLocalSession::try_new(c.clone(), document, None, HistoryCapacity::default())?;
    let rename = SetBookmark::rename(a.state().document(), &name("terms")?, &name("scope")?)?;
    a.dispatch(&a.snapshot(), &[RichAction::SetBookmark(rename)], RichSelectionUpdate::Map)?;
    let after = encode(&c, a.state().document())?.to_string();
    assert!(after.contains(r#""breditor/name":"scope""#) && after.contains("#scope"), "{after}");
    assert!(!after.contains("terms"), "{after}");
    assert!(RichBookmarkIndex::read(&c, a.state().document())?.broken_links().is_empty());
    Ok(())
}

#[test]
fn enter_inside_an_anchor_stays_valid_and_copies_drop_the_anchor() -> Result {
    let c = context(6)?;
    let mut a = RichLocalSession::try_new(
        c.clone(),
        admit(&c, &contract())?,
        None,
        HistoryCapacity::default(),
    )?;
    let split = SplitTextBlock::capture(
        a.state().document(),
        &point("p", 11)?,
        &BlockId::try_new("r")?,
        None,
    )?;
    a.dispatch(&a.snapshot(), &[RichAction::SplitTextBlock(split)], RichSelectionUpdate::Map)?;
    let index = RichBookmarkIndex::read(&c, a.state().document())?;
    assert_eq!(index.block_of("terms").map(BlockId::as_str), Some("p"));
    let document = admit(&c, &contract())?;
    let selection = RichSelection::try_new(
        &document,
        RichSelectionKind::TextRange { anchor: point("p", 0)?, focus: point("p", 14)? },
    )?;
    let copy = RichClipboardFragment::copy_selection(&c, &document, &selection)?.ok_or("copy")?;
    assert!(!encode(&c, copy.document())?.to_string().contains("bookmark-anchor"));
    Ok(())
}

#[test]
fn html_writes_one_anchor_span_around_the_first_stretch_and_markdown_keeps_it_as_html() -> Result {
    let c = context(6)?;
    let strong = json!({"type":"breditor/strong","properties":{}});
    let raw = root(vec![
        block(
            "p",
            vec![
                run("See ", &[]),
                run("the ", &[anchor("terms")]),
                run("clause", &[anchor("terms"), strong]),
                run(" and ", &[]),
                run("again", &[anchor("terms")]),
            ],
        ),
        block("q", vec![run("it", &[link("terms")])]),
    ]);
    let html =
        export_rich_html(&document_json(&c, &raw), RichExportOptions::for_schema(c.schema()))
            .map_err(|_| "html")?;
    assert!(
        html.value.contains(
            r#"See <span id="bm-terms">the <strong>clause</strong></span> and again</p>"#
        ),
        "{}",
        html.value
    );
    assert!(html.value.contains(r##"<a href="#bm-terms">it</a>"##), "{}", html.value);
    assert!(html.losses.is_empty(), "{:?}", html.losses);
    let markdown =
        export_rich_markdown(&document_json(&c, &raw), RichExportOptions::for_schema(c.schema()))
            .map_err(|_| "md")?;
    assert!(markdown.value.contains(r#"<span id="bm-terms">"#), "{}", markdown.value);
    Ok(())
}

#[test]
fn set_bookmark_anchor_marks_and_unmarks_the_selection_and_refuses_a_block_bookmark_name() -> Result
{
    let c = context(6)?;
    let raw = root(vec![bookmarked("p", "intro", vec![run("Hello world", &[])])]);
    let range = RichSelectionKind::TextRange { anchor: point("p", 6)?, focus: point("p", 11)? };
    let mut a = RichLocalSession::try_new(
        c.clone(),
        admit(&c, &raw)?,
        Some(range),
        HistoryCapacity::default(),
    )?;
    assert!(a.set_bookmark_anchor(&a.snapshot(), Some(&name("intro")?)).is_err());
    a.set_bookmark_anchor(&a.snapshot(), Some(&name("world")?))?;
    let index = RichBookmarkIndex::read(&c, a.state().document())?;
    assert!(
        index.entry("world").is_some_and(breditor_core::rich_content::RichBookmarkEntry::is_inline)
    );
    a.set_bookmark_anchor(&a.snapshot(), None)?;
    assert!(RichBookmarkIndex::read(&c, a.state().document())?.entry("world").is_none());
    Ok(())
}
