//! Paste a matching rich grid rectangle with fresh independent bodies and translated active merges.
use super::{
    clipboard_ids::Allocation,
    support::{admitted, decode, dispatch},
};
use crate::BreditorError;
use breditor_core::{
    codec::RichClipboardJsonCodec,
    rich_content::{
        RichClipboardFragment, RichLocalOutcome, RichLocalSession, RichLocalSnapshot,
        actions::{PasteTableCells, RichAction},
    },
};
use serde::Deserialize;
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Record {
    clipboard_json: String,
    allocation: Allocation,
}
pub(super) fn execute(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: Record = decode(input)?;
    let fragment = admitted(
        RichClipboardJsonCodec::new(owner.context().clone()).decode(&record.clipboard_json),
    )?;
    // V6 slice 18: the notes the clipboard carried join in the same history unit.
    let merge_stamp = Some(record.allocation.stamp()?);
    admitted(owner.paste_carrying_notes(&fragment, merge_stamp, |owner, fragment| {
        paste(owner, observation, record, fragment)
    }))?
}
fn paste(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    record: Record,
    fragment: &RichClipboardFragment,
) -> Result<RichLocalOutcome, BreditorError> {
    let draft =
        admitted(fragment.table_paste_draft(owner.context(), &mut record.allocation.allocator()?))?;
    let action = admitted(PasteTableCells::capture(
        owner.state().document(),
        owner.state().selection().ok_or(super::invalid())?,
        draft,
    ))?;
    dispatch(owner, observation, RichAction::PasteTableCells(action))
}
