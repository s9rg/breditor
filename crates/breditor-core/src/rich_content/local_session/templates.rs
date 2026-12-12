//! V6 merge fields and template slots (slice 19) through the exclusive local owner. Each
//! command is one history group with an exact inverse.
use super::{
    RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichLocalSnapshot, RichLocalState,
    RichPendingFormatsUpdate, RichSelectionUpdate,
};
use crate::{
    document::{ElementNode, NodeRef, TextFragment, TextRun},
    position::Affinity,
    rich_content::{
        BlockId, RichMergeField, RichSelection, RichSelectionKind, RichTemplateError,
        RichTextPoint,
        actions::{
            ReplaceTextRange, RichAction, RichActionError, SetTemplateSlot, UnwrapTemplateSlot,
            WrapTemplateSlot, replace_text_range::ordered,
        },
        templates::{is_merge_field, with_merge_field},
    },
};

/// Whether every text child overlapping `[start, end)` carries a merge field (`start < end`).
fn covers_only_fields(node: &ElementNode, start: u64, end: u64) -> bool {
    let mut offset = 0u64;
    let mut covered = false;
    for text in node.children().iter().filter_map(NodeRef::as_text) {
        let next = offset + u64::from(text.utf16_len());
        if next > start && offset < end {
            if !text.formats().iter().any(is_merge_field) {
                return false;
            }
            covered = true;
        }
        offset = next;
    }
    covered && start < end
}

impl RichLocalSession {
    /// Replace one text range by one merge field unit whose text is exactly `label`.
    ///
    /// The range must lie in one paragraph, heading or section summary; it may be collapsed
    /// (insertion at a caret). It is snapped outward like every selection, so a selected unit
    /// is replaced whole. The unit carries the styles of the range start without any atomic
    /// unit, and the caret lands after it without inheriting it. One history group.
    /// # Errors
    /// A non-V6 context, a name, label or default outside its law, a missing, cross-block or
    /// code/non-text target, stale/read-only owners and admission failures are atomic.
    pub fn insert_merge_field(
        &mut self,
        snapshot: &RichLocalSnapshot,
        target: &RichSelectionKind,
        name: &str,
        label: &str,
        default: Option<&str>,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.replace_with_merge_field(snapshot, target, name, label, default, false)
    }

    /// Replace the merge field unit(s) the snapped `target` covers by one field with the
    /// given name, label and default (one history group).
    /// # Errors
    /// As [`Self::insert_merge_field`], and [`RichTemplateError::Target`] when the snapped
    /// range is empty or covers text that is not a merge field.
    pub fn set_merge_field(
        &mut self,
        snapshot: &RichLocalSnapshot,
        target: &RichSelectionKind,
        name: &str,
        label: &str,
        default: Option<&str>,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.replace_with_merge_field(snapshot, target, name, label, default, true)
    }

    fn replace_with_merge_field(
        &mut self,
        snapshot: &RichLocalSnapshot,
        target: &RichSelectionKind,
        name: &str,
        label: &str,
        default: Option<&str>,
        existing: bool,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_templates()?;
        let field = RichMergeField::try_new(name, label, default).map_err(RichActionError::from)?;
        let selection = RichSelection::try_new(&self.state.document, target.clone())?;
        let RichSelectionKind::TextRange { anchor, focus } = selection.kind() else {
            return Err(RichActionError::from(RichTemplateError::Target).into());
        };
        let node = (anchor.block() == focus.block())
            .then(|| {
                self.state
                    .document
                    .block_path(anchor.block())
                    .and_then(|path| self.state.document.document().node_at(path).ok())
                    .and_then(NodeRef::as_element)
            })
            .flatten()
            .filter(|node| {
                matches!(
                    node.kind().as_str(),
                    "breditor/paragraph" | "breditor/heading" | "breditor/details-summary"
                )
            })
            .ok_or(RichActionError::from(RichTemplateError::Target))?;
        let (start, end) = ordered(&self.state.document, anchor, focus)?;
        if existing && !covers_only_fields(node, start.offset().get(), end.offset().get()) {
            return Err(RichActionError::from(RichTemplateError::Target).into());
        }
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
            TextRun::try_new(field.label(), with_merge_field(&base, &field))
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

    /// Wrap the direct sibling range `first..=last` in one template slot with the fresh
    /// identity `wrapper`. The selection is mapped.
    /// # Errors
    /// A name or label outside its law, a used name, a range inside or holding a slot,
    /// invalid boundaries, a reused identity, a non-V6 context and stale/read-only owners
    /// are atomic.
    #[allow(clippy::too_many_arguments)]
    pub fn wrap_template_slot(
        &mut self,
        snapshot: &RichLocalSnapshot,
        first: &BlockId,
        last: &BlockId,
        wrapper: &BlockId,
        name: &str,
        label: &str,
        required: bool,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_templates()?;
        let action = WrapTemplateSlot::capture(
            &self.state.document,
            first,
            last,
            wrapper,
            name,
            label,
            required,
        )?;
        self.dispatch(snapshot, &[RichAction::WrapTemplateSlot(action)], RichSelectionUpdate::Map)
    }

    /// Change the name, label and required flag of slot `slot`.
    /// # Errors
    /// A non-slot target, a name or label outside its law, a used name, a non-V6 context and
    /// stale/read-only owners are atomic.
    pub fn set_template_slot(
        &mut self,
        snapshot: &RichLocalSnapshot,
        slot: &BlockId,
        name: &str,
        label: &str,
        required: bool,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_templates()?;
        let action = SetTemplateSlot::capture(&self.state.document, slot, name, label, required)?;
        self.dispatch(snapshot, &[RichAction::SetTemplateSlot(action)], RichSelectionUpdate::Map)
    }

    /// Remove slot `slot`, keeping its flow in place.
    /// # Errors
    /// A non-slot target, a non-V6 context and stale/read-only owners are atomic.
    pub fn unwrap_template_slot(
        &mut self,
        snapshot: &RichLocalSnapshot,
        slot: &BlockId,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_templates()?;
        let action = UnwrapTemplateSlot::capture(&self.state.document, slot)?;
        self.dispatch(snapshot, &[RichAction::UnwrapTemplateSlot(action)], RichSelectionUpdate::Map)
    }

    fn require_templates(&self) -> Result<(), RichLocalSessionError> {
        if self.context.schema().supports_rich_templates() {
            Ok(())
        } else {
            Err(RichActionError::from(RichTemplateError::Profile).into())
        }
    }
}
