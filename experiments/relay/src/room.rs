//! Serialized room authority. Each account/ownership/edit transition appends durably before
//! in-memory publication; ephemeral leases never enter the portable editor checkpoint.
use crate::{
    Admission, DurableReceipt, Error, Lease, Recovery, Registration, Result, Role, access,
    credentials,
    log::{Event, Log, Record},
    protocol::Receipt,
};
use breditor_collab_feasibility::rich_replica::{
    PreparedWriterGroup, RichReplica, SharedRichProfile, WriterGroupPreparation,
};
use std::{collections::BTreeMap, path::Path};
pub(crate) type CheckPacketAssets<'a> =
    &'a dyn Fn(Vec<breditor_collab_feasibility::rich_replica::VersionAssetReference>) -> Result<()>;

mod asset_references;
mod atomic_transport_v2;
mod backup;
mod deployment_binding;
mod document_api;
pub use document_api::DocumentSnapshot;
mod document_presence;
mod language_v4;
mod language_v5;
mod language_v6;
mod layout_v3;
mod log_generations;
pub use log_generations::{
    ContinuedAssetBackupIdentity, ContinuedAssetStore, ContinuedAssetStoreIdentity,
};

#[cfg(feature = "server")]
pub use log_generations::{
    ContinuedRasterRoomBackupFiles, ContinuedRasterRoomClientArchives,
    RecoveredContinuedRasterRoom, RecoveredContinuedRasterRoomIdentity,
};
mod materialized_checkpoint;
#[cfg(feature = "server")]
mod mirror;
#[cfg(feature = "server")]
pub(crate) use log_generations::{
    ContinuedServingCustody, GenerationOperationCustody, HostOrigin, RecoveredDiscussionSource,
    RelaySegmentServingCustody,
};
pub use log_generations::{
    GenerationRecoveryRegistrationCoverage, MAX_GENERATION_PARTICIPANT_INVENTORY_BYTES,
    ServerLogGenerationParticipantIdentity, ServerLogGenerationParticipantInventory,
    ServerLogGenerationParticipantMetadata, VerifiedGenerationRecoveryRegistrations,
};
pub use log_generations::{
    InspectedNativeGenerationTail, RecoveredRelaySegmentRoom, RelaySegmentClientRaster,
    RelaySegmentClientUploadArchive, RelaySegmentClientUploadPin, RelaySegmentQueuedRasterRestore,
    RelaySegmentRoomBackupFiles, RelaySegmentRoomBackupIdentity,
};
pub use log_generations::{
    MAX_SERVER_LOG_GENERATION_BACKUP_BYTES, RelaySegmentBaseFile, RelaySegmentBaseIdentity,
    ServerLogGenerationBackup, ServerLogGenerationBackupIdentity, ServerLogGenerationBackupInfo,
};
pub use log_generations::{
    MAX_SERVER_LOG_GENERATION_ROOM_BACKUP_BYTES, OperationalLogGenerationServerRoom,
    RecoveredLogGenerationServerRoom, ServerLogGenerationRoomBackup,
    ServerLogGenerationRoomBackupFile, ServerLogGenerationRoomBackupIdentity,
    ServerLogGenerationRoomBackupInfo, ServerLogGenerationRoomRecovery,
    ServerLogGenerationRoomRecoveryProgress,
};
pub use log_generations::{
    RecoveredLogGenerationRoom, ServerLogGenerationRecovery, ServerLogGenerationRecoveryProgress,
};
#[cfg(feature = "server")]
pub use log_generations::{
    RelaySegmentBranchClock, RelaySegmentClientJournalCoverage, RelaySegmentClientJournalHead,
    RelaySegmentPairedReviewHead, RelaySegmentParticipantBranch,
};
pub use log_generations::{
    RelaySegmentClientJournal, RelaySegmentClientJournalPin, RelaySegmentDocumentJournalFamily,
    RelaySegmentJournalOwner, RelaySegmentReviewJournalFamily,
};
#[cfg(all(feature = "server", test, unix))]
pub(crate) use log_generations::{SegmentHandoverTestFiles, segment_handover_test_source};
pub(crate) use materialized_checkpoint::SegmentCheckpointEncoding;
pub use materialized_checkpoint::{RelayCheckpoint, RelayCheckpointIdentity};
#[cfg(feature = "server")]
pub(crate) use mirror::{MirrorReplay, MirrorReplica, MirrorSeed};
#[cfg(feature = "server")]
pub(crate) mod metadata_receipts;
mod native_history;
mod observers;
mod participant_inventory;
pub(crate) mod recovered_discussion;
mod recovery;
mod restricted;
mod review;
mod root_set_manifest;
pub use root_set_manifest::{
    MAX_ROOT_SET_MANIFEST_BYTES, MAX_ROOT_SET_MANIFEST_ENTRIES, MAX_ROOT_SET_MANIFEST_LIVE_ROOTS,
    MAX_ROOT_SET_MANIFEST_OPERATION_BYTES, RootSetManifest, RootSetManifestAdmission,
    RootSetManifestDescriptor, RootSetManifestOperation, RootSetManifestRoot,
};
mod source_boundaries;
mod storage_capacity;
pub use storage_capacity::{ServerRasterStorageCapacity, ServerRoomStorageCapacity};
mod suggestions;
mod versions;
pub use asset_references::{
    MAX_SERVER_ASSET_REFERENCE_BYTES, MAX_SERVER_ASSET_REFERENCE_PAIRS,
    ServerAssetReferenceOutcome, ServerAssetReferencePending, ServerAssetReferenceSource,
    ServerLogGenerationRetainedAssetReferences, ServerRelaySegmentAssetReferences,
    ServerRetainedAssetReferences,
};
pub use atomic_transport_v2::AtomicTransportProfile;
pub use backup::{
    MAX_ROOM_BACKUP_BYTES, RoomBackup, RoomBackupIdentity, RoomBackupInfo, RoomRecoveryPolicy,
};
pub(crate) use native_history::NativeHistoryBoundary;
pub use native_history::{
    ServerNativeBoundaryAppend, ServerNativeHistoryBoundary, ServerNativeHistoryCapacity,
    ServerNativeHistoryDescriptor, ServerNativeHistoryFamily, ServerNativeHistoryLane,
    ServerNativeHistoryPlan, ServerNativeHistoryReceipt, ServerNativeHistoryReserve,
    ServerNativeHistoryReserveOutcome, ServerNativeHistoryReserveRequest,
    ServerNativeHistorySelection, ServerNativeLaneCapacity,
};
pub use participant_inventory::{
    MAX_ROOM_PARTICIPANT_INVENTORY_BYTES, MissingRecoveryRegistration, RecoveryAccount,
    RecoveryDocumentClock, RecoveryDocumentCredential, RecoveryDocumentRegistration,
    RecoveryRegistrationCoverage, RecoveryRegistrationCredentials, RecoveryReviewCredential,
    RecoveryReviewInventory, RecoveryReviewRegistration, RecoveryServerAuthor,
    RecoveryServerAuthorKind, RoomParticipantInventory, RoomParticipantInventoryIdentity,
    RoomParticipantInventoryMetadata, VerifiedRecoveryRegistrations,
};
pub use recovery::{
    MAX_SERVER_ROOM_BACKUP_BYTES, OperationalServerRoom, RecoveredServerRoom, ServerRoomBackup,
    ServerRoomBackupIdentity, ServerRoomBackupInfo, ServerRoomRecovery, ServerRoomRecoveryProgress,
};
pub use review::{
    DurableReviewReceipt, ReviewAdmission, ReviewCatchup, ReviewCursor, ReviewCursorProof,
    ReviewDescriptor, ReviewLease, ReviewOriginalAuthorizationPending,
    ReviewOriginalAuthorizationPendingReason, ReviewOriginalAuthorizationRange,
    ReviewOriginalAuthorizationRead, ReviewOriginalAuthorizationStatus,
    ReviewOriginalAuthorizationWindow, ReviewPrefixProof, ReviewRegistration, ReviewRole,
    ReviewSource, StoredReviewBatch,
};
#[cfg(feature = "server")]
pub use suggestions::{
    CommandProposalCapture, ReviewExportDecision, ReviewExportStatus, ReviewExportSuggestion,
};
pub use suggestions::{
    DocumentSuggestionAdmission, DocumentSuggestionDecisionAdmission, DocumentSuggestionEntry,
    DocumentSuggestionPublication, DocumentSuggestionsCursor, DocumentSuggestionsDescriptor,
    DocumentSuggestionsPage, DurableDocumentSuggestion, DurableSuggestionDecision,
    DurableSuggestionRevision, StoredSuggestionDecision, StoredSuggestionRevision,
    SuggestionDecision, SuggestionDecisionRequest, SuggestionEffect, SuggestionPermissions,
    SuggestionRevisionAdmission, SuggestionRevisionRequest, SuggestionRevisionsCursor,
    SuggestionRevisionsDescriptor, SuggestionRevisionsPage, SuggestionRole, SuggestionUpdate,
};
pub use versions::{
    DocumentVersionAdmission, DocumentVersionCatalogEntry, DocumentVersionCatalogPage,
    DocumentVersionsCursor, DocumentVersionsDescriptor, DurableDocumentVersion,
};
#[cfg(test)]
mod layout_v3_tests;
#[cfg(test)]
mod limit_costs_tests;
#[cfg(test)]
mod restart_scaling_tests;

