//! Frozen-observation read of the combined standard subscript/superscript state.
use super::{BreditorRichObservation, error};
use crate::{BreditorError, BreditorStringResult};
use breditor_core::{
    codec::encode_standard_script_state_v1, rich_content::inspect_standard_script_v1,
};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl BreditorRichObservation {
    /// Exact combined script state (`breditor/standard-script-state` V1) at this frozen
    /// observation, with the applicability of `selectionFormatStateJson`.
    /// A profile without the standard inline preset rejects without publication.
    #[must_use]
    #[wasm_bindgen(js_name=standardScriptStateJson)]
    pub fn standard_script_state_json(&self) -> BreditorStringResult {
        match encode(self) {
            Ok(value) => BreditorStringResult::from_value(value),
            Err(error) => BreditorStringResult::from_error(error),
        }
    }
}
fn encode(observation: &BreditorRichObservation) -> Result<String, BreditorError> {
    let state = observation.inner.state();
    let value = inspect_standard_script_v1(
        &observation.context,
        state.document(),
        state.selection(),
        state.pending_formats(),
    )
    .map_err(|_| error::rejected("breditor_rich.standard_script_state"))?;
    encode_standard_script_state_v1(&observation.context, &value)
        .map_err(|_| error::rejected("breditor_rich.standard_script_state"))
}
