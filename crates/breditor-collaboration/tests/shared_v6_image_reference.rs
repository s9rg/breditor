//! Shared rich V6 reference images (`docs/RICH_LANGUAGE_V6.md` slice 6): a seeded reference image
//! replicates with its URL and binds no retained asset; replacing it with an uploaded asset is one
//! atomic source change (the URL is gone, undo restores it); shared V5 refuses a reference.
use breditor_collaboration::rich_replica::{
    RichReplica, SharedRichProfile,
    actions::{Command, ReplaceImage},
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const SCHEMA: &str = "example/shared-v6-image-reference";
const URL: &str = "https://images.example.com/chart.png";
fn profile(version: u32) -> Result<SharedRichProfile> {
    let config = json!({"format":"breditor/shared-rich-profile","formatVersion":version,"schema":{"name":SCHEMA,"version":1},"extensions":[]}).to_string();
    Ok(match version {
        5 => SharedRichProfile::from_standard_configuration_json_v5(&config)?,
        _ => SharedRichProfile::from_standard_configuration_json_v6(&config)?,
    })
}
fn source(p: &SharedRichProfile) -> String {
    let image = json!({"kind":"element","type":"breditor/image","entityId":null,"properties":{"breditor/block-id":"fig","breditor/image-id":"img","breditor/image-src":URL,"breditor/decorative":false,"breditor/alt-text":"Chart"},"children":[]});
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

#[test]
fn a_seeded_reference_replicates_without_a_retained_asset() -> Result {
    let p = profile(6)?;
    let mut a = p.create(&source(&p), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    assert_eq!(image(&b)?["breditor/image-src"], URL);
    assert_eq!(image(&b)?.get("breditor/asset-id"), None);
    assert!(a.retained_asset_references_guarded(&a.observe()?)?.is_empty());
    sync(&mut a, &mut b)?;
    assert_eq!(image(&a)?, image(&b)?);
    Ok(())
}

#[test]
fn replacing_a_reference_with_an_asset_is_atomic_and_undoable() -> Result {
    let p = profile(6)?;
    let mut a = p.create(&source(&p), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    assert!(a.apply(vec![Command::ReplaceImage(ReplaceImage {
        block: "fig".into(),
        asset: "uploaded".into(),
        generation: "gen-1".into(),
    })])?);
    sync(&mut a, &mut b)?;
    let replaced = image(&b)?;
    assert_eq!(replaced["breditor/asset-id"], "uploaded");
    assert_eq!(replaced.get("breditor/image-src"), None);
    assert_eq!(replaced["breditor/alt-text"], "Chart");
    let retained = a.retained_asset_references_guarded(&a.observe()?)?;
    assert_eq!(retained.len(), 1);
    assert_eq!(retained[0].asset().as_str(), "uploaded");
    assert!(a.undo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(image(&b)?["breditor/image-src"], URL);
    assert_eq!(image(&b)?.get("breditor/asset-id"), None);
    Ok(())
}

#[test]
fn shared_v5_refuses_a_reference_image() -> Result {
    let p = profile(5)?;
    assert!(p.create(&source(&p), "101".into()).is_err());
    Ok(())
}
