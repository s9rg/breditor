//! Review-aware export (`tracked-changes-review-export@1`): the accepted document plus every
//! proposal in the room's suggestion lane with its state and permitted attribution.
//!
//! The export distinguishes `pending`, `accepted` and `rejected` proposals, each with its
//! authenticated author, title, host time, publication sequence and, once decided, the deciding
//! account and decision sequence. Proposed content is the proposal's immutable native intent
//! (its draft) exactly as published. Nothing in it is a credential: no writer resume credentials,
//! leases, tokens, client outboxes or queued mutation packets exist in the room's suggestion
//! state, and the accepted document is the same canonical snapshot as the accepted-only export.
use super::{Room, SuggestionDecision};
use crate::{Error, Result};
use serde::Serialize;
use serde_json::Value;

/// Lifecycle state of one proposal in a review export.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ReviewExportStatus {
    /// Published, not decided.
    Pending,
    /// Accepted once; its effect is part of the accepted document.
    Accepted,
    /// Rejected; it never changed accepted content.
    Rejected,
}
/// The final decision of one proposal.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewExportDecision {
    /// Server-authenticated deciding account.
    pub principal: String,
    /// Decision's canonical room-log sequence.
    pub sequence: String,
}
/// One proposal in a review export.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewExportSuggestion {
    /// Content-addressed immutable proposal identity.
    pub id: String,
    /// Plain display title (never markup).
    pub title: String,
    /// Authenticated author.
    pub author: String,
    /// Host-supplied creation time (decimal Unix milliseconds).
    pub created_at_ms: String,
    /// First publication's canonical room-log sequence.
    pub published_sequence: String,
    /// Pending, accepted or rejected.
    pub status: ReviewExportStatus,
    /// The final decision, when there is one.
    pub decision: Option<ReviewExportDecision>,
    /// The proposal's immutable native intent (draft), as published.
    pub proposed: Value,
}

impl Room {
    /// Every proposal in publication order with its current state, for a review-aware export.
    /// # Errors
    /// Denied readers, a disabled suggestion lane, malformed stored packets and uncertain storage.
    pub fn document_review_export(&self, principal: &str) -> Result<Vec<ReviewExportSuggestion>> {
        self.reader(principal)?;
        let state = self.suggestions_state()?;
        let mut suggestions = Vec::with_capacity(state.proposals.len());
        for proposal in state.proposals.values() {
            let info = &proposal.publication.suggestion;
            let packet: Value = serde_json::from_str(&proposal.packet)?;
            let proposed = packet
                .get("data")
                .and_then(|data| data.get("draft"))
                .cloned()
                .ok_or(Error::NeedsRecovery)?;
            let (status, decision) = match &proposal.decision {
                None => (ReviewExportStatus::Pending, None),
                Some(decision) => (
                    match decision.decision {
                        SuggestionDecision::Accept => ReviewExportStatus::Accepted,
                        SuggestionDecision::Reject => ReviewExportStatus::Rejected,
                    },
                    Some(ReviewExportDecision {
                        principal: decision.principal.clone(),
                        sequence: decision.sequence.clone(),
                    }),
                ),
            };
            suggestions.push(ReviewExportSuggestion {
                id: info.id.clone(),
                title: info.title.clone(),
                author: info.author.as_str().to_owned(),
                created_at_ms: info.created_at_ms.clone(),
                published_sequence: proposal.publication.sequence.clone(),
                status,
                decision,
                proposed,
            });
        }
        suggestions.sort_by_key(|s| s.published_sequence.parse::<u64>().unwrap_or(u64::MAX));
        Ok(suggestions)
    }
}
