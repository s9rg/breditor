//! Mixed text-and-format proposals: one complete text intent plus ordered formatting steps.
//!
//! The text intent is proved exactly as a sole text proposal (complete original scalar set,
//! structural witnesses) and re-planned in its own original family, one ordinary
//! `ReplaceTextRange` over the mapped current range with the original runs; every formatting step
//! is carried onto its surviving originals exactly as a format-only proposal. The child is one
//! ordinary command batch (formats first, then the text step, so no format offset depends on the
//! text edit). A general compound must be the sole command of its batch, so a mixed revision
//! cannot keep intervening peer text: intervening text refuses it under either policy. Any text or
//! format refusal refuses the whole proposal: no step is dropped, narrowed or applied alone.
use super::{
    DocumentSuggestionDraft, DocumentSuggestionEdit, DocumentSuggestionFormatRebase,
    DocumentSuggestionFormatRebaseConflict, DocumentSuggestionTextRebase as Rebase,
    DocumentSuggestionTextRebaseConflict as Conflict, DocumentSuggestionTextRebasePolicy as Policy,
    evaluate_commands,
    packet::Packet,
    rebase_format_steps::{FormatRebaseSteps, plan},
    rebase_text_intent,
    rebase_text_target::{self, Source, Target},
};
use crate::{
    Error,
    rich_replica::{
        Command, RichReplica, SharedObservation,
        actions::{ReplaceTextRange, SetFormat},
        selection::Selection,
    },
};

/// A supported mixed batch: exactly one text intent and at least one formatting step.
pub(super) struct Mixed<'a> {
    text: &'a Command,
    formats: Vec<&'a SetFormat>,
}
/// The text intent's single block, when it touches exactly one.
fn single_block(command: &Command) -> Option<&str> {
    match command {
        Command::InsertText(value) => Some(&value.block),
        Command::DeleteText(value) => Some(&value.block),
        Command::ReplaceTextRange(value) => {
            (value.anchor.block == value.focus.block).then_some(value.anchor.block.as_str())
        }
        _ => None,
    }
}
/// Split a batch into its text intent and formatting steps. Formatting steps before the text intent
/// address the source directly (formats never move text). A step after it is admitted only when the
/// text intent stays inside one block and the step addresses another block, so its offsets are
/// source offsets too; any other ordering is unsupported rather than reinterpreted.
pub(super) fn split(edit: &DocumentSuggestionEdit) -> Option<Mixed<'_>> {
    let DocumentSuggestionEdit::Commands(commands) = edit else { return None };
    let mut text = None;
    let mut formats = vec![];
    for command in commands {
        match command {
            Command::SetFormat(action) => {
                if let Some(text) = text {
                    let block = single_block(text)?;
                    if action.block == block {
                        return None;
                    }
                }
                formats.push(action);
            }
            Command::InsertText(_) | Command::DeleteText(_) | Command::ReplaceTextRange(_) => {
                if text.replace(command).is_some() {
                    return None;
                }
            }
            _ => return None,
        }
    }
    Some(Mixed { text: text?, formats }).filter(|mixed| !mixed.formats.is_empty())
}
fn format_refusal(result: DocumentSuggestionFormatRebase) -> Result<Rebase, Error> {
    Ok(match result {
        DocumentSuggestionFormatRebase::Pending { missing } => Rebase::Pending { missing },
        DocumentSuggestionFormatRebase::Unsupported => Rebase::Unsupported,
        DocumentSuggestionFormatRebase::Conflict { reason } => Rebase::Conflict {
            reason: match reason {
                DocumentSuggestionFormatRebaseConflict::Range { reason } => {
                    Conflict::Range { reason }
                }
                DocumentSuggestionFormatRebaseConflict::FormatChanged => {
                    Conflict::FormattingChanged
                }
            },
        },
        DocumentSuggestionFormatRebase::Captured { .. } => {
            return Err(Error::Contract("mixed rebase format plan"));
        }
    })
}
impl RichReplica {
    pub(super) fn rebase_mixed_suggestion_text(
        &self,
        observed: &SharedObservation,
        previous: &str,
        packet: &Packet,
        mixed: &Mixed<'_>,
        label: (&str, &str),
    ) -> Result<Rebase, Error> {
        let (title, created_at_ms) = label;
        let Some(source) = self.historical_review_document(&packet.data.source_anchor_json)? else {
            return Ok(Rebase::Pending {
                missing: self
                    .review_anchor_missing_dependencies(&packet.data.source_anchor_json)?,
            });
        };
        let original = evaluate_commands::evaluate_as_writer(
            self,
            &source.doc,
            &source.document,
            &source.canonical,
            &packet.data.draft,
            self.doc.peer_id(),
        )?;
        if original.canonical == source.canonical {
            return Err(Error::Contract("mixed rebase requires original source effect"));
        }
        let mut commands =
            match plan(self, &packet.data.source_anchor_json, &source.canonical, &mixed.formats)? {
                FormatRebaseSteps::Planned(commands) => commands,
                FormatRebaseSteps::NotReady(result) => return format_refusal(result),
            };
        let text = DocumentSuggestionDraft {
            scope: packet.data.draft.scope,
            edit: DocumentSuggestionEdit::Commands(vec![mixed.text.clone()]),
        };
        let request = rebase_text_intent::request(&text.edit, &original.doc)?;
        let target = match rebase_text_target::resolve(
            self,
            &Source {
                doc: &source.doc,
                document: &source.document,
                canonical: &source.canonical,
                anchor: &packet.data.source_anchor_json,
                draft: &text,
            },
            &request,
            Policy::RejectInterveningText,
        )? {
            Target::Ready { selection, .. } => selection,
            Target::NotReady(result) => return Ok(result),
        };
        let Selection::TextRange { anchor, focus } = target else {
            return Err(Error::Contract("mixed rebase text target"));
        };
        commands.push(Command::ReplaceTextRange(ReplaceTextRange {
            anchor,
            focus,
            runs: request.runs,
        }));
        // Fragmented formatting steps plus the text step must still fit one suggestion batch.
        if commands.len() > 64 {
            return Ok(Rebase::Unsupported);
        }
        let draft = DocumentSuggestionDraft {
            scope: packet.data.draft.scope,
            edit: DocumentSuggestionEdit::Commands(commands),
        };
        let revision_packet_json = self.capture_document_suggestion_revision_guarded(
            observed,
            previous,
            title,
            created_at_ms,
            draft,
        )?;
        Ok(Rebase::Captured { revision_packet_json })
    }
}
