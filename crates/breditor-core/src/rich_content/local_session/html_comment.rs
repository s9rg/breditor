//! V6 block HTML comments (slice 16) through the exclusive local owner.
//!
//! Inserting places one atomic comment block at an explicit flow position (the root or any
//! container flow) and maps the selection; changing its comment data is one guarded
//! property patch; deleting removes it and, when it is node-selected, recovers the
//! selection exactly like whole-atom deletion. Each is one history group with an exact
//! inverse. Inline comments use the generic format commands with
//! [`crate::rich_content::RichHtmlCommentAnchor::format`].
use super::{
    RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichLocalSnapshot,
    RichSelectionUpdate,
};
use crate::{
    document::TextFragment,
    rich_content::{
        BlockId, FlowMove, RichBlockDraft, RichFlowPosition, RichHtmlCommentError,
        RichSelectionKind,
        actions::{InsertBlocks, ReplaceBlocks, RichAction, RichActionError, SetHtmlCommentText},
        is_valid_html_comment_text,
    },
};

impl RichLocalSession {
    /// Insert one block comment with the fresh identity `block` and comment data `text` at
    /// `position`, as one history group. The selection is mapped.
    /// # Errors
    /// Comment data outside the V6 law ([`RichHtmlCommentError::Text`]), a non-V6 context, a
    /// reused identity, a missing anchor, stale/read-only owners and admission failures are
    /// atomic.
    pub fn insert_html_comment(
        &mut self,
        snapshot: &RichLocalSnapshot,
        position: &RichFlowPosition,
        block: &BlockId,
        text: &str,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_html_comments()?;
        if !is_valid_html_comment_text(text) {
            return Err(RichActionError::from(RichHtmlCommentError::Text).into());
        }
        let draft = RichBlockDraft::html_comment(block, text).map_err(RichActionError::from)?;
        let action = InsertBlocks::capture(&self.state.document, position, vec![draft])?;
        self.dispatch(snapshot, &[RichAction::InsertBlocks(action)], RichSelectionUpdate::Map)
    }

    /// Replace the comment data of the block comment `block` as one history group.
    /// # Errors
    /// A target that is not a block comment, comment data outside the V6 law, a non-V6
    /// context and stale/read-only owners are atomic. Equal data is a no-op.
    pub fn set_html_comment_text(
        &mut self,
        snapshot: &RichLocalSnapshot,
        block: &BlockId,
        text: &str,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_html_comments()?;
        let action = SetHtmlCommentText::capture(&self.state.document, block, text)?;
        self.dispatch(snapshot, &[RichAction::SetHtmlCommentText(action)], RichSelectionUpdate::Map)
    }

    /// Delete the block comment `block` as one history group.
    ///
    /// A node selection of that comment recovers to an adjacent native stop exactly like
    /// [`Self::delete_atom`]; any other selection is mapped. `paragraph` is the fresh floor
    /// identity used only when the comment is its flow's only child.
    /// # Errors
    /// A target that is not a block comment, a non-V6 context, a reused floor identity,
    /// stale/read-only owners and admission failures are atomic.
    pub fn delete_html_comment(
        &mut self,
        snapshot: &RichLocalSnapshot,
        block: &BlockId,
        paragraph: &BlockId,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_html_comments()?;
        let document = &self.state.document;
        if !document.is_html_comment(block) {
            return Err(RichActionError::from(RichHtmlCommentError::Target).into());
        }
        if matches!(
            self.state.selection.as_ref().map(crate::rich_content::RichSelection::kind),
            Some(RichSelectionKind::Node(selected)) if selected == block
        ) {
            return self.delete_atom(snapshot, paragraph, FlowMove::After);
        }
        let sole = document
            .block_path(block)
            .and_then(crate::position::NodePath::parent)
            .and_then(|parent| document.document().node_at(&parent).ok())
            .and_then(crate::document::NodeRef::as_element)
            .is_some_and(|parent| parent.children().len() == 1);
        let replacement = if sole {
            if document.block_path(paragraph).is_some() {
                return Err(RichLocalSessionError::AtomIdentityReuse);
            }
            vec![
                RichBlockDraft::paragraph(paragraph, &TextFragment::empty())
                    .map_err(RichActionError::from)?,
            ]
        } else {
            vec![]
        };
        let action = ReplaceBlocks::capture(document, block, block, replacement)?;
        self.dispatch(snapshot, &[RichAction::ReplaceBlocks(action)], RichSelectionUpdate::Map)
    }

    fn require_html_comments(&self) -> Result<(), RichLocalSessionError> {
        if self.context.schema().supports_rich_html_comments() {
            Ok(())
        } else {
            Err(RichActionError::from(RichHtmlCommentError::Profile).into())
        }
    }
}
