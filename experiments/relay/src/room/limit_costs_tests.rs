//! Opt-in native timing workloads at the supported relay limits (`docs/SUPPORTED_LIMITS.md`, Peers
//! and Images; `docs/SUPPORTED_HISTORY_LIMITS.md`, Relay). Each workload times the operation up to
//! the limit, checks the exact typed refusal one past it, and checks that the refusal changed
//! nothing (and, for storage, that the last durable cut reopens exactly).
//!
//! The workloads are `#[ignore]`d: run them serially in release mode, one JSON line each.
//!
//! ```sh
//! cd experiments/relay
//! cargo test --release --lib limit_costs -- --ignored --nocapture --test-threads=1
//! ```
//!
//! The version catalog workloads live in `limit_costs_tests/versions.rs` and run with the same
//! filter.
//!
//! `BREDITOR_RELAY_LIMIT_RECORDS` lowers the retained-log target for a quick trial; a record
//! made with it does not reach the hard bound and says so.
use super::log_generations::tests::setup_profile;
use crate::{
    Error, Role, Room,
    assets::{AssetStore, MAX_ASSET_BYTES, MAX_ASSETS, MAX_STORED_BYTES, asset_id, prepare_asset},
    presence::{Presence, PresencePeer},
};
use breditor_collab_feasibility::rich_replica::{Command, actions::InsertText};
use serde_json::{Value, json};
use std::{
    fs,
    time::{Duration, Instant},
};
type TestResult<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;
mod versions;

const WRITERS: usize = 1024;
const WRITERS_PER_PRINCIPAL: usize = 32;
const PRINCIPALS: usize = 1024;
const LIVE_PEERS: usize = 64;
const PRESENCE_SESSIONS: usize = 1024;
const PRESENCE_BYTES: usize = 2 * 1024 * 1024;
const PRESENCE_FRAME: usize = 256 * 1024;
/// The physical hard bound: 64 generation files of 4,096 records.
const HARD_RECORDS: u64 = 64 * 4096;
/// The owner-approved supported operator threshold per segment.
const SUPPORTED_GROUPS: u64 = 200_000;
const ADMISSION_SAMPLES: usize = 50;

fn ms(duration: Duration) -> f64 {
    (duration.as_secs_f64() * 1_000_000.0).round() / 1000.0
}
/// p50/p95/max and total of one timing series, in milliseconds.
fn summary(values: &[Duration]) -> Value {
    if values.is_empty() {
        return Value::Null;
    }
    let mut sorted = values.to_vec();
    sorted.sort();
    let at = |percent: usize| ms(sorted[(sorted.len() * percent).div_ceil(100).max(1) - 1]);
    json!({"samples":sorted.len(),"p50Ms":at(50),"p95Ms":at(95),
        "maxMs":ms(sorted[sorted.len()-1]),"totalMs":ms(values.iter().sum())})
}
fn timed<T>(action: impl FnOnce() -> T) -> (T, Duration) {
    let started = Instant::now();
    let value = action();
    (value, started.elapsed())
}
fn refusal<T>(result: crate::Result<T>) -> String {
    match result {
        Err(Error::Contract(code)) => code.to_owned(),
        Err(error) => format!("unexpected error: {error}"),
        Ok(_) => "admitted".to_owned(),
    }
}
fn emit(workload: &str, body: Value) {
    let mut record =
        json!({"format":"breditor/native-relay-limit-cost","formatVersion":1,"workload":workload});
    if let (Some(target), Value::Object(source)) = (record.as_object_mut(), body) {
        target.extend(source);
    }
    println!("{record}");
}
fn next_sequence(room: &Room) -> TestResult<u64> {
    Ok(room.log_generation_descriptor("owner")?.next_sequence.parse()?)
}

