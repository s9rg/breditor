//! Strict bounded V4 list numbering intent on one explicit ordered list, and the rich V6
//! list markers (bullet marker, item ordinal).
use super::support::{checked, dispatch};
use crate::{BreditorError, rich_editor::error};
use breditor_core::{
    codec::{
        decode_rich_bullet_style_command, decode_rich_list_item_value_command,
        decode_rich_list_numbering_command,
    },
    rich_content::{
        RichLocalOutcome, RichLocalSession, RichLocalSnapshot,
        actions::{RichAction, SetBulletStyle, SetListItemValue, SetListNumbering},
    },
};
pub(super) fn execute(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let (list, patch) = decode_rich_list_numbering_command(owner.context(), input)
        .map_err(|_| error::rejected("breditor_rich.list_numbering_intent"))?;
    let action = checked(SetListNumbering::capture(owner.state().document(), &list, &patch))?;
    dispatch(owner, observation, RichAction::SetListNumbering(action))
}
pub(super) fn execute_bullet_style(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let (list, style) = decode_rich_bullet_style_command(owner.context(), input)
        .map_err(|_| error::rejected("breditor_rich.list_numbering_intent"))?;
    let action = checked(SetBulletStyle::capture(owner.state().document(), &list, style))?;
    dispatch(owner, observation, RichAction::SetBulletStyle(action))
}
pub(super) fn execute_item_value(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let (item, value) = decode_rich_list_item_value_command(owner.context(), input)
        .map_err(|_| error::rejected("breditor_rich.list_numbering_intent"))?;
    let action = checked(SetListItemValue::capture(owner.state().document(), &item, value))?;
    dispatch(owner, observation, RichAction::SetListItemValue(action))
}
