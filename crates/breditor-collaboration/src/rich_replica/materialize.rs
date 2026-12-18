//! Pure canonical AST projection; hidden causal nodes/text remain in the replica.
use super::model::{object_string, patches, placeholder, string, virtual_id};
use crate::Error;
use loro::{ContainerID, ContainerType, LoroDoc, ToJson};
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, BTreeSet};

pub(super) fn header(doc: &LoroDoc) -> Result<Value, Error> {
    object_string(&doc.get_map("binding"), "header")
}

pub(super) fn envelope(doc: &LoroDoc) -> Result<Value, Error> {
    let flows = super::text_flow::Projection::read(doc)?;
    let placements = super::placement::Projection::read(doc)?;
    let mut value = header(doc)?;
    let document = super::document_identity::from_header(&value)
        .ok_or(Error::Contract("shared document identity"))?
        .to_owned();
    let mut children = vec![];
    let mut boards = 0;
    for block in placements.children(doc, None)? {
        if let Some(node) = element(doc, &flows, &placements, &block, 0, &mut boards)? {
            children.push(node);
        }
    }
    // V6 slice 18: root-placed notes form the derived trailing container.
    let notes = super::v4_projection::take_notes(&mut children);
    let block = virtual_id("root", &[&document]);
    let (fallback, explicit) = fallback(doc, &flows, &placements, &block)?;
    // V6: a leading title is not flow, so a root holding only titles still needs the
    // derived fallback paragraph (ordering below puts the title before it).
    let flow = children.iter().any(|child| child["type"] != super::v4_projection::TITLE);
    if !flow || explicit {
        // After a leading title, never before it: that is the canonical order, not a repair.
        let leading =
            children.first().is_some_and(|child| child["type"] == super::v4_projection::TITLE);
        children.insert(usize::from(leading), fallback);
    }
    if super::protocol::Protocol::read(doc)?.document_title() {
        super::v4_projection::order_document_title(&mut children);
    }
    if super::protocol::Protocol::read(doc)?.v4() {
        super::v4_projection::dedupe_bookmarks(&mut children);
    }
    if !notes.is_empty() {
        children.push(json!({"kind":"element","type":"breditor/notes","entityId":null,
            "properties":{"breditor/block-id":notes_container_id(&document)},"children":notes}));
    }
    // After the notes join the tree: slot names are unique across note bodies too.
    if super::protocol::Protocol::read(doc)?.templates() {
        super::v4_projection::repair_slots(&mut children);
    }
    let root = value
        .get_mut("root")
        .and_then(Value::as_object_mut)
        .ok_or(Error::Contract("shared root header"))?;
    // V6 slice 10: the root's running page content is a document-level owned field.
    super::actions::page_running::overlay(doc, root)?;
    root.insert("children".into(), Value::Array(children));
    Ok(value)
}

/// The derived identity of a shared document's notes container.
pub(super) fn notes_container_id(document: &str) -> String {
    virtual_id("notes", &[document])
}

/// The first fallback paragraph identity for a flow owner without visible children.
pub(super) fn flow_fallback_id(owner: &str) -> String {
    virtual_id("flow", &[owner])
}

