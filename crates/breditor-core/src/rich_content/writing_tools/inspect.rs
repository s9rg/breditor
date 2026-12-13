use super::{
    RICH_WRITING_MAX_TEXT_BYTES, RichHeadingOutlineEntry, RichWritingCounts, RichWritingError,
    RichWritingTools, counts::DomainCounts,
};
use crate::{
    document::{NodeRef, PropertyValue},
    rich_content::{BlockId, RichDocument, RichSearchError, ast_properties, search::domains},
};

/// Count accepted text and derive headings without publishing content/UI/history.
///
/// Uses native Find's bounded semantic-domain traversal: transparent lists/tasks/
/// quotes, caption/code bodies and visible merged-source partitions once each.
/// Metadata, alt text, generated numbering and structural separators are excluded.
/// Words/graphemes are segmented across format runs, but not across block edges.
///
/// # Errors
/// Rejects the complete read on text, domain or node limits or an admitted-tree
/// contradiction. Labels alone may truncate, explicitly and at grapheme edges.
pub fn inspect_rich_writing_tools(
    document: &RichDocument,
) -> Result<RichWritingTools, RichWritingError> {
    read(document, &mut |_, text| DomainCounts::measure(text))
}

/// Shared traversal; `measure` supplies the segmentation of one text domain.
pub(super) fn read(
    document: &RichDocument,
    measure: &mut dyn FnMut(&BlockId, &str) -> Result<DomainCounts, RichWritingError>,
) -> Result<RichWritingTools, RichWritingError> {
    let mut result = RichWritingTools { counts: RichWritingCounts::default(), outline: Vec::new() };
    let mut bytes = 0;
    for block in domains::domains(document).map_err(map_search_error)? {
        let text = domains::text(document, &block, RICH_WRITING_MAX_TEXT_BYTES - bytes)
            .map_err(map_search_error)?;
        bytes += text.len();
        let node = document
            .block_path(&block)
            .and_then(|p| document.document().node_at(p).ok())
            .and_then(NodeRef::as_element)
            .ok_or(RichWritingError::Invariant)?;
        let kind = node.kind().as_str();
        result.counts.add(&measure(&block, &text)?, kind == "breditor/paragraph")?;
        if kind == "breditor/heading" {
            let level = ast_properties::property(node, "level")
                .and_then(PropertyValue::as_integer)
                .and_then(|value| u8::try_from(value.get()).ok())
                .filter(|value| (1..=6).contains(value))
                .ok_or(RichWritingError::Invariant)?;
            result.outline.push(RichHeadingOutlineEntry::new(block, level, &text));
        }
    }
    Ok(result)
}

pub(super) const fn map_search_error(error: RichSearchError) -> RichWritingError {
    match error {
        RichSearchError::DocumentLimit => RichWritingError::DocumentLimit,
        _ => RichWritingError::Invariant,
    }
}
