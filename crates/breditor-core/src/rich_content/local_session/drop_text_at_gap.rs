//! Inline drag-and-drop of a text range onto a gap (`docs/RICH_GAP_CURSOR.md`, "Drops"):
//! move (or copy) the range into fresh blocks at the gap as ONE history unit.
//!
//! 1. **ID.** Wasm command `dropTextAtGap`:
//!    `{"kind":"dropTextAtGap","data":{"source":<text selection>,"position":<flow position>,
//!    "effect":"move"|"copy","allocation":<clipboard allocation>}}`. The shared replica plans the
//!    same drop with [`RichGapTextDropPlan`].
//! 2. **Validation.** The owner must be writable and the observation current. `source` must be a
//!    nonempty text range (one block or several). `position` must be a gap in the same snapshot
//!    (the gap rule of `rich_content/gap.rs`); it need not be the current selection.
//! 3. **Content.** The source is captured with the general Copy capture. A one-block range is
//!    one fresh paragraph holding its runs with their formats; a multi-block range is its
//!    re-keyed flow blocks (a V6 title becomes a level-1 heading, as in a paste). Every identity
//!    comes from the host allocation, so local and shared owners draw the same IDs.
//! 4. **Operations.** The blocks are inserted at the gap first (`InsertBlocks`); the gap is a
//!    position between whole blocks, so the source's text points are unchanged by it. A move then
//!    deletes the source with the general range planner against that tree, as Delete does
//!    (joined, or covered with fresh floors drawn after the content's IDs). A gap inside the
//!    source range would put the new blocks inside the deletion; that is refused as
//!    [`RichTextDropError::InsideSource`] before anything is published.
//! 5. **Selection.** The dropped content is selected: from the start of the first inserted
//!    block to the end of the last, when both are text blocks; otherwise a caret at the end of
//!    the last inserted text block, or the mapped previous selection.
//! 6. **History.** One accepted drop is one undo unit; Undo restores the exact previous tree and
//!    selection. Every failure publishes nothing.
//! 7. **Laws.** A move keeps the document's text and every run's formats; moved blocks get fresh
//!    identities.

use super::{
    RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichLocalSnapshot,
    RichSelectionUpdate, RichTextDropEffect, RichTextDropError,
};
use crate::{
    document::NodeRef,
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, RichBlockDraft, RichClipboardError, RichClipboardFragment,
        RichClipboardIdAllocator, RichClipboardIdentityKind, RichClipboardKind, RichDocument,
        RichFlowPosition, RichSelection, RichSelectionError, RichSelectionKind, RichTextPoint,
        actions::{InsertBlocks, RichAction, RichActionError, RichGeneralRangePlan, text_patch},
    },
    state::EditorContext,
};

/// One planned drop of a text range onto a gap: the exact native actions, insert first.
#[derive(Clone, Debug)]
pub struct RichGapTextDropPlan {
    actions: Vec<RichAction>,
    document: RichDocument,
    inserted: Vec<BlockId>,
    deletion: Option<(RichTextPoint, RichTextPoint)>,
    deletion_plan: Option<RichGeneralRangePlan>,
    floors: Vec<BlockId>,
    selection: Option<(RichTextPoint, RichTextPoint)>,
}

fn is_text_block(node: &NodeRef) -> bool {
    node.as_element().is_some_and(|node| {
        matches!(node.kind().as_str(), "breditor/paragraph" | "breditor/heading")
    })
}

