//! Authenticated-origin atomic relay admission, independent of socket or disk acknowledgements.
use breditor_collaboration::{
    anchor::Affinity,
    rich_replica::{
        Command, RichReplica, SharedRichProfile, WriterGroupPreparation,
        actions::{InsertText, ResizeColumn, SetImageAlt},
        selection::{Selection, TextPoint},
    },
};
use loro::{EncodedBlobMode, LoroDoc};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::fmt::Write;
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;
const A: &str = "9007199254740993";
const B: &str = "9007199254740995";
#[test]
fn retained_v2_receipts_prove_old_foreign_ranges_without_importing_or_owning_history() -> Result {
    use breditor_collaboration::rich_replica::{
        WriterDependency, WriterReceipt, WriterReceiptRetention,
    };
    let (_, _, mut server, mut a, mut b) = room()?;
    a.apply(vec![insert("p", "Accepted 日本 🙂 ")])?;
    let first: Value = serde_json::from_str(&a.writer_groups_v2_guarded(&a.observe()?, "0")?)?;
    let group = first["groups"][0].as_str().ok_or("V2 group")?;
    let WriterGroupPreparation::Prepared(prepared) = server.prepare_writer_group_v2(A, group)?
    else {
        return Err("prepared group".into());
    };
    let receipt = prepared.receipt().clone();
    let original: Value = batch(&a, "0")?;
    let WriterGroupPreparation::Prepared(old) =
        server.prepare_writer_group(A, original["groups"][0].as_str().ok_or("old group")?)?
    else {
        return Err("old prepared group".into());
    };
    let original_receipt = old.receipt().clone();
    drop(old);
    let before = b.checkpoint()?;
    let observed = b.observe()?;
    assert_eq!(
        b.retained_writer_receipt_v2(&receipt)?,
        WriterReceiptRetention::Pending {
            missing: WriterDependency { writer: A.into(), counter: receipt.through.clone() },
        }
    );
    assert_eq!(b.checkpoint()?, before);
    b.check(&observed)?;
    server.commit_writer_group(*prepared)?;
    b.receive_frame(&server.update_frame()?)?;
    assert_eq!(
        b.retained_writer_receipt_v2(&receipt)?,
        WriterReceiptRetention::Verified { receipt: receipt.clone() }
    );
    assert_eq!(b.undo_count(), 0);
    let from = a.writer_clock_v2(A)?.through;
    a.apply(vec![insert("caption", "Later same-author edit ")])?;
    let second: Value = serde_json::from_str(&a.writer_groups_v2_guarded(&a.observe()?, &from)?)?;
    let WriterGroupPreparation::Prepared(prepared) =
        server.prepare_writer_group_v2(A, second["groups"][0].as_str().ok_or("second group")?)?
    else {
        return Err("second prepared".into());
    };
    server.commit_writer_group(*prepared)?;
    b.receive_frame(&server.update_frame()?)?;
    assert_ne!(b.writer_clock_v2(A)?.through, receipt.through);
    let before = (b.checkpoint()?, b.update_frame()?, b.document_json().to_owned());
    let observed = b.observe()?;
    assert_eq!(
        b.retained_writer_receipt_v2(&receipt)?,
        WriterReceiptRetention::Verified { receipt: receipt.clone() }
    );
    assert!(
        b.retained_writer_receipt_v2(&original_receipt).is_err(),
        "V1 digests are not V2 proof"
    );
    for variant in 0..7 {
        let mut altered = receipt.clone();
        match variant {
            0 => altered.from = altered.through.clone(),
            1 => altered.from = "00".into(),
            2 => altered.through = "01".into(),
            3 => {
                altered.prefix_digest =
                    "sha256:ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"
                        .into();
            }
            4 => {
                altered.group_digest =
                    "sha256:ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"
                        .into();
            }
            5 => altered.writer = "0".into(),
            _ => altered.group_digest = "not a digest".into(),
        }
        assert!(b.retained_writer_receipt_v2(&altered).is_err(), "variant {variant}");
    }
    let mut extra = serde_json::to_value(&receipt)?;
    extra["principal"] = json!("claimed authority");
    assert!(serde_json::from_value::<WriterReceipt>(extra).is_err());
    assert_eq!((b.checkpoint()?, b.update_frame()?, b.document_json().to_owned()), before);
    b.check(&observed)?;
    assert_eq!(b.undo_count(), 0);
    Ok(())
}
fn room() -> Result<(SharedRichProfile, String, RichReplica, RichReplica, RichReplica)> {
    let profile = SharedRichProfile::from_configuration_json(
        r#"{"format":"breditor/shared-rich-profile","formatVersion":1,"schema":{"name":"example/relay-groups","version":1},"extensions":[]}"#,
    )?;
    let root: Value = serde_json::from_str(include_str!(
        "../../../crates/breditor-core/tests/fixtures/rich-local-root.json"
    ))?;
    let input=json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/relay-groups","version":1},"schemaFingerprint":profile.schema().fingerprint().to_string(),"root":root}).to_string();
    let server = profile.create(&input, "1".into())?;
    let a = profile.join_frame("room".into(), A.into(), &server.update_frame()?)?;
    let b = profile.join_frame("room".into(), B.into(), &server.update_frame()?)?;
    Ok((profile, input, server, a, b))
}
fn insert(block: &str, text: &str) -> Command {
    Command::InsertText(InsertText { block: block.into(), offset: 0, text: text.into() })
}
fn batch(owner: &RichReplica, from: &str) -> Result<Value> {
    Ok(serde_json::from_str(&owner.writer_groups_guarded(&owner.observe()?, from)?)?)
}
fn groups(owner: &RichReplica, from: &str) -> Result<Vec<String>> {
    Ok(batch(owner, from)?["groups"]
        .as_array()
        .ok_or("groups")?
        .iter()
        .map(|v| v.as_str().map(str::to_owned).ok_or("group"))
        .collect::<std::result::Result<_, _>>()?)
}
fn commit(server: &mut RichReplica, writer: &str, input: &str) -> Result {
    let before = server.checkpoint()?;
    match server.prepare_writer_group(writer, input)? {
        WriterGroupPreparation::Prepared(p) => {
            assert_eq!(server.checkpoint()?, before);
            let checkpoint = p.checkpoint()?;
            let document = p.document_json().to_owned();
            let receipt = p.receipt().clone();
            assert_eq!(receipt, server.commit_writer_group(*p)?);
            assert_eq!(server.checkpoint()?, checkpoint);
            assert_eq!(server.document_json(), document);
        }
        _ => return Err("group did not prepare".into()),
    }
    Ok(())
}
fn payload_digest(bytes: &[u8]) -> String {
    let mut result = "sha256:".to_owned();
    for b in Sha256::digest(bytes) {
        let _ = write!(result, "{b:02x}");
    }
    result
}

