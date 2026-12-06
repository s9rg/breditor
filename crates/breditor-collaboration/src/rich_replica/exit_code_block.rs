//! Guarded code exit lowers to existing independently owned flow creation and UI recipes.
use super::{
    Command, PendingFormatsUpdate, RichReplica, SelectionUpdate, SharedObservation,
    actions::{DeleteText, InsertBlocks},
    selection::{Selection, TextPoint},
};
use crate::{Error, anchor::Affinity};
use breditor_core::rich_content::BlockId;
use serde_json::{Value, json};

impl RichReplica {
    /// Enter a fresh plain paragraph directly after the current code block, in the same flow.
    ///
    /// The entire code body/language and original next sibling survive, including
    /// when the caret is in the middle. One original `InsertBlocks` command plus
    /// explicit after-selection and cleared pending formats forms one selective
    /// history group. No new model, journal tag, wire operation or AST replacement.
    ///
    /// # Errors
    /// Stale/foreign observations and read-only reject first. Non-code/ranged
    /// selections, reused identities, invalid placement or limits are atomic failures.
    pub fn exit_code_block_guarded(
        &mut self,
        observation: &SharedObservation,
        paragraph: &str,
    ) -> Result<bool, Error> {
        self.check(observation)?;
        self.require_writable()?;
        if !self.protocol.structural() {
            return Err(Error::Contract("code exit requires structural V2"));
        }
        let selection = self.selection()?.ok_or(Error::Contract("code exit requires caret"))?;
        let caret = selection.caret().ok_or(Error::Contract("code exit requires caret"))?;
        if super::selection::kind(&self.document, &caret.block)? != "breditor/code-block" {
            return Err(Error::Contract("code exit requires code block"));
        }
        let block = super::paragraphs::id(&caret.block)?;
        self.document
            .flow_position_after(&block)
            .ok_or(Error::Contract("code exit flow parent"))?;
        super::paragraphs::id(paragraph)?;
        let root: Value = serde_json::from_str(&self.canonical)?;
        let (parent, before) = super::paragraphs::layout(&root["root"], &caret.block)?;
        let next = TextPoint { block: paragraph.into(), offset: 0, affinity: Affinity::After };
        self.apply_with_state(
            vec![Command::InsertBlocks(InsertBlocks {
                parent,
                before,
                nodes: vec![json!({
                    "kind":"element", "type":"breditor/paragraph", "entityId":null,
                    "properties":{"breditor/block-id":paragraph}, "children":[]
                })],
            })],
            SelectionUpdate::Set(Some(Selection::TextRange { anchor: next.clone(), focus: next })),
            PendingFormatsUpdate::Set(None),
        )
    }

    /// Second Enter of a double-Enter exit: drop the trailing LF and enter a new paragraph.
    ///
    /// Requires one collapsed caret at the end of a code block whose last character
    /// is U+000A. One `DeleteText` of that LF and the ordinary `InsertBlocks` after
    /// the block form one selective-history group, so Undo restores both exactly.
    /// No new model, journal tag or wire operation.
    ///
    /// # Errors
    /// Stale/foreign observations and read-only reject first. Any other caret or text,
    /// reused identities, invalid placement or limits are atomic failures.
    pub fn exit_code_block_from_blank_line_guarded(
        &mut self,
        observation: &SharedObservation,
        paragraph: &str,
    ) -> Result<bool, Error> {
        self.check(observation)?;
        self.require_writable()?;
        if !self.protocol.structural() {
            return Err(Error::Contract("code exit requires structural V2"));
        }
        let selection = self.selection()?.ok_or(Error::Contract("code exit requires caret"))?;
        let caret = selection.caret().ok_or(Error::Contract("code exit requires caret"))?;
        if super::selection::kind(&self.document, &caret.block)? != "breditor/code-block" {
            return Err(Error::Contract("code exit requires code block"));
        }
        let element = self
            .document
            .block_path(
                &BlockId::try_new(&caret.block)
                    .map_err(|_| Error::Contract("code exit requires code block"))?,
            )
            .and_then(|path| self.document.document().node_at(path).ok())
            .and_then(breditor_core::document::NodeRef::as_element)
            .ok_or(Error::Contract("code exit requires code block"))?;
        let units: Vec<u16> = element
            .children()
            .iter()
            .filter_map(breditor_core::document::NodeRef::as_text)
            .flat_map(|run| run.text().encode_utf16())
            .collect();
        let length = u32::try_from(units.len()).map_err(|_| Error::Offset)?;
        if length == 0 || caret.offset != length || units.last() != Some(&0x0a) {
            return Err(Error::Contract("code exit requires a trailing blank line"));
        }
        let block = super::paragraphs::id(&caret.block)?;
        self.document
            .flow_position_after(&block)
            .ok_or(Error::Contract("code exit flow parent"))?;
        super::paragraphs::id(paragraph)?;
        let root: Value = serde_json::from_str(&self.canonical)?;
        let (parent, before) = super::paragraphs::layout(&root["root"], &caret.block)?;
        let next = TextPoint { block: paragraph.into(), offset: 0, affinity: Affinity::After };
        self.apply_with_state(
            vec![
                Command::DeleteText(DeleteText {
                    block: caret.block.clone(),
                    offset: length - 1,
                    length: 1,
                }),
                Command::InsertBlocks(InsertBlocks {
                    parent,
                    before,
                    nodes: vec![json!({
                        "kind":"element", "type":"breditor/paragraph", "entityId":null,
                        "properties":{"breditor/block-id":paragraph}, "children":[]
                    })],
                }),
            ],
            SelectionUpdate::Set(Some(Selection::TextRange { anchor: next.clone(), focus: next })),
            PendingFormatsUpdate::Set(None),
        )
    }
}
