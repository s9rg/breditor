//! Rich V6 HTML comments (`docs/RICH_LANGUAGE_V6.md` slice 16): an atomic block comment admitted
//! wherever a horizontal rule is, and an inline comment format on its anchor text. The comment
//! data law is sealed in V6; insert, change and delete are one history group each; typing never
//! inherits an inline comment; V5 refuses both; and the HTML exporter writes them back as comments.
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
        RichHtmlCommentAnchor, RichHtmlCommentError, RichHtmlCommentPlacement, RichLocalOutcome,
        RichLocalSession, RichLocalSessionError, RichSelectionFormatChange, RichSelectionKind,
        RichTextPoint, actions::RichActionError, export_rich_html, export_rich_markdown,
        is_valid_html_comment_text, standard_inline_extension_v1,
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
fn comment(id: &str, text: &str) -> Value {
    let mut node = fixture::element("html-comment", id, vec![]);
    node["properties"]["breditor/comment-text"] = json!(text);
    node
}
fn anchor(id: &str, placement: i64, text: &str) -> Value {
    json!({"type":"breditor/html-comment-anchor","properties":{"breditor/comment-id":id,"breditor/comment-placement":placement,"breditor/comment-text":text}})
}
fn root(children: Vec<Value>) -> Value {
    let mut root = fixture::element("document", "unused", children);
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn point(block: &str, offset: u64) -> Result<RichTextPoint> {
    Ok(RichTextPoint::new(BlockId::try_new(block)?, TextOffset::try_new(offset)?, Affinity::After))
}
fn caret(block: &str, offset: u64) -> Result<RichSelectionKind> {
    let point = point(block, offset)?;
    Ok(RichSelectionKind::TextRange { anchor: point.clone(), focus: point })
}
fn owner(c: &EditorContext, raw: &Value) -> Result<RichLocalSession> {
    Ok(RichLocalSession::try_new(
        c.clone(),
        admit(c, raw)?,
        Some(caret("p", 0)?),
        HistoryCapacity::default(),
    )?)
}
fn ids(c: &EditorContext, a: &RichLocalSession) -> Result<Vec<String>> {
    Ok(encode(c, a.state().document())?["children"]
        .as_array()
        .ok_or("children")?
        .iter()
        .map(|node| node["properties"]["breditor/block-id"].as_str().unwrap_or_default().to_owned())
        .collect())
}

#[test]
fn the_comment_data_law_admits_html_comment_text_only() {
    for ok in ["", " x ", "a-b", "a--b", "a\nb\tc", "x--><!--y", "<!", "x>"] {
        assert!(is_valid_html_comment_text(ok), "{ok:?}");
    }
    let long = "x".repeat(4097);
    for bad in [
        ">x",
        "->x",
        "a-->b",
        "a<!--b",
        "a--!>b",
        "x<!-",
        "a\0b",
        "a\rb",
        "\u{7f}",
        &long,
        "x--><!-->y",
    ] {
        assert!(!is_valid_html_comment_text(bad), "{bad:?}");
    }
}

#[test]
fn v6_admits_block_comments_in_every_flow_and_inline_comments_and_v5_refuses_them() -> Result {
    let v6 = context(6)?;
    assert!(v6.schema().supports_rich_html_comments());
    let quote = fixture::element(
        "blockquote",
        "q",
        vec![fixture::paragraph("qp", "x"), comment("c2", "in quote")],
    );
    let mut text = fixture::paragraph("p", "");
    text["children"] = json!([
        {"kind":"text","text":"a","formats":[anchor("a1", 2, "lead")]},
        {"kind":"text","text":"b","formats":[]}
    ]);
    let good = root(vec![comment("c1", " head "), quote, text, comment("c3", "")]);
    admit(&v6, &good)?;
    // A comment may stand alone in a container flow.
    admit(&v6, &root(vec![fixture::element("blockquote", "q", vec![comment("c", "only")])]))?;
    let mut with_child = comment("c", "x");
    with_child["children"] = json!([{"kind":"text","text":"x","formats":[]}]);
    let mut missing = comment("c", "x");
    missing["properties"].as_object_mut().ok_or("p")?.remove("breditor/comment-text");
    let mut bad_anchor = fixture::paragraph("p", "");
    bad_anchor["children"] = json!([{"kind":"text","text":"a","formats":[anchor("a1", 3, "x")]}]);
    let mut bad_data = fixture::paragraph("p", "");
    bad_data["children"] = json!([{"kind":"text","text":"a","formats":[anchor("a1", 1, "x-->y")]}]);
    for bad in [
        root(vec![comment("c", "a-->b"), fixture::paragraph("p", "")]),
        root(vec![with_child, fixture::paragraph("p", "")]),
        root(vec![missing, fixture::paragraph("p", "")]),
        root(vec![bad_anchor]),
        root(vec![bad_data]),
    ] {
        assert!(admit(&v6, &bad).is_err(), "{bad}");
    }
    let v5 = context(5)?;
    assert!(!v5.schema().supports_rich_html_comments());
    assert!(admit(&v5, &root(vec![comment("c", "x"), fixture::paragraph("p", "")])).is_err());
    let mut v5_anchor = fixture::paragraph("p", "");
    v5_anchor["children"] = json!([{"kind":"text","text":"a","formats":[anchor("a1", 1, "x")]}]);
    assert!(admit(&v5, &root(vec![v5_anchor])).is_err());
    Ok(())
}

#[test]
fn insert_change_and_delete_are_one_history_group_each_and_restore_exactly() -> Result {
    let c = context(6)?;
    let start = root(vec![
        fixture::paragraph("p", "Text"),
        fixture::element("blockquote", "q", vec![fixture::paragraph("qp", "Quote")]),
    ]);
    let mut a = owner(&c, &start)?;
    let at_root = RichFlowPosition::new(RichFlowParent::Document, Some(BlockId::try_new("q")?));
    assert_eq!(
        a.insert_html_comment(&a.snapshot(), &at_root, &BlockId::try_new("c1")?, " note ")?,
        RichLocalOutcome::ContentCommitted
    );
    assert_eq!(ids(&c, &a)?, ["p", "c1", "q"]);
    // Inside a container flow, at its end.
    let in_quote = RichFlowPosition::new(RichFlowParent::Blockquote(BlockId::try_new("q")?), None);
    a.insert_html_comment(&a.snapshot(), &in_quote, &BlockId::try_new("c2")?, "quoted")?;
    assert_eq!(
        encode(&c, a.state().document())?["children"][2]["children"][1]["type"],
        "breditor/html-comment"
    );
    assert_eq!(a.undo_depth(), 2);
    // Data outside the law is refused atomically.
    let error = a
        .insert_html_comment(&a.snapshot(), &at_root, &BlockId::try_new("c3")?, "x-->")
        .err()
        .ok_or("refused")?;
    assert!(
        matches!(
            error,
            RichLocalSessionError::Action(RichActionError::HtmlComment(RichHtmlCommentError::Text))
        ),
        "{error:?}"
    );
    assert!(a.set_html_comment_text(&a.snapshot(), &BlockId::try_new("c1")?, "--!>").is_err());
    assert!(a.set_html_comment_text(&a.snapshot(), &BlockId::try_new("p")?, "x").is_err());
    let before = encode(&c, a.state().document())?;
    a.set_html_comment_text(&a.snapshot(), &BlockId::try_new("c1")?, "changed")?;
    assert_eq!(
        a.state().document().html_comment_text(&BlockId::try_new("c1")?).as_deref(),
        Some("changed")
    );
    assert_eq!(a.undo_depth(), 3);
    a.undo(&a.snapshot())?;
    assert_eq!(encode(&c, a.state().document())?, before);
    a.redo(&a.snapshot())?;
    // Delete is one group; a comment that is its flow's only child leaves the fresh floor paragraph.
    a.delete_html_comment(&a.snapshot(), &BlockId::try_new("c1")?, &BlockId::try_new("f1")?)?;
    assert_eq!(ids(&c, &a)?, ["p", "q"]);
    let deleted = encode(&c, a.state().document())?;
    let codec = RichSessionJsonCodec::new(c.clone());
    let mut b = codec.decode(&codec.encode(&a)?)?;
    b.undo(&b.snapshot())?;
    assert_eq!(ids(&c, &b)?, ["p", "c1", "q"]);
    b.redo(&b.snapshot())?;
    assert_eq!(encode(&c, b.state().document())?, deleted);
    let mut lone = owner(
        &c,
        &root(vec![
            fixture::paragraph("p", "x"),
            fixture::element("blockquote", "q", vec![comment("c", "only")]),
        ]),
    )?;
    lone.delete_html_comment(&lone.snapshot(), &BlockId::try_new("c")?, &BlockId::try_new("f")?)?;
    assert_eq!(
        encode(&c, lone.state().document())?["children"][1]["children"][0]["properties"]["breditor/block-id"],
        "f"
    );
    // A V5 owner refuses the commands.
    let v5 = context(5)?;
    let mut old = owner(&v5, &root(vec![fixture::paragraph("p", "x")]))?;
    assert!(
        old.insert_html_comment(
            &old.snapshot(),
            &RichFlowPosition::new(RichFlowParent::Document, None),
            &BlockId::try_new("c")?,
            "x"
        )
        .is_err()
    );
    Ok(())
}

#[test]
fn an_inline_comment_is_a_format_on_its_anchor_that_typing_never_inherits() -> Result {
    let c = context(6)?;
    let mut a = owner(&c, &root(vec![fixture::paragraph("p", "Text")]))?;
    let comment =
        RichHtmlCommentAnchor::try_new("hc-1", RichHtmlCommentPlacement::After, " note ")?;
    assert!(
        RichHtmlCommentAnchor::try_new("bad id", RichHtmlCommentPlacement::After, "x").is_err()
    );
    assert!(RichHtmlCommentAnchor::try_new("ok", RichHtmlCommentPlacement::Before, "-->").is_err());
    a.set_selection(
        &a.snapshot(),
        Some(RichSelectionKind::TextRange { anchor: point("p", 3)?, focus: point("p", 4)? }),
    )?;
    a.change_selection_formats(&a.snapshot(), &[RichSelectionFormatChange::Set(comment.format())])?;
    assert_eq!(a.undo_depth(), 1);
    let runs = encode(&c, a.state().document())?["children"][0]["children"].clone();
    assert_eq!(runs[1]["text"], "t");
    assert_eq!(RichHtmlCommentAnchor::of(&comment.format()), Some(comment.clone()));
    // Typing after the anchor does not extend the comment.
    a.set_selection(&a.snapshot(), Some(caret("p", 4)?))?;
    a.insert_plain_text(&a.snapshot(), "s")?;
    let runs = encode(&c, a.state().document())?["children"][0]["children"].clone();
    assert_eq!(runs.as_array().ok_or("runs")?.len(), 3, "{runs}");
    assert_eq!(runs[2]["text"], "s");
    assert_eq!(runs[2]["formats"], json!([]));
    let html = export_rich_html(
        &input(&c, &encode(&c, a.state().document())?),
        RichExportOptions::default(),
    )?
    .value;
    assert!(html.contains("Text<!-- note -->s"), "{html}");
    Ok(())
}

#[test]
fn html_export_writes_block_and_inline_comments_back() -> Result {
    let c = context(6)?;
    let mut text = fixture::paragraph("p", "");
    text["children"] = json!([
        {"kind":"text","text":"a","formats":[anchor("a1", 2, "lead")]},
        {"kind":"text","text":"b","formats":[]},
        {"kind":"text","text":"c","formats":[anchor("a2", 1, "one--><!--two")]}
    ]);
    let html = export_rich_html(
        &input(&c, &root(vec![comment("c1", " head "), text])),
        RichExportOptions::default(),
    )?
    .value;
    assert!(html.starts_with("<!-- head --><p"), "{html}");
    assert!(html.contains("><!--lead-->abc<!--one--><!--two--></p>"), "{html}");
    Ok(())
}

#[test]
fn markdown_keeps_block_comment_blank_lines_and_drops_an_inline_one_it_cannot_keep() -> Result {
    let c = context(6)?;
    let mut text = fixture::paragraph("p", "");
    text["children"] = json!([
        {"kind":"text","text":"x","formats":[anchor("a1", 1, "c\n \nd")]},
        {"kind":"text","text":"y","formats":[]}
    ]);
    let markdown = export_rich_markdown(
        &input(&c, &root(vec![comment("c1", "a\n\nb"), text])),
        RichExportOptions::default(),
    )?;
    // A fallback HTML block ends at a blank line and comments decode no references.
    assert_eq!(markdown.value, "<!--a\n\nb-->\n\n<p style=\"white-space:pre-wrap\">xy</p>");
    assert!(markdown.losses.iter().any(|loss| loss.code == "html-comment" && loss.count == 1));
    Ok(())
}
