//! Lower admitted board edits into individual property registers, text and object births.
use super::super::{
    clipboard_flow, clipboard_plan, creation, flow_parent, materialize, model, paragraphs,
    placement, planning, text_flow, whiteboards,
};
use crate::{Error, anchor::Affinity, register::Stamp};
use breditor_core::{
    codec::DocumentJsonCodecV2,
    rich_content::{
        RichDocument,
        actions::{
            EditWhiteboard, InsertBlocks, ReplaceBlocks, RichWhiteboardChange,
            RichWhiteboardNewObject, RichWhiteboardObjectPatch,
        },
    },
};
use loro::LoroDoc;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, BTreeSet};

/// Insert an empty whiteboard at an explicit flow position.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct InsertWhiteboard {
    /// Fresh block identity.
    pub block: String,
    /// Optional flow parent identity.
    pub parent: Option<String>,
    /// Direct-child anchor, or append.
    pub before: Option<String>,
    /// Plain title.
    pub title: String,
    /// Frame height in CSS pixels.
    pub height: i64,
}

/// Delete a whiteboard, with an optional new paragraph for an empty flow.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct DeleteWhiteboard {
    /// Existing board identity.
    pub block: String,
    /// Optional fresh floor paragraph.
    pub paragraph: Option<String>,
}

/// Change title and height independently.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct SetWhiteboard {
    /// Existing board identity.
    pub block: String,
    /// Replacement title.
    pub title: Option<String>,
    /// Replacement height.
    pub height: Option<i64>,
}

/// Add board objects as one history group.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct AddWhiteboardObjects {
    /// Existing board identity.
    pub block: String,
    /// Objects with fresh block and board-local identities.
    pub objects: Vec<RichWhiteboardNewObject>,
}

/// Update one or more objects' properties in one history group.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct UpdateWhiteboardObjects {
    /// Existing board identity.
    pub block: String,
    /// Object-local changes.
    pub patches: Vec<RichWhiteboardObjectPatch>,
}

/// Delete one or more objects from a board.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct DeleteWhiteboardObjects {
    /// Existing board identity.
    pub block: String,
    /// Board-local object identities.
    pub ids: Vec<String>,
}

/// Edit the plain text of one board object.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct SetWhiteboardObjectText {
    /// Existing board identity.
    pub block: String,
    /// Board-local object identity.
    pub object: String,
    /// Replacement content.
    pub text: String,
}

impl InsertWhiteboard {
    fn node(&self) -> Value {
        json!({"kind":"element","type":"breditor/whiteboard","entityId":null,
            "properties":{"breditor/block-id":self.block,"breditor/title":self.title,"breditor/board-height":self.height},"children":[]})
    }

    pub(super) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        let source = super::super::materialize::envelope(doc)?;
        if self
            .parent
            .as_ref()
            .is_none_or(|parent| creation::find(&source["root"], parent).is_some())
        {
            clipboard_flow::prepare(doc, self.parent.as_deref())?;
        }
        clipboard_plan::prepare(doc, &self.node(), self.parent.as_deref(), self.before.as_deref())
    }

    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
        ordinal: usize,
    ) -> Result<(), Error> {
        let node = self.node();
        let drafts = drafts(doc, codec, &node)?;
        let position =
            flow_parent::position(document, self.parent.as_deref(), self.before.as_deref())?;
        let edit = InsertBlocks::capture(document, &position, drafts)
            .map_err(|_| Error::Contract("shared whiteboard placement"))?
            .apply(&paragraphs::context(codec), document)
            .map_err(|_| Error::Contract("shared whiteboard insertion"))?
            .ok_or(Error::Contract("shared whiteboard insertion result"))?;
        clipboard_plan::publish(doc, &node, stamp, ordinal)?;
        placement::move_block(
            doc,
            &self.block,
            self.parent.as_deref(),
            self.before.as_deref(),
            stamp,
            1_000_000,
        )?;
        clipboard_flow::retain(
            doc,
            codec,
            document,
            edit.document(),
            self.parent.as_deref(),
            stamp,
        )?;
        paragraphs::verify(doc, codec, edit.document())
    }
}

