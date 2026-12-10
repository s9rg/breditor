//! Nest a contiguous rich item range beneath its preceding sibling.
use super::{
    drafts::list_kind,
    support::{checked, decode, dispatch, nullable},
};
use crate::BreditorError;
use breditor_core::rich_content::{
    BlockId, RichLocalOutcome, RichLocalSession, RichLocalSnapshot,
    actions::{IndentListItems, RichAction},
};
use serde::Deserialize;
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Nested {
    block: String,
    #[serde(deserialize_with = "nullable")]
    start: Option<u32>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Record {
    container: String,
    first: String,
    last: String,
    #[serde(deserialize_with = "nullable")]
    nested: Option<Nested>,
    /// Rich V6: indenting the list's first item wraps the run into `nested` inside this fresh
    /// skip item. Omitted otherwise (older records keep their exact shape).
    #[serde(default, rename = "skipItem")]
    skip_item: Option<String>,
}
pub(super) fn execute(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: Record = decode(input)?;
    let nested = record
        .nested
        .map(|value| Ok((checked(BlockId::try_new(value.block))?, list_kind(value.start)?)))
        .transpose()?;
    let (container, first, last) = (
        checked(BlockId::try_new(record.container))?,
        checked(BlockId::try_new(record.first))?,
        checked(BlockId::try_new(record.last))?,
    );
    let action = if let Some(skip_item) = record.skip_item {
        if !owner.context().schema().supports_rich_skip_items() {
            return Err(crate::rich_editor::error::rejected("breditor_rich.skip_item_runtime"));
        }
        checked(IndentListItems::capture_into_skip_item(
            owner.state().document(),
            &container,
            &first,
            &last,
            &checked(BlockId::try_new(skip_item))?,
            nested.ok_or_else(super::invalid)?,
        ))?
    } else {
        checked(IndentListItems::capture(
            owner.state().document(),
            &container,
            &first,
            &last,
            nested,
        ))?
    };
    dispatch(owner, observation, RichAction::IndentListItems(action))
}
