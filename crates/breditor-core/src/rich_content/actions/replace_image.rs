//! Atomically replace an image asset/generation pair (or a V6 reference URL with an asset),
//! retaining node and caption identities.

use super::{
    RichAction, RichActionError, RichEdit, guard::TargetGuard, rewrite_properties::rewrite,
};
use crate::{
    document::PropertyValue,
    rich_content::{AssetGeneration, AssetId, ImageBinding, ImageId, ImageSource, RichDocument},
    state::EditorContext,
};

/// Guarded semantic asset replacement, with no upload/network side effects.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ReplaceImage {
    guard: TargetGuard,
    expected: ImageBinding,
    replacement: ImageBinding,
}

impl ReplaceImage {
    /// Capture a new immutable asset/generation while preserving alt, size and caption.
    ///
    /// # Errors
    /// Rejects absent images or a different asset reusing its old binding generation.
    pub fn capture(
        document: &RichDocument,
        image: &ImageId,
        asset: AssetId,
        generation: AssetGeneration,
    ) -> Result<Self, RichActionError> {
        let path = document.image_path(image).ok_or(RichActionError::MissingTarget)?;
        let expected = document.image(image)?.ok_or(RichActionError::MissingTarget)?;
        let replacement = expected.replace_asset(asset, generation)?;
        Ok(Self { guard: TargetGuard::capture(document, path)?, expected, replacement })
    }

    /// Publish one paired replacement and exact local inverse; unchanged binding is a no-op.
    ///
    /// Captions remain untouched, including text edited after this action was captured.
    /// Old upload tokens become stale, but their host asset bytes are not deleted here.
    ///
    /// # Errors
    /// Rejects changed semantic bindings, missing images or active schema/resource policy.
    pub fn apply(
        &self,
        context: &EditorContext,
        document: &RichDocument,
    ) -> Result<Option<RichEdit>, RichActionError> {
        let path =
            document.image_path(self.expected.image()).ok_or(RichActionError::MissingTarget)?;
        self.guard.check(context, document, path)?;
        let current =
            document.image(self.expected.image())?.ok_or(RichActionError::MissingTarget)?;
        if current != self.expected {
            return Err(RichActionError::StaleTarget);
        }
        if current == self.replacement {
            return Ok(None);
        }
        let candidate = rewrite(context, document, path, source_properties(&self.replacement))?;
        // The inverse restores the exact previous source, a V6 reference URL included.
        let inverse = Self {
            guard: TargetGuard::capture(&candidate, path)?,
            expected: self.replacement.clone(),
            replacement: self.expected.clone(),
        };
        Ok(Some(RichEdit {
            before: document.clone(),
            document: candidate,
            inverse: RichAction::ReplaceImage(inverse),
        }))
    }
}

/// The stored source fields of `binding`; the other source's fields are cleared.
fn source_properties(binding: &ImageBinding) -> [(&'static str, Option<PropertyValue>); 3] {
    let text = |value: &str| Some(PropertyValue::from_string(value));
    match binding.source() {
        ImageSource::Asset { asset, generation } => [
            ("asset-id", text(asset.as_str())),
            ("asset-generation", text(generation.as_str())),
            (crate::rich_content::RICH_IMAGE_SRC_PROPERTY, None),
        ],
        ImageSource::Reference(reference) => [
            ("asset-id", None),
            ("asset-generation", None),
            (crate::rich_content::RICH_IMAGE_SRC_PROPERTY, text(reference.as_str())),
        ],
    }
}