#[test]
#[ignore = "opt-in native timing workload"]
fn limit_costs_writers_and_principals() -> TestResult {
    let (files, mut room, _) = setup_profile(3, true, false)?;
    let mut grants = Vec::new();
    for index in 0..PRINCIPALS {
        let (result, elapsed) =
            timed(|| room.grant("owner", &format!("member-{index}"), Some(Role::Editor)));
        result?;
        grants.push(elapsed);
    }
    let before = (next_sequence(&room)?, room.catchup("owner")?);
    let principal_refusal = refusal(room.grant("owner", "member-extra", Some(Role::Editor)));
    // A role change for an existing principal is not a new account and stays admitted.
    let regrant = room.grant("owner", "member-0", Some(Role::Editor)).is_ok();
    let mut registrations = Vec::new();
    let mut by_principal = Vec::new();
    for principal in 0..WRITERS / WRITERS_PER_PRINCIPAL {
        let mut own = Vec::new();
        for _ in 0..WRITERS_PER_PRINCIPAL {
            let (result, elapsed) = timed(|| room.register(&format!("member-{principal}")));
            result?;
            registrations.push(elapsed);
            own.push(elapsed);
        }
        by_principal.push(own);
    }
    let after_registrations = next_sequence(&room)?;
    let writer_refusals = json!({
        "33rd writer of one principal": refusal(room.register("member-0")),
        "1,025th writer in the room (a principal with no writers)": refusal(room.register("member-100")),
    });
    let unchanged = next_sequence(&room)? == after_registrations;
    drop(room);
    let (reopened, reopen) = timed(|| Room::open_log_generations(&files.room()));
    let (mut room, recovery) = reopened?;
    let durable = recovery.truncated_bytes == 0 && next_sequence(&room)? == after_registrations;
    let after_reopen = json!({
        "33rd writer of one principal": refusal(room.register("member-0")),
        "1,025th writer in the room": refusal(room.register("member-100")),
        "1,025th principal": refusal(room.grant("owner", "member-extra", Some(Role::Editor))),
    });
    assert_eq!(principal_refusal, "room account budget");
    assert_eq!(writer_refusals["33rd writer of one principal"], "account writer budget");
    assert_eq!(
        writer_refusals["1,025th writer in the room (a principal with no writers)"],
        "room writer budget"
    );
    assert!(regrant && unchanged && durable);
    assert_eq!(before.0 + 1 + WRITERS as u64, after_registrations);
    emit(
        "writers-and-principals",
        json!({
            "limits":{"principals":PRINCIPALS,"writersPerPrincipal":WRITERS_PER_PRINCIPAL,"writers":WRITERS},
            "grantToLimit":summary(&grants),
            "registerToLimit":summary(&registrations),
            "registerFirstPrincipal":summary(&by_principal[0]),
            "registerLastPrincipal":summary(&by_principal[by_principal.len()-1]),
            "refusals":{"1,025th principal":principal_refusal,
                "33rd writer of one principal":writer_refusals["33rd writer of one principal"],
                "1,025th writer in the room":writer_refusals["1,025th writer in the room (a principal with no writers)"]},
            "regrantOfExistingPrincipalAdmitted":regrant,
            "refusalsAppendedNothing":unchanged,
            "reopenMs":ms(reopen),"reopenedAtLastDurableCut":durable,"refusalsAfterReopen":after_reopen,
        }),
    );
    Ok(())
}