/// Durable seed tags select their exact compiler; configuration content never selects a grammar.
#[derive(Clone, Copy)]
enum ProfileSeed {
    Original,
    StructuralV2(bool),
    LayoutV3(bool),
    LanguageV4(bool),
    LanguageV5(bool),
    LanguageV6(bool),
}

impl ProfileSeed {
    /// Compile the exact profile a durable seed tag selects; configuration content never
    /// selects a grammar.
    fn profile(self, configuration: &str) -> Result<SharedRichProfile> {
        Ok(match self {
            ProfileSeed::Original => SharedRichProfile::from_configuration_json(configuration)?,
            ProfileSeed::StructuralV2(false) => {
                SharedRichProfile::from_configuration_json_v2(configuration)?
            }
            ProfileSeed::StructuralV2(true) => {
                SharedRichProfile::from_standard_configuration_json_v2(configuration)?
            }
            ProfileSeed::LayoutV3(false) => {
                SharedRichProfile::from_configuration_json_v3(configuration)?
            }
            ProfileSeed::LayoutV3(true) => {
                SharedRichProfile::from_standard_configuration_json_v3(configuration)?
            }
            ProfileSeed::LanguageV4(false) => {
                SharedRichProfile::from_configuration_json_v4(configuration)?
            }
            ProfileSeed::LanguageV4(true) => {
                SharedRichProfile::from_standard_configuration_json_v4(configuration)?
            }
            ProfileSeed::LanguageV5(false) => {
                SharedRichProfile::from_configuration_json_v5(configuration)?
            }
            ProfileSeed::LanguageV5(true) => {
                SharedRichProfile::from_standard_configuration_json_v5(configuration)?
            }
            ProfileSeed::LanguageV6(false) => {
                SharedRichProfile::from_configuration_json_v6(configuration)?
            }
            ProfileSeed::LanguageV6(true) => {
                SharedRichProfile::from_standard_configuration_json_v6(configuration)?
            }
        })
    }
}

const MAX_WRITERS: usize = 1024;
/// Live registrations one non-owner account may create. Identities are never recycled, so without
/// a per-account bound a single reader (observers) or editor could exhaust the room registry.
/// Replay never applies this bound, so existing logs remain readable.
const MAX_WRITERS_PER_PRINCIPAL: usize = 32;
const MAX_PRINCIPALS: usize = 1024;
struct Writer {
    principal: String,
    resume_hash: [u8; 32],
    observer: bool,
}

