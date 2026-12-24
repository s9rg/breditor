//! Re-root a live WAL directory from a pinned checkpoint before reclaiming its old files.
use super::super::{
    archive_sealed_wal::{ArchiveDirectory, exists},
    manifest::{Manifest, Ready},
    state::Generations,
    verify_archive::SelectedFile,
};
use super::{
    Directory, DirectoryWitness, FileIdentity, FileStamp, SegmentCustody, SegmentSelection,
    ServerSealedWalPruning, format, held_file, initial_segment, prune::prune_closed, publication,
};
use crate::fork_barrier::LockedFile;
use crate::{Error, Recovery, RelaySegmentBaseFile, Result, credentials, log::Log};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    path::{Path, PathBuf},
    sync::Arc,
};

pub(in crate::log::generations) const COMPACTION: &str = ".compaction.json";

#[cfg(test)]
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum WalCompactionInterruption {
    Intent,
    Head,
    Retired,
}

pub(super) struct NamedCheckpoint {
    path: PathBuf,
    parent: File,
    witness: FileIdentity,
}

impl NamedCheckpoint {
    fn open(base: &RelaySegmentBaseFile, path: &Path) -> Result<Self> {
        let parent = path
            .parent()
            .filter(|path| !path.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."))
            .canonicalize()?;
        let path = parent.join(path.file_name().ok_or(Error::Contract("checkpoint file name"))?);
        FileIdentity::of_metadata(&fs::symlink_metadata(&path)?)?;
        let file = File::open(&path)?;
        let value = Self { parent: File::open(parent)?, path, witness: FileIdentity::of(&file)? };
        value.check(base)?;
        file.sync_all()?;
        value.parent.sync_all()?;
        value.check(base)?;
        Ok(value)
    }

    pub(super) fn check(&self, base: &RelaySegmentBaseFile) -> Result<()> {
        let path = self.path.parent().ok_or(Error::NeedsRecovery)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let current = fs::symlink_metadata(path)?;
            let held = self.parent.metadata()?;
            if !current.is_dir() || (current.dev(), current.ino()) != (held.dev(), held.ino()) {
                return Err(Error::Contract("compaction checkpoint parent changed"));
            }
        }
        #[cfg(not(unix))]
        let _ = path;
        base.check_named_compaction_checkpoint(&self.witness, &self.path)
    }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Intent {
    version: u32,
    directory: DirectoryWitness,
    base: [u8; 32],
    root: [u8; 32],
    stage: String,
    active: FileIdentity,
}

struct Transaction {
    file: LockedFile,
    identity: FileIdentity,
    stamp: FileStamp,
    intent: Intent,
}

impl Transaction {
    fn hold(
        file: LockedFile,
        directory: &Directory,
        base: &RelaySegmentBaseFile,
        root: [u8; 32],
    ) -> Result<Self> {
        let stamp = FileStamp::of(&file)?;
        let intent: Intent = format::decode(&held_file::read(&file, format::MAX_CONTROL)?)?;
        if intent.version != 1 || intent.base != base.binding() || intent.root != root {
            return Err(Error::Contract("relay compaction selection differs"));
        }
        credentials::hash(intent.stage.strip_prefix(".stage-").ok_or(Error::NeedsRecovery)?)?;
        if base.contains_section(&intent.stage) {
            return Err(Error::Contract("relay compaction stage was already selected"));
        }
        let value = Self { identity: FileIdentity::of(&file)?, file, stamp, intent };
        value.check(directory)?;
        Ok(value)
    }

    fn check(&self, directory: &Directory) -> Result<()> {
        directory.guard_witness(&self.intent.directory)?;
        directory.absent(super::SUCCESSOR)?;
        directory.absent(".rotation.json")?;
        self.identity.guard(&self.file, &directory.path.join(COMPACTION))?;
        self.stamp.guard(&self.file)
    }

