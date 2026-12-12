//! Closed explicit V6 table and cell presentation intent (slice 4).
use super::JsonFailure;
use crate::{
    rich_content::{RichPresentationField, RichPresentationPatch, RichTablePresentationError},
    state::EditorContext,
};
use serde::de::Error as _;
use serde_json::{Map, Value};

/// Payload-free failure for native table presentation intent.
#[derive(Debug, thiserror::Error)]
pub enum RichTablePresentationCodecError {
    /// Old profiles never acquire presentation through an untrusted payload.
    #[error("table presentation requires the explicit rich V6 context")]
    UnsupportedContext,
    /// Complete input exceeds the independent 512-byte boundary.
    #[error("table presentation payload exceeds its byte budget")]
    Limit,
    /// Strict decoding failed (not an object, unknown key, wrong type).
    #[error(transparent)]
    Json(#[from] JsonFailure),
    /// A token is outside its field's closed set.
    #[error(transparent)]
    Value(#[from] RichTablePresentationError),
}

fn data(message: &str) -> RichTablePresentationCodecError {
    JsonFailure::from_serde(&serde_json::Error::custom(message)).into()
}

/// Decode a cell (`cell`) or table presentation patch: each present key is a token
/// (`"middle"`) or an explicit `null` (clear); an absent key keeps the value. Cell keys:
/// `verticalAlign`, `fill`, `padding`. Table keys: `captionSide`, `border`, `background`,
/// `width`.
/// # Errors
/// A non-V6 context, the byte budget, a non-object, an unknown key, a non-string token and a
/// token outside its closed set.
pub fn decode_rich_table_presentation_command(
    context: &EditorContext,
    cell: bool,
    input: &str,
) -> Result<RichPresentationPatch, RichTablePresentationCodecError> {
    if !context.schema().supports_rich_table_presentation() {
        return Err(RichTablePresentationCodecError::UnsupportedContext);
    }
    if input.len() > 512 {
        return Err(RichTablePresentationCodecError::Limit);
    }
    let value: Value = serde_json::from_str(input).map_err(|e| JsonFailure::from_serde(&e))?;
    let object: &Map<String, Value> =
        value.as_object().ok_or_else(|| data("expected an object"))?;
    let fields: &[RichPresentationField] =
        if cell { &RichPresentationField::CELL } else { &RichPresentationField::TABLE };
    let mut changes = Vec::new();
    for (key, token) in object {
        let field = fields
            .iter()
            .copied()
            .find(|field| field.key() == key)
            .ok_or_else(|| data("unknown table presentation field"))?;
        let token = match token {
            Value::Null => None,
            Value::String(token) => Some(token.as_str()),
            _ => return Err(data("table presentation token must be a string or null")),
        };
        changes.push((field, token));
    }
    Ok(RichPresentationPatch::try_new(cell, changes)?)
}
