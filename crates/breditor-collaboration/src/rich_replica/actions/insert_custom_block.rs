//! Shared V6 custom block (slice 15) birth at a typed rich flow position.
use crate::{Error, register::Stamp};
use breditor_core::{
    codec::DocumentJsonCodecV2,
    rich_content::{
        RichBlockDraft, RichCustomBlockValue, RichDocument, actions::InsertBlocks as CoreInsert,
    },
};
use loro::LoroDoc;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

/// Insert one fresh custom block wherever a rule is admitted. The command carries the complete
/// value, so replay never needs the host registry; the authoring owner checks it on submission.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InsertCustomBlock {
    /// Fresh custom block identity.
    pub block: String,
    /// Existing flow parent, or the document root.
    pub parent: Option<String>,
    /// Direct-child anchor, or append.
    pub before: Option<String>,
    /// Registered `namespace/name` kind.
    pub kind: String,
    /// The kind's registered revision.
    pub revision: i64,
    /// Attribute object; stored canonically.
    pub attributes: Map<String, Value>,
    /// Optional plain-text fallback.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fallback: Option<String>,
}
impl InsertCustomBlock {
    pub(super) fn value(&self) -> Result<RichCustomBlockValue, Error> {
        RichCustomBlockValue::try_new(
            &self.kind,
            self.revision,
            &self.attributes,
            self.fallback.as_deref(),
        )
        .map_err(|_| Error::Contract("shared custom block value"))
    }
    fn node(&self) -> Result<Value, Error> {
        let value = self.value()?;
        let mut properties = json!({
            "breditor/block-id": self.block,
            "breditor/custom-kind": value.kind(),
            "breditor/custom-revision": value.revision(),
            "breditor/custom-attributes": value.attributes(),
        });
        if let Some(fallback) = value.fallback() {
            properties["breditor/custom-fallback"] = json!(fallback);
        }
        Ok(
            json!({"kind":"element","type":"breditor/custom-block","entityId":null,"properties":properties,"children":[]}),
        )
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
            &self.node()?,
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
        let draft = RichBlockDraft::custom_block(
            &super::super::paragraphs::id(&self.block)?,
            &self.value()?,
        )
        .map_err(|_| Error::Contract("shared custom block draft"))?;
        let action = CoreInsert::capture(document, &position, vec![draft])
            .map_err(|_| Error::Contract("shared custom block capture"))?;
        let Some(edit) = action
            .apply(&super::super::paragraphs::context(codec), document)
            .map_err(|error| crate::limit_or_contract(&error, "shared custom block admission"))?
        else {
            return Ok(());
        };
        super::super::clipboard_plan::publish(doc, &self.node()?, stamp, ordinal)?;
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
