//! Move or copy a text range into fresh blocks at a gap as one undo group
//! (inline drag-and-drop onto the gap cursor; contract in core `local_session/drop_text_at_gap.rs`).
use super::{
    clipboard_ids::Allocation,
    drafts::PositionRecord,
    support::decode,
};
use crate::{
    BreditorError,
    rich_editor::{error, selection::SelectionRecord},
};
use breditor_core::rich_content::{
    RichLocalOutcome, RichLocalSession, RichLocalSnapshot, RichTextDropEffect,
};
use serde::Deserialize;
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum Effect {
    Move,
    Copy,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Record {
    source: SelectionRecord,
    position: PositionRecord,
    effect: Effect,
    allocation: Allocation,
}
pub(super) fn execute(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: Record = decode(input)?;
    let effect = match record.effect {
        Effect::Move => RichTextDropEffect::Move,
        Effect::Copy => RichTextDropEffect::Copy,
    };
    owner
        .drop_text_at_gap(
            observation,
            record.source.into_kind()?,
            &record.position.position()?,
            effect,
            &mut record.allocation.allocator()?,
        )
        .map_err(|value| error::session(&value))
}
