//! One guarded replacement of an existing custom block's stored value (rich V6 slice 15).

use super::{RichAction, RichActionError, RichEdit, node_patch::NodePatch, text_patch::block_node};
use crate::{
    rich_content::{BlockId, RichCustomBlockError, RichCustomBlockValue, RichDocument},
    state::EditorContext,
};

/// Replace a custom block's kind-preserving value, keeping its identity.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SetCustomBlock {
    patch: NodePatch,
}
impl SetCustomBlock {
    /// Capture the replacement of `block`'s value.
    /// # Errors
    /// [`RichCustomBlockError::Target`] when `block` is not a custom block of the same kind.
    pub fn capture(
        document: &RichDocument,
        block: &BlockId,
        value: &RichCustomBlockValue,
    ) -> Result<Self, RichActionError> {
        let node = block_node(document, block)?;
        if !crate::rich_content::custom_block::is_custom_block(node)
            || document.custom_block(block)?.kind() != value.kind()
        {
            return Err(RichCustomBlockError::Target.into());
        }
        let replacement = value.element(block)?;
        Ok(Self { patch: NodePatch::capture(document, block, replacement)? })
    }
    /// Apply the replacement and record its exact inverse.
    /// # Errors
    /// Refuses a stale or non-admitted patch.
    pub fn apply(
        &self,
        context: &EditorContext,
        document: &RichDocument,
    ) -> Result<Option<RichEdit>, RichActionError> {
        self.patch.edit(
            context,
            document,
            RichAction::SetCustomBlock(Self { patch: self.patch.inverse() }),
        )
    }
}
