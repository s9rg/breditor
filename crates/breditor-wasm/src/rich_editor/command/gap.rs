//! Gap cursor commands (docs/RICH_GAP_CURSOR.md): movement with gap stops,
//! paragraph creation at a gap and Backspace/Delete neighbour selection.
use super::{
    flow_direction::Direction,
    support::{checked, decode},
};
use crate::{
    BreditorError,
    rich_editor::{error, selection::decimal},
};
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
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Typing {
    paragraph: String,
    text: String,
    #[serde(deserialize_with = "decimal")]
    clock_ms: u64,
}
pub(super) fn insert_typing_text(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: Typing = decode(input)?;
    let id = checked(BlockId::try_new(record.paragraph))?;
    owner
        .insert_typing_text_at_gap(observation, &id, &record.text, record.clock_ms)
        .map_err(|value| error::session(&value))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Paste {
    paragraph: String,
    clipboard_json: String,
}
pub(super) fn paste_text(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: Paste = decode(input)?;
    let id = checked(BlockId::try_new(record.paragraph))?;
    let fragment = super::support::admitted(
        breditor_core::codec::RichClipboardJsonCodec::new(owner.context().clone())
            .decode(&record.clipboard_json),
    )?;
    let text = super::support::admitted(fragment.text_fragment(owner.context()))?;
    owner.paste_text_at_gap(observation, &id, &text).map_err(|value| error::session(&value))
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
