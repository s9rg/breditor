//! Pure rich-profile compatibility over the currently visible retained forest.
//!
//! Kind choices are not retracted or coerced. Only placement candidates are
//! suspended; root escape is a real reserved occurrence, not a copied subtree.
use super::super::model;
use crate::Error;
use loro::LoroDoc;
use serde_json::{Map, Value};
use std::collections::{BTreeMap, BTreeSet};

pub(super) type Parents = BTreeMap<String, Option<String>>;
pub(super) enum Violation {
    Parent(String),
    NestedTable { table: String, path: Vec<String> },
}
enum Caption {
    Original,
    Absent,
    Selected(String),
}
struct Info {
    kind: String,
    active: bool,
    caption: Caption,
    column: Option<String>,
    columns: Option<BTreeSet<String>>,
}
pub(super) struct Grammar {
    info: BTreeMap<String, Info>,
    protocol: super::super::protocol::Protocol,
}

impl Grammar {
    pub fn read(doc: &LoroDoc, directory: &Map<String, Value>) -> Result<Self, Error> {
        let mut info = BTreeMap::new();
        for (block, raw) in directory {
            let mut kind =
                raw["type"].as_str().ok_or(Error::Contract("placement owner kind"))?.to_owned();
            let mut caption = Caption::Original;
            for patch in
                model::patches(doc, raw.get("effects").unwrap_or(&Value::Object(Map::new())))?
            {
                if let Some(value) = patch.sets.get("$type") {
                    kind = value.as_str().ok_or(Error::Contract("placement kind intent"))?.into();
                }
                if let Some(value) = patch.sets.get("$caption") {
                    caption = if value.is_null() {
                        Caption::Absent
                    } else {
                        Caption::Selected(
                            value
                                .as_str()
                                .ok_or(Error::Contract("placement caption intent"))?
                                .to_owned(),
                        )
                    };
                }
            }
            let active = model::born(doc, raw)? && !model::any_deleted(doc, raw.get("deletions"))?;
            let column = if kind == "breditor/table-cell" {
                let identity: Value = serde_json::from_str(
                    raw["identity"].as_str().ok_or(Error::Contract("cell identity"))?,
                )?;
                Some(
                    identity["breditor/column-id"]
                        .as_str()
                        .ok_or(Error::Contract("cell column"))?
                        .to_owned(),
                )
            } else {
                None
            };
            let columns = if active && kind == "breditor/table" {
                Some(
                    super::super::column_order::visible(doc, block)?
                        .into_iter()
                        .map(|(column, _)| column)
                        .collect(),
                )
            } else {
                None
            };
            info.insert(block.clone(), Info { kind, active, caption, column, columns });
        }
        Ok(Self { info, protocol: super::super::protocol::Protocol::read(doc)? })
    }
    pub fn violation(&self, parents: &Parents) -> Result<Option<Violation>, Error> {
        for (block, parent) in parents {
            if !self.visible(block, parents)? {
                continue;
            }
            let kind = &self.get(block)?.kind;
            let parent_kind = parent
                .as_deref()
                .map(|id| self.get(id).map(|value| value.kind.as_str()))
                .transpose()?;
            if !allows(self.protocol, parent_kind, kind) {
                return Ok(Some(Violation::Parent(block.clone())));
            }
            if kind == "breditor/table" {
                // V6 slice 5: one enclosing table is admitted; older models admit none.
                let admitted = if self.protocol.list_markers() {
                    breditor_core::rich_content::RICH_TABLE_NESTING_LIMIT - 1
                } else {
                    0
                };
                let mut enclosing = 0;
                let mut path = vec![block.clone()];
                let mut next = parent.as_deref();
                while let Some(parent) = next {
                    if self.get(parent)?.kind == "breditor/table" {
                        if enclosing == admitted {
                            return Ok(Some(Violation::NestedTable { table: block.clone(), path }));
                        }
                        enclosing += 1;
                    }
                    path.push(parent.to_owned());
                    next = parents.get(parent).and_then(Option::as_deref);
                }
            }
        }
        Ok(None)
    }
    fn get(&self, block: &str) -> Result<&Info, Error> {
        self.info.get(block).ok_or(Error::Contract("placement grammar owner"))
    }
    fn visible(&self, block: &str, parents: &Parents) -> Result<bool, Error> {
        let mut next = block;
        let mut seen = BTreeSet::new();
        loop {
            if !seen.insert(next) {
                return Err(Error::Contract("placement grammar cycle"));
            }
            if !self.get(next)?.active {
                return Ok(false);
            }
            if let Some(column) = &self.get(next)?.column {
                let table = parents
                    .get(next)
                    .and_then(Option::as_ref)
                    .and_then(|row| parents.get(row))
                    .and_then(Option::as_ref);
                if table
                    .and_then(|table| self.info.get(table))
                    .and_then(|info| info.columns.as_ref())
                    .is_none_or(|columns| !columns.contains(column))
                {
                    return Ok(false);
                }
            }
            match parents.get(next) {
                Some(Some(parent)) => {
                    match &self.get(parent)?.caption {
                        Caption::Original => {}
                        Caption::Selected(chosen) if chosen == next => {}
                        Caption::Absent | Caption::Selected(_) => return Ok(false),
                    }
                    next = parent;
                }
                Some(None) => return Ok(true),
                None => return Ok(false),
            }
        }
    }
}

