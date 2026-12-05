//! Use the actual portable relay handle from sealed activation through cold restart.
use super::{POLICY, Source, TestResult, auth, portable_activation::seed_asset_provider};
use crate::{
    Admission, DurableReceipt, Error, Lease, RecoveryRegistrationCredentials, RelayCheckpoint,
    Role, ServerNativeHistoryBoundary as Boundary, ServerNativeHistoryFamily as Family,
    ServerNativeHistoryLane as Lane, ServerNativeHistoryReceipt,
    log::generations::WalCompactionInterruption,
    server::{
        RelaySegmentHandoverApproval, RelaySegmentHandoverInputCoverage, RelaySegmentPortableSeal,
        RelaySegmentRetainedBackup, RoomDeploymentAuthority, SealedRelaySegmentActivation,
        ServerBackupHandle,
    },
};
use breditor_collab_feasibility::rich_replica::{Command, RichReplica, actions::InsertText};
use std::{fs, sync::Arc};

#[tokio::test]
async fn serving_relay_prunes_sealed_wals_and_reacquires_its_approved_target() -> TestResult {
    check_serving_compaction(false).await
}

#[tokio::test]
async fn interrupted_serving_compaction_fences_stale_restart_and_replays_offline_work() -> TestResult
{
    check_serving_compaction(true).await
}

