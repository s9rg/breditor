//! Rich V6 slice 6: set one explicit image's layout (one Undo step).
use super::support::{checked, dispatch};
use crate::{BreditorError, rich_editor::error};
use breditor_core::{
    codec::decode_rich_image_layout_command,
    rich_content::{
        RichLocalOutcome, RichLocalSession, RichLocalSnapshot,
        actions::{RichAction, SetImageLayout},
    },
};

/// `{"image": id, "layout": "block"|"wrap-start"|"wrap-end"|"inline"}`.
pub(super) fn execute(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let (image, layout) = decode_rich_image_layout_command(owner.context(), input)
        .map_err(|_| error::rejected("breditor_rich.image_layout_intent"))?;
    let action = checked(SetImageLayout::capture(owner.state().document(), &image, layout))?;
    dispatch(owner, observation, RichAction::SetImageLayout(action))
}
