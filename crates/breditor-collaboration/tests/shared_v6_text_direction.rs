//! Shared rich V6 per-run text direction (`docs/RICH_LANGUAGE_V6.md` slice 7):
//! `set_text_direction` is one ordinary selection-format change of `breditor/text-direction`
//! in one writer-local history step. It is independent of text language, replicates and merges
//! with concurrent edits, and shared V5 refuses it.
#![allow(clippy::needless_pass_by_value)] // Helpers take owned JSON literals for readable call sites.
use breditor_collaboration::{
    anchor::Affinity,
    rich_replica::{
        Command, RichReplica, SharedRichProfile,
        actions::InsertText,
        selection::{Selection, TextPoint},
    },
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const SCHEMA: &str = "example/shared-v6-direction";
fn config(revision: u32) -> String {
    json!({"format":"breditor/shared-rich-profile","formatVersion":revision,"schema":{"name":SCHEMA,"version":1},"extensions":[]}).to_string()
}
fn profile(version: u32) -> Result<SharedRichProfile> {
    let c = config(version);
    Ok(match version {
        5 => SharedRichProfile::from_standard_configuration_json_v5(&c)?,
        _ => SharedRichProfile::from_standard_configuration_json_v6(&c)?,
    })
}
fn run(text: &str, formats: &[Value]) -> Value {
    json!({"kind":"text","text":text,"formats":formats})
}
fn language(tag: &str) -> Value {
    json!({"type":"breditor/text-language","properties":{"breditor/language-tag":tag}})
}
fn direction(code: i64) -> Value {
    json!({"type":"breditor/text-direction","properties":{"breditor/direction":code}})
}
fn source(p: &SharedRichProfile, runs: Vec<Value>) -> String {
    let paragraph = json!({"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":"p"},"children":runs});
    let root = json!({"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"room"},"children":[paragraph]});
    json!({"format":"breditor/document","formatVersion":2,"schema":{"name":SCHEMA,"version":1},"schemaFingerprint":p.schema().fingerprint().to_string(),"root":root}).to_string()
}
fn runs(a: &RichReplica) -> Result<Value> {
    let doc = serde_json::from_str::<Value>(a.document_json())?;
    Ok(doc["root"]["children"][0]["children"].clone())
}
fn range(start: u32, end: u32) -> Selection {
    let point = |offset| TextPoint { block: "p".into(), offset, affinity: Affinity::After };
    Selection::TextRange { anchor: point(start), focus: point(end) }
}
fn set(a: &mut RichReplica, selection: &Selection, value: Option<&str>) -> Result<bool> {
    a.set_selection(Some(selection))?;
    Ok(a.set_text_direction_json_guarded(
        &a.observe()?,
        &json!({ "direction": value }).to_string(),
    )?)
}
fn sync(a: &mut RichReplica, b: &mut RichReplica) -> Result {
    let (x, y) = (a.update_frame()?, b.update_frame()?);
    a.receive_frame(&y)?;
    b.receive_frame(&x)?;
    assert_eq!(a.document_json(), b.document_json());
    Ok(())
}

#[test]
fn a_range_direction_replicates_keeps_language_and_undoes_per_writer() -> Result {
    let p = profile(6)?;
    let mut a = p.create(
        &source(&p, vec![run("Hello ", &[language("fr")]), run("world", &[])]),
        "101".into(),
    )?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    let original = runs(&a)?;
    assert!(set(&mut a, &range(3, 9), Some("rtl"))?);
    // A concurrent peer edit at the end of the paragraph.
    assert!(b.apply(vec![Command::InsertText(InsertText {
        block: "p".into(),
        offset: 11,
        text: "!".into()
    })])?);
    sync(&mut a, &mut b)?;
    assert_eq!(
        runs(&b)?,
        json!([
            run("Hel", &[language("fr")]),
            run("lo ", &[direction(2), language("fr")]),
            run("wor", &[direction(2)]),
            run("ld!", &[]),
        ])
    );
    // A new value replaces the old one; clearing removes only the direction.
    assert!(set(&mut a, &range(0, 5), Some("ltr"))?);
    assert!(set(&mut a, &range(0, 12), None)?);
    sync(&mut a, &mut b)?;
    assert_eq!(runs(&b)?, json!([run("Hello ", &[language("fr")]), run("world!", &[])]));
    // Writer A's Undo steps remove A's changes only; B's "!" stays.
    while a.undo()? {}
    sync(&mut a, &mut b)?;
    let mut expected = original;
    expected[1] = run("world!", &[]);
    assert_eq!(runs(&b)?, expected);
    Ok(())
}

#[test]
fn malformed_tokens_and_shared_v5_publish_nothing() -> Result {
    let p = profile(6)?;
    let mut a = p.create(&source(&p, vec![run("Hello", &[])]), "101".into())?;
    let before = a.document_json().to_owned();
    a.set_selection(Some(&range(0, 5)))?;
    for input in [r#"{"direction":"RTL"}"#, r#"{"direction":"auto"}"#, r"{}", r#"{"direction":2}"#]
    {
        assert!(a.set_text_direction_json_guarded(&a.observe()?, input).is_err(), "{input}");
    }
    assert_eq!(a.document_json(), before);
    let v5 = profile(5)?;
    let mut old = v5.create(&source(&v5, vec![run("Hello", &[])]), "303".into())?;
    old.set_selection(Some(&range(0, 5)))?;
    assert!(
        old.set_text_direction_json_guarded(&old.observe()?, r#"{"direction":"rtl"}"#).is_err()
    );
    // Shared V5 also refuses a seed carrying the format.
    assert!(v5.create(&source(&v5, vec![run("Hello", &[direction(2)])]), "404".into()).is_err());
    Ok(())
}
