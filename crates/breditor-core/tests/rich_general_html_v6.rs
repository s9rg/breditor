//! Rich V6 General HTML Support (`docs/RICH_LANGUAGE_V6.md` slice 17): sealed element,
//! attribute and style laws; the HTML block container, carrier attribute lists and inline
//! element stacks; the four commands are one history group each; the live host policy gates
//! commands and paste; typing at an inline element's edge stays outside it; V5 refuses all of
//! it; and the HTML and Markdown exporters write the stored markup back.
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
        BlockId, RichDocument, RichExportOptions, RichGeneralHtmlError, RichGeneralHtmlPolicy,
        RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichSelectionKind,
        RichTextPoint, actions::RichActionError, export_rich_html, export_rich_markdown,
        is_valid_html_attributes, is_valid_html_stack, standard_inline_extension_v1,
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
fn root(children: Vec<Value>) -> Value {
    let mut root = fixture::element("document", "unused", children);
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn html_block(id: &str, name: &str, attributes: Option<&str>, children: Vec<Value>) -> Value {
    let mut node = fixture::element("html-block", id, children);
    node["properties"]["breditor/html-name"] = json!(name);
    if let Some(list) = attributes {
        node["properties"]["breditor/html-attributes"] = json!(list);
    }
    node
}
fn with_attributes(mut node: Value, list: &str) -> Value {
    node["properties"]["breditor/html-attributes"] = json!(list);
    node
}
fn stack(value: &str) -> Value {
    json!({"type":"breditor/html-inline","properties":{"breditor/html-stack":value}})
}
fn point(block: &str, offset: u64) -> Result<RichTextPoint> {
    Ok(RichTextPoint::new(BlockId::try_new(block)?, TextOffset::try_new(offset)?, Affinity::After))
}
fn caret(block: &str, offset: u64) -> Result<RichSelectionKind> {
    let point = point(block, offset)?;
    Ok(RichSelectionKind::TextRange { anchor: point.clone(), focus: point })
}
fn policy(elements: &[&str], attributes: &[&str]) -> Result<RichGeneralHtmlPolicy> {
    Ok(RichGeneralHtmlPolicy::try_new(
        elements.iter().map(|name| (*name).to_owned()).collect(),
        attributes.iter().map(|name| (*name).to_owned()).collect(),
    )?)
}
fn owner(c: &EditorContext, raw: &Value) -> Result<RichLocalSession> {
    let mut a = RichLocalSession::try_new(
        c.clone(),
        admit(c, raw)?,
        Some(caret("p", 0)?),
        HistoryCapacity::default(),
    )?;
    a.set_general_html_policy(policy(&["section", "span", "abbr"], &["class", "title", "data-*"])?);
    Ok(a)
}
fn policy_error(error: &RichLocalSessionError) -> bool {
    matches!(
        error,
        RichLocalSessionError::Action(RichActionError::GeneralHtml(RichGeneralHtmlError::Policy))
    )
}

#[test]
fn the_sealed_laws_admit_canonical_markup_only() {
    assert!(is_valid_html_attributes("p", r#"class="note" data-id="7" title="T &amp; C""#));
    assert!(!is_valid_html_attributes("p", r#"title="x" class="y""#), "names ascend");
    assert!(!is_valid_html_attributes("p", r#"onclick="x""#));
    assert!(!is_valid_html_attributes("p", r#"src="x""#));
    assert!(is_valid_html_attributes("p", r#"id="intro""#));
    for reserved in ["bm-intro", "toc-1", "fn-a", "fnref-a"] {
        assert!(!is_valid_html_attributes("p", &format!(r#"id="{reserved}""#)), "{reserved}");
    }
    assert!(!is_valid_html_attributes("p", r#"data-rich-id="x""#));
    assert!(!is_valid_html_attributes("p", r#"aria-describedby="x""#));
    assert!(!is_valid_html_attributes("p", r#"style="position: fixed""#));
    assert!(is_valid_html_attributes("time", r#"datetime="2026-12-11""#));
    assert!(!is_valid_html_attributes("p", r#"datetime="2026-12-11""#));
    assert!(is_valid_html_attributes("details", r#"open="""#));
    assert!(is_valid_html_stack(r#"<span class="x"><abbr title="Hypertext">"#));
    assert!(!is_valid_html_stack("<b>"), "native formats are not stacks");
    assert!(!is_valid_html_stack("<script>"));
}

#[test]
fn v6_admits_blocks_attributes_and_stacks_and_v5_refuses_them() -> Result {
    let c = context(6)?;
    let mut text = with_attributes(fixture::paragraph("p", ""), r#"class="lead""#);
    text["children"] = json!([{"kind":"text","text":"HTML","formats":[stack("<abbr>")]}]);
    let doc = root(vec![
        text,
        html_block(
            "s",
            "section",
            Some(r#"class="card""#),
            vec![
                fixture::paragraph("sp", "In"),
                html_block("n", "aside", None, vec![fixture::paragraph("np", "x")]),
            ],
        ),
        fixture::element(
            "blockquote",
            "q",
            vec![html_block("qd", "div", None, vec![fixture::paragraph("qdp", "q")])],
        ),
    ]);
    admit(&c, &doc)?;
    assert!(admit(&context(5)?, &doc).is_err());
    // Names outside the sealed sets, a non-carrier, cell spans and an HTML figure image.
    assert!(
        admit(&c, &root(vec![html_block("x", "script", None, vec![fixture::paragraph("p", "")])]))
            .is_err()
    );
    assert!(
        admit(
            &c,
            &root(vec![with_attributes(
                fixture::element("horizontal-rule", "h", vec![]),
                r#"class="x""#
            )])
        )
        .is_err()
    );
    let mut bad = fixture::paragraph("p", "");
    bad["children"] = json!([{"kind":"text","text":"x","formats":[stack("<span onclick=\"x\">")]}]);
    assert!(admit(&c, &root(vec![bad])).is_err());
    assert!(admit(&c, &root(vec![html_block("e", "section", None, vec![])])).is_err(), "nonempty");
    Ok(())
}

#[test]
fn the_four_commands_are_one_history_group_each_under_the_host_policy() -> Result {
    let c = context(6)?;
    let start = root(vec![fixture::paragraph("p", "One"), fixture::paragraph("p2", "Two")]);
    let mut a = owner(&c, &start)?;
    let before = encode(&c, a.state().document())?;
    let id = |value: &str| BlockId::try_new(value);
    assert_eq!(
        a.wrap_html_block(
            &a.snapshot(),
            &id("p")?,
            &id("p2")?,
            &id("w")?,
            "section",
            Some(r#"class="card""#)
        )?,
        RichLocalOutcome::ContentCommitted
    );
    let wrapped = encode(&c, a.state().document())?;
    assert_eq!(wrapped["children"][0]["type"], "breditor/html-block");
    assert_eq!(wrapped["children"][0]["children"].as_array().ok_or("body")?.len(), 2);
    // Host policy: a sealed name the host does not list is refused atomically.
    let error = a
        .wrap_html_block(&a.snapshot(), &id("p")?, &id("p")?, &id("w2")?, "aside", None)
        .err()
        .ok_or("refused")?;
    assert!(policy_error(&error), "{error:?}");
    let error = a
        .set_html_attributes(&a.snapshot(), &id("p")?, Some(r#"id="x""#))
        .err()
        .ok_or("refused")?;
    assert!(policy_error(&error), "{error:?}");
    assert!(a.set_html_attributes(&a.snapshot(), &id("p")?, Some(r#"onclick="x""#)).is_err());
    a.set_html_attributes(&a.snapshot(), &id("p")?, Some(r#"class="lead" data-n="1""#))?;
    assert_eq!(
        encode(&c, a.state().document())?["children"][0]["children"][0]["properties"]["breditor/html-attributes"],
        r#"class="lead" data-n="1""#
    );
    a.set_selection(
        &a.snapshot(),
        Some(RichSelectionKind::TextRange { anchor: point("p", 0)?, focus: point("p", 3)? }),
    )?;
    a.set_html_inline(&a.snapshot(), Some(r#"<span class="k"><abbr title="o">"#))?;
    let error = a.set_html_inline(&a.snapshot(), Some("<kbd>")).err().ok_or("refused")?;
    assert!(policy_error(&error), "{error:?}");
    a.unwrap_html_block(&a.snapshot(), &id("w")?)?;
    assert_eq!(a.undo_depth(), 4);
    // Undo walks back exactly, and the retained history survives the session codec.
    let codec = RichSessionJsonCodec::new(c.clone());
    let mut b = codec.decode(&codec.encode(&a)?)?;
    for _ in 0..4 {
        b.undo(&b.snapshot())?;
    }
    assert_eq!(encode(&c, b.state().document())?, before);
    b.redo(&b.snapshot())?;
    assert_eq!(encode(&c, b.state().document())?, wrapped);
    // Clearing is always admitted, even under an empty policy.
    a.set_general_html_policy(RichGeneralHtmlPolicy::default());
    a.set_html_attributes(&a.snapshot(), &id("p")?, None)?;
    a.set_selection(
        &a.snapshot(),
        Some(RichSelectionKind::TextRange { anchor: point("p", 0)?, focus: point("p", 3)? }),
    )?;
    a.set_html_inline(&a.snapshot(), None)?;
    let runs = encode(&c, a.state().document())?["children"][0]["children"].clone();
    assert_eq!(runs[0]["formats"], json!([]), "{runs}");
    // An HTML block whose element the policy no longer lists may lose its list, never gain one.
    a.set_general_html_policy(policy(&["section"], &["class"])?);
    a.wrap_html_block(&a.snapshot(), &id("p")?, &id("p2")?, &id("w3")?, "section", None)?;
    a.set_general_html_policy(policy(&["aside"], &["class"])?);
    let error = a
        .set_html_attributes(&a.snapshot(), &id("w3")?, Some(r#"class="x""#))
        .err()
        .ok_or("refused")?;
    assert!(policy_error(&error), "{error:?}");
    a.set_html_attributes(&a.snapshot(), &id("w3")?, None)?;
    // A V5 owner refuses every command.
    let mut old = owner(&context(5)?, &start)?;
    assert!(old.set_html_attributes(&old.snapshot(), &id("p")?, Some(r#"class="x""#)).is_err());
    Ok(())
}

#[test]
fn typing_at_an_inline_elements_edge_stays_outside_it() -> Result {
    let c = context(6)?;
    let mut text = fixture::paragraph("p", "");
    text["children"] = json!([{"kind":"text","text":"abc","formats":[stack("<span>")]}]);
    let mut a = owner(&c, &root(vec![text]))?;
    a.set_selection(&a.snapshot(), Some(caret("p", 3)?))?;
    a.insert_plain_text(&a.snapshot(), "!")?;
    a.set_selection(&a.snapshot(), Some(caret("p", 1)?))?;
    a.insert_plain_text(&a.snapshot(), "-")?;
    let runs = encode(&c, a.state().document())?["children"][0]["children"].clone();
    assert_eq!(runs[0]["text"], "a-bc", "{runs}");
    assert_eq!(runs[1]["text"], "!");
    assert_eq!(runs[1]["formats"], json!([]));
    Ok(())
}

#[test]
fn paste_of_markup_the_host_does_not_admit_is_refused() -> Result {
    use breditor_core::rich_content::{
        RichClipboardFragment, RichClipboardNamespace, RichSelection,
    };
    let c = context(6)?;
    let source = root(vec![html_block("s", "section", None, vec![fixture::paragraph("p", "x")])]);
    let mut a = owner(&c, &source)?;
    let document = a.state().document().clone();
    let selection =
        RichSelection::try_new(&document, RichSelectionKind::Node(BlockId::try_new("s")?))?;
    let copy =
        RichClipboardFragment::copy_selection(&c, &document, &selection)?.ok_or("payload")?;
    a.set_general_html_policy(policy(&["span"], &[])?);
    a.select_document(&a.snapshot())?;
    let error = a
        .paste_document_clipboard(
            &a.snapshot(),
            &copy,
            &mut RichClipboardNamespace::try_new("paste")?,
        )
        .err()
        .ok_or("refused")?;
    assert!(policy_error(&error), "{error:?}");
    Ok(())
}

#[test]
fn whole_document_replacement_checks_the_current_host_policy() -> Result {
    use breditor_core::rich_content::{
        RichClipboardFragment, RichClipboardNamespace, RichSelection,
    };
    let c = context(6)?;
    let source = admit(
        &c,
        &root(vec![html_block(
            "s",
            "section",
            Some(r#"class="kept""#),
            vec![fixture::paragraph("content", "Imported text")],
        )]),
    )?;
    let selection =
        RichSelection::try_new(&source, RichSelectionKind::Node(BlockId::try_new("s")?))?;
    let copy = RichClipboardFragment::copy_selection(&c, &source, &selection)?.ok_or("payload")?;
    let mut editor = owner(&c, &root(vec![fixture::paragraph("p", "Original")]))?;
    editor.insert_plain_text(&editor.snapshot(), "First edit. ")?;
    editor.undo(&editor.snapshot())?;
    let codec = RichSessionJsonCodec::new(c);
    let checkpoint = codec.encode(&editor)?;
    let snapshot = editor.snapshot();
    editor.set_general_html_policy(RichGeneralHtmlPolicy::default());
    let mut ids = RichClipboardNamespace::try_new("replacement")?;
    let error =
        editor.replace_document_clipboard(&snapshot, &copy, &mut ids).err().ok_or("refused")?;
    assert!(policy_error(&error), "{error:?}");
    assert_eq!(codec.encode(&editor)?, checkpoint);
    assert_eq!((editor.undo_depth(), editor.redo_depth()), (0, 1));

    editor.set_general_html_policy(policy(&["section"], &["class"])?);
    assert_eq!(
        editor.replace_document_clipboard(&snapshot, &copy, &mut ids)?,
        RichLocalOutcome::ContentCommitted
    );
    assert_eq!((editor.undo_depth(), editor.redo_depth()), (1, 0));
    Ok(())
}

#[test]
fn html_export_writes_stored_markup_and_markdown_falls_back() -> Result {
    let c = context(6)?;
    let mut text =
        with_attributes(fixture::paragraph("p", ""), r#"class="lead" style="margin-left: 2em""#);
    text["children"] = json!([
        {"kind":"text","text":"a","formats":[stack(r#"<span class="k">"#)]},
        {"kind":"text","text":"b","formats":[stack(r#"<span class="k">"#)]},
        {"kind":"text","text":"c","formats":[]}
    ]);
    let doc = root(vec![
        text,
        html_block("s", "section", Some(r#"data-x="1""#), vec![fixture::paragraph("sp", "In")]),
    ]);
    let html = export_rich_html(&input(&c, &doc), RichExportOptions::default())?;
    assert!(
        html.value.starts_with(r#"<p style="white-space:pre-wrap;margin-left: 2em" class="lead">"#),
        "{}",
        html.value
    );
    assert!(html.value.contains(r#"<span class="k">ab</span>c</p>"#), "{}", html.value);
    assert!(html.value.contains(r#"<section data-x="1"><p"#), "{}", html.value);
    let markdown = export_rich_markdown(&input(&c, &doc), RichExportOptions::default())?;
    assert!(markdown.value.starts_with("<p"), "{}", markdown.value);
    assert!(markdown.losses.iter().any(|loss| loss.code == "markdown-feature"));
    Ok(())
}
