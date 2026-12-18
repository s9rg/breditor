//! V6 inline math insertion (slice 12c): one guarded replacement of a text range (or a selected
//! formula) by one inline math unit, with exactly the local `insertInlineMath` semantics.
//!
//! The command is planned by the local session itself (`RichLocalSession::insert_inline_math`
//! over the current projection: profile, source law, snapping, target kinds and the styles of
//! the range start), then lowered to the source-preserving `ReplaceTextRange` causal edit, which
//! verifies the complete core result before anything is kept.
use super::super::selection::{Selection, TextPoint};
use super::{RangeTextRun, ReplaceTextRange};
use crate::{Error, anchor::Affinity, register::Stamp};
use breditor_core::{
    codec::{DocumentJsonCodecV2, RichFormatsJsonCodec},
    document::FormatSet,
    rich_content::{
        RichDocument, RichLocalSession, RichSelection, RichSelectionKind, RichTextPoint,
        rich_inline_math_format,
    },
    session::HistoryCapacity,
};
use loro::LoroDoc;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Replace one text range in a paragraph, heading or section summary by one inline formula.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InsertInlineMath {
    /// Directional anchor of the replaced range (a caret inserts at a point).
    pub anchor: TextPoint,
    /// Directional focus of the replaced range.
    pub focus: TextPoint,
    /// The LaTeX source: the unit text and its one property.
    pub source: String,
}

/// The exact local plan: the lowered edit, the core result, the caret after the formula and
/// the pending typing formats (the range start's styles, never an atomic unit).
pub(in crate::rich_replica) struct InlineMathPlan {
    pub replace: ReplaceTextRange,
    pub document: RichDocument,
    pub caret: TextPoint,
    pub pending: Vec<Value>,
}

impl InsertInlineMath {
    pub(super) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        ReplaceTextRange { anchor: self.anchor.clone(), focus: self.focus.clone(), runs: vec![] }
            .prepare(doc)
    }
    pub(in crate::rich_replica) fn plan(
        &self,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
    ) -> Result<InlineMathPlan, Error> {
        let context = super::super::paragraphs::context(codec);
        if !context.schema().supports_rich_embeds() {
            return Err(Error::Contract("shared inline math requires rich language V6"));
        }
        let math = rich_inline_math_format(&self.source)
            .map_err(|_| Error::Contract("inline math source"))?;
        // Admission snaps endpoints out of existing atomic units, exactly like the local owner.
        let target =
            Selection::TextRange { anchor: self.anchor.clone(), focus: self.focus.clone() }
                .admit(document)?;
        let RichSelectionKind::TextRange { anchor, focus } = target.kind() else {
            return Err(Error::Contract("shared inline math target"));
        };
        let (anchor, focus) = (point(anchor)?, point(focus)?);
        let mut preview = RichLocalSession::try_new(
            context.clone(),
            document.clone(),
            None,
            HistoryCapacity::try_new(0)
                .map_err(|_| Error::Contract("inline math preview history"))?,
        )
        .map_err(|_| Error::Contract("inline math preview"))?;
        preview
            .insert_inline_math(&preview.snapshot(), target.kind(), &self.source)
            .map_err(|error| crate::limit_or_contract(&error, "shared inline math admission"))?;
        let state = preview.state();
        let formats = RichFormatsJsonCodec::new(context);
        let base = state.pending_formats().ok_or(Error::Contract("inline math pending formats"))?;
        let pending: Vec<Value> = serde_json::from_str(
            &formats.encode(base).map_err(|_| Error::Contract("inline math formats"))?,
        )?;
        let mut marked: Vec<_> = base.iter().cloned().collect();
        marked.push(math);
        marked.sort_by(|a, b| a.kind().as_str().cmp(b.kind().as_str()));
        let marked: Vec<Value> = serde_json::from_str(
            &formats
                .encode(
                    &FormatSet::try_from_formats(marked)
                        .map_err(|_| Error::Contract("inline math format"))?,
                )
                .map_err(|_| Error::Contract("inline math format"))?,
        )?;
        let caret = match state.selection().map(RichSelection::kind) {
            Some(RichSelectionKind::TextRange { focus, .. }) => point(focus)?,
            _ => return Err(Error::Contract("inline math caret")),
        };
        let (start, end) = super::super::range_plan::ordered(document, &anchor, &focus)?;
        let (start, end) = (start.clone(), end.clone());
        Ok(InlineMathPlan {
            replace: ReplaceTextRange {
                anchor: start,
                focus: end,
                runs: vec![RangeTextRun { text: self.source.clone(), formats: marked }],
            },
            document: state.document().clone(),
            caret,
            pending,
        })
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
    ) -> Result<(), Error> {
        self.plan(codec, document)?.replace.apply(doc, codec, document, stamp)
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