#[test]
fn one_semantic_batch_is_one_authored_group_and_exports_no_other_writer_or_local_ui() -> Result {
    let (_, _, mut server, mut a, mut b) = room()?;
    a.apply(vec![
        insert("p", "Local "),
        Command::ResizeColumn(ResizeColumn {
            block: "table-block".into(),
            column: "c".into(),
            width: 320,
        }),
    ])?;
    b.apply(vec![insert("caption", "Remote ")])?;
    a.receive_frame(&b.update_frame()?)?;
    let point = TextPoint { block: "p".into(), offset: 1, affinity: Affinity::After };
    a.set_selection(Some(&Selection::TextRange { anchor: point.clone(), focus: point }))?;
    a.apply(vec![Command::SetImageAlt(SetImageAlt {
        block: "image-block".into(),
        text: "Description".into(),
        decorative: false,
    })])?;
    a.undo()?;
    a.redo()?;
    let packet = groups(&a, "0")?;
    assert_eq!(packet.len(), 4);
    let observation = a.observe()?;
    let unchanged = a.checkpoint()?;
    for group in &packet {
        let raw: Value = serde_json::from_str(group)?;
        assert_eq!(raw["writer"], A);
        assert_eq!(raw["kind"], "action");
        let bytes: Vec<u8> = serde_json::from_value(raw["bytes"].clone())?;
        let meta = LoroDoc::decode_import_blob_meta(&bytes, true)?;
        assert_eq!(meta.mode, EncodedBlobMode::Updates);
        assert!(meta.partial_end_vv.iter().all(|(id, _)| id.to_string() == A));
    }
    assert_eq!(a.checkpoint()?, unchanged);
    a.check(&observation)?;
    commit(&mut server, A, &packet[0])?;
    assert!(matches!(
        server.prepare_writer_group(A, &packet[1])?,
        WriterGroupPreparation::Pending { .. }
    ));
    commit(&mut server, B, &groups(&b, "0")?[0])?;
    for group in packet.iter().skip(1) {
        commit(&mut server, A, group)?;
    }
    assert_eq!(a.document_json(), server.document_json());
    assert_eq!(a.writer_clock(A)?, server.writer_clock(A)?);
    assert_eq!(server.undo_count(), 0);
    Ok(())
}

