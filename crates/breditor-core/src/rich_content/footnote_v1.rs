//! Optional first-party footnote extension, not a grammar change (docs/FOOTNOTES.md).
//!
//! Footnotes are delivered through the existing typed inline-format extension seam: one
//! host-declared format `breditor-footnote/footnote` (revision 1) with two required, bounded
//! string properties, a per-insertion identity `breditor-footnote/id` and the plain-text note
//! body `breditor-footnote/text`. The anchor is the formatted run (controls always anchor one
//! grapheme cluster); its marker renders after the run. Numbering is derived in document order
//! by renderers and converters and is never stored. Because the note lives only on its anchor,
//! deleting the anchor deletes the note in the same step and no dangling reference can exist.
//!
//! Hosts opt in by composing this manifest into a profile. Such a profile compiles to its own
//! schema fingerprint; the frozen V1–V4 grammars, their fingerprints and every profile without
//! this manifest are unchanged. Commands, history, replay and shared merging are the generic
//! typed-format contracts (`SetInlineFormat`, shared `SetFormat`).
//!
//! The text rules below (`RichFootnote`) are an authoring/import policy applied by commands and
//! converters; schema admission enforces only the byte bounds.

use crate::{
    document::{Format, PropertyMap, PropertyValue},
    extension::{
        ExtensionId, ExtensionManifest, ExtensionVersion, InlineFormatPropertyContractV1,
        InlineFormatPropertySpecV1, InlineFormatPropertyTypeV1, InlineFormatSpecV1,
        PropertyPresenceV1,
    },
    identity::QualifiedName,
    schema::PersistedTypeRevision,
};
use thiserror::Error;

/// Extension identity (version 1). Outside the core-reserved `breditor/*` namespace.
pub const RICH_FOOTNOTE_EXTENSION_V1_NAME: &str = "breditor-footnote/footnote";
/// The inline format kind (revision 1) carried by a footnote's anchor text.
pub const RICH_FOOTNOTE_FORMAT_V1: &str = "breditor-footnote/footnote";
/// The required per-insertion identity property.
pub const RICH_FOOTNOTE_ID_V1: &str = "breditor-footnote/id";
/// The required plain-text note body property.
pub const RICH_FOOTNOTE_TEXT_V1: &str = "breditor-footnote/text";
/// Inclusive UTF-8 byte bound of one identity.
pub const RICH_FOOTNOTE_ID_MAX_BYTES: u32 = 64;
/// Inclusive UTF-8 byte bound of one note body.
pub const RICH_FOOTNOTE_TEXT_MAX_BYTES: u32 = 4096;

fn trusted<T, E>(value: Result<T, E>) -> T {
    value.unwrap_or_else(|_| unreachable!("trusted footnote V1 declaration"))
}

/// Construct the immutable, behavior-free footnote manifest through normal validation.
///
/// It declares one format and its property contract only: no toggle or setter registration,
/// callbacks, DOM attributes or codecs. Rich owners edit it with the generic typed-format
/// commands.
#[must_use]
pub fn footnote_extension_v1() -> ExtensionManifest {
    let kind = QualifiedName::from_known_static(RICH_FOOTNOTE_FORMAT_V1);
    let string = |maximum| trusted(InlineFormatPropertyTypeV1::try_string(1, maximum));
    trusted(ExtensionManifest::try_new_with_inline_formats_and_property_contracts(
        ExtensionId::new(
            QualifiedName::from_known_static(RICH_FOOTNOTE_EXTENSION_V1_NAME),
            ExtensionVersion::one(),
        ),
        vec![],
        vec![],
        vec![InlineFormatSpecV1::new(kind.clone(), PersistedTypeRevision::one())],
        vec![trusted(InlineFormatPropertyContractV1::try_new(
            kind,
            vec![
                InlineFormatPropertySpecV1::new(
                    QualifiedName::from_known_static(RICH_FOOTNOTE_ID_V1),
                    PropertyPresenceV1::Required,
                    string(RICH_FOOTNOTE_ID_MAX_BYTES),
                ),
                InlineFormatPropertySpecV1::new(
                    QualifiedName::from_known_static(RICH_FOOTNOTE_TEXT_V1),
                    PropertyPresenceV1::Required,
                    string(RICH_FOOTNOTE_TEXT_MAX_BYTES),
                ),
            ],
        ))],
    ))
}