impl RichGapTextDropPlan {
    /// Plan a drop of `source` onto the gap at `position`.
    ///
    /// Fresh identities are drawn from `allocator` only after the source and the gap are
    /// admitted; consumed host IDs stay consumed if a later admission fails.
    ///
    /// # Errors
    /// [`RichTextDropError`] refusals (a collapsed or non-text source, a gap inside the source),
    /// a position that is not a gap, and clipboard, action or admission failures.
    pub fn capture(
        context: &EditorContext,
        document: &RichDocument,
        source: &RichSelection,
        position: &RichFlowPosition,
        effect: RichTextDropEffect,
        allocator: &mut dyn RichClipboardIdAllocator,
    ) -> Result<Self, RichLocalSessionError> {
        let RichSelectionKind::TextRange { anchor, focus } = source.kind() else {
            return Err(RichTextDropError::Source.into());
        };
        if anchor.block() == focus.block() && anchor.offset() == focus.offset() {
            return Err(RichTextDropError::Source.into());
        }
        let gap = crate::rich_content::gap::resolve_gap(document, position)?;
        let copied = RichClipboardFragment::copy_general_selection(context, document, source)?
            .ok_or(RichTextDropError::Source)?;
        // Content first, then floors: the same allocation order on every owner.
        let drafts = if copied.kind() == RichClipboardKind::Text {
            let id = BlockId::try_new(allocator.next(RichClipboardIdentityKind::Block)?)
                .map_err(|_| RichClipboardError::Allocation)?;
            vec![
                RichBlockDraft::paragraph(&id, &copied.text_fragment(context)?)
                    .map_err(RichActionError::from)?,
            ]
        } else if effect == RichTextDropEffect::Move {
            copied.flow_drafts(context, allocator)?
        } else {
            // A copy lands beside its source: a copied slot whose name stays taken keeps only
            // its content.
            copied.flow_drafts_for(context, document, allocator)?
        };
        let count = drafts.len();
        let insert = InsertBlocks::capture(document, position, drafts)?;
        let mut actions = vec![RichAction::InsertBlocks(insert)];
        let mut staged = actions[0]
            .apply(context, document)?
            .ok_or(RichActionError::FlowParent)?
            .document()
            .clone();
        let parent = crate::rich_content::gap::element_at(&staged, &gap.parent)?;
        let nodes: Vec<NodeRef> =
            parent.children().iter().skip(gap.index).take(count).cloned().collect();
        let inserted = nodes
            .iter()
            .map(|node| {
                node.as_element()
                    .ok_or(RichSelectionError::Invariant)
                    .and_then(crate::rich_content::gap::block_id)
                    .map_err(RichLocalSessionError::from)
            })
            .collect::<Result<Vec<_>, _>>()?;
        let (mut deletion, mut deletion_plan, mut floors) = (None, None, vec![]);
        if effect == RichTextDropEffect::Move {
            // The gap sits between whole blocks, so the source's points still name the same text.
            let moved = RichSelection::try_new(&staged, source.kind().clone())?;
            let empty = crate::document::TextFragment::empty();
            let plan = RichGeneralRangePlan::capture(&staged, &moved, &empty)?;
            floors = plan
                .empty_blocks()
                .iter()
                .map(|_| {
                    let id = allocator.next(RichClipboardIdentityKind::Block)?;
                    BlockId::try_new(id).map_err(|_| RichClipboardError::Allocation.into())
                })
                .collect::<Result<Vec<BlockId>, RichLocalSessionError>>()?;
            let action = plan.action(&floors)?;
            staged = action
                .apply(context, &staged)?
                .ok_or(RichActionError::TextRange)?
                .document()
                .clone();
            // A gap inside the source range puts the new blocks inside the deletion.
            if inserted.iter().any(|id| staged.block_path(id).is_none()) {
                return Err(RichTextDropError::InsideSource.into());
            }
            actions.push(action);
            deletion = Some((anchor.clone(), focus.clone()));
            deletion_plan = Some(plan);
        }
        let point = |id: &BlockId, offset: u64| -> Result<RichTextPoint, RichLocalSessionError> {
            let offset = TextOffset::try_new(offset).map_err(|_| RichActionError::TextRange)?;
            Ok(RichTextPoint::new(id.clone(), offset, Affinity::After))
        };
        // The last inserted text block ends the selection; it starts at the first inserted block
        // when that is text too, else it is a caret there.
        let last = nodes.iter().zip(&inserted).rev().find(|(node, _)| is_text_block(node));
        let selection = match last {
            Some((node, id)) => {
                let end = point(id, text_patch::fragment(node)?.utf16_len().get())?;
                let start = match (nodes.first(), inserted.first()) {
                    (Some(node), Some(first)) if is_text_block(node) => point(first, 0)?,
                    _ => end.clone(),
                };
                Some((start, end))
            }
            None => None,
        };
        Ok(Self { actions, document: staged, inserted, deletion, deletion_plan, floors, selection })
    }
    /// Exact dependent actions (insertion, then the move's deletion), dispatched as one group.
    #[must_use]
    pub fn actions(&self) -> &[RichAction] {
        &self.actions
    }
    /// Fully admitted result, for cross-adapter equivalence checks.
    #[must_use]
    pub const fn document(&self) -> &RichDocument {
        &self.document
    }
    /// The fresh top-level blocks inserted at the gap, in order.
    #[must_use]
    pub fn inserted(&self) -> &[BlockId] {
        &self.inserted
    }
    /// The directional source range a move deletes after the insertion, or `None` for a copy.
    #[must_use]
    pub const fn deletion(&self) -> Option<&(RichTextPoint, RichTextPoint)> {
        self.deletion.as_ref()
    }
    /// The move's deletion, planned against the tree the insertion leaves.
    #[must_use]
    pub const fn deletion_plan(&self) -> Option<&RichGeneralRangePlan> {
        self.deletion_plan.as_ref()
    }
    /// Fresh structural floor identities the deletion uses, in plan order.
    #[must_use]
    pub fn floors(&self) -> &[BlockId] {
        &self.floors
    }
    /// The dropped content's selection afterwards, or `None` to map the previous selection.
    #[must_use]
    pub const fn selection(&self) -> Option<&(RichTextPoint, RichTextPoint)> {
        self.selection.as_ref()
    }
}

impl RichLocalSession {
    /// Move or copy a text range into fresh blocks at a gap as one undo unit.
    ///
    /// # Errors
    /// Stale observations, read-only owners, [`RichTextDropError`] refusals, a position that is
    /// not a gap and any clipboard, action, schema or restricted-editing failure publish nothing.
    /// Host IDs drawn from `allocator` stay consumed.
    pub fn drop_text_at_gap(
        &mut self,
        snapshot: &RichLocalSnapshot,
        source: RichSelectionKind,
        position: &RichFlowPosition,
        effect: RichTextDropEffect,
        allocator: &mut dyn RichClipboardIdAllocator,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        let source = RichSelection::try_new(&self.state.document, source)?;
        let plan = RichGapTextDropPlan::capture(
            &self.context,
            &self.state.document,
            &source,
            position,
            effect,
            allocator,
        )?;
        let update = match plan.selection() {
            Some((anchor, focus)) => RichSelectionUpdate::Set(Some(RichSelectionKind::TextRange {
                anchor: anchor.clone(),
                focus: focus.clone(),
            })),
            None => RichSelectionUpdate::Map,
        };
        self.dispatch(snapshot, plan.actions(), update)
    }
}