#[test]
fn duplicate_groups_are_exact_noops_and_divergent_writer_history_is_not_merged() -> Result {
    let (profile, _, mut server, mut a, _) = room()?;
    let origin = a.checkpoint()?;
    a.apply(vec![insert("p", "A")])?;
    let first = groups(&a, "0")?[0].clone();
    commit(&mut server, A, &first)?;
    let before = server.checkpoint()?;
    let observation = server.observe()?;
    assert!(matches!(
        server.prepare_writer_group(A, &first)?,
        WriterGroupPreparation::Duplicate(_)
    ));
    assert_eq!(server.checkpoint()?, before);
    server.check(&observation)?;
    let mut fork = profile.restore("room", &origin)?;
    fork.apply(vec![insert("p", "B")])?;
    assert!(server.prepare_writer_group(A, &groups(&fork, "0")?[0]).is_err());
    let next = fork.writer_clock(A)?.through;
    fork.apply(vec![insert("caption", "Next")])?;
    assert!(server.prepare_writer_group(A, &groups(&fork, &next)?[0]).is_err());
    assert_eq!(server.checkpoint()?, before);
    Ok(())
}

#[test]
fn missing_dependencies_and_own_gaps_stay_outside_the_live_causal_history() -> Result {
    let (_, _, mut server, mut a, mut b) = room()?;
    a.apply(vec![insert("p", "A")])?;
    let first = groups(&a, "0")?[0].clone();
    b.receive_frame(&a.update_frame()?)?;
    b.apply(vec![insert("caption", "B")])?;
    a.receive_frame(&b.update_frame()?)?;
    a.apply(vec![insert("p", "Again")])?;
    let packets = groups(&a, "0")?;
    let remote = groups(&b, "0")?[0].clone();
    let before = server.checkpoint()?;
    assert!(matches!(
        server.prepare_writer_group(A, &packets[1])?,
        WriterGroupPreparation::Pending { .. }
    ));
    assert!(matches!(
        server.prepare_writer_group(B, &remote)?,
        WriterGroupPreparation::Pending { .. }
    ));
    assert_eq!(server.checkpoint()?, before);
    commit(&mut server, A, &first)?;
    commit(&mut server, B, &remote)?;
    commit(&mut server, A, &packets[1])?;
    assert_eq!(server.document_json(), a.document_json());
    Ok(())
}

#[test]
fn undeclared_pending_dependencies_cannot_poison_a_later_valid_authors_import() -> Result {
    let (_, _, mut server, mut a, mut b) = room()?;
    b.apply(vec![insert("caption", "Dependency ")])?;
    a.receive_frame(&b.update_frame()?)?;
    a.apply(vec![insert("p", "Dependent ")])?;
    let valid = groups(&a, "0")?[0].clone();
    let mut missing: Value = serde_json::from_str(&valid)?;
    missing["dependencies"] = json!([]);
    let before = server.checkpoint()?;
    assert!(server.prepare_writer_group(A, &missing.to_string()).is_err());
    assert_eq!(server.checkpoint()?, before);
    assert_eq!(server.writer_clock(A)?.through, "0");
    commit(&mut server, B, &groups(&b, "0")?[0])?;
    commit(&mut server, A, &valid)?;
    assert_eq!(server.document_json(), a.document_json());
    Ok(())
}

