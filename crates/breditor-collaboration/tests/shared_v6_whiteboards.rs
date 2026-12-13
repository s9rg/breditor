//! Writer-local history and causal re-projection of shared V6 boards.
use breditor_collaboration::rich_replica::{RichReplica, SharedRichProfile};
use serde_json::{Value, json};

type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;
const SCHEMA: &str = "example/shared-v6-whiteboard";
const STICKY: &str = "idea";

fn profile(version: u32) -> Result<SharedRichProfile> {
    let configuration = json!({"format":"breditor/shared-rich-profile","formatVersion":version,
        "schema":{"name":SCHEMA,"version":1},"extensions":[]})
    .to_string();
    Ok(if version == 6 {
        SharedRichProfile::from_standard_configuration_json_v6(&configuration)?
    } else {
        SharedRichProfile::from_standard_configuration_json_v5(&configuration)?
    })
}

fn source(profile: &SharedRichProfile, nodes: &[Value]) -> String {
    json!({"format":"breditor/document","formatVersion":2,"schema":{"name":SCHEMA,"version":1},
        "schemaFingerprint":profile.schema().fingerprint().to_string(),
        "root":{"kind":"element","type":"breditor/document","entityId":null,
        "properties":{"breditor/document-id":"room"},"children":nodes}})
    .to_string()
}

fn paragraph() -> Value {
    json!({"kind":"element","type":"breditor/paragraph","entityId":null,
        "properties":{"breditor/block-id":"lead"},"children":[{"kind":"text","text":"Lead","formats":[]}]})
}

fn sticky(block: &str, id: &str) -> Value {
    json!({"id":id,"kind":"sticky","fields":{"block-id":block,"geometry":[0,0,160,80,0],"z":"h"},"text":"Plan"})
}

fn arrow() -> Value {
    json!({"id":"link","kind":"arrow","fields":{"block-id":"arrow","z":"i",
        "arrow-start":{"x":160,"y":40},"arrow-end":{"x":300,"y":40}}})
}

fn draft() -> Value {
    json!({"kind":"insert_whiteboard","data":{"block":"board","parent":null,"before":null,"height":480,"title":"Plan"}})
}

fn add(objects: &[Value]) -> Value {
    json!({"kind":"add_whiteboard_objects","data":{"block":"board","objects":objects}})
}

fn patch(id: &str, fields: &Value) -> Value {
    json!({"kind":"update_whiteboard_objects","data":{"block":"board","patches":[{"object":id,"fields":fields}]}})
}

fn text(value: &str) -> Value {
    json!({"kind":"set_whiteboard_object_text","data":{"block":"board","object":STICKY,"text":value}})
}

fn apply(writer: &mut RichReplica, change: Value) -> Result {
    assert!(writer.apply(vec![serde_json::from_value(change)?])?);
    Ok(())
}

fn peers() -> Result<(SharedRichProfile, RichReplica, RichReplica)> {
    let p = profile(6)?;
    let mut a = p.create(&source(&p, &[paragraph()]), "101".into())?;
    apply(&mut a, draft())?;
    apply(&mut a, add(&[sticky("sticky", STICKY), arrow()]))?;
    let b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    assert_eq!(a.document_json(), b.document_json());
    Ok((p, a, b))
}

fn sync(a: &mut RichReplica, b: &mut RichReplica) -> Result {
    let (x, y) = (a.update_frame()?, b.update_frame()?);
    a.receive_frame(&y)?;
    b.receive_frame(&x)?;
    assert_eq!(a.document_json(), b.document_json());
    Ok(())
}

fn board(writer: &RichReplica) -> Result<Value> {
    let source: Value = serde_json::from_str(writer.document_json())?;
    Ok(source["root"]["children"][1].clone())
}

fn object(writer: &RichReplica, id: &str) -> Result<Value> {
    Ok(board(writer)?["children"]
        .as_array()
        .ok_or("board objects")?
        .iter()
        .find(|object| object["properties"]["breditor/object-id"] == id)
        .ok_or("board object")?
        .clone())
}

