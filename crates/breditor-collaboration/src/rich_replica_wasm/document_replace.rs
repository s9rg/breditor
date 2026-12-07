//! Whole-document replacement for every selection family, including original shared owners.
use super::{RichReplicaProbe, RichSharedObservation, error};
use wasm_bindgen::prelude::*;

#[cfg_attr(feature = "research", wasm_bindgen)]
#[cfg_attr(not(feature = "research"), wasm_bindgen(js_class = SharedEditorOwner))]
impl RichReplicaProbe {
    /// String1 declares whole-document Copy and replacement that need no document selection,
    /// lowered to original flow paste/delete commands so original journals stay unchanged.
    #[allow(clippy::unused_self)]
    pub fn document_replace_version(&self) -> String {
        "1".into()
    }

    /// Pure guarded semantic Copy of the complete document, whatever the current selection.
    pub fn copy_whole_document_clipboard(
        &self,
        observation: &RichSharedObservation,
    ) -> Result<String, JsValue> {
        serde_json::to_string(
            &self.inner.copy_whole_document_clipboard_guarded(&observation.inner).map_err(error)?,
        )
        .map_err(error)
    }

    /// Replace the whole document once with a permanently consumed fresh host namespace.
    pub fn replace_document_clipboard(
        &mut self,
        observation: &RichSharedObservation,
        input: &str,
    ) -> Result<bool, JsValue> {
        self.inner
            .replace_document_clipboard_namespace_json_guarded(&observation.inner, input)
            .map_err(error)
    }
}
