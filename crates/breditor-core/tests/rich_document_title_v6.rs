//! Rich V6 document title (`docs/RICH_LANGUAGE_V6.md` slice 13): an optional plain-text
//! block that the root admits at most once, only as its first child. It is never split,
//! joined, converted or moved; Enter moves to the body and a multi-line paste keeps the
//! first line in the title. V1–V5 refuse it.
#![cfg(feature = "experimental-rich-content")]
#[path = "support/coverage_fixture.rs"]
#[allow(dead_code)]
mod fixture;
use breditor_core::{
    codec::DocumentJsonCodecV2,
    document::{Format, PropertyMap},
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, RichDocument, RichDocumentTitle, RichLocalOutcome, RichLocalSession,
        RichSelectionFormatChange, RichSelectionKind, RichTextPoint,
        actions::{JoinTextBlocks, MoveBlock, SetHeading, SplitTextBlock},
        standard_inline_extension_v1,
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
        4 => CompiledSchema::try_compile_rich_content_profile_v4(id, &extensions)?,
        5 => CompiledSchema::try_compile_rich_content_profile_v5(id, &extensions)?,
        6 => CompiledSchema::try_compile_rich_content_profile_v6(id, &extensions)?,
        _ => return Err("revision".into()),
    };
    Ok(EditorContext::new(schema, DocumentLimits::default()))
}
fn admit(c: &EditorContext, root: &Value) -> Result<RichDocument> {
    let mut input = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/layout","version":1},"schemaFingerprint":c.schema().fingerprint().to_string(),"root":null});
    input["root"] = root.clone();
    Ok(RichDocument::try_admit(
        c.schema(),
        DocumentJsonCodecV2::new(c.schema().clone()).decode(&input.to_string())?,
        c.limits(),
    )?)
}
fn encode(c: &EditorContext, d: &RichDocument) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(
        &DocumentJsonCodecV2::new(c.schema().clone()).encode(d.document())?,
    )?["root"]
        .clone())
}
fn title(id: &str, text: &str) -> Value {
    fixture::element(
        "document-title",
        id,
        if text.is_empty() {
            vec![]
        } else {
            vec![json!({"kind":"text","text":text,"formats":[]})]
        },
    )
}
fn root(children: Vec<Value>) -> Value {
    let mut root = fixture::element("document", "unused", children);
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn id(value: &str) -> Result<BlockId> {
    Ok(BlockId::try_new(value)?)
}
fn caret(block: &str, offset: u64) -> Result<RichSelectionKind> {
    range(block, offset, offset)
}
fn range(block: &str, start: u64, end: u64) -> Result<RichSelectionKind> {
    let point = |offset| -> Result<RichTextPoint> {
        Ok(RichTextPoint::new(id(block)?, TextOffset::try_new(offset)?, Affinity::After))
    };
    Ok(RichSelectionKind::TextRange { anchor: point(start)?, focus: point(end)? })
}
fn session(
    c: &EditorContext,
    raw: &Value,
    selection: RichSelectionKind,
) -> Result<RichLocalSession> {
    Ok(RichLocalSession::try_new(
        c.clone(),
        admit(c, raw)?,
        Some(selection),
        HistoryCapacity::default(),
    )?)
}
fn caret_of(a: &RichLocalSession) -> Option<(String, u64)> {
    match a.state().selection().map(|s| s.kind().clone()) {
        Some(RichSelectionKind::TextRange { focus, .. }) => {
            Some((focus.block().as_str().to_owned(), focus.offset().get()))
        }
        _ => None,
    }
}

#[test]
fn v6_admits_one_leading_plain_title_and_older_languages_refuse_it() -> Result {
    let v6 = context(6)?;
    assert!(v6.schema().supports_rich_document_title());
    let titled = root(vec![title("t", "Quarterly plan"), fixture::paragraph("p", "Body")]);
    let document = admit(&v6, &titled)?;
    assert_eq!(RichDocumentTitle::read(&document).as_deref(), Some("Quarterly plan"));
    assert_eq!(RichDocumentTitle::block(&document), Some(id("t")?));
    let untitled = admit(&v6, &root(vec![fixture::paragraph("p", "Body")]))?;
    assert_eq!(RichDocumentTitle::read(&untitled), None);
    // Empty is allowed, and exactly 1024 bytes is the bound.
    admit(&v6, &root(vec![title("t", ""), fixture::paragraph("p", "")]))?;
    admit(&v6, &root(vec![title("t", &"é".repeat(512)), fixture::paragraph("p", "")]))?;
    let mut bold = title("t", "Bold");
    bold["children"][0]["formats"] = json!([{"type":"breditor/strong","properties":{}}]);
    for bad in [
        root(vec![fixture::paragraph("p", "Body"), title("t", "Late")]),
        root(vec![title("t", "One"), title("u", "Two"), fixture::paragraph("p", "")]),
        root(vec![title("t", "Only")]),
        root(vec![title("t", "Two\nlines"), fixture::paragraph("p", "")]),
        root(vec![title("t", "Carriage\rreturn"), fixture::paragraph("p", "")]),
        root(vec![title("t", &"x".repeat(1025)), fixture::paragraph("p", "")]),
        root(vec![bold, fixture::paragraph("p", "")]),
    ] {
        assert!(admit(&v6, &bad).is_err(), "{bad}");
    }
    for revision in [4, 5] {
        let old = context(revision)?;
        assert!(!old.schema().supports_rich_document_title());
        assert!(admit(&old, &titled).is_err());
    }
    Ok(())
}

#[test]
fn set_document_title_inserts_replaces_and_removes_in_one_history_group_each() -> Result {
    let c = context(6)?;
    let raw = root(vec![fixture::paragraph("p", "Body")]);
    let mut a = session(&c, &raw, caret("p", 0)?)?;
    let original = encode(&c, a.state().document())?;
    assert_eq!(
        a.set_document_title(&a.snapshot(), Some(&id("t")?), Some("Plan"))?,
        RichLocalOutcome::ContentCommitted
    );
    assert_eq!(encode(&c, a.state().document())?["children"][0], title("t", "Plan"));
    // Replacing keeps the identity; the supplied one is ignored.
    a.set_document_title(&a.snapshot(), Some(&id("ignored")?), Some(""))?;
    assert_eq!(encode(&c, a.state().document())?["children"][0], title("t", ""));
    a.set_document_title(&a.snapshot(), None, Some("Final"))?;
    assert_eq!(RichDocumentTitle::read(a.state().document()).as_deref(), Some("Final"));
    assert_eq!(a.undo_depth(), 3);
    // Removing a title with the caret inside moves the caret to the body start.
    a.set_selection(&a.snapshot(), Some(caret("t", 2)?))?;
    a.set_document_title(&a.snapshot(), None, None)?;
    assert_eq!(RichDocumentTitle::read(a.state().document()), None);
    assert_eq!(caret_of(&a), Some(("p".to_owned(), 0)));
    // A range from the title into the body, and a body that starts with a list, still
    // leave a caret at the first body text position.
    a.undo(&a.snapshot())?;
    a.set_selection(
        &a.snapshot(),
        Some(RichSelectionKind::TextRange {
            anchor: RichTextPoint::new(id("t")?, TextOffset::try_new(2)?, Affinity::After),
            focus: RichTextPoint::new(id("p")?, TextOffset::try_new(3)?, Affinity::After),
        }),
    )?;
    a.set_document_title(&a.snapshot(), None, None)?;
    assert_eq!(caret_of(&a), Some(("p".to_owned(), 0)));
    let item = fixture::element("list-item", "i", vec![fixture::paragraph("ip", "Item")]);
    let list = fixture::element("bullet-list", "l", vec![item]);
    let listed = root(vec![title("t", "Plan"), list]);
    let mut b = session(&c, &listed, caret("t", 1)?)?;
    b.set_document_title(&b.snapshot(), None, None)?;
    assert_eq!(caret_of(&b), Some(("ip".to_owned(), 0)));
    assert_eq!(
        a.set_document_title(&a.snapshot(), None, None)?,
        RichLocalOutcome::Unchanged,
        "removing an absent title is a no-op"
    );
    for _ in 0..4 {
        a.undo(&a.snapshot())?;
    }
    assert_eq!(encode(&c, a.state().document())?, original);
    // Inserting needs an identity; text is bounded and has no line breaks.
    assert!(a.set_document_title(&a.snapshot(), None, Some("x")).is_err());
    assert!(a.set_document_title(&a.snapshot(), Some(&id("t")?), Some("a\nb")).is_err());
    assert!(a.set_document_title(&a.snapshot(), Some(&id("t")?), Some(&"x".repeat(1025))).is_err());
    assert!(a.set_document_title(&a.snapshot(), Some(&id("p")?), Some("x")).is_err());
    // V5 refuses the command atomically.
    let old = context(5)?;
    let mut b = session(&old, &raw, caret("p", 0)?)?;
    assert!(b.set_document_title(&b.snapshot(), Some(&id("t")?), Some("x")).is_err());
    assert_eq!(b.undo_depth(), 0);
    Ok(())
}

#[test]
fn enter_never_splits_the_title_and_moves_to_the_body() -> Result {
    let c = context(6)?;
    let raw = root(vec![title("t", "Plan"), fixture::paragraph("p", "Body")]);
    let mut a = session(&c, &raw, caret("t", 2)?)?;
    a.enter_document_body(&a.snapshot(), &id("n")?)?;
    assert_eq!(caret_of(&a), Some(("p".to_owned(), 0)));
    assert_eq!(encode(&c, a.state().document())?, raw);
    assert_eq!(a.undo_depth(), 0, "a caret move is not a history step");
    // Selected title text is deleted in the same group.
    a.set_selection(&a.snapshot(), Some(range("t", 1, 3)?))?;
    a.enter_document_body(&a.snapshot(), &id("n")?)?;
    assert_eq!(RichDocumentTitle::read(a.state().document()).as_deref(), Some("Pn"));
    assert_eq!(caret_of(&a), Some(("p".to_owned(), 0)));
    assert_eq!(a.undo_depth(), 1);
    // A body that does not start with a root text block gets a fresh empty paragraph.
    let rule = fixture::element("horizontal-rule", "hr", vec![]);
    let raw = root(vec![title("t", "Plan"), rule, fixture::paragraph("p", "Body")]);
    let mut b = session(&c, &raw, caret("t", 4)?)?;
    b.enter_document_body(&b.snapshot(), &id("n")?)?;
    let encoded = encode(&c, b.state().document())?;
    assert_eq!(encoded["children"][1], fixture::paragraph("n", ""));
    assert_eq!(caret_of(&b), Some(("n".to_owned(), 0)));
    assert_eq!(b.undo_depth(), 1);
    // Outside the title it is refused.
    b.set_selection(&b.snapshot(), Some(caret("p", 0)?))?;
    assert!(b.enter_document_body(&b.snapshot(), &id("m")?).is_err());
    Ok(())
}

#[test]
fn multi_line_paste_keeps_the_first_line_in_the_title() -> Result {
    let c = context(6)?;
    let raw = root(vec![title("t", "Plan"), fixture::paragraph("p", "Body")]);
    let mut a = session(&c, &raw, caret("t", 4)?)?;
    a.paste_document_title_text(&a.snapshot(), " A\r\nsecond\nthird", &[id("x")?, id("y")?])?;
    let encoded = encode(&c, a.state().document())?;
    assert_eq!(encoded["children"][0], title("t", "Plan A"));
    assert_eq!(encoded["children"][1], fixture::paragraph("x", "second"));
    assert_eq!(encoded["children"][2], fixture::paragraph("y", "third"));
    assert_eq!(encoded["children"][3], fixture::paragraph("p", "Body"));
    assert_eq!(caret_of(&a), Some(("y".to_owned(), 5)));
    assert_eq!(a.undo_depth(), 1);
    a.undo(&a.snapshot())?;
    assert_eq!(encode(&c, a.state().document())?, raw);
    // One line stays in the title; too few identities are refused atomically.
    a.set_selection(&a.snapshot(), Some(caret("t", 0)?))?;
    a.paste_document_title_text(&a.snapshot(), "My ", &[])?;
    assert_eq!(RichDocumentTitle::read(a.state().document()).as_deref(), Some("My Plan"));
    assert!(a.paste_document_title_text(&a.snapshot(), "a\nb", &[]).is_err());
    Ok(())
}

#[test]
fn the_title_is_never_split_joined_converted_moved_or_formatted() -> Result {
    let c = context(6)?;
    let raw = root(vec![title("t", "Plan"), fixture::paragraph("p", "Body")]);
    let mut a = session(&c, &raw, caret("t", 2)?)?;
    let document = a.state().document().clone();
    let point = RichTextPoint::new(id("t")?, TextOffset::try_new(2)?, Affinity::After);
    assert!(SplitTextBlock::capture(&document, &point, &id("n")?, None).is_err());
    assert!(JoinTextBlocks::capture(&document, &id("t")?, &id("p")?).is_err());
    assert!(SetHeading::capture(&document, &id("t")?, Some(1)).is_err());
    assert!(SetHeading::capture(&document, &id("t")?, None).is_err());
    assert!(MoveBlock::capture(&document, &id("t")?, None, None).is_err());
    // No other block moves before the title.
    let before = MoveBlock::capture(&document, &id("p")?, None, Some(&id("t")?));
    assert!(before.map_or(true, |action| action.apply(&c, &document).is_err()));
    // A hard break or pending format at a title caret is refused; typing stays plain.
    assert!(a.insert_hard_break(&a.snapshot()).is_err());
    let strong = Format::new(QualifiedName::try_new("breditor/strong")?, PropertyMap::default());
    assert!(
        a.change_selection_formats(
            &a.snapshot(),
            &[RichSelectionFormatChange::Set(strong.clone())]
        )
        .is_err()
    );
    a.insert_plain_text(&a.snapshot(), "#")?;
    assert_eq!(RichDocumentTitle::read(a.state().document()).as_deref(), Some("Pl#an"));
    // Formatting the whole document skips the title and formats the body.
    a.select_document(&a.snapshot())?;
    a.change_selection_formats(&a.snapshot(), &[RichSelectionFormatChange::Set(strong)])?;
    let encoded = encode(&c, a.state().document())?;
    assert_eq!(encoded["children"][0]["children"][0]["formats"], json!([]));
    assert_eq!(encoded["children"][1]["children"][0]["formats"].as_array().map(Vec::len), Some(1));
    // A whole-document replacement replaces everything the document selection covers, the title too.
    a.select_document(&a.snapshot())?;
    a.replace_document_plain_text(&a.snapshot(), &id("fresh")?, "New")?;
    let encoded = encode(&c, a.state().document())?;
    assert_eq!(encoded["children"], json!([fixture::paragraph("fresh", "New")]));
    Ok(())
}

#[test]
fn a_range_across_the_title_boundary_keeps_both_blocks_distinct() -> Result {
    let c = context(6)?;
    let raw = root(vec![title("t", "Plan"), fixture::paragraph("p", "Body")]);
    let mut a = session(&c, &raw, caret("t", 0)?)?;
    let anchor = RichTextPoint::new(id("t")?, TextOffset::try_new(2)?, Affinity::After);
    let focus = RichTextPoint::new(id("p")?, TextOffset::try_new(2)?, Affinity::After);
    let target = RichSelectionKind::TextRange { anchor, focus };
    a.replace_general_range_plain_text(&a.snapshot(), &target, "", &[])?;
    let encoded = encode(&c, a.state().document())?;
    assert_eq!(encoded["children"], json!([title("t", "Pl"), fixture::paragraph("p", "dy")]));
    Ok(())
}
