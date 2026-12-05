//! Exercise public joined resumption after a raster publishes and the next append is denied.
use super::{rehearsal::write_new, support::Result};
use breditor_collab_relay::{
    Error, ServerRoomBackup, ServerRoomRecovery, ServerRoomRecoveryProgress,
    assets::{AssetBackupIdentity, AssetRecoveryPolicy, AssetRestore, AssetStoreBackup},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, Permissions},
    io::ErrorKind,
    path::Path,
};

pub(super) struct InterruptedRestore {
    log: RetainedFile,
    reservation: Vec<u8>,
    total_assets: u64,
    published_asset: RasterRecord,
    published_asset_payload_bytes: u64,
    staged_asset: RasterRecord,
    stage_name: String,
    prefix_bytes: usize,
}

impl InterruptedRestore {
    pub(super) fn interrupt(
        attempt: ServerRoomRecovery,
        archive: &ServerRoomBackup,
        selected: &AssetBackupIdentity,
        rasters: &AssetStoreBackup,
        source: &Path,
    ) -> Result<Self> {
        let inventory = rasters.info();
        assert_eq!(&inventory.identity, selected);
        let [first, second, _] = inventory.assets.as_slice() else {
            return Err("expected the three fixture rasters in restore order".into());
        };
        let first_digest = raster_digest(&first.asset)?;
        let second_digest = raster_digest(&second.asset)?;
        let first_name = format!("{first_digest}.asset");
        let second_name = format!("{second_digest}.asset");
        let source_assets = source.join("source-assets");
        let root = attempt.root().to_path_buf();
        let assets = root.join("assets");
        let reservation = fs::read(root.join(".recovery.json"))?;
        drop(AssetRestore::begin(&assets, rasters, selected, AssetRecoveryPolicy::HostReacquired)?);

        // Seed and sync an exact prefix from the fixture's second source record. The first
        // record starts absent and ordinary finish publishes it before reaching this append.
        let marker: Value = serde_json::from_slice(&fs::read(assets.join(".restore.json"))?)?;
        let attempt_id =
            marker["id"].as_str().filter(|id| is_digest(id)).ok_or("raster restore id")?;
        let stage_name = format!(".restore-{attempt_id}-{second_digest}");
        let stage_path = assets.join(&stage_name);
        let source_record = fs::read(source_assets.join(&second_name))?;
        let prefix_bytes = source_record.len() / 2;
        assert!(prefix_bytes > 0);
        write_new(&stage_path, &source_record[..prefix_bytes])?;
        let staged = RetainedFile::open(&stage_path, source_record)?;
        assert!(!assets.join(&first_name).try_exists()?);

        // Deny only writes to the second staging file. The coordinator can still read all
        // reservations and publish the room log and the first raster on the data filesystem.
        let guard = FileWriteGuard::remove_write(&staged.file)?;
        let progress = attempt.progress(archive)?;
        assert!(!progress.log_published && !progress.completion_record);
        Self::check_asset_progress(progress, selected.assets, 0, 0)?;
        let outcome = attempt.finish(archive);
        guard.restore()?;
        match outcome {
            Err(Error::Io(error)) if error.kind() == ErrorKind::PermissionDenied => {}
            Err(error) => return Err(error.into()),
            Ok(_) => {
                return Err(
                    "the rehearsal requires an account subject to staging-file write permissions"
                        .into(),
                );
            }
        }

        let log = RetainedFile::open(&root.join("room.log"), fs::read(source.join("source.log"))?)?;
        let published = RetainedFile::open(
            &assets.join(&first_name),
            fs::read(source_assets.join(&first_name))?,
        )?;
        Ok(Self {
            log,
            reservation,
            total_assets: selected.assets,
            published_asset: RasterRecord { name: first_name, record: published },
            published_asset_payload_bytes: first.bytes,
            staged_asset: RasterRecord { name: second_name, record: staged },
            stage_name,
            prefix_bytes,
        })
    }

    fn check_asset_progress(
        progress: ServerRoomRecoveryProgress,
        total: u64,
        complete: usize,
        bytes: u64,
    ) -> Result {
        let assets = progress.assets.ok_or("pending raster component")?;
        assert_eq!(u64::try_from(assets.total_assets)?, total);
        assert_eq!(
            (assets.complete_assets, assets.complete_bytes, assets.ready),
            (complete, bytes, false)
        );
        Ok(())
    }

