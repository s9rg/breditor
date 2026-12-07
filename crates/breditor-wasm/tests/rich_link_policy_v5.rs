//! Rich V5 (V4 plus `safeLinkV2`) through the Wasm bootstrap, descriptor, command and
//! checkpoint boundaries: contact links are admitted only by an explicit V5 owner.
#![cfg(feature = "experimental-rich-content")]
#[path = "../../breditor-core/tests/support/coverage_fixture.rs"]
#[allow(dead_code)]
mod fixture;
use breditor_wasm::{BreditorRichEditor, BreditorRichProfile, BreditorStringResult};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn read(mut r: BreditorStringResult) -> Result<String> {
    r.take_value().ok_or("read".into())
}
fn bootstrap(revision: u32) -> String {
    json!({"format":"breditor/profile-bootstrap","formatVersion":revision,"schema":{"name":"example/links","version":1},"extensions":[]}).to_string()
}
fn v5() -> Result<BreditorRichProfile> {
    BreditorRichProfile::from_standard_bootstrap_json_v5(&bootstrap(10))
        .take_profile()
        .ok_or("v5 profile".into())
}
fn v4() -> Result<BreditorRichProfile> {
    BreditorRichProfile::from_standard_bootstrap_json_v4(&bootstrap(9))
        .take_profile()
        .ok_or("v4 profile".into())
}
fn descriptor(p: &BreditorRichProfile) -> Result<Value> {
    Ok(serde_json::from_str(&read(p.descriptor_json())?)?)
}
fn link_run(text: &str, href: &str) -> Value {
    json!({"kind":"text","text":text,"formats":[{"type":"breditor-inline/link","properties":{"breditor-inline/href":href,"breditor-inline/new-window":false}}]})
}
/// Paragraph `p` ("Hello"), then image `img` (block `fig`, alt "Chart").
fn root(first: Value) -> Value {
    let mut paragraph = fixture::paragraph("p", "Hello");
    paragraph["children"] = Value::Array(vec![first]);
    let mut image = fixture::element("image", "fig", vec![]);
    image["properties"] = json!({"breditor/block-id":"fig","breditor/image-id":"img","breditor/asset-id":"asset","breditor/asset-generation":"gen","breditor/decorative":false,"breditor/alt-text":"Chart"});
    let mut root = fixture::element("document", "unused", vec![paragraph, image]);
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn plain() -> Value {
    root(json!({"kind":"text","text":"Hello","formats":[]}))
}
fn document(p: &BreditorRichProfile, root: &Value) -> Result<String> {
    let d = descriptor(p)?;
    Ok(json!({"format":"breditor/document","formatVersion":2,"schema":d["schema"],"schemaFingerprint":d["schemaFingerprint"],"root":root}).to_string())
}
fn owner(p: &BreditorRichProfile, root: &Value) -> Result<BreditorRichEditor> {
    p.create_editor(&document(p, root)?, "100").take_editor().ok_or("owner".into())
}
fn run(a: &mut BreditorRichEditor, c: &Value) -> String {
    a.execute(&a.observe(), &c.to_string()).status()
}
fn set_link(href: &str) -> Value {
    let formats = json!([{"type":"breditor-inline/link","properties":{"breditor-inline/href":href,"breditor-inline/new-window":false}}]).to_string();
    json!({"kind":"setInlineFormat","data":{"change":{"kind":"set","formatsJson":formats},"targets":[{"block":"p","start":"0","end":"5"}]}})
}
fn image_link(href: &str) -> Value {
    json!({"kind":"setImageLink","data":{"image":"img","href":href}})
}
fn paragraph_formats(a: &BreditorRichEditor) -> Result<Value> {
    let d: Value = serde_json::from_str(&read(a.observe().document_json())?)?;
    Ok(d["root"]["children"][0]["children"][0]["formats"].clone())
}

const CONTACTS: [&str; 4] = [
    "mailto:jane@example.com",
    "mailto:jane@example.com?subject=Hello%20there&cc=b@example.org",
    "tel:+1-555-555-0100",
    "sms:+15555550100?body=On%20my%20way",
];

#[test]
fn v5_descriptor_reports_language_five_and_link_policy_two() -> Result {
    let p = v5()?;
    let d = descriptor(&p)?;
    assert_eq!(d["richLanguageVersion"], 5);
    assert_eq!(d["linkPolicyVersion"], 2);
    for key in [
        "blockLayoutVersion",
        "listNumberingVersion",
        "textLanguageVersion",
        "imageLinkVersion",
        "detailsVersion",
        "mentionVersion",
        "tableCaptionVersion",
        "pageBreakVersion",
        "bookmarkVersion",
    ] {
        assert_eq!(d[key], 1, "{key}");
    }
    let plain_v5 =
        BreditorRichProfile::from_bootstrap_json_v5(&bootstrap(10)).take_profile().ok_or("v5")?;
    assert_eq!(descriptor(&plain_v5)?["linkPolicyVersion"], 2);
    // V4 keeps its exact descriptor: no link policy field (safeLinkV1).
    let old = descriptor(&v4()?)?;
    assert_eq!(old["richLanguageVersion"], 4);
    assert!(old.get("linkPolicyVersion").is_none());
    assert_ne!(old["schemaFingerprint"], d["schemaFingerprint"]);
    Ok(())
}

#[test]
fn bootstrap_formats_never_cross_languages() {
    for version in [6, 7, 8, 9, 11] {
        assert!(
            BreditorRichProfile::from_standard_bootstrap_json_v5(&bootstrap(version))
                .take_profile()
                .is_none(),
            "{version}"
        );
        assert!(
            BreditorRichProfile::from_bootstrap_json_v5(&bootstrap(version))
                .take_profile()
                .is_none(),
            "{version}"
        );
    }
    let v10 = bootstrap(10);
    for mut result in [
        BreditorRichProfile::from_standard_bootstrap_json_v1(&v10),
        BreditorRichProfile::from_standard_structural_bootstrap_json_v2(&v10),
        BreditorRichProfile::from_standard_layout_bootstrap_json_v3(&v10),
        BreditorRichProfile::from_standard_bootstrap_json_v4(&v10),
        BreditorRichProfile::from_bootstrap_json_v4(&v10),
    ] {
        assert!(result.take_profile().is_none());
    }
}

#[test]
fn v5_owner_sets_contact_links_and_v4_refuses_them() -> Result {
    let p = v5()?;
    for href in CONTACTS {
        let mut a = owner(&p, &plain())?;
        assert_eq!(run(&mut a, &set_link(href)), "content", "{href}");
        assert_eq!(paragraph_formats(&a)?[0]["properties"]["breditor-inline/href"], href);
        // Undo, redo and checkpoint restore keep the exact target.
        let mut b = p.restore_editor(&read(a.checkpoint_json())?).take_editor().ok_or("restore")?;
        assert_eq!(paragraph_formats(&b)?, paragraph_formats(&a)?);
        assert_eq!(run(&mut b, &json!({"kind":"undo"})), "undo");
        assert_eq!(paragraph_formats(&b)?, json!([]));
        assert_eq!(run(&mut b, &json!({"kind":"redo"})), "redo");
        assert_eq!(paragraph_formats(&b)?, paragraph_formats(&a)?);
        // Image links follow the same policy.
        assert_eq!(run(&mut a, &image_link(href)), "content", "{href}");
    }
    let old = v4()?;
    for href in CONTACTS {
        let mut a = owner(&old, &plain())?;
        let before = read(a.checkpoint_json())?;
        assert_eq!(run(&mut a, &set_link(href)), "error", "{href}");
        assert_eq!(run(&mut a, &image_link(href)), "error", "{href}");
        assert_eq!(read(a.checkpoint_json())?, before);
    }
    Ok(())
}

#[test]
fn v5_refuses_everything_safe_link_v2_refuses() -> Result {
    let p = v5()?;
    for href in [
        "javascript:alert(1)",
        "MAILTO:jane@example.com",
        "mailto:jane@Example.com",
        "mailto:jane@example.com?subject=Hello there",
        "mailto:jane@example.com?to=b@example.org",
        "tel:5555550100",
        "tel:+15555550100;ext=1",
        "sms:+15555550100?subject=x",
        "data:text/html,x",
        "ftp://example.com/",
    ] {
        let mut a = owner(&p, &plain())?;
        let before = read(a.checkpoint_json())?;
        assert_eq!(run(&mut a, &set_link(href)), "error", "{href}");
        assert_eq!(run(&mut a, &image_link(href)), "error", "{href}");
        assert_eq!(read(a.checkpoint_json())?, before);
        assert!(owner(&p, &root(link_run("Hello", href))).is_err(), "{href}");
    }
    // http(s) is unchanged.
    let mut a = owner(&p, &plain())?;
    assert_eq!(run(&mut a, &set_link("https://example.com/")), "content");
    Ok(())
}

#[test]
fn stored_contact_links_load_only_in_v5_and_checkpoints_never_cross() -> Result {
    let (new, old) = (v5()?, v4()?);
    let linked = root(link_run("Hello", "mailto:jane@example.com"));
    let a = owner(&new, &linked)?;
    assert!(owner(&old, &linked).is_err());
    // The V5 document and checkpoint are bound to the V5 fingerprint; V4 refuses both.
    assert!(old.create_editor(&document(&new, &linked)?, "100").take_editor().is_none());
    let checkpoint = read(a.checkpoint_json())?;
    assert!(old.restore_editor(&checkpoint).take_editor().is_none());
    assert!(new.restore_editor(&checkpoint).take_editor().is_some());
    // A V4 checkpoint (even without links) is refused by the V5 profile.
    let legacy = owner(&old, &plain())?;
    assert!(new.restore_editor(&read(legacy.checkpoint_json())?).take_editor().is_none());
    assert!(new.create_editor(&document(&old, &plain())?, "100").take_editor().is_none());
    Ok(())
}
