//! Multi-block inline drag-and-drop capability; the single-block drop stays a command batch.
use super::{RichReplicaProbe, RichSharedObservation, error};
use wasm_bindgen::prelude::*;
#[cfg_attr(feature = "research", wasm_bindgen)]
#[cfg_attr(not(feature="research"),wasm_bindgen(js_class=SharedEditorOwner))]
impl RichReplicaProbe {
    /// `"2"`: one guarded multi-block text move or copy as one Undo step, including moves
    /// across containers (boundaries trimmed in place). `"1"` owners copied those only.
    #[allow(clippy::unused_self)]
    pub fn general_text_drop_version(&self) -> String {
        "2".to_owned()
    }
    /// `{source, target, effect: "move"|"copy", prefix, right}`; `false` when unchanged.
    pub fn drop_general_text(
        &mut self,
        observation: &RichSharedObservation,
        input: &str,
    ) -> Result<bool, JsValue> {
        self.inner.drop_general_text_json_guarded(&observation.inner, input).map_err(error)
    }
    /// A text range dropped onto a gap: `{source, parent, before, effect, prefix}`, one Undo step.
    pub fn drop_text_at_gap(
        &mut self,
        observation: &RichSharedObservation,
        input: &str,
    ) -> Result<bool, JsValue> {
        self.inner.drop_text_at_gap_json_guarded(&observation.inner, input).map_err(error)
    }
}
