//! Rich V6 slice 4: set or clear closed presentation tokens on table cells or on a table.
//!
//! Cell targets come from native coverage: every base cell of the merge-closed grid
//! selection (so splitting a merge keeps the look), or the one cell that holds a caret or
//! text range. The table target is the grid's table, the table holding the caret (its
//! caption included) or a selected table node. Each is one exact guarded table rewrite.

use super::{
    RichAction, RichActionError, RichEdit,
    rewrite_properties::with_properties,
    table_patch::{TablePatch, rebuild, table_node},
};
use crate::{
    document::NodeRef,
    position::NodePath,
    rich_content::{
        CellId, ResolvedRichSelection, RichDocument, RichPresentationPatch, RichSelection,
        RichTablePresentationError, TableId,
    },
    state::EditorContext,
};
use std::collections::BTreeSet;

/// One exact guarded table or cell presentation change.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SetTablePresentation {
    patch: TablePatch,
}

/// The deepest table whose path contains `path` (a caption, cell or the table node itself).
fn enclosing_table(document: &RichDocument, path: &NodePath) -> Option<TableId> {
    document
        .table_ids()
        .filter_map(|id| document.table_path(id).map(|table| (id, table)))
        .filter(|(_, table)| path.iter().take(table.len()).eq(table.iter()))
        .max_by_key(|(_, table)| table.len())
        .map(|(id, _)| id.clone())
}

/// The deepest cell whose path contains `path`.
fn enclosing_cell(document: &RichDocument, path: &NodePath) -> Option<CellId> {
    document
        .cell_entries()
        .filter(|(_, cell)| path.len() > cell.len() && path.iter().take(cell.len()).eq(cell.iter()))
        .max_by_key(|(_, cell)| cell.len())
        .map(|(id, _)| id.clone())
}

impl SetTablePresentation {
    /// The covered cells: a grid's merge-closed base cells, or the one cell holding both
    /// endpoints of a text selection.
    /// # Errors
    /// Nothing covered is [`RichTablePresentationError::Coverage`].
    pub fn covered_cells(
        document: &RichDocument,
        selection: &RichSelection,
    ) -> Result<(TableId, Vec<CellId>), RichActionError> {
        match selection.resolve(document)? {
            ResolvedRichSelection::Grid(grid) => {
                Ok((grid.anchor().table().clone(), grid.cells().to_vec()))
            }
            ResolvedRichSelection::TextRange { anchor, focus } => {
                let cell = enclosing_cell(document, anchor.target_path())
                    .filter(|cell| {
                        enclosing_cell(document, focus.target_path()).as_ref() == Some(cell)
                    })
                    .ok_or(RichActionError::from(RichTablePresentationError::Coverage))?;
                Ok((cell.table().clone(), vec![cell]))
            }
            _ => Err(RichTablePresentationError::Coverage.into()),
        }
    }

    /// The covered table: a grid's table, the table holding a text selection (both
    /// endpoints) or a selected table node.
    /// # Errors
    /// Nothing covered is [`RichTablePresentationError::Coverage`].
    pub fn covered_table(
        document: &RichDocument,
        selection: &RichSelection,
    ) -> Result<TableId, RichActionError> {
        let table = match selection.resolve(document)? {
            ResolvedRichSelection::Grid(grid) => Some(grid.anchor().table().clone()),
            ResolvedRichSelection::TextRange { anchor, focus } => {
                enclosing_table(document, anchor.target_path()).filter(|table| {
                    enclosing_table(document, focus.target_path()).as_ref() == Some(table)
                })
            }
            ResolvedRichSelection::Node { path, .. } => enclosing_table(document, &path),
            ResolvedRichSelection::Document | ResolvedRichSelection::Gap { .. } => None,
        };
        table.ok_or_else(|| RichTablePresentationError::Coverage.into())
    }

    /// Apply a cell `patch` to every listed cell of `table`.
    /// # Errors
    /// A table patch, a missing table, an empty cell list or private AST invariants.
    pub fn capture_cells(
        document: &RichDocument,
        table: &TableId,
        cells: &[CellId],
        patch: &RichPresentationPatch,
    ) -> Result<Self, RichActionError> {
        if patch.changes().iter().any(|(field, _)| !field.is_cell()) {
            return Err(RichTablePresentationError::Target.into());
        }
        if cells.is_empty() {
            return Err(RichTablePresentationError::Coverage.into());
        }
        let view = document.table(table)?.ok_or(RichActionError::MissingTarget)?;
        let selected: BTreeSet<_> = cells.iter().collect();
        let changes = patch.properties();
        let source = table_node(document, table)?;
        let rows = source
            .as_element()
            .ok_or(RichActionError::Rewrite)?
            .children()
            .iter()
            .zip(view.rows())
            .map(|(row, id)| {
                let element = row.as_element().ok_or(RichActionError::Rewrite)?;
                let cells = element
                    .children()
                    .iter()
                    .zip(view.columns())
                    .map(|(cell, column)| {
                        if selected.contains(&CellId::new(
                            table.clone(),
                            id.clone(),
                            column.id().clone(),
                        )) {
                            with_properties(cell, changes.iter().cloned())
                        } else {
                            Ok(cell.clone())
                        }
                    })
                    .collect::<Result<_, RichActionError>>()?;
                Ok(NodeRef::element(
                    element.try_with_children(cells).map_err(|_| RichActionError::Rewrite)?,
                ))
            })
            .collect::<Result<_, RichActionError>>()?;
        Ok(Self { patch: TablePatch::capture(document, table, rebuild(source, None, rows)?)? })
    }

    /// Apply a table `patch` to `table`.
    /// # Errors
    /// A cell patch, a missing table or private AST invariants.
    pub fn capture_table(
        document: &RichDocument,
        table: &TableId,
        patch: &RichPresentationPatch,
    ) -> Result<Self, RichActionError> {
        if patch.changes().iter().any(|(field, _)| field.is_cell()) {
            return Err(RichTablePresentationError::Target.into());
        }
        let source = table_node(document, table)?;
        let replaced = with_properties(source, patch.properties())?;
        Ok(Self { patch: TablePatch::capture(document, table, replaced)? })
    }

    /// Publish the rewrite; an unchanged result is a guarded no-op.
    ///
    /// # Errors
    /// Rejects stale tables or active schema/resource policy failures.
    pub fn apply(
        &self,
        context: &EditorContext,
        document: &RichDocument,
    ) -> Result<Option<RichEdit>, RichActionError> {
        self.patch.edit(
            context,
            document,
            RichAction::SetTablePresentation(Self { patch: self.patch.inverse() }),
        )
    }
}