/// Exclusively locked durable rich room. Supply only server-authenticated principal identifiers.
///
/// The file lock prevents two processes from owning the same room. A network adapter must also
/// serialize calls on this value, including permission changes, lease resume and edit admission.
/// Open the log on a local filesystem with working file locks and sync semantics; do not unlink
/// or replace a live log. It is private service state, not an interchangeable document export.
pub struct Room {
    atomic_transport_v2: bool,
    profile_seed: ProfileSeed,
    configuration: String,
    log: Log,
    profile: SharedRichProfile,
    replica: RichReplica,
    owner: String,
    asset_binding: String,
    roles: BTreeMap<String, Role>,
    /// Room-authority restricted editing per principal (`restricted.rs`).
    restrictions:
        BTreeMap<String, std::sync::Arc<breditor_core::rich_content::RichRestrictedPolicy>>,
    writers: BTreeMap<String, Writer>,
    leases: BTreeMap<String, String>,
    receipts: BTreeMap<(String, String, String), DurableReceipt>,
    presence: crate::presence::Presence,
    review: Option<review::ReviewState>,
    discussions: recovered_discussion::Discussions,
    versions: Option<versions::VersionsState>,
    suggestions: Option<suggestions::SuggestionsState>,
    /// Hosted root-set manifest (`root_set_manifest.rs`).
    root_set_manifest: Option<root_set_manifest::ManifestState>,
    /// Immutable seed boundary; later service-authored actions must not redefine genesis.
    seed_writer_through: String,
    native_history_boundaries: BTreeMap<String, ServerNativeHistoryReceipt>,
}

impl Room {
    /// Create a never-overwritten room log in an existing host-owned directory.
    /// # Errors
    /// Rejects invalid initial content/configuration/account, existing files and persistence failure.
    pub fn create(path: &Path, configuration: &str, document: &str, owner: &str) -> Result<Self> {
        access::principal(owner)?;
        let profile = SharedRichProfile::from_configuration_json(configuration)?;
        Self::create_bound(path, configuration, document, owner, profile, ProfileSeed::Original)
    }

    /// Create an explicitly selected structural V2 room using configuration format 2.
    /// Original creation and existing seed records remain V1-only; no migration is attempted.
    /// # Errors
    /// Rejects wrong profiles, content, owner, existing files and persistence failures.
    pub fn create_structural_v2(
        path: &Path,
        configuration: &str,
        document: &str,
        owner: &str,
    ) -> Result<Self> {
        access::principal(owner)?;
        let profile = SharedRichProfile::from_configuration_json_v2(configuration)?;
        Self::create_bound(
            path,
            configuration,
            document,
            owner,
            profile,
            ProfileSeed::StructuralV2(false),
        )
    }

    /// Compose standard inline V1 with an explicit structural V2 durable room.
    /// # Errors
    /// Rejects wrong configuration revision, conflicting declarations and invalid room state.
    pub fn create_standard_structural_v2(
        path: &Path,
        configuration: &str,
        document: &str,
        owner: &str,
    ) -> Result<Self> {
        access::principal(owner)?;
        let profile = SharedRichProfile::from_standard_configuration_json_v2(configuration)?;
        Self::create_bound(
            path,
            configuration,
            document,
            owner,
            profile,
            ProfileSeed::StructuralV2(true),
        )
    }

    fn create_bound(
        path: &Path,
        configuration: &str,
        document: &str,
        owner: &str,
        profile: SharedRichProfile,
        profile_seed: ProfileSeed,
    ) -> Result<Self> {
        Self::create_bound_transport(
            path,
            configuration,
            document,
            owner,
            profile,
            profile_seed,
            false,
        )
    }
    fn create_bound_transport(
        path: &Path,
        configuration: &str,
        document: &str,
        owner: &str,
        profile: SharedRichProfile,
        profile_seed: ProfileSeed,
        atomic_transport_v2: bool,
    ) -> Result<Self> {
        Self::create_with_log(
            configuration,
            document,
            owner,
            profile,
            profile_seed,
            atomic_transport_v2,
            |seed| Log::create(path, seed),
        )
    }
    /// Native document decode and seed admission shared by creation and
    /// [`Room::check_creation`]: the seed replica, its writer boundary, journal and asset binding.
    fn seed_state(
        configuration: &str,
        document: &str,
        owner: &str,
        profile: &SharedRichProfile,
    ) -> Result<(RichReplica, String, String, String)> {
        let replica = profile.create(document, "1".into())?;
        let seed_writer_through = replica.writer_clock("1")?.through;
        let journal = replica.checkpoint()?;
        let asset_binding =
            Self::bind_assets(configuration, replica.document_id(), owner, &journal)?;
        Ok((replica, seed_writer_through, journal, asset_binding))
    }

    /// Run every admission step of the selected rich-language constructor (owner, profile
    /// compilation, Document V2 decode, seed checkpoint and asset binding) without creating,
    /// locking or writing any file. `language_version`/`standard` select the constructor exactly
    /// like the document server's creation request: 1 ([`Room::create`]), 2, 3 or 4, with
    /// `standard` choosing the standard-inline variant (not available for 1).
    /// # Errors
    /// The same errors the selected constructor returns before it touches storage.
    pub fn check_creation(
        language_version: u32,
        standard: bool,
        configuration: &str,
        document: &str,
        owner: &str,
    ) -> Result<()> {
        type Compile =
            fn(&str) -> std::result::Result<SharedRichProfile, breditor_collab_feasibility::Error>;
        let compile: Compile = match (language_version, standard) {
            (1, false) => SharedRichProfile::from_configuration_json,
            (2, false) => SharedRichProfile::from_configuration_json_v2,
            (2, true) => SharedRichProfile::from_standard_configuration_json_v2,
            (3, false) => SharedRichProfile::from_configuration_json_v3,
            (3, true) => SharedRichProfile::from_standard_configuration_json_v3,
            (4, false) => SharedRichProfile::from_configuration_json_v4,
            (4, true) => SharedRichProfile::from_standard_configuration_json_v4,
            (5, false) => SharedRichProfile::from_configuration_json_v5,
            (5, true) => SharedRichProfile::from_standard_configuration_json_v5,
            (6, false) => SharedRichProfile::from_configuration_json_v6,
            (6, true) => SharedRichProfile::from_standard_configuration_json_v6,
            _ => return Err(Error::Contract("rich language version")),
        };
        access::principal(owner)?;
        let profile = compile(configuration)?;
        Self::seed_state(configuration, document, owner, &profile).map(drop)
    }

