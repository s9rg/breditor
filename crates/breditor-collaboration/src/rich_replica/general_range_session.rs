//! Dedicated semantic-entry publication and replay; original command execution is unchanged.
use super::{
    PendingFormatsUpdate, RichReplica, SelectionUpdate,
    actions::{PasteCarriedNotes, ReplaceGeneralTextRangeV1},
    history_metadata::Recipe,
    session::{Entry, effects},
};
use crate::{Error, register::Stamp};
use breditor_core::rich_content::RichDocument;

impl RichReplica {
    pub(super) fn apply_general_range_with_state(
        &mut self,
        action: ReplaceGeneralTextRangeV1,
        notes: Option<PasteCarriedNotes>,
        selection_update: SelectionUpdate,
        pending_update: PendingFormatsUpdate,
        expected: &RichDocument,
        typing: Option<super::typing_history::Request>,
    ) -> Result<bool, Error> {
        self.require_writable()?;
        if !self.general_ranges_enabled() {
            return Err(Error::Contract("general semantic history required"));
        }
        let mut candidate = self.staged()?;
        // The plan was made against this same state, so this records whether it could
        // have consulted lifted anchors.
        let lowering =
            super::actions::Lowering::of(&[], super::placement::lifting_active(&candidate.doc)?);
        let before = candidate.doc.oplog_vv();
        let before_ui = candidate.journal.ui.clone();
        let history_key = candidate.execute_general_range(
            &action,
            notes.as_ref(),
            &selection_update,
            &pending_update,
            Some(expected),
            false,
        )?;
        let expected = effects(&candidate.doc, &before)?;
        let after_ui = candidate.journal.ui.clone();
        candidate.journal.record(Entry::GeneralRangeV1 {
            action,
            notes,
            selection_update,
            pending_update,
            before_ui,
            after_ui,
            history_key,
            expected,
            lowering: lowering.revision(),
        });
        if let Some(request) = typing {
            candidate.typing_after(request)?;
        }
        self.adopt(candidate)?;
        Ok(true)
    }
    pub(super) fn execute_general_range(
        &mut self,
        action: &ReplaceGeneralTextRangeV1,
        notes: Option<&PasteCarriedNotes>,
        selection: &SelectionUpdate,
        pending: &PendingFormatsUpdate,
        expected: Option<&RichDocument>,
        keep_open: bool,
    ) -> Result<String, Error> {
        if !self.general_ranges_enabled() {
            return Err(Error::Contract("general semantic replay family required"));
        }
        self.refresh_document()?;
        let source = self.document.clone();
        let plan = action.plan(&self.codec, &source)?;
        let before_ui = self.journal.ui.clone();
        let before_selection = self.selection_for_mapping()?;
        let stamp = Stamp::next(&self.doc)?;
        let before_preparation = self.doc.state_frontiers();
        self.undo.pause();
        action.prepare(&self.doc, &plan)?;
        if let Some(notes) = notes {
            notes.prepare(&self.doc)?;
        }
        self.doc.commit();
        self.undo.resume();
        if self.reviewed_history.is_some() {
            let prepared: loro_internal::undo::DiffBatch =
                self.doc.diff(&before_preparation, &self.doc.state_frontiers())?.into();
            self.reviewed_external(&prepared)?;
        }
        self.refresh_document()?;
        if self.document.document() != source.document() {
            return Err(Error::Contract("general preparation changed visible source"));
        }
        let history_key = stamp.key();
        let meta = self.journal.ui.engine_meta(&self.doc, &history_key)?;
        let mut marker = loro::UndoItemMeta::new();
        marker.set_value(history_key.clone().into());
        self.metadata.lock().push = marker;
        let frontier = self.doc.state_frontiers();
        let undo_count = self.undo.undo_count();
        self.undo.group_start()?;
        action.apply(&self.doc, &self.codec, &self.document, stamp, &plan)?;
        self.doc.commit();
        self.refresh_document()?;
        if expected.is_some_and(|expected| self.document.document() != expected.document()) {
            return Err(Error::Contract("general semantic lowering differs from native preview"));
        }
        if let Some(notes) = notes {
            notes.apply(&self.doc, &self.codec, &self.document, Stamp::next(&self.doc)?)?;
            self.doc.commit();
            self.refresh_document()?;
        }
        if !keep_open {
            self.undo.group_end();
        }
        if self.undo.undo_count() == undo_count {
            return Err(Error::Contract("general semantic edit created no history"));
        }
        self.cursors.authored(history_key.clone(), frontier, self.doc.state_frontiers(), meta)?;
        self.history_keys.authored(history_key.clone());
        self.journal.ui.normalize(&self.doc, &self.document, before_selection.as_ref())?;
        self.journal.ui.after(&self.codec, &self.doc, &self.document, selection, pending)?;
        self.recipes.insert(
            history_key.clone(),
            Recipe { before: before_ui, after: self.journal.ui.clone() },
        );
        self.record_reviewed_local(&history_key, false)?;
        Ok(history_key)
    }
}
