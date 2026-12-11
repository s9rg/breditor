//! V6 inline math insertion (slice 12c): one guarded replacement of a range by a formula, one undo step.
use super::{
    RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichLocalSnapshot, RichLocalState,
    RichPendingFormatsUpdate, RichSelectionUpdate,
};
use crate::{
    document::{TextFragment, TextRun},
    position::Affinity,
    rich_content::{
        RichInlineMathError, RichSelection, RichSelectionKind, RichTextPoint,
        actions::{ReplaceTextRange, RichAction, RichActionError, replace_text_range::ordered},
        inline_math::{inline_math_format, with_inline_math},
    },
};

impl RichLocalSession {
    /// Replace one text range by one inline math unit whose text is exactly `source`.
    ///
    /// The range must lie in one paragraph, heading or section summary; it may be collapsed
    /// (insertion at a caret) or cover an existing formula (it is snapped outward like every
    /// selection, so a selected formula is replaced whole: that is how a formula is edited). The
    /// unit carries the styles of the range start without any atomic unit, and the caret lands
    /// after it without inheriting it. This is **one** history group.
    /// # Errors
    /// A non-V6 context, stale/foreign observation, read-only owner, an invalid source, a missing,
    /// cross-block or code/non-text target and every resource/admission failure are refused
    /// atomically.
    pub fn insert_inline_math(
        &mut self,
        snapshot: &RichLocalSnapshot,
        target: &RichSelectionKind,
        source: &str,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        if !self.context.schema().supports_rich_embeds() {
            return Err(RichActionError::from(RichInlineMathError::Profile).into());
        }
        let math = inline_math_format(source).map_err(RichActionError::from)?;
        let selection = RichSelection::try_new(&self.state.document, target.clone())?;
        let RichSelectionKind::TextRange { anchor, focus } = selection.kind() else {
            return Err(RichActionError::from(RichInlineMathError::Target).into());
        };
        if anchor.block() != focus.block()
            || !self
                .state
                .document
                .block_path(anchor.block())
                .and_then(|path| self.state.document.document().node_at(path).ok())
                .and_then(crate::document::NodeRef::as_element)
                .is_some_and(|node| {
                    matches!(
                        node.kind().as_str(),
                        "breditor/paragraph" | "breditor/heading" | "breditor/details-summary"
                    )
                })
        {
            return Err(RichActionError::from(RichInlineMathError::Target).into());
        }
        let (start, _) = ordered(&self.state.document, anchor, focus)?;
        let start = RichTextPoint::new(start.block().clone(), start.offset(), Affinity::After);
        let base = RichLocalState::try_new(
            &self.context,
            self.state.document.clone(),
            Some(RichSelectionKind::TextRange { anchor: start.clone(), focus: start }),
            None,
            self.state.revision,
        )?
        .effective_caret_formats()?;
        let inserted = TextFragment::try_from_runs(vec![
            TextRun::try_new(source, with_inline_math(&base, math))
                .map_err(|_| RichActionError::TextPrimitive)?,
        ])
        .map_err(|_| RichActionError::TextPrimitive)?;
        let action = ReplaceTextRange::capture(&self.state.document, &selection, &inserted)?;
        let caret = action.insertion_end().clone();
        self.dispatch_with_pending_formats(
            snapshot,
            &[RichAction::ReplaceTextRange(action)],
            RichSelectionUpdate::Set(Some(RichSelectionKind::TextRange {
                anchor: caret.clone(),
                focus: caret,
            })),
            RichPendingFormatsUpdate::Set(Some(base)),
        )
    }
}
