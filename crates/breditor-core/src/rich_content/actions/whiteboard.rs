//! Identity-preserving whiteboard edits with native admission and exact inverse.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use super::{
    RichAction, RichActionError, RichEdit, node_patch::NodePatch,
    rewrite_properties::with_properties, text_patch::block_node,
};
use crate::{
    codec::decode_property_value_record,
    document::{ElementNode, FormatSet, NodeRef, PropertyInteger, PropertyValue, TextRun},
    rich_content::{
        BlockId, RICH_WHITEBOARD_COORDINATE, RICH_WHITEBOARD_OBJECTS, RichBlockDraft, RichDocument,
        RichWhiteboard, RichWhiteboardEndpoint, RichWhiteboardError as Refusal,
        RichWhiteboardShape, ast_properties, drafts::element, whiteboard,
    },
    state::EditorContext,
};

/// One new object with both its board-local name and its document-wide block identity.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct RichWhiteboardNewObject {
    /// The board-local identity used by arrow attachments.
    pub id: String,
    /// The object's immutable kind token.
    pub kind: String,
    /// Stored local-name fields, including a fresh `block-id`.
    pub fields: Map<String, Value>,
    /// Optional plain text for text-bearing object kinds.
    #[serde(default)]
    pub text: String,
}

/// Changes to an existing object. Null clears an optional property.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct RichWhiteboardObjectPatch {
    /// The board-local identity.
    pub object: String,
    /// Stored local-name fields, without identity, kind or stroke path.
    pub fields: Map<String, Value>,
}

/// The authoring changes accepted by the local whiteboard owner.
#[derive(Clone, Debug)]
pub enum RichWhiteboardChange {
    /// Change the board's title or its frame height.
    Settings {
        /// Replacement title, if any.
        title: Option<String>,
        /// Replacement height in CSS pixels, if any.
        height: Option<i64>,
    },
    /// Insert objects as one group.
    Add(Vec<RichWhiteboardNewObject>),
    /// Change object fields and refresh affected attachments in one group.
    Update(Vec<RichWhiteboardObjectPatch>),
    /// Remove objects and turn incoming attachments into free endpoints.
    Delete(Vec<String>),
    /// Change one object's plain text.
    Text {
        /// The board-local identity.
        object: String,
        /// New plain text, possibly empty.
        text: String,
    },
}

/// One guarded whiteboard change with a complete inverse.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EditWhiteboard {
    patch: NodePatch,
}

impl EditWhiteboard {
    /// Capture a change against an existing board.
    /// # Errors
    /// Refuses missing targets, repeated IDs, invalid properties and invalid resulting boards.
    pub fn capture(
        document: &RichDocument,
        block: &BlockId,
        change: &RichWhiteboardChange,
    ) -> Result<Self, RichActionError> {
        let node = block_node(document, block)?;
        let board = node.as_element().ok_or(Refusal::Board)?;
        let before = read(board)?;
        let replacement = match change {
            RichWhiteboardChange::Settings { title, height } => {
                settings(node, title.as_deref(), *height)?
            }
            RichWhiteboardChange::Add(objects) => add(board, objects)?,
            RichWhiteboardChange::Update(patches) => update(board, patches)?,
            RichWhiteboardChange::Delete(ids) => delete(board, &before, ids)?,
            RichWhiteboardChange::Text { object, text } => replace_text(board, object, text)?,
        };
        read(replacement.as_element().ok_or(Refusal::Board)?)?;
        Ok(Self { patch: NodePatch::capture(document, block, replacement)? })
    }

    /// Apply the admitted change and preserve an exact Undo.
    /// # Errors
    /// Refuses stale documents, conflicting IDs, limits and active host policies.
    pub fn apply(
        &self,
        context: &EditorContext,
        document: &RichDocument,
    ) -> Result<Option<RichEdit>, RichActionError> {
        self.patch.edit(
            context,
            document,
            RichAction::EditWhiteboard(Self { patch: self.patch.inverse() }),
        )
    }
}

