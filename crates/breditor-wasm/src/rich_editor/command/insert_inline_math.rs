//! Rich V6 inline math insertion replacing one explicit text range (slice 12c).
use super::support::decode;
use crate::{
    BreditorError,
    rich_editor::{error, selection::SelectionRecord},
};
use breditor_core::rich_content::{RichLocalOutcome, RichLocalSession, RichLocalSnapshot};
use serde::Deserialize;
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Record {
    selection: SelectionRecord,
    source: String,
}
pub(super) fn execute(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: Record = decode(input)?;
    owner
        .insert_inline_math(observation, &record.selection.into_kind()?, &record.source)
        .map_err(|value| error::session(&value))
}
