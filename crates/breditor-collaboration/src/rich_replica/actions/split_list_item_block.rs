//! Multi-block item Enter: move a later text block and its following flow into a fresh item.
use crate::{Error, register::Stamp};
use breditor_core::{
    codec::DocumentJsonCodecV2,
    rich_content::{RichDocument, actions::SplitListItem as CoreSplit},
};
use loro::LoroDoc;
use serde::{Deserialize, Serialize};
/// Split a list item before a non-leading paragraph/heading; no text is split or copied.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SplitListItemBlock {
    /// Existing later paragraph/heading identity; it becomes the new item's head.
    pub block: String,
    /// Fresh sibling item identity.
    pub new_item: String,
    /// The item is a task item: the fresh sibling is an unchecked task. Omitted when false,
    /// so existing command JSON and journal entries are byte-identical.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub task: bool,
}
impl SplitListItemBlock {
    pub(super) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        if self.task {
            super::super::list_structure::reserve_task(doc, &self.new_item, false)?;
        } else {
            super::super::list_structure::reserve(doc, &self.new_item, "breditor/list-item", None)?;
        }
        super::super::list_structure::retain_text(doc, &self.block)?;
        super::super::list_structure::prepare(doc)
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
    ) -> Result<(), Error> {
        let id = super::super::paragraphs::id;
        let block = id(&self.block)?;
        // The reserved birth kind must match the item actually split.
        let task = document
            .block_path(&block)
            .and_then(breditor_core::position::NodePath::parent)
            .and_then(|path| document.document().node_at(&path).ok())
            .and_then(breditor_core::document::NodeRef::as_element)
            .is_some_and(|item| item.kind().as_str() == "breditor/task-item");
        if task != self.task {
            return Err(Error::Contract("shared list block split item kind"));
        }
        let action = CoreSplit::capture_block(document, &block, &id(&self.new_item)?)
            .map_err(|_| Error::Contract("shared list block split capture"))?;
        let Some(edit) =
            action.apply(&super::super::paragraphs::context(codec), document).map_err(|error| {
                crate::limit_or_contract(&error, "shared list block split admission")
            })?
        else {
            return Ok(());
        };
        super::super::list_structure::publish(doc, codec, document, edit.document(), stamp)
    }
}
