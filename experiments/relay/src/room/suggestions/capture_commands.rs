//! Host API proposals: the server captures an account's native command intent as one ordinary
//! source-proven proposal packet, exactly as a browser client would, without authoring anything.
//!
//! The capture replica is transient: it joins the caller's own Reader catchup under a reserved
//! writer identity that is never leased, registered or allowed to author, captures the packet and is
//! dropped. Publication then goes through the same authenticated admission as a socket proposal
//! (current propose right, author equal to the caller, native source proof, budgets).
use super::{DurableDocumentSuggestion, Room};
use crate::{Error, Result};
use breditor_collab_feasibility::{
    review::ReviewPrincipalId,
    rich_replica::{
        Command, DocumentSuggestionDraft, DocumentSuggestionEdit, DocumentSuggestionScope,
    },
};

/// Transient capture identity: above every client allocation (2..=1024) and distinct from the
/// reserved suggestion-effect writer. Nothing is ever authored under it.
const CAPTURE_WRITER: &str = "18446744073709551613";

/// A captured proposal, an existing identical one, or the current revision when the base is stale.
pub enum CommandProposalCapture {
    /// The caller's base revision is not the room's current revision.
    Stale(String),
    /// The caller already has an undecided proposal with this title and these exact commands (a
    /// retry): it is returned as a duplicate and nothing new is captured or appended.
    Duplicate(Box<DurableDocumentSuggestion>),
    /// The proposal packet, authored by the caller, ready for ordinary publication.
    Captured(String),
}

impl Room {
    /// Capture `commands` at exactly `base` as one proposal titled `title` by `principal`. Nothing is
    /// appended; the caller publishes the packet with [`Room::publish_document_suggestion`].
    /// # Errors
    /// No current propose right, a disabled lane, an invalid title or time, commands that are
    /// invalid or have no effect against the current document, or budgets.
    pub fn capture_document_command_proposal(
        &self,
        principal: &str,
        base: &str,
        title: &str,
        created_at_ms: &str,
        commands: Vec<Command>,
    ) -> Result<CommandProposalCapture> {
        if !self.suggestion_permissions(principal)?.can_propose {
            return Err(Error::Permission);
        }
        let current = self.document_revision()?;
        if base != current {
            return Ok(CommandProposalCapture::Stale(current));
        }
        let draft = DocumentSuggestionDraft {
            scope: DocumentSuggestionScope::Commands,
            edit: DocumentSuggestionEdit::Commands(commands),
        };
        if let Some(existing) = self.pending_command_proposal(principal, title, &draft)? {
            return Ok(CommandProposalCapture::Duplicate(Box::new(existing)));
        }
        let replica = self.shared_profile().join_frame(
            self.shared_document_id().into(),
            CAPTURE_WRITER.into(),
            &self.catchup(principal)?,
        )?;
        if replica.causal_version() != base {
            return Err(Error::Contract("proposal capture differs from room"));
        }
        let author = ReviewPrincipalId::try_new(principal)
            .map_err(|_| Error::Contract("proposal author"))?;
        let packet = replica.capture_document_suggestion_guarded(
            &replica.observe()?,
            title,
            author,
            created_at_ms,
            draft,
        )?;
        Ok(CommandProposalCapture::Captured(packet))
    }
    /// The caller's undecided proposal with exactly this title and draft, if any. Server-captured
    /// packets carry the server's creation time, so a retried request would otherwise publish a
    /// second, separate proposal.
    fn pending_command_proposal(
        &self,
        principal: &str,
        title: &str,
        draft: &DocumentSuggestionDraft,
    ) -> Result<Option<DurableDocumentSuggestion>> {
        let wanted = serde_json::to_value(draft)?;
        let state = self.suggestions_state()?;
        for proposal in state.proposals.values() {
            let info = &proposal.publication.suggestion;
            if proposal.decision.is_some()
                || info.author.as_str() != principal
                || info.title != title
            {
                continue;
            }
            let packet: serde_json::Value = serde_json::from_str(&proposal.packet)?;
            if packet["data"]["draft"] == wanted {
                return Ok(Some(DurableDocumentSuggestion {
                    descriptor: self.document_suggestions_descriptor(principal)?,
                    publication: proposal.publication.clone(),
                    duplicate: true,
                }));
            }
        }
        Ok(None)
    }
}
