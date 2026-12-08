//! Rich V6 (V5 plus the V1 parity grammar slices) through the Wasm bootstrap, descriptor,
//! command and checkpoint boundaries. Slices 1–2: list markers and stored legal numbering.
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
    json!({"format":"breditor/profile-bootstrap","formatVersion":revision,"schema":{"name":"example/v6","version":1},"extensions":[]}).to_string()
}
fn v6() -> Result<BreditorRichProfile> {
    BreditorRichProfile::from_standard_bootstrap_json_v6(&bootstrap(11))
        .take_profile()
        .ok_or("v6 profile".into())
}
fn v5() -> Result<BreditorRichProfile> {
    BreditorRichProfile::from_standard_bootstrap_json_v5(&bootstrap(10))
        .take_profile()
        .ok_or("v5 profile".into())
}
fn descriptor(p: &BreditorRichProfile) -> Result<Value> {
    Ok(serde_json::from_str(&read(p.descriptor_json())?)?)
}
fn item(id: &str) -> Value {
    fixture::element("list-item", id, vec![fixture::paragraph(&format!("{id}-p"), id)])
}
fn root() -> Value {
    let mut ordered = fixture::element("ordered-list", "num", vec![item("a"), item("b")]);
    ordered["properties"]["breditor/start"] = json!(1);
    let bullets = fixture::element("bullet-list", "bul", vec![item("x")]);
    let mut root = fixture::element("document", "unused", vec![ordered, bullets]);
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn owner(p: &BreditorRichProfile) -> Result<BreditorRichEditor> {
    let d = descriptor(p)?;
    let input = json!({"format":"breditor/document","formatVersion":2,"schema":d["schema"],"schemaFingerprint":d["schemaFingerprint"],"root":root()}).to_string();
    p.create_editor(&input, "100").take_editor().ok_or("owner".into())
}
fn run(a: &mut BreditorRichEditor, c: &Value) -> String {
    a.execute(&a.observe(), &c.to_string()).status()
}
fn properties(a: &BreditorRichEditor, child: usize) -> Result<Value> {
    let d: Value = serde_json::from_str(&read(a.observe().document_json())?)?;
    Ok(d["root"]["children"][child]["properties"].clone())
}

#[test]
fn v6_has_its_own_bootstrap_descriptor_and_fingerprint() -> Result {
    let (six, five) = (v6()?, v5()?);
    let (d6, d5) = (descriptor(&six)?, descriptor(&five)?);
    assert_eq!(d6["richLanguageVersion"], 6);
    assert_eq!(d6["linkPolicyVersion"], 2);
    assert_eq!(d6["listMarkerVersion"], 1);
    assert_eq!(d6["listNumberingVersion"], 1);
    assert!(d5.get("listMarkerVersion").is_none());
    assert_ne!(d6["schemaFingerprint"], d5["schemaFingerprint"]);
    // Factories never cross bootstrap formats.
    assert!(
        BreditorRichProfile::from_standard_bootstrap_json_v6(&bootstrap(10))
            .take_profile()
            .is_none()
    );
    assert!(
        BreditorRichProfile::from_standard_bootstrap_json_v5(&bootstrap(11))
            .take_profile()
            .is_none()
    );
    assert!(BreditorRichProfile::from_bootstrap_json_v6(&bootstrap(11)).take_profile().is_some());
    assert_eq!(owner(&six)?.list_marker_version(), "1");
    assert_eq!(owner(&five)?.list_marker_version(), "0");
    Ok(())
}

#[test]
fn v6_commands_change_markers_and_legal_numbering_and_v5_refuses_them() -> Result {
    let mut a = owner(&v6()?)?;
    for command in [
        json!({"kind":"setBulletStyle","data":{"list":"bul","style":"square"}}),
        json!({"kind":"setListItemValue","data":{"item":"b","value":7}}),
        json!({"kind":"setListNumbering","data":{"list":"num","style":"decimal-leading-zero","legal":true}}),
    ] {
        assert_eq!(run(&mut a, &command), "content", "{command}");
    }
    assert_eq!(properties(&a, 1)?["breditor/bullet-style"], 3);
    assert_eq!(properties(&a, 0)?["breditor/list-style"], 6);
    assert_eq!(properties(&a, 0)?["breditor/list-legal"], true);
    let checkpoint = read(a.checkpoint_json())?;
    let restored = v6()?.restore_editor(&checkpoint).take_editor().ok_or("restore")?;
    assert_eq!(read(restored.observe().document_json())?, read(a.observe().document_json())?);
    assert!(
        v5()?.restore_editor(&checkpoint).take_editor().is_none(),
        "V5 refuses a V6 checkpoint"
    );
    let mut old = owner(&v5()?)?;
    for command in [
        json!({"kind":"setBulletStyle","data":{"list":"bul","style":"square"}}),
        json!({"kind":"setListItemValue","data":{"item":"b","value":7}}),
        json!({"kind":"setListNumbering","data":{"list":"num","style":"decimal-leading-zero"}}),
        json!({"kind":"setListNumbering","data":{"list":"num","legal":true}}),
    ] {
        assert_eq!(run(&mut old, &command), "error", "{command}");
    }
    Ok(())
}
