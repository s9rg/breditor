//! Public extension manifest and diagnostics (`diagnoseProfileBootstrapJson`, V1 catalog case
//! extension-compose-configure-and-depend): valid declarations resolve deterministically with their
//! dependencies; invalid ones fail before any profile, document or dispatch exists, naming the
//! rejected declaration.
#![cfg(feature = "experimental-rich-content")]
#![allow(clippy::needless_pass_by_value)] // Helpers take owned JSON literals for readable call sites.
use breditor_wasm::{BreditorCompiledProfile, diagnose_profile_bootstrap_json};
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
                {"id":"example/base@1","dependencies":[],"conflicts":[],"inlineFormats":["example/base-mark"]},
                {"id":"example/child@2","dependencies":["example/base@1"],"conflicts":["example/other@1"],"inlineFormats":["example/child-mark"]}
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
