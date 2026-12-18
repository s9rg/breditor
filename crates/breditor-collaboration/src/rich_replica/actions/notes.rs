//! Shared V6 footnotes and endnotes (slice 18). A note is a root-placed `breditor/note` block
//! (the projection gathers the notes into the trailing container, so concurrent first notes
//! never race on a container), its body replicates like any container, its kind is one owned
//! register, and each reference is the generic `breditor/note-reference` format on its anchor.
use super::{DeleteBlock, SetFormat};
use crate::{Error, register::Stamp};
use breditor_core::{
    codec::DocumentJsonCodecV2,
    position::TextOffset,
    rich_content::{
        BlockId, RichDocument, RichNoteKind,
        actions::{ConvertNote as CoreConvert, InsertNote as CoreInsert, RemoveNote as CoreRemove},
    },
};
use loro::LoroDoc;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

/// Owned register of a note's kind.
pub(in crate::rich_replica) const KIND_FIELD: &str = "note-kind";

fn kind(code: i64) -> Result<RichNoteKind, Error> {
    RichNoteKind::from_code(code).ok_or(Error::Contract("shared note kind"))
}
fn literal(id: &str, kind: i64) -> Value {
    json!({"type":"breditor/note-reference","properties":{"breditor/note-id":id,"breditor/note-kind":kind}})
}
fn encoded(codec: &DocumentJsonCodecV2, document: &RichDocument) -> Result<Value, Error> {
    serde_json::from_str(
        &codec.encode(document.document()).map_err(|_| Error::Contract("shared note AST"))?,
    )
    .map_err(|_| Error::Contract("shared note AST"))
}
/// The block identity of note `id` in the projected document.
fn note_block(
    codec: &DocumentJsonCodecV2,
    document: &RichDocument,
    id: &str,
) -> Result<Option<String>, Error> {
    let source = encoded(codec, document)?;
    let notes = source["root"]["children"]
        .as_array()
        .and_then(|children| children.iter().find(|child| child["type"] == "breditor/notes"))
        .and_then(|container| container["children"].as_array().cloned())
        .unwrap_or_default();
    Ok(notes
        .iter()
        .find(|note| note["properties"]["breditor/note-id"] == id)
        .and_then(|note| note["properties"]["breditor/block-id"].as_str().map(str::to_owned)))
}
/// Every reference run interval to note `id`: text block, UTF-16 offset and length.
fn references(
    codec: &DocumentJsonCodecV2,
    document: &RichDocument,
    id: &str,
) -> Result<Vec<(String, u32, u32)>, Error> {
    fn walk(node: &Value, id: &str, out: &mut Vec<(String, u32, u32)>) -> Result<(), Error> {
        let children = node["children"].as_array().cloned().unwrap_or_default();
        if children.iter().any(|child| child["kind"] == "text") {
            let block = node["properties"]["breditor/block-id"]
                .as_str()
                .ok_or(Error::Contract("shared note text block"))?;
            let mut offset = 0_u32;
            for run in &children {
                let text = run["text"].as_str().unwrap_or_default();
                let length =
                    u32::try_from(text.encode_utf16().count()).map_err(|_| Error::Offset)?;
                let names = run["formats"].as_array().is_some_and(|formats| {
                    formats.iter().any(|format| {
                        format["type"] == "breditor/note-reference"
                            && format["properties"]["breditor/note-id"] == id
                    })
                });
                if names {
                    match out.last_mut() {
                        Some(last) if last.0 == block && last.1 + last.2 == offset => {
                            last.2 += length;
                        }
                        _ => out.push((block.to_owned(), offset, length)),
                    }
                }
                offset += length;
            }
            return Ok(());
        }
        for child in &children {
            walk(child, id, out)?;
        }
        Ok(())
    }
    let mut out = Vec::new();
    walk(&encoded(codec, document)?["root"], id, &mut out)?;
    Ok(out)
}

