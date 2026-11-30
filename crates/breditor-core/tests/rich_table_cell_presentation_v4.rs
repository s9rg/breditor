//! Table cell presentation under the FROZEN rich language V4 (`advanced-tables`).
//!
//! The evidence behind `docs/RICH_TABLES.md` "Cell alignment and fill": V4 can already
//! carry *horizontal* cell alignment, because every text block inside a cell admits the
//! bounded `breditor/block-align` field and a grid selection patches them all in one
//! history step. A table cell itself admits only `block-id`, `column-id` and `header`,
//! so *vertical* alignment and a cell *fill* have no V4 field. Adding one would make
//! this runtime admit documents that other runtimes with the same frozen V4 fingerprint
//! refuse, so they are V5 work.
#![cfg(feature = "experimental-rich-content")]
#[path = "support/coverage_fixture.rs"]
#[allow(dead_code)]
mod fixture;
#[path = "support/rich_v4_frozen.rs"]
mod frozen;
use breditor_core::{
    codec::DocumentJsonCodecV2,
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    rich_content::{
        BlockId, CellId, ColumnId, RichBlockAlignment as Align, RichBlockLayout as Layout,
        RichBlockLayoutPatch as Patch, RichDocument, RichLayoutChange as Change,
        RichLayoutFieldState as Field, RichLocalOutcome, RichLocalSession, RichSelectionKind,
        RowId, TableId, inspect_block_layout, standard_inline_extension_v1,
    },
    schema::{CompiledSchema, DocumentLimits, SchemaId, SchemaVersion},
    session::HistoryCapacity,
    state::EditorContext,
};
use frozen::{FROZEN, V4_LAYOUT_FINGERPRINT};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn context() -> Result<EditorContext> {
    let id = SchemaId::new(QualifiedName::try_new("example/layout")?, SchemaVersion::try_new(1)?);
    let extensions =
        ExtensionSet::try_new(vec![standard_inline_extension_v1()], ExtensionLimits::default())?;
    let schema = CompiledSchema::try_compile_rich_content_profile_v4(id, &extensions)?;
    Ok(EditorContext::new(schema, DocumentLimits::default()))
}
fn admit(c: &EditorContext, root: &Value) -> Result<RichDocument> {
    let mut input = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/layout","version":1},"schemaFingerprint":c.schema().fingerprint().to_string(),"root":null});
    input["root"] = root.clone();
    Ok(RichDocument::try_admit(
        c.schema(),
        DocumentJsonCodecV2::new(c.schema().clone()).decode(&input.to_string())?,
        c.limits(),
    )?)
}
fn cell(row: &str, column: &str) -> Value {
    let mut node = fixture::element(
        "table-cell",
        &format!("cell-{row}-{column}"),
        vec![fixture::paragraph(&format!("p-{row}-{column}"), &format!("{row}{column}"))],
    );
    node["properties"]["breditor/column-id"] = json!(column);
    node["properties"]["breditor/header"] = json!(false);
    node
}
fn row(id: &str) -> Value {
    let mut node = fixture::element(
        "table-row",
        &format!("row-{id}"),
        vec![cell(id, "c1"), cell(id, "c2"), cell(id, "c3")],
    );
    node["properties"]["breditor/row-id"] = json!(id);
    node
}
/// `p` "Before", table `t` (rows r1, r2 × columns c1–c3), `q` "After".
fn root() -> Value {
    let mut table = fixture::element("table", "table", vec![row("r1"), row("r2")]);
    table["properties"] = json!({"breditor/block-id":"table","breditor/table-id":"t","breditor/columns":[{"id":"c1","width":160},{"id":"c2","width":160},{"id":"c3","width":160}],"breditor/merges":[],"breditor/retracted-merges":[]});
    let mut root = fixture::element(
        "document",
        "unused",
        vec![fixture::paragraph("p", "Before"), table, fixture::paragraph("q", "After")],
    );
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn node_mut<'a>(n: &'a mut Value, id: &str) -> Option<&'a mut Value> {
    if n["properties"]["breditor/block-id"] == id {
        return Some(n);
    }
    n.get_mut("children")?.as_array_mut()?.iter_mut().find_map(|c| node_mut(c, id))
}
fn grid(a: (&str, &str), b: (&str, &str)) -> Result<RichSelectionKind> {
    let c = |(r, k): (&str, &str)| -> Result<CellId> {
        Ok(CellId::new(TableId::try_new("t")?, RowId::try_new(r)?, ColumnId::try_new(k)?))
    };
    Ok(RichSelectionKind::Grid { anchor: c(a)?, focus: c(b)? })
}
fn alignment(c: &EditorContext, d: &RichDocument, block: &str) -> Result<Option<Align>> {
    Ok(Layout::read(c, d, &BlockId::try_new(block)?)?.alignment())
}

