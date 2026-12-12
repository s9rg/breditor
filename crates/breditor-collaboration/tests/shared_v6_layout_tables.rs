//! Shared rich V6 layout and nested tables (`docs/RICH_LANGUAGE_V6.md` slice 5): a table
//! inside a table cell replicates and shared V5 refuses it, concurrent moves never nest three
//! tables deep, the table role is one owned field whose layout value also clears header
//! cells (one Undo step), and a concurrent header flag on a layout table projects as a data
//! cell.
use breditor_collaboration::anchor::Affinity;
use breditor_collaboration::rich_replica::{
    Command, RichReplica, SharedRichProfile,
    actions::{InsertBlocks, MoveBlock, SetHeader},
    selection::{Selection, TextPoint},
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const SCHEMA: &str = "example/shared-v6-layout-tables";
fn profile(version: u32) -> Result<SharedRichProfile> {
    let config = json!({"format":"breditor/shared-rich-profile","formatVersion":version,"schema":{"name":SCHEMA,"version":1},"extensions":[]}).to_string();
    Ok(match version {
        5 => SharedRichProfile::from_standard_configuration_json_v5(&config)?,
        _ => SharedRichProfile::from_standard_configuration_json_v6(&config)?,
    })
}
fn paragraph(id: &str, text: &str) -> Value {
    json!({"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":id},"children":[{"kind":"text","text":text,"formats":[]}]})
}
/// A one-row, one-column table `id` whose cell holds `p-<id>` and then `inner`.
fn table(id: &str, header: bool, inner: Option<Value>) -> Value {
    let mut body = vec![paragraph(&format!("p-{id}"), id)];
    body.extend(inner);
    json!({"kind":"element","type":"breditor/table","entityId":null,"properties":{"breditor/block-id":format!("block-{id}"),"breditor/table-id":id,"breditor/columns":[{"id":"c1","width":160}],"breditor/merges":[],"breditor/retracted-merges":[]},"children":[
        {"kind":"element","type":"breditor/table-row","entityId":null,"properties":{"breditor/block-id":format!("row-{id}"),"breditor/row-id":format!("{id}r")},"children":[
            {"kind":"element","type":"breditor/table-cell","entityId":null,"properties":{"breditor/block-id":format!("cell-{id}"),"breditor/column-id":"c1","breditor/header":header},"children":body}
        ]}
    ]})
}
fn source(p: &SharedRichProfile, children: &[Value]) -> String {
    let root = json!({"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"room"},"children":children});
    json!({"format":"breditor/document","formatVersion":2,"schema":{"name":SCHEMA,"version":1},"schemaFingerprint":p.schema().fingerprint().to_string(),"root":root}).to_string()
}
fn root(a: &RichReplica) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(a.document_json())?["root"].clone())
}
fn find<'a>(value: &'a Value, id: &str) -> Option<&'a Value> {
    if value.pointer("/properties/breditor~1block-id").and_then(Value::as_str) == Some(id) {
        return Some(value);
    }
    value["children"].as_array()?.iter().find_map(|n| find(n, id))
}
/// The deepest table nesting in `value` (1 for a table with no table inside it).
fn depth(value: &Value) -> usize {
    let own = usize::from(value["type"] == "breditor/table");
    own + value["children"]
        .as_array()
        .map_or(0, |children| children.iter().map(depth).max().unwrap_or(0))
}
fn sync(a: &mut RichReplica, b: &mut RichReplica) -> Result {
    let (x, y) = (a.update_frame()?, b.update_frame()?);
    a.receive_frame(&y)?;
    b.receive_frame(&x)?;
    assert_eq!(a.document_json(), b.document_json());
    Ok(())
}
fn caret(block: &str) -> Selection {
    let point = TextPoint { block: block.into(), offset: 0, affinity: Affinity::After };
    Selection::TextRange { anchor: point.clone(), focus: point }
}
fn insert(parent: &str, node: Value) -> Command {
    Command::InsertBlocks(InsertBlocks {
        parent: Some(parent.into()),
        before: None,
        nodes: vec![node],
    })
}

