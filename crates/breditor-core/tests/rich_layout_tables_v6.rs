//! Rich V6 layout and nested tables (`docs/RICH_LANGUAGE_V6.md` slice 5): the closed
//! `table-role` (data or layout; a layout table has no header cells), `SetTableRole` with exact
//! Undo, a table inside a table cell (two deep, never three), V5 refusing both, the state read
//! and the HTML exporter.
#![cfg(feature = "experimental-rich-content")]
#[path = "support/coverage_fixture.rs"]
#[allow(dead_code)]
mod fixture;
use breditor_core::{
    codec::{DocumentJsonCodecV2, decode_rich_table_role_command},
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, CellId, ColumnId, RichDocument, RichExportOptions, RichLocalSession,
        RichSelectionKind, RichSelectionUpdate, RichTableRole, RichTextPoint, RowId, TableId,
        actions::{RichAction, SetTablePresentation, SetTableRole},
        export_rich_html, standard_inline_extension_v1, table_role_state,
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
/// A one-row table `id` whose first cell (`c1`) holds `inner` after its paragraph.
fn small_table(id: &str, inner: Option<Value>) -> Value {
    let mut first = fixture::element(
        "table-cell",
        &format!("cell-{id}-1"),
        vec![fixture::paragraph(&format!("p-{id}-1"), "A")],
    );
    if let Some(inner) = inner
        && let Some(children) = first["children"].as_array_mut()
    {
        children.push(inner);
    }
    first["properties"]["breditor/column-id"] = json!("c1");
    first["properties"]["breditor/header"] = json!(false);
    let mut row = fixture::element("table-row", &format!("row-{id}"), vec![first]);
    row["properties"]["breditor/row-id"] = json!(format!("{id}r"));
    let mut table = fixture::element("table", &format!("block-{id}"), vec![row]);
    table["properties"] = json!({"breditor/block-id":format!("block-{id}"),"breditor/table-id":id,"breditor/columns":[{"id":"c1","width":160}],"breditor/merges":[],"breditor/retracted-merges":[]});
    table
}
fn document_of(children: Vec<Value>) -> Value {
    let mut root = fixture::element("document", "unused", children);
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}

#[test]
fn v6_nests_one_table_inside_a_cell_and_v5_refuses() -> Result {
    let (v5, v6) = (context(5)?, context(6)?);
    let nested = document_of(vec![
        fixture::paragraph("p", "Before"),
        small_table("outer", Some(small_table("inner", None))),
        fixture::paragraph("q", "After"),
    ]);
    let document = admit(&v6, &nested)?;
    assert!(document.table(&TableId::try_new("inner")?)?.is_some());
    assert!(admit(&v5, &nested).is_err(), "V5 keeps tables out of cells");
    // Three deep is refused.
    let deep =
        document_of(vec![small_table("a", Some(small_table("b", Some(small_table("c", None)))))]);
    let error = admit(&v6, &deep).err().ok_or("three deep refused")?;
    assert!(format!("{error:?}").contains("NestedTable"), "{error:?}");
    // A table inside a quote inside a cell is still one level of nesting.
    let quote = fixture::element(
        "blockquote",
        "quote",
        vec![fixture::paragraph("qp", "Q"), small_table("inner", None)],
    );
    admit(&v6, &document_of(vec![small_table("outer", Some(quote))]))?;
    Ok(())
}

#[test]
fn table_role_is_closed_and_layout_tables_have_no_headers() -> Result {
    let (v5, v6) = (context(5)?, context(6)?);
    let with_role = |code: Value, header: bool| {
        let mut raw = root();
        raw["children"][1]["properties"]["breditor/table-role"] = code;
        raw["children"][1]["children"][0]["children"][0]["properties"]["breditor/header"] =
            json!(header);
        raw
    };
    admit(&v6, &with_role(json!(1), true))?;
    admit(&v6, &with_role(json!(2), false))?;
    assert!(admit(&v6, &with_role(json!(2), true)).is_err(), "layout with a header cell");
    for bad in [json!(0), json!(3), json!("layout")] {
        assert!(admit(&v6, &with_role(bad.clone(), false)).is_err(), "{bad}");
    }
    assert!(admit(&v5, &with_role(json!(2), false)).is_err(), "V5 refuses the role");
    assert_eq!(decode_rich_table_role_command(&v6, r#"{"role":"layout"}"#)?, RichTableRole::Layout);
    for bad in [r#"{"role":"grid"}"#, r#"{"role":2}"#, "{}", r#"{"role":"data","x":1}"#, "[]"] {
        assert!(decode_rich_table_role_command(&v6, bad).is_err(), "{bad}");
    }
    assert!(decode_rich_table_role_command(&v5, r#"{"role":"data"}"#).is_err());
    Ok(())
}

fn set_role(a: &mut RichLocalSession, role: RichTableRole) -> Result {
    let document = a.state().document();
    let table = SetTablePresentation::covered_table(document, a.state().selection().ok_or("s")?)?;
    let action = SetTableRole::capture(document, &table, role)?;
    a.dispatch(&a.snapshot(), &[RichAction::SetTableRole(action)], RichSelectionUpdate::Map)?;
    Ok(())
}

#[test]
fn layout_role_clears_headers_in_one_undo_step() -> Result {
    let c = context(6)?;
    let mut raw = root();
    raw["children"][1]["children"][0]["children"][0]["properties"]["breditor/header"] = json!(true);
    let mut a = RichLocalSession::try_new(
        c.clone(),
        admit(&c, &raw)?,
        Some(caret("p-r2-c2")?),
        HistoryCapacity::default(),
    )?;
    let before = encode(&c, a.state().document())?;
    assert_eq!(
        table_role_state(a.state().document(), a.state().selection().ok_or("s")?),
        Some(RichTableRole::Data)
    );
    set_role(&mut a, RichTableRole::Layout)?;
    let table = encode(&c, a.state().document())?["children"][1].clone();
    assert_eq!(table["properties"]["breditor/table-role"], json!(2));
    assert_eq!(table["children"][0]["children"][0]["properties"]["breditor/header"], json!(false));
    assert_eq!(
        table_role_state(a.state().document(), a.state().selection().ok_or("s")?),
        Some(RichTableRole::Layout)
    );
    let html = export_rich_html(
        &input(&c, &encode(&c, a.state().document())?),
        RichExportOptions::default(),
    )?
    .value;
    assert!(html.contains("<table role=\"presentation\">"), "{html}");
    assert!(!html.contains("<th"), "{html}");
    // Data clears the stored role.
    set_role(&mut a, RichTableRole::Data)?;
    assert!(
        encode(&c, a.state().document())?["children"][1]["properties"]
            .get("breditor/table-role")
            .is_none()
    );
    a.undo(&a.snapshot())?;
    a.undo(&a.snapshot())?;
    assert_eq!(encode(&c, a.state().document())?, before);
    // Outside a table, nothing is covered.
    let outside = RichLocalSession::try_new(
        c.clone(),
        admit(&c, &root())?,
        Some(caret("p")?),
        HistoryCapacity::default(),
    )?;
    assert_eq!(
        table_role_state(outside.state().document(), outside.state().selection().ok_or("s")?),
        None
    );
    Ok(())
}

#[test]
fn nested_table_exports_inside_its_cell_and_owns_the_caret() -> Result {
    let c = context(6)?;
    let raw = document_of(vec![small_table("outer", Some(small_table("inner", None)))]);
    let html = export_rich_html(&input(&c, &raw), RichExportOptions::default())?.value;
    assert!(
        html.contains("A</p><table><colgroup><col width=\"160\"></colgroup><tbody><tr><td><p style=\"white-space:pre-wrap\">A</p></td></tr></tbody></table></td>"),
        "{html}"
    );
    // A caret in the inner table covers the inner table, not the outer one.
    let a = RichLocalSession::try_new(
        c.clone(),
        admit(&c, &raw)?,
        Some(caret("p-inner-1")?),
        HistoryCapacity::default(),
    )?;
    let covered = SetTablePresentation::covered_table(
        a.state().document(),
        a.state().selection().ok_or("s")?,
    )?;
    assert_eq!(covered, TableId::try_new("inner")?);
    let (table, cells) = SetTablePresentation::covered_cells(
        a.state().document(),
        a.state().selection().ok_or("s")?,
    )?;
    assert_eq!(table, TableId::try_new("inner")?);
    assert_eq!(
        cells,
        vec![CellId::new(
            TableId::try_new("inner")?,
            RowId::try_new("innerr")?,
            ColumnId::try_new("c1")?
        )]
    );
    let _ = BlockId::try_new("p")?;
    Ok(())
}
