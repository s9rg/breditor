//! Shared V4 block-field commands: ordered-list numbering, bookmarks (set, clear and
//! link-preserving rename) and section open state.
//!
//! Each command owns only its own independently replicated field
//! (`property:breditor/list-style`, `property:breditor/list-reversed`,
//! `property:breditor/bookmark`, `property:breditor/details-open`), so concurrent edits
//! of different fields merge and the same field resolves by the existing deterministic
//! register order (highest causal stamp wins). The native V4 action is always captured
//! and admitted first against the basis, so the shared command has exactly the local
//! semantics and errors, and the published projection is compared with the native
//! result. One command (or one rename) is one writer-local history group.
use super::SetFormat;
use crate::{Error, register::Stamp};
use breditor_core::{
    codec::DocumentJsonCodecV2,
    rich_content::{
        RichBookmarkError, RichBookmarkName, RichBulletStyle, RichDocument, RichLayoutChange,
        RichListNumberStyle, RichListNumberingPatch,
        actions::{
            RichActionError, SetBookmark as CoreSetBookmark, SetBulletStyle as CoreSetBulletStyle,
            SetDetailsOpen as CoreSetDetailsOpen, SetListItemValue as CoreSetListItemValue,
            SetListNumbering as CoreSetListNumbering,
        },
    },
};
use loro::LoroDoc;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;

const LIST_STYLE: &str = "breditor/list-style";
const LIST_REVERSED: &str = "breditor/list-reversed";
const BULLET_STYLE: &str = "breditor/bullet-style";
const ITEM_VALUE: &str = "breditor/list-item-value";
const LIST_LEGAL: &str = "breditor/list-legal";
const BOOKMARK: &str = "breditor/bookmark";
const DETAILS_OPEN: &str = "breditor/details-open";
const LINK: &str = "breditor-inline/link";
const HREF: &str = "breditor-inline/href";
const NEW_WINDOW: &str = "breditor-inline/new-window";

fn field(property: &str) -> String {
    format!("property:{property}")
}
fn prepare(doc: &LoroDoc, block: &str, property: &str) -> Result<(), Error> {
    super::prepare_field(doc, block, &field(property))
}
/// Write one owned optional property: `Some` sets it, `None` removes it.
fn write(
    doc: &LoroDoc,
    block: &str,
    property: &str,
    value: Option<Value>,
    stamp: Stamp,
) -> Result<(), Error> {
    let patch = value.map_or_else(
        || super::super::model::Patch { sets: BTreeMap::new(), removes: vec![property.into()] },
        |value| super::super::model::Patch::set(property, value),
    );
    super::super::model::write_patch(doc, block, &field(property), &patch, stamp)
}
fn require_v4(doc: &LoroDoc) -> Result<(), Error> {
    if super::super::protocol::Protocol::read(doc)?.v4() {
        Ok(())
    } else {
        Err(Error::Contract("shared V4 block field requires model 14"))
    }
}
/// A present field must hold its value; an explicit `null` is not a synonym for keep.
fn present<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<bool>, D::Error> {
    bool::deserialize(d).map(Some)
}
/// Whether this replica's language admits the V6 list markers and legal numbering.
fn markers(doc: &LoroDoc) -> Result<bool, Error> {
    Ok(super::super::protocol::Protocol::read(doc)?.list_markers())
}
fn require_markers(doc: &LoroDoc) -> Result<(), Error> {
    if markers(doc)? {
        Ok(())
    } else {
        Err(Error::Contract("shared list marker requires model 16"))
    }
}
/// Map a native bookmark failure to a stable, payload-free shared error.
fn bookmark_error(error: &RichActionError) -> Error {
    match error {
        RichActionError::Bookmark(RichBookmarkError::Duplicate) => {
            Error::Contract("shared bookmark name is already used in this document")
        }
        RichActionError::Bookmark(RichBookmarkError::Missing) => {
            Error::Contract("shared bookmark does not exist")
        }
        RichActionError::Bookmark(RichBookmarkError::Target) => {
            Error::Contract("shared bookmark requires a paragraph, heading or code block")
        }
        _ => Error::Contract("shared bookmark admission"),
    }
}
fn name(value: &str) -> Result<RichBookmarkName, Error> {
    RichBookmarkName::try_new(value).map_err(|_| Error::Contract("shared bookmark name grammar"))
}

