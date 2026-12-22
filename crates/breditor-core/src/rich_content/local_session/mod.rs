//! Exclusive synchronous local rich owner, separate from collaboration and legacy codecs.
//!
//! One dispatch retains one explicit history record. Natural user-input grouping
//! is separately enabled and persisted; original checkpoints/defaults stay exact.

mod apply_markdown_input_rule;
mod change_selection_case;
mod change_selection_formats;
mod change_selection_layout;
mod check_observation;
mod close_typing_group;
mod collapse_document_selection;
mod command_group;
mod commit_content;
mod cross_references;
pub use cross_references::{RichCrossReferenceRefresh, stale_cross_references};
mod custom_block;
mod delete_atom;
mod delete_typing_range;
mod details;
mod dispatch;
mod document_title;
mod drop_general_text;
mod drop_text;
mod drop_text_at_gap;
pub(crate) mod durable;
mod embed;
mod enable_typing_history;
mod error;
mod exit_code_block;
mod gap;
mod general_html;
pub(crate) mod history_delta;
mod history_entry;
mod history_probe;
mod html_comment;
mod insert_general_paragraph;
mod insert_hard_break;
mod insert_inline_math;
mod insert_mention;
mod insert_paragraph_adjacent;
mod insert_plain_text;
mod insert_plain_text_with_markdown_rules;
mod insert_typing_text;
mod insert_typing_text_with_markdown_rules;
pub(crate) mod local_rewrite;
mod navigate_flow;
mod notes;
mod page_break;
mod paste_carried_notes;
mod paste_document_clipboard;
mod paste_general_flow_clipboard;
mod paste_general_inline_clipboard;
mod plan_general_range_plain_text;
mod redo;
mod replace_atom_plain_text;
mod replace_atom_typing_text;
mod replace_document_plain_text;
mod replace_document_typing_text;
mod replace_general_range_plain_text;
mod replace_general_range_text;
mod replace_general_range_typing_text;
mod replace_general_selection_text;
mod replace_range_plain_text;
mod replace_search_all;
mod replace_search_one;
mod replace_search_plan;
mod replace_selection_plain_text;
mod replace_selection_text;
mod replace_trigger_then;
mod retained_asset_references;
#[cfg(test)]
mod retained_history_bytes;
#[cfg(test)]
mod retained_text_measurement;
mod select_document;
mod set_bookmark_anchor;
mod set_pending_formats;
mod set_read_only;
mod set_restricted_editing;
mod set_text_direction;
mod set_text_language;
mod snapshot;
mod state;
mod table_caption;
mod table_of_contents;
mod templates;
pub(crate) mod typing_history;
pub(crate) mod typing_state;
mod undo;
mod validate_observation;
mod whiteboard;

pub use command_group::{RICH_COMMAND_GROUP_MAX_STEPS, RichCommandGroupError};
pub use drop_general_text::RichGeneralTextDropPlan;
pub use drop_text::{RichTextDropEffect, RichTextDropError};
pub use drop_text_at_gap::RichGapTextDropPlan;
pub use error::RichLocalSessionError;
pub use history_probe::RichHistoryProbe;
pub use plan_general_range_plain_text::RichGeneralPlainRangePlan;
pub use replace_trigger_then::RichTriggerStepError;
pub use snapshot::RichLocalSnapshot;
pub use state::RichLocalState;
pub use typing_history::{
    RICH_TYPING_GROUP_MAX_STEPS, RICH_TYPING_GROUP_WINDOW_MS, RichTypingDeleteDirection,
};

use super::{RichDocument, RichSelectionKind};
use crate::{
    session::HistoryCapacity,
    state::{EditorContext, Revision},
};
use history_entry::RichHistoryEntry;
use std::sync::Arc;

/// Explicit selection policy for one atomic rich dispatch.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum RichSelectionUpdate {
    /// Map the current selection through this complete group, including text splices.
    Map,
    /// Validate these logical values against the complete resulting tree, or clear.
    Set(Option<RichSelectionKind>),
}

/// Explicit pending typing-format policy for a complete atomic rich dispatch.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum RichPendingFormatsUpdate {
    /// Retain formats only through the mapped same-block/same-kind effective caret.
    Map,
    /// Validate and set these formats at the resulting caret, or clear derivation override.
    Set(Option<crate::document::FormatSet>),
}

/// Observable publication outcome; no-op work changes neither revision nor history.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RichLocalOutcome {
    /// Nothing was published.
    Unchanged,
    /// Only selection changed; no undo entry was created or redo branch discarded.
    SelectionOnly,
    /// Only pending typing state changed; no content undo or redo branch was altered.
    TypingStateOnly,
    /// One complete content group and its exact selection/history values were published.
    ContentCommitted,
    /// One exact retained group was undone.
    UndoApplied,
    /// One exact retained group was redone.
    RedoApplied,
}

