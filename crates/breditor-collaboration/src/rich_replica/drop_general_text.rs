//! Multi-block inline drag-and-drop: one guarded batch of existing commands, one Undo step.
//!
//! The native core plan ([`RichGeneralTextDropPlan`]) decides everything: the joined source
//! deletion, the target mapped through it, the fresh Copy capture and which of its blocks merge
//! into the target. It is lowered target side first: `paste_flow_at_text` at the original caret
//! (or `split_text_block` when no whole block sits in between), `replace_text_range` insertions
//! of the two merged ends, then the joined `replace_text_range` deletion of the source mapped
//! through them. A cross-container move lowers the core's covered deletion re-planned against the
//! insert-first tree instead (floor `paste_blocks`, per-block `replace_text_range` trims and
//! `delete_block`). The final tree is the one the local owner publishes. No new replicated command or merge rule is added, so peers and journals read the
//! batch with the existing semantics. Contract: core `local_session/drop_general_text.rs`.
use super::{
    ClipboardNamespace, Command, PendingFormatsUpdate, RichReplica, SelectionUpdate,
    SharedObservation,
    actions::{PasteFlowAtText, ReplaceTextRange, SplitTextBlock},
    selection::{Selection, TextPoint},
};
use crate::Error;
use breditor_core::{
    document::TextFragment,
    rich_content::{
        RichGeneralTextDropPlan, RichLocalSessionError, RichSelectionKind, RichTextDropEffect,
        RichTextDropError, RichTextPoint,
    },
};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum Effect {
    Move,
    Copy,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Record {
    source: Selection,
    target: TextPoint,
    effect: Effect,
    prefix: String,
    right: String,
}

fn refusal(error: &RichLocalSessionError) -> Error {
    match error {
        RichLocalSessionError::TextDrop(RichTextDropError::Source) => {
            Error::Contract("text drop source must be one multi-block text range")
        }
        RichLocalSessionError::TextDrop(RichTextDropError::InsideSource) => {
            Error::Contract("text drop target lies inside its own source range")
        }
        _ => Error::Contract("text drop admission"),
    }
}

impl RichReplica {
    /// Move or copy one multi-block text range to a caret as one guarded batch and one
    /// writer-local Undo step. Returns `false` for a move to an edge of its own source.
    /// Clipboard identities are drawn from `prefix`; `right` names the target's fresh suffix.
    /// # Errors
    /// Stale/read-only guards reject before decoding. Single-block, inside-source and
    /// inadmissible drops publish nothing.
    pub fn drop_general_text_json_guarded(
        &mut self,
        observation: &SharedObservation,
        input: &str,
    ) -> Result<bool, Error> {
        self.check(observation)?;
        self.require_writable()?;
        let r: Record = super::general_range_input_json::decode(input)?;
        let source = r.source.admit(&self.document)?;
        let target = Selection::TextRange { anchor: r.target.clone(), focus: r.target }
            .admit(&self.document)?;
        let RichSelectionKind::TextRange { focus: target, .. } = target.kind() else {
            return Err(Error::Contract("text drop target"));
        };
        let effect = match r.effect {
            Effect::Move => RichTextDropEffect::Move,
            Effect::Copy => RichTextDropEffect::Copy,
        };
        let context = super::paragraphs::context(&self.codec);
        let Some(plan) = RichGeneralTextDropPlan::capture(
            &context,
            &self.document,
            &source,
            target,
            effect,
            &super::paragraphs::id(&r.right)?,
            &mut ClipboardNamespace::try_new(&r.prefix)?,
        )
        .map_err(|error| refusal(&error))?
        else {
            return Ok(false);
        };
        let nodes = self.clipboard_flow_nodes(plan.fresh())?;
        let insert = |point: &RichTextPoint, runs: &TextFragment| -> Result<Command, Error> {
            let at = TextPoint::from_core(point)?;
            let caret = Selection::TextRange { anchor: at.clone(), focus: at };
            Ok(Command::ReplaceTextRange(super::general_range_plan::request(
                &self.codec,
                &caret,
                runs,
            )?))
        };
        // Target side first: `paste_flow_at_text` is previewed against the batch's source
        // document, so it must lead; the source deletion follows, mapped through it.
        let original = plan.original_target();
        let mut commands = vec![];
        if plan.split().is_some() {
            let at = TextPoint::from_core(original)?;
            let middle = nodes.get(plan.middle()).ok_or(Error::Contract("text drop blocks"))?;
            commands.push(if middle.is_empty() {
                Command::SplitTextBlock(SplitTextBlock {
                    block: at.block,
                    offset: at.offset,
                    right: r.right.clone(),
                    right_heading: None,
                })
            } else {
                Command::PasteFlowAtText(PasteFlowAtText {
                    anchor: at.clone(),
                    focus: at,
                    right: r.right.clone(),
                    nodes: middle.to_vec(),
                })
            });
        }
        if !plan.leading().is_empty() {
            commands.push(insert(original, plan.leading())?);
        }
        if plan.split().is_some() && !plan.trailing().is_empty() {
            let start = RichTextPoint::new(
                super::paragraphs::id(&r.right)?,
                breditor_core::position::TextOffset::ZERO,
                breditor_core::position::Affinity::After,
            );
            commands.push(insert(&start, plan.trailing())?);
        }
        commands.extend(self.source_deletion(&plan)?);
        let (anchor, focus) = plan.selection();
        self.apply_with_state(
            commands,
            SelectionUpdate::Set(Some(Selection::TextRange {
                anchor: TextPoint::from_core(anchor)?,
                focus: TextPoint::from_core(focus)?,
            })),
            PendingFormatsUpdate::Map,
        )
    }

    /// The source deletion, lowered last and mapped through the target-side insertions. A
    /// cross-container move lowers the core's covered plan, re-planned against the insert-first
    /// tree, with the same floor IDs (floor `paste_blocks`, per-block trims, `delete_block`).
    fn source_deletion(&self, plan: &RichGeneralTextDropPlan) -> Result<Vec<Command>, Error> {
        let Some((anchor, focus)) = plan.deferred_deletion() else {
            return Ok(vec![]);
        };
        let (anchor, focus) = (TextPoint::from_core(anchor)?, TextPoint::from_core(focus)?);
        let Some(later) = plan.deferred_plan() else {
            return Ok(vec![Command::ReplaceTextRange(ReplaceTextRange {
                anchor,
                focus,
                runs: vec![],
            })]);
        };
        let request = super::general_range_plan::request(
            &self.codec,
            &Selection::TextRange { anchor, focus },
            &TextFragment::empty(),
        )?;
        super::general_range_plan::commands(
            &self.codec,
            later,
            request,
            plan.floors(),
            plan.document(),
        )
    }
}
