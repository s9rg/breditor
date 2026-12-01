//! Shared `move_block` enforces the local list/task-item lead-line rule with typed refusals,
//! publishes nothing on refusal, and converges when concurrent valid moves strip an item's lead
//! (`docs/SHARED_BLOCK_DRAG.md`, "Native admission").
use breditor_collaboration::{
    Error,
    rich_replica::{
        Command, RichReplica, SharedRichProfile,
        actions::{MoveBlock, MoveBlockError},
    },
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn element(kind: &str, id: &str, children: Vec<Value>) -> Value {
    let mut node = json!({"kind":"element","type":format!("breditor/{kind}"),"entityId":null,"properties":{"breditor/block-id":id},"children":[]});
    node["children"] = Value::Array(children);
    node
}
fn prose(id: &str) -> Value {
    element("paragraph", id, vec![json!({"kind":"text","text":id,"formats":[]})])
}
fn heading(id: &str) -> Value {
    let mut node = element("heading", id, vec![json!({"kind":"text","text":id,"formats":[]})]);
    node["properties"]["breditor/level"] = json!(2);
    node
}
fn task(id: &str, children: Vec<Value>) -> Value {
    let mut node = element("task-item", id, children);
    node["properties"]["breditor/checked"] = json!(false);
    node
}
fn table() -> Value {
    let mut cell = element("table-cell", "cell", vec![prose("cp")]);
    cell["properties"]["breditor/column-id"] = json!("c");
    cell["properties"]["breditor/header"] = json!(false);
    let mut row = element("table-row", "row", vec![cell]);
    row["properties"]["breditor/row-id"] = json!("r");
    let mut table = element("table", "table-block", vec![row]);
    let properties = &mut table["properties"];
    properties["breditor/table-id"] = json!("t");
    properties["breditor/columns"] = json!([{"id":"c","width":120}]);
    properties["breditor/merges"] = json!([]);
    properties["breditor/retracted-merges"] = json!([]);
    table
}
fn image() -> Value {
    let mut image = element("image", "image-block", vec![prose("caption")]);
    let properties = &mut image["properties"];
    properties["breditor/image-id"] = json!("image");
    properties["breditor/asset-id"] = json!("asset");
    properties["breditor/asset-generation"] = json!("generation");
    properties["breditor/decorative"] = json!(false);
    properties["breditor/alt-text"] = json!("Diagram");
    image
}
/// a, quote Q [q1, q2], list L [item I [lead, nested N [n [np]], tail], item J [jh, jp]],
/// tasks T [K [kp]], table [row [cell [cp]]], image [caption], z
fn children() -> Vec<Value> {
    let nested = element("bullet-list", "N", vec![element("list-item", "n", vec![prose("np")])]);
    vec![
        prose("a"),
        element("blockquote", "Q", vec![prose("q1"), prose("q2")]),
        element(
            "bullet-list",
            "L",
            vec![
                element("list-item", "I", vec![prose("lead"), nested, prose("tail")]),
                element("list-item", "J", vec![heading("jh"), prose("jp")]),
            ],
        ),
        element("task-list", "T", vec![task("K", vec![prose("kp")])]),
        table(),
        image(),
        prose("z"),
    ]
}
fn profile() -> Result<SharedRichProfile> {
    Ok(SharedRichProfile::from_standard_configuration_json_v2(
        r#"{"format":"breditor/shared-rich-profile","formatVersion":2,"schema":{"name":"example/shared-move-lead","version":2},"extensions":[]}"#,
    )?)
}
fn room() -> Result<(SharedRichProfile, RichReplica)> {
    let profile = profile()?;
    let schema = profile.schema();
    let mut value = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":schema.id().name().as_str(),"version":schema.id().version().get()},"schemaFingerprint":schema.fingerprint().to_string(),"root":{"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"room"},"children":[]}});
    value["root"]["children"] = Value::Array(children());
    let owner = profile.create(&value.to_string(), "101".into())?;
    Ok((profile, owner))
}
fn moved(block: &str, parent: Option<&str>, before: Option<&str>) -> Command {
    Command::MoveBlock(MoveBlock {
        block: block.into(),
        parent: parent.map(Into::into),
        before: before.map(Into::into),
    })
}
fn root(owner: &RichReplica) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(owner.document_json())?["root"].clone())
}
fn find<'a>(node: &'a Value, id: &str) -> Option<&'a Value> {
    if node.pointer("/properties/breditor~1block-id").and_then(Value::as_str) == Some(id) {
        return Some(node);
    }
    node.get("children")?.as_array()?.iter().find_map(|child| find(child, id))
}
fn ids(owner: &RichReplica, parent: Option<&str>) -> Result<Vec<String>> {
    let root = root(owner)?;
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
fn sync(a: &mut RichReplica, b: &mut RichReplica) -> Result {
    let (x, y) = (a.update_frame()?, b.update_frame()?);
    a.receive_frame(&y)?;
    b.receive_frame(&x)?;
    assert_eq!(a.document_json(), b.document_json());
    Ok(())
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
fn lead(item: &str) -> MoveBlockError {
    MoveBlockError::ItemLead { item: item.into() }
}

#[test]
fn moving_a_lead_line_away_is_refused_with_the_item_named() -> Result {
    let (_, mut a) = room()?;
    // The lead leaves while the nested list would become first (to root, quote, cell, other item).
    for (parent, before) in
        [(None, Some("a")), (Some("Q"), None), (Some("cell"), None), (Some("J"), None)]
    {
        assert_eq!(refused(&mut a, vec![moved("lead", parent, before)])?, lead("I"));
    }
    // Reordering inside the item: the lead may not go behind the nested list.
    assert_eq!(refused(&mut a, vec![moved("lead", Some("I"), None)])?, lead("I"));
    assert_eq!(refused(&mut a, vec![moved("N", Some("I"), Some("lead"))])?, lead("I"));
    // The item's only block may not leave (it would have no lead paragraph at all).
    assert_eq!(refused(&mut a, vec![moved("kp", None, None)])?, lead("K"));
    // Nothing but a paragraph or heading may become an item's first child.
    assert_eq!(refused(&mut a, vec![moved("Q", Some("J"), Some("jh"))])?, lead("J"));
    assert_eq!(refused(&mut a, vec![moved("table-block", Some("K"), Some("kp"))])?, lead("K"));
    assert_eq!(refused(&mut a, vec![moved("image-block", Some("I"), Some("lead"))])?, lead("I"));
    // A heading-led or paragraph-led result stays admitted; a heading lead may leave if a
    // paragraph follows it.
    assert!(a.apply(vec![moved("a", Some("J"), Some("jh"))])?);
    assert!(a.apply(vec![moved("a", None, Some("Q"))])?);
    assert!(a.apply(vec![moved("jh", None, Some("z"))])?);
    assert_eq!(ids(&a, Some("J"))?, ["jp"]);
    assert!(a.apply(vec![moved("tail", Some("I"), Some("lead"))])?);
    assert_eq!(ids(&a, Some("I"))?, ["tail", "lead", "N"]);
    assert!(a.apply(vec![moved("N", None, Some("z"))])?);
    assert_eq!(ids(&a, Some("I"))?, ["tail", "lead"]);
    Ok(())
}

#[test]
fn batch_steps_are_admitted_one_by_one_like_the_local_command_group() -> Result {
    let (_, mut a) = room()?;
    // Forward order would strand the nested list first after its first step, even though the
    // final tree is legal: refused as a whole, nothing published.
    let forward = vec![moved("lead", Some("I"), None), moved("N", Some("I"), None)];
    assert_eq!(refused(&mut a, forward)?, lead("I"));
    // A valid first step followed by an invalid one also publishes nothing.
    assert_eq!(
        refused(&mut a, vec![moved("a", None, None), moved("lead", None, None)])?,
        lead("I")
    );
    // The planner's reverse order keeps the lead line at every step.
    assert!(a.apply(vec![moved("N", Some("I"), None), moved("lead", Some("I"), Some("N"))])?);
    assert_eq!(ids(&a, Some("I"))?, ["tail", "lead", "N"]);
    a.undo()?;
    assert_eq!(ids(&a, Some("I"))?, ["lead", "N", "tail"]);
    Ok(())
}

#[test]
fn cyclic_targets_are_typed_and_publish_nothing() -> Result {
    let (_, mut a) = room()?;
    for (block, parent) in [
        ("L", "L"),
        ("L", "I"),
        ("L", "n"),
        ("I", "n"),
        ("Q", "Q"),
        ("T", "K"),
        ("table-block", "cell"),
    ] {
        assert_eq!(refused(&mut a, vec![moved(block, Some(parent), None)])?, MoveBlockError::Cycle);
    }
    assert_eq!(refused(&mut a, vec![moved("a", None, Some("q1"))])?, MoveBlockError::Anchor);
    // A missing source is refused earlier by the shared target validation of every command.
    let checkpoint = a.checkpoint()?;
    assert!(a.apply(vec![moved("missing", None, None)]).is_err());
    assert_eq!(a.checkpoint()?, checkpoint);
    Ok(())
}

#[test]
fn cross_container_moves_between_list_cell_quote_root_and_captions() -> Result {
    let (_, mut a) = room()?;
    // Grammar refusals: a paragraph directly in a list, a list item in flow or in a task list,
    // an image directly in a list, a paragraph directly in a table row.
    for (block, parent) in [
        ("a", Some("L")),
        ("J", None),
        ("J", Some("T")),
        ("K", Some("L")),
        ("image-block", Some("L")),
        ("a", Some("row")),
    ] {
        assert_eq!(refused(&mut a, vec![moved(block, parent, None)])?, MoveBlockError::Grammar);
    }
    // Admitted flow moves: root -> cell -> quote -> item body -> root, keeping every lead line.
    assert!(a.apply(vec![moved("a", Some("cell"), None)])?);
    assert_eq!(ids(&a, Some("cell"))?, ["cp", "a"]);
    assert!(a.apply(vec![moved("a", Some("Q"), Some("q1"))])?);
    assert!(a.apply(vec![moved("q2", Some("I"), None)])?);
    assert_eq!(ids(&a, Some("I"))?, ["lead", "N", "tail", "q2"]);
    assert!(a.apply(vec![moved("Q", Some("K"), None)])?);
    assert_eq!(ids(&a, Some("K"))?, ["kp", "Q"]);
    assert!(a.apply(vec![moved("N", Some("cell"), None)])?);
    assert_eq!(ids(&a, Some("cell"))?, ["cp", "N"]);
    // An item's only lead block may still not leave for a cell.
    assert_eq!(refused(&mut a, vec![moved("kp", Some("cell"), None)])?, lead("K"));
    // Captions: the caption leaves its image for the root, and a root paragraph becomes a caption.
    assert!(a.apply(vec![moved("caption", None, Some("z"))])?);
    assert!(ids(&a, Some("image-block"))?.is_empty());
    assert!(a.apply(vec![moved("z", Some("image-block"), None)])?);
    assert_eq!(ids(&a, Some("image-block"))?, ["z"]);
    // A caption paragraph may become an item lead (paragraph first), never strand one.
    assert!(a.apply(vec![moved("z", Some("J"), Some("jh"))])?);
    assert_eq!(ids(&a, Some("J"))?, ["z", "jh", "jp"]);
    Ok(())
}

#[test]
fn concurrent_valid_moves_that_strip_an_item_converge_to_its_fallback_lead() -> Result {
    let (profile, mut a) = room()?;
    let mut b = profile.join_frame("room".into(), "102".into(), &a.update_frame()?)?;
    // Each writer moves one of J's two lead blocks away; each move alone keeps a lead line.
    assert!(a.apply(vec![moved("jh", None, Some("z"))])?);
    assert!(b.apply(vec![moved("jp", None, Some("z"))])?);
    // Remote updates are merged, never re-admitted, so neither replica refuses the other.
    sync(&mut a, &mut b)?;
    let item = find(&root(&a)?, "J").ok_or("J")?.clone();
    let children = item["children"].as_array().ok_or("children")?;
    // Both replicas project the same empty fallback paragraph as J's lead line.
    assert_eq!(children.len(), 1);
    assert_eq!(children[0]["type"], "breditor/paragraph");
    assert_eq!(children[0]["children"], json!([]));
    // The same shape with a nested list: I's lead and tail go concurrently, then N would be first;
    // the projection still leads with a fallback paragraph on both replicas.
    assert!(a.apply(vec![moved("tail", Some("I"), Some("lead"))])?);
    sync(&mut a, &mut b)?;
    assert!(a.apply(vec![moved("lead", None, None)])?);
    assert!(b.apply(vec![moved("tail", None, None)])?);
    sync(&mut a, &mut b)?;
    let item = find(&root(&a)?, "I").ok_or("I")?.clone();
    let children = item["children"].as_array().ok_or("children")?;
    assert_eq!(children[0]["type"], "breditor/paragraph");
    assert_eq!(children[1].pointer("/properties/breditor~1block-id"), Some(&json!("N")));
    // Later local moves are admitted against that projection: the fallback leads, so N may stay,
    // and a real paragraph can be moved in front of N.
    assert!(a.apply(vec![moved("a", Some("I"), Some("N"))])?);
    sync(&mut a, &mut b)?;
    assert_eq!(ids(&b, Some("I"))?, ["a", "N"]);
    // Each writer's Undo still restores its own move and converges.
    a.undo()?;
    sync(&mut a, &mut b)?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Journals and peers from before the rule (fixtures/shared-move-block-pre-lead-rule)
// ---------------------------------------------------------------------------

const PRE_RULE_JOURNAL: &str =
    include_str!("fixtures/shared-move-block-pre-lead-rule/journal.json");
const PRE_RULE_PEER: &str =
    include_str!("fixtures/shared-move-block-pre-lead-rule/peer-frame.json");
const PRE_RULE_DOCUMENTS: &str =
    include_str!("fixtures/shared-move-block-pre-lead-rule/documents.json");

#[test]
fn journals_and_peers_from_before_the_rule_still_restore_and_merge() -> Result {
    let journal = PRE_RULE_JOURNAL.strip_suffix('\n').ok_or("expected the terminal LF")?;
    let peer = PRE_RULE_PEER.strip_suffix('\n').ok_or("expected the terminal LF")?;
    let documents: Value = serde_json::from_str(PRE_RULE_DOCUMENTS)?;
    let document = |owner: &RichReplica| serde_json::from_str::<Value>(owner.document_json());
    let profile = profile()?;
    // Replay never re-admits: the saved move that stranded I's nested list still restores,
    // byte for byte, to the document the old code projected (I leads with its fallback).
    let mut a = profile.restore("room", journal)?;
    assert_eq!(a.checkpoint()?, journal);
    assert_eq!(document(&a)?, documents["journal"]);
    // A remote merge is never re-admitted either: the old peer emptied K, and the merge
    // projects the same fallback leads the old code did.
    a.receive_frame(peer)?;
    assert_eq!(document(&a)?, documents["merged"]);
    let mut b = profile.join_frame("room".into(), "103".into(), &a.update_frame()?)?;
    assert_eq!(b.document_json(), a.document_json());
    // New moves are admitted against that projection with the current rule: a paragraph may
    // join K behind its fallback lead (and replaces it), but nothing may strand K again.
    assert!(b.apply(vec![moved("a", Some("K"), None)])?);
    assert_eq!(ids(&b, Some("K"))?, ["a"]);
    assert_eq!(refused(&mut b, vec![moved("a", None, None)])?, lead("K"));
    sync(&mut a, &mut b)?;
    // The old move is still writer 101's own Undo step: lead returns to the front of I, and
    // the current rule then keeps it there.
    assert!(a.undo()?);
    assert_eq!(ids(&a, Some("I"))?, ["lead", "N", "tail"]);
    sync(&mut a, &mut b)?;
    assert_eq!(refused(&mut a, vec![moved("lead", None, None)])?, lead("I"));
    Ok(())
}
