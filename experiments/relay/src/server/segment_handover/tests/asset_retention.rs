//! A recovered host can sweep later orphan uploads while preserving its approved restart cut.
use super::{POLICY, Source, TestResult, auth, portable_activation::seed_asset_provider};
use crate::{
    Error, RecoveryRegistrationCredentials, RelaySegmentClientRaster,
    assets::{AssetReceipt, AssetRetentionPolicy, PreparedAsset, asset_id, prepare_asset},
    server::{RelaySegmentHandoverInputCoverage, ServerBackupHandle},
};
use std::{
    fs::{self, File, OpenOptions},
    io::Cursor,
    path::Path,
    time::{Duration, SystemTime},
};

fn raster(width: u32) -> TestResult<(PreparedAsset, Vec<u8>)> {
    let mut png = Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(width, 1).write_to(&mut png, image::ImageFormat::Png)?;
    let bytes = png.into_inner();
    Ok((prepare_asset(&asset_id(&bytes), "image/png", bytes.clone())?, bytes))
}

async fn upload(handle: &ServerBackupHandle, width: u32) -> TestResult<AssetReceipt> {
    let (raster, _) = raster(width)?;
    let assets = handle.host.assets.clone().ok_or("asset store")?;
    Ok(handle
        .host
        .transaction(move |room| {
            let mut store = assets.lock().map_err(|_| Error::NeedsRecovery)?;
            room.put_asset("owner", &mut store, raster)
        })
        .await?)
}

const GRACE: Duration = Duration::from_hours(24);

fn age(path: &Path, asset: &str) -> TestResult {
    let record = path.join("rasters").join(format!("{}.asset", &asset[7..]));
    OpenOptions::new().write(true).open(record)?.set_modified(SystemTime::now() - 2 * GRACE)?;
    Ok(())
}

#[tokio::test]
async fn linked_sweeps_preserve_original_and_selected_client_rasters_across_resume() -> TestResult {
    let source = Source::open()?;
    let provider = seed_asset_provider(&source).await?;
    let policy =
        AssetRetentionPolicy { delete: true, grace: GRACE, ..AssetRetentionPolicy::default() };
    assert!(matches!(
        source
            .handle
            .asset_retention()
            .sweep(provider.clone(), policy.clone(), SystemTime::now())
            .await,
        Err(Error::Contract("asset retention admission recording disabled"))
    ));
    let original = upload(&source.handle, 2).await?.info.asset;
    let backup = source.capture("before-retention")?;
    let (client, bytes) = raster(3)?;
    let client_key = client.info().asset.clone();
    let input = source.parent.join("client-raster");
    fs::write(&input, bytes)?;
    let client = RelaySegmentClientRaster::open(File::open(input)?, client.info().clone())?;
    let destination = source.parent.join("retention-target");
    let mut target = backup.restore_with_client_rasters(&destination, "new", POLICY, &[client])?;
    let authentication = auth(&source.token)?;
    let RelaySegmentHandoverInputCoverage::Verified(inputs) = target.verify_handover_inputs(
        &authentication,
        "owner",
        &source.token,
        &RecoveryRegistrationCredentials::default(),
        &provider,
    )?
    else {
        return Err("retention target inputs remained pending".into());
    };
    let approval = super::RelaySegmentHandoverApproval::select_verified(
        &target,
        &inputs,
        source.lease.selection(),
    )?;
    let (router, handle, epoch) = source.handle.commit_verified_relay_segment_handover(
        "owner",
        &source.token,
        target.with_asset_retention(),
        authentication,
        &approval,
        &inputs,
    )?;
    let retention = handle.asset_retention();
    let old = upload(&handle, 4).await?.info.asset;
    let refreshed = upload(&handle, 5).await?.info.asset;
    for asset in [&original, &client_key, &old, &refreshed] {
        age(&destination, asset)?;
    }
    assert!(upload(&handle, 5).await?.duplicate);
    let report = retention.sweep(provider.clone(), policy.clone(), SystemTime::now()).await?;
    assert_eq!((report.referenced, report.pinned, report.within_grace), (1, 2, 1));
    assert_eq!(report.deleted.as_slice(), std::slice::from_ref(&old));
    drop((router, handle, retention));

    let target = backup.reopen(&destination, POLICY)?;
    let assets = target.components().1;
    for asset in [&original, &client_key, &refreshed] {
        assert!(assets.get(asset)?.is_some());
    }
    assert!(assets.get(&old)?.is_none());
    let (_, resumed, next) = target.with_asset_retention().resume_handover(
        auth(&source.token)?,
        "owner",
        &source.token,
        &source.authority,
        &approval,
        &epoch,
    )?;
    assert_ne!(next, epoch);
    age(&destination, &refreshed)?;
    let report = resumed.asset_retention().sweep(provider, policy, SystemTime::now()).await?;
    assert_eq!(report.pinned, 2);
    assert_eq!(report.deleted, [refreshed]);
    Ok(())
}