    fn create_with_log(
        configuration: &str,
        document: &str,
        owner: &str,
        profile: SharedRichProfile,
        profile_seed: ProfileSeed,
        atomic_transport_v2: bool,
        make_log: impl FnOnce(Event) -> Result<Log>,
    ) -> Result<Self> {
        let (replica, seed_writer_through, journal, asset_binding) =
            Self::seed_state(configuration, document, owner, &profile)?;
        let seed = if atomic_transport_v2 {
            Event::SeedAtomicTransportV2 {
                configuration: configuration.into(),
                profile: AtomicTransportProfile::from_seed(profile_seed),
                room: replica.document_id().into(),
                owner: owner.into(),
                journal,
            }
        } else {
            match profile_seed {
                ProfileSeed::Original => Event::Seed {
                    configuration: configuration.into(),
                    room: replica.document_id().into(),
                    owner: owner.into(),
                    journal,
                },
                ProfileSeed::StructuralV2(standard_inline_v1) => Event::SeedStructuralV2 {
                    configuration: configuration.into(),
                    standard_inline_v1,
                    room: replica.document_id().into(),
                    owner: owner.into(),
                    journal,
                },
                ProfileSeed::LayoutV3(standard_inline_v1) => Event::SeedLayoutV3 {
                    configuration: configuration.into(),
                    standard_inline_v1,
                    room: replica.document_id().into(),
                    owner: owner.into(),
                    journal,
                },
                ProfileSeed::LanguageV4(standard_inline_v1) => Event::SeedLanguageV4 {
                    configuration: configuration.into(),
                    standard_inline_v1,
                    room: replica.document_id().into(),
                    owner: owner.into(),
                    journal,
                },
                ProfileSeed::LanguageV5(standard_inline_v1) => Event::SeedLanguageV5 {
                    configuration: configuration.into(),
                    standard_inline_v1,
                    room: replica.document_id().into(),
                    owner: owner.into(),
                    journal,
                },
                ProfileSeed::LanguageV6(standard_inline_v1) => Event::SeedLanguageV6 {
                    configuration: configuration.into(),
                    standard_inline_v1,
                    room: replica.document_id().into(),
                    owner: owner.into(),
                    journal,
                },
            }
        };
        let log = make_log(seed)?;
        Ok(Self {
            atomic_transport_v2,
            profile_seed,
            configuration: configuration.into(),
            log,
            profile,
            replica,
            owner: owner.into(),
            asset_binding,
            roles: BTreeMap::new(),
            restrictions: BTreeMap::new(),
            writers: BTreeMap::new(),
            leases: BTreeMap::new(),
            receipts: BTreeMap::new(),
            presence: crate::presence::Presence::default(),
            review: None,
            discussions: recovered_discussion::Discussions::default(),
            versions: None,
            suggestions: None,
            root_set_manifest: None,
            seed_writer_through,
            native_history_boundaries: BTreeMap::new(),
        })
    }

    /// Acquire the file lock and replay every complete durable record through native admission.
    /// Old connections have no lease after restart. A torn final record is truncated only after
    /// all complete records pass integrity, ownership, permission and semantic replay checks.
    /// # Errors
    /// Rejects competing ownership, incompatible/corrupt state, invalid replay and I/O failure.
    pub fn open(path: &Path) -> Result<(Self, Recovery)> {
        Self::open_with_tail_policy(path, true)
    }

    /// Operational provenance admission must never trim an uncertain tail on a rejected reopen.
    pub(crate) fn open_complete(path: &Path) -> Result<Self> {
        Self::open_with_tail_policy(path, false).map(|(room, _)| room)
    }

    fn open_with_tail_policy(path: &Path, truncate_tail: bool) -> Result<(Self, Recovery)> {
        let (log, records, recovery) = Log::open(path)?;
        Self::replay_loaded(log, records, recovery, truncate_tail)
    }
    fn replay_loaded(
        log: Log,
        records: Vec<Record>,
        recovery: Recovery,
        truncate_tail: bool,
    ) -> Result<(Self, Recovery)> {
        if !truncate_tail && recovery.truncated_bytes != 0 {
            return Err(Error::Contract("operational log has an incomplete tail"));
        }
        let mut records = records.into_iter();
        let seed = records.next().ok_or(Error::Contract("log has no complete seed"))?;
        let mut room = Self::replay_seed(log, seed)?;
        for record in records {
            room.replay(record)?;
        }
        room.abandon_suggestion_revision_preparation();
        room.finish_replay(recovery, truncate_tail)
    }

    fn finish_replay(
        mut self,
        recovery: Recovery,
        truncate_tail: bool,
    ) -> Result<(Self, Recovery)> {
        if truncate_tail {
            self.log.finish_recovery(recovery)?;
        } else {
            self.log.finish_complete_recovery(recovery)?;
        }
        Ok((self, recovery))
    }

