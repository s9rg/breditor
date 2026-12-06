//! Public joined server recovery and real private-host capture, not a substitute merge model.
#[cfg(feature = "server")]
#[path = "support/server_asset_availability.rs"]
mod asset_availability;
#[cfg(feature = "server")]
#[path = "support/server_recovery_check.rs"]
mod checked;
#[cfg(feature = "server")]
#[path = "support/server_continuation.rs"]
mod continuation;
#[cfg(feature = "server")]
#[path = "support/server_recovery_live.rs"]
mod live;
#[path = "support/server_operation.rs"]
mod operational;
#[cfg(feature = "server")]
#[path = "support/server_operation_live.rs"]
mod operational_live;
#[cfg(feature = "server")]
#[path = "support/provider_callback_custody.rs"]
mod provider_callback_custody;
#[path = "support/server_recovery_publication.rs"]
mod publication;
#[path = "support/server_recovery_rehearsal.rs"]
mod rehearsal;
#[path = "support/server_recovery.rs"]
mod support;
use breditor_collab_feasibility::rich_replica::{RichReplica, SharedRichProfile};
use breditor_collab_relay::{
    Admission, Role, Room, RoomRecoveryPolicy, ServerNativeHistoryDescriptor,
    ServerNativeHistoryLane, ServerRetainedAssetReferences, ServerRoomBackup, ServerRoomRecovery,
    assets::asset_id,
};
use image::ImageFormat;
use serde_json::Value;
use std::fs;
use support::{Directory, Result, fill, flush, insert, raster, source};

#[test]
fn joined_restore_retains_offline_work_and_selective_history_without_undoing_a_peer() -> Result {
    joined_restore_workflow(false)
}

#[test]
fn native_generations_joined_restore_keeps_exact_histories_rasters_offline_work_and_peer_undo()
-> Result {
    joined_restore_workflow(true)
}

fn joined_restore_workflow(native_generations: bool) -> Result {
    let directory = Directory::new()?;
    verify_joined_restore(&directory, native_generations, None)
}

#[cfg(unix)]
#[test]
#[ignore = "requires explicit disposable data and backup filesystem parents"]
fn joined_restore_on_selected_filesystems() -> Result {
    let (data, backup) = rehearsal::disposable_roots()?;
    let archive = rehearsal::ArchiveFiles::new(&data.0, &backup.0);
    verify_joined_restore(&data, true, Some(&archive))
}

