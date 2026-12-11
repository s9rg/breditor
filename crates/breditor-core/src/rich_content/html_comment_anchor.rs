//! Inline HTML comments of the rich V6 language (`docs/RICH_LANGUAGE_V6.md` slice 16).
//!
//! An inline comment is the format `breditor/html-comment-anchor` on its anchor text, as
//! footnotes are: the comment travels with the anchor through copy, paste, move and Undo,
//! and deleting the anchor deletes the comment. Controls always anchor one grapheme. It
//! has three required properties: an opaque per-insertion `comment-id` (so two equal
//! neighbouring comments never merge), a `comment-placement` (1 after the anchor run,
//! 2 before it; editors use 2 only for a comment at the start of a text block) and the
//! `comment-text` (the sealed V6 comment data law of [`super::html_comment`]). Typing
//! never inherits the format. Commands, history and shared merging are the generic typed
//! format contracts (`SetInlineFormat`, shared `set_format`).
use super::html_comment::is_valid_html_comment_text;
use crate::{
    document::{Format, PropertyInteger, PropertyMap, PropertyValue},
    identity::QualifiedName,
};

/// The inline comment format kind.
pub const RICH_HTML_COMMENT_ANCHOR_FORMAT: &str = "breditor/html-comment-anchor";
/// Required per-insertion identity.
pub const RICH_HTML_COMMENT_ID_PROPERTY: &str = "breditor/comment-id";
/// Required placement: 1 after the anchor run, 2 before it.
pub const RICH_HTML_COMMENT_PLACEMENT_PROPERTY: &str = "breditor/comment-placement";
/// Required comment data.
pub const RICH_HTML_COMMENT_TEXT_PROPERTY: &str = "breditor/comment-text";
/// Inclusive UTF-8 byte bound of one identity.
pub const RICH_HTML_COMMENT_ID_MAX_BYTES: u32 = 64;

/// Where an inline comment stands relative to its anchor run.
#[derive(Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
pub enum RichHtmlCommentPlacement {
    /// After the anchor run (code 1).
    After,
    /// Before the anchor run (code 2); used for a comment at the start of a text block.
    Before,
}

impl RichHtmlCommentPlacement {
    /// Stored code.
    #[must_use]
    pub const fn code(self) -> i64 {
        match self {
            Self::After => 1,
            Self::Before => 2,
        }
    }
    /// The placement of a stored code.
    #[must_use]
    pub const fn from_code(code: i64) -> Option<Self> {
        match code {
            1 => Some(Self::After),
            2 => Some(Self::Before),
            _ => None,
        }
    }
}

/// One admitted inline comment.
#[derive(Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
pub struct RichHtmlCommentAnchor {
    id: Box<str>,
    placement: RichHtmlCommentPlacement,
    text: Box<str>,
}

fn admitted_id(value: &str) -> bool {
    let mut bytes = value.bytes();
    bytes.next().is_some_and(|first| first.is_ascii_alphanumeric())
        && value.len() <= RICH_HTML_COMMENT_ID_MAX_BYTES as usize
        && bytes
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b':' | b'-'))
}

impl RichHtmlCommentAnchor {
    /// Admit one exact inline comment.
    /// # Errors
    /// [`super::RichHtmlCommentError::Anchor`] for an identity outside
    /// `[A-Za-z0-9][A-Za-z0-9._:-]{0,63}`, [`super::RichHtmlCommentError::Text`] for comment
    /// data that breaks the V6 law.
    pub fn try_new(
        id: &str,
        placement: RichHtmlCommentPlacement,
        text: &str,
    ) -> Result<Self, super::RichHtmlCommentError> {
        if !admitted_id(id) {
            return Err(super::RichHtmlCommentError::Anchor);
        }
        if !is_valid_html_comment_text(text) {
            return Err(super::RichHtmlCommentError::Text);
        }
        Ok(Self { id: id.into(), placement, text: text.into() })
    }
    /// Stored identity.
    #[must_use]
    pub fn id(&self) -> &str {
        &self.id
    }
    /// Stored placement.
    #[must_use]
    pub const fn placement(&self) -> RichHtmlCommentPlacement {
        self.placement
    }
    /// Stored comment data.
    #[must_use]
    pub fn text(&self) -> &str {
        &self.text
    }
    /// The complete format literal carrying this comment.
    #[must_use]
    pub fn format(&self) -> Format {
        let placement = PropertyInteger::try_new(self.placement.code())
            .unwrap_or_else(|_| unreachable!("1 and 2 are safe integers"));
        Format::new(
            QualifiedName::from_known_static(RICH_HTML_COMMENT_ANCHOR_FORMAT),
            PropertyMap::try_from_sorted(vec![
                (
                    QualifiedName::from_known_static(RICH_HTML_COMMENT_ID_PROPERTY),
                    PropertyValue::from_string(self.id()),
                ),
                (
                    QualifiedName::from_known_static(RICH_HTML_COMMENT_PLACEMENT_PROPERTY),
                    PropertyValue::from_integer(placement),
                ),
                (
                    QualifiedName::from_known_static(RICH_HTML_COMMENT_TEXT_PROPERTY),
                    PropertyValue::from_string(self.text()),
                ),
            ])
            .unwrap_or_else(|_| unreachable!("three sorted distinct properties")),
        )
    }
    /// The admitted comment of one format literal, if it is one.
    #[must_use]
    pub fn of(format: &Format) -> Option<Self> {
        if !is_html_comment_anchor(format) || format.properties().len() != 3 {
            return None;
        }
        let get =
            |name: &'static str| format.properties().get(&QualifiedName::from_known_static(name));
        let placement = get(RICH_HTML_COMMENT_PLACEMENT_PROPERTY)?
            .as_integer()
            .and_then(|code| RichHtmlCommentPlacement::from_code(code.get()))?;
        Self::try_new(
            get(RICH_HTML_COMMENT_ID_PROPERTY)?.as_string()?,
            placement,
            get(RICH_HTML_COMMENT_TEXT_PROPERTY)?.as_string()?,
        )
        .ok()
    }
}

/// Whether one format is an inline comment (any value).
pub(crate) fn is_html_comment_anchor(format: &Format) -> bool {
    format.kind().as_str() == RICH_HTML_COMMENT_ANCHOR_FORMAT
}

/// The value law of one stored inline comment (presence, types and byte bounds are the
/// declared contract; identity charset, placement code and comment data law are sealed V6
/// rules).
pub(crate) fn validate_format(format: &Format) -> Result<(), &'static str> {
    RichHtmlCommentAnchor::of(format)
        .map(|_| ())
        .ok_or("HTML comment anchor needs an admitted id, placement 1 or 2 and valid comment text")
}
