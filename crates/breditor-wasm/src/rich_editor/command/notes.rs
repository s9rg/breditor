//! Rich V6 footnotes and endnotes (slice 18): strict records, Rust-owned actions.
//!
//! `insertNote {block, start, end, kind, id, body}` creates note `id` (kind 1 footnote,
//! 2 endnote) with `body` flow records, referenced from `start..end` (UTF-16) of text block
//! `block`; `removeNote {id}` removes it and its references; `convertNote {id, kind}` switches
//! its kind. Every record rejects unknown and missing fields; non-V6 owners refuse natively.
use super::{
    drafts::FlowRecord,
    support::{checked, decode},
};
use crate::{BreditorError, rich_editor::error};
use breditor_core::{
    position::TextOffset,
    rich_content::{BlockId, RichLocalOutcome, RichLocalSession, RichLocalSnapshot, RichNoteKind},
};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct InsertRecord {
    block: String,
    start: u64,
    end: u64,
    kind: i64,
    id: String,
    body: Vec<FlowRecord>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RemoveRecord {
    id: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ConvertRecord {
    id: String,
    kind: i64,
}

fn kind(code: i64) -> Result<RichNoteKind, BreditorError> {
    RichNoteKind::from_code(code).ok_or_else(|| error::rejected("breditor_rich.command_json"))
}

pub(super) fn insert(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: InsertRecord = decode(input)?;
    let block = checked(BlockId::try_new(record.block))?;
    let body = record
        .body
        .into_iter()
        .map(|value| value.draft(owner.context()))
        .collect::<Result<Vec<_>, _>>()?;
    owner
        .insert_note(
            observation,
            &block,
            checked(TextOffset::try_new(record.start))?,
            checked(TextOffset::try_new(record.end))?,
            kind(record.kind)?,
            &record.id,
            body,
        )
        .map_err(|value| error::session(&value))
}

pub(super) fn remove(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: RemoveRecord = decode(input)?;
    owner.remove_note(observation, &record.id).map_err(|value| error::session(&value))
}

pub(super) fn convert(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: ConvertRecord = decode(input)?;
    owner
        .convert_note(observation, &record.id, kind(record.kind)?)
        .map_err(|value| error::session(&value))
}