impl DeleteWhiteboard {
    fn floor(&self) -> Result<Option<Value>, Error> {
        self.paragraph.as_deref().map(|id| super::super::atom_edit::paragraph(id, "")).transpose()
    }

    pub(super) fn prepare(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
    ) -> Result<(), Error> {
        reserve_delete(doc, &self.block)?;
        if let Some(floor) = self.floor()? {
            let parent = match visible_board(codec, document, &self.block)? {
                Some(_) => paragraphs::layout(&encoded(codec, document)?["root"], &self.block)?.0,
                None => placement::origin_parent(doc, &self.block)?,
            };
            clipboard_plan::prepare(doc, &floor, parent.as_deref(), Some(&self.block))?;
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
        let source = encoded(codec, document)?;
        board(&source, &self.block)?;
        let parent = paragraphs::layout(&source["root"], &self.block)?.0;
        let block = paragraphs::id(&self.block)?;
        let floor = self.floor()?;
        let drafts =
            floor.as_ref().map(|node| drafts(doc, codec, node)).transpose()?.unwrap_or_default();
        let edit = ReplaceBlocks::capture(document, &block, &block, drafts)
            .map_err(|_| Error::Contract("shared whiteboard deletion placement"))?
            .apply(&paragraphs::context(codec), document)
            .map_err(|_| Error::Contract("shared whiteboard deletion"))?
            .ok_or(Error::Contract("shared whiteboard deletion result"))?;
        if let Some(floor) = &floor {
            clipboard_plan::publish(doc, floor, stamp, ordinal)?;
            placement::move_block(
                doc,
                creation::block(floor)?,
                parent.as_deref(),
                Some(&self.block),
                stamp,
                1_000_000,
            )?;
        }
        super::DeleteBlock { block: self.block.clone() }.apply(doc, stamp)?;
        doc.commit();
        let mut actual = materialize::envelope(doc)?;
        let expected = encoded(codec, edit.document())?;
        let mut visible = BTreeSet::new();
        board_ids(&expected["root"], &mut visible)?;
        omit_revealed_boards(&mut actual["root"], &visible);
        paragraphs::verify_envelope(codec, &actual, edit.document())
    }
}

fn drafts(
    doc: &LoroDoc,
    codec: &DocumentJsonCodecV2,
    node: &Value,
) -> Result<Vec<breditor_core::rich_content::RichBlockDraft>, Error> {
    let source = clipboard_plan::admit(codec, clipboard_plan::envelope(doc)?, vec![node.clone()])?;
    clipboard_plan::drafts(&source, std::slice::from_ref(node))
}

fn encoded(codec: &DocumentJsonCodecV2, document: &RichDocument) -> Result<Value, Error> {
    let json = codec
        .encode(document.document())
        .map_err(|_| Error::Contract("shared whiteboard source"))?;
    Ok(serde_json::from_str(&json)?)
}

fn visible_board(
    codec: &DocumentJsonCodecV2,
    document: &RichDocument,
    block: &str,
) -> Result<Option<Value>, Error> {
    let source = encoded(codec, document)?;
    Ok(creation::find(&source["root"], block)
        .filter(|node| node["type"] == "breditor/whiteboard")
        .cloned())
}

fn board<'a>(source: &'a Value, block: &str) -> Result<&'a Value, Error> {
    creation::find(&source["root"], block)
        .filter(|node| node["type"] == "breditor/whiteboard")
        .ok_or(Error::Contract("shared whiteboard target"))
}

fn objects(board: &Value) -> Result<BTreeMap<&str, &Value>, Error> {
    board["children"]
        .as_array()
        .ok_or(Error::Contract("shared whiteboard children"))?
        .iter()
        .map(|node| Ok((creation::block(node)?, node)))
        .collect()
}

fn board_ids<'a>(node: &'a Value, ids: &mut BTreeSet<&'a str>) -> Result<(), Error> {
    if node["type"] == "breditor/whiteboard" {
        ids.insert(creation::block(node)?);
    } else if let Some(children) = node["children"].as_array() {
        for child in children {
            board_ids(child, ids)?;
        }
    }
    Ok(())
}

