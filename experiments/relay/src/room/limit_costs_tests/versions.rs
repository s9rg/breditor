//! Opt-in native workloads at the relay version catalog limits (`docs/SUPPORTED_HISTORY_LIMITS.md`,
//! Relay): 1,024 versions, and the 64 MiB catalog with packets of at most 4 MiB. Each publishes up
//! to the limit, checks the typed refusal one past it, checks that the refusal appended nothing and
//! left the catalog unchanged, and reopens the room at its last durable cut with the same catalog
//! and the same refusal.
//!
//! ```sh
//! cd experiments/relay
//! cargo test --release --lib limit_costs_version -- --ignored --nocapture --test-threads=1
//! ```
use super::{TestResult, emit, ms, next_sequence, refusal, summary, timed};
use crate::{
    AtomicTransportProfile, DocumentVersionAdmission, DocumentVersionsCursor, Role, Room,
    ServerLogGenerationOptions, room::log_generations::tests::Files,
};
use breditor_collab_feasibility::{
    review::ReviewPrincipalId,
    rich_replica::{RichReplica, SharedRichProfile},
};
use serde_json::{Value, json};
use std::time::Duration;

const MAX_VERSIONS: usize = 1024;
const MAX_PACKET_BYTES: usize = 4 * 1024 * 1024;
const MAX_CATALOG_BYTES: usize = 64 * 1024 * 1024;
/// UTF-8 text in the bytes workload's one seeded paragraph. Every reader joins a relay room through
/// one full-state catch-up frame whose engine payload is bounded at 1 MiB, and the room refuses a
/// group whose state could no longer be exported that way, so a room's document (and so a version
/// packet captured from it) stays under about 1 MiB: the 4 MiB packet bound is checked with a
/// padded packet, and the 64 MiB catalog bound is reached by the number of ~1 MiB packets.
const SEED_TEXT_BYTES: usize = 960_000;

/// A generation-log room with its catalog enabled and `alice` granted as an editor, plus her
/// (unregistered, read-only) replica. With `large`, the document has one more paragraph of
/// `SEED_TEXT_BYTES`.
fn catalog_room(large: bool) -> TestResult<(Files, Room, RichReplica)> {
    let files = Files::new()?;
    let configuration = json!({"format":"breditor/shared-rich-profile","formatVersion":3,
        "schema":{"name":"example/version-catalog-limits","version":1},"extensions":[]})
    .to_string();
    let profile = SharedRichProfile::from_standard_configuration_json_v3(&configuration)?;
    let mut fixture: Value = serde_json::from_str(include_str!(
        "../../../../../crates/breditor-core/tests/fixtures/rich-local-root.json"
    ))?;
    if large {
        fixture["children"].as_array_mut().ok_or("root children")?.push(json!({"kind":"element",
            "type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":"catalog"},
            "children":[{"kind":"text","text":"catalog ".repeat(SEED_TEXT_BYTES / 8),"formats":[]}]}));
    }
    let document = json!({"format":"breditor/document","formatVersion":2,
        "schema":{"name":"example/version-catalog-limits","version":1},
        "schemaFingerprint":profile.schema().fingerprint().to_string(),"root":fixture})
    .to_string();
    let mut room = Room::create_log_generations(
        &files.room(),
        &configuration,
        &document,
        "owner",
        AtomicTransportProfile::LayoutV3 { standard_inline_v1: true },
        &ServerLogGenerationOptions { root: "root".into(), active: "one".into() },
    )?;
    room.enable_document_versions("owner")?;
    room.grant("owner", "alice", Some(Role::Editor))?;
    let catchup = room.catchup("alice")?;
    let author = profile.join_frame("room".into(), "900".into(), &catchup)?;
    Ok((files, room, author))
}

fn capture(author: &RichReplica, index: usize) -> TestResult<String> {
    Ok(author.capture_document_version_guarded(
        &author.observe()?,
        &format!("Limit version {index:04}"),
        ReviewPrincipalId::try_new("alice")?,
        &(1_792_200_000_000_u64 + index as u64).to_string(),
    )?)
}

/// Every catalog entry, paged from the start, as JSON.
fn catalog(room: &Room) -> TestResult<Vec<Value>> {
    let mut entries = Vec::new();
    let mut cursor: Option<DocumentVersionsCursor> = None;
    loop {
        let page = room.document_versions_page("owner", cursor.as_ref())?;
        for entry in &page.entries {
            entries.push(serde_json::to_value(entry)?);
        }
        if !page.more {
            return Ok(entries);
        }
        cursor = Some(page.cursor);
    }
}

fn publish(room: &mut Room, packet: &str) -> TestResult<Duration> {
    let (result, elapsed) = timed(|| room.publish_document_version("alice", packet));
    match result? {
        DocumentVersionAdmission::Durable(durable) if !durable.duplicate => Ok(elapsed),
        _ => Err("expected a new durable version".into()),
    }
}

/// The catalog, log position and refusals after a reopen, compared with the state before it.
fn reopen_check(
    files: &Files,
    before: (u64, &[Value]),
    past: &[(&str, &str)],
) -> TestResult<(Value, f64)> {
    let (reopened, reopen) = timed(|| Room::open_log_generations(&files.room()));
    let (mut room, recovery) = reopened?;
    let exact = recovery.truncated_bytes == 0
        && next_sequence(&room)? == before.0
        && catalog(&room)? == before.1;
    let mut refusals = serde_json::Map::new();
    for (name, packet) in past {
        refusals
            .insert((*name).into(), json!(refusal(room.publish_document_version("alice", packet))));
    }
    let unchanged = next_sequence(&room)? == before.0 && catalog(&room)? == before.1;
    Ok((
        json!({"reopenedAtLastDurableCut":exact,"refusalsAfterReopen":refusals,
            "refusalsAfterReopenAppendedNothing":unchanged}),
        ms(reopen),
    ))
}

