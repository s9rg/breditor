//! Strict local cross-reference commands.

use super::support::{checked, decode};
use crate::{
    BreditorError,
    rich_editor::{error, selection::SelectionRecord},
};
use breditor_core::rich_content::{
    BlockId, RichCrossReferenceDisplay, RichCrossReferenceTarget, RichLocalOutcome,
    RichLocalSession, RichLocalSnapshot,
};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Display {
    Text,
    Ordinal,
    Page,
    Relative,
}

/// `heading` names a heading block; `target` is a stored `kind:identity` target. Exactly one
/// is present.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WriteRecord {
    selection: SelectionRecord,
    #[serde(default)]
    heading: Option<String>,
    #[serde(default)]
    target: Option<String>,
    display: Display,
}

pub(super) fn write(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
    existing: bool,
) -> Result<RichLocalOutcome, BreditorError> {
    if !input.trim_start().starts_with('{') {
        return Err(error::rejected("breditor_rich.command_json"));
    }
    let record: WriteRecord = decode(input)?;
    let display = match record.display {
        Display::Text => RichCrossReferenceDisplay::Text,
        Display::Ordinal => RichCrossReferenceDisplay::Ordinal,
        Display::Page => RichCrossReferenceDisplay::Page,
        Display::Relative => RichCrossReferenceDisplay::Relative,
    };
    let target = match (record.heading, record.target) {
        (Some(heading), None) => {
            RichCrossReferenceTarget::Heading(checked(BlockId::try_new(heading))?)
        }
        (None, Some(target)) => RichCrossReferenceTarget::parse(&target)
            .ok_or_else(|| error::rejected("breditor_rich.command_json"))?,
        _ => return Err(error::rejected("breditor_rich.command_json")),
    };
    owner
        .write_cross_reference(
            observation,
            &record.selection.into_kind()?,
            &target,
            display,
            existing,
        )
        .map_err(|value| error::session(&value))
}

pub(super) fn update(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
) -> Result<RichLocalOutcome, BreditorError> {
    owner.update_cross_references(observation).map_err(|value| error::session(&value))
}
