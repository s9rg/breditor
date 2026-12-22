//! Native state for a confined room mirror (`room-mirror-v1`). At load the mirror replays the
//! room's complete durable records on a room with no storage; afterwards it keeps the room's
//! replica alone, without its log, accounts or leases. The serving relay keeps a mirror in step
//! with its own room and runs each untrusted native decode there first; see
//! `server::edit_isolation`.
use super::{
    Room,
    atomic_transport_v2::AtomicTransportProfile,
    materialized_checkpoint::ReplicaCheckpoint,
    recovered_discussion::DiscussionRecord,
    review::{MirrorReview, MirrorReviewSeed, ReviewSource},
};
use crate::{
    Recovery, RelaySegmentClientJournalPin, Result, RoomParticipantInventoryMetadata,
    log::{Log, Record},
};
use breditor_collab_feasibility::rich_replica::{
    RichReplica, SharedRichProfile, WriterGroupPreparation,
};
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
    /// The review session, once the room enabled review.
    review: Option<MirrorReviewSeed>,
}

/// A room replica, and its review session if any, with no storage, used only to rehearse
/// native decodes.
pub(crate) struct MirrorReplica {
    profile: SharedRichProfile,
    replica: RichReplica,
    atomic_transport_v2: bool,
    review: Option<MirrorReview>,
}

/// The version a mirror in step with a room reports: the replica's causal version, then the
/// review session's family and accepted batch count once review is enabled.
fn mirror_version(replica: &RichReplica, review: Option<String>) -> String {
    let causal = replica.causal_version();
    match review {
        Some(review) => format!("{causal} {review}"),
        None => causal,
    }
}

impl MirrorReplica {
    /// Restore a served room's current replica.
    pub(crate) fn seed(seed: MirrorSeed) -> Result<Self> {
        let profile = seed.profile.compile(&seed.configuration)?;
        let replica = seed.replica.restore(&profile, &seed.document, "1")?;
        let review = seed
            .review
            .as_ref()
            .map(|review| MirrorReview::restore(&replica, review))
            .transpose()?;
        Ok(Self { profile, replica, atomic_transport_v2: seed.atomic_transport_v2, review })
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

    /// Prepare one `reviewSubmit` comment frame from `source` as review admission does, and
    /// adopt it if it prepared. A room without review refuses before decoding, as the relay does.
    pub(crate) fn admit_review(&mut self, source: &ReviewSource, frame: &str) -> Result<()> {
        match &mut self.review {
            Some(review) => review.admit(&self.replica, source, frame),
            None => Ok(()),
        }
    }

    /// Read and verify one version packet's source, as version publication does for `author`.
    pub(crate) fn verify_version(&self, packet: &str, author: &str, assets: bool) -> Result<()> {
        let info = self.replica.read_document_version(packet)?;
        if info.author.as_str() != author {
            return Ok(());
        }
        if assets {
            self.replica.verify_document_version_source_with_assets(packet)?;
        } else {
            self.replica.verify_document_version_source(packet)?;
        }
        Ok(())
    }

    /// Read one recovered-discussion packet and look up its thread's native birth, as the
    /// publication's link check does.
    pub(crate) fn read_discussion(&self, packet: &str) -> Result<()> {
        let record = DiscussionRecord::read(packet)?;
        if let Some(review) = &self.review {
            review.read_birth(&record.link.id)?;
        }
        Ok(())
    }

    /// Restore a retained original from its exact bytes, check the recovered-discussion packet's
    /// transcript against it and compare it with this replica and review session, as
    /// recovered-discussion publication does. Nothing changes.
    pub(crate) fn compare_recovered_discussion(
        &self,
        packet: &str,
        pin: &RelaySegmentClientJournalPin,
        inventory: &RoomParticipantInventoryMetadata,
        archive: &[u8],
    ) -> Result<()> {
        let accepted = super::log_generations::MirrorHistories {
            profile: &self.profile,
            atomic_transport_v2: self.atomic_transport_v2,
            replica: &self.replica,
            review: self.review.as_ref().map(MirrorReview::session),
        };
        super::log_generations::rehearse_recovered_discussion(
            &accepted, inventory, pin, archive, packet,
        )
    }

    /// The version the serving room compares with its own; see [`Room::mirror_version`].
    pub(crate) fn version(&self) -> String {
        mirror_version(&self.replica, self.review.as_ref().map(MirrorReview::marker))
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

    /// The replayed room's mirror version.
    pub(crate) fn version(&self) -> String {
        self.0.mirror_version()
    }

    /// Keep only the replayed replica and review session.
    pub(crate) fn finish(self) -> MirrorReplica {
        let Room { profile, replica, atomic_transport_v2, review, .. } = *self.0;
        MirrorReplica {
            profile,
            replica,
            atomic_transport_v2,
            review: review.map(super::review::ReviewState::into_mirror),
        }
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
            review: self
                .review
                .as_ref()
                .map(|review| review.mirror_seed(&self.owner))
                .transpose()?,
        })
    }

    /// The causal version a mirror in step with this room reports.
    pub(crate) fn mirror_version(&self) -> String {
        mirror_version(
            &self.replica,
            self.review.as_ref().map(super::review::ReviewState::mirror_marker),
        )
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
