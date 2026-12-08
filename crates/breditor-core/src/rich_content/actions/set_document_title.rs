//! Guarded V6 document-title insert, replace or remove, as one exact root-flow patch.
use super::{RichAction, RichActionError, RichEdit, flow_patch::FlowPatch};
use crate::{
    document::{FormatSet, NodeRef, PropertyValue, TextNode},
    rich_content::{
        BlockId, RichDocument, RichDocumentTitleError, RichFlowParent, document_title,
        drafts::element,
    },
    state::EditorContext,
};

/// Exact title change with a full-source guard and inverse.
///
/// `Some(text)` replaces the title text (keeping its block identity) or, when the
/// document has none, inserts a title with the supplied identity as the root's first
/// child. `None` removes the title; removing an absent title is an exact no-op.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SetDocumentTitle {
    patch: FlowPatch,
}

impl SetDocumentTitle {
    /// Capture one explicit title intent.
    /// # Errors
    /// Rejects text with a line break or over 1024 bytes, and an insertion without a
    /// block identity. Rich V6 proof (identity uniqueness, grammar) runs on apply.
    pub fn capture(
        document: &RichDocument,
        block: Option<&BlockId>,
        text: Option<&str>,
    ) -> Result<Self, RichActionError> {
        let root = document.document().root().as_element().ok_or(RichActionError::Rewrite)?;
        let mut children = root.children().to_vec();
        let existing = document_title::title_id(document);
        match (text, existing) {
            (None, Some(_)) => {
                children.remove(0);
            }
            (None, None) => {}
            (Some(text), existing) => {
                if !document_title::admits_text(text) {
                    return Err(RichDocumentTitleError::Text.into());
                }
                let id = match existing.as_ref() {
                    Some(id) => id,
                    None => block.ok_or(RichDocumentTitleError::Identity)?,
                };
                let runs = if text.is_empty() {
                    vec![]
                } else {
                    vec![NodeRef::text(
                        TextNode::try_new(text.to_owned(), FormatSet::default())
                            .map_err(|_| RichDocumentTitleError::Text)?,
                    )]
                };
                let node = element(
                    "document-title",
                    vec![("block-id", PropertyValue::from_string(id.as_str()))],
                    runs,
                )?;
                if existing.is_some() {
                    children[0] = node;
                } else {
                    children.insert(0, node);
                }
            }
        }
        Ok(Self {
            patch: FlowPatch::rewrite_children(document, &RichFlowParent::Document, children)?,
        })
    }

    /// Publish one title change or an exact no-op; older languages never widen.
    /// # Errors
    /// Rejects non-V6 context, stale source and complete-tree resource/policy failures.
    pub fn apply(
        &self,
        context: &EditorContext,
        document: &RichDocument,
    ) -> Result<Option<RichEdit>, RichActionError> {
        if !context.schema().supports_rich_document_title() {
            return Err(RichDocumentTitleError::Profile.into());
        }
        self.patch.edit(
            context,
            document,
            RichAction::SetDocumentTitle(Self { patch: self.patch.inverse() }),
        )
    }
}