#[test]
fn v4_stays_frozen() -> Result {
    assert_eq!(context()?.schema().fingerprint().to_string(), V4_LAYOUT_FINGERPRINT, "{FROZEN}");
    Ok(())
}

#[test]
fn cell_text_blocks_carry_horizontal_alignment_but_cells_admit_no_presentation_field() -> Result {
    let c = context()?;
    admit(&c, &root())?;
    // Horizontal: the bounded block-align codes 1..=6 on a cell's paragraph are V4 data.
    for code in 1..=6 {
        let mut raw = root();
        node_mut(&mut raw, "p-r1-c2").ok_or("paragraph")?["properties"]["breditor/block-align"] =
            json!(code);
        admit(&c, &raw)?;
    }
    // The cell itself has no presentation field: not block layout, not a vertical
    // alignment, not a fill, whatever its encoding.
    for (key, value) in [
        ("block-align", json!(2)),
        ("vertical-align", json!(2)),
        ("cell-vertical-align", json!(1)),
        ("background-color", json!(0x00d9_ead3)),
        ("cell-fill", json!(1)),
        ("cell-background", json!("blue")),
        ("style", json!("background:red")),
    ] {
        let mut raw = root();
        node_mut(&mut raw, "cell-r1-c2").ok_or("cell")?["properties"][format!("breditor/{key}")] =
            value;
        assert!(admit(&c, &raw).is_err(), "V4 must refuse breditor/{key} on a table cell");
    }
    // Nor does a row or the table carry one.
    for target in ["row-r1", "table"] {
        let mut raw = root();
        node_mut(&mut raw, target).ok_or("node")?["properties"]["breditor/vertical-align"] =
            json!(1);
        assert!(admit(&c, &raw).is_err());
    }
    Ok(())
}

#[test]
fn a_multi_cell_grid_selection_aligns_every_selected_cell_in_one_undo_step() -> Result {
    let c = context()?;
    let source = admit(&c, &root())?;
    let original = source.document().clone();
    // Cells r1/c2 .. r2/c3: four cells, two rows by two columns.
    let selection = grid(("r1", "c2"), ("r2", "c3"))?;
    let mut a = RichLocalSession::try_new(
        c.clone(),
        source,
        Some(selection.clone()),
        HistoryCapacity::default(),
    )?;
    let center =
        Patch::try_new(Change::Set(Align::Center), Change::Keep, Change::Keep, Change::Keep)?;
    assert_eq!(
        a.change_selection_layout(&a.snapshot(), &center)?,
        RichLocalOutcome::ContentCommitted
    );
    assert_eq!(a.undo_depth(), 1);
    assert_eq!(a.state().selection().ok_or("selection")?.kind(), &selection);
    let d = a.state().document();
    for block in ["p-r1-c2", "p-r1-c3", "p-r2-c2", "p-r2-c3"] {
        assert_eq!(alignment(&c, d, block)?, Some(Align::Center), "{block}");
    }
    for block in ["p-r1-c1", "p-r2-c1", "p", "q"] {
        assert_eq!(alignment(&c, d, block)?, None, "{block}");
    }
    let read = inspect_block_layout(&c, d, a.state().selection())?;
    assert_eq!((read.blocks, read.alignment), (4, Field::Uniform(Some(Align::Center))));
    // Clearing restores inheritance for every selected cell, again as one step.
    let clear = Patch::try_new(Change::Clear, Change::Keep, Change::Keep, Change::Keep)?;
    a.change_selection_layout(&a.snapshot(), &clear)?;
    assert_eq!(a.undo_depth(), 2);
    assert_eq!(a.state().document().document(), &original);
    a.undo(&a.snapshot())?;
    assert_eq!(alignment(&c, a.state().document(), "p-r2-c3")?, Some(Align::Center));
    a.undo(&a.snapshot())?;
    assert_eq!(a.state().document().document(), &original);
    Ok(())
}
