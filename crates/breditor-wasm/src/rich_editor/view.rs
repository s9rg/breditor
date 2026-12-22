//! Read-only rich view: authoritative document plus Rust-derived table geometry.

use super::{BreditorRichObservation, error, selection, selection::CellAddress};
use crate::BreditorError;
use breditor_core::{
    codec::{DocumentJsonCodecV2, RichFormatsJsonCodec},
    rich_content::{CellId, ResolvedCell, ResolvedRichSelection, RichTableView, RowId},
};
use serde::{Serialize, Serializer};
use serde_json::Value;

// Match the existing JSON object's key order. Serializing borrowed table
// records avoids allocating a JSON object for each cell and source coordinate.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct View<'a> {
    document_json: Option<String>,
    format: &'static str,
    format_version: u32,
    grid: Option<Grid<'a>>,
    history_capacity: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    history_grouping: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    history_step_count: Option<u32>,
    pending_formats_json: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    read_only: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    read_only_revision: Option<String>,
    redo_depth: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    restricted: Option<Value>,
    revision: String,
    selection: Option<Value>,
    tables: Vec<Table<'a>>,
    undo_depth: u32,
}

#[derive(Serialize)]
struct Grid<'a> {
    cells: CellIds<'a>,
    masters: CellIds<'a>,
}

#[derive(Serialize)]
struct Table<'a> {
    cells: TableCells<'a>,
    columns: Vec<Column<'a>>,
    hidden: bool,
    id: &'a str,
    rows: Vec<&'a str>,
}

impl<'a> From<&'a RichTableView> for Table<'a> {
    fn from(table: &'a RichTableView) -> Self {
        Self {
            cells: TableCells(table.geometry().cells()),
            columns: table
                .columns()
                .iter()
                .map(|column| Column { id: column.id().as_str(), width: column.width() })
                .collect(),
            hidden: table.geometry().is_hidden(),
            id: table.id().as_str(),
            rows: table.rows().iter().map(RowId::as_str).collect(),
        }
    }
}

#[derive(Serialize)]
struct Column<'a> {
    id: &'a str,
    width: u32,
}

struct TableCells<'a>(&'a [ResolvedCell]);

impl Serialize for TableCells<'_> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_seq(self.0.iter().map(|cell| TableCell {
            base: CellAddress::from(cell.base()),
            column_span: cell.column_span(),
            master: CellAddress::from(cell.master()),
            row_span: cell.row_span(),
            sources: CellIds(cell.source_cells()),
        }))
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TableCell<'a> {
    base: CellAddress<'a>,
    column_span: u32,
    master: CellAddress<'a>,
    row_span: u32,
    sources: CellIds<'a>,
}

struct CellIds<'a>(&'a [CellId]);

impl Serialize for CellIds<'_> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_seq(self.0.iter().map(CellAddress::from))
    }
}

pub(super) fn encode(observation: &BreditorRichObservation) -> Result<String, BreditorError> {
    original_family(observation)?;
    encode_scope(observation, false, true)
}
/// The original view without its document, which `documentJson` reads separately.
pub(super) fn encode_metadata(
    observation: &BreditorRichObservation,
) -> Result<String, BreditorError> {
    original_family(observation)?;
    encode_scope(observation, false, false)
}
fn original_family(observation: &BreditorRichObservation) -> Result<(), BreditorError> {
    if matches!(
        observation.inner.state().selection().map(breditor_core::rich_content::RichSelection::kind),
        Some(breditor_core::rich_content::RichSelectionKind::Document)
    ) {
        return Err(error::rejected("breditor_rich.document_view_family_required"));
    }
    Ok(())
}
pub(super) fn encode_document(
    observation: &BreditorRichObservation,
) -> Result<String, BreditorError> {
    encode_scope(observation, true, true)
}
/// The document-family view without its document, which `documentJson` reads separately.
pub(super) fn encode_document_metadata(
    observation: &BreditorRichObservation,
) -> Result<String, BreditorError> {
    encode_scope(observation, true, false)
}
fn encode_scope(
    observation: &BreditorRichObservation,
    document_scope: bool,
    with_document: bool,
) -> Result<String, BreditorError> {
    let state = observation.inner.state();
    let doc = state.document();
    let document = with_document
        .then(|| {
            DocumentJsonCodecV2::new(observation.context.schema().clone())
                .with_limits(observation.context.limits().clone())
                .encode_cached(doc.document(), &mut observation.document_json.borrow_mut())
                .map_err(|_| error::rejected("breditor_rich.document_read"))
        })
        .transpose()?;
    let formats = RichFormatsJsonCodec::new(observation.context.clone())
        .with_max_json_bytes(16 * 1024 * 1024);
    let pending = state
        .pending_formats()
        .map(|value| formats.encode(value))
        .transpose()
        .map_err(|_| error::rejected("breditor_rich.formats_read"))?;
    let resolved = state
        .selection()
        .map(|selection| selection.resolve(doc))
        .transpose()
        .map_err(|_| error::rejected("breditor_rich.view_read"))?;
    let grid = match resolved.as_ref() {
        Some(ResolvedRichSelection::Grid(grid)) => {
            Some(Grid { cells: CellIds(grid.cells()), masters: CellIds(grid.masters()) })
        }
        _ => None,
    };
    let tables = doc
        .table_ids()
        .map(|id| {
            doc.table(id).ok().flatten().ok_or_else(|| error::rejected("breditor_rich.view_read"))
        })
        .collect::<Result<Vec<_>, _>>()?;
    serde_json::to_string(&View {
        document_json: document,
        format: if document_scope { "breditor/rich-document-view" } else { "breditor/rich-view" },
        format_version: 1,
        grid,
        history_capacity: observation.capacity,
        history_grouping: observation.typing_history.then_some("typing-v1"),
        history_step_count: observation.typing_history.then_some(observation.history_steps),
        pending_formats_json: pending,
        read_only: observation.inner.is_read_only().then_some(true),
        read_only_revision: observation
            .inner
            .read_only_revision()
            .map(|revision| revision.get().to_string()),
        redo_depth: observation.redo_depth,
        restricted: super::restricted_editing::view(&observation.inner),
        revision: state.revision().get().to_string(),
        selection: state.selection().map(|value| selection::encode(value.kind())),
        tables: tables.iter().map(Table::from).collect(),
        undo_depth: observation.undo_depth,
    })
    .map_err(|_| error::rejected("breditor_rich.view_read"))
}
