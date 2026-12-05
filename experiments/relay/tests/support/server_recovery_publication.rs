//! Exercise the public joined finish/resume boundary with a fixture-owned asset write denial.
use super::support::Result;
use breditor_collab_relay::{
    Error, ServerRoomBackup, ServerRoomRecovery, ServerRoomRecoveryProgress,
    assets::{AssetBackupIdentity, AssetRecoveryPolicy, AssetRestore, AssetStoreBackup},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    ffi::OsString,
    fs::{self, File, Permissions},
    io::ErrorKind,
    path::Path,
};

pub(super) struct PublishedLog {
    file: File,
    bytes: Vec<u8>,
    reservation: Vec<u8>,
    assets: u64,
}

impl PublishedLog {
    pub(super) fn interrupt(
        attempt: ServerRoomRecovery,
        archive: &ServerRoomBackup,
        selected: &AssetBackupIdentity,
        rasters: &AssetStoreBackup,
        source_log: &Path,
    ) -> Result<Self> {
        assert_eq!(&rasters.info().identity, selected);
        let root = attempt.root().to_path_buf();
        let assets = root.join("assets");
        let reservation = fs::read(root.join(".recovery.json"))?;
        drop(AssetRestore::begin(&assets, rasters, selected, AssetRecoveryPolicy::HostReacquired)?);

        // The reservation, existing lock and prefixes remain readable; only creating a raster
        // staging file is denied. The joined room log is published in the writable parent.
        let guard = DirectoryWriteGuard::remove_write(&assets)?;
        let progress = attempt.progress(archive)?;
        assert!(!progress.log_published && !progress.completion_record);
        Self::assert_assets_pending(progress, selected.assets)?;
        let outcome = attempt.finish(archive);
        guard.restore()?;
        match outcome {
            Err(Error::Io(error)) if error.kind() == ErrorKind::PermissionDenied => {}
            Err(error) => return Err(error.into()),
            Ok(_) => {
                return Err(
                    "the rehearsal requires an account subject to directory write permissions"
                        .into(),
                );
            }
        }

        let destination_log = root.join("room.log");
        let file = File::open(&destination_log)?;
        let bytes = fs::read(&destination_log)?;
        assert_eq!(bytes, fs::read(source_log)?);
        assert!(!root.join(".ready.json").try_exists()?);
        let mut names = fs::read_dir(&assets)?
            .map(|entry| entry.map(|value| value.file_name()))
            .collect::<std::io::Result<Vec<_>>>()?;
        names.sort();
        assert_eq!(names, [OsString::from(".lock"), OsString::from(".restore.json")]);
        Ok(Self { file, bytes, reservation, assets: selected.assets })
    }

    fn assert_assets_pending(progress: ServerRoomRecoveryProgress, expected: u64) -> Result {
        let assets = progress.assets.ok_or("pending raster component")?;
        assert_eq!(u64::try_from(assets.total_assets)?, expected);
        assert!(assets.total_assets > 0);
        assert_eq!((assets.complete_assets, assets.complete_bytes, assets.ready), (0, 0, false));
        Ok(())
    }

    pub(super) fn check_inactive(
        &self,
        root: &Path,
        progress: ServerRoomRecoveryProgress,
    ) -> Result {
        assert!(progress.log_published && !progress.completion_record);
        Self::assert_assets_pending(progress, self.assets)?;
        self.check_retained_log(root)
    }

    pub(super) fn check_retained_log(&self, root: &Path) -> Result {
        let log = root.join("room.log");
        let before = self.file.metadata()?;
        assert_eq!(before.len(), u64::try_from(self.bytes.len())?);
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let after = fs::metadata(&log)?;
            // Keep the original descriptor through completion, so unlink/recreate cannot reuse it.
            assert_eq!((after.dev(), after.ino()), (before.dev(), before.ino()));
        }
        assert_eq!(fs::read(log)?, self.bytes);
        assert_eq!(fs::read(root.join(".recovery.json"))?, self.reservation);
        Ok(())
    }

    pub(super) fn evidence(&self) -> Value {
        json!({
            "stage": "room-log-published",
            "assetWriteDenied": true,
            "completeAssets": 0,
            "completionRecord": false,
            "publishedLogBytes": self.bytes.len(),
            "publishedLogSha256": <[u8; 32]>::from(Sha256::digest(&self.bytes)),
        })
    }
}

struct DirectoryWriteGuard {
    directory: File,
    permissions: Permissions,
    restored: bool,
}

impl DirectoryWriteGuard {
    fn remove_write(path: &Path) -> Result<Self> {
        let directory = File::open(path)?;
        let permissions = directory.metadata()?.permissions();
        let mut restricted = permissions.clone();
        restricted.set_readonly(true);
        directory.set_permissions(restricted)?;
        Ok(Self { directory, permissions, restored: false })
    }

    fn restore(mut self) -> Result {
        self.directory.set_permissions(self.permissions.clone())?;
        self.restored = true;
        Ok(())
    }
}

impl Drop for DirectoryWriteGuard {
    fn drop(&mut self) {
        if !self.restored {
            let _ = self.directory.set_permissions(self.permissions.clone());
        }
    }
}