#[test]
fn auth_binding_payload_integrity_and_single_engine_origin_are_checked_before_adoption() -> Result {
    let (_, _, server, mut a, mut b) = room()?;
    a.apply(vec![insert("p", "A")])?;
    b.apply(vec![insert("caption", "B")])?;
    a.receive_frame(&b.update_frame()?)?;
    let packet = groups(&a, "0")?[0].clone();
    let before = server.checkpoint()?;
    assert!(server.prepare_writer_group(B, &packet).is_err());
    for (field, value) in [
        ("document", json!("other")),
        ("modelVersion", json!(999)),
        ("from", json!("00")),
        ("through", json!("1")),
        ("groupDigest", json!("bad")),
    ] {
        let mut p: Value = serde_json::from_str(&packet)?;
        p[field] = value;
        assert!(server.prepare_writer_group(A, &p.to_string()).is_err());
    }
    let mut altered: Value = serde_json::from_str(&packet)?;
    altered["bytes"][0] = json!(255);
    assert!(server.prepare_writer_group(A, &altered.to_string()).is_err());
    let mut full: Value = serde_json::from_str(&packet)?;
    let bytes = a.updates()?;
    full["payloadDigest"] = json!(payload_digest(&bytes));
    full["bytes"] = json!(bytes);
    assert!(server.prepare_writer_group(A, &full.to_string()).is_err());
    assert_eq!(server.checkpoint()?, before);
    Ok(())
}

#[test]
fn prepared_admission_is_unpublished_and_fenced_by_the_exact_original_observation() -> Result {
    let (profile, input, mut server, mut a, _) = room()?;
    a.apply(vec![insert("p", "A")])?;
    let group = groups(&a, "0")?[0].clone();
    let WriterGroupPreparation::Prepared(p) = server.prepare_writer_group(A, &group)? else {
        return Err("not prepared".into());
    };
    assert_ne!(p.document_json(), server.document_json());
    server.set_selection(Some(&Selection::Node { block: "image-block".into() }))?;
    let before = server.checkpoint()?;
    assert!(server.commit_writer_group(*p).is_err());
    assert_eq!(server.checkpoint()?, before);
    let WriterGroupPreparation::Prepared(p) = server.prepare_writer_group(A, &group)? else {
        return Err("not prepared".into());
    };
    let mut foreign = profile.create(&input, "1".into())?;
    let before = foreign.checkpoint()?;
    assert!(foreign.commit_writer_group(*p).is_err());
    assert_eq!(foreign.checkpoint()?, before);
    Ok(())
}

#[test]
fn exact_journal_recovery_rebuilds_identical_authored_windows_and_canonical_lineage() -> Result {
    let (profile, _, mut server, mut a, mut b) = room()?;
    a.apply(vec![insert("p", "A")])?;
    b.receive_frame(&a.update_frame()?)?;
    b.apply(vec![insert("caption", "B")])?;
    a.receive_frame(&b.update_frame()?)?;
    a.apply(vec![insert("p", "Next")])?;
    a.undo()?;
    a.redo()?;
    let restored = profile.restore("room", &a.checkpoint()?)?;
    assert_eq!(a.writer_clock(A)?, restored.writer_clock(A)?);
    let x = groups(&a, "0")?;
    let y = groups(&restored, "0")?;
    assert_eq!(x.len(), y.len());
    for (a, b) in x.iter().zip(&y) {
        let mut a: Value = serde_json::from_str(a)?;
        let mut b: Value = serde_json::from_str(b)?;
        for p in [&mut a, &mut b] {
            p.as_object_mut().ok_or("group")?.remove("bytes");
            p.as_object_mut().ok_or("group")?.remove("payloadDigest");
        }
        assert_eq!(a, b);
    }
    commit(&mut server, A, &x[0])?;
    assert!(matches!(server.prepare_writer_group(A, &y[0])?, WriterGroupPreparation::Duplicate(_)));
    commit(&mut server, B, &groups(&b, "0")?[0])?;
    for group in y.iter().skip(1) {
        commit(&mut server, A, group)?;
    }
    assert_eq!(server.document_json(), restored.document_json());
    Ok(())
}

