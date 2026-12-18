//! Shared rich V6 slice 4: table and cell presentation over native coverage.
//!
//! The same input JSON and coverage as the local `setTableCellPresentation` /
//! `setTablePresentation`: the native action is previewed on the basis first, then one owned
//! field command per covered block publishes in one writer-local history group.
use super::{
    Command, PendingFormatsUpdate, RichReplica, SelectionUpdate, SharedObservation,
    actions::SetTablePresentation,
};
use crate::Error;
use breditor_core::{
    codec::decode_rich_table_presentation_command,
    document::NodeRef,
    rich_content::{RichDocument, actions::SetTablePresentation as Core},
};
use std::collections::BTreeMap;

/// The stable block identity of the node at a native path.
fn block_at(
    document: &RichDocument,
    path: &breditor_core::position::NodePath,
) -> Result<String, Error> {
    document
        .document()
        .node_at(path)
        .ok()
        .and_then(NodeRef::as_element)
        .and_then(|node| {
            node.properties().iter().find(|(name, _)| name.as_str() == "breditor/block-id")
        })
        .and_then(|(_, value)| value.as_string())
        .map(str::to_owned)
        .ok_or(Error::Contract("shared table presentation block"))
}

impl RichReplica {
    /// `{verticalAlign?, fill?, padding?}` (token or null) on the covered cells: a grid's
    /// merge-closed base cells, or the cell holding a text selection.
    /// # Errors
    /// Stale/foreign observations, read-only or non-V6 owners, invalid intent and no covered
    /// cell are refused atomically.
    pub fn set_table_cell_presentation_json_guarded(
        &mut self,
        observation: &SharedObservation,
        input: &str,
    ) -> Result<bool, Error> {
        self.set_table_presentation_inner(observation, true, input)
    }

    /// `{captionSide?, border?, background?, width?}` (token or null) on the covered table.
    /// # Errors
    /// As [`Self::set_table_cell_presentation_json_guarded`].
    pub fn set_table_presentation_json_guarded(
        &mut self,
        observation: &SharedObservation,
        input: &str,
    ) -> Result<bool, Error> {
        self.set_table_presentation_inner(observation, false, input)
    }

    /// `{"cell":{verticalAlign,fill,padding}|null,"table":{captionSide,border,background,
    /// width}|null}` under the current selection (the local `tablePresentationStateJson`).
    /// # Errors
    /// Stale/foreign observations and non-V6 owners.
    pub fn table_presentation_state_json(
        &self,
        observation: &SharedObservation,
    ) -> Result<String, Error> {
        use breditor_core::rich_content::{RichPresentationValue, table_presentation_state};
        self.check(observation)?;
        if !self.codec.schema().supports_rich_table_presentation() {
            return Err(Error::Contract("shared table presentation requires rich language V6"));
        }
        let Some(selection) = self.selection()? else {
            return Ok(serde_json::json!({"cell": null, "table": null}).to_string());
        };
        let proof = selection.admit(&self.document)?;
        let state = table_presentation_state(&self.document, &proof);
        let group = |fields: Option<
            Vec<(breditor_core::rich_content::RichPresentationField, RichPresentationValue)>,
        >| {
            fields.map(|fields| {
                fields
                    .into_iter()
                    .map(|(field, value)| {
                        let value = match value {
                            RichPresentationValue::Uniform(token) => serde_json::json!(token),
                            RichPresentationValue::Mixed => serde_json::json!("mixed"),
                        };
                        (field.key().to_owned(), value)
                    })
                    .collect::<serde_json::Map<_, _>>()
            })
        };
        Ok(serde_json::json!({"cell": group(state.cell), "table": group(state.table)}).to_string())
    }

    fn set_table_presentation_inner(
        &mut self,
        observation: &SharedObservation,
        cell: bool,
        input: &str,
    ) -> Result<bool, Error> {
        self.check(observation)?;
        self.require_writable()?;
        let context = super::paragraphs::context(&self.codec);
        let patch = decode_rich_table_presentation_command(&context, cell, input)
            .map_err(|_| Error::Contract("table presentation intent"))?;
        let selection =
            self.selection()?.ok_or(Error::Contract("table presentation requires selection"))?;
        let proof = selection.admit(&self.document)?;
        let document = &self.document;
        let refused = |_| Error::Contract("table presentation coverage");
        let (action, blocks) = if cell {
            let (table, cells) = Core::covered_cells(document, &proof).map_err(refused)?;
            let action = Core::capture_cells(document, &table, &cells, &patch).map_err(refused)?;
            let blocks = cells
                .iter()
                .map(|cell| {
                    document
                        .cell_path(cell)
                        .ok_or(Error::Contract("shared table presentation cell"))
                        .and_then(|path| block_at(document, path))
                })
                .collect::<Result<Vec<_>, _>>()?;
            (action, blocks)
        } else {
            let table = Core::covered_table(document, &proof).map_err(refused)?;
            let action = Core::capture_table(document, &table, &patch).map_err(refused)?;
            let at = document.table_path(&table).ok_or(Error::Contract("shared table"))?;
            (action, vec![block_at(document, at)?])
        };
        let Some(edit) = action
            .apply(&context, document)
            .map_err(|error| crate::limit_or_contract(&error, "table presentation admission"))?
        else {
            return Ok(false);
        };
        let changes: BTreeMap<String, Option<String>> = patch
            .changes()
            .iter()
            .map(|(field, code)| {
                (field.key().to_owned(), code.and_then(|code| field.token(code)).map(str::to_owned))
            })
            .collect();
        let commands = blocks
            .into_iter()
            .map(|block| {
                Command::SetTablePresentation(SetTablePresentation {
                    block,
                    changes: changes.clone(),
                })
            })
            .collect();
        let expected = edit.document().clone();
        self.apply_with_state_inner(
            commands,
            SelectionUpdate::Map,
            PendingFormatsUpdate::Map,
            None,
            Some(&expected),
        )
    }
}
