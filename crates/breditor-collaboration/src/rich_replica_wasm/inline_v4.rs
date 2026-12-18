//! Shared rich V4 inline commands: text language, mentions and image links (one Undo step each).
use super::{RichReplicaProbe, RichSharedObservation, error};
use wasm_bindgen::prelude::*;

#[cfg_attr(feature = "research", wasm_bindgen)]
#[cfg_attr(not(feature = "research"), wasm_bindgen(js_class = SharedEditorOwner))]
impl RichReplicaProbe {
    /// "1" when this explicit shared V4 owner has the native inline commands (else "0").
    #[must_use]
    pub fn inline_commands_v4_version(&self) -> String {
        if matches!(self.inner.rich_language_version(), 4..=6) { "1" } else { "0" }.into()
    }
    /// `{"language": tag|null}` over the current selection (a caret changes pending formats).
    pub fn set_text_language(
        &mut self,
        observation: &RichSharedObservation,
        input: &str,
    ) -> Result<bool, JsValue> {
        self.inner.set_text_language_json_guarded(&observation.inner, input).map_err(error)
    }
    /// `{"direction": "ltr"|"rtl"|null}` over the current selection (rich V6 slice 7).
    pub fn set_text_direction(
        &mut self,
        observation: &RichSharedObservation,
        input: &str,
    ) -> Result<bool, JsValue> {
        self.inner.set_text_direction_json_guarded(&observation.inner, input).map_err(error)
    }
    /// `{verticalAlign?, fill?, padding?}`: rich V6 presentation of the covered cells (one
    /// Undo step).
    pub fn set_table_cell_presentation(
        &mut self,
        observation: &RichSharedObservation,
        input: &str,
    ) -> Result<bool, JsValue> {
        self.inner
            .set_table_cell_presentation_json_guarded(&observation.inner, input)
            .map_err(error)
    }
    /// Rich V6 presentation state under the current selection (tokens, `null` or `"mixed"`).
    pub fn table_presentation_state_json(
        &self,
        observation: &RichSharedObservation,
    ) -> Result<String, JsValue> {
        self.inner.table_presentation_state_json(&observation.inner).map_err(error)
    }
    /// `{"header"?, "footer"?, "firstPageDifferent"?, "firstHeader"?, "firstFooter"?}`: rich V6
    /// running page content of the document (one Undo step).
    pub fn set_page_running_content(
        &mut self,
        observation: &RichSharedObservation,
        input: &str,
    ) -> Result<bool, JsValue> {
        self.inner.set_page_running_content_json_guarded(&observation.inner, input).map_err(error)
    }
    /// `{"image": id, "layout": token}`: rich V6 layout of one image (one Undo step).
    pub fn set_image_layout(
        &mut self,
        observation: &RichSharedObservation,
        input: &str,
    ) -> Result<bool, JsValue> {
        self.inner.set_image_layout_json_guarded(&observation.inner, input).map_err(error)
    }
    /// `{"role":"data"|"layout"}`: rich V6 role of the covered table (one Undo step).
    pub fn set_table_role(
        &mut self,
        observation: &RichSharedObservation,
        input: &str,
    ) -> Result<bool, JsValue> {
        self.inner.set_table_role_json_guarded(&observation.inner, input).map_err(error)
    }
    /// Rich V6 role of the covered table: `"data"`, `"layout"` or `""` when none is covered.
    pub fn table_role_state(&self, observation: &RichSharedObservation) -> Result<String, JsValue> {
        self.inner.table_role_state(&observation.inner).map_err(error)
    }
    /// `{captionSide?, border?, background?, width?}`: rich V6 presentation of the covered table.
    pub fn set_table_presentation(
        &mut self,
        observation: &RichSharedObservation,
        input: &str,
    ) -> Result<bool, JsValue> {
        self.inner.set_table_presentation_json_guarded(&observation.inner, input).map_err(error)
    }
    /// `{"name": "<bookmark name>" | null}`: mark or unmark the selection as a rich V6 inline
    /// bookmark (one Undo step); a block bookmark's name is refused.
    pub fn set_bookmark_anchor(
        &mut self,
        observation: &RichSharedObservation,
        input: &str,
    ) -> Result<bool, JsValue> {
        self.inner.set_bookmark_anchor_json_guarded(&observation.inner, input).map_err(error)
    }
    /// `{"selection":{"kind":"text",…},"mention":{kind,id,label}}`: replace the typed trigger.
    pub fn insert_mention(
        &mut self,
        observation: &RichSharedObservation,
        input: &str,
    ) -> Result<bool, JsValue> {
        self.inner.insert_mention_json_guarded(&observation.inner, input).map_err(error)
    }
    /// `{"selection":{"kind":"text",…},"source": latex}`: one inline formula (rich V6 slice 12c).
    pub fn insert_inline_math(
        &mut self,
        observation: &RichSharedObservation,
        input: &str,
    ) -> Result<bool, JsValue> {
        self.inner.insert_inline_math_json_guarded(&observation.inner, input).map_err(error)
    }
    /// `{"image": imageId, "href": url|null, "newWindow"?: bool}`: one paired link change.
    pub fn set_image_link(
        &mut self,
        observation: &RichSharedObservation,
        input: &str,
    ) -> Result<bool, JsValue> {
        self.inner.set_image_link_json_guarded(&observation.inner, input).map_err(error)
    }
}