pub(crate) fn empty_whiteboard(
    block: &BlockId,
    title: &str,
    height: i64,
) -> Result<RichBlockDraft, RichActionError> {
    let node = element(
        "whiteboard",
        vec![
            ("block-id", PropertyValue::from_string(block.as_str())),
            ("title", PropertyValue::from_string(title)),
            ("board-height", height_value(height)?),
        ],
        vec![],
    )?;
    read(node.as_element().ok_or(Refusal::Board)?)?;
    Ok(RichBlockDraft::from_node(node))
}

fn read(board: &ElementNode) -> Result<RichWhiteboard, Refusal> {
    if board.kind().as_str() != whiteboard::RICH_WHITEBOARD_KIND {
        return Err(Refusal::Board);
    }
    whiteboard::read(&whiteboard::StoredElement::from_node(board))
}

fn height_value(height: i64) -> Result<PropertyValue, Refusal> {
    PropertyInteger::try_new(height).map(PropertyValue::from_integer).map_err(|_| Refusal::Height)
}

fn property(value: &Value) -> Result<PropertyValue, Refusal> {
    let record = serde_json::from_value(value.clone()).map_err(|_| Refusal::Object)?;
    decode_property_value_record(record).map_err(|_| Refusal::Object)
}

fn settings(
    node: &NodeRef,
    title: Option<&str>,
    height: Option<i64>,
) -> Result<NodeRef, RichActionError> {
    let title = title.map(PropertyValue::from_string).map(|value| ("title", Some(value)));
    let height = height.map(height_value).transpose()?.map(|value| ("board-height", Some(value)));
    with_properties(node, title.into_iter().chain(height))
}

fn children(node: &ElementNode, children: Vec<NodeRef>) -> Result<NodeRef, RichActionError> {
    Ok(NodeRef::element(
        ElementNode::try_new(
            node.kind().clone(),
            node.entity_id().cloned(),
            node.properties().clone(),
            children,
        )
        .map_err(|_| RichActionError::Rewrite)?,
    ))
}

fn object_node(node: &NodeRef) -> Result<&ElementNode, Refusal> {
    node.as_element().ok_or(Refusal::Object)
}

fn object_id(node: &ElementNode) -> Result<&str, Refusal> {
    ast_properties::string(node, "object-id").map_err(|_| Refusal::ObjectId)
}

fn text_children(text: &str) -> Result<Vec<NodeRef>, Refusal> {
    if text.is_empty() {
        return Ok(vec![]);
    }
    if text.len() > whiteboard::RICH_WHITEBOARD_TEXT_BYTES {
        return Err(Refusal::Text);
    }
    TextRun::try_new(text, FormatSet::default())
        .map(|run| vec![NodeRef::text(run.into_text_node())])
        .map_err(|_| Refusal::Text)
}

fn add(
    board: &ElementNode,
    additions: &[RichWhiteboardNewObject],
) -> Result<NodeRef, RichActionError> {
    if additions.len() > RICH_WHITEBOARD_OBJECTS.saturating_sub(board.children().len()) {
        return Err(Refusal::ObjectsLimit.into());
    }
    let mut objects = board.children().to_vec();
    for object in additions {
        let mut fields = vec![
            ("object-id", PropertyValue::from_string(&object.id)),
            ("object-kind", PropertyValue::from_string(&object.kind)),
        ];
        if object.fields.contains_key("object-id") || object.fields.contains_key("object-kind") {
            return Err(Refusal::UnknownProperty.into());
        }
        for (name, value) in &object.fields {
            fields.push((name, property(value)?));
        }
        objects.push(element("whiteboard-object", fields, text_children(&object.text)?)?);
    }
    children(board, objects)
}

