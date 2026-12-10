//! Rich V6 contents-block commands (slice 11): strict records, Rust-owned actions.
//!
//! `insertTableOfContents {position, block, maxLevel?}` inserts one atomic contents block with the
//! fresh identity `block` at a document-root position; `deleteTableOfContents {block, paragraph}`
//! removes one, using `paragraph` only as a fresh floor when nothing else would remain. Both records
//! reject unknown and missing fields; non-V6 owners refuse natively.
use super::support::{checked, decode};
use crate::{BreditorError, rich_editor::error};
use breditor_core::rich_content::{BlockId, RichLocalOutcome, RichLocalSession, RichLocalSnapshot};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct InsertRecord {
    position: super::drafts::PositionRecord,
    block: String,
    #[serde(default)]
    max_level: Option<u8>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DeleteRecord {
    block: String,
    paragraph: String,
}

pub(super) fn insert(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: InsertRecord = decode(input)?;
    let position = record.position.position()?;
    let block = checked(BlockId::try_new(record.block))?;
    owner
        .insert_table_of_contents(observation, &position, &block, record.max_level)
        .map_err(|value| error::session(&value))
}

pub(super) fn delete(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: DeleteRecord = decode(input)?;
    let block = checked(BlockId::try_new(record.block))?;
    let paragraph = checked(BlockId::try_new(record.paragraph))?;
    owner
        .delete_table_of_contents(observation, &block, &paragraph)
        .map_err(|value| error::session(&value))
}