#[test]
fn native_shared_fields_and_character_edits_converge_with_exact_selective_history() -> Result {
    let (p, mut a, mut b) = peers()?;
    apply(&mut a, patch(STICKY, &json!({"geometry":[32,48,160,80,0]})))?;
    apply(&mut b, patch(STICKY, &json!({"color":"blue"})))?;
    sync(&mut a, &mut b)?;
    assert_eq!(object(&a, STICKY)?["properties"]["breditor/geometry"], json!([32, 48, 160, 80, 0]));
    assert_eq!(object(&a, STICKY)?["properties"]["breditor/color"], "blue");
    assert!(a.undo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(object(&a, STICKY)?["properties"]["breditor/geometry"], json!([0, 0, 160, 80, 0]));
    assert_eq!(object(&a, STICKY)?["properties"]["breditor/color"], "blue");
    assert!(a.redo()?);
    sync(&mut a, &mut b)?;
    apply(&mut a, text("🚀 Plan"))?;
    apply(&mut b, text("Plan today"))?;
    sync(&mut a, &mut b)?;
    assert_eq!(object(&a, STICKY)?["children"][0]["text"], "🚀 Plan today");
    assert!(a.undo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(object(&a, STICKY)?["children"][0]["text"], "Plan today");
    let saved = a.checkpoint()?;
    let mut opened = p.restore("room", &saved)?;
    assert_eq!(opened.checkpoint()?, saved);
    assert!(opened.redo()?);
    assert_eq!(object(&opened, STICKY)?["children"][0]["text"], "🚀 Plan today");
    Ok(())
}

#[test]
fn simultaneous_births_and_attachment_to_deleted_object_are_reversible() -> Result {
    let (_, mut a, mut b) = peers()?;
    apply(&mut a, add(&[sticky("one-block", "one")]))?;
    apply(&mut b, add(&[sticky("two-block", "two")]))?;
    sync(&mut a, &mut b)?;
    object(&a, "one")?;
    object(&a, "two")?;
    apply(
        &mut a,
        json!({"kind":"delete_whiteboard_objects","data":{"block":"board","ids":[STICKY]}}),
    )?;
    apply(
        &mut b,
        patch("link", &json!({"arrow-start":{"x":160,"y":40,"object":STICKY,"anchor":"right"}})),
    )?;
    sync(&mut a, &mut b)?;
    assert!(object(&a, STICKY).is_err());
    assert_eq!(object(&a, "link")?["properties"]["breditor/arrow-start"], json!({"x":160,"y":40}));
    assert!(a.undo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(object(&a, "link")?["properties"]["breditor/arrow-start"]["object"], STICKY);
    assert!(a.redo()?);
    sync(&mut a, &mut b)?;
    assert!(object(&a, STICKY).is_err());
    Ok(())
}

#[test]
fn invalid_groups_and_legacy_profiles_refuse_atomically() -> Result {
    let (p, mut a, _) = peers()?;
    let prior = a.checkpoint()?;
    assert!(
        a.apply(vec![serde_json::from_value(patch(STICKY, &json!({"block-id":"other"})))?])
            .is_err()
    );
    assert!(a.apply(vec![serde_json::from_value(add(&[sticky("new", STICKY)]))?]).is_err());
    assert!(
        a.apply(vec![serde_json::from_value(
            json!({"kind":"set_whiteboard","data":{"block":"board","height":50}})
        )?])
        .is_err()
    );
    assert_eq!(a.checkpoint()?, prior);
    let old = profile(5)?;
    let mut v5 = old.create(&source(&old, &[paragraph()]), "303".into())?;
    assert!(v5.apply(vec![serde_json::from_value(draft())?]).is_err());
    assert!(old.create(&source(&old, &[paragraph(), board(&a)?]), "404".into()).is_err());
    let seed = source(&p, &[paragraph(), board(&a)?]);
    let reset = p.create(&seed, "505".into())?;
    assert_eq!(board(&reset)?, board(&a)?);
    Ok(())
}

#[test]
fn a_concurrent_board_limit_hides_only_the_extra_board_until_space_is_available() -> Result {
    let p = profile(6)?;
    let mut nodes = vec![paragraph()];
    for index in 0..63 {
        nodes.push(json!({"kind":"element","type":"breditor/whiteboard","entityId":null,
            "properties":{"breditor/block-id":format!("saved-{index}"),"breditor/title":"Saved board","breditor/board-height":480},"children":[]}));
    }
    let mut a = p.create(&source(&p, &nodes), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    let mut left = draft();
    left["data"]["block"] = "concurrent-left".into();
    let mut right = draft();
    right["data"]["block"] = "concurrent-right".into();
    apply(&mut a, left)?;
    apply(&mut b, right)?;
    sync(&mut a, &mut b)?;
    let last = |writer: &RichReplica| -> Result<String> {
        let doc: Value = serde_json::from_str(writer.document_json())?;
        let children = doc["root"]["children"].as_array().ok_or("document children")?;
        assert_eq!(children.len(), 65);
        Ok(children.last().ok_or("visible board")?["properties"]["breditor/block-id"]
            .as_str()
            .ok_or("visible board identity")?
            .into())
    };
    let shown = last(&a)?;
    let hidden = if shown == "concurrent-left" { "concurrent-right" } else { "concurrent-left" };
    apply(&mut a, json!({"kind":"delete_whiteboard","data":{"block":shown,"paragraph":null}}))?;
    sync(&mut a, &mut b)?;
    assert_eq!(last(&b)?, hidden);
    assert!(a.undo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(last(&b)?, shown);
    if shown == "concurrent-left" {
        assert!(a.undo()?);
        sync(&mut a, &mut b)?;
        assert_eq!(last(&a)?, "concurrent-right");
    } else {
        assert_eq!(shown, "concurrent-right");
        assert!(b.undo()?);
        sync(&mut a, &mut b)?;
        assert_eq!(last(&b)?, "concurrent-left");
    }
    Ok(())
}

#[test]
fn removing_a_visible_duplicate_reveals_the_hidden_object_and_undo_restores_the_winner() -> Result {
    let (_, mut a, mut b) = peers()?;
    apply(&mut a, add(&[sticky("left", "duplicate")]))?;
    apply(&mut b, add(&[sticky("right", "duplicate")]))?;
    sync(&mut a, &mut b)?;
    let identity = |writer: &RichReplica| -> Result<Value> {
        Ok(object(writer, "duplicate")?["properties"]["breditor/block-id"].clone())
    };
    let visible = identity(&a)?;
    apply(
        &mut a,
        json!({"kind":"delete_whiteboard_objects","data":{"block":"board","ids":["duplicate"]}}),
    )?;
    sync(&mut a, &mut b)?;
    assert_ne!(identity(&b)?, visible);
    assert!(a.undo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(identity(&b)?, visible);
    Ok(())
}

#[test]
fn an_explicit_replacement_can_shorten_text_after_concurrent_edits_exceed_the_limit() -> Result {
    const LIMIT: usize = breditor_core::rich_content::RICH_WHITEBOARD_TEXT_BYTES;
    let (_, mut a, mut b) = peers()?;
    apply(&mut a, text(&format!("{}Plan", "a".repeat(LIMIT - 8))))
        .map_err(|error| format!("long edit: {error}"))?;
    apply(&mut b, text("Plan🚀🚀🚀")).map_err(|error| format!("short edit: {error}"))?;
    sync(&mut a, &mut b).map_err(|error| format!("merge: {error}"))?;
    let visible = object(&a, STICKY)?["children"][0]["text"].clone();
    assert_eq!(visible.as_str().ok_or("visible text")?.len(), LIMIT);
    apply(&mut a, text("Release")).map_err(|error| format!("shorten: {error}"))?;
    sync(&mut a, &mut b).map_err(|error| format!("publish shorter text: {error}"))?;
    assert_eq!(object(&b, STICKY)?["children"][0]["text"], "Release");
    assert!(a.undo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(object(&b, STICKY)?["children"][0]["text"], visible);
    Ok(())
}

#[test]
fn deleting_a_whole_board_reopens_and_undo_restores_the_exact_subtree() -> Result {
    let (p, mut a, mut b) = peers()?;
    let before = board(&a)?;
    apply(&mut a, json!({"kind":"delete_whiteboard","data":{"block":"board","paragraph":null}}))?;
    sync(&mut a, &mut b)?;
    assert!(board(&b)?.is_null());
    let durable = a.checkpoint()?;
    let mut opened = p.restore("room", &durable)?;
    assert_eq!(opened.checkpoint()?, durable);
    assert!(opened.undo()?);
    assert_eq!(board(&opened)?, before);
    sync(&mut opened, &mut b)?;
    assert_eq!(board(&b)?, before);
    Ok(())
}
