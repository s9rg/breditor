//! Shared V6 embed (slice 12) birth at a typed rich flow position.
use crate::{Error, register::Stamp};
use breditor_core::{
    codec::DocumentJsonCodecV2,
    rich_content::{
        RichBlockDraft, RichDocument, RichEmbedFields, actions::InsertBlocks as CoreInsert,
    },
};
use loro::LoroDoc;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

/// Insert one fresh V6 embed wherever a rule is admitted.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InsertEmbed {
    /// Fresh embed identity.
    pub block: String,
    /// Existing flow parent, or the document root.
    pub parent: Option<String>,
    /// Direct-child anchor, or append.
    pub before: Option<String>,
    /// The embed's stored fields (local names, without `block-id`).
    pub fields: Map<String, Value>,
}
pub(super) fn checked(fields: &Map<String, Value>) -> Result<RichEmbedFields, Error> {
    RichEmbedFields::try_from_json(fields).map_err(|_| Error::Contract("shared embed fields"))
}
impl InsertEmbed {
    fn node(&self) -> Value {
        let mut properties = json!({"breditor/block-id":self.block});
        for (name, value) in &self.fields {
            properties[format!("breditor/{name}")] = value.clone();
        }
        json!({"kind":"element","type":"breditor/embed","entityId":null,"properties":properties,"children":[]})
    }
    pub(super) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        if let Some(parent) = &self.parent {
            super::super::creation::activate_cell(doc, parent)?;
        }
        let source = super::super::materialize::envelope(doc)?;
        if self
            .parent
            .as_ref()
            .is_none_or(|parent| super::super::creation::find(&source["root"], parent).is_some())
        {
            super::super::clipboard_flow::prepare(doc, self.parent.as_deref())?;
        }
        super::super::clipboard_plan::prepare(
            doc,
            &self.node(),
            self.parent.as_deref(),
            self.before.as_deref(),
        )
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
        ordinal: usize,
    ) -> Result<(), Error> {
        let position = super::super::flow_parent::position(
            document,
            self.parent.as_deref(),
            self.before.as_deref(),
        )?;
        let draft = RichBlockDraft::embed(
            &super::super::paragraphs::id(&self.block)?,
            &checked(&self.fields)?,
        )
        .map_err(|_| Error::Contract("shared embed draft"))?;
        let action = CoreInsert::capture(document, &position, vec![draft])
            .map_err(|_| Error::Contract("shared embed capture"))?;
        let Some(edit) = action
            .apply(&super::super::paragraphs::context(codec), document)
            .map_err(|error| crate::limit_or_contract(&error, "shared embed admission"))?
        else {
            return Ok(());
        };
        super::super::clipboard_plan::publish(doc, &self.node(), stamp, ordinal)?;
        // As for rules: resolve this command's order now, with an owned occurrence.
        super::super::placement::move_block(
            doc,
            &self.block,
            self.parent.as_deref(),
            self.before.as_deref(),
            stamp,
            1_000_000,
        )?;
        super::super::clipboard_flow::retain(
            doc,
            codec,
            document,
            edit.document(),
            self.parent.as_deref(),
            stamp,
        )?;
        super::super::paragraphs::verify(doc, codec, edit.document())
    }
}
