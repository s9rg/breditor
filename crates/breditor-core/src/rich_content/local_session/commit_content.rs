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
        self.require_encoded_size(&candidate)?;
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

    /// Growth-only, like the image count: the committed document must stay readable and savable
    /// as Document V2 JSON within the host's encoded byte limit. An edit that keeps or shrinks a
    /// document already above it is admitted. Undo, Redo and restore replay never commit here.
    fn require_encoded_size(
        &mut self,
        candidate: &RichLocalState,
    ) -> Result<(), super::RichLocalSessionError> {
        let maximum = u64::try_from(self.context.limits().max_json_bytes()).unwrap_or(u64::MAX);
        let current = self.encoded_size.measure(self.state.document.document());
        let next = self.encoded_size.measure(candidate.document.document());
        if next > maximum && next > current {
            // Keep the memo on the published document rather than the refused one.
            self.encoded_size.measure(self.state.document.document());
            return Err(super::RichLocalSessionError::EncodedSizeLimit);
        }
        Ok(())
    }
}
