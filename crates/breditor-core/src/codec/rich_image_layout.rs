//! Closed explicit V6 image layout intent (slice 6):
//! `{"image": id, "layout": "block"|"wrap-start"|"wrap-end"|"inline"}`.
use super::JsonFailure;
use crate::{
    rich_content::{ImageId, RichImageLayout, RichImageLayoutError},
    state::EditorContext,
};
use serde::Deserialize;

/// Payload-free failure for native image layout intent.
#[derive(Debug, thiserror::Error)]
pub enum RichImageLayoutCodecError {
    /// Old profiles never acquire an image layout through an untrusted payload.
    #[error("image layout requires the explicit rich V6 context")]
    UnsupportedContext,
    /// Complete input exceeds the independent 1 KiB boundary.
    #[error("image layout payload exceeds its byte budget")]
    Limit,
    /// Strict decoding failed (not an object, unknown or missing key, wrong type).
    #[error(transparent)]
    Json(#[from] JsonFailure),
    /// The identity or token was rejected.
    #[error(transparent)]
    Value(#[from] RichImageLayoutError),
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    image: String,
    layout: String,
}

/// Decode one target image and its layout.
/// # Errors
/// A non-V6 context, the byte budget, unknown or missing fields, wrong types, an invalid
/// image identity and a layout outside the closed set.
pub fn decode_rich_image_layout_command(
    context: &EditorContext,
    input: &str,
) -> Result<(ImageId, RichImageLayout), RichImageLayoutCodecError> {
    if !context.schema().supports_rich_image_layout() {
        return Err(RichImageLayoutCodecError::UnsupportedContext);
    }
    if input.len() > 1024 {
        return Err(RichImageLayoutCodecError::Limit);
    }
    // A map first: serde would otherwise also fill the struct from a JSON array.
    let map: serde_json::Map<String, serde_json::Value> =
        serde_json::from_str(input).map_err(|e| JsonFailure::from_serde(&e))?;
    let r: Request = serde_json::from_value(serde_json::Value::Object(map))
        .map_err(|e| JsonFailure::from_serde(&e))?;
    let image = ImageId::try_new(r.image).map_err(|_| RichImageLayoutError::Target)?;
    let layout = RichImageLayout::from_token(&r.layout).ok_or(RichImageLayoutError::Token)?;
    Ok((image, layout))
}
