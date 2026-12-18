//! One exact local history unit with retained before/after logical selections.
//!
//! Entries keep boundary metadata and a compact change, never whole boundary
//! documents. Undo and Redo rebuild each boundary from the live document.

use super::{
    RichLocalSessionError, RichLocalState,
    durable::Metadata,
    history_delta::{Direction, HistoryDelta},
};
use crate::{
    document::{DocumentSummary, FormatSet},
    rich_content::{RichDocument, RichSelectionKind},
    state::{EditorContext, Revision},
};

/// Exact logical state at one side of an entry, without its document.
#[derive(Debug)]
pub(super) struct HistoryBoundary {
    pub(super) selection: Option<RichSelectionKind>,
    pub(super) pending_formats: Option<FormatSet>,
    pub(super) revision: Revision,
    // Cached document measurements: a cheap exactness check on every rebuild.
    summary: DocumentSummary,
}

impl HistoryBoundary {
    pub(super) fn of(state: &RichLocalState) -> Self {
        // New state fields require explicit history classification here.
        let RichLocalState { document, selection, pending_formats, revision } = state;
        Self {
            selection: selection.as_ref().map(|value| value.kind().clone()),
            pending_formats: pending_formats.clone(),
            revision: *revision,
            summary: *document.document().summary(),
        }
    }
    pub(super) fn metadata(&self) -> Metadata {
        Metadata {
            selection: self.selection.clone(),
            pending: self.pending_formats.clone(),
            revision: self.revision,
        }
    }
    fn check(&self, document: &RichDocument) -> Result<(), RichLocalSessionError> {
        if document.document().summary() != &self.summary {
            return Err(RichLocalSessionError::HistoryMismatch);
        }
        Ok(())
    }
}

#[derive(Debug)]
pub(super) struct RichHistoryEntry {
    pub(super) before: HistoryBoundary,
    pub(super) after: HistoryBoundary,
    pub(super) delta: HistoryDelta,
}

impl RichHistoryEntry {
    pub(super) fn new(before: &RichLocalState, after: &RichLocalState) -> Self {
        Self {
            before: HistoryBoundary::of(before),
            after: HistoryBoundary::of(after),
            delta: HistoryDelta::between(&before.document, &after.document),
        }
    }
    /// Rebuild the before document from this entry's exact after document.
    pub(super) fn undo(
        &self,
        context: &EditorContext,
        document: &RichDocument,
    ) -> Result<RichDocument, RichLocalSessionError> {
        self.after.check(document)?;
        let document = self.delta.apply(context, document, Direction::Undo)?;
        self.before.check(&document)?;
        Ok(document)
    }
    /// Rebuild the after document from this entry's exact before document.
    pub(super) fn redo(
        &self,
        context: &EditorContext,
        document: &RichDocument,
    ) -> Result<RichDocument, RichLocalSessionError> {
        self.before.check(document)?;
        let document = self.delta.apply(context, document, Direction::Redo)?;
        self.after.check(&document)?;
        Ok(document)
    }
}
