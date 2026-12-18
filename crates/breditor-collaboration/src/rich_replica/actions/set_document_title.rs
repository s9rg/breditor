//! Shared V6 document title: insert, replace the text of, or remove the root's leading title.
use crate::{Error, register::Stamp};
use breditor_core::{
    codec::DocumentJsonCodecV2,
    rich_content::{
        BlockId, RichDocument, RichDocumentTitle, actions::SetDocumentTitle as CoreSetTitle,
    },
};
use loro::LoroDoc;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

/// Insert (`text` with a fresh `block` when the document has no title), replace the text of
/// (keeping the title's identity; `block` is then ignored) or remove (`text: null`) the
/// document title, as the local `setDocumentTitle`. Typing inside the title is ordinary
/// `insert_text` / `delete_text` on its block, which replicates character by character.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetDocumentTitle {
    /// Fresh title identity, used only when inserting.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub block: Option<String>,
    /// Plain title text (no line breaks, at most 1024 bytes), or `null` to remove it. The
    /// field is required: a missing `text` is refused rather than read as a removal.
    #[serde(deserialize_with = "present")]
    pub text: Option<String>,
}

fn present<'de, D: serde::Deserializer<'de>>(decoder: D) -> Result<Option<String>, D::Error> {
    Option::<String>::deserialize(decoder)
}

enum Plan {
    Insert { block: String, before: Option<String> },
    Replace(String),
    Remove(String),
    Unchanged,
}

impl SetDocumentTitle {
    fn plan(&self, document: &RichDocument) -> Result<Plan, Error> {
        let existing = RichDocumentTitle::block(document).map(|id| id.as_str().to_owned());
        Ok(match (&self.text, existing) {
            (None, None) => Plan::Unchanged,
            (None, Some(title)) => Plan::Remove(title),
            (Some(_), Some(title)) => Plan::Replace(title),
            (Some(_), None) => {
                let block =
                    self.block.clone().ok_or(Error::Contract("shared document title identity"))?;
                let before = document
                    .document()
                    .root()
                    .as_element()
                    .and_then(|root| root.children().get(0))
                    .and_then(breditor_core::document::NodeRef::as_element)
                    .and_then(|node| {
                        node.properties()
                            .iter()
                            .find(|(name, _)| name.as_str() == "breditor/block-id")
                            .and_then(|(_, value)| value.as_string())
                            .map(str::to_owned)
                    });
                Plan::Insert { block, before }
            }
        })
    }
    fn node(block: &str, text: &str) -> Value {
        let children = if text.is_empty() {
            json!([])
        } else {
            json!([{"kind":"text","text":text,"formats":[]}])
        };
        json!({"kind":"element","type":"breditor/document-title","entityId":null,
            "properties":{"breditor/block-id":block},"children":children})
    }
    pub(super) fn prepare(&self, doc: &LoroDoc, document: &RichDocument) -> Result<(), Error> {
        match self.plan(document)? {
            Plan::Insert { block, before } => {
                let node = Self::node(&block, self.text.as_deref().unwrap_or_default());
                super::super::clipboard_flow::prepare(doc, None)?;
                super::super::clipboard_plan::prepare(doc, &node, None, before.as_deref())
            }
            Plan::Replace(title) => super::super::text_flow::prepare_root(doc, &title),
            Plan::Remove(title) => {
                super::super::model::metadata(doc, &title)?.ensure_mergeable_map("deletions")?;
                Ok(())
            }
            Plan::Unchanged => Ok(()),
        }
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
        ordinal: usize,
    ) -> Result<(), Error> {
        let plan = self.plan(document)?;
        let block = self
            .block
            .as_deref()
            .map(BlockId::try_new)
            .transpose()
            .map_err(|_| Error::Contract("shared document title identity"))?;
        let action = CoreSetTitle::capture(document, block.as_ref(), self.text.as_deref())
            .map_err(|_| Error::Contract("shared document title capture"))?;
        let Some(edit) = action
            .apply(&super::super::paragraphs::context(codec), document)
            .map_err(|error| crate::limit_or_contract(&error, "shared document title admission"))?
        else {
            return Ok(());
        };
        let text = self.text.as_deref().unwrap_or_default();
        match plan {
            Plan::Insert { block, before } => {
                let node = Self::node(&block, text);
                super::super::clipboard_plan::publish(doc, &node, stamp, ordinal)?;
                super::super::placement::move_block(
                    doc,
                    &block,
                    None,
                    before.as_deref(),
                    stamp,
                    1_000_000,
                )?;
                super::super::clipboard_flow::retain(
                    doc,
                    codec,
                    document,
                    edit.document(),
                    None,
                    stamp,
                )?;
            }
            Plan::Replace(title) => {
                let length = super::super::text_flow::view(doc, &title)?.len()?;
                if length > 0 {
                    super::super::text_flow::delete(doc, &title, 0, length)?;
                }
                doc.commit();
                if !text.is_empty() {
                    super::InsertText { block: title, offset: 0, text: text.to_owned() }
                        .apply(doc, stamp)?;
                }
            }
            Plan::Remove(title) => super::DeleteBlock { block: title }.apply(doc, stamp)?,
            Plan::Unchanged => return Ok(()),
        }
        doc.commit();
        super::super::paragraphs::verify(doc, codec, edit.document())
    }
}
