//! Shared rich V6 table and cell presentation (`docs/RICH_LANGUAGE_V6.md` slice 4): seeded
//! tokens replicate, the guarded commands use native coverage and publish one Undo step, each
//! field of each block is independently owned (concurrent edits of different cells or fields
//! merge) and shared V5 refuses the commands.
use breditor_collaboration::anchor::Affinity;
use breditor_collaboration::rich_replica::{
    RichReplica, SharedRichProfile,
    selection::{CellTarget, Selection, TextPoint},
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const SCHEMA: &str = "example/shared-v6-table-presentation";
fn profile(version: u32) -> Result<SharedRichProfile> {
    let config = json!({"format":"breditor/shared-rich-profile","formatVersion":version,"schema":{"name":SCHEMA,"version":1},"extensions":[]}).to_string();
    Ok(match version {
        5 => SharedRichProfile::from_standard_configuration_json_v5(&config)?,
        _ => SharedRichProfile::from_standard_configuration_json_v6(&config)?,
    })
}
fn cell(row: &str, column: &str, extra: &Value) -> Value {
    let mut properties = json!({"breditor/block-id":format!("cell-{row}-{column}"),"breditor/column-id":column,"breditor/header":false});
    for (key, value) in extra.as_object().into_iter().flatten() {
        properties[key] = value.clone();
    }
    json!({"kind":"element","type":"breditor/table-cell","entityId":null,"properties":properties,"children":[
        {"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":format!("p-{row}-{column}")},"children":[{"kind":"text","text":format!("{row}{column}"),"formats":[]}]}
    ]})
}
fn source(p: &SharedRichProfile, seeded: &Value) -> String {
    let row = |id: &str| json!({"kind":"element","type":"breditor/table-row","entityId":null,"properties":{"breditor/block-id":format!("row-{id}"),"breditor/row-id":id},"children":[cell(id,"c1",seeded),cell(id,"c2",&json!({}))]});
    let table = json!({"kind":"element","type":"breditor/table","entityId":null,"properties":{"breditor/block-id":"table","breditor/table-id":"t","breditor/columns":[{"id":"c1","width":160},{"id":"c2","width":160}],"breditor/merges":[],"breditor/retracted-merges":[]},"children":[row("r1"),row("r2")]});
    let root = json!({"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"room"},"children":[
        {"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":"p"},"children":[{"kind":"text","text":"Before","formats":[]}]},
        table
    ]});
    json!({"format":"breditor/document","formatVersion":2,"schema":{"name":SCHEMA,"version":1},"schemaFingerprint":p.schema().fingerprint().to_string(),"root":root}).to_string()
}
fn target(row: &str, column: &str) -> CellTarget {
    CellTarget { table: "t".into(), row: row.into(), column: column.into() }
}
fn grid(a: (&str, &str), b: (&str, &str)) -> Selection {
    Selection::Grid { anchor: target(a.0, a.1), focus: target(b.0, b.1) }
}
fn caret(block: &str) -> Selection {
    let point = TextPoint { block: block.into(), offset: 0, affinity: Affinity::After };
    Selection::TextRange { anchor: point.clone(), focus: point }
}
fn table(a: &RichReplica) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(a.document_json())?["root"]["children"][1].clone())
}
fn cell_props(table: &Value, r: usize, k: usize) -> Value {
    table["children"][r]["children"][k]["properties"].clone()
}
fn sync(a: &mut RichReplica, b: &mut RichReplica) -> Result {
    let (x, y) = (a.update_frame()?, b.update_frame()?);
    a.receive_frame(&y)?;
    b.receive_frame(&x)?;
    Ok(())
}
fn cells(a: &mut RichReplica, selection: &Selection, input: &str) -> Result<bool> {
    a.set_selection(Some(selection))?;
    Ok(a.set_table_cell_presentation_json_guarded(&a.observe()?, input)?)
}

