//! Opt-in footnote extension in shared V4 rooms (docs/FOOTNOTES.md): the shared configuration
//! compiles to the same fingerprint as the local footnote profile, the generic `SetFormat`
//! inserts/edits/removes a footnote in one writer-local Undo step, peers converge (concurrent
//! edits of one note, an edit racing a deletion of its anchor, inserts racing typing), typing
//! never inherits a note and a checkpoint replays the history exactly. No grammar, causal model
//! or journal change.
use breditor_collaboration::{
    anchor::Affinity,
    rich_replica::{
        Command, RichReplica, SharedRichProfile,
        actions::{DeleteText, InsertText, SetFormat},
        selection::{Selection, TextPoint},
    },
};
use breditor_core::rich_content::{
    RichSearchEquivalence, RichSearchError, RichSearchMode, RichSearchQuery, RichSearchReplacement,
    RichSearchReplacementMode,
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const FOOTNOTE: &str = "breditor-footnote/footnote";
/// `breditor-editor/standard@4` + standard inline preset V1 + footnote V1
/// (`footnoteSchemaFingerprintV4`).
const FOOTNOTE_STANDARD_FINGERPRINT: &str =
    "sha256:c960e68bdbbe4dde5ada640a2f6c35497223489a873b09b0b531b86e60d75523";

fn config(footnote: bool) -> String {
    let extensions = if footnote {
        json!([{"id":{"name":FOOTNOTE,"version":1},"dependencies":[],"conflicts":[],"formats":[{"kind":FOOTNOTE,"revision":1,"properties":[
            {"name":"breditor-footnote/id","presence":"required","valueType":{"kind":"string","minimumUtf8Bytes":1,"maximumUtf8Bytes":64}},
            {"name":"breditor-footnote/text","presence":"required","valueType":{"kind":"string","minimumUtf8Bytes":1,"maximumUtf8Bytes":4096}}]}]}])
    } else {
        json!([])
    };
    json!({"format":"breditor/shared-rich-profile","formatVersion":4,"schema":{"name":"breditor-editor/standard","version":4},"extensions":extensions}).to_string()
}
fn note(id: &str, text: &str) -> Value {
    json!({"type":FOOTNOTE,"properties":{"breditor-footnote/id":id,"breditor-footnote/text":text}})
}
fn source(p: &SharedRichProfile, runs: &Value) -> String {
    json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"breditor-editor/standard","version":4},"schemaFingerprint":p.schema().fingerprint().to_string(),
        "root":{"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"room"},"children":[
            {"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":"p"},"children":runs}]}}).to_string()
}
fn runs(a: &RichReplica) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(a.document_json())?["root"]["children"][0]["children"].clone())
}
fn set(offset: u32, length: u32, format: Value, enabled: bool) -> Command {
    Command::SetFormat(SetFormat { block: "p".into(), offset, length, format, enabled })
}
fn caret(offset: u32, affinity: Affinity) -> Selection {
    let point = TextPoint { block: "p".into(), offset, affinity };
    Selection::TextRange { anchor: point.clone(), focus: point }
}
fn sync(a: &mut RichReplica, b: &mut RichReplica) -> Result {
    let (x, y) = (a.update_frame()?, b.update_frame()?);
    a.receive_frame(&y)?;
    b.receive_frame(&x)?;
    assert_eq!(a.document_json(), b.document_json());
    Ok(())
}
fn pair(p: &SharedRichProfile, text: &str) -> Result<(RichReplica, RichReplica)> {
    let a =
        p.create(&source(p, &json!([{"kind":"text","text":text,"formats":[]}])), "101".into())?;
    let b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    Ok((a, b))
}

#[test]
fn the_shared_footnote_profile_is_the_local_footnote_profile_and_others_refuse_its_documents()
-> Result {
    let with = SharedRichProfile::from_standard_configuration_json_v4(&config(true))?;
    let without = SharedRichProfile::from_standard_configuration_json_v4(&config(false))?;
    assert_eq!(with.schema().fingerprint().to_string(), FOOTNOTE_STANDARD_FINGERPRINT);
    assert_ne!(without.schema().fingerprint(), with.schema().fingerprint());
    let content = json!([{"kind":"text","text":"Claims","formats":[]},{"kind":"text","text":".","formats":[note("n1","Source.")]}]);
    let owner = with.create(&source(&with, &content), "101".into())?;
    assert_eq!(owner.inline_catalog_json(), with.inline_catalog_json());
    assert!(owner.inline_catalog_json().contains("breditor-footnote/text"));
    assert!(without.create(&source(&without, &content), "101".into()).is_err());
    Ok(())
}

