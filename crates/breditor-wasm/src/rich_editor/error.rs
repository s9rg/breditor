//! Payload-redacting rich boundary diagnostics, never source text or codec reports.

use crate::BreditorError;
use breditor_core::rich_content::{RichLocalSessionError, RichSearchError};

pub(super) const fn rejected(code: &'static str) -> BreditorError {
    BreditorError::new(code, "the rich editor request was rejected")
}
pub(super) fn session(error: &RichLocalSessionError) -> BreditorError {
    let code = match error {
        RichLocalSessionError::ReadOnly => "breditor_rich.read_only",
        RichLocalSessionError::Restricted => "breditor_rich.restricted",
        RichLocalSessionError::TypingHistoryDisabled => "breditor_rich.typing_history_disabled",
        RichLocalSessionError::StaleSnapshot => "breditor_rich.stale_observation",
        RichLocalSessionError::Revision(_) => "breditor_rich.revision_overflow",
        RichLocalSessionError::TriggerStep => "breditor_rich.trigger_step",
        RichLocalSessionError::CommandGroup => "breditor_rich.command_group",
        RichLocalSessionError::TextDrop(_) => "breditor_rich.text_drop",
        // Replace One on a footnote anchor (or an entity-inheriting hit) is refused by policy.
        RichLocalSessionError::Search(RichSearchError::Protected) => {
            "breditor_rich.search_protected"
        }
        _ => "breditor_rich.command_rejected",
    };
    rejected(code)
}
