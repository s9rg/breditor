//! Paste freshly re-keyed rich flow (or a copied grid as a whole table) at a stable flow position.
use super::{
    clipboard_ids::Allocation,
    drafts::PositionRecord,
    support::{admitted, decode, dispatch},
};
use crate::BreditorError;
use breditor_core::{
    codec::RichClipboardJsonCodec,
    rich_content::{
        RichClipboardFragment, RichLocalOutcome, RichLocalSession, RichLocalSnapshot,
        actions::{InsertBlocks, RichAction},
    },
};
use serde::Deserialize;
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Record {
    clipboard_json: String,
    position: PositionRecord,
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
    let drafts = admitted(fragment.flow_drafts_for(
        owner.context(),
        owner.state().document(),
        &mut record.allocation.allocator()?,
    ))?;
    let action = admitted(InsertBlocks::capture(
        owner.state().document(),
        &record.position.position()?,
        drafts,
    ))?;
    dispatch(owner, observation, RichAction::InsertBlocks(action))
}
