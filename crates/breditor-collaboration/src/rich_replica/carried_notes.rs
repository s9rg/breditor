//! Shared clipboard notes are fresh, root-placed blocks owned by the paste writer.
use super::{ClipboardNamespace, Command, RichReplica, actions::PasteCarriedNotes};
use crate::{Error, register::Stamp};
use breditor_core::rich_content::{
    RichClipboardError, RichClipboardFragment, RichClipboardIdAllocator, RichDocument,
};
use serde_json::Value;

pub(super) fn paste_commands(paste: Command, notes: Option<PasteCarriedNotes>) -> Vec<Command> {
    let mut commands = vec![paste];
    commands.extend(notes.map(Command::PasteCarriedNotes));
    commands
}

/// The independent whole-document plan covers the body. The note action verifies the appended container.
pub(super) fn matches_document_body(actual: &RichDocument, expected: &RichDocument) -> bool {
    use breditor_core::document::{ElementNode, NodeRef};
    fn notes(root: &ElementNode) -> Option<&ElementNode> {
        root.children()
            .iter()
            .next_back()
            .and_then(NodeRef::as_element)
            .filter(|node| node.kind().as_str() == "breditor/notes")
    }
    let (Some(actual), Some(expected)) =
        (actual.document().root().as_element(), expected.document().root().as_element())
    else {
        return false;
    };
    let Some(actual_notes) = notes(actual) else {
        return false;
    };
    let expected_notes = notes(expected);
    let size = expected.children().len() - usize::from(expected_notes.is_some());
    actual.children().len() == size + 1
        && actual.kind() == expected.kind()
        && actual.entity_id() == expected.entity_id()
        && actual.properties() == expected.properties()
        && actual.children().iter().take(size).eq(expected.children().iter().take(size))
        && expected_notes.is_none_or(|notes| {
            actual_notes.properties() == notes.properties()
                && actual_notes
                    .children()
                    .iter()
                    .take(notes.children().len())
                    .eq(notes.children().iter())
        })
}

impl RichReplica {
    pub(super) fn internal_note_namespace(&self) -> Result<ClipboardNamespace, Error> {
        let (_, writer, counter) = Stamp::next(&self.doc)?.words();
        ClipboardNamespace::try_new(&format!("note-paste-{writer:x}-{counter:x}"))
    }
    pub(super) fn split_clipboard_notes(
        &self,
        clipboard: &RichClipboardFragment,
        allocator: &mut dyn RichClipboardIdAllocator,
    ) -> Result<(RichClipboardFragment, Option<PasteCarriedNotes>), Error> {
        if !self.protocol.notes() {
            return Ok((clipboard.clone(), None));
        }
        let context = super::paragraphs::context(&self.codec);
        let (_, writer, counter) = Stamp::next(&self.doc)?.words();
        let mut index = 0_u32;
        let split = clipboard
            .split_notes_with_fresh_ids(&context, &self.document, allocator, || {
                index = index.checked_add(1).ok_or(RichClipboardError::Allocation)?;
                Ok(format!("paste-{writer:x}-{counter:x}-{index:x}"))
            })
            .map_err(|_| Error::Contract("shared carried clipboard notes"))?;
        if split.notes.is_empty() || self.restricted.is_some() {
            return Ok((split.content, None));
        }
        let carried = split
            .content
            .with_carried_notes(&context, split.notes)
            .map_err(|_| Error::Contract("shared carried note payload"))?;
        let raw: Value = serde_json::from_str(
            &self
                .codec
                .encode(carried.document().document())
                .map_err(|_| Error::Contract("shared carried note encoding"))?,
        )?;
        let nodes = raw["root"]["children"]
            .as_array()
            .and_then(|children| children.last())
            .filter(|node| node["type"] == "breditor/notes")
            .and_then(|container| container["children"].as_array())
            .cloned()
            .ok_or(Error::Contract("shared carried notes container"))?;
        Ok((split.content, Some(PasteCarriedNotes { nodes })))
    }
}
