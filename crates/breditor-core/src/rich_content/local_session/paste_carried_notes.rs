//! Rich V6 clipboard notes (slice 18): one paste adds the notes its clipboard carried.
use super::RichLocalSession;
use crate::rich_content::{RichClipboardError, RichClipboardFragment};

impl RichLocalSession {
    /// Run one paste of `clipboard`: `paste` receives the content without its carried notes
    /// (references renamed where a carried note id collides) and its dispatch adds the notes
    /// in the same Undo step. A clipboard without notes runs `paste` unchanged.
    /// # Errors
    /// A malformed carried container refuses before `paste` runs; `paste`'s own result is
    /// returned inside.
    pub fn paste_carrying_notes<T>(
        &mut self,
        clipboard: &RichClipboardFragment,
        paste: impl FnOnce(&mut Self, &RichClipboardFragment) -> T,
    ) -> Result<T, RichClipboardError> {
        let split = clipboard.split_notes(&self.context, &self.state.document)?;
        self.carried_notes = (!split.notes.is_empty()).then_some(split.notes);
        let result = paste(self, &split.content);
        self.carried_notes = None;
        Ok(result)
    }
}
