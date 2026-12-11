//! One guarded replacement of an existing embed's stored fields (rich V6 slice 12).

use super::{RichAction, RichActionError, RichEdit, node_patch::NodePatch, text_patch::block_node};
use crate::{
    rich_content::{BlockId, RichDocument, RichEmbedError, RichEmbedFields},
    state::EditorContext,
};

/// Exact field change of an existing embed, keeping its identity and position.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SetEmbed {
    patch: NodePatch,
}
impl SetEmbed {
    /// Replace every stored field of `block` with `fields`.
    ///
    /// # Errors
    /// Rejects an absent or non-embed target.
    pub fn capture(
        document: &RichDocument,
        block: &BlockId,
        fields: &RichEmbedFields,
    ) -> Result<Self, RichActionError> {
        let node = block_node(document, block)?;
        if !crate::rich_content::embed::is_embed(node) {
            return Err(RichEmbedError::Target.into());
        }
        let replacement = fields.element(block)?;
        Ok(Self { patch: NodePatch::capture(document, block, replacement)? })
    }
    /// Publish the admitted change with an exact inverse.
    ///
    /// # Errors
    /// Rejects a stale node, changed schema/document or active host policy.
    pub fn apply(
        &self,
        context: &EditorContext,
        document: &RichDocument,
    ) -> Result<Option<RichEdit>, RichActionError> {
        self.patch.edit(
            context,
            document,
            RichAction::SetEmbed(Self { patch: self.patch.inverse() }),
        )
    }
}
