//! Guarded semantic clipboard reads and paste planning through the original Rust clipboard codec.
use super::{
    Command, PendingFormatsUpdate, RichReplica, SelectionUpdate, SharedObservation,
    actions::{PasteBlocks, PasteCarriedNotes, RangeTextRun, ReplaceTextRange},
    carried_notes::paste_commands,
    selection::{Selection, TextPoint},
};
use crate::{Error, anchor::Affinity};
use breditor_core::{
    codec::RichClipboardJsonCodec,
    rich_content::{RichClipboardFragment, RichClipboardIdAllocator, RichClipboardKind},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

/// Frozen clipboard data; the host writes system MIME types only after this read succeeds.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardContent {
    /// Original bounded semantic clipboard envelope, not a causal update/history backup.
    pub rich_json: String,
    /// Exact Unicode fallback, with source-cell partition newlines.
    pub plain_text: String,
}
/// Explicit paste policy: no implicit crop, whole-node replacement or coordinate inference.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum PasteTarget {
    /// Replace the current text range with the clipboard's complete inline formats.
    Text,
    /// Replace the current merge-closed grid, requiring exactly matching dimensions.
    Grid,
    /// Insert whole rich blocks at an explicit stable flow position.
    Flow {
        /// Existing cell/list-item, or document root.
        parent: Option<String>,
        /// Existing direct child, or append.
        before: Option<String>,
    },
    /// Put an inline (text) clipboard at the selected gap as one fresh paragraph
    /// keeping its formats, caret at its end (`docs/RICH_GAP_CURSOR.md`). A flow
    /// clipboard at a gap uses `Flow` with the gap's position.
    Gap {
        /// Fresh paragraph block ID.
        paragraph: String,
    },
}
impl RichReplica {
    /// Copy the exact selected semantic content without changing content, UI, redo or observation.
    /// # Errors
    /// Rejects stale/foreign guards before selection/clipboard admission; a caret copies nothing.
    pub fn copy_clipboard_guarded(
        &self,
        observation: &SharedObservation,
    ) -> Result<Option<ClipboardContent>, Error> {
        self.check(observation)?;
        let Some(selection) = self.selection()? else {
            return Ok(None);
        };
        let context = super::paragraphs::context(&self.codec);
        let Some(fragment) = RichClipboardFragment::copy_selection(
            &context,
            &self.document,
            &selection.admit(&self.document)?,
        )
        .map_err(|_| Error::Contract("shared clipboard capture"))?
        else {
            return Ok(None);
        };
        Ok(Some(ClipboardContent {
            rich_json: RichClipboardJsonCodec::new(context)
                .encode(&fragment)
                .map_err(|_| Error::Contract("shared clipboard encoding"))?,
            plain_text: fragment
                .plain_text()
                .map_err(|_| Error::Contract("shared clipboard plain text"))?,
        }))
    }
    /// Re-key admitted semantic content, then publish one exact writer-local history group.
    /// Allocations belong to the host and remain consumed on failure. Asset references do not change.
    /// # Errors
    /// Rejects a stale observation before decoding/allocation, wrong kind/shape, reused IDs or limits.
    pub fn paste_clipboard_guarded(
        &mut self,
        observation: &SharedObservation,
        input: &str,
        target: PasteTarget,
        allocator: &mut dyn RichClipboardIdAllocator,
    ) -> Result<bool, Error> {
        self.check(observation)?;
        self.require_writable()?;
        let context = super::paragraphs::context(&self.codec);
        let fragment = RichClipboardJsonCodec::new(context.clone())
            .decode(input)
            .map_err(|_| Error::Contract("shared clipboard decoding"))?;
        let (fragment, carried) = self.split_clipboard_notes(&fragment, allocator)?;
        match target {
            PasteTarget::Gap { paragraph } => {
                fragment
                    .text_fragment(&context)
                    .map_err(|_| Error::Contract("shared inline clipboard kind"))?;
                let raw: Value = serde_json::from_str(
                    &self
                        .codec
                        .encode(fragment.document().document())
                        .map_err(|_| Error::Contract("clipboard text encoding"))?,
                )?;
                let runs = raw["root"]["children"][0]["children"]
                    .as_array()
                    .ok_or(Error::Contract("clipboard inline runs"))?;
                self.paste_runs_at_gap(&paragraph, runs, carried)
            }
            PasteTarget::Text => {
                fragment
                    .text_fragment(&context)
                    .map_err(|_| Error::Contract("shared inline clipboard kind"))?;
                let raw: Value = serde_json::from_str(
                    &self
                        .codec
                        .encode(fragment.document().document())
                        .map_err(|_| Error::Contract("clipboard text encoding"))?,
                )?;
                let runs = raw["root"]["children"][0]["children"]
                    .as_array()
                    .ok_or(Error::Contract("clipboard inline runs"))?
                    .iter()
                    .map(|run| {
                        Ok(RangeTextRun {
                            text: run["text"]
                                .as_str()
                                .ok_or(Error::Contract("clipboard text"))?
                                .into(),
                            formats: run["formats"]
                                .as_array()
                                .ok_or(Error::Contract("clipboard formats"))?
                                .clone(),
                        })
                    })
                    .collect::<Result<Vec<_>, Error>>()?;
                self.paste_inline(runs, carried)
            }
            PasteTarget::Flow { parent, before } => {
                let nodes = self.fresh_clipboard_nodes(&fragment, allocator)?;
                self.apply_with_state(
                    paste_commands(
                        Command::PasteBlocks(PasteBlocks { parent, before, nodes }),
                        carried,
                    ),
                    SelectionUpdate::Map,
                    PendingFormatsUpdate::Set(None),
                )
            }
            PasteTarget::Grid => {
                if fragment.kind() != RichClipboardKind::Grid {
                    return Err(Error::Contract("shared grid clipboard kind"));
                }
                let (anchor, focus) = super::clipboard_grid::targets(self)?;
                let nodes = self.fresh_clipboard_nodes(&fragment, allocator)?;
                let table = nodes.first().ok_or(Error::Contract("shared clipboard table"))?;
                self.apply_with_state(
                    paste_commands(
                        Command::PasteTableCells(super::clipboard_grid::draft(
                            table, anchor, focus,
                        )?),
                        carried,
                    ),
                    SelectionUpdate::Map,
                    PendingFormatsUpdate::Set(None),
                )
            }
        }
    }
    fn paste_inline(
        &mut self,
        runs: Vec<RangeTextRun>,
        notes: Option<PasteCarriedNotes>,
    ) -> Result<bool, Error> {
        let Some(Selection::TextRange { anchor, focus }) = self.selection()? else {
            return Err(Error::Contract("inline paste requires text selection"));
        };
        let (start, _) = super::range_plan::ordered(&self.document, &anchor, &focus)?;
        // V6 inline exceptions: a paste at or inside a named span joins it, like typing.
        let runs = runs
            .into_iter()
            .map(|run| RangeTextRun {
                formats: self.inward_range_formats(start, run.formats),
                text: run.text,
            })
            .collect::<Vec<_>>();
        let length = runs.iter().try_fold(0_u32, |sum, run| {
            sum.checked_add(
                u32::try_from(run.text.encode_utf16().count()).map_err(|_| Error::Offset)?,
            )
            .ok_or(Error::Offset)
        })?;
        let next = TextPoint {
            block: start.block.clone(),
            offset: start.offset.checked_add(length).ok_or(Error::Offset)?,
            affinity: Affinity::After,
        };
        self.apply_with_state(
            paste_commands(
                Command::ReplaceTextRange(ReplaceTextRange { anchor, focus, runs }),
                notes,
            ),
            SelectionUpdate::Set(Some(Selection::TextRange { anchor: next.clone(), focus: next })),
            PendingFormatsUpdate::Set(None),
        )
    }
    /// Fresh nodes for content pasted into this document: a V6 template slot whose name the
    /// document already holds keeps only its content (the local `flow_drafts_for` rule).
    pub(super) fn fresh_clipboard_nodes(
        &self,
        fragment: &RichClipboardFragment,
        allocator: &mut dyn RichClipboardIdAllocator,
    ) -> Result<Vec<Value>, Error> {
        let fresh = self.rekey_clipboard_flow(fragment, allocator)?;
        self.clipboard_flow_nodes(&fresh)
    }

