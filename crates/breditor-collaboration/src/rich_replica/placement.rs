//! Writer-owned placement chooses one occurrence in canonical replicated sibling orders.
//!
//! Undo retracts this action's occurrence/selection, never moves a later remote
//! occurrence back. The engine still provides replication and list ordering.
use super::model::{metadata, string};
use crate::{Error, register::Stamp};
use loro::{ContainerID, ContainerType, LoroDoc, LoroMovableList, ToJson};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
mod escape;
mod grammar;
mod lift;
mod selection;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Site {
    block: String,
    parent: Option<String>,
}
fn parent_key(parent: Option<&str>) -> String {
    parent.map_or_else(|| "root".into(), |block| format!("block:{}:{block}", block.len()))
}
pub(super) fn prepare(doc: &LoroDoc, parent: Option<&str>) -> Result<LoroMovableList, Error> {
    Ok(doc.get_map("orders").ensure_mergeable_movable_list(&parent_key(parent))?)
}
fn existing_order(doc: &LoroDoc, parent: Option<&str>) -> Option<LoroMovableList> {
    doc.try_get_movable_list(ContainerID::new_mergeable(
        &ContainerID::new_root("orders", ContainerType::Map),
        &parent_key(parent),
        ContainerType::MovableList,
    ))
}
fn site(doc: &LoroDoc, site: &str) -> Result<Site, Error> {
    let value = doc.get_map("sites").get(site).ok_or(Error::Contract("shared placement site"))?;
    let value = value
        .as_value()
        .and_then(loro::LoroValue::as_string)
        .ok_or(Error::Contract("shared placement record"))?;
    Ok(serde_json::from_str(value.as_str())?)
}
/// One pure forest choice per complete AST materialization.
pub(super) struct Projection {
    selected: BTreeMap<String, String>,
    lifting: lift::Lifting,
}
impl Projection {
    pub fn read(doc: &LoroDoc) -> Result<Self, Error> {
        let raw = doc.get_map("metadata").get_deep_value().to_json_value();
        let directory = raw.as_object().ok_or(Error::Contract("placement metadata directory"))?;
        Ok(Self {
            selected: selection::selected(doc, directory)?,
            lifting: lift::Lifting::read(doc, directory)?,
        })
    }
    fn active(&self, block: &str) -> Result<&str, Error> {
        self.selected
            .get(block)
            .map(String::as_str)
            .ok_or(Error::Contract("shared placement identity"))
    }
    /// Projected children: an explicitly unwrapped wrapper is replaced by the children
    /// still placed inside it (see `lift`).
    pub fn children(&self, doc: &LoroDoc, parent: Option<&str>) -> Result<Vec<String>, Error> {
        let placed = children_with(doc, parent, self)?;
        self.lifting.expand(doc, self, placed)
    }
    pub fn relocated(&self, doc: &LoroDoc, block: &str) -> Result<bool, Error> {
        Ok(self.active(block)? != string(&metadata(doc, block)?, "origin-site")?)
    }
}
pub(super) fn origin_parent(doc: &LoroDoc, block: &str) -> Result<Option<String>, Error> {
    Ok(site(doc, &string(&metadata(doc, block)?, "origin-site")?)?.parent)
}
pub(super) fn seed(
    doc: &LoroDoc,
    block: &str,
    parent: Option<&str>,
    site_id: String,
) -> Result<(), Error> {
    define(doc, block, parent, None, site_id)
}

/// Immutable birth occurrence. Visibility, not native tree creation, belongs to user history.
pub(super) fn define(
    doc: &LoroDoc,
    block: &str,
    parent: Option<&str>,
    before: Option<&str>,
    site_id: String,
) -> Result<(), Error> {
    let order = prepare(doc, parent)?;
    let mut requested = None;
    let anchor = if let Some(before) = before {
        doc.commit();
        // A birth has no owned stamp to settle a lifted anchor with. It is defined before
        // the next placed sibling, and its publication owns the requested slot (`own_slot`).
        let placed = lift::placed_anchor(doc, before, parent)?;
        if placed.as_deref() != Some(before) {
            requested = Some(before);
        }
        placed.map(|before| selection::anchor_site(doc, &before, parent)).transpose()?
    } else {
        None
    };
    let index = if let Some(anchor) = anchor {
        if site(doc, &anchor)?.parent.as_deref() != parent {
            return Err(Error::Contract("shared creation before-anchor parent"));
        }
        order
            .to_vec()
            .iter()
            .position(|value| value.as_string().is_some_and(|value| value.as_str() == anchor))
            .ok_or(Error::Contract("shared creation before occurrence"))?
    } else {
        order.len()
    };
    doc.get_map("sites").insert(
        &site_id,
        serde_json::to_string(&Site { block: block.into(), parent: parent.map(str::to_owned) })?,
    )?;
    metadata(doc, block)?.insert("origin-site", site_id.clone())?;
    if let Some(before) = requested {
        metadata(doc, block)?.insert(REQUESTED_BEFORE, before)?;
    }
    escape::reserve(doc, block, parent, &site_id)?;
    order.insert(index, site_id)?;
    Ok(())
}
/// Immutable record of a birth's requested before-anchor when that anchor was only lifted
/// into the parent at preparation. Older runtimes ignore the unknown metadata key.
const REQUESTED_BEFORE: &str = "lifted-before";

