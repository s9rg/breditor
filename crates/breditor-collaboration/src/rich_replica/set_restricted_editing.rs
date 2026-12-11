//! Local host restricted-editing policy; never an engine operation, wire permission or history entry.
//!
//! The same native `RichRestrictedPolicy` as local editors is evaluated on every
//! local adoption: a candidate whose materialized document changes protected
//! content is refused whole before publication. Incoming peer updates and
//! retained-branch unions are admitted through `adopt_incoming`, unchanged:
//! the policy is a host input of this owner, not room authority. A relay or
//! server must evaluate the same pure `admits(before, after)` per accepted
//! group to enforce it against other writers.

use std::sync::Arc;

use breditor_core::rich_content::{RichRestrictedPolicy, RichSelectionKind};

use super::{
    RichReplica, SharedObservation,
    selection::{Selection, TextPoint},
};
use crate::Error;

impl RichReplica {
    /// Current live restricted-editing policy, if any.
    #[must_use]
    pub fn restricted_policy(&self) -> Option<&RichRestrictedPolicy> {
        self.restricted.as_deref()
    }

    /// Install, replace or clear (`None`) the host policy without content, UI or history changes.
    ///
    /// A genuine change advances the publication and records it like a read-only
    /// transition. Checkpoints never retain the policy; hosts must reapply it.
    /// # Errors
    /// Rejects stale/foreign observations or staging/admission failure atomically.
    pub fn set_restricted_editing_guarded(
        &mut self,
        observation: &SharedObservation,
        policy: Option<RichRestrictedPolicy>,
    ) -> Result<bool, Error> {
        self.check(observation)?;
        if self.restricted.as_deref() == policy.as_ref() {
            return Ok(false);
        }
        let mut candidate = self.staged()?;
        candidate.restricted = policy.map(Arc::new);
        self.adopt(candidate)?;
        self.read_only_revision = Some(self.journal.publication.clone());
        Ok(true)
    }

    /// Whether the current selection lies wholly inside one editable region (true without policy).
    /// # Errors
    /// Rejects malformed causal selection state.
    pub fn restricted_selection_editable(&self) -> Result<bool, Error> {
        let Some(policy) = &self.restricted else { return Ok(true) };
        let selection = self.restricted_selection()?;
        Ok(policy.selection_is_editable(&self.document, selection.as_ref()))
    }

    /// Move the local selection to the adjacent editable region without wrapping or authoring.
    /// Read-only owners and boundaries return false without publishing.
    /// # Errors
    /// Rejects stale/foreign observations, missing policy or failed selection admission atomically.
    pub fn navigate_restricted_region_guarded(
        &mut self,
        observation: &SharedObservation,
        forward: bool,
    ) -> Result<bool, Error> {
        self.check(observation)?;
        if self.is_read_only() {
            return Ok(false);
        }
        let policy = self.restricted_policy().ok_or(Error::Restricted)?;
        let source = self.restricted_selection()?;
        let Some(region) = policy.adjacent_region(&self.document, source.as_ref(), forward) else {
            return Ok(false);
        };
        let destination = match RichRestrictedPolicy::region_selection(&self.document, &region) {
            Some(RichSelectionKind::Node(id)) => Selection::Node { block: id.as_str().into() },
            Some(RichSelectionKind::TextRange { anchor, focus }) => Selection::TextRange {
                anchor: TextPoint::from_core(&anchor)?,
                focus: TextPoint::from_core(&focus)?,
            },
            None => return Ok(false),
            Some(_) => return Err(Error::Contract("restricted region destination")),
        };
        self.set_selection(Some(&destination))
    }

    fn restricted_selection(&self) -> Result<Option<RichSelectionKind>, Error> {
        if self.journal.ui.document_selected() {
            return Ok(Some(RichSelectionKind::Document));
        }
        self.selection_for_mapping()?
            .map(|selection| selection.admit(&self.document).map(|proof| proof.kind().clone()))
            .transpose()
    }

    /// Refuse a local candidate that changes protected content or sets protected pending styles.
    pub(super) fn require_restricted(&self, candidate: &mut Self) -> Result<(), Error> {
        let Some(policy) = &self.restricted else { return Ok(()) };
        candidate.refresh_document()?;
        if !policy.admits(&self.document, &candidate.document) {
            return Err(Error::Restricted);
        }
        if candidate.journal.ui.pending.is_some()
            && candidate.journal.ui.pending != self.journal.ui.pending
            && !candidate.restricted_selection_editable()?
        {
            return Err(Error::Restricted);
        }
        Ok(())
    }
}

impl RichReplica {
    /// JSON form of [`Self::set_restricted_editing_guarded`]: `null` or
    /// `{"format":"breditor/rich-restricted-policy","formatVersion":1,"editable":[...]}`.
    /// # Errors
    /// Rejects malformed/oversized policies before staging, then as the typed form.
    pub fn set_restricted_editing_json_guarded(
        &mut self,
        observation: &SharedObservation,
        input: &str,
    ) -> Result<bool, Error> {
        let policy = super::restricted_policy_from_json(input)?;
        self.set_restricted_editing_guarded(observation, policy)
    }
}

impl RichReplica {
    /// V6 inline exceptions, as the local core: input at (or inside) a span the policy
    /// names joins that span whatever the caret affinity, so typing at its edge or over
    /// the whole placeholder extends the span rather than the protected text beside it.
    pub(super) fn inward_range_formats(
        &self,
        point: &TextPoint,
        mut formats: Vec<serde_json::Value>,
    ) -> Vec<serde_json::Value> {
        let Some(policy) = self.restricted.as_deref() else { return formats };
        let (Ok(block), Ok(offset)) = (
            breditor_core::rich_content::BlockId::try_new(&point.block),
            breditor_core::position::TextOffset::try_new(u64::from(point.offset)),
        ) else {
            return formats;
        };
        let Some((id, _, _)) = policy.range_at(&self.document, &block, offset) else {
            return formats;
        };
        formats.retain(|format| {
            format["type"] != breditor_core::rich_content::RICH_EDITABLE_RANGE_FORMAT
        });
        formats.push(serde_json::json!({"type":breditor_core::rich_content::RICH_EDITABLE_RANGE_FORMAT,"properties":{(breditor_core::rich_content::RICH_EDITABLE_RANGE_ID_PROPERTY):id.as_str()}}));
        formats
    }
}
