//! Non-editable inline content policy for search and replacement (`docs/RICH_SEARCH.md`).
//!
//! - Mentions are atomic entities: search never reports a match that touches one
//!   (`mention::intersects`), so they can never be replaced in part or whole.
//! - Footnote anchors (`breditor-footnote/footnote` runs) are visible text and are
//!   searched, but replacement never changes them: Replace One refuses such a match
//!   with [`RichSearchError::Protected`] and Replace All refuses the whole request, because replacing
//!   or splitting an anchor would delete or duplicate its note.
//! - A hit whose replacement would inherit a mention or footnote format (a zero-width
//!   hit at an entity's start, or at the end of text after one) is protected the same
//!   way, so an insertion can never extend an entity. Formats are never stripped:
//!   recorded semantic replacements (shared replay, Change Case) keep every format.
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
        if run.formats().iter().any(|format| {
            matches!(
                format.kind().as_str(),
                RICH_FOOTNOTE_FORMAT_V1
                    | crate::rich_content::RICH_HTML_COMMENT_ANCHOR_FORMAT
                    | crate::rich_content::RICH_NOTE_REFERENCE_FORMAT
            )
        }) {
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

/// Whether replacement text would inherit an entity format (a zero-width hit at the
/// start of a mention or anchor, or at the end of text after one). Such a hit is
/// protected rather than given stripped formats, so new plans, recorded replay and
/// case change all derive formats by the same unmodified rule.
pub(super) fn inherits_entity(formats: &FormatSet) -> bool {
    formats.iter().any(|format| is_entity(format.kind().as_str()))
}

fn is_entity(kind: &str) -> bool {
    kind == RICH_MENTION_FORMAT
        || kind == RICH_FOOTNOTE_FORMAT_V1
        || kind == crate::rich_content::RICH_HTML_COMMENT_ANCHOR_FORMAT
        || kind == crate::rich_content::RICH_NOTE_REFERENCE_FORMAT
        || kind == crate::rich_content::RICH_INLINE_MATH_FORMAT
        || kind == crate::rich_content::RICH_MERGE_FIELD_FORMAT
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