fn allows(protocol: super::super::protocol::Protocol, parent: Option<&str>, kind: &str) -> bool {
    if kind == "breditor/whiteboard" {
        return protocol.whiteboards()
            && matches!(
                parent,
                None | Some(
                    "breditor/blockquote"
                        | "breditor/details"
                        | "breditor/html-block"
                        | "breditor/template-slot"
                )
            );
    }
    if kind == "breditor/whiteboard-object" {
        return protocol.whiteboards() && parent == Some("breditor/whiteboard");
    }
    // V4: a page break lives only directly below the document; a section admits its
    // summary plus V4 flow; a table admits rows plus its (trailing) caption paragraph.
    // Child order and multiplicity are normalized by the projection, not placement.
    if protocol.root_only(kind) {
        return parent.is_none();
    }
    // V6: the document title lives only directly below the document; projection keeps
    // the first one first.
    if kind == "breditor/document-title" {
        return protocol.document_title() && parent.is_none();
    }
    // V6 slice 18: a note is placed at the root (the projection gathers the notes into the
    // trailing container); its body is a quote's flow without tables.
    if protocol.notes() {
        if kind == "breditor/note" {
            return parent.is_none();
        }
        if parent == Some("breditor/note") {
            return kind != "breditor/table" && protocol.flow(kind);
        }
    }
    if protocol.v4() {
        match parent {
            Some("breditor/details") => {
                return kind == "breditor/details-summary" || protocol.flow(kind);
            }
            Some("breditor/table") => {
                return kind == "breditor/table-row" || kind == "breditor/paragraph";
            }
            _ => {}
        }
    }
    if protocol.structural() {
        match parent {
            Some(
                "breditor/blockquote"
                | "breditor/task-item"
                | "breditor/html-block"
                | "breditor/template-slot"
                | "breditor/note",
            ) => {
                return protocol.flow(kind);
            }
            Some("breditor/task-list") => return kind == "breditor/task-item",
            _ => {}
        }
    }
    match parent {
        None | Some("breditor/list-item") => protocol.flow(kind),
        // V6 slice 5: a cell admits a table; the nesting depth is checked by `violation`.
        Some("breditor/table-cell") => {
            (kind != "breditor/table" || protocol.list_markers()) && protocol.flow(kind)
        }
        Some("breditor/image") => kind == "breditor/paragraph",
        Some("breditor/table") => kind == "breditor/table-row",
        Some("breditor/table-row") => kind == "breditor/table-cell",
        Some("breditor/bullet-list" | "breditor/ordered-list") => kind == "breditor/list-item",
        _ => false,
    }
}
