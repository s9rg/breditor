//! Explicit separately-versioned grouped recovery; the original factory remains strict.
use super::{BreditorRichEditor, BreditorRichEditorResult, BreditorRichProfile, error};
use breditor_core::codec::RichTypingSessionJsonCodec;
use wasm_bindgen::prelude::wasm_bindgen;

#[cfg(target_arch = "wasm32")]
use wasm_bindgen::JsValue;

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen(inline_js = r#"
export async function checkpointBranchSha256(json) {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(json));
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
"#)]
extern "C" {
    #[wasm_bindgen(catch, js_name = checkpointBranchSha256)]
    async fn checkpoint_branch_sha256(json: JsValue) -> Result<JsValue, JsValue>;
}

#[wasm_bindgen]
impl BreditorRichProfile {
    /// Replay-admit the typing-session family and restore a fresh grouped owner.
    /// Active input continuation and host read-only permission are not restored.
    #[must_use]
    #[wasm_bindgen(js_name=restoreTypingEditor)]
    pub fn restore_typing_editor(&self, input: &str) -> BreditorRichEditorResult {
        match RichTypingSessionJsonCodec::new(self.context()).decode(input) {
            Ok(owner) => BreditorRichEditorResult::success(BreditorRichEditor::new(owner)),
            Err(e) => BreditorRichEditorResult::failure(error::limit_or(
                &e,
                "breditor_rich.checkpoint_rejected",
            )),
        }
    }

    /// Replay-admit the same typing-session envelope using the browser's SHA-256.
    #[cfg(target_arch = "wasm32")]
    #[wasm_bindgen(js_name=restoreTypingEditorAsync)]
    pub async fn restore_typing_editor_async(&self, input: String) -> BreditorRichEditorResult {
        let codec = RichTypingSessionJsonCodec::new(self.context());
        let digest = |json: &str| {
            let promise = checkpoint_branch_sha256(JsValue::from_str(json));
            async move { promise.await.ok().and_then(|value| value.as_string()) }
        };
        match codec.decode_with_branch_digests(&input, digest).await {
            Ok(owner) => BreditorRichEditorResult::success(BreditorRichEditor::new(owner)),
            Err(e) => BreditorRichEditorResult::failure(error::limit_or(
                &e,
                "breditor_rich.checkpoint_rejected",
            )),
        }
    }
}
