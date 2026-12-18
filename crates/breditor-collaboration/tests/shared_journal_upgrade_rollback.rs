//! Shared journal upgrade and rollback across the V3 → V4 boundary (tests only).
//!
//! Upgrade has two meanings, and both are covered here:
//! - **Runtime upgrade.** A journal written by an older runtime for the same language opens
//!   byte-for-byte in the current runtime, keeps its history, and stays in its journal family
//!   after new edits. Fixtures: the first shared layout (V3, journal 14) SDK capture and the
//!   pre-unwrap-marker V4 (journal 15) capture. This is the native counterpart of the installed
//!   check `scripts/fixtures/editor-consumer/historical-shared-layout-reader.mjs`.
//! - **Language change.** No reader migrates another language's journal, and there is no
//!   migration route. What a host can do is seed a new room from the visible document under the
//!   other profile: it starts with no history, and the target refuses nodes it lacks.
//!
//! Rollback of the runtime (a newer journal read by an older reader) cannot run here without a
//! pinned historical build, so it is covered by its mechanism: the current reader must refuse
//! the shapes a future runtime would write (a newer journal version, unknown fields) the same
//! way older readers refused `lowering` entries, without poisoning the profile. The packaged
//! rollback into the pinned f715175 SDK runs in `scripts/probe-pinned-shared-input-rules.mjs`;
//! this file also replays that SDK's input-rule journals natively.
use breditor_collaboration::rich_replica::{
    Command, RichReplica, SharedRichProfile, actions::InsertText,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const V3_PROFILE: &str = include_str!("fixtures/shared-v3-first-sdk/profile.json");
const V3_CAPTURE: &str = include_str!("fixtures/shared-v3-first-sdk/journal.json");
const V4_PROFILE: &str = include_str!("fixtures/shared-unwrap-pre-marker/profile.json");
const V4_JOURNAL: &str = include_str!("fixtures/shared-unwrap-pre-marker/journal.json");
const V4_ROOM: &str = "room";
const INPUT_RULE_CAPTURE: &str = include_str!("fixtures/shared-input-rules-f715175/journal.json");

fn sha256(text: &str) -> String {
    use std::fmt::Write as _;
    Sha256::digest(text.as_bytes()).iter().fold(String::new(), |mut hex, byte| {
        let _ = write!(hex, "{byte:02x}");
        hex
    })
}
fn v3() -> Result<SharedRichProfile> {
    Ok(SharedRichProfile::from_standard_configuration_json_v3(V3_PROFILE)?)
}
fn v3_as(format_version: u64) -> Result<Value> {
    let mut configuration: Value = serde_json::from_str(V3_PROFILE)?;
    configuration["formatVersion"] = json!(format_version);
    Ok(configuration)
}
fn v4() -> Result<SharedRichProfile> {
    Ok(SharedRichProfile::from_standard_configuration_json_v4(V4_PROFILE)?)
}
/// The V3 capture: room, journal bytes and the producer's recorded history steps.
struct Capture {
    room: String,
    saved: String,
    history: Vec<(String, String)>,
}
fn v3_capture() -> Result<Capture> {
    let capture: Value = serde_json::from_str(V3_CAPTURE)?;
    let text = |value: &Value, what: &str| -> Result<String> {
        Ok(value.as_str().ok_or_else(|| format!("missing {what}"))?.to_owned())
    };
    let history = capture["history"]
        .as_array()
        .ok_or("missing history")?
        .iter()
        .map(|step| Ok((text(&step["command"], "command")?, text(&step["sha256"], "sha256")?)))
        .collect::<Result<Vec<_>>>()?;
    Ok(Capture {
        room: text(&capture["room"], "room")?,
        saved: text(&capture["checkpoint"], "checkpoint")?,
        history,
    })
}
fn v4_journal() -> Result<&'static str> {
    Ok(V4_JOURNAL.strip_suffix('\n').ok_or("expected the terminal LF")?)
}
fn journal_version(journal: &str) -> Result<u64> {
    Ok(serde_json::from_str::<Value>(journal)?["version"]
        .as_u64()
        .ok_or("missing journal version")?)
}
fn texts(owner: &RichReplica) -> Result<Vec<String>> {
    let document: Value = serde_json::from_str(owner.document_json())?;
    let blocks = document["root"]["children"].as_array().ok_or("missing blocks")?;
    Ok(blocks
        .iter()
        .map(|block| {
            block["children"].as_array().map_or_else(String::new, |runs| {
                runs.iter().filter_map(|run| run["text"].as_str()).collect::<String>()
            })
        })
        .collect())
}
/// The layout fields the two V3 writers set, which must survive every runtime step.
fn assert_v3_layout(owner: &RichReplica, summary_layout: bool) -> Result {
    let document: Value = serde_json::from_str(owner.document_json())?;
    let blocks = &document["root"]["children"];
    let mut summary = json!({"breditor/block-id": "summary"});
    if summary_layout {
        summary["breditor/block-align"] = json!(3);
        summary["breditor/block-direction"] = json!(2);
        summary["breditor/block-indent"] = json!(3);
        summary["breditor/line-height-percent"] = json!(150);
    }
    assert_eq!(blocks[0]["properties"], summary);
    assert_eq!(
        blocks[1]["properties"],
        json!({"breditor/block-id": "peer", "breditor/block-align": 2, "breditor/line-height-percent": 200})
    );
    Ok(())
}
fn refusal(result: std::result::Result<RichReplica, impl std::fmt::Display>) -> Result<String> {
    match result {
        Ok(_) => Err("expected a refusal, but the journal opened".into()),
        Err(error) => Ok(error.to_string()),
    }
}