/// Authoritative single-user rich document, selection and bounded exact history.
///
/// Exclusive mutable methods serialize publication. There is intentionally no
/// public Clone: independently mutable owners must not share observation tokens.
/// The separate local codec restores retained history; this is not shared selective undo.
pub struct RichLocalSession {
    context: EditorContext,
    state: RichLocalState,
    entries: Vec<RichHistoryEntry>,
    cursor: usize,
    capacity: HistoryCapacity,
    token: Arc<()>,
    // Host policy, never part of document/history/checkpoint permissions.
    read_only: bool,
    read_only_revision: Option<Revision>,
    // Host restricted-editing policy; never document, history or checkpoint data.
    restricted: Option<Arc<crate::rich_content::RichRestrictedPolicy>>,
    // Host General HTML allowlist (V6 slice 17); never document, history or checkpoint data.
    general_html: crate::rich_content::RichGeneralHtmlPolicy,
    // Host custom block registry (V6 slice 15); never document, history or checkpoint data.
    custom_blocks: Option<Arc<crate::rich_content::RichCustomBlockRegistry>>,
    typing_history: Option<typing_history::TypingHistory>,
    // Notes the paste in progress carried (V6 clipboard); dispatch adds them in the same
    // history unit. Never document, history or checkpoint data.
    carried_notes: Option<super::clipboard::PendingCarriedNotes>,
    // Process-local monotonic history event counters; never persisted or compared.
    probe: history_probe::RichHistoryProbe,
    // Process-local encoded-size memo for the commit-time byte limit; never persisted.
    encoded_size: crate::codec::DocumentV2SizeMemo,
}

impl std::fmt::Debug for RichLocalSession {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("RichLocalSession")
            .field("revision", &self.state.revision())
            .field("undo_depth", &self.undo_depth())
            .field("redo_depth", &self.redo_depth())
            .field("capacity", &self.capacity)
            .finish_non_exhaustive()
    }
}

impl RichLocalSession {
    /// Admit one local owner with explicit entry retention and optional logical selection.
    ///
    /// # Errors
    /// Rejects non-rich schemas, incompatible documents, host limits or invalid selections.
    pub fn try_new(
        context: EditorContext,
        document: RichDocument,
        selection: Option<RichSelectionKind>,
        capacity: HistoryCapacity,
    ) -> Result<Self, RichLocalSessionError> {
        let state = RichLocalState::try_new(&context, document, selection, None, Revision::ZERO)?;
        Ok(Self {
            context,
            state,
            entries: vec![],
            cursor: 0,
            capacity,
            token: Arc::new(()),
            read_only: false,
            read_only_revision: None,
            restricted: None,
            general_html: crate::rich_content::RichGeneralHtmlPolicy::default(),
            custom_blocks: None,
            typing_history: None,
            carried_notes: None,
            probe: history_probe::RichHistoryProbe::default(),
            encoded_size: crate::codec::DocumentV2SizeMemo::default(),
        })
    }
    /// Current admitted immutable document, selection and publication revision.
    #[must_use]
    pub const fn state(&self) -> &RichLocalState {
        &self.state
    }
    /// Active immutable schema and execution policy.
    #[must_use]
    pub const fn context(&self) -> &EditorContext {
        &self.context
    }
    /// Exact process-local observation; capture before planning/queuing a dispatch.
    #[must_use]
    pub fn snapshot(&self) -> RichLocalSnapshot {
        RichLocalSnapshot::new(
            self.token.clone(),
            self.state.clone(),
            self.read_only,
            self.read_only_revision,
            self.restricted.clone(),
        )
    }
    /// Maximum retained chronological entries, including undo and redo.
    #[must_use]
    pub const fn history_capacity(&self) -> HistoryCapacity {
        self.capacity
    }
    /// Currently undoable native units; defaults to one per explicit dispatch.
    #[must_use]
    pub fn undo_depth(&self) -> u32 {
        if let Some(history) = &self.typing_history {
            return history.undo_depth(self.cursor);
        }
        u32::try_from(self.cursor).unwrap_or(u32::MAX)
    }
    /// Currently redoable native units, including optional natural input bursts.
    #[must_use]
    pub fn redo_depth(&self) -> u32 {
        if let Some(history) = &self.typing_history {
            return u32::try_from(history.groups.len()).unwrap_or(u32::MAX)
                - history.undo_depth(self.cursor);
        }
        u32::try_from(self.entries.len() - self.cursor).unwrap_or(u32::MAX)
    }
    /// Whether exact local undo is available.
    #[must_use]
    pub const fn can_undo(&self) -> bool {
        self.cursor != 0
    }
    /// Whether exact local redo is available.
    #[must_use]
    pub fn can_redo(&self) -> bool {
        self.cursor < self.entries.len()
    }

    fn check(&self, snapshot: &RichLocalSnapshot) -> Result<(), RichLocalSessionError> {
        if !snapshot.belongs_to(&self.token) {
            return Err(RichLocalSessionError::StaleSnapshot);
        }
        Ok(())
    }
    fn publish(&mut self, state: RichLocalState) {
        if let Some(history) = &mut self.typing_history {
            history.continuation = None;
        }
        self.state = state;
        self.token = Arc::new(());
    }
}
