//! Closed explicit V6 table role intent (slice 5): `{"role":"data"|"layout"}`.
use super::JsonFailure;
use crate::{
    rich_content::{RichTableRole, RichTableRoleError},
    state::EditorContext,
};
use serde::de::Error as _;
use serde_json::Value;

/// Payload-free failure for native table role intent.
#[derive(Debug, thiserror::Error)]
pub enum RichTableRoleCodecError {
    /// Old profiles never acquire a table role through an untrusted payload.
    #[error("table role requires the explicit rich V6 context")]
    UnsupportedContext,
    /// Complete input exceeds the independent 512-byte boundary.
    #[error("table role payload exceeds its byte budget")]
    Limit,
    /// Strict decoding failed (not an object, unknown or missing key, wrong type).
    #[error(transparent)]
    Json(#[from] JsonFailure),
    /// The token is outside the closed set.
    #[error(transparent)]
    Value(#[from] RichTableRoleError),
}

fn data(message: &str) -> RichTableRoleCodecError {
    JsonFailure::from_serde(&serde_json::Error::custom(message)).into()
}

/// Decode `{"role":"data"|"layout"}`.
/// # Errors
/// A non-V6 context, the byte budget, a non-object, an unknown or missing key, a non-string
/// role and a role outside the closed set.
pub fn decode_rich_table_role_command(
    context: &EditorContext,
    input: &str,
) -> Result<RichTableRole, RichTableRoleCodecError> {
    if !context.schema().supports_rich_layout_tables() {
        return Err(RichTableRoleCodecError::UnsupportedContext);
    }
    if input.len() > 512 {
        return Err(RichTableRoleCodecError::Limit);
    }
    let value: Value = serde_json::from_str(input).map_err(|e| JsonFailure::from_serde(&e))?;
    let object = value.as_object().ok_or_else(|| data("expected an object"))?;
    if object.len() != 1 {
        return Err(data("expected exactly the role key"));
    }
    let role = object.get("role").ok_or_else(|| data("unknown table role field"))?;
    let role = role.as_str().ok_or_else(|| data("table role must be a string"))?;
    Ok(RichTableRole::from_token(role).ok_or(RichTableRoleError::Token)?)
}
