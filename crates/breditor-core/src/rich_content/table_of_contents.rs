//! Contents block (`breditor/table-of-contents`) of the rich V6 language
//! (`docs/RICH_LANGUAGE_V6.md` slice 11).
//!
//! A contents block is an atomic, content-free flow block admitted **only as a direct child
//! of the document root**. It stores its stable `block-id` and an optional `max-level`
//! (1–6, the deepest heading level listed). Its entries are never stored: they are derived
//! from the document's current headings whenever the block is rendered or exported, so
//! editing a heading never edits the block. Inserting, moving and deleting it are ordinary
//! block commands.
use super::{BlockId, RichDocument};
use crate::{
    document::{ElementNode, NodeRef, PropertyValue},
    identity::QualifiedName,
};

/// Contents-block element kind.
pub const RICH_TABLE_OF_CONTENTS_KIND: &str = "breditor/table-of-contents";
/// Optional deepest listed heading level (local property name).
pub(crate) const MAX_LEVEL: &str = "max-level";
/// Upper bound of entries a derived contents list carries (and the heading text bytes each keeps).
pub const RICH_TABLE_OF_CONTENTS_MAX_ENTRIES: usize = 1024;
/// UTF-8 bytes of one entry label; longer heading text is cut on a character boundary.
pub const RICH_TABLE_OF_CONTENTS_LABEL_BYTES: usize = 256;

/// Payload-free contents-block admission failure.
#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
pub enum RichTableOfContentsError {
    /// The explicit rich V6 profile is required; older profiles never widen.
    #[error("contents blocks require the explicit rich V6 profile")]
    Profile,
    /// The target is absent or is not a contents block.
    #[error("contents block action requires a contents block")]
    Target,
    /// Contents blocks are admitted only as direct children of the document root.
    #[error("contents blocks are admitted only in the document root flow")]
    Placement,
    /// `max-level` is outside 1–6.
    #[error("contents block max-level must be 1 to 6")]
    Level,
}

/// One derived contents entry: a heading's identity, level and plain text.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RichTableOfContentsEntry {
    /// The heading's stable block identity (the entry's navigation target).
    pub block: BlockId,
    /// Heading level 1–6.
    pub level: u8,
    /// The heading's plain text, cut to [`RICH_TABLE_OF_CONTENTS_LABEL_BYTES`].
    pub text: String,
}

/// Whether `node` is a contents-block element.
pub(crate) fn is_table_of_contents(node: &NodeRef) -> bool {
    node.as_element().is_some_and(|element| element.kind().as_str() == RICH_TABLE_OF_CONTENTS_KIND)
}

/// Whether element `kind` carries contents-block properties.
pub(crate) fn supports_kind(kind: &str) -> bool {
    kind == RICH_TABLE_OF_CONTENTS_KIND
}

/// The V6 language declares `max-level` on contents blocks.
pub(crate) fn allows_property(kind: &str, name: &QualifiedName) -> bool {
    supports_kind(kind) && name.namespace() == "breditor" && name.local_name() == MAX_LEVEL
}

/// The stored `max-level` (None when absent).
/// # Errors
/// A present value that is not an integer in 1–6.
pub(crate) fn max_level(node: &ElementNode) -> Result<Option<u8>, RichTableOfContentsError> {
    match super::ast_properties::property(node, MAX_LEVEL) {
        None => Ok(None),
        Some(value) => value
            .as_integer()
            .and_then(|level| u8::try_from(level.get()).ok())
            .filter(|level| (1..=6).contains(level))
            .map(Some)
            .ok_or(RichTableOfContentsError::Level),
    }
}

/// Complete-tree value law for one contents block.
pub(crate) fn validate(node: &ElementNode) -> Result<(), &'static str> {
    max_level(node).map(|_| ()).map_err(|_| "contents block max-level must be 1 to 6")
}

/// The property value for a `max-level`.
pub(crate) fn level_value(level: u8) -> PropertyValue {
    PropertyValue::from_integer(
        crate::document::PropertyInteger::try_new(i64::from(level))
            .unwrap_or_else(|_| unreachable!("a level is a safe integer")),
    )
}

/// The derived entries of a contents block limited to `max_level` (6 when `None`): every
/// heading in reading order (the document title is not a heading), at most
/// [`RICH_TABLE_OF_CONTENTS_MAX_ENTRIES`].
#[must_use]
pub fn table_of_contents_entries(
    document: &RichDocument,
    max_level: Option<u8>,
) -> Vec<RichTableOfContentsEntry> {
    let limit = max_level.unwrap_or(6);
    let mut entries = Vec::new();
    let mut stack = vec![document.document().root()];
    while let Some(node) = stack.pop() {
        let Some(element) = node.as_element() else { continue };
        if element.kind().as_str() == "breditor/heading" {
            let level = super::ast_properties::property(element, "level")
                .and_then(PropertyValue::as_integer)
                .and_then(|level| u8::try_from(level.get()).ok());
            let block = super::ast_properties::property(element, "block-id")
                .and_then(PropertyValue::as_string)
                .and_then(|id| BlockId::try_new(id).ok());
            if let (Some(level), Some(block)) = (level, block)
                && level <= limit
            {
                if entries.len() == RICH_TABLE_OF_CONTENTS_MAX_ENTRIES {
                    break;
                }
                entries.push(RichTableOfContentsEntry { block, level, text: label(element) });
            }
            continue;
        }
        for child in element.children().iter().rev() {
            stack.push(child);
        }
    }
    entries
}

fn label(element: &ElementNode) -> String {
    let mut text = String::new();
    for child in element.children() {
        if let Some(run) = child.as_text() {
            for character in run.text().chars() {
                if text.len() + character.len_utf8() > RICH_TABLE_OF_CONTENTS_LABEL_BYTES {
                    return text;
                }
                text.push(if character == '\n' { ' ' } else { character });
            }
        }
    }
    text
}

impl RichDocument {
    /// Whether `block` identifies a contents block in this snapshot.
    #[must_use]
    pub fn is_table_of_contents(&self, block: &BlockId) -> bool {
        self.block_path(block)
            .and_then(|path| self.document().node_at(path).ok())
            .is_some_and(is_table_of_contents)
    }
}
