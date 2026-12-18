//! Shared rich V6 slice 5: a table's data or layout role as an owned field.
//!
//! The role is the table block's owned `property:breditor/table-role` field. Setting layout
//! also writes each listed header cell's owned header flag to false (a layout table has no
//! header cells); the projection shows a concurrent header flag on a layout table's cell as a
//! data cell. The native action is captured and admitted against the basis first, and the
//! published projection is compared with its result.
use crate::{Error, register::Stamp};
use breditor_core::{
    codec::DocumentJsonCodecV2,
    rich_content::{
        RICH_TABLE_ROLE_PROPERTY, RichDocument, RichTableRole, TableId,
        actions::SetTableRole as CoreSetTableRole,
    },
};
use loro::LoroDoc;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::BTreeMap;

/// Set one table's role (`data` or `layout`); layout also clears `headers`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetTableRole {
    /// Stable `breditor/table` block identity.
    pub block: String,
    /// `data` or `layout`.
    pub role: String,
    /// The table's header cell blocks that layout turns into data cells.
    pub headers: Vec<String>,
}

fn require_v6(doc: &LoroDoc) -> Result<(), Error> {
    if super::super::protocol::Protocol::read(doc)?.list_markers() {
        Ok(())
    } else {
        Err(Error::Contract("shared table role requires model 16"))
    }
}

impl SetTableRole {
    fn role(&self) -> Result<RichTableRole, Error> {
        RichTableRole::from_token(&self.role).ok_or(Error::Contract("shared table role token"))
    }
    pub(super) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        require_v6(doc)?;
        self.role()?;
        super::prepare_field(
            doc,
            &self.block,
            &format!("property:breditor/{RICH_TABLE_ROLE_PROPERTY}"),
        )?;
        for cell in &self.headers {
            super::super::creation::activate_cell(doc, cell)?;
            super::super::model::metadata(doc, cell)?
                .ensure_mergeable_map("effects")?
                .ensure_mergeable_map("property:breditor/header")?;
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
        let role = self.role()?;
        let table = table_of(document, &self.block)?;
        let action = CoreSetTableRole::capture(document, &table, role)
            .map_err(|_| Error::Contract("shared table role capture"))?;
        let Some(edit) = action
            .apply(&super::super::paragraphs::context(codec), document)
            .map_err(|error| crate::limit_or_contract(&error, "shared table role admission"))?
        else {
            return Ok(());
        };
        let property = format!("breditor/{RICH_TABLE_ROLE_PROPERTY}");
        let patch = match role {
            RichTableRole::Data => super::super::model::Patch {
                sets: BTreeMap::new(),
                removes: vec![property.clone()],
            },
            RichTableRole::Layout => super::super::model::Patch::set(&property, json!(role.code())),
        };
        super::super::model::write_patch(
            doc,
            &self.block,
            &format!("property:{property}"),
            &patch,
            stamp,
        )?;
        if role == RichTableRole::Layout {
            for cell in &self.headers {
                super::super::model::write_patch(
                    doc,
                    cell,
                    "property:breditor/header",
                    &super::super::model::Patch::set("breditor/header", json!(false)),
                    stamp,
                )?;
            }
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
