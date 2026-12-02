//! Payload-redacting rich boundary diagnostics, never source text or codec reports.

use crate::BreditorError;
use breditor_core::rich_content::{
    RichLimit, RichLimitCause, RichLocalSessionError, RichSearchError,
};

pub(super) const fn rejected(code: &'static str) -> BreditorError {
    BreditorError::new(code, "the rich editor request was rejected")
}
/// The typed refusal for a supported-limit cause (see `docs/SUPPORTED_LIMITS.md`).
pub(super) const fn limit(limit: RichLimit) -> BreditorError {
    rejected(match limit {
        RichLimit::Document => "breditor_rich.document_limit",
        RichLimit::Table => "breditor_rich.table_limit",
        RichLimit::Image => "breditor_rich.image_limit",
    })
}
/// The typed limit refusal when a supported limit caused `error`, else the existing `fallback`.
pub(super) fn limit_or(error: &impl RichLimitCause, fallback: &'static str) -> BreditorError {
    error.limit_cause().map_or_else(|| rejected(fallback), limit)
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
        _ => return limit_or(error, "breditor_rich.command_rejected"),
    };
    rejected(code)
}
