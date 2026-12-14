//! Local V6 opt-in grammar and admission through the exact Wasm API.
#![cfg(feature = "experimental-rich-content")]

use breditor_wasm::BreditorRichProfile;
use serde_json::{Value, json};

type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn config(opt_in: bool) -> Value {
    let mut value = json!({"format":"breditor/profile-bootstrap","formatVersion":11,
        "schema":{"name":"breditor-editor/standard","version":6},"extensions":[]});
    if opt_in {
        value["crossReferences"] = json!("headings-v1");
    }
    value
}

fn profile(opt_in: bool) -> Result<BreditorRichProfile> {
    BreditorRichProfile::from_standard_bootstrap_json_v6(&config(opt_in).to_string())
        .take_profile()
        .ok_or("missing profile".into())
}

fn document(profile: &BreditorRichProfile, literal: Option<Value>) -> Result<String> {
    let descriptor: Value =
        serde_json::from_str(&profile.descriptor_json().take_value().ok_or("descriptor")?)?;
    let text =
        json!({"kind":"text","text":"Heading","formats":literal.into_iter().collect::<Vec<_>>()});
    let body = json!({"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":"para"},"children":[text]});
    let root = json!({"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"doc"},"children":[body]});
    Ok(json!({"format":"breditor/document","formatVersion":2,"schema":descriptor["schema"],"schemaFingerprint":descriptor["schemaFingerprint"],"root":root}).to_string())
}

#[test]
fn only_the_opted_in_v6_grammar_admits_the_heading_unit() -> Result {
    let plain = profile(false)?;
    let references = profile(true)?;
    let value = json!({"type":"breditor/cross-reference","properties":{
        "breditor/xref-cached":"Heading","breditor/xref-display":1,"breditor/xref-target":"heading:absent"}});
    // The document can retain a dangling reference and its last computed label.
    let owner = references
        .create_editor(&document(&references, Some(value.clone()))?, "20")
        .take_editor()
        .ok_or("owner")?;
    assert_eq!(owner.cross_reference_version(), "1");
    let saved = owner.checkpoint_json().take_value().ok_or("checkpoint")?;
    let restored = references.restore_editor(&saved).take_editor().ok_or("restore")?;
    assert_eq!(restored.checkpoint_json().take_value().as_deref(), Some(saved.as_str()));
    assert!(plain.restore_editor(&saved).take_editor().is_none());
    assert!(
        plain.create_editor(&document(&plain, Some(value.clone()))?, "20").take_editor().is_none()
    );
    for (property, invalid) in [
        ("breditor/xref-target", json!("note:n")),
        ("breditor/xref-display", json!(3)),
        ("breditor/xref-cached", json!("Partial")),
        ("breditor/xref-cached", json!("\n")),
        ("breditor/xref-target", json!("heading:invalid id")),
    ] {
        let mut literal = value.clone();
        literal["properties"][property] = invalid;
        assert!(
            references
                .create_editor(&document(&references, Some(literal))?, "20")
                .take_editor()
                .is_none()
        );
    }
    Ok(())
}

#[test]
fn the_bootstrap_opt_in_is_strictly_local_v6() {
    for invalid in [json!(null), json!("unknown"), json!(true), json!(["headings-v1"])] {
        let mut input = config(true);
        input["crossReferences"] = invalid;
        assert!(
            BreditorRichProfile::from_standard_bootstrap_json_v6(&input.to_string())
                .take_profile()
                .is_none()
        );
    }
    let mut input = config(true);
    input["formatVersion"] = json!(10);
    assert!(
        BreditorRichProfile::from_standard_bootstrap_json_v5(&input.to_string())
            .take_profile()
            .is_none()
    );
}
