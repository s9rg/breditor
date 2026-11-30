//! Non-editable inline content policy for search and replacement (`docs/RICH_SEARCH.md`).
//!
//! - Mentions are atomic entities: search never reports a match that touches one
//!   (`mention::intersects`), so they can never be replaced in part or whole.
//! - Footnote anchors (`breditor-footnote/footnote` runs) are visible text and are
//!   searched, but replacement never changes them: Replace One refuses such a match
//!   with [`RichSearchError::Protected`] and Replace All skips it, because replacing
//!   or splitting an anchor would delete or duplicate its note.
//! - Replacement text never inherits a mention or footnote format, so an insertion
//!   beside an entity cannot extend it.
use super::RichSearchError;
use crate::{
    document::{FormatSet, NodeRef},
    rich_content::{BlockId, RICH_FOOTNOTE_FORMAT_V1, RICH_MENTION_FORMAT, RichDocument},
};

/// Byte ranges of contiguous footnote-anchor runs in one domain's concatenated text.
pub(super) fn footnote_anchors(
    document: &RichDocument,
    block: &BlockId,
) -> Result<Vec<(usize, usize)>, RichSearchError> {
    let node = document
        .block_path(block)
        .and_then(|path| document.document().node_at(path).ok())
        .and_then(NodeRef::as_element)
        .ok_or(RichSearchError::Invariant)?;
    let mut result: Vec<(usize, usize)> = Vec::new();
    let mut offset = 0usize;
    for child in node.children() {
        let run = child.as_text().ok_or(RichSearchError::Invariant)?;
        let end = offset + run.text().len();
        if run.formats().iter().any(|format| format.kind().as_str() == RICH_FOOTNOTE_FORMAT_V1) {
            match result.last_mut() {
                Some(last) if last.1 == offset => last.1 = end,
                _ => result.push((offset, end)),
            }
        }
        offset = end;
    }
    Ok(result)
}

/// Whether a match touches a protected range. A zero-width match is protected only
/// strictly inside a range; at its edge it changes nothing of the anchor.
pub(super) fn touches(ranges: &[(usize, usize)], start: usize, end: usize) -> bool {
    ranges.iter().any(|&(from, to)| {
        if start == end { from < start && start < to } else { start < to && end > from }
    })
}

/// Inherited replacement formats without entity formats.
pub(super) fn inheritable(formats: FormatSet) -> Result<FormatSet, RichSearchError> {
    if !formats.iter().any(|format| is_entity(format.kind().as_str())) {
        return Ok(formats);
    }
    FormatSet::try_from_formats(
        formats.iter().filter(|format| !is_entity(format.kind().as_str())).cloned().collect(),
    )
    .map_err(|_| RichSearchError::Invariant)
}

fn is_entity(kind: &str) -> bool {
    kind == RICH_MENTION_FORMAT || kind == RICH_FOOTNOTE_FORMAT_V1
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn zero_width_hits_touch_only_strict_interiors() {
        let ranges = [(2, 5)];
        assert!(!touches(&ranges, 2, 2));
        assert!(touches(&ranges, 3, 3));
        assert!(!touches(&ranges, 5, 5));
        assert!(touches(&ranges, 0, 3));
        assert!(touches(&ranges, 4, 9));
        assert!(!touches(&ranges, 0, 2));
        assert!(!touches(&ranges, 5, 7));
    }
}
