//! Optional physical archive round trip for the disposable joined restore proof.
use super::{publication::InterruptedRestore, support::Result};
use breditor_collab_relay::{ServerRoomBackup, ServerRoomBackupIdentity};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
};

pub(super) struct ArchiveFiles {
    archive: PathBuf,
    selection: PathBuf,
}

impl ArchiveFiles {
    #[cfg(unix)]
    pub(super) fn new(data: &Path, backup: &Path) -> Self {
        Self { archive: backup.join("room-backup.bin"), selection: data.join("selected-cut.json") }
    }

    pub(super) fn persist(&self, archive: &[u8], captured: &ServerRoomBackupIdentity) -> Result {
        write_new(&self.selection, &serde_json::to_vec(captured)?)?;
        write_new(&self.archive, archive)
    }

    pub(super) fn reopen(
        &self,
        captured: &ServerRoomBackupIdentity,
    ) -> Result<(ServerRoomBackup, ServerRoomBackupIdentity)> {
        let selected: ServerRoomBackupIdentity =
            serde_json::from_slice(&fs::read(&self.selection)?)?;
        assert_eq!(&selected, captured);
        let archive = ServerRoomBackup::from_bytes(&fs::read(&self.archive)?)?;
        assert_eq!(archive.info().identity, selected);
        Ok((archive, selected))
    }

    pub(super) fn print_receipt(
        &self,
        restored: &Path,
        selected: &ServerRoomBackupIdentity,
        interrupted: &InterruptedRestore,
    ) -> Result {
        let pin = fs::read(&self.selection)?;
        assert_eq!(serde_json::from_slice::<ServerRoomBackupIdentity>(&pin)?, *selected);
        let file = fs::read(&self.archive)?;
        let archive_sha256: [u8; 32] = Sha256::digest(&file).into();
        assert_eq!(archive_sha256, selected.archive_sha256);
        let ready = fs::read(restored.join(".ready.json"))?;
        let completion: Value = serde_json::from_slice(&ready)?;
        assert_eq!(completion["identity"], serde_json::to_value(selected)?);
        #[cfg(unix)]
        let devices = self.checked_devices(restored)?;
        #[cfg(not(unix))]
        let devices = Value::Null;
        let receipt = json!({
            "format": "breditor/joined-restore-filesystem-rehearsal",
            "formatVersion": 3,
            "archiveBytes": file.len(),
            "archiveSha256": archive_sha256,
            "selectedCutSha256": <[u8; 32]>::from(Sha256::digest(&pin)),
            "completionSha256": <[u8; 32]>::from(Sha256::digest(&ready)),
            "devices": devices,
            "interruption": interrupted.evidence(),
        });
        println!("{receipt}");
        Ok(())
    }

    #[cfg(unix)]
    fn checked_devices(&self, restored: &Path) -> Result<Value> {
        use std::os::unix::fs::MetadataExt;
        let data_device = fs::metadata(restored)?.dev();
        let backup_device = fs::metadata(&self.archive)?.dev();
        assert_eq!(fs::metadata(&self.selection)?.dev(), data_device);
        Ok(json!({"data": data_device, "backup": backup_device}))
    }
}

pub(super) fn write_new(path: &Path, bytes: &[u8]) -> Result {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut handle = options.open(path)?;
    handle.write_all(bytes)?;
    handle.sync_all()?;
    File::open(path.parent().ok_or("fixture file parent")?)?.sync_all()?;
    Ok(())
}

#[cfg(unix)]
pub(super) fn disposable_roots() -> Result<(super::support::Directory, super::support::Directory)> {
    use super::support::Directory;
    use std::os::unix::fs::{DirBuilderExt, MetadataExt};

    fn parent(name: &str) -> Result<PathBuf> {
        let supplied = std::env::var_os(name).ok_or_else(|| format!("Set {name} explicitly"))?;
        let path = PathBuf::from(supplied);
        if !path.is_absolute() || !path.is_dir() {
            return Err(format!(
                "{name} must be an absolute path to an existing scratch directory"
            )
            .into());
        }
        Ok(path.canonicalize()?)
    }

    fn child(parent: &Path) -> Result<Directory> {
        let mut nonce = [0; 16];
        getrandom::fill(&mut nonce).map_err(|_| "fixture directory randomness")?;
        let name = format!("breditor-restore-rehearsal-{:032x}", u128::from_be_bytes(nonce));
        let path = parent.join(name);
        fs::DirBuilder::new().mode(0o700).create(&path)?;
        let directory = Directory(path);
        File::open(parent)?.sync_all()?;
        Ok(directory)
    }

    let data = parent("BREDITOR_REHEARSAL_DATA_PARENT")?;
    let backup = parent("BREDITOR_REHEARSAL_BACKUP_PARENT")?;
    let data_identity = fs::metadata(&data)?;
    let backup_identity = fs::metadata(&backup)?;
    if (data_identity.dev(), data_identity.ino()) == (backup_identity.dev(), backup_identity.ino())
    {
        return Err("The scratch data and backup parents must be different directories".into());
    }
    Ok((child(&data)?, child(&backup)?))
}
