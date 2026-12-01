//! Shared block contracts: blockquote, code block and horizontal rule edges and conflicts.
//!
//! Every concurrent scenario asserts byte-identical projections on all replicas
//! (in both delivery orders where order could matter) and exact checkpoint
//! replay of the resulting history. See `docs/BLOCK_CONTRACTS.md`.
use breditor_collaboration::{
    anchor::Affinity,
    rich_replica::{
        Command, RichReplica, SharedRichProfile,
        actions::{
            DeleteHorizontalRule, DeleteText, InsertHorizontalRule, InsertText, JoinTextBlocks,
            SetCodeLanguage, SplitTextBlock, UnwrapBlockquote,
        },
        selection::{Selection, TextPoint},
    },
};
use breditor_core::rich_content::FlowMove;
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn element(kind: &str, id: &str, children: Vec<Value>) -> Value {
    let mut node = json!({"kind":"element","type":format!("breditor/{kind}"),"entityId":null,"properties":{"breditor/block-id":id},"children":[]});
    node["children"] = Value::Array(children);
    node
}
fn runs(text: &str) -> Vec<Value> {
    if text.is_empty() { vec![] } else { vec![json!({"kind":"text","text":text,"formats":[]})] }
}
fn prose(id: &str, text: &str) -> Value {
    element("paragraph", id, runs(text))
}
fn code(id: &str, text: &str, language: Option<&str>) -> Value {
    let mut node = element("code-block", id, runs(text));
    if let Some(language) = language {
        node["properties"]["breditor/language"] = json!(language);
    }
    node
}
fn rule(id: &str) -> Value {
    element("horizontal-rule", id, vec![])
}
fn quote(id: &str, body: Vec<Value>) -> Value {
    element("blockquote", id, body)
}
fn profile() -> Result<SharedRichProfile> {
    Ok(SharedRichProfile::from_standard_configuration_json_v2(
        r#"{"format":"breditor/shared-rich-profile","formatVersion":2,"schema":{"name":"example/shared-blocks","version":2},"extensions":[]}"#,
    )?)
}
/// One creator (writer 101) and peers joined from its genesis frame.
fn room(children: Vec<Value>, peers: &[&str]) -> Result<(SharedRichProfile, Vec<RichReplica>)> {
    let profile = profile()?;
    let schema = profile.schema();
    let mut input = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":schema.id().name().as_str(),"version":schema.id().version().get()},"schemaFingerprint":schema.fingerprint().to_string(),"root":{"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"room"},"children":[]}});
    input["root"]["children"] = Value::Array(children);
    let creator = profile.create(&input.to_string(), "101".into())?;
    let genesis = creator.update_frame()?;
    let mut replicas = vec![creator];
    for writer in peers {
        replicas.push(profile.join_frame("room".into(), (*writer).into(), &genesis)?);
    }
    Ok((profile, replicas))
}
fn ast(owner: &RichReplica) -> Result<Value> {
    Ok(serde_json::from_str(owner.document_json())?)
}
fn find<'a>(node: &'a Value, id: &str) -> Option<&'a Value> {
    if node.pointer("/properties/breditor~1block-id").and_then(Value::as_str) == Some(id) {
        return Some(node);
    }
    node.get("children")?.as_array()?.iter().find_map(|child| find(child, id))
}
fn ids(node: &Value) -> Vec<String> {
    node["children"]
        .as_array()
        .map(|children| {
            children
                .iter()
                .filter_map(|child| child.pointer("/properties/breditor~1block-id")?.as_str())
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default()
}
fn text(owner: &RichReplica, id: &str) -> Result<String> {
    Ok(find(&ast(owner)?["root"], id).ok_or("text block")?["children"]
        .as_array()
        .ok_or("runs")?
        .iter()
        .filter_map(|run| run["text"].as_str())
        .collect())
}
fn language(owner: &RichReplica, id: &str) -> Result<Option<String>> {
    Ok(find(&ast(owner)?["root"], id)
        .ok_or("code")?
        .pointer("/properties/breditor~1language")
        .and_then(Value::as_str)
        .map(str::to_owned))
}
fn insert(block: &str, offset: u32, text: &str) -> Command {
    Command::InsertText(InsertText { block: block.into(), offset, text: text.into() })
}
fn set_language(block: &str, value: Option<&str>) -> Command {
    Command::SetCodeLanguage(SetCodeLanguage {
        block: block.into(),
        language: value.map(str::to_owned),
    })
}
fn split(block: &str, offset: u32, right: &str) -> Command {
    Command::SplitTextBlock(SplitTextBlock {
        block: block.into(),
        offset,
        right: right.into(),
        right_heading: None,
    })
}
fn caret(block: &str, offset: u32) -> Selection {
    let p = TextPoint { block: block.into(), offset, affinity: Affinity::After };
    Selection::TextRange { anchor: p.clone(), focus: p }
}
fn caret_of(owner: &RichReplica) -> Result<(String, u32)> {
    let point = owner.selection()?.and_then(|s| s.caret().cloned()).ok_or("caret")?;
    Ok((point.block, point.offset))
}
fn apply(owner: &mut RichReplica, commands: Vec<Command>) -> Result {
    owner.apply(commands).map_err(|error| format!("shared block command: {error}"))?;
    Ok(())
}
/// Full exchange among all replicas, then assert identical projections everywhere.
fn converge(replicas: &mut [RichReplica]) -> Result<String> {
    for _ in 0..2 {
        for i in 0..replicas.len() {
            let frame = replicas[i].update_frame()?;
            for (j, other) in replicas.iter_mut().enumerate() {
                if i != j {
                    other.receive_frame(&frame)?;
                }
            }
        }
    }
    let expected = replicas[0].document_json().to_owned();
    for other in replicas.iter() {
        assert_eq!(other.document_json(), expected);
    }
    Ok(expected)
}
/// A restored checkpoint projects the same document and replays every Undo/Redo identically.
fn replay(profile: &SharedRichProfile, owner: &mut RichReplica) -> Result {
    let checkpoint = owner.checkpoint()?;
    let mut restored = profile.restore("room", &checkpoint)?;
    assert_eq!(restored.document_json(), owner.document_json());
    assert_eq!(restored.checkpoint()?, checkpoint);
    let steps = owner.undo_count() + 1;
    for redo in [false, true] {
        for _ in 0..steps {
            let live = if redo { owner.redo()? } else { owner.undo()? };
            let again = if redo { restored.redo()? } else { restored.undo()? };
            assert_eq!(live, again);
            assert_eq!(owner.checkpoint()?, restored.checkpoint()?);
            assert_eq!(owner.document_json(), restored.document_json());
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Edges on one replica
// ---------------------------------------------------------------------------

#[test]
fn shared_enter_in_quote_splits_inside_and_code_enter_is_lf_without_implicit_exit() -> Result {
    for (offset, left, right) in [(0, "", "Quoted"), (3, "Quo", "ted"), (6, "Quoted", "")] {
        let (profile, mut r) = room(vec![quote("quote", vec![prose("q", "Quoted")])], &[])?;
        apply(&mut r[0], vec![split("q", offset, "fresh")])?;
        let doc = ast(&r[0])?;
        assert_eq!(ids(&doc["root"]), ["quote"]);
        assert_eq!(ids(find(&doc["root"], "quote").ok_or("quote")?), ["q", "fresh"]);
        assert_eq!(text(&r[0], "q")?, left);
        assert_eq!(text(&r[0], "fresh")?, right);
        replay(&profile, &mut r[0])?;
    }
    let (profile, mut r) = room(vec![code("code", "ab", Some("rust"))], &[])?;
    let a = &mut r[0];
    a.set_selection(Some(&caret("code", 2)))?;
    for _ in 0..2 {
        assert!(a.insert_hard_break_guarded(&a.observe()?)?);
    }
    assert_eq!(ids(&ast(a)?["root"]), ["code"]);
    assert_eq!(text(a, "code")?, "ab\n\n");
    assert_eq!(caret_of(a)?, ("code".into(), 4));
    assert!(a.exit_code_block_guarded(&a.observe()?, "out")?);
    assert_eq!(ids(&ast(a)?["root"]), ["code", "out"]);
    assert_eq!(language(a, "code")?.as_deref(), Some("rust"));
    // Code never splits through the generic prose command.
    let before = a.checkpoint()?;
    assert!(a.apply(vec![split("code", 1, "right")]).is_err());
    assert_eq!(a.checkpoint()?, before);
    replay(&profile, a)
}

#[test]
fn shared_boundary_joins_reject_across_quote_and_code_edges_without_publication() -> Result {
    let (profile, mut r) = room(
        vec![
            prose("before", "B"),
            quote("quote", vec![prose("q1", "One"), prose("q2", "Two")]),
            code("code", "x", None),
            prose("after", "A"),
        ],
        &[],
    )?;
    let a = &mut r[0];
    let before = a.checkpoint()?;
    for (left, right) in [("before", "q1"), ("q2", "code"), ("code", "after"), ("q2", "after")] {
        let join =
            Command::JoinTextBlocks(JoinTextBlocks { left: left.into(), right: right.into() });
        assert!(a.apply(vec![join]).is_err(), "joined {left}+{right}");
        assert_eq!(a.checkpoint()?, before);
    }
    apply(
        a,
        vec![Command::JoinTextBlocks(JoinTextBlocks { left: "q1".into(), right: "q2".into() })],
    )?;
    assert_eq!(text(a, "q1")?, "OneTwo");
    apply(a, vec![Command::UnwrapBlockquote(UnwrapBlockquote { wrapper: "quote".into() })])?;
    assert_eq!(ids(&ast(a)?["root"]), ["before", "q1", "code", "after"]);
    replay(&profile, a)
}

#[test]
fn shared_rule_backspace_delete_and_enter_use_atom_commands_in_the_actual_parent() -> Result {
    for (movement, caret_block, offset) in [(FlowMove::Before, "p", 1), (FlowMove::After, "q", 0)] {
        let (profile, mut r) =
            room(vec![quote("quote", vec![prose("p", "P"), rule("rule"), prose("q", "Q")])], &[])?;
        let a = &mut r[0];
        a.set_selection(Some(&Selection::Node { block: "rule".into() }))?;
        assert!(a.delete_atom_guarded(&a.observe()?, "unused", movement)?);
        assert_eq!(ids(find(&ast(a)?["root"], "quote").ok_or("quote")?), ["p", "q"]);
        assert_eq!(caret_of(a)?, (caret_block.into(), offset));
        replay(&profile, a)?;
    }
    for (movement, order) in
        [(FlowMove::After, ["p", "rule", "fresh"]), (FlowMove::Before, ["p", "fresh", "rule"])]
    {
        let (profile, mut r) = room(vec![prose("p", "P"), rule("rule")], &[])?;
        let a = &mut r[0];
        a.set_selection(Some(&Selection::Node { block: "rule".into() }))?;
        assert!(a.insert_paragraph_adjacent_guarded(&a.observe()?, "fresh", movement)?);
        assert_eq!(ids(&ast(a)?["root"]), order);
        assert_eq!(caret_of(a)?, ("fresh".into(), 0));
        replay(&profile, a)?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Conflict policy
// ---------------------------------------------------------------------------

#[test]
fn language_change_and_concurrent_typing_inside_code_both_survive_and_undo_selectively() -> Result {
    let (profile, mut r) =
        room(vec![code("code", "fn x() {}", Some("rust")), prose("after", "A")], &["202"])?;
    apply(&mut r[0], vec![set_language("code", Some("go"))])?;
    r[1].set_selection(Some(&caret("code", 9)))?;
    let b = &mut r[1];
    assert!(b.insert_hard_break_guarded(&b.observe()?)?);
    apply(b, vec![insert("code", 0, "// peer\n")])?;
    converge(&mut r)?;
    for owner in &r {
        assert_eq!(language(owner, "code")?.as_deref(), Some("go"));
        assert_eq!(text(owner, "code")?, "// peer\nfn x() {}\n");
        assert_eq!(ids(&ast(owner)?["root"]), ["code", "after"]);
    }
    // The language writer's Undo restores the old token but keeps the peer's source.
    assert!(r[0].undo()?);
    assert_eq!(language(&r[0], "code")?.as_deref(), Some("rust"));
    assert_eq!(text(&r[0], "code")?, "// peer\nfn x() {}\n");
    converge(&mut r)?;
    // The peer's Undo removes only its own text and keeps the restored language.
    assert!(r[1].undo()?);
    assert_eq!(text(&r[1], "code")?, "fn x() {}\n");
    assert_eq!(language(&r[1], "code")?.as_deref(), Some("rust"));
    converge(&mut r)?;
    let [a, b] = &mut r[..] else { return Err("two replicas".into()) };
    replay(&profile, a)?;
    replay(&profile, b)
}

#[test]
fn concurrent_language_changes_converge_to_the_highest_causal_stamp() -> Result {
    // Equal causal depth: the higher writer identity wins, whatever the delivery order.
    for reverse in [false, true] {
        let (profile, mut r) = room(vec![code("code", "x", Some("rust"))], &["202", "303"])?;
        apply(&mut r[0], vec![set_language("code", Some("python"))])?;
        apply(&mut r[1], vec![set_language("code", Some("ruby"))])?;
        apply(&mut r[2], vec![set_language("code", None)])?;
        if reverse {
            r.reverse();
        }
        let first = converge(&mut r)?;
        for owner in &r {
            assert_eq!(language(owner, "code")?, None, "writer 303 (clear) wins the tie");
        }
        // Restart from every checkpoint projects the same winner.
        for owner in &r {
            assert_eq!(profile.restore("room", &owner.checkpoint()?)?.document_json(), first);
        }
    }
    let (profile, mut r) = room(vec![code("code", "x", Some("rust"))], &["202"])?;
    apply(&mut r[0], vec![set_language("code", Some("python"))])?;
    apply(&mut r[1], vec![set_language("code", Some("ruby"))])?;
    converge(&mut r)?;
    assert_eq!(language(&r[0], "code")?.as_deref(), Some("ruby"));
    // A change made after observing the winner supersedes it regardless of writer identity.
    apply(&mut r[0], vec![set_language("code", Some("python"))])?;
    converge(&mut r)?;
    assert_eq!(language(&r[1], "code")?.as_deref(), Some("python"));
    // More causal history on the lower writer also wins over a concurrent higher writer:
    // the comparison is (Lamport, writer, counter), not the writer alone.
    apply(&mut r[0], vec![insert("code", 1, "0123456789")])?;
    apply(&mut r[0], vec![set_language("code", Some("lua"))])?;
    apply(&mut r[1], vec![set_language("code", Some("zig"))])?;
    converge(&mut r)?;
    assert_eq!(language(&r[1], "code")?.as_deref(), Some("lua"));
    let [a, b] = &mut r[..] else { return Err("two replicas".into()) };
    replay(&profile, a)?;
    replay(&profile, b)
}

/// Known limitation (documented in `docs/BLOCK_CONTRACTS.md`): unwrap lowers to owned
/// placements of the children it observed plus a deletion of the wrapper. Edits to those
/// children survive, but a block a peer concurrently *creates inside* the quote keeps the
/// deleted wrapper as its parent and is hidden until the unwrap is undone. This pins the
/// convergent behavior so a future protocol change to lift such blocks is deliberate.
#[test]
fn concurrent_unwrap_known_gap_peer_births_hidden_until_undo() -> Result {
    let (profile, mut r) = room(
        vec![
            prose("before", "B"),
            quote("quote", vec![prose("q1", "One"), prose("q2", "Two")]),
            prose("after", "A"),
        ],
        &["202"],
    )?;
    apply(
        &mut r[0],
        vec![Command::UnwrapBlockquote(UnwrapBlockquote { wrapper: "quote".into() })],
    )?;
    apply(
        &mut r[1],
        vec![
            insert("q1", 3, " more"),
            split("q2", 1, "q3"),
            Command::InsertHorizontalRule(InsertHorizontalRule {
                block: "peer-rule".into(),
                parent: Some("quote".into()),
                before: None,
            }),
        ],
    )?;
    converge(&mut r)?;
    let doc = ast(&r[0])?;
    // The wrapper is gone and every block it held when unwrapped is lifted with peer text.
    assert!(find(&doc["root"], "quote").is_none());
    assert_eq!(text(&r[0], "q1")?, "One more");
    assert_eq!(text(&r[0], "q2")?, "T");
    // The peer's split-off paragraph and new rule were born inside the deleted wrapper.
    assert_eq!(ids(&doc["root"]), ["before", "q1", "q2", "after"]);
    assert!(find(&doc["root"], "q3").is_none());
    assert!(find(&doc["root"], "peer-rule").is_none());
    for owner in &r {
        let restored = profile.restore("room", &owner.checkpoint()?)?;
        assert_eq!(restored.document_json(), r[0].document_json());
    }
    // They are retained, not erased: the unwrapper's Undo brings the wrapper and them back.
    assert!(r[0].undo()?);
    let doc = ast(&r[0])?;
    assert_eq!(ids(&doc["root"]), ["before", "quote", "after"]);
    assert_eq!(ids(find(&doc["root"], "quote").ok_or("quote")?), ["q1", "q2", "q3", "peer-rule"]);
    assert_eq!(text(&r[0], "q3")?, "wo");
    converge(&mut r)?;
    let [a, b] = &mut r[..] else { return Err("two replicas".into()) };
    replay(&profile, a)?;
    replay(&profile, b)
}

/// Desired outcome for the gap above: a concurrent unwrap should lift blocks a peer
/// created inside the quote, just like the blocks the unwrapping writer observed.
#[test]
#[ignore = "known gap: concurrent unwrap hides peer births; see docs/BLOCK_CONTRACTS.md"]
fn concurrent_unwrap_should_lift_peer_births_into_the_parent() -> Result {
    let (_profile, mut r) = room(
        vec![
            prose("before", "B"),
            quote("quote", vec![prose("q1", "One"), prose("q2", "Two")]),
            prose("after", "A"),
        ],
        &["202"],
    )?;
    apply(
        &mut r[0],
        vec![Command::UnwrapBlockquote(UnwrapBlockquote { wrapper: "quote".into() })],
    )?;
    apply(
        &mut r[1],
        vec![
            split("q2", 1, "q3"),
            Command::InsertHorizontalRule(InsertHorizontalRule {
                block: "peer-rule".into(),
                parent: Some("quote".into()),
                before: None,
            }),
        ],
    )?;
    converge(&mut r)?;
    let doc = ast(&r[0])?;
    assert!(find(&doc["root"], "quote").is_none());
    assert_eq!(ids(&doc["root"]), ["before", "q1", "q2", "q3", "peer-rule", "after"]);
    assert_eq!(text(&r[0], "q2")?, "T");
    assert_eq!(text(&r[0], "q3")?, "wo");
    Ok(())
}

#[test]
fn deleting_a_rule_while_a_peer_inserts_after_it_keeps_the_peer_block_in_place() -> Result {
    let (profile, mut r) =
        room(vec![prose("p", "P"), rule("rule"), prose("q", "Q")], &["202", "303"])?;
    apply(
        &mut r[0],
        vec![Command::DeleteHorizontalRule(DeleteHorizontalRule {
            block: "rule".into(),
            replacement: None,
        })],
    )?;
    // Peer 202: Enter on the selected rule, then typing in the new paragraph.
    r[1].set_selection(Some(&Selection::Node { block: "rule".into() }))?;
    let b = &mut r[1];
    assert!(b.insert_paragraph_adjacent_guarded(&b.observe()?, "fresh", FlowMove::After)?);
    assert!(b.insert_plain_text_guarded(&b.observe()?, "peer")?);
    // Peer 303: another rule anchored before `q`, i.e. in the slot right after the deleted rule.
    apply(
        &mut r[2],
        vec![Command::InsertHorizontalRule(InsertHorizontalRule {
            block: "rule-2".into(),
            parent: None,
            before: Some("q".into()),
        })],
    )?;
    converge(&mut r)?;
    let doc = ast(&r[0])?;
    assert!(find(&doc["root"], "rule").is_none());
    let order = ids(&doc["root"]);
    assert_eq!(order.first().map(String::as_str), Some("p"));
    assert_eq!(order.last().map(String::as_str), Some("q"));
    let mut middle = order[1..order.len() - 1].to_vec();
    middle.sort();
    assert_eq!(middle, ["fresh", "rule-2"]);
    assert_eq!(text(&r[0], "fresh")?, "peer");
    // Undoing the deletion restores the rule; the peer blocks stay.
    assert!(r[0].undo()?);
    let doc = ast(&r[0])?;
    assert!(find(&doc["root"], "rule").is_some());
    assert!(find(&doc["root"], "fresh").is_some());
    assert!(find(&doc["root"], "rule-2").is_some());
    converge(&mut r)?;
    for owner in &mut r {
        replay(&profile, owner)?;
    }
    Ok(())
}

#[test]
fn concurrent_deletion_of_the_same_rule_and_of_text_around_it_converges() -> Result {
    let (profile, mut r) =
        room(vec![prose("p", "Pre"), rule("rule"), prose("q", "Post")], &["202"])?;
    for owner in &mut r {
        owner.set_selection(Some(&Selection::Node { block: "rule".into() }))?;
    }
    let a = &mut r[0];
    assert!(a.delete_atom_guarded(&a.observe()?, "unused-a", FlowMove::Before)?);
    let b = &mut r[1];
    assert!(b.delete_atom_guarded(&b.observe()?, "unused-b", FlowMove::After)?);
    apply(b, vec![Command::DeleteText(DeleteText { block: "q".into(), offset: 0, length: 1 })])?;
    converge(&mut r)?;
    assert_eq!(ids(&ast(&r[0])?["root"]), ["p", "q"]);
    assert_eq!(text(&r[0], "q")?, "ost");
    // One writer's Undo cannot resurrect a rule the other writer still deletes.
    assert!(r[0].undo()?);
    assert!(find(&ast(&r[0])?["root"], "rule").is_none());
    converge(&mut r)?;
    for owner in &mut r {
        replay(&profile, owner)?;
    }
    Ok(())
}
