//! Cell presentation at the observed birth of a table axis.
use super::{Command, actions::Lowering, creation, planning};
use crate::Error;
use breditor_core::{
    document::{ElementNode, NodeRef},
    rich_content::{BlockId, RichDocument, RichPresentationField},
};
use loro::LoroDoc;
use serde_json::{Map, Value, json};

pub(super) fn has_inheritance(document: &RichDocument, command: &Command) -> bool {
    cells(document, command).is_ok_and(|cells| !cells.is_empty())
}

pub(super) fn prepare(
    doc: &LoroDoc,
    document: &RichDocument,
    command: &Command,
    lowering: Lowering,
) -> Result<(), Error> {
    if lowering.inherits_axis_presentation() {
        for (row_block, cell) in cells(document, command)? {
            creation::define_derived_cell(doc, &cell, row_block)?;
        }
    }
    Ok(())
}

fn cells<'a>(
    document: &'a RichDocument,
    command: &'a Command,
) -> Result<Vec<(&'a str, Value)>, Error> {
    let block = match command {
        Command::InsertRow(value) => &value.block,
        Command::InsertColumn(value) => &value.block,
        _ => return Ok(Vec::new()),
    };
    let block =
        BlockId::try_new(block.as_str()).map_err(|_| Error::Contract("shared table block"))?;
    let table = document
        .block_path(&block)
        .and_then(|path| document.document().node_at(path).ok())
        .and_then(NodeRef::as_element)
        .filter(|node| node.kind().as_str() == "breditor/table")
        .ok_or(Error::Contract("visible shared table"))?;
    let table_id = identity(table, "breditor/table-id")?;
    let rows: Vec<_> = table
        .children()
        .iter()
        .filter_map(NodeRef::as_element)
        .filter(|node| node.kind().as_str() == "breditor/table-row")
        .collect();

    let mut inherited = Vec::new();
    match command {
        Command::InsertRow(value) => {
            let row_index = neighbour(&rows, "breditor/block-id", value.before.as_deref())?;
            if let Some(row) = rows.get(row_index) {
                for cell in row.children().iter().filter_map(NodeRef::as_element) {
                    let column = identity(cell, "breditor/column-id")?;
                    if let Some(cell) = formatted_cell(cell, table_id, &value.row, column)? {
                        inherited.push((value.row_block.as_str(), cell));
                    }
                }
            }
        }
        Command::InsertColumn(value) => {
            // The canonical first row has a base cell at each visible column, even in merges.
            if let Some(first) = rows.first() {
                let first_cells: Vec<_> =
                    first.children().iter().filter_map(NodeRef::as_element).collect();
                let index = neighbour(&first_cells, "breditor/column-id", value.before.as_deref())?;
                for row in rows {
                    if let Some(cell) = row.children().get(index).and_then(NodeRef::as_element)
                        && let Some(cell) = formatted_cell(
                            cell,
                            table_id,
                            identity(row, "breditor/row-id")?,
                            &value.column,
                        )?
                    {
                        inherited.push((identity(row, "breditor/block-id")?, cell));
                    }
                }
            }
        }
        _ => unreachable!("checked table axis command"),
    }
    Ok(inherited)
}

fn neighbour(nodes: &[&ElementNode], key: &str, before: Option<&str>) -> Result<usize, Error> {
    let index = match before {
        Some(id) => nodes
            .iter()
            .position(|node| identity(node, key).ok() == Some(id))
            .ok_or(Error::Contract("visible shared table axis anchor"))?,
        None => nodes.len(),
    };
    Ok(index.saturating_sub(1))
}

fn identity<'a>(node: &'a ElementNode, key: &str) -> Result<&'a str, Error> {
    node.properties()
        .iter()
        .find(|(name, _)| name.as_str() == key)
        .and_then(|(_, value)| value.as_string())
        .ok_or(Error::Contract("shared table axis identity"))
}

fn formatted_cell(
    source: &ElementNode,
    table: &str,
    row: &str,
    column: &str,
) -> Result<Option<Value>, Error> {
    let fields: Map<_, _> = RichPresentationField::CELL
        .iter()
        .filter_map(|field| {
            field.read(source).map(|code| (format!("breditor/{}", field.local_name()), json!(code)))
        })
        .collect();
    if fields.is_empty() {
        return Ok(None);
    }
    let mut cell = planning::empty_cell(&json!(table), &json!(row), &json!(column))?;
    cell["properties"]
        .as_object_mut()
        .ok_or(Error::Contract("shared derived cell properties"))?
        .extend(fields);
    Ok(Some(cell))
}
