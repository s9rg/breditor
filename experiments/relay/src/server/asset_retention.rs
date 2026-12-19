//! Host-only unreferenced-raster retention for a native room and its raster store.
//!
//! The retained set is the room's complete conservative server inventory: native causal history
//! (deleted, losing, undone and Redo bindings), server effects, and every complete retained packet
//! (versions, proposals, revisions and abandoned preparations). A Pending inventory or an opaque
//! reference without a current canonical mapping refuses before any file is touched.
//! The inventory read and every removal run under one room-then-assets
//! transaction, so no upload, edit or capture can interleave with a sweep.
use super::{
    Authentication, Host, RasterWorkerMonitor, ServerRecoveryAssetProvider, assets,
    continued_assets::HttpRasterStore, create_host, raster_worker, routes,
};
use crate::{
    Error, Result, Room, ServerAssetReferenceOutcome,
    assets::{
        AssetRetentionPolicy, AssetRetentionRefusal, AssetRetentionReport, AssetStore, asset_key,
    },
};
use axum::Router;
use std::{collections::BTreeSet, path::PathBuf, sync::Arc, time::SystemTime};
#[cfg(test)]
mod tests;

/// Sweep `store` against everything `room` can still recover, including physical generations
/// and retained predecessors. Host-only: no account capability.
/// With `policy.delete` false this is a dry run that reports candidates and changes nothing.
/// Opaque native asset IDs need `provider` to map them to canonical keys; any unmapped one
/// refuses the whole sweep. [`super::ContentAddressedServerAssets`] maps none.
/// A caller deleting from a directly held store must account for uploads before this open.
/// The live retention routers refresh modification times for duplicate uploads they serve.
/// # Errors
/// Rejects mismatched bindings, uncertain logs, invalid policies, provider
/// failures and storage errors. An error after the first removal fences the store until reopen.
pub fn sweep_unreferenced_room_assets(
    room: &mut Room,
    store: &mut AssetStore,
    provider: &dyn ServerRecoveryAssetProvider,
    policy: &AssetRetentionPolicy,
    now: SystemTime,
) -> Result<AssetRetentionReport> {
    check_retention_binding(room, store.binding())?;
    sweep_room(room, store, provider, policy, now, &|_| false, &mut |_| Ok(()))
}

pub(super) fn check_retention_binding(room: &Room, binding: &str) -> Result<()> {
    if room.asset_binding() == binding {
        Ok(())
    } else {
        Err(Error::Contract("asset store room binding"))
    }
}

pub(super) fn sweep_room(
    room: &mut Room,
    store: &mut AssetStore,
    provider: &dyn ServerRecoveryAssetProvider,
    policy: &AssetRetentionPolicy,
    now: SystemTime,
    archived: &dyn Fn(&str) -> bool,
    before_removal: &mut dyn FnMut(&str) -> Result<()>,
) -> Result<AssetRetentionReport> {
    policy.validate()?;
    let owner = room.owner_principal().to_owned();
    let ServerAssetReferenceOutcome::Ready { references } =
        room.retained_asset_reference_outcome(&owner)?
    else {
        return Ok(AssetRetentionReport::refused(
            policy,
            now,
            store,
            AssetRetentionRefusal::ReferencesPending,
        ));
    };
    let guard =
        || provider.check().map_err(|_| Error::Contract("asset retention provider guard refused"));
    guard()?;
    let mut retained = BTreeSet::new();
    for reference in &references {
        // Match the recovery readers: a canonical content ID is never remapped.
        let target = if asset_key(&reference.asset).is_ok() {
            Some(reference.asset.clone())
        } else {
            provider
                .resolve(reference)
                .map_err(|_| Error::Contract("asset retention provider resolution refused"))?
        };
        let Some(target) = target else {
            return Ok(AssetRetentionReport::refused(
                policy,
                now,
                store,
                AssetRetentionRefusal::UnresolvedReference,
            ));
        };
        if !archived(asset_key(&target)?) {
            retained.insert(target);
        }
    }
    guard()?;
    store.sweep_unreferenced_with(&retained, policy, now, before_removal)
}

/// Private host capability for retention sweeps on a live room. Not a network route.
#[derive(Clone)]
pub struct AssetRetentionHandle {
    pub(super) host: Host,
}

