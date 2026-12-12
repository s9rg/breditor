//! Rich V6 slice 4: table and cell presentation over native coverage (one Undo step).
use super::support::{checked, dispatch};
use crate::{BreditorError, rich_editor::error};
use breditor_core::{
    codec::decode_rich_table_presentation_command,
    rich_content::{
        RichLocalOutcome, RichLocalSession, RichLocalSnapshot,
        actions::{RichAction, SetTablePresentation},
    },
};

/// `{verticalAlign?, fill?, padding?}` (token or null) on the covered cells.
pub(super) fn cells(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let patch = decode_rich_table_presentation_command(owner.context(), true, input)
        .map_err(|_| error::rejected("breditor_rich.table_presentation_intent"))?;
    let document = owner.state().document();
    let selection = owner.state().selection().ok_or(super::invalid())?;
    let (table, covered) = checked(SetTablePresentation::covered_cells(document, selection))?;
    let action = checked(SetTablePresentation::capture_cells(document, &table, &covered, &patch))?;
    dispatch(owner, observation, RichAction::SetTablePresentation(action))
}

/// `{captionSide?, border?, background?, width?}` (token or null) on the covered table.
pub(super) fn table(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let patch = decode_rich_table_presentation_command(owner.context(), false, input)
        .map_err(|_| error::rejected("breditor_rich.table_presentation_intent"))?;
    let document = owner.state().document();
    let selection = owner.state().selection().ok_or(super::invalid())?;
    let table = checked(SetTablePresentation::covered_table(document, selection))?;
    let action = checked(SetTablePresentation::capture_table(document, &table, &patch))?;
    dispatch(owner, observation, RichAction::SetTablePresentation(action))
}
