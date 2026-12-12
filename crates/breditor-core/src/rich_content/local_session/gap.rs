//! Gap cursor editing and movement (docs/RICH_GAP_CURSOR.md).
use super::{
    RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichLocalSnapshot,
    RichPendingFormatsUpdate, RichSelectionUpdate,
    typing_history::{Kind, separator},
};
use crate::{
    document::{FormatSet, TextFragment, TextRun},
    position::Affinity,
    rich_content::{
        BlockId, FlowMove, FlowNavigationOutcome, RichBlockDraft, RichSelectionError,
        RichSelectionKind, RichTextPoint,
        actions::{InsertBlocks, RichAction, RichActionError},
        gap_neighbour_atom, navigate_flow_with_gaps,
    },
};

impl RichLocalSession {
    /// Insert one fresh plain paragraph holding `text` at the selected gap and
    /// put the caret at its end. Empty text is Enter at a gap. One Undo step.
    ///
    /// The gap is re-validated against the current snapshot, so a stale gap
    /// fails with no partial edit.
    /// # Errors
    /// Stale/read-only, a non-gap selection, reused IDs, text with a line break,
    /// malformed text and limits reject atomically.
    pub fn insert_text_at_gap(
        &mut self,
        snapshot: &RichLocalSnapshot,
        paragraph: &BlockId,
        text: &str,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        if text.contains(['\n', '\r']) {
            return Err(RichActionError::TextPrimitive.into());
        }
        let formats = FormatSet::default();
        let fragment: TextFragment = if text.is_empty() {
            TextFragment::empty()
        } else {
            TextRun::try_new(text, formats.clone())
                .map_err(|_| RichActionError::TextPrimitive)?
                .into()
        };
        self.insert_fragment_at_gap(snapshot, paragraph, fragment, Some(formats))
    }

    /// Paste an inline (text) clipboard at the selected gap: one fresh paragraph
    /// holding the fragment with its formats, caret at its end, one Undo step.
    /// A flow clipboard at a gap uses `paste_flow_clipboard` at the gap's position.
    /// # Errors
    /// As [`Self::insert_text_at_gap`].
    pub fn paste_text_at_gap(
        &mut self,
        snapshot: &RichLocalSnapshot,
        paragraph: &BlockId,
        fragment: &TextFragment,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.insert_fragment_at_gap(snapshot, paragraph, fragment.clone(), None)
    }

    fn insert_fragment_at_gap(
        &mut self,
        snapshot: &RichLocalSnapshot,
        paragraph: &BlockId,
        fragment: TextFragment,
        pending: Option<FormatSet>,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        let Some(RichSelectionKind::Gap(gap)) =
            self.state.selection.as_ref().map(crate::rich_content::RichSelection::kind)
        else {
            return Err(RichSelectionError::TargetKind.into());
        };
        crate::rich_content::gap::resolve_gap(&self.state.document, gap.position())?;
        if self.state.document.block_path(paragraph).is_some() {
            return Err(RichLocalSessionError::AtomIdentityReuse);
        }
        let draft =
            RichBlockDraft::paragraph(paragraph, &fragment).map_err(RichActionError::from)?;
        let position = gap.position().clone();
        let action = InsertBlocks::capture(&self.state.document, &position, vec![draft])?;
        let point = RichTextPoint::new(paragraph.clone(), fragment.utf16_len(), Affinity::After);
        self.dispatch_with_pending_formats(
            snapshot,
            &[RichAction::InsertBlocks(action)],
            RichSelectionUpdate::Set(Some(RichSelectionKind::TextRange {
                anchor: point.clone(),
                focus: point,
            })),
            RichPendingFormatsUpdate::Set(pending),
        )
    }

    /// Typing at a gap: [`Self::insert_text_at_gap`] that starts a typing-v1
    /// burst, so later caret typing joins it and one Undo removes the paragraph
    /// and the typed run. Empty text publishes nothing.
    /// # Errors
    /// As [`Self::insert_text_at_gap`], plus disabled typing history.
    pub fn insert_typing_text_at_gap(
        &mut self,
        snapshot: &RichLocalSnapshot,
        paragraph: &BlockId,
        text: &str,
        clock_ms: u64,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        if !self.typing_history_enabled() {
            return Err(RichLocalSessionError::TypingHistoryDisabled);
        }
        if text.is_empty() {
            return Ok(RichLocalOutcome::Unchanged);
        }
        let outcome = self.insert_text_at_gap(snapshot, paragraph, text)?;
        if outcome == RichLocalOutcome::ContentCommitted {
            self.typing_after(false, Kind::Insert, clock_ms, FormatSet::default(), separator(text));
        }
        Ok(outcome)
    }

    /// Flow movement with gap stops (`navigate_flow_with_gaps`); selection only.
    /// # Errors
    /// Stale/foreign observations or an invalid source proof leave all fields intact.
    pub fn navigate_flow_with_gaps(
        &mut self,
        snapshot: &RichLocalSnapshot,
        movement: FlowMove,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        let Some(selection) = self.state.selection.as_ref() else {
            return Ok(RichLocalOutcome::Unchanged);
        };
        match navigate_flow_with_gaps(&self.state.document, selection, movement)? {
            FlowNavigationOutcome::Moved(selection) => {
                self.set_selection(snapshot, Some(selection.kind().clone()))
            }
            FlowNavigationOutcome::NotApplicable | FlowNavigationOutcome::Boundary(_) => {
                Ok(RichLocalOutcome::Unchanged)
            }
        }
    }

    /// Backspace (`Before`) or Delete (`After`) at a gap: select the visible atom
    /// on that side. Nothing is ever deleted; with no atom there, nothing changes.
    /// # Errors
    /// Stale observations or a gap that is no longer valid leave all fields intact.
    pub fn select_gap_neighbour(
        &mut self,
        snapshot: &RichLocalSnapshot,
        movement: FlowMove,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        let Some(RichSelectionKind::Gap(gap)) =
            self.state.selection.as_ref().map(crate::rich_content::RichSelection::kind)
        else {
            return Ok(RichLocalOutcome::Unchanged);
        };
        match gap_neighbour_atom(&self.state.document, gap, movement)? {
            Some(atom) => self.set_selection(snapshot, Some(RichSelectionKind::Node(atom))),
            None => Ok(RichLocalOutcome::Unchanged),
        }
    }
}
