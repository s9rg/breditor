//! Shared rich V6 embeds (`docs/RICH_LANGUAGE_V6.md` slice 12): `insert_embed`, `set_embed` and
//! `delete_embed` are one writer-local history step each, an embed is admitted in root and
//! container flow, concurrent field replacements converge on one complete field set, and shared
//! V5 refuses it.
#![allow(clippy::needless_pass_by_value)] // Helpers take owned JSON literals for readable call sites.
use breditor_collaboration::rich_replica::{
    Command, RichReplica, SharedRichProfile,
    actions::{DeleteEmbed, InsertEmbed, SetEmbed},
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const SCHEMA: &str = "example/shared-v6-embeds";
fn profile(version: u32) -> Result<SharedRichProfile> {
    let c = json!({"format":"breditor/shared-rich-profile","formatVersion":version,"schema":{"name":SCHEMA,"version":1},"extensions":[]}).to_string();
    Ok(match version {
        5 => SharedRichProfile::from_standard_configuration_json_v5(&c)?,
        _ => SharedRichProfile::from_standard_configuration_json_v6(&c)?,
    })
}
fn block(kind: &str, id: &str, text: &str, extra: Value) -> Value {
    let mut properties = json!({"breditor/block-id":id});
    for (key, value) in extra.as_object().cloned().unwrap_or_default() {
        properties[key] = value;
    }
    let children =
        if text.is_empty() { json!([]) } else { json!([{"kind":"text","text":text,"formats":[]}]) };
    json!({"kind":"element","type":format!("breditor/{kind}"),"entityId":null,"properties":properties,"children":children})
}
fn source(p: &SharedRichProfile, children: Vec<Value>) -> String {
    let root = json!({"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"room"},"children":children});
    json!({"format":"breditor/document","formatVersion":2,"schema":{"name":SCHEMA,"version":1},"schemaFingerprint":p.schema().fingerprint().to_string(),"root":root}).to_string()
}
fn body() -> Vec<Value> {
    vec![
        block("paragraph", "p", "Text", json!({})),
        json!({"kind":"element","type":"breditor/blockquote","entityId":null,"properties":{"breditor/block-id":"q"},"children":[block("paragraph", "qp", "Quote", json!({}))]}),
    ]
}
fn sync(a: &mut RichReplica, b: &mut RichReplica) -> Result {
    let (x, y) = (a.update_frame()?, b.update_frame()?);
    a.receive_frame(&y)?;
    b.receive_frame(&x)?;
    assert_eq!(a.document_json(), b.document_json());
    Ok(())
}
fn video(start: i64) -> serde_json::Map<String, Value> {
    json!({"embed-kind":"video","provider":"youtube","provider-media":"video","provider-id":"dQw4w9WgXcQ","start":start})
        .as_object()
        .cloned()
        .unwrap_or_default()
}
fn embed(a: &RichReplica) -> Result<Value> {
    let doc = serde_json::from_str::<Value>(a.document_json())?;
    Ok(doc["root"]["children"][1]["children"][0].clone())
}

#[test]
fn wire_shape_is_a_closed_snake_case_command() -> Result {
    let parsed: Vec<Command> = serde_json::from_value(json!([
        {"kind":"insert_embed","data":{"block":"e","parent":"q","before":null,"fields":{"embed-kind":"math","source":"x"}}},
        {"kind":"set_embed","data":{"block":"e","fields":{"embed-kind":"math","source":"y"}}},
        {"kind":"delete_embed","data":{"block":"e","paragraph":null}},
    ]))?;
    assert!(
        matches!(&parsed[0], Command::InsertEmbed(InsertEmbed { parent: Some(parent), .. }) if parent == "q")
    );
    assert!(matches!(&parsed[2], Command::DeleteEmbed(DeleteEmbed { paragraph: None, .. })));
    assert!(
        serde_json::from_value::<Command>(json!({"kind":"set_embed","data":{"block":"e"}}))
            .is_err()
    );
    Ok(())
}

#[test]
fn insert_set_and_delete_replicate_converge_and_undo_per_writer() -> Result {
    let p = profile(6)?;
    let mut a = p.create(&source(&p, body()), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    assert!(a.apply(vec![Command::InsertEmbed(InsertEmbed {
        block: "v".into(),
        parent: Some("q".into()),
        before: Some("qp".into()),
        fields: video(10),
    })])?);
    sync(&mut a, &mut b)?;
    assert_eq!(embed(&b)?["properties"]["breditor/provider-id"], "dQw4w9WgXcQ");
    assert_eq!(embed(&b)?["properties"]["breditor/start"], 10);
    // Concurrent replacements converge on one complete field set.
    assert!(a.apply(vec![Command::SetEmbed(SetEmbed { block: "v".into(), fields: video(20) })])?);
    let mut privacy = video(30);
    privacy.insert("privacy".into(), json!(true));
    assert!(b.apply(vec![Command::SetEmbed(SetEmbed { block: "v".into(), fields: privacy })])?);
    sync(&mut a, &mut b)?;
    let properties = embed(&a)?["properties"].clone();
    let start = properties["breditor/start"].as_i64().ok_or("start")?;
    assert!(start == 20 || start == 30, "{properties}");
    assert_eq!(properties.get("breditor/privacy").is_some(), start == 30, "{properties}");
    // A writer's Undo restores its earlier options only.
    assert!(a.undo()?);
    sync(&mut a, &mut b)?;
    assert!(embed(&a)?["properties"]["breditor/start"].as_i64().is_some());
    // Delete with the quote's other child kept; Undo restores the embed.
    assert!(
        b.apply(vec![Command::DeleteEmbed(DeleteEmbed { block: "v".into(), paragraph: None })])?
    );
    sync(&mut a, &mut b)?;
    assert_eq!(embed(&a)?["properties"]["breditor/block-id"], "qp");
    assert!(b.undo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(embed(&a)?["properties"]["breditor/block-id"], "v");
    Ok(())
}

#[test]
fn invalid_fields_and_targets_are_refused_and_shared_v5_refuses_embeds() -> Result {
    let p = profile(6)?;
    let mut a = p.create(&source(&p, body()), "101".into())?;
    let before = a.document_json().to_owned();
    let mut bad = video(10);
    bad.insert("provider-id".into(), json!("short"));
    assert!(
        a.apply(vec![Command::InsertEmbed(InsertEmbed {
            block: "v".into(),
            parent: None,
            before: None,
            fields: bad
        })])
        .is_err()
    );
    assert!(
        a.apply(vec![Command::SetEmbed(SetEmbed { block: "p".into(), fields: video(1) })]).is_err()
    );
    assert!(
        a.apply(vec![Command::DeleteEmbed(DeleteEmbed { block: "p".into(), paragraph: None })])
            .is_err()
    );
    assert_eq!(a.document_json(), before);
    let v5 = profile(5)?;
    let mut old = v5.create(&source(&v5, body()), "303".into())?;
    assert!(
        old.apply(vec![Command::InsertEmbed(InsertEmbed {
            block: "v".into(),
            parent: None,
            before: None,
            fields: video(1)
        })])
        .is_err()
    );
    let mut seeded = body();
    seeded.insert(
        0,
        block("embed", "e", "", json!({"breditor/embed-kind":"math","breditor/source":"x"})),
    );
    assert!(v5.create(&source(&v5, seeded.clone()), "404".into()).is_err());
    // A V6 room seeded with an embed accepts a replacement of its fields.
    let mut seeded6 = p.create(&source(&p, seeded), "505".into())?;
    assert!(seeded6.apply(vec![Command::SetEmbed(SetEmbed {
            block: "e".into(),
            fields: json!({"embed-kind":"mermaid","source":"graph TD"})
                .as_object()
                .cloned()
                .unwrap_or_default(),
        })])?);
    let doc = serde_json::from_str::<Value>(seeded6.document_json())?;
    assert_eq!(doc["root"]["children"][0]["properties"]["breditor/embed-kind"], "mermaid");
    Ok(())
}

#[test]
fn retained_asset_references_keep_every_media_binding_an_embed_ever_held() -> Result {
    let p = profile(6)?;
    let mut seeded = body();
    seeded.insert(
        0,
        block("embed", "a", "", json!({"breditor/embed-kind":"audio","breditor/asset-id":"song","breditor/asset-generation":"g1"})),
    );
    let mut a = p.create(&source(&p, seeded), "101".into())?;
    let fields = json!({"embed-kind":"video","asset-id":"clip","asset-generation":"g1","poster-asset-id":"poster","poster-asset-generation":"g1"});
    assert!(a.apply(vec![Command::InsertEmbed(InsertEmbed {
        block: "v".into(),
        parent: None,
        before: None,
        fields: fields.as_object().cloned().unwrap_or_default(),
    })])?);
    // Replacing the audio with a provider video drops its binding from current content only.
    assert!(a.apply(vec![Command::SetEmbed(SetEmbed { block: "a".into(), fields: video(1) })])?);
    let retained: Vec<String> = a
        .retained_asset_references_guarded(&a.observe()?)?
        .into_iter()
        .map(|reference| reference.asset().as_str().to_owned())
        .collect();
    assert_eq!(retained, ["clip", "poster", "song"]);
    Ok(())
}