    /// The parts of a durable seed record: configuration, document, owner, seed journal, exact
    /// profile compiler and writer transport.
    fn seed_parts(event: Event) -> Result<(String, String, String, String, ProfileSeed, bool)> {
        Ok(match event {
            Event::Seed { configuration, room, owner, journal } => {
                (configuration, room, owner, journal, ProfileSeed::Original, false)
            }
            Event::SeedStructuralV2 { configuration, standard_inline_v1, room, owner, journal } => {
                (
                    configuration,
                    room,
                    owner,
                    journal,
                    ProfileSeed::StructuralV2(standard_inline_v1),
                    false,
                )
            }
            Event::SeedLayoutV3 { configuration, standard_inline_v1, room, owner, journal } => (
                configuration,
                room,
                owner,
                journal,
                ProfileSeed::LayoutV3(standard_inline_v1),
                false,
            ),
            Event::SeedLanguageV4 { configuration, standard_inline_v1, room, owner, journal } => (
                configuration,
                room,
                owner,
                journal,
                ProfileSeed::LanguageV4(standard_inline_v1),
                false,
            ),
            Event::SeedLanguageV5 { configuration, standard_inline_v1, room, owner, journal } => (
                configuration,
                room,
                owner,
                journal,
                ProfileSeed::LanguageV5(standard_inline_v1),
                false,
            ),
            Event::SeedLanguageV6 { configuration, standard_inline_v1, room, owner, journal } => (
                configuration,
                room,
                owner,
                journal,
                ProfileSeed::LanguageV6(standard_inline_v1),
                false,
            ),
            Event::SeedAtomicTransportV2 { configuration, profile, room, owner, journal } => {
                (configuration, room, owner, journal, profile.seed(), true)
            }
            _ => return Err(Error::Contract("first relay record must seed room")),
        })
    }

    // One exhaustive struct literal of every room field; splitting it would hide a missed field.
    #[allow(clippy::too_many_lines)]
    fn replay_seed(log: Log, seed: Record) -> Result<Self> {
        let (configuration, room, owner, journal, profile_seed, atomic_transport_v2) =
            Self::seed_parts(seed.event)?;
        access::principal(&owner)?;
        let asset_binding = Self::bind_assets(&configuration, &room, &owner, &journal)?;
        let profile = profile_seed.profile(&configuration)?;
        let replica = profile.restore(&room, &journal)?;
        let seed_writer_through = replica.writer_clock("1")?.through;
        if replica.writer() != "1" || replica.undo_count() != 0 || replica.redo_count() != 0 {
            return Err(Error::Contract("relay seed writer or history"));
        }
        Ok(Self {
            atomic_transport_v2,
            profile_seed,
            configuration,
            log,
            profile,
            replica,
            owner,
            asset_binding,
            roles: BTreeMap::new(),
            restrictions: BTreeMap::new(),
            writers: BTreeMap::new(),
            leases: BTreeMap::new(),
            receipts: BTreeMap::new(),
            presence: crate::presence::Presence::default(),
            review: None,
            discussions: recovered_discussion::Discussions::default(),
            versions: None,
            suggestions: None,
            root_set_manifest: None,
            seed_writer_through,
            native_history_boundaries: BTreeMap::new(),
        })
    }

    #[expect(clippy::too_many_lines, reason = "one arm per durable record kind")]
    fn replay(&mut self, record: Record) -> Result<()> {
        if !matches!(&record.event, Event::CommitDocumentSuggestionRevisionV1 { .. }) {
            self.abandon_suggestion_revision_preparation();
        }
        match record.event {
            Event::Seed { .. }
            | Event::SeedStructuralV2 { .. }
            | Event::SeedLayoutV3 { .. }
            | Event::SeedLanguageV4 { .. }
            | Event::SeedLanguageV5 { .. }
            | Event::SeedLanguageV6 { .. }
            | Event::SeedAtomicTransportV2 { .. } => {
                return Err(Error::Contract("duplicate relay seed"));
            }
            Event::Grant { actor, principal, role } => {
                self.check_grant(&actor, &principal, role)?;
                self.apply_grant(principal, role);
            }
            Event::RestrictEditingV1 { actor, principal, policy } => {
                self.replay_restriction(&actor, principal, policy.as_deref())?;
            }
            Event::Register { principal, writer, resume_hash } => {
                self.editor(&principal)?;
                if self.next_writer()? != writer {
                    return Err(Error::Contract("writer allocation lineage"));
                }
                self.writers.insert(writer, Writer { principal, resume_hash, observer: false });
            }
            Event::Commit { principal, writer, frame, receipt } => {
                self.owns(&principal, &writer)?;
                // The replaying room is private and discarded on any error, so the group is
                // admitted with every live check directly into its replica: no staging fork.
                let replayed = if self.atomic_transport_v2 {
                    self.replica.replay_durable_writer_group_v2(&writer, &frame)?
                } else {
                    self.replica.replay_durable_writer_group(&writer, &frame)?
                };
                if Receipt::from(replayed) != receipt {
                    return Err(Error::Contract("durable receipt replay differs"));
                }
                self.remember(record.sequence, receipt);
            }
            Event::RegisterObserverV1 { principal, writer, resume_hash } => {
                self.replay_observer(principal, writer, resume_hash)?;
            }
            Event::NativeHistoryBoundaryV1 { actor, lane, boundary, before, after } => {
                boundary.check_v1_record()?;
                self.replay_native_history(
                    record.sequence,
                    &actor,
                    lane,
                    &boundary,
                    before,
                    after,
                )?;
            }
            Event::NativeReviewContinuationV2 { actor, next, before, after } => {
                self.replay_native_history(
                    record.sequence,
                    &actor,
                    ServerNativeHistoryLane::Review,
                    &NativeHistoryBoundary::ContinueReview { next },
                    before,
                    after,
                )?;
            }
            Event::NativeDocumentContinuationV2 { actor, next, before, after } => {
                self.replay_native_history(
                    record.sequence,
                    &actor,
                    ServerNativeHistoryLane::Document,
                    &NativeHistoryBoundary::ContinueDocument { next },
                    before,
                    after,
                )?;
            }
            event @ (Event::EnableReviewV1 { .. }
            | Event::GrantReviewV1 { .. }
            | Event::RegisterReviewV1 { .. }
            | Event::RegisterReviewObserverV1 { .. }
            | Event::CommitReviewV1 { .. }) => self.replay_review(record.sequence, event)?,
            Event::PublishRecoveredDiscussionV1 { principal, archive, packet } => {
                self.replay_recovered_discussion(record.sequence, &principal, archive, packet)?;
            }
            event @ (Event::EnableDocumentVersionsV1 { .. }
            | Event::PublishDocumentVersionV1 { .. }) => {
                self.replay_document_versions(record.sequence, event)?;
            }
            event @ (Event::EnableRootSetManifestV1 { .. }
            | Event::ApplyRootSetManifestV1 { .. }) => {
                self.replay_root_set_manifest(record.sequence, event)?;
            }
            event @ (Event::EnableDocumentSuggestionsV1 { .. }
            | Event::GrantDocumentSuggestionsV1 { .. }
            | Event::PublishDocumentSuggestionV1 { .. }
            | Event::DecideDocumentSuggestionV1 { .. }
            | Event::DecideOwnedDocumentSuggestionV1 { .. }
            | Event::EnableDocumentSuggestionRevisionsV1 { .. }
            | Event::PrepareDocumentSuggestionRevisionV1 { .. }
            | Event::CommitDocumentSuggestionRevisionV1 { .. }) => {
                self.replay_document_suggestions(record.sequence, event)?;
            }
        }
        Ok(())
    }

