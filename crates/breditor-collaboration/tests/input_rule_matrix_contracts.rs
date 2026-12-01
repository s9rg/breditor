//! The input-rule matrix over two causal writers (`docs/RICH_INPUT_RULES.md`, "Rule matrix"): a peer's
//! typed marker never runs a local rule (literal or already converted, it arrives as ordinary edits
//! that the receiver cannot undo), no later local key converts it retroactively, and a local
//! conversion is one writer-local Undo step that restores the literal for both writers. Receiving is
//! probed on its own: the receiver's caret waits where the peer types, and receipt must neither change
//! the received document nor create any edit, Undo step or pending format of the receiver's own.
#[path = "../../breditor-core/tests/support/coverage_fixture.rs"]
#[allow(dead_code)]
mod fixture;
#[path = "../../breditor-core/tests/support/input_rule_matrix.rs"]
#[allow(dead_code)]
mod matrix;
use breditor_collaboration::{
    anchor::Affinity,
    rich_replica::{
        RichReplica, SharedObservation, SharedRichProfile,
        selection::{Selection, TextPoint},
    },
};
use breditor_core::rich_content::{RichInputRuleOutcome, RichInputRuleSet};
use matrix::{Case, NEUTRAL};
use serde_json::json;
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn setup(case: &Case) -> Result<(SharedRichProfile, RichReplica)> {
    let configuration = json!({"format":"breditor/shared-rich-profile","formatVersion":3,"schema":{"name":"example/matrix","version":1},"extensions":[]}).to_string();
    let profile = SharedRichProfile::from_standard_configuration_json_v3(&configuration)?;
    let mut root = fixture::element("document", "unused", case.children.clone());
    root["properties"] = json!({"breditor/document-id":"room"});
    let input = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/matrix","version":1},"schemaFingerprint":profile.schema().fingerprint().to_string(),"root":root}).to_string();
    let owner = profile.create(&input, "101".into())?;
    Ok((profile, owner))
}
fn observed(owner: &RichReplica) -> Result<SharedObservation> {
    Ok(owner.observe()?)
}
fn select(owner: &mut RichReplica, offset: u32) -> Result {
    let p = TextPoint { block: "body".into(), offset, affinity: Affinity::After };
    owner.set_selection(Some(&Selection::TextRange { anchor: p.clone(), focus: p }))?;
    Ok(())
}
fn literal(owner: &mut RichReplica, text: &str) -> Result {
    for c in text.chars() {
        owner.insert_plain_text_guarded(&observed(owner)?, &c.to_string())?;
    }
    Ok(())
}
fn ruled(
    owner: &mut RichReplica,
    text: &str,
    rules: RichInputRuleSet,
) -> Result<RichInputRuleOutcome> {
    Ok(owner.insert_plain_text_with_input_rules_guarded(&observed(owner)?, text, "ns", rules)?)
}
fn exchange(a: &mut RichReplica, b: &mut RichReplica) -> Result {
    let (x, y) = (a.update_frame()?, b.update_frame()?);
    a.receive_frame(&y)?;
    b.receive_frame(&x)?;
    assert_eq!(a.document_json(), b.document_json());
    Ok(())
}
/// The receiver's own state that a receive-time recognition would leave behind.
fn local_state(owner: &RichReplica) -> Result<(usize, usize, serde_json::Value)> {
    let view: serde_json::Value = serde_json::from_str(&owner.view_json()?)?;
    Ok((owner.undo_count(), owner.redo_count(), view["pendingFormatsJson"].clone()))
}
/// Receive-time probe: `receiver` takes `sender`'s frame with its own caret where the peer typed. Receipt
/// must leave exactly the sender's document (no conversion of the received text), no receiver-side history
/// or pending formats, and no edits of the receiver's own: sending its frame back changes nothing at the
/// sender, whose causal updates stay byte-identical.
fn receive_probe(
    receiver: &mut RichReplica,
    sender: &mut RichReplica,
    caret: u32,
    name: &str,
) -> Result {
    select(receiver, caret)?;
    let before = local_state(receiver)?;
    receiver.receive_frame(&sender.update_frame()?)?;
    assert_eq!(receiver.document_json(), sender.document_json(), "{name}: receive-time conversion");
    assert_eq!(
        local_state(receiver)?,
        before,
        "{name}: receipt left receiver-side history or formats"
    );
    let (document, updates) = (sender.document_json().to_owned(), sender.updates()?);
    sender.receive_frame(&receiver.update_frame()?)?;
    assert_eq!(sender.document_json(), document, "{name}: the receiver edited on receipt");
    assert_eq!(sender.updates()?, updates, "{name}: the receiver created operations on receipt");
    Ok(())
}
/// UTF-16 caret after the typed prefix and trigger.
fn end(case: &Case) -> Result<u32> {
    Ok(case.caret + u32::try_from((case.prefix.to_owned() + case.trigger).encode_utf16().count())?)
}

