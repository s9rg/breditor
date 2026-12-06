//! Exit code without splitting or converting it; persist only the existing flow insertion action.
use super::{
    RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichLocalSnapshot,
    RichPendingFormatsUpdate, RichSelectionUpdate,
};
use crate::{
    document::TextFragment,
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, RichBlockDraft, RichSelection, RichSelectionKind, RichTextPoint,
        actions::{InsertBlocks, ReplaceTextRange, RichAction, RichActionError, text_patch},
    },
};

impl RichLocalSession {
    /// Insert a fresh empty paragraph immediately after the current code block and enter it.
    ///
    /// Requires one scalar-aligned collapsed code caret, at any offset. All code
    /// text/language and surrounding flow remain unchanged. The new paragraph
    /// stays in the same document/cell/quote/list/task body, before its original
    /// next sibling. Pending styles derive afresh. One existing `InsertBlocks`
    /// history recipe owns the insertion and exact before/after selection.
    ///
    /// # Errors
    /// Stale/foreign observations and read-only policy reject before planning.
    /// Wrong selections, reused IDs, unsupported flow or limits publish nothing.
    pub fn exit_code_block(
        &mut self,
        snapshot: &RichLocalSnapshot,
        paragraph: &BlockId,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        let point = super::typing_state::caret(self.state.selection.as_ref())
            .ok_or(RichLocalSessionError::TypingCaret)?;
        let node = super::super::rich_selection::block(&self.state.document, point.block())?;
        if node.kind().as_str() != "breditor/code-block" {
            return Err(RichActionError::CodeTarget.into());
        }
        let position = self
            .state
            .document
            .flow_position_after(point.block())
            .ok_or(RichActionError::FlowParent)?;
        let draft = RichBlockDraft::paragraph(paragraph, &TextFragment::empty())
            .map_err(RichActionError::from)?;
        let action = InsertBlocks::capture(&self.state.document, &position, vec![draft])?;
        let caret = RichTextPoint::new(paragraph.clone(), TextOffset::ZERO, Affinity::After);
        self.dispatch_with_pending_formats(
            snapshot,
            &[RichAction::InsertBlocks(action)],
            RichSelectionUpdate::Set(Some(RichSelectionKind::TextRange {
                anchor: caret.clone(),
                focus: caret,
            })),
            RichPendingFormatsUpdate::Set(None),
        )
    }

    /// Leave code from a trailing blank line: drop the LF before the caret and enter a new paragraph.
    ///
    /// This is the second Enter of a double-Enter exit. It requires one collapsed
    /// caret at the very end of a code block whose last character is U+000A. That
    /// one LF is removed and a fresh empty paragraph is inserted directly after the
    /// block, exactly as [`Self::exit_code_block`] places it. Both actions form one
    /// history group, so a single Undo restores the LF, the caret and the flow.
    /// The code block keeps its identity and language. A caret anywhere else, or a
    /// block that does not end in LF, is refused and publishes nothing; the caller
    /// then inserts an ordinary hard break.
    ///
    /// # Errors
    /// Stale/foreign observations and read-only policy reject before planning.
    /// Wrong selections or text, reused IDs, unsupported flow or limits publish nothing.
    pub fn exit_code_block_from_blank_line(
        &mut self,
        snapshot: &RichLocalSnapshot,
        paragraph: &BlockId,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        let point = super::typing_state::caret(self.state.selection.as_ref())
            .ok_or(RichLocalSessionError::TypingCaret)?;
        let node = super::super::rich_selection::block(&self.state.document, point.block())?;
        if node.kind().as_str() != "breditor/code-block" {
            return Err(RichActionError::CodeTarget.into());
        }
        let document = &self.state.document;
        let text = text_patch::fragment(text_patch::block_node(document, point.block())?)?;
        let end = text.utf16_len();
        let ends_in_lf = text.iter().next_back().is_some_and(|run| run.text().ends_with('\n'));
        if point.offset() != end || end.get() == 0 || !ends_in_lf {
            return Err(RichActionError::TextRange.into());
        }
        let before = TextOffset::try_new(end.get() - 1).map_err(|_| RichActionError::TextRange)?;
        let blank = RichSelection::try_new(
            document,
            RichSelectionKind::TextRange {
                anchor: RichTextPoint::new(point.block().clone(), before, Affinity::After),
                focus: RichTextPoint::new(point.block().clone(), end, Affinity::After),
            },
        )?;
        let delete = RichAction::ReplaceTextRange(ReplaceTextRange::capture(
            document,
            &blank,
            &TextFragment::empty(),
        )?);
        let staged = delete
            .apply(&self.context, document)?
            .ok_or(RichActionError::TextRange)?
            .into_parts()
            .0;
        let position =
            staged.flow_position_after(point.block()).ok_or(RichActionError::FlowParent)?;
        let draft = RichBlockDraft::paragraph(paragraph, &TextFragment::empty())
            .map_err(RichActionError::from)?;
        let insert = InsertBlocks::capture(&staged, &position, vec![draft])?;
        let caret = RichTextPoint::new(paragraph.clone(), TextOffset::ZERO, Affinity::After);
        self.dispatch_with_pending_formats(
            snapshot,
            &[delete, RichAction::InsertBlocks(insert)],
            RichSelectionUpdate::Set(Some(RichSelectionKind::TextRange {
                anchor: caret.clone(),
                focus: caret,
            })),
            RichPendingFormatsUpdate::Set(None),
        )
    }
}
