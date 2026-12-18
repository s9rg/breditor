//! Shared rich V6 slice 6: an image's layout as an owned field.
//!
//! The layout is the image block's owned `property:breditor/image-layout` field, independent
//! from alt text, asset, size, link and caption. The native action is captured and admitted
//! against the basis first, and the published projection is compared with its result.
use crate::{Error, register::Stamp};
use breditor_core::{
    codec::DocumentJsonCodecV2,
    rich_content::{
        BlockId, ImageId, RICH_IMAGE_LAYOUT_PROPERTY, RichDocument, RichImageLayout,
        actions::SetImageLayout as CoreSetImageLayout,
    },
};
use loro::LoroDoc;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::BTreeMap;

/// Set one image's layout (`block`, `wrap-start`, `wrap-end` or `inline`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetImageLayout {
    /// Stable `breditor/image` block identity.
    pub block: String,
    /// The closed layout token.
    pub layout: String,
}

fn require_v6(doc: &LoroDoc) -> Result<(), Error> {
    if super::super::protocol::Protocol::read(doc)?.list_markers() {
        Ok(())
    } else {
        Err(Error::Contract("shared image layout requires model 16"))
    }
}

impl SetImageLayout {
    fn layout(&self) -> Result<RichImageLayout, Error> {
        RichImageLayout::from_token(&self.layout)
            .ok_or(Error::Contract("shared image layout token"))
    }
    pub(super) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        require_v6(doc)?;
        self.layout()?;
        super::prepare_field(
            doc,
            &self.block,
            &format!("property:breditor/{RICH_IMAGE_LAYOUT_PROPERTY}"),
        )
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
    ) -> Result<(), Error> {
        require_v6(doc)?;
        let layout = self.layout()?;
        let image = image_of(document, &self.block)?;
        let action = CoreSetImageLayout::capture(document, &image, layout)
            .map_err(|_| Error::Contract("shared image layout capture"))?;
        let Some(edit) = action
            .apply(&super::super::paragraphs::context(codec), document)
            .map_err(|error| crate::limit_or_contract(&error, "shared image layout admission"))?
        else {
            return Ok(());
        };
        let property = format!("breditor/{RICH_IMAGE_LAYOUT_PROPERTY}");
        let patch = match layout {
            RichImageLayout::Block => super::super::model::Patch {
                sets: BTreeMap::new(),
                removes: vec![property.clone()],
            },
            other => super::super::model::Patch::set(&property, json!(other.code())),
        };
        super::super::model::write_patch(
            doc,
            &self.block,
            &format!("property:{property}"),
            &patch,
            stamp,
        )?;
        super::super::paragraphs::verify(doc, codec, edit.document())
    }
}

/// The image identity of a visible `breditor/image` block.
fn image_of(document: &RichDocument, block: &str) -> Result<ImageId, Error> {
    let id = BlockId::try_new(block).map_err(|_| Error::Contract("shared image block"))?;
    let path = document.block_path(&id).ok_or(Error::Contract("visible shared image block"))?;
    let node = document
        .document()
        .node_at(path)
        .ok()
        .and_then(breditor_core::document::NodeRef::as_element)
        .filter(|node| node.kind().as_str() == "breditor/image")
        .ok_or(Error::Contract("shared image layout target kind"))?;
    let image = node
        .properties()
        .iter()
        .find(|(name, _)| name.as_str() == "breditor/image-id")
        .and_then(|(_, value)| value.as_string())
        .ok_or(Error::Contract("shared image identity"))?;
    ImageId::try_new(image).map_err(|_| Error::Contract("shared image identity"))
}
