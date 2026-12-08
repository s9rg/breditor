//! Host API proposals: the server captures an account's native command intent as one ordinary
//! source-proven proposal packet, exactly as a browser client would, without authoring anything.
//!
//! The capture replica is transient: it joins the caller's own Reader catchup under a reserved
//! writer identity that is never leased, registered or allowed to author, captures the packet and is
//! dropped. Publication then goes through the same authenticated admission as a socket proposal
//! (current propose right, author equal to the caller, native source proof, budgets).
use super::Room;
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

/// A captured proposal, or the current revision when the caller's base is stale.
pub enum CommandProposalCapture {
    /// The caller's base revision is not the room's current revision.
    Stale(String),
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
            DocumentSuggestionDraft {
                scope: DocumentSuggestionScope::Commands,
                edit: DocumentSuggestionEdit::Commands(commands),
            },
        )?;
        Ok(CommandProposalCapture::Captured(packet))
    }
}