/// One explicit numbering-style intent: keep, clear (host default) or one closed token.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum ListStyleChange {
    /// Keep the observed style.
    Keep,
    /// Remove the explicit style (the host/user-agent default).
    Clear,
    /// `decimal`, `lower-alpha`, `upper-alpha`, `lower-roman` or `upper-roman`; shared V6
    /// also admits `decimal-leading-zero`.
    Set(String),
}

/// Set V4 ordered-list marker style and/or counting order on one ordered list.
///
/// `start` is the list's existing paired kind/start field: change it with
/// [`super::SetListKind`] in the same group so both are one Undo step.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetListNumbering {
    /// Stable ordered-list block identity.
    pub list: String,
    /// Style intent.
    pub style: ListStyleChange,
    /// `Some(true)` reverses, `Some(false)` removes reversal, `None` keeps (explicit null).
    #[serde(deserialize_with = "Option::deserialize")]
    pub reversed: Option<bool>,
    /// Shared V6 only: `Some(true)` stores legal multi-level numbering, `Some(false)` removes
    /// it, `None` (omitted) keeps it. Never serialized when absent, so V4/V5 journal bytes stay exact.
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub legal: Option<bool>,
}
impl SetListNumbering {
    fn patch(&self, markers: bool) -> Result<RichListNumberingPatch, Error> {
        let style = match &self.style {
            ListStyleChange::Keep => RichLayoutChange::Keep,
            ListStyleChange::Clear => RichLayoutChange::Clear,
            ListStyleChange::Set(token) => RichLayoutChange::Set(
                RichListNumberStyle::from_token(token)
                    .and_then(|style| style.admit(markers).ok())
                    .ok_or(Error::Contract("shared list numbering style token"))?,
            ),
        };
        if self.legal.is_some() && !markers {
            return Err(Error::Contract("shared list marker requires model 16"));
        }
        RichListNumberingPatch::try_with_legal(style, self.reversed, None, self.legal)
            .map_err(|_| Error::Contract("shared list numbering intent"))
    }
    pub(super) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        require_v4(doc)?;
        prepare(doc, &self.list, LIST_STYLE)?;
        prepare(doc, &self.list, LIST_REVERSED)?;
        if self.legal.is_some() {
            prepare(doc, &self.list, LIST_LEGAL)?;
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
        let patch = self.patch(markers(doc)?)?;
        let action = CoreSetListNumbering::capture(
            document,
            &super::super::paragraphs::id(&self.list)?,
            &patch,
        )
        .map_err(|_| Error::Contract("shared list numbering capture"))?;
        let Some(edit) = action
            .apply(&super::super::paragraphs::context(codec), document)
            .map_err(|error| crate::limit_or_contract(&error, "shared list numbering admission"))?
        else {
            return Ok(());
        };
        match patch.style() {
            RichLayoutChange::Keep => {}
            RichLayoutChange::Clear => write(doc, &self.list, LIST_STYLE, None, stamp)?,
            RichLayoutChange::Set(style) => {
                write(doc, &self.list, LIST_STYLE, Some(json!(style.code())), stamp)?;
            }
        }
        if let Some(reversed) = patch.reversed() {
            write(doc, &self.list, LIST_REVERSED, reversed.then_some(Value::Bool(true)), stamp)?;
        }
        if let Some(legal) = patch.legal() {
            write(doc, &self.list, LIST_LEGAL, legal.then_some(Value::Bool(true)), stamp)?;
        }
        super::super::paragraphs::verify(doc, codec, edit.document())
    }
}

