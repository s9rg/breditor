//! Shared multi-block inline drag-and-drop (`drop_general_text`): the native core plan is lowered
//! to ONE guarded batch of existing commands (`replace_text_range`, `paste_flow_at_text` or
//! `split_text_block`). These contracts pin the local result, one writer-local Undo step,
//! convergence with a concurrent peer edit, checkpoint replay and atomic refusals.
#![allow(clippy::needless_pass_by_value)] // Helpers take owned JSON literals for readable call sites.
use breditor_collaboration::rich_replica::{
    Command, RichReplica, SharedRichProfile,
    actions::InsertText,
    selection::{Selection, TextPoint},
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const SCHEMA: &str = "example/shared-text-drop";
fn strong() -> Value {
    json!({"type":"breditor/strong","properties":{}})
}
fn el(kind: &str, id: &str, children: Vec<Value>) -> Value {
    json!({"kind":"element","type":format!("breditor/{kind}"),"entityId":null,"properties":{"breditor/block-id":id},"children":Value::Array(children)})
}
fn para(id: &str, text: &str) -> Value {
    el("paragraph", id, vec![json!({"kind":"text","text":text,"formats":[]})])
}
/// `a` = `ab` + strong `c`, `b` = `def`, `c` = `ghi`, `d` = `jkl`, `e` = `mno`, and list `L` with
/// item `I` holding `ip`.
fn root() -> Value {
    let a = el(
        "paragraph",
        "a",
        vec![
            json!({"kind":"text","text":"ab","formats":[]}),
            json!({"kind":"text","text":"c","formats":[strong()]}),
        ],
    );
    let mut root = el(
        "document",
        "unused",
        vec![
            a,
            para("b", "def"),
            para("c", "ghi"),
            para("d", "jkl"),
            para("e", "mno"),
            el("bullet-list", "L", vec![el("list-item", "I", vec![para("ip", "ip")])]),
        ],
    );
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn room() -> Result<(SharedRichProfile, RichReplica, RichReplica)> {
    let profile = SharedRichProfile::from_standard_configuration_json_v4(
        &json!({"format":"breditor/shared-rich-profile","formatVersion":4,"schema":{"name":SCHEMA,"version":1},"extensions":[]}).to_string(),
    )?;
    let source = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":SCHEMA,"version":1},"schemaFingerprint":profile.schema().fingerprint().to_string(),"root":root()});
    let a = profile.create(&source.to_string(), "101".into())?;
    let b = profile.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    Ok((profile, a, b))
}
fn point(block: &str, offset: u32) -> Value {
    json!({"block":block,"offset":offset.to_string(),"affinity":"after"})
}
fn span(from: (&str, u32), to: (&str, u32)) -> Value {
    json!({"kind":"text","anchor":point(from.0, from.1),"focus":point(to.0, to.1)})
}
fn input(source: &Value, target: &Value, effect: &str, n: u32) -> String {
    json!({"source":source,"target":target,"effect":effect,"prefix":format!("drag-{n}"),"right":format!("right-{n}")})
        .to_string()
}
fn drop(
    owner: &mut RichReplica,
    source: Value,
    target: Value,
    effect: &str,
    n: u32,
) -> Result<bool> {
    let observed = owner.observe()?;
    Ok(owner.drop_general_text_json_guarded(&observed, &input(&source, &target, effect, n))?)
}
fn text(node: &Value) -> String {
    node["children"].as_array().map_or_else(String::new, |children| {
        children
            .iter()
            .map(|child| child["text"].as_str().map_or_else(|| text(child), str::to_owned))
            .collect()
    })
}
fn blocks(owner: &RichReplica) -> Result<Vec<(String, String)>> {
    let value: Value = serde_json::from_str(owner.document_json())?;
    Ok(value["root"]["children"]
        .as_array()
        .ok_or("children")?
        .iter()
        .map(|node| {
            (node["properties"]["breditor/block-id"].as_str().unwrap_or("").to_owned(), text(node))
        })
        .collect())
}
fn texts(owner: &RichReplica) -> Result<Vec<String>> {
    Ok(blocks(owner)?.into_iter().map(|(_, text)| text).collect())
}
fn sync(a: &mut RichReplica, b: &mut RichReplica) -> Result {
    let (from_a, from_b) = (a.update_frame()?, b.update_frame()?);
    a.receive_frame(&from_b)?;
    b.receive_frame(&from_a)?;
    assert_eq!(a.document_json(), b.document_json());
    Ok(())
}
fn tp(block: &str, offset: u32) -> Result<TextPoint> {
    Ok(serde_json::from_value(point(block, offset))?)
}

#[test]
fn a_multi_block_move_is_one_undo_step_that_merges_the_open_ends() -> Result {
    let (profile, mut a, mut b) = room()?;
    let before = a.document_json().to_owned();
    let undo = a.undo_count();
    assert!(drop(&mut a, span(("a", 1), ("b", 2)), point("d", 1), "move", 1)?);
    // Identical to the local `dropGeneralText` result.
    assert_eq!(texts(&a)?, ["af", "ghi", "jbc", "dekl", "mno", "ip"]);
    assert_eq!(blocks(&a)?[3].0, "right-1");
    let value: Value = serde_json::from_str(a.document_json())?;
    assert_eq!(
        value["root"]["children"][2]["children"][1],
        json!({"kind":"text","text":"c","formats":[strong()]})
    );
    assert_eq!(
        a.selection()?,
        Some(Selection::TextRange { anchor: tp("d", 1)?, focus: tp("right-1", 2)? })
    );
    assert_eq!(a.undo_count(), undo + 1);
    sync(&mut a, &mut b)?;
    // The journal replays the batch byte-for-byte.
    let restored = profile.restore("room", &a.checkpoint()?)?;
    assert_eq!(restored.document_json(), a.document_json());
    a.undo()?;
    assert_eq!(a.document_json(), before);
    sync(&mut a, &mut b)?;
    a.redo()?;
    assert_eq!(texts(&a)?, ["af", "ghi", "jbc", "dekl", "mno", "ip"]);
    sync(&mut a, &mut b)?;
    let restored = profile.restore("room", &a.checkpoint()?)?;
    assert_eq!(restored.document_json(), a.document_json());
    Ok(())
}

#[test]
fn backward_sources_mapped_targets_middle_blocks_and_copies() -> Result {
    let (_, mut a, _) = room()?;
    assert!(drop(&mut a, span(("d", 2), ("c", 1)), point("a", 1), "move", 1)?);
    assert_eq!(texts(&a)?, ["ahi", "jkbc", "def", "gl", "mno", "ip"]);
    let (_, mut a, _) = room()?;
    assert!(drop(&mut a, span(("a", 1), ("b", 1)), point("b", 3), "move", 2)?);
    assert_eq!(texts(&a)?, ["aefbc", "d", "ghi", "jkl", "mno", "ip"]);
    let (_, mut a, _) = room()?;
    // A target before the source in the source's own first block.
    assert!(drop(&mut a, span(("a", 2), ("b", 1)), point("a", 1), "move", 5)?);
    assert_eq!(texts(&a)?, ["ac", "dbef", "ghi", "jkl", "mno", "ip"]);
    let (_, mut a, _) = room()?;
    // A whole block in between is pasted with a fresh identity (`paste_flow_at_text`).
    let undo = a.undo_count();
    assert!(drop(&mut a, span(("a", 2), ("c", 1)), point("e", 3), "copy", 3)?);
    assert_eq!(texts(&a)?, ["abc", "def", "ghi", "jkl", "mnoc", "def", "g", "ip"]);
    let ids: Vec<_> = blocks(&a)?.into_iter().map(|(id, _)| id).collect();
    assert!(ids[5].starts_with("drag-3"), "{ids:?}");
    assert_eq!(ids[6], "right-3");
    assert_eq!(a.undo_count(), undo + 1);
    // The same moved across the middle block.
    let (_, mut a, _) = room()?;
    assert!(drop(&mut a, span(("a", 2), ("c", 1)), point("e", 3), "move", 4)?);
    assert_eq!(texts(&a)?, ["abhi", "jkl", "mnoc", "def", "g", "ip"]);
    Ok(())
}

#[test]
fn a_drop_converges_with_a_concurrent_peer_edit_and_undo_keeps_it() -> Result {
    let (_, mut a, mut b) = room()?;
    assert!(drop(&mut a, span(("a", 1), ("b", 2)), point("d", 1), "move", 1)?);
    // The peer types into the source's surviving suffix and into the target's suffix.
    b.apply(vec![Command::InsertText(InsertText {
        block: "b".into(),
        offset: 3,
        text: "X".into(),
    })])?;
    b.apply(vec![Command::InsertText(InsertText {
        block: "d".into(),
        offset: 3,
        text: "Z".into(),
    })])?;
    sync(&mut a, &mut b)?;
    let merged = texts(&a)?.concat();
    assert!(merged.contains('X') && merged.contains('Z'), "{merged}");
    a.undo()?;
    sync(&mut a, &mut b)?;
    let undone = texts(&a)?.concat();
    assert!(undone.contains('X') && undone.contains('Z'), "{undone}");
    assert!(undone.starts_with("abc"), "{undone}");
    Ok(())
}

#[test]
fn refusals_and_unchanged_drops_publish_nothing() -> Result {
    let (_, mut a, _) = room()?;
    let checkpoint = a.checkpoint()?;
    let document = a.document_json().to_owned();
    // A move to either edge of its own source is unchanged.
    assert!(!drop(&mut a, span(("a", 1), ("c", 1)), point("a", 1), "move", 1)?);
    assert!(!drop(&mut a, span(("a", 1), ("c", 1)), point("c", 1), "move", 2)?);
    for (source, target, effect) in [
        (span(("a", 1), ("c", 1)), point("b", 1), "move"),
        (span(("c", 1), ("a", 1)), point("a", 2), "copy"),
        (span(("a", 1), ("a", 2)), point("d", 0), "move"),
        (span(("e", 1), ("ip", 1)), point("a", 0), "move"),
        (span(("a", 1), ("b", 1)), point("missing", 0), "move"),
    ] {
        assert!(
            drop(&mut a, source.clone(), target.clone(), effect, 3).is_err(),
            "{source} {target}"
        );
        assert_eq!(a.checkpoint()?, checkpoint);
        assert_eq!(a.document_json(), document);
    }
    // A cross-container range can still be copied.
    assert!(drop(&mut a, span(("e", 1), ("ip", 1)), point("a", 0), "copy", 4)?);
    // A stale observation is refused before planning.
    let observed = a.observe()?;
    a.apply(vec![Command::InsertText(InsertText {
        block: "d".into(),
        offset: 0,
        text: "Q".into(),
    })])?;
    let checkpoint = a.checkpoint()?;
    assert!(
        a.drop_general_text_json_guarded(
            &observed,
            &input(&span(("a", 1), ("b", 1)), &point("d", 0), "move", 5)
        )
        .is_err()
    );
    assert_eq!(a.checkpoint()?, checkpoint);
    Ok(())
}