/// Publishing a birth defined next to a lifted anchor owns the exact requested slot,
/// under the publishing stamp, after settling the lift (see `lift::settle`).
pub(super) fn own_slot(doc: &LoroDoc, block: &str, stamp: Stamp) -> Result<(), Error> {
    let Some(before) = metadata(doc, block)?.get(REQUESTED_BEFORE) else {
        return Ok(());
    };
    let before = before
        .as_value()
        .and_then(loro::LoroValue::as_string)
        .ok_or(Error::Contract("shared requested birth anchor"))?
        .to_string();
    doc.commit();
    let parent = origin_parent(doc, block)?;
    // Earlier steps of the same group may have moved the anchor elsewhere; then the
    // birth keeps its defined occurrence.
    if !children(doc, parent.as_deref())?.contains(&before) {
        return Ok(());
    }
    lift::settle(doc, &before, parent.as_deref(), stamp)?;
    place(
        doc,
        block,
        parent.as_deref(),
        Some(&before),
        &format!("slot:{}:{block}", stamp.key()),
        stamp,
    )?;
    doc.commit();
    Ok(())
}
/// Whether any wrapper is currently read as unwrapped (so planning may consult lifting).
pub(super) fn lifting_active(doc: &LoroDoc) -> Result<bool, Error> {
    let raw = doc.get_map("metadata").get_deep_value().to_json_value();
    let directory = raw.as_object().ok_or(Error::Contract("placement metadata directory"))?;
    lift::Lifting::read(doc, directory).map(|lifting| lifting.active())
}
pub(super) fn children(doc: &LoroDoc, parent: Option<&str>) -> Result<Vec<String>, Error> {
    Projection::read(doc)?.children(doc, parent)
}
fn children_with(
    doc: &LoroDoc,
    parent: Option<&str>,
    projection: &Projection,
) -> Result<Vec<String>, Error> {
    let Some(order) = existing_order(doc, parent) else {
        return Ok(vec![]);
    };
    let mut children = vec![];
    let mut selected = BTreeSet::new();
    if order.len() > 20_000 {
        return Err(Error::Limit("shared placement occurrences"));
    }
    for value in order.to_vec() {
        let id = value.as_string().ok_or(Error::Contract("shared sibling occurrence"))?.as_str();
        let record = site(doc, id)?;
        if record.parent.as_deref() != parent {
            return Err(Error::Contract("shared occurrence parent"));
        }
        if projection.active(&record.block)? == id && selected.insert(id.to_owned()) {
            children.push(record.block);
        }
    }
    Ok(children)
}
pub(super) fn move_block(
    doc: &LoroDoc,
    block: &str,
    parent: Option<&str>,
    before: Option<&str>,
    stamp: Stamp,
    ordinal: usize,
) -> Result<(), Error> {
    if before == Some(block) {
        return Ok(());
    }
    prepare(doc, parent)?;
    // Lowerers can have earlier semantic writes in the same Undo group. The
    // read-only forest validates causal clocks, so flush before consulting it.
    if let Some(before) = before {
        doc.commit();
        lift::settle(doc, before, parent, stamp)?;
    }
    place(doc, block, parent, before, &format!("move:{}:{ordinal}", stamp.key()), stamp)
}
fn place(
    doc: &LoroDoc,
    block: &str,
    parent: Option<&str>,
    before: Option<&str>,
    id: &str,
    stamp: Stamp,
) -> Result<(), Error> {
    let order = prepare(doc, parent)?;
    if before.is_some() {
        doc.commit();
    }
    let before = before.map(|block| selection::anchor_site(doc, block, parent)).transpose()?;
    let index = if let Some(before) = before {
        let record = site(doc, &before)?;
        if record.parent.as_deref() != parent {
            return Err(Error::Contract("shared move before-anchor parent"));
        }
        order
            .to_vec()
            .iter()
            .position(|value| value.as_string().is_some_and(|value| value.as_str() == before))
            .ok_or(Error::Contract("shared before occurrence"))?
    } else {
        order.len()
    };
    doc.get_map("sites").insert(
        id,
        serde_json::to_string(&Site { block: block.into(), parent: parent.map(str::to_owned) })?,
    )?;
    order.insert(index, id)?;
    metadata(doc, block)?
        .ensure_mergeable_map("placements")?
        .insert(&stamp.key(), stamp.contribution(id.into()))?;
    Ok(())
}