#[test]
fn batch_continuation_never_splits_an_authored_group_and_ui_only_work_is_not_exported() -> Result {
    let (_, _, _, mut a, _) = room()?;
    for _ in 0..65 {
        a.apply(vec![insert("p", "x")])?;
    }
    let first = batch(&a, "0")?;
    assert_eq!(first["groups"].as_array().ok_or("groups")?.len(), 64);
    assert_eq!(first["hasMore"], true);
    let through = first["through"].as_str().ok_or("through")?;
    let second = batch(&a, through)?;
    assert_eq!(second["groups"].as_array().ok_or("groups")?.len(), 1);
    assert_eq!(second["hasMore"], false);
    let tail = second["through"].as_str().ok_or("through")?;
    assert_eq!(groups(&a, tail)?.len(), 0);
    a.set_selection(Some(&Selection::Node { block: "image-block".into() }))?;
    assert_eq!(groups(&a, tail)?.len(), 0);
    assert!(batch(&a, "1").is_err());
    assert!(batch(&a, "2147483647").is_err());
    Ok(())
}

#[test]
fn genesis_is_explicit_and_cannot_be_submitted_as_an_ordinary_edit_to_an_existing_room() -> Result {
    let (profile, input, _, _, _) = room()?;
    let seed = profile.create(&input, "7".into())?;
    let server = profile.create(&input, "1".into())?;
    let packet = groups(&seed, "0")?;
    assert_eq!(packet.len(), 1);
    assert_eq!(serde_json::from_str::<Value>(&packet[0])?["kind"], "genesis");
    assert!(server.prepare_writer_group("7", &packet[0]).is_err());
    let mut fresh: Value = serde_json::from_str(&input)?;
    fresh["root"]["children"] = json!([{"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":"fresh-seed"},"children":[{"kind":"text","text":"New seed","formats":[]}]}]);
    let fresh = profile.create(&fresh.to_string(), "7".into())?;
    let mut relabeled: Value = serde_json::from_str(&groups(&fresh, "0")?[0])?;
    relabeled["kind"] = json!("action");
    assert!(
        server.prepare_writer_group("7", &relabeled.to_string()).is_err(),
        "relabeling initialization must not grant ordinary edit authority"
    );
    Ok(())
}

#[test]
fn stale_export_observations_reject_before_a_malformed_cursor_without_changing_state() -> Result {
    let (_, _, _, mut a, b) = room()?;
    let old = a.observe()?;
    a.apply(vec![insert("p", "A")])?;
    let before = a.checkpoint()?;
    assert!(a.writer_groups_guarded(&old, "not a counter").is_err());
    assert!(a.writer_groups_guarded(&b.observe()?, "0").is_err());
    assert_eq!(a.checkpoint()?, before);
    Ok(())
}

fn groups_v2(owner: &RichReplica, from: &str) -> Result<Vec<String>> {
    let packet: Value =
        serde_json::from_str(&owner.writer_groups_v2_guarded(&owner.observe()?, from)?)?;
    assert_eq!(packet["formatVersion"], 2);
    packet["groups"]
        .as_array()
        .ok_or("groups")?
        .iter()
        .map(|v| v.as_str().map(str::to_owned).ok_or("group".into()))
        .collect()
}
fn commit_v2(server: &mut RichReplica, writer: &str, input: &str) -> Result {
    let before = server.checkpoint()?;
    let WriterGroupPreparation::Prepared(prepared) =
        server.prepare_writer_group_v2(writer, input)?
    else {
        return Err("not prepared".into());
    };
    assert_eq!(server.checkpoint()?, before);
    let saved = prepared.checkpoint()?;
    server.commit_writer_group(*prepared)?;
    assert_eq!(server.checkpoint()?, saved);
    Ok(())
}

