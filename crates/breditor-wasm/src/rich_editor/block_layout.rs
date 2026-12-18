//! Explicit layout capability and immutable native state; no DOM-derived target/value model.
use super::{BreditorRichEditor, BreditorRichObservation, error};
use crate::BreditorStringResult;
use breditor_core::{codec::encode_rich_block_layout_state, rich_content::inspect_block_layout};
use wasm_bindgen::prelude::*;
#[wasm_bindgen]
impl BreditorRichEditor {
    /// String1 selects layout (rich V3 or V4); String0 means the old owner
    /// remains unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=blockLayoutVersion)]
    pub fn block_layout_version(&self) -> String {
        if self.inner.context().schema().supports_rich_block_layout() { "1" } else { "0" }.into()
    }
    /// String1 selects V4 ordered-list numbering; String0 means unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=listNumberingVersion)]
    pub fn list_numbering_version(&self) -> String {
        if self.inner.context().schema().supports_rich_list_numbering() { "1" } else { "0" }.into()
    }
    /// String1 selects the rich V6 list markers (`setBulletStyle`, `setListItemValue` and
    /// the `decimal-leading-zero` numbering style); String0 means unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=listMarkerVersion)]
    pub fn list_marker_version(&self) -> String {
        if self.inner.context().schema().supports_rich_list_markers() { "1" } else { "0" }.into()
    }
    /// String1 selects rich V6 inline editable exceptions (the `breditor/editable-range`
    /// format and restricted policies naming `ranges`); String0 means unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=editableRangeVersion)]
    pub fn editable_range_version(&self) -> String {
        if self.inner.context().schema().supports_rich_editable_ranges() { "1" } else { "0" }.into()
    }
    /// String1 selects rich V6 inline bookmarks (the `breditor/bookmark-anchor` format);
    /// String0 means unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=inlineBookmarkVersion)]
    pub fn inline_bookmark_version(&self) -> String {
        if self.inner.context().schema().supports_rich_inline_bookmarks() { "1" } else { "0" }
            .into()
    }
    /// String1 selects rich V6 image layout (`setImageLayout`); String0 means unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=imageLayoutVersion)]
    pub fn image_layout_version(&self) -> String {
        if self.inner.context().schema().supports_rich_image_layout() { "1" } else { "0" }.into()
    }
    /// String1 selects rich V6 running page content (`setPageRunningContent`); String0 means
    /// unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=pageRunningVersion)]
    pub fn page_running_version(&self) -> String {
        if self.inner.context().schema().supports_rich_page_running() { "1" } else { "0" }.into()
    }
    /// String1 selects rich V6 layout and nested tables (`setTableRole`, `tableRoleState`, a
    /// table inside a table cell); String0 means unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=layoutTablesVersion)]
    pub fn layout_tables_version(&self) -> String {
        if self.inner.context().schema().supports_rich_layout_tables() { "1" } else { "0" }.into()
    }
    /// String1 selects rich V6 table and cell presentation (`setTableCellPresentation`,
    /// `setTablePresentation`, `tablePresentationStateJson`); String0 means unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=tablePresentationVersion)]
    pub fn table_presentation_version(&self) -> String {
        if self.inner.context().schema().supports_rich_table_presentation() { "1" } else { "0" }
            .into()
    }
    /// String1 selects rich V6 skip-level list items (`indentListItems` with `skipItem`);
    /// String0 means unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=skipItemVersion)]
    pub fn skip_item_version(&self) -> String {
        if self.inner.context().schema().supports_rich_skip_items() { "1" } else { "0" }.into()
    }
    /// String1 selects the rich V6 document title (`setDocumentTitle`, `enterDocumentBody`,
    /// `pasteDocumentTitle` and `documentTitleJson`); String0 means unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=documentTitleVersion)]
    pub fn document_title_version(&self) -> String {
        if self.inner.context().schema().supports_rich_document_title() { "1" } else { "0" }.into()
    }
    /// The V6 document title as JSON: a string, or `null` when the document has none (always
    /// `null` before V6).
    #[must_use]
    #[wasm_bindgen(js_name=documentTitleJson)]
    pub fn document_title_json(&self) -> String {
        serde_json::to_string(&breditor_core::rich_content::RichDocumentTitle::read(
            self.inner.state().document(),
        ))
        .unwrap_or_else(|_| "null".into())
    }
    /// String1 selects the rich V6 mention kinds (`insertMention` with an open kind and a
    /// required `prefix`); String0 means unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=mentionKindVersion)]
    pub fn mention_kind_version(&self) -> String {
        if self.inner.context().schema().supports_rich_mention_kinds() { "1" } else { "0" }.into()
    }
    /// String1 selects the rich V6 contents block (`insertTableOfContents`,
    /// `deleteTableOfContents`); String0 means unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=tableOfContentsVersion)]
    pub fn table_of_contents_version(&self) -> String {
        if self.inner.context().schema().supports_rich_table_of_contents() { "1" } else { "0" }
            .into()
    }
    /// String1 selects the rich V6 HTML comments (`insertHtmlComment`, `setHtmlCommentText`,
    /// `deleteHtmlComment` and the `breditor/html-comment-anchor` format); String0 means unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=htmlCommentVersion)]
    pub fn html_comment_version(&self) -> String {
        if self.inner.context().schema().supports_rich_html_comments() { "1" } else { "0" }.into()
    }
    /// String1 selects rich V6 footnotes and endnotes (`insertNote`, `removeNote`,
    /// `convertNote`); String0 means unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=noteVersion)]
    pub fn note_version(&self) -> String {
        if self.inner.context().schema().supports_rich_notes() { "1" } else { "0" }.into()
    }
    /// String1 selects the opt-in local V6 heading cross-reference profile (`headings-v1`),
    /// String2 every target and display (`targets-v1`), String0 neither.
    #[must_use]
    #[wasm_bindgen(js_name=crossReferenceVersion)]
    pub fn cross_reference_version(&self) -> String {
        self.inner
            .context()
            .schema()
            .rich_cross_reference_grammar()
            .map_or(0, super::profile::cross_reference_version)
            .to_string()
    }
    /// String1 selects rich V6 merge fields and template slots (`insertMergeField`,
    /// `setMergeField`, `wrapTemplateSlot`, `setTemplateSlot`, `unwrapTemplateSlot`); String0
    /// means unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=templateVersion)]
    pub fn template_version(&self) -> String {
        if self.inner.context().schema().supports_rich_templates() { "1" } else { "0" }.into()
    }
    /// String1 selects rich V6 General HTML Support (`setHtmlAttributes`, `wrapHtmlBlock`,
    /// `unwrapHtmlBlock`, `setHtmlInline` and `setGeneralHtmlPolicy`); String0 means unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=generalHtmlVersion)]
    pub fn general_html_version(&self) -> String {
        if self.inner.context().schema().supports_rich_general_html() { "1" } else { "0" }.into()
    }
    /// String1 selects the rich V6 embeds (`insertEmbed`, `setEmbed`, `deleteEmbed`); String0
    /// means unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=embedVersion)]
    pub fn embed_version(&self) -> String {
        if self.inner.context().schema().supports_rich_embeds() { "1" } else { "0" }.into()
    }
    /// String1 enables native V6 whiteboard authoring; String0 means unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=whiteboardVersion)]
    pub fn whiteboard_version(&self) -> String {
        if self.inner.context().schema().supports_rich_whiteboards() { "1" } else { "0" }.into()
    }
    /// String1 selects the rich V6 custom blocks (`insertCustomBlock`, `setCustomBlock`,
    /// `deleteCustomBlock`, `setCustomBlockRegistry`; slice 15); String0 means unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=customBlockVersion)]
    pub fn custom_block_version(&self) -> String {
        if self.inner.context().schema().supports_rich_custom_blocks() { "1" } else { "0" }.into()
    }
    /// Install (`registryJson`) or clear (`null`) the host's custom block registry; returns the
    /// resolved manifest JSON (`[]` when cleared). A refused registry leaves the previous one.
    #[must_use]
    #[wasm_bindgen(js_name=setCustomBlockRegistry)]
    pub fn set_custom_block_registry(
        &mut self,
        registry_json: Option<String>,
    ) -> BreditorStringResult {
        if !self.inner.context().schema().supports_rich_custom_blocks() {
            return BreditorStringResult::from_error(error::rejected(
                "breditor_rich.custom_block_profile",
            ));
        }
        let Some(input) = registry_json else {
            self.inner.set_custom_block_registry(None);
            return BreditorStringResult::from_value("[]".to_owned());
        };
        match breditor_core::rich_content::RichCustomBlockRegistry::try_from_json(&input) {
            Ok(registry) => {
                let manifest = registry.manifest_json().to_string();
                self.inner.set_custom_block_registry(Some(registry));
                BreditorStringResult::from_value(manifest)
            }
            Err(_) => BreditorStringResult::from_error(error::rejected(
                "breditor_rich.custom_block_registry",
            )),
        }
    }
    /// The stored value `{kind, revision, attributes, fallback?}` of custom block `block`.
    #[must_use]
    #[wasm_bindgen(js_name=customBlockJson)]
    pub fn custom_block_json(&self, block: &str) -> BreditorStringResult {
        let value = breditor_core::rich_content::BlockId::try_new(block)
            .ok()
            .and_then(|block| self.inner.state().document().custom_block(&block).ok());
        match value {
            Some(value) => BreditorStringResult::from_value(value.to_json().to_string()),
            None => BreditorStringResult::from_error(error::rejected(
                "breditor_rich.custom_block_target",
            )),
        }
    }
    /// String1 selects rich V6 inline math authoring (`insertInlineMath`, slice 12c); String0
    /// means unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=inlineMathVersion)]
    pub fn inline_math_version(&self) -> String {
        if self.inner.context().schema().supports_rich_embeds() { "1" } else { "0" }.into()
    }
    /// String1 selects the rich V6 explicit per-run text direction (`setTextDirection`);
    /// String0 means unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=textDirectionVersion)]
    pub fn text_direction_version(&self) -> String {
        if self.inner.context().schema().supports_rich_text_direction() { "1" } else { "0" }.into()
    }
    /// String1 selects V4 text-run language metadata; String0 means unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=textLanguageVersion)]
    pub fn text_language_version(&self) -> String {
        if self.inner.context().schema().supports_rich_text_language() { "1" } else { "0" }.into()
    }
    /// String1 selects V4 image links (`setImageLink`); String0 means unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=imageLinkVersion)]
    pub fn image_link_version(&self) -> String {
        if self.inner.context().schema().supports_rich_image_links() { "1" } else { "0" }.into()
    }
    /// String1 selects V4 collapsible sections (`wrapDetails`, `unwrapDetails`,
    /// `setDetailsOpen`, `enterDetailsBody`); String0 means unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=detailsVersion)]
    pub fn details_version(&self) -> String {
        if self.inner.context().schema().supports_rich_details() { "1" } else { "0" }.into()
    }
}
#[wasm_bindgen]
impl BreditorRichObservation {
    /// Read independent fields from this frozen native selection, including inherited values.
    #[must_use]
    #[wasm_bindgen(js_name=blockLayoutStateJson)]
    pub fn block_layout_state_json(&self) -> BreditorStringResult {
        let state = self.inner.state();
        let read = inspect_block_layout(&self.context, state.document(), state.selection())
            .map_err(|_| error::rejected("breditor_rich.block_layout_state"))
            .and_then(|v| {
                encode_rich_block_layout_state(&self.context, &v)
                    .map_err(|_| error::rejected("breditor_rich.block_layout_state"))
            });
        match read {
            Ok(value) => BreditorStringResult::from_value(value),
            Err(error) => BreditorStringResult::from_error(error),
        }
    }
}
