//! Whiteboard commands through the exclusive guarded editor session.

use super::{
    RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichLocalSnapshot,
    RichSelectionUpdate,
};
use crate::{
    document::NodeRef,
    rich_content::{
        BlockId, RICH_WHITEBOARD_KIND, RichFlowPosition, RichWhiteboardError,
        actions::{
            EditWhiteboard, InsertBlocks, RichAction, RichActionError, RichWhiteboardChange,
            empty_whiteboard,
        },
    },
};

impl RichLocalSession {
    /// Insert an empty board at an admitted flow position as one history group.
    /// # Errors
    /// Refuses stale or read-only owners, older profiles, reused identities, invalid
    /// positions and out-of-policy values.
    pub fn insert_whiteboard(
        &mut self,
        snapshot: &RichLocalSnapshot,
        position: &RichFlowPosition,
        block: &BlockId,
        title: &str,
        height: i64,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check_whiteboard_edit(snapshot)?;
        let draft = empty_whiteboard(block, title, height)?;
        let action = InsertBlocks::capture(&self.state.document, position, vec![draft])?;
        self.dispatch(snapshot, &[RichAction::InsertBlocks(action)], RichSelectionUpdate::Map)
    }

    /// Edit the board or its objects in one history group.
    /// # Errors
    /// Refuses stale or read-only owners, older profiles, unknown targets and invalid
    /// edits. Refusal leaves the document, selection and history unchanged.
    pub fn edit_whiteboard(
        &mut self,
        snapshot: &RichLocalSnapshot,
        block: &BlockId,
        change: &RichWhiteboardChange,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check_whiteboard_edit(snapshot)?;
        let action = EditWhiteboard::capture(&self.state.document, block, change)?;
        self.dispatch(snapshot, &[RichAction::EditWhiteboard(action)], RichSelectionUpdate::Map)
    }

    /// Delete the board as one group, with a fresh paragraph if no editable flow survives.
    /// # Errors
    /// Refuses stale or read-only owners, older profiles, non-board targets and reused
    /// floor identities.
    pub fn delete_whiteboard(
        &mut self,
        snapshot: &RichLocalSnapshot,
        block: &BlockId,
        paragraph: &BlockId,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check_whiteboard_edit(snapshot)?;
        let document = &self.state.document;
        let target = document
            .block_path(block)
            .and_then(|path| document.document().node_at(path).ok())
            .and_then(NodeRef::as_element);
        if target.is_none_or(|node| node.kind().as_str() != RICH_WHITEBOARD_KIND) {
            return Err(RichActionError::from(RichWhiteboardError::Board).into());
        }
        self.delete_flow_atom(snapshot, block, paragraph)
    }

    fn check_whiteboard_edit(
        &self,
        snapshot: &RichLocalSnapshot,
    ) -> Result<(), RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        if !self.context.schema().supports_rich_whiteboards() {
            return Err(RichActionError::from(RichWhiteboardError::Profile).into());
        }
        Ok(())
    }
}