#[allow(clippy::too_many_lines)] // One projection pass per node keeps the repair order auditable.
fn element(
    doc: &LoroDoc,
    flows: &super::text_flow::Projection,
    placements: &super::placement::Projection,
    block: &str,
    depth: usize,
    boards: &mut usize,
) -> Result<Option<Value>, Error> {
    if depth > 64 {
        return Err(Error::Limit("shared node depth"));
    }
    if super::model::deleted(doc, block)? {
        return Ok(None);
    }
    let meta = super::model::metadata(doc, block)?;
    // A retained normalization origin stays conditional on its parent's fallback rule.
    // Only a relocation renders it as ordinary structure. Undo must not leave a phantom
    // empty paragraph when an older surrounding flow becomes visible again.
    if block.starts_with(super::model::VIRTUAL_PREFIX)
        && meta.get("origin-site").is_some()
        && !placements.relocated(doc, block)?
    {
        return Ok(None);
    }
    let raw = meta.get_deep_value().to_json_value();
    if !super::model::born(doc, &raw)? {
        return Ok(None);
    }
    let mut kind = string(&meta, "type")?;
    let mut caption_choice = None;
    let identity = object_string(&meta, "identity")?;
    let mut properties =
        identity.as_object().ok_or(Error::Contract("shared identity fields"))?.clone();
    properties.insert("breditor/block-id".into(), block.into());
    if raw.get("defaults").is_some() {
        properties.extend(
            object_string(&meta, "defaults")?
                .as_object()
                .ok_or(Error::Contract("shared immutable defaults"))?
                .clone(),
        );
    }
    let empty = json!({});
    for patch in patches(doc, raw.get("effects").unwrap_or(&empty))? {
        for name in patch.removes {
            properties.remove(&name);
        }
        for (name, value) in patch.sets {
            if name == "$type" {
                kind = value.as_str().ok_or(Error::Contract("shared type intent"))?.into();
            } else if name == "$caption" {
                if kind != "breditor/image" {
                    return Err(Error::Contract("shared caption owner kind"));
                }
                caption_choice = Some(value);
            } else {
                properties.insert(name, value);
            }
        }
    }
    let mut children = vec![];
    let protocol = super::protocol::Protocol::read(doc)?;
    if kind == "breditor/whiteboard" {
        if *boards == breditor_core::rich_content::RICH_WHITEBOARDS_PER_DOCUMENT {
            return Ok(None);
        }
        *boards += 1;
    }
    if protocol.root_only(&kind) && depth > 0 {
        super::v4_projection::repaired();
        return Ok(None);
    }
    super::v4_projection::title_in_container(depth, &mut kind, &mut properties);
    if protocol.stored_text(&kind) {
        if flows.joined(block)? {
            return Ok(None);
        }
        children = flows.runs(doc, block)?;
        if protocol.structural() {
            project_text_properties(&kind, &mut properties, &mut children)?;
        }
        if protocol.v4() {
            super::v4_projection::repair_mentions(&mut children);
        }
        super::v4_projection::project_title_text(&kind, &mut children);
    } else {
        for child in placements.children(doc, Some(block))? {
            if let Some(value) = element(doc, flows, placements, &child, depth + 1, boards)? {
                children.push(value);
            }
        }
    }
    if kind == "breditor/image" {
        super::captions::project(&mut children, caption_choice)?;
    }
    if kind == "breditor/whiteboard" {
        super::whiteboards::project_objects(&mut children)?;
    } else if kind == "breditor/whiteboard-object" {
        super::whiteboards::project_text(&properties, &mut children)?;
    }
    if protocol.v4() {
        super::v4_projection::project_properties(&kind, &mut properties);
    }
    if kind == "breditor/table" {
        let caption = if protocol.v4() {
            super::v4_projection::take_table_caption(&mut children)
        } else {
            None
        };
        super::merges::project(doc, &raw, &mut properties)?;
        let columns = columns(doc, block)?;
        for row in &mut children {
            complete_row(doc, flows, placements, &properties, row, &columns, boards)?;
        }
        properties.insert("breditor/columns".into(), Value::Array(columns));
        children.extend(caption);
    }
    if !normalize_body(doc, flows, placements, block, &kind, protocol, &mut children)? {
        return Ok(None);
    }
    Ok(Some(
        json!({"kind":"element","type":kind,"entityId":object_string(&meta,"entity")?,"properties":properties,"children":children}),
    ))
}

fn normalize_body(
    doc: &LoroDoc,
    flows: &super::text_flow::Projection,
    placements: &super::placement::Projection,
    block: &str,
    kind: &str,
    protocol: super::protocol::Protocol,
    children: &mut Vec<Value>,
) -> Result<bool, Error> {
    let structural = protocol.structural();
    if (kind == "breditor/bullet-list"
        || kind == "breditor/ordered-list"
        || (structural && kind == "breditor/task-list"))
        && children.is_empty()
    {
        return Ok(false);
    }
    if kind == "breditor/table-cell"
        || kind == "breditor/list-item"
        || (structural
            && matches!(
                kind,
                "breditor/task-item"
                    | "breditor/blockquote"
                    | "breditor/html-block"
                    | "breditor/template-slot"
                    | "breditor/note"
            ))
    {
        let leading_text = children
            .first()
            .and_then(|node| node.get("type"))
            .and_then(Value::as_str)
            .is_some_and(|kind| kind == "breditor/paragraph" || kind == "breditor/heading");
        // V6: a skip item keeps no derived head while it still holds exactly one list.
        let skip = kind == "breditor/list-item"
            && matches!(children.as_slice(), [only]
                if matches!(only["type"].as_str(), Some("breditor/bullet-list" | "breditor/ordered-list")))
            && super::list_structure::skip_level(doc, block);
        let default = flow_fallback_id(block);
        let (fallback, explicit) = fallback(doc, flows, placements, &default)?;
        if children.is_empty()
            || (matches!(kind, "breditor/list-item" | "breditor/task-item")
                && !leading_text
                && !skip)
            || explicit
        {
            children.insert(0, fallback);
        }
    }
    if protocol.v4() && kind == "breditor/details" {
        super::v4_projection::order_details(block, children);
        let default = virtual_id("flow", &[block]);
        let (fallback, explicit) = fallback(doc, flows, placements, &default)?;
        if children.len() < 2 || explicit {
            children.insert(1, fallback);
        }
    }
    Ok(true)
}

