//! Reframe a held, admitted archive after explicitly selecting obsolete records.
use super::{AssetBackupIdentity, format};
use crate::{Error, Result, archive_digest::ArchiveDigest, archive_input::ArchiveSlice};
use std::{collections::BTreeSet, io::Write};

pub(crate) fn write_raster_archive_without(
    source: ArchiveSlice<'_>,
    obsolete: &BTreeSet<String>,
    output: &mut impl Write,
) -> Result<AssetBackupIdentity> {
    source.check()?;
    let (mut header, body): (format::Header, _) =
        source.header(format::MAGIC, format::MAX_HEADER)?;
    let mut remaining = obsolete.clone();
    let mut ranges = vec![header.manifest.clone()];
    let mut offset = header.manifest.bytes;
    header.bytes = 0;
    header.records.retain_mut(|entry| {
        if remaining.remove(&entry.info.asset) {
            return false;
        }
        ranges.push(entry.record.clone());
        entry.record.offset = offset;
        offset += entry.record.bytes;
        header.bytes += entry.info.bytes;
        true
    });
    if !remaining.is_empty() {
        return Err(Error::Contract("raster retirement names an absent original"));
    }

    let encoded = serde_json::to_vec(&header)?;
    let mut digest = ArchiveDigest::new(format::MAX_SERVER_ASSET_BACKUP_BYTES);
    let mut write = |bytes: &[u8]| -> Result<()> {
        digest.write_all(bytes)?;
        output.write_all(bytes)?;
        Ok(())
    };
    write(&format::prefix(&encoded)?)?;
    write(&encoded)?;
    for section in ranges {
        let bytes = body.section(section.offset, section.bytes)?.read(section.bytes)?;
        if format::sha(&bytes) != section.sha256 {
            return Err(Error::Contract("retained raster record differs"));
        }
        write(&bytes)?;
    }
    output.flush()?;
    source.check()?;
    Ok(AssetBackupIdentity {
        binding: header.binding,
        archive_sha256: digest.finish().0,
        assets: header.records.len() as u64,
        bytes: header.bytes,
    })
}
