use super::{
    POLICY, Source, TestResult, auth, client_uploads::pending_raster_archive,
    portable_activation::seed_asset_provider,
};
use crate::{
    Error, RecoveryDocumentCredential, RecoveryRegistrationCredentials,
    RelaySegmentClientUploadArchive, RelaySegmentClientUploadPin, RelaySegmentRoomBackupIdentity,
    Role,
    assets::{asset_id, prepare_asset},
    server::{
        RelaySegmentHandoverApproval, RelaySegmentHandoverInputCoverage, RelaySegmentPortableSeal,
        RelaySegmentRetainedBackup, RoomDeploymentAuthority, SealedRelayRasterRetirement,
        SealedRelaySegmentActivation, ServerBackupHandle, ServerRecoveryAssetProvider,
        VerifiedRelaySegmentHandoverInputs,
    },
};
use std::{
    collections::BTreeSet,
    fs::{self, File},
    io::{Cursor, Read},
    path::Path,
    sync::Arc,
};

fn raster(width: u32) -> TestResult<Vec<u8>> {
    let mut png = Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(width, 1).write_to(&mut png, image::ImageFormat::Png)?;
    Ok(png.into_inner())
}

struct Client {
    asset: String,
    queue: Vec<u8>,
    pin: RelaySegmentClientUploadPin,
    credentials: RecoveryRegistrationCredentials,
}

impl Client {
    fn verify(
        &self,
        target: &mut crate::RecoveredRelaySegmentRoom,
        token: &str,
        provider: &Arc<dyn ServerRecoveryAssetProvider>,
    ) -> TestResult<VerifiedRelaySegmentHandoverInputs> {
        let coverage = target.verify_handover_inputs(
            &auth(token)?,
            "owner",
            token,
            &self.credentials,
            provider,
        )?;
        let RelaySegmentHandoverInputCoverage::Verified(inputs) = coverage else {
            return Err("raster retirement target has incomplete inputs".into());
        };
        assert_eq!(inputs.report().client_rasters.as_slice(), std::slice::from_ref(&self.asset));
        Ok(inputs)
    }
}

async fn enroll(
    source: &Source,
    provider: &Arc<dyn ServerRecoveryAssetProvider>,
) -> TestResult<(ServerBackupHandle, Client)> {
    let registration = source.handle.host.transaction(|room| room.register("owner")).await?;
    let writer = registration.lease.writer;
    let png = raster(3)?;
    let queue = pending_raster_archive(&png, 3)?;
    let pin = RelaySegmentClientUploadPin {
        writer: writer.clone(),
        bytes: queue.len() as u64,
        sha256: asset_id(&queue)[7..].to_owned(),
    };
    let path = source.parent.join("writer.uploads");
    fs::write(&path, &queue)?;
    let uploads = RelaySegmentClientUploadArchive::open(File::open(path)?, pin.clone())?;
    let client = Client {
        asset: asset_id(&png),
        queue,
        pin,
        credentials: RecoveryRegistrationCredentials {
            documents: vec![RecoveryDocumentCredential {
                principal: "owner".into(),
                writer,
                credential: registration.credential,
            }],
            ..RecoveryRegistrationCredentials::default()
        },
    };
    let backup = source.capture("initial-backup")?;
    let mut target = backup.restore_with_client_upload_archives(
        &source.parent.join("serving-with-client"),
        "retained-client",
        POLICY,
        &[uploads],
    )?;
    let inputs = client.verify(&mut target, &source.token, provider)?;
    let approval =
        RelaySegmentHandoverApproval::select_verified(&target, &inputs, source.lease.selection())?;
    let (_, handle, _) = source.handle.commit_verified_relay_segment_handover(
        "owner",
        &source.token,
        target,
        auth(&source.token)?,
        &approval,
        &inputs,
    )?;
    Ok((handle, client))
}

fn write_selection(
    original: &RelaySegmentRetainedBackup,
    provider: &dyn ServerRecoveryAssetProvider,
    obsolete: &BTreeSet<String>,
    path: &Path,
) -> TestResult<RelaySegmentRoomBackupIdentity> {
    let mut witness =
        original.restore(&path.with_extension("witness"), "raster-witness", POLICY)?;
    let mut output = File::create_new(path)?;
    let selected = original.backup().write_raster_retirement(
        witness.components_mut().0,
        "owner",
        provider,
        obsolete,
        &BTreeSet::new(),
        &mut output,
    )?;
    output.sync_all()?;
    Ok(selected)
}

