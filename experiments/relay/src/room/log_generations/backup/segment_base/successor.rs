//! Stage an empty WAL and durably fence its exact source before allowing writes.
use super::RelaySegmentBaseFile;
use crate::{
    Error, Recovery, Result, Room, ServerSealedWalPruning,
    log::{Log, generations::GenerationFileWitness},
};
use std::{cell::Cell, fs::File, path::Path, sync::Arc};

impl Room {
    /// Move the native append owner to a new, absent directory with a fresh physical WAL budget.
    /// Authenticate the principal before calling. Keep the old directory and archive files
    /// immutable and durably synced before calling. Existing client registrations remain valid and must resume to get fresh leases.
    ///
    /// An error after publication leaves the predecessor fenced. Use
    /// `open_relay_segment_successor` with the same paths and base to recover it.
    ///
    /// # Errors
    /// Refuses non-owner calls, stale or changed archives, reused generation IDs, occupied
    /// destinations and I/O failures. A partial destination is never adopted automatically.
    pub fn continue_into_relay_segment(
        &mut self,
        principal: &str,
        path: &Path,
        base: Arc<RelaySegmentBaseFile>,
        active_generation: &str,
    ) -> Result<Self> {
        self.recovery_inventory_owner(principal)?;
        self.log.check_segment_parent(&base)?;
        let selected = &base.identity.predecessor;
        let head = self.log.generation_descriptor()?;
        let records = head
            .next_sequence
            .parse()
            .map_err(|_| Error::Contract("relay segment absolute cut"))?;
        if selected.manifest != head.manifest
            || selected.source != self.native_identity_at(records, head.terminal_digest)
            || !self.log.verify_generation_archive(&base.selections(), selected.manifest, false)?
        {
            return Err(Error::Contract("relay segment base differs from live room"));
        }
        // Confirm the checkpoint's exact native state before the irreversible fence. The same
        // serialization is already used by both the source capture and cold recovery.
        let encoding = base.checkpoint_encoding()?;
        let mut digest = crate::archive_digest::ArchiveDigest::new(encoding.byte_limit());
        let mut observed = crate::room::materialized_checkpoint::Checkpoint::capture(
            self,
            selected.source.clone(),
            selected.manifest,
        )?;
        if encoding.has_asset_history() {
            self.with_relay_segment_base_stream(principal, &Cell::new(false), |mut stream| {
                if encoding.has_physical_closure() {
                    stream.measure()?;
                }
                stream.complete_checkpoint(&mut observed, encoding)
            })??;
        }
        serde_json::to_writer(&mut digest, &observed)?;
        if digest.finish().0 != base.identity.checkpoint.sha256 {
            return Err(Error::Contract("relay segment checkpoint differs from live room"));
        }
        let (target, manifest) = self.log.prepare_segment(path, &base, active_generation)?;
        let custody = self.log.commit_segment(&target, manifest, base)?;
        let (log, recovery) = Log::open_segment_directory(target, custody)?;
        Self::replay_relay_segment(log, recovery, observed, false).map(|(room, _)| room)
    }

    /// Remove sealed WALs from the immediate predecessor of this local writable successor.
    /// The selected handoff, predecessor control files and last active WAL remain in place.
    /// Supply the durable, named checkpoint from which this successor was opened. Persist
    /// its original selection and keep an independent recovery copy before calling.
    ///
    /// A retry can finish after an interrupted removal. Authenticate the owner before calling.
    ///
    /// # Errors
    /// Refuses a competing owner, a different predecessor, a changed or non-standalone
    /// checkpoint, changed WAL content and uncertain durable storage.
    pub fn prune_relay_predecessor_wals(
        &mut self,
        principal: &str,
        predecessor: &Path,
        checkpoint: &Path,
    ) -> Result<ServerSealedWalPruning> {
        self.recovery_inventory_owner(principal)?;
        let base = self.log.segment_base().ok_or(Error::NeedsRecovery)?;
        if base.archive.is_some()
            || base.retirement.is_some()
            || !base.checkpoint_encoding()?.has_physical_closure()
        {
            return Err(Error::Contract("WAL pruning requires a standalone compacted checkpoint"));
        }
        let parent = checkpoint
            .parent()
            .filter(|path| !path.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."))
            .canonicalize()?;
        let path =
            parent.join(checkpoint.file_name().ok_or(Error::Contract("checkpoint file name"))?);
        let file = File::open(&path)?;
        let witness = GenerationFileWitness::of(&file)?;
        let input = &base.stored_checkpoint()?.input.input;
        let guard = || input.check_named(&witness, &path);
        guard()?;
        file.sync_all()?;
        File::open(parent)?.sync_all()?;
        self.log.prune_relay_predecessor_wals(predecessor, guard)
    }

    /// Open the successor selected by the original directory's sync'd handoff marker.
    /// Validate its checkpoint and replay the complete local suffix before handling an ordinary
    /// interrupted rotation or incomplete final frame. Ephemeral connections start empty.
    ///
    /// # Errors
    /// Missing or divergent handoff, occupied or wrong directory, competing owners and corrupt
    /// storage refuse. This is local filesystem ownership; authenticate service activation
    /// separately. An externally restored copy requires a separate deployment fence.
    pub fn open_relay_segment_successor(
        predecessor: &Path,
        path: &Path,
        base: Arc<RelaySegmentBaseFile>,
    ) -> Result<(Self, Recovery)> {
        Self::open_relay_segment_chain(&[predecessor, path], base)
    }

    /// Cold-open a complete local chain. Supply every selected directory from the original
    /// through the writable successor, in handoff order. Each source marker remains guarded.
    ///
    /// # Errors
    /// Refuses missing, reordered or copied ownership markers, noncurrent endpoints and
    /// corrupt archives or replay. No tail is repaired before the entire chain is verified.
    pub fn open_relay_segment_chain(
        paths: &[&Path],
        base: Arc<RelaySegmentBaseFile>,
    ) -> Result<(Self, Recovery)> {
        let state = base.checkpoint_state()?;
        let (log, recovery) = Log::open_selected_segment(paths, base)?;
        Self::replay_relay_segment(log, recovery, state, true)
    }

    pub(in crate::room::log_generations) fn replay_relay_segment(
        log: Log,
        recovery: Recovery,
        state: crate::room::materialized_checkpoint::Checkpoint,
        repair: bool,
    ) -> Result<(Self, Recovery)> {
        let room = Self::replay_relay_segment_prefix(log, state, |_| Ok(()))?;
        room.finish_replay(recovery, repair)
    }

    pub(in crate::room::log_generations) fn replay_relay_segment_prefix(
        log: Log,
        state: crate::room::materialized_checkpoint::Checkpoint,
        mut observe: impl FnMut(&crate::log::Record) -> Result<()>,
    ) -> Result<Self> {
        let replay = log.open_generation_replay()?;
        let selected =
            log.segment_base().ok_or(Error::NeedsRecovery)?.identity().checkpoint.clone();
        let mut room = state.restore(log, &selected)?;
        replay.visit_suffix(selected.source.records, |record| {
            observe(&record)?;
            room.replay(record)
        })?;
        room.log.check_generation_replay()?;
        room.abandon_suggestion_revision_preparation();
        Ok(room)
    }
}
