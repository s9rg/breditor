//! Inline drag-and-drop of a multi-block text range inside one owner: move (or copy) the
//! selected text to a collapsed target as ONE history unit.
//!
//! 1. **ID.** Wasm command `dropGeneralText` (version 1 of the rich local command protocol):
//!    `{"kind":"dropGeneralText","data":{"source":<text selection>,"target":<point>,
//!    "effect":"move"|"copy","allocation":<clipboard allocation>,"right":<fresh block id>}}`.
//!    The shared replica plans the same drop with [`RichGeneralTextDropPlan`].
//! 2. **Validation.** The owner must be writable and the observation current. `source` must be a
//!    text range whose endpoints are in two different text blocks. A move additionally needs a
//!    source the joined range replacement supports (sibling flow blocks or sibling list heads);
//!    other cross-container ranges are refused as [`RichTextDropError::Source`] and can only be
//!    copied. `target` is admitted as a caret in the same snapshot. A target strictly inside the
//!    source range in reading order is [`RichTextDropError::InsideSource`]; a move to either edge
//!    of its own source is `Unchanged`. Both checks run before any identity is allocated.
//! 3. **Content.** The source is captured with the general Copy capture and re-keyed with fresh
//!    host identities, exactly as Copy and paste would. Its first top-level block, when it is a
//!    paragraph or heading, is merged into the target block before the caret; its last, when it
//!    is a paragraph or heading, is merged into the start of the target's suffix; everything
//!    between is inserted as whole fresh blocks. So `"X|Y"` receiving `"bc" / "de"` becomes
//!    `"Xbc" / "deY"`, the inverse of the joined deletion that removed them.
//! 4. **Operations.** A move plans the joined `ReplaceTextRange` deletion of the source, then,
//!    against that staged tree with the target mapped through the deletion: a `ReplaceTextRange`
//!    insertion of the leading runs, a `SplitTextBlock` with the fresh `right` identity, an
//!    `InsertBlocks` of the middle blocks before `right`, and a `ReplaceTextRange` insertion of
//!    the trailing runs at the start of `right`. A copy plans only the insertions. All are
//!    dispatched as one guarded group.
//! 5. **Selection and pending formats.** The dropped content is selected, from the drop point to
//!    the end of the trailing runs. Pending formats use ordinary mapping.
//! 6. **History.** One accepted drop is one undo unit; Undo restores the exact previous tree and
//!    selection, Redo replays the captured actions.
//! 7. **Failures.** Every failure publishes nothing. Grammar admission is final: a split of a
//!    code block, caption or section summary is refused by the split's own admission.
//! 8. **Laws.** A move keeps the document's text (the moved characters leave the source and
//!    appear at the target, every run with its formats); moved blocks get fresh identities.

use super::{
    RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichLocalSnapshot,
    RichSelectionUpdate, RichTextDropEffect, RichTextDropError,
};
use crate::{
    document::{NodeRef, TextFragment},
    position::{Affinity, NodePath, TextOffset},
    rich_content::{
        BlockId, RichBlockDraft, RichClipboardFragment, RichClipboardIdAllocator,
        RichClipboardKind, RichDocument, RichSelection, RichSelectionKind, RichTextPoint,
        actions::{
            InsertBlocks, ReplaceTextRange, RichAction, RichActionError, SplitTextBlock, text_patch,
        },
    },
    state::EditorContext,
};
use std::ops::Range;

/// One planned multi-block text drop: the exact dependent native actions plus the parts a
/// shared replica lowers to its own commands.
#[derive(Clone, Debug)]
pub struct RichGeneralTextDropPlan {
    actions: Vec<RichAction>,
    document: RichDocument,
    deletion: Option<(RichTextPoint, RichTextPoint)>,
    deferred: Option<(RichTextPoint, RichTextPoint)>,
    original: RichTextPoint,
    target: RichTextPoint,
    leading: TextFragment,
    fresh: RichClipboardFragment,
    middle: Range<usize>,
    split: Option<RichTextPoint>,
    trailing: TextFragment,
    anchor: RichTextPoint,
    focus: RichTextPoint,
}

fn merges(node: &NodeRef) -> bool {
    node.as_element().is_some_and(|node| {
        matches!(node.kind().as_str(), "breditor/paragraph" | "breditor/heading")
    })
}

fn key(document: &RichDocument, point: &RichTextPoint) -> Result<(NodePath, u64), RichActionError> {
    Ok((
        document.block_path(point.block()).ok_or(RichActionError::TextTarget)?.clone(),
        point.offset().get(),
    ))
}

fn caret(point: &RichTextPoint) -> RichSelectionKind {
    RichSelectionKind::TextRange { anchor: point.clone(), focus: point.clone() }
}

