//! Shared V4 horizontal cell alignment (`advanced-tables`, `docs/RICH_TABLES.md` "Cell
//! alignment and fill"): a multi-cell grid selection aligns the text blocks of every
//! selected cell, including a merged cell's source bodies, as one causal step that peers
//! converge on and selective Undo removes exactly. V4 cells have no vertical alignment or
//! fill field, so there is nothing else to share.
#[path = "../../breditor-core/tests/support/coverage_fixture.rs"]
mod fixture;
use breditor_collaboration::rich_replica::{
    RichReplica, SharedRichProfile,
    selection::{CellTarget, Selection},
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn profile() -> Result<SharedRichProfile> {
    let config = json!({"format":"breditor/shared-rich-profile","formatVersion":4,"schema":{"name":"example/shared-cells","version":1},"extensions":[]});
    Ok(SharedRichProfile::from_standard_configuration_json_v4(&config.to_string())?)
}
fn setup() -> Result<(RichReplica, RichReplica)> {
    let p = profile()?;
    let source = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/shared-cells","version":1},"schemaFingerprint":p.schema().fingerprint().to_string(),"root":fixture::root()});
    let a = p.create(&source.to_string(), "101".into())?;
    let b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    Ok((a, b))
}
fn sync(a: &mut RichReplica, b: &mut RichReplica) -> Result {
    let (x, y) = (a.update_frame()?, b.update_frame()?);
    a.receive_frame(&y)?;
    b.receive_frame(&x)?;
    assert_eq!(a.document_json(), b.document_json());
    Ok(())
}
fn cell(row: &str, column: &str) -> CellTarget {
    CellTarget { table: "t".into(), row: row.into(), column: column.into() }
}
fn find<'a>(node: &'a Value, id: &str) -> Option<&'a Value> {
    if node["properties"]["breditor/block-id"] == id {
        return Some(node);
    }
    node.get("children")?.as_array()?.iter().find_map(|n| find(n, id))
}
fn align(a: &RichReplica, block: &str) -> Result<Value> {
    let ast: Value = serde_json::from_str(a.document_json())?;
    Ok(find(&ast["root"], block).ok_or("block")?["properties"]["breditor/block-align"].clone())
}

#[test]
fn a_multi_cell_grid_aligns_every_selected_cell_as_one_shared_step() -> Result {
    let (mut a, mut b) = setup()?;
    let original = a.document_json().to_owned();
    // r1/c0 .. r2/c1 covers the merged r0–r1 × c0–c1 cell (all four source bodies) and
    // r2's c0 and c1 (whose image caption is a text block too): seven text blocks.
    a.set_selection(Some(&Selection::Grid { anchor: cell("r1", "c0"), focus: cell("r2", "c1") }))?;
    let state: Value = serde_json::from_str(&a.block_layout_state_json_guarded(&a.observe()?)?)?;
    assert_eq!(state["blocks"], "7");
    assert!(a.change_selection_layout_json_guarded(&a.observe()?, r#"{"alignment":"right"}"#)?);
    assert_eq!(a.undo_count(), 1);
    sync(&mut a, &mut b)?;
    let selected = ["p-0-0", "p-0-1", "p-1-0", "p-1-1", "p-2-0", "p-2-1", "caption"];
    for block in selected {
        assert_eq!(align(&b, block)?, json!(6), "{block}");
    }
    for block in ["p-0-2", "p-1-3", "p-2-2", "p-2-3"] {
        assert_eq!(align(&b, block)?, Value::Null, "{block}");
    }
    // A peer aligns another cell; the author's Undo removes only the author's alignment.
    b.set_selection(Some(&Selection::Grid { anchor: cell("r2", "c3"), focus: cell("r2", "c3") }))?;
    assert!(b.change_selection_layout_json_guarded(&b.observe()?, r#"{"alignment":"center"}"#)?);
    sync(&mut a, &mut b)?;
    assert!(a.undo()?);
    sync(&mut a, &mut b)?;
    for block in selected {
        assert_eq!(align(&a, block)?, Value::Null, "{block}");
    }
    assert_eq!(align(&a, "p-2-3")?, json!(2));
    assert!(b.undo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(a.document_json(), original);
    Ok(())
}
