//! V6 document title through the exclusive local owner (`docs/RICH_LANGUAGE_V6.md` §13).
//!
//! The title is the root's optional first child. Typing inside it uses the ordinary
//! text commands on its block id. These commands add the title-specific native rules:
//! inserting, replacing or removing the title as one history group; Enter, which never
//! splits the title and moves the caret to the body start; and a multi-line paste,
//! which keeps the first line in the title and inserts the rest at the body start.
use super::{
    RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichLocalSnapshot,
    RichPendingFormatsUpdate, RichSelectionUpdate,
};
use crate::{
    document::{FormatSet, TextFragment, TextRun},
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, RichBlockDraft, RichDocument, RichDocumentTitleError, RichFlowParent,
        RichFlowPosition, RichSelectionKind, RichTextPoint,
        actions::{InsertBlocks, ReplaceTextRange, RichAction, RichActionError, SetDocumentTitle},
        ast_properties, document_title,
    },
};

impl RichLocalSession {
    /// Insert (`Some` text, with `block` naming a fresh identity when the document has no
    /// title), replace or remove (`None`) the document title as one history group.
    ///
    /// Replacing keeps the title's identity, and `block` is then ignored. A text selection
    /// with an endpoint in a removed title becomes a caret at the first body text position. Setting the current state is an
    /// admitted no-op.
    /// # Errors
    /// Stale observation, read-only owner, non-V6 context, text with a line break or over
    /// 1024 bytes, a missing or reused identity and every admission failure are atomic.
    pub fn set_document_title(
        &mut self,
        snapshot: &RichLocalSnapshot,
        block: Option<&BlockId>,
        text: Option<&str>,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_document_title()?;
        let document = &self.state.document;
        let removed_selection = text.is_none() && self.selection_touches_title();
        let action = SetDocumentTitle::capture(document, block, text)?;
        // The caret goes to the first text position of the body (into a list, quote, table
        // cell or caption when the body starts with one).
        let update =
            if removed_selection {
                RichSelectionUpdate::Set(first_body_caret(document).map(|point| {
                    RichSelectionKind::TextRange { anchor: point.clone(), focus: point }
                }))
            } else {
                RichSelectionUpdate::Map
            };
        let pending = if matches!(update, RichSelectionUpdate::Map) {
            RichPendingFormatsUpdate::Map
        } else {
            RichPendingFormatsUpdate::Set(None)
        };
        self.dispatch_with_pending_formats(
            snapshot,
            &[RichAction::SetDocumentTitle(action)],
            update,
            pending,
        )
    }

    /// Enter in the title. The title is never split: selected title text is deleted, and
    /// the caret moves to the start of the first body block when that is a root text
    /// block; otherwise a fresh empty `paragraph` is inserted at the body start and the
    /// caret placed in it. One history group (selection-only when nothing changes).
    /// # Errors
    /// A selection that is not inside the title, a reused identity, a non-V6 context,
    /// stale/read-only owners and admission failures are atomic.
    pub fn enter_document_body(
        &mut self,
        snapshot: &RichLocalSnapshot,
        paragraph: &BlockId,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_document_title()?;
        if !self.selection_in_title() {
            return Err(RichActionError::from(RichDocumentTitleError::Selection).into());
        }
        let mut actions = Vec::new();
        let mut document = self.state.document.clone();
        if let Some(selection) = self.state.selection.as_ref()
            && let RichSelectionKind::TextRange { anchor, focus } = selection.kind()
            && anchor != focus
        {
            let action = ReplaceTextRange::capture(&document, selection, &TextFragment::empty())?;
            let action = RichAction::ReplaceTextRange(action);
            document = action
                .apply(&self.context, &document)?
                .ok_or(RichActionError::Rewrite)?
                .document()
                .clone();
            actions.push(action);
        }
        let point = if let Some(point) = body_start(&document, 1)? {
            point
        } else {
            let before = root_child_id(&document, 1);
            let draft = RichBlockDraft::paragraph(paragraph, &TextFragment::empty())
                .map_err(RichActionError::from)?;
            let position = RichFlowPosition::new(RichFlowParent::Document, before);
            actions.push(RichAction::InsertBlocks(InsertBlocks::capture(
                &document,
                &position,
                vec![draft],
            )?));
            RichTextPoint::new(paragraph.clone(), TextOffset::ZERO, Affinity::After)
        };
        self.dispatch_with_pending_formats(
            snapshot,
            &actions,
            RichSelectionUpdate::Set(Some(RichSelectionKind::TextRange {
                anchor: point.clone(),
                focus: point,
            })),
            RichPendingFormatsUpdate::Set(None),
        )
    }