#[test]
fn a_peer_marker_never_runs_a_local_rule_and_local_rules_undo_to_the_literal() -> Result {
    for case in matrix::cases() {
        let rules = case.rules.set();
        let name = format!("{} ({:?}{})", case.label, case.prefix, case.trigger.escape_debug());
        // Literal reference: the same text typed with no rule.
        let (_, mut twin) = setup(&case)?;
        select(&mut twin, case.caret)?;
        literal(&mut twin, case.prefix)?;
        literal(&mut twin, case.trigger)?;

        // 1. Peer B types the marker literally: A receives literal text and has nothing to undo.
        let (profile, mut a) = setup(&case)?;
        let mut b = profile.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
        select(&mut b, case.caret)?;
        literal(&mut b, case.prefix)?;
        literal(&mut b, case.trigger)?;
        receive_probe(&mut a, &mut b, case.caret, &name)?;
        assert_eq!(a.document_json(), twin.document_json(), "{name}: remote literal");
        assert!(!a.undo()?, "{name}: the receiver owns no history for a peer edit");
        // A later local key at the end of the peer's text does not convert it retroactively.
        select(&mut a, end(&case)?)?;
        assert_eq!(ruled(&mut a, NEUTRAL, rules)?, RichInputRuleOutcome::Inserted, "{name}");
        exchange(&mut a, &mut b)?;

        // 2. Peer B converts with its own rules: A receives ordinary edits it cannot undo.
        let (profile, mut a) = setup(&case)?;
        let mut b = profile.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
        select(&mut b, case.caret)?;
        literal(&mut b, case.prefix)?;
        assert_eq!(ruled(&mut b, case.trigger, rules)?, RichInputRuleOutcome::Applied, "{name}");
        receive_probe(&mut a, &mut b, case.caret, &name)?;
        assert!(!a.undo()?, "{name}: a peer conversion is not a local Undo step");
        // One Undo by the converting writer restores the literal for both writers.
        assert!(b.undo()?, "{name}");
        exchange(&mut a, &mut b)?;
        assert_eq!(a.document_json(), twin.document_json(), "{name}: peer Undo");

        // 3. A local conversion: one writer-local Undo restores the literal; Redo reapplies it.
        let (profile, mut a) = setup(&case)?;
        let mut b = profile.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
        select(&mut a, case.caret)?;
        literal(&mut a, case.prefix)?;
        assert_eq!(ruled(&mut a, case.trigger, rules)?, RichInputRuleOutcome::Applied, "{name}");
        exchange(&mut a, &mut b)?;
        let converted = a.document_json().to_owned();
        assert!(a.undo()?, "{name}");
        exchange(&mut a, &mut b)?;
        assert_eq!(b.document_json(), twin.document_json(), "{name}: one Undo");
        assert!(a.redo()?, "{name}");
        exchange(&mut a, &mut b)?;
        assert_eq!(b.document_json(), converted, "{name}: Redo");
    }
    Ok(())
}
