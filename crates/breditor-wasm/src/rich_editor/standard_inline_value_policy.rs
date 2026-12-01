//! Rust-owned validation of the standard inline value policy (`docs/FONT_AND_COLOR_POLICY.md`).
//!
//! Stateless string calls: a host validates its font/size/color configuration once and
//! may ask the authoritative admission of one value. No editor state is read or changed.
use super::error;
use crate::{BreditorError, BreditorStringResult};
use breditor_core::rich_content::{
    StandardInlineValueAdmissionV1, StandardInlineValueKindV1, StandardInlineValuePolicyErrorV1,
    StandardInlineValuePolicyV1,
};
use serde_json::{Value, json};
use wasm_bindgen::prelude::wasm_bindgen;

const fn policy_error(error: StandardInlineValuePolicyErrorV1) -> BreditorError {
    use StandardInlineValuePolicyErrorV1 as E;
    error::rejected(match error {
        E::Format => "breditor_rich.value_policy_format",
        E::FontFamilies => "breditor_rich.value_policy_font_families",
        E::Label => "breditor_rich.value_policy_label",
        E::FontStack => "breditor_rich.value_policy_font_stack",
        E::FontNameConflict => "breditor_rich.value_policy_font_name_conflict",
        E::TextSizeRange => "breditor_rich.value_policy_text_size_range",
        E::TextSizeStep => "breditor_rich.value_policy_text_size_step",
        E::ColorSyntaxes => "breditor_rich.value_policy_color_syntaxes",
        E::ColorPalette => "breditor_rich.value_policy_color_palette",
        E::Shape => "breditor_rich.value_policy_shape",
    })
}

/// Strictly validate one `breditor/standard-inline-value-policy` V1 record and return
/// its canonical JSON. Failures carry `breditor_rich.value_policy_<code>`.
#[must_use]
#[wasm_bindgen(js_name=richStandardInlineValuePolicyJson)]
pub fn rich_standard_inline_value_policy_json(input: &str) -> BreditorStringResult {
    match StandardInlineValuePolicyV1::try_from_json(input) {
        Ok(policy) => BreditorStringResult::from_value(policy.to_json()),
        Err(e) => BreditorStringResult::from_error(policy_error(e)),
    }
}

/// Admit one value under a policy. `request` is `{"kind":"text-color"|"background-color"|
/// "text-size"|"font-family","value":integer}` or `{"kind":"font-stack","names":[string]}`.
/// Returns `{"kind":"kept"|"adjusted","value":n}`, `{"kind":"rejected"}`, or for a font stack
/// `{"kind":"matched","preset":token,"first":bool}` / `{"kind":"unmatched"}`.
#[must_use]
#[wasm_bindgen(js_name=richStandardInlineValueAdmissionJson)]
pub fn rich_standard_inline_value_admission_json(
    policy: &str,
    request: &str,
) -> BreditorStringResult {
    match admission(policy, request) {
        Ok(json) => BreditorStringResult::from_value(json),
        Err(e) => BreditorStringResult::from_error(e),
    }
}

fn admission(policy: &str, request: &str) -> Result<String, BreditorError> {
    let policy = StandardInlineValuePolicyV1::try_from_json(policy).map_err(policy_error)?;
    let bad = || error::rejected("breditor_rich.value_policy_request");
    if request.len() > 16 * 1024 {
        return Err(bad());
    }
    let value: Value = serde_json::from_str(request).map_err(|_| bad())?;
    let map = value.as_object().ok_or_else(bad)?;
    let kind = map.get("kind").and_then(Value::as_str).ok_or_else(bad)?;
    if kind == "font-stack" {
        let names = map.get("names").and_then(Value::as_array).ok_or_else(bad)?;
        if map.len() != 2 || names.len() > 64 {
            return Err(bad());
        }
        let names = names.iter().map(Value::as_str).collect::<Option<Vec<_>>>().ok_or_else(bad)?;
        let result = policy.match_font_family(&names).map_or_else(
            || json!({"kind":"unmatched"}),
            |m| json!({"kind":"matched","preset":m.preset().token(),"first":m.first()}),
        );
        return Ok(result.to_string());
    }
    let kind = StandardInlineValueKindV1::from_token(kind).ok_or_else(bad)?;
    let number = map.get("value").and_then(Value::as_i64).ok_or_else(bad)?;
    if map.len() != 2 {
        return Err(bad());
    }
    let result = match policy.admit(kind, number) {
        StandardInlineValueAdmissionV1::Kept(v) => json!({"kind":"kept","value":v}),
        StandardInlineValueAdmissionV1::Adjusted(v) => json!({"kind":"adjusted","value":v}),
        StandardInlineValueAdmissionV1::Rejected => json!({"kind":"rejected"}),
    };
    Ok(result.to_string())
}
