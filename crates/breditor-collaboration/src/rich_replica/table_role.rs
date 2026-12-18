//! Shared rich V6 slice 5: layout and nested tables.
//!
//! The same input JSON and coverage as the local `setTableRole`: the native action is
//! previewed on the basis first, then one owned-field command publishes the role (and, for
//! layout, the header cells it turns into data cells) as one writer-local history group.
use super::{
    Command, PendingFormatsUpdate, RichReplica, SelectionUpdate, SharedObservation,
    actions::SetTableRole,
};
use crate::Error;
use breditor_core::{
    codec::decode_rich_table_role_command,
    document::NodeRef,
    rich_content::{
        RichTableRole,
        actions::{SetTablePresentation, SetTableRole as Core},
        table_role_state,
    },
};

fn block_id(node: &breditor_core::document::ElementNode) -> Option<String> {
    node.properties()
        .iter()
        .find(|(name, _)| name.as_str() == "breditor/block-id")
        .and_then(|(_, value)| value.as_string())
        .map(str::to_owned)
}

impl RichReplica {
    /// `{"role":"data"|"layout"}` on the covered table (a grid's table, the table holding a
    /// text selection or a selected table node).
    /// # Errors
    /// Stale/foreign observations, read-only or non-V6 owners, invalid intent and no covered
    /// table are refused atomically.
    pub fn set_table_role_json_guarded(
        &mut self,
        observation: &SharedObservation,
        input: &str,
    ) -> Result<bool, Error> {
        self.check(observation)?;
        self.require_writable()?;
        let context = super::paragraphs::context(&self.codec);
        let role = decode_rich_table_role_command(&context, input)
            .map_err(|_| Error::Contract("table role intent"))?;
        let selection =
            self.selection()?.ok_or(Error::Contract("table role requires selection"))?;
        let proof = selection.admit(&self.document)?;
        let document = &self.document;
        let refused = |_| Error::Contract("table role coverage");
        let table = SetTablePresentation::covered_table(document, &proof).map_err(refused)?;
        let action = Core::capture(document, &table, role).map_err(refused)?;
        let path = document.table_path(&table).ok_or(Error::Contract("shared table"))?;
        let node = document
            .document()
            .node_at(path)
            .ok()
            .and_then(NodeRef::as_element)
            .ok_or(Error::Contract("shared table node"))?;
        let block = block_id(node).ok_or(Error::Contract("shared table block"))?;
        let headers = if role == RichTableRole::Layout {
            node.children()
                .iter()
                .filter_map(NodeRef::as_element)
                .flat_map(|row| row.children().iter().filter_map(NodeRef::as_element))
                .filter(|cell| {
                    cell.kind().as_str() == "breditor/table-cell"
                        && cell
                            .properties()
                            .iter()
                            .find(|(name, _)| name.as_str() == "breditor/header")
                            .and_then(|(_, value)| value.as_boolean())
                            == Some(true)
                })
                .filter_map(block_id)
                .collect()
        } else {
            Vec::new()
        };
        let Some(edit) = action
            .apply(&context, document)
            .map_err(|error| crate::limit_or_contract(&error, "table role admission"))?
        else {
            return Ok(false);
        };
        let expected = edit.document().clone();
        self.apply_with_state_inner(
            vec![Command::SetTableRole(SetTableRole {
                block,
                role: role.token().to_owned(),
                headers,
            })],
            SelectionUpdate::Map,
            PendingFormatsUpdate::Map,
            None,
            Some(&expected),
        )
    }

    /// `"data"`, `"layout"` or `""` (no covered table) under the current selection (the local
    /// `tableRoleState`).
    /// # Errors
    /// Stale/foreign observations and non-V6 owners.
    pub fn table_role_state(&self, observation: &SharedObservation) -> Result<String, Error> {
        self.check(observation)?;
        if !self.codec.schema().supports_rich_layout_tables() {
            return Err(Error::Contract("shared table role requires rich language V6"));
        }
        let Some(selection) = self.selection()? else { return Ok(String::new()) };
        let proof = selection.admit(&self.document)?;
        Ok(table_role_state(&self.document, &proof).map_or("", RichTableRole::token).to_owned())
    }
}