/// Shared V6: set or clear (`None`) one bullet list's stored marker (owned field).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetBulletStyle {
    /// Stable bullet-list block identity.
    pub list: String,
    /// `disc`, `circle` or `square`, or an explicit null to clear.
    #[serde(deserialize_with = "Option::deserialize")]
    pub style: Option<String>,
}
impl SetBulletStyle {
    pub(super) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        require_markers(doc)?;
        prepare(doc, &self.list, BULLET_STYLE)
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
    ) -> Result<(), Error> {
        require_markers(doc)?;
        let style = self
            .style
            .as_deref()
            .map(|token| {
                RichBulletStyle::from_token(token)
                    .ok_or(Error::Contract("shared bullet style token"))
            })
            .transpose()?;
        let action = CoreSetBulletStyle::capture(
            document,
            &super::super::paragraphs::id(&self.list)?,
            style,
        )
        .map_err(|_| Error::Contract("shared bullet style capture"))?;
        let Some(edit) = action
            .apply(&super::super::paragraphs::context(codec), document)
            .map_err(|error| crate::limit_or_contract(&error, "shared bullet style admission"))?
        else {
            return Ok(());
        };
        write(doc, &self.list, BULLET_STYLE, style.map(|style| json!(style.code())), stamp)?;
        super::super::paragraphs::verify(doc, codec, edit.document())
    }
}

/// Shared V6: set or clear (`None`) one list item's explicit ordinal (owned field).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetListItemValue {
    /// Stable list-item block identity.
    pub item: String,
    /// Positive ordinal, or an explicit null to clear.
    #[serde(deserialize_with = "Option::deserialize")]
    pub value: Option<u32>,
}
impl SetListItemValue {
    pub(super) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        require_markers(doc)?;
        prepare(doc, &self.item, ITEM_VALUE)
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
    ) -> Result<(), Error> {
        require_markers(doc)?;
        let action = CoreSetListItemValue::capture(
            document,
            &super::super::paragraphs::id(&self.item)?,
            self.value,
        )
        .map_err(|_| Error::Contract("shared list item value capture"))?;
        let Some(edit) =
            action.apply(&super::super::paragraphs::context(codec), document).map_err(|error| {
                crate::limit_or_contract(&error, "shared list item value admission")
            })?
        else {
            return Ok(());
        };
        write(doc, &self.item, ITEM_VALUE, self.value.map(|value| json!(value)), stamp)?;
        super::super::paragraphs::verify(doc, codec, edit.document())
    }
}

/// Set, replace or clear (`None`) one text block's bookmark; links are never rewritten.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetBookmark {
    /// Stable paragraph, heading or code-block identity.
    pub block: String,
    /// Bookmark name (`[A-Za-z][A-Za-z0-9_-]{0,63}`), or an explicit null to clear.
    #[serde(deserialize_with = "Option::deserialize")]
    pub name: Option<String>,
}
impl SetBookmark {
    pub(super) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        require_v4(doc)?;
        super::super::creation::activate_text(doc, &self.block)?;
        prepare(doc, &self.block, BOOKMARK)
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
    ) -> Result<(), Error> {
        let name = self.name.as_deref().map(name).transpose()?;
        let action = CoreSetBookmark::capture(
            document,
            &super::super::paragraphs::id(&self.block)?,
            name.as_ref(),
        )
        .map_err(|error| bookmark_error(&error))?;
        let Some(edit) = action
            .apply(&super::super::paragraphs::context(codec), document)
            .map_err(|error| bookmark_error(&error))?
        else {
            return Ok(());
        };
        write(doc, &self.block, BOOKMARK, self.name.as_ref().map(|name| json!(name)), stamp)?;
        super::super::paragraphs::verify(doc, codec, edit.document())
    }
}

/// Rename bookmark `from` to `to` and retarget every same-window `#from` link in every
/// text block to `#to`, in one group (the native link-preserving rename). A V6 inline
/// anchor `from` is renamed on every stretch it marks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RenameBookmark {
    /// Existing bookmark name.
    pub from: String,
    /// New, unused bookmark name.
    pub to: String,
}

