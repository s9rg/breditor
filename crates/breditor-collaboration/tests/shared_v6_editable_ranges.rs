//! Shared rich V6 inline editable exceptions: a restricted policy that names a
//! `breditor/editable-range` id admits shared edits inside that span only. Protected
//! text around it is refused atomically, the format replicates as ordinary inline data,
//! and the policy JSON writes `ranges` only when it names any.
use breditor_collaboration::{
    Error,
    anchor::Affinity,
    rich_replica::{
        Command, SharedRichProfile,
        actions::{DeleteText, InsertText},
        restricted_policy_from_json, restricted_policy_json,
        selection::{Selection, TextPoint},
    },
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const SCHEMA: &str = "example/shared-v6-ranges";
fn profile() -> Result<SharedRichProfile> {
    let config = json!({"format":"breditor/shared-rich-profile","formatVersion":6,"schema":{"name":SCHEMA,"version":1},"extensions":[]}).to_string();
    Ok(SharedRichProfile::from_standard_configuration_json_v6(&config)?)
}
fn source(p: &SharedRichProfile) -> String {
    let range = json!({"type":"breditor/editable-range","properties":{"breditor/range-id":"r1"}});
    let root = json!({"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"room"},"children":[
        {"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":"p"},"children":[
            {"kind":"text","text":"Dear ","formats":[]},{"kind":"text","text":"name","formats":[range]},{"kind":"text","text":", welcome.","formats":[]}
        ]}
    ]});
    json!({"format":"breditor/document","formatVersion":2,"schema":{"name":SCHEMA,"version":1},"schemaFingerprint":p.schema().fingerprint().to_string(),"root":root}).to_string()
}
fn policy() -> String {
    json!({"format":"breditor/rich-restricted-policy","formatVersion":1,"editable":[],"ranges":["r1"]}).to_string()
}
fn runs(document: &str) -> Result<Vec<(String, bool)>> {
    let doc: Value = serde_json::from_str(document)?;
    Ok(doc["root"]["children"][0]["children"]
        .as_array()
        .ok_or("runs")?
        .iter()
        .map(|run| {
            (
                run["text"].as_str().unwrap_or_default().to_owned(),
                run["formats"].as_array().is_some_and(|f| !f.is_empty()),
            )
        })
        .collect())
}

#[test]
fn a_named_span_is_editable_in_a_shared_room_and_protected_text_is_not() -> Result {
    let p = profile()?;
    let mut a = p.create(&source(&p), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    assert!(a.set_restricted_editing_json_guarded(&a.observe()?, &policy())?);
    let caret = TextPoint { block: "p".into(), offset: 7, affinity: Affinity::After };
    a.set_selection(Some(&Selection::TextRange { anchor: caret.clone(), focus: caret }))?;
    let view: Value = serde_json::from_str(&a.view_json()?)?;
    assert_eq!(view["restricted"], json!({"editable":[],"selectionEditable":true,"ranges":["r1"]}));
    // Typing inside the span is admitted and replicates with the span's mark.
    assert!(a.apply(vec![Command::InsertText(InsertText {
        block: "p".into(),
        offset: 7,
        text: "-x-".into()
    })])?);
    b.receive_frame(&a.update_frame()?)?;
    assert_eq!(runs(b.document_json())?[1], ("na-x-me".into(), true));
    // Deleting protected text or emptying the span is refused atomically.
    let before = a.document_json().to_owned();
    for (offset, length) in [(0_u32, 2_u32), (5, 7)] {
        assert!(matches!(
            a.apply(vec![Command::DeleteText(DeleteText { block: "p".into(), offset, length })]),
            Err(Error::Restricted)
        ));
    }
    assert_eq!(a.document_json(), before);
    Ok(())
}

#[test]
fn the_policy_json_writes_ranges_only_when_present() -> Result {
    let parsed = restricted_policy_from_json(&policy())?.ok_or("policy")?;
    assert_eq!(restricted_policy_json(&parsed), policy());
    let blocks =
        json!({"format":"breditor/rich-restricted-policy","formatVersion":1,"editable":["p"]})
            .to_string();
    let parsed = restricted_policy_from_json(&blocks)?.ok_or("policy")?;
    assert_eq!(restricted_policy_json(&parsed), blocks);
    assert!(restricted_policy_from_json(r#"{"format":"breditor/rich-restricted-policy","formatVersion":1,"editable":[],"ranges":["bad id!"]}"#).is_err());
    Ok(())
}

#[test]
fn shared_typing_at_a_span_edge_or_over_its_placeholder_joins_the_span() -> Result {
    let p = profile()?;
    let mut a = p.create(&source(&p), "101".into())?;
    assert!(a.set_restricted_editing_json_guarded(&a.observe()?, &policy())?);
    // Replace the whole placeholder: the new text takes the span's mark.
    let start = TextPoint { block: "p".into(), offset: 5, affinity: Affinity::Before };
    let end = TextPoint { block: "p".into(), offset: 9, affinity: Affinity::After };
    a.set_selection(Some(&Selection::TextRange { anchor: start.clone(), focus: end }))?;
    assert!(a.insert_plain_text("Ada")?);
    assert_eq!(
        runs(a.document_json())?,
        vec![("Dear ".into(), false), ("Ada".into(), true), (", welcome.".into(), false)]
    );
    // A caret at the span's start, leaning on the protected run, still types into the span.
    a.set_selection(Some(&Selection::TextRange { anchor: start.clone(), focus: start }))?;
    assert!(a.insert_plain_text("Dr. ")?);
    assert_eq!(runs(a.document_json())?[1], ("Dr. Ada".into(), true));
    Ok(())
}
