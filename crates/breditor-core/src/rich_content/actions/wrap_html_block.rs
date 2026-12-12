//! Wrap whole rich siblings in one V6 General HTML block (slice 17).

use super::{
    RichAction, RichActionError, RichEdit, UnwrapHtmlBlock, flow_patch::FlowPatch,
    flow_siblings::FlowSiblings,
};
use crate::{
    document::PropertyValue,
    rich_content::{BlockId, RichDocument, RichGeneralHtmlError, drafts::element, general_html},
    state::EditorContext,
};

/// One guarded HTML block wrapper with a host-provided fresh identity.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WrapHtmlBlock {
    patch: FlowPatch,
}
impl WrapHtmlBlock {
    /// Wrap an ordered direct-sibling range in element `name` with optional `attributes`,
    /// retaining all existing subtree identities.
    ///
    /// # Errors
    /// Rejects a name outside the sealed block set, an invalid attribute list and absent,
    /// reversed or cross-parent boundaries; final grammar/ID checks run on apply.
    pub fn capture(
        document: &RichDocument,
        first: &BlockId,
        last: &BlockId,
        wrapper: &BlockId,
        name: &str,
        attributes: Option<&str>,
    ) -> Result<Self, RichActionError> {
        if !general_html::is_html_block_name(name) {
            return Err(RichGeneralHtmlError::Name.into());
        }
        if attributes.is_some_and(|list| !general_html::is_valid_html_attributes(name, list)) {
            return Err(RichGeneralHtmlError::Attributes.into());
        }
        let siblings = FlowSiblings::capture(document, first, last)?;
        let mut properties = vec![
            ("block-id", PropertyValue::from_string(wrapper.as_str())),
            (general_html::NAME, PropertyValue::from_string(name)),
        ];
        if let Some(list) = attributes {
            properties.push((general_html::ATTRIBUTES, PropertyValue::from_string(list)));
        }
        let node = element(
            "html-block",
            properties,
            siblings.children[siblings.first..=siblings.last].to_vec(),
        )?;
        if let Some(created) = node.as_element()
            && general_html::validate(created).is_err()
        {
            return Err(RichGeneralHtmlError::Target.into());
        }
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
            RichAction::UnwrapHtmlBlock(UnwrapHtmlBlock::from_inverse(self.patch.inverse())),
        )
    }
}
