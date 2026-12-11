//! Shared rich V6 inline math (`docs/RICH_LANGUAGE_V6.md` slice 12c): `insert_inline_math`
//! replaces a text range (or a selected formula, whole) by one atomic formula with the local
//! semantics, is one writer-local history step, converges between replicas and is refused by
//! shared V5.
use breditor_collaboration::{
    anchor::Affinity,
    rich_replica::{
        Command, RichReplica, SharedRichProfile,
        actions::InsertInlineMath,
        selection::{Selection, TextPoint},
    },
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const SCHEMA: &str = "example/shared-v6-inline-math";
fn profile(version: u32) -> Result<SharedRichProfile> {
    let c = json!({"format":"breditor/shared-rich-profile","formatVersion":version,"schema":{"name":SCHEMA,"version":1},"extensions":[]}).to_string();
    Ok(match version {
        5 => SharedRichProfile::from_standard_configuration_json_v5(&c)?,
        _ => SharedRichProfile::from_standard_configuration_json_v6(&c)?,
    })
}
fn source(p: &SharedRichProfile) -> String {
    let root = json!({"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"room"},"children":[
        {"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":"p"},"children":[
            {"kind":"text","text":"Area  ok","formats":[]}
        ]}
    ]});
    json!({"format":"breditor/document","formatVersion":2,"schema":{"name":SCHEMA,"version":1},"schemaFingerprint":p.schema().fingerprint().to_string(),"root":root}).to_string()
}
fn point(offset: u32) -> TextPoint {
    TextPoint { block: "p".into(), offset, affinity: Affinity::After }
}
fn range(start: u32, end: u32) -> Selection {
    Selection::TextRange { anchor: point(start), focus: point(end) }
}
fn runs(a: &RichReplica) -> Result<Value> {
    let doc = serde_json::from_str::<Value>(a.document_json())?;
    Ok(doc["root"]["children"][0]["children"].clone())
}
fn math(source: &str) -> Value {
    json!({"type":"breditor/inline-math","properties":{"breditor/math-source":source}})
}
fn sync(a: &mut RichReplica, b: &mut RichReplica) -> Result {
    let (x, y) = (a.update_frame()?, b.update_frame()?);
    a.receive_frame(&y)?;
    b.receive_frame(&x)?;
    assert_eq!(a.document_json(), b.document_json());
    Ok(())
}

#[test]
fn wire_shape_is_a_closed_snake_case_command() -> Result {
    let parsed: Command = serde_json::from_value(json!({"kind":"insert_inline_math","data":{
        "anchor":{"block":"p","offset":"5","affinity":"after"},"focus":{"block":"p","offset":"5","affinity":"after"},"source":"x"}}))?;
    assert!(
        matches!(parsed, Command::InsertInlineMath(InsertInlineMath { ref source, .. }) if source == "x")
    );
    assert!(
        serde_json::from_value::<Command>(json!({"kind":"insert_inline_math","data":{
            "anchor":{"block":"p","offset":"5","affinity":"after"},"focus":{"block":"p","offset":"5","affinity":"after"}}}))
        .is_err()
    );
    Ok(())
}

#[test]
fn inserting_and_replacing_a_formula_converges_and_undoes_per_writer() -> Result {
    let shared = profile(6)?;
    let mut a = shared.create(&source(&shared), "101".into())?;
    let mut b = shared.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    let input = json!({"selection":range(5, 5),"source":"\\pi r^2"}).to_string();
    assert!(a.insert_inline_math_json_guarded(&a.observe()?, &input)?);
    sync(&mut a, &mut b)?;
    let expected = json!([
        {"kind":"text","text":"Area ","formats":[]},
        {"kind":"text","text":"\\pi r^2","formats":[math("\\pi r^2")]},
        {"kind":"text","text":" ok","formats":[]}
    ]);
    assert_eq!(runs(&b)?, expected);
    // A range inside the formula replaces all of it (selections snap to its edges).
    let edit = json!({"selection":range(7, 8),"source":"e^x"}).to_string();
    assert!(b.insert_inline_math_json_guarded(&b.observe()?, &edit)?);
    sync(&mut a, &mut b)?;
    assert_eq!(runs(&a)?[1], json!({"kind":"text","text":"e^x","formats":[math("e^x")]}));
    // The editing writer's Undo restores the earlier formula for both replicas.
    assert!(b.undo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(runs(&a)?, expected);
    // A fresh insertion is one Undo step for its writer.
    let mut c = shared.create(&source(&shared), "303".into())?;
    let mut d = shared.join_frame("room".into(), "404".into(), &c.update_frame()?)?;
    assert!(c.insert_inline_math_json_guarded(&c.observe()?, &input)?);
    sync(&mut c, &mut d)?;
    assert!(c.undo()?);
    sync(&mut c, &mut d)?;
    assert_eq!(runs(&d)?, json!([{"kind":"text","text":"Area  ok","formats":[]}]));
    Ok(())
}

#[test]
fn bad_sources_targets_and_shared_v5_publish_nothing() -> Result {
    let p = profile(6)?;
    let mut a = p.create(&source(&p), "101".into())?;
    let before = a.document_json().to_owned();
    for bad in ["", " ", "a\nb", &"x".repeat(1025)] {
        let input = json!({"selection":range(1, 1),"source":bad}).to_string();
        assert!(a.insert_inline_math_json_guarded(&a.observe()?, &input).is_err(), "{bad:?}");
    }
    let unknown = json!({"selection":range(1, 1),"source":"x","extra":1}).to_string();
    assert!(a.insert_inline_math_json_guarded(&a.observe()?, &unknown).is_err());
    assert_eq!(a.document_json(), before);
    let v5 = profile(5)?;
    let mut old = v5.create(&source(&v5), "101".into())?;
    let input = json!({"selection":range(1, 1),"source":"x"}).to_string();
    assert!(old.insert_inline_math_json_guarded(&old.observe()?, &input).is_err());
    Ok(())
}
