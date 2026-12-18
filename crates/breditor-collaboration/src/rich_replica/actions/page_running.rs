//! Shared rich V6 slice 10: the document's running header, footer and page fields.
//!
//! The root has no block identity and its seeded properties live in the immutable binding
//! header, so the five page properties are one owned field in the root `document-fields`
//! map: each contribution is a complete patch (sets and removes of all five properties),
//! and the latest stamp wins as a whole, so concurrent edits never mix one writer's header
//! with another's first-page flag. Materialization overlays the selected patch on the root.
use crate::{Error, register::Stamp};
use breditor_core::{
    codec::DocumentJsonCodecV2,
    rich_content::{
        RICH_PAGE_RUNNING_PROPERTIES, RichDocument, RichPageRunningContent,
        actions::SetPageRunningContent as Core,
    },
};
use loro::{LoroDoc, LoroMap};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

/// Root map holding document-level owned fields (V6 slice 10).
pub(in crate::rich_replica) const DOCUMENT_FIELDS: &str = "document-fields";
/// The owned field of the running page content.
const FIELD: &str = "page-running";

/// Replace the document's running page content (`setPageRunningContent`): absent texts clear.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetPageRunningContent {
    /// Running header text, or none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub header: Option<String>,
    /// Running footer text, or none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub footer: Option<String>,
    /// Whether the first page uses the first-page texts.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub first_page_different: bool,
    /// First-page header text (only with `first_page_different`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_header: Option<String>,
    /// First-page footer text (only with `first_page_different`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_footer: Option<String>,
}

fn require_v6(doc: &LoroDoc) -> Result<(), Error> {
    if super::super::protocol::Protocol::read(doc)?.page_running() {
        Ok(())
    } else {
        Err(Error::Contract("shared page running content requires model 16"))
    }
}

fn fields(doc: &LoroDoc) -> LoroMap {
    doc.get_map(DOCUMENT_FIELDS)
}

impl SetPageRunningContent {
    /// The native content (checked against the running-text law).
    pub(in crate::rich_replica) fn content(&self) -> Result<RichPageRunningContent, Error> {
        let text = |value: &Option<String>| {
            value
                .as_deref()
                .map(breditor_core::rich_content::RichRunningText::try_new)
                .transpose()
                .map_err(|_| Error::Contract("shared running text"))
        };
        let content = RichPageRunningContent {
            header: text(&self.header)?,
            footer: text(&self.footer)?,
            first_page_different: self.first_page_different,
            first_header: text(&self.first_header)?,
            first_footer: text(&self.first_footer)?,
        };
        content.check().map_err(|_| Error::Contract("shared running content"))?;
        Ok(content)
    }
    /// The command for native content.
    pub(in crate::rich_replica) fn from_content(content: &RichPageRunningContent) -> Self {
        let text = |value: &Option<breditor_core::rich_content::RichRunningText>| {
            value.as_ref().map(|text| text.as_str().to_owned())
        };
        Self {
            header: text(&content.header),
            footer: text(&content.footer),
            first_page_different: content.first_page_different,
            first_header: text(&content.first_header),
            first_footer: text(&content.first_footer),
        }
    }
    pub(super) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        require_v6(doc)?;
        self.content()?;
        fields(doc).ensure_mergeable_map(FIELD)?;
        Ok(())
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
    ) -> Result<(), Error> {
        require_v6(doc)?;
        let content = self.content()?;
        let action = Core::capture(document, &content)
            .map_err(|_| Error::Contract("shared page running capture"))?;
        let Some(edit) = action
            .apply(&super::super::paragraphs::context(codec), document)
            .map_err(|error| crate::limit_or_contract(&error, "shared page running admission"))?
        else {
            return Ok(());
        };
        let mut sets = BTreeMap::new();
        let mut removes = vec![];
        for (name, value) in RICH_PAGE_RUNNING_PROPERTIES.iter().zip(content.property_values()) {
            let property = format!("breditor/{name}");
            match value {
                Some(value) => {
                    sets.insert(property, property_json(&value)?);
                }
                None => removes.push(property),
            }
        }
        let patch = super::super::model::Patch { sets, removes };
        crate::register::write(&fields(doc), FIELD, stamp, serde_json::to_string(&patch)?.into())?;
        super::super::paragraphs::verify(doc, codec, edit.document())
    }
}

fn property_json(value: &breditor_core::document::PropertyValue) -> Result<Value, Error> {
    if let Some(text) = value.as_string() {
        Ok(Value::String(text.to_owned()))
    } else if let Some(flag) = value.as_boolean() {
        Ok(Value::Bool(flag))
    } else {
        Err(Error::Contract("shared page running property value"))
    }
}

/// Overlay the selected page running patch on the root properties (materialization).
pub(in crate::rich_replica) fn overlay(
    doc: &LoroDoc,
    root: &mut Map<String, Value>,
) -> Result<(), Error> {
    let Some(map) =
        doc.try_get_map(loro::ContainerID::new_root(DOCUMENT_FIELDS, loro::ContainerType::Map))
    else {
        return Ok(());
    };
    let value = loro::ToJson::to_json_value(&map.get_deep_value());
    let Some(object) = value.as_object() else {
        return Err(Error::Contract("shared document fields"));
    };
    if object.keys().any(|key| key != FIELD) {
        return Err(Error::Contract("shared document field name"));
    }
    if object.is_empty() {
        return Ok(());
    }
    let properties = root
        .entry("properties")
        .or_insert_with(|| Value::Object(Map::new()))
        .as_object_mut()
        .ok_or(Error::Contract("shared root properties"))?;
    for patch in super::super::model::patches(doc, &value)? {
        for name in patch.removes.iter().chain(patch.sets.keys()) {
            if !RICH_PAGE_RUNNING_PROPERTIES
                .iter()
                .any(|known| name == &format!("breditor/{known}"))
            {
                return Err(Error::Contract("shared page running property"));
            }
        }
        for name in &patch.removes {
            properties.remove(name);
        }
        for (name, value) in patch.sets {
            properties.insert(name, value);
        }
    }
    Ok(())
}
