//! Guarded local authoring and one-group cache refresh for cross-references.

use super::{
    RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichLocalSnapshot, RichLocalState,
    RichPendingFormatsUpdate, RichSelectionUpdate,
};
use crate::{
    document::{FormatSet, NodeRef, PropertyValue, TextFragment, TextRun},
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, RichCrossReferenceDisplay, RichCrossReferenceError, RichCrossReferenceGrammar,
        RichCrossReferenceTarget, RichDocument, RichSelection, RichSelectionKind, RichTextPoint,
        actions::{ReplaceTextRange, RichAction, RichActionError, replace_text_range::ordered},
        ast_properties::property,
        cross_references::{Targets, UNMEASURED_PAGE, read, with_reference},
        mention::cross_reference_units,
    },
};

fn target_error() -> RichActionError {
    RichCrossReferenceError::Target.into()
}

fn fragment(
    base: &FormatSet,
    target: &RichCrossReferenceTarget,
    display: RichCrossReferenceDisplay,
    label: &str,
) -> Result<TextFragment, RichActionError> {
    let run = TextRun::try_new(label, with_reference(base, target, display, label))
        .map_err(|_| RichActionError::TextPrimitive)?;
    TextFragment::try_from_runs(vec![run]).map_err(|_| RichActionError::TextPrimitive)
}

impl RichLocalSession {
    /// Insert one cross-reference at a prose caret or over one prose range. For `existing`,
    /// replace one whole selected cross-reference (retargeting or changing the display).
    ///
    /// The `headings-v1` profile admits heading targets with text and number displays only.
    /// A page reference stores `?` until an exporter or an import supplies a page.
    /// # Errors
    /// Refuses stale or read-only sessions, unsupported profiles, targets or displays, invalid
    /// ranges, absent targets and targets without a value for `display`.
    pub fn write_cross_reference(
        &mut self,
        snapshot: &RichLocalSnapshot,
        selection: &RichSelectionKind,
        target: &RichCrossReferenceTarget,
        display: RichCrossReferenceDisplay,
        existing: bool,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        let grammar = self.require_cross_references()?;
        if grammar == RichCrossReferenceGrammar::Headings
            && (!target.is_heading()
                || !matches!(
                    display,
                    RichCrossReferenceDisplay::Text | RichCrossReferenceDisplay::Ordinal
                ))
        {
            return Err(target_error().into());
        }
        let document = &self.state.document;
        let selection = RichSelection::try_new(document, selection.clone())?;
        let RichSelectionKind::TextRange { anchor, focus } = selection.kind() else {
            return Err(target_error().into());
        };
        if anchor.block() != focus.block() {
            return Err(target_error().into());
        }
        let node = document
            .block_path(anchor.block())
            .and_then(|path| document.document().node_at(path).ok())
            .and_then(NodeRef::as_element)
            .filter(|node| {
                matches!(
                    node.kind().as_str(),
                    "breditor/paragraph" | "breditor/details-summary" | "breditor/heading"
                )
            })
            .ok_or_else(target_error)?;
        let (start, end) = ordered(document, anchor, focus)?;
        if existing {
            let mut selected = false;
            cross_reference_units(node, |a, b, _| {
                selected |= a == start.offset().get() && b == end.offset().get();
            });
            if !selected {
                return Err(target_error().into());
            }
        }
        // Heading labels never include cross-references. An edit in a heading can still
        // change its other text, so disallow self-targeting across that same selection.
        if matches!(target, RichCrossReferenceTarget::Heading(heading) if start.block() == heading)
        {
            return Err(target_error().into());
        }
        let targets = Targets::new(document);
        let from = targets.position(start.block());
        let label =
            targets.resolve(target, display, from, UNMEASURED_PAGE).ok_or_else(target_error)?;
        let start = RichTextPoint::new(start.block().clone(), start.offset(), Affinity::After);
        let base = RichLocalState::try_new(
            &self.context,
            document.clone(),
            Some(RichSelectionKind::TextRange { anchor: start.clone(), focus: start }),
            None,
            self.state.revision,
        )?
        .effective_caret_formats()?;
        let inserted = fragment(&base, target, display, &label)?;
        let action = ReplaceTextRange::capture(document, &selection, &inserted)?;
        let caret = action.insertion_end().clone();
        self.dispatch_with_pending_formats(
            snapshot,
            &[RichAction::ReplaceTextRange(action)],
            RichSelectionUpdate::Set(Some(RichSelectionKind::TextRange {
                anchor: caret.clone(),
                focus: caret,
            })),
            RichPendingFormatsUpdate::Set(Some(base)),
        )
    }

