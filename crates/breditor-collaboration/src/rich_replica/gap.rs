//! Gap cursor commands (docs/RICH_GAP_CURSOR.md). Movement is local UI; text at
//! a gap lowers to one original paragraph insertion.
use super::{
    Command, PendingFormatsUpdate, RichReplica, SelectionUpdate, SharedObservation,
    actions::InsertBlocks,
    selection::{Selection, TextPoint},
};
use crate::{Error, anchor::Affinity};
use breditor_core::rich_content::{
    FlowMove, FlowNavigationOutcome, RichSelectionKind, gap_neighbour_atom,
    navigate_flow_with_gaps,
};

impl RichReplica {
    /// Flow movement with gap stops; read-only owners may move. Returns whether it moved.
    /// # Errors
    /// Stale/foreign guards or an invalid proof publish nothing.
    pub fn navigate_flow_with_gaps_guarded(
        &mut self,
        observation: &SharedObservation,
        movement: FlowMove,
    ) -> Result<bool, Error> {
        self.check(observation)?;
        let Some(source) = self.selection()? else {
            return Ok(false);
        };
        let proof = source.admit(&self.document)?;
        let FlowNavigationOutcome::Moved(destination) =
            navigate_flow_with_gaps(&self.document, &proof, movement)
                .map_err(|_| Error::Contract("shared gap navigation"))?
        else {
            return Ok(false);
        };
        let selection = match destination.kind() {
            RichSelectionKind::Node(id) => Selection::Node { block: id.as_str().into() },
            RichSelectionKind::TextRange { anchor, focus } => Selection::TextRange {
                anchor: TextPoint::from_core(anchor)?,
                focus: TextPoint::from_core(focus)?,
            },
            RichSelectionKind::Gap(gap) => Selection::from_gap(gap),
            RichSelectionKind::Grid { .. } | RichSelectionKind::Document => {
                return Err(Error::Contract("shared gap destination"));
            }
        };
        self.set_selection(Some(&selection))
    }

    /// Backspace (`Before`) / Delete (`After`) at a gap selects that side's atom;
    /// nothing is deleted. Returns whether the selection changed.
    /// # Errors
    /// Stale/foreign guards or a gap that is no longer valid publish nothing.
    pub fn select_gap_neighbour_guarded(
        &mut self,
        observation: &SharedObservation,
        movement: FlowMove,
    ) -> Result<bool, Error> {
        self.check(observation)?;
        let Some(source @ Selection::Gap { .. }) = self.selection()? else {
            return Ok(false);
        };
        let proof = source.admit(&self.document)?;
        let RichSelectionKind::Gap(gap) = proof.kind() else {
            return Err(Error::Contract("shared gap admission"));
        };
        match gap_neighbour_atom(&self.document, gap, movement)
            .map_err(|_| Error::Contract("shared gap neighbour"))?
        {
            Some(atom) => self.set_selection(Some(&Selection::Node { block: atom.as_str().into() })),
            None => Ok(false),
        }
    }

    /// Insert one fresh plain paragraph holding `text` at the selected gap and put
    /// the caret at its end; empty text is Enter at a gap. One history group.
    /// # Errors
    /// Stale/read-only, a non-gap selection, line breaks, invalid/reused identities
    /// and limits publish nothing.
    pub fn insert_text_at_gap_guarded(
        &mut self,
        observation: &SharedObservation,
        paragraph: &str,
        text: &str,
    ) -> Result<bool, Error> {
        self.check(observation)?;
        self.require_writable()?;
        let Some(source @ Selection::Gap { .. }) = self.selection()? else {
            return Err(Error::Contract("text at a gap requires a gap selection"));
        };
        let proof = source.admit(&self.document)?;
        let RichSelectionKind::Gap(gap) = proof.kind() else {
            return Err(Error::Contract("shared gap admission"));
        };
        if text.contains(['\n', '\r']) {
            return Err(Error::Contract("text at a gap is one line"));
        }
        let id = super::paragraphs::id(paragraph)?;
        if self.document.block_path(&id).is_some() {
            return Err(Error::Contract("text at a gap requires a fresh paragraph"));
        }
        let parent =
            super::apply_markdown_input_rule::parent(&self.document, gap.position().parent())?;
        let before = gap.position().before().map(|id| id.as_str().to_owned());
        let offset = u32::try_from(text.encode_utf16().count()).map_err(|_| Error::Offset)?;
        let next = TextPoint { block: paragraph.into(), offset, affinity: Affinity::After };
        self.apply_with_state(
            vec![Command::InsertBlocks(InsertBlocks {
                parent,
                before,
                nodes: vec![super::atom_edit::paragraph(paragraph, text)?],
            })],
            SelectionUpdate::Set(Some(Selection::TextRange { anchor: next.clone(), focus: next })),
            PendingFormatsUpdate::Set(Some(vec![])),
        )
    }
}
