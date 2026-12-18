//! Shared rich V6 running header, footer and page fields (`docs/RICH_LANGUAGE_V6.md` slice 10):
//! seeded content replicates, the guarded command publishes all five root properties in one
//! Undo step, concurrent replacements converge on one writer's whole content, a checkpoint
//! restores it, and shared V5 refuses the command and the stored properties.
use breditor_collaboration::rich_replica::{RichReplica, SharedRichProfile};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const SCHEMA: &str = "example/shared-v6-page-running";
fn profile(version: u32) -> Result<SharedRichProfile> {
    let config = json!({"format":"breditor/shared-rich-profile","formatVersion":version,"schema":{"name":SCHEMA,"version":1},"extensions":[]}).to_string();
    Ok(match version {
        5 => SharedRichProfile::from_standard_configuration_json_v5(&config)?,
        _ => SharedRichProfile::from_standard_configuration_json_v6(&config)?,
    })
}
fn source(p: &SharedRichProfile, page: &Value) -> String {
    let mut properties = json!({"breditor/document-id":"room"});
    for (name, value) in page.as_object().into_iter().flatten() {
        properties[format!("breditor/{name}")] = value.clone();
    }
    let root = json!({"kind":"element","type":"breditor/document","entityId":null,"properties":properties,"children":[
        {"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":"p"},"children":[{"kind":"text","text":"Body","formats":[]}]}
    ]});
    json!({"format":"breditor/document","formatVersion":2,"schema":{"name":SCHEMA,"version":1},"schemaFingerprint":p.schema().fingerprint().to_string(),"root":root}).to_string()
}
fn root(a: &RichReplica) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(a.document_json())?["root"]["properties"].clone())
}
fn sync(a: &mut RichReplica, b: &mut RichReplica) -> Result {
    let (x, y) = (a.update_frame()?, b.update_frame()?);
    a.receive_frame(&y)?;
    b.receive_frame(&x)?;
    Ok(())
}
fn set(a: &mut RichReplica, input: &Value) -> Result<bool> {
    Ok(a.set_page_running_content_json_guarded(&a.observe()?, &input.to_string())?)
}

#[test]
fn seeded_content_replicates_and_each_change_is_one_undo_step() -> Result {
    let p = profile(6)?;
    let descriptor: Value = serde_json::from_str(&p.descriptor_json())?;
    assert_eq!(descriptor["pageRunningVersion"], 1);
    let mut a = p.create(&source(&p, &json!({"page-header":"Seeded"})), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    assert_eq!(root(&b)?["breditor/page-header"], "Seeded");
    let full = json!({"header":"Report","footer":"Page {page} of {pages}","firstPageDifferent":true,"firstFooter":"Cover"});
    assert!(set(&mut a, &full)?);
    assert!(!set(&mut a, &full)?, "the same content is an exact no-op");
    sync(&mut a, &mut b)?;
    let props = root(&b)?;
    assert_eq!(props["breditor/page-header"], "Report");
    assert_eq!(props["breditor/page-footer"], "Page {page} of {pages}");
    assert_eq!(props["breditor/page-first-different"], true);
    assert_eq!(props["breditor/page-first-footer"], "Cover");
    assert_eq!(props["breditor/document-id"], "room");
    // Clearing removes every property, including the seeded header.
    assert!(set(&mut b, &json!({}))?);
    sync(&mut a, &mut b)?;
    assert_eq!(root(&a)?, json!({"breditor/document-id":"room"}));
    assert!(b.undo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(root(&a)?["breditor/page-first-footer"], "Cover");
    assert!(a.undo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(root(&b)?, json!({"breditor/document-id":"room","breditor/page-header":"Seeded"}));
    assert!(a.redo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(root(&b)?["breditor/page-header"], "Report");
    // A checkpoint restores the owned field.
    let journal = a.checkpoint()?;
    let restored = p.restore("room", &journal)?;
    assert_eq!(restored.document_json(), a.document_json());
    Ok(())
}

#[test]
fn concurrent_contents_converge_whole_and_bad_intent_is_atomic() -> Result {
    let p = profile(6)?;
    let mut a = p.create(&source(&p, &json!({})), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    assert!(set(&mut a, &json!({"header":"A","firstPageDifferent":true,"firstHeader":"A1"}))?);
    assert!(set(&mut b, &json!({"footer":"B {page}"}))?);
    sync(&mut a, &mut b)?;
    assert_eq!(root(&a)?, root(&b)?);
    let settled = root(&a)?;
    let first = settled.get("breditor/page-header").is_some();
    assert_eq!(first, settled.get("breditor/page-footer").is_none(), "{settled}");
    assert_eq!(first, settled.get("breditor/page-first-header").is_some(), "{settled}");
    let before = a.document_json().to_owned();
    for bad in [
        r#"{"header":"{x}"}"#,
        r#"{"firstHeader":"x"}"#,
        r#"{"margin":"1in"}"#,
        r#"["header"]"#,
        r#"{"header":"a\nb"}"#,
    ] {
        assert!(a.set_page_running_content_json_guarded(&a.observe()?, bad).is_err(), "{bad}");
    }
    assert_eq!(a.document_json(), before);
    Ok(())
}

#[test]
fn shared_v5_refuses_page_running_content() -> Result {
    let v5 = profile(5)?;
    let descriptor: Value = serde_json::from_str(&v5.descriptor_json())?;
    assert_eq!(descriptor.get("pageRunningVersion"), None);
    let mut old = v5.create(&source(&v5, &json!({})), "101".into())?;
    assert!(set(&mut old, &json!({"header":"H"})).is_err());
    assert!(v5.create(&source(&v5, &json!({"page-header":"H"})), "102".into()).is_err());
    Ok(())
}
