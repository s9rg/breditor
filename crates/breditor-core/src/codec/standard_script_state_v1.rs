//! Bounded, read-only presentation of the combined standard script state.
use super::RichFormatsCodecError;
use crate::{
    rich_content::{StandardInlineFormatV1, StandardScriptStateV1},
    state::EditorContext,
};
use serde::Serialize;

/// Independent read format; it is not a document, command or persisted history record.
pub const STANDARD_SCRIPT_STATE_FORMAT: &str = "breditor/standard-script-state";
/// Exact read envelope and closed state variants.
pub const STANDARD_SCRIPT_STATE_VERSION: u32 = 1;

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum State {
    Unavailable,
    Baseline,
    Subscript,
    Superscript,
    Mixed { conflicting: bool, subscript: bool, superscript: bool },
}
#[derive(Serialize)]
struct Binding<'a> {
    name: &'a str,
    version: u32,
    fingerprint: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Read<'a> {
    format: &'static str,
    format_version: u32,
    schema: Binding<'a>,
    state: State,
}

/// Encode an [`inspect_standard_script_v1`](crate::rich_content::inspect_standard_script_v1)
/// result with its compiled schema binding.
///
/// A native result can be constructed by a caller, so the encoder rejects a
/// mixed value whose flags contradict each other (a conflict without both
/// scripts, or a mixed value with no script at all).
/// This read contains no publication token and grants no mutation authority.
///
/// # Errors
/// Rejects a non-rich context, a schema that does not declare both standard
/// script formats, and contradictory mixed flags.
pub fn encode_standard_script_state_v1(
    context: &EditorContext,
    value: &StandardScriptStateV1,
) -> Result<String, RichFormatsCodecError> {
    let schema = context.schema();
    if !schema.is_rich_content_profile() {
        return Err(RichFormatsCodecError::UnsupportedContext);
    }
    if ![StandardInlineFormatV1::Subscript, StandardInlineFormatV1::Superscript]
        .iter()
        .all(|kind| schema.allows_text_format(&kind.kind()))
    {
        return Err(RichFormatsCodecError::Invariant);
    }
    let state = match *value {
        StandardScriptStateV1::Unavailable => State::Unavailable,
        StandardScriptStateV1::Baseline => State::Baseline,
        StandardScriptStateV1::Subscript => State::Subscript,
        StandardScriptStateV1::Superscript => State::Superscript,
        StandardScriptStateV1::Mixed { conflicting, subscript, superscript } => {
            if (conflicting && !(subscript && superscript)) || !(subscript || superscript) {
                return Err(RichFormatsCodecError::Invariant);
            }
            State::Mixed { conflicting, subscript, superscript }
        }
    };
    let read = Read {
        format: STANDARD_SCRIPT_STATE_FORMAT,
        format_version: STANDARD_SCRIPT_STATE_VERSION,
        schema: Binding {
            name: schema.id().name().as_str(),
            version: schema.id().version().get(),
            fingerprint: schema.fingerprint().to_string(),
        },
        state,
    };
    serde_json::to_string(&read).map_err(|error| super::JsonFailure::from_serde(&error).into())
}
