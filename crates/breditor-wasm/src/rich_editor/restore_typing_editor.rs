//! Explicit separately-versioned grouped recovery; the original factory remains strict.
use super::{BreditorRichEditor, BreditorRichEditorResult, BreditorRichProfile, error};
use breditor_core::codec::RichTypingSessionJsonCodec;
use wasm_bindgen::prelude::wasm_bindgen;

#[cfg(target_arch = "wasm32")]
use {
    breditor_core::{
        codec::{RichDocumentTypingSessionJsonCodec, RichSessionCodecError},
        rich_content::RichLocalSession,
    },
    js_sys::Promise,
    std::future::Future,
    wasm_bindgen::JsValue,
    wasm_bindgen_futures::future_to_promise,
};

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen(inline_js = r#"
export async function checkpointBranchSha256(json, signal) {
    signal?.throwIfAborted();
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return;
    let digest;
    try {
        digest = await subtle.digest("SHA-256", new TextEncoder().encode(json));
    } catch {
        signal?.throwIfAborted();
        return;
    }
    signal?.throwIfAborted();
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
"#)]
extern "C" {
    #[wasm_bindgen(catch, js_name = checkpointBranchSha256)]
    async fn checkpoint_branch_sha256(json: JsValue, signal: JsValue) -> Result<JsValue, JsValue>;
}

#[cfg(target_arch = "wasm32")]
pub(super) async fn branch_digest(
    json: JsValue,
    signal: JsValue,
) -> Result<Option<String>, RichSessionCodecError> {
    checkpoint_branch_sha256(json, signal)
        .await
        .map(|value| value.as_string())
        .map_err(|_| RichSessionCodecError::Value)
}

#[cfg(target_arch = "wasm32")]
fn restored_editor(
    operation: impl Future<Output = Result<RichLocalSession, RichSessionCodecError>> + 'static,
    error_code: &'static str,
) -> Promise {
    future_to_promise(async move {
        let result = match operation.await {
            Ok(owner) => BreditorRichEditorResult::success(BreditorRichEditor::new(owner)),
            Err(error) => BreditorRichEditorResult::failure(error::limit_or(&error, error_code)),
        };
        Ok(result.into())
    })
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
    pub fn restore_typing_editor_async(&self, input: String, signal: JsValue) -> Promise {
        let codec = RichTypingSessionJsonCodec::new(self.context());
        restored_editor(
            async move {
                codec
                    .decode_with_branch_digests(&input, |json| {
                        branch_digest(JsValue::from_str(json), signal.clone())
                    })
                    .await
            },
            "breditor_rich.checkpoint_rejected",
        )
    }

    /// Restore a document-scope typing checkpoint using the browser's SHA-256.
    #[cfg(target_arch = "wasm32")]
    #[wasm_bindgen(js_name=restoreDocumentTypingEditorAsync)]
    pub fn restore_document_typing_editor_async(&self, input: String, signal: JsValue) -> Promise {
        let codec = RichDocumentTypingSessionJsonCodec::new(self.context());
        restored_editor(
            async move {
                codec
                    .decode_with_branch_digests(&input, |json| {
                        branch_digest(JsValue::from_str(json), signal.clone())
                    })
                    .await
            },
            "breditor_rich.document_typing_checkpoint_restore",
        )
    }
}
