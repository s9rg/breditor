//! Retire physical copies only after a checkpoint-backed local handoff has selected a successor.
use super::{Directory, SegmentSelection, format, held_file};
use crate::fork_barrier::LockedFile;
use crate::{
    Error, Result,
    log::{
        Log,
        generations::{
            archive_sealed_wal::{self, ArchiveDirectory},
            manifest::{ClosedFile, Head, Manifest},
            packed_wal::HeldWal,
        },
    },
};
use serde::Serialize;
use std::{
    fs::{self},
    io,
    path::{Path, PathBuf},
};

/// Sealed WAL representations physically removed during this call.
#[derive(Clone, Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerSealedWalPruning {
    /// Directory entries removed, including alternate names for the same inode.
    pub files: usize,
    /// Stored size of the distinct inodes associated with those entries.
    pub stored_bytes: u64,
}

struct Removal {
    wal: HeldWal,
    paths: Vec<PathBuf>,
}

impl Removal {
    fn collect(plan: &mut Vec<Self>, path: PathBuf, item: &ClosedFile) -> Result<()> {
        if !archive_sealed_wal::exists(&path)? {
            return Ok(());
        }
        let identity = held_file::FileIdentity::of_metadata(&fs::symlink_metadata(&path)?)?;
        if let Some(alias) = plan.iter_mut().find(|entry| entry.wal.identity == identity) {
            if alias.wal.generation != item.generation {
                return Err(Error::Contract("sealed WAL aliases another generation"));
            }
            alias.wal.guard(&path)?;
            alias.paths.push(path);
        } else {
            let wal = HeldWal::open(held_file::open(&path)?, item)?;
            wal.read(item.sha256, |reader| Ok(io::copy(reader, &mut io::sink())?))?;
            wal.guard(&path)?;
            plan.push(Self { wal, paths: vec![path] });
        }
        Ok(())
    }

    fn remove(self, guard: &impl Fn() -> Result<()>) -> Result<()> {
        for path in &self.paths {
            self.wal.guard(path)?;
        }
        for path in self.paths {
            guard()?;
            // The first unlink of an archived hard link changes the held inode's ctime.
            self.wal.identity.guard(&self.wal.file, &path)?;
            fs::remove_file(path)?;
        }
        Ok(())
    }
}

impl Log {
    pub(crate) fn prune_relay_predecessor_wals(
        &self,
        predecessor: &Path,
        guard_checkpoint: impl Fn() -> Result<()>,
    ) -> Result<ServerSealedWalPruning> {
        self.ready()?;
        let state = self.generations.as_ref().ok_or(Error::NeedsRecovery)?;
        let custody = state.segment.as_ref().ok_or(Error::NeedsRecovery)?;
        let SegmentSelection::Handoff { marker, .. } = &custody.selection else {
            return Err(Error::Contract("WAL pruning requires a local successor handoff"));
        };
        let source = Directory::open(predecessor)?;
        source.guard_witness(&marker.selection.source)?;
        let (head, manifest) =
            selected_manifest(&source, custody.base.identity().predecessor.manifest)?;
        let archive = ArchiveDirectory::open(&source)?;
        let guard = || {
            source.guard_witness(&marker.selection.source)?;
            state.directory.guard_witness(&marker.selection.target)?;
            source.absent(".rotation.json")?;
            head.guard()?;
            custody.check()?;
            guard_checkpoint()?;
            if let Some(archive) = &archive {
                archive.guard()?;
            }
            Ok(())
        };
        let report = prune_closed(&source, archive.as_ref(), &manifest, &guard)?;
        self.ready()?;
        Ok(report)
    }
}

pub(super) fn prune_closed(
    source: &Directory,
    archive: Option<&ArchiveDirectory>,
    manifest: &Manifest,
    guard: &impl Fn() -> Result<()>,
) -> Result<ServerSealedWalPruning> {
    guard()?;
    let mut plan = Vec::new();
    for (item, _) in manifest.closed_files() {
        let name = format::wal_name(&item.generation);
        Removal::collect(&mut plan, source.path.join(&name), item)?;
        if let Some(archive) = archive {
            Removal::collect(&mut plan, archive.path.join(&name), item)?;
        }
    }
    let result: Result<ServerSealedWalPruning> = (|| {
        let mut report = ServerSealedWalPruning::default();
        for entry in plan {
            report.files += entry.paths.len();
            report.stored_bytes += entry.wal.physical_bytes;
            entry.remove(guard)?;
        }
        Ok(report)
    })();
    // Sync even after a partial removal. A retry can recognize already absent files.
    let archive_synced = archive.map_or(Ok(()), ArchiveDirectory::sync);
    let source_synced = source.sync();
    let report = result?;
    archive_synced?;
    source_synced?;
    guard()?;
    Ok(report)
}

struct SelectedHead {
    path: PathBuf,
    file: LockedFile,
    identity: held_file::FileIdentity,
    stamp: held_file::FileStamp,
}

impl SelectedHead {
    fn guard(&self) -> Result<()> {
        self.identity.guard(&self.file, &self.path)?;
        self.stamp.guard(&self.file)
    }
}

fn selected_manifest(source: &Directory, expected: [u8; 32]) -> Result<(SelectedHead, Manifest)> {
    let path = source.path.join(".head.json");
    let file = held_file::open(&path)?;
    let head = SelectedHead {
        path,
        identity: held_file::FileIdentity::of(&file)?,
        stamp: held_file::FileStamp::of(&file)?,
        file,
    };
    let selected: Head = format::decode(&held_file::read(&head.file, format::MAX_CONTROL)?)?;
    selected.validate()?;
    if selected.manifest != expected {
        return Err(Error::Contract("WAL pruning predecessor head differs"));
    }
    let file = held_file::open(&source.path.join(format::manifest_name(&expected)))?;
    let bytes = held_file::read(&file, format::MAX_CONTROL)?;
    if format::sha(&bytes) != expected {
        return Err(Error::Contract("WAL pruning predecessor manifest digest differs"));
    }
    let manifest: Manifest = format::decode(&bytes)?;
    manifest.validate()?;
    head.guard()?;
    Ok((head, manifest))
}
