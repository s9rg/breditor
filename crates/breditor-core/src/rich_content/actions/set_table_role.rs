//! Rich V6 slice 5: mark a table as a data or a layout table (one guarded table rewrite).
//!
//! Data clears the stored role (data is the default). Layout stores code 2 and, in the same
//! rewrite, turns every header cell into a data cell, because a layout table has no header cells.

use super::{
    RichAction, RichActionError, RichEdit,
    rewrite_properties::with_properties,
    table_patch::{TablePatch, table_node},
};
use crate::{
    document::{NodeRef, PropertyInteger, PropertyValue},
    rich_content::{RichDocument, RichTableRole, TableId},
    state::EditorContext,
};

/// One exact guarded table role change.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SetTableRole {
    patch: TablePatch,
}

impl SetTableRole {
    /// Set `role` on `table`.
    /// # Errors
    /// A missing table or private AST invariants.
    pub fn capture(
        document: &RichDocument,
        table: &TableId,
        role: RichTableRole,
    ) -> Result<Self, RichActionError> {
        let source = table_node(document, table)?;
        let value = match role {
            RichTableRole::Data => None,
            RichTableRole::Layout => Some(PropertyValue::from_integer(
                PropertyInteger::try_new(role.code()).map_err(|_| RichActionError::Rewrite)?,
            )),
        };
        let mut replaced =
            with_properties(source, [(super::super::RICH_TABLE_ROLE_PROPERTY, value)])?;
        if role == RichTableRole::Layout {
            let element = replaced.as_element().ok_or(RichActionError::Rewrite)?;
            let children = element
                .children()
                .iter()
                .map(|row| match row.as_element() {
                    Some(row_element) if row_element.kind().as_str() == "breditor/table-row" => {
                        let cells = row_element
                            .children()
                            .iter()
                            .map(|cell| {
                                let header = cell.as_element().is_some_and(|cell| {
                                    crate::rich_content::ast_properties::property(cell, "header")
                                        .and_then(PropertyValue::as_boolean)
                                        == Some(true)
                                });
                                if header {
                                    with_properties(
                                        cell,
                                        [("header", Some(PropertyValue::boolean(false)))],
                                    )
                                } else {
                                    Ok(cell.clone())
                                }
                            })
                            .collect::<Result<Vec<_>, RichActionError>>()?;
                        Ok(NodeRef::element(
                            row_element
                                .try_with_children(cells)
                                .map_err(|_| RichActionError::Rewrite)?,
                        ))
                    }
                    _ => Ok(row.clone()),
                })
                .collect::<Result<Vec<_>, RichActionError>>()?;
            replaced = NodeRef::element(
                element.try_with_children(children).map_err(|_| RichActionError::Rewrite)?,
            );
        }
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
            RichAction::SetTableRole(Self { patch: self.patch.inverse() }),
        )
    }
}
