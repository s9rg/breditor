//! Explicit V6 rich-profile bootstrap and fresh local-owner factories.

use super::{BreditorRichEditor, BreditorRichEditorResult, BreditorRichProfileResult, error};
use crate::{BreditorStringResult, profile::decode_rich_schema};
use breditor_core::{
    codec::{DocumentJsonCodecV2, RichSessionJsonCodec},
    rich_content::{RichDocument, RichLocalSession},
    schema::{CompiledSchema, DocumentLimits},
    session::HistoryCapacity,
    state::EditorContext,
};
use std::sync::Arc;
use wasm_bindgen::prelude::wasm_bindgen;

/// Immutable separately compiled rich grammar; bootstrap V6 never widens V1–V5 factories.
#[wasm_bindgen]
pub struct BreditorRichProfile {
    schema: Arc<CompiledSchema>,
}

#[wasm_bindgen]
impl BreditorRichProfile {
    /// Compile explicit bootstrap V11 into rich V6 (V5 plus the V1 parity grammar slices,
    /// `docs/RICH_LANGUAGE_V6.md`) without inline additions. V1–V5 factories keep their grammar.
    #[must_use]
    #[wasm_bindgen(js_name=fromBootstrapJsonV6)]
    pub fn from_bootstrap_json_v6(input: &str) -> BreditorRichProfileResult {
        Self::language_v6(input, false)
    }
    /// Compile explicit bootstrap V11 V6 with the bounded standard inline V1 preset.
    #[must_use]
    #[wasm_bindgen(js_name=fromStandardBootstrapJsonV6)]
    pub fn from_standard_bootstrap_json_v6(input: &str) -> BreditorRichProfileResult {
        Self::language_v6(input, true)
    }
    /// Compile explicit bootstrap V10 into rich V5 (V4 plus the `safeLinkV2` link policy)
    /// without inline additions. V1–V4 factories keep their exact grammar.
    #[must_use]
    #[wasm_bindgen(js_name=fromBootstrapJsonV5)]
    pub fn from_bootstrap_json_v5(input: &str) -> BreditorRichProfileResult {
        Self::language_v5(input, false)
    }
    /// Compile explicit bootstrap V10 V5 with the bounded standard inline V1 preset.
    #[must_use]
    #[wasm_bindgen(js_name=fromStandardBootstrapJsonV5)]
    pub fn from_standard_bootstrap_json_v5(input: &str) -> BreditorRichProfileResult {
        Self::language_v5(input, true)
    }
    /// Compile explicit bootstrap V9 into the frozen rich V4 without inline
    /// additions. V4 extends V3; its grammar and fingerprint are frozen (changes need a V5).
    #[must_use]
    #[wasm_bindgen(js_name=fromBootstrapJsonV4)]
    pub fn from_bootstrap_json_v4(input: &str) -> BreditorRichProfileResult {
        Self::candidate_v4(input, false)
    }
    /// Compile explicit bootstrap V9 V4 with the bounded standard inline V1 preset.
    #[must_use]
    #[wasm_bindgen(js_name=fromStandardBootstrapJsonV4)]
    pub fn from_standard_bootstrap_json_v4(input: &str) -> BreditorRichProfileResult {
        Self::candidate_v4(input, true)
    }
    /// Compile explicit bootstrap V8 into bounded layout V3 without inline additions.
    #[must_use]
    #[wasm_bindgen(js_name=fromLayoutBootstrapJsonV3)]
    pub fn from_layout_bootstrap_json_v3(input: &str) -> BreditorRichProfileResult {
        Self::layout(input, false)
    }
    /// Compile explicit V8 layout with the original bounded standard inline V1 preset.
    #[must_use]
    #[wasm_bindgen(js_name=fromStandardLayoutBootstrapJsonV3)]
    pub fn from_standard_layout_bootstrap_json_v3(input: &str) -> BreditorRichProfileResult {
        Self::layout(input, true)
    }
    /// Compile explicit bootstrap V7 into rich-language V2, without standard inline additions.
    /// V6 and all existing factories keep their original grammar and fingerprints.
    #[must_use]
    #[wasm_bindgen(js_name=fromStructuralBootstrapJsonV2)]
    pub fn from_structural_bootstrap_json_v2(input: &str) -> BreditorRichProfileResult {
        Self::structural(input, false)
    }
    /// Compile bootstrap V7 into structural V2 with the bounded standard inline V1 preset.
    #[must_use]
    #[wasm_bindgen(js_name=fromStandardStructuralBootstrapJsonV2)]
    pub fn from_standard_structural_bootstrap_json_v2(input: &str) -> BreditorRichProfileResult {
        Self::structural(input, true)
    }
}
impl BreditorRichProfile {
    pub(super) fn context(&self) -> EditorContext {
        EditorContext::new(self.schema.as_ref().clone(), DocumentLimits::default())
    }
}
#[wasm_bindgen]
impl BreditorRichProfile {
    /// Explicitly compose standard inline V1 with bounded V6 application declarations.
    /// Existing fromBootstrapJson and all stored document/history meanings are unchanged.
    #[must_use]
    #[wasm_bindgen(js_name=fromStandardBootstrapJsonV1)]
    pub fn from_standard_bootstrap_json_v1(input: &str) -> BreditorRichProfileResult {
        match crate::profile::decode_standard_rich_schema_v1(input) {
            Ok(schema) => BreditorRichProfileResult::success(Self { schema: Arc::new(schema) }),
            Err(error) => BreditorRichProfileResult::failure(error),
        }
    }
    /// Strictly compile typed schema/extensions with profile-bootstrap version 6.
    #[must_use]
    #[wasm_bindgen(js_name=fromBootstrapJson)]
    pub fn from_bootstrap_json(input: &str) -> BreditorRichProfileResult {
        match decode_rich_schema(input) {
            Ok(schema) => BreditorRichProfileResult::success(Self { schema: Arc::new(schema) }),
            Err(error) => BreditorRichProfileResult::failure(error),
        }
    }
    /// Read exact durable grammar binding without constructing an editor.
    #[must_use]
    #[wasm_bindgen(js_name=descriptorJson)]
    pub fn descriptor_json(&self) -> BreditorStringResult {
        let mut value = serde_json::json!({"kind":"rich","abiVersion":super::BREDITOR_RICH_ABI_VERSION,
            "schema":{"name":self.schema.id().name().as_str(),"version":self.schema.id().version().get()},"schemaFingerprint":self.schema.fingerprint().to_string()});
        if matches!(self.schema.rich_content_revision(), Some(2..=6)) {
            value["richLanguageVersion"] = serde_json::json!(self.schema.rich_content_revision());
            value["taskStructureVersion"] = serde_json::json!(1);
        }
        if self.schema.supports_rich_block_layout() {
            value["blockLayoutVersion"] = serde_json::json!(1);
        }
        if self.schema.supports_rich_list_numbering() {
            value["listNumberingVersion"] = serde_json::json!(1);
        }
        // Rich V6 only; V1–V5 descriptors stay byte-exact.
        if self.schema.supports_rich_list_markers() {
            value["listMarkerVersion"] = serde_json::json!(1);
        }
        // Rich V6 slice 9: inline editable exceptions (`breditor/editable-range`).
        if self.schema.supports_rich_editable_ranges() {
            value["editableRangeVersion"] = serde_json::json!(1);
        }
        // Rich V6 slice 8: inline bookmarks (`breditor/bookmark-anchor`).
        if self.schema.supports_rich_inline_bookmarks() {
            value["inlineBookmarkVersion"] = serde_json::json!(1);
        }
        // Rich V6 slice 4: table and cell presentation.
        if self.schema.supports_rich_table_presentation() {
            value["tablePresentationVersion"] = serde_json::json!(1);
        }
        // Rich V6 slice 6: image layout.
        if self.schema.supports_rich_image_layout() {
            value["imageLayoutVersion"] = serde_json::json!(1);
        }
        // Rich V6 slice 10: running page content.
        if self.schema.supports_rich_page_running() {
            value["pageRunningVersion"] = serde_json::json!(1);
        }
        // Rich V6 slice 5: layout and nested tables.
        if self.schema.supports_rich_layout_tables() {
            value["layoutTablesVersion"] = serde_json::json!(1);
        }
        // Rich V6 slice 3: skip-level list items.
        if self.schema.supports_rich_skip_items() {
            value["skipItemVersion"] = serde_json::json!(1);
        }
        // Rich V6 slice 13: the optional leading document title.
        if self.schema.supports_rich_document_title() {
            value["documentTitleVersion"] = serde_json::json!(1);
        }
        // Rich V6 slice 14: open mention kinds with a stored prefix.
        if self.schema.supports_rich_mention_kinds() {
            value["mentionKindVersion"] = serde_json::json!(1);
        }
        if self.schema.supports_rich_text_language() {
            value["textLanguageVersion"] = serde_json::json!(1);
        }
        // Rich V6 slice 11: the root-level contents block.
        if self.schema.supports_rich_table_of_contents() {
            value["tableOfContentsVersion"] = serde_json::json!(1);
        }
        // Rich V6 slice 16: block and inline HTML comments.
        if self.schema.supports_rich_html_comments() {
            value["htmlCommentVersion"] = serde_json::json!(1);
        }
        // Rich V6 slice 18: rich footnotes and endnotes.
        if self.schema.supports_rich_notes() {
            value["noteVersion"] = serde_json::json!(1);
        }
        // Rich V6 slice 20: 1 is `headings-v1`, 2 adds every target and display (`targets-v1`).
        if let Some(grammar) = self.schema.rich_cross_reference_grammar() {
            value["crossReferenceVersion"] = serde_json::json!(cross_reference_version(grammar));
        }
        // Rich V6 slice 19: merge fields and template slots.
        if self.schema.supports_rich_templates() {
            value["templateVersion"] = serde_json::json!(1);
        }
        // Rich V6 slice 17: General HTML Support.
        if self.schema.supports_rich_general_html() {
            value["generalHtmlVersion"] = serde_json::json!(1);
        }
        // Rich V6 slice 21: whiteboards.
        if self.schema.supports_rich_whiteboards() {
            value["whiteboardVersion"] = serde_json::json!(1);
        }
        // Rich V6 slice 12: embeds.
        if self.schema.supports_rich_embeds() {
            value["embedVersion"] = serde_json::json!(1);
        }
        // Rich V6 slice 15: custom blocks.
        if self.schema.supports_rich_custom_blocks() {
            value["customBlockVersion"] = serde_json::json!(1);
        }
        // Rich V6 slice 7: explicit per-run text direction.
        if self.schema.supports_rich_text_direction() {
            value["textDirectionVersion"] = serde_json::json!(1);
        }
        if self.schema.supports_rich_image_links() {
            value["imageLinkVersion"] = serde_json::json!(1);
        }
        if self.schema.supports_rich_details() {
            value["detailsVersion"] = serde_json::json!(1);
        }
        if self.schema.supports_rich_mentions() {
            value["mentionVersion"] = serde_json::json!(1);
        }
        if self.schema.supports_rich_table_captions() {
            value["tableCaptionVersion"] = serde_json::json!(1);
        }
        if self.schema.supports_rich_page_breaks() {
            value["pageBreakVersion"] = serde_json::json!(1);
        }
        if self.schema.supports_rich_bookmarks() {
            value["bookmarkVersion"] = serde_json::json!(1);
        }
        // Rich V5 only; V1–V4 descriptors stay byte-exact (an absent field means safeLinkV1).
        if self.schema.rich_link_policy_version() == Some(2) {
            value["linkPolicyVersion"] = serde_json::json!(2);
        }
        BreditorStringResult::from_value(value.to_string())
    }
    /// Read complete typed inline declarations without exposing the schema proof.
    #[must_use]
    #[wasm_bindgen(js_name=inlineCatalogJson)]
    pub fn inline_catalog_json(&self) -> BreditorStringResult {
        BreditorStringResult::from_value(breditor_core::codec::encode_inline_format_catalog(
            &self.schema,
        ))
    }
    /// Create one local rich owner from Document V2 and a canonical decimal capacity.
    #[must_use]
    #[wasm_bindgen(js_name=createEditor)]
    pub fn create_editor(
        &self,
        document_json: &str,
        history_capacity: &str,
    ) -> BreditorRichEditorResult {
        let context = self.context();
        let result = (|| {
            let capacity = capacity(history_capacity)?;
            let codec = DocumentJsonCodecV2::new(context.schema().clone())
                .with_limits(context.limits().clone());
            let document = codec
                .decode(document_json)
                .map_err(|e| error::limit_or(&e, "breditor_rich.document_rejected"))?;
            let document = RichDocument::try_admit(context.schema(), document, context.limits())
                .map_err(|e| error::limit_or(&e, "breditor_rich.document_rejected"))?;
            let owner = RichLocalSession::try_new(context, document, None, capacity)
                .map_err(|error| error::session(&error))?;
            Ok(BreditorRichEditor::new(owner))
        })();
        match result {
            Ok(editor) => BreditorRichEditorResult::success(editor),
            Err(error) => BreditorRichEditorResult::failure(error),
        }
    }
    /// Replay-admit retained local history and return a new exclusive owner with fresh tokens.
    #[must_use]
    #[wasm_bindgen(js_name=restoreEditor)]
    pub fn restore_editor(&self, checkpoint_json: &str) -> BreditorRichEditorResult {
        match RichSessionJsonCodec::new(self.context()).decode(checkpoint_json) {
            Ok(owner) => BreditorRichEditorResult::success(BreditorRichEditor::new(owner)),
            Err(e) => BreditorRichEditorResult::failure(error::limit_or(
                &e,
                "breditor_rich.checkpoint_rejected",
            )),
        }
    }
}
impl BreditorRichProfile {
    fn language_v6(input: &str, standard: bool) -> BreditorRichProfileResult {
        match crate::profile::decode_rich_schema_v6(input, standard) {
            Ok(schema) => BreditorRichProfileResult::success(Self { schema: Arc::new(schema) }),
            Err(error) => BreditorRichProfileResult::failure(error),
        }
    }
    fn language_v5(input: &str, standard: bool) -> BreditorRichProfileResult {
        match crate::profile::decode_rich_schema_v5(input, standard) {
            Ok(schema) => BreditorRichProfileResult::success(Self { schema: Arc::new(schema) }),
            Err(error) => BreditorRichProfileResult::failure(error),
        }
    }
    fn candidate_v4(input: &str, standard: bool) -> BreditorRichProfileResult {
        match crate::profile::decode_rich_schema_v4(input, standard) {
            Ok(schema) => BreditorRichProfileResult::success(Self { schema: Arc::new(schema) }),
            Err(error) => BreditorRichProfileResult::failure(error),
        }
    }
    fn layout(input: &str, standard: bool) -> BreditorRichProfileResult {
        match crate::profile::decode_layout_rich_schema_v3(input, standard) {
            Ok(schema) => BreditorRichProfileResult::success(Self { schema: Arc::new(schema) }),
            Err(error) => BreditorRichProfileResult::failure(error),
        }
    }
    fn structural(input: &str, standard: bool) -> BreditorRichProfileResult {
        match crate::profile::decode_structural_rich_schema_v2(input, standard) {
            Ok(schema) => BreditorRichProfileResult::success(Self { schema: Arc::new(schema) }),
            Err(error) => BreditorRichProfileResult::failure(error),
        }
    }
}
fn capacity(input: &str) -> Result<HistoryCapacity, crate::BreditorError> {
    if input.is_empty()
        || !input.bytes().all(|byte| byte.is_ascii_digit())
        || (input.len() > 1 && input.starts_with('0'))
    {
        return Err(error::rejected("breditor_rich.capacity_rejected"));
    }
    HistoryCapacity::try_new(
        input.parse::<u32>().map_err(|_| error::rejected("breditor_rich.capacity_rejected"))?,
    )
    .map_err(|_| error::rejected("breditor_rich.capacity_rejected"))
}

/// The descriptor version of one cross-reference grammar.
#[cfg(feature = "experimental-rich-content")]
pub(crate) const fn cross_reference_version(
    grammar: breditor_core::rich_content::RichCrossReferenceGrammar,
) -> u8 {
    match grammar {
        breditor_core::rich_content::RichCrossReferenceGrammar::Headings => 1,
        breditor_core::rich_content::RichCrossReferenceGrammar::Targets => 2,
    }
}
