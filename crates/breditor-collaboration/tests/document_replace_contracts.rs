//! Whole-document replacement for original and general shared owners: ordinary flow paste/delete
//! commands only, one writer-local Undo step, exact previous selection and peer convergence.
#[path = "../../breditor-core/tests/support/coverage_fixture.rs"]
mod fixture;
use breditor_collaboration::{
    anchor::Affinity,
    rich_replica::{
        Command, RichReplica, SharedRichProfile,
        actions::{InsertBlocks, InsertText, SetFormat},
        selection::{Selection, TextPoint},
    },
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;
#[derive(Clone, Copy, Debug, PartialEq)]
enum Family {
    Original,
    Typing,
    General,
}
const FAMILIES: [Family; 3] = [Family::Original, Family::Typing, Family::General];
fn profile() -> Result<SharedRichProfile> {
    Ok(SharedRichProfile::from_standard_configuration_json_v3(&json!({"format":"breditor/shared-rich-profile","formatVersion":3,"schema":{"name":"example/document-replace","version":1},"extensions":[]}).to_string())?)
}
fn create(p: &SharedRichProfile, root: &Value, writer: &str) -> Result<RichReplica> {
    let input=json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/document-replace","version":1},"schemaFingerprint":p.schema().fingerprint().to_string(),"root":root}).to_string();
    Ok(p.create(&input, writer.into())?)
}
fn setup(family: Family) -> Result<(SharedRichProfile, RichReplica)> {
    let p = profile()?;
    let mut a = create(&p, &fixture::root(), "101")?;
    match family {
        Family::Original => {}
        Family::Typing => {
            a.enable_typing_history_guarded(&a.observe()?)?;
        }
        Family::General => {
            a.enable_general_ranges_guarded(&a.observe()?)?;
        }
    }
    Ok((p, a))
}
fn save(family: Family, a: &RichReplica) -> Result<String> {
    Ok(match family {
        Family::Original => a.checkpoint()?,
        Family::Typing => a.typing_checkpoint()?,
        Family::General => a.general_checkpoint()?,
    })
}
fn restore(family: Family, p: &SharedRichProfile, bytes: &str) -> Result<RichReplica> {
    Ok(match family {
        Family::Original => p.restore("room", bytes)?,
        Family::Typing => p.restore_typing("room", bytes)?,
        Family::General => p.restore_general("room", bytes)?,
    })
}
fn replace(a: &mut RichReplica, clipboard: &str, prefix: &str) -> Result<bool> {
    Ok(a.replace_document_clipboard_namespace_json_guarded(
        &a.observe()?,
        &json!({"clipboardJson":clipboard,"prefix":prefix}).to_string(),
    )?)
}
fn caret(block: &str, offset: u32) -> Selection {
    let point = TextPoint { block: block.into(), offset, affinity: Affinity::After };
    Selection::TextRange { anchor: point.clone(), focus: point }
}
fn paragraph(block: &str, text: &str) -> Value {
    json!({"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":block},"children":[{"kind":"text","text":text,"formats":[]}]})
}
fn text(document: &str, block: &str) -> Result<Option<String>> {
    fn find(node: &Value, id: &str) -> Option<String> {
        if node["properties"]["breditor/block-id"] == id {
            return Some(
                node["children"].as_array()?.iter().filter_map(|c| c["text"].as_str()).collect(),
            );
        }
        node["children"].as_array()?.iter().find_map(|child| find(child, id))
    }
    Ok(find(&serde_json::from_str::<Value>(document)?["root"], block))
}
/// Text, node (table, image) and whole-document clips copied without any document selection.
/// The donor has no hidden (fully deleted geometry) table: ordinary flow paste admits only active
/// geometry, and HTML source import never produces one.
fn clips() -> Result<Vec<String>> {
    let p = profile()?;
    let mut root = fixture::root();
    root["children"]
        .as_array_mut()
        .ok_or("children")?
        .retain(|n| n["properties"]["breditor/block-id"] != "hidden");
    let mut donor = create(&p, &root, "909")?;
    donor.apply(vec![Command::SetFormat(SetFormat {
        block: "q1".into(),
        offset: 0,
        length: 2,
        format: json!({"type":"breditor/strong","properties":{}}),
        enabled: true,
    })])?;
    let point = |offset| TextPoint { block: "q1".into(), offset, affinity: Affinity::After };
    donor.set_selection(Some(&Selection::TextRange { anchor: point(0), focus: point(2) }))?;
    let mut clips =
        vec![donor.copy_clipboard_guarded(&donor.observe()?)?.ok_or("text copy")?.rich_json];
    for block in ["table", "image"] {
        donor.set_selection(Some(&Selection::Node { block: block.into() }))?;
        clips.push(donor.copy_clipboard_guarded(&donor.observe()?)?.ok_or("node copy")?.rich_json);
    }
    let selection = donor.selection()?;
    let whole = donor.copy_whole_document_clipboard_guarded(&donor.observe()?)?.ok_or("whole")?;
    assert_eq!(donor.selection()?, selection);
    assert!(!donor.document_selected());
    clips.push(whole.rich_json);
    Ok(clips)
}