    pub(crate) fn reader(&self, principal: &str) -> Result<()> {
        self.log.ready()?;
        access::principal(principal)?;
        if principal == self.owner || self.roles.contains_key(principal) {
            Ok(())
        } else {
            Err(Error::Permission)
        }
    }
    pub(crate) fn editor(&self, principal: &str) -> Result<()> {
        self.reader(principal)?;
        if principal == self.owner || self.roles.get(principal) == Some(&Role::Editor) {
            Ok(())
        } else {
            Err(Error::Permission)
        }
    }

    fn bind_assets(configuration: &str, room: &str, owner: &str, journal: &str) -> Result<String> {
        Ok(crate::assets::asset_id(&serde_json::to_vec(&(
            "breditor/room-asset-binding/1",
            configuration,
            room,
            owner,
            journal,
        ))?))
    }
    /// Immutable seed/authority identity for a separate asset store. This is not a credential.
    #[must_use]
    pub fn asset_binding(&self) -> &str {
        &self.asset_binding
    }

    /// A lock-free reader of this room log's retained size, for operator monitoring. Take it
    /// before the room moves into a router; it stays live for the room's lifetime.
    #[must_use]
    pub fn log_usage(&self) -> crate::LogUsageHandle {
        self.log.usage()
    }

    /// Immutable seed owner, for host-only operations that run without an account request.
    #[cfg(feature = "server")]
    pub(crate) fn owner_principal(&self) -> &str {
        &self.owner
    }

    /// Persist separately admitted bytes under current editor permission. Does not append a
    /// document action or change history. The caller serializes this with role changes.
    /// # Errors
    /// Rejects missing write permission, wrong store binding and storage errors.
    pub fn put_asset(
        &self,
        principal: &str,
        store: &mut crate::assets::AssetStore,
        asset: crate::assets::PreparedAsset,
    ) -> Result<crate::assets::AssetReceipt> {
        self.editor(principal)?;
        if store.binding() != self.asset_binding {
            return Err(Error::Contract("asset store room binding"));
        }
        store.put(asset)
    }
    /// Read verified bytes under current reader permission, independently of document history.
    /// Revocation prevents future reads; it cannot erase a reader's already cached offline bytes.
    /// # Errors
    /// Rejects missing read permission, wrong store binding and storage corruption/failure.
    pub fn read_asset(
        &self,
        principal: &str,
        store: &crate::assets::AssetStore,
        asset: &str,
    ) -> Result<Option<crate::assets::StoredAsset>> {
        self.reader(principal)?;
        if store.binding() != self.asset_binding {
            return Err(Error::Contract("asset store room binding"));
        }
        store.get(asset)
    }
    fn owns(&self, principal: &str, writer: &str) -> Result<()> {
        self.editor(principal)?;
        if self.writers.get(writer).is_some_and(|w| w.principal == principal && !w.observer) {
            Ok(())
        } else {
            Err(Error::Lease)
        }
    }
    fn check_grant(&self, actor: &str, principal: &str, role: Option<Role>) -> Result<()> {
        self.log.ready()?;
        if actor != self.owner {
            return Err(Error::Permission);
        }
        access::principal(principal)?;
        if principal == self.owner {
            return Err(Error::Contract("initial owner is immutable"));
        }
        if role.is_some()
            && !self.roles.contains_key(principal)
            && self.roles.len() >= MAX_PRINCIPALS
        {
            return Err(Error::Contract("room account budget"));
        }
        Ok(())
    }
    fn apply_grant(&mut self, principal: String, role: Option<Role>) {
        // Permission changes and admission are in the same room serialization domain. Even a
        // later regrant requires a new resume; no stale socket silently regains write authority.
        self.leases.retain(|id, _| self.writers.get(id).is_none_or(|w| w.principal != principal));
        if let Some(review) = &mut self.review {
            review.fence(&principal);
        }
        for (writer, record) in &self.writers {
            if record.principal == principal {
                self.presence.remove(writer);
            }
        }
        if let Some(role) = role {
            self.roles.insert(principal, role);
        } else {
            self.roles.remove(&principal);
        }
    }