#[test]
fn atomic_v2_retains_authority_fork_payload_and_explicit_version_guards() -> Result {
    let (profile, _, mut server, mut author, _) = room()?;
    let original = author.checkpoint()?;
    author.apply(vec![insert("p", "A🙂")])?;
    let group = groups_v2(&author, "0")?[0].clone();
    let before = server.checkpoint()?;
    let observation = server.observe()?;
    assert!(server.prepare_writer_group(A, &group).is_err());
    assert!(server.prepare_writer_group_v2(B, &group).is_err());
    assert!(server.prepare_writer_group_v2(A, &groups(&author, "0")?[0]).is_err());
    for (field, value) in [
        ("document", json!("other")),
        ("modelVersion", json!(999)),
        ("formatVersion", json!(1)),
        ("from", json!("00")),
        ("groupDigest", json!(format!("sha256:{}", "0".repeat(64)))),
        ("previousDigest", json!(format!("sha256:{}", "0".repeat(64)))),
    ] {
        let mut altered: Value = serde_json::from_str(&group)?;
        altered[field] = value;
        assert!(server.prepare_writer_group_v2(A, &altered.to_string()).is_err(), "{field}");
    }
    let mut altered: Value = serde_json::from_str(&group)?;
    altered["bytes"][0] = json!(255);
    assert!(server.prepare_writer_group_v2(A, &altered.to_string()).is_err());
    assert_eq!(server.checkpoint()?, before);
    server.check(&observation)?;
    commit_v2(&mut server, A, &group)?;
    let before = server.checkpoint()?;
    assert!(matches!(
        server.prepare_writer_group_v2(A, &group)?,
        WriterGroupPreparation::Duplicate(_)
    ));
    let mut fork = profile.restore("room", &original)?;
    fork.apply(vec![insert("p", "B🙂")])?;
    assert!(server.prepare_writer_group_v2(A, &groups_v2(&fork, "0")?[0]).is_err());
    let next = fork.writer_clock_v2(A)?.through;
    fork.apply(vec![insert("caption", "Next")])?;
    assert!(server.prepare_writer_group_v2(A, &groups_v2(&fork, &next)?[0]).is_err());
    assert_eq!(server.checkpoint()?, before);
    assert_ne!(server.writer_clock(A)?.prefix_digest, server.writer_clock_v2(A)?.prefix_digest);
    Ok(())
}

#[test]
fn atomic_v2_keeps_pending_dependencies_bounded_and_preparations_observation_fenced() -> Result {
    let (_, _, mut server, mut author, mut other) = room()?;
    other.apply(vec![insert("caption", "B")])?;
    author.receive_frame(&other.update_frame()?)?;
    author.apply(vec![insert("p", "A")])?;
    let group = groups_v2(&author, "0")?[0].clone();
    let before = server.checkpoint()?;
    assert!(matches!(
        server.prepare_writer_group_v2(A, &group)?,
        WriterGroupPreparation::Pending { .. }
    ));
    let mut hidden: Value = serde_json::from_str(&group)?;
    hidden["dependencies"] = json!([]);
    assert!(server.prepare_writer_group_v2(A, &hidden.to_string()).is_err());
    assert_eq!(server.checkpoint()?, before);
    commit_v2(&mut server, B, &groups_v2(&other, "0")?[0])?;
    let WriterGroupPreparation::Prepared(prepared) = server.prepare_writer_group_v2(A, &group)?
    else {
        return Err("not prepared".into());
    };
    server.set_selection(Some(&Selection::Node { block: "image-block".into() }))?;
    let before = server.checkpoint()?;
    assert!(server.commit_writer_group(*prepared).is_err());
    assert_eq!(server.checkpoint()?, before);
    commit_v2(&mut server, A, &group)?;
    assert_eq!(server.document_json(), author.document_json());
    assert_eq!(server.writer_clock_v2(A)?, author.writer_clock_v2(A)?);
    let stale = author.observe()?;
    author.apply(vec![insert("p", "Next")])?;
    assert!(author.writer_groups_v2_guarded(&stale, "malformed").is_err());
    assert!(author.writer_groups_v2_guarded(&author.observe()?, "1").is_err());
    Ok(())
}