/// Create note `id` of `kind` with `body`, referenced from one anchor interval.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InsertNote {
    /// Anchor text block.
    pub block: String,
    /// Scalar-aligned UTF-16 anchor start.
    pub offset: u32,
    /// Scalar-aligned UTF-16 anchor length (controls anchor one grapheme).
    pub length: u32,
    /// 1 footnote, 2 endnote.
    pub kind: i64,
    /// Fresh note identity (`[a-z0-9][a-z0-9-]{0,63}`).
    pub id: String,
    /// Fresh note block identity.
    pub note: String,
    /// Fresh body flow records.
    pub body: Vec<Value>,
}
impl InsertNote {
    fn node(&self) -> Value {
        json!({"kind":"element","type":"breditor/note","entityId":null,
            "properties":{"breditor/block-id":self.note,"breditor/note-id":self.id,
                "breditor/note-kind":self.kind},
            "children":self.body})
    }
    pub(super) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        super::super::text_flow::prepare_root(doc, &self.block)?;
        super::super::clipboard_plan::prepare(doc, &self.node(), None, None)
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
        ordinal: usize,
    ) -> Result<(), Error> {
        let source = super::super::clipboard_plan::admit(
            codec,
            super::super::clipboard_plan::envelope(doc)?,
            self.body.clone(),
        )?;
        let drafts = super::super::clipboard_plan::drafts(&source, &self.body)?;
        let container =
            BlockId::try_new(super::super::materialize::notes_container_id(document.id().as_str()))
                .map_err(|_| Error::Contract("shared notes container identity"))?;
        let end = self.offset.checked_add(self.length).ok_or(Error::Offset)?;
        let action = CoreInsert::capture_in(
            document,
            &super::super::paragraphs::id(&self.block)?,
            TextOffset::try_new(u64::from(self.offset)).map_err(|_| Error::Offset)?,
            TextOffset::try_new(u64::from(end)).map_err(|_| Error::Offset)?,
            kind(self.kind)?,
            &self.id,
            drafts,
            Some((&super::super::paragraphs::id(&self.note)?, &container)),
        )
        .map_err(|_| Error::Contract("shared note capture"))?;
        let Some(edit) = action
            .apply(&super::super::paragraphs::context(codec), document)
            .map_err(|error| crate::limit_or_contract(&error, "shared note admission"))?
        else {
            return Ok(());
        };
        super::super::clipboard_plan::publish(doc, &self.node(), stamp, ordinal)?;
        super::super::placement::move_block(doc, &self.note, None, None, stamp, 1_000_000)?;
        SetFormat {
            block: self.block.clone(),
            offset: self.offset,
            length: self.length,
            format: literal(&self.id, self.kind),
            enabled: true,
        }
        .apply(doc, stamp, ordinal)?;
        super::super::paragraphs::verify(doc, codec, edit.document())
    }
}

/// Remove note `id` and every reference to it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RemoveNote {
    /// Existing note (or dangling reference) identity.
    pub id: String,
}
impl RemoveNote {
    pub(super) fn prepare(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
    ) -> Result<(), Error> {
        if let Some(block) = note_block(codec, document, &self.id)? {
            super::super::model::metadata(doc, &block)?.ensure_mergeable_map("deletions")?;
        }
        for (block, _, _) in references(codec, document, &self.id)? {
            super::super::text_flow::prepare_root(doc, &block)?;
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
        let action = CoreRemove::capture(document, &self.id)
            .map_err(|_| Error::Contract("shared note removal capture"))?;
        let Some(edit) = action
            .apply(&super::super::paragraphs::context(codec), document)
            .map_err(|error| crate::limit_or_contract(&error, "shared note removal admission"))?
        else {
            return Ok(());
        };
        for (block, offset, length) in references(codec, document, &self.id)? {
            SetFormat { block, offset, length, format: literal(&self.id, 1), enabled: false }
                .apply(doc, stamp, ordinal)?;
        }
        if let Some(block) = note_block(codec, document, &self.id)? {
            DeleteBlock { block }.apply(doc, stamp)?;
        }
        super::super::paragraphs::verify(doc, codec, edit.document())
    }
}

/// Switch note `id` and its references between footnote and endnote.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ConvertNote {
    /// Existing note identity.
    pub id: String,
    /// 1 footnote, 2 endnote.
    pub kind: i64,
}
impl ConvertNote {
    pub(super) fn prepare(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
    ) -> Result<(), Error> {
        if let Some(block) = note_block(codec, document, &self.id)? {
            super::prepare_field(doc, &block, KIND_FIELD)?;
        }
        for (block, _, _) in references(codec, document, &self.id)? {
            super::super::text_flow::prepare_root(doc, &block)?;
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
        let action = CoreConvert::capture(document, &self.id, kind(self.kind)?)
            .map_err(|_| Error::Contract("shared note conversion capture"))?;
        let Some(edit) =
            action.apply(&super::super::paragraphs::context(codec), document).map_err(|error| {
                crate::limit_or_contract(&error, "shared note conversion admission")
            })?
        else {
            return Ok(());
        };
        for (block, offset, length) in references(codec, document, &self.id)? {
            SetFormat {
                block,
                offset,
                length,
                format: literal(&self.id, self.kind),
                enabled: true,
            }
            .apply(doc, stamp, ordinal)?;
        }
        if let Some(block) = note_block(codec, document, &self.id)? {
            let patch = super::super::model::Patch::set("breditor/note-kind", json!(self.kind));
            super::super::model::write_patch(doc, &block, KIND_FIELD, &patch, stamp)?;
        }
        super::super::paragraphs::verify(doc, codec, edit.document())
    }
}