#[expect(
    clippy::too_many_lines,
    reason = "Keep activation, serving compaction and coordinated restart in order"
)]
async fn check_serving_compaction(interrupted: bool) -> TestResult {
    let source = Source::open_coordinated()?;
    let provider = seed_asset_provider(&source).await?;
    let original_path = source.parent.join("compaction-original");
    let seal = RelaySegmentPortableSeal::select(
        source.handle.capture_fully_packed_portable_relay_segment(
            "owner",
            &source.token,
            &original_path,
        )?,
    )?;
    let sealed =
        source.handle.seal_portable_relay_segment("owner", &source.token, &original_path, &seal)?;
    let original = RelaySegmentRetainedBackup::open_portable(&original_path, seal.backup())?;
    let target_path = source.parent.join("compaction-target");
    let mut target = original.restore(&target_path, "first-local", POLICY)?;
    let authentication = auth(&source.token)?;
    let RelaySegmentHandoverInputCoverage::Verified(inputs) = target.verify_handover_inputs(
        &authentication,
        "owner",
        &source.token,
        &RecoveryRegistrationCredentials::default(),
        &provider,
    )?
    else {
        return Err("compaction fixture lacks qualified inputs".into());
    };
    let approval = RelaySegmentHandoverApproval::select_verified(&target, &inputs, sealed)?;
    let (router, handle, serving) = target.activate_sealed_portable_relay(
        authentication,
        "owner",
        &source.token,
        &SealedRelaySegmentActivation {
            authority: &source.authority,
            seal: &seal,
            approval: &approval,
            inputs: &inputs,
        },
    )?;
    let boundary = Boundary::Enable { root: "doc-root".into(), active: "doc-active".into() };
    let admitted = handle
        .apply_native_history_boundary("owner", &source.token, Lane::Document, boundary.clone())
        .await?;
    let writer = if interrupted { Some(queue_offline_edit(&source, &handle).await?) } else { None };
    handle.rotate_log_generation("owner", &source.token, "second-local").await?;
    let before = handle.storage_capacity("owner", &source.token).await?;
    let selected_path = source.parent.join("compactable-cut");
    let selected = handle.capture_portable_relay_segment_with_compacted_history(
        "owner",
        &source.token,
        &selected_path,
    )?;
    let saved = RelaySegmentRetainedBackup::open_portable(&selected_path, &selected)?;
    let checkpoint = selected_path.join("native.checkpoint");
    let base =
        Arc::new(saved.backup().open_compacted_native_checkpoint(fs::File::open(&checkpoint)?)?);
    assert!(matches!(
        handle
            .compact_relay_wals(
                "owner",
                "wrong-token",
                base.clone(),
                checkpoint.clone(),
                "compacted"
            )
            .await,
        Err(Error::Permission)
    ));

    let native = target_path.join("native");
    let sealed_wal = native.join(crate::log::generations::test_wal_name("first-local"));
    let marker = native.join(".compaction.json");
    let head = native.join(".head.json");
    let ready = native.join(".ready.json");
    let expected = if interrupted {
        let expected = handle.native_history_descriptor("owner", &source.token).await?;
        let original_head = fs::read(&head)?;
        let original_ready = fs::read(&ready)?;
        let original_wal = fs::read(&sealed_wal)?;
        let input = (base.clone(), checkpoint.clone());
        assert!(matches!(
            handle
                .maintain("owner", &source.token, move |_, room, principal| {
                    room.interrupt_relay_wal_compaction_for_test(
                        principal,
                        input.0,
                        &input.1,
                        "compacted",
                        WalCompactionInterruption::Head,
                    )
                })
                .await,
            Err(Error::NeedsRecovery)
        ));
        let retained_intent = fs::read(&marker)?;
        let published_head = fs::read(&head)?;
        assert_ne!(published_head, original_head);
        assert_eq!(fs::read(&ready)?, original_ready);
        assert!(matches!(
            handle
                .host
                .transaction(|room| room.grant("owner", "pending-cut-reader", Some(Role::Reader)))
                .await,
            Err(Error::NeedsRecovery)
        ));
        assert!(matches!(
            original.backup().reopen_compacted_wals(
                &target_path,
                POLICY,
                base.clone(),
                &checkpoint,
                "compacted"
            ),
            Err(Error::Locked)
        ));
        assert_eq!(fs::read(&marker)?, retained_intent);
        assert_eq!(fs::read(&head)?, published_head);
        assert_eq!(fs::read(&ready)?, original_ready);
        assert_eq!(fs::read(&sealed_wal)?, original_wal);
        expected
    } else {
        let sealed_bytes = fs::metadata(&sealed_wal)?.len();
        let reclaimed = handle
            .compact_relay_wals(
                "owner",
                &source.token,
                base.clone(),
                checkpoint.clone(),
                "compacted",
            )
            .await?;
        assert_eq!(reclaimed.files, 1);
        assert_eq!(reclaimed.stored_bytes, sealed_bytes);
        assert!(!sealed_wal.exists());
        let after = handle.storage_capacity("owner", &source.token).await?;
        assert_eq!(after.log.next_sequence, before.log.next_sequence);
        assert_eq!(after.log.terminal_digest, before.log.terminal_digest);
        assert_eq!(
            after.log.rotation.ok_or("compacted log")?.continuation_files_remaining,
            before.log.rotation.ok_or("sealed log")?.continuation_files_remaining + 1
        );
        handle.host.transaction(|room| room.enable_review("owner")).await?;
        let expected = handle.native_history_descriptor("owner", &source.token).await?;
        let after_path = source.parent.join("compaction-after");
        let after = handle.capture_portable_relay_segment_with_compacted_history(
            "owner",
            &source.token,
            &after_path,
        )?;
        let after = RelaySegmentRetainedBackup::open_portable(&after_path, &after)?;
        let relocated =
            after.restore(&source.parent.join("compaction-relocated"), "relocated", POLICY)?;
        assert_eq!(relocated.components().0.native_history_descriptor("owner")?, expected);
        expected
    };
    assert_eq!(source.authority.current_selection()?, serving);
    drop((router, handle));

    assert!(original.backup().reopen(&target_path, POLICY).is_err());
    let reopen = || {
        original.backup().reopen_compacted_wals(
            &target_path,
            POLICY,
            base.clone(),
            &checkpoint,
            "compacted",
        )
    };
    let mut target = reopen()?;
    let authority_root = source.parent.join("authority");
    let authority = RoomDeploymentAuthority::open_at_least(&authority_root, &serving)?;
    if interrupted {
        assert!(!marker.exists() && !sealed_wal.exists());
        let ledger = authority_root.join("authority.log");
        let original_ledger = fs::read(&ledger)?;
        let selected_head = fs::read(&head)?;
        let selected_ready = fs::read(&ready)?;
        assert!(matches!(
            target.resume_handover(
                auth(&source.token)?,
                "owner",
                &source.token,
                &authority,
                &approval,
                &source.lease.selection()
            ),
            Err(Error::Lease)
        ));
        assert_eq!(fs::read(ledger)?, original_ledger);
        assert_eq!(fs::read(&head)?, selected_head);
        assert_eq!(fs::read(&ready)?, selected_ready);
        target = reopen()?;
    }
    let (_, resumed, restarted) = target.resume_handover(
        auth(&source.token)?,
        "owner",
        &source.token,
        &authority,
        &approval,
        &serving,
    )?;
    assert_eq!(restarted.generation.parse::<u64>()?, serving.generation.parse::<u64>()? + 1);
    assert_eq!(resumed.native_history_descriptor("owner", &source.token).await?, expected);
    assert_eq!(
        resumed
            .apply_native_history_boundary("owner", &source.token, Lane::Document, boundary)
            .await?,
        ServerNativeHistoryReceipt { duplicate: true, ..admitted },
    );
    assert_eq!(authority.current_selection()?, restarted);
    if let Some(writer) = writer {
        let recovered = resumed.storage_capacity("owner", &source.token).await?;
        assert_eq!(recovered.log.next_sequence, before.log.next_sequence);
        assert_eq!(recovered.log.terminal_digest, before.log.terminal_digest);
        assert!(matches!(
            source.handle.storage_capacity("owner", &source.token).await,
            Err(Error::Lease)
        ));
        check_offline_delivery(&source, &resumed, writer).await?;
        assert_eq!(authority.current_selection()?, restarted);
    }
    Ok(())
}

