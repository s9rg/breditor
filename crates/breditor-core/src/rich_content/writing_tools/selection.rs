//! The selected portions of the same text domains used by the document count.
use super::{
    RICH_WRITING_MAX_TEXT_BYTES, RichWritingCounts, RichWritingError, counts::DomainCounts,
};
use crate::{
    document::NodeRef,
    rich_content::{
        RichDocument, RichSelection, RichSelectionCoverage, RichSelectionKind, search::domains,
    },
};
use std::collections::BTreeMap;

/// Count only covered visible body text, using the same segmentation as the document count.
///
/// An empty selection has no count. Styled runs join inside a selected text
/// block, while block and cell boundaries contribute no synthetic characters.
/// # Errors
/// Rejects foreign or stale selections, admitted-tree contradictions and read limits.
pub fn inspect_rich_writing_selection(
    document: &RichDocument,
    selection: &RichSelection,
) -> Result<Option<RichWritingCounts>, RichWritingError> {
    match selection.kind() {
        RichSelectionKind::Gap(_) => {
            selection.resolve(document).map_err(|_| RichWritingError::Invariant)?;
            return Ok(None);
        }
        RichSelectionKind::TextRange { anchor, focus }
            if anchor.block() == focus.block() && anchor.offset() == focus.offset() =>
        {
            selection.resolve(document).map_err(|_| RichWritingError::Invariant)?;
            return Ok(None);
        }
        _ => {}
    }

    let coverage = RichSelectionCoverage::capture(document, selection)
        .map_err(|_| RichWritingError::Invariant)?;
    let spans: BTreeMap<_, _> = coverage
        .text()
        .iter()
        .filter(|span| span.start() != span.end())
        .map(|span| (span.block(), span))
        .collect();
    if spans.is_empty() {
        return Ok(None);
    }

    let mut counts = RichWritingCounts::default();
    let mut remaining = RICH_WRITING_MAX_TEXT_BYTES;
    for block in domains::domains(document).map_err(super::inspect::map_search_error)? {
        let Some(span) = spans.get(&block) else { continue };
        let node = document
            .block_path(&block)
            .and_then(|path| document.document().node_at(path).ok())
            .and_then(NodeRef::as_element)
            .ok_or(RichWritingError::Invariant)?;
        let mut offset = 0_u64;
        let mut selected = String::new();
        for child in node.children() {
            let run = child.as_text().ok_or(RichWritingError::Invariant)?;
            let next = offset
                .checked_add(u64::from(run.utf16_len()))
                .ok_or(RichWritingError::Invariant)?;
            let start = span.start().get().max(offset);
            let end = span.end().get().min(next);
            if start < end {
                let left = run
                    .byte_offset_at_utf16(
                        u32::try_from(start - offset).map_err(|_| RichWritingError::Invariant)?,
                    )
                    .map_err(|_| RichWritingError::Invariant)?;
                let right = run
                    .byte_offset_at_utf16(
                        u32::try_from(end - offset).map_err(|_| RichWritingError::Invariant)?,
                    )
                    .map_err(|_| RichWritingError::Invariant)?;
                remaining =
                    remaining.checked_sub(right - left).ok_or(RichWritingError::DocumentLimit)?;
                selected.push_str(&run.text()[left..right]);
            }
            offset = next;
            if offset >= span.end().get() {
                break;
            }
        }
        counts.add(
            &DomainCounts::measure(&selected)?,
            span.kind().as_str() == "breditor/paragraph",
        )?;
    }
    Ok((counts.text_blocks() != 0).then_some(counts))
}
