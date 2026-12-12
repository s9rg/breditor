//! Strict V6 inline bookmark intent over the native selection (mark or unmark).
use crate::{BreditorError, rich_editor::error};
use breditor_core::{
    codec::decode_rich_bookmark_anchor_command,
    rich_content::{RichLocalOutcome, RichLocalSession, RichLocalSnapshot},
};
pub(super) fn execute(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let name = decode_rich_bookmark_anchor_command(owner.context(), input)
        .map_err(|_| error::rejected("breditor_rich.bookmark_anchor_intent"))?;
    owner.set_bookmark_anchor(observation, name.as_ref()).map_err(|e| error::session(&e))
}