    fn select_active(&self, directory: &Directory, name: &str) -> Result<LockedFile> {
        let target = directory.path.join(name);
        let stage = directory.path.join(&self.intent.stage);
        let file = if exists(&target)? {
            held_file::open(&target)?
        } else {
            let file = held_file::open(&stage)?;
            self.intent.active.guard(&file, &stage)?;
            if file.metadata()?.len() != 0 {
                return Err(Error::Contract("relay compaction staging WAL is not empty"));
            }
            self.check(directory)?;
            fs::hard_link(&stage, &target)?;
            directory.sync()?;
            file
        };
        self.intent.active.guard(&file, &target)?;
        if file.metadata()?.len() != 0 {
            return Err(Error::Contract("relay compaction WAL advanced before completion"));
        }
        Ok(file)
    }
}

fn matches(expected: SelectedFile<'_>, bytes: &[u8]) -> bool {
    match expected {
        SelectedFile::Bytes(previous) => bytes == previous,
        SelectedFile::Digest { bytes: length, sha256 } => {
            bytes.len() as u64 == length && format::sha(bytes) == sha256
        }
    }
}

fn selected<'a>(
    files: &std::collections::BTreeMap<&str, SelectedFile<'a>>,
    name: &str,
) -> Result<SelectedFile<'a>> {
    files
        .get(name)
        .copied()
        .ok_or(Error::Contract("relay compaction predecessor file is absent from its checkpoint"))
}

fn publish_control(
    directory: &Directory,
    name: &str,
    previous: SelectedFile<'_>,
    next: &[u8],
) -> Result<LockedFile> {
    let file = held_file::open(&directory.path.join(name))?;
    let bytes = held_file::read(&file, format::MAX_CONTROL)?;
    if bytes == next {
        return Ok(file);
    }
    if !matches(previous, &bytes) {
        return Err(Error::Contract("relay compaction control differs from both selections"));
    }
    publication::replace_control(directory, name, &file, &bytes, next)
}

struct ObsoleteFile {
    path: PathBuf,
    file: LockedFile,
    stamp: FileStamp,
    identity: FileIdentity,
    bytes: u64,
}

impl ObsoleteFile {
    fn hold(path: PathBuf, expected: SelectedFile<'_>) -> Result<Option<Self>> {
        if !exists(&path)? {
            return Ok(None);
        }
        let file = held_file::open(&path)?;
        let stamp = FileStamp::of(&file)?;
        let identity = FileIdentity::of(&file)?;
        let bytes = file.metadata()?.len();
        if !expected.compare(&file, false)? {
            return Err(Error::Contract("obsolete relay compaction file differs"));
        }
        stamp.guard(&file)?;
        identity.guard(&file, &path)?;
        Ok(Some(Self { path, file, stamp, identity, bytes }))
    }

    fn remove(self, guard: &impl Fn() -> Result<()>) -> Result<()> {
        guard()?;
        self.stamp.guard(&self.file)?;
        self.identity.guard(&self.file, &self.path)?;
        fs::remove_file(self.path)?;
        Ok(())
    }
}

