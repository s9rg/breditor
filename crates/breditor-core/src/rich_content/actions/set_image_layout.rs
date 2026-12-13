//! Rich V6 slice 6: set one image's layout (one guarded node rewrite).
//!
//! Block clears the stored layout (block is the default); every other layout stores its code.
//! Asset, alt text, size, link, caption and identities are untouched.
use super::{
    RichAction, RichActionError, RichEdit, node_patch::NodePatch,
    rewrite_properties::with_properties,
};
use crate::{
    rich_content::{
        BlockId, ImageId, RichDocument, RichImageLayout, RichImageLayoutError, ast_properties,
    },
    state::EditorContext,
};

/// One exact guarded image layout change.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SetImageLayout {
    patch: NodePatch,
}

impl SetImageLayout {
    /// Set `layout` on `image`.
    /// # Errors
    /// A missing image or private AST invariants.
    pub fn capture(
        document: &RichDocument,
        image: &ImageId,
        layout: RichImageLayout,
    ) -> Result<Self, RichActionError> {
        let path = document.image_path(image).ok_or(RichActionError::MissingTarget)?;
        let node = document.document().node_at(path).map_err(|_| RichActionError::MissingTarget)?;
        let element = node.as_element().ok_or(RichImageLayoutError::Target)?;
        let block = BlockId::try_new(
            ast_properties::string(element, "block-id")
                .map_err(|_| RichImageLayoutError::Target)?,
        )
        .map_err(|_| RichImageLayoutError::Target)?;
        let replacement = with_properties(
            node,
            [(super::super::RICH_IMAGE_LAYOUT_PROPERTY, layout.property_value())],
        )?;
        Ok(Self { patch: NodePatch::capture(document, &block, replacement)? })
    }

    /// Publish the rewrite; an unchanged result is a guarded no-op.
    /// # Errors
    /// Rejects a non-V6 context, a stale image and active schema/resource policy failures.
    pub fn apply(
        &self,
        context: &EditorContext,
        document: &RichDocument,
    ) -> Result<Option<RichEdit>, RichActionError> {
        if !context.schema().supports_rich_image_layout() {
            return Err(RichImageLayoutError::Profile.into());
        }
        self.patch.edit(
            context,
            document,
            RichAction::SetImageLayout(Self { patch: self.patch.inverse() }),
        )
    }
}