#[test]
#[ignore = "opt-in native timing workload"]
fn limit_costs_version_catalog_count() -> TestResult {
    let (files, mut room, author) = catalog_room(false)?;
    let packets =
        (0..=MAX_VERSIONS).map(|index| capture(&author, index)).collect::<TestResult<Vec<_>>>()?;
    let mut publishes = Vec::new();
    for packet in &packets[..MAX_VERSIONS] {
        publishes.push(publish(&mut room, packet)?);
    }
    let (sequence, entries) = (next_sequence(&room)?, catalog(&room)?);
    let one_past = refusal(room.publish_document_version("alice", &packets[MAX_VERSIONS]));
    // An exact retry of an accepted version is not a new version and stays admitted.
    let retry = matches!(
        room.publish_document_version("alice", &packets[0])?,
        DocumentVersionAdmission::Durable(durable) if durable.duplicate
    );
    let unchanged = next_sequence(&room)? == sequence && catalog(&room)? == entries;
    drop(room);
    let (reopened, reopen_ms) =
        reopen_check(&files, (sequence, &entries), &[("1,025th version", &packets[MAX_VERSIONS])])?;
    let bytes: usize = packets[..MAX_VERSIONS].iter().map(String::len).sum();
    assert_eq!(entries.len(), MAX_VERSIONS);
    assert_eq!(one_past, "version catalog budget");
    assert!(retry && unchanged);
    assert_eq!(reopened["reopenedAtLastDurableCut"], json!(true));
    assert_eq!(reopened["refusalsAfterReopen"]["1,025th version"], json!(one_past));
    assert_eq!(reopened["refusalsAfterReopenAppendedNothing"], json!(true));
    emit(
        "version-catalog-count",
        json!({
            "limits":{"versions":MAX_VERSIONS,"catalogBytes":MAX_CATALOG_BYTES},
            "catalogEntries":entries.len(),"catalogPacketBytes":bytes,
            "packetBytes":packets[0].len(),
            "publishToLimit":summary(&publishes),
            "publishFirst64":summary(&publishes[..64]),
            "publishLast64":summary(&publishes[MAX_VERSIONS-64..]),
            "refusals":{"1,025th version":one_past},
            "exactRetryOfAcceptedVersionAdmitted":retry,
            "refusalsAppendedNothing":unchanged,
            "reopenMs":reopen_ms,
            "reopen":reopened,
        }),
    );
    Ok(())
}

#[test]
#[ignore = "opt-in native timing workload"]
fn limit_costs_version_catalog_bytes() -> TestResult {
    let (files, mut room, author) = catalog_room(true)?;
    let catchup_bytes = room.catchup("owner")?.len();
    let first = capture(&author, 0)?;
    let per_packet = first.len();
    let fits = MAX_CATALOG_BYTES / per_packet;
    assert!(per_packet <= MAX_PACKET_BYTES && fits * per_packet + per_packet > MAX_CATALOG_BYTES);
    let packets = std::iter::once(Ok(first))
        .chain((1..=fits).map(|index| capture(&author, index)))
        .collect::<TestResult<Vec<_>>>()?;
    assert!(packets.iter().all(|packet| packet.len() == per_packet));
    let mut publishes = Vec::new();
    for packet in &packets[..fits] {
        publishes.push(publish(&mut room, packet)?);
    }
    let used = fits * per_packet;
    let (sequence, entries) = (next_sequence(&room)?, catalog(&room)?);
    let one_past = refusal(room.publish_document_version("alice", &packets[fits]));
    // One packet past 4 MiB, refused before it is decoded: the same version padded with outer
    // JSON whitespace (an exact packet's outer whitespace is otherwise not significant).
    let oversized = format!("{}{}", packets[fits], " ".repeat(MAX_PACKET_BYTES + 1 - per_packet));
    assert_eq!(oversized.len(), MAX_PACKET_BYTES + 1);
    let packet_refusal = refusal(room.publish_document_version("alice", &oversized));
    let unchanged = next_sequence(&room)? == sequence && catalog(&room)? == entries;
    drop(room);
    let (reopened, reopen_ms) = reopen_check(
        &files,
        (sequence, &entries),
        &[("version past 64 MiB", &packets[fits]), ("packet past 4 MiB", &oversized)],
    )?;
    assert_eq!(entries.len(), fits);
    assert_eq!(one_past, "version catalog budget");
    assert_eq!(packet_refusal, "version packet byte budget");
    assert!(unchanged);
    assert_eq!(reopened["reopenedAtLastDurableCut"], json!(true));
    assert_eq!(reopened["refusalsAfterReopen"]["version past 64 MiB"], json!(one_past));
    assert_eq!(reopened["refusalsAfterReopen"]["packet past 4 MiB"], json!(packet_refusal));
    assert_eq!(reopened["refusalsAfterReopenAppendedNothing"], json!(true));
    emit(
        "version-catalog-bytes",
        json!({
            "limits":{"versions":MAX_VERSIONS,"packetBytes":MAX_PACKET_BYTES,"catalogBytes":MAX_CATALOG_BYTES},
            "seedTextBytes":SEED_TEXT_BYTES,"catchupFrameBytes":catchup_bytes,
            "packetBytes":per_packet,"catalogEntries":entries.len(),"catalogPacketBytes":used,
            "catalogBytesRemaining":MAX_CATALOG_BYTES-used,
            "publishToLimit":summary(&publishes),
            "refusals":{"version past 64 MiB":one_past,"packet past 4 MiB":packet_refusal},
            "refusalsAppendedNothing":unchanged,
            "reopenMs":reopen_ms,
            "reopen":reopened,
        }),
    );
    Ok(())
}
