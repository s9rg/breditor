//! Pre-rule `move_block` fixture generator.
use breditor_collaboration::rich_replica::{
    Command, RichReplica, SharedRichProfile, actions::MoveBlock,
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
fn task(id: &str, children: Vec<Value>) -> Value {
    let mut node = element("task-item", id, children);
    node["properties"]["breditor/checked"] = json!(false);
    node
}
/// a, list L [item I [lead, nested N [n [np]], tail]], tasks T [K [kp]], z
fn children() -> Vec<Value> {
    let nested = element("bullet-list", "N", vec![element("list-item", "n", vec![prose("np")])]);
    vec![
        prose("a"),
        element(
            "bullet-list",
            "L",
            vec![element("list-item", "I", vec![prose("lead"), nested, prose("tail")])],
        ),
        element("task-list", "T", vec![task("K", vec![prose("kp")])]),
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

/// Written by the pre-rule code (parent of #425): a journal and a peer frame with moves the
/// lead-line rule now refuses.
#[test]
fn generate() -> Result {
    let Ok(path) = std::env::var("BREDITOR_PRERULE_FIXTURE") else { return Ok(()) };
    let (profile, mut a) = room()?;
    let seed = a.update_frame()?;
    let mut b = profile.join_frame("room".into(), "102".into(), &seed)?;
    // Writer A strands I's nested list first; writer B empties task item K.
    assert!(a.apply(vec![moved("lead", None, Some("a"))])?);
    assert!(b.apply(vec![moved("kp", None, None)])?);
    let journal = a.checkpoint()?;
    let journal_document = a.document_json().to_owned();
    let peer_frame = b.update_frame()?;
    a.receive_frame(&peer_frame)?;
    let merged_document = a.document_json().to_owned();
    let fixture = json!({
        "note": "Written by shared move_block before the item lead-line rule (a5adba22, the parent of #425). Regenerating with current code is impossible: it refuses both moves.",
        "seed": seed, "journal": journal, "journalDocument": journal_document,
        "peerFrame": peer_frame, "mergedDocument": merged_document,
    });
    std::fs::write(path, serde_json::to_string_pretty(&fixture)? + "\n")?;
    Ok(())
}
