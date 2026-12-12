//! Rich V6 General HTML commands (slice 17): strict records, Rust-owned actions.
//!
//! `setHtmlAttributes {block, attributes}` replaces (`string`) or removes (`null`) a carrier's
//! canonical attribute list; `wrapHtmlBlock {first, last, wrapper, name, attributes}` wraps a
//! direct sibling range in one HTML block; `unwrapHtmlBlock {wrapper}` removes one;
//! `setHtmlInline {stack}` sets (`string`) or clears (`null`) the selection's inline element
//! stack. Every record rejects unknown and missing fields; non-V6 owners refuse natively, and
//! names the live host policy does not admit refuse with `breditor_rich.general_html_policy`.
use super::support::{checked, decode};
use crate::{BreditorError, rich_editor::error};
use breditor_core::rich_content::{
    BlockId, RichGeneralHtmlError, RichLocalOutcome, RichLocalSession, RichLocalSessionError,
    RichLocalSnapshot, actions::RichActionError,
};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AttributesRecord {
    block: String,
    attributes: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WrapRecord {
    first: String,
    last: String,
    wrapper: String,
    name: String,
    attributes: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct UnwrapRecord {
    wrapper: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct InlineRecord {
    stack: Option<String>,
}

/// The typed policy refusal, else the session mapping.
pub(in crate::rich_editor) fn failure(value: &RichLocalSessionError) -> BreditorError {
    if matches!(
        value,
        RichLocalSessionError::Action(RichActionError::GeneralHtml(RichGeneralHtmlError::Policy))
    ) {
        error::rejected("breditor_rich.general_html_policy")
    } else {
        error::session(value)
    }
}

pub(super) fn set_attributes(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: AttributesRecord = decode(input)?;
    let block = checked(BlockId::try_new(record.block))?;
    owner
        .set_html_attributes(observation, &block, record.attributes.as_deref())
        .map_err(|value| failure(&value))
}

pub(super) fn wrap(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: WrapRecord = decode(input)?;
    let first = checked(BlockId::try_new(record.first))?;
    let last = checked(BlockId::try_new(record.last))?;
    let wrapper = checked(BlockId::try_new(record.wrapper))?;
    owner
        .wrap_html_block(
            observation,
            &first,
            &last,
            &wrapper,
            &record.name,
            record.attributes.as_deref(),
        )
        .map_err(|value| failure(&value))
}

pub(super) fn unwrap(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: UnwrapRecord = decode(input)?;
    let block = checked(BlockId::try_new(record.wrapper))?;
    owner.unwrap_html_block(observation, &block).map_err(|value| failure(&value))
}

pub(super) fn set_inline(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: InlineRecord = decode(input)?;
    owner.set_html_inline(observation, record.stack.as_deref()).map_err(|value| failure(&value))
}