    /// Refresh all stale cached values in one Undo step, leaving dangling caches intact.
    /// # Errors
    /// Refuses stale or read-only sessions, unsupported profiles, or an inadmissible rewrite.
    pub fn update_cross_references(
        &mut self,
        snapshot: &RichLocalSnapshot,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_cross_references()?;
        let mut candidate = self.state.document.clone();
        let rewrites = stale_cross_references(&candidate)?;
        let point = |block: &BlockId, offset, affinity| {
            TextOffset::try_new(offset)
                .map(|offset| RichTextPoint::new(block.clone(), offset, affinity))
                .map_err(|_| RichActionError::TextRange)
        };
        let mut actions = Vec::with_capacity(rewrites.len());
        for refresh in rewrites.into_iter().rev() {
            let block = &refresh.block;
            let selection = RichSelection::try_new(
                &candidate,
                RichSelectionKind::TextRange {
                    anchor: point(block, refresh.start, Affinity::After)?,
                    focus: point(block, refresh.end, Affinity::Before)?,
                },
            )?;
            let action = ReplaceTextRange::capture(&candidate, &selection, &refresh.replacement)?;
            if let Some(edit) = action.apply(&self.context, &candidate)? {
                candidate = edit.document().clone();
                actions.push(RichAction::ReplaceTextRange(action));
            }
        }
        self.dispatch(snapshot, &actions, RichSelectionUpdate::Map)
    }

    fn require_cross_references(&self) -> Result<RichCrossReferenceGrammar, RichLocalSessionError> {
        self.context
            .schema()
            .rich_cross_reference_grammar()
            .ok_or_else(|| RichActionError::from(RichCrossReferenceError::Profile).into())
    }
}

/// One stale cross-reference unit and the whole unit that refreshes it.
///
/// Shared owners lower the same refresh plan to their own causal edits, so the local and the
/// shared update touch exactly the same units.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RichCrossReferenceRefresh {
    block: BlockId,
    start: u64,
    end: u64,
    replacement: TextFragment,
}

impl RichCrossReferenceRefresh {
    /// The text block that holds the stale unit.
    #[must_use]
    pub const fn block(&self) -> &BlockId {
        &self.block
    }
    /// The unit's UTF-16 start offset in its block.
    #[must_use]
    pub const fn start(&self) -> u64 {
        self.start
    }
    /// The unit's UTF-16 end offset in its block.
    #[must_use]
    pub const fn end(&self) -> u64 {
        self.end
    }
    /// One run: the live value carrying the unit's styles and refreshed cache.
    #[must_use]
    pub const fn replacement(&self) -> &TextFragment {
        &self.replacement
    }
}

/// Every live cross-reference unit whose cached value differs from its target's live value, in
/// document order. Missing targets keep their caches and are not listed; page values are never
/// stale.
/// # Errors
/// Refuses a refreshed unit that the text primitive cannot hold.
pub fn stale_cross_references(
    document: &RichDocument,
) -> Result<Vec<RichCrossReferenceRefresh>, RichActionError> {
    let targets = Targets::new(document);
    let mut rewrites = Vec::new();
    let mut failed = false;
    let mut stack = vec![document.document().root()];
    while let Some(node) = stack.pop() {
        let Some(element) = node.as_element() else { continue };
        stack.extend(element.children().iter().rev().filter(|child| child.as_element().is_some()));
        let Some(block) = property(element, "block-id")
            .and_then(PropertyValue::as_string)
            .and_then(|id| BlockId::try_new(id).ok())
        else {
            continue;
        };
        let runs: Vec<_> = element
            .children()
            .iter()
            .filter_map(NodeRef::as_text)
            .scan(0u64, |offset, run| {
                *offset += u64::from(run.utf16_len());
                Some((*offset, run.formats()))
            })
            .collect();
        let from = targets.position(&block);
        cross_reference_units(element, |start, end, literal| {
            let Some((target, display, cached)) = read(literal) else { return };
            let Some(label) =
                targets.resolve(&target, display, from, cached).filter(|label| label != cached)
            else {
                return;
            };
            let index = runs.partition_point(|(next, _)| *next <= start);
            match fragment(runs[index].1, &target, display, &label) {
                Ok(replacement) => rewrites.push(RichCrossReferenceRefresh {
                    block: block.clone(),
                    start,
                    end,
                    replacement,
                }),
                Err(_) => failed = true,
            }
        });
    }
    if failed { Err(RichActionError::TextPrimitive) } else { Ok(rewrites) }
}