/// Build the ordinary authenticated raster router with a private retention handle. Duplicate
/// uploads refresh the asset's admission time so the grace period covers re-uploaded bytes.
/// `isolated_raster` selects the supervised raster worker executable, as in
/// [`super::router_with_observed_isolated_assets`]. No network endpoint is added.
/// # Errors
/// Rejects a store bound to another room and a worker path that is not absolute.
pub fn router_with_asset_retention(
    room: Room,
    authentication: Authentication,
    store: AssetStore,
    isolated_raster: Option<PathBuf>,
) -> Result<(Router, AssetRetentionHandle, Option<RasterWorkerMonitor>)> {
    retention_router(room, authentication, store, isolated_raster, None)
}

/// [`router_with_asset_retention`] whose room rehearses untrusted native decodes in the confined
/// mirror that `edits` opened it with; see [`super::IsolatedEdits`].
/// # Errors
/// As [`router_with_asset_retention`], and a room that `edits` did not open.
pub fn router_with_asset_retention_and_isolated_edits(
    room: Room,
    authentication: Authentication,
    store: AssetStore,
    isolated_raster: Option<PathBuf>,
    edits: &super::IsolatedEdits,
) -> Result<(Router, AssetRetentionHandle, Option<RasterWorkerMonitor>)> {
    retention_router(room, authentication, store, isolated_raster, Some(edits))
}

fn retention_router(
    room: Room,
    authentication: Authentication,
    mut store: AssetStore,
    isolated_raster: Option<PathBuf>,
    edits: Option<&super::IsolatedEdits>,
) -> Result<(Router, AssetRetentionHandle, Option<RasterWorkerMonitor>)> {
    check_retention_binding(&room, store.binding())?;
    store.record_admissions();
    let mut host = create_host(room, authentication, Some(store));
    if let Some(edits) = edits {
        edits.attach(&mut host)?;
    }
    let monitor = match isolated_raster {
        Some(executable) => {
            let worker = Arc::new(raster_worker::Worker::new(executable)?);
            let monitor = worker.monitor();
            host.asset_operations = Arc::new(assets::Operations::new(Some(worker), None));
            Some(monitor.with_transfer_slots(
                host.asset_operations.transfer_slots(),
                assets::TRANSFER_SLOTS,
            ))
        }
        None => None,
    };
    Ok((routes(host.clone()), AssetRetentionHandle { host }, monitor))
}

impl AssetRetentionHandle {
    /// Run one sweep inside the room's serialized transaction, after the room lock and before
    /// the raster lock, like backup capture. Uploads and edits wait until it finishes.
    /// Dropping the future does not cancel an already running blocking sweep.
    /// # Errors
    /// As [`sweep_unreferenced_room_assets`]. Refuses hosts that lack admission recording.
    /// For a continued store the report measures the active generation. A reference backed
    /// by an immutable older generation counts as available.
    pub async fn sweep(
        &self,
        provider: Arc<dyn ServerRecoveryAssetProvider>,
        policy: AssetRetentionPolicy,
        now: SystemTime,
    ) -> Result<AssetRetentionReport> {
        self.sweep_with_permit(provider, policy, now, None).await
    }

    pub(super) async fn sweep_with_permit(
        &self,
        provider: Arc<dyn ServerRecoveryAssetProvider>,
        policy: AssetRetentionPolicy,
        now: SystemTime,
        permit: Option<tokio::sync::OwnedSemaphorePermit>,
    ) -> Result<AssetRetentionReport> {
        let store = HttpRasterStore::of(&self.host)
            .ok_or(Error::Contract("asset retention store absent"))?;
        let report = self
            .host
            .transaction(move |room| {
                let _permit = permit;
                store.sweep(room, provider.as_ref(), &policy, now)
            })
            .await?;
        if !report.deleted.is_empty() {
            self.host.assets_changed.send_modify(|n| *n = n.wrapping_add(1));
        }
        Ok(report)
    }
}

pub(super) fn sweep_recorded(
    room: &mut Room,
    store: &mut AssetStore,
    provider: &dyn ServerRecoveryAssetProvider,
    policy: &AssetRetentionPolicy,
    now: SystemTime,
    archived: &dyn Fn(&str) -> bool,
) -> Result<AssetRetentionReport> {
    if !store.records_admissions() {
        return Err(Error::Contract("asset retention admission recording disabled"));
    }
    sweep_room(room, store, provider, policy, now, archived, &mut |_| Ok(()))
}
