//! Strict V6 per-run text-direction intent over the native selection (set or clear).
use crate::{BreditorError, rich_editor::error};
use breditor_core::{
    codec::decode_rich_text_direction_command,
    rich_content::{RichLocalOutcome, RichLocalSession, RichLocalSnapshot},
};
pub(super) fn execute(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let direction = decode_rich_text_direction_command(owner.context(), input)
        .map_err(|_| error::rejected("breditor_rich.text_direction_intent"))?;
    owner.set_text_direction(observation, direction).map_err(|e| error::session(&e))
}
