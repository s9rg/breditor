//! Shared `move_block` refuses the source and section shapes the local core `MoveBlock` refuses:
//! a move that empties its source container (or leaves a section with only its summary) is
//! `empties_source`; moving a section summary, or placing a block before one, is `grammar`. Only
//! authored moves are checked; merged remote moves converge (`docs/SHARED_BLOCK_DRAG.md`).
use breditor_collaboration::{
    Error,
    rich_replica::{
        Command, RichReplica, SharedRichProfile,
        actions::{MoveBlock, MoveBlockError},
    },
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const SCHEMA: &str = "example/shared-move-shape";
fn el(kind: &str, id: &str, children: Vec<Value>) -> Value {
    json!({"kind":"element","type":format!("breditor/{kind}"),"entityId":null,"properties":{"breditor/block-id":id},"children":Value::Array(children)})
}
fn para(id: &str) -> Value {
    el("paragraph", id, vec![json!({"kind":"text","text":id,"formats":[]})])
}
fn section(id: &str, summary: &str, body: Vec<Value>) -> Value {
    let mut children = vec![el(
        "details-summary",
        summary,
        vec![json!({"kind":"text","text":"More","formats":[]})],
    )];
    children.extend(body);
    let mut node = el("details", id, children);
    node["properties"]["breditor/details-open"] = json!(true);
    node
}
fn table() -> Value {
    let mut cell = el("table-cell", "cell", vec![para("cp")]);
    cell["properties"]["breditor/column-id"] = json!("c");
    cell["properties"]["breditor/header"] = json!(false);
    let mut row = el("table-row", "row", vec![cell]);
    row["properties"]["breditor/row-id"] = json!("r");
    let mut node = el("table", "tbl", vec![row]);
    node["properties"] = json!({"breditor/block-id":"tbl","breditor/table-id":"t","breditor/columns":[{"id":"c","width":120}],"breditor/merges":[],"breditor/retracted-merges":[]});
    node
}
/// a, quote Q [q1], quote R [r1, r2], section S [sum, s1], section T [tsum, t1, t2],
/// list L [item I [ip]], list M [item J [jp]], table [row [cell [cp]]], z
fn root() -> Value {
    let mut root = el(
        "document",
        "unused",
        vec![
            para("a"),
            el("blockquote", "Q", vec![para("q1")]),
            el("blockquote", "R", vec![para("r1"), para("r2")]),
            section("S", "sum", vec![para("s1")]),
            section("T", "tsum", vec![para("t1"), para("t2")]),
            el("bullet-list", "L", vec![el("list-item", "I", vec![para("ip")])]),
            el("bullet-list", "M", vec![el("list-item", "J", vec![para("jp")])]),
            table(),
            para("z"),
        ],
    );
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn profile() -> Result<SharedRichProfile> {
    Ok(SharedRichProfile::from_standard_configuration_json_v4(
        &json!({"format":"breditor/shared-rich-profile","formatVersion":4,"schema":{"name":SCHEMA,"version":1},"extensions":[]}).to_string(),
    )?)
}
fn room() -> Result<(SharedRichProfile, RichReplica)> {
    let p = profile()?;
    let source = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":SCHEMA,"version":1},"schemaFingerprint":p.schema().fingerprint().to_string(),"root":root()});
    let owner = p.create(&source.to_string(), "101".into())?;
    Ok((p, owner))
}
fn moved(block: &str, parent: Option<&str>, before: Option<&str>) -> Command {
    Command::MoveBlock(MoveBlock {
        block: block.into(),
        parent: parent.map(Into::into),
        before: before.map(Into::into),
    })
}
fn find<'a>(node: &'a Value, id: &str) -> Option<&'a Value> {
    if node.pointer("/properties/breditor~1block-id").and_then(Value::as_str) == Some(id) {
        return Some(node);
    }
    node.get("children")?.as_array()?.iter().find_map(|child| find(child, id))
}
fn ids(owner: &RichReplica, parent: Option<&str>) -> Result<Vec<String>> {
    let root = serde_json::from_str::<Value>(owner.document_json())?["root"].clone();
    let node = match parent {
        None => &root,
        Some(parent) => find(&root, parent).ok_or("parent")?,
    };
    Ok(node["children"]
        .as_array()
        .ok_or("children")?
        .iter()
        .filter_map(|child| child.pointer("/properties/breditor~1block-id").and_then(Value::as_str))
        .map(str::to_owned)
        .collect())
}
/// Apply a refused batch and prove the typed reason and that nothing was published or recorded.
fn refused(owner: &mut RichReplica, commands: Vec<Command>) -> Result<MoveBlockError> {
    let checkpoint = owner.checkpoint()?;
    let document = owner.document_json().to_owned();
    let error = match owner.apply(commands) {
        Err(Error::MoveBlock(error)) => error,
        Err(error) => return Err(format!("expected a typed move refusal, got {error}").into()),
        Ok(_) => return Err("move admitted".into()),
    };
    assert_eq!(owner.document_json(), document);
    assert_eq!(owner.checkpoint()?, checkpoint);
    assert!(Error::MoveBlock(error.clone()).to_string().contains(&format!("({})", error.code())));
    Ok(error)
}
fn empties(container: &str) -> MoveBlockError {
    MoveBlockError::EmptiesSource { container: container.into() }
}

