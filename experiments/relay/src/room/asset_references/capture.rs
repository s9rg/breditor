//! Exclusive native owner capture. No visible-document fallback, flush, provider fetch or GC.
use super::{
    ServerAssetReferenceOutcome, ServerRetainedAssetReferences,
    packets::{self, References},
    read_budget,
};
use crate::{Error, Result, Room};
use breditor_collab_feasibility::rich_replica::{SharedObservation, VersionAssetReference};
impl Room {
    /// Select the complete physical source under the retention caller's exclusive room access.
    #[cfg(feature = "server")]
    pub(crate) fn retained_asset_reference_outcome(
        &mut self,
        principal: &str,
    ) -> Result<ServerAssetReferenceOutcome> {
        if self.log.segment_base().is_some() {
            return Ok(self.relay_segment_retained_asset_references(principal)?.outcome);
        }
        if self.log.has_physical_generations() {
            return Ok(self.log_generation_retained_asset_references(principal)?.outcome);
        }
        Ok(self.retained_asset_references(principal)?.outcome)
    }

    /// Inventory conservative native causal history and every complete retained server packet.
    /// Includes deleted/losing image bindings, versions, proposals, committed revisions and
    /// complete orphaned revision Prepare records, even after replay abandons their active state.
    /// The caller authenticates the owner before supplying its principal, as for other Room APIs.
    /// This read changes no author history, role, lease, receipt, publication, file or asset.
    ///
    /// # Errors
    /// Rejects non-owners, uncertain/externally changed storage, invalid native dependency reads,
    /// incomplete causal forms, missing typed packet ancestry and whole encoded/count budgets.
    /// Native packet source Pending remains Pending, never a partial Ready reference list.
    pub fn retained_asset_references(
        &mut self,
        principal: &str,
    ) -> Result<ServerRetainedAssetReferences> {
        self.recovery_inventory_owner(principal)?;
        let selected = self.backup_identity()?;
        let records = self.log.snapshot()?.records()?;
        let observation = self.replica.observe()?;
        let mut output = self.native_retained_reference_seed(&observation)?;
        packets::collect(self, records, &mut output)?;
        self.replica.check(&observation)?;
        if self.backup_identity()? != selected {
            return Err(Error::Contract("server asset reference native cut changed"));
        }
        let outcome = if output.pending.is_empty() {
            ServerAssetReferenceOutcome::Ready { references: output.pairs.into_iter().collect() }
        } else {
            ServerAssetReferenceOutcome::Pending { packets: output.pending }
        };
        let value = ServerRetainedAssetReferences {
            format: "breditor/server-retained-asset-references",
            format_version: 1,
            room: selected,
            scope: "native-causal-and-complete-server-log-packets",
            sources: output.sources,
            outcome,
        };
        read_budget::check(&value)?;
        Ok(value)
    }

    pub(super) fn native_retained_reference_seed(
        &self,
        observed: &SharedObservation,
    ) -> Result<References> {
        let mut output = References::default();
        output.add(self.replica.retained_asset_references_guarded(observed)?.into_iter().map(
            |r| VersionAssetReference {
                asset: r.asset().as_str().into(),
                generation: r.generation().as_str().into(),
            },
        ))?;
        output.add(self.retained_effect_asset_references()?)?;
        Ok(output)
    }
}
