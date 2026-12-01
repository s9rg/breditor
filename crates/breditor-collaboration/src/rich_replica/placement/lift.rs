//! An explicitly unwrapped wrapper lifts the children still placed inside it.
//!
//! An unwrap lowers to owned placements for the children its writer saw plus a marked
//! deletion of the wrapper (`model::mark_unwrapped`). A child another writer created
//! inside the wrapper concurrently has no such placement. The projection lifts it into
//! the wrapper's parent, right after the nearest earlier sibling (in the wrapper's own
//! order) that the unwrap lifted, or at the wrapper's former position. An unwrapped list
//! or task list also removes its item layer, so a live item is lifted through.
//!
//! This is a pure, convergent reading of the replicated state; nothing is authored.
//! Only a later local edit that anchors on such a child settles the lift into ordinary
//! owned placements (`settle`), so the rest of the placement model stays unchanged.
use super::{Projection, Site, children_with, existing_order, place, site};
use crate::{Error, register::Stamp};
use loro::LoroDoc;
use serde_json::{Map, Value};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Default)]
pub(super) struct Lifting {
    /// Wrappers whose every live deletion is a marked unwrap.
    unwrapped: BTreeSet<String>,
    /// Live list and task items: an unwrapped list removes their layer as well.
    items: BTreeSet<String>,
}

enum Step {
    /// A child the unwrap (or a later edit) placed outside the wrapper.
    Anchor(String),
    /// A child still placed inside the wrapper.
    Lift(String),
}

impl Lifting {
    pub fn read(doc: &LoroDoc, directory: &Map<String, Value>) -> Result<Self, Error> {
        let mut lifting = Self::default();
        for (block, raw) in directory {
            if raw
                .get("effects")
                .and_then(|effects| effects.get(super::super::model::UNWRAP_FIELD))
                .is_some()
                && super::super::model::unwrapped(doc, raw)?
            {
                lifting.unwrapped.insert(block.clone());
            }
        }
        if lifting.unwrapped.is_empty() {
            return Ok(lifting);
        }
        for (block, raw) in directory {
            if matches!(
                raw.get("type").and_then(Value::as_str),
                Some("breditor/list-item" | "breditor/task-item")
            ) && !super::super::model::any_deleted(doc, raw.get("deletions"))?
            {
                lifting.items.insert(block.clone());
            }
        }
        Ok(lifting)
    }

    /// Replace each unwrapped wrapper among `placed` by the children it still holds.
    pub fn expand(
        &self,
        doc: &LoroDoc,
        projection: &Projection,
        placed: Vec<String>,
    ) -> Result<Vec<String>, Error> {
        if !placed.iter().any(|block| self.unwrapped.contains(block)) {
            return Ok(placed);
        }
        let present: BTreeSet<&str> = placed
            .iter()
            .filter(|block| !self.unwrapped.contains(*block))
            .map(String::as_str)
            .collect();
        let mut leading: BTreeMap<&str, Vec<String>> = BTreeMap::new();
        let mut after: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for wrapper in placed.iter().filter(|block| self.unwrapped.contains(*block)) {
            let mut steps = vec![];
            self.flatten(doc, projection, wrapper, 0, &mut steps)?;
            let mut anchor: Option<String> = None;
            for step in steps {
                match step {
                    Step::Anchor(block) => {
                        if present.contains(block.as_str()) {
                            anchor = Some(block);
                        }
                    }
                    Step::Lift(block) => match &anchor {
                        Some(anchor) => after.entry(anchor.clone()).or_default().push(block),
                        None => leading.entry(wrapper.as_str()).or_default().push(block),
                    },
                }
            }
        }
        let mut output = Vec::with_capacity(placed.len());
        for block in &placed {
            if self.unwrapped.contains(block) {
                output.extend(leading.remove(block.as_str()).unwrap_or_default());
            } else {
                output.push(block.clone());
                output.extend(after.remove(block).unwrap_or_default());
            }
        }
        if output.len() > 20_000 {
            return Err(Error::Limit("shared placement occurrences"));
        }
        Ok(output)
    }

