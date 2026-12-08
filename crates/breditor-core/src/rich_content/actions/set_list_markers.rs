//! Guarded rich V6 list-marker changes: one bullet list's stored marker and one list
//! item's explicit ordinal. Items, bodies and identities are untouched.
use super::{
    RichAction, RichActionError, RichEdit, node_patch::NodePatch,
    rewrite_properties::with_properties, text_patch::block_node,
};
use crate::{
    document::{PropertyInteger, PropertyValue},
    rich_content::{
        BlockId, RichBulletStyle, RichDocument, RichListNumberingError,
        list_numbering::{BULLET_STYLE, ITEM_VALUE, bullet_style, item_value},
    },
    state::EditorContext,
};

fn integer(value: u32) -> PropertyValue {
    PropertyValue::from_integer(
        PropertyInteger::try_new(i64::from(value))
            .unwrap_or_else(|_| unreachable!("bounded list marker integer")),
    )
}

fn require_markers(context: &EditorContext) -> Result<(), RichActionError> {
    if context.schema().supports_rich_list_markers() {
        Ok(())
    } else {
        Err(RichListNumberingError::MarkerProfile.into())
    }
}

/// Exact patch of one bullet list's stored V6 marker, with a full-source guard and inverse.
///
/// `None` removes the stored marker, so the list shows the derived depth cycle again.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SetBulletStyle {
    patch: NodePatch,
}

impl SetBulletStyle {
    /// Capture one set or clear intent on one admitted bullet list.
    /// # Errors
    /// Rejects absent or non-bullet targets. Rich V6 proof runs on apply.
    pub fn capture(
        document: &RichDocument,
        list: &BlockId,
        style: Option<RichBulletStyle>,
    ) -> Result<Self, RichActionError> {
        let node = block_node(document, list)?;
        bullet_style(node.as_element().ok_or(RichListNumberingError::Target)?)?;
        let replacement = with_properties(
            node,
            [(BULLET_STYLE, style.map(|style| integer(style.code().into())))],
        )?;
        Ok(Self { patch: NodePatch::capture(document, list, replacement)? })
    }
    /// Publish one marker change or an exact no-op; V1–V5 profiles never widen.
    /// # Errors
    /// Rejects non-V6 context, stale source and complete-tree resource/policy failures.
    pub fn apply(
        &self,
        context: &EditorContext,
        document: &RichDocument,
    ) -> Result<Option<RichEdit>, RichActionError> {
        require_markers(context)?;
        self.patch.edit(
            context,
            document,
            RichAction::SetBulletStyle(Self { patch: self.patch.inverse() }),
        )
    }
}

/// Exact patch of one list item's explicit V6 ordinal, with a full-source guard and inverse.
///
/// `None` removes the ordinal, so the item counts on from the previous item again.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SetListItemValue {
    patch: NodePatch,
}

impl SetListItemValue {
    /// Capture one set or clear intent on one admitted list item.
    /// # Errors
    /// Rejects absent or non-item targets and ordinals outside the native ordinal
    /// domain. Rich V6 proof runs on apply.
    pub fn capture(
        document: &RichDocument,
        item: &BlockId,
        value: Option<u32>,
    ) -> Result<Self, RichActionError> {
        let node = block_node(document, item)?;
        item_value(node.as_element().ok_or(RichListNumberingError::Target)?)?;
        if value.is_some_and(|value| !(1..=crate::block::MAX_ORDERED_LIST_ORDINAL).contains(&value))
        {
            return Err(RichListNumberingError::Value.into());
        }
        let replacement = with_properties(node, [(ITEM_VALUE, value.map(integer))])?;
        Ok(Self { patch: NodePatch::capture(document, item, replacement)? })
    }
    /// Publish one ordinal change or an exact no-op; V1–V5 profiles never widen.
    /// # Errors
    /// Rejects non-V6 context, stale source and complete-tree resource/policy failures.
    pub fn apply(
        &self,
        context: &EditorContext,
        document: &RichDocument,
    ) -> Result<Option<RichEdit>, RichActionError> {
        require_markers(context)?;
        self.patch.edit(
            context,
            document,
            RichAction::SetListItemValue(Self { patch: self.patch.inverse() }),
        )
    }
}
