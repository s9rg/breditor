//! Server-side catalog work on the room's own accepted replica: publish the exact current content
//! as a named version, and preview a restore by native semantic comparison, without any writer.
use super::{DocumentVersionAdmission, Room};
use crate::{Error, Result, room::CheckPacketAssets};
use breditor_collab_feasibility::{review::ReviewPrincipalId, rich_replica::VersionComparison};
use serde_json::Value;

/// What restoring one catalog version at the current revision would do, computed read-only.
pub(crate) struct DocumentVersionRestorePreview {
    /// Native semantic comparison of the version (old) against the current accepted tree.
    pub(crate) comparison: VersionComparison,
    /// Whether restore would author nothing (the exact current content, as restore decides it).
    pub(crate) unchanged: bool,
}

impl Room {
    /// Capture the exact current accepted content as a version authored by `principal` and admit
    /// it through the ordinary publication path (Editor right, source proof, catalog budgets).
    /// Nothing is captured from a client, so there is no imported content claim to verify.
    /// # Errors
    /// Rejects denied authors, disabled catalogs, invalid names/timestamps, catalog budgets and
    /// unavailable storage, all before anything is appended.
    pub(crate) fn publish_current_document_version(
        &mut self,
        principal: &str,
        name: &str,
        created_at_ms: &str,
        check_assets: Option<CheckPacketAssets<'_>>,
    ) -> Result<DocumentVersionAdmission> {
        self.editor(principal)?;
        self.versions_state()?;
        let author = ReviewPrincipalId::try_new(principal).map_err(|_| Error::Permission)?;
        let observed = self.replica.observe()?;
        let packet = self.replica.capture_document_version_guarded(
            &observed,
            name,
            author,
            created_at_ms,
        )?;
        self.publish_document_version_checked(principal, &packet, check_assets)
    }
    /// Preview restoring one catalog version without mutating anything: no writer, no identity
    /// namespace, no log record. Requires current read permission, like reading the version.
    /// # Errors
    /// Rejects denied readers, disabled catalogs, malformed IDs and unavailable storage.
    pub(crate) fn document_version_restore_preview(
        &self,
        principal: &str,
        id: &str,
    ) -> Result<Option<DocumentVersionRestorePreview>> {
        let Some((_, packet)) = self.document_version_entry(principal, id)? else {
            return Ok(None);
        };
        let comparison =
            self.replica.compare_document_version_guarded(&self.replica.observe()?, &packet)?;
        // The same exact-content test the restore endpoint uses for its `unchanged` outcome.
        let unchanged = saved_document(&packet)? == current_document(self)?;
        Ok(Some(DocumentVersionRestorePreview { comparison, unchanged }))
    }
    /// Whether the newest catalog version holds exactly the current accepted content (the same
    /// exact-content test restore uses), so an automatic snapshot would only duplicate it.
    /// # Errors
    /// Rejects denied readers, disabled catalogs and unavailable storage.
    pub(crate) fn newest_document_version_matches_current(&self, principal: &str) -> Result<bool> {
        self.reader(principal)?;
        let state = self.versions_state()?;
        let Some(saved) = state.order.values().next_back().and_then(|id| state.entries.get(id))
        else {
            return Ok(false);
        };
        Ok(saved_document(&saved.packet)? == current_document(self)?)
    }
    /// Durably accepted document writer groups (one receipt each), for the document server's
    /// automatic snapshot policy.
    /// # Errors
    /// Rejects unavailable storage.
    pub(crate) fn accepted_document_groups(&self) -> Result<u64> {
        self.log.ready()?;
        u64::try_from(self.receipts.len()).map_err(|_| Error::NeedsRecovery)
    }
    /// Accepted document groups already covered by the newest catalog version that `principal`
    /// published under `name` (the automatic snapshot policy's last durable decision); without
    /// one, the groups accepted before the catalog was enabled; `None` when the catalog is off.
    /// Derived from durable log order only, so a restarted server resumes the trigger window
    /// instead of forgetting unsnapshotted changes.
    /// # Errors
    /// Rejects unavailable storage and an unreadable durable sequence.
    pub(crate) fn document_groups_covered_by_newest_version(
        &self,
        principal: &str,
        name: &str,
    ) -> Result<Option<u64>> {
        self.log.ready()?;
        let Some(state) = self.versions.as_ref() else { return Ok(None) };
        let newest = state.order.iter().rev().find_map(|(sequence, id)| {
            let saved = state.entries.get(id)?;
            (saved.entry.version.name == name && saved.entry.version.author.as_str() == principal)
                .then_some(*sequence)
        });
        let at = newest.unwrap_or(state.enabled_at);
        let mut covered = 0_u64;
        for receipt in self.receipts.values() {
            let sequence: u64 = receipt.sequence.parse().map_err(|_| Error::NeedsRecovery)?;
            if sequence < at {
                covered += 1;
            }
        }
        Ok(Some(covered))
    }
}

/// A version packet's saved Document V2 as JSON.
fn saved_document(packet: &str) -> Result<Value> {
    let saved: Value = serde_json::from_str(packet)?;
    Ok(serde_json::from_str(saved["data"]["documentJson"].as_str().unwrap_or(""))?)
}
fn current_document(room: &Room) -> Result<Value> {
    Ok(serde_json::from_str(room.replica.document_json())?)
}
