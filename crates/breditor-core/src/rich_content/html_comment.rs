//! HTML comments of the rich V6 language (`docs/RICH_LANGUAGE_V6.md` slice 16).
//!
//! A comment that stood between blocks is an atomic, content-free flow block,
//! `breditor/html-comment`, admitted wherever a horizontal rule is (the document root and
//! every container flow). It stores its stable `block-id` and the required comment data
//! `comment-text`. A comment inside text is the inline format
//! `breditor/html-comment-anchor` on one anchor grapheme (see [`super::html_comment_anchor`]).
//!
//! The comment data law is sealed in V6: 0–4096 UTF-8 bytes of valid HTML comment data
//! (no leading `>` or `->`; no `<!--`, `-->` or `--!>`; no trailing `<!-`; no C0 control
//! other than TAB and LF, and no DEL). Several comments stored at one inline position are
//! joined with [`RICH_HTML_COMMENT_JOIN`]; each part must satisfy the law.
use super::{BlockId, RichDocument};
use crate::{
    document::{ElementNode, NodeRef, PropertyValue},
    identity::QualifiedName,
};

/// Block comment element kind.
pub const RICH_HTML_COMMENT_KIND: &str = "breditor/html-comment";
/// Required comment data property (local name).
pub(crate) const TEXT: &str = "comment-text";
/// Upper bound of one stored comment value's UTF-8 bytes.
pub const RICH_HTML_COMMENT_MAX_BYTES: usize = 4096;
/// The separator that joins several comments stored at one inline position; export writes
/// it back as the end of one comment and the start of the next.
pub const RICH_HTML_COMMENT_JOIN: &str = "--><!--";

/// Payload-free HTML comment admission failure.
#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
pub enum RichHtmlCommentError {
    /// The explicit rich V6 profile is required; older profiles never widen.
    #[error("HTML comments require the explicit rich V6 profile")]
    Profile,
    /// The target is absent or is not a comment block.
    #[error("HTML comment action requires a comment block")]
    Target,
    /// The comment data breaks the sealed V6 comment data law.
    #[error("HTML comment data is not valid comment text")]
    Text,
    /// The inline comment identity is outside its charset.
    #[error("HTML comment id must match [A-Za-z0-9][A-Za-z0-9._:-]{{0,63}}")]
    Anchor,
}

/// Whether `text` satisfies the sealed V6 comment data law. A value holding several joined
/// comments is valid when every part is.
#[must_use]
pub fn is_valid_html_comment_text(text: &str) -> bool {
    text.len() <= RICH_HTML_COMMENT_MAX_BYTES && text.split(RICH_HTML_COMMENT_JOIN).all(part_valid)
}

fn part_valid(text: &str) -> bool {
    !(text.starts_with('>')
        || text.starts_with("->")
        || text.contains("<!--")
        || text.contains("-->")
        || text.contains("--!>")
        || text.ends_with("<!-")
        || text.chars().any(|c| c.is_ascii_control() && c != '\t' && c != '\n'))
}

/// Whether `node` is a block comment element.
pub(crate) fn is_html_comment(node: &NodeRef) -> bool {
    node.as_element().is_some_and(|element| element.kind().as_str() == RICH_HTML_COMMENT_KIND)
}

/// Whether element `kind` carries comment properties.
pub(crate) fn supports_kind(kind: &str) -> bool {
    kind == RICH_HTML_COMMENT_KIND
}

/// The V6 language declares `comment-text` on block comments.
pub(crate) fn allows_property(kind: &str, name: &QualifiedName) -> bool {
    supports_kind(kind) && name.namespace() == "breditor" && name.local_name() == TEXT
}

/// The stored comment data of a block comment.
pub(crate) fn text(node: &ElementNode) -> Option<&str> {
    super::ast_properties::property(node, TEXT).and_then(PropertyValue::as_string)
}

/// Complete-tree value law for one block comment.
pub(crate) fn validate(node: &ElementNode) -> Result<(), &'static str> {
    match text(node) {
        Some(value) if is_valid_html_comment_text(value) => Ok(()),
        Some(_) => Err("HTML comment data is not valid comment text"),
        None => Err("HTML comment requires comment-text"),
    }
}

/// The property value for comment data.
pub(crate) fn text_value(text: &str) -> PropertyValue {
    PropertyValue::from_string(text)
}

impl RichDocument {
    /// Whether `block` identifies a block comment in this snapshot.
    #[must_use]
    pub fn is_html_comment(&self, block: &BlockId) -> bool {
        self.block_path(block)
            .and_then(|path| self.document().node_at(path).ok())
            .is_some_and(is_html_comment)
    }

    /// The comment data of the block comment `block` (`None` when it is not one).
    #[must_use]
    pub fn html_comment_text(&self, block: &BlockId) -> Option<String> {
        let node = self.block_path(block).and_then(|path| self.document().node_at(path).ok())?;
        if !is_html_comment(node) {
            return None;
        }
        node.as_element().and_then(text).map(str::to_owned)
    }
}