    /// Persist an owner-authorized role change (or revocation) and fence this account's old leases.
    /// # Errors
    /// Rejects non-owner administration, invalid/bounded accounts and uncertain storage.
    pub fn grant(&mut self, actor: &str, principal: &str, role: Option<Role>) -> Result<()> {
        self.check_grant(actor, principal, role)?;
        self.log.append(Event::Grant { actor: actor.into(), principal: principal.into(), role })?;
        self.apply_grant(principal.into(), role);
        Ok(())
    }
    pub(super) fn check_principal_writer_budget(&self, principal: &str) -> Result<()> {
        // The owner already controls every account and role, so only grantees are bounded.
        if principal != self.owner
            && self.writers.values().filter(|w| w.principal == principal).count()
                >= MAX_WRITERS_PER_PRINCIPAL
        {
            return Err(Error::Contract("account writer budget"));
        }
        Ok(())
    }
    fn next_writer(&self) -> Result<String> {
        if self.writers.len() >= MAX_WRITERS {
            return Err(Error::Contract("room writer budget"));
        }
        // Server owns 1. Allocations are contiguous, never recycled after revocation or restart.
        Ok((u64::try_from(self.writers.len())
            .map_err(|_| Error::Contract("room writer budget"))?
            + 2)
        .to_string())
    }

    /// Allocate a distinct causal writer and persist principal/hashed-credential ownership before
    /// returning its secret. Do not author until the browser has saved this separate credential.
    /// # Errors
    /// Rejects missing write permission, allocation budget, entropy and persistence failures.
    pub fn register(&mut self, principal: &str) -> Result<Registration> {
        self.editor(principal)?;
        self.check_principal_writer_budget(principal)?;
        if self.suggestions.is_some() {
            self.check_suggestion_author_budget(1)?;
        }
        let writer = self.next_writer()?;
        let credential = credentials::issue()?;
        let resume_hash = credentials::hash(&credential)?;
        let token = credentials::issue()?;
        self.log.append(Event::Register {
            principal: principal.into(),
            writer: writer.clone(),
            resume_hash,
        })?;
        self.writers.insert(
            writer.clone(),
            Writer { principal: principal.into(), resume_hash, observer: false },
        );
        self.leases.insert(writer.clone(), token.clone());
        Ok(Registration { lease: Lease { writer, token }, credential })
    }

    /// Reacquire the same writer with its separate account-bound credential. Replaces every old
    /// connection fence, including a concurrent tab's fence. Does not clear or rewrite local work.
    /// # Errors
    /// Rejects wrong account/credential, revoked/reader permissions, entropy or storage recovery.
    pub fn resume(&mut self, principal: &str, writer: &str, credential: &str) -> Result<Lease> {
        self.owns(principal, writer)?;
        let record = self.writers.get(writer).ok_or(Error::Lease)?;
        if credentials::hash(credential)? != record.resume_hash {
            return Err(Error::Lease);
        }
        let token = credentials::issue()?;
        self.leases.insert(writer.into(), token.clone());
        self.presence.remove(writer);
        Ok(Lease { writer: writer.into(), token })
    }

    /// Check that this authenticated writer session still owns its connection fence before
    /// sending author-sensitive catchup as well as before accepting writes.
    /// # Errors
    /// Rejects revoked permissions, foreign ownership, replaced fences or uncertain storage.
    pub fn validate_lease(&self, principal: &str, lease: &Lease) -> Result<()> {
        self.owns(principal, &lease.writer)?;
        if self.leases.get(&lease.writer) == Some(&lease.token) {
            Ok(())
        } else {
            Err(Error::Lease)
        }
    }
    /// Release this connection only if it still owns the active fence. Old disconnect callbacks
    /// cannot clear a newer resumed connection. No credential or authored history is deleted.
    pub fn release(&mut self, lease: &Lease) {
        if self.leases.get(&lease.writer) == Some(&lease.token) {
            self.leases.remove(&lease.writer);
            self.presence.remove(&lease.writer);
        }
    }

    /// Publish the latest ephemeral selection for a currently leased authenticated writer.
    /// Rust validates the opaque frame without importing content or mutating document history.
    /// # Errors
    /// Rejects revoked/replaced authority, wrong origin/binding, malformed frames and budgets.
    pub fn publish_presence(
        &mut self,
        principal: &str,
        lease: &Lease,
        sequence: &str,
        frame: &str,
    ) -> Result<bool> {
        self.publish_presence_with_whiteboard(principal, lease, sequence, frame, None)
    }
    /// [`Self::publish_presence`] with an optional whiteboard object-selection sidecar. Rust
    /// validates its binding and origin; the ids it names are only resolved by each reader.
    /// # Errors
    /// As the frame-only form, plus a sidecar of the wrong binding, origin or budget.
    pub fn publish_presence_with_whiteboard(
        &mut self,
        principal: &str,
        lease: &Lease,
        sequence: &str,
        frame: &str,
        whiteboard: Option<&str>,
    ) -> Result<bool> {
        self.validate_lease(principal, lease)?;
        let resolved = self.replica.resolve_presence_frame(frame)?;
        let writer = match resolved {
            breditor_collab_feasibility::rich_replica::PresenceResolution::Resolved {
                writer,
                ..
            }
            | breditor_collab_feasibility::rich_replica::PresenceResolution::Pending { writer }
            | breditor_collab_feasibility::rich_replica::PresenceResolution::Cleared {
                writer,
                ..
            } => writer,
        };
        if writer != lease.writer {
            return Err(Error::Lease);
        }
        self.check_whiteboard_presence(lease, whiteboard)?;
        self.presence.publish(
            crate::PresencePeer {
                writer,
                session: crate::presence::session(&lease.token),
                label: principal.into(),
                sequence: sequence.into(),
                frame: frame.into(),
                whiteboard: whiteboard.map(Into::into),
            },
            std::time::Instant::now(),
        )
    }
    /// A sidecar must bind to this room and come from the lease's own writer.
    fn check_whiteboard_presence(&self, lease: &Lease, whiteboard: Option<&str>) -> Result<()> {
        let Some(whiteboard) = whiteboard else { return Ok(()) };
        let writer = match self.replica.resolve_whiteboard_presence_frame(whiteboard)? {
            breditor_collab_feasibility::rich_replica::WhiteboardPresenceResolution::Resolved {
                writer,
                ..
            }
            | breditor_collab_feasibility::rich_replica::WhiteboardPresenceResolution::Cleared {
                writer,
            } => writer,
        };
        if writer != lease.writer {
            return Err(Error::Lease);
        }
        Ok(())
    }
    /// Read current authenticated peers, pruning expired display bytes. No presence survives
    /// restart or enters the log. A supplied writer lease fences author-sensitive connections.
    /// # Errors
    /// Rejects missing current read permission, a replaced lease or uncertain room storage.
    pub fn presence_snapshot(
        &mut self,
        principal: &str,
        lease: Option<&Lease>,
    ) -> Result<Vec<crate::PresencePeer>> {
        self.reader(principal)?;
        if let Some(lease) = lease {
            self.validate_lease(principal, lease)?;
        }
        Ok(self.presence.snapshot(std::time::Instant::now()))
    }

