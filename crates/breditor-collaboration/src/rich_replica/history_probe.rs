//! Commit/join probe for host history journals (multi-root shared editing, `docs/MULTIPLE_ROOTS.md`).
//!
//! Every writer-local history group has an engine-owned key. Comparing the newest Undo key before and
//! after a local publication tells a host whether that publication created a new group (new key) or
//! joined the open one (same key, natural typing). Undo/Redo move keys between the two stacks. The probe
//! reads only this writer's own history; peers' groups never appear in it.
use super::RichReplica;
use serde::Serialize;

/// The newest keys and depths of this writer's own Undo and Redo stacks.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedHistoryProbe {
    /// Key of the group the next Undo would reverse, if any.
    pub undo_top: Option<String>,
    /// Key of the group the next Redo would reapply, if any.
    pub redo_top: Option<String>,
    /// Native Undo depth.
    pub undo_depth: usize,
    /// Native Redo depth.
    pub redo_depth: usize,
}
impl RichReplica {
    /// Read the commit/join probe. Pure: nothing is published or changed.
    #[must_use]
    pub fn history_probe(&self) -> SharedHistoryProbe {
        let (undo_top, redo_top) = match &self.reviewed_history {
            Some(history) => (
                history.undo.last().map(|item| item.key.clone()),
                history.redo.last().map(|item| item.key.clone()),
            ),
            None => (
                self.history_keys.undo.last().map(|item| item.key.clone()),
                self.history_keys.redo.last().map(|item| item.key.clone()),
            ),
        };
        SharedHistoryProbe {
            undo_top,
            redo_top,
            undo_depth: self.undo_count(),
            redo_depth: self.redo_count(),
        }
    }
}
