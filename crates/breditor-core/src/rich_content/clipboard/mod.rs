//! Original rich clipboard semantics, separate from local history and shared backups.
//!
//! Clipboard content preserves active presentation geometry and independent
//! source-cell bodies, not inactive merge history. Copied content is re-keyed
//! before insertion; immutable assets remain host-resolved references.

mod capture;
mod capture_general;
mod capture_list;
mod document_paste;
mod error;
mod namespace;
mod notes;
mod plain_text;
mod prepare;
mod rekey;
mod semantic_table;
mod text_projection;

pub use document_paste::RichDocumentClipboardPlan;
pub use error::RichClipboardError;
pub use namespace::RichClipboardNamespace;
pub(crate) use notes::PendingCarriedNotes;
pub use notes::RichClipboardNotes;
pub use rekey::{RichClipboardIdAllocator, RichClipboardIdentityKind};
pub use text_projection::RichClipboardTextProjection;

use super::{DocumentId, RichDocument};
use crate::{
    document::{Document, NodeRef, PropertyValue},
    state::EditorContext,
};

/// Meaning of the admitted clipboard tree; kinds are not inferred during paste.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RichClipboardKind {
    /// One nonempty canonical inline fragment in a neutral paragraph wrapper.
    Text,
    /// One or more rich flow blocks, including lists, tables, images and captions.
    Flow,
    /// One visible table rectangle, preserving every base-cell partition.
    Grid,
}

/// Immutable schema-bound semantic clipboard content; no unchecked constructor exists.
#[derive(Clone, Debug)]
pub struct RichClipboardFragment {
    kind: RichClipboardKind,
    document: RichDocument,
    carried_heading_births: Option<std::sync::Weak<rekey::CarriedHeadingBirths>>,
}

impl RichClipboardFragment {
    /// Exact declared payload meaning.
    #[must_use]
    pub const fn kind(&self) -> RichClipboardKind {
        self.kind
    }
    /// Admitted fragment tree for render/export consumers; IDs are source identities, not fresh births.
    #[must_use]
    pub const fn document(&self) -> &RichDocument {
        &self.document
    }

    #[allow(clippy::needless_pass_by_value)] // Callers hand over owned nodes; the copy drops the mark.
    pub(crate) fn from_nodes(
        context: &EditorContext,
        kind: RichClipboardKind,
        nodes: Vec<NodeRef>,
    ) -> Result<Self, RichClipboardError> {
        // A V6 editable range (a permission anchor) and a V6 inline bookmark anchor (a
        // document-unique name) are not content: copies never carry them.
        let root = super::drafts::element(
            "document",
            vec![("document-id", PropertyValue::from_string("breditor-clipboard"))],
            super::editable_range::strip(&nodes),
        )?;
        let document = Document::try_new(context.schema(), root, context.limits())?;
        Self::try_admit(context, kind, document)
    }
    pub(crate) fn try_admit(
        context: &EditorContext,
        kind: RichClipboardKind,
        document: Document,
    ) -> Result<Self, RichClipboardError> {
        let document = RichDocument::try_admit(context.schema(), document, context.limits())?;
        if document.id()
            != &DocumentId::try_new("breditor-clipboard")
                .map_err(|_| RichClipboardError::Invariant)?
        {
            return Err(RichClipboardError::Kind);
        }
        let root = document.document().root().as_element().ok_or(RichClipboardError::Invariant)?;
        // V6 slice 10: running page content belongs to a document, never to a copy.
        if super::page_running::has_content(root) {
            return Err(RichClipboardError::Kind);
        }
        // V6 slice 18: a text or grid record may carry the notes its references name in one
        // trailing container (the grammar keeps it last); the payload is everything before it.
        let payload = root.children().iter().filter(|node| !notes::is_container(node)).count();
        match kind {
            RichClipboardKind::Text => {
                let node = root.children().get(0).ok_or(RichClipboardError::Kind)?;
                if payload != 1
                    || node
                        .as_element()
                        .is_none_or(|node| node.kind().as_str() != "breditor/paragraph")
                    || super::actions::text_patch::fragment(node)?.is_empty()
                {
                    return Err(RichClipboardError::Kind);
                }
            }
            RichClipboardKind::Grid => {
                let node = root.children().get(0).ok_or(RichClipboardError::Kind)?;
                if payload != 1
                    || node.as_element().is_none_or(|node| node.kind().as_str() != "breditor/table")
                    // A grid record is a cell rectangle; it never carries a table caption.
                    || node
                        .as_element()
                        .and_then(crate::rich_content::table_caption::caption)
                        .is_some()
                    || document
                        .table_ids()
                        .next()
                        .and_then(|id| document.table(id).ok().flatten())
                        .is_none_or(|view| view.geometry().is_hidden())
                {
                    return Err(RichClipboardError::Kind);
                }
            }
            RichClipboardKind::Flow => {}
        }
        for child in root.children() {
            if semantic_table::normalize(&document, child)? != *child {
                return Err(RichClipboardError::Kind);
            }
        }
        Ok(Self { kind, document, carried_heading_births: None })
    }
}