/// Rejected footnote identity or note text.
#[derive(Clone, Copy, Debug, Eq, Error, PartialEq)]
pub enum RichFootnoteError {
    /// Not `[A-Za-z0-9][A-Za-z0-9._:-]{0,63}`.
    #[error("footnote id must match [A-Za-z0-9][A-Za-z0-9._:-]{{0,63}}")]
    Id,
    /// Empty, over-long, edge whitespace, or a control/separator/bidi control character.
    #[error("footnote text must be 1-4096 UTF-8 bytes without controls or edge whitespace")]
    Text,
}

fn forbidden(character: char) -> bool {
    character.is_control()
        || matches!(character, '\u{2028}' | '\u{2029}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')
}
fn admitted_id(value: &str) -> bool {
    let mut bytes = value.bytes();
    bytes.next().is_some_and(|first| first.is_ascii_alphanumeric())
        && value.len() <= RICH_FOOTNOTE_ID_MAX_BYTES as usize
        && bytes
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b':' | b'-'))
}
fn admitted_text(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= RICH_FOOTNOTE_TEXT_MAX_BYTES as usize
        && !value.starts_with(char::is_whitespace)
        && !value.ends_with(char::is_whitespace)
        && !value.chars().any(forbidden)
}

/// One admitted footnote: an identity in the content-identity charset and a 1–4096 byte plain
/// note without leading/trailing whitespace, control characters (line feeds included),
/// line/paragraph separators or bidi embedding/override/isolate controls. No trimming or
/// normalization is performed.
#[derive(Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
pub struct RichFootnote {
    id: Box<str>,
    text: Box<str>,
}

impl RichFootnote {
    /// Admit one exact footnote.
    /// # Errors
    /// [`RichFootnoteError::Id`] or [`RichFootnoteError::Text`] when a value breaks the rules above.
    pub fn try_new(id: &str, text: &str) -> Result<Self, RichFootnoteError> {
        if !admitted_id(id) {
            return Err(RichFootnoteError::Id);
        }
        if !admitted_text(text) {
            return Err(RichFootnoteError::Text);
        }
        Ok(Self { id: id.into(), text: text.into() })
    }
    /// Stored identity.
    #[must_use]
    pub fn id(&self) -> &str {
        &self.id
    }
    /// Stored note text.
    #[must_use]
    pub fn text(&self) -> &str {
        &self.text
    }
    /// The complete format literal carrying this footnote.
    #[must_use]
    pub fn format(&self) -> Format {
        Format::new(
            QualifiedName::from_known_static(RICH_FOOTNOTE_FORMAT_V1),
            trusted(PropertyMap::try_from_sorted(vec![
                (
                    QualifiedName::from_known_static(RICH_FOOTNOTE_ID_V1),
                    PropertyValue::from_string(self.id()),
                ),
                (
                    QualifiedName::from_known_static(RICH_FOOTNOTE_TEXT_V1),
                    PropertyValue::from_string(self.text()),
                ),
            ])),
        )
    }
    /// The admitted footnote of one format literal, if it is one.
    #[must_use]
    pub fn of(format: &Format) -> Option<Self> {
        if format.kind().as_str() != RICH_FOOTNOTE_FORMAT_V1 || format.properties().len() != 2 {
            return None;
        }
        let read = |name: &'static str| {
            format.properties().get(&QualifiedName::from_known_static(name))?.as_string()
        };
        Self::try_new(read(RICH_FOOTNOTE_ID_V1)?, read(RICH_FOOTNOTE_TEXT_V1)?).ok()
    }
}
