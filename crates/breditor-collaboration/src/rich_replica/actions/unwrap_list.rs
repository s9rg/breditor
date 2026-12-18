//! Unwrap exactly one list layer without flattening media, nested lists or text sources.
use super::Lowering;
use crate::{Error, register::Stamp};
use breditor_core::{
    codec::DocumentJsonCodecV2,
    rich_content::{RichDocument, actions::UnwrapList as CoreUnwrap},
};
use loro::LoroDoc;
use serde::{Deserialize, Serialize};
/// Remove one wrapper/item layer, preserving all rich body identities and order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UnwrapList {
    /// Visible list wrapper identity.
    pub container: String,
}
impl UnwrapList {
    pub(super) fn prepare(&self, doc: &LoroDoc, lowering: Lowering) -> Result<(), Error> {
        if lowering.marks_unwraps() {
            super::prepare_field(doc, &self.container, super::super::model::UNWRAP_FIELD)?;
        }
        super::super::list_structure::retain_heads(doc, &self.container, None)?;
        super::super::list_structure::prepare(doc)
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
        lowering: Lowering,
    ) -> Result<(), Error> {
        let action = CoreUnwrap::capture(document, &super::super::paragraphs::id(&self.container)?)
            .map_err(|_| Error::Contract("shared list unwrap capture"))?;
        let Some(edit) = action
            .apply(&super::super::paragraphs::context(codec), document)
            .map_err(|error| crate::limit_or_contract(&error, "shared list unwrap admission"))?
        else {
            return Ok(());
        };
        // The marker shares the wrapper deletion's stamp (see `placement::lift`).
        if lowering.marks_unwraps() {
            super::super::model::mark_unwrapped(doc, &self.container, stamp)?;
        }
        super::super::list_structure::publish(doc, codec, document, edit.document(), stamp)
    }
}
