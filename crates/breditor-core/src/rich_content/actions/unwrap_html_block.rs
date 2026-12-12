//! Remove one V6 General HTML block while retaining its full ordered flow body (slice 17).

use super::{
    RichAction, RichActionError, RichEdit, WrapHtmlBlock, flow_patch::FlowPatch,
    flow_siblings::FlowSiblings, text_patch::block_node,
};
use crate::{
    rich_content::{BlockId, RichDocument, RichGeneralHtmlError, general_html},
    state::EditorContext,
};

/// One exact HTML block unwrap; nested blocks remain separate nodes.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct UnwrapHtmlBlock {
    patch: FlowPatch,
}
impl UnwrapHtmlBlock {
    /// Replace one HTML block with its children; no body content or identity is fabricated.
    ///
    /// # Errors
    /// Rejects absent/non-HTML-block targets or invalid flow parents.
    pub fn capture(document: &RichDocument, wrapper: &BlockId) -> Result<Self, RichActionError> {
        let node = block_node(document, wrapper)?
            .as_element()
            .filter(|node| node.kind().as_str() == general_html::RICH_HTML_BLOCK_KIND)
            .ok_or(RichGeneralHtmlError::Target)?;
        Ok(Self {
            patch: FlowSiblings::capture(document, wrapper, wrapper)?
                .splice(document, node.children().to_vec())?,
        })
    }
    pub(super) fn from_inverse(patch: FlowPatch) -> Self {
        Self { patch }
    }
    /// Publish one layer removal with the exact original wrapper available to Undo.
    ///
    /// # Errors
    /// Rejects stale parents, invalid resulting grammar or active host policy.
    pub fn apply(
        &self,
        context: &EditorContext,
        document: &RichDocument,
    ) -> Result<Option<RichEdit>, RichActionError> {
        self.patch.edit(
            context,
            document,
            RichAction::WrapHtmlBlock(WrapHtmlBlock::from_inverse(self.patch.inverse())),
        )
    }
}