#[test]
#[ignore = "opt-in native timing workload"]
fn limit_costs_presence() -> TestResult {
    // Live peers through the production Room with real native presence frames.
    let (_files, mut room, profile) = setup_profile(3, true, false)?;
    let mut sessions = Vec::new();
    for index in 0..=LIVE_PEERS {
        let principal = format!("viewer-{index}");
        room.grant("owner", &principal, Some(Role::Editor))?;
        let registration = room.register(&principal)?;
        let replica = profile.join_frame(
            "room".into(),
            registration.lease.writer.clone(),
            &room.catchup(&principal)?,
        )?;
        let frame = replica.presence_frame_guarded(&replica.observe()?)?;
        sessions.push((principal, registration.lease, frame));
    }
    let mut publishes = Vec::new();
    for (principal, lease, frame) in &sessions[..LIVE_PEERS] {
        let (result, elapsed) = timed(|| room.publish_presence(principal, lease, "1", frame));
        assert!(result?);
        publishes.push(elapsed);
    }
    let (snapshot, snapshot_time) = timed(|| room.presence_snapshot("owner", None));
    let live = snapshot?.len();
    let (principal, lease, frame) = &sessions[LIVE_PEERS];
    let peer_refusal = refusal(room.publish_presence(principal, lease, "1", frame));
    let unchanged = room.presence_snapshot("owner", None)?.len() == LIVE_PEERS;
    // A live peer replaces its own selection within the budget.
    let (replaced, replace_time) =
        timed(|| room.publish_presence(&sessions[0].0, &sessions[0].1, "2", &sessions[0].2));
    assert!(replaced?);
    assert_eq!(live, LIVE_PEERS);
    assert_eq!(peer_refusal, "presence peer budget");
    assert!(unchanged);

    // Session and byte budgets need expired entries and large frames: the Presence owner itself,
    // with synthetic instants (30-second expiry) and opaque frames the Room has already validated.
    let peer = |writer: usize, frame: String| PresencePeer {
        writer: (writer + 2).to_string(),
        session: format!("epoch-{writer}"),
        label: format!("viewer-{writer}"),
        sequence: "1".into(),
        frame,
        whiteboard: None,
    };
    let start = Instant::now();
    let mut presence = Presence::default();
    let mut session_publishes = Vec::new();
    for writer in 0..PRESENCE_SESSIONS {
        // 64 live peers per 31-second batch; earlier batches expire but keep their session.
        let now = start + Duration::from_secs(31 * (writer / LIVE_PEERS) as u64);
        let (result, elapsed) = timed(|| presence.publish(peer(writer, "selection".into()), now));
        assert!(result?);
        session_publishes.push(elapsed);
    }
    let late = start + Duration::from_secs(31 * (PRESENCE_SESSIONS / LIVE_PEERS) as u64);
    let session_refusal =
        refusal(presence.publish(peer(PRESENCE_SESSIONS, "selection".into()), late));
    assert_eq!(session_refusal, "presence session budget");

    let mut presence = Presence::default();
    let mut byte_publishes = Vec::new();
    for writer in 0..PRESENCE_BYTES / PRESENCE_FRAME {
        let (result, elapsed) =
            timed(|| presence.publish(peer(writer, "x".repeat(PRESENCE_FRAME)), start));
        assert!(result?);
        byte_publishes.push(elapsed);
    }
    let (snapshot, byte_snapshot) = timed(|| presence.snapshot(start));
    let total: usize = snapshot.iter().map(|peer| peer.frame.len()).sum();
    let byte_refusal = refusal(presence.publish(peer(100, "x".into()), start));
    let frame_refusal = refusal(presence.publish(peer(101, "x".repeat(PRESENCE_FRAME + 1)), start));
    let bytes_unchanged =
        presence.snapshot(start).iter().map(|peer| peer.frame.len()).sum::<usize>() == total;
    assert_eq!(total, PRESENCE_BYTES);
    assert_eq!(byte_refusal, "presence byte budget");
    assert_eq!(frame_refusal, "presence frame budget");
    assert!(bytes_unchanged);
    emit(
        "presence",
        json!({
            "limits":{"livePeers":LIVE_PEERS,"sessions":PRESENCE_SESSIONS,"bytes":PRESENCE_BYTES,"frameBytes":PRESENCE_FRAME},
            "room":{"publishToLivePeerLimit":summary(&publishes),"snapshotAtLimitMs":ms(snapshot_time),
                "replaceAtLimitMs":ms(replace_time),"frameBytes":sessions[0].2.len(),
                "refusal":{"65th live peer":peer_refusal},"refusalLeftPeersUnchanged":unchanged},
            "owner":{"publishToSessionLimit":summary(&session_publishes),
                "publishToByteLimit":summary(&byte_publishes),"snapshotAtByteLimitMs":ms(byte_snapshot),
                "refusals":{"1,025th session":session_refusal,"one byte past 2 MiB":byte_refusal,
                    "256 KiB + 1 frame":frame_refusal},"refusalLeftBytesUnchanged":bytes_unchanged},
        }),
    );
    Ok(())
}

