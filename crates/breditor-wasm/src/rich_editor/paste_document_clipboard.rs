//! Explicit whole-document rich paste. Parsing/re-keying never precedes observation/write guards.
use super::{BreditorRichCommandResult, BreditorRichEditor, BreditorRichObservation, error};
use crate::BreditorError;
use breditor_core::{
    codec::RichClipboardJsonCodec,
    rich_content::{RichClipboardNamespace, RichLocalOutcome, RichLocalSessionError},
};
use serde::Deserialize;
use wasm_bindgen::prelude::*;

/// The whole `pasteDocumentClipboard`/`replaceDocumentClipboard` request (`docs/SUPPORTED_LIMITS.md`).
/// It is bounded by the 1 MiB clipboard: a 1 MiB clipboard of escaped text is about 2 MiB of request.
const MAX_DOCUMENT_CLIPBOARD_REQUEST_BYTES: usize = 2 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Record {
    clipboard_json: String,
    prefix: String,
}

#[wasm_bindgen]
impl BreditorRichEditor {
    /// String1 declares native rich paste over explicit document scope, independently of selection.
    #[allow(clippy::unused_self)]
    #[must_use]
    #[wasm_bindgen(js_name = documentClipboardVersion)]
    pub fn document_clipboard_version(&self) -> String {
        "1".into()
    }

    /// Paste native text/flow/grid in one Undo group. A host-reserved namespace remains consumed
    /// after every attempt, including refusal and Undo. No rich failure falls back to plain text.
    #[must_use]
    #[wasm_bindgen(js_name = pasteDocumentClipboard)]
    pub fn paste_document_clipboard(
        &mut self,
        observation: &BreditorRichObservation,
        input: &str,
    ) -> BreditorRichCommandResult {
        self.whole_document_clipboard(observation, input, false)
    }

    /// String1 declares native whole-document replacement that neither requires nor creates a
    /// document selection, so original selection-family views and checkpoints represent it.
    #[allow(clippy::unused_self)]
    #[must_use]
    #[wasm_bindgen(js_name = documentReplaceVersion)]
    pub fn document_replace_version(&self) -> String {
        "1".into()
    }

    /// Replace the whole document with native text/flow/grid in one Undo group, whatever the
    /// current selection. Undo restores the previous content and selection; the result is a caret.
    /// The same request, budgets and permanently consumed namespace as `pasteDocumentClipboard`.
    #[must_use]
    #[wasm_bindgen(js_name = replaceDocumentClipboard)]
    pub fn replace_document_clipboard(
        &mut self,
        observation: &BreditorRichObservation,
        input: &str,
    ) -> BreditorRichCommandResult {
        self.whole_document_clipboard(observation, input, true)
    }

    fn whole_document_clipboard(
        &mut self,
        observation: &BreditorRichObservation,
        input: &str,
        replace: bool,
    ) -> BreditorRichCommandResult {
        let run = |owner: &mut Self| -> Result<RichLocalOutcome, BreditorError> {
            owner.inner.validate_observation(&observation.inner).map_err(|e| error::session(&e))?;
            if owner.inner.is_read_only() {
                return Err(error::session(&RichLocalSessionError::ReadOnly));
            }
            // An escaped clipboard is independently bounded by its native 1 MiB semantic codec.
            if input.len() > MAX_DOCUMENT_CLIPBOARD_REQUEST_BYTES {
                return Err(error::rejected("breditor_rich.document_clipboard_request_budget"));
            }
            let r: Record = serde_json::from_str(input)
                .map_err(|_| error::rejected("breditor_rich.document_clipboard_request_json"))?;
            let clipboard = RichClipboardJsonCodec::new(observation.context.clone())
                .decode(&r.clipboard_json)
                .map_err(|e| error::limit_or(&e, "breditor_rich.document_clipboard_admission"))?;
            let mut ids = RichClipboardNamespace::try_new(&r.prefix)
                .map_err(|_| error::rejected("breditor_rich.document_clipboard_namespace"))?;
            if replace {
                owner.inner.replace_document_clipboard(&observation.inner, &clipboard, &mut ids)
            } else {
                owner.inner.paste_document_clipboard(&observation.inner, &clipboard, &mut ids)
            }
            .map_err(|e| error::session(&e))
        };
        match run(self) {
            Ok(outcome) => BreditorRichCommandResult::success(outcome, self.observe()),
            Err(e) => BreditorRichCommandResult::failure(e),
        }
    }
}
