//! Rich V6 General HTML host policy (slice 17): a live allowlist, never document data.
use super::{BreditorRichEditor, error};
use crate::{BreditorError, BreditorStringResult};
use breditor_core::rich_content::RichGeneralHtmlPolicy;
use serde::Deserialize;
use wasm_bindgen::prelude::*;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PolicyRecord {
    format: String,
    #[serde(rename = "formatVersion")]
    format_version: u8,
    elements: Vec<String>,
    attributes: Vec<String>,
}

/// Decode `null` (the empty policy) or
/// `{"format":"breditor/rich-general-html-policy","formatVersion":1,"elements":[...],"attributes":[...]}`.
fn decode_policy(input: &str) -> Result<RichGeneralHtmlPolicy, BreditorError> {
    let refused = || error::rejected("breditor_rich.general_html_policy");
    if input.len() > 64 * 1024 {
        return Err(refused());
    }
    let record: Option<PolicyRecord> = serde_json::from_str(input).map_err(|_| refused())?;
    let Some(record) = record else { return Ok(RichGeneralHtmlPolicy::default()) };
    if record.format != "breditor/rich-general-html-policy" || record.format_version != 1 {
        return Err(refused());
    }
    RichGeneralHtmlPolicy::try_new(record.elements, record.attributes).map_err(|_| refused())
}

#[wasm_bindgen]
impl BreditorRichEditor {
    /// Install or replace (`null` clears to the empty policy) the host General HTML allowlist;
    /// returns `"true"` when it changed. It publishes nothing: it gates later General HTML
    /// commands and native pastes only.
    #[must_use]
    #[wasm_bindgen(js_name = setGeneralHtmlPolicy)]
    pub fn set_general_html_policy(&mut self, policy_json: &str) -> BreditorStringResult {
        match decode_policy(policy_json) {
            Ok(policy) => BreditorStringResult::from_value(
                self.inner.set_general_html_policy(policy).to_string(),
            ),
            Err(value) => BreditorStringResult::from_error(value),
        }
    }
}
