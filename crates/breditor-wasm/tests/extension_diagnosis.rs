//! Public extension manifest and diagnostics (`diagnoseProfileBootstrapJson`, V1 catalog case
//! extension-compose-configure-and-depend): valid declarations resolve deterministically with their
//! dependencies; invalid ones fail before any profile, document or dispatch exists, naming the
//! rejected declaration.
#![cfg(feature = "experimental-rich-content")]
#![allow(clippy::needless_pass_by_value)] // Helpers take owned JSON literals for readable call sites.
use breditor_wasm::{
    BreditorCompiledProfile, BreditorRichProfile, diagnose_profile_bootstrap_json,
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn extension(
    name: &str,
    version: u32,
    dependencies: &[(&str, u32)],
    conflicts: &[(&str, u32)],
    format: &str,
) -> Value {
    let ids = |list: &[(&str, u32)]| {
        list.iter()
            .map(|(name, version)| json!({"name":name,"version":version}))
            .collect::<Vec<_>>()
    };
    json!({"id":{"name":name,"version":version},"dependencies":ids(dependencies),"conflicts":ids(conflicts),
        "inlineFormats":[{"kind":format,"revision":1}],"inlineFormatPropertyContracts":[],"inlineFormatToggles":[],"inlineFormatSets":[]})
}
fn bootstrap(extensions: Vec<Value>) -> String {
    json!({"format":"breditor/profile-bootstrap","formatVersion":2,"schema":{"name":"example/extensions","version":1},"extensions":extensions}).to_string()
}
fn diagnose(extensions: Vec<Value>) -> Result<Value> {
    Ok(serde_json::from_str(&diagnose_profile_bootstrap_json(&bootstrap(extensions)))?)
}
/// The ordinary factory refuses the same input before any profile exists.
fn refused(extensions: Vec<Value>) -> bool {
    BreditorCompiledProfile::from_bootstrap_json_v2(&bootstrap(extensions)).take_profile().is_none()
}

#[test]
fn a_dependency_chain_resolves_deterministically_with_its_manifest() -> Result {
    let base = extension("example/base", 1, &[], &[], "example/base-mark");
    let child = extension(
        "example/child",
        2,
        &[("example/base", 1)],
        &[("example/other", 1)],
        "example/child-mark",
    );
    // Declaration order does not change the resolution.
    for extensions in [vec![child.clone(), base.clone()], vec![base.clone(), child.clone()]] {
        let result = diagnose(extensions.clone())?;
        assert_eq!(result["ok"], true);
        assert_eq!(
            result["extensions"],
            json!([
                {"id":"example/base@1","dependencies":[],"conflicts":[],"inlineFormats":["example/base-mark"],"options":{},"authoringFormats":["example/base-mark"]},
                {"id":"example/child@2","dependencies":["example/base@1"],"conflicts":["example/other@1"],"inlineFormats":["example/child-mark"],"options":{},"authoringFormats":["example/child-mark"]}
            ])
        );
        assert!(!refused(extensions));
    }
    Ok(())
}

#[test]
fn invalid_configurations_name_the_rejected_declaration() -> Result {
    let base = extension("example/base", 1, &[], &[], "example/base-mark");
    let cases: Vec<(Vec<Value>, &str, Option<u64>)> = vec![
        // A missing dependency names the dependent extension and the missing one.
        (
            vec![extension("example/child", 1, &[("example/base", 1)], &[], "example/child-mark")],
            "example/child@1",
            Some(0),
        ),
        // A duplicate ID.
        (vec![base.clone(), base.clone()], "example/base@1", Some(0)),
        // An incompatible version: the dependency asks for base@2, base@1 is installed.
        (
            vec![
                base.clone(),
                extension("example/child", 1, &[("example/base", 2)], &[], "example/child-mark"),
            ],
            "example/child@1",
            Some(1),
        ),
        // Two versions of one name.
        (
            vec![base.clone(), extension("example/base", 2, &[], &[], "example/base-mark-2")],
            "example/base",
            Some(0),
        ),
        // An explicit conflict with an installed extension.
        (
            vec![
                base.clone(),
                extension("example/child", 1, &[], &[("example/base", 1)], "example/child-mark"),
            ],
            "example/child@1",
            Some(1),
        ),
        // A dependency cycle.
        (
            vec![
                extension("example/a", 1, &[("example/b", 1)], &[], "example/a-mark"),
                extension("example/b", 1, &[("example/a", 1)], &[], "example/b-mark"),
            ],
            "example/a@1",
            Some(0),
        ),
    ];
    for (extensions, named, declaration) in cases {
        let result = diagnose(extensions.clone())?;
        assert_eq!(result["ok"], false, "{result}");
        let message = result["message"].as_str().ok_or("message")?;
        assert!(message.contains(named), "{message} names {named}");
        assert_eq!(result["declaration"].as_u64(), declaration, "{result}");
        assert!(refused(extensions), "{message}");
    }
    Ok(())
}

#[test]
fn a_malformed_declaration_is_identified_by_index() -> Result {
    let mut bad = extension("example/bad", 1, &[], &[], "example/bad-mark");
    bad["id"]["name"] = json!("not a qualified name");
    let result = diagnose(vec![extension("example/base", 1, &[], &[], "example/base-mark"), bad])?;
    assert_eq!(result["ok"], false);
    assert_eq!(result["declaration"], 1);
    assert!(
        result["message"]
            .as_str()
            .ok_or("message")?
            .starts_with("extension declaration 1 is invalid")
    );
    let result: Value = serde_json::from_str(&diagnose_profile_bootstrap_json("{"))?;
    assert_eq!(result["ok"], false);
    assert_eq!(result["declaration"], Value::Null);
    Ok(())
}

// Typed extension options with overrides (bootstrap V11, rich V6): the effective configuration is in
// the manifest, a boolean option gates only which formats are advertised for authoring, and the
// schema fingerprint is the same for every configuration.
fn optioned(gate_default: bool) -> Value {
    json!({"id":{"name":"example/levels","version":1},"dependencies":[{"name":"example/base","version":1}],"conflicts":[],
        "inlineFormats":[{"kind":"example/level-mark","revision":1,"enabledBy":"example/editable"},{"kind":"example/flag-mark","revision":1}],
        "inlineFormatPropertyContracts":[{"formatKind":"example/level-mark","properties":[
            {"name":"example/level","presence":"required","valueType":{"kind":"integer","minimum":1,"maximum":3}}]}],
        "inlineFormatToggles":[],"inlineFormatSets":[],
        "options":[
            {"name":"example/editable","valueType":{"kind":"boolean"},"default":gate_default},
            {"name":"example/depth","valueType":{"kind":"integer","minimum":1,"maximum":3},"default":2},
            {"name":"example/style","valueType":{"kind":"enum","values":["plain","badge"]},"default":"plain"}]})
}
fn bootstrap_v11(extensions: Vec<Value>, overrides: Option<Value>) -> String {
    let mut value = json!({"format":"breditor/profile-bootstrap","formatVersion":11,"schema":{"name":"example/options","version":1},"extensions":extensions});
    if let Some(overrides) = overrides {
        value["extensionOptions"] = overrides;
    }
    value.to_string()
}
fn base() -> Value {
    extension("example/base", 1, &[], &[], "example/base-mark")
}
fn profile_v11(json: &str) -> Option<Value> {
    let profile = BreditorRichProfile::from_bootstrap_json_v6(json).take_profile()?;
    serde_json::from_str(&profile.descriptor_json().take_value()?).ok()
}

#[test]
fn option_overrides_resolve_into_the_manifest_and_gate_only_advertised_formats() -> Result {
    let defaults = bootstrap_v11(vec![optioned(true), base()], None);
    let overridden = bootstrap_v11(
        vec![base(), optioned(true)],
        Some(json!([{"extension":{"name":"example/levels","version":1},"values":[
            {"name":"example/editable","value":false},{"name":"example/style","value":"badge"}]}])),
    );
    let manifest = |json: &str| -> Result<Value> {
        let result: Value = serde_json::from_str(&diagnose_profile_bootstrap_json(json))?;
        assert_eq!(result["ok"], true, "{result}");
        Ok(result["extensions"][1].clone())
    };
    let before = manifest(&defaults)?;
    assert_eq!(before["dependencies"], json!(["example/base@1"]));
    assert_eq!(
        before["options"],
        json!({"example/depth":2,"example/editable":true,"example/style":"plain"})
    );
    assert_eq!(before["authoringFormats"], json!(["example/level-mark", "example/flag-mark"]));
    let after = manifest(&overridden)?;
    assert_eq!(
        after["options"],
        json!({"example/depth":2,"example/editable":false,"example/style":"badge"})
    );
    assert_eq!(after["authoringFormats"], json!(["example/flag-mark"]));
    // Both configurations compile to one grammar: the gated format stays storable.
    let (on, off) =
        (profile_v11(&defaults).ok_or("defaults")?, profile_v11(&overridden).ok_or("override")?);
    assert_eq!(on["schemaFingerprint"], off["schemaFingerprint"]);
    Ok(())
}

#[test]
fn invalid_options_fail_before_any_profile_naming_the_declaration() -> Result {
    let levels = |edit: &dyn Fn(&mut Value)| {
        let mut value = optioned(true);
        edit(&mut value);
        value
    };
    let set = |name: &str, value: Value| {
        Some(
            json!([{"extension":{"name":"example/levels","version":1},"values":[{"name":name,"value":value}]}]),
        )
    };
    let cases: Vec<(String, Option<usize>)> = vec![
        (bootstrap_v11(vec![base(), optioned(true)], set("example/missing", json!(true))), Some(1)),
        (bootstrap_v11(vec![base(), optioned(true)], set("example/depth", json!(4))), Some(1)),
        (bootstrap_v11(vec![base(), optioned(true)], set("example/depth", json!(2.5))), Some(1)),
        (bootstrap_v11(vec![base(), optioned(true)], set("example/style", json!("loud"))), Some(1)),
        (
            bootstrap_v11(vec![base(), optioned(true)], set("example/editable", json!("yes"))),
            Some(1),
        ),
        (
            bootstrap_v11(
                vec![base(), optioned(true)],
                Some(json!([{"extension":{"name":"example/levels","version":2},"values":[]}])),
            ),
            None,
        ),
        (
            bootstrap_v11(
                vec![base(), optioned(true)],
                Some(json!([{"extension":{"name":"example/levels","version":1},"values":[]},
                    {"extension":{"name":"example/levels","version":1},"values":[]}])),
            ),
            Some(1),
        ),
        (
            bootstrap_v11(vec![base(), levels(&|v| v["options"][1]["default"] = json!(9))], None),
            Some(1),
        ),
        (
            bootstrap_v11(
                vec![
                    base(),
                    levels(&|v| v["options"][2]["valueType"]["values"] = json!(["a", "a"])),
                ],
                None,
            ),
            Some(1),
        ),
        (
            bootstrap_v11(
                vec![base(), levels(&|v| v["options"][1]["name"] = json!("example/editable"))],
                None,
            ),
            Some(1),
        ),
        (
            bootstrap_v11(
                vec![
                    base(),
                    levels(&|v| v["inlineFormats"][0]["enabledBy"] = json!("example/depth")),
                ],
                None,
            ),
            Some(1),
        ),
    ];
    for (json, declaration) in cases {
        let result: Value = serde_json::from_str(&diagnose_profile_bootstrap_json(&json))?;
        assert_eq!(result["ok"], false, "{json}");
        assert_eq!(result["declaration"], json!(declaration), "{result}");
        let message = result["message"].as_str().unwrap_or_default();
        assert!(message.contains("option") || message.contains("Option"), "{message}");
        assert!(profile_v11(&json).is_none(), "{json}");
    }
    // Options are bootstrap V11 only: older formats refuse them, and an explicit null is refused.
    let mut older: Value =
        serde_json::from_str(&bootstrap_v11(vec![base(), optioned(true)], None))?;
    older["formatVersion"] = json!(9);
    let result: Value = serde_json::from_str(&diagnose_profile_bootstrap_json(&older.to_string()))?;
    assert_eq!(result["ok"], false);
    let mut null: Value = serde_json::from_str(&bootstrap_v11(vec![base()], None))?;
    null["extensionOptions"] = Value::Null;
    assert!(profile_v11(&null.to_string()).is_none());
    Ok(())
}
