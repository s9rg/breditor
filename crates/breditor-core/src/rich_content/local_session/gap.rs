//! Gap cursor editing and movement (docs/RICH_GAP_CURSOR.md).
use super::{
    RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichLocalSnapshot,
    RichPendingFormatsUpdate, RichSelectionUpdate,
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
            RichPendingFormatsUpdate::Set(Some(formats)),
        )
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
