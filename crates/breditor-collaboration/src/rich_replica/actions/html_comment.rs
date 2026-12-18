//! Shared V6 HTML comments (slice 16): block comment birth at any flow position, its comment data
//! as one writer-owned register, and deletion with an explicit optional fresh floor paragraph.
//! Inline comments are the generic `set_format` of the `breditor/html-comment-anchor` literal.
use crate::{Error, register::Stamp};
use breditor_core::{
    codec::DocumentJsonCodecV2,
    rich_content::{
        RichBlockDraft, RichDocument,
        actions::{
            InsertBlocks as CoreInsert, ReplaceBlocks as CoreReplace,
            SetHtmlCommentText as CoreSetText,
        },
        is_valid_html_comment_text,
    },
};
use loro::LoroDoc;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

/// Owned register of a block comment's data.
const TEXT_FIELD: &str = "html-comment-text";

/// Insert one fresh V6 block comment at a typed flow position.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InsertHtmlComment {
    /// Fresh comment block identity.
    pub block: String,
    /// Existing flow parent, or the document root.
    pub parent: Option<String>,
    /// Direct-child anchor, or append.
    pub before: Option<String>,
    /// Comment data under the sealed V6 law.
    pub text: String,
}
impl InsertHtmlComment {
    fn node(&self) -> Value {
        json!({"kind":"element","type":"breditor/html-comment","entityId":null,"properties":{"breditor/block-id":self.block,"breditor/comment-text":self.text},"children":[]})
    }
    pub(super) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        if let Some(parent) = &self.parent {
            super::super::creation::activate_cell(doc, parent)?;
        }
        let source = super::super::materialize::envelope(doc)?;
        if self
            .parent
            .as_ref()
            .is_none_or(|parent| super::super::creation::find(&source["root"], parent).is_some())
        {
            super::super::clipboard_flow::prepare(doc, self.parent.as_deref())?;
        }
        super::super::clipboard_plan::prepare(
            doc,
            &self.node(),
            self.parent.as_deref(),
            self.before.as_deref(),
        )
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
        ordinal: usize,
    ) -> Result<(), Error> {
        if !is_valid_html_comment_text(&self.text) {
            return Err(Error::Contract("shared HTML comment data"));
        }
        let position = super::super::flow_parent::position(
            document,
            self.parent.as_deref(),
            self.before.as_deref(),
        )?;
        let draft =
            RichBlockDraft::html_comment(&super::super::paragraphs::id(&self.block)?, &self.text)
                .map_err(|_| Error::Contract("shared HTML comment draft"))?;
        let action = CoreInsert::capture(document, &position, vec![draft])
            .map_err(|_| Error::Contract("shared HTML comment capture"))?;
        let Some(edit) = action
            .apply(&super::super::paragraphs::context(codec), document)
            .map_err(|error| crate::limit_or_contract(&error, "shared HTML comment admission"))?
        else {
            return Ok(());
        };
        super::super::clipboard_plan::publish(doc, &self.node(), stamp, ordinal)?;
        // Earlier commands of the same group can move siblings: resolve this order now.
        super::super::placement::move_block(
            doc,
            &self.block,
            self.parent.as_deref(),
            self.before.as_deref(),
            stamp,
            1_000_000,
        )?;
        super::super::clipboard_flow::retain(
            doc,
            codec,
            document,
            edit.document(),
            self.parent.as_deref(),
            stamp,
        )?;
        super::super::paragraphs::verify(doc, codec, edit.document())
    }
}

/// Replace one block comment's data (last writer wins, selective Undo per writer).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetHtmlCommentText {
    /// Existing comment block identity.
    pub block: String,
    /// Comment data under the sealed V6 law.
    pub text: String,
}
impl SetHtmlCommentText {
    pub(super) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        super::prepare_field(doc, &self.block, TEXT_FIELD)
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
    ) -> Result<(), Error> {
        let action =
            CoreSetText::capture(document, &super::super::paragraphs::id(&self.block)?, &self.text)
                .map_err(|_| Error::Contract("shared HTML comment data capture"))?;
        let Some(edit) =
            action.apply(&super::super::paragraphs::context(codec), document).map_err(|error| {
                crate::limit_or_contract(&error, "shared HTML comment data admission")
            })?
        else {
            return Ok(());
        };
        let patch = super::super::model::Patch::set("breditor/comment-text", json!(self.text));
        super::super::model::write_patch(doc, &self.block, TEXT_FIELD, &patch, stamp)?;
        super::super::paragraphs::verify(doc, codec, edit.document())
    }
}

/// Delete one block comment. When it is its flow's only child, the host supplies the fresh
/// empty floor paragraph `paragraph`; otherwise it is `null`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DeleteHtmlComment {
    /// Existing comment block identity.
    pub block: String,
    /// Optional fresh empty floor paragraph identity.
    pub paragraph: Option<String>,
}
impl DeleteHtmlComment {
    fn floor(&self) -> Result<Option<Value>, Error> {
        self.paragraph.as_deref().map(|id| super::super::atom_edit::paragraph(id, "")).transpose()
    }
    fn parent(doc: &LoroDoc, block: &str) -> Result<Option<String>, Error> {
        let source = super::super::materialize::envelope(doc)?;
        if super::super::creation::find(&source["root"], block).is_some() {
            Ok(super::super::paragraphs::layout(&source["root"], block)?.0)
        } else {
            super::super::placement::origin_parent(doc, block)
        }
    }
    pub(super) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        super::super::model::metadata(doc, &self.block)?.ensure_mergeable_map("deletions")?;
        if let Some(floor) = self.floor()? {
            let parent = Self::parent(doc, &self.block)?;
            super::super::clipboard_plan::prepare(
                doc,
                &floor,
                parent.as_deref(),
                Some(&self.block),
            )?;
        }
        Ok(())
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
        ordinal: usize,
    ) -> Result<(), Error> {
        let block = super::super::paragraphs::id(&self.block)?;
        if !document.is_html_comment(&block) {
            return Err(Error::Contract("shared HTML comment target"));
        }
        let floor = self.floor()?;
        let drafts = if let Some(node) = &floor {
            let source = super::super::clipboard_plan::admit(
                codec,
                super::super::clipboard_plan::envelope(doc)?,
                vec![node.clone()],
            )?;
            super::super::clipboard_plan::drafts(&source, std::slice::from_ref(node))?
        } else {
            vec![]
        };
        let action = CoreReplace::capture(document, &block, &block, drafts)
            .map_err(|_| Error::Contract("shared HTML comment delete capture"))?;
        let Some(edit) =
            action.apply(&super::super::paragraphs::context(codec), document).map_err(|error| {
                crate::limit_or_contract(&error, "shared HTML comment delete admission")
            })?
        else {
            return Ok(());
        };
        if let Some(node) = &floor {
            super::super::clipboard_plan::publish(doc, node, stamp, ordinal)?;
            let parent = Self::parent(doc, &self.block)?;
            super::super::placement::move_block(
                doc,
                super::super::creation::block(node)?,
                parent.as_deref(),
                Some(&self.block),
                stamp,
                1_000_000,
            )?;
        }
        super::DeleteBlock { block: self.block.clone() }.apply(doc, stamp)?;
        super::super::paragraphs::verify(doc, codec, edit.document())
    }
}
