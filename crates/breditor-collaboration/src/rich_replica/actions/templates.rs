//! Shared V6 merge fields and template slots (slice 19).
//!
//! A merge field is one immutable format unit: `insert_merge_field` and `set_merge_field` are
//! planned by the local session itself over the current projection (profile, laws, snapping,
//! target kinds and the styles of the range start) and lowered to the source-preserving
//! `ReplaceTextRange` causal edit, as inline math is. A concurrent edit that splits a unit is
//! repaired by the projection (the stretch shows as plain text).
//!
//! A slot is born around retained placements (`wrap_template_slot`), removed one layer at a
//! time (`unwrap_template_slot`), and each of its three properties is one writer-owned
//! register (`set_template_slot`). Concurrent edits that give two slots one name, or nest
//! slots, are repaired by the projection (the later or inner slot shows as its content).
use super::super::selection::{Selection, TextPoint};
use super::{Lowering, RangeTextRun, ReplaceTextRange};
use crate::{Error, anchor::Affinity, register::Stamp};
use breditor_core::{
    codec::{DocumentJsonCodecV2, RichFormatsJsonCodec},
    rich_content::{
        RichDocument, RichLocalSession, RichSelection, RichSelectionKind, RichTextPoint,
        actions::{
            SetTemplateSlot as CoreSet, UnwrapTemplateSlot as CoreUnwrap,
            WrapTemplateSlot as CoreWrap,
        },
    },
    session::HistoryCapacity,
};
use loro::LoroDoc;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;

const SLOT_NAME: &str = "breditor/slot-name";
const SLOT_LABEL: &str = "breditor/slot-label";
const SLOT_REQUIRED: &str = "breditor/slot-required";
/// Owned register fields of a slot's three properties.
const NAME_FIELD: &str = "slot-name";
const LABEL_FIELD: &str = "slot-label";
const REQUIRED_FIELD: &str = "slot-required";

/// Replace one text range in a paragraph, heading or section summary by one merge field unit
/// (`insert_merge_field`), or the field unit(s) the range covers (`set_merge_field`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MergeFieldEdit {
    /// Directional anchor of the replaced range (a caret inserts at a point).
    pub anchor: TextPoint,
    /// Directional focus of the replaced range.
    pub focus: TextPoint,
    /// Field name token.
    pub name: String,
    /// Display label: the unit text.
    pub label: String,
    /// Optional plain default value.
    pub default: Option<String>,
}

/// The exact local plan: the lowered edit, the caret after the unit and the pending formats.
pub(in crate::rich_replica) struct MergeFieldPlan {
    pub replace: ReplaceTextRange,
    pub document: RichDocument,
    pub caret: TextPoint,
    pub pending: Vec<Value>,
}

