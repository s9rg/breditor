//! Gap cursor commands (`docs/RICH_GAP_CURSOR.md`). Movement is local UI; text at
//! a gap lowers to one original paragraph insertion.
use super::{
    Command, PendingFormatsUpdate, RichReplica, SelectionUpdate, SharedObservation,
    actions::{InsertBlocks, PasteCarriedNotes},
    selection::{Selection, TextPoint},
    typing_history::{Kind, Request, separator},
};
use crate::{Error, anchor::Affinity};
use breditor_core::rich_content::{
    FlowMove, FlowNavigationOutcome, RichSelectionKind, gap_neighbour_atom, navigate_flow_with_gaps,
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
            Some(atom) => {
                self.set_selection(Some(&Selection::Node { block: atom.as_str().into() }))
            }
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
        let (commands, selection, pending) = self.plan_gap_insert(paragraph, text)?;
        self.apply_with_state(commands, selection, pending)
    }

    /// One fresh paragraph holding pasted inline runs (with their formats) at the
    /// selected gap; the caller already checked the observation and writability.
    pub(super) fn paste_runs_at_gap(
        &mut self,
        paragraph: &str,
        runs: &[serde_json::Value],
        carried: Option<PasteCarriedNotes>,
    ) -> Result<bool, Error> {
        let units = runs
            .iter()
            .map(|run| run["text"].as_str().map_or(0, |text| text.encode_utf16().count()))
            .sum::<usize>();
        let node = serde_json::json!({"kind":"element","type":"breditor/paragraph","entityId":null,
            "properties":{"breditor/block-id":paragraph},"children":runs});
        let (mut commands, selection, _) = self.plan_gap_nodes(&[paragraph], vec![node], units)?;
        commands.extend(carried.map(Command::PasteCarriedNotes));
        self.apply_with_state(commands, selection, PendingFormatsUpdate::Set(None))
    }

    /// Plain text pasted or dropped at the selected gap: one fresh plain paragraph
    /// per line (`paragraphs` holds one fresh ID per line), caret at the end of the
    /// last, one history group.
    /// # Errors
    /// As [`Self::insert_text_at_gap_guarded`]; the ID count must match the lines.
    pub fn insert_lines_at_gap_guarded(
        &mut self,
        observation: &SharedObservation,
        paragraphs: &[String],
        text: &str,
    ) -> Result<bool, Error> {
        self.check(observation)?;
        self.require_writable()?;
        let lines: Vec<&str> =
            text.split("\r\n").flat_map(|part| part.split(['\n', '\r'])).collect();
        if lines.len() != paragraphs.len() || lines.len() > 4096 {
            return Err(Error::Contract("one fresh paragraph per pasted line"));
        }
        let nodes = paragraphs
            .iter()
            .zip(&lines)
            .map(|(id, line)| super::atom_edit::paragraph(id, line))
            .collect::<Result<Vec<_>, Error>>()?;
        let ids: Vec<&str> = paragraphs.iter().map(String::as_str).collect();
        let units = lines.last().map_or(0, |line| line.encode_utf16().count());
        let (commands, selection, _) = self.plan_gap_nodes(&ids, nodes, units)?;
        self.apply_with_state(commands, selection, PendingFormatsUpdate::Set(None))
    }

    /// Typing at a gap: starts a typing-v1 burst that later caret typing joins,
    /// so one Undo removes the paragraph and the typed run. Empty text publishes nothing.
    /// # Errors
    /// As [`Self::insert_text_at_gap_guarded`], plus disabled typing history.
    pub fn insert_typing_text_at_gap_guarded(
        &mut self,
        observation: &SharedObservation,
        paragraph: &str,
        text: &str,
        clock_ms: u64,
    ) -> Result<bool, Error> {
        self.check(observation)?;
        self.require_writable()?;
        if !self.typing_history_enabled() {
            return Err(Error::Contract("shared typing history disabled"));
        }
        let (commands, selection, pending) = self.plan_gap_insert(paragraph, text)?;
        if text.is_empty() {
            return Ok(false);
        }
        let request = Request {
            join: false,
            kind: Kind::Insert,
            clock: clock_ms,
            formats: vec![],
            isolated: separator(text),
        };
        self.apply_with_state_inner(commands, selection, pending, Some(request), None)
    }

    fn plan_gap_insert(
        &self,
        paragraph: &str,
        text: &str,
    ) -> Result<(Vec<Command>, SelectionUpdate, PendingFormatsUpdate), Error> {
        if text.contains(['\n', '\r']) {
            return Err(Error::Contract("text at a gap is one line"));
        }
        let node = super::atom_edit::paragraph(paragraph, text)?;
        self.plan_gap_nodes(&[paragraph], vec![node], text.encode_utf16().count())
    }

    fn plan_gap_nodes(
        &self,
        paragraphs: &[&str],
        nodes: Vec<serde_json::Value>,
        units: usize,
    ) -> Result<(Vec<Command>, SelectionUpdate, PendingFormatsUpdate), Error> {
        let Some(source @ Selection::Gap { .. }) = self.selection()? else {
            return Err(Error::Contract("insertion at a gap requires a gap selection"));
        };
        let proof = source.admit(&self.document)?;
        let RichSelectionKind::Gap(gap) = proof.kind() else {
            return Err(Error::Contract("shared gap admission"));
        };
        let mut fresh = std::collections::BTreeSet::new();
        for paragraph in paragraphs {
            let id = super::paragraphs::id(paragraph)?;
            if self.document.block_path(&id).is_some() || !fresh.insert(*paragraph) {
                return Err(Error::Contract("text at a gap requires a fresh paragraph"));
            }
        }
        let paragraph =
            *paragraphs.last().ok_or(Error::Contract("text at a gap requires a paragraph"))?;
        let parent =
            super::apply_markdown_input_rule::parent(&self.document, gap.position().parent())?;
        let before = gap.position().before().map(|id| id.as_str().to_owned());
        let offset = u32::try_from(units).map_err(|_| Error::Offset)?;
        let next = TextPoint { block: paragraph.into(), offset, affinity: Affinity::After };
        Ok((
            vec![Command::InsertBlocks(InsertBlocks { parent, before, nodes })],
            SelectionUpdate::Set(Some(Selection::TextRange { anchor: next.clone(), focus: next })),
            PendingFormatsUpdate::Set(Some(vec![])),
        ))
    }
}
