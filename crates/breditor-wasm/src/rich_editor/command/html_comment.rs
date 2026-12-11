//! Rich V6 HTML comment commands (slice 16): strict records, Rust-owned actions.
//!
//! `insertHtmlComment {position, block, text}` inserts one atomic block comment with the fresh
//! identity `block` at any flow position; `setHtmlCommentText {block, text}` replaces its comment
//! data; `deleteHtmlComment {block, paragraph}` removes one, using `paragraph` only as a fresh floor
//! when the comment is its flow's only child. Inline comments use the generic format commands.
//! Every record rejects unknown and missing fields; non-V6 owners refuse natively.
use super::support::{checked, decode};
use crate::{BreditorError, rich_editor::error};
use breditor_core::rich_content::{BlockId, RichLocalOutcome, RichLocalSession, RichLocalSnapshot};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct InsertRecord {
    position: super::drafts::PositionRecord,
    block: String,
    text: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SetRecord {
    block: String,
    text: String,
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
        .insert_html_comment(observation, &position, &block, &record.text)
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
        .set_html_comment_text(observation, &block, &record.text)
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
        .delete_html_comment(observation, &block, &paragraph)
        .map_err(|value| error::session(&value))
}
