//! Shared V6 cross-references (slice 20).
//!
//! A cross-reference is one immutable format unit. `insert_cross_reference` and
//! `set_cross_reference` are planned by the local session itself over the current projection
//! (profile, target, display, laws and the styles of the range start) and lowered to the
//! source-preserving `ReplaceTextRange` causal edit, as merge fields are.
//! `update_cross_references` reads the same refresh plan as the local update and rewrites only
//! the stale units, in one writer group. A concurrent edit that splits a unit is repaired by the
//! projection (the stretch shows as plain text).
use super::super::selection::{Selection, TextPoint};
use super::{RangeTextRun, ReplaceTextRange};
use crate::{Error, anchor::Affinity, register::Stamp};
use breditor_core::{
    codec::{DocumentJsonCodecV2, RichFormatsJsonCodec},
    document::{NodeRef, TextFragment},
    rich_content::{
        BlockId, RichCrossReferenceDisplay, RichCrossReferenceTarget, RichDocument,
        RichLocalSession, RichSelection, RichSelectionKind, RichTextPoint, stale_cross_references,
    },
    session::HistoryCapacity,
    state::EditorContext,
};
use loro::LoroDoc;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Replace one text range in a paragraph, heading or section summary by one cross-reference
/// unit (`insert_cross_reference`), or replace one whole selected unit
/// (`set_cross_reference`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CrossReferenceEdit {
    /// Directional anchor of the replaced range (a caret inserts at a point).
    pub anchor: TextPoint,
    /// Directional focus of the replaced range.
    pub focus: TextPoint,
    /// Stored target: `heading:<block-id>`, and under `targets-v1` also `bookmark:<name>`,
    /// `note:<note-id>` or `caption:<table-or-image-block-id>`.
    pub target: String,
    /// Stored display code: 1 is the target text, 2 its number, and under `targets-v1` 3 its
    /// page (cached) and 4 "above" or "below".
    pub display: i64,
}

/// Refresh every stale cross-reference cache in one writer group.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UpdateCrossReferences {}

fn preview(
    codec: &DocumentJsonCodecV2,
    document: &RichDocument,
) -> Result<RichLocalSession, Error> {
    let context = super::super::paragraphs::context(codec);
    if !context.schema().supports_rich_cross_references() {
        return Err(Error::Contract("shared cross-references require the opt-in V6 profile"));
    }
    RichLocalSession::try_new(
        context,
        document.clone(),
        None,
        HistoryCapacity::try_new(0).map_err(|_| Error::Contract("cross-reference preview"))?,
    )
    .map_err(|_| Error::Contract("cross-reference preview"))
}

impl CrossReferenceEdit {
    fn target(&self) -> Result<(RichCrossReferenceTarget, RichCrossReferenceDisplay), Error> {
        let target = RichCrossReferenceTarget::parse(&self.target)
            .ok_or(Error::Contract("shared cross-reference target"))?;
        let display = RichCrossReferenceDisplay::from_code(self.display)
            .ok_or(Error::Contract("shared cross-reference display"))?;
        Ok((target, display))
    }
    pub(super) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        ReplaceTextRange { anchor: self.anchor.clone(), focus: self.focus.clone(), runs: vec![] }
            .prepare(doc)
    }
    /// Plan with the local owner's exact semantics (`existing` selects `set_cross_reference`).
    pub(in crate::rich_replica) fn plan(
        &self,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        existing: bool,
    ) -> Result<ReplaceTextRange, Error> {
        let (reference, display) = self.target()?;
        let target =
            Selection::TextRange { anchor: self.anchor.clone(), focus: self.focus.clone() }
                .admit(document)?;
        let RichSelectionKind::TextRange { anchor, focus } = target.kind() else {
            return Err(Error::Contract("shared cross-reference target"));
        };
        let (anchor, focus) = (point(anchor)?, point(focus)?);
        let (start, end) = super::super::range_plan::ordered(document, &anchor, &focus)?;
        let (start, end) = (start.clone(), end.clone());
        let mut preview = preview(codec, document)?;
        let snapshot = preview.snapshot();
        preview
            .write_cross_reference(&snapshot, target.kind(), &reference, display, existing)
            .map_err(|error| {
                crate::limit_or_contract(&error, "shared cross-reference admission")
            })?;
        let state = preview.state();
        let Some(RichSelectionKind::TextRange { focus: caret, .. }) =
            state.selection().map(RichSelection::kind)
        else {
            return Err(Error::Contract("shared cross-reference caret"));
        };
        let unit = slice(
            state.document(),
            &BlockId::try_new(start.block.as_str())
                .map_err(|_| Error::Contract("shared cross-reference block"))?,
            u64::from(start.offset),
            caret.offset().get(),
        )?;
        Ok(ReplaceTextRange { anchor: start, focus: end, runs: runs(codec, &unit)? })
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
        existing: bool,
    ) -> Result<(), Error> {
        self.plan(codec, document, existing)?.apply(doc, codec, document, stamp)
    }
}