#[test]
fn moving_the_last_body_block_out_of_a_container_is_refused() -> Result {
    let (_, mut a) = room()?;
    // A blockquote, a table cell and a list may not be emptied; a section keeps a body block.
    assert_eq!(refused(&mut a, vec![moved("q1", None, Some("a"))])?, empties("Q"));
    assert_eq!(refused(&mut a, vec![moved("q1", Some("R"), None)])?, empties("Q"));
    assert_eq!(refused(&mut a, vec![moved("cp", None, Some("z"))])?, empties("cell"));
    assert_eq!(refused(&mut a, vec![moved("s1", None, None)])?, empties("S"));
    assert_eq!(refused(&mut a, vec![moved("I", Some("M"), None)])?, empties("L"));
    assert_eq!(empties("Q").code(), "empties_source");
    // A batch whose intermediate tree empties a container is refused as a whole.
    assert_eq!(
        refused(&mut a, vec![moved("q1", None, None), moved("a", Some("Q"), None)])?,
        empties("Q")
    );
    // Leaving one block behind, or reordering inside the container, stays admitted.
    assert!(a.apply(vec![moved("r1", None, Some("a"))])?);
    assert_eq!(ids(&a, Some("R"))?, ["r2"]);
    assert!(a.apply(vec![moved("t1", None, None)])?);
    assert_eq!(ids(&a, Some("T"))?, ["tsum", "t2"]);
    assert!(a.apply(vec![moved("a", Some("Q"), None)])?);
    assert!(a.apply(vec![moved("q1", None, Some("z"))])?);
    assert_eq!(ids(&a, Some("Q"))?, ["a"]);
    // The empty-source check counts list and task items as item-lead failures, unchanged.
    assert_eq!(
        refused(&mut a, vec![moved("ip", None, None)])?,
        MoveBlockError::ItemLead { item: "I".into() }
    );
    Ok(())
}

#[test]
fn section_summaries_stay_first_and_never_move() -> Result {
    let (_, mut a) = room()?;
    // A summary is part of its section.
    for (parent, before) in [(None, Some("a")), (Some("T"), Some("t1")), (Some("R"), None)] {
        assert_eq!(refused(&mut a, vec![moved("tsum", parent, before)])?, MoveBlockError::Grammar);
    }
    // Nothing may be placed before a summary, from outside or inside the section.
    assert_eq!(
        refused(&mut a, vec![moved("a", Some("T"), Some("tsum"))])?,
        MoveBlockError::Grammar
    );
    assert_eq!(
        refused(&mut a, vec![moved("t2", Some("T"), Some("tsum"))])?,
        MoveBlockError::Grammar
    );
    assert_eq!(MoveBlockError::Grammar.code(), "grammar");
    // Moving into the body (after the summary) and reordering the body are admitted.
    assert!(a.apply(vec![moved("a", Some("T"), Some("t1"))])?);
    assert!(a.apply(vec![moved("t2", Some("T"), Some("a"))])?);
    assert_eq!(ids(&a, Some("T"))?, ["tsum", "t2", "a", "t1"]);
    a.undo()?;
    assert_eq!(ids(&a, Some("T"))?, ["tsum", "a", "t1", "t2"]);
    Ok(())
}

#[test]
fn merged_remote_moves_are_not_re_admitted_and_converge() -> Result {
    let (profile, mut a) = room()?;
    let mut b = profile.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    // Each writer leaves one of R's two blocks behind; the merge empties R on both replicas.
    assert!(a.apply(vec![moved("r1", None, Some("a"))])?);
    assert!(b.apply(vec![moved("r2", None, Some("z"))])?);
    let (from_a, from_b) = (a.update_frame()?, b.update_frame()?);
    a.receive_frame(&from_b)?;
    b.receive_frame(&from_a)?;
    assert_eq!(a.document_json(), b.document_json());
    // A checkpoint of the merged room restores byte-for-byte.
    let restored = profile.restore("room", &a.checkpoint()?)?;
    assert_eq!(restored.document_json(), a.document_json());
    Ok(())
}