#[expect(clippy::too_many_lines, reason = "One restore drill, verified in operational order")]
fn verify_joined_restore(
    directory: &Directory,
    native_generations: bool,
    files: Option<&rehearsal::ArchiveFiles>,
) -> Result {
    let (profile, mut room, mut assets) = source(directory)?;
    fill(&room, &mut assets)?;
    room.grant("owner", "peer", Some(Role::Editor))?;
    let peer_registration = room.register("peer")?;
    let mut peer = profile.join_frame(
        "room".into(),
        peer_registration.lease.writer.clone(),
        &room.catchup("peer")?,
    )?;
    insert(&mut peer, "caption", "Peer preserved ")?;
    flush(&mut room, &peer, "peer", &peer_registration.lease, "0")?;
    room.grant("owner", "peer", Some(Role::Reader))?;
    if native_generations {
        enable_server_history(&mut room)?;
    }
    let registration = room.register("owner")?;
    let mut client = profile.join_frame(
        "room".into(),
        registration.lease.writer.clone(),
        &room.catchup("owner")?,
    )?;
    if native_generations {
        client.enable_segmented_history_guarded(
            &client.observe()?,
            "client.root".into(),
            "client.one".into(),
        )?;
    }
    let before_accepted = client.document_json().to_owned();
    insert(&mut client, "p", "Accepted ")?;
    let accepted = client.document_json().to_owned();
    let groups: Value =
        serde_json::from_str(&client.writer_groups_v2_guarded(&client.observe()?, "0")?)?;
    let frames = groups["groups"].as_array().ok_or("accepted fixture groups")?;
    assert_eq!(frames.len(), 1);
    let frame = frames[0].as_str().ok_or("accepted fixture group")?;
    let Admission::Durable(mut original_receipt) =
        room.admit("owner", &registration.lease, frame)?
    else {
        return Err("fixture group failed to obtain a durable receipt".into());
    };
    assert!(!original_receipt.duplicate);
    let through = original_receipt.receipt.through.clone();
    if native_generations {
        room.seal_document_history_generation("owner", "server.two".into())?;
        client.seal_history_segment_guarded(&client.observe()?, "client.two".into())?;
    }
    insert(&mut client, "p", "Offline ")?;
    let offline = client.document_json().to_owned();
    let journal =
        if native_generations { client.segmented_checkpoint()? } else { client.checkpoint()? };
    let accepted_frame = room.catchup("owner")?;
    let cut = NativeCut::capture(&mut room, native_generations)?;
    let backup = ServerRoomBackup::capture(&mut room, &mut assets)?;
    let expected = backup.info().identity;
    let rasters = files.map(|_| assets.export_backup()).transpose()?;
    let bytes = backup.to_bytes()?;
    if let Some(files) = files {
        files.persist(&bytes, &expected)?;
    }
    drop(backup);
    drop(room);
    drop(assets);
    let (archive, expected) = if let Some(files) = files {
        drop(bytes);
        files.reopen(&expected)?
    } else {
        (ServerRoomBackup::from_bytes(&bytes)?, expected)
    };
    let destination = directory.0.join("restored");
    let attempt = ServerRoomRecovery::begin(
        &destination,
        &archive,
        &expected,
        RoomRecoveryPolicy::HostReacquired,
    )?;
    let reserved = attempt.progress(&archive)?;
    assert!(!reserved.log_published && reserved.assets.is_none() && !reserved.completion_record);
    let interrupted = if let Some(rasters) = rasters {
        Some(publication::InterruptedRestore::interrupt(
            attempt,
            &archive,
            &expected.assets,
            &rasters,
            &directory.0,
        )?)
    } else {
        drop(attempt);
        None
    };
    let resumed = ServerRoomRecovery::resume(
        &destination,
        &archive,
        &expected,
        RoomRecoveryPolicy::HostReacquired,
    )?;
    let progress = resumed.progress(&archive)?;
    if let Some(interrupted) = &interrupted {
        interrupted.check_inactive(&destination, progress)?;
    } else {
        assert_eq!(progress, reserved);
    }
    let restored = resumed.finish(&archive)?;
    assert!(restored.root().join(".ready.json").is_file());
    if let Some(interrupted) = &interrupted {
        interrupted.check_completed(restored.root())?;
    }
    let (mut room, assets) = restored.into_parts();
    assert_eq!(room.catchup("owner")?, accepted_frame);
    cut.check(&mut room)?;
    assert!(room.validate_lease("owner", &registration.lease).is_err());
    let lease = room.resume("owner", &registration.lease.writer, &registration.credential)?;
    assert!(
        room.resume("peer", &peer_registration.lease.writer, &peer_registration.credential)
            .is_err()
    );
    let before_retry = fs::read(destination.join("room.log"))?;
    let Admission::Durable(retried) = room.admit("owner", &lease, frame)? else {
        return Err("fixture retry failed to obtain the original durable receipt".into());
    };
    original_receipt.duplicate = true;
    assert_eq!(retried, original_receipt);
    assert_eq!(fs::read(destination.join("room.log"))?, before_retry);
    let mut client = restore_client(&profile, native_generations, &journal)?;
    let mut through = flush(&mut room, &client, "owner", &lease, &through)?;
    for format in [ImageFormat::Png, ImageFormat::Jpeg, ImageFormat::WebP] {
        let bytes = raster(format)?;
        let restored = room.read_asset("reader", &assets, &asset_id(&bytes))?;
        assert_eq!(restored.ok_or("restored fixture raster")?.bytes, bytes);
    }
    let png = raster(ImageFormat::Png)?;
    let image = asset_id(&png);
    for (redo, expected_document) in [
        (false, &accepted),
        (true, &offline),
        (false, &accepted),
        (false, &before_accepted),
        (true, &accepted),
        (true, &offline),
    ] {
        if redo {
            assert!(client.redo()?);
        } else {
            assert!(client.undo()?);
        }
        through = flush(&mut room, &client, "owner", &lease, &through)?;
        let observer = profile.join_frame("room".into(), "900".into(), &room.catchup("reader")?)?;
        assert_eq!(client.document_json(), expected_document.as_str());
        assert_eq!(observer.document_json(), expected_document.as_str());
        assert!(observer.document_json().contains("Peer preserved"));
        assert_eq!(room.read_asset("reader", &assets, &image)?.ok_or("history raster")?.bytes, png);
        assert_eq!(assets.count(), 3);
    }
    let changed = fs::read(destination.join("room.log"))?;
    assert!(
        ServerRoomRecovery::resume(
            &destination,
            &archive,
            &expected,
            RoomRecoveryPolicy::HostReacquired
        )
        .is_err()
    );
    assert_eq!(
        fs::read(destination.join("room.log"))?,
        changed,
        "A completed backup cut never overwrites subsequent service edits"
    );
    if let Some(files) = files {
        files.print_receipt(
            &destination,
            &expected,
            &interrupted.ok_or("raster interruption proof")?,
        )?;
    }
    Ok(())
}

fn enable_server_history(room: &mut Room) -> Result {
    room.enable_review("owner")?;
    room.enable_document_history_generations("owner", "server.root".into(), "server.one".into())?;
    room.enable_review_history_generations("owner", "review.root".into(), "review.one".into())?;
    Ok(())
}

/// Exact native cuts and conservative asset inventory, not equal visible-document substitutes.
struct NativeCut {
    document: String,
    review: Option<String>,
    families: ServerNativeHistoryDescriptor,
    references: ServerRetainedAssetReferences,
}
impl NativeCut {
    fn capture(room: &mut Room, comments: bool) -> Result<Self> {
        Ok(Self {
            document: room.native_history_checkpoint("owner", ServerNativeHistoryLane::Document)?,
            review: if comments {
                Some(room.native_history_checkpoint("owner", ServerNativeHistoryLane::Review)?)
            } else {
                None
            },
            families: room.native_history_descriptor("owner")?,
            references: room.retained_asset_references("owner")?,
        })
    }

    fn check(&self, room: &mut Room) -> Result {
        assert_eq!(room.native_history_descriptor("owner")?, self.families);
        assert_eq!(
            room.native_history_checkpoint("owner", ServerNativeHistoryLane::Document)?,
            self.document
        );
        if let Some(review) = &self.review {
            assert_eq!(
                &room.native_history_checkpoint("owner", ServerNativeHistoryLane::Review)?,
                review
            );
        }
        assert_eq!(room.retained_asset_references("owner")?, self.references);
        Ok(())
    }
}

fn restore_client(
    profile: &SharedRichProfile,
    generations: bool,
    journal: &str,
) -> Result<RichReplica> {
    let owner = if generations {
        profile.restore_segmented("room", journal)?
    } else {
        profile.restore("room", journal)?
    };
    let saved = if generations { owner.segmented_checkpoint()? } else { owner.checkpoint()? };
    assert_eq!(saved, journal);
    Ok(owner)
}
