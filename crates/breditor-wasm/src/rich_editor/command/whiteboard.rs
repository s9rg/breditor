//! Strict whiteboard command records and native guarded execution.

use breditor_core::rich_content::{
    BlockId, RichLocalOutcome, RichLocalSession, RichLocalSnapshot,
    actions::{RichWhiteboardChange, RichWhiteboardNewObject, RichWhiteboardObjectPatch},
};
use serde::Deserialize;

use super::{
    CommandTag,
    drafts::PositionRecord,
    support::{checked, decode},
};
use crate::{BreditorError, rich_editor::error};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Insert {
    position: PositionRecord,
    block: String,
    title: String,
    height: i64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Delete {
    block: String,
    paragraph: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Settings {
    block: String,
    title: Option<String>,
    height: Option<i64>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AddObjects {
    block: String,
    objects: Vec<RichWhiteboardNewObject>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct UpdateObjects {
    block: String,
    patches: Vec<RichWhiteboardObjectPatch>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DeleteObjects {
    block: String,
    ids: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ObjectText {
    block: String,
    object: String,
    text: String,
}

pub(super) fn insert(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: Insert = decode(input)?;
    let block = checked(BlockId::try_new(record.block))?;
    let position = record.position.position()?;
    owner
        .insert_whiteboard(observation, &position, &block, &record.title, record.height)
        .map_err(|value| error::session(&value))
}

pub(super) fn delete(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: Delete = decode(input)?;
    let block = checked(BlockId::try_new(record.block))?;
    let paragraph = checked(BlockId::try_new(record.paragraph))?;
    owner.delete_whiteboard(observation, &block, &paragraph).map_err(|value| error::session(&value))
}

pub(super) fn edit(
    tag: CommandTag,
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let (block, change) = match tag {
        CommandTag::SetWhiteboard => {
            let Settings { block, title, height } = decode(input)?;
            (block, RichWhiteboardChange::Settings { title, height })
        }
        CommandTag::AddWhiteboardObjects => {
            let AddObjects { block, objects } = decode(input)?;
            (block, RichWhiteboardChange::Add(objects))
        }
        CommandTag::UpdateWhiteboardObjects => {
            let UpdateObjects { block, patches } = decode(input)?;
            (block, RichWhiteboardChange::Update(patches))
        }
        CommandTag::DeleteWhiteboardObjects => {
            let DeleteObjects { block, ids } = decode(input)?;
            (block, RichWhiteboardChange::Delete(ids))
        }
        CommandTag::SetWhiteboardObjectText => {
            let ObjectText { block, object, text } = decode(input)?;
            (block, RichWhiteboardChange::Text { object, text })
        }
        _ => return Err(error::rejected("breditor_rich.command_json")),
    };
    let block = checked(BlockId::try_new(block))?;
    owner.edit_whiteboard(observation, &block, &change).map_err(|value| error::session(&value))
}
