//! Shared rich V6 custom blocks (`docs/RICH_LANGUAGE_V6.md` slice 15): `insert_custom_block`,
//! `set_custom_block` and `delete_custom_block` are one writer-local history step each; authoring
//! needs the owner's host registry, while replication, replay and deletion never do; concurrent
//! replacements converge on one complete value; shared V5 refuses custom blocks.
#![allow(clippy::needless_pass_by_value)] // Helpers take owned JSON literals for readable call sites.
use breditor_collaboration::rich_replica::{
    Command, RichReplica, SharedRichProfile,
    actions::{DeleteCustomBlock, InsertCustomBlock, SetCustomBlock},
};
use serde_json::{Map, Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const SCHEMA: &str = "example/shared-v6-custom-blocks";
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
        block(
            "custom-block",
            "unknown",
            "",
            json!({"breditor/custom-kind":"vendor/chart","breditor/custom-revision":3,"breditor/custom-attributes":"{\"series\":[1,2]}"}),
        ),
    ]
}
const REGISTRY: &str = r#"{"format":"breditor/custom-block-registry","formatVersion":1,"kinds":[{"kind":"acme/callout","revision":2,"label":"Callout","attributes":{"tone":{"type":"enum","values":["info","warning"],"required":true,"allowedBy":"tones"},"title":{"type":"string","maxBytes":40}},"options":{"tones":{"type":"enum-set","values":["info","warning"],"default":["info","warning"]}}}],"overrides":{}}"#;
fn sync(a: &mut RichReplica, b: &mut RichReplica) -> Result {
    let (x, y) = (a.update_frame()?, b.update_frame()?);
    a.receive_frame(&y)?;
    b.receive_frame(&x)?;
    assert_eq!(a.document_json(), b.document_json());
    Ok(())
}
fn object(value: Value) -> Map<String, Value> {
    value.as_object().cloned().unwrap_or_default()
}
fn callout(tone: &str) -> Command {
    Command::InsertCustomBlock(InsertCustomBlock {
        block: "c".into(),
        parent: Some("q".into()),
        before: Some("qp".into()),
        kind: "acme/callout".into(),
        revision: 2,
        attributes: object(json!({"tone":tone,"title":"Heads up"})),
        fallback: Some("Heads up".into()),
    })
}
fn quoted(a: &RichReplica) -> Result<Value> {
    let doc = serde_json::from_str::<Value>(a.document_json())?;
    Ok(doc["root"]["children"][1]["children"][0].clone())
}

#[test]
fn wire_shape_is_a_closed_snake_case_command() -> Result {
    let parsed: Vec<Command> = serde_json::from_value(json!([
        {"kind":"insert_custom_block","data":{"block":"c","parent":"q","before":null,"kind":"a/b","revision":1,"attributes":{}}},
        {"kind":"set_custom_block","data":{"block":"c","attributes":{"x":1},"fallback":"F"}},
        {"kind":"delete_custom_block","data":{"block":"c","paragraph":null}},
    ]))?;
    assert!(matches!(
        &parsed[0],
        Command::InsertCustomBlock(InsertCustomBlock { fallback: None, .. })
    ));
    assert!(matches!(
        &parsed[2],
        Command::DeleteCustomBlock(DeleteCustomBlock { paragraph: None, .. })
    ));
    assert!(
        serde_json::from_value::<Command>(
            json!({"kind":"set_custom_block","data":{"block":"c","attributes":{},"extra":1}})
        )
        .is_err()
    );
    Ok(())
}

#[test]
fn authoring_needs_the_registry_replication_and_undo_do_not() -> Result {
    let p = profile(6)?;
    let mut a = p.create(&source(&p, body()), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    let before = a.document_json().to_owned();
    // No registry: refused atomically.
    assert!(a.apply(vec![callout("info")]).is_err());
    let manifest: Value = serde_json::from_str(&a.set_custom_block_registry_json(Some(REGISTRY))?)?;
    assert_eq!(manifest[0]["revision"], 2);
    // Outside the schema, a wrong revision, or narrowed by an override: refused.
    assert!(a.apply(vec![callout("danger")]).is_err());
    let Command::InsertCustomBlock(mut stale) = callout("info") else { return Err("c".into()) };
    stale.revision = 1;
    assert!(a.apply(vec![Command::InsertCustomBlock(stale)]).is_err());
    assert!(a.set_custom_block_registry_json(Some("{}")).is_err());
    assert_eq!(a.document_json(), before);
    assert!(a.apply(vec![callout("warning")])?);
    // Peer `b` has no registry: it receives and keeps the block byte-exactly.
    sync(&mut a, &mut b)?;
    let stored = quoted(&b)?;
    assert_eq!(
        stored["properties"]["breditor/custom-attributes"],
        r#"{"title":"Heads up","tone":"warning"}"#
    );
    assert_eq!(stored["properties"]["breditor/custom-revision"], 2);
    // `b` cannot edit it without a registry, but concurrent replacements converge.
    let set = |tone: &str, fallback: Option<&str>| {
        Command::SetCustomBlock(SetCustomBlock {
            block: "c".into(),
            attributes: object(json!({"tone":tone})),
            fallback: fallback.map(str::to_owned),
        })
    };
    assert!(b.apply(vec![set("info", None)]).is_err());
    b.set_custom_block_registry_json(Some(REGISTRY))?;
    assert!(a.apply(vec![set("info", Some("A"))])?);
    assert!(b.apply(vec![set("warning", None)])?);
    sync(&mut a, &mut b)?;
    let properties = quoted(&a)?["properties"].clone();
    let attributes = properties["breditor/custom-attributes"].as_str().ok_or("attributes")?;
    assert!(
        (attributes == r#"{"tone":"info"}"# && properties["breditor/custom-fallback"] == "A")
            || (attributes == r#"{"tone":"warning"}"#
                && properties.get("breditor/custom-fallback").is_none()),
        "{properties}"
    );
    // An unregistered or other-revision block is never editable, but deletable by anyone.
    let unknown = Command::SetCustomBlock(SetCustomBlock {
        block: "unknown".into(),
        attributes: Map::new(),
        fallback: None,
    });
    assert!(a.apply(vec![unknown]).is_err());
    a.set_custom_block_registry_json(None)?;
    assert!(a.apply(vec![Command::DeleteCustomBlock(DeleteCustomBlock {
        block: "unknown".into(),
        paragraph: None
    })])?);
    sync(&mut a, &mut b)?;
    assert!(!b.document_json().contains("vendor/chart"));
    // Undo needs no registry either.
    assert!(a.undo()?);
    sync(&mut a, &mut b)?;
    assert!(b.document_json().contains("vendor/chart"));
    Ok(())
}

#[test]
fn targets_are_checked_and_shared_v5_refuses_custom_blocks() -> Result {
    let p = profile(6)?;
    let mut a = p.create(&source(&p, body()), "101".into())?;
    a.set_custom_block_registry_json(Some(REGISTRY))?;
    assert!(
        a.apply(vec![Command::DeleteCustomBlock(DeleteCustomBlock {
            block: "p".into(),
            paragraph: None
        })])
        .is_err()
    );
    assert!(
        a.apply(vec![Command::SetCustomBlock(SetCustomBlock {
            block: "p".into(),
            attributes: object(json!({"tone":"info"})),
            fallback: None
        })])
        .is_err()
    );
    let v5 = profile(5)?;
    let mut old = v5.create(&source(&v5, body()[..2].to_vec()), "303".into())?;
    assert!(old.set_custom_block_registry_json(Some(REGISTRY)).is_err());
    assert!(old.apply(vec![callout("info")]).is_err());
    Ok(())
}
