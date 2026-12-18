//! Shared V6 embed (slice 12) field replacement: one writer-owned register per embed.
use crate::{Error, register::Stamp};
use breditor_core::{
    codec::DocumentJsonCodecV2,
    rich_content::{RichDocument, RichEmbedFields, actions::SetEmbed as CoreSetEmbed},
};
use loro::LoroDoc;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

/// Replace every stored field of an existing embed. Concurrent replacements of one embed
/// converge on one complete field set (last writer wins); identity and position are unchanged.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetEmbed {
    /// Existing embed identity.
    pub block: String,
    /// The complete new field set (local names, without `block-id`).
    pub fields: Map<String, Value>,
}
impl SetEmbed {
    pub(super) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        super::prepare_field(doc, &self.block, "embed")
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
    ) -> Result<(), Error> {
        let fields = super::insert_embed::checked(&self.fields)?;
        let action =
            CoreSetEmbed::capture(document, &super::super::paragraphs::id(&self.block)?, &fields)
                .map_err(|_| Error::Contract("shared embed capture"))?;
        let Some(edit) = action
            .apply(&super::super::paragraphs::context(codec), document)
            .map_err(|error| crate::limit_or_contract(&error, "shared embed admission"))?
        else {
            return Ok(());
        };
        let sets: BTreeMap<String, Value> = fields
            .to_json()
            .into_iter()
            .map(|(name, value)| (format!("breditor/{name}"), value))
            .collect();
        let removes = RichEmbedFields::property_names()
            .iter()
            .map(|name| format!("breditor/{name}"))
            .filter(|name| !sets.contains_key(name))
            .collect();
        let patch = super::super::model::Patch { sets, removes };
        super::super::model::write_patch(doc, &self.block, "embed", &patch, stamp)?;
        super::super::paragraphs::verify(doc, codec, edit.document())
    }
}
