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
        BlockId, RichDocument, RichSelection, RichSelectionKind, RichTextPoint,
        rich_inline_math_source_admitted, standard_inline_extension_v1,
    },
    schema::{CompiledSchema, DocumentLimits, SchemaId, SchemaVersion},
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