// The local preview sees only the active boards. Compare the shared lowering against
// that same view while allowing the next hidden board to occupy the newly free slot.
fn omit_revealed_boards(node: &mut Value, visible: &BTreeSet<&str>) {
    if let Some(children) = node.get_mut("children").and_then(Value::as_array_mut) {
        children.retain(|child| {
            child["type"] != "breditor/whiteboard"
                || creation::block(child).is_ok_and(|id| visible.contains(id))
        });
        for child in children {
            omit_revealed_boards(child, visible);
        }
    }
}

fn reserve_delete(doc: &LoroDoc, block: &str) -> Result<(), Error> {
    model::metadata(doc, block)?.ensure_mergeable_map("deletions")?;
    Ok(())
}

const BOARD_FIELDS: &[&str] = &["title", "board-height"];
const OBJECT_FIELDS: &[&str] = &[
    "geometry",
    "z",
    "color",
    "shape",
    "arrow-start",
    "arrow-end",
    "arrow-head",
    "line",
    "stroke-width",
    "label",
];

pub(in crate::rich_replica) fn reserve_fields(
    doc: &LoroDoc,
    block: &str,
    kind: &str,
) -> Result<(), Error> {
    let fields = match kind {
        "breditor/whiteboard" => BOARD_FIELDS,
        "breditor/whiteboard-object" => OBJECT_FIELDS,
        _ => return Ok(()),
    };
    for local in fields {
        super::prepare_field(doc, block, &format!("property:breditor/{local}"))?;
    }
    reserve_delete(doc, block)
}

pub(super) fn prepare_edit(
    doc: &LoroDoc,
    codec: &DocumentJsonCodecV2,
    document: &RichDocument,
    block: &str,
) -> Result<(), Error> {
    if let Some(board) = visible_board(codec, document, block)? {
        reserve_fields(doc, block, "breditor/whiteboard")?;
        for id in objects(&board)?.keys() {
            reserve_fields(doc, id, "breditor/whiteboard-object")?;
        }
    }
    Ok(())
}

pub(super) fn prepare_objects(doc: &LoroDoc, change: &AddWhiteboardObjects) -> Result<(), Error> {
    if change.objects.len() > breditor_core::rich_content::RICH_WHITEBOARD_OBJECTS {
        return Err(Error::Limit("shared whiteboard objects"));
    }
    for object in &change.objects {
        if object.fields.contains_key("object-id") || object.fields.contains_key("object-kind") {
            return Err(Error::Contract("shared whiteboard object identity"));
        }
        let mut properties = Map::from_iter(
            object.fields.iter().map(|(key, value)| (format!("breditor/{key}"), value.clone())),
        );
        properties.insert("breditor/object-id".into(), object.id.clone().into());
        properties.insert("breditor/object-kind".into(), object.kind.clone().into());
        let children = if object.text.is_empty() {
            vec![]
        } else {
            vec![json!({"kind":"text","text":object.text,"formats":[]})]
        };
        let node = json!({"kind":"element","type":"breditor/whiteboard-object","entityId":null,
            "properties":properties,"children":children});
        creation::prepare(doc, &node, Some(&change.block), None)?;
    }
    Ok(())
}

