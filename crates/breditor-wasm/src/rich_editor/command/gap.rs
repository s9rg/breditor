//! Gap cursor commands (docs/RICH_GAP_CURSOR.md): movement with gap stops,
//! paragraph creation at a gap and Backspace/Delete neighbour selection.
use super::{
    flow_direction::Direction,
    support::{checked, decode},
};
use crate::{BreditorError, rich_editor::error};
use breditor_core::rich_content::{BlockId, RichLocalOutcome, RichLocalSession, RichLocalSnapshot};
use serde::Deserialize;
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Movement {
    movement: Direction,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Insert {
    paragraph: String,
    text: String,
}
pub(super) fn navigate(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: Movement = decode(input)?;
    owner
        .navigate_flow_with_gaps(observation, record.movement.into())
        .map_err(|value| error::session(&value))
}
pub(super) fn insert_text(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: Insert = decode(input)?;
    let id = checked(BlockId::try_new(record.paragraph))?;
    owner
        .insert_text_at_gap(observation, &id, &record.text)
        .map_err(|value| error::session(&value))
}
pub(super) fn select_neighbour(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: Movement = decode(input)?;
    owner
        .select_gap_neighbour(observation, record.movement.into())
        .map_err(|value| error::session(&value))
}