struct OfflineWriter {
    lease: Lease,
    credential: String,
    accepted_frame: String,
    accepted: DurableReceipt,
    offline_frame: String,
    document: String,
}

async fn queue_offline_edit(
    source: &Source,
    handle: &ServerBackupHandle,
) -> TestResult<OfflineWriter> {
    let (registered, catchup) = handle
        .host
        .transaction(|room| Ok((room.register("owner")?, room.catchup("owner")?)))
        .await?;
    let original_lease = registered.lease.clone();
    let mut author =
        source.profile.join_frame("room".into(), original_lease.writer.clone(), &catchup)?;
    let insert = |text: &str| {
        vec![Command::InsertText(InsertText { block: "p".into(), offset: 0, text: text.into() })]
    };
    assert!(author.apply(insert("Accepted before compaction. "))?);
    let accepted_frame = only_group(&author, "0")?;
    let frame = accepted_frame.clone();
    let Admission::Durable(accepted) =
        handle.host.transaction(move |room| room.admit("owner", &original_lease, &frame)).await?
    else {
        return Err("fixture edit lacks its accepted receipt".into());
    };
    assert!(!accepted.duplicate);
    assert!(author.apply(insert("Queued across restart. "))?);
    Ok(OfflineWriter {
        lease: registered.lease,
        credential: registered.credential,
        accepted_frame,
        offline_frame: only_group(&author, &accepted.receipt.through)?,
        accepted,
        document: author.document_json().to_owned(),
    })
}

fn only_group(author: &RichReplica, after: &str) -> TestResult<String> {
    let groups: serde_json::Value =
        serde_json::from_str(&author.writer_groups_v2_guarded(&author.observe()?, after)?)?;
    let frames = groups["groups"].as_array().ok_or("expected one fixture writer group")?;
    let [frame] = frames.as_slice() else {
        return Err("expected one fixture writer group".into());
    };
    Ok(frame.as_str().ok_or("expected encoded fixture writer group")?.to_owned())
}

async fn check_offline_delivery(
    source: &Source,
    resumed: &ServerBackupHandle,
    writer: OfflineWriter,
) -> TestResult {
    let OfflineWriter { lease, credential, accepted_frame, accepted, offline_frame, document } =
        writer;
    let frame = resumed
        .host
        .transaction(move |room| {
            assert!(matches!(room.admit("owner", &lease, &accepted_frame), Err(Error::Lease)));
            let fresh = room.resume("owner", &lease.writer, &credential)?;
            let Admission::Durable(retry) = room.admit("owner", &fresh, &accepted_frame)? else {
                return Err(Error::Contract("fixture retry lacks its original receipt"));
            };
            assert_eq!(retry, DurableReceipt { duplicate: true, ..accepted });
            assert!(matches!(
                room.admit("owner", &fresh, &offline_frame)?,
                Admission::Durable(DurableReceipt { duplicate: false, .. })
            ));
            room.catchup("owner")
        })
        .await?;
    assert_eq!(
        source.profile.join_frame("room".into(), "900".into(), &frame)?.document_json(),
        document.as_str()
    );
    Ok(())
}

