//! Shared rich V6 list markers and stored legal numbering: `decimal-leading-zero`, a bullet list's stored marker and
//! a list item's explicit ordinal. Each is one owned field with the local V5 semantics,
//! concurrent convergence, kind-change projection, selective Undo/Redo and exact
//! checkpoint replay. Shared V4 and V5 refuse every V6 marker.
use breditor_collaboration::rich_replica::{
    Command, RichReplica, SharedRichProfile,
    actions::{
        ListStyle, ListStyleChange, OutdentListItems, SetBulletStyle, SetListItemValue,
        SetListKind, SetListNumbering,
    },
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;
const SCHEMA: &str = "example/shared-v6-markers";
fn config(revision: u32) -> String {
    json!({"format":"breditor/shared-rich-profile","formatVersion":revision,"schema":{"name":SCHEMA,"version":1},"extensions":[]}).to_string()
}
fn v6() -> Result<SharedRichProfile> {
    Ok(SharedRichProfile::from_standard_configuration_json_v6(&config(6))?)
}
fn v5() -> Result<SharedRichProfile> {
    Ok(SharedRichProfile::from_standard_configuration_json_v5(&config(5))?)
}
fn v4() -> Result<SharedRichProfile> {
    Ok(SharedRichProfile::from_standard_configuration_json_v4(&config(4))?)
}
fn el(kind: &str, id: &str, children: Vec<Value>) -> Value {
    let mut node = json!({"kind":"element","type":format!("breditor/{kind}"),"entityId":null,"properties":{"breditor/block-id":id},"children":[]});
    node["children"] = Value::Array(children);
    node
}
fn para(id: &str, text: &str) -> Value {
    el("paragraph", id, vec![json!({"kind":"text","text":text,"formats":[]})])
}
fn item(id: &str) -> Value {
    el("list-item", id, vec![para(&format!("{id}-text"), id)])
}
/// Ordered list (a, b, c) from 4, a bullet list (x) owning a nested bullet list (y), a tail.
fn root() -> Value {
    let mut list = el("ordered-list", "num", vec![item("a"), item("b"), item("c")]);
    list["properties"]["breditor/start"] = json!(4);
    let mut x = item("x");
    if let Some(children) = x["children"].as_array_mut() {
        children.push(el("bullet-list", "inner", vec![item("y")]));
    }
    let bullets = el("bullet-list", "bul", vec![x]);
    let mut root = el("document", "unused", vec![list, bullets, para("tail", "Tail")]);
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn source(p: &SharedRichProfile, root: &Value) -> String {
    json!({"format":"breditor/document","formatVersion":2,"schema":{"name":SCHEMA,"version":1},"schemaFingerprint":p.schema().fingerprint().to_string(),"root":root}).to_string()
}
fn find<'a>(node: &'a Value, id: &str) -> Option<&'a Value> {
    if node["properties"]["breditor/block-id"] == id {
        return Some(node);
    }
    node.get("children")?.as_array()?.iter().find_map(|n| find(n, id))
}
fn prop(a: &RichReplica, id: &str, name: &str) -> Result<Value> {
    let root = serde_json::from_str::<Value>(a.document_json())?["root"].clone();
    Ok(find(&root, id).ok_or("missing block")?["properties"][format!("breditor/{name}")].clone())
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
fn bullet(list: &str, style: Option<&str>) -> Command {
    Command::SetBulletStyle(SetBulletStyle { list: list.into(), style: style.map(str::to_owned) })
}
fn value(item: &str, value: Option<u32>) -> Command {
    Command::SetListItemValue(SetListItemValue { item: item.into(), value })
}
fn legal(list: &str, on: bool) -> Command {
    Command::SetListNumbering(SetListNumbering {
        list: list.into(),
        style: ListStyleChange::Keep,
        reversed: None,
        legal: Some(on),
    })
}
fn padded(list: &str) -> Command {
    Command::SetListNumbering(SetListNumbering {
        list: list.into(),
        style: ListStyleChange::Set("decimal-leading-zero".into()),
        reversed: None,
        legal: None,
    })
}
/// Exact restart, then identical Undo/Redo on the original and the restored owner.
fn future(p: &SharedRichProfile, a: &mut RichReplica) -> Result {
    let mut b = p.restore("room", &a.checkpoint()?)?;
    assert_eq!(a.document_json(), b.document_json());
    let count = a.undo_count() + 1;
    for redo in [false, true] {
        for _ in 0..count {
            assert_eq!(
                if redo { a.redo()? } else { a.undo()? },
                if redo { b.redo()? } else { b.undo()? }
            );
            assert_eq!(a.document_json(), b.document_json());
        }
    }
    Ok(())
}

#[test]
fn wire_shapes_are_closed_snake_case_commands() -> Result {
    let parsed: Vec<Command> = serde_json::from_value(json!([
        {"kind":"set_bullet_style","data":{"list":"bul","style":"circle"}},
        {"kind":"set_bullet_style","data":{"list":"bul","style":null}},
        {"kind":"set_list_item_value","data":{"item":"b","value":9}},
        {"kind":"set_list_item_value","data":{"item":"b","value":null}},
    ]))?;
    assert_eq!(parsed[0], bullet("bul", Some("circle")));
    assert_eq!(parsed[3], value("b", None));
    for bad in [
        json!({"kind":"set_bullet_style","data":{"list":"bul"}}),
        json!({"kind":"set_list_item_value","data":{"item":"b"}}),
        json!({"kind":"set_list_item_value","data":{"item":"b","value":-1}}),
        json!({"kind":"set_list_item_value","data":{"item":"b","value":1,"x":1}}),
        json!({"kind":"set_list_numbering","data":{"list":"num","style":"keep","reversed":null,"legal":null}}),
    ] {
        assert!(serde_json::from_value::<Command>(bad).is_err());
    }
    Ok(())
}

#[test]
fn markers_replicate_merge_and_undo_per_writer() -> Result {
    let p = v6()?;
    let mut a = p.create(&source(&p, &root()), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    let seed = a.document_json().to_owned();
    // Disjoint fields from two writers merge; the parent marker is untouched.
    assert!(a.apply(vec![bullet("inner", Some("square"))])?);
    assert!(b.apply(vec![value("b", Some(10)), padded("num")])?);
    sync(&mut [&mut a, &mut b])?;
    assert_eq!(prop(&a, "inner", "bullet-style")?, json!(3));
    assert_eq!(prop(&a, "bul", "bullet-style")?, Value::Null);
    assert_eq!(prop(&a, "b", "list-item-value")?, json!(10));
    assert_eq!(prop(&a, "num", "list-style")?, json!(6));
    // The same field from two writers resolves to one deterministic winner.
    assert!(a.apply(vec![bullet("inner", Some("disc"))])?);
    assert!(b.apply(vec![bullet("inner", Some("circle"))])?);
    sync(&mut [&mut a, &mut b])?;
    assert!([json!(1), json!(2)].contains(&prop(&a, "inner", "bullet-style")?));
    // Exact no-ops publish nothing; native rules refuse wrong targets and values.
    assert!(!a.apply(vec![value("b", Some(10))])?);
    for refused in [
        bullet("num", Some("disc")),
        bullet("inner", Some("decimal")),
        value("num", Some(2)),
        value("b", Some(0)),
    ] {
        assert!(a.apply(vec![refused]).is_err());
    }
    future(&p, &mut a)?;
    // Selective Undo of every writer converges back to the seed.
    while a.undo()? {}
    while b.undo()? {}
    sync(&mut [&mut a, &mut b])?;
    assert_eq!(a.document_json(), seed);
    Ok(())
}

#[test]
fn a_concurrent_kind_change_hides_the_marker_without_losing_it() -> Result {
    let p = v6()?;
    let mut a = p.create(&source(&p, &root()), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    assert!(a.apply(vec![bullet("inner", Some("circle"))])?);
    assert!(b.apply(vec![Command::SetListKind(SetListKind {
        container: "inner".into(),
        style: ListStyle::Ordered { start: 1 },
    })])?);
    sync(&mut [&mut a, &mut b])?;
    assert_eq!(prop(&a, "inner", "bullet-style")?, Value::Null, "an ordered list has no bullet");
    // Undoing the conversion shows the concurrent writer's marker again.
    assert!(b.undo()?);
    sync(&mut [&mut a, &mut b])?;
    assert_eq!(prop(&a, "inner", "bullet-style")?, json!(2));
    Ok(())
}

#[test]
fn a_split_tail_starts_at_the_displayed_ordinal_of_its_first_item() -> Result {
    let p = v6()?;
    let mut a = p.create(&source(&p, &root()), "101".into())?;
    assert!(a.apply(vec![value("c", Some(20)), padded("num")])?);
    assert!(a.apply(vec![Command::OutdentListItems(OutdentListItems {
        container: "num".into(),
        first: "b".into(),
        last: "b".into(),
        fresh_tail: Some("tail-list".into()),
    })])?);
    assert_eq!(prop(&a, "tail-list", "start")?, json!(20));
    assert_eq!(prop(&a, "tail-list", "list-style")?, json!(6));
    assert_eq!(prop(&a, "c", "list-item-value")?, json!(20));
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    sync(&mut [&mut a, &mut b])?;
    future(&p, &mut a)?;
    Ok(())
}

#[test]
fn shared_v4_and_v5_refuse_every_v6_marker() -> Result {
    for p in [v4()?, v5()?] {
        let mut a = p.create(&source(&p, &root()), "101".into())?;
        for refused in
            [bullet("bul", Some("disc")), value("b", Some(3)), padded("num"), legal("num", true)]
        {
            assert!(a.apply(vec![refused]).is_err());
        }
    }
    let p = v4()?;
    let mut a = p.create(&source(&p, &root()), "101".into())?;
    for refused in [bullet("bul", Some("disc")), value("b", Some(3)), padded("num")] {
        assert!(a.apply(vec![refused]).is_err());
    }
    // A V5 document with markers never opens in a V4 room (the fingerprints differ).
    let mut raw = root();
    raw["children"][1]["properties"]["breditor/bullet-style"] = json!(1);
    let v6 = v6()?;
    assert!(v6.create(&source(&v6, &raw), "101".into()).is_ok());
    assert!(p.create(&source(&p, &raw), "101".into()).is_err());
    Ok(())
}

#[test]
fn stored_legal_numbering_replicates_projects_and_undoes_per_writer() -> Result {
    let p = v6()?;
    let mut a = p.create(&source(&p, &root()), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    // The descriptor names the V6 slices; the wire form omits an absent legal field.
    let d: Value = serde_json::from_str(&p.descriptor_json())?;
    assert_eq!((d["modelVersion"].clone(), d["journalVersion"].clone()), (json!(16), json!(17)));
    assert_eq!(
        (d["richLanguageVersion"].clone(), d["listMarkerVersion"].clone()),
        (json!(6), json!(1))
    );
    assert_eq!(d["linkPolicyVersion"], 2);
    assert!(!serde_json::to_string(&padded("num"))?.contains("legal"));
    assert!(a.apply(vec![legal("num", true)])?);
    assert!(b.apply(vec![padded("num")])?);
    sync(&mut [&mut a, &mut b])?;
    assert_eq!(prop(&a, "num", "list-legal")?, json!(true));
    assert_eq!(prop(&a, "num", "list-style")?, json!(6));
    // A concurrent conversion to bullets hides the flag; undoing the conversion restores it.
    assert!(b.apply(vec![Command::SetListKind(SetListKind {
        container: "num".into(),
        style: ListStyle::Bullet,
    })])?);
    sync(&mut [&mut a, &mut b])?;
    assert_eq!(prop(&a, "num", "list-legal")?, Value::Null);
    assert!(b.undo()?);
    sync(&mut [&mut a, &mut b])?;
    assert_eq!(prop(&a, "num", "list-legal")?, json!(true));
    future(&p, &mut a)?;
    while a.undo()? {}
    sync(&mut [&mut a, &mut b])?;
    assert_eq!(prop(&a, "num", "list-legal")?, Value::Null);
    Ok(())
}