#[test]
fn consecutive_groups_check_claimed_prefixes_against_the_last_fresh_receipt_exactly() -> Result {
    let (profile, _, mut server, mut a, mut b) = room()?;
    let mut stale = Vec::new();
    for round in 0..4 {
        for (writer, author, block) in [(A, &mut a, "p"), (B, &mut b, "caption")] {
            let from = server.writer_clock(writer)?.through;
            author.receive_frame(&server.update_frame()?)?;
            author.apply(vec![insert(block, &format!("{round}{writer} "))])?;
            let group = groups(author, &from)?[0].clone();
            let before = server.checkpoint()?;
            let claimed: Value = serde_json::from_str(&group)?;
            // A zero digest, an earlier boundary's digest or the other version's digest at this
            // exact boundary never passes the claimed-prefix check.
            let mut forged = vec![
                json!(format!("sha256:{}", "0".repeat(64))),
                json!(server.writer_clock_v2(writer)?.prefix_digest),
            ];
            forged.extend(stale.iter().cloned());
            for digest in forged {
                if digest == claimed["previousDigest"] {
                    continue;
                }
                let mut altered = claimed.clone();
                altered["previousDigest"] = digest;
                let refused = server.prepare_writer_group(writer, &altered.to_string());
                assert!(
                    refused.as_ref().is_err_and(|e| e.to_string().contains("history fork")),
                    "{writer} round {round}"
                );
                assert_eq!(server.checkpoint()?, before);
            }
            let WriterGroupPreparation::Prepared(prepared) =
                server.prepare_writer_group(writer, &group)?
            else {
                return Err("group did not prepare".into());
            };
            let receipt = server.commit_writer_group(*prepared)?;
            let fresh = server.writer_clock(writer)?;
            assert_eq!(
                (receipt.through.clone(), receipt.prefix_digest.clone()),
                (fresh.through, fresh.prefix_digest)
            );
            stale.push(json!(receipt.prefix_digest));
        }
    }
    // A cold restore recomputes every author's lineage from history alone.
    let restored = profile.restore("room", &server.checkpoint()?)?;
    for writer in [A, B] {
        assert_eq!(restored.writer_clock(writer)?, server.writer_clock(writer)?);
    }
    assert_eq!(restored.document_json(), server.document_json());
    Ok(())
}

