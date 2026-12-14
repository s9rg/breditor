//! One seed authority decomposes an admitted document into shared primitives outside user history.
use super::{
    model::{Patch, VIRTUAL_PREFIX, tree},
    text::Annotation,
};
use crate::{Error, register::Stamp};
use breditor_core::rich_content::{RICH_NOTE_KIND, RICH_NOTE_KIND_PROPERTY, RICH_NOTES_KIND};
use loro::{LoroDoc, LoroMap, ToJson, TreeID};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

pub(super) fn seed(doc: &LoroDoc, envelope: &Value) -> Result<(), Error> {
    let stamp = Stamp::next(doc)?;
    let root = envelope.get("root").ok_or(Error::Contract("shared seed root"))?;
    let mut header = envelope.as_object().ok_or(Error::Contract("shared seed envelope"))?.clone();
    let mut root_header = root.as_object().ok_or(Error::Contract("shared seed root"))?.clone();
    root_header.remove("children");
    header.insert("root".into(), Value::Object(root_header));
    doc.get_map("binding").insert("header", Value::Object(header).to_string())?;
    let mut marks = vec![];
    let notes = super::protocol::Protocol::read(doc)?.notes();
    for child in root
        .get("children")
        .and_then(Value::as_array)
        .ok_or(Error::Contract("shared seed children"))?
    {
        if notes && child["type"] == RICH_NOTES_KIND {
            let block = super::creation::block(child)?;
            if block.starts_with(VIRTUAL_PREFIX) {
                let document = super::document_identity::from_header(envelope)
                    .ok_or(Error::Contract("shared document identity"))?;
                if block != super::materialize::notes_container_id(document) {
                    return Err(Error::Contract("reserved normalization identity"));
                }
            }
            // The admitted container is a projection, not a placement. Seed its notes
            // at the root, just as the native note commands do.
            let children =
                child["children"].as_array().ok_or(Error::Contract("shared seed notes"))?;
            for note in children {
                element(doc, note, None, stamp, &mut marks)?;
            }
        } else {
            element(doc, child, None, stamp, &mut marks)?;
        }
    }
    let sources = doc.get_map("texts").get_deep_value().to_json_value();
    for block in sources.as_object().ok_or(Error::Contract("shared text source directory"))?.keys()
    {
        super::text_flow::prepare_root(doc, block)?;
    }
    doc.commit();
    let stamp = Stamp::next(doc)?;
    for (ordinal, (block, offset, length, format)) in marks.into_iter().enumerate() {
        super::text::mark(
            doc,
            &block,
            offset,
            length,
            &Annotation { format, enabled: true },
            stamp,
            ordinal,
        )?;
    }
    doc.commit();
    Ok(())
}

fn paired(properties: &mut Map<String, Value>, names: &[&str], removes: Vec<String>) -> Patch {
    Patch {
        sets: names
            .iter()
            .filter_map(|name| properties.remove(*name).map(|value| ((*name).into(), value)))
            .collect(),
        removes,
    }
}

/// V6 slice 12: an embed's fields are one atomic register (`set_embed` replaces it whole).
fn embed_fields(
    effects: &LoroMap,
    kind: &str,
    properties: &mut Map<String, Value>,
    stamp: Stamp,
) -> Result<(), Error> {
    let field = match kind {
        "breditor/embed" => "embed",
        "breditor/custom-block" => "custom",
        _ => return Ok(()),
    };
    {
        let keys: Vec<String> = properties.keys().cloned().collect();
        let keys: Vec<&str> = keys.iter().map(String::as_str).collect();
        let patch = paired(properties, &keys, vec![]);
        crate::register::write(effects, field, stamp, serde_json::to_string(&patch)?.into())?;
    }
    Ok(())
}

fn text_properties(
    doc: &LoroDoc,
    effects: &LoroMap,
    kind: &str,
    properties: &mut Map<String, Value>,
    stamp: Stamp,
) -> Result<(), Error> {
    if super::protocol::Protocol::read(doc)?.text(kind) {
        let mut patch = paired(properties, &["breditor/level"], vec![]);
        patch.sets.insert("$type".into(), kind.into());
        crate::register::write(effects, "text-kind", stamp, serde_json::to_string(&patch)?.into())?;
    }
    if kind == "breditor/code-block" {
        let patch = paired(properties, &["breditor/language"], vec![]);
        crate::register::write(
            effects,
            "code-language",
            stamp,
            serde_json::to_string(&patch)?.into(),
        )?;
    }
    if super::protocol::Protocol::read(doc)?.layout_owner(kind) {
        super::layout_fields::seed(effects, properties, stamp)?;
    }
    Ok(())
}

fn seed_properties(
    effects: &LoroMap,
    kind: &str,
    properties: Map<String, Value>,
    stamp: Stamp,
) -> Result<(), Error> {
    for (name, value) in properties {
        let field = if kind == RICH_NOTE_KIND && name == RICH_NOTE_KIND_PROPERTY {
            super::actions::NOTE_KIND_FIELD.to_owned()
        } else {
            format!("property:{name}")
        };
        crate::register::write(
            effects,
            &field,
            stamp,
            serde_json::to_string(&Patch::set(&name, value))?.into(),
        )?;
    }
    Ok(())
}

