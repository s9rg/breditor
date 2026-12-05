//! Derive a new recovery selection from an exact cut and its complete native dependencies.
use super::{RelaySegmentRoomBackupFiles, RelaySegmentRoomBackupIdentity};
use crate::{
    Error, Result, Room, ServerAssetReferenceOutcome,
    assets::{MAX_ASSETS, asset_key, write_raster_archive_without},
    server::ServerRecoveryAssetProvider,
};
use std::{
    collections::BTreeSet,
    fs::File,
    io::{self, Write},
};

impl RelaySegmentRoomBackupFiles {
    pub(crate) fn open_retired_rasters(
        &self,
        rasters: File,
        selected: &RelaySegmentRoomBackupIdentity,
    ) -> Result<Self> {
        self.check()?;
        if selected.assets.assets >= self.identity.assets.assets
            || selected.assets.bytes >= self.identity.assets.bytes
        {
            return Err(Error::Contract("raster retirement did not reduce the archive"));
        }
        Self::open(self.native.clone(), rasters, selected)
    }

    pub(crate) fn copy_raster_archive(&self, output: &mut impl Write) -> Result<()> {
        self.check()?;
        let source = self.rasters.all();
        if io::copy(&mut source.reader(), output)? != source.len() {
            return Err(Error::Contract("raster retirement archive copy was truncated"));
        }
        output.flush()?;
        self.check()
    }

    /// Write a new raster archive omitting an explicit set of unreferenced originals at this cut.
    ///
    /// Authenticate the native owner. Supply the held room at the selected source cut or an
    /// unchanged restore of that cut. Keep all selected client uploads and external holders in
    /// `protected`. Retain the returned identity independently and approve it before restoring
    /// from the new archive. The original archive and any approved restore remain available.
    ///
    /// # Errors
    /// Refuses different cuts, changed source custody, unresolved native references, missing
    /// referenced raster bytes, protected omissions, invalid selections and destination failures.
    /// Discard any partial output.
    pub fn write_raster_retirement(
        &self,
        room: &mut Room,
        principal: &str,
        provider: &dyn ServerRecoveryAssetProvider,
        obsolete: &BTreeSet<String>,
        protected: &BTreeSet<String>,
        output: &mut impl Write,
    ) -> Result<RelaySegmentRoomBackupIdentity> {
        room.recovery_inventory_owner(principal)?;
        if obsolete.len() > MAX_ASSETS || protected.len() > MAX_ASSETS {
            return Err(Error::Contract("raster retirement selection budget"));
        }
        for asset in obsolete.iter().chain(protected) {
            asset_key(asset)?;
        }
        if !obsolete.is_disjoint(protected) {
            return Err(Error::Contract("raster retirement selected a protected asset"));
        }

        self.check()?;
        self.check_retirement_cut(room)?;
        let ServerAssetReferenceOutcome::Ready { references } =
            room.retained_asset_reference_outcome(principal)?
        else {
            return Err(Error::Contract("raster retirement references are pending"));
        };
        provider.check()?;
        for reference in &references {
            let mapped;
            let asset = if asset_key(&reference.asset).is_ok() {
                reference.asset.as_str()
            } else {
                mapped = provider
                    .resolve(reference)?
                    .ok_or(Error::Contract("raster retirement reference is unresolved"))?;
                &mapped
            };
            let digest = asset_key(asset)?;
            if obsolete.contains(asset) {
                return Err(Error::Contract("raster retirement selected a native reference"));
            }
            if !self.entries.contains_key(&format!("{digest}.asset")) {
                return Err(Error::Contract("raster retirement requires the referenced bytes"));
            }
        }
        provider.check()?;
        let assets = write_raster_archive_without(self.rasters.all(), obsolete, output)?;
        self.check()?;
        self.check_retirement_cut(room)?;
        provider.check()?;
        Ok(RelaySegmentRoomBackupIdentity { assets, ..self.identity.clone() })
    }

    fn check_retirement_cut(&self, room: &Room) -> Result<()> {
        let expected = &self.identity.native.predecessor;
        let head = room.log.generation_descriptor()?;
        let records = head
            .next_sequence
            .parse()
            .map_err(|_| Error::Contract("raster retirement absolute cut"))?;
        if room.native_identity_at(records, head.terminal_digest) != expected.source
            || (head.manifest != expected.manifest
                && room
                    .log
                    .segment_base()
                    .is_none_or(|base| base.binding() != self.identity.history_sha256))
        {
            return Err(Error::Contract("raster retirement native cut differs"));
        }
        Ok(())
    }
}
