//! Native state for a confined room mirror (`room-mirror-v1`): the room's replica alone, without
//! its log, accounts or leases. The serving relay keeps a mirror in step with its own room and
//! runs each untrusted native decode there first; see `server::edit_isolation`.
use super::{
    Room, atomic_transport_v2::AtomicTransportProfile, materialized_checkpoint::ReplicaCheckpoint,
};
use crate::{
    Recovery, Result,
    log::{Event, Log, Record},
};
use breditor_collab_feasibility::rich_replica::{RichReplica, WriterGroupPreparation};
use serde::{Deserialize, Serialize};
use std::path::Path;

/// The exact replica state of a served room, as a mirror restores it.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct MirrorSeed {
    profile: AtomicTransportProfile,
    configuration: String,
    document: String,
    replica: ReplicaCheckpoint,
    atomic_transport_v2: bool,
}

/// A room replica with no storage, used only to rehearse native decodes.
pub(crate) struct MirrorReplica {
    replica: RichReplica,
    atomic_transport_v2: bool,
}

impl MirrorReplica {
    /// Restore a served room's current replica.
    pub(crate) fn seed(seed: MirrorSeed) -> Result<Self> {
        let profile = seed.profile.compile(&seed.configuration)?;
        let replica = seed.replica.restore(&profile, &seed.document, "1")?;
        Ok(Self { replica, atomic_transport_v2: seed.atomic_transport_v2 })
    }

    /// Restore the seed of a durable log exactly as replay does.
    pub(crate) fn seed_record(event: Event) -> Result<Self> {
        let (configuration, room, _, journal, profile_seed, atomic_transport_v2) =
            Room::seed_parts(event)?;
        let replica = profile_seed.profile(&configuration)?.restore(&room, &journal)?;
        Ok(Self { replica, atomic_transport_v2 })
    }

    /// Prepare one writer group as room admission and replay do, and adopt it if it prepared.
    pub(crate) fn admit(&mut self, writer: &str, frame: &str) -> Result<()> {
        let prepared = if self.atomic_transport_v2 {
            self.replica.prepare_writer_group_v2(writer, frame)?
        } else {
            self.replica.prepare_writer_group(writer, frame)?
        };
        if let WriterGroupPreparation::Prepared(prepared) = prepared {
            self.replica.commit_writer_group(*prepared)?;
        }
        Ok(())
    }

    /// Plan and apply one stored document version's restore, as the service writer does.
    pub(crate) fn restore_version(&mut self, packet: &str, prefix: &str) -> Result<()> {
        let observed = self.replica.observe()?;
        let plan =
            self.replica.prepare_document_version_restore_guarded(&observed, packet, prefix)?;
        self.replica.apply_document_version_restore(&plan)?;
        Ok(())
    }

    /// The causal version the serving room compares with its own.
    pub(crate) fn version(&self) -> String {
        self.replica.causal_version()
    }
}

impl Room {
    /// The current replica, for a mirror to restore.
    pub(crate) fn mirror_seed(&self) -> Result<MirrorSeed> {
        Ok(MirrorSeed {
            profile: AtomicTransportProfile::from_seed(self.profile_seed),
            configuration: self.configuration.clone(),
            document: self.replica.document_id().into(),
            replica: ReplicaCheckpoint::capture(&self.replica)?,
            atomic_transport_v2: self.atomic_transport_v2,
        })
    }

    /// The causal version a mirror in step with this room reports.
    pub(crate) fn mirror_version(&self) -> String {
        self.replica.causal_version()
    }

    /// [`Room::open`], handing the complete durable records to `inspect` before any native replay.
    /// An `inspect` error refuses the open without replaying or trimming anything.
    pub(crate) fn open_inspected(
        path: &Path,
        inspect: impl FnOnce(&[Record]) -> Result<()>,
    ) -> Result<(Self, Recovery)> {
        let (log, records, recovery) = Log::open(path)?;
        inspect(&records)?;
        Self::replay_loaded(log, records, recovery, true)
    }
}
