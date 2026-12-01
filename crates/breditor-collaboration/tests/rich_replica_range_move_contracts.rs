//! A multi-block handle move is one batch of retained-ID `MoveBlock` commands: one staged group,
//! one publication and one Undo step, all or nothing (`docs/SHARED_BLOCK_DRAG.md`).
use breditor_collaboration::rich_replica::{Command, RichReplica, actions::MoveBlock};
use breditor_core::{
    codec::DocumentJsonCodecV2,
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    schema::{CompiledSchema, SchemaId, SchemaVersion},
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn codec() -> Result<DocumentJsonCodecV2> {
    Ok(DocumentJsonCodecV2::new(CompiledSchema::try_compile_rich_content_profile(
        SchemaId::new(
            QualifiedName::try_new("example/shared-range-move")?,
            SchemaVersion::try_new(1)?,
        ),
        &ExtensionSet::try_new(vec![], ExtensionLimits::default())?,
    )?))
}
fn element(kind: &str, id: &str, children: Vec<Value>) -> Value {
    let children = Value::Array(children);
    json!({"kind":"element","type":format!("breditor/{kind}"),"entityId":null,"properties":{"breditor/block-id":id},"children":children})
}
fn paragraph(id: &str) -> Value {
    element("paragraph", id, vec![json!({"kind":"text","text":id,"formats":[]})])
}
/// a, b, c, list L [item I [lead, nested list N [item n [np]], tail]]
fn seed(writer: &str) -> Result<RichReplica> {
    let nested =
        element("bullet-list", "N", vec![element("list-item", "n", vec![paragraph("np")])]);
    let item = element("list-item", "I", vec![paragraph("lead"), nested, paragraph("tail")]);
    let children = Value::Array(vec![
        paragraph("a"),
        paragraph("b"),
        paragraph("c"),
        element("bullet-list", "L", vec![item]),
    ]);
    let codec = codec()?;
    let schema = codec.schema();
    let root = json!({"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"room"},"children":children});
    let input = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":schema.id().name().as_str(),"version":1},"schemaFingerprint":schema.fingerprint().to_string(),"root":root});
    Ok(RichReplica::new(codec, &input.to_string(), writer.into())?)
}
fn moved(block: &str, parent: Option<&str>, before: Option<&str>) -> Command {
    Command::MoveBlock(MoveBlock {
        block: block.into(),
        parent: parent.map(Into::into),
        before: before.map(Into::into),
    })
}
fn ids(value: &Value) -> Vec<String> {
    value["children"]
        .as_array()
        .map(|children| {
            children
                .iter()
                .filter_map(|child| {
                    child["properties"]["breditor/block-id"].as_str().map(str::to_owned)
                })
                .collect()
        })
        .unwrap_or_default()
}
fn root(replica: &RichReplica) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(replica.document_json())?["root"].clone())
}
fn item(replica: &RichReplica) -> Result<Value> {
    Ok(root(replica)?["children"][3]["children"][0].clone())
}

#[test]
fn a_sibling_range_moves_as_one_batch_and_one_undo_step_on_every_replica() -> Result {
    let mut a = seed("1")?;
    let mut b = RichReplica::join(codec()?, "room".into(), "2".into(), a.updates()?)?;
    let before = a.document_json().to_owned();
    // The planner's forward order: every block before the same anchor, keeping range order.
    a.apply(vec![moved("a", None, Some("L")), moved("b", None, Some("L"))])?;
    assert_eq!(ids(&root(&a)?), ["c", "a", "b", "L"]);
    b.receive(a.updates()?)?;
    assert_eq!(a.document_json(), b.document_json());
    a.undo()?;
    assert_eq!(a.document_json(), before);
    a.redo()?;
    assert_eq!(ids(&root(&a)?), ["c", "a", "b", "L"]);
    Ok(())
}

#[test]
fn only_the_planner_reverse_order_publishes_as_one_undo_step() -> Result {
    // Moving [lead, N] after tail. Shared `move_block` admits the item lead line per step, like
    // the local `commandGroup`, so the forward order (which strands N first after its first step)
    // is refused as a whole and only the planner's reverse order publishes.
    let mut forward = seed("1")?;
    let checkpoint = forward.checkpoint()?;
    assert!(
        forward.apply(vec![moved("lead", Some("I"), None), moved("N", Some("I"), None)]).is_err()
    );
    assert_eq!(forward.checkpoint()?, checkpoint);
    let mut a = seed("1")?;
    a.apply(vec![moved("N", Some("I"), None), moved("lead", Some("I"), Some("N"))])?;
    assert_eq!(ids(&item(&a)?), ["tail", "lead", "N"]);
    a.undo()?;
    assert_eq!(ids(&item(&a)?), ["lead", "N", "tail"]);
    Ok(())
}

#[test]
fn a_cyclic_step_anywhere_in_the_batch_publishes_nothing() -> Result {
    let mut a = seed("1")?;
    let checkpoint = a.checkpoint()?;
    // The first step is valid; the second moves L into its own descendant, so neither publishes.
    assert!(a.apply(vec![moved("a", None, Some("L")), moved("L", Some("n"), None)]).is_err());
    assert_eq!(a.checkpoint()?, checkpoint);
    assert_eq!(ids(&root(&a)?), ["a", "b", "c", "L"]);
    Ok(())
}
