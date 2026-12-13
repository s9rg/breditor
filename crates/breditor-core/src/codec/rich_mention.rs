//! Explicit mention entity intent: `{"kind", "id", "label"}` (V4/V5) or
//! `{"kind", "id", "label", "prefix"}` (V6, open kind token and a required prefix).
use super::JsonFailure;
use crate::{
    rich_content::{
        RichMention, RichMentionError, RichMentionId, RichMentionKind, RichMentionLabel,
        RichMentionPrefix,
    },
    state::EditorContext,
};
use serde::{Deserialize, de::Error as _};

/// Payload-free failure for native mention intent.
#[derive(Debug, thiserror::Error)]
pub enum RichMentionCodecError {
    /// Old profiles never acquire mention semantics through an untrusted payload.
    #[error("mentions require the explicit rich V4 context")]
    UnsupportedContext,
    /// Complete input exceeds the independent 2 KiB boundary.
    #[error("mention payload exceeds its byte budget")]
    Limit,
    /// Strict decoding failed.
    #[error(transparent)]
    Json(#[from] JsonFailure),
    /// A kind, id or label was rejected.
    #[error(transparent)]
    Value(#[from] RichMentionError),
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    kind: String,
    id: String,
    label: String,
    #[serde(default, deserialize_with = "present_prefix")]
    prefix: Option<String>,
}
/// A present prefix must be a string; an explicit `null` is refused, never read as absent.
fn present_prefix<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    String::deserialize(d).map(Some)
}

/// Decode one entity reference `{"kind": "user"|"page"|"tag", "id": …, "label": …}`; a rich
/// V6 context requires `"prefix"` and admits any `[a-z][a-z0-9-]{0,31}` kind.
///
/// Values are admitted exactly: no case folding, trimming or normalization is
/// performed, so the stored identity is the host's own id.
/// # Errors
/// Rejects a non-V4 context, a non-object, missing/unknown/duplicate fields,
/// wrong types, out-of-domain values and the byte budget.
pub fn decode_rich_mention(
    context: &EditorContext,
    input: &str,
) -> Result<RichMention, RichMentionCodecError> {
    if !context.schema().supports_rich_mentions() {
        return Err(RichMentionCodecError::UnsupportedContext);
    }
    if input.len() > 2 * 1024 {
        return Err(RichMentionCodecError::Limit);
    }
    // The request is one JSON object; serde's positional struct form is not an alias.
    if !input.trim_start().starts_with('{') {
        return Err(
            JsonFailure::from_serde(&serde_json::Error::custom("expected an object")).into()
        );
    }
    let r: Request = crate::codec::json_object::from_object_str(input)
        .map_err(|e| JsonFailure::from_serde(&e))?;
    let id = RichMentionId::try_new(&r.id)?;
    let label = RichMentionLabel::try_new(&r.label)?;
    // V6 requires the prefix and admits open kinds; V4/V5 refuse a prefix entirely.
    match (context.schema().supports_rich_mention_kinds(), r.prefix) {
        (true, Some(prefix)) => {
            Ok(RichMention::new(RichMentionKind::parse_open(&r.kind)?, id, label)
                .with_prefix(RichMentionPrefix::try_new(&prefix)?))
        }
        (false, None) => Ok(RichMention::new(RichMentionKind::parse(&r.kind)?, id, label)),
        _ => Err(RichMentionError::Prefix.into()),
    }
}
