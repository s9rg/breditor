//! Explicit shared rich-language capability reads; V4 names each frozen slice.
use super::RichReplicaProbe;
use wasm_bindgen::prelude::*;
fn v4(owner: &RichReplicaProbe) -> String {
    if matches!(owner.inner.rich_language_version(), 4..=6) { "1" } else { "0" }.into()
}
#[cfg_attr(feature = "research", wasm_bindgen)]
#[cfg_attr(not(feature="research"),wasm_bindgen(js_class=SharedEditorOwner))]
impl RichReplicaProbe {
    /// The selected rich language as a decimal string: "1" through "6".
    #[must_use]
    pub fn rich_language_version(&self) -> String {
        self.inner.rich_language_version().to_string()
    }
    /// The link URL policy as a decimal string: "2" (`safeLinkV2`, contact links) for an
    /// explicit shared V5 or V6 owner (model 15 or 16), "1" (`safeLinkV1`) otherwise.
    #[must_use]
    pub fn link_policy_version(&self) -> String {
        if matches!(self.inner.rich_language_version(), 5 | 6) { "2" } else { "1" }.into()
    }
    /// "1" only for an explicit shared V6 owner (model 16): merge fields and template slots
    /// (`insert_merge_field`, `set_merge_field`, `wrap_template_slot`, `set_template_slot`,
    /// `unwrap_template_slot` in the command batch).
    #[must_use]
    pub fn template_version(&self) -> String {
        if self.inner.rich_language_version() == 6 { "1" } else { "0" }.into()
    }
    /// "1" for a shared V6 owner with the `headings-v1` cross-reference grammar, "2" with
    /// `targets-v1` (slice 20: `insert_cross_reference`, `set_cross_reference`,
    /// `update_cross_references`), "0" otherwise.
    #[must_use]
    pub fn cross_reference_version(&self) -> String {
        self.inner.cross_reference_version().to_string()
    }
    /// "1" only for an explicit shared V4, V5 or V6 owner (model 14, 15 or 16).
    #[must_use]
    pub fn list_numbering_version(&self) -> String {
        v4(self)
    }
    /// "1" only for an explicit shared V4, V5 or V6 owner (model 14, 15 or 16).
    #[must_use]
    pub fn text_language_version(&self) -> String {
        v4(self)
    }
    /// "1" only for an explicit shared V4, V5 or V6 owner (model 14, 15 or 16).
    #[must_use]
    pub fn image_link_version(&self) -> String {
        v4(self)
    }
    /// "1" only for an explicit shared V4, V5 or V6 owner (model 14, 15 or 16).
    #[must_use]
    pub fn details_version(&self) -> String {
        v4(self)
    }
    /// "1" only for an explicit shared V4, V5 or V6 owner (model 14, 15 or 16).
    #[must_use]
    pub fn mention_version(&self) -> String {
        v4(self)
    }
    /// "1" only for an explicit shared V6 owner (model 16): open mention kinds with a stored
    /// prefix (`insert_mention` then requires `prefix`).
    #[must_use]
    pub fn mention_kind_version(&self) -> String {
        if self.inner.rich_language_version() == 6 { "1" } else { "0" }.into()
    }
    /// "1" only for an explicit shared V6 owner (model 16): explicit per-run text direction
    /// (`set_text_direction`).
    #[must_use]
    pub fn text_direction_version(&self) -> String {
        if self.inner.rich_language_version() == 6 { "1" } else { "0" }.into()
    }
    /// "1" only for an explicit shared V6 owner (model 16): inline editable exceptions
    /// (`breditor/editable-range`, restricted policies naming `ranges`).
    #[must_use]
    pub fn editable_range_version(&self) -> String {
        if self.inner.rich_language_version() == 6 { "1" } else { "0" }.into()
    }
    /// "1" only for an explicit shared V6 owner (model 16): inline bookmarks
    /// (`breditor/bookmark-anchor`).
    #[must_use]
    pub fn inline_bookmark_version(&self) -> String {
        if self.inner.rich_language_version() == 6 { "1" } else { "0" }.into()
    }
    /// "1" only for an explicit shared V6 owner (model 16): table and cell presentation
    /// (`set_table_cell_presentation`, `set_table_presentation`).
    #[must_use]
    pub fn table_presentation_version(&self) -> String {
        if self.inner.rich_language_version() == 6 { "1" } else { "0" }.into()
    }
    /// "1" only for an explicit shared V6 owner (model 16): running page content
    /// (`set_page_running_content`).
    #[must_use]
    pub fn page_running_version(&self) -> String {
        if self.inner.rich_language_version() == 6 { "1" } else { "0" }.into()
    }
    /// "1" only for an explicit shared V6 owner (model 16): image layout (`set_image_layout`).
    #[must_use]
    pub fn image_layout_version(&self) -> String {
        if self.inner.rich_language_version() == 6 { "1" } else { "0" }.into()
    }
    /// "1" only for an explicit shared V6 owner (model 16): layout and nested tables
    /// (`set_table_role`, `table_role_state`, a table inside a table cell).
    #[must_use]
    pub fn layout_tables_version(&self) -> String {
        if self.inner.rich_language_version() == 6 { "1" } else { "0" }.into()
    }
    /// "1" only for an explicit shared V6 owner (model 16): skip-level list items
    /// (`indent_list_items` with `skip_item`).
    #[must_use]
    pub fn skip_item_version(&self) -> String {
        if self.inner.rich_language_version() == 6 { "1" } else { "0" }.into()
    }
    /// "1" only for an explicit shared V6 owner (model 16): block and inline HTML comments
    /// (`insert_html_comment`, `set_html_comment_text`, `delete_html_comment` in the command batch,
    /// inline comments through `set_format`).
    #[must_use]
    pub fn html_comment_version(&self) -> String {
        if self.inner.rich_language_version() == 6 { "1" } else { "0" }.into()
    }
    /// "1" only for an explicit shared V6 owner (model 16): the root-level contents block
    /// (`insert_table_of_contents` / `delete_table_of_contents` in the command batch).
    #[must_use]
    pub fn table_of_contents_version(&self) -> String {
        if self.inner.rich_language_version() == 6 { "1" } else { "0" }.into()
    }
    /// "1" only for an explicit shared V6 owner (model 16): embeds (`insert_embed`,
    /// `set_embed` / `delete_embed` in the command batch).
    #[must_use]
    pub fn embed_version(&self) -> String {
        if self.inner.rich_language_version() == 6 { "1" } else { "0" }.into()
    }
    /// "1" for whiteboard commands on an explicit shared V6 owner.
    #[must_use]
    pub fn whiteboard_version(&self) -> String {
        if self.inner.rich_language_version() == 6 { "1" } else { "0" }.into()
    }
    /// "1" only for an explicit shared V6 owner (model 16): custom blocks
    /// (`insert_custom_block`, `set_custom_block` / `delete_custom_block` in the command batch,
    /// with `set_custom_block_registry`; slice 15).
    #[must_use]
    pub fn custom_block_version(&self) -> String {
        if self.inner.rich_language_version() == 6 { "1" } else { "0" }.into()
    }
    /// Install (`registryJson`) or clear (`null`) the host custom block registry; returns the
    /// resolved manifest JSON. Host policy only: never replicated or checkpointed.
    /// # Errors
    /// A non-V6 owner or an invalid registry record; the previous registry stays.
    #[expect(
        clippy::needless_pass_by_value,
        reason = "wasm-bindgen requires an owned optional string"
    )]
    pub fn set_custom_block_registry(
        &mut self,
        registry_json: Option<String>,
    ) -> Result<String, JsValue> {
        self.inner.set_custom_block_registry_json(registry_json.as_deref()).map_err(super::error)
    }
    /// "1" only for an explicit shared V6 owner (model 16): inline math authoring
    /// (`insert_inline_math`, slice 12c).
    #[must_use]
    pub fn inline_math_version(&self) -> String {
        if self.inner.rich_language_version() == 6 { "1" } else { "0" }.into()
    }
    /// "1" only for an explicit shared V6 owner (model 16): the optional leading document
    /// title (`set_document_title`, typing through `insert_text` / `delete_text`).
    #[must_use]
    pub fn document_title_version(&self) -> String {
        if self.inner.rich_language_version() == 6 { "1" } else { "0" }.into()
    }
    /// "1" only for an explicit shared V6 owner (model 16): General HTML Support
    /// (`set_html_attributes`, `wrap_html_block`, `unwrap_html_block` in the command batch,
    /// inline element stacks through `set_format`).
    #[must_use]
    pub fn general_html_version(&self) -> String {
        if self.inner.rich_language_version() == 6 { "1" } else { "0" }.into()
    }
    /// "1" only for an explicit shared V6 owner (model 16): rich footnotes and endnotes
    /// (`insert_note`, `remove_note`, `convert_note` in the command batch).
    #[must_use]
    pub fn note_version(&self) -> String {
        if self.inner.rich_language_version() == 6 { "1" } else { "0" }.into()
    }
    /// "1" only for an explicit shared V4, V5 or V6 owner (model 14, 15 or 16).
    #[must_use]
    pub fn table_caption_version(&self) -> String {
        v4(self)
    }
    /// "1" only for an explicit shared V4, V5 or V6 owner (model 14, 15 or 16).
    #[must_use]
    pub fn page_break_version(&self) -> String {
        v4(self)
    }
    /// "1" only for an explicit shared V4, V5 or V6 owner (model 14, 15 or 16).
    #[must_use]
    pub fn bookmark_version(&self) -> String {
        v4(self)
    }
}
