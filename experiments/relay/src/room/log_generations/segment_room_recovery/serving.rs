//! Explicit authenticated reference serving under a genuine host-selected deployment epoch.
use super::{
    GenerationDirectory, RasterCustody, RecoveredRelaySegmentRoom, RelaySegmentClientJournalPin,
    RelaySegmentClientUploadPin, RelaySegmentJournalOwner, RelaySegmentRoomBackupFiles,
    client_journals::{self, JournalDirectory, RetainedJournals},
    client_uploads::{self, RetainedUploads},
    discussion_sources::is_participant,
};
use crate::{
    Error, Result, Room,
    assets::AssetStore,
    log::generations::GenerationFileWitness,
    server::{
        Authentication, RelaySegmentRetainedBackupIdentity, RoomDeploymentLease,
        ServerBackupHandle, router_with_recovered_segment,
    },
};

use std::{
    collections::{BTreeMap, BTreeSet},
    path::Path,
};

pub(crate) struct RelaySegmentServingCustody {
    directory: GenerationDirectory,
    raster: RasterCustody,
    uploads: Option<RetainedUploads>,
    journals: Option<RetainedJournals>,
    pub(super) alternatives: Option<RetainedJournals>,
}

impl RelaySegmentServingCustody {
    pub(crate) fn check_portable_input_roster(
        &self,
        selected: &RelaySegmentRetainedBackupIdentity,
    ) -> Result<()> {
        self.check()?;
        check_portable_input_roster(
            self.journals.as_ref(),
            self.alternatives.as_ref(),
            self.uploads.as_ref(),
            selected,
        )
    }

    pub(crate) fn check(&self) -> Result<()> {
        self.directory.guard()?;
        self.raster.guard_root()?;
        for journals in [&self.journals, &self.alternatives].into_iter().flatten() {
            journals.check()?;
        }
        Ok(())
    }

    pub(crate) fn check_retained_inputs(&self) -> Result<()> {
        self.check()?;
        if let Some(uploads) = &self.uploads {
            uploads.check()?;
        }
        Ok(())
    }

    pub(crate) fn check_alternate_continuity(
        &self,
        target: &RecoveredRelaySegmentRoom,
    ) -> Result<()> {
        if let Some(alternates) = &self.alternatives {
            let destinations = [&target.journals, &target.alternatives];
            for pin in alternates.pins() {
                if !destinations
                    .iter()
                    .filter_map(|entry| entry.as_ref())
                    .any(|cohort| cohort.contains(pin))
                {
                    return Err(Error::Contract(
                        "relay segment handover omitted a retained alternate",
                    ));
                }
            }
        }
        Ok(())
    }

    pub(crate) fn export_alternates(
        &self,
        destination: &Path,
    ) -> Result<Vec<RelaySegmentClientJournalPin>> {
        self.check()?;
        let Some(alternates) = &self.alternatives else {
            return Ok(Vec::new());
        };
        self.export_journals(
            destination,
            "participant",
            (0..alternates.pins().len()).map(|index| (alternates, index)),
        )
    }

    pub(crate) fn export_selected_journals(
        &self,
        destination: &Path,
    ) -> Result<Vec<RelaySegmentClientJournalPin>> {
        let Some(journals) = &self.journals else {
            return Ok(Vec::new());
        };
        self.export_journals(
            destination,
            "journal",
            (0..journals.pins().len()).map(|index| (journals, index)),
        )
    }

    pub(crate) fn export_standalone_uploads(
        &self,
        destination: &Path,
    ) -> Result<Vec<RelaySegmentClientUploadPin>> {
        self.check()?;
        let Some(uploads) = &self.uploads else {
            return Ok(Vec::new());
        };
        let selected = self.journals.as_ref().map_or(&[][..], |journals| journals.pins());
        let pins = uploads.export_standalone(destination, &embedded_upload_writers(selected))?;
        self.check()?;
        Ok(pins)
    }

