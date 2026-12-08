//! Rich V6 document title (`docs/RICH_LANGUAGE_V6.md` §13).
//!
//! A `breditor/document-title` is a plain-text block that the document root admits at
//! most once, and only as its first child (the root grammar's leading optional group).
//! Absence is valid. Its text carries no inline formats and no line breaks, and is at
//! most [`RICH_DOCUMENT_TITLE_MAX_BYTES`] UTF-8 bytes; empty is allowed. A title is never
//! split, joined, moved or converted to or from another block kind.
use super::{BlockId, RichDocument, ast_properties};
use crate::document::{ElementNode, NodeRef};

/// Title text-block kind; at most one, only as the root's first child.
pub const RICH_DOCUMENT_TITLE_KIND: &str = "breditor/document-title";
/// Maximum UTF-8 byte length of the title text.
pub const RICH_DOCUMENT_TITLE_MAX_BYTES: usize = 1024;

/// Payload-free document-title admission failure.
#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
#[non_exhaustive]
pub enum RichDocumentTitleError {
    /// The explicit rich V6 profile is required; older languages never widen.
    #[error("a document title requires the explicit rich V6 profile")]
    Profile,
    /// The title text has a line break or exceeds the byte bound.
    #[error("a document title is at most 1024 bytes of text without line breaks")]
    Text,
    /// Inserting a title needs a fresh block identity.
    #[error("inserting a document title requires a block identity")]
    Identity,
    /// The command requires a caret or range inside the title.
    #[error("document title command requires a selection in the title")]
    Selection,
    /// A title is never converted, split, joined or moved.
    #[error("a document title cannot be converted, split, joined or moved")]
    Target,
}

/// Whether `kind` is the document-title kind.
#[must_use]
pub(crate) fn is_title_kind(kind: &str) -> bool {
    kind == RICH_DOCUMENT_TITLE_KIND
}

/// Whether `node` is a document-title element.
#[must_use]
pub(crate) fn is_title_node(node: &NodeRef) -> bool {
    node.as_element().is_some_and(|element| is_title_kind(element.kind().as_str()))
}

/// Whether `text` is admissible title text: no line breaks, within the byte bound.
#[must_use]
pub(crate) fn admits_text(text: &str) -> bool {
    text.len() <= RICH_DOCUMENT_TITLE_MAX_BYTES && !text.contains(['\n', '\r'])
}

/// Complete-tree value law for one title: plain bounded text without line breaks.
pub(crate) fn validate(node: &ElementNode) -> Result<(), &'static str> {
    let mut bytes = 0usize;
    for child in node.children() {
        let text = child.as_text().ok_or("document title holds only text")?;
        if !text.formats().is_empty() {
            return Err("document title cannot contain inline formats");
        }
        if text.text().contains(['\n', '\r']) {
            return Err("document title cannot contain line breaks");
        }
        bytes = bytes.saturating_add(text.text().len());
    }
    if bytes > RICH_DOCUMENT_TITLE_MAX_BYTES {
        return Err("document title exceeds 1024 bytes");
    }
    Ok(())
}

/// The title element (the root's first child), if any.
pub(crate) fn title_node(document: &RichDocument) -> Option<&ElementNode> {
    document
        .document()
        .root()
        .as_element()?
        .children()
        .get(0)
        .and_then(NodeRef::as_element)
        .filter(|element| is_title_kind(element.kind().as_str()))
}

/// The title's block identity, if the document has a title.
#[must_use]
pub(crate) fn title_id(document: &RichDocument) -> Option<BlockId> {
    title_node(document)
        .and_then(|node| ast_properties::string(node, "block-id").ok())
        .and_then(|id| BlockId::try_new(id).ok())
}

/// Whether `block` is the document title.
#[must_use]
pub(crate) fn is_title_block(document: &RichDocument, block: &BlockId) -> bool {
    title_id(document).is_some_and(|id| &id == block)
}

/// A title taken out of its place (a copied range, or flow pasted anywhere but a
/// whole-document replacement) becomes an ordinary level-1 heading with the same text.
pub(crate) fn title_as_heading(node: &NodeRef) -> Result<NodeRef, super::RichDraftError> {
    let Some(element) = node.as_element().filter(|e| is_title_kind(e.kind().as_str())) else {
        return Ok(node.clone());
    };
    let id = ast_properties::string(element, "block-id")
        .map_err(|_| super::RichDraftError::Invariant)?;
    let level = crate::document::PropertyInteger::try_new(1)
        .map_err(|_| super::RichDraftError::Invariant)?;
    super::drafts::element(
        "heading",
        vec![
            ("block-id", crate::document::PropertyValue::from_string(id)),
            ("level", crate::document::PropertyValue::from_integer(level)),
        ],
        element.children().to_vec(),
    )
}

/// Native document-title read.
pub struct RichDocumentTitle;

impl RichDocumentTitle {
    /// The title text, or `None` when the document has no title (always `None` before V6).
    #[must_use]
    pub fn read(document: &RichDocument) -> Option<String> {
        title_node(document).map(|node| {
            node.children()
                .iter()
                .filter_map(NodeRef::as_text)
                .map(crate::document::TextNode::text)
                .collect()
        })
    }

    /// Whether `text` is admissible title text: no CR or LF, at most 1024 UTF-8 bytes.
    #[must_use]
    pub fn admits(text: &str) -> bool {
        admits_text(text)
    }

    /// The title's block identity, if any.
    #[must_use]
    pub fn block(document: &RichDocument) -> Option<BlockId> {
        title_id(document)
    }
}