/// A valid PNG padded to exactly `bytes` with one unknown ancillary chunk, distinct per `seed`.
fn padded_png(seed: u64, bytes: usize) -> TestResult<Vec<u8>> {
    let mut image = image::RgbImage::new(4, 4);
    for (index, pixel) in image.pixels_mut().enumerate() {
        let value = seed.wrapping_mul(2_654_435_761).wrapping_add(index as u64).to_be_bytes();
        *pixel = image::Rgb([value[5], value[6], value[7]]);
    }
    let mut encoded = std::io::Cursor::new(Vec::new());
    image.write_to(&mut encoded, image::ImageFormat::Png)?;
    let mut png = encoded.into_inner();
    let end = png.len() - 12;
    let data = bytes.checked_sub(png.len() + 12).ok_or("raster larger than its target")?;
    let mut chunk = Vec::with_capacity(data + 12);
    chunk.extend_from_slice(&u32::try_from(data)?.to_be_bytes());
    chunk.extend_from_slice(b"prVt");
    chunk.extend(std::iter::repeat_n(b'p', data));
    let crc = crc32(&chunk[4..]);
    chunk.extend_from_slice(&crc.to_be_bytes());
    png.splice(end..end, chunk);
    assert_eq!(png.len(), bytes);
    Ok(png)
}
fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = 0xffff_ffff_u32;
    for byte in bytes {
        crc ^= u32::from(*byte);
        for _ in 0..8 {
            crc = if crc & 1 == 1 { (crc >> 1) ^ 0xedb8_8320 } else { crc >> 1 };
        }
    }
    !crc
}
/// Prepare and store each raster through the room's editor permission, timing each step.
fn store_all(
    room: &Room,
    store: &mut AssetStore,
    rasters: impl Iterator<Item = TestResult<Vec<u8>>>,
) -> TestResult<(Vec<Duration>, Vec<Duration>)> {
    let (mut prepare, mut put) = (Vec::new(), Vec::new());
    for raster in rasters {
        let raster = raster?;
        let id = asset_id(&raster);
        let (prepared, elapsed) = timed(|| prepare_asset(&id, "image/png", raster));
        prepare.push(elapsed);
        let prepared = prepared?;
        let (receipt, elapsed) = timed(|| room.put_asset("owner", store, prepared));
        assert!(!receipt?.duplicate);
        put.push(elapsed);
    }
    Ok((prepare, put))
}
fn one_past(room: &Room, store: &mut AssetStore, seed: u64) -> TestResult<String> {
    let raster = padded_png(seed, 4096)?;
    let prepared = prepare_asset(&asset_id(&raster), "image/png", raster)?;
    Ok(refusal(room.put_asset("owner", store, prepared)))
}

#[test]
#[ignore = "opt-in native timing workload"]
fn limit_costs_assets() -> TestResult {
    let (files, room, _) = setup_profile(3, true, false)?;
    let per_asset = usize::try_from(MAX_STORED_BYTES)? / MAX_ASSETS;
    // Count and stored bytes together: 1,024 rasters of 256 KiB are exactly 256 MiB.
    let path = files.recovery().join("count");
    fs::create_dir_all(&path)?;
    let mut store = AssetStore::open(&path, room.asset_binding())?;
    let (prepare, put) = store_all(
        &room,
        &mut store,
        (0..MAX_ASSETS).map(|seed| padded_png(seed as u64, per_asset)),
    )?;
    let capacity = room.storage_capacity(&store, "owner")?.rasters;
    let count_refusal = one_past(&room, &mut store, 5000)?;
    drop(store);
    let (reopened, count_reopen) = timed(|| AssetStore::open(&path, room.asset_binding()));
    let reopened = reopened?;
    let count_after = reopened.count();
    let count_capacity = room.storage_capacity(&reopened, "owner")?.rasters;
    drop(reopened);
    fs::remove_dir_all(&path)?;

    // Stored bytes alone, with the largest rasters: 25 of 10 MiB and one of 6 MiB fill 256 MiB.
    let path = files.recovery().join("bytes");
    fs::create_dir_all(&path)?;
    let mut store = AssetStore::open(&path, room.asset_binding())?;
    let largest = usize::try_from(MAX_ASSET_BYTES)?;
    let full = usize::try_from(MAX_STORED_BYTES)? / largest;
    let last = usize::try_from(MAX_STORED_BYTES)? - full * largest;
    let sizes: Vec<usize> = std::iter::repeat_n(largest, full).chain([last]).collect();
    let (large_prepare, large_put) = store_all(
        &room,
        &mut store,
        sizes.iter().enumerate().map(|(seed, size)| padded_png(10_000 + seed as u64, *size)),
    )?;
    let byte_capacity = room.storage_capacity(&store, "owner")?.rasters;
    let byte_refusal = one_past(&room, &mut store, 20_000)?;
    drop(store);
    let reopened = AssetStore::open(&path, room.asset_binding())?;
    let byte_count_after = reopened.count();
    let byte_capacity_after = room.storage_capacity(&reopened, "owner")?.rasters;
    assert_eq!((capacity.assets_remaining, capacity.payload_bytes_remaining), (0, 0));
    assert_eq!(count_refusal, "asset store budget");
    assert_eq!((count_after, count_capacity), (MAX_ASSETS, capacity));
    assert_eq!(byte_capacity.payload_bytes_remaining, 0);
    assert_eq!(byte_refusal, "asset store budget");
    assert_eq!((byte_count_after, byte_capacity_after), (sizes.len(), byte_capacity));
    emit(
        "relay-assets",
        json!({
            "limits":{"assets":MAX_ASSETS,"storedBytes":MAX_STORED_BYTES,"assetBytes":MAX_ASSET_BYTES},
            "countAndBytes":{"rasterBytes":per_asset,"prepare":summary(&prepare),"put":summary(&put),
                "remainingAtLimit":{"assets":capacity.assets_remaining,"payloadBytes":capacity.payload_bytes_remaining},
                "refusal":{"1,025th asset":count_refusal},"reopenMs":ms(count_reopen),"reopenedAssets":count_after,
                "reopenedCapacityUnchanged":count_capacity==capacity},
            "bytesOnly":{"rasters":sizes.len(),"largestRasterBytes":largest,"lastRasterBytes":last,
                "prepare":summary(&large_prepare),"put":summary(&large_put),
                "remainingAtLimit":{"assets":byte_capacity.assets_remaining,"payloadBytes":byte_capacity.payload_bytes_remaining},
                "refusal":{"one 4,096-byte raster past 256 MiB":byte_refusal},"reopenedAssets":byte_count_after,
                "reopenedCapacityUnchanged":byte_capacity_after==byte_capacity},
            "rasterNote":"Each raster is a 4 x 4 PNG padded to its exact size with one unknown ancillary chunk, so decode is trivial and the timings are dominated by digest, record write, hard link and directory syncs.",
        }),
    );
    Ok(())
}

