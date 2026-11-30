//! Dispatch both storage families through the same authenticated HTTP handlers.
use super::super::{
    Host, ServerRecoveryAssetProvider,
    asset_retention::{check_retention_binding, sweep_recorded},
};
use crate::{
    ContinuedAssetStore, Error, Result, Room,
    assets::{
        AssetReceipt, AssetRetentionPolicy, AssetRetentionReport, AssetStore, MAX_ASSETS,
        PreparedAsset, StoredAsset, asset_key,
    },
};
use breditor_collab_feasibility::rich_replica::PreparedWriterGroup;
use std::{
    collections::BTreeSet,
    sync::{Arc, Mutex},
    time::SystemTime,
};
pub(crate) enum HttpRasterStore {
    Original(Arc<Mutex<AssetStore>>),
    Continued(Arc<Mutex<ContinuedAssetStore>>),
}

impl HttpRasterStore {
    pub(crate) fn of(host: &Host) -> Option<Self> {
        if let Some(assets) = &host.continued_assets {
            Some(Self::Continued(assets.clone()))
        } else {
            host.assets.clone().map(Self::Original)
        }
    }

    pub(in crate::server) fn records_admissions(&self) -> Result<bool> {
        Ok(match self {
            Self::Original(store) => {
                store.lock().map_err(|_| Error::NeedsRecovery)?.records_admissions()
            }
            Self::Continued(store) => {
                store.lock().map_err(|_| Error::NeedsRecovery)?.records_admissions()
            }
        })
    }

    pub(in crate::server) fn missing_publication_assets(
        &self,
        prepared: &PreparedWriterGroup,
    ) -> Result<Vec<String>> {
        let find_missing =
            |get: &mut dyn FnMut(&str) -> Result<Option<StoredAsset>>| -> Result<Vec<String>> {
                let assets = prepared
                    .introduced_asset_references()?
                    .into_iter()
                    .filter_map(|reference| {
                        let asset = reference.asset().as_str();
                        asset_key(asset).is_ok().then(|| asset.to_owned())
                    })
                    .collect::<BTreeSet<_>>();
                let mut missing = Vec::new();
                for asset in assets {
                    if get(&asset)?.is_none() {
                        if missing.len() >= MAX_ASSETS {
                            return Err(Error::Contract("publication asset count"));
                        }
                        missing.push(asset);
                    }
                }
                Ok(missing)
            };
        match self {
            Self::Original(store) => {
                let store = store.lock().map_err(|_| Error::NeedsRecovery)?;
                if store.records_admissions() {
                    find_missing(&mut |asset| store.get(asset))
                } else {
                    Ok(Vec::new())
                }
            }
            Self::Continued(store) => {
                let store = store.lock().map_err(|_| Error::NeedsRecovery)?;
                if store.records_admissions() {
                    find_missing(&mut |asset| store.get(asset))
                } else {
                    Ok(Vec::new())
                }
            }
        }
    }

    pub(crate) fn read(
        self,
        room: &Room,
        principal: &str,
        asset: &str,
    ) -> Result<Option<StoredAsset>> {
        match self {
            Self::Original(store) => {
                let store = store.lock().map_err(|_| Error::NeedsRecovery)?;
                room.read_asset(principal, &store, asset)
            }
            Self::Continued(store) => {
                let store = store.lock().map_err(|_| Error::NeedsRecovery)?;
                room.read_continued_asset(principal, &store, asset)
            }
        }
    }

    pub(crate) fn put(
        self,
        room: &Room,
        principal: &str,
        asset: PreparedAsset,
    ) -> Result<AssetReceipt> {
        match self {
            Self::Original(store) => {
                let mut store = store.lock().map_err(|_| Error::NeedsRecovery)?;
                room.put_asset(principal, &mut store, asset)
            }
            Self::Continued(store) => {
                let mut store = store.lock().map_err(|_| Error::NeedsRecovery)?;
                room.put_continued_asset(principal, &mut store, asset)
            }
        }
    }

    pub(in crate::server) fn sweep(
        self,
        room: &mut Room,
        provider: &dyn ServerRecoveryAssetProvider,
        policy: &AssetRetentionPolicy,
        now: SystemTime,
    ) -> Result<AssetRetentionReport> {
        match self {
            Self::Original(store) => {
                let mut store = store.lock().map_err(|_| Error::NeedsRecovery)?;
                check_retention_binding(room, store.binding())?;
                sweep_recorded(room, &mut store, provider, policy, now, &|_| false)
            }
            Self::Continued(store) => {
                let mut store = store.lock().map_err(|_| Error::NeedsRecovery)?;
                check_retention_binding(room, store.binding())?;
                store.with_active_retention(|active, archived| {
                    sweep_recorded(room, active, provider, policy, now, archived)
                })
            }
        }
    }
}
