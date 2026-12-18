//! Closed explicit V6 running page content intent (slice 10):
//! `{"header"?, "footer"?, "firstPageDifferent"?, "firstHeader"?, "firstFooter"?}`.
//!
//! The intent is the complete new content: an omitted, `null` or empty text clears that field,
//! and a first-page header or footer needs `firstPageDifferent: true`.
use super::JsonFailure;
use crate::{
    rich_content::{RichPageRunningContent, RichPageRunningError, RichRunningText},
    state::EditorContext,
};
use serde::Deserialize;

/// The independent byte budget of one running content intent.
pub const RICH_PAGE_RUNNING_INTENT_BYTES: usize = 8 * 1024;

/// Payload-free failure for native running page content intent.
#[derive(Debug, thiserror::Error)]
pub enum RichPageRunningCodecError {
    /// Old profiles never acquire running content through an untrusted payload.
    #[error("running page content requires the explicit rich V6 context")]
    UnsupportedContext,
    /// Complete input exceeds the independent 8 KiB boundary.
    #[error("running page content payload exceeds its byte budget")]
    Limit,
    /// Strict decoding failed (not an object, unknown key, wrong type).
    #[error(transparent)]
    Json(#[from] JsonFailure),
    /// A text or the first-page law was rejected.
    #[error(transparent)]
    Value(#[from] RichPageRunningError),
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Request {
    #[serde(default)]
    header: Option<String>,
    #[serde(default)]
    footer: Option<String>,
    #[serde(default)]
    first_page_different: Option<bool>,
    #[serde(default)]
    first_header: Option<String>,
    #[serde(default)]
    first_footer: Option<String>,
}

fn text(value: Option<String>) -> Result<Option<RichRunningText>, RichPageRunningError> {
    match value {
        None => Ok(None),
        Some(value) if value.is_empty() => Ok(None),
        Some(value) => RichRunningText::try_new(value).map(Some),
    }
}

/// Decode one complete running content.
/// # Errors
/// A non-V6 context, the byte budget, unknown fields, wrong types, a text outside the running
/// text law and a first-page text without the first-page flag.
pub fn decode_rich_page_running_command(
    context: &EditorContext,
    input: &str,
) -> Result<RichPageRunningContent, RichPageRunningCodecError> {
    if !context.schema().supports_rich_page_running() {
        return Err(RichPageRunningCodecError::UnsupportedContext);
    }
    if input.len() > RICH_PAGE_RUNNING_INTENT_BYTES {
        return Err(RichPageRunningCodecError::Limit);
    }
    // A map first: serde would otherwise also fill the struct from a JSON array.
    let map: serde_json::Map<String, serde_json::Value> =
        serde_json::from_str(input).map_err(|e| JsonFailure::from_serde(&e))?;
    let r: Request = serde_json::from_value(serde_json::Value::Object(map))
        .map_err(|e| JsonFailure::from_serde(&e))?;
    let decoded = RichPageRunningContent {
        header: text(r.header)?,
        footer: text(r.footer)?,
        first_page_different: r.first_page_different == Some(true),
        first_header: text(r.first_header)?,
        first_footer: text(r.first_footer)?,
    };
    decoded.check()?;
    Ok(decoded)
}
