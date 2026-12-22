//! Internal export/restore boundary with complete local history replay.
//!
//! Export and restore replay one boundary document at a time, so compact live
//! history never materializes every boundary at once.

use super::{
    RichLocalSession, RichLocalSessionError, RichLocalState,
    history_delta::{Direction, HistoryDelta},
    history_entry::{HistoryBoundary, RichHistoryEntry},
    local_rewrite::LocalRewrite,
};
use crate::{
    document::FormatSet,
    rich_content::{RichDocument, RichSelectionKind},
    session::HistoryCapacity,
    state::{EditorContext, Revision},
};
use std::sync::Arc;

#[derive(Clone, Debug)]
pub(crate) struct Metadata {
    pub(crate) selection: Option<RichSelectionKind>,
    pub(crate) pending: Option<FormatSet>,
    pub(crate) revision: Revision,
}

impl Metadata {
    pub(crate) fn from_state(state: &RichLocalState) -> Self {
        // New state fields require explicit durability classification here.
        let RichLocalState { document: _, selection, pending_formats, revision } = state;
        Self {
            selection: selection.as_ref().map(|value| value.kind().clone()),
            pending: pending_formats.clone(),
            revision: *revision,
        }
    }
    fn state(
        self,
        context: &EditorContext,
        document: RichDocument,
    ) -> Result<RichLocalState, RichLocalSessionError> {
        RichLocalState::try_new(context, document, self.selection, self.pending, self.revision)
    }
}

/// How one checkpoint entry reaches its after boundary from its before boundary.
#[derive(Clone)]
pub(crate) enum Recipe {
    /// A decoded complete branch recipe.
    Rewrite(LocalRewrite),
    /// A compact live-history change; encoders derive the branch recipe by replay.
    Delta(HistoryDelta),
}

#[derive(Clone)]
pub(crate) struct Entry {
    pub(crate) before: Metadata,
    pub(crate) after: Metadata,
    pub(crate) recipe: Recipe,
}

#[derive(Clone)]
pub(crate) struct Checkpoint {
    pub(crate) base: RichDocument,
    pub(crate) base_metadata: Metadata,
    pub(crate) entries: Vec<Entry>,
    pub(crate) current: Metadata,
    pub(crate) cursor: usize,
    pub(crate) capacity: HistoryCapacity,
}

/// One replayed checkpoint entry with its exact neighboring documents.
pub(crate) struct ReplayStep<'a> {
    pub(crate) entry: &'a Entry,
    pub(crate) before: RichDocument,
    pub(crate) after: RichDocument,
    pub(crate) rewrite: LocalRewrite,
}

/// Sequential replay from the base, keeping one boundary document at a time.
///
/// Encoders use this so that a checkpoint of compact live history never holds
/// every boundary document (or every complete branch copy) at once.
pub(crate) struct Replay<'a> {
    context: &'a EditorContext,
    entries: std::slice::Iter<'a, Entry>,
    document: RichDocument,
}

impl<'a> Iterator for Replay<'a> {
    type Item = Result<ReplayStep<'a>, RichLocalSessionError>;

    fn next(&mut self) -> Option<Self::Item> {
        let entry = self.entries.next()?;
        let before = self.document.clone();
        let step = match &entry.recipe {
            Recipe::Rewrite(rewrite) => rewrite
                .apply(self.context, &before)
                .map(|after| ReplayStep { entry, before, after, rewrite: rewrite.clone() }),
            Recipe::Delta(delta) => {
                delta.apply(self.context, &before, Direction::Redo).and_then(|after| {
                    // The encoded branch recipe must replay exactly in both directions.
                    let rewrite = LocalRewrite::between(&before, &after);
                    if rewrite.apply(self.context, &before)?.document() != after.document() {
                        return Err(RichLocalSessionError::HistoryMismatch);
                    }
                    Ok(ReplayStep { entry, before, after, rewrite })
                })
            }
        };
        if let Ok(step) = &step {
            self.document = step.after.clone();
        } else {
            self.entries = [].iter();
        }
        Some(step)
    }
}

impl Checkpoint {
    /// Replay every entry from the base under the active context.
    pub(crate) fn replay<'a>(&'a self, context: &'a EditorContext) -> Replay<'a> {
        Replay { context, entries: self.entries.iter(), document: self.base.clone() }
    }
}

impl RichLocalSession {
    pub(crate) fn durable_checkpoint(&self) -> Result<Checkpoint, RichLocalSessionError> {
        // Rebuild the base by exact Undo replay from the live document.
        let mut base = self.state.document.clone();
        for entry in self.entries[..self.cursor].iter().rev() {
            base = entry.undo(&self.context, &base)?;
        }
        let base_metadata = self
            .entries
            .first()
            .map_or_else(|| Metadata::from_state(&self.state), |entry| entry.before.metadata());
        let entries = self
            .entries
            .iter()
            .map(|entry| Entry {
                before: entry.before.metadata(),
                after: entry.after.metadata(),
                recipe: Recipe::Delta(entry.delta.clone()),
            })
            .collect();
        Ok(Checkpoint {
            base,
            base_metadata,
            entries,
            current: Metadata::from_state(&self.state),
            cursor: self.cursor,
            capacity: self.capacity,
        })
    }

    pub(crate) fn restore_checkpoint(
        context: EditorContext,
        checkpoint: Checkpoint,
    ) -> Result<Self, RichLocalSessionError> {
        let records = checkpoint.entries.len();
        let (cursor, capacity) = (checkpoint.cursor, checkpoint.capacity);
        if records > capacity.as_usize() || cursor > records {
            return Err(RichLocalSessionError::HistoryMismatch);
        }
        let base = checkpoint.base_metadata.clone().state(&context, checkpoint.base.clone())?;
        let mut revision = base.revision;
        let mut boundary = base.document.clone();
        let mut entries = Vec::with_capacity(records);
        for (index, step) in checkpoint.replay(&context).enumerate() {
            let ReplayStep { entry, before: document, after: next, rewrite } = step?;
            let Entry { before, after, recipe } = entry;
            if before.revision < revision || after.revision != before.revision.successor()? {
                return Err(RichLocalSessionError::HistoryMismatch);
            }
            let before = before.clone().state(&context, document.clone())?;
            let after = after.clone().state(&context, next.clone())?;
            if rewrite.inverse().apply(&context, &next)?.document() != document.document() {
                return Err(RichLocalSessionError::HistoryMismatch);
            }
            let delta = match recipe {
                Recipe::Rewrite(_) => HistoryDelta::between(&document, &next),
                Recipe::Delta(delta) => delta.clone(),
            };
            revision = after.revision;
            entries.push(RichHistoryEntry {
                before: HistoryBoundary::of(&before),
                after: HistoryBoundary::of(&after),
                delta,
            });
            if index + 1 == cursor {
                boundary = next;
            }
        }
        if checkpoint.current.revision < revision {
            return Err(RichLocalSessionError::HistoryMismatch);
        }
        let state = checkpoint.current.state(&context, boundary)?;
        Ok(Self {
            context,
            state,
            entries,
            cursor,
            capacity,
            token: Arc::new(()),
            read_only: false,
            read_only_revision: None,
            restricted: None,
            general_html: crate::rich_content::RichGeneralHtmlPolicy::default(),
            custom_blocks: None,
            typing_history: None,
            carried_notes: None,
            probe: super::history_probe::RichHistoryProbe::default(),
            encoded_size: crate::codec::DocumentV2SizeMemo::default(),
        })
    }
}
