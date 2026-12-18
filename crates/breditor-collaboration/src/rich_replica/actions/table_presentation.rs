//! Shared rich V6 slice 4: table and cell presentation as owned fields.
//!
//! Each stored token is one independently owned field of its block
//! (`property:breditor/cell-fill`, `property:breditor/table-border`, …), so concurrent edits
//! of different fields or different cells merge, and the same field resolves by the
//! deterministic register order. The native action is captured and admitted first against
//! the basis, and the published projection is compared with its result.
use crate::{Error, register::Stamp};
use breditor_core::{
    codec::DocumentJsonCodecV2,
    rich_content::{
        RichDocument, RichPresentationField, RichPresentationPatch, TableId,
        actions::SetTablePresentation as CoreSetTablePresentation,
    },
};
use loro::LoroDoc;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::BTreeMap;

/// Set or clear presentation tokens on one table (`breditor/table` block) or one table cell.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetTablePresentation {
    /// Stable table or table-cell block identity.
    pub block: String,
    /// Field key (`fill`, `verticalAlign`, `padding`, `captionSide`, `border`, `background`,
    /// `width`) to a token, or an explicit null to clear.
    pub changes: BTreeMap<String, Option<String>>,
}

fn require_v6(doc: &LoroDoc) -> Result<(), Error> {
    if super::super::protocol::Protocol::read(doc)?.list_markers() {
        Ok(())
    } else {
        Err(Error::Contract("shared table presentation requires model 16"))
    }
}

impl SetTablePresentation {
    /// The fields of this command; a key of the other target is refused by native capture.
    fn fields(&self) -> Result<Vec<(RichPresentationField, Option<&str>)>, Error> {
        self.changes
            .iter()
            .map(|(key, token)| {
                RichPresentationField::CELL
                    .iter()
                    .chain(RichPresentationField::TABLE.iter())
                    .copied()
                    .find(|field| field.key() == key)
                    .map(|field| (field, token.as_deref()))
                    .ok_or(Error::Contract("shared table presentation field"))
            })
            .collect()
    }
    pub(super) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        require_v6(doc)?;
        if self.block.starts_with(super::super::model::VIRTUAL_PREFIX) {
            super::super::creation::activate_cell(doc, &self.block)?;
        }
        for (field, _) in self.fields()? {
            super::prepare_field(
                doc,
                &self.block,
                &format!("property:breditor/{}", field.local_name()),
            )?;
        }
        Ok(())
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
    ) -> Result<(), Error> {
        require_v6(doc)?;
        let fields = self.fields()?;
        let cell = fields.first().is_some_and(|(field, _)| field.is_cell());
        let patch = RichPresentationPatch::try_new(cell, fields.iter().copied())
            .map_err(|_| Error::Contract("shared table presentation token"))?;
        let action = if cell {
            let id = super::super::merges::cell(document, &self.block)?;
            CoreSetTablePresentation::capture_cells(document, &id.table().clone(), &[id], &patch)
        } else {
            let table = table_of(document, &self.block)?;
            CoreSetTablePresentation::capture_table(document, &table, &patch)
        }
        .map_err(|_| Error::Contract("shared table presentation capture"))?;
        let Some(edit) =
            action.apply(&super::super::paragraphs::context(codec), document).map_err(|error| {
                crate::limit_or_contract(&error, "shared table presentation admission")
            })?
        else {
            return Ok(());
        };
        for (field, code) in patch.changes() {
            let property = format!("breditor/{}", field.local_name());
            let patch = code.map_or_else(
                || super::super::model::Patch {
                    sets: BTreeMap::new(),
                    removes: vec![property.clone()],
                },
                |code| super::super::model::Patch::set(&property, json!(code)),
            );
            super::super::model::write_patch(
                doc,
                &self.block,
                &format!("property:{property}"),
                &patch,
                stamp,
            )?;
        }
        super::super::paragraphs::verify(doc, codec, edit.document())
    }
}

/// The table identity of a `breditor/table` block.
fn table_of(document: &RichDocument, block: &str) -> Result<TableId, Error> {
    let id = breditor_core::rich_content::BlockId::try_new(block)
        .map_err(|_| Error::Contract("shared table block"))?;
    let path = document.block_path(&id).ok_or(Error::Contract("visible shared table block"))?;
    document
        .table_ids()
        .find(|table| document.table_path(table) == Some(path))
        .cloned()
        .ok_or(Error::Contract("shared table target kind"))
}