#[tokio::test]
#[expect(
    clippy::too_many_lines,
    reason = "Keep the scenario and its assertions in chronological order"
)]
async fn relocated_relay_continues_histories_and_reclaims_wal_storage() -> TestResult {
    let source = Source::open_coordinated()?;
    let provider = seed_asset_provider(&source).await?;
    source.handle.host.transaction(|room| room.enable_review("owner")).await?;
    let original = source.handle.native_history_descriptor("owner", &source.token).await?;
    assert_eq!(original.document, Family::Original);
    assert_eq!(original.review, Some(Family::Original));
    let archive = source.parent.join("before-maintenance");
    let seal = RelaySegmentPortableSeal::select(
        source.handle.capture_fully_packed_portable_relay_segment(
            "owner",
            &source.token,
            &archive,
        )?,
    )?;
    let sealed =
        source.handle.seal_portable_relay_segment("owner", &source.token, &archive, &seal)?;
    let enable = |lane: &str| Boundary::Enable {
        root: format!("{lane}-original"),
        active: format!("{lane}-one"),
    };
    assert!(matches!(
        source
            .handle
            .apply_native_history_boundary("owner", &source.token, Lane::Document, enable("doc"))
            .await,
        Err(Error::Lease),
    ));
    assert!(matches!(
        source.handle.pack_sealed_wal("owner", &source.token, "one").await,
        Err(Error::Lease),
    ));
    let packed = source.parent.join("moved-maintenance");
    fs::rename(archive, &packed)?;
    let bundle = RelaySegmentRetainedBackup::open_portable(&packed, seal.backup())?;
    let path = source.parent.join("serving-maintenance");
    let mut target = bundle.restore(&path, "first-local", POLICY)?;
    let authentication = auth(&source.token)?;
    let RelaySegmentHandoverInputCoverage::Verified(inputs) = target.verify_handover_inputs(
        &authentication,
        "owner",
        &source.token,
        &RecoveryRegistrationCredentials::default(),
        &provider,
    )?
    else {
        return Err("relocated maintenance fixture lacks qualified inputs".into());
    };
    let approval = RelaySegmentHandoverApproval::select_verified(&target, &inputs, sealed)?;
    let (router, handle, active) = target.activate_sealed_portable_relay(
        authentication,
        "owner",
        &source.token,
        &SealedRelaySegmentActivation {
            authority: &source.authority,
            seal: &seal,
            approval: &approval,
            inputs: &inputs,
        },
    )?;
    let before = handle.storage_capacity("owner", &source.token).await?;
    assert!(matches!(
        handle
            .apply_native_history_boundary("owner", "wrong-token", Lane::Document, enable("doc"))
            .await,
        Err(Error::Permission),
    ));
    let original_location = source.parent.join("parked-maintenance");
    fs::rename(&path, &original_location)?;
    let displaced = handle
        .apply_native_history_boundary("owner", &source.token, Lane::Document, enable("doc"))
        .await;
    fs::rename(original_location, &path)?;
    assert!(displaced.is_err());
    assert_eq!(handle.storage_capacity("owner", &source.token).await?, before);

    let document = Boundary::ContinueDocument { next: "doc-two".into() };
    let review = Boundary::ContinueReview { next: "review-two".into() };
    handle
        .apply_native_history_boundary("owner", &source.token, Lane::Document, enable("doc"))
        .await?;
    let document_receipt = handle
        .apply_native_history_boundary("owner", &source.token, Lane::Document, document.clone())
        .await?;
    let intermediate = handle.native_history_descriptor("owner", &source.token).await?;
    assert_eq!(intermediate.document, Family::ContinuedV2);
    assert_eq!(intermediate.review, Some(Family::Original));
    handle
        .apply_native_history_boundary("owner", &source.token, Lane::Review, enable("review"))
        .await?;
    let review_receipt = handle
        .apply_native_history_boundary("owner", &source.token, Lane::Review, review.clone())
        .await?;
    let after = handle.storage_capacity("owner", &source.token).await?;
    assert_eq!(
        after.log.next_sequence.parse::<u64>()?,
        before.log.next_sequence.parse::<u64>()? + 4
    );
    assert_eq!(
        after.log.rotation,
        before.log.rotation.map(|mut state| {
            state.can_rotate = true;
            state
        })
    );
    assert!(matches!(
        handle.materialize_relay_checkpoint("owner", &source.token).await,
        Err(Error::Contract("relay checkpoint requires an empty active WAL")),
    ));
    handle.rotate_log_generation("owner", &source.token, "second-local").await?;
    let rotated = handle.storage_capacity("owner", &source.token).await?;
    assert_eq!(rotated.log.next_sequence, after.log.next_sequence);
    assert_eq!(rotated.log.terminal_digest, after.log.terminal_digest);
    assert_eq!(
        rotated.log.rotation.ok_or("rotated log")?.continuation_files_remaining + 1,
        after.log.rotation.ok_or("first log")?.continuation_files_remaining
    );
    let checkpoint = handle.materialize_relay_checkpoint("owner", &source.token).await?;
    let checkpoint_identity = checkpoint.identity().clone();
    let ready = source.parent.join("checkpoint-for-reclamation");
    fs::write(&ready, checkpoint.bytes())?;
    let checkpoint = Arc::new(checkpoint);
    assert!(matches!(
        handle.pack_sealed_wal("owner", &source.token, "second-local").await,
        Err(Error::Contract("packing requires a selected sealed WAL")),
    ));
    assert!(matches!(
        handle.archive_sealed_wal("owner", &source.token, checkpoint.clone(), "second-local").await,
        Err(Error::Contract("archival requires a selected sealed WAL")),
    ));

    let before_files = source.parent.join("before-reclamation");
    let before_pack = handle.capture_fully_packed_portable_relay_segment(
        "owner",
        &source.token,
        &before_files,
    )?;
    let packing = handle.pack_sealed_wal("owner", &source.token, "first-local").await?;
    assert!(packing.packed && packing.original_bytes > packing.stored_bytes);
    let archived =
        handle.archive_sealed_wal("owner", &source.token, checkpoint, "first-local").await?;
    assert!(!archived.duplicate);
    assert_eq!(archived.stored_bytes, packing.stored_bytes);
    let archive_file = fs::read_dir(path.join("native/.sealed-wals"))?
        .next()
        .transpose()?
        .ok_or("archived WAL")?
        .path();
    assert!(fs::read(&archive_file)?.starts_with(b"BRWALGZ1"));
    assert!(!path.join("native").join(archive_file.file_name().ok_or("WAL name")?).exists());
    let after_files = source.parent.join("after-reclamation");
    let after_pack =
        handle.capture_fully_packed_portable_relay_segment("owner", &source.token, &after_files)?;
    assert_eq!(before_pack, after_pack);
    assert_eq!(
        fs::read(before_files.join("native.archive"))?,
        fs::read(after_files.join("native.archive"))?
    );
    assert_eq!(handle.storage_capacity("owner", &source.token).await?, rotated);
    let fresh_bundle = RelaySegmentRetainedBackup::open_portable(&after_files, &after_pack)?;
    let fresh_room = source.parent.join("restored-without-wal-archive");
    let fresh_restore = fresh_bundle.restore(&fresh_room, "fresh-local", POLICY)?;
    assert_eq!(
        fresh_restore.components().0.native_history_descriptor("owner")?,
        handle.native_history_descriptor("owner", &source.token).await?
    );
    assert!(!fresh_room.join("native/.sealed-wals").exists());
    drop((fresh_restore, fresh_bundle));
    drop((router, handle));

    let authority =
        RoomDeploymentAuthority::open_at_least(&source.parent.join("authority"), &active)?;
    let target = bundle.backup().reopen(&path, POLICY)?;
    let (_, resumed, selected) = target.resume_handover(
        auth(&source.token)?,
        "owner",
        &source.token,
        &authority,
        &approval,
        &active,
    )?;
    assert_ne!(selected, active);
    let descriptor = resumed.native_history_descriptor("owner", &source.token).await?;
    assert_eq!(
        (descriptor.document, descriptor.review),
        (Family::ContinuedV2, Some(Family::ContinuedV2))
    );
    for (lane, boundary, receipt) in
        [(Lane::Document, document, document_receipt), (Lane::Review, review, review_receipt)]
    {
        assert_eq!(
            resumed.apply_native_history_boundary("owner", &source.token, lane, boundary).await?,
            ServerNativeHistoryReceipt { duplicate: true, ..receipt },
        );
    }
    let checkpoint = Arc::new(RelayCheckpoint::from_bytes(fs::read(ready)?, &checkpoint_identity)?);
    assert_eq!(resumed.pack_sealed_wal("owner", &source.token, "first-local").await?, packing);
    assert_eq!(
        resumed.archive_sealed_wal("owner", &source.token, checkpoint, "first-local").await?,
        crate::ServerSealedWalArchive { duplicate: true, ..archived },
    );
    assert_eq!(resumed.storage_capacity("owner", &source.token).await?, rotated);
    assert_eq!(authority.current_selection()?, selected);
    Ok(())
}
