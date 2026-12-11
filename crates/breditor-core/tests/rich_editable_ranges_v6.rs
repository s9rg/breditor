//! Rich V6 inline editable exceptions (`docs/RICH_LANGUAGE_V6.md` slice 9): the
//! `breditor/editable-range` format marks editable spans by range id (an id may mark
//! several spans, so splitting a block or a span keeps every piece valid and editable). A restricted policy naming the id admits edits inside the span only: protected
//! text around it stays exact, the span keeps its identity and stays non-empty, and typing
//! at either boundary extends the span inward. Copies and exports omit the mark.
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
        BlockId, RangeId, RichClipboardFragment, RichDocument, RichExportOptions, RichLocalSession,
        RichRestrictedPolicy, RichSelection, RichSelectionKind, RichSelectionUpdate, RichTextPoint,
        actions::{RichAction, SplitTextBlock},
        export_rich_html, standard_inline_extension_v1,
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
fn range(id: &str) -> Value {
    json!({"type":"breditor/editable-range","properties":{"breditor/range-id":id}})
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
/// "Dear [name], welcome." with the placeholder "name" editable.
fn letter() -> Value {
    root(vec![block(
        "p",
        vec![run("Dear ", &[]), run("name", &[range("r1")]), run(", welcome.", &[])],
    )])
}
fn point(block: &str, offset: u64, affinity: Affinity) -> Result<RichTextPoint> {
    Ok(RichTextPoint::new(BlockId::try_new(block)?, TextOffset::try_new(offset)?, affinity))
}
fn text_range(block: &str, start: u64, end: u64) -> Result<RichSelectionKind> {
    Ok(RichSelectionKind::TextRange {
        anchor: point(block, start, Affinity::After)?,
        focus: point(block, end, Affinity::After)?,
    })
}
fn restricted(
    c: &EditorContext,
    raw: &Value,
    selection: RichSelectionKind,
) -> Result<RichLocalSession> {
    let mut a = RichLocalSession::try_new(
        c.clone(),
        admit(c, raw)?,
        Some(selection),
        HistoryCapacity::default(),
    )?;
    let policy = RichRestrictedPolicy::try_new(Vec::<BlockId>::new())?
        .with_ranges([RangeId::try_new("r1")?])?;
    a.set_restricted_editing(&a.snapshot(), Some(policy))?;
    Ok(a)
}
fn texts(c: &EditorContext, a: &RichLocalSession) -> Result<Vec<(String, bool)>> {
    let root = encode(c, a.state().document())?;
    Ok(root["children"][0]["children"]
        .as_array()
        .ok_or("runs")?
        .iter()
        .map(|run| {
            (
                run["text"].as_str().unwrap_or_default().to_owned(),
                run["formats"].as_array().is_some_and(|formats| !formats.is_empty()),
            )
        })
        .collect())
}

#[test]
fn v6_admits_range_ids_wherever_they_mark_text_and_v5_refuses_the_format() -> Result {
    let v6 = context(6)?;
    assert!(v6.schema().supports_rich_editable_ranges());
    admit(&v6, &letter())?;
    // One id split by another format, split by protected text, or across blocks (as after
    // Enter inside a span) is valid: each piece is its own editable span.
    let bold = json!({"type":"breditor/strong","properties":{}});
    for good in [
        root(vec![block("p", vec![run("a", &[range("r1")]), run("b", &[range("r1"), bold])])]),
        root(vec![block(
            "p",
            vec![run("a", &[range("r1")]), run("b", &[]), run("c", &[range("r1")])],
        )]),
        root(vec![
            block("p", vec![run("a", &[range("r1")])]),
            block("q", vec![run("b", &[range("r1")])]),
        ]),
    ] {
        admit(&v6, &good)?;
    }
    assert!(admit(&v6, &root(vec![block("p", vec![run("a", &[range("bad id!")])])])).is_err());
    let v5 = context(5)?;
    assert!(!v5.schema().supports_rich_editable_ranges());
    assert!(admit(&v5, &letter()).is_err());
    Ok(())
}

#[test]
fn a_named_span_is_editable_and_the_protected_text_around_it_is_not() -> Result {
    let c = context(6)?;
    // Replacing the placeholder is admitted and keeps the span.
    let mut a = restricted(&c, &letter(), text_range("p", 5, 9)?)?;
    assert!(a.snapshot().selection_is_editable());
    a.replace_selection_plain_text(&a.snapshot(), "Ada")?;
    assert_eq!(
        texts(&c, &a)?,
        vec![("Dear ".into(), false), ("Ada".into(), true), (", welcome.".into(), false)]
    );
    // Typing at either boundary extends the span inward, whatever the affinity.
    a.set_selection(
        &a.snapshot(),
        Some(RichSelectionKind::TextRange {
            anchor: point("p", 8, Affinity::After)?,
            focus: point("p", 8, Affinity::After)?,
        }),
    )?;
    a.insert_plain_text(&a.snapshot(), " L.")?;
    a.set_selection(
        &a.snapshot(),
        Some(RichSelectionKind::TextRange {
            anchor: point("p", 5, Affinity::Before)?,
            focus: point("p", 5, Affinity::Before)?,
        }),
    )?;
    a.insert_plain_text(&a.snapshot(), "Dr ")?;
    assert_eq!(texts(&c, &a)?[1], ("Dr Ada L.".into(), true));
    let depth = a.undo_depth();
    // A selection over the boundary, protected deletion and emptying the span are refused.
    for (start, end) in [(3, 7), (0, 2), (5, 14)] {
        a.set_selection(&a.snapshot(), Some(text_range("p", start, end)?))?;
        assert!(!a.snapshot().selection_is_editable() || (start, end) == (5, 14));
        assert!(a.replace_selection_plain_text(&a.snapshot(), "").is_err(), "{start}..{end}");
    }
    assert_eq!(a.undo_depth(), depth);
    Ok(())
}

#[test]
fn copies_and_exports_omit_the_mark() -> Result {
    let c = context(6)?;
    let document = admit(&c, &letter())?;
    let selection = RichSelection::try_new(&document, text_range("p", 0, 14)?)?;
    let copy = RichClipboardFragment::copy_selection(&c, &document, &selection)?.ok_or("copy")?;
    let copied = encode(&c, copy.document())?;
    assert!(!copied.to_string().contains("editable-range"), "{copied}");
    let html = export_rich_html(&document_json(&c, &letter()), RichExportOptions::default())
        .map_err(|_| "html")?;
    assert!(html.value.contains(">Dear name, welcome.</p>"), "{}", html.value);
    assert!(!html.value.contains("range"), "{}", html.value);
    assert!(html.losses.is_empty());
    Ok(())
}

#[test]
fn enter_inside_a_span_keeps_both_pieces_valid_and_a_paste_into_a_span_joins_it() -> Result {
    let c = context(6)?;
    // Unrestricted Enter inside the span: both halves keep the id, the document stays valid.
    let mut a = RichLocalSession::try_new(
        c.clone(),
        admit(&c, &letter())?,
        Some(text_range("p", 7, 7)?),
        HistoryCapacity::default(),
    )?;
    let split = SplitTextBlock::capture(
        a.state().document(),
        &point("p", 7, Affinity::After)?,
        &BlockId::try_new("q")?,
        None,
    )?;
    a.dispatch(&a.snapshot(), &[RichAction::SplitTextBlock(split)], RichSelectionUpdate::Map)?;
    let split = encode(&c, a.state().document())?.to_string();
    assert_eq!(split.matches("breditor/editable-range").count(), 2, "{split}");
    // A rich paste inside a named span under restriction joins the span.
    let source = admit(&c, &letter())?;
    let copy = RichClipboardFragment::copy_selection(
        &c,
        &source,
        &RichSelection::try_new(&source, text_range("p", 0, 4)?)?,
    )?
    .ok_or("copy")?;
    let mut b = restricted(&c, &letter(), text_range("p", 7, 7)?)?;
    let target = text_range("p", 7, 7)?;
    b.paste_general_inline_clipboard(&b.snapshot(), &target, &copy, &[])?;
    assert_eq!(texts(&c, &b)?[1], ("naDearme".into(), true));
    Ok(())
}