/// One maximal run of an internal link to `target` in one text block (UTF-16).
struct LinkRun {
    block: String,
    offset: u32,
    length: u32,
}
fn link_target(format: &Value) -> Option<&str> {
    (format["type"] == LINK && format["properties"][NEW_WINDOW] == false)
        .then(|| format["properties"][HREF].as_str())
        .flatten()
}
fn link_runs(document: &Value, target: &str) -> Result<Vec<LinkRun>, Error> {
    format_runs(document, &|format| link_target(format) == Some(target))
}
/// Maximal runs of the V6 inline bookmark anchor `name` (one per stretch).
fn anchor_runs(document: &Value, name: &str) -> Result<Vec<LinkRun>, Error> {
    format_runs(document, &|format| {
        format["type"] == ANCHOR && format["properties"][ANCHOR_NAME] == name
    })
}
/// Each distinct `bookmark:from` cross-reference literal, with its `bookmark:to` replacement.
fn reference_literals(document: &Value, from: &str, to: &str) -> Vec<(Value, Value)> {
    fn visit(node: &Value, target: &str, out: &mut Vec<Value>) {
        for child in node["children"].as_array().into_iter().flatten() {
            if child["kind"] == "element" {
                visit(child, target, out);
                continue;
            }
            for format in child["formats"].as_array().into_iter().flatten() {
                if format["type"] == "breditor/cross-reference"
                    && format["properties"]["breditor/xref-target"] == target
                    && !out.contains(format)
                {
                    out.push(format.clone());
                }
            }
        }
    }
    let mut literals = Vec::new();
    visit(&document["root"], &format!("bookmark:{from}"), &mut literals);
    literals
        .into_iter()
        .map(|literal| {
            let mut renamed = literal.clone();
            renamed["properties"]["breditor/xref-target"] = json!(format!("bookmark:{to}"));
            (literal, renamed)
        })
        .collect()
}
const ANCHOR: &str = breditor_core::rich_content::RICH_BOOKMARK_ANCHOR_FORMAT;
const ANCHOR_NAME: &str = breditor_core::rich_content::RICH_BOOKMARK_ANCHOR_NAME_PROPERTY;
fn format_runs(document: &Value, matches: &dyn Fn(&Value) -> bool) -> Result<Vec<LinkRun>, Error> {
    fn visit(
        node: &Value,
        matches: &dyn Fn(&Value) -> bool,
        out: &mut Vec<LinkRun>,
    ) -> Result<(), Error> {
        let Some(children) = node["children"].as_array() else { return Ok(()) };
        let block = node["properties"]["breditor/block-id"].as_str();
        let mut offset = 0_u32;
        for child in children {
            if child["kind"] == "element" {
                visit(child, matches, out)?;
                continue;
            }
            let length =
                u32::try_from(child["text"].as_str().unwrap_or_default().encode_utf16().count())
                    .map_err(|_| Error::Offset)?;
            let linked =
                child["formats"].as_array().is_some_and(|formats| formats.iter().any(matches));
            if linked && let Some(block) = block {
                match out.last_mut() {
                    Some(run) if run.block == block && run.offset + run.length == offset => {
                        run.length += length;
                    }
                    _ => out.push(LinkRun { block: block.into(), offset, length }),
                }
            }
            offset = offset.checked_add(length).ok_or(Error::Offset)?;
        }
        Ok(())
    }
    let mut out = vec![];
    visit(&document["root"], matches, &mut out)?;
    Ok(out)
}
fn document_json(codec: &DocumentJsonCodecV2, document: &RichDocument) -> Result<Value, Error> {
    Ok(serde_json::from_str(
        &codec
            .encode(document.document())
            .map_err(|_| Error::Contract("shared bookmark basis encoding"))?,
    )?)
}
fn holder(document: &Value, name: &str) -> Option<String> {
    fn visit(node: &Value, name: &str) -> Option<String> {
        if node["properties"][BOOKMARK] == name {
            return node["properties"]["breditor/block-id"].as_str().map(str::to_owned);
        }
        node["children"].as_array()?.iter().find_map(|child| visit(child, name))
    }
    visit(&document["root"], name)
}
impl RenameBookmark {
    pub(super) fn prepare(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
    ) -> Result<(), Error> {
        require_v4(doc)?;
        let basis = document_json(codec, document)?;
        // A V6 inline anchor is renamed on its stretches; a block bookmark on its block.
        let anchors = anchor_runs(&basis, &self.from)?;
        if anchors.is_empty() {
            let block = holder(&basis, &self.from)
                .ok_or(Error::Contract("shared bookmark does not exist"))?;
            prepare(doc, &block, BOOKMARK)?;
        }
        for run in anchors.iter().chain(&link_runs(&basis, &format!("#{}", self.from))?) {
            super::super::text_flow::prepare_root(doc, &run.block)?;
        }
        for (literal, _) in reference_literals(&basis, &self.from, &self.to) {
            for run in format_runs(&basis, &|format| *format == literal)? {
                super::super::text_flow::prepare_root(doc, &run.block)?;
            }
        }
        Ok(())
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
        ordinal: usize,
    ) -> Result<(), Error> {
        let (from, to) = (name(&self.from)?, name(&self.to)?);
        let action =
            CoreSetBookmark::rename(document, &from, &to).map_err(|e| bookmark_error(&e))?;
        let Some(edit) = action
            .apply(&super::super::paragraphs::context(codec), document)
            .map_err(|error| bookmark_error(&error))?
        else {
            return Ok(());
        };
        let basis = document_json(codec, document)?;
        let anchors = anchor_runs(&basis, &self.from)?;
        if anchors.is_empty() {
            let block = holder(&basis, &self.from)
                .ok_or(Error::Contract("shared bookmark does not exist"))?;
            write(doc, &block, BOOKMARK, Some(json!(self.to)), stamp)?;
        }
        // Flow interval resolution reads committed contributions only.
        doc.commit();
        let anchor = json!({"type":ANCHOR,"properties":{ANCHOR_NAME:self.to}});
        for LinkRun { block, offset, length } in anchors {
            SetFormat { block, offset, length, format: anchor.clone(), enabled: true }
                .apply(doc, stamp, ordinal)?;
            doc.commit();
        }
        let format = json!({"type":LINK,"properties":{HREF:to.link_target(),NEW_WINDOW:false}});
        for run in link_runs(&basis, &from.link_target())? {
            let LinkRun { block, offset, length } = run;
            SetFormat { block, offset, length, format: format.clone(), enabled: true }
                .apply(doc, stamp, ordinal)?;
            doc.commit();
        }
        // Slice 20: `bookmark:from` cross-references follow the rename, keeping display and cache.
        for (literal, renamed) in reference_literals(&basis, &self.from, &self.to) {
            for run in format_runs(&basis, &|format| *format == literal)? {
                let LinkRun { block, offset, length } = run;
                SetFormat { block, offset, length, format: renamed.clone(), enabled: true }
                    .apply(doc, stamp, ordinal)?;
                doc.commit();
            }
        }
        super::super::paragraphs::verify(doc, codec, edit.document())
    }
}

/// Expand (`true`) or collapse (`false`) one section; persisted document state.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetDetailsOpen {
    /// Stable section (`breditor/details`) identity.
    pub block: String,
    /// Desired open state; collapsed is stored as absence.
    pub open: bool,
}
impl SetDetailsOpen {
    pub(super) fn prepare(&self, doc: &LoroDoc) -> Result<(), Error> {
        require_v4(doc)?;
        prepare(doc, &self.block, DETAILS_OPEN)
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &DocumentJsonCodecV2,
        document: &RichDocument,
        stamp: Stamp,
    ) -> Result<(), Error> {
        let action = CoreSetDetailsOpen::capture(
            document,
            &super::super::paragraphs::id(&self.block)?,
            self.open,
        )
        .map_err(|_| Error::Contract("shared section open capture"))?;
        let Some(edit) = action
            .apply(&super::super::paragraphs::context(codec), document)
            .map_err(|error| crate::limit_or_contract(&error, "shared section open admission"))?
        else {
            return Ok(());
        };
        write(doc, &self.block, DETAILS_OPEN, self.open.then_some(Value::Bool(true)), stamp)?;
        super::super::paragraphs::verify(doc, codec, edit.document())
    }
}