#[test]
fn runtime_upgrade_reopens_the_first_v3_sdk_journal_and_matches_its_producer_history() -> Result {
    let Capture { room, saved, history } = v3_capture()?;
    // Pin the retained capture itself, so a fixture regenerated by the current runtime (whose
    // recorded hashes would then trivially match) cannot pass as the original V3 SDK output.
    assert_eq!(
        sha256(V3_CAPTURE),
        "523503c789139c403b819ba58ff7311cc7e39ed1dc92530468b7988a0aba167b"
    );
    let commands: Vec<&str> = history.iter().map(|(command, _)| command.as_str()).collect();
    assert_eq!(commands, ["redo", "undo", "undo", "redo", "redo"]);
    let profile = v3()?;
    let mut owner = profile.restore(&room, &saved)?;
    assert_eq!(
        owner.checkpoint()?,
        saved,
        "the current runtime must not rewrite an untouched journal"
    );
    assert_eq!(journal_version(&saved)?, 14);
    assert_eq!(texts(&owner)?, ["north!", "visible"]);
    assert_v3_layout(&owner, false)?;
    assert_eq!((owner.undo_count(), owner.redo_count()), (1, 1));

    // Each step reopens the saved bytes, as an upgraded application would, and must reproduce
    // the exact checkpoint the original V3 SDK recorded for the same step.
    let layouts = [true, false, false, false, true];
    let depths = [(2, 0), (1, 1), (0, 2), (1, 1), (2, 0)];
    for (index, (command, expected)) in history.iter().enumerate() {
        let moved = if command == "redo" { owner.redo()? } else { owner.undo()? };
        assert!(moved, "{command} at step {index}");
        let checkpoint = owner.checkpoint()?;
        assert_eq!(
            sha256(&checkpoint),
            *expected,
            "{command} at step {index} diverged from the V3 producer"
        );
        owner = profile.restore(&room, &checkpoint)?;
        assert_eq!(owner.checkpoint()?, checkpoint);
        assert_eq!((owner.undo_count(), owner.redo_count()), depths[index]);
        assert_v3_layout(&owner, layouts[index])?;
    }

    // A new edit after the upgrade stays in the V3 journal family and keeps the old history.
    assert!(owner.apply(vec![Command::InsertText(InsertText {
        block: "summary".into(),
        offset: 6,
        text: "?".into()
    })])?);
    let future = owner.checkpoint()?;
    assert_eq!(
        journal_version(&future)?,
        14,
        "an upgraded runtime must not move a V3 room to another journal version"
    );
    let mut reopened = profile.restore(&room, &future)?;
    assert_eq!(reopened.checkpoint()?, future);
    assert_eq!(texts(&reopened)?, ["north!?", "visible"]);
    assert_eq!(reopened.undo_count(), 3);
    assert!(reopened.undo()?);
    assert_eq!(texts(&reopened)?, ["north!", "visible"]);
    assert_v3_layout(&reopened, true)?;
    Ok(())
}

