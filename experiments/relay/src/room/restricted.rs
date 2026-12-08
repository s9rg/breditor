//! Room-authority restricted editing (`restricted-region-relay-enforcement@1`).
//!
//! The room owner may assign one restricted-editing policy per granted principal. The policy is
//! durable room state (`RestrictEditingV1`), ordered with every accepted group, and never part of
//! the causal document, a client journal or a checkpoint of the document itself. Each writer
//! group a restricted principal submits is prepared as usual and then judged by the same pure
//! native rule local editors use, `RichRestrictedPolicy::admits(before, after)`, between the
//! accepted room document and the complete candidate. A group that would change protected content
//! is refused whole before anything is appended, so it never enters durable or replicated history
//! (`group_rejected` with reason `restricted`).
//!
//! Changing a principal's policy fences that principal's live writer leases exactly as a role
//! change does: a client holding a stale local policy must resume before it can submit again, and
//! its next group is judged by the current policy. Accepted history is never re-judged on replay.
use super::Room;
use crate::{Error, Result, log::Event};
use breditor_collab_feasibility::rich_replica::{
    PreparedWriterGroup, restricted_policy_from_json, restricted_policy_json,
};
use std::sync::Arc;

impl Room {
    fn check_restriction(&self, actor: &str, principal: &str) -> Result<()> {
        self.log.ready()?;
        if actor != self.owner {
            return Err(Error::Permission);
        }
        crate::access::principal(principal)?;
        if principal == self.owner {
            return Err(Error::Contract("initial owner is never restricted"));
        }
        Ok(())
    }
    fn apply_restriction(&mut self, principal: String, policy: Option<&str>) -> Result<()> {
        if policy.is_some()
            && !self.restrictions.contains_key(&principal)
            && self.restrictions.len() >= super::MAX_PRINCIPALS
        {
            return Err(Error::Contract("room restriction budget"));
        }
        let parsed = match policy {
            Some(json) => Some(
                restricted_policy_from_json(json)?
                    .ok_or(Error::Contract("restricted editing policy"))?,
            ),
            None => None,
        };
        // Same fence as a role change: no stale socket keeps authoring under an old policy.
        self.leases.retain(|id, _| self.writers.get(id).is_none_or(|w| w.principal != principal));
        match parsed {
            Some(policy) => {
                self.restrictions.insert(principal, Arc::new(policy));
            }
            None => {
                self.restrictions.remove(&principal);
            }
        }
        Ok(())
    }
    /// Owner-only: restrict `principal` to the editable regions of a
    /// `breditor/rich-restricted-policy` V1 JSON policy, or lift the restriction with `None`.
    /// Fences the principal's live leases. Repeating the current policy appends nothing.
    /// # Errors
    /// Rejects non-owner actors, the owner as target, invalid policies and uncertain storage.
    pub fn restrict_editing(
        &mut self,
        actor: &str,
        principal: &str,
        policy: Option<&str>,
    ) -> Result<bool> {
        self.check_restriction(actor, principal)?;
        let canonical = match policy {
            Some(json) => Some(restricted_policy_json(
                &restricted_policy_from_json(json)?
                    .ok_or(Error::Contract("restricted editing policy"))?,
            )),
            None => None,
        };
        if self.editing_restriction_json(principal) == canonical {
            return Ok(false);
        }
        if canonical.is_some()
            && !self.restrictions.contains_key(principal)
            && self.restrictions.len() >= super::MAX_PRINCIPALS
        {
            return Err(Error::Contract("room restriction budget"));
        }
        self.log.append(Event::RestrictEditingV1 {
            actor: actor.into(),
            principal: principal.into(),
            policy: canonical.clone(),
        })?;
        if let Err(error) = self.apply_restriction(principal.into(), canonical.as_deref()) {
            self.log.invalidate();
            return Err(error);
        }
        Ok(true)
    }
    /// Reinstate one principal's policy from an exact relay checkpoint.
    pub(super) fn restore_restriction(&mut self, principal: String, policy: &str) -> Result<()> {
        crate::access::principal(&principal)?;
        if principal == self.owner {
            return Err(Error::Contract("relay checkpoint restriction owner"));
        }
        let parsed = restricted_policy_from_json(policy)?
            .ok_or(Error::Contract("relay checkpoint restriction"))?;
        if restricted_policy_json(&parsed) != policy {
            return Err(Error::Contract("relay checkpoint restriction is not canonical"));
        }
        self.restrictions.insert(principal, Arc::new(parsed));
        Ok(())
    }
    pub(super) fn replay_restriction(
        &mut self,
        actor: &str,
        principal: String,
        policy: Option<&str>,
    ) -> Result<()> {
        self.check_restriction(actor, &principal)?;
        self.apply_restriction(principal, policy)
    }
    fn editing_restriction_json(&self, principal: &str) -> Option<String> {
        self.restrictions.get(principal).map(|policy| restricted_policy_json(policy))
    }
    /// The current policy of `principal` as canonical JSON, readable by the owner and by that
    /// principal; `None` when unrestricted.
    /// # Errors
    /// Rejects other readers and uncertain storage.
    pub fn editing_restriction(&self, reader: &str, principal: &str) -> Result<Option<String>> {
        self.reader(reader)?;
        if reader != self.owner && reader != principal {
            return Err(Error::Permission);
        }
        Ok(self.editing_restriction_json(principal))
    }
    /// Every restricted principal and its canonical policy JSON (owner only).
    /// # Errors
    /// Rejects non-owners and uncertain storage.
    pub fn editing_restrictions(&self, owner: &str) -> Result<Vec<(String, String)>> {
        self.reader(owner)?;
        if owner != self.owner {
            return Err(Error::Permission);
        }
        Ok(self
            .restrictions
            .iter()
            .map(|(principal, policy)| (principal.clone(), restricted_policy_json(policy)))
            .collect())
    }
    /// Refuse a prepared group from `principal` that changes content its policy protects.
    pub(super) fn check_restricted_group(
        &self,
        principal: &str,
        prepared: &PreparedWriterGroup,
    ) -> Result<()> {
        match self.restrictions.get(principal) {
            Some(policy) if !prepared.admitted_by_restricted_policy(&self.replica, policy) => {
                Err(Error::Core(breditor_collab_feasibility::Error::Restricted))
            }
            _ => Ok(()),
        }
    }
}