/// Cold replay admits each durable group into the restored owner in place, with no staging fork.
/// It must refuse exactly what live admission refuses and end byte-for-byte equal to the live owner.
#[test]
fn durable_replay_in_place_refuses_the_same_forgeries_and_equals_the_live_owner() -> Result {
    for atomic in [false, true] {
        let (profile, _, mut server, mut a, mut b) = room()?;
        let seed = server.checkpoint()?;
        let prepare = |owner: &RichReplica, writer: &str, group: &str| {
            if atomic {
                owner.prepare_writer_group_v2(writer, group)
            } else {
                owner.prepare_writer_group(writer, group)
            }
        };
        let replay = |owner: &mut RichReplica, writer: &str, group: &str| {
            if atomic {
                owner.replay_durable_writer_group_v2(writer, group)
            } else {
                owner.replay_durable_writer_group(writer, group)
            }
        };
        let other_clock = |owner: &RichReplica, writer: &str| {
            if atomic { owner.writer_clock(writer) } else { owner.writer_clock_v2(writer) }
        };
        // Live admission: two interleaved authors over four rounds, as the relay journals them.
        let mut durable = Vec::new();
        for round in 0..4 {
            for (writer, author, block) in [(A, &mut a, "p"), (B, &mut b, "caption")] {
                let from = if atomic {
                    server.writer_clock_v2(writer)?.through
                } else {
                    server.writer_clock(writer)?.through
                };
                author.apply(vec![insert(block, &format!("{round}{writer} "))])?;
                let group = if atomic { groups_v2(author, &from)? } else { groups(author, &from)? }
                    [0]
                .clone();
                let WriterGroupPreparation::Prepared(prepared) = prepare(&server, writer, &group)?
                else {
                    return Err("live group did not prepare".into());
                };
                let receipt = server.commit_writer_group(*prepared)?;
                durable.push((writer, group, receipt));
            }
        }
        // Cold replay of the same durable records into a restored seed.
        let mut replayed = profile.restore("room", &seed)?;
        let mut stale: Vec<Value> = Vec::new();
        for (index, (writer, group, receipt)) in durable.iter().enumerate() {
            let claimed: Value = serde_json::from_str(group)?;
            let before = (replayed.checkpoint()?, replayed.document_json().to_owned());
            let mut forged = vec![
                json!(format!("sha256:{}", "0".repeat(64))),
                json!(other_clock(&replayed, writer)?.prefix_digest),
            ];
            forged.extend(stale.iter().cloned());
            for digest in forged {
                if digest == claimed["previousDigest"] {
                    continue;
                }
                let mut altered = claimed.clone();
                altered["previousDigest"] = digest;
                let altered = altered.to_string();
                // Live admission and in-place replay refuse the same forged prefix, before any
                // change to the owner.
                assert!(
                    prepare(&replayed, writer, &altered)
                        .is_err_and(|e| e.to_string().contains("history fork")),
                    "live {atomic} {index}"
                );
                assert!(
                    replay(&mut replayed, writer, &altered)
                        .is_err_and(|e| e.to_string().contains("history fork")),
                    "replay {atomic} {index}"
                );
                assert_eq!((replayed.checkpoint()?, replayed.document_json().to_owned()), before);
            }
            // A group out of journal order (its own author's gap) is pending, never replayed.
            if let Some((later_writer, later, _)) =
                durable.iter().skip(index + 1).find(|(other, _, _)| other == writer)
            {
                assert!(
                    replay(&mut replayed, later_writer, later)
                        .is_err_and(|e| e.to_string().contains("did not prepare"))
                );
                assert_eq!((replayed.checkpoint()?, replayed.document_json().to_owned()), before);
            }
            assert_eq!(&replay(&mut replayed, writer, group)?, receipt);
            // The same record again is a duplicate, which no durable acceptance record can be.
            assert!(
                replay(&mut replayed, writer, group)
                    .is_err_and(|e| e.to_string().contains("did not prepare"))
            );
            stale.push(json!(receipt.prefix_digest));
        }
        // Byte-for-byte the live owner: journal, frame, document and every author's lineage.
        assert_eq!(replayed.checkpoint()?, server.checkpoint()?);
        assert_eq!(replayed.update_frame()?, server.update_frame()?);
        assert_eq!(replayed.document_json(), server.document_json());
        for writer in [A, B] {
            assert_eq!(replayed.writer_clock(writer)?, server.writer_clock(writer)?);
            assert_eq!(replayed.writer_clock_v2(writer)?, server.writer_clock_v2(writer)?);
        }
        // Live admission continues from the replayed owner exactly as from the live one.
        let from = if atomic { server.writer_clock_v2(A)? } else { server.writer_clock(A)? };
        a.apply(vec![insert("p", "after restart ")])?;
        let group = if atomic { groups_v2(&a, &from.through)? } else { groups(&a, &from.through)? }
            [0]
        .clone();
        let mut receipts = Vec::new();
        for owner in [&mut server, &mut replayed] {
            let WriterGroupPreparation::Prepared(prepared) = prepare(&*owner, A, &group)? else {
                return Err("group after replay did not prepare".into());
            };
            receipts.push(owner.commit_writer_group(*prepared)?);
        }
        assert_eq!(receipts[0], receipts[1]);
        assert_eq!(replayed.checkpoint()?, server.checkpoint()?);
    }
    Ok(())
}