#[test]
fn no_reader_migrates_another_languages_journal_in_either_direction() -> Result {
    let Capture { room, saved, .. } = v3_capture()?;
    let v4_saved = v4_journal()?;
    let (v3_reader, v4_reader) = (v3()?, v4()?);
    let older = SharedRichProfile::from_standard_configuration_json_v2(&v3_as(2)?.to_string())?;
    let v3_shape_as_v4 =
        SharedRichProfile::from_standard_configuration_json_v4(&v3_as(4)?.to_string())?;
    let mut v4_shape: Value = serde_json::from_str(V4_PROFILE)?;
    v4_shape["formatVersion"] = json!(3);
    let v4_shape_as_v3 =
        SharedRichProfile::from_standard_configuration_json_v3(&v4_shape.to_string())?;
    for (label, outcome) in [
        // Upgrade: a V4 reader (same room, same schema name and version) refuses the V3 journal.
        ("V3 journal under V4", refusal(v3_shape_as_v4.restore(&room, &saved))?),
        // Downgrade of the reader: V2 refuses V3, and V3 refuses a V4 journal.
        ("V3 journal under V2", refusal(older.restore(&room, &saved))?),
        ("V4 journal under V3", refusal(v4_shape_as_v3.restore(V4_ROOM, v4_saved))?),
    ] {
        assert!(outcome.contains("rich replica journal version"), "{label}: {outcome}");
    }
    // The correct readers, created before the refusals, still open the same bytes exactly.
    assert_eq!(v3_reader.restore(&room, &saved)?.checkpoint()?, saved);
    assert_eq!(v4_reader.restore(V4_ROOM, v4_saved)?.checkpoint()?, v4_saved);
    Ok(())
}

/// Rebind a document's root to another profile's schema: a host-side re-seed, not a migration API.
fn rebind(document: &str, profile: &SharedRichProfile) -> Result<String> {
    let mut value: Value = serde_json::from_str(document)?;
    let schema = profile.schema();
    value["schema"] =
        json!({"name": schema.id().name().as_str(), "version": schema.id().version().get()});
    value["schemaFingerprint"] = json!(schema.fingerprint().to_string());
    Ok(value.to_string())
}

#[test]
fn a_v4_room_can_be_seeded_from_v3_content_but_never_from_its_journal() -> Result {
    let Capture { room, saved, .. } = v3_capture()?;
    let source = v3()?.restore(&room, &saved)?;
    let target = SharedRichProfile::from_standard_configuration_json_v4(&v3_as(4)?.to_string())?;
    assert_ne!(v3()?.schema().fingerprint(), target.schema().fingerprint());

    // The V3 document does not open under V4 as-is: its fingerprint names V3.
    let as_saved = target
        .create(source.document_json(), "303".into())
        .err()
        .ok_or("V4 admitted a V3-bound document")?;
    assert!(as_saved.to_string().contains("rich replica schema admission"), "{as_saved}");

    let upgraded = target.create(&rebind(source.document_json(), &target)?, "303".into())?;
    let before: Value = serde_json::from_str(source.document_json())?;
    let after: Value = serde_json::from_str(upgraded.document_json())?;
    assert_eq!(
        after["root"], before["root"],
        "V4 must hold every V3 node and layout field unchanged"
    );
    let journal = upgraded.checkpoint()?;
    assert_eq!(journal_version(&journal)?, 15);

    // The upgraded room's journal is V4-only: the V3 reader refuses it, the V4 reader reopens it.
    let room_v4 =
        serde_json::from_str::<Value>(&journal)?["document"].as_str().ok_or("room")?.to_owned();
    let refused = refusal(v3()?.restore(&room_v4, &journal))?;
    assert!(refused.contains("rich replica journal version"), "{refused}");
    assert_eq!(target.restore(&room_v4, &journal)?.checkpoint()?, journal);
    Ok(())
}

