//! Rich V6 document-title commands: strict records, Rust-owned rules.
//!
//! `setDocumentTitle {text, block?}` (`text` is a string or `null`, which removes the title;
//! `block` names a fresh identity when a title is inserted), `enterDocumentBody {paragraph}`
//! and `pasteDocumentTitle {text, paragraphs}`. Every record rejects unknown and missing
//! fields; non-V6 owners refuse each command natively.
use super::support::{checked, decode};
use crate::{BreditorError, rich_editor::error};
use breditor_core::rich_content::{BlockId, RichLocalOutcome, RichLocalSession, RichLocalSnapshot};
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SetRecord {
    text: Value,
    #[serde(default)]
    block: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EnterRecord {
    paragraph: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PasteRecord {
    text: String,
    paragraphs: Vec<String>,
}

pub(super) fn set(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: SetRecord = decode(input)?;
    let text = match &record.text {
        Value::Null => None,
        Value::String(text) => Some(text.as_str()),
        _ => return Err(super::invalid()),
    };
    let block = record.block.map(BlockId::try_new).transpose();
    let block = checked(block)?;
    owner
        .set_document_title(observation, block.as_ref(), text)
        .map_err(|value| error::session(&value))
}

pub(super) fn enter_body(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: EnterRecord = decode(input)?;
    let paragraph = checked(BlockId::try_new(record.paragraph))?;
    owner.enter_document_body(observation, &paragraph).map_err(|value| error::session(&value))
}

pub(super) fn paste(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: PasteRecord = decode(input)?;
    let paragraphs = record
        .paragraphs
        .into_iter()
        .map(|id| checked(BlockId::try_new(id)))
        .collect::<Result<Vec<_>, _>>()?;
    owner
        .paste_document_title_text(observation, &record.text, &paragraphs)
        .map_err(|value| error::session(&value))
}
