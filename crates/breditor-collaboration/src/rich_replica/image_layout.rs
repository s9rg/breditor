//! Shared rich V6 slice 6: image layout.
//!
//! The same input JSON as the local `setImageLayout`: the native action is previewed on the
//! basis first, then one owned-field command publishes the layout as one writer-local history
//! group.
use super::{
    Command, PendingFormatsUpdate, RichReplica, SelectionUpdate, SharedObservation,
    actions::SetImageLayout,
};
use crate::Error;
use breditor_core::{
    codec::decode_rich_image_layout_command, document::NodeRef,
    rich_content::actions::SetImageLayout as Core,
};

impl RichReplica {
    /// `{"image": id, "layout": "block"|"wrap-start"|"wrap-end"|"inline"}` on one image.
    /// # Errors
    /// Stale/foreign observations, read-only or non-V6 owners, invalid intent and a missing
    /// image are refused atomically.
    pub fn set_image_layout_json_guarded(
        &mut self,
        observation: &SharedObservation,
        input: &str,
    ) -> Result<bool, Error> {
        self.check(observation)?;
        self.require_writable()?;
        let context = super::paragraphs::context(&self.codec);
        let (image, layout) = decode_rich_image_layout_command(&context, input)
            .map_err(|_| Error::Contract("image layout intent"))?;
        let document = &self.document;
        let action = Core::capture(document, &image, layout)
            .map_err(|_| Error::Contract("image layout target"))?;
        let path = document.image_path(&image).ok_or(Error::Contract("shared image"))?;
        let block = document
            .document()
            .node_at(path)
            .ok()
            .and_then(NodeRef::as_element)
            .and_then(|node| {
                node.properties().iter().find(|(name, _)| name.as_str() == "breditor/block-id")
            })
            .and_then(|(_, value)| value.as_string())
            .map(str::to_owned)
            .ok_or(Error::Contract("shared image block"))?;
        let Some(edit) = action
            .apply(&context, document)
            .map_err(|error| crate::limit_or_contract(&error, "image layout admission"))?
        else {
            return Ok(false);
        };
        let expected = edit.document().clone();
        self.apply_with_state_inner(
            vec![Command::SetImageLayout(SetImageLayout {
                block,
                layout: layout.token().to_owned(),
            })],
            SelectionUpdate::Map,
            PendingFormatsUpdate::Map,
            None,
            Some(&expected),
        )
    }
}
