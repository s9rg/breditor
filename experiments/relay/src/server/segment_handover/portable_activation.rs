//! Activate a real relocated target after the exact portable source seal.
use super::{
    RelaySegmentHandoverApproval, RelaySegmentPortableSeal, VerifiedRelaySegmentHandoverInputs,
    router_with_recovered_segment,
};
use crate::{
    Error, RecoveredRelaySegmentRoom, RelaySegmentRoomBackupFiles, Result,
    server::{
        Authentication, RoomDeploymentAuthority, RoomDeploymentSelection, ServerBackupHandle,
        deployment_fence,
    },
};
use std::{collections::BTreeSet, io::sink};

/// Independently selected source seal and complete fresh proof for one actual restored target.
pub struct SealedRelaySegmentActivation<'a> {
    /// Actual authority that fenced the original source.
    pub authority: &'a RoomDeploymentAuthority,
    /// Source decision retained independently of the portable bundle.
    pub seal: &'a RelaySegmentPortableSeal,
    /// Approval of the exact new target using the seal as its previous selection.
    pub approval: &'a RelaySegmentHandoverApproval,
    /// Current protected-stream and provider proof for this specific target.
    pub inputs: &'a VerifiedRelaySegmentHandoverInputs,
}

/// Original raster custody and explicit omissions for a verified, reduced portable target.
pub struct SealedRelayRasterRetirement<'a> {
    /// Complete original room backup from the independently retained source seal.
    pub original: &'a RelaySegmentRoomBackupFiles,
    /// Exact original asset IDs removed in the approved replacement.
    pub obsolete: &'a BTreeSet<String>,
    /// Host-selected external pins, in addition to verified native and client dependencies.
    pub protected: &'a BTreeSet<String>,
}

impl SealedRelayRasterRetirement<'_> {
    pub(in crate::server) fn verify(
        &self,
        target: &mut RecoveredRelaySegmentRoom,
        principal: &str,
        selection: &SealedRelaySegmentActivation<'_>,
    ) -> Result<()> {
        let SealedRelaySegmentActivation { seal, approval, inputs, .. } = selection;
        if self.original.identity() != &seal.backup().retained.backup {
            return Err(Error::Contract("sealed raster retirement original cut differs"));
        }
        if self.obsolete.is_empty()
            || inputs.report().client_rasters.iter().any(|id| self.obsolete.contains(id))
            || inputs
                .report()
                .resolutions
                .iter()
                .any(|item| self.obsolete.contains(&item.content_asset))
        {
            return Err(Error::Contract(
                "sealed raster retirement selected an empty or protected omission",
            ));
        }
        let provider = inputs.hold_provider()?;
        let (room, _) = target.components_mut();
        let derived = self.original.write_raster_retirement(
            room,
            principal,
            provider.as_ref(),
            self.obsolete,
            self.protected,
            &mut sink(),
        )?;
        if &derived != approval.backup() {
            return Err(Error::Contract("sealed raster retirement differs from approval"));
        }
        Ok(())
    }
}

impl RecoveredRelaySegmentRoom {
    /// Activate this exact restored target from the independently sealed source.
    /// Keep the approval independently to resume the same target after an interrupted reply.
    /// The original host does not participate. Run off async I/O workers.
    ///
    /// # Errors
    /// Refuses unsealed or superseded source, changed or mismatched target and inputs, or wrong owner.
    pub fn activate_sealed_portable_relay(
        self,
        authentication: Authentication,
        principal: &str,
        token: &str,
        selection: &SealedRelaySegmentActivation<'_>,
    ) -> Result<(axum::Router, ServerBackupHandle, RoomDeploymentSelection)> {
        self.activate_portable(authentication, principal, token, selection, None)
    }

    /// Activate an approved reduced raster target from a sealed complete source.
    /// The authority verifies the exact old archive and reproduces the approved reduction
    /// using current native/client and provider checks before advancing the serving epoch.
    /// Retain the target approval and reduced archive for authenticated cold restart.
    ///
    /// # Errors
    /// Refuses the wrong source, a changed or unproved reduction, protected omissions, invalid
    /// provider or owner credentials, advanced targets and uncertain authority.
    pub fn activate_sealed_portable_relay_with_raster_retirement(
        self,
        authentication: Authentication,
        principal: &str,
        token: &str,
        selection: &SealedRelaySegmentActivation<'_>,
        retirement: &SealedRelayRasterRetirement<'_>,
    ) -> Result<(axum::Router, ServerBackupHandle, RoomDeploymentSelection)> {
        self.activate_portable(authentication, principal, token, selection, Some(retirement))
    }

    fn activate_portable(
        mut self,
        authentication: Authentication,
        principal: &str,
        token: &str,
        selection: &SealedRelaySegmentActivation<'_>,
        retirement: Option<&SealedRelayRasterRetirement<'_>>,
    ) -> Result<(axum::Router, ServerBackupHandle, RoomDeploymentSelection)> {
        authentication.authenticate(principal, token)?;
        self.check_handover_owner(principal)?;
        let lease = deployment_fence::activate_portable_segment(
            &mut self, principal, selection, retirement,
        )?;
        let active = lease.selection();
        let (router, handle) = router_with_recovered_segment(self, authentication, lease)?;
        Ok((router, handle, active))
    }
}
