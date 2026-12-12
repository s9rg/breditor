//! Rich V6 slice 5: mark the covered table as a data or layout table (one Undo step).
use super::support::{checked, dispatch};
use crate::{BreditorError, rich_editor::error};
use breditor_core::{
    codec::decode_rich_table_role_command,
    rich_content::{
        RichLocalOutcome, RichLocalSession, RichLocalSnapshot,
        actions::{RichAction, SetTablePresentation, SetTableRole},
    },
};

/// `{"role":"data"|"layout"}` on the covered table; layout also clears header cells.
pub(super) fn execute(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let role = decode_rich_table_role_command(owner.context(), input)
        .map_err(|_| error::rejected("breditor_rich.table_role_intent"))?;
    let document = owner.state().document();
    let selection = owner.state().selection().ok_or(super::invalid())?;
    let table = checked(SetTablePresentation::covered_table(document, selection))?;
    let action = checked(SetTableRole::capture(document, &table, role))?;
    dispatch(owner, observation, RichAction::SetTableRole(action))
}
