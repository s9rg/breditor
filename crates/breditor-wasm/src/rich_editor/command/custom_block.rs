//! Rich V6 custom block commands (slice 15): strict records, Rust-owned actions.
//!
//! `insertCustomBlock {position, block, kind, attributes, fallback?}` inserts one registered
//! custom block; `setCustomBlock {block, attributes, fallback?}` replaces a registered block's
//! attributes and fallback; `deleteCustomBlock {block, paragraph}` removes a custom block of any
//! kind. Authoring is checked against the registry installed with `setCustomBlockRegistry`.
use super::support::{checked, decode};
use crate::{BreditorError, rich_editor::error};
use breditor_core::rich_content::{BlockId, RichLocalOutcome, RichLocalSession, RichLocalSnapshot};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct InsertRecord {
    position: super::drafts::PositionRecord,
    block: String,
    kind: String,
    attributes: serde_json::Map<String, serde_json::Value>,
    fallback: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SetRecord {
    block: String,
    attributes: serde_json::Map<String, serde_json::Value>,
    fallback: Option<String>,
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
        .insert_custom_block(
            observation,
            &position,
            &block,
            &record.kind,
            &record.attributes,
            record.fallback.as_deref(),
        )
        .map_err(|value| error::session(&value))
}

pub(super) fn set(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: SetRecord = decode(input)?;
    let block = checked(BlockId::try_new(record.block))?;
    owner
        .set_custom_block(observation, &block, &record.attributes, record.fallback.as_deref())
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
        .delete_custom_block(observation, &block, &paragraph)
        .map_err(|value| error::session(&value))
}
