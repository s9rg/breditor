//! Local selection/typing metadata never enters the replicated content roots.
use super::selection::{self, AnchoredSelection, Selection, SelectionOutcome};
use crate::Error;
use breditor_core::{
    codec::{DocumentJsonCodecV2, RichFormatsJsonCodec},
    rich_content::RichDocument,
    state::EditorContext,
};
use loro::LoroDoc;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Choose causal mapping or an explicit selection admitted after the whole action group.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(tag = "kind", content = "value", rename_all = "snake_case", deny_unknown_fields)]
pub enum SelectionUpdate {
    /// Preserve stable endpoints through content changes and explicit deletion fallback.
    #[default]
    Map,
    /// Set a new post-action selection, including explicit clearing.
    Set(Option<Selection>),
}

/// Pending formats are local typing state, not shared document formatting or history entries.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(tag = "kind", content = "value", rename_all = "snake_case", deny_unknown_fields)]
pub enum PendingFormatsUpdate {
    /// Keep the override only while its effective caret block/kind remains unchanged.
    #[default]
    Map,
    /// Set admitted complete formats; null derives at the caret and an empty array types plain.
    Set(Option<Vec<Value>>),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct PendingContext {
    block: String,
    kind: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct UiState {
    #[serde(serialize_with = "selection::serialize_recorded")]
    pub selection: Option<AnchoredSelection>,
    pub pending: Option<Vec<Value>>,
    context: Option<PendingContext>,
    pub outcome: SelectionOutcome,
}
impl UiState {
    pub fn document_selected(&self) -> bool {
        matches!(self.selection, Some(AnchoredSelection::Document { .. }))
    }
    pub(super) fn validate_document(&self) -> Result<(), Error> {
        if matches!(self.selection, Some(AnchoredSelection::Document { version: 1 }))
            && self.pending.is_none()
            && self.context.is_none()
            && self.outcome == SelectionOutcome::Preserved
        {
            Ok(())
        } else {
            Err(Error::Contract("canonical document selection UI"))
        }
    }
    pub fn select_document(&mut self) {
        self.selection = Some(AnchoredSelection::Document { version: 1 });
        self.pending = None;
        self.context = None;
        self.outcome = SelectionOutcome::Preserved;
    }
    pub fn engine_meta(&self, doc: &LoroDoc, key: &str) -> Result<loro::UndoItemMeta, Error> {
        let mut meta = loro::UndoItemMeta::new();
        meta.set_value(key.into());
        if let Some(AnchoredSelection::Text { anchor, focus }) = &self.selection {
            for cursor in
                anchor.flow.engine_cursors(doc)?.into_iter().chain(focus.flow.engine_cursors(doc)?)
            {
                meta.add_cursor(&cursor);
            }
        }
        Ok(meta)
    }
    pub fn apply_engine_cursors(
        &mut self,
        doc: &LoroDoc,
        meta: &loro::UndoItemMeta,
        diff: &loro_internal::undo::DiffBatch,
    ) -> Result<(), Error> {
        if let Some(AnchoredSelection::Text { anchor, focus }) = &mut self.selection {
            let split = anchor.flow.history_cursor_count();
            if meta.cursors.len() != split + focus.flow.history_cursor_count() {
                return Err(Error::ReplayMismatch);
            }
            anchor.flow.repair_history_cursors(doc, &meta.cursors[..split], diff)?;
            focus.flow.repair_history_cursors(doc, &meta.cursors[split..], diff)?;
        } else if !meta.cursors.is_empty() {
            return Err(Error::ReplayMismatch);
        }
        Ok(())
    }
    pub fn candidate(
        &self,
        doc: &LoroDoc,
        document: &RichDocument,
    ) -> Result<Option<Selection>, Error> {
        if self.document_selected() {
            self.validate_document()?;
            return Ok(None);
        }
        self.selection
            .as_ref()
            .map(|selection| selection::resolve(doc, document, selection))
            .transpose()?
            .map(|result| {
                result
                    .map(|(_, candidate)| candidate)
                    .map_err(|_| Error::Contract("unmapped shared selection"))
            })
            .transpose()
    }
    pub fn normalize(
        &mut self,
        doc: &LoroDoc,
        document: &RichDocument,
        previous: Option<&Selection>,
    ) -> Result<(), Error> {
        if self.document_selected() {
            self.validate_document()?;
            self.outcome = SelectionOutcome::Preserved;
            return Ok(());
        }
        if let Some(selection) = &self.selection {
            match selection::resolve(doc, document, selection)? {
                Ok((mapped, candidate)) => {
                    self.selection = Some(mapped);
                    self.outcome = if previous == Some(&candidate) {
                        SelectionOutcome::Preserved
                    } else {
                        SelectionOutcome::Relocated
                    };
                }
                Err(reason) => {
                    self.selection = None;
                    self.outcome = SelectionOutcome::Cleared { reason };
                }
            }
        }
        if self.pending.is_some() != self.context.is_some() {
            return Err(Error::Contract("shared pending context binding"));
        }
        let candidate = self.candidate(doc, document)?;
        let context = candidate
            .as_ref()
            .and_then(Selection::caret)
            .map(|point| -> Result<PendingContext, Error> {
                Ok(PendingContext {
                    block: point.block.clone(),
                    kind: selection::kind(document, &point.block)?,
                })
            })
            .transpose()?;
        if self.context.is_some() && self.context != context {
            self.pending = None;
            self.context = None;
        }
        Ok(())
    }
    pub fn set_selection(
        &mut self,
        doc: &LoroDoc,
        document: &RichDocument,
        value: Option<&Selection>,
    ) -> Result<(), Error> {
        self.selection =
            value.map(|selection| selection::capture(doc, document, selection)).transpose()?;
        self.pending = None;
        self.context = None;
        self.outcome = SelectionOutcome::Preserved;
        Ok(())
    }
    pub fn set_pending(
        &mut self,
        codec: &DocumentJsonCodecV2,
        doc: &LoroDoc,
        document: &RichDocument,
        value: Option<&[Value]>,
    ) -> Result<(), Error> {
        let Some(value) = value else {
            self.pending = None;
            self.context = None;
            return Ok(());
        };
        let candidate = self.candidate(doc, document)?;
        let point = candidate
            .as_ref()
            .and_then(Selection::caret)
            .ok_or(Error::Contract("shared pending formats require caret"))?;
        if selection::kind(document, &point.block)? == "breditor/code-block" && !value.is_empty() {
            return Err(Error::Contract("shared code does not admit pending formats"));
        }
        self.pending = Some(canonical_formats(codec, value)?);
        self.context = Some(PendingContext {
            block: point.block.clone(),
            kind: selection::kind(document, &point.block)?,
        });
        Ok(())
    }
    pub fn after(
        &mut self,
        codec: &DocumentJsonCodecV2,
        doc: &LoroDoc,
        document: &RichDocument,
        selection: &SelectionUpdate,
        pending: &PendingFormatsUpdate,
    ) -> Result<(), Error> {
        if let SelectionUpdate::Set(value) = selection {
            let current = self.candidate(doc, document)?;
            if current != *value {
                self.set_selection(doc, document, value.as_ref())?;
            }
        }
        if let PendingFormatsUpdate::Set(value) = pending {
            self.set_pending(codec, doc, document, value.as_deref())?;
        }
        if let Some(value) = &self.pending {
            canonical_formats(codec, value)?;
        }
        Ok(())
    }
}

pub(super) fn canonical_formats(
    codec: &DocumentJsonCodecV2,
    value: &[Value],
) -> Result<Vec<Value>, Error> {
    let formats = RichFormatsJsonCodec::new(EditorContext::new(
        codec.schema().clone(),
        codec.limits().clone(),
    ));
    let admitted = formats
        .decode(&serde_json::to_string(value)?)
        .map_err(|_| Error::Contract("shared pending formats admission"))?;
    Ok(serde_json::from_str(
        &formats
            .encode(&admitted)
            .map_err(|_| Error::Contract("shared pending formats encoding"))?,
    )?)
}
