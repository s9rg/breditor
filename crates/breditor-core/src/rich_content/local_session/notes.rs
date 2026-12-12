//! V6 rich footnotes and endnotes (slice 18) through the exclusive local owner. Each command
//! is one history group with an exact inverse; note bodies are edited with the ordinary
//! commands inside the note.
use super::{
    RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichLocalSnapshot,
    RichSelectionUpdate,
};
use crate::{
    position::TextOffset,
    rich_content::{
        BlockId, RichBlockDraft, RichNoteError, RichNoteKind,
        actions::{ConvertNote, InsertNote, RemoveNote, RichAction, RichActionError},
    },
};

impl RichLocalSession {
    /// Create note `id` of `kind` with `body`, referenced from `start..end` of text block
    /// `block` (controls anchor one grapheme). The selection is mapped.
    /// # Errors
    /// A non-V6 context, an identity outside the grammar or already used, an empty anchor or
    /// body, grammar failures and stale/read-only owners are atomic.
    #[allow(clippy::too_many_arguments)]
    pub fn insert_note(
        &mut self,
        snapshot: &RichLocalSnapshot,
        block: &BlockId,
        start: TextOffset,
        end: TextOffset,
        kind: RichNoteKind,
        id: &str,
        body: Vec<RichBlockDraft>,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_notes()?;
        let action = InsertNote::capture(&self.state.document, block, start, end, kind, id, body)?;
        self.dispatch(snapshot, &[RichAction::InsertNote(action)], RichSelectionUpdate::Map)
    }

    /// Remove note `id` and every reference to it.
    /// # Errors
    /// A non-V6 context, an unknown identity and stale/read-only owners are atomic.
    pub fn remove_note(
        &mut self,
        snapshot: &RichLocalSnapshot,
        id: &str,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_notes()?;
        let action = RemoveNote::capture(&self.state.document, id)?;
        self.dispatch(snapshot, &[RichAction::RemoveNote(action)], RichSelectionUpdate::Map)
    }

    /// Switch note `id` and its references to `kind`.
    /// # Errors
    /// A non-V6 context, an unknown identity and stale/read-only owners are atomic.
    pub fn convert_note(
        &mut self,
        snapshot: &RichLocalSnapshot,
        id: &str,
        kind: RichNoteKind,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_notes()?;
        let action = ConvertNote::capture(&self.state.document, id, kind)?;
        self.dispatch(snapshot, &[RichAction::ConvertNote(action)], RichSelectionUpdate::Map)
    }

    fn require_notes(&self) -> Result<(), RichLocalSessionError> {
        if self.context.schema().supports_rich_notes() {
            Ok(())
        } else {
            Err(RichActionError::from(RichNoteError::Profile).into())
        }
    }
}