#[test]
fn replacement_restores_exact_previous_selection_and_replays_in_original_families() -> Result {
    let clips = clips()?;
    for family in FAMILIES {
        let selections = if family == Family::Original {
            vec![None, Some(caret("q1", 1)), Some(Selection::Node { block: "image".into() })]
        } else {
            vec![Some(caret("q1", 1))]
        };
        for before_selection in selections {
            for (index, clip) in clips.iter().enumerate() {
                let (p, mut a) = setup(family)?;
                a.set_selection(before_selection.as_ref())?;
                let before = a.document_json().to_owned();
                let before_selection = a.selection()?;
                assert!(replace(&mut a, clip, &format!("replace-{index}"))?);
                assert_eq!((a.undo_count(), a.redo_count()), (1, 0));
                assert!(!a.document_selected());
                assert!(a.pending_formats().is_none());
                let after = a.document_json().to_owned();
                let after_selection = a.selection()?;
                let Some(Selection::TextRange { anchor, focus }) = &after_selection else {
                    return Err("collapsed caret".into());
                };
                assert_eq!(anchor, focus);
                for old in ["lead", "q1", "table", "image", "tail"] {
                    assert!(!after.contains(&format!("\"breditor/block-id\":\"{old}\"")));
                }
                if index == 0 {
                    assert!(after.contains("breditor/strong"));
                }
                let bytes = save(family, &a)?;
                let mut b = restore(family, &p, &bytes)?;
                assert_eq!(save(family, &b)?, bytes);
                for undo in [true, false, true, false] {
                    if undo {
                        a.undo()?;
                        b.undo()?;
                        assert_eq!(a.document_json(), before);
                        assert_eq!(a.selection()?, before_selection);
                    } else {
                        a.redo()?;
                        b.redo()?;
                        assert_eq!(a.document_json(), after);
                        assert_eq!(a.selection()?, after_selection);
                    }
                    assert_eq!(save(family, &a)?, save(family, &b)?);
                }
            }
        }
    }
    Ok(())
}

#[test]
fn replacement_converges_with_concurrent_peer_edits_across_undo_and_redo() -> Result {
    let clip = clips()?.remove(3);
    for family in FAMILIES {
        let (p, mut a) = setup(family)?;
        let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
        a.set_selection(Some(&caret("q1", 0)))?;
        b.apply(vec![
            Command::InsertBlocks(InsertBlocks {
                parent: None,
                before: None,
                nodes: vec![paragraph("peer-root", "OFFLINE")],
            }),
            Command::InsertText(InsertText { block: "q1".into(), offset: 1, text: "PEER".into() }),
        ])?;
        assert!(replace(&mut a, &clip, "concurrent")?);
        a.receive_frame(&b.update_frame()?)?;
        b.receive_frame(&a.update_frame()?)?;
        assert_eq!(a.document_json(), b.document_json());
        // The peer's offline root was not observed by the replacement and survives it.
        assert_eq!(text(a.document_json(), "peer-root")?, Some("OFFLINE".into()));
        assert_eq!(a.undo_count(), 1);
        let exact = save(family, &a)?;
        let mut restored = restore(family, &p, &exact)?;
        for undo in [true, false, true, false] {
            if undo {
                a.undo()?;
                restored.undo()?;
                assert!(text(a.document_json(), "q1")?.ok_or("source")?.contains("PEER"));
            } else {
                a.redo()?;
                restored.redo()?;
                assert_eq!(text(a.document_json(), "q1")?, None);
            }
            assert_eq!(text(a.document_json(), "peer-root")?, Some("OFFLINE".into()));
            assert_eq!(save(family, &a)?, save(family, &restored)?);
            b.receive_frame(&a.update_frame()?)?;
            assert_eq!(a.document_json(), b.document_json());
        }
    }
    Ok(())
}