#[test]
#[ignore = "opt-in native timing workload"]
#[allow(clippy::too_many_lines)]
fn limit_costs_retained_log() -> TestResult {
    let target = std::env::var("BREDITOR_RELAY_LIMIT_RECORDS")
        .ok()
        .map(|value| value.parse::<u64>())
        .transpose()?
        .unwrap_or(HARD_RECORDS);
    let (files, mut room, profile) = setup_profile(3, true, false)?;
    room.grant("owner", "alice", Some(Role::Editor))?;
    let registered = room.register("alice")?;
    let lease = registered.lease.clone();
    let mut author =
        profile.join_frame("room".into(), lease.writer.clone(), &room.catchup("alice")?)?;
    let mut through = "0".to_owned();
    let admit_samples =
        |room: &mut Room, author: &mut _, through: &mut String| -> TestResult<Value> {
            let author: &mut breditor_collab_feasibility::rich_replica::RichReplica = author;
            let mut samples = Vec::new();
            for index in 0..ADMISSION_SAMPLES {
                author.apply(vec![Command::InsertText(InsertText {
                    block: "p".into(),
                    offset: 0,
                    text: format!("{index} "),
                })])?;
                let groups: Value = serde_json::from_str(
                    &author.writer_groups_guarded(&author.observe()?, through)?,
                )?;
                for group in groups["groups"].as_array().ok_or("groups")? {
                    let (outcome, elapsed) =
                        timed(|| room.admit("alice", &lease, group.as_str().unwrap_or_default()));
                    assert!(matches!(outcome?, crate::Admission::Durable(_)));
                    samples.push(elapsed);
                }
                groups["through"].as_str().ok_or("through")?.clone_into(through);
            }
            Ok(json!({"atRecord":next_sequence(room)?,"admit":summary(&samples)}))
        };
    let first = admit_samples(&mut room, &mut author, &mut through)?;
    let assets = AssetStore::open(&files.recovery(), room.asset_binding())?;
    // The room's own report of how many more records its segment can retain.
    let initial = room.storage_capacity(&assets, "owner")?.log;
    let predicted = initial.next_sequence.parse::<u64>()? + initial.retained.records_remaining;
    // Fill with the smallest durable record (an owner role change), timed per 4,096-record window.
    let mut windows = Vec::new();
    let mut window = Vec::new();
    let mut slowest = (Duration::ZERO, 0_u64);
    let mut at_supported = None;
    let mut refused = None;
    let mut role = Role::Reader;
    let started = Instant::now();
    loop {
        let sequence = next_sequence(&room)?;
        if sequence + ADMISSION_SAMPLES as u64 + 1 == SUPPORTED_GROUPS.min(target)
            && at_supported.is_none()
        {
            let capacity = room.storage_capacity(&assets, "owner")?;
            let admissions = admit_samples(&mut room, &mut author, &mut through)?;
            at_supported = Some(json!({"capacityBefore":serde_json::to_value(&capacity)?,
                "admissions":admissions,"capacityAfter":serde_json::to_value(room.storage_capacity(&assets, "owner")?)?}));
            continue;
        }
        if sequence >= target && target < HARD_RECORDS {
            break;
        }
        let (result, elapsed) = timed(|| room.grant("owner", "filler", Some(role)));
        role = if role == Role::Reader { Role::Editor } else { Role::Reader };
        match result {
            Ok(()) => {}
            Err(error) => {
                refused = Some((sequence, error));
                break;
            }
        }
        if elapsed > slowest.0 {
            slowest = (elapsed, sequence);
        }
        window.push(elapsed);
        if (sequence + 1) % 4096 == 0 {
            windows.push(json!({"throughRecord":sequence+1,"append":summary(&window)}));
            window.clear();
        }
    }
    let fill_ms = ms(started.elapsed());
    let reached = next_sequence(&room)?;
    let capacity = room.storage_capacity(&assets, "owner")?;
    let descriptor = room.log_generation_descriptor("owner")?;
    let catchup = room.catchup("owner")?;
    let mut refusals = json!({});
    if let Some((sequence, error)) = &refused {
        refusals["role change at the hard bound"] = json!({"atRecord":sequence,"code":match error {
            Error::Contract(code) => (*code).to_owned(),
            other => format!("unexpected error: {other}"),
        }});
        author.apply(vec![Command::InsertText(InsertText {
            block: "p".into(),
            offset: 0,
            text: "refused ".into(),
        })])?;
        let groups: Value =
            serde_json::from_str(&author.writer_groups_guarded(&author.observe()?, &through)?)?;
        let group = groups["groups"][0].as_str().ok_or("group")?;
        refusals["group admission at the hard bound"] =
            json!(refusal(room.admit("alice", &lease, group)));
        refusals["unchanged"] = json!(
            next_sequence(&room)? == reached
                && room.log_generation_descriptor("owner")? == descriptor
                && room.catchup("owner")? == catchup
        );
    }
    drop(room);
    let (reopened, reopen) = timed(|| Room::open_log_generations(&files.room()));
    let (room, recovery) = reopened?;
    let exact = recovery.truncated_bytes == 0
        && room.log_generation_descriptor("owner")? == descriptor
        && room.catchup("owner")? == catchup
        && room.storage_capacity(&assets, "owner")? == capacity;
    emit(
        "retained-log",
        json!({
            "limits":{"supportedGroups":SUPPORTED_GROUPS,"supportedBytes":400*1024*1024,
                "hardRecords":HARD_RECORDS,"hardWalBytes":512*1024*1024,"recordsPerGeneration":4096,"generations":64},
            "targetRecords":target,"reachedRecords":reached,"hardBoundReached":refused.is_some(),
            "reportedRetainedRecords":{"atRecord":initial.next_sequence,"recordsRemaining":initial.retained.records_remaining,"total":predicted},
            "firstAdmissions":first,"atSupportedGroups":at_supported,
            "fill":{"totalMs":fill_ms,"windows":windows,"slowestAppend":{"ms":ms(slowest.0),"atRecord":slowest.1}},
            "capacityAtEnd":serde_json::to_value(&capacity)?,"sealedGenerations":descriptor.sealed,
            "refusals":refusals,"reopenMs":ms(reopen),"reopenedAtLastDurableCut":exact,
        }),
    );
    if refused.is_some() {
        // The refusal comes exactly where the room's own capacity report said it would.
        assert_eq!(reached, predicted);
        assert_eq!(capacity.log.retained.records_remaining, 0);
        let code = refusals["role change at the hard bound"]["code"].clone();
        assert!(
            code == json!("physical log retained lifetime budget")
                || code == json!("physical rotation generation or capacity"),
            "{code}"
        );
        assert_eq!(refusals["group admission at the hard bound"], code);
        assert_eq!(refusals["unchanged"], json!(true));
    }
    assert!(exact);
    Ok(())
}
