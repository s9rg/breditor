//! Rich V6 table and cell presentation (`docs/RICH_LANGUAGE_V6.md` slice 4): closed tokens on
//! cells (`cell-vertical-align`, `cell-fill`, `cell-padding`) and tables (`caption-side`,
//! `table-border`, `table-background`, `table-width`), commands over native coverage with
//! exact Undo, merged regions writing every base cell, inserted rows and columns copying their
//! neighbour, the state read and the HTML exporter.
#![cfg(feature = "experimental-rich-content")]
#[path = "support/coverage_fixture.rs"]
#[allow(dead_code)]
mod fixture;
use breditor_core::{
    codec::{DocumentJsonCodecV2, decode_rich_table_presentation_command},
    document::TextFragment,
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, CausalStamp, CellId, ChangeId, ColumnId, MergeId, ReplicaId, RichBlockDraft,
        RichDocument, RichExportOptions, RichLocalSession, RichPresentationField,
        RichPresentationPatch, RichPresentationValue, RichSelection, RichSelectionKind,
        RichSelectionUpdate, RichTablePresentationError, RichTextPoint, RowId, TableCellDraft,
        TableColumnDraft, TableId, TableRowDraft,
        actions::{
            InsertTableColumn, InsertTableRow, MergeTableCells, RichAction, RichActionError,
            SetTablePresentation,
        },
        export_rich_html, standard_inline_extension_v1, table_presentation_state,
    },
    schema::{CompiledSchema, DocumentLimits, SchemaId, SchemaVersion},
    session::HistoryCapacity,
    state::EditorContext,
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn context(revision: u32) -> Result<EditorContext> {
    let id = SchemaId::new(QualifiedName::try_new("example/layout")?, SchemaVersion::try_new(1)?);
    let extensions =
        ExtensionSet::try_new(vec![standard_inline_extension_v1()], ExtensionLimits::default())?;
    let schema = match revision {
        5 => CompiledSchema::try_compile_rich_content_profile_v5(id, &extensions)?,
        6 => CompiledSchema::try_compile_rich_content_profile_v6(id, &extensions)?,
        _ => return Err("revision".into()),
    };
    Ok(EditorContext::new(schema, DocumentLimits::default()))
}
fn input(c: &EditorContext, root: &Value) -> String {
    let mut input = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/layout","version":1},"schemaFingerprint":c.schema().fingerprint().to_string(),"root":null});
    input["root"] = root.clone();
    input.to_string()
}
fn admit(c: &EditorContext, root: &Value) -> Result<RichDocument> {
    Ok(RichDocument::try_admit(
        c.schema(),
        DocumentJsonCodecV2::new(c.schema().clone()).decode(&input(c, root))?,
        c.limits(),
    )?)
}
fn encode(c: &EditorContext, d: &RichDocument) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(
        &DocumentJsonCodecV2::new(c.schema().clone()).encode(d.document())?,
    )?["root"]
        .clone())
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
    let mut node =
        fixture::element("table-row", &format!("row-{id}"), vec![cell(id, "c1"), cell(id, "c2")]);
    node["properties"]["breditor/row-id"] = json!(id);
    node
}
/// `p` "Before", table `t` (rows r1, r2 × columns c1, c2, caption `cap`), `q` "After".
fn root() -> Value {
    let mut table = fixture::element(
        "table",
        "table",
        vec![row("r1"), row("r2"), fixture::paragraph("cap", "Cap")],
    );
    table["properties"] = json!({"breditor/block-id":"table","breditor/table-id":"t","breditor/columns":[{"id":"c1","width":160},{"id":"c2","width":160}],"breditor/merges":[],"breditor/retracted-merges":[]});
    let mut root = fixture::element(
        "document",
        "unused",
        vec![fixture::paragraph("p", "Before"), table, fixture::paragraph("q", "After")],
    );
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn point(block: &str, offset: u64) -> Result<RichTextPoint> {
    Ok(RichTextPoint::new(BlockId::try_new(block)?, TextOffset::try_new(offset)?, Affinity::After))
}
fn caret(block: &str) -> Result<RichSelectionKind> {
    Ok(RichSelectionKind::TextRange { anchor: point(block, 0)?, focus: point(block, 1)? })
}
fn tid() -> Result<TableId> {
    Ok(TableId::try_new("t")?)
}
fn cid(r: &str, k: &str) -> Result<CellId> {
    Ok(CellId::new(tid()?, RowId::try_new(r)?, ColumnId::try_new(k)?))
}
fn grid(a: (&str, &str), b: (&str, &str)) -> Result<RichSelectionKind> {
    Ok(RichSelectionKind::Grid { anchor: cid(a.0, a.1)?, focus: cid(b.0, b.1)? })
}
fn owner(c: &EditorContext, raw: &Value, selection: RichSelectionKind) -> Result<RichLocalSession> {
    Ok(RichLocalSession::try_new(
        c.clone(),
        admit(c, raw)?,
        Some(selection),
        HistoryCapacity::default(),
    )?)
}
fn run(a: &mut RichLocalSession, action: RichAction) -> Result {
    a.dispatch(&a.snapshot(), &[action], RichSelectionUpdate::Map)?;
    Ok(())
}
/// Capture (without applying) the cell command under `a`'s selection.
fn cells(c: &EditorContext, a: &RichLocalSession, json: &str) -> Result {
    let patch = decode_rich_table_presentation_command(c, true, json)?;
    let document = a.state().document();
    let selection = a.state().selection().ok_or("selection")?;
    let (table, covered) = SetTablePresentation::covered_cells(document, selection)?;
    SetTablePresentation::capture_cells(document, &table, &covered, &patch)?;
    Ok(())
}
fn apply_cells(c: &EditorContext, a: &mut RichLocalSession, json: &str) -> Result {
    let patch = decode_rich_table_presentation_command(c, true, json)?;
    let document = a.state().document();
    let selection = a.state().selection().ok_or("selection")?;
    let (table, covered) = SetTablePresentation::covered_cells(document, selection)?;
    let action = SetTablePresentation::capture_cells(document, &table, &covered, &patch)?;
    run(a, RichAction::SetTablePresentation(action))
}
fn apply_table(c: &EditorContext, a: &mut RichLocalSession, json: &str) -> Result {
    let patch = decode_rich_table_presentation_command(c, false, json)?;
    let document = a.state().document();
    let table = SetTablePresentation::covered_table(document, a.state().selection().ok_or("s")?)?;
    let action = SetTablePresentation::capture_table(document, &table, &patch)?;
    run(a, RichAction::SetTablePresentation(action))
}
fn table_of(c: &EditorContext, a: &RichLocalSession) -> Result<Value> {
    Ok(encode(c, a.state().document())?["children"][1].clone())
}
fn cell_of(table: &Value, r: usize, k: usize) -> Value {
    table["children"][r]["children"][k]["properties"].clone()
}

#[test]
fn v6_admits_every_token_and_v5_refuses_the_fields() -> Result {
    let (v5, v6) = (context(5)?, context(6)?);
    admit(&v5, &root())?;
    let cases: [(&str, bool, i64); 7] = [
        ("cell-vertical-align", true, 3),
        ("cell-fill", true, 8),
        ("cell-padding", true, 3),
        ("caption-side", false, 2),
        ("table-border", false, 4),
        ("table-background", false, 8),
        ("table-width", false, 2),
    ];
    for (local, on_cell, max) in cases {
        let place = |code: Value| {
            let mut raw = root();
            let node = if on_cell {
                &mut raw["children"][1]["children"][0]["children"][0]
            } else {
                &mut raw["children"][1]
            };
            node["properties"][format!("breditor/{local}")] = code;
            raw
        };
        for code in 1..=max {
            admit(&v6, &place(json!(code)))?;
            assert!(admit(&v5, &place(json!(code))).is_err(), "V5 refuses {local}");
        }
        for bad in [json!(0), json!(max + 1), json!("middle")] {
            assert!(admit(&v6, &place(bad.clone())).is_err(), "{local} {bad}");
        }
        // The field belongs to one kind only.
        let mut raw = root();
        let other = if on_cell {
            &mut raw["children"][1]
        } else {
            &mut raw["children"][1]["children"][0]["children"][0]
        };
        other["properties"][format!("breditor/{local}")] = json!(1);
        assert!(admit(&v6, &raw).is_err(), "{local} on the wrong kind");
    }
    Ok(())
}

#[test]
fn decoder_is_strict_and_refuses_v5() -> Result {
    let (v5, v6) = (context(5)?, context(6)?);
    let patch = decode_rich_table_presentation_command(
        &v6,
        true,
        r#"{"fill":"green","verticalAlign":null}"#,
    )?;
    assert_eq!(
        patch.changes(),
        [
            (RichPresentationField::CellVerticalAlign, None),
            (RichPresentationField::CellFill, Some(5))
        ]
    );
    assert!(decode_rich_table_presentation_command(&v6, true, "{}")?.is_empty());
    for bad in
        [r#"{"fill":"teal"}"#, r#"{"border":"none"}"#, r#"{"fill":3}"#, "[]", r#"{"x":null}"#]
    {
        assert!(decode_rich_table_presentation_command(&v6, true, bad).is_err(), "{bad}");
    }
    assert!(decode_rich_table_presentation_command(&v6, false, r#"{"fill":"red"}"#).is_err());
    decode_rich_table_presentation_command(&v6, false, r#"{"captionSide":"top","width":"full"}"#)?;
    assert!(decode_rich_table_presentation_command(&v5, true, r#"{"fill":"red"}"#).is_err());
    assert_eq!(
        RichPresentationPatch::try_new(true, [(RichPresentationField::TableWidth, None)]),
        Err(RichTablePresentationError::Target)
    );
    Ok(())
}

#[test]
fn cell_command_writes_covered_cells_in_one_undo_step() -> Result {
    let c = context(6)?;
    let mut a = owner(&c, &root(), grid(("r1", "c1"), ("r2", "c1"))?)?;
    let before = encode(&c, a.state().document())?;
    apply_cells(&c, &mut a, r#"{"verticalAlign":"middle","fill":"green","padding":"relaxed"}"#)?;
    let table = table_of(&c, &a)?;
    for r in 0..2 {
        assert_eq!(cell_of(&table, r, 0)["breditor/cell-vertical-align"], json!(2));
        assert_eq!(cell_of(&table, r, 0)["breditor/cell-fill"], json!(5));
        assert_eq!(cell_of(&table, r, 0)["breditor/cell-padding"], json!(3));
        assert!(cell_of(&table, r, 1).get("breditor/cell-fill").is_none());
    }
    // Keep vs clear: an absent key keeps, null clears.
    apply_cells(&c, &mut a, r#"{"fill":null}"#)?;
    let table = table_of(&c, &a)?;
    assert!(cell_of(&table, 0, 0).get("breditor/cell-fill").is_none());
    assert_eq!(cell_of(&table, 0, 0)["breditor/cell-vertical-align"], json!(2));
    a.undo(&a.snapshot())?;
    a.undo(&a.snapshot())?;
    assert_eq!(encode(&c, a.state().document())?, before);
    // A caret covers its own cell.
    let mut b = owner(&c, &root(), caret("p-r2-c2")?)?;
    apply_cells(&c, &mut b, r#"{"fill":"red"}"#)?;
    let table = table_of(&c, &b)?;
    assert_eq!(cell_of(&table, 1, 1)["breditor/cell-fill"], json!(8));
    assert!(cell_of(&table, 0, 0).get("breditor/cell-fill").is_none());
    // Outside a table (or across cells by text) nothing is covered.
    let outside = owner(&c, &root(), caret("p")?)?;
    let error = cells(&c, &outside, r#"{"fill":"red"}"#).err().ok_or("refused")?;
    assert!(error.to_string().contains("no table or cell"), "{error}");
    Ok(())
}

#[test]
fn table_command_covers_grid_caret_and_caption() -> Result {
    let c = context(6)?;
    let mut a = owner(&c, &root(), caret("cap")?)?;
    apply_table(
        &c,
        &mut a,
        r#"{"captionSide":"top","border":"strong","background":"blue","width":"full"}"#,
    )?;
    let table = table_of(&c, &a)?;
    assert_eq!(table["properties"]["breditor/caption-side"], json!(1));
    assert_eq!(table["properties"]["breditor/table-border"], json!(4));
    assert_eq!(table["properties"]["breditor/table-background"], json!(6));
    assert_eq!(table["properties"]["breditor/table-width"], json!(2));
    let mut b = owner(&c, &root(), caret("p-r1-c2")?)?;
    apply_table(&c, &mut b, r#"{"width":"full"}"#)?;
    assert_eq!(table_of(&c, &b)?["properties"]["breditor/table-width"], json!(2));
    let outside = owner(&c, &root(), caret("q")?)?;
    let selection = outside.state().selection().ok_or("s")?;
    assert!(matches!(
        SetTablePresentation::covered_table(outside.state().document(), selection),
        Err(RichActionError::TablePresentation(RichTablePresentationError::Coverage))
    ));
    Ok(())
}

#[test]
fn merged_region_writes_every_base_cell() -> Result {
    let c = context(6)?;
    let mut a = owner(&c, &root(), grid(("r1", "c1"), ("r1", "c2"))?)?;
    let selection =
        RichSelection::try_new(a.state().document(), grid(("r1", "c1"), ("r1", "c2"))?)?;
    let stamp = CausalStamp::new(1, ChangeId::new(ReplicaId::try_new(1)?, 1));
    let merge =
        MergeTableCells::capture(a.state().document(), &selection, MergeId::try_new("m1")?, stamp)?;
    run(&mut a, RichAction::MergeTableCells(merge))?;
    // A grid touching only the merge's top-left cell is closed over the whole region.
    a.set_selection(&a.snapshot(), Some(grid(("r1", "c1"), ("r1", "c1"))?))?;
    apply_cells(&c, &mut a, r#"{"fill":"yellow"}"#)?;
    let table = table_of(&c, &a)?;
    assert_eq!(cell_of(&table, 0, 0)["breditor/cell-fill"], json!(4));
    assert_eq!(cell_of(&table, 0, 1)["breditor/cell-fill"], json!(4));
    assert!(cell_of(&table, 1, 0).get("breditor/cell-fill").is_none());
    Ok(())
}

fn empty_cell(row: &str, column: &str) -> Result<TableCellDraft> {
    Ok(TableCellDraft::try_new(
        &BlockId::try_new(format!("new-cell-{row}-{column}"))?,
        ColumnId::try_new(column)?,
        false,
        vec![RichBlockDraft::paragraph(
            &BlockId::try_new(format!("new-p-{row}-{column}"))?,
            &TextFragment::empty(),
        )?],
    )?)
}

#[test]
fn inserted_rows_and_columns_copy_their_neighbour() -> Result {
    let c = context(6)?;
    let mut a = owner(&c, &root(), grid(("r2", "c1"), ("r2", "c2"))?)?;
    apply_cells(&c, &mut a, r#"{"fill":"purple","verticalAlign":"bottom"}"#)?;
    // Append after r2: copies r2.
    let draft = TableRowDraft::try_new(
        &BlockId::try_new("row-r3")?,
        RowId::try_new("r3")?,
        vec![empty_cell("r3", "c1")?, empty_cell("r3", "c2")?],
    )?;
    let action = InsertTableRow::capture(a.state().document(), &tid()?, None, draft)?;
    run(&mut a, RichAction::InsertTableRow(action))?;
    // Insert before r1 (first): copies r1, which stores nothing.
    let draft = TableRowDraft::try_new(
        &BlockId::try_new("row-r0")?,
        RowId::try_new("r0")?,
        vec![empty_cell("r0", "c1")?, empty_cell("r0", "c2")?],
    )?;
    let first = RowId::try_new("r1")?;
    let action = InsertTableRow::capture(a.state().document(), &tid()?, Some(&first), draft)?;
    run(&mut a, RichAction::InsertTableRow(action))?;
    let table = table_of(&c, &a)?;
    assert!(cell_of(&table, 0, 0).get("breditor/cell-fill").is_none());
    assert_eq!(cell_of(&table, 3, 0)["breditor/cell-fill"], json!(7));
    assert_eq!(cell_of(&table, 3, 1)["breditor/cell-vertical-align"], json!(3));
    // A column appended after c2 copies c2 row by row.
    let column = TableColumnDraft::try_new(ColumnId::try_new("c3")?, 120)?;
    let rows = ["r0", "r1", "r2", "r3"]
        .iter()
        .map(|r| Ok((RowId::try_new(*r)?, empty_cell(r, "c3")?)))
        .collect::<Result<Vec<_>>>()?;
    let action = InsertTableColumn::capture(a.state().document(), &tid()?, None, &column, rows)?;
    run(&mut a, RichAction::InsertTableColumn(action))?;
    let table = table_of(&c, &a)?;
    assert_eq!(cell_of(&table, 2, 2)["breditor/cell-fill"], json!(7));
    assert!(cell_of(&table, 1, 2).get("breditor/cell-fill").is_none());
    Ok(())
}

#[test]
fn state_reports_uniform_and_mixed_values() -> Result {
    let c = context(6)?;
    let mut a = owner(&c, &root(), grid(("r1", "c1"), ("r1", "c1"))?)?;
    apply_cells(&c, &mut a, r#"{"fill":"orange"}"#)?;
    a.set_selection(&a.snapshot(), Some(grid(("r1", "c1"), ("r1", "c2"))?))?;
    let state = table_presentation_state(a.state().document(), a.state().selection().ok_or("s")?);
    let cell = state.cell.ok_or("cell")?;
    assert_eq!(
        cell[0],
        (RichPresentationField::CellVerticalAlign, RichPresentationValue::Uniform(None))
    );
    assert_eq!(cell[1], (RichPresentationField::CellFill, RichPresentationValue::Mixed));
    assert_eq!(state.table.ok_or("table")?.len(), 4);
    a.set_selection(&a.snapshot(), Some(caret("p")?))?;
    let state = table_presentation_state(a.state().document(), a.state().selection().ok_or("s")?);
    assert!(state.cell.is_none() && state.table.is_none());
    Ok(())
}

#[test]
fn html_export_writes_non_default_tokens_only() -> Result {
    let c = context(6)?;
    let mut raw = root();
    raw["children"][1]["properties"]["breditor/caption-side"] = json!(1);
    raw["children"][1]["properties"]["breditor/table-border"] = json!(2);
    raw["children"][1]["properties"]["breditor/table-width"] = json!(2);
    let cell = &mut raw["children"][1]["children"][0]["children"][0]["properties"];
    cell["breditor/cell-vertical-align"] = json!(2);
    cell["breditor/cell-fill"] = json!(5);
    cell["breditor/cell-padding"] = json!(1);
    // Default tokens export nothing.
    let other = &mut raw["children"][1]["children"][0]["children"][1]["properties"];
    other["breditor/cell-vertical-align"] = json!(1);
    other["breditor/cell-padding"] = json!(2);
    let html = export_rich_html(&input(&c, &raw), RichExportOptions::default())?.value;
    assert!(html.contains(r#"<table style="border:1px solid #c8ccd0;width:100%"><caption style="caption-side:top">"#), "{html}");
    assert!(
        html.contains(
            r#"<td style="vertical-align:middle;background-color:#dcf0dc;padding:2px 4px">"#
        ),
        "{html}"
    );
    assert!(html.contains(r#"<td><p style="white-space:pre-wrap">r1c2</p></td>"#), "{html}");
    Ok(())
}