    pub(crate) fn write_portable_inputs(
        &self,
        output: &mut impl std::io::Write,
        selection: &mut RelaySegmentRetainedBackupIdentity,
    ) -> Result<()> {
        self.check()?;
        for (cohort, pins) in [
            (self.journals.as_ref(), &mut selection.selected_journals),
            (self.alternatives.as_ref(), &mut selection.alternate_journals),
        ] {
            if let Some(cohort) = cohort {
                for (index, pin) in cohort.pins().iter().enumerate() {
                    cohort.copy(index, output)?;
                    pins.push(pin.clone());
                }
            }
        }
        if let Some(uploads) = &self.uploads {
            selection.standalone_uploads = uploads
                .write_standalone(output, &embedded_upload_writers(&selection.selected_journals))?;
        }
        self.check()
    }

    pub(crate) fn export_recovered_discussion_sources(
        &self,
        requested: &BTreeSet<[u8; 32]>,
        destination: &Path,
    ) -> Result<Vec<RelaySegmentClientJournalPin>> {
        let mut selected = BTreeMap::new();
        for journals in [&self.journals, &self.alternatives].into_iter().flatten() {
            for (index, pin) in journals.pins().iter().enumerate() {
                if is_participant(pin) && requested.contains(&pin.sha256) {
                    selected.insert(pin.sha256, (journals, index));
                }
            }
        }
        if selected.len() != requested.len() {
            return Err(Error::Contract("relay segment is missing a recovered discussion source"));
        }
        self.export_journals(destination, "participant", selected.into_values())
    }

    fn export_journals<'a>(
        &self,
        destination: &Path,
        extension: &str,
        sources: impl Iterator<Item = (&'a RetainedJournals, usize)>,
    ) -> Result<Vec<RelaySegmentClientJournalPin>> {
        self.check()?;
        let mut sources = sources.peekable();
        if sources.peek().is_none() {
            return Ok(Vec::new());
        }
        let directory = GenerationDirectory::create(destination)?;
        let mut pins = Vec::new();
        for (position, (journals, index)) in sources.enumerate() {
            let name = format!("{position}.{extension}");
            let mut file = directory.create_file(&name, &[])?;
            let witness = GenerationFileWitness::of(&file)?;
            journals.copy(index, &mut file)?;
            file.sync_all()?;
            witness.guard(&file, &directory.path.join(name))?;
            pins.push(journals.pins()[index].clone());
        }
        directory.sync()?;
        directory.guard()?;
        self.check()?;
        Ok(pins)
    }
}

pub(super) fn check_portable_input_roster(
    journals: Option<&RetainedJournals>,
    alternates: Option<&RetainedJournals>,
    uploads: Option<&RetainedUploads>,
    expected: &RelaySegmentRetainedBackupIdentity,
) -> Result<()> {
    let selected = journals.map_or(&[][..], RetainedJournals::pins);
    let alternatives = alternates.map_or(&[][..], RetainedJournals::pins);
    let embedded = embedded_upload_writers(selected);
    if let Some(uploads) = uploads {
        uploads.check()?;
    }
    if selected != expected.selected_journals
        || alternatives != expected.alternate_journals
        || !uploads
            .into_iter()
            .flat_map(RetainedUploads::pins)
            .filter(|pin| !embedded.contains(pin.writer.as_str()))
            .eq(expected.standalone_uploads.iter())
    {
        return Err(Error::Contract("portable relay retained inputs differ"));
    }
    Ok(())
}

fn embedded_upload_writers(journals: &[RelaySegmentClientJournalPin]) -> BTreeSet<&str> {
    journals
        .iter()
        .filter_map(|pin| match &pin.owner {
            RelaySegmentJournalOwner::IndependentParticipant { writer, .. } => {
                Some(writer.as_str())
            }
            _ => None,
        })
        .collect()
}

