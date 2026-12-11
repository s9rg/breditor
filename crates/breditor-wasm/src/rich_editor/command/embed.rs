//! Rich V6 embed commands (slice 12): strict records, Rust-owned actions.
//!
//! `insertEmbed {position, block, fields}` inserts one atomic embed with the fresh identity
//! `block` at any flow position that admits a rule; `setEmbed {block, fields}` replaces an embed's
//! stored fields; `deleteEmbed {block, paragraph}` removes one, using `paragraph` only as a fresh
//! floor when its flow would otherwise be empty. `fields` is a JSON object of the embed's stored
//! properties (strings, safe integers, booleans) without `block-id`. Records reject unknown and
//! missing fields; non-V6 owners refuse natively.
use super::support::{checked, decode};
use crate::{BreditorError, rich_editor::error};
use breditor_core::rich_content::{
    BlockId, RichEmbedFields, RichLocalOutcome, RichLocalSession, RichLocalSnapshot,
};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct InsertRecord {
    position: super::drafts::PositionRecord,
    block: String,
    fields: serde_json::Map<String, serde_json::Value>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SetRecord {
    block: String,
    fields: serde_json::Map<String, serde_json::Value>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DeleteRecord {
    block: String,
    paragraph: String,
}

fn fields(
    value: &serde_json::Map<String, serde_json::Value>,
) -> Result<RichEmbedFields, BreditorError> {
    RichEmbedFields::try_from_json(value).map_err(|value| {
        error::session(&breditor_core::rich_content::RichLocalSessionError::Action(value.into()))
    })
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
        .insert_embed(observation, &position, &block, &fields(&record.fields)?)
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
        .set_embed(observation, &block, &fields(&record.fields)?)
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
    owner.delete_embed(observation, &block, &paragraph).map_err(|value| error::session(&value))
}