// The command carries no data; the methods keep the dispatch shape of the other commands.
#[allow(clippy::unused_self)]
impl UpdateCrossReferences {
    pub(super) fn prepare(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
    ) -> Result<(), Error> {
        preview(codec, document)?;
        let refreshes = stale_cross_references(document)
            .map_err(|_| Error::Contract("shared cross-reference refresh"))?;
        for refresh in &refreshes {
            super::super::text_flow::prepare_root(doc, refresh.block().as_str())?;
        }
        Ok(())
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
    ) -> Result<(), Error> {
        let mut preview = preview(codec, document)?;
        let refreshes = stale_cross_references(document)
            .map_err(|_| Error::Contract("shared cross-reference refresh"))?;
        if refreshes.is_empty() {
            return Ok(());
        }
        let snapshot = preview.snapshot();
        preview.update_cross_references(&snapshot).map_err(|error| {
            crate::limit_or_contract(&error, "shared cross-reference refresh admission")
        })?;
        let expected = preview.state().document().clone();
        // Later units first, so every earlier offset in the same block stays exact.
        for (index, refresh) in refreshes.iter().rev().enumerate() {
            let stamp = if index == 0 { stamp } else { Stamp::next(doc)? };
            let block = refresh.block().as_str();
            let start = u32::try_from(refresh.start()).map_err(|_| Error::Offset)?;
            let end = u32::try_from(refresh.end()).map_err(|_| Error::Offset)?;
            let point = |offset, affinity| TextPoint { block: block.into(), offset, affinity };
            super::super::text_flow::delete(doc, block, start, end - start)?;
            doc.commit();
            ReplaceTextRange {
                anchor: point(start, Affinity::After),
                focus: point(end, Affinity::Before),
                runs: runs(codec, refresh.replacement())?,
            }
            .insert(doc, block, start, stamp)?;
            doc.commit();
        }
        super::super::paragraphs::verify(doc, codec, &expected)
    }
}

fn point(value: &RichTextPoint) -> Result<TextPoint, Error> {
    Ok(TextPoint {
        block: value.block().as_str().into(),
        offset: u32::try_from(value.offset().get()).map_err(|_| Error::Offset)?,
        affinity: match value.affinity() {
            breditor_core::position::Affinity::Before => Affinity::Before,
            breditor_core::position::Affinity::After => Affinity::After,
        },
    })
}

/// The styled runs of `[start, end)` (UTF-16) in one text block of `document`.
fn slice(
    document: &RichDocument,
    block: &BlockId,
    start: u64,
    end: u64,
) -> Result<TextFragment, Error> {
    let element = document
        .block_path(block)
        .and_then(|path| document.document().node_at(path).ok())
        .and_then(NodeRef::as_element)
        .ok_or(Error::Contract("shared cross-reference block"))?;
    let mut fragment = TextFragment::empty();
    let mut offset = 0_u64;
    for run in element.children().iter().filter_map(NodeRef::as_text) {
        let mut text = String::new();
        for character in run.text().chars() {
            if (start..end).contains(&offset) {
                text.push(character);
            }
            offset += character.len_utf16() as u64;
        }
        if !text.is_empty() {
            let piece = breditor_core::document::TextRun::try_new(&text, run.formats().clone())
                .map_err(|_| Error::Contract("shared cross-reference run"))?;
            fragment = fragment
                .try_concat(&piece.into())
                .map_err(|_| Error::Contract("shared cross-reference run"))?;
        }
    }
    Ok(fragment)
}

fn runs(codec: &DocumentJsonCodecV2, fragment: &TextFragment) -> Result<Vec<RangeTextRun>, Error> {
    let context: EditorContext = super::super::paragraphs::context(codec);
    let formats = RichFormatsJsonCodec::new(context);
    fragment
        .iter()
        .map(|run| {
            let encoded = formats
                .encode(run.formats())
                .map_err(|_| Error::Contract("cross-reference format"))?;
            Ok(RangeTextRun {
                text: run.text().to_owned(),
                formats: serde_json::from_str::<Vec<Value>>(&encoded)?,
            })
        })
        .collect()
}
