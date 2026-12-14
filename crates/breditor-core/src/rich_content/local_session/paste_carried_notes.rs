//! Rich V6 clipboard notes (slice 18): one paste adds the notes its clipboard carried.
use super::RichLocalSession;
use crate::rich_content::{CausalStamp, RichClipboardError, RichClipboardFragment};

impl RichLocalSession {
    /// Run one paste of `clipboard`: `paste` receives the content without its carried notes
    /// (references renamed where a carried note id collides) and its dispatch adds the notes
    /// in the same Undo step. A clipboard without notes runs `paste` unchanged.
    ///
    /// `merge_stamp` is the paste's host-supplied merge priority (`None` for a paste that
    /// allocates no identities): a carried note whose body holds a merged table needs it.
    /// Under restricted editing the notes container is protected content, so carried notes
    /// never join and the pasted references stay dangling, as in shared paste.
    /// # Errors
    /// A malformed carried container refuses before `paste` runs; `paste`'s own result is
    /// returned inside.
    pub fn paste_carrying_notes<T>(
        &mut self,
        clipboard: &RichClipboardFragment,
        merge_stamp: Option<CausalStamp>,
        paste: impl FnOnce(&mut Self, &RichClipboardFragment) -> T,
    ) -> Result<T, RichClipboardError> {
        let (content, notes) = clipboard.split_notes_for_local_paste(
            &self.context,
            &self.state.document,
            merge_stamp,
            self.restricted.is_none(),
        )?;
        self.carried_notes = notes;
        let result = paste(self, &content);
        self.carried_notes = None;
        Ok(result)
    }
}
