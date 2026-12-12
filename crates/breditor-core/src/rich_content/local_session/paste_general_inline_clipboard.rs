//! Admitted rich inline clipboard content replaces an explicit target in one native history step.
use super::{RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichLocalSnapshot};
use crate::rich_content::{BlockId, RichClipboardFragment, RichSelectionKind};

impl RichLocalSession {
    /// Paste a schema-bound inline clipboard fragment over a general text target.
    ///
    /// The clipboard's complete inline styles are authoritative; unrelated pending
    /// formats never leak into pasted text. No temporary selection is published.
    /// The existing general action retains the actual before-UI and exact history.
    /// # Errors
    /// Stale/read-only, wrong clipboard kind/schema, invalid target/IDs or late limits
    /// reject without changing content, selection, pending formats or either stack.
    pub fn paste_general_inline_clipboard(
        &mut self,
        snapshot: &RichLocalSnapshot,
        target: &RichSelectionKind,
        clipboard: &RichClipboardFragment,
        empty: &[BlockId],
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        // V6 slice 18: the notes the clipboard carried join in the same history unit.
        self.paste_carrying_notes(clipboard, None, |session, clipboard| {
            session.paste_general_inline_content(snapshot, target, clipboard, empty)
        })?
    }
    fn paste_general_inline_content(
        &mut self,
        snapshot: &RichLocalSnapshot,
        target: &RichSelectionKind,
        clipboard: &RichClipboardFragment,
        empty: &[BlockId],
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_general_html_admits(clipboard.document().document().root())?;
        let inserted = clipboard.text_fragment(&self.context)?;
        // V6 inline exceptions: a paste at or inside a span the restricted policy names
        // joins that span (copies never carry the mark), exactly like typing there.
        let inserted = match target {
            RichSelectionKind::TextRange { .. } if self.restricted.is_some() => {
                let selection = crate::rich_content::RichSelection::try_new(
                    &self.state.document,
                    target.clone(),
                )?;
                let RichSelectionKind::TextRange { anchor, focus } = selection.kind() else {
                    return Err(crate::rich_content::actions::RichActionError::SelectionKind.into());
                };
                let (start, _) = crate::rich_content::actions::replace_text_range::ordered(
                    &self.state.document,
                    anchor,
                    focus,
                )?;
                self.inward_range_fragment(start, &inserted)
            }
            _ => inserted,
        };
        self.replace_general_range_text(snapshot, target, &inserted, empty)
    }
}
