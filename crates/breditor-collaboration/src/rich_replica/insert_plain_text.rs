//! Plain caret input authors exact pending/affinity-derived styles and one advanced-caret group.
use super::{
    Command, PendingFormatsUpdate, RichReplica, SelectionUpdate, SharedObservation,
    actions::{InsertText, SetFormat},
    selection::{Selection, TextPoint},
};
use crate::{Error, anchor::Affinity};
use breditor_core::{
    codec::RichFormatsJsonCodec,
    position::Point,
    rich_content::{BlockId, ResolvedRichSelection},
    state::EditorContext,
};
use serde_json::Value;
use std::collections::BTreeMap;

impl RichReplica {
    /// Type at a shared caret or replace its selected range with admitted source-run formats.
    /// Successful caret input retains the admitted formats for the next key;
    /// deriving again at the new boundary would instead select the right run.
    /// # Errors
    /// Unsupported/non-text ranges, invalid input or failed publication preserve all owner state.
    pub fn insert_plain_text(&mut self, text: &str) -> Result<bool, Error> {
        self.require_writable()?;
        let selection = self.selection()?.ok_or(Error::Contract("shared typing requires caret"))?;
        if selection.caret().is_none() {
            return self.replace_plain_selection(text, &selection);
        }
        let point = selection.caret().ok_or(Error::Contract("shared typing requires caret"))?;
        if text.is_empty() {
            return Ok(false);
        }
        let (commands, selection, pending) = self.plan_plain_caret_input(text, point)?;
        self.apply_with_state(commands, selection, pending)
    }
    pub(super) fn plan_plain_caret_input(
        &self,
        text: &str,
        point: &TextPoint,
    ) -> Result<(Vec<Command>, SelectionUpdate, PendingFormatsUpdate), Error> {
        if text.len() > 64 * 1024 {
            return Err(Error::Limit("shared typing bytes"));
        }
        let length = u32::try_from(text.encode_utf16().count()).map_err(|_| Error::Offset)?;
        let selection = Selection::TextRange { anchor: point.clone(), focus: point.clone() };
        let formats = self.inward_range_formats(point, self.effective_formats(&selection)?);
        let desired = formats
            .iter()
            .map(|format| {
                Ok((
                    format["type"]
                        .as_str()
                        .ok_or(Error::Contract("shared typing format kind"))?
                        .to_owned(),
                    format.clone(),
                ))
            })
            .collect::<Result<BTreeMap<_, _>, Error>>()?;
        let mut commands = vec![Command::InsertText(InsertText {
            block: point.block.clone(),
            offset: point.offset,
            text: text.into(),
        })];
        for (kind, format) in self.block_formats(&point.block)? {
            if !desired.contains_key(&kind) {
                commands.push(mark(point, length, format, false));
            }
        }
        for format in desired.into_values() {
            commands.push(mark(point, length, format, true));
        }
        let next = TextPoint {
            block: point.block.clone(),
            offset: point.offset.checked_add(length).ok_or(Error::Offset)?,
            affinity: Affinity::After,
        };
        Ok((
            commands,
            SelectionUpdate::Set(Some(Selection::TextRange { anchor: next.clone(), focus: next })),
            PendingFormatsUpdate::Set(Some(formats)),
        ))
    }
    /// Guard caret input against every content, selection, pending-format and history publication.
    /// # Errors
    /// A stale/foreign observation rejects before input admission or planning.
    pub fn insert_plain_text_guarded(
        &mut self,
        observation: &SharedObservation,
        text: &str,
    ) -> Result<bool, Error> {
        self.check(observation)?;
        self.insert_plain_text(text)
    }
    /// Effective caret formats for new text. The opt-in ruby extension's annotation
    /// (`breditor-ruby/ruby`) is never inherited, exactly like the local core: a reading
    /// belongs to its exact base. The opt-in footnote extension's reference
    /// (`breditor-footnote/footnote`) is never inherited either: a note belongs to its exact anchor,
    /// and neither is a rich V6 inline HTML comment (`breditor/html-comment-anchor`).
    /// Only profiles that admit those kinds can contain them.
    pub(super) fn effective_formats(&self, selection: &Selection) -> Result<Vec<Value>, Error> {
        let mut formats = self.inherited_formats(selection)?;
        formats.retain(|format| {
            format["type"] != RUBY_FORMAT
                && format["type"] != FOOTNOTE_FORMAT
                && format["type"] != breditor_core::rich_content::RICH_HTML_COMMENT_ANCHOR_FORMAT
                && format["type"] != breditor_core::rich_content::RICH_NOTE_REFERENCE_FORMAT
        });
        Ok(formats)
    }
    fn inherited_formats(&self, selection: &Selection) -> Result<Vec<Value>, Error> {
        if let Some(formats) = self.pending_formats() {
            return Ok(formats.to_vec());
        }
        let ResolvedRichSelection::TextRange { focus, .. } = selection
            .admit(&self.document)?
            .resolve(&self.document)
            .map_err(|_| Error::Contract("shared typing selection"))?
        else {
            return Err(Error::Contract("shared typing selection"));
        };
        let Point::Text { text_path, utf16_offset, .. } = focus else {
            return Ok(vec![]);
        };
        let node = self
            .document
            .document()
            .node_at(&text_path)
            .map_err(|_| Error::Contract("shared typing run"))?
            .as_text()
            .ok_or(Error::Contract("shared typing run"))?;
        let codec = RichFormatsJsonCodec::new(EditorContext::new(
            self.codec.schema().clone(),
            self.codec.limits().clone(),
        ));
        let mut formats: Vec<Value> = serde_json::from_str(
            &codec.encode(node.formats()).map_err(|_| Error::Contract("shared typing formats"))?,
        )?;
        // A V6 inline HTML element is like a link run: text typed at either of its edges stays
        // outside it, exactly like the local core.
        if utf16_offset == 0 || utf16_offset >= node.utf16_len() {
            formats.retain(|format| {
                format["type"] != breditor_core::rich_content::RICH_HTML_INLINE_FORMAT
            });
        }
        Ok(formats)
    }
    pub(super) fn block_formats(&self, block: &str) -> Result<BTreeMap<String, Value>, Error> {
        let node = self
            .document
            .document()
            .node_at(
                self.document
                    .block_path(
                        &BlockId::try_new(block)
                            .map_err(|_| Error::Contract("shared typing block"))?,
                    )
                    .ok_or(Error::Contract("shared typing block"))?,
            )
            .map_err(|_| Error::Contract("shared typing block"))?
            .as_element()
            .ok_or(Error::Contract("shared typing block"))?;
        let codec = RichFormatsJsonCodec::new(EditorContext::new(
            self.codec.schema().clone(),
            self.codec.limits().clone(),
        ));
        let mut kinds = BTreeMap::new();
        for run in node.children().iter().filter_map(breditor_core::document::NodeRef::as_text) {
            let formats: Vec<Value> = serde_json::from_str(
                &codec
                    .encode(run.formats())
                    .map_err(|_| Error::Contract("shared typing run formats"))?,
            )?;
            for format in formats {
                kinds
                    .entry(
                        format["type"]
                            .as_str()
                            .ok_or(Error::Contract("shared typing format kind"))?
                            .to_owned(),
                    )
                    .or_insert(format);
            }
        }
        Ok(kinds)
    }
}
/// The opt-in ruby V1 extension format kind (`breditor_core::rich_content::RICH_RUBY_FORMAT_V1`).
const RUBY_FORMAT: &str = breditor_core::rich_content::RICH_RUBY_FORMAT_V1;
/// The opt-in footnote V1 extension format kind (`breditor_core::rich_content::RICH_FOOTNOTE_FORMAT_V1`).
const FOOTNOTE_FORMAT: &str = breditor_core::rich_content::RICH_FOOTNOTE_FORMAT_V1;

fn mark(point: &TextPoint, length: u32, format: Value, enabled: bool) -> Command {
    Command::SetFormat(SetFormat {
        block: point.block.clone(),
        offset: point.offset,
        length,
        format,
        enabled,
    })
}