#[tokio::test]
#[expect(
    clippy::too_many_lines,
    reason = "Check the source seal, rejected cut and cold serving lineage in order"
)]
async fn retired_portable_rasters_preserve_authenticated_client_inputs_through_cold_restart()
-> TestResult {
    let source = Source::open_coordinated()?;
    let provider = seed_asset_provider(&source).await?;
    let bytes = raster(2)?;
    let obsolete = asset_id(&bytes);
    let pending = prepare_asset(&obsolete, "image/png", bytes)?;
    let store = source.handle.host.assets.clone().ok_or("source assets")?;
    source
        .handle
        .host
        .transaction(move |room| {
            let mut store = store.lock().map_err(|_| Error::NeedsRecovery)?;
            room.put_asset("owner", &mut store, pending)?;
            Ok(())
        })
        .await?;
    let (serving, client) = enroll(&source, &provider).await?;
    let portable = source.parent.join("sealed-portable");
    let seal = RelaySegmentPortableSeal::select(serving.capture_packed_portable_relay_segment(
        "owner",
        &source.token,
        &portable,
    )?)?;
    let sealed = serving.seal_portable_relay_segment("owner", &source.token, &portable, &seal)?;
    assert!(matches!(
        serving.host.transaction(|room| room.catchup("owner")).await,
        Err(Error::Lease)
    ));
    drop(serving);
    let original = RelaySegmentRetainedBackup::open_portable(&portable, seal.backup())?;

    let client_omission = BTreeSet::from([client.asset.clone()]);
    let forbidden_path = source.parent.join("client-omission.rasters");
    let forbidden =
        write_selection(&original, provider.as_ref(), &client_omission, &forbidden_path)?;
    let forbidden_bundle = source.parent.join("forbidden-portable");
    let forbidden = RelaySegmentRetainedBackup::copy_portable_with_retired_rasters(
        &portable,
        &forbidden_bundle,
        seal.backup(),
        File::open(forbidden_path)?,
        &forbidden,
    )?;
    let forbidden = RelaySegmentRetainedBackup::open_portable(&forbidden_bundle, &forbidden)?;
    let mut target =
        forbidden.restore(&source.parent.join("forbidden-target"), "forbidden", POLICY)?;
    let inputs = client.verify(&mut target, &source.token, &provider)?;
    let approval = RelaySegmentHandoverApproval::select_verified(&target, &inputs, sealed.clone())?;
    assert!(matches!(
        target.activate_sealed_portable_relay_with_raster_retirement(
            auth(&source.token)?,
            "owner",
            &source.token,
            &SealedRelaySegmentActivation {
                authority: &source.authority,
                seal: &seal,
                approval: &approval,
                inputs: &inputs
            },
            &SealedRelayRasterRetirement {
                original: original.backup(),
                obsolete: &client_omission,
                protected: &BTreeSet::new()
            },
        ),
        Err(Error::Contract("sealed raster retirement selected an empty or protected omission"))
    ));
    assert_eq!(source.authority.current_selection()?, sealed);

    let omissions = BTreeSet::from([obsolete.clone()]);
    let archive = source.parent.join("reduced.rasters");
    let reduced = write_selection(&original, provider.as_ref(), &omissions, &archive)?;
    assert!(reduced.assets.bytes < original.backup().identity().assets.bytes);
    let reduced_bundle = source.parent.join("reduced-portable");
    let reduced_identity = RelaySegmentRetainedBackup::copy_portable_with_retired_rasters(
        &portable,
        &reduced_bundle,
        seal.backup(),
        File::open(archive)?,
        &reduced,
    )?;
    let reduced = RelaySegmentRetainedBackup::open_portable(&reduced_bundle, &reduced_identity)?;
    let path = source.parent.join("reduced-target");
    let mut target = reduced.restore(&path, "reduced", POLICY)?;
    assert_eq!(target.client_upload_pins()?, Some(vec![client.pin.clone()]));
    let inputs = client.verify(&mut target, &source.token, &provider)?;
    let approval = RelaySegmentHandoverApproval::select_verified(&target, &inputs, sealed)?;
    let selection = SealedRelaySegmentActivation {
        authority: &source.authority,
        seal: &seal,
        approval: &approval,
        inputs: &inputs,
    };
    assert!(matches!(
        target.activate_sealed_portable_relay(
            auth(&source.token)?,
            "owner",
            &source.token,
            &selection
        ),
        Err(Error::Contract("sealed portable activation backup differs"))
    ));
    let target = reduced.backup().reopen(&path, POLICY)?;
    let (router, live, committed) = target.activate_sealed_portable_relay_with_raster_retirement(
        auth(&source.token)?,
        "owner",
        &source.token,
        &selection,
        &SealedRelayRasterRetirement {
            original: original.backup(),
            obsolete: &omissions,
            protected: &BTreeSet::new(),
        },
    )?;
    live.host
        .transaction(|room| room.grant("owner", "after-retirement", Some(Role::Reader)))
        .await?;
    drop((router, live, reduced, original));
    fs::rename(&portable, source.parent.join("offline-original"))?;

    let reopened = RelaySegmentRetainedBackup::open_portable(&reduced_bundle, &reduced_identity)?;
    let restarted = reopened.backup().reopen(&path, POLICY)?;
    let assets = restarted.components().1;
    assert!(assets.get(&obsolete)?.is_none());
    assert!(assets.get(&client.asset)?.is_some());
    assert!(assets.get(&inputs.report().resolutions[0].content_asset)?.is_some());
    let mut queue = Vec::new();
    restarted
        .open_client_upload_archive(&client.pin.writer)?
        .ok_or("client queue")?
        .read_to_end(&mut queue)?;
    assert_eq!(queue, client.queue);
    let authority =
        RoomDeploymentAuthority::open_at_least(&source.parent.join("authority"), &committed)?;
    let (_, live, resumed) = restarted.resume_handover(
        auth(&source.token)?,
        "owner",
        &source.token,
        &authority,
        &approval,
        &committed,
    )?;
    assert_ne!(resumed, committed);
    live.host.transaction(|room| room.catchup("after-retirement")).await?;
    Ok(())
}