fn finish_compaction(
    directory: &Directory,
    base: &RelaySegmentBaseFile,
    checkpoint: &NamedCheckpoint,
    transaction: &Transaction,
    generation: &str,
    manifest: &[u8],
    #[cfg(test)] stop: Option<WalCompactionInterruption>,
) -> Result<ServerSealedWalPruning> {
    transaction.check(directory)?;
    checkpoint.check(base)?;
    let old = base.selections();
    let root = transaction.intent.root;
    let new_active = format::wal_name(generation);
    let active = transaction.select_active(directory, &new_active)?;
    let manifest_name = format::manifest_name(&root);
    let manifest_file = directory.immutable(&manifest_name, manifest)?;
    let head_bytes = Generations::head_bytes(root)?;
    let ready_bytes = format::encode(&Ready::new(root))?;
    let head =
        publish_control(directory, ".head.json", selected(&old, ".head.json")?, &head_bytes)?;
    #[cfg(test)]
    if stop == Some(WalCompactionInterruption::Head) {
        return Err(Error::NeedsRecovery);
    }
    let ready =
        publish_control(directory, ".ready.json", selected(&old, ".ready.json")?, &ready_bytes)?;
    directory.sync()?;

    let archive = ArchiveDirectory::open(directory)?;
    let head_stamp = FileStamp::of(&head)?;
    let ready_stamp = FileStamp::of(&ready)?;
    let manifest_stamp = FileStamp::of(&manifest_file)?;
    let guard = || {
        transaction.check(directory)?;
        checkpoint.check(base)?;
        base.check()?;
        transaction.intent.active.guard(&active, &directory.path.join(&new_active))?;
        if active.metadata()?.len() != 0 {
            return Err(Error::Contract("relay compaction WAL advanced before completion"));
        }
        for (file, name, stamp, bytes) in [
            (&head, ".head.json", head_stamp, head_bytes.as_slice()),
            (&ready, ".ready.json", ready_stamp, ready_bytes.as_slice()),
            (&manifest_file, &manifest_name, manifest_stamp, manifest),
        ] {
            FileIdentity::of(file)?.guard(file, &directory.path.join(name))?;
            if held_file::read(file, format::MAX_CONTROL)? != bytes {
                return Err(Error::Contract("published relay compaction control changed"));
            }
            stamp.guard(file)?;
        }
        if let Some(archive) = &archive {
            archive.guard()?;
        }
        Ok(())
    };

    let report = reclaim_predecessor(directory, archive.as_ref(), base, &old, &guard)?;
    let stage = directory.path.join(&transaction.intent.stage);
    if exists(&stage)? {
        guard()?;
        transaction.intent.active.guard(&active, &stage)?;
        fs::remove_file(stage)?;
    }
    directory.sync()?;
    #[cfg(test)]
    if stop == Some(WalCompactionInterruption::Retired) {
        return Err(Error::NeedsRecovery);
    }
    guard()?;
    fs::remove_file(directory.path.join(COMPACTION))?;
    directory.sync()?;
    Ok(report)
}

fn reclaim_predecessor(
    directory: &Directory,
    archive: Option<&ArchiveDirectory>,
    base: &RelaySegmentBaseFile,
    old: &std::collections::BTreeMap<&str, SelectedFile<'_>>,
    guard: &impl Fn() -> Result<()>,
) -> Result<ServerSealedWalPruning> {
    let old_head = format::manifest_name(&base.identity().predecessor.manifest);
    let old_head_path = directory.path.join(&old_head);
    let mut report = ServerSealedWalPruning::default();
    if exists(&old_head_path)? {
        let file = held_file::open(&old_head_path)?;
        let bytes = held_file::read(&file, format::MAX_CONTROL)?;
        if !matches(selected(old, &old_head)?, &bytes) {
            return Err(Error::Contract("obsolete relay compaction manifest differs"));
        }
        let previous: Manifest = format::decode(&bytes)?;
        previous.validate()?;
        let last_wal = format::wal_name(&previous.active.generation);
        let predecessor_active =
            ObsoleteFile::hold(directory.path.join(&last_wal), selected(old, &last_wal)?)?;
        report = prune_closed(directory, archive, &previous, guard)?;
        if let Some(wal) = predecessor_active {
            if wal.bytes != 0 {
                report.files += 1;
                report.stored_bytes += wal.bytes;
            }
            wal.remove(guard)?;
        }
        directory.sync()?;
    }
    for &name in old.keys().filter(|name| name.starts_with("g-")) {
        directory.absent(name)?;
        if let Some(archive) = archive
            && exists(&archive.path.join(name))?
        {
            return Err(Error::Contract("obsolete relay compaction archive entry remains"));
        }
    }
    for (&name, &expected) in old.iter().filter(|(name, _)| name.starts_with("m-")) {
        if let Some(file) = ObsoleteFile::hold(directory.path.join(name), expected)? {
            file.remove(guard)?;
        }
    }
    Ok(report)
}

fn open_selected(
    directory: Directory,
    base: Arc<RelaySegmentBaseFile>,
    checkpoint: NamedCheckpoint,
    manifest: [u8; 32],
) -> Result<(Log, Recovery)> {
    let selection = SegmentSelection::Restored {
        directory: directory.witness()?,
        manifest,
        checkpoint: Some(checkpoint),
    };
    Log::open_segment_directory(directory, SegmentCustody { selection, base })
}