    pub(super) fn check_inactive(
        &self,
        root: &Path,
        progress: ServerRoomRecoveryProgress,
    ) -> Result {
        assert!(progress.log_published && !progress.completion_record);
        Self::check_asset_progress(
            progress,
            self.total_assets,
            1,
            self.published_asset_payload_bytes,
        )?;
        let assets = root.join("assets");
        assert!(!root.join(".ready.json").try_exists()?);
        assert!(!assets.join("store.json").try_exists()?);
        assert!(!assets.join(&self.staged_asset.name).try_exists()?);
        self.staged_asset.record.check(&assets.join(&self.stage_name), self.prefix_bytes)?;
        self.check_published(root)
    }

    pub(super) fn check_completed(&self, root: &Path) -> Result {
        let assets = root.join("assets");
        assert!(!assets.join(&self.stage_name).try_exists()?);
        assert!(assets.join("store.json").is_file());
        self.staged_asset.record.check_complete(&assets.join(&self.staged_asset.name))?;
        self.check_published(root)
    }

    fn check_published(&self, root: &Path) -> Result {
        self.log.check_complete(&root.join("room.log"))?;
        self.published_asset
            .record
            .check_complete(&root.join("assets").join(&self.published_asset.name))?;
        assert_eq!(fs::read(root.join(".recovery.json"))?, self.reservation);
        Ok(())
    }

    pub(super) fn evidence(&self) -> Value {
        json!({
            "stage": "raster-record-append",
            "assetWriteDenied": true,
            "completeAssets": 1,
            "completionRecord": false,
            "publishedLogBytes": self.log.bytes.len(),
            "publishedLogSha256": digest(&self.log.bytes),
            "publishedRasterRecordBytes": self.published_asset.record.bytes.len(),
            "publishedRasterRecordSha256": digest(&self.published_asset.record.bytes),
            "seededRasterPrefixBytes": self.prefix_bytes,
            "seededRasterPrefixSha256": digest(&self.staged_asset.record.bytes[..self.prefix_bytes]),
            "completedStagedRasterBytes": self.staged_asset.record.bytes.len(),
            "completedStagedRasterSha256": digest(&self.staged_asset.record.bytes),
        })
    }
}

fn digest(bytes: &[u8]) -> [u8; 32] {
    Sha256::digest(bytes).into()
}

fn is_digest(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn raster_digest(asset: &str) -> Result<&str> {
    asset
        .strip_prefix("sha256:")
        .filter(|digest| is_digest(digest))
        .ok_or("fixture raster digest".into())
}

struct RasterRecord {
    name: String,
    record: RetainedFile,
}

struct RetainedFile {
    file: File,
    bytes: Vec<u8>,
}

impl RetainedFile {
    fn open(path: &Path, bytes: Vec<u8>) -> Result<Self> {
        Ok(Self { file: File::open(path)?, bytes })
    }

    fn check(&self, path: &Path, length: usize) -> Result {
        let before = self.file.metadata()?;
        assert_eq!(before.len(), u64::try_from(length)?);
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let after = fs::metadata(path)?;
            // Keep the original descriptor through completion, so unlink/recreate cannot reuse it.
            assert_eq!((after.dev(), after.ino()), (before.dev(), before.ino()));
        }
        assert_eq!(fs::read(path)?.as_slice(), &self.bytes[..length]);
        Ok(())
    }

    fn check_complete(&self, path: &Path) -> Result {
        self.check(path, self.bytes.len())
    }
}

struct FileWriteGuard<'a> {
    file: &'a File,
    permissions: Permissions,
    restored: bool,
}

impl<'a> FileWriteGuard<'a> {
    fn remove_write(file: &'a File) -> Result<Self> {
        let permissions = file.metadata()?.permissions();
        let mut restricted = permissions.clone();
        restricted.set_readonly(true);
        file.set_permissions(restricted)?;
        Ok(Self { file, permissions, restored: false })
    }

    fn restore(mut self) -> Result {
        self.file.set_permissions(self.permissions.clone())?;
        self.restored = true;
        Ok(())
    }
}

impl Drop for FileWriteGuard<'_> {
    fn drop(&mut self) {
        if !self.restored {
            let _ = self.file.set_permissions(self.permissions.clone());
        }
    }
}
