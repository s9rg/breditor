//! Visit one checked record at a time from the locked generation directory.
use super::{manifest::Manifest, packed_wal::HeldWal};
use crate::fork_barrier::LockedFile;
use crate::{
    Error, Result,
    log::{Log, Record, frame, scan},
};
use std::{
    io::{BufReader, Seek, SeekFrom},
    sync::Arc,
};

/// Replay shares the selected sealed WAL handles instead of opening another
/// descriptor per WAL. The log keeps the exclusive directory lease alive
/// through this private, synchronous traversal.
pub(crate) struct OpenGenerationReplay {
    manifest: Manifest,
    closed: Vec<Arc<HeldWal>>,
    active: LockedFile,
    active_length: u64,
    accepted_bytes: u64,
    next: u64,
    previous: [u8; 32],
}

impl Log {
    pub(crate) fn open_generation_replay(&self) -> Result<OpenGenerationReplay> {
        self.ready()?;
        let state =
            self.generations.as_ref().ok_or(Error::Contract("generation replay owner absent"))?;
        let active_length =
            state.opening_length.ok_or(Error::Contract("generation replay requires a cold log"))?;
        let manifest = &state.current().value;
        if state.closed.len() != manifest.closed_count() {
            return Err(Error::Contract("generation replay owner count differs"));
        }
        // Custody was fully guarded just above; check_generation_replay guards it fully again.
        state.replaying.store(true, std::sync::atomic::Ordering::Release);
        Ok(OpenGenerationReplay {
            manifest: manifest.clone(),
            closed: state.closed.clone(),
            active: self.file.share()?,
            active_length,
            accepted_bytes: self.bytes,
            next: self.next,
            previous: self.previous,
        })
    }

    pub(crate) fn check_generation_replay(&self) -> Result<()> {
        if let Some(state) = &self.generations {
            state.replaying.store(false, std::sync::atomic::Ordering::Release);
        }
        self.ready()?;
        self.generations
            .as_ref()
            .ok_or(Error::Contract("generation replay owner absent"))?
            .verify_inventory()?;
        self.ready()
    }

    pub(crate) fn materialized_checkpoint_cut(&self) -> Result<([u8; 32], u64, [u8; 32])> {
        self.ready()?;
        let state = self
            .generations
            .as_ref()
            .ok_or(Error::Contract("relay checkpoint requires generation storage"))?;
        state.directory.absent(".rotation.json")?;
        if state.opening_length.is_some() || state.ready_name != ".ready.json" || self.bytes != 0 {
            return Err(Error::Contract("relay checkpoint requires an empty active WAL"));
        }
        state.verify_inventory()?;
        state.verify_retained()?;
        self.ready()?;
        Ok((state.current().hash, self.next, self.previous))
    }

    pub(crate) fn check_materialized_checkpoint_cut(
        &self,
        manifest: [u8; 32],
        records: u64,
        previous: [u8; 32],
    ) -> Result<()> {
        self.ready()?;
        let state = self
            .generations
            .as_ref()
            .ok_or(Error::Contract("relay checkpoint requires generation storage"))?;
        state.directory.absent(".rotation.json")?;
        let found = state.history.iter().any(|entry| {
            entry.hash == manifest
                && entry.value.active.first == records
                && entry.value.active.previous == previous
        });
        if !found || records == 0 || records > self.next {
            return Err(Error::Contract("relay checkpoint is outside the selected WAL lineage"));
        }
        Ok(())
    }
}

impl OpenGenerationReplay {
    /// All state built by the visitor stays private until this returns successfully.
    pub(crate) fn visit(self, visit: impl FnMut(Record) -> Result<()>) -> Result<()> {
        self.visit_suffix(0, visit)
    }

    pub(crate) fn visit_suffix(
        self,
        from: u64,
        visit: impl FnMut(Record) -> Result<()>,
    ) -> Result<()> {
        self.visit_inner(from, false, visit)
    }

    /// The caller already compared every byte of the separately admitted prefix.
    pub(crate) fn visit_after_verified_prefix(
        self,
        from: u64,
        visit: impl FnMut(Record) -> Result<()>,
    ) -> Result<()> {
        self.visit_inner(from, true, visit)
    }

    fn visit_inner(
        self,
        from: u64,
        split_wal: bool,
        mut visit: impl FnMut(Record) -> Result<()>,
    ) -> Result<()> {
        if from > self.next {
            return Err(Error::Contract("relay checkpoint is ahead of the active log"));
        }
        let mut visit = |record: Record| {
            if record.sequence >= from {
                visit(record)?;
            }
            Ok(())
        };
        for (wal, (item, family)) in self.closed.iter().zip(self.manifest.closed_files()) {
            if item.next()? <= from {
                wal.read(item.sha256, |reader| {
                    std::io::copy(reader, &mut std::io::sink())?;
                    Ok(())
                })?;
                continue;
            }
            if !split_wal && item.first < from {
                return Err(Error::Contract("relay checkpoint crosses a sealed WAL"));
            }
            wal.visit_records(item, family, &mut visit)?;
        }

        if !split_wal && self.manifest.active.first < from {
            return Err(Error::Contract("relay checkpoint crosses the active WAL"));
        }

        let mut active = BufReader::new(self.active);
        active.seek(SeekFrom::Start(0))?;
        let cut = scan::visit_records_from(
            &mut active,
            self.active_length,
            frame::Family::Continuation,
            self.manifest.active.first,
            self.manifest.active.previous,
            visit,
        )?;
        if cut.bytes != self.accepted_bytes
            || cut.previous != self.previous
            || self.manifest.active.first.checked_add(cut.records) != Some(self.next)
        {
            return Err(Error::Contract("active generation changed before replay"));
        }
        active.into_inner().seek(SeekFrom::Start(self.accepted_bytes))?;
        Ok(())
    }
}
