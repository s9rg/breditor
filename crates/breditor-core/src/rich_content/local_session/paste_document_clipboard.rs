//! Whole-document structured paste is one native explicit history unit with exact before-UI.
use super::{
    RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichLocalSnapshot,
    RichPendingFormatsUpdate, RichSelectionUpdate,
};
use crate::rich_content::{
    RichClipboardFragment, RichClipboardIdAllocator, RichDocumentClipboardPlan, RichSelectionError,
    RichSelectionKind,
};
impl RichLocalSession {
    /// Paste text/flow/grid over explicit document scope with fresh typed identities and a final
    /// usable caret. This isolates typing on both sides, without an intermediate delete publication.
    /// # Errors
    /// Stale/read-only guards precede scope/allocation; wrong scope, reused IDs, clipboard/schema,
    /// resource or final selection failures retain content, pending formats and both history stacks.
    pub fn paste_document_clipboard(
        &mut self,
        snapshot: &RichLocalSnapshot,
        clipboard: &RichClipboardFragment,
        allocator: &mut dyn RichClipboardIdAllocator,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_general_html_admits(clipboard.document().document().root())?;
        if !matches!(
            self.state.selection.as_ref().map(crate::rich_content::RichSelection::kind),
            Some(RichSelectionKind::Document)
        ) {
            return Err(RichSelectionError::TargetKind.into());
        }
        self.replace_whole_document(snapshot, clipboard, allocator)
    }
    /// Replace the whole document's content with text/flow/grid under fresh typed identities,
    /// independently of the current selection. No document selection is required or created: the
    /// result is a collapsed caret at the insertion end, and Undo restores the exact previous
    /// content with whatever text/node/grid (or absent) selection was current, so the original
    /// selection family can represent every before and after state. One explicit history unit, no
    /// intermediate publication; pending formats are cleared and natural typing is isolated.
    /// # Errors
    /// Stale/read-only and General HTML policy guards precede allocation. Reused IDs,
    /// clipboard/schema, resource or final selection failures retain content, selection,
    /// pending formats and both history stacks.
    pub fn replace_document_clipboard(
        &mut self,
        snapshot: &RichLocalSnapshot,
        clipboard: &RichClipboardFragment,
        allocator: &mut dyn RichClipboardIdAllocator,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_general_html_admits(clipboard.document().document().root())?;
        self.replace_whole_document(snapshot, clipboard, allocator)
    }
    fn replace_whole_document(
        &mut self,
        snapshot: &RichLocalSnapshot,
        clipboard: &RichClipboardFragment,
        allocator: &mut dyn RichClipboardIdAllocator,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        let plan = RichDocumentClipboardPlan::capture(
            &self.context,
            &self.state.document,
            clipboard,
            allocator,
        )?;
        let point = plan.insertion_end().clone();
        self.dispatch_with_pending_formats(
            snapshot,
            std::slice::from_ref(plan.action()),
            RichSelectionUpdate::Set(Some(RichSelectionKind::TextRange {
                anchor: point.clone(),
                focus: point,
            })),
            RichPendingFormatsUpdate::Set(None),
        )
    }
}