#[test]
fn seeding_v3_from_v4_content_refuses_v4_only_nodes_instead_of_dropping_them() -> Result {
    let Capture { room, saved, .. } = v3_capture()?;
    let v4_profile =
        SharedRichProfile::from_standard_configuration_json_v4(&v3_as(4)?.to_string())?;
    let v3_profile = v3()?;
    let source = v3_profile.restore(&room, &saved)?;
    let upgraded =
        v4_profile.create(&rebind(source.document_json(), &v4_profile)?, "303".into())?;

    // Content that uses only V3 nodes and fields goes back to V3 unchanged.
    let rolled_back =
        v3_profile.create(&rebind(upgraded.document_json(), &v3_profile)?, "404".into())?;
    let original: Value = serde_json::from_str(source.document_json())?;
    assert_eq!(
        serde_json::from_str::<Value>(rolled_back.document_json())?["root"],
        original["root"]
    );

    // Once a V4-only node exists, V3 refuses the whole document instead of dropping the node.
    let mut with_page_break: Value = serde_json::from_str(upgraded.document_json())?;
    with_page_break["root"]["children"].as_array_mut().ok_or("children")?.push(
        json!({"kind": "element", "type": "breditor/page-break", "entityId": null, "properties": {"breditor/block-id": "pb"}, "children": []}),
    );
    let v4_only = rebind(&with_page_break.to_string(), &v4_profile)?;
    assert!(v4_profile.create(&v4_only, "505".into()).is_ok(), "the page break is valid V4");
    let refused = v3_profile
        .create(&rebind(&v4_only, &v3_profile)?, "606".into())
        .err()
        .ok_or("V3 admitted a page break")?;
    assert!(refused.to_string().contains("rich replica schema admission"), "{refused}");
    Ok(())
}

/// A future runtime's journal, as an older reader would receive it after a rollback.
/// Unknown fields and kinds fail as an invalid envelope (the reader denies unknown fields), which
/// is how pre-marker readers refuse a journal whose entries carry `lowering`.
fn future_shapes(journal: &str) -> Result<Vec<(&'static str, String)>> {
    let original: Value = serde_json::from_str(journal)?;
    let mut newer_version = original.clone();
    newer_version["version"] = json!(original["version"].as_u64().ok_or("version")? + 1);
    let mut top_level = original.clone();
    top_level["futureField"] = json!(true);
    let mut entry_field = original.clone();
    entry_field["entries"][0]["futureField"] = json!({"kind": "unknown"});
    let mut entry_kind = original.clone();
    entry_kind["entries"][0]["kind"] = json!("future-kind");
    let mut missing = original;
    missing.as_object_mut().ok_or("journal object")?.remove("publication");
    Ok(vec![
        ("newer journal version", newer_version.to_string()),
        ("unknown top-level field", top_level.to_string()),
        ("unknown entry field", entry_field.to_string()),
        ("unknown entry kind", entry_kind.to_string()),
        ("missing required field", missing.to_string()),
    ])
}

