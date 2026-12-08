//! Rich V6 per-run text direction (`docs/RICH_LANGUAGE_V6.md` slice 7): one inline format,
//! `breditor/text-direction` (1 ltr, 2 rtl), independent of text language. Setting it over a
//! range is one history group, a caret changes pending formats only, the command refuses V5 and
//! malformed tokens, and the HTML exporter writes the explicit `dir` in place of the derived one.
#![cfg(feature = "experimental-rich-content")]
#[path = "support/coverage_fixture.rs"]
#[allow(dead_code)]
mod fixture;
use breditor_core::{
    codec::{DocumentJsonCodecV2, RichSessionJsonCodec, decode_rich_text_direction_command},
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, RichDocument, RichExportOptions, RichLocalOutcome, RichLocalSession,
        RichSelectionKind, RichTextDirection, RichTextDirectionError, RichTextPoint,
        actions::RichActionError, export_rich_html, standard_inline_extension_v1,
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
fn direction(code: i64) -> Value {
    json!({"type":"breditor/text-direction","properties":{"breditor/direction":code}})
}
fn language(tag: &str) -> Value {
    json!({"type":"breditor/text-language","properties":{"breditor/language-tag":tag}})
}
fn run(text: &str, formats: &[Value]) -> Value {
    json!({"kind":"text","text":text,"formats":formats})
}
fn root_with(runs: Vec<Value>) -> Value {
    let mut root = fixture::element(
        "document",
        "unused",
        vec![fixture::element("paragraph", "p", runs), fixture::paragraph("q", "Other")],
    );
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn point(block: &str, offset: u64) -> Result<RichTextPoint> {
    Ok(RichTextPoint::new(BlockId::try_new(block)?, TextOffset::try_new(offset)?, Affinity::After))
}
fn range(block: &str, start: u64, end: u64) -> Result<RichSelectionKind> {
    Ok(RichSelectionKind::TextRange { anchor: point(block, start)?, focus: point(block, end)? })
}
fn owner(c: &EditorContext, raw: &Value, selection: RichSelectionKind) -> Result<RichLocalSession> {
    Ok(RichLocalSession::try_new(
        c.clone(),
        admit(c, raw)?,
        Some(selection),
        HistoryCapacity::default(),
    )?)
}
fn runs(c: &EditorContext, a: &RichLocalSession) -> Result<Value> {
    Ok(encode(c, a.state().document())?["children"][0]["children"].clone())
}

#[test]
fn v6_admits_exactly_ltr_and_rtl_and_v5_refuses_the_format() -> Result {
    let v6 = context(6)?;
    assert!(v6.schema().supports_rich_text_direction());
    for code in [1, 2] {
        admit(&v6, &root_with(vec![run("abc", &[direction(code)])]))?;
    }
    for bad in [
        direction(0),
        direction(3),
        json!({"type":"breditor/text-direction","properties":{"breditor/direction":"rtl"}}),
        json!({"type":"breditor/text-direction","properties":{}}),
    ] {
        assert!(
            admit(&v6, &root_with(vec![run("abc", std::slice::from_ref(&bad))])).is_err(),
            "{bad}"
        );
    }
    // One value per character.
    assert!(admit(&v6, &root_with(vec![run("abc", &[direction(1), direction(2)])])).is_err());
    let v5 = context(5)?;
    assert!(!v5.schema().supports_rich_text_direction());
    assert!(admit(&v5, &root_with(vec![run("abc", &[direction(2)])])).is_err());
    // The command codec refuses V5, other tokens and a missing field.
    assert!(decode_rich_text_direction_command(&v5, r#"{"direction":"rtl"}"#).is_err());
    for bad in [r#"{"direction":"RTL"}"#, r#"{"direction":"auto"}"#, r"{}", r#"{"direction":2}"#] {
        assert!(decode_rich_text_direction_command(&v6, bad).is_err(), "{bad}");
    }
    assert_eq!(
        decode_rich_text_direction_command(&v6, r#"{"direction":null}"#)?,
        None::<RichTextDirection>
    );
    Ok(())
}

#[test]
fn a_range_is_one_history_group_independent_of_language_and_a_caret_is_pending() -> Result {
    let c = context(6)?;
    let raw = root_with(vec![run("Hello ", &[language("fr")]), run("world", &[])]);
    let mut a = owner(&c, &raw, range("p", 3, 9)?)?;
    let original = encode(&c, a.state().document())?;
    assert_eq!(
        a.set_text_direction(&a.snapshot(), Some(RichTextDirection::Rtl))?,
        RichLocalOutcome::ContentCommitted
    );
    assert_eq!(a.undo_depth(), 1);
    // Language stays exactly where it was; only the selected characters gain the direction.
    assert_eq!(
        runs(&c, &a)?,
        json!([
            run("Hel", &[language("fr")]),
            run("lo ", &[direction(2), language("fr")]),
            run("wor", &[direction(2)]),
            run("ld", &[]),
        ])
    );
    let after = encode(&c, a.state().document())?;
    assert_eq!(after["children"][1], original["children"][1]);
    // Same value: an exact no-op. A new value replaces the old one.
    assert_eq!(
        a.set_text_direction(&a.snapshot(), Some(RichTextDirection::Rtl))?,
        RichLocalOutcome::Unchanged
    );
    a.set_selection(&a.snapshot(), Some(range("p", 6, 11)?))?;
    a.set_text_direction(&a.snapshot(), Some(RichTextDirection::Ltr))?;
    assert_eq!(
        runs(&c, &a)?,
        json!([
            run("Hel", &[language("fr")]),
            run("lo ", &[direction(2), language("fr")]),
            run("world", &[direction(1)]),
        ])
    );
    // A checkpoint restores the document and the history exactly.
    let codec = RichSessionJsonCodec::new(c.clone());
    let mut b = codec.decode(&codec.encode(&a)?)?;
    b.undo(&b.snapshot())?;
    assert_eq!(encode(&c, b.state().document())?, after);
    b.undo(&b.snapshot())?;
    assert_eq!(encode(&c, b.state().document())?, original);
    // Clearing removes only the direction.
    a.set_selection(&a.snapshot(), Some(range("p", 0, 11)?))?;
    assert_eq!(a.set_text_direction(&a.snapshot(), None)?, RichLocalOutcome::ContentCommitted);
    assert_eq!(runs(&c, &a)?, json!([run("Hello ", &[language("fr")]), run("world", &[])]));
    // A caret only changes pending typing formats.
    a.set_selection(&a.snapshot(), Some(range("p", 5, 5)?))?;
    let depth = a.undo_depth();
    a.set_text_direction(&a.snapshot(), Some(RichTextDirection::Rtl))?;
    assert_eq!(a.undo_depth(), depth);
    let pending = a.state().pending_formats().ok_or("pending")?;
    assert!(
        pending.iter().any(|f| RichTextDirection::from_format(f) == Ok(RichTextDirection::Rtl))
    );
    Ok(())
}

#[test]
fn v5_owners_refuse_the_command_atomically() -> Result {
    let c = context(5)?;
    let mut a = owner(&c, &root_with(vec![run("Hello", &[])]), range("p", 0, 5)?)?;
    let before = encode(&c, a.state().document())?;
    let error =
        a.set_text_direction(&a.snapshot(), Some(RichTextDirection::Rtl)).err().ok_or("refused")?;
    assert!(
        matches!(
            error,
            breditor_core::rich_content::RichLocalSessionError::Action(
                RichActionError::TextDirection(RichTextDirectionError::Profile)
            )
        ),
        "{error:?}"
    );
    assert_eq!(encode(&c, a.state().document())?, before);
    assert_eq!(a.undo_depth(), 0);
    Ok(())
}

#[test]
fn html_export_writes_the_explicit_dir_in_place_of_the_derived_one() -> Result {
    let c = context(6)?;
    let raw = root_with(vec![
        run("plain ", &[direction(2)]),
        run("arabic ", &[language("ar"), direction(1)]),
        run("french", &[language("fr")]),
    ]);
    let html = export_rich_html(&input(&c, &raw), RichExportOptions::default())?.value;
    assert!(html.contains(r#"<span dir="rtl">plain </span>"#), "{html}");
    assert!(html.contains(r#"<span lang="ar" dir="ltr">arabic </span>"#), "{html}");
    assert!(html.contains(r#"<span lang="fr" dir="ltr">french</span>"#), "{html}");
    Ok(())
}