pub(super) fn apply_edit(
    command: &super::Command,
    doc: &LoroDoc,
    codec: &DocumentJsonCodecV2,
    document: &RichDocument,
    stamp: Stamp,
    ordinal: usize,
) -> Result<(), Error> {
    use super::Command;
    let (block, change) = match command {
        Command::SetWhiteboard(value) => (
            &value.block,
            RichWhiteboardChange::Settings { title: value.title.clone(), height: value.height },
        ),
        Command::AddWhiteboardObjects(value) => {
            (&value.block, RichWhiteboardChange::Add(value.objects.clone()))
        }
        Command::UpdateWhiteboardObjects(value) => {
            (&value.block, RichWhiteboardChange::Update(value.patches.clone()))
        }
        Command::DeleteWhiteboardObjects(value) => {
            (&value.block, RichWhiteboardChange::Delete(value.ids.clone()))
        }
        Command::SetWhiteboardObjectText(value) => (
            &value.block,
            RichWhiteboardChange::Text { object: value.object.clone(), text: value.text.clone() },
        ),
        _ => return Err(Error::Contract("shared whiteboard command")),
    };
    let target = paragraphs::id(block)?;
    let Some(edit) = EditWhiteboard::capture(document, &target, &change)
        .map_err(|_| Error::Contract("shared whiteboard edit"))?
        .apply(&paragraphs::context(codec), document)
        .map_err(|error| crate::limit_or_contract(&error, "shared whiteboard admission"))?
    else {
        return Ok(());
    };
    let before = encoded(codec, document)?;
    let after = encoded(codec, edit.document())?;
    let old = board(&before, block)?;
    let new = board(&after, block)?;
    fields(doc, block, old, new, BOARD_FIELDS, stamp)?;
    let previous = objects(old)?;
    let current = objects(new)?;
    // Follow the admitted child order so a multi-object birth keeps reading order.
    for node in new["children"].as_array().ok_or(Error::Contract("shared whiteboard children"))? {
        let id = creation::block(node)?;
        if let Some(prior) = previous.get(id) {
            // Detachment from a deleted object is a projection, so it can reattach after Undo.
            if !matches!(change, RichWhiteboardChange::Delete(_)) {
                fields(doc, id, prior, node, OBJECT_FIELDS, stamp)?;
            }
            if prior["children"] != node["children"] {
                splice_text(doc, id, &text_flow::view(doc, id)?.text(), &plain(node)?)?;
            }
        } else {
            creation::publish(doc, node, stamp, ordinal)?;
        }
    }
    for id in previous.keys().filter(|id| !current.contains_key(*id)) {
        super::DeleteBlock { block: (*id).to_owned() }.apply(doc, stamp)?;
    }
    if matches!(change, RichWhiteboardChange::Delete(_)) {
        doc.commit();
        let mut actual = materialize::envelope(doc)?;
        let actual_board = planning::find_mut(&mut actual["root"], block)
            .ok_or(Error::Contract("shared whiteboard target"))?;
        let children = actual_board["children"]
            .as_array_mut()
            .ok_or(Error::Contract("shared whiteboard children"))?;
        children.retain(|child| creation::block(child).is_ok_and(|id| current.contains_key(id)));
        whiteboards::project_objects(children)?;
        return paragraphs::verify_envelope(codec, &actual, edit.document());
    }
    paragraphs::verify(doc, codec, edit.document())
}

fn fields(
    doc: &LoroDoc,
    block: &str,
    old: &Value,
    new: &Value,
    names: &[&str],
    stamp: Stamp,
) -> Result<(), Error> {
    for local in names {
        let name = format!("breditor/{local}");
        let before = old["properties"].get(&name);
        let after = new["properties"].get(&name);
        if before == after {
            continue;
        }
        let patch = after.map_or_else(
            || model::Patch { sets: BTreeMap::new(), removes: vec![name.clone()] },
            |value| model::Patch::set(&name, value.clone()),
        );
        model::write_patch(doc, block, &format!("property:{name}"), &patch, stamp)?;
    }
    Ok(())
}

fn plain(node: &Value) -> Result<String, Error> {
    node["children"]
        .as_array()
        .ok_or(Error::Contract("whiteboard text children"))?
        .iter()
        .map(|run| run["text"].as_str().ok_or(Error::Contract("whiteboard text run")))
        .collect()
}

fn splice_text(doc: &LoroDoc, block: &str, old: &str, new: &str) -> Result<(), Error> {
    let mut prefix = 0;
    let mut offset = 0;
    for (before, after) in old.chars().zip(new.chars()) {
        if before != after {
            break;
        }
        prefix += before.len_utf8();
        offset += before.len_utf16();
    }
    let mut suffix = 0;
    for (before, after) in old[prefix..].chars().rev().zip(new[prefix..].chars().rev()) {
        if before != after {
            break;
        }
        suffix += before.len_utf8();
    }
    let offset = u32::try_from(offset).map_err(|_| Error::Offset)?;
    let removed = u32::try_from(old[prefix..old.len() - suffix].encode_utf16().count())
        .map_err(|_| Error::Offset)?;
    if removed > 0 {
        text_flow::delete(doc, block, offset, removed)?;
    }
    let added = &new[prefix..new.len() - suffix];
    if !added.is_empty() {
        text_flow::insert(doc, block, offset, Affinity::Before, added)?;
    }
    Ok(())
}
