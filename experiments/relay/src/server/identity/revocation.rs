//! Host-pluggable revocation, consulted on every authenticated request and every socket message.
use super::{AuthenticatedPrincipal, IdentityError};
use std::{collections::BTreeSet, sync::RwLock};

/// Decides whether an otherwise valid principal has been revoked.
///
/// The document server consults it after every successful [`super::IdentityAdapter::identify`],
/// before every message a connected socket sends, and on each live-socket recheck. Keep it fast
/// (an in-memory set or a local cache the host refreshes); non-static adapters' checks run on
/// Tokio's blocking pool.
pub trait RevocationCheck: Send + Sync {
    /// `Ok(())` when the principal may proceed.
    /// # Errors
    /// [`IdentityError::Revoked`] when the subject, token ID or session is revoked, or
    /// [`IdentityError::Unavailable`] when the revocation store cannot be read (fail closed).
    fn check(&self, principal: &AuthenticatedPrincipal) -> Result<(), IdentityError>;
}

/// In-memory reference [`RevocationCheck`] by subject, token ID (`jti`) or session ID (`sid`).
/// Entries never expire on their own; hosts remove them (for example after the token's `exp`).
#[derive(Default)]
pub struct RevocationList {
    subjects: RwLock<BTreeSet<String>>,
    token_ids: RwLock<BTreeSet<String>>,
    sessions: RwLock<BTreeSet<String>>,
}
fn edit(set: &RwLock<BTreeSet<String>>, value: &str, revoked: bool) {
    // A poisoned set is recovered: its contents are still a valid set of strings.
    let mut set = set.write().unwrap_or_else(std::sync::PoisonError::into_inner);
    if revoked {
        set.insert(value.to_owned());
    } else {
        set.remove(value);
    }
}
fn holds(set: &RwLock<BTreeSet<String>>, value: Option<&str>) -> bool {
    value.is_some_and(|value| {
        set.read().unwrap_or_else(std::sync::PoisonError::into_inner).contains(value)
    })
}
impl RevocationList {
    /// An empty list.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }
    /// Revoke every credential of a subject.
    pub fn revoke_subject(&self, subject: &str) {
        edit(&self.subjects, subject, true);
    }
    /// Lift a subject revocation.
    pub fn reinstate_subject(&self, subject: &str) {
        edit(&self.subjects, subject, false);
    }
    /// Revoke one credential by its token ID (`jti`).
    pub fn revoke_token_id(&self, token_id: &str) {
        edit(&self.token_ids, token_id, true);
    }
    /// Revoke every credential carrying a session ID (`sid`).
    pub fn revoke_session(&self, session_id: &str) {
        edit(&self.sessions, session_id, true);
    }
}
impl RevocationCheck for RevocationList {
    fn check(&self, principal: &AuthenticatedPrincipal) -> Result<(), IdentityError> {
        if holds(&self.subjects, Some(principal.subject()))
            || holds(&self.token_ids, principal.token_id())
            || holds(&self.sessions, principal.session_id())
        {
            return Err(IdentityError::Revoked);
        }
        Ok(())
    }
}