#[test]
fn insert_edit_remove_converge_with_one_undo_step_each_and_typing_never_inherits() -> Result {
    let p = SharedRichProfile::from_standard_configuration_json_v4(&config(true))?;
    let (mut a, mut b) = pair(&p, "Claims here")?;
    let original = runs(&a)?;
    // Insert on the grapheme before a caret at 6 ("s").
    a.apply(vec![set(5, 1, note("n1", "Source."), true)])?;
    assert_eq!(a.undo_count(), 1);
    sync(&mut a, &mut b)?;
    let inserted = json!([
        {"kind":"text","text":"Claim","formats":[]},
        {"kind":"text","text":"s","formats":[note("n1","Source.")]},
        {"kind":"text","text":" here","formats":[]}
    ]);
    assert_eq!(runs(&b)?, inserted);
    // Edit on the peer keeps the identity.
    b.apply(vec![set(5, 1, note("n1", "Edited."), true)])?;
    assert_eq!(b.undo_count(), 1);
    sync(&mut a, &mut b)?;
    assert_eq!(runs(&a)?[1]["formats"], json!([note("n1", "Edited.")]));
    // Typing right after the reference (reading the reference run) is plain text on both peers.
    a.set_selection(Some(&caret(6, Affinity::Before)))?;
    a.insert_plain_text("X")?;
    sync(&mut a, &mut b)?;
    assert_eq!(
        runs(&b)?,
        json!([
            {"kind":"text","text":"Claim","formats":[]},
            {"kind":"text","text":"s","formats":[note("n1","Edited.")]},
            {"kind":"text","text":"X here","formats":[]}
        ])
    );
    while a.undo()? {}
    while b.undo()? {}
    sync(&mut a, &mut b)?;
    assert_eq!(runs(&a)?, original);
    // Remove (enabled: false) in one group; a checkpoint replays the history exactly.
    a.apply(vec![set(5, 1, note("n1", "Source."), true)])?;
    a.apply(vec![set(5, 1, note("n1", "Source."), false)])?;
    assert_eq!(runs(&a)?, original);
    let mut restored = p.restore("room", &a.checkpoint()?)?;
    assert_eq!(restored.document_json(), a.document_json());
    assert!(restored.undo()?);
    assert_eq!(runs(&restored)?, inserted);
    assert!(restored.undo()?);
    assert_eq!(runs(&restored)?, original);
    Ok(())
}

#[test]
fn concurrent_edits_of_one_note_converge_to_one_whole_body() -> Result {
    let p = SharedRichProfile::from_standard_configuration_json_v4(&config(true))?;
    let (mut a, mut b) = pair(&p, "ab")?;
    a.apply(vec![set(1, 1, note("n1", "Original."), true)])?;
    sync(&mut a, &mut b)?;
    a.apply(vec![set(1, 1, note("n1", "From A."), true)])?;
    b.apply(vec![set(1, 1, note("n1", "From B."), true)])?;
    sync(&mut a, &mut b)?;
    let formats = runs(&a)?[1]["formats"].clone();
    assert!(
        formats == json!([note("n1", "From A.")]) || formats == json!([note("n1", "From B.")]),
        "{formats}"
    );
    // Concurrent inserts on two different anchors give two notes.
    a.apply(vec![set(0, 1, note("n2", "Left."), true)])?;
    b.apply(vec![Command::InsertText(InsertText {
        block: "p".into(),
        offset: 2,
        text: "c".into(),
    })])?;
    b.apply(vec![set(2, 1, note("n3", "Right."), true)])?;
    sync(&mut a, &mut b)?;
    let all = runs(&a)?;
    assert_eq!(all[0], json!({"kind":"text","text":"a","formats":[note("n2","Left.")]}));
    assert_eq!(all[2], json!({"kind":"text","text":"c","formats":[note("n3","Right.")]}));
    Ok(())
}

