//! A paste publishes only the carried note bodies its content still references.
use crate::{Error, register::Stamp};
use breditor_core::{codec::DocumentJsonCodecV2, rich_content::RichDocument};
use loro::LoroDoc;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeSet;

use super::super::{clipboard_plan, materialize, paragraphs};

/// Fresh note bodies appended to the same writer group as their clipboard payload.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PasteCarriedNotes {
    /// Fresh rich note records in clipboard order.
    pub nodes: Vec<Value>,
}

impl PasteCarriedNotes {
    pub(in crate::rich_replica) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        if self.nodes.is_empty() || !super::super::protocol::Protocol::read(doc)?.notes() {
            return Err(Error::Contract("carried notes require shared V6 note bodies"));
        }
        for note in &self.nodes {
            if note["type"] != "breditor/note" {
                return Err(Error::Contract("shared carried note kind"));
            }
            clipboard_plan::prepare(doc, note, None, None)?;
        }
        Ok(())
    }

    pub(in crate::rich_replica) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
    ) -> Result<(), Error> {
        let source = materialize::envelope(doc)?;
        let mut children = source["root"]["children"]
            .as_array()
            .cloned()
            .ok_or(Error::Contract("shared carried note document"))?;
        let mut wanted = BTreeSet::new();
        for child in &children {
            references(child, &mut wanted);
        }
        let carried = self
            .nodes
            .iter()
            .map(|node| {
                let id = node["properties"]["breditor/note-id"]
                    .as_str()
                    .ok_or(Error::Contract("shared carried note identity"))?;
                Ok((id, node))
            })
            .collect::<Result<Vec<_>, Error>>()?;
        loop {
            let count = wanted.len();
            for (id, node) in &carried {
                if wanted.contains(id) {
                    references(node, &mut wanted);
                }
            }
            if wanted.len() == count {
                break;
            }
        }
        let mut retained = carried
            .into_iter()
            .filter(|(id, _)| wanted.contains(id))
            .map(|(_, node)| node.clone())
            .collect::<Vec<_>>();
        if retained.is_empty() {
            return Ok(());
        }
        for note in &mut retained {
            clipboard_plan::author_clocks(note, stamp)?;
        }
        if let Some(container) = children.last_mut().filter(|node| node["type"] == "breditor/notes")
        {
            container["children"]
                .as_array_mut()
                .ok_or(Error::Contract("shared notes container"))?
                .extend(retained.iter().cloned());
        } else {
            let id = materialize::notes_container_id(document.id().as_str());
            children.push(json!({"kind":"element","type":"breditor/notes","entityId":null,
                "properties":{"breditor/block-id":id},"children":retained}));
        }
        let expected = clipboard_plan::admit(codec, source, children)?;
        for (ordinal, note) in retained.iter().enumerate() {
            clipboard_plan::publish(doc, note, stamp, ordinal)?;
        }
        paragraphs::verify(doc, codec, &expected)
    }
}

fn references<'a>(node: &'a Value, out: &mut BTreeSet<&'a str>) {
    if let Some(children) = node["children"].as_array() {
        for child in children {
            references(child, out);
        }
    }
    if let Some(formats) = node["formats"].as_array() {
        for format in formats.iter().filter(|format| format["type"] == "breditor/note-reference") {
            if let Some(id) = format["properties"]["breditor/note-id"].as_str() {
                out.insert(id);
            }
        }
    }
}
