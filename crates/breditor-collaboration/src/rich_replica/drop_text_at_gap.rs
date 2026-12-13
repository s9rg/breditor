//! Inline drag-and-drop of a text range onto a gap: one guarded batch of existing commands, one
//! writer-local Undo step (`docs/RICH_GAP_CURSOR.md`, "Drops").
//!
//! The native core plan ([`RichGapTextDropPlan`]) decides everything: the fresh blocks (one
//! paragraph keeping the runs' formats for a one-block range, else the re-keyed flow blocks), and
//! for a move the source deletion planned against the tree the insertion leaves. It is lowered
//! insertion first: one `insert_blocks` at the gap with the plan's exact nodes, then the general
//! range deletion (`replace_text_range`, or the covered trims, deletions and floors). No new
//! replicated command or merge rule is added. Contract: core `local_session/drop_text_at_gap.rs`.
use super::{
    ClipboardNamespace, Command, PendingFormatsUpdate, RichReplica, SelectionUpdate,
    SharedObservation,
    actions::InsertBlocks,
    selection::{FlowParentTarget, Selection, TextPoint},
};
use crate::Error;
use breditor_core::{
    document::TextFragment,
    rich_content::{
        RichGapTextDropPlan, RichLocalSessionError, RichSelectionKind, RichTextDropEffect,
        RichTextDropError,
    },
};
use serde::Deserialize;
use serde_json::Value;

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
    parent: FlowParentTarget,
    before: Option<String>,
    effect: Effect,
    prefix: String,
}

fn refusal(error: &RichLocalSessionError) -> Error {
    match error {
        RichLocalSessionError::TextDrop(RichTextDropError::Source) => {
            Error::Contract("text drop source must be one nonempty text range")
        }
        RichLocalSessionError::TextDrop(RichTextDropError::InsideSource) => {
            Error::Contract("text drop gap lies inside its own source range")
        }
        _ => Error::Contract("text drop at a gap admission"),
    }
}

fn find<'a>(node: &'a Value, id: &str) -> Option<&'a Value> {
    if node.pointer("/properties/breditor~1block-id").and_then(Value::as_str) == Some(id) {
        return Some(node);
    }
    node.get("children")?.as_array()?.iter().find_map(|child| find(child, id))
}

impl RichReplica {
    /// Move or copy a text range into fresh blocks at the gap `{parent, before}` as one guarded
    /// batch and one writer-local Undo step. Clipboard identities are drawn from `prefix`.
    /// Input: `{source, parent, before, effect: "move"|"copy", prefix}`.
    /// # Errors
    /// Stale/read-only guards reject before decoding. A position that is not a gap, a collapsed
    /// source, a gap inside the source and inadmissible drops publish nothing.
    pub fn drop_text_at_gap_json_guarded(
        &mut self,
        observation: &SharedObservation,
        input: &str,
    ) -> Result<bool, Error> {
        self.check(observation)?;
        self.require_writable()?;
        let r: Record = super::general_range_input_json::decode(input)?;
        let source = r.source.admit(&self.document)?;
        let gap = Selection::Gap { parent: r.parent, before: r.before }.admit(&self.document)?;
        let RichSelectionKind::Gap(gap) = gap.kind() else {
            return Err(Error::Contract("text drop at a gap requires a gap"));
        };
        let effect = match r.effect {
            Effect::Move => RichTextDropEffect::Move,
            Effect::Copy => RichTextDropEffect::Copy,
        };
        let context = super::paragraphs::context(&self.codec);
        let plan = RichGapTextDropPlan::capture(
            &context,
            &self.document,
            &source,
            gap.position(),
            effect,
            &mut ClipboardNamespace::try_new(&r.prefix)?,
        )
        .map_err(|error| refusal(&error))?;
        // The plan's exact fresh nodes, read from its admitted result.
        let result: Value = serde_json::from_str(
            &self
                .codec
                .encode(plan.document().document())
                .map_err(|_| Error::Contract("text drop at a gap export"))?,
        )?;
        let nodes = plan
            .inserted()
            .iter()
            .map(|id| find(&result["root"], id.as_str()).cloned())
            .collect::<Option<Vec<_>>>()
            .ok_or(Error::Contract("text drop at a gap blocks"))?;
        let parent =
            super::apply_markdown_input_rule::parent(&self.document, gap.position().parent())?;
        let before = gap.position().before().map(|id| id.as_str().to_owned());
        let mut commands = vec![Command::InsertBlocks(InsertBlocks { parent, before, nodes })];
        if let (Some((anchor, focus)), Some(deletion)) = (plan.deletion(), plan.deletion_plan()) {
            let request = super::general_range_plan::request(
                &self.codec,
                &Selection::TextRange {
                    anchor: TextPoint::from_core(anchor)?,
                    focus: TextPoint::from_core(focus)?,
                },
                &TextFragment::empty(),
            )?;
            commands.extend(super::general_range_plan::commands(
                &self.codec,
                deletion,
                request,
                plan.floors(),
                plan.document(),
            )?);
        }
        let selection = match plan.selection() {
            Some((anchor, focus)) => SelectionUpdate::Set(Some(Selection::TextRange {
                anchor: TextPoint::from_core(anchor)?,
                focus: TextPoint::from_core(focus)?,
            })),
            None => SelectionUpdate::Map,
        };
        self.apply_with_state(commands, selection, PendingFormatsUpdate::Map)
    }
}
