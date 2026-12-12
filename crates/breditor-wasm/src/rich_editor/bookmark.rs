//! V4 bookmarks and internal links: capability, exact inventory read and
//! the `setBookmark` / `renameBookmark` commands (see `command::bookmark`).
use super::{BreditorRichEditor, BreditorRichObservation, error};
use crate::BreditorStringResult;
use breditor_core::rich_content::RichBookmarkIndex;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl BreditorRichEditor {
    /// String1 selects V4 bookmarks and internal `#name` links (`setBookmark`,
    /// `renameBookmark`, `bookmarkIndexJson`); String0 means unsupported.
    #[must_use]
    #[wasm_bindgen(js_name=bookmarkVersion)]
    pub fn bookmark_version(&self) -> String {
        if self.inner.context().schema().supports_rich_bookmarks() { "1" } else { "0" }.into()
    }
}

#[wasm_bindgen]
impl BreditorRichObservation {
    /// Read `{"bookmarks":[{"name","block"}],"links":[{"block","target"}],
    /// "brokenLinks":[{"block","target"}]}` in document order from this frozen snapshot.
    /// A broken link targets a name no block carries.
    #[must_use]
    #[wasm_bindgen(js_name=bookmarkIndexJson)]
    pub fn bookmark_index_json(&self) -> BreditorStringResult {
        let state = self.inner.state();
        match RichBookmarkIndex::read(&self.context, state.document()) {
            Ok(index) => {
                let link = |link: &breditor_core::rich_content::RichInternalLink| {
                    serde_json::json!({
                        "block": link.block().as_str(),
                        "target": link.target().as_str(),
                    })
                };
                let mut value = serde_json::json!({
                    "bookmarks": index.bookmarks().iter().map(|entry| serde_json::json!({
                        "name": entry.name().as_str(),
                        "block": entry.block().as_str(),
                    })).collect::<Vec<_>>(),
                    "links": index.links().iter().map(link).collect::<Vec<_>>(),
                    "brokenLinks": index.broken_links().into_iter().map(link).collect::<Vec<_>>(),
                });
                // Rich V6 inline anchors (first stretch of each name), only when present, so
                // V4/V5 indexes stay byte-exact.
                let inline = index
                    .bookmarks()
                    .iter()
                    .filter(|entry| entry.is_inline())
                    .map(|entry| entry.name().as_str())
                    .collect::<Vec<_>>();
                if !inline.is_empty() {
                    value["inline"] = serde_json::json!(inline);
                }
                BreditorStringResult::from_value(value.to_string())
            }
            Err(_) => BreditorStringResult::from_error(error::rejected("breditor_rich.bookmark")),
        }
    }
}

#[wasm_bindgen]
impl BreditorRichObservation {
    /// Rich V6 slice 4: `{"cell":{verticalAlign,fill,padding}|null,"table":{captionSide,
    /// border,background,width}|null}` under this snapshot's selection. Each value is a token,
    /// `null` (none stored) or `"mixed"`; a `null` group means nothing of that kind is covered.
    #[must_use]
    #[wasm_bindgen(js_name=tablePresentationStateJson)]
    pub fn table_presentation_state_json(&self) -> String {
        use breditor_core::rich_content::{RichPresentationValue, table_presentation_state};
        let state = self.inner.state();
        let group = |fields: Option<
            Vec<(breditor_core::rich_content::RichPresentationField, RichPresentationValue)>,
        >| {
            fields.map(|fields| {
                fields
                    .into_iter()
                    .map(|(field, value)| {
                        let value = match value {
                            RichPresentationValue::Uniform(token) => serde_json::json!(token),
                            RichPresentationValue::Mixed => serde_json::json!("mixed"),
                        };
                        (field.key().to_owned(), value)
                    })
                    .collect::<serde_json::Map<_, _>>()
            })
        };
        let presentation = match state.selection() {
            Some(selection) => table_presentation_state(state.document(), selection),
            None => return serde_json::json!({"cell": null, "table": null}).to_string(),
        };
        serde_json::json!({"cell": group(presentation.cell), "table": group(presentation.table)})
            .to_string()
    }
}

#[wasm_bindgen]
impl BreditorRichObservation {
    /// Rich V6 slice 5: `"data"` or `"layout"` for the table under this snapshot's selection
    /// (the table presentation coverage), or an empty string when no table is covered.
    #[must_use]
    #[wasm_bindgen(js_name=tableRoleState)]
    pub fn table_role_state(&self) -> String {
        let state = self.inner.state();
        state
            .selection()
            .and_then(|selection| {
                breditor_core::rich_content::table_role_state(state.document(), selection)
            })
            .map_or("", breditor_core::rich_content::RichTableRole::token)
            .into()
    }
}