struct Stage<'a> {
    context: &'a EditorContext,
    document: RichDocument,
    actions: Vec<RichAction>,
}
impl Stage<'_> {
    fn add(&mut self, action: RichAction) -> Result<(), RichLocalSessionError> {
        if let Some(edit) = action.apply(self.context, &self.document)? {
            self.document = edit.document().clone();
        }
        self.actions.push(action);
        Ok(())
    }
    fn insert(
        &mut self,
        point: &RichTextPoint,
        runs: &TextFragment,
    ) -> Result<RichTextPoint, RichLocalSessionError> {
        if runs.is_empty() {
            return Ok(point.clone());
        }
        let selection = RichSelection::try_new(&self.document, caret(point))?;
        let insert = ReplaceTextRange::capture(&self.document, &selection, runs)?;
        let end = insert.insertion_end().clone();
        self.add(RichAction::ReplaceTextRange(insert))?;
        Ok(end)
    }
}

impl RichGeneralTextDropPlan {
    /// Plan a multi-block drop; `Ok(None)` is a move to an edge of its own source.
    ///
    /// Fresh identities are drawn from `allocator` only after the source and target are
    /// admitted; consumed host IDs stay consumed if a later admission fails.
    ///
    /// # Errors
    /// [`RichTextDropError`] refusals, selection, clipboard, action and admission failures.
    #[allow(clippy::too_many_lines)] // One staged plan keeps its dependent phases in order.
    pub fn capture(
        context: &EditorContext,
        document: &RichDocument,
        source: &RichSelection,
        target: &RichTextPoint,
        effect: RichTextDropEffect,
        right: &BlockId,
        allocator: &mut dyn RichClipboardIdAllocator,
    ) -> Result<Option<Self>, RichLocalSessionError> {
        let RichSelectionKind::TextRange { anchor, focus } = source.kind() else {
            return Err(RichTextDropError::Source.into());
        };
        if anchor.block() == focus.block() {
            return Err(RichTextDropError::Source.into());
        }
        let directional = (anchor.clone(), focus.clone());
        let (start, end) = if key(document, anchor)? <= key(document, focus)? {
            (anchor.clone(), focus.clone())
        } else {
            (focus.clone(), anchor.clone())
        };
        let admitted = RichSelection::try_new(document, caret(target))?;
        let RichSelectionKind::TextRange { focus: target, .. } = admitted.kind() else {
            return Err(RichTextDropError::Source.into());
        };
        let (from, to, at) = (key(document, &start)?, key(document, &end)?, key(document, target)?);
        if from < at && at < to {
            return Err(RichTextDropError::InsideSource.into());
        }
        let remove = effect == RichTextDropEffect::Move;
        if remove && (at == from || at == to) {
            return Ok(None);
        }
        let deletion = if remove {
            Some(ReplaceTextRange::capture(document, source, &TextFragment::empty()).map_err(
                |error| match error {
                    RichActionError::FlowRange => RichTextDropError::Source.into(),
                    error => RichLocalSessionError::from(error),
                },
            )?)
        } else {
            None
        };
        let copied = RichClipboardFragment::copy_general_selection(context, document, source)?
            .filter(|fragment| fragment.kind() == RichClipboardKind::Flow)
            .ok_or(RichTextDropError::Source)?;
        let fresh = copied.rekeyed(context, allocator)?;
        let nodes: Vec<NodeRef> = fresh
            .document()
            .document()
            .root()
            .as_element()
            .ok_or(RichActionError::TextTarget)?
            .children()
            .iter()
            .cloned()
            .collect();
        let lead = nodes.first().is_some_and(merges);
        let trail = nodes.len() > 1 && nodes.last().is_some_and(merges);
        let leading = if lead { text_patch::fragment(&nodes[0])? } else { TextFragment::empty() };
        let trailing = if trail {
            text_patch::fragment(&nodes[nodes.len() - 1])?
        } else {
            TextFragment::empty()
        };
        let middle = usize::from(lead)..nodes.len() - usize::from(trail);

        let mut stage = Stage { context, document: document.clone(), actions: vec![] };
        let mut point = target.clone();
        if let Some(deletion) = deletion {
            stage.add(RichAction::ReplaceTextRange(deletion))?;
            // The first block keeps its prefix and receives the last block's suffix.
            if at > to && target.block() == end.block() {
                let offset =
                    |value: u64| TextOffset::try_new(value).map_err(|_| RichActionError::TextRange);
                let past = target.offset().get() - end.offset().get();
                point = if stage.document.block_path(end.block()).is_some() {
                    RichTextPoint::new(end.block().clone(), offset(past)?, Affinity::After)
                } else {
                    RichTextPoint::new(
                        start.block().clone(),
                        offset(start.offset().get() + past)?,
                        Affinity::After,
                    )
                };
            }
        }
        let point = RichTextPoint::new(point.block().clone(), point.offset(), Affinity::After);
        let mut focus = stage.insert(&point, &leading)?;
        let mut split = None;
        if !middle.is_empty() || trail {
            split = Some(focus.clone());
            stage.add(RichAction::SplitTextBlock(SplitTextBlock::capture(
                &stage.document,
                &focus,
                right,
                None,
            )?))?;
            if !middle.is_empty() {
                let position = stage
                    .document
                    .flow_position_before(right)
                    .ok_or(RichActionError::FlowParent)?;
                let drafts =
                    nodes[middle.clone()].iter().cloned().map(RichBlockDraft::from_node).collect();
                stage.add(RichAction::InsertBlocks(InsertBlocks::capture(
                    &stage.document,
                    &position,
                    drafts,
                )?))?;
            }
            let start = RichTextPoint::new(right.clone(), TextOffset::ZERO, Affinity::After);
            focus = stage.insert(&start, &trailing)?;
        }
        // The same deletion for an adapter that inserts at the original target first: source
        // points after the target in its block move into the suffix (or past the leading runs).
        let shift = |p: &RichTextPoint| -> Result<RichTextPoint, RichLocalSessionError> {
            if p.block() != target.block() || p.offset() <= target.offset() {
                return Ok(p.clone());
            }
            let past = p.offset().get() - target.offset().get();
            let (block, offset) = if split.is_some() {
                (right.clone(), past + trailing.utf16_len().get())
            } else {
                (target.block().clone(), p.offset().get() + leading.utf16_len().get())
            };
            let offset = TextOffset::try_new(offset).map_err(|_| RichActionError::TextRange)?;
            Ok(RichTextPoint::new(block, offset, p.affinity()))
        };
        let deferred =
            if remove { Some((shift(&directional.0)?, shift(&directional.1)?)) } else { None };
        Ok(Some(Self {
            actions: stage.actions,
            document: stage.document,
            deletion: remove.then_some(directional),
            deferred,
            original: target.clone(),
            target: point.clone(),
            leading,
            fresh,
            middle,
            split,
            trailing,
            anchor: point,
            focus,
        }))
    }
    /// Exact dependent captured actions, dispatched together under one observed owner guard.
    #[must_use]
    pub fn actions(&self) -> &[RichAction] {
        &self.actions
    }
    /// Fully admitted result, for cross-adapter equivalence checks.
    #[must_use]
    pub const fn document(&self) -> &RichDocument {
        &self.document
    }
    /// The directional source range a move deletes first, or `None` for a copy.
    #[must_use]
    pub const fn deletion(&self) -> Option<&(RichTextPoint, RichTextPoint)> {
        self.deletion.as_ref()
    }
    /// The source deletion mapped through the target-side insertion, for an adapter that inserts
    /// at [`Self::original_target`] first and deletes last; the final tree is the same.
    #[must_use]
    pub const fn deferred_deletion(&self) -> Option<&(RichTextPoint, RichTextPoint)> {
        self.deferred.as_ref()
    }
    /// The admitted drop point in the source document.
    #[must_use]
    pub const fn original_target(&self) -> &RichTextPoint {
        &self.original
    }
    /// The drop point in the tree left by the deletion.
    #[must_use]
    pub const fn target(&self) -> &RichTextPoint {
        &self.target
    }
    /// Runs merged into the target block before the drop point.
    #[must_use]
    pub const fn leading(&self) -> &TextFragment {
        &self.leading
    }
    /// The re-keyed Copy capture of the source.
    #[must_use]
    pub const fn fresh(&self) -> &RichClipboardFragment {
        &self.fresh
    }
    /// Indices of the fresh capture's top-level blocks inserted whole before the suffix.
    #[must_use]
    pub fn middle(&self) -> Range<usize> {
        self.middle.clone()
    }
    /// Where the target block is split, after the leading runs, when it is split at all.
    #[must_use]
    pub const fn split(&self) -> Option<&RichTextPoint> {
        self.split.as_ref()
    }
    /// Runs merged into the start of the split suffix.
    #[must_use]
    pub const fn trailing(&self) -> &TextFragment {
        &self.trailing
    }
    /// The dropped content, selected afterwards.
    #[must_use]
    pub const fn selection(&self) -> (&RichTextPoint, &RichTextPoint) {
        (&self.anchor, &self.focus)
    }
}

impl RichLocalSession {
    /// Move or copy one multi-block text range to a collapsed target as one undo unit.
    ///
    /// # Errors
    /// Stale observations, read-only owners, [`RichTextDropError`] refusals and any selection,
    /// clipboard, action, schema or restricted-editing failure publish nothing. Host IDs drawn
    /// from `allocator` stay consumed.
    pub fn drop_general_text(
        &mut self,
        snapshot: &RichLocalSnapshot,
        source: RichSelectionKind,
        target: &RichTextPoint,
        effect: RichTextDropEffect,
        right: &BlockId,
        allocator: &mut dyn RichClipboardIdAllocator,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        let source = RichSelection::try_new(&self.state.document, source)?;
        let Some(plan) = RichGeneralTextDropPlan::capture(
            &self.context,
            &self.state.document,
            &source,
            target,
            effect,
            right,
            allocator,
        )?
        else {
            return Ok(RichLocalOutcome::Unchanged);
        };
        let (anchor, focus) = plan.selection();
        let update = RichSelectionUpdate::Set(Some(RichSelectionKind::TextRange {
            anchor: anchor.clone(),
            focus: focus.clone(),
        }));
        self.dispatch(snapshot, plan.actions(), update)
    }
}