#[test]
fn stale_read_only_request_and_historical_namespace_refusals_are_atomic() -> Result {
    let clip = clips()?.remove(1);
    for family in FAMILIES {
        let (p, mut a) = setup(family)?;
        let foreign = create(&p, &fixture::root(), "303")?;
        let old = a.observe()?;
        a.set_selection(Some(&caret("q1", 0)))?;
        a.apply(vec![Command::InsertText(InsertText {
            block: "q1".into(),
            offset: 0,
            text: "X".into(),
        })])?;
        a.apply(vec![Command::InsertText(InsertText {
            block: "q1".into(),
            offset: 0,
            text: "Y".into(),
        })])?;
        a.undo()?;
        let exact = save(family, &a)?;
        let selection = a.selection()?;
        for input in [
            "bad".into(),
            json!({"clipboardJson":"bad","prefix":"fresh"}).to_string(),
            json!({"clipboardJson":clip,"prefix":"fresh","extra":true}).to_string(),
            json!({"clipboardJson":clip,"prefix":""}).to_string(),
            format!(
                "{{\"clipboardJson\":{},\"prefix\":\"fresh\",\"prefix\":\"again\"}}",
                serde_json::to_string(&clip)?
            ),
        ] {
            assert!(
                a.replace_document_clipboard_namespace_json_guarded(&a.observe()?, &input).is_err()
            );
            assert_eq!(save(family, &a)?, exact);
        }
        let input = json!({"clipboardJson":clip,"prefix":"guarded"}).to_string();
        assert!(a.replace_document_clipboard_namespace_json_guarded(&old, &input).is_err());
        assert!(
            a.replace_document_clipboard_namespace_json_guarded(&foreign.observe()?, &input)
                .is_err()
        );
        assert_eq!(save(family, &a)?, exact);
        assert_eq!((a.undo_count(), a.redo_count()), (1, 1));
        assert_eq!(a.selection()?, selection);
        // A namespace whose identities already exist in shared history is refused atomically.
        assert!(replace(&mut a, &clip, "retained")?);
        a.undo()?;
        let exact = save(family, &a)?;
        assert!(
            a.replace_document_clipboard_namespace_json_guarded(
                &a.observe()?,
                &json!({"clipboardJson":clip,"prefix":"retained"}).to_string()
            )
            .is_err()
        );
        assert_eq!(save(family, &a)?, exact);
        assert_eq!(a.redo_count(), 1);
        a.set_read_only_guarded(&a.observe()?, true)?;
        let exact = save(family, &a)?;
        assert!(
            a.replace_document_clipboard_namespace_json_guarded(
                &a.observe()?,
                &json!({"clipboardJson":clip,"prefix":"read-only"}).to_string()
            )
            .is_err()
        );
        assert_eq!(save(family, &a)?, exact);
    }
    Ok(())
}

#[test]
fn replacement_respects_the_existing_sixty_four_step_group_budget() -> Result {
    let p = profile()?;
    let many = |count: usize, prefix: &str| -> Value {
        let mut root = fixture::root();
        root["children"] =
            json!((0..count).map(|i| paragraph(&format!("{prefix}-{i}"), "S")).collect::<Vec<_>>());
        root
    };
    let donor = create(&p, &many(70, "source"), "404")?;
    let clip =
        donor.copy_whole_document_clipboard_guarded(&donor.observe()?)?.ok_or("copy")?.rich_json;
    // 71 fresh roots paste in two chunks; two observed roots leave room within one group.
    let mut a = create(&p, &many(2, "small"), "101")?;
    assert!(replace(&mut a, &clip, "many")?);
    let output: Value = serde_json::from_str(a.document_json())?;
    assert_eq!(output["root"]["children"].as_array().ok_or("root")?.len(), 71);
    let bytes = a.checkpoint()?;
    assert_eq!(p.restore("room", &bytes)?.checkpoint()?, bytes);
    // 63 observed roots plus two paste chunks exceed one group: refused before any change.
    let mut b = create(&p, &many(63, "large"), "102")?;
    let exact = b.checkpoint()?;
    assert!(replace(&mut b, &clip, "too-many").is_err());
    assert_eq!(b.checkpoint()?, exact);
    Ok(())
}

/// The supported 2 MiB whole-document request: a small clipboard padded with trailing JSON space.
fn padded_request(clip: &str, prefix: &str, target: usize) -> Result<String> {
    let mut request = json!({"clipboardJson":clip,"prefix":prefix}).to_string();
    request.push_str(&" ".repeat(target.checked_sub(request.len()).ok_or("target")?));
    assert_eq!(request.len(), target);
    Ok(request)
}

#[test]
fn replacement_request_limit_is_two_mib() -> Result {
    const REQUEST: usize = 2 * 1024 * 1024;
    let clip = clips()?.remove(1);
    for family in FAMILIES {
        let (_, mut a) = setup(family)?;
        let exact = save(family, &a)?;
        let over = padded_request(&clip, "over", REQUEST + 1)?;
        assert!(matches!(
            a.replace_document_clipboard_namespace_json_guarded(&a.observe()?, &over),
            Err(breditor_collaboration::Error::Limit("document clipboard request bytes"))
        ));
        assert_eq!(save(family, &a)?, exact);
        let at = padded_request(&clip, "at", REQUEST)?;
        assert!(a.replace_document_clipboard_namespace_json_guarded(&a.observe()?, &at)?);
    }
    Ok(())
}
