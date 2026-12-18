//! Shared V6 General HTML Support (slice 17): an HTML block's birth around retained placements,
//! its removal (one layer, bodies kept), and a carrier's attribute list as one writer-owned
//! register. Inline element stacks are the generic `set_format` of `breditor/html-inline`.
use super::Lowering;
use crate::{Error, register::Stamp};
use breditor_core::{
    codec::DocumentJsonCodecV2,
    rich_content::{
        RichDocument,
        actions::{
            SetHtmlAttributes as CoreSetAttributes, UnwrapHtmlBlock as CoreUnwrap,
            WrapHtmlBlock as CoreWrap,
        },
    },
};
use loro::LoroDoc;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;

/// Owned register of a carrier's attribute list.
const ATTRIBUTES_FIELD: &str = "html-attributes";
/// The stored attribute list property.
const ATTRIBUTES: &str = "breditor/html-attributes";

/// Wrap a complete direct-sibling flow interval in a fresh V6 HTML block.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WrapHtmlBlock {
    /// First selected flow block.
    pub first: String,
    /// Last selected flow block, inclusive and in document order.
    pub last: String,
    /// Fresh stable HTML block identity.
    pub wrapper: String,
    /// Sealed block element name (immutable after birth).
    pub name: String,
    /// Optional canonical attribute list at birth.
    pub attributes: Option<String>,
}
impl WrapHtmlBlock {
    fn node(&self) -> Value {
        let mut node = json!({"kind":"element","type":"breditor/html-block","entityId":null,
            "properties":{"breditor/block-id":self.wrapper,"breditor/html-name":self.name},
            "children":[]});
        if let Some(list) = &self.attributes {
            node["properties"][ATTRIBUTES] = json!(list);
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
            self.attributes.as_deref(),
        )
        .map_err(|_| Error::Contract("shared HTML block wrap capture"))?;
        let Some(edit) =
            action.apply(&super::super::paragraphs::context(codec), document).map_err(|error| {
                crate::limit_or_contract(&error, "shared HTML block wrap admission")
            })?
        else {
            return Ok(());
        };
        super::super::list_structure::publish(doc, codec, document, edit.document(), stamp)
    }
}

/// Remove one V6 HTML block layer; its body blocks keep their identities.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UnwrapHtmlBlock {
    /// Existing visible HTML block.
    pub wrapper: String,
}
impl UnwrapHtmlBlock {
    pub(super) fn prepare(&self, doc: &LoroDoc, lowering: Lowering) -> Result<(), Error> {
        if lowering.marks_unwraps() {
            super::prepare_field(doc, &self.wrapper, super::super::model::UNWRAP_FIELD)?;
        }
        super::super::list_structure::retain_body(doc, &self.wrapper)?;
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
        let action = CoreUnwrap::capture(document, &super::super::paragraphs::id(&self.wrapper)?)
            .map_err(|_| Error::Contract("shared HTML block unwrap capture"))?;
        let Some(edit) =
            action.apply(&super::super::paragraphs::context(codec), document).map_err(|error| {
                crate::limit_or_contract(&error, "shared HTML block unwrap admission")
            })?
        else {
            return Ok(());
        };
        if lowering.marks_unwraps() {
            super::super::model::mark_unwrapped(doc, &self.wrapper, stamp)?;
        }
        super::super::list_structure::publish(doc, codec, document, edit.document(), stamp)
    }
}

/// Replace (`Some`) or remove (`None`) one carrier's attribute list (last writer wins).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetHtmlAttributes {
    /// Existing carrier block identity.
    pub block: String,
    /// Canonical attribute list, or `None` to remove it.
    pub attributes: Option<String>,
}
impl SetHtmlAttributes {
    pub(super) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        super::prepare_field(doc, &self.block, ATTRIBUTES_FIELD)
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
    ) -> Result<(), Error> {
        let action = CoreSetAttributes::capture(
            document,
            &super::super::paragraphs::id(&self.block)?,
            self.attributes.as_deref(),
        )
        .map_err(|_| Error::Contract("shared HTML attributes capture"))?;
        let Some(edit) =
            action.apply(&super::super::paragraphs::context(codec), document).map_err(|error| {
                crate::limit_or_contract(&error, "shared HTML attributes admission")
            })?
        else {
            return Ok(());
        };
        let patch = match &self.attributes {
            Some(list) => super::super::model::Patch::set(ATTRIBUTES, json!(list)),
            None => super::super::model::Patch {
                sets: BTreeMap::new(),
                removes: vec![ATTRIBUTES.into()],
            },
        };
        super::super::model::write_patch(doc, &self.block, ATTRIBUTES_FIELD, &patch, stamp)?;
        super::super::paragraphs::verify(doc, codec, edit.document())
    }
}
