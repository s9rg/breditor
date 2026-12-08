//! Read-only extension resolution for the public extension manifest and diagnostics.
use wasm_bindgen::prelude::wasm_bindgen;

/// Resolve the extension declarations of a profile bootstrap (any supported format version)
/// without compiling it. Returns `{ok:true, extensions:[{id, dependencies, conflicts,
/// inlineFormats}]}` in deterministic resolution order, or `{ok:false, code, message,
/// declaration}` naming the rejected declaration (its index in `extensions`, when known).
#[must_use]
#[wasm_bindgen(js_name=diagnoseProfileBootstrapJson)]
pub fn diagnose_profile_bootstrap_json(input: &str) -> String {
    super::bootstrap_json_v2::diagnose_bootstrap_extensions(input)
}