    /// Fresh nodes for content that replaces this whole document (a version restore): every
    /// slot keeps its name.
    pub(super) fn fresh_replacement_nodes(
        &self,
        fragment: &RichClipboardFragment,
        allocator: &mut dyn RichClipboardIdAllocator,
    ) -> Result<Vec<Value>, Error> {
        let fresh = self.rekey_clipboard(fragment, None, allocator)?;
        self.clipboard_flow_nodes(&fresh)
    }

    pub(super) fn rekey_clipboard_flow(
        &self,
        fragment: &RichClipboardFragment,
        allocator: &mut dyn RichClipboardIdAllocator,
    ) -> Result<RichClipboardFragment, Error> {
        self.rekey_clipboard(fragment, Some(&self.document), allocator)
    }

    fn rekey_clipboard(
        &self,
        fragment: &RichClipboardFragment,
        target: Option<&breditor_core::rich_content::RichDocument>,
        allocator: &mut dyn RichClipboardIdAllocator,
    ) -> Result<RichClipboardFragment, Error> {
        if fragment.kind() == RichClipboardKind::Text {
            return Err(Error::Contract("shared flow clipboard kind"));
        }
        let context = super::paragraphs::context(&self.codec);
        match target {
            Some(target) => fragment.rekeyed_for(&context, target, allocator),
            None => fragment.rekeyed(&context, allocator),
        }
        .map_err(|_| Error::Contract("shared clipboard allocation"))
    }

    pub(super) fn clipboard_flow_nodes(
        &self,
        fresh: &RichClipboardFragment,
    ) -> Result<Vec<Value>, Error> {
        let raw: Value = serde_json::from_str(
            &self
                .codec
                .encode(fresh.document().document())
                .map_err(|_| Error::Contract("shared fresh clipboard export"))?,
        )?;
        let mut nodes = raw["root"]["children"]
            .as_array()
            .cloned()
            .ok_or(Error::Contract("shared fresh clipboard root"))?;
        // A V6 title only stays a title in a whole-document replacement (the local
        // `flow_drafts` rule): pasted flow carries it as an ordinary level-1 heading.
        for node in &mut nodes {
            if node["type"] == super::v4_projection::TITLE {
                node["type"] = json!("breditor/heading");
                node["properties"]["breditor/level"] = json!(1);
            }
        }
        Ok(nodes)
    }
}
