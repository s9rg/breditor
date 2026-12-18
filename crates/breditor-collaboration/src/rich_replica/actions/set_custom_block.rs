//! Shared V6 custom block (slice 15) value replacement: one writer-owned register per block.
use crate::{Error, register::Stamp};
use breditor_core::{
    codec::DocumentJsonCodecV2,
    rich_content::{RichCustomBlockValue, RichDocument, actions::SetCustomBlock as CoreSet},
};
use loro::LoroDoc;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;

/// Replace the attributes and fallback of an existing custom block, keeping its kind and
/// revision. Concurrent replacements converge on one complete value (last writer wins).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetCustomBlock {
    /// Existing custom block identity.
    pub block: String,
    /// The complete new attribute object.
    pub attributes: Map<String, Value>,
    /// The new fallback; absent removes it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fallback: Option<String>,
}
impl SetCustomBlock {
    /// The replacement value for the block's stored kind and revision.
    pub(in super::super) fn value(
        &self,
        document: &RichDocument,
    ) -> Result<RichCustomBlockValue, Error> {
        let stored = document
            .custom_block(&super::super::paragraphs::id(&self.block)?)
            .map_err(|_| Error::Contract("shared custom block target"))?;
        RichCustomBlockValue::try_new(
            stored.kind(),
            i64::from(stored.revision()),
            &self.attributes,
            self.fallback.as_deref(),
        )
        .map_err(|_| Error::Contract("shared custom block value"))
    }
    pub(super) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        super::prepare_field(doc, &self.block, "custom")
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
    ) -> Result<(), Error> {
        let value = self.value(document)?;
        let action =
            CoreSet::capture(document, &super::super::paragraphs::id(&self.block)?, &value)
                .map_err(|_| Error::Contract("shared custom block capture"))?;
        let Some(edit) = action
            .apply(&super::super::paragraphs::context(codec), document)
            .map_err(|error| crate::limit_or_contract(&error, "shared custom block admission"))?
        else {
            return Ok(());
        };
        let mut sets = BTreeMap::new();
        sets.insert("breditor/custom-kind".to_owned(), json!(value.kind()));
        sets.insert("breditor/custom-revision".to_owned(), json!(value.revision()));
        sets.insert("breditor/custom-attributes".to_owned(), json!(value.attributes()));
        let mut removes = vec![];
        match value.fallback() {
            Some(fallback) => {
                sets.insert("breditor/custom-fallback".to_owned(), json!(fallback));
            }
            None => removes.push("breditor/custom-fallback".to_owned()),
        }
        let patch = super::super::model::Patch { sets, removes };
        super::super::model::write_patch(doc, &self.block, "custom", &patch, stamp)?;
        super::super::paragraphs::verify(doc, codec, edit.document())
    }
}
