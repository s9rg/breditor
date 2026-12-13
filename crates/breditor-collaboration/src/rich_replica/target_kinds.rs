//! Sequential target declarations admit references to earlier creations in one atomic group.
use super::Command;
use crate::Error;
use breditor_core::rich_content::{BlockId, RichDocument};
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Default)]
pub(super) struct TargetKinds(BTreeMap<String, String>);
impl TargetKinds {
    pub fn require_text(&self, document: &RichDocument, id: &str) -> Result<(), Error> {
        let block = BlockId::try_new(id).map_err(|_| Error::Contract("shared text identity"))?;
        match self.kind(document, &block)?.as_str() {
            "breditor/paragraph" | "breditor/heading" => Ok(()),
            _ => Err(Error::Contract("shared text target kind")),
        }
    }
    pub fn kind(&self, document: &RichDocument, block: &BlockId) -> Result<String, Error> {
        if let Some(kind) = self.0.get(block.as_str()) {
            return Ok(kind.clone());
        }
        if let Some(path) = document.block_path(block) {
            return Ok(document
                .document()
                .node_at(path)
                .map_err(|_| Error::Contract("shared target path"))?
                .as_element()
                .ok_or(Error::Contract("shared element target"))?
                .kind()
                .as_str()
                .into());
        }
        self.0
            .get(block.as_str())
            .cloned()
            .ok_or(Error::Contract("visible or earlier-declared shared target"))
    }
    pub fn record(&mut self, command: &Command) -> Result<(), Error> {
        if self.record_structure(command)? {
            return Ok(());
        }
        match command {
            Command::SetCodeBlock(value) => {
                self.0.insert(value.block.clone(), "breditor/code-block".into());
            }
            Command::SetHeading(value) => {
                self.0.insert(
                    value.block.clone(),
                    if value.level.is_some() { "breditor/heading" } else { "breditor/paragraph" }
                        .into(),
                );
            }
            _ => self.record_original(command)?,
        }
        Ok(())
    }
    #[allow(clippy::too_many_lines)] // One closed kind arm per structure command.
    fn record_structure(&mut self, command: &Command) -> Result<bool, Error> {
        match command {
            Command::InsertHorizontalRule(value) => {
                self.insert(&value.block, "breditor/horizontal-rule")?;
            }
            Command::DeleteHorizontalRule(value) => {
                if let Some(node) = &value.replacement {
                    self.node(node)?;
                }
            }
            Command::WrapBlockquote(value) => self.insert(&value.wrapper, "breditor/blockquote")?,
            Command::WrapTaskList(value) => {
                self.insert(&value.container, "breditor/task-list")?;
                for item in &value.items {
                    self.insert(&item.block, "breditor/task-item")?;
                }
            }
            Command::IndentTaskItems(value) => {
                if let Some(nested) = &value.new_nested {
                    self.insert(nested, "breditor/task-list")?;
                }
            }
            Command::OutdentTaskItems(value) => {
                if let Some(tail) = &value.fresh_tail {
                    self.insert(tail, "breditor/task-list")?;
                }
            }
            Command::ExitTaskItem(value) => {
                if let Some(tail) = &value.fresh_tail {
                    self.insert(tail, "breditor/task-list")?;
                }
            }
            Command::SplitTaskItem(value) => {
                self.insert(&value.new_item, "breditor/task-item")?;
                self.insert(
                    &value.right,
                    if value.right_heading.is_some() {
                        "breditor/heading"
                    } else {
                        "breditor/paragraph"
                    },
                )?;
            }
            Command::WrapDetails(value) => {
                self.insert(&value.wrapper, "breditor/details")?;
                self.insert(&value.summary, "breditor/details-summary")?;
            }
            Command::InsertPageBreak(value) => self.insert(&value.block, "breditor/page-break")?,
            Command::WrapHtmlBlock(value) => self.insert(&value.wrapper, "breditor/html-block")?,
            Command::WrapTemplateSlot(value) => {
                self.insert(&value.wrapper, "breditor/template-slot")?;
            }
            Command::InsertEmbed(value) => self.insert(&value.block, "breditor/embed")?,
            Command::InsertWhiteboard(value) => self.insert(&value.block, "breditor/whiteboard")?,
            Command::DeleteWhiteboard(value) => {
                if let Some(paragraph) = &value.paragraph {
                    self.insert(paragraph, "breditor/paragraph")?;
                }
            }
            Command::InsertCustomBlock(value) => {
                self.insert(&value.block, "breditor/custom-block")?;
            }
            Command::DeleteCustomBlock(value) => {
                if let Some(paragraph) = &value.paragraph {
                    self.insert(paragraph, "breditor/paragraph")?;
                }
            }
            Command::DeleteEmbed(value) => {
                if let Some(paragraph) = &value.paragraph {
                    self.insert(paragraph, "breditor/paragraph")?;
                }
            }
            Command::InsertTableOfContents(value) => {
                self.insert(&value.block, "breditor/table-of-contents")?;
            }
            Command::DeleteTableOfContents(value) => {
                if let Some(paragraph) = &value.paragraph {
                    self.insert(paragraph, "breditor/paragraph")?;
                }
            }
            Command::InsertHtmlComment(value) => {
                self.insert(&value.block, "breditor/html-comment")?;
            }
            Command::InsertNote(value) => {
                self.insert(&value.note, "breditor/note")?;
                for node in &value.body {
                    self.node(node)?;
                }
            }
            Command::DeleteHtmlComment(value) => {
                if let Some(paragraph) = &value.paragraph {
                    self.insert(paragraph, "breditor/paragraph")?;
                }
            }
            Command::DeletePageBreak(value) => {
                if let Some(paragraph) = &value.paragraph {
                    self.insert(paragraph, "breditor/paragraph")?;
                }
            }
            Command::AddTableCaption(value) => self.insert(&value.caption, "breditor/paragraph")?,
            // Replacing keeps the existing title; only an insertion declares its identity.
            Command::SetDocumentTitle(value) => {
                if let Some(block) = &value.block {
                    self.0.insert(block.clone(), "breditor/document-title".into());
                }
            }
            _ => return Ok(false),
        }
        Ok(true)
    }
    fn record_original(&mut self, command: &Command) -> Result<(), Error> {
        match command {
            Command::ReplaceMaskedGeneralTextRangeV1(value) => {
                for id in &value.empty {
                    self.insert(id, "breditor/paragraph")?;
                }
            }
            Command::PasteGeneralFlowAtTextV1(value) => {
                self.insert(&value.right, "breditor/paragraph")?;
                for node in &value.nodes {
                    self.node(node)?;
                }
                for id in &value.deletion.empty {
                    self.insert(id, "breditor/paragraph")?;
                }
            }
            Command::SetImageCaption(value) => {
                if let Some(node) = &value.caption {
                    self.node(node)?;
                }
            }
            Command::PasteFlowAtText(value) => {
                self.insert(&value.right, "breditor/paragraph")?;
                for node in &value.nodes {
                    self.node(node)?;
                }
            }
            Command::PasteBlocks(value) => {
                for node in &value.nodes {
                    self.node(node)?;
                }
            }
            Command::PasteTableCells(value) => {
                for cell in value.cells.iter().flatten() {
                    for node in &cell.body {
                        self.node(node)?;
                    }
                }
            }
            Command::ClearTableCells(value) => {
                for id in &value.empty {
                    self.insert(id, "breditor/paragraph")?;
                }
            }
            Command::WrapList(value) => {
                self.insert(&value.container, "breditor/bullet-list")?;
                for item in &value.items {
                    self.insert(item, "breditor/list-item")?;
                }
            }
            Command::IndentListItems(value) => {
                if let Some(nested) = &value.new_nested {
                    self.insert(&nested.block, "breditor/bullet-list")?;
                }
                if let Some(skip) = &value.skip_item {
                    self.insert(skip, "breditor/list-item")?;
                }
            }
            Command::OutdentListItems(value) => {
                if let Some(tail) = &value.fresh_tail {
                    self.insert(tail, "breditor/bullet-list")?;
                }
            }
            Command::SplitListItem(value) => {
                self.insert(&value.new_item, "breditor/list-item")?;
                self.insert(
                    &value.right,
                    if value.right_heading.is_some() {
                        "breditor/heading"
                    } else {
                        "breditor/paragraph"
                    },
                )?;
            }
            Command::InsertBlocks(value) => {
                for node in &value.nodes {
                    self.node(node)?;
                }
            }
            Command::SplitTextBlock(value) => self.insert(
                &value.right,
                if value.right_heading.is_some() {
                    "breditor/heading"
                } else {
                    "breditor/paragraph"
                },
            )?,
            Command::InsertRow(value) => self.insert(&value.row_block, "breditor/table-row")?,
            _ => {}
        }
        Ok(())
    }
    fn insert(&mut self, block: &str, kind: &str) -> Result<(), Error> {
        if self.0.len() >= 20_000 {
            return Err(Error::Limit("shared group declarations"));
        }
        if self.0.insert(block.into(), kind.into()).is_some() {
            return Err(Error::Contract("duplicate shared group creation identity"));
        }
        Ok(())
    }
    fn node(&mut self, node: &Value) -> Result<(), Error> {
        if node["kind"] == "text" {
            return Ok(());
        }
        self.insert(
            super::creation::block(node)?,
            node["type"].as_str().ok_or(Error::Contract("shared declared kind"))?,
        )?;
        for child in
            node["children"].as_array().ok_or(Error::Contract("shared declared children"))?
        {
            self.node(child)?;
        }
        Ok(())
    }
}