const PATCH_FIELDS: &[&str] = &[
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

fn update(
    board: &ElementNode,
    patches: &[RichWhiteboardObjectPatch],
) -> Result<NodeRef, RichActionError> {
    let mut by_id = BTreeMap::new();
    for patch in patches {
        if by_id.insert(patch.object.as_str(), &patch.fields).is_some() {
            return Err(Refusal::DuplicateId.into());
        }
    }
    let mut moved = BTreeSet::new();
    let mut objects = Vec::with_capacity(board.children().len());
    for node in board.children() {
        let id = object_id(object_node(node)?)?;
        let Some(fields) = by_id.remove(id) else {
            objects.push(node.clone());
            continue;
        };
        let mut changes = Vec::with_capacity(fields.len());
        for (name, value) in fields {
            let key = PATCH_FIELDS
                .iter()
                .copied()
                .find(|field| field == name)
                .ok_or(Refusal::UnknownProperty)?;
            let value = if value.is_null() { None } else { Some(property(value)?) };
            if key == "geometry"
                && value.as_ref() != ast_properties::property(object_node(node)?, key)
            {
                moved.insert(id);
            }
            changes.push((key, value));
        }
        objects.push(with_properties(node, changes)?);
    }
    if !by_id.is_empty() {
        return Err(Refusal::ObjectId.into());
    }
    let candidate = children(board, objects)?;
    if moved.is_empty() {
        return Ok(candidate);
    }
    let candidate = candidate.as_element().ok_or(Refusal::Board)?;
    let updated = read(candidate)?;
    rewrite_attachments(candidate, &updated, &moved, false)
}

fn delete(
    board: &ElementNode,
    before: &RichWhiteboard,
    ids: &[String],
) -> Result<NodeRef, RichActionError> {
    let removed: BTreeSet<_> = ids.iter().map(String::as_str).collect();
    if removed.len() != ids.len() {
        return Err(Refusal::DuplicateId.into());
    }
    if !removed.iter().all(|id| before.objects.iter().any(|object| &object.id == id)) {
        return Err(Refusal::ObjectId.into());
    }
    rewrite_attachments(board, before, &removed, true)
}

fn rewrite_attachments(
    board: &ElementNode,
    read: &RichWhiteboard,
    targets: &BTreeSet<&str>,
    remove: bool,
) -> Result<NodeRef, RichActionError> {
    let mut objects = Vec::with_capacity(board.children().len());
    for (node, object) in board.children().iter().zip(&read.objects) {
        if remove && targets.contains(object.id.as_str()) {
            continue;
        }
        let mut changes = Vec::new();
        if let RichWhiteboardShape::Arrow { start, end, .. } = &object.shape {
            for (field, endpoint) in [("arrow-start", start), ("arrow-end", end)] {
                if let Some((target, anchor)) = &endpoint.attachment
                    && targets.contains(target.as_str())
                {
                    changes
                        .push((field, Some(cached_point(read, endpoint, target, anchor, remove)?)));
                }
            }
        }
        objects.push(if changes.is_empty() {
            node.clone()
        } else {
            with_properties(node, changes)?
        });
    }
    children(board, objects)
}

fn cached_point(
    board: &RichWhiteboard,
    endpoint: &RichWhiteboardEndpoint,
    target: &str,
    anchor: &str,
    remove: bool,
) -> Result<PropertyValue, Refusal> {
    let (x, y) =
        if remove { (endpoint.x, endpoint.y) } else { whiteboard::endpoint_point(board, endpoint) };
    let within = |value: i64| value.clamp(-RICH_WHITEBOARD_COORDINATE, RICH_WHITEBOARD_COORDINATE);
    let mut value =
        Map::from_iter([("x".to_owned(), within(x).into()), ("y".to_owned(), within(y).into())]);
    if !remove {
        value.insert("object".to_owned(), target.into());
        value.insert("anchor".to_owned(), anchor.into());
    }
    property(&Value::Object(value))
}

fn replace_text(board: &ElementNode, id: &str, text: &str) -> Result<NodeRef, RichActionError> {
    let mut objects = board.children().to_vec();
    for node in &mut objects {
        let object = object_node(node)?;
        if object_id(object)? == id {
            *node = children(object, text_children(text)?)?;
            return children(board, objects);
        }
    }
    Err(Refusal::ObjectId.into())
}
