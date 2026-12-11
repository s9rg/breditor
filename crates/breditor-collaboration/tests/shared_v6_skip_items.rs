//! Shared rich V6 skip-level list items: a document with a skip item loads and projects exactly,
//! `indent_list_items` with `skip_item` wraps a list's first item into a fresh skip item and an
//! outdent that empties it removes it (one step each, exact Undo, checkpoint replay), and a
//! concurrent deletion that leaves a skip item without its list is normalized to an ordinary
//! item. Shared V4 and V5 refuse the field.
use breditor_collaboration::rich_replica::{
    Command, RichReplica, SharedRichProfile,
    actions::{DeleteBlock, IndentListItems, ListStyle, NestedList, OutdentListItems},
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const SCHEMA: &str = "example/shared-v6-skip";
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
fn el(kind: &str, id: &str, children: Vec<Value>) -> Value {
    let mut node = json!({"kind":"element","type":format!("breditor/{kind}"),"entityId":null,"properties":{"breditor/block-id":id},"children":[]});
    node["children"] = Value::Array(children);
    node
}
fn item(id: &str) -> Value {
    el(
        "list-item",
        id,
        vec![el(
            "paragraph",
            &format!("{id}-p"),
            vec![json!({"kind":"text","text":id,"formats":[]})],
        )],
    )
}
fn ordered(id: &str, items: Vec<Value>) -> Value {
    let mut list = el("ordered-list", id, items);
    list["properties"]["breditor/start"] = json!(1);
    list
}
fn root(children: Vec<Value>) -> Value {
    let mut root = el("document", "unused", children);
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn source(p: &SharedRichProfile, root: &Value) -> String {
    json!({"format":"breditor/document","formatVersion":2,"schema":{"name":SCHEMA,"version":1},"schemaFingerprint":p.schema().fingerprint().to_string(),"root":root}).to_string()
}
fn children(a: &RichReplica) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(a.document_json())?["root"]["children"].clone())
}
fn skipped() -> Value {
    root(vec![ordered(
        "num",
        vec![el("list-item", "s", vec![ordered("deep", vec![item("a")])]), item("b")],
    )])
}
fn plain() -> Value {
    root(vec![ordered("num", vec![item("a"), item("b")])])
}
fn indent(skip: Option<&str>) -> Command {
    Command::IndentListItems(IndentListItems {
        container: "num".into(),
        first: "a".into(),
        last: "a".into(),
        new_nested: Some(NestedList {
            block: "deep".into(),
            style: ListStyle::Ordered { start: 1 },
        }),
        skip_item: skip.map(str::to_owned),
    })
}
fn sync(peers: &mut [&mut RichReplica]) -> Result {
    let frames =
        peers.iter().map(|p| p.update_frame()).collect::<std::result::Result<Vec<_>, _>>()?;
    for (i, peer) in peers.iter_mut().enumerate() {
        for (j, frame) in frames.iter().enumerate() {
            if i != j {
                peer.receive_frame(frame)?;
            }
        }
    }
    for peer in peers.iter() {
        assert_eq!(peer.document_json(), peers[0].document_json());
    }
    Ok(())
}

#[test]
fn a_skip_item_loads_replicates_and_restores_exactly() -> Result {
    let p = profile(6)?;
    let a = p.create(&source(&p, &skipped()), "101".into())?;
    assert_eq!(children(&a)?, skipped()["children"]);
    let b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    assert_eq!(b.document_json(), a.document_json());
    let restored = p.restore("room", &a.checkpoint()?)?;
    assert_eq!(restored.document_json(), a.document_json());
    Ok(())
}

#[test]
fn indenting_the_first_item_wraps_it_and_outdent_removes_the_skip_item() -> Result {
    let p = profile(6)?;
    let mut a = p.create(&source(&p, &plain()), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    let seed = a.document_json().to_owned();
    // The ordinary indent refuses the first item; the skip item wraps it.
    assert!(a.apply(vec![indent(None)]).is_err());
    assert!(a.apply(vec![indent(Some("s"))])?);
    assert_eq!(children(&a)?, skipped()["children"]);
    sync(&mut [&mut a, &mut b])?;
    assert_eq!(children(&b)?, skipped()["children"]);
    // Outdenting the only item of the skip item's list removes the skip item.
    assert!(a.apply(vec![Command::OutdentListItems(OutdentListItems {
        container: "deep".into(),
        first: "a".into(),
        last: "a".into(),
        fresh_tail: None,
    })])?);
    assert_eq!(children(&a)?, plain()["children"]);
    let restored = p.restore("room", &a.checkpoint()?)?;
    assert_eq!(restored.document_json(), a.document_json());
    while a.undo()? {}
    sync(&mut [&mut a, &mut b])?;
    assert_eq!(a.document_json(), seed);
    Ok(())
}

#[test]
fn a_skip_item_that_loses_its_list_is_normalized() -> Result {
    let p = profile(6)?;
    let mut a = p.create(&source(&p, &skipped()), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    assert!(b.apply(vec![Command::DeleteBlock(DeleteBlock { block: "deep".into() })])?);
    sync(&mut [&mut a, &mut b])?;
    let first = children(&a)?[0]["children"][0].clone();
    assert_eq!(first["properties"]["breditor/block-id"], "s");
    assert_eq!(first["children"][0]["type"], "breditor/paragraph", "an empty head is derived");
    Ok(())
}

#[test]
fn v5_refuses_a_skip_item() -> Result {
    let p = profile(5)?;
    let mut a = p.create(&source(&p, &plain()), "101".into())?;
    assert!(a.apply(vec![indent(Some("s"))]).is_err());
    assert!(p.create(&source(&p, &skipped()), "101".into()).is_err());
    let wire = serde_json::to_value(indent(None))?;
    assert!(wire["data"].get("skip_item").is_none(), "absent field keeps the wire form exact");
    Ok(())
}
