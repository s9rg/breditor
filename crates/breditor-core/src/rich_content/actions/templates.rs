//! Wrap, change and unwrap V6 template slots (slice 19).

use super::{
    RichAction, RichActionError, RichEdit, flow_patch::FlowPatch, flow_siblings::FlowSiblings,
    node_patch::NodePatch, rewrite_properties::with_properties, text_patch::block_node,
};
use crate::{
    document::{NodeRef, PropertyValue},
    rich_content::{BlockId, RichDocument, RichTemplateError, drafts::element, templates},
    state::EditorContext,
};

/// Whether `node` is or contains a template slot.
fn holds_slot(node: &NodeRef) -> bool {
    node.as_element().is_some_and(|element| {
        templates::supports_kind(element.kind().as_str())
            || element.children().iter().any(holds_slot)
    })
}

/// Whether the node at `block` has a template slot ancestor.
fn inside_slot(document: &RichDocument, block: &BlockId) -> bool {
    let mut path = document.block_path(block).and_then(crate::position::NodePath::parent);
    while let Some(current) = path {
        if document
            .document()
            .node_at(&current)
            .ok()
            .and_then(NodeRef::as_element)
            .is_some_and(|node| templates::supports_kind(node.kind().as_str()))
        {
            return true;
        }
        path = current.parent();
    }
    false
}

/// The slot element at `block`.
fn slot_node<'a>(
    document: &'a RichDocument,
    block: &BlockId,
) -> Result<&'a NodeRef, RichActionError> {
    let node = block_node(document, block)?;
    if node.as_element().is_some_and(|element| templates::supports_kind(element.kind().as_str())) {
        Ok(node)
    } else {
        Err(RichTemplateError::Target.into())
    }
}

/// Slot names in `node`'s subtree, except the slot at `except`.
fn holds_name(node: &NodeRef, slot_name: &str, except: Option<&BlockId>) -> bool {
    let Some(element) = node.as_element() else { return false };
    let named = templates::slot_of(element).is_some_and(|slot| slot.name == slot_name)
        && except.is_none_or(|block| {
            crate::rich_content::ast_properties::string(element, "block-id").ok()
                != Some(block.as_str())
        });
    named || element.children().iter().any(|child| holds_name(child, slot_name, except))
}

/// One guarded template slot wrapper with a host-provided fresh identity.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WrapTemplateSlot {
    patch: FlowPatch,
}
impl WrapTemplateSlot {
    /// Wrap an ordered direct-sibling range in one slot `name` with `label`, retaining all
    /// existing subtree identities.
    ///
    /// # Errors
    /// Rejects a name or label outside its law, a name another slot uses, a range inside a
    /// slot or holding one, and absent, reversed or cross-parent boundaries; final grammar
    /// and identity checks run on apply.
    pub fn capture(
        document: &RichDocument,
        first: &BlockId,
        last: &BlockId,
        wrapper: &BlockId,
        slot_name: &str,
        label: &str,
        required: bool,
    ) -> Result<Self, RichActionError> {
        let properties = templates::slot_properties(slot_name, label, required)?;
        if holds_name(document.document().root(), slot_name, None) {
            return Err(RichTemplateError::Duplicate.into());
        }
        let siblings = FlowSiblings::capture(document, first, last)?;
        let wrapped = &siblings.children[siblings.first..=siblings.last];
        if inside_slot(document, first) || wrapped.iter().any(holds_slot) {
            return Err(RichTemplateError::Target.into());
        }
        let mut values = vec![("block-id", PropertyValue::from_string(wrapper.as_str()))];
        values.extend(properties.into_iter().filter_map(|(local, value)| Some((local, value?))));
        let node = element("template-slot", values, wrapped.to_vec())?;
        Ok(Self { patch: siblings.splice(document, vec![node])? })
    }
    pub(super) fn from_inverse(patch: FlowPatch) -> Self {
        Self { patch }
    }
    /// Publish one wrapper with an exact inverse that retains nested structures.
    ///
    /// # Errors
    /// Rejects stale parents, duplicate identities, invalid V6 grammar or host limits.
    pub fn apply(
        &self,
        context: &EditorContext,
        document: &RichDocument,
    ) -> Result<Option<RichEdit>, RichActionError> {
        self.patch.edit(
            context,
            document,
            RichAction::UnwrapTemplateSlot(UnwrapTemplateSlot::from_inverse(self.patch.inverse())),
        )
    }
}

/// One exact template slot unwrap; its flow stays in place.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct UnwrapTemplateSlot {
    patch: FlowPatch,
}
impl UnwrapTemplateSlot {
    /// Replace one slot with its children; no content or identity is fabricated.
    ///
    /// # Errors
    /// Rejects absent or non-slot targets and invalid flow parents.
    pub fn capture(document: &RichDocument, slot: &BlockId) -> Result<Self, RichActionError> {
        let node = slot_node(document, slot)?.as_element().ok_or(RichTemplateError::Target)?;
        Ok(Self {
            patch: FlowSiblings::capture(document, slot, slot)?
                .splice(document, node.children().to_vec())?,
        })
    }
    pub(super) fn from_inverse(patch: FlowPatch) -> Self {
        Self { patch }
    }
    /// Publish one layer removal with the exact original slot available to Undo.
    ///
    /// # Errors
    /// Rejects stale parents, invalid resulting grammar or active host policy.
    pub fn apply(
        &self,
        context: &EditorContext,
        document: &RichDocument,
    ) -> Result<Option<RichEdit>, RichActionError> {
        self.patch.edit(
            context,
            document,
            RichAction::WrapTemplateSlot(WrapTemplateSlot::from_inverse(self.patch.inverse())),
        )
    }
}

/// Exact name, label and required flag change of one slot.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SetTemplateSlot {
    patch: NodePatch,
}
impl SetTemplateSlot {
    /// Replace the name, label and required flag of `slot`.
    ///
    /// # Errors
    /// Rejects an absent or non-slot target, a name or label outside its law and a name
    /// another slot uses.
    pub fn capture(
        document: &RichDocument,
        slot: &BlockId,
        slot_name: &str,
        label: &str,
        required: bool,
    ) -> Result<Self, RichActionError> {
        let node = slot_node(document, slot)?;
        let properties = templates::slot_properties(slot_name, label, required)?;
        if holds_name(document.document().root(), slot_name, Some(slot)) {
            return Err(RichTemplateError::Duplicate.into());
        }
        let replacement = with_properties(node, properties)?;
        Ok(Self { patch: NodePatch::capture(document, slot, replacement)? })
    }
    /// Publish an admitted change with an exact inverse.
    ///
    /// # Errors
    /// Rejects a stale node, changed schema/document or active host policy.
    pub fn apply(
        &self,
        context: &EditorContext,
        document: &RichDocument,
    ) -> Result<Option<RichEdit>, RichActionError> {
        self.patch.edit(
            context,
            document,
            RichAction::SetTemplateSlot(Self { patch: self.patch.inverse() }),
        )
    }
}
