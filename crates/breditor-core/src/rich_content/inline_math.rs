//! Rich V6 inline math (`docs/RICH_LANGUAGE_V6.md` slice 12): stored grammar.
//!
//! Inline math is one native valued inline format, `breditor/inline-math`, over the exact text of
//! its LaTeX source (its one required property, `breditor/math-source`). Like a mention it is an
//! atomic unit: every maximal stretch carrying one equal literal is whole copies of the source,
//! selections snap to its edges, a caret never inherits it and search never matches inside it
//! (`mention.rs` applies those laws to every atomic unit format). The text being the source keeps
//! plain text, copy, search snapshots and every exporter without a math renderer exact.
//!
//! Slice 12a defines the grammar; slice 12c adds authoring (`insert_inline_math`) and host rendering.
use crate::{
    document::{Format, FormatSet, PropertyMap, PropertyValue},
    identity::QualifiedName,
};

/// Typed refusal of an inline math edit (rich V6 slice 12c).
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum RichInlineMathError {
    /// The explicit rich V6 profile with slice 12 is required; old profiles never widen.
    #[error("inline math requires the rich V6 profile")]
    Profile,
    /// Inline math replaces text inside one paragraph, heading or section summary only.
    #[error("inline math requires a range inside one paragraph, heading or section summary")]
    Target,
    /// The source is blank, longer than 1024 bytes or contains a control character.
    #[error("invalid inline math source")]
    Source,
}

/// The inline math literal for one admitted source.
/// # Errors
/// [`RichInlineMathError::Source`] for a source outside the value law.
pub fn inline_math_format(source: &str) -> Result<Format, RichInlineMathError> {
    if !inline_math_source_admitted(source) {
        return Err(RichInlineMathError::Source);
    }
    let properties = PropertyMap::try_from_sorted(vec![(
        QualifiedName::from_known_static(RICH_INLINE_MATH_SOURCE_PROPERTY),
        PropertyValue::from_string(source),
    )])
    .unwrap_or_else(|_| unreachable!("one property"));
    Ok(Format::new(QualifiedName::from_known_static(RICH_INLINE_MATH_FORMAT), properties))
}

/// `base` without any atomic unit (mention or inline math), plus one inline math literal.
pub(crate) fn with_inline_math(base: &FormatSet, math: Format) -> FormatSet {
    let mut formats: Vec<Format> =
        base.iter().filter(|format| !super::mention::is_atomic_unit(format)).cloned().collect();
    formats.push(math);
    formats.sort_by(|left, right| left.kind().cmp(right.kind()));
    FormatSet::try_from_formats(formats)
        .unwrap_or_else(|_| unreachable!("distinct kinds sorted canonically"))
}

/// Native inline format kind (rich V6).
pub const RICH_INLINE_MATH_FORMAT: &str = "breditor/inline-math";
/// Required LaTeX source; the unit text is exactly this value.
pub const RICH_INLINE_MATH_SOURCE_PROPERTY: &str = "breditor/math-source";
/// Inclusive maximum UTF-8 bytes of an inline source (minimum 1).
pub const RICH_INLINE_MATH_SOURCE_BYTES: u32 = 1024;

/// Whether one format is inline math (any value).
pub(crate) fn is_inline_math(format: &Format) -> bool {
    format.kind().as_str() == RICH_INLINE_MATH_FORMAT
}

/// A nonblank single-line source: no control characters (C0, DEL, C1), so no line breaks.
#[must_use]
pub fn inline_math_source_admitted(source: &str) -> bool {
    !source.trim().is_empty()
        && source.len() <= RICH_INLINE_MATH_SOURCE_BYTES as usize
        && !source.chars().any(char::is_control)
}

/// The admitted source of an inline math literal (exactly one property), if any.
pub(crate) fn source(format: &Format) -> Option<&str> {
    if !is_inline_math(format) || format.properties().len() != 1 {
        return None;
    }
    format
        .properties()
        .get(&QualifiedName::from_known_static(RICH_INLINE_MATH_SOURCE_PROPERTY))
        .and_then(PropertyValue::as_string)
        .filter(|value| inline_math_source_admitted(value))
}

/// Per-format value law (the declared contract supplies presence and byte bounds).
pub(crate) fn validate_format(format: &Format) -> Result<(), &'static str> {
    source(format)
        .map(|_| ())
        .ok_or("inline math source is not a nonblank single-line bounded string")
}