/// Kind and language are independent writer-owned fields. Inapplicable values
/// stay causal (so selective Undo works) but never leak into the admitted AST.
fn project_text_properties(
    kind: &str,
    properties: &mut Map<String, Value>,
    runs: &mut Vec<Value>,
) -> Result<(), Error> {
    if kind == "breditor/code-block" {
        properties.remove("breditor/level");
        let mut text = String::new();
        for run in runs.iter() {
            text.push_str(
                run["text"].as_str().ok_or(Error::Contract("shared code text projection"))?,
            );
        }
        *runs = if text.is_empty() {
            vec![]
        } else {
            vec![json!({"kind":"text","text":text,"formats":[]})]
        };
    } else {
        properties.remove("breditor/language");
    }
    Ok(())
}

fn columns(doc: &LoroDoc, block: &str) -> Result<Vec<Value>, Error> {
    let root = ContainerID::new_root("columns", ContainerType::Map);
    let owner = ContainerID::new_mergeable(&root, block, ContainerType::Map);
    let values = super::column_order::visible(doc, block)?;
    if values.len() > 128 {
        return Err(Error::Limit("shared columns"));
    }
    let source = doc
        .try_get_map(owner.clone())
        .ok_or(Error::Contract("shared column owner"))?
        .get_deep_value()
        .to_json_value();
    let widths = doc
        .try_get_map(ContainerID::new_mergeable(&owner, "widths", ContainerType::Map))
        .ok_or(Error::Contract("shared column widths"))?
        .get_deep_value()
        .to_json_value();
    let mut seen = BTreeSet::new();
    let mut output = vec![];
    for (column, _) in values {
        if !seen.insert(column.clone()) {
            return Err(Error::Contract("duplicate shared column"));
        }
        let records =
            widths.get(&column).and_then(|value| value.get("width")).and_then(Value::as_object);
        let mut chosen = None;
        for (key, value) in records.into_iter().flatten() {
            let (stamp, value) = crate::register::read_contribution(doc, key, value)?;
            if chosen.as_ref().is_none_or(|(prior, _)| stamp > *prior) {
                chosen = Some((stamp, value));
            }
        }
        let width = if let Some((_, encoded)) = chosen {
            serde_json::from_str(encoded.as_str().ok_or(Error::Contract("shared width literal"))?)?
        } else {
            source
                .get("definitions")
                .and_then(|value| value.get(&column))
                .and_then(|value| value.get("width"))
                .cloned()
                .ok_or(Error::Contract("missing shared width"))?
        };
        output.push(json!({"id":column,"width":width}));
    }
    Ok(output)
}

