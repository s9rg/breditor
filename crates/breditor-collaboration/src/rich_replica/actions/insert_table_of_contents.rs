//! Shared V6 contents block (slice 11) birth at an explicit document-root position.
use crate::{Error, register::Stamp};
use breditor_core::{
    codec::DocumentJsonCodecV2,
    rich_content::{RichBlockDraft, RichDocument, actions::InsertBlocks as CoreInsert},
};
use loro::LoroDoc;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

/// Insert one fresh V6 contents block directly below the document root.
///
/// There is no parent field: a contents block is root-only, so a non-root position is not
/// representable. The before-anchor must be a visible root block (or append).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InsertTableOfContents {
    /// Fresh contents-block identity.
    pub block: String,
    /// Direct root-child anchor, or append.
    pub before: Option<String>,
    /// Optional deepest listed heading level, 1–6 (omitted on the wire when absent).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_level: Option<u8>,
}
impl InsertTableOfContents {
    fn node(&self) -> Value {
        let mut properties = json!({"breditor/block-id":self.block});
        if let Some(level) = self.max_level {
            properties["breditor/max-level"] = json!(level);
        }
        json!({"kind":"element","type":"breditor/table-of-contents","entityId":null,"properties":properties,"children":[]})
    }
    pub(super) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        super::super::clipboard_flow::prepare(doc, None)?;
        super::super::clipboard_plan::prepare(doc, &self.node(), None, self.before.as_deref())
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
        ordinal: usize,
    ) -> Result<(), Error> {
        let position = super::super::flow_parent::position(document, None, self.before.as_deref())?;
        if self.max_level.is_some_and(|level| !(1..=6).contains(&level)) {
            return Err(Error::Contract("shared contents block level"));
        }
        let draft = RichBlockDraft::table_of_contents(
            &super::super::paragraphs::id(&self.block)?,
            self.max_level,
        )
        .map_err(|_| Error::Contract("shared contents block draft"))?;
        let action = CoreInsert::capture(document, &position, vec![draft])
            .map_err(|_| Error::Contract("shared contents block capture"))?;
        let Some(edit) = action
            .apply(&super::super::paragraphs::context(codec), document)
            .map_err(|error| crate::limit_or_contract(&error, "shared contents block admission"))?
        else {
            return Ok(());
        };
        super::super::clipboard_plan::publish(doc, &self.node(), stamp, ordinal)?;
        // As for rules: resolve this command's root order now, with an owned occurrence,
        // because earlier commands of the same group can move siblings.
        super::super::placement::move_block(
            doc,
            &self.block,
            None,
            self.before.as_deref(),
            stamp,
            1_000_000,
        )?;
        super::super::clipboard_flow::retain(doc, codec, document, edit.document(), None, stamp)?;
        super::super::paragraphs::verify(doc, codec, edit.document())
    }
}