#[test]
fn seeded_tokens_replicate_and_commands_follow_native_coverage() -> Result {
    let p = profile(6)?;
    let descriptor: Value = serde_json::from_str(&p.descriptor_json())?;
    assert_eq!(descriptor["tablePresentationVersion"], 1);
    let mut a = p.create(&source(&p, &json!({"breditor/cell-fill":2})), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    assert_eq!(cell_props(&table(&b)?, 0, 0)["breditor/cell-fill"], 2);
    // A grid over column c1 sets both cells in one Undo step.
    assert!(cells(
        &mut a,
        &grid(("r1", "c1"), ("r2", "c1")),
        r#"{"fill":"green","verticalAlign":"middle"}"#
    )?);
    for r in 0..2 {
        assert_eq!(cell_props(&table(&a)?, r, 0)["breditor/cell-fill"], 5);
        assert_eq!(cell_props(&table(&a)?, r, 0)["breditor/cell-vertical-align"], 2);
    }
    // The state read: uniform over the column, then mixed once the grid widens to c2.
    let state: Value = serde_json::from_str(&a.table_presentation_state_json(&a.observe()?)?)?;
    assert_eq!(state["cell"], json!({"verticalAlign":"middle","fill":"green","padding":null}));
    assert_eq!(state["table"]["border"], Value::Null);
    a.set_selection(Some(&grid(("r1", "c1"), ("r1", "c2"))))?;
    let state: Value = serde_json::from_str(&a.table_presentation_state_json(&a.observe()?)?)?;
    assert_eq!(state["cell"]["fill"], "mixed");
    // A caret covers its own cell; a caret outside every table covers nothing.
    assert!(cells(&mut a, &caret("p-r1-c2"), r#"{"padding":"compact"}"#)?);
    assert_eq!(cell_props(&table(&a)?, 0, 1)["breditor/cell-padding"], 1);
    assert!(cells(&mut a, &caret("p"), r#"{"fill":"red"}"#).is_err());
    // The table command, from a caret in a cell.
    a.set_selection(Some(&caret("p-r2-c2")))?;
    assert!(a.set_table_presentation_json_guarded(
        &a.observe()?,
        r#"{"border":"strong","width":"full"}"#
    )?);
    assert_eq!(table(&a)?["properties"]["breditor/table-border"], 4);
    sync(&mut a, &mut b)?;
    assert_eq!(a.document_json(), b.document_json());
    // Undo removes exactly the last group (the table fields).
    assert!(a.undo()?);
    assert!(table(&a)?["properties"].get("breditor/table-border").is_none());
    assert_eq!(cell_props(&table(&a)?, 0, 1)["breditor/cell-padding"], 1);
    Ok(())
}

#[test]
fn concurrent_fields_and_cells_merge() -> Result {
    let p = profile(6)?;
    let mut a = p.create(&source(&p, &json!({})), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    assert!(cells(&mut a, &grid(("r1", "c1"), ("r1", "c1")), r#"{"fill":"blue"}"#)?);
    assert!(cells(&mut b, &grid(("r1", "c1"), ("r1", "c1")), r#"{"verticalAlign":"bottom"}"#)?);
    assert!(cells(&mut b, &grid(("r2", "c2"), ("r2", "c2")), r#"{"fill":"gray"}"#)?);
    sync(&mut a, &mut b)?;
    assert_eq!(a.document_json(), b.document_json());
    let t = table(&a)?;
    assert_eq!(cell_props(&t, 0, 0)["breditor/cell-fill"], 6);
    assert_eq!(cell_props(&t, 0, 0)["breditor/cell-vertical-align"], 3);
    assert_eq!(cell_props(&t, 1, 1)["breditor/cell-fill"], 1);
    // The author's Undo removes only the author's value.
    assert!(b.undo()?);
    assert!(b.undo()?);
    sync(&mut a, &mut b)?;
    let t = table(&a)?;
    assert_eq!(cell_props(&t, 0, 0)["breditor/cell-fill"], 6);
    assert!(cell_props(&t, 0, 0).get("breditor/cell-vertical-align").is_none());
    Ok(())
}

#[test]
fn shared_v5_refuses_and_bad_intent_is_atomic() -> Result {
    let v5 = profile(5)?;
    let mut old = v5.create(&source(&v5, &json!({})), "101".into())?;
    assert!(cells(&mut old, &grid(("r1", "c1"), ("r1", "c1")), r#"{"fill":"blue"}"#).is_err());
    let descriptor: Value = serde_json::from_str(&v5.descriptor_json())?;
    assert!(descriptor.get("tablePresentationVersion").is_none());
    let p = profile(6)?;
    let mut a = p.create(&source(&p, &json!({})), "101".into())?;
    let before = a.document_json().to_owned();
    for bad in [r#"{"fill":"teal"}"#, r#"{"border":"none"}"#, "[]"] {
        assert!(cells(&mut a, &grid(("r1", "c1"), ("r1", "c1")), bad).is_err(), "{bad}");
    }
    assert_eq!(a.document_json(), before);
    Ok(())
}