impl RelaySegmentRoomBackupFiles {
    pub(crate) fn check_retained_client_backup_pins(
        required_discussion_sources: &BTreeSet<[u8; 32]>,
        selected: &[RelaySegmentClientJournalPin],
        alternates: &[RelaySegmentClientJournalPin],
        uploads: &[RelaySegmentClientUploadPin],
    ) -> Result<()> {
        client_journals::check_pins(selected, JournalDirectory::Selected)?;
        client_journals::check_pins(alternates, JournalDirectory::Alternatives)?;
        client_journals::check_alternatives(selected, alternates)?;
        client_uploads::check_pins(uploads)?;
        let embedded = embedded_upload_writers(selected);
        if uploads.iter().any(|pin| embedded.contains(pin.writer.as_str())) {
            return Err(Error::Contract("retained room backup repeats an embedded upload archive"));
        }
        super::discussion_sources::check_sources(
            required_discussion_sources,
            selected.iter().chain(alternates),
        )
    }
}

impl RecoveredRelaySegmentRoom {
    /// Record duplicate raster admissions from the start of serving this recovered room.
    /// Use the resulting backup handle's `asset_retention` method to run a sweep after
    /// activation. Enable recording again when reopening the room in a later process.
    #[must_use]
    pub fn with_asset_retention(mut self) -> Self {
        self.assets.record_admissions();
        self
    }

    /// Rehearse the served room's untrusted native decodes in one persistent confined mirror
    /// worker, `executable` in its `room-mirror-v1` mode, each within `deadline`, as
    /// [`crate::server::IsolatedEdits`] does for a single served room. The mirror starts from the
    /// restored room's replica at its first rehearsal. It also rehearses a recovered-discussion
    /// publication's comparison with its retained original archive: the relay reads the
    /// original (at most [`crate::server::MAX_MIRRORED_ARCHIVE_BYTES`]; a larger one is refused)
    /// and passes its bytes to the mirror, which opens no file. Applies to every router this room
    /// is later served through.
    /// # Errors
    /// A worker path that is not absolute.
    pub fn with_isolated_edits(
        mut self,
        executable: std::path::PathBuf,
        deadline: std::time::Duration,
    ) -> Result<Self> {
        if !executable.is_absolute() {
            return Err(Error::Contract("absolute mirror worker executable required"));
        }
        self.isolated_edits = Some((executable, deadline));
        Ok(self)
    }

    pub(crate) fn isolated_edits(&self) -> Option<(std::path::PathBuf, std::time::Duration)> {
        self.isolated_edits.clone()
    }

    /// Serve the restored room and rasters behind the existing deployment epoch and
    /// ordinary account/Origin authentication. Supply a fresh lease from the same
    /// authority all participating hosts use. Obtain approval for the exact backup cut
    /// and reconcile durable client/provider work before commissioning a replacement.
    ///
    /// # Errors
    /// Wrong room, unavailable or superseded lease, or changed custody refuses.
    pub fn into_serving_router(
        self,
        authentication: Authentication,
        lease: RoomDeploymentLease,
    ) -> Result<axum::Router> {
        self.into_serving_router_with_backups(authentication, lease).map(|(router, _)| router)
    }

    /// Serve a restored room with its private backup and maintenance handle.
    /// # Errors
    /// As [`Self::into_serving_router`].
    pub fn into_serving_router_with_backups(
        self,
        authentication: Authentication,
        lease: RoomDeploymentLease,
    ) -> Result<(axum::Router, ServerBackupHandle)> {
        if self.requires_verified_handover() {
            return Err(Error::Contract("client inputs require verified handover"));
        }
        router_with_recovered_segment(self, authentication, lease)
    }

    pub(crate) fn into_deployment_parts(
        self,
    ) -> Result<(Room, AssetStore, RelaySegmentServingCustody)> {
        self.check_custody()?;
        let Self { room, assets, directory, raster, uploads, journals, alternatives, .. } = self;
        Ok((
            room,
            assets,
            RelaySegmentServingCustody { directory, raster, uploads, journals, alternatives },
        ))
    }
}