#[test]
fn a_table_inside_a_cell_replicates_and_v5_refuses_it() -> Result {
    let p = profile(6)?;
    let descriptor: Value = serde_json::from_str(&p.descriptor_json())?;
    assert_eq!(descriptor["layoutTablesVersion"], 1);
    let seeded = source(&p, &[table("outer", false, Some(table("inner", false, None)))]);
    let mut a = p.create(&seeded, "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    assert_eq!(depth(&root(&b)?), 2);
    // A new table inside the other cell, published and replicated.
    a.apply(vec![insert("cell-inner", table("third", false, None))])
        .err()
        .ok_or("a third level is refused")?;
    let mut c = p.create(&source(&p, &[table("outer", false, None)]), "303".into())?;
    c.apply(vec![insert("cell-outer", table("inner", false, None))])?;
    assert_eq!(depth(&root(&c)?), 2);
    sync(&mut a, &mut b)?;
    let v5 = profile(5)?;
    assert!(
        v5.create(
            &source(&v5, &[table("outer", false, Some(table("inner", false, None)))]),
            "1".into()
        )
        .is_err()
    );
    let mut old = v5.create(&source(&v5, &[table("outer", false, None)]), "1".into())?;
    assert!(old.apply(vec![insert("cell-outer", table("inner", false, None))]).is_err());
    let descriptor: Value = serde_json::from_str(&v5.descriptor_json())?;
    assert!(descriptor.get("layoutTablesVersion").is_none());
    Ok(())
}

#[test]
fn concurrent_moves_never_nest_three_tables_deep() -> Result {
    let p = profile(6)?;
    let seeded = source(&p, &[table("t", false, None), table("u", false, None)]);
    let mut a = p.create(&seeded, "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    // A nests a new table inside U; B concurrently moves U into T's cell.
    a.apply(vec![insert("cell-u", table("n", false, None))])?;
    b.apply(vec![Command::MoveBlock(MoveBlock {
        block: "block-u".into(),
        parent: Some("cell-t".into()),
        before: None,
    })])?;
    assert_eq!(depth(&root(&a)?), 2);
    assert_eq!(depth(&root(&b)?), 2);
    sync(&mut a, &mut b)?;
    let merged = root(&a)?;
    assert!(depth(&merged) <= 2, "{merged}");
    assert!(find(&merged, "block-n").is_some(), "the new table survives");
    Ok(())
}

#[test]
fn layout_role_is_one_owned_field_and_wins_over_a_concurrent_header() -> Result {
    let p = profile(6)?;
    let seeded = source(&p, &[paragraph("p", "Before"), table("t", true, None)]);
    let mut a = p.create(&seeded, "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    a.set_selection(Some(&caret("p-t")))?;
    assert_eq!(a.table_role_state(&a.observe()?)?, "data");
    assert!(a.set_table_role_json_guarded(&a.observe()?, r#"{"role":"layout"}"#)?);
    let t = find(&root(&a)?, "block-t").ok_or("table")?.clone();
    assert_eq!(t["properties"]["breditor/table-role"], 2);
    assert_eq!(find(&t, "cell-t").ok_or("cell")?["properties"]["breditor/header"], false);
    assert_eq!(a.table_role_state(&a.observe()?)?, "layout");
    // B concurrently marks the cell as a header: the layout table projects it as data.
    b.apply(vec![Command::SetHeader(SetHeader { cells: vec!["cell-t".into()], header: true })])?;
    sync(&mut a, &mut b)?;
    let merged = root(&a)?;
    assert_eq!(find(&merged, "cell-t").ok_or("cell")?["properties"]["breditor/header"], false);
    // A's Undo removes the role (and its header write) in one step.
    assert!(a.undo()?);
    sync(&mut a, &mut b)?;
    let undone = root(&a)?;
    assert!(
        find(&undone, "block-t").ok_or("table")?["properties"].get("breditor/table-role").is_none()
    );
    assert_eq!(find(&undone, "cell-t").ok_or("cell")?["properties"]["breditor/header"], true);
    // Outside a table nothing is covered; bad intent is atomic.
    a.set_selection(Some(&caret("p")))?;
    assert_eq!(a.table_role_state(&a.observe()?)?, "");
    assert!(a.set_table_role_json_guarded(&a.observe()?, r#"{"role":"layout"}"#).is_err());
    a.set_selection(Some(&caret("p-t")))?;
    let before = a.document_json().to_owned();
    for bad in [r#"{"role":"grid"}"#, "{}", "[]"] {
        assert!(a.set_table_role_json_guarded(&a.observe()?, bad).is_err(), "{bad}");
    }
    assert_eq!(a.document_json(), before);
    Ok(())
}