impl MergeFieldEdit {
    pub(super) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        ReplaceTextRange { anchor: self.anchor.clone(), focus: self.focus.clone(), runs: vec![] }
            .prepare(doc)
    }
    /// Plan with the local owner's exact semantics; `existing` selects `set_merge_field`.
    pub(in crate::rich_replica) fn plan(
        &self,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        existing: bool,
    ) -> Result<MergeFieldPlan, Error> {
        let context = super::super::paragraphs::context(codec);
        if !context.schema().supports_rich_templates() {
            return Err(Error::Contract("shared merge fields require rich language V6"));
        }
        let target =
            Selection::TextRange { anchor: self.anchor.clone(), focus: self.focus.clone() }
                .admit(document)?;
        let RichSelectionKind::TextRange { anchor, focus } = target.kind() else {
            return Err(Error::Contract("shared merge field target"));
        };
        let (anchor, focus) = (point(anchor)?, point(focus)?);
        let mut preview = RichLocalSession::try_new(
            context.clone(),
            document.clone(),
            None,
            HistoryCapacity::try_new(0)
                .map_err(|_| Error::Contract("merge field preview history"))?,
        )
        .map_err(|_| Error::Contract("merge field preview"))?;
        let snapshot = preview.snapshot();
        let outcome = if existing {
            preview.set_merge_field(
                &snapshot,
                target.kind(),
                &self.name,
                &self.label,
                self.default.as_deref(),
            )
        } else {
            preview.insert_merge_field(
                &snapshot,
                target.kind(),
                &self.name,
                &self.label,
                self.default.as_deref(),
            )
        };
        outcome.map_err(|_| Error::Contract("shared merge field admission"))?;
        let state = preview.state();
        let formats = RichFormatsJsonCodec::new(context);
        let base = state.pending_formats().ok_or(Error::Contract("merge field pending formats"))?;
        let pending: Vec<Value> = serde_json::from_str(
            &formats.encode(base).map_err(|_| Error::Contract("merge field formats"))?,
        )?;
        let field = breditor_core::rich_content::RichMergeField::try_new(
            &self.name,
            &self.label,
            self.default.as_deref(),
        )
        .map_err(|_| Error::Contract("merge field value"))?;
        let mut marked: Vec<_> = base.iter().cloned().collect();
        marked.push(field.format());
        marked.sort_by(|a, b| a.kind().as_str().cmp(b.kind().as_str()));
        let marked: Vec<Value> = serde_json::from_str(
            &formats
                .encode(
                    &breditor_core::document::FormatSet::try_from_formats(marked)
                        .map_err(|_| Error::Contract("merge field format"))?,
                )
                .map_err(|_| Error::Contract("merge field format"))?,
        )?;
        let caret = match state.selection().map(RichSelection::kind) {
            Some(RichSelectionKind::TextRange { focus, .. }) => point(focus)?,
            _ => return Err(Error::Contract("merge field caret")),
        };
        let (start, end) = super::super::range_plan::ordered(document, &anchor, &focus)?;
        let (start, end) = (start.clone(), end.clone());
        Ok(MergeFieldPlan {
            replace: ReplaceTextRange {
                anchor: start,
                focus: end,
                runs: vec![RangeTextRun { text: self.label.clone(), formats: marked }],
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
        existing: bool,
    ) -> Result<(), Error> {
        self.plan(codec, document, existing)?.replace.apply(doc, codec, document, stamp)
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

/// Wrap a complete direct-sibling flow interval in a fresh template slot.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WrapTemplateSlot {
    /// First selected flow block.
    pub first: String,
    /// Last selected flow block, inclusive and in document order.
    pub last: String,
    /// Fresh stable slot identity.
    pub wrapper: String,
    /// Slot name token, unique per document.
    pub name: String,
    /// Display label.
    pub label: String,
    /// Whether merging reports the slot when empty.
    pub required: bool,
}
impl WrapTemplateSlot {
    fn node(&self) -> Value {
        let mut node = json!({"kind":"element","type":"breditor/template-slot","entityId":null,
            "properties":{"breditor/block-id":self.wrapper,SLOT_NAME:self.name,SLOT_LABEL:self.label},
            "children":[]});
        if self.required {
            node["properties"][SLOT_REQUIRED] = json!(true);
        }
        node
    }
    pub(super) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        super::super::list_structure::retain_text(doc, &self.first)?;
        super::super::list_structure::retain_text(doc, &self.last)?;
        super::super::creation::prepare(doc, &self.node(), None, None)?;
        super::super::list_structure::prepare_v2(doc)
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
    ) -> Result<(), Error> {
        let id = super::super::paragraphs::id;
        let action = CoreWrap::capture(
            document,
            &id(&self.first)?,
            &id(&self.last)?,
            &id(&self.wrapper)?,
            &self.name,
            &self.label,
            self.required,
        )
        .map_err(|_| Error::Contract("shared template slot wrap capture"))?;
        let Some(edit) = action
            .apply(&super::super::paragraphs::context(codec), document)
            .map_err(|_| Error::Contract("shared template slot wrap admission"))?
        else {
            return Ok(());
        };
        super::super::list_structure::publish(doc, codec, document, edit.document(), stamp)
    }
}

/// Remove one template slot layer; its body blocks keep their identities.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UnwrapTemplateSlot {
    /// Existing visible slot.
    pub slot: String,
}
impl UnwrapTemplateSlot {
    pub(super) fn prepare(&self, doc: &LoroDoc, lowering: Lowering) -> Result<(), Error> {
        if lowering.marks_unwraps() {
            super::prepare_field(doc, &self.slot, super::super::model::UNWRAP_FIELD)?;
        }
        super::super::list_structure::retain_body(doc, &self.slot)?;
        super::super::list_structure::prepare_v2(doc)
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
        lowering: Lowering,
    ) -> Result<(), Error> {
        let action = CoreUnwrap::capture(document, &super::super::paragraphs::id(&self.slot)?)
            .map_err(|_| Error::Contract("shared template slot unwrap capture"))?;
        let Some(edit) = action
            .apply(&super::super::paragraphs::context(codec), document)
            .map_err(|_| Error::Contract("shared template slot unwrap admission"))?
        else {
            return Ok(());
        };
        if lowering.marks_unwraps() {
            super::super::model::mark_unwrapped(doc, &self.slot, stamp)?;
        }
        super::super::list_structure::publish(doc, codec, document, edit.document(), stamp)
    }
}

/// Replace one slot's name, label and required flag (each its own last-writer register).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetTemplateSlot {
    /// Existing slot identity.
    pub slot: String,
    /// Slot name token, unique per document.
    pub name: String,
    /// Display label.
    pub label: String,
    /// Whether merging reports the slot when empty.
    pub required: bool,
}
impl SetTemplateSlot {
    pub(super) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        for field in [NAME_FIELD, LABEL_FIELD, REQUIRED_FIELD] {
            super::prepare_field(doc, &self.slot, field)?;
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
        let action = CoreSet::capture(
            document,
            &super::super::paragraphs::id(&self.slot)?,
            &self.name,
            &self.label,
            self.required,
        )
        .map_err(|_| Error::Contract("shared template slot capture"))?;
        let Some(edit) = action
            .apply(&super::super::paragraphs::context(codec), document)
            .map_err(|_| Error::Contract("shared template slot admission"))?
        else {
            return Ok(());
        };
        use super::super::model::{Patch, write_patch};
        write_patch(doc, &self.slot, NAME_FIELD, &Patch::set(SLOT_NAME, json!(self.name)), stamp)?;
        write_patch(
            doc,
            &self.slot,
            LABEL_FIELD,
            &Patch::set(SLOT_LABEL, json!(self.label)),
            stamp,
        )?;
        let required = if self.required {
            Patch::set(SLOT_REQUIRED, json!(true))
        } else {
            Patch { sets: BTreeMap::new(), removes: vec![SLOT_REQUIRED.into()] }
        };
        write_patch(doc, &self.slot, REQUIRED_FIELD, &required, stamp)?;
        super::super::paragraphs::verify(doc, codec, edit.document())
    }
}