    /// Read a trusted full-state catchup under current account permissions. Clients must not use
    /// this multi-author format as their authenticated outbound edit submission.
    /// # Errors
    /// Rejects missing read permission, uncertain storage or existing core frame budgets.
    pub fn catchup(&self, principal: &str) -> Result<String> {
        self.reader(principal)?;
        Ok(self.replica.update_frame()?)
    }
    /// Read the exact profile contract after authentication, without granting writer ownership.
    /// # Errors
    /// Rejects missing read permission or uncertain storage.
    pub fn descriptor(&self, principal: &str) -> Result<String> {
        self.reader(principal)?;
        Ok(self.profile.descriptor_json())
    }
    /// Read applied author progress and canonical lineage for resumable outbound group cursors.
    /// # Errors
    /// Rejects missing read permission, uncertain storage or invalid writer identity.
    pub fn writer_clock(&self, principal: &str, writer: &str) -> Result<serde_json::Value> {
        self.reader(principal)?;
        Ok(serde_json::to_value(if self.atomic_transport_v2 {
            self.replica.writer_clock_v2(writer)?
        } else {
            self.replica.writer_clock(writer)?
        })?)
    }
    fn key(receipt: &Receipt) -> (String, String, String) {
        (receipt.writer.clone(), receipt.from.clone(), receipt.through.clone())
    }
    fn remember(&mut self, sequence: u64, receipt: Receipt) -> DurableReceipt {
        let ack = DurableReceipt { sequence: sequence.to_string(), receipt, duplicate: false };
        self.receipts.insert(Self::key(&ack.receipt), ack.clone());
        ack
    }

    /// Admit exactly one authenticated active writer's atomic group, append+sync the acceptance
    /// record, then publish the already-admitted candidate and return a server-durable receipt.
    ///
    /// Missing dependencies remain client-owned pending work. An exact retry returns the ORIGINAL
    /// durable sequence, even after restart or different binary packing; it appends nothing.
    /// # Errors
    /// Rejects revoked/stale/foreign authority, malformed/forked/invalid groups, bounded history,
    /// uncertain storage or I/O failure. No acknowledgement is issued on an uncertain append.
    pub fn admit(&mut self, principal: &str, lease: &Lease, frame: &str) -> Result<Admission> {
        self.admit_checked(principal, lease, frame, |_| Ok(()))
    }

    pub(crate) fn admit_checked<E: From<Error>>(
        &mut self,
        principal: &str,
        lease: &Lease,
        frame: &str,
        check: impl FnOnce(&PreparedWriterGroup) -> std::result::Result<(), E>,
    ) -> std::result::Result<Admission, E> {
        self.admit_checked_for(principal, lease, frame, None, check)
    }

    /// [`Self::admit_checked`] for a group a service writer authors on behalf of `requester`:
    /// the requester's restricted-editing policy applies as well as the writer's own.
    pub(crate) fn admit_checked_for<E: From<Error>>(
        &mut self,
        principal: &str,
        lease: &Lease,
        frame: &str,
        requester: Option<&str>,
        check: impl FnOnce(&PreparedWriterGroup) -> std::result::Result<(), E>,
    ) -> std::result::Result<Admission, E> {
        self.validate_lease(principal, lease)?;
        match self.prepare_writer_group(&lease.writer, frame)? {
            WriterGroupPreparation::Pending { writer, missing } => {
                Ok(Admission::Pending { writer, missing })
            }
            WriterGroupPreparation::Duplicate(receipt) => {
                let receipt = Receipt::from(receipt);
                let mut ack = self
                    .receipts
                    .get(&Self::key(&receipt))
                    .ok_or(Error::Contract("duplicate has no durable receipt"))?
                    .clone();
                if ack.receipt != receipt {
                    return Err(Error::Contract("duplicate durable receipt differs").into());
                }
                ack.duplicate = true;
                Ok(Admission::Durable(ack))
            }
            WriterGroupPreparation::Prepared(prepared) => {
                check(&prepared)?;
                // Room-authority restricted editing: judged by the complete effect, before I/O.
                self.check_restricted_group(principal, &prepared)?;
                if let Some(requester) = requester {
                    self.check_restricted_group(requester, &prepared)?;
                }
                // Prove that exact recovery remains inside the native journal budget before I/O.
                self.check_prepared_document_history(&prepared)?;
                // Every reader joins through one full-state catch-up frame. Refuse a group whose
                // committed state could no longer be exported, or no client could ever join again.
                prepared.update_frame().map_err(Error::from)?;
                let receipt = Receipt::from(prepared.receipt().clone());
                let sequence = self.log.append(Event::Commit {
                    principal: principal.into(),
                    writer: lease.writer.clone(),
                    frame: frame.into(),
                    receipt: receipt.clone(),
                })?;
                if let Err(error) = self.replica.commit_writer_group(*prepared) {
                    self.log.invalidate();
                    return Err(Error::from(error).into());
                }
                Ok(Admission::Durable(self.remember(sequence, receipt)))
            }
        }
    }
    fn prepare_writer_group(&self, writer: &str, frame: &str) -> Result<WriterGroupPreparation> {
        Ok(if self.atomic_transport_v2 {
            self.replica.prepare_writer_group_v2(writer, frame)?
        } else {
            self.replica.prepare_writer_group(writer, frame)?
        })
    }
}
