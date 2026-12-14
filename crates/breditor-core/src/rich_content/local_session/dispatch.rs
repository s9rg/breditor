//! Atomic content/selection/history publication through one exclusive rich owner.

use super::{
    RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichLocalSnapshot, RichLocalState,
    RichPendingFormatsUpdate, RichSelectionUpdate,
};
use crate::rich_content::{
    RichSelection, RichSelectionKind,
    actions::{RichAction, apply_batch},
};

impl RichLocalSession {
    /// Dispatch one complete captured group against its exact observed publication.
    ///
    /// A content group is one undo unit. Selection-only publication retains redo;
    /// no-ops leave the owner token, revision and all history branches unchanged.
    ///
    /// # Errors
    /// Rejects stale/foreign observations, late action failures, invalid selection
    /// mapping/update or revision overflow before changing any owner field.
    pub fn dispatch(
        &mut self,
        snapshot: &RichLocalSnapshot,
        actions: &[RichAction],
        selection_update: RichSelectionUpdate,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.dispatch_with_pending_formats(
            snapshot,
            actions,
            selection_update,
            RichPendingFormatsUpdate::Map,
        )
    }

    /// Publish one complete content/selection/typing-state group, with explicit pending-format policy.
    ///
    /// # Errors
    /// Rejects stale observations, failed actions, invalid final selections/formats or revision overflow.
    pub fn dispatch_with_pending_formats(
        &mut self,
        snapshot: &RichLocalSnapshot,
        actions: &[RichAction],
        selection_update: RichSelectionUpdate,
        pending_update: RichPendingFormatsUpdate,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        if !actions.is_empty() || !matches!(pending_update, RichPendingFormatsUpdate::Map) {
            self.require_writable()?;
        }
        let explicit_pending = matches!(pending_update, RichPendingFormatsUpdate::Set(_));
        // V6 clipboard: notes a paste carried join the container after the pasted content,
        // in the same history unit.
        // Only the notes the pasted result references join: a paste that dropped a
        // reference (a plain-text target, a narrowed span) adds no unreferenced note.
        let mut actions = std::borrow::Cow::Borrowed(actions);
        if let Some(notes) = (!actions.is_empty()).then(|| self.carried_notes.take()).flatten() {
            let pasted = apply_batch(&self.context, &self.state.document, &actions)?;
            let base = pasted.as_ref().map_or(&self.state.document, |edit| edit.document());
            let notes = referenced_carried(base, notes.for_body(base)?);
            if let Some(action) = crate::rich_content::actions::InsertNote::carried(base, &notes)? {
                actions.to_mut().push(RichAction::InsertNote(action));
            }
        }
        let actions = actions.as_ref();
        let edit = apply_batch(&self.context, &self.state.document, actions)?;
        let document = edit
            .as_ref()
            .map_or_else(|| self.state.document.clone(), |edit| edit.document().clone());
        let selection = match selection_update {
            RichSelectionUpdate::Set(kind) => {
                kind.map(|kind| RichSelection::try_new(&document, kind)).transpose()?
            }
            RichSelectionUpdate::Map => match (&edit, &self.state.selection) {
                (Some(edit), Some(selection)) => edit.map_selection(selection)?.into_selection(),
                _ => self.state.selection.clone(),
            },
        };
        let pending_formats = match pending_update {
            // A V4 mention is never a pending typing style.
            RichPendingFormatsUpdate::Set(formats) => {
                formats.map(|formats| crate::rich_content::mention::without_uninherited(&formats))
            }
            RichPendingFormatsUpdate::Map => super::typing_state::mapped(
                &self.state,
                &document,
                selection.as_ref(),
                edit.as_ref(),
            ),
        };
        super::typing_state::validate(
            &self.context,
            &document,
            selection.as_ref(),
            pending_formats.as_ref(),
        )?;
        if explicit_pending {
            self.require_restricted_selection(
                &document,
                selection.as_ref().map(RichSelection::kind),
            )?;
        }
        let content_changed = document.document() != self.state.document.document();
        if !content_changed
            && selection == self.state.selection
            && pending_formats == self.state.pending_formats
        {
            return Ok(RichLocalOutcome::Unchanged);
        }
        let selection_changed = selection != self.state.selection;
        let candidate = RichLocalState {
            document,
            selection,
            pending_formats,
            revision: self.state.revision.successor()?,
        };
        if !content_changed {
            self.publish(candidate);
            return Ok(if selection_changed {
                RichLocalOutcome::SelectionOnly
            } else {
                RichLocalOutcome::TypingStateOnly
            });
        }
        let edit = edit.ok_or(RichLocalSessionError::HistoryMismatch)?;
        let inverse = edit.into_parts().1;
        self.commit_content(
            candidate,
            super::history_recipe::HistoryRecipe::Actions(actions.to_vec()),
            super::history_recipe::HistoryRecipe::Actions(inverse),
        )
    }

    /// Validate and publish only logical selection; this does not create user undo.
    ///
    /// # Errors
    /// Rejects stale observations, invalid targets or revision overflow atomically.
    pub fn set_selection(
        &mut self,
        snapshot: &RichLocalSnapshot,
        kind: Option<RichSelectionKind>,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.dispatch(snapshot, &[], RichSelectionUpdate::Set(kind))
    }
}

/// The carried notes that `document`'s content (outside its notes container) references,
/// directly or through other carried notes, in carried order.
fn referenced_carried(
    document: &crate::rich_content::RichDocument,
    carried: Vec<crate::document::NodeRef>,
) -> Vec<crate::document::NodeRef> {
    use crate::rich_content::notes;
    let root = document.document().root();
    let mut wanted: std::collections::BTreeSet<String> = root
        .as_element()
        .map(|element| {
            element
                .children()
                .iter()
                .filter(|node| {
                    node.as_element()
                        .is_none_or(|element| element.kind().as_str() != notes::RICH_NOTES_KIND)
                })
                .flat_map(notes::references)
                .map(|reference| reference.id().to_owned())
                .collect()
        })
        .unwrap_or_default();
    let id = |note: &crate::document::NodeRef| {
        note.as_element().and_then(notes::note_of).map(|(id, _)| id.to_owned())
    };
    loop {
        let before = wanted.len();
        for note in &carried {
            if id(note).is_some_and(|id| wanted.contains(&id)) {
                wanted.extend(notes::references(note).into_iter().map(|r| r.id().to_owned()));
            }
        }
        if wanted.len() == before {
            break;
        }
    }
    carried.into_iter().filter(|note| id(note).is_some_and(|id| wanted.contains(&id))).collect()
}
