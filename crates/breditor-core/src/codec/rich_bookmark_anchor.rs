//! Closed explicit V6 inline bookmark intent over the native selection.
use super::JsonFailure;
use crate::{
    rich_content::{RichBookmarkError, RichBookmarkName},
    state::EditorContext,
};
use serde::{Deserialize, Deserializer, de::Error as _};

/// Payload-free failure for native inline bookmark intent.
#[derive(Debug, thiserror::Error)]
pub enum RichBookmarkAnchorCodecError {
    /// Old profiles never acquire inline anchors through an untrusted payload.
    #[error("inline bookmarks require the explicit rich V6 context")]
    UnsupportedContext,
    /// Complete input exceeds the independent 256-byte boundary.
    #[error("inline bookmark payload exceeds its byte budget")]
    Limit,
    /// Strict decoding failed.
    #[error(transparent)]
    Json(#[from] JsonFailure),
    /// The name is outside the bookmark-name grammar.
    #[error(transparent)]
    Value(#[from] RichBookmarkError),
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    #[serde(deserialize_with = "required")]
    name: Option<String>,
}
/// The field is mandatory; `null` is the explicit clear intent.
fn required<'de, D: Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    Option::<String>::deserialize(d)
}

/// Decode `{"name": "<bookmark name>"}` (mark) or `{"name": null}` (unmark).
/// # Errors
/// Rejects a non-V6 context, a missing/unknown/duplicate field, a wrong type, a name
/// outside the bookmark grammar and the byte budget.
pub fn decode_rich_bookmark_anchor_command(
    context: &EditorContext,
    input: &str,
) -> Result<Option<RichBookmarkName>, RichBookmarkAnchorCodecError> {
    if !context.schema().supports_rich_inline_bookmarks() {
        return Err(RichBookmarkAnchorCodecError::UnsupportedContext);
    }
    if input.len() > 256 {
        return Err(RichBookmarkAnchorCodecError::Limit);
    }
    if !input.trim_start().starts_with('{') {
        return Err(
            JsonFailure::from_serde(&serde_json::Error::custom("expected an object")).into()
        );
    }
    let r: Request = crate::codec::json_object::from_object_str(input)
        .map_err(|e| JsonFailure::from_serde(&e))?;
    Ok(r.name.map(RichBookmarkName::try_new).transpose()?)
}
