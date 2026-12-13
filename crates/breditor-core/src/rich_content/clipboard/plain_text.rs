//! Human-readable plain fallback; structured clipboard is the lossless rich channel.

use super::{RichClipboardError, RichClipboardFragment};
use crate::{document::NodeRef, rich_content::ast_properties};

impl RichClipboardFragment {
    /// Export text in reading order, with quoted TSV for tables and no list markers.
    ///
    /// Images contribute nondecorative alt text and caption, never a URL or asset credential.
    /// This fallback cannot restore formatting, images or table geometry by itself.
    ///
    /// # Errors
    /// Returns an error only if an admitted private tree contradicts its proof.
    ///
    /// V6 slice 18: carried notes (the trailing notes container) are a structured-channel
    /// payload only; the plain fallback is the copied content alone.
    pub fn plain_text(&self) -> Result<String, RichClipboardError> {
        let root =
            self.document.document().root().as_element().ok_or(RichClipboardError::Invariant)?;
        let values = root
            .children()
            .iter()
            .filter(|node| !super::notes::is_container(node))
            .map(text)
            .collect::<Result<Vec<_>, _>>()?;
        Ok(values.join("\n"))
    }
}
fn text(node: &NodeRef) -> Result<String, RichClipboardError> {
    if let Some(node) = node.as_text() {
        return Ok(node.text().to_owned());
    }
    let node = node.as_element().ok_or(RichClipboardError::Invariant)?;
    let values = node.children().iter().map(text).collect::<Result<Vec<_>, _>>()?;
    match node.kind().as_str() {
        "breditor/paragraph"
        | "breditor/heading"
        | "breditor/code-block"
        | "breditor/details-summary"
        | "breditor/document-title" => Ok(values.concat()),
        "breditor/table-row" => {
            Ok(values.iter().map(|value| tsv_field(value)).collect::<Vec<_>>().join("\t"))
        }
        "breditor/image" => {
            let alt = ast_properties::string(node, "alt-text")
                .map_err(|_| RichClipboardError::Invariant)?;
            let mut values = values;
            if !alt.is_empty() {
                values.insert(0, alt.to_owned());
            }
            Ok(values.join("\n"))
        }
        // V6 slice 15: a custom block reads as its fallback text (empty without one).
        "breditor/custom-block" => Ok(ast_properties::property(node, "custom-fallback")
            .and_then(crate::document::PropertyValue::as_string)
            .unwrap_or_default()
            .to_owned()),
        // V6 slice 21: a board reads as its title, then its objects in reading order.
        "breditor/whiteboard" => {
            use super::super::whiteboard;
            let board = whiteboard::read(&whiteboard::StoredElement::from_node(node))
                .map_err(|_| RichClipboardError::Invariant)?;
            let mut lines = vec![board.title.clone()];
            lines.extend(whiteboard::reading_descriptions(&board));
            Ok(lines.join("\n"))
        }
        _ => Ok(values.join("\n")),
    }
}
fn tsv_field(value: &str) -> String {
    if value.contains(['\t', '\n', '\r', '"']) {
        format!("\"{}\"", value.replace('"', "\"\""))
    } else {
        value.to_owned()
    }
}
