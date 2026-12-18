//! Infallible publication after every content/UI/inverse/history preflight succeeds.
use super::{RichLocalOutcome, RichLocalSession, RichLocalState, history_entry::RichHistoryEntry};

impl RichLocalSession {
    pub(super) fn commit_content(
        &mut self,
        candidate: RichLocalState,
    ) -> Result<RichLocalOutcome, super::RichLocalSessionError> {
        self.require_restricted(&candidate.document)?;
        // Growth-only: a saved document above the limit still loads and edits, and undo, redo and
        // restore replay never commit here, so only new edits that add images are refused.
        let images = candidate.document.image_ids().len();
        if images > crate::rich_content::RICH_MAX_DOCUMENT_IMAGES
            && images > self.state.document.image_ids().len()
        {
            return Err(super::RichLocalSessionError::ImageLimit);
        }
        // Only the changed part of the edited branch is retained, never whole documents.
        let entry = RichHistoryEntry::new(&self.state, &candidate);
        if let Some(history) = &mut self.typing_history {
            history.append(self.cursor, self.capacity.as_usize());
        }
        self.entries.truncate(self.cursor);
        if self.capacity.get() == 0 {
            self.entries.clear();
            self.cursor = 0;
        } else {
            self.entries.push(entry);
            if self.entries.len() > self.capacity.as_usize() {
                self.entries.remove(0);
            }
            self.cursor = self.entries.len();
        }
        self.probe.commits = self.probe.commits.wrapping_add(1);
        self.publish(candidate);
        Ok(RichLocalOutcome::ContentCommitted)
    }
}
