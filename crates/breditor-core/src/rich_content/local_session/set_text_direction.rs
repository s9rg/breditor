//! V6 per-run text direction over the native selection, through selection formatting.
use super::{RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichLocalSnapshot};
use crate::rich_content::{
    RichSelectionFormatChange, RichTextDirection, RichTextDirectionError, actions::RichActionError,
};
impl RichLocalSession {
    /// Set (`Some`) or clear (`None`) the explicit text direction of the current selection.
    ///
    /// This is exactly one native selection-format change of the valued
    /// `breditor/text-direction` format: a range replaces every selected
    /// character's direction in one history group (unselected text keeps its
    /// value), and a caret changes pending typing formats only. Block direction,
    /// text language and every other format are untouched.
    /// # Errors
    /// Stale or foreign observation, read-only owner, a non-V6 context, a missing
    /// or code selection and every resource/admission failure are atomic.
    pub fn set_text_direction(
        &mut self,
        snapshot: &RichLocalSnapshot,
        direction: Option<RichTextDirection>,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        if !self.context.schema().supports_rich_text_direction() {
            return Err(RichActionError::from(RichTextDirectionError::Profile).into());
        }
        let change = match direction {
            Some(direction) => RichSelectionFormatChange::Set(direction.format()),
            // A removal carries one complete admitted literal of the kind; its value is irrelevant.
            None => RichSelectionFormatChange::Remove(RichTextDirection::Ltr.format()),
        };
        self.change_selection_formats(snapshot, &[change])
    }
}
