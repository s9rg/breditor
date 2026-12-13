//! Closed explicit V6 per-run text-direction intent over the native selection.
use super::JsonFailure;
use crate::{
    rich_content::{RichTextDirection, RichTextDirectionError},
    state::EditorContext,
};
use serde::{Deserialize, Deserializer, de::Error as _};

/// Payload-free failure for native text-direction intent.
#[derive(Debug, thiserror::Error)]
pub enum RichTextDirectionCodecError {
    /// Old profiles never acquire run direction through an untrusted payload.
    #[error("text direction requires the explicit rich V6 context")]
    UnsupportedContext,
    /// Complete input exceeds the independent 256-byte boundary.
    #[error("text direction payload exceeds its byte budget")]
    Limit,
    /// Strict decoding failed.
    #[error(transparent)]
    Json(#[from] JsonFailure),
    /// The value is not `ltr`, `rtl` or `null`.
    #[error(transparent)]
    Value(#[from] RichTextDirectionError),
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    #[serde(deserialize_with = "required")]
    direction: Option<String>,
}
/// The field is mandatory; `null` is the explicit clear intent.
fn required<'de, D: Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    Option::<String>::deserialize(d)
}

/// Decode `{"direction": "ltr" | "rtl"}` (set) or `{"direction": null}` (clear).
/// # Errors
/// Rejects a non-V6 context, a missing/unknown/duplicate field, a wrong type, any other
/// token (tokens are exact lowercase) and the byte budget.
pub fn decode_rich_text_direction_command(
    context: &EditorContext,
    input: &str,
) -> Result<Option<RichTextDirection>, RichTextDirectionCodecError> {
    if !context.schema().supports_rich_text_direction() {
        return Err(RichTextDirectionCodecError::UnsupportedContext);
    }
    if input.len() > 256 {
        return Err(RichTextDirectionCodecError::Limit);
    }
    if !input.trim_start().starts_with('{') {
        return Err(
            JsonFailure::from_serde(&serde_json::Error::custom("expected an object")).into()
        );
    }
    let r: Request = crate::codec::json_object::from_object_str(input)
        .map_err(|e| JsonFailure::from_serde(&e))?;
    Ok(r.direction.as_deref().map(RichTextDirection::try_from_token).transpose()?)
}
