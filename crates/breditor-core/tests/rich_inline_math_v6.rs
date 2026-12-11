//! Rich V6 inline math grammar (`docs/RICH_LANGUAGE_V6.md` slice 12): one valued inline format,
//! `breditor/inline-math`, over the exact text of its source. It is an atomic unit like a
//! mention (whole copies only, selections snap out of it); V5 has no such format.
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
        BlockId, RichDocument, RichInlineMathError, RichLocalOutcome, RichLocalSession,
        RichLocalSessionError, RichSelection, RichSelectionKind, RichTextPoint,
        actions::RichActionError, rich_inline_math_source_admitted, standard_inline_extension_v1,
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
fn admit(c: &EditorContext, root: &Value) -> Result<RichDocument> {
    let mut input = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/layout","version":1},"schemaFingerprint":c.schema().fingerprint().to_string(),"root":null});
    input["root"] = root.clone();
    Ok(RichDocument::try_admit(
        c.schema(),
        DocumentJsonCodecV2::new(c.schema().clone()).decode(&input.to_string())?,
        c.limits(),
    )?)
}
fn math(source: &str) -> Value {
    json!({"type":"breditor/inline-math","properties":{"breditor/math-source":source}})
}
fn run(text: &str, formats: &[Value]) -> Value {
    json!({"kind":"text","text":text,"formats":formats})
}
fn root(runs: Vec<Value>) -> Value {
    let mut root =
        fixture::element("document", "unused", vec![fixture::element("paragraph", "p", runs)]);
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn point(offset: u64) -> Result<RichTextPoint> {
    Ok(RichTextPoint::new(BlockId::try_new("p")?, TextOffset::try_new(offset)?, Affinity::After))
}

#[test]
fn v6_admits_whole_inline_math_units_and_v5_refuses_the_format() -> Result {
    let (v6, v5) = (context(6)?, context(5)?);
    let bold = json!({"type":"breditor/strong","properties":{}});
    let good = root(vec![
        run("Area ", &[]),
        run("\\pi r^2", &[math("\\pi r^2")]),
        run(" twice ", &[]),
        // Two adjacent equal units, the second half bold: still whole copies.
        run("x^2x", &[math("x^2")]),
        run("^2", &[math("x^2"), bold.clone()]),
    ]);
    admit(&v6, &good)?;
    assert!(admit(&v5, &good).is_err(), "V5 declares no inline math format");
    for bad in [
        // Partial copies of the source.
        root(vec![run("\\pi r", &[math("\\pi r^2")])]),
        root(vec![run("x^2x", &[math("x^2")])]),
        // Blank, multi-line, control and oversized sources.
        root(vec![run(" ", &[math(" ")])]),
        root(vec![run("a\nb", &[math("a\nb")])]),
        root(vec![run("a\u{7}", &[math("a\u{7}")])]),
        root(vec![run(&"x".repeat(1025), &[math(&"x".repeat(1025))])]),
        // A second property or a missing source.
        root(vec![run(
            "x",
            &[
                json!({"type":"breditor/inline-math","properties":{"breditor/math-source":"x","breditor/title":"t"}}),
            ],
        )]),
        root(vec![run("x", &[json!({"type":"breditor/inline-math","properties":{}})])]),
    ] {
        assert!(admit(&v6, &bad).is_err(), "{bad}");
    }
    assert!(rich_inline_math_source_admitted("\\frac{a}{b}"));
    assert!(!rich_inline_math_source_admitted("a\tb"));
    Ok(())
}

#[test]
fn selections_snap_out_of_inline_math_like_mentions() -> Result {
    let c = context(6)?;
    let document =
        admit(&c, &root(vec![run("ab", &[]), run("x^2", &[math("x^2")]), run("cd", &[])]))?;
    // A caret inside the unit moves to its nearest edge; a range expands outward.
    let caret = RichSelection::try_new(
        &document,
        RichSelectionKind::TextRange { anchor: point(3)?, focus: point(3)? },
    )?;
    assert_eq!(caret.kind(), &RichSelectionKind::TextRange { anchor: point(2)?, focus: point(2)? });
    let range = RichSelection::try_new(
        &document,
        RichSelectionKind::TextRange { anchor: point(1)?, focus: point(4)? },
    )?;
    assert_eq!(range.kind(), &RichSelectionKind::TextRange { anchor: point(1)?, focus: point(5)? });
    Ok(())
}

fn caret_range(start: u64, end: u64) -> Result<RichSelectionKind> {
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
fn runs(c: &EditorContext, a: &RichLocalSession) -> Result<Value> {
    let encoded = serde_json::from_str::<Value>(
        &DocumentJsonCodecV2::new(c.schema().clone()).encode(a.state().document().document())?,
    )?;
    Ok(encoded["root"]["children"][0]["children"].clone())
}
fn strong() -> Value {
    json!({"type":"breditor/strong","properties":{}})
}

#[test]
fn inserting_inline_math_is_one_unit_and_one_history_group() -> Result {
    let c = context(6)?;
    let raw = root(vec![run("Area  ok", &[strong()])]);
    let mut a = session(&c, &raw, caret_range(5, 5)?)?;
    assert_eq!(
        a.insert_inline_math(&a.snapshot(), &caret_range(5, 5)?, "\\pi r^2")?,
        RichLocalOutcome::ContentCommitted
    );
    // The formula keeps the range start's styles; its text is exactly the source.
    assert_eq!(
        runs(&c, &a)?,
        json!([
            run("Area ", &[strong()]),
            run("\\pi r^2", &[math("\\pi r^2"), strong()]),
            run(" ok", &[strong()])
        ])
    );
    assert_eq!(a.undo_depth(), 1);
    // The caret after it never inherits the unit.
    assert!(
        a.state()
            .pending_formats()
            .ok_or("pending")?
            .iter()
            .all(|f| f.kind().as_str() != "breditor/inline-math")
    );
    a.insert_plain_text(&a.snapshot(), "x")?;
    assert_eq!(runs(&c, &a)?[2], run("x ok", &[strong()]));
    a.undo(&a.snapshot())?;
    a.undo(&a.snapshot())?;
    assert_eq!(runs(&c, &a)?, json!([run("Area  ok", &[strong()])]));
    Ok(())
}

#[test]
fn a_range_inside_a_formula_replaces_the_whole_formula() -> Result {
    let c = context(6)?;
    let raw = root(vec![run("A ", &[]), run("x^2", &[math("x^2")]), run(" B", &[])]);
    let mut a = session(&c, &raw, caret_range(0, 0)?)?;
    // Snapped outward: editing a formula replaces all of it, never a piece.
    a.insert_inline_math(&a.snapshot(), &caret_range(3, 4)?, "y^3")?;
    assert_eq!(runs(&c, &a)?, json!([run("A ", &[]), run("y^3", &[math("y^3")]), run(" B", &[])]));
    Ok(())
}

#[test]
fn inline_math_insertion_refuses_bad_sources_targets_and_old_profiles() -> Result {
    let c = context(6)?;
    let raw = root(vec![run("Text", &[])]);
    let mut a = session(&c, &raw, caret_range(0, 0)?)?;
    let before = runs(&c, &a)?;
    for source in ["", "  ", "a\nb", "tab\tx", &"x".repeat(1025)] {
        assert!(matches!(
            a.insert_inline_math(&a.snapshot(), &caret_range(1, 1)?, source),
            Err(RichLocalSessionError::Action(RichActionError::InlineMath(
                RichInlineMathError::Source
            )))
        ));
    }
    assert!(a.insert_inline_math(&a.snapshot(), &caret_range(1, 1)?, &"x".repeat(1024)).is_ok());
    a.undo(&a.snapshot())?;
    assert_eq!(runs(&c, &a)?, before);
    // A node or document selection is not a text target.
    let node = RichSelectionKind::Node(BlockId::try_new("p")?);
    assert!(a.insert_inline_math(&a.snapshot(), &node, "x").is_err());
    let v5 = context(5)?;
    let mut old = session(&v5, &raw, caret_range(0, 0)?)?;
    assert!(matches!(
        old.insert_inline_math(&old.snapshot(), &caret_range(1, 1)?, "x"),
        Err(RichLocalSessionError::Action(RichActionError::InlineMath(
            RichInlineMathError::Profile
        )))
    ));
    Ok(())
}
