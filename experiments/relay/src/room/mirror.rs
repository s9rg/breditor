//! Native state for a confined room mirror (`room-mirror-v1`). At load the mirror replays the
//! room's complete durable records on a room with no storage; afterwards it keeps the room's
//! replica alone, without its log, accounts or leases. The serving relay keeps a mirror in step
//! with its own room and runs each untrusted native decode there first; see
//! `server::edit_isolation`.
use super::{
    Room, atomic_transport_v2::AtomicTransportProfile, materialized_checkpoint::ReplicaCheckpoint,
};
use crate::{
    Recovery, Result,
    log::{Log, Record},
};
use breditor_collab_feasibility::rich_replica::{RichReplica, WriterGroupPreparation};
use serde::{Deserialize, Serialize};
use std::{fs::File, path::Path};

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

    /// Resolve one presence frame and its optional whiteboard sidecar, as presence publication
    /// does. Nothing changes.
    pub(crate) fn resolve_presence(
        &self,
        frame: &str,
        whiteboard: Option<&str>,
        document: bool,
    ) -> Result<()> {
        if document {
            self.replica.resolve_document_presence_frame(frame)?;
        } else {
            self.replica.resolve_presence_frame(frame)?;
        }
        if let Some(whiteboard) = whiteboard {
            self.replica.resolve_whiteboard_presence_frame(whiteboard)?;
        }
        Ok(())
    }

    /// Read and source-verify one suggestion packet, as suggestion publication does.
    pub(crate) fn verify_suggestion(&self, packet: &str, assets: bool) -> Result<()> {
        self.replica.read_document_suggestion(packet)?;
        if assets {
            self.replica.verify_document_suggestion_source_with_assets(packet)?;
        } else {
            self.replica.verify_document_suggestion_source(packet)?;
        }
        Ok(())
    }

    /// Read, expand and verify one suggestion revision against its stored predecessor, then its
    /// replacement packet, as revision publication does.
    pub(crate) fn verify_suggestion_revision(
        &self,
        previous: &str,
        revision: &str,
        assets: bool,
    ) -> Result<()> {
        self.replica.read_document_suggestion_revision(previous, revision)?;
        let replacement = self.replica.document_suggestion_revision_packet(previous, revision)?;
        if assets {
            self.replica.verify_document_suggestion_revision_with_assets(previous, revision)?;
        } else {
            self.replica.verify_document_suggestion_revision(previous, revision)?;
        }
        self.verify_suggestion(&replacement, false)
    }

    /// Compare one stored document version with the current content, as a restore preview does.
    pub(crate) fn compare_version(&self, packet: &str) -> Result<()> {
        self.replica.compare_document_version_guarded(&self.replica.observe()?, packet)?;
        Ok(())
    }

    /// The causal version the serving room compares with its own.
    pub(crate) fn version(&self) -> String {
        self.replica.causal_version()
    }
}

/// A room replaying a log's complete durable records in a mirror, with the relay's own replay
/// code and no storage of its own.
pub(crate) struct MirrorReplay(Box<Room>);

impl MirrorReplay {
    /// Restore the log's seed record as the relay does. `storage` becomes the detached log's
    /// handle; see [`Log::detached`].
    pub(crate) fn seed(storage: File, record: Record) -> Result<Self> {
        Ok(Self(Box::new(Room::replay_seed(Log::detached(storage), record)?)))
    }

    /// Replay one later durable record, of any kind, as the relay does.
    pub(crate) fn replay(&mut self, record: Record) -> Result<()> {
        self.0.replay(record)
    }

    /// The replayed replica's causal version.
    pub(crate) fn version(&self) -> String {
        self.0.replica.causal_version()
    }

    /// Keep only the replayed replica.
    pub(crate) fn finish(self) -> MirrorReplica {
        let Room { replica, atomic_transport_v2, .. } = *self.0;
        MirrorReplica { replica, atomic_transport_v2 }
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