fn complete_row(
    doc: &LoroDoc,
    flows: &super::text_flow::Projection,
    placements: &super::placement::Projection,
    table: &Map<String, Value>,
    row: &mut Value,
    columns: &[Value],
    boards: &mut usize,
) -> Result<(), Error> {
    let layout = table.get("breditor/table-role").and_then(Value::as_i64) == Some(2);
    let table = table
        .get("breditor/table-id")
        .and_then(Value::as_str)
        .ok_or(Error::Contract("shared table identity"))?;
    let row_id = row
        .pointer("/properties/breditor~1row-id")
        .and_then(Value::as_str)
        .ok_or(Error::Contract("shared row identity"))?
        .to_owned();
    let existing = row
        .get_mut("children")
        .and_then(Value::as_array_mut)
        .ok_or(Error::Contract("shared row cells"))?;
    let mut by_column = BTreeMap::new();
    for cell in std::mem::take(existing) {
        let column = cell
            .pointer("/properties/breditor~1column-id")
            .and_then(Value::as_str)
            .ok_or(Error::Contract("shared cell column"))?
            .to_owned();
        if by_column.insert(column, cell).is_some() {
            return Err(Error::Contract("duplicate shared base cell"));
        }
    }
    for column in columns {
        let column =
            column.get("id").and_then(Value::as_str).ok_or(Error::Contract("shared column"))?;
        let cell = if let Some(cell) = by_column.remove(column) {
            cell
        } else {
            let block = virtual_id("cell", &[table, &row_id, column]);
            if super::model::optional_metadata(doc, &block).is_some() {
                existing.push(
                    element(doc, flows, placements, &block, 0, boards)?
                        .ok_or(Error::Contract("hidden derived cell"))?,
                );
                continue;
            }
            let text = virtual_id("flow", &[&block]);
            json!({"kind":"element","type":"breditor/table-cell","entityId":null,"properties":{"breditor/block-id":block,"breditor/column-id":column,"breditor/header":false},"children":[fallback(doc,flows,placements,&text)?.0]})
        };
        existing.push(cell);
    }
    // V6 slice 5: a layout table has no header cells, so a concurrent header flag on one of
    // its cells projects as a data cell (the flag stays owned and returns with the data role).
    if layout {
        for cell in existing.iter_mut() {
            if let Some(properties) = cell.get_mut("properties").and_then(Value::as_object_mut) {
                properties.insert("breditor/header".to_owned(), Value::Bool(false));
            }
        }
    }
    Ok(())
}

/// Normalized text keeps its identity/kind intent without becoming an authored tree occurrence.
fn fallback(
    doc: &LoroDoc,
    flows: &super::text_flow::Projection,
    placements: &super::placement::Projection,
    block: &str,
) -> Result<(Value, bool), Error> {
    // A normalization paragraph retained as movable structure is rendered through its
    // occurrence, never a second time at its original fallback slot. Vacated parents get
    // a new deterministic empty identity; hidden causal text is not repurposed or copied.
    let mut available = block.to_owned();
    let mut ordinal = 0;
    while occupied_fallback(doc, placements, &available)? {
        if ordinal >= 1000 {
            return Err(Error::Limit("shared normalization identities"));
        }
        available = virtual_id("flow-spare", &[block, &ordinal.to_string()]);
        ordinal += 1;
    }
    let block = available.as_str();
    let runs = flows.runs(doc, block)?;
    let mut explicit = !runs.is_empty() || flows.explicit(block);
    let mut node = placeholder(block, &runs);
    if let Some(meta) = super::model::optional_metadata(doc, block) {
        let raw = meta.get_deep_value().to_json_value();
        for patch in patches(doc, raw.get("effects").unwrap_or(&json!({})))? {
            explicit = true;
            let properties = node["properties"]
                .as_object_mut()
                .ok_or(Error::Contract("shared normalized text properties"))?;
            for name in patch.removes {
                properties.remove(&name);
            }
            let mut kind = None;
            for (name, value) in patch.sets {
                if name == "$type" {
                    kind = Some(value);
                } else {
                    properties.insert(name, value);
                }
            }
            if let Some(kind) = kind {
                node["type"] = kind;
            }
        }
    }
    if super::protocol::Protocol::read(doc)?.structural() {
        let kind =
            node["type"].as_str().ok_or(Error::Contract("shared normalized kind"))?.to_owned();
        let mut runs =
            node["children"].as_array().ok_or(Error::Contract("shared normalized runs"))?.clone();
        project_text_properties(
            &kind,
            node["properties"]
                .as_object_mut()
                .ok_or(Error::Contract("shared normalized properties"))?,
            &mut runs,
        )?;
        if super::protocol::Protocol::read(doc)?.v4() {
            super::v4_projection::repair_mentions(&mut runs);
        }
        node["children"] = Value::Array(runs);
    }
    Ok((node, explicit))
}

fn occupied_fallback(
    doc: &LoroDoc,
    placements: &super::placement::Projection,
    block: &str,
) -> Result<bool, Error> {
    if super::model::optional_metadata(doc, block)
        .is_some_and(|meta| meta.get("origin-site").is_some())
    {
        Ok(placements.relocated(doc, block)? || super::model::deleted(doc, block)?)
    } else {
        Ok(false)
    }
}