#[test]
fn an_edit_racing_a_deletion_of_its_anchor_leaves_no_note() -> Result {
    let p = SharedRichProfile::from_standard_configuration_json_v4(&config(true))?;
    let (mut a, mut b) = pair(&p, "abc")?;
    a.apply(vec![set(1, 1, note("n1", "Original."), true)])?;
    sync(&mut a, &mut b)?;
    a.apply(vec![set(1, 1, note("n1", "Edited."), true)])?;
    b.apply(vec![Command::DeleteText(DeleteText { block: "p".into(), offset: 1, length: 1 })])?;
    sync(&mut a, &mut b)?;
    assert_eq!(runs(&a)?, json!([{"kind":"text","text":"ac","formats":[]}]));
    // The deleting writer's Undo restores the anchor with its note.
    assert!(b.undo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(runs(&a)?[0]["text"], json!("a"));
    assert_eq!(runs(&a)?[1]["text"], json!("b"));
    assert_eq!(runs(&a)?[1]["formats"].as_array().map(Vec::len), Some(1));
    Ok(())
}

#[test]
fn an_over_bound_note_is_refused_atomically() -> Result {
    let p = SharedRichProfile::from_standard_configuration_json_v4(&config(true))?;
    let (mut a, _) = pair(&p, "ab")?;
    let before = a.document_json().to_owned();
    assert!(
        a.apply(vec![
            Command::InsertText(InsertText { block: "p".into(), offset: 0, text: "a".into() }),
            set(0, 1, note("n1", &"x".repeat(4097)), true)
        ])
        .is_err()
    );
    assert_eq!(a.document_json(), before);
    assert_eq!(a.undo_count(), 0);
    Ok(())
}

/// "not" + "e"[n1] + " note": the first "note" ends on the anchor, the second is plain.
fn annotated(p: &SharedRichProfile) -> Result<RichReplica> {
    let content = json!([{"kind":"text","text":"not","formats":[]},{"kind":"text","text":"e","formats":[note("n1","A note")]},{"kind":"text","text":" note","formats":[]}]);
    Ok(p.create(&source(p, &content), "101".into())?)
}
fn canonical(pattern: &str) -> Result<RichSearchQuery> {
    Ok(RichSearchQuery::try_new(pattern, RichSearchMode::Literal, false, false)?
        .with_equivalence(RichSearchEquivalence::Canonical)?)
}

#[test]
fn shared_search_refuses_a_footnote_anchor_and_replays_the_eligible_replacement() -> Result {
    let p = SharedRichProfile::from_standard_configuration_json_v4(&config(true))?;
    let mut a = annotated(&p)?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    a.enable_search_history_guarded(&a.observe()?)?;
    let found = a.find_text_guarded(&a.observe()?, &canonical("NOTE")?)?;
    assert_eq!(found.results().matches().len(), 2);
    // The anchor-ending hit is the one protected match, known before any replacement.
    assert_eq!(found.results().protected_matches()?, 1);
    let memo = RichSearchReplacement::try_new("memo", RichSearchReplacementMode::Literal)?;
    let before = a.document_json().to_owned();
    let refused = a.replace_search_one_guarded(&a.observe()?, &found, 0, &memo);
    assert!(matches!(
        refused,
        Err(breditor_collaboration::Error::Search(RichSearchError::Protected))
    ));
    assert_eq!(a.document_json(), before);
    assert_eq!(a.undo_count(), 0);
    // A mixed protected/editable Replace All refuses the entire change.
    assert!(matches!(
        a.replace_search_all_guarded(&a.observe()?, &found, &memo),
        Err(breditor_collaboration::Error::Search(RichSearchError::Protected))
    ));
    assert_eq!(a.document_json(), before);
    assert_eq!(a.undo_count(), 0);
    // A separate query of only the eligible hit replaces it as one shared Undo step.
    let eligible = a.find_text_guarded(
        &a.observe()?,
        &RichSearchQuery::try_new("note$", RichSearchMode::Regex, false, false)?,
    )?;
    assert_eq!(eligible.results().protected_matches()?, 0);
    assert!(a.replace_search_all_guarded(&a.observe()?, &eligible, &memo)?);
    let replaced = json!([
        {"kind":"text","text":"not","formats":[]},
        {"kind":"text","text":"e","formats":[note("n1","A note")]},
        {"kind":"text","text":" memo","formats":[]}
    ]);
    assert_eq!(runs(&a)?, replaced);
    assert_eq!(a.undo_count(), 1);
    // The stored search entry replays exactly as recorded, keeping the note.
    let mut restored = p.restore_search("room", &a.search_checkpoint()?)?;
    assert_eq!(restored.document_json(), a.document_json());
    for redo in [false, true] {
        assert_eq!(
            if redo { a.redo()? } else { a.undo()? },
            if redo { restored.redo()? } else { restored.undo()? }
        );
        assert_eq!(restored.document_json(), a.document_json());
        assert_eq!(restored.search_checkpoint()?, a.search_checkpoint()?);
    }
    assert_eq!(runs(&restored)?, replaced);
    sync(&mut a, &mut b)?;
    assert_eq!(runs(&b)?, replaced);
    Ok(())
}

#[test]
fn shared_change_case_keeps_a_footnote_anchor_and_its_note() -> Result {
    let p = SharedRichProfile::from_standard_configuration_json_v4(&config(true))?;
    let mut a = annotated(&p)?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    let point = |offset| TextPoint { block: "p".into(), offset, affinity: Affinity::After };
    a.set_selection(Some(&Selection::TextRange { anchor: point(0), focus: point(9) }))?;
    assert!(a.change_selection_case_json_guarded(&a.observe()?, r#"{"change":"upper"}"#)?);
    let upper = json!([
        {"kind":"text","text":"NOT","formats":[]},
        {"kind":"text","text":"E","formats":[note("n1","A note")]},
        {"kind":"text","text":" NOTE","formats":[]}
    ]);
    assert_eq!(runs(&a)?, upper);
    assert_eq!(a.undo_count(), 1);
    sync(&mut a, &mut b)?;
    assert_eq!(runs(&b)?, upper);
    Ok(())
}