impl Log {
    pub(crate) fn compact_relay_wals(
        &mut self,
        base: Arc<RelaySegmentBaseFile>,
        path: &Path,
        generation: &str,
        #[cfg(test)] stop: Option<WalCompactionInterruption>,
    ) -> Result<ServerSealedWalPruning> {
        self.ready()?;
        let state = self.generations.as_ref().ok_or(Error::NeedsRecovery)?;
        let directory = &state.directory;
        directory.absent(".rotation.json")?;
        if state.opening_length.is_some()
            || state.ready_name != ".ready.json"
            || (state.closed.is_empty() && self.bytes == 0)
            || state.verify_inventory()? + 2 > format::MAX_GENERATIONS
        {
            return Err(Error::Contract(
                "relay compaction requires a published WAL cut and staging space",
            ));
        }
        let checkpoint = NamedCheckpoint::open(&base, path)?;
        let (root, manifest) = initial_segment(&base, generation)?;
        directory.absent(&format::wal_name(generation))?;
        let stage_name = format!(".stage-{}", credentials::issue()?);
        let active = FileIdentity::of(&*directory.create_file(&stage_name, &[])?)?;
        let intent = Intent {
            version: 1,
            directory: directory.witness()?,
            base: base.binding(),
            root,
            stage: stage_name,
            active,
        };
        checkpoint.check(&base)?;
        let bytes = format::encode(&intent)?;
        self.poisoned = true;
        let file = publication::insert(directory, COMPACTION, &bytes)?;
        let transaction = Transaction::hold(file, directory, &base, root)?;
        #[cfg(test)]
        if stop == Some(WalCompactionInterruption::Intent) {
            return Err(Error::NeedsRecovery);
        }
        // Retain the directory lease while dropping only the obsolete file locks.
        self.file = transaction.file.share()?;
        let Generations { directory, .. } = self.generations.take().ok_or(Error::NeedsRecovery)?;
        let report = finish_compaction(
            &directory,
            &base,
            &checkpoint,
            &transaction,
            generation,
            &manifest,
            #[cfg(test)]
            stop,
        )?;
        let (mut log, recovery) = open_selected(directory, base, checkpoint, root)?;
        if recovery.truncated_bytes != 0 || log.next != self.next || log.previous != self.previous {
            return Err(Error::Contract("relay compaction changed the absolute WAL cut"));
        }
        log.finish_recovery(recovery)?;
        *self = log;
        Ok(report)
    }

    pub(crate) fn open_compacted_relay_wals(
        path: &Path,
        expected_owner: Option<&DirectoryWitness>,
        base: Arc<RelaySegmentBaseFile>,
        checkpoint: &Path,
        generation: &str,
        verify_checkpoint: impl FnOnce(&RelaySegmentBaseFile) -> Result<()>,
    ) -> Result<(Self, Recovery)> {
        let directory = Directory::open(path)?;
        if let Some(owner) = expected_owner {
            directory.guard_witness(owner)?;
        }
        let checkpoint = NamedCheckpoint::open(&base, checkpoint)?;
        let (root, manifest) = initial_segment(&base, generation)?;
        let marker = directory.path.join(COMPACTION);
        if exists(&marker)? {
            let transaction =
                Transaction::hold(held_file::open(&marker)?, &directory, &base, root)?;
            verify_checkpoint(&base)?;
            finish_compaction(
                &directory,
                &base,
                &checkpoint,
                &transaction,
                generation,
                &manifest,
                #[cfg(test)]
                None,
            )?;
        }
        open_selected(directory, base, checkpoint, root)
    }

    /// Restore detached room state for validation using a read-only file handle. This has
    /// no generation owner and cannot publish or repair a physical log.
    pub(crate) fn checkpoint_validation_log(
        path: &Path,
        base: &RelaySegmentBaseFile,
    ) -> Result<Self> {
        FileIdentity::of_metadata(&fs::symlink_metadata(path)?)?;
        let source = &base.identity().checkpoint.source;
        Ok(Self {
            file: File::open(path)?.into(),
            family: crate::log::frame::Family::Continuation,
            next: source.records,
            previous: source.terminal_log_digest,
            bytes: 0,
            poisoned: false,
            generations: None,
            usage: crate::log::LogUsageHandle::default(),
            #[cfg(test)]
            read_only_after_append: None,
        })
    }
}