#[test]
fn runtime_rollback_shapes_are_refused_whole_and_leave_the_reader_usable() -> Result {
    let Capture { room, saved, .. } = v3_capture()?;
    let v4_saved = v4_journal()?;
    for (language, profile, room, journal) in
        [("V3", v3()?, room.as_str(), saved.as_str()), ("V4", v4()?, V4_ROOM, v4_saved)]
    {
        assert!(
            serde_json::from_str::<Value>(journal)?["entries"]
                .as_array()
                .is_some_and(|entries| !entries.is_empty())
        );
        for (shape, bytes) in future_shapes(journal)? {
            let refused = refusal(profile.restore(room, &bytes))?;
            let expected = if shape == "newer journal version" {
                "rich replica journal version"
            } else {
                "invalid JSON envelope"
            };
            assert!(refused.contains(expected), "{language} {shape}: {refused}");
            // The refusal is not sticky: the same profile still opens the original bytes exactly.
            assert_eq!(
                profile.restore(room, journal)?.checkpoint()?,
                journal,
                "{language} after {shape}"
            );
        }
    }
    Ok(())
}

#[test]
fn runtime_upgrade_replays_the_pinned_f715175_input_rule_journals_byte_for_byte() -> Result {
    // Pin the capture so a fixture regenerated by the current runtime cannot pass as f715175 output.
    assert_eq!(
        sha256(INPUT_RULE_CAPTURE),
        "a2abc0824f5fc931f569367a01e3df36e40138f85398ac5e914dcf84089a0ca8"
    );
    let capture: Value = serde_json::from_str(INPUT_RULE_CAPTURE)?;
    assert_eq!(capture["producer"]["commit"], "f715175d97f20d5fa1048f8303c7199215038d81");
    assert_eq!(capture["rules"], json!(["markdown-v1", "autolink-v1"]));
    let profile = v3()?;
    let field = |value: &Value, what: &str| -> Result<String> {
        Ok(value.as_str().ok_or_else(|| format!("missing {what}"))?.to_owned())
    };
    let explicit_room = field(&capture["layoutFixture"]["room"], "explicit room")?;
    let typing_room = field(&capture["typing"]["room"], "typing room")?;
    for (kind, room) in [("explicit", explicit_room), ("typing", typing_room)] {
        let typing = kind == "typing";
        let open = |journal: &str| {
            if typing {
                profile.restore_typing(&room, journal)
            } else {
                profile.restore(&room, journal)
            }
        };
        let save = |owner: &RichReplica| {
            if typing { owner.typing_checkpoint() } else { owner.checkpoint() }
        };
        let recorded = &capture[kind];
        let saved = field(&recorded["checkpoint"], "checkpoint")?;
        let mut owner = open(&saved)?;
        assert_eq!(save(&owner)?, saved, "{kind}: an untouched journal must not be rewritten");
        assert_eq!(
            (owner.undo_count() as u64, owner.redo_count() as u64),
            (
                recorded["undoDepth"].as_u64().ok_or("missing undo depth")?,
                recorded["redoDepth"].as_u64().ok_or("missing redo depth")?
            )
        );
        assert_eq!(sha256(owner.document_json()), field(&recorded["documentSha256"], "document")?);
        let history = recorded["history"].as_array().ok_or("missing history")?;
        assert_eq!(history.len(), 5);
        for (index, step) in history.iter().enumerate() {
            let command = field(&step["command"], "command")?;
            let moved = if command == "redo" { owner.redo()? } else { owner.undo()? };
            assert!(moved, "{kind}: {command} at step {index}");
            let checkpoint = save(&owner)?;
            assert_eq!(
                sha256(&checkpoint),
                field(&step["sha256"], "sha256")?,
                "{kind}: {command} at step {index} diverged from the f715175 producer"
            );
            owner = open(&checkpoint)?;
            assert_eq!(save(&owner)?, checkpoint);
        }
    }
    // The pinned journals stay bound to their history policy and language.
    let explicit = field(&capture["explicit"]["checkpoint"], "explicit checkpoint")?;
    let room = field(&capture["layoutFixture"]["room"], "explicit room")?;
    assert!(refusal(profile.restore_typing(&room, &explicit))?.contains("invalid JSON envelope"));
    let newer = SharedRichProfile::from_standard_configuration_json_v4(&v3_as(4)?.to_string())?;
    assert!(refusal(newer.restore(&room, &explicit))?.contains("rich replica journal version"));
    Ok(())
}