    /// Paste plain text into the title. The first line replaces the title selection; each
    /// further line (split at CR LF, LF or CR) becomes a paragraph, with identities taken
    /// in order from `paragraphs`, inserted at the body start. The caret ends after the
    /// pasted text. One history group.
    /// # Errors
    /// A selection that is not inside the title, too few identities, a title over 1024
    /// bytes, a non-V6 context, stale/read-only owners and admission failures are atomic.
    pub fn paste_document_title_text(
        &mut self,
        snapshot: &RichLocalSnapshot,
        text: &str,
        paragraphs: &[BlockId],
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_document_title()?;
        if !self.selection_in_title() {
            return Err(RichActionError::from(RichDocumentTitleError::Selection).into());
        }
        let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
        let mut lines = normalized.split('\n');
        let first = lines.next().unwrap_or_default();
        let rest = lines.collect::<Vec<_>>();
        if rest.len() > paragraphs.len() {
            return Err(RichActionError::from(RichDocumentTitleError::Identity).into());
        }
        let selection = self.state.selection.as_ref().ok_or(RichActionError::SelectionKind)?;
        let fragment = if first.is_empty() {
            TextFragment::empty()
        } else {
            TextRun::try_new(first, FormatSet::default())
                .map_err(|_| RichActionError::TextPrimitive)?
                .into()
        };
        let replace = ReplaceTextRange::capture(&self.state.document, selection, &fragment)?;
        let mut caret = replace.insertion_end().clone();
        let replace = RichAction::ReplaceTextRange(replace);
        let mut actions = vec![replace];
        if !rest.is_empty() {
            let document = actions[0]
                .apply(&self.context, &self.state.document)?
                .map_or_else(|| self.state.document.clone(), |edit| edit.document().clone());
            let drafts = rest
                .iter()
                .zip(paragraphs)
                .map(|(line, id)| {
                    let text = if line.is_empty() {
                        TextFragment::empty()
                    } else {
                        TextRun::try_new(*line, FormatSet::default())
                            .map_err(|_| RichActionError::TextPrimitive)?
                            .into()
                    };
                    RichBlockDraft::paragraph(id, &text).map_err(RichActionError::from)
                })
                .collect::<Result<Vec<_>, RichActionError>>()?;
            let position =
                RichFlowPosition::new(RichFlowParent::Document, root_child_id(&document, 1));
            actions.push(RichAction::InsertBlocks(InsertBlocks::capture(
                &document, &position, drafts,
            )?));
            let last = rest.last().copied().unwrap_or_default();
            let length = u64::try_from(last.encode_utf16().count())
                .map_err(|_| RichActionError::TextPrimitive)?;
            caret = RichTextPoint::new(
                paragraphs[rest.len() - 1].clone(),
                TextOffset::try_new(length).map_err(|_| RichActionError::TextPrimitive)?,
                Affinity::Before,
            );
        }
        self.dispatch_with_pending_formats(
            snapshot,
            &actions,
            RichSelectionUpdate::Set(Some(RichSelectionKind::TextRange {
                anchor: caret.clone(),
                focus: caret,
            })),
            RichPendingFormatsUpdate::Set(None),
        )
    }

    fn require_document_title(&self) -> Result<(), RichLocalSessionError> {
        if self.context.schema().supports_rich_document_title() {
            Ok(())
        } else {
            Err(RichActionError::from(RichDocumentTitleError::Profile).into())
        }
    }

    /// Whether the current text selection has an endpoint in the title.
    fn selection_touches_title(&self) -> bool {
        let document = &self.state.document;
        self.state.selection.as_ref().is_some_and(|selection| match selection.kind() {
            RichSelectionKind::TextRange { anchor, focus } => {
                document_title::is_title_block(document, anchor.block())
                    || document_title::is_title_block(document, focus.block())
            }
            _ => false,
        })
    }

    /// Whether the current text selection has both endpoints in the title.
    fn selection_in_title(&self) -> bool {
        let document = &self.state.document;
        self.state.selection.as_ref().is_some_and(|selection| match selection.kind() {
            RichSelectionKind::TextRange { anchor, focus } => {
                document_title::is_title_block(document, anchor.block())
                    && document_title::is_title_block(document, focus.block())
            }
            _ => false,
        })
    }
}

/// The block identity of the root child at `index`, if any.
fn root_child_id(document: &RichDocument, index: usize) -> Option<BlockId> {
    document
        .document()
        .root()
        .as_element()?
        .children()
        .get(index)
        .and_then(crate::document::NodeRef::as_element)
        .and_then(|node| ast_properties::string(node, "block-id").ok())
        .and_then(|id| BlockId::try_new(id).ok())
}

/// A caret at the start of the root child at `index` when that child is a root text block
/// (paragraph, heading or code block); `None` for any other block or no block.
fn body_start(
    document: &RichDocument,
    index: usize,
) -> Result<Option<RichTextPoint>, RichActionError> {
    let text_block = document
        .document()
        .root()
        .as_element()
        .and_then(|root| root.children().get(index))
        .and_then(crate::document::NodeRef::as_element)
        .is_some_and(|node| {
            matches!(
                node.kind().as_str(),
                "breditor/paragraph" | "breditor/heading" | "breditor/code-block"
            )
        });
    if !text_block {
        return Ok(None);
    }
    let id = root_child_id(document, index).ok_or(RichActionError::Rewrite)?;
    Ok(Some(RichTextPoint::new(id, TextOffset::ZERO, Affinity::After)))
}

/// A caret at the start of the first body text block in document order (after the title).
fn first_body_caret(document: &RichDocument) -> Option<RichTextPoint> {
    fn visit(node: &crate::document::NodeRef) -> Option<BlockId> {
        let element = node.as_element()?;
        if matches!(
            element.kind().as_str(),
            "breditor/paragraph"
                | "breditor/heading"
                | "breditor/code-block"
                | "breditor/details-summary"
        ) {
            return ast_properties::string(element, "block-id")
                .ok()
                .and_then(|id| BlockId::try_new(id).ok());
        }
        element.children().iter().find_map(visit)
    }
    let root = document.document().root().as_element()?;
    let id = root.children().iter().skip(1).find_map(visit)?;
    Some(RichTextPoint::new(id, TextOffset::ZERO, Affinity::After))
}