#[allow(clippy::type_complexity)]
fn element(
    doc: &LoroDoc,
    node: &Value,
    parent: Option<TreeID>,
    stamp: Stamp,
    marks: &mut Vec<(String, u32, u32, Value)>,
) -> Result<TreeID, Error> {
    let kind =
        node.get("type").and_then(Value::as_str).ok_or(Error::Contract("shared element kind"))?;
    let mut properties = node
        .get("properties")
        .and_then(Value::as_object)
        .ok_or(Error::Contract("shared element properties"))?
        .clone();
    let block = properties
        .remove("breditor/block-id")
        .and_then(|value| value.as_str().map(str::to_owned))
        .ok_or(Error::Contract("shared block identity"))?;
    if block.starts_with(VIRTUAL_PREFIX) {
        return Err(Error::Contract("reserved normalization identity"));
    }
    let tree = tree(doc);
    let id = tree.create(parent)?;
    tree.get_meta(id)?.insert("block", block.clone())?;
    let meta = doc.get_map("metadata").ensure_mergeable_map(&block)?;
    meta.insert("type", kind)?;
    let parent_block =
        parent.map(|parent| super::model::string(&tree.get_meta(parent)?, "block")).transpose()?;
    super::placement::seed(doc, &block, parent_block.as_deref(), format!("birth:{id}"))?;
    meta.insert(
        "entity",
        node.get("entityId").ok_or(Error::Contract("shared entity"))?.to_string(),
    )?;
    let identity = take_identity(&mut properties);
    meta.insert("identity", serde_json::to_string(&identity)?)?;
    // V6: a seeded skip item (its only child one list) projects with no derived head.
    let skip = kind == "breditor/list-item"
        && matches!(node["children"].as_array().map(Vec::as_slice), Some([only])
            if matches!(only["type"].as_str(), Some("breditor/bullet-list" | "breditor/ordered-list")));
    if skip && super::protocol::Protocol::read(doc)?.list_markers() {
        meta.insert("skip-level", true)?;
    }
    let effects = meta.ensure_mergeable_map("effects")?;
    if kind == "breditor/image" {
        for (field, keys) in [
            ("image-alt", &["breditor/alt-text", "breditor/decorative"][..]),
            // V6 slice 6b: a reference URL is the same atomic source field as an asset pair.
            (
                "image-asset",
                &["breditor/asset-id", "breditor/asset-generation", "breditor/image-src"][..],
            ),
            ("image-size", &["breditor/width", "breditor/height"][..]),
            // V4: href and new-window are one atomic link choice (never a lone flag).
            ("image-link", &["breditor/image-href", "breditor/image-link-new-window"][..]),
        ] {
            let patch = paired(&mut properties, keys, vec![]);
            if !patch.sets.is_empty() {
                crate::register::write(
                    &effects,
                    field,
                    stamp,
                    serde_json::to_string(&patch)?.into(),
                )?;
            }
        }
    }
    embed_fields(&effects, kind, &mut properties, stamp)?;
    text_properties(doc, &effects, kind, &mut properties, stamp)?;
    if let Some(columns) = properties.remove("breditor/columns") {
        seed_columns(doc, &block, &columns, stamp)?;
    }
    seed_properties(&effects, kind, properties, stamp)?;
    let children = node
        .get("children")
        .and_then(Value::as_array)
        .ok_or(Error::Contract("shared element children"))?;
    let protocol = super::protocol::Protocol::read(doc)?;
    if kind == RICH_NOTE_KIND
        && protocol.notes()
        && matches!(children.as_slice(), [only] if only == &super::model::placeholder(
            &super::materialize::flow_fallback_id(&block), &[]))
    {
        // An empty note projects this exact paragraph without a placement.
        return Ok(id);
    }
    if protocol.stored_text(kind) {
        let text = super::model::text(doc, &block)?;
        let mut offset = 0_u32;
        for run in children {
            let content = run
                .get("text")
                .and_then(Value::as_str)
                .ok_or(Error::Contract("shared seed text"))?;
            let length =
                u32::try_from(content.encode_utf16().count()).map_err(|_| Error::Offset)?;
            text.push_str(content)?;
            for format in run
                .get("formats")
                .and_then(Value::as_array)
                .ok_or(Error::Contract("shared seed formats"))?
            {
                marks.push((block.clone(), offset, length, format.clone()));
            }
            offset = offset.checked_add(length).ok_or(Error::Offset)?;
        }
    } else {
        for child in children {
            element(doc, child, Some(id), stamp, marks)?;
        }
    }
    Ok(id)
}

fn take_identity(properties: &mut Map<String, Value>) -> BTreeMap<String, Value> {
    ["breditor/table-id", "breditor/image-id", "breditor/row-id", "breditor/column-id"]
        .into_iter()
        .filter_map(|key| properties.remove(key).map(|value| (key.to_owned(), value)))
        .collect()
}

fn seed_columns(doc: &LoroDoc, block: &str, columns: &Value, stamp: Stamp) -> Result<(), Error> {
    let owner = doc.get_map("columns").ensure_mergeable_map(block)?;
    let order = owner.ensure_mergeable_movable_list("order")?;
    for column in columns.as_array().ok_or(Error::Contract("shared columns"))? {
        let id = column
            .get("id")
            .and_then(Value::as_str)
            .ok_or(Error::Contract("shared column identity"))?;
        order.push(super::column_order::seed_value(id)?)?;
        crate::register::write(
            &owner.ensure_mergeable_map("widths")?.ensure_mergeable_map(id)?,
            "width",
            stamp,
            column.get("width").ok_or(Error::Contract("shared column width"))?.to_string().into(),
        )?;
    }
    Ok(())
}
