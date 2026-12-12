//! One guarded V6 General HTML attribute list change (slice 17).

use super::{
    RichAction, RichActionError, RichEdit, node_patch::NodePatch,
    rewrite_properties::with_properties, text_patch::block_node,
};
use crate::{
    document::PropertyValue,
    rich_content::{BlockId, RichDocument, RichGeneralHtmlError, general_html},
    state::EditorContext,
};

/// Exact attribute list change of one carrier (text block, list, table, cell, image or HTML
/// block).
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SetHtmlAttributes {
    patch: NodePatch,
}
impl SetHtmlAttributes {
    /// Replace (`Some`) or remove (`None`) the attribute list of `block`.
    ///
    /// # Errors
    /// Rejects an absent or non-carrier target and a list outside the sealed canonical law.
    pub fn capture(
        document: &RichDocument,
        block: &BlockId,
        attributes: Option<&str>,
    ) -> Result<Self, RichActionError> {
        let node = block_node(document, block)?;
        let element = node.as_element().ok_or(RichGeneralHtmlError::Target)?;
        if !general_html::carries_attributes(element.kind().as_str()) {
            return Err(RichGeneralHtmlError::Target.into());
        }
        let replacement = with_properties(
            node,
            [(general_html::ATTRIBUTES, attributes.map(PropertyValue::from_string))],
        )?;
        let changed = replacement.as_element().ok_or(RichGeneralHtmlError::Target)?;
        general_html::validate(changed).map_err(|_| RichGeneralHtmlError::Attributes)?;
        Ok(Self { patch: NodePatch::capture(document, block, replacement)? })
    }
    /// Publish an admitted attribute change with an exact inverse.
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
            RichAction::SetHtmlAttributes(Self { patch: self.patch.inverse() }),
        )
    }
}
