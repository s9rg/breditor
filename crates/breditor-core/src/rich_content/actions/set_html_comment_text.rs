//! One guarded V6 block HTML comment data change (slice 16).

use super::{
    RichAction, RichActionError, RichEdit, node_patch::NodePatch,
    rewrite_properties::with_properties, text_patch::block_node,
};
use crate::{
    rich_content::{BlockId, RichDocument, RichHtmlCommentError, html_comment},
    state::EditorContext,
};

/// Exact comment data change of an existing V6 block comment.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SetHtmlCommentText {
    patch: NodePatch,
}
impl SetHtmlCommentText {
    /// Replace the comment data of `block` with `text`.
    ///
    /// # Errors
    /// Rejects an absent or non-comment target and comment data outside the V6 law.
    pub fn capture(
        document: &RichDocument,
        block: &BlockId,
        text: &str,
    ) -> Result<Self, RichActionError> {
        let node = block_node(document, block)?;
        if !html_comment::is_html_comment(node) {
            return Err(RichHtmlCommentError::Target.into());
        }
        if !html_comment::is_valid_html_comment_text(text) {
            return Err(RichHtmlCommentError::Text.into());
        }
        let replacement =
            with_properties(node, [(html_comment::TEXT, Some(html_comment::text_value(text)))])?;
        Ok(Self { patch: NodePatch::capture(document, block, replacement)? })
    }
    /// Publish an admitted comment data update with an exact inverse.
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
            RichAction::SetHtmlCommentText(Self { patch: self.patch.inverse() }),
        )
    }
}
