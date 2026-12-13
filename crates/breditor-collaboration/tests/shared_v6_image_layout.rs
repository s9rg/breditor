//! Shared rich V6 image layout (`docs/RICH_LANGUAGE_V6.md` slice 6): a seeded layout
//! replicates, the guarded command publishes one owned field in one Undo step, concurrent
//! layout and alt-text edits merge, and shared V5 refuses the command.
use breditor_collaboration::rich_replica::{RichReplica, SharedRichProfile};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const SCHEMA: &str = "example/shared-v6-image-layout";
fn profile(version: u32) -> Result<SharedRichProfile> {
    let config = json!({"format":"breditor/shared-rich-profile","formatVersion":version,"schema":{"name":SCHEMA,"version":1},"extensions":[]}).to_string();
    Ok(match version {
        5 => SharedRichProfile::from_standard_configuration_json_v5(&config)?,
        _ => SharedRichProfile::from_standard_configuration_json_v6(&config)?,
    })
}
fn source(p: &SharedRichProfile, layout: Option<i64>) -> String {
    let mut image = json!({"kind":"element","type":"breditor/image","entityId":null,"properties":{"breditor/block-id":"fig","breditor/image-id":"img","breditor/asset-id":"asset","breditor/asset-generation":"gen","breditor/decorative":false,"breditor/alt-text":"Chart"},"children":[]});
    if let Some(layout) = layout {
        image["properties"]["breditor/image-layout"] = json!(layout);
    }
    let root = json!({"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"room"},"children":[
        {"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":"p"},"children":[{"kind":"text","text":"Before","formats":[]}]},
        image
    ]});
    json!({"format":"breditor/document","formatVersion":2,"schema":{"name":SCHEMA,"version":1},"schemaFingerprint":p.schema().fingerprint().to_string(),"root":root}).to_string()
}
fn image(a: &RichReplica) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(a.document_json())?["root"]["children"][1]["properties"]
        .clone())
}
fn sync(a: &mut RichReplica, b: &mut RichReplica) -> Result {
    let (x, y) = (a.update_frame()?, b.update_frame()?);
    a.receive_frame(&y)?;
    b.receive_frame(&x)?;
    Ok(())
}
fn layout(a: &mut RichReplica, token: &str) -> Result<bool> {
    let input = json!({"image":"img","layout":token}).to_string();
    Ok(a.set_image_layout_json_guarded(&a.observe()?, &input)?)
}

#[test]
fn seeded_layout_replicates_and_each_change_is_one_undo_step() -> Result {
    let p = profile(6)?;
    let descriptor: Value = serde_json::from_str(&p.descriptor_json())?;
    assert_eq!(descriptor["imageLayoutVersion"], 1);
    let mut a = p.create(&source(&p, Some(3)), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    assert_eq!(image(&b)?["breditor/image-layout"], 3);
    assert!(layout(&mut a, "inline")?);
    assert!(!layout(&mut a, "inline")?, "the same layout is an exact no-op");
    sync(&mut a, &mut b)?;
    assert_eq!(image(&b)?["breditor/image-layout"], 4);
    // Block is the default: it clears the field.
    assert!(layout(&mut a, "block")?);
    sync(&mut a, &mut b)?;
    assert_eq!(image(&b)?.get("breditor/image-layout"), None);
    assert!(a.undo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(image(&b)?["breditor/image-layout"], 4);
    assert!(a.undo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(image(&b)?["breditor/image-layout"], 3);
    Ok(())
}

#[test]
fn concurrent_layouts_converge_and_bad_intent_is_atomic() -> Result {
    let p = profile(6)?;
    let mut a = p.create(&source(&p, None), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    assert!(layout(&mut a, "wrap-start")?);
    assert!(layout(&mut b, "wrap-end")?);
    sync(&mut a, &mut b)?;
    assert_eq!(image(&a)?, image(&b)?);
    let settled = image(&a)?["breditor/image-layout"].clone();
    assert!(settled == json!(2) || settled == json!(3), "{settled}");
    let before = a.document_json().to_owned();
    for bad in [
        r#"{"image":"img","layout":"float"}"#,
        r#"{"image":"nope","layout":"inline"}"#,
        r#"{"image":"img"}"#,
    ] {
        assert!(a.set_image_layout_json_guarded(&a.observe()?, bad).is_err(), "{bad}");
    }
    assert_eq!(a.document_json(), before);
    Ok(())
}

#[test]
fn shared_v5_refuses_image_layout() -> Result {
    let v5 = profile(5)?;
    let descriptor: Value = serde_json::from_str(&v5.descriptor_json())?;
    assert_eq!(descriptor.get("imageLayoutVersion"), None);
    let mut old = v5.create(&source(&v5, None), "101".into())?;
    assert!(layout(&mut old, "inline").is_err());
    assert!(v5.create(&source(&v5, Some(2)), "102".into()).is_err());
    Ok(())
}