    /// The wrapper's own occurrence order, flattened through nested lifted layers.
    fn flatten(
        &self,
        doc: &LoroDoc,
        projection: &Projection,
        wrapper: &str,
        depth: usize,
        steps: &mut Vec<Step>,
    ) -> Result<(), Error> {
        if depth > 64 {
            return Err(Error::Limit("shared unwrap depth"));
        }
        let Some(order) = existing_order(doc, Some(wrapper)) else {
            return Ok(());
        };
        if order.len() > 20_000 {
            return Err(Error::Limit("shared placement occurrences"));
        }
        for value in order.to_vec() {
            let id =
                value.as_string().ok_or(Error::Contract("shared sibling occurrence"))?.as_str();
            let Site { block, parent } = site(doc, id)?;
            if parent.as_deref() != Some(wrapper) {
                return Err(Error::Contract("shared occurrence parent"));
            }
            let active = projection.active(&block)?;
            if active == id {
                // A retained normalization origin renders only through its parent's
                // fallback rule, which the removed layer no longer applies.
                if block.starts_with(super::super::model::VIRTUAL_PREFIX)
                    && !projection.relocated(doc, &block)?
                {
                    continue;
                }
                if self.unwrapped.contains(&block) || self.items.contains(&block) {
                    self.flatten(doc, projection, &block, depth + 1, steps)?;
                } else {
                    steps.push(Step::Lift(block));
                }
            } else if site(doc, active)?.parent.as_deref() != Some(wrapper) {
                steps.push(Step::Anchor(block));
            }
        }
        Ok(())
    }
}

/// A parent's projected children and the subset that is actually placed there.
type Lifted = (Vec<String>, BTreeSet<String>);

/// Whether `block` is projected below `parent` only because an unwrap lifted it.
fn lifted(doc: &LoroDoc, block: &str, parent: Option<&str>) -> Result<Option<Lifted>, Error> {
    // The usual case: the anchor's preferred occurrence is already in this parent.
    if super::selection::preferred_parent(doc, block)?.as_deref() == parent {
        return Ok(None);
    }
    let projection = Projection::read(doc)?;
    if projection.lifting.unwrapped.is_empty() {
        return Ok(None);
    }
    let placed: BTreeSet<String> = children_with(doc, parent, &projection)?.into_iter().collect();
    if placed.contains(block) {
        return Ok(None);
    }
    let projected = projection.children(doc, parent)?;
    if !projected.iter().any(|child| child == block) {
        return Ok(None);
    }
    Ok(Some((projected, placed)))
}

/// A birth anchored on a lifted child is defined before the next placed sibling.
pub(super) fn placed_anchor(
    doc: &LoroDoc,
    block: &str,
    parent: Option<&str>,
) -> Result<Option<String>, Error> {
    let Some((projected, placed)) = lifted(doc, block, parent)? else {
        return Ok(Some(block.to_owned()));
    };
    Ok(projected
        .iter()
        .skip_while(|child| child.as_str() != block)
        .find(|child| placed.contains(*child))
        .cloned())
}

/// Before an owned move anchors on a lifted child, give every lifted child of `parent`
/// an ordinary owned placement at its projected position, under the same stamp. The
/// projection is unchanged; Undo of this action returns them to the lifted reading.
pub(super) fn settle(
    doc: &LoroDoc,
    block: &str,
    parent: Option<&str>,
    stamp: Stamp,
) -> Result<(), Error> {
    let Some((projected, placed)) = lifted(doc, block, parent)? else {
        return Ok(());
    };
    let mut next: Option<&str> = None;
    for child in projected.iter().rev() {
        if !placed.contains(child) {
            place(doc, child, parent, next, &format!("lift:{}:{child}", stamp.key()), stamp)?;
            doc.commit();
        }
        next = Some(child);
    }
    Ok(())
}
