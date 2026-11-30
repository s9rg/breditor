//! Frozen combined subscript/superscript read over the optional standard inline preset.
#![cfg(feature = "experimental-rich-content")]
#[path = "../../breditor-core/tests/support/coverage_fixture.rs"]
mod fixture;
use breditor_wasm::{BreditorRichEditor, BreditorRichProfile, BreditorStringResult};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;
const SUB: &str = "breditor-inline/subscript";
const SUP: &str = "breditor-inline/superscript";
fn read(mut r: BreditorStringResult) -> Result<String> {
    r.take_value().ok_or("value".into())
}
fn editor(standard: bool, root: &Value) -> Result<BreditorRichEditor> {
    let config=json!({"format":"breditor/profile-bootstrap","formatVersion":7,"schema":{"name":"example/script-wasm","version":1},"extensions":[]}).to_string();
    let p = if standard {
        BreditorRichProfile::from_standard_structural_bootstrap_json_v2(&config)
    } else {
        BreditorRichProfile::from_structural_bootstrap_json_v2(&config)
    }
    .take_profile()
    .ok_or("profile")?;
    let b: Value = serde_json::from_str(&read(p.descriptor_json())?)?;
    let input=json!({"format":"breditor/document","formatVersion":2,"schema":b["schema"],"schemaFingerprint":b["schemaFingerprint"],"root":root}).to_string();
    Ok(p.create_editor(&input, "100").take_editor().ok_or("editor")?)
}
fn run(a: &mut BreditorRichEditor, c: &Value, status: &str) -> Result {
    let r = a.execute(&a.observe(), &c.to_string());
    if r.status() != status {
        return Err(format!("expected {status}, got {}", r.status()).into());
    }
    Ok(())
}
fn text(a: u64, b: u64) -> Value {
    json!({"kind":"text","anchor":{"block":"p","offset":a.to_string(),"affinity":"after"},"focus":{"block":"p","offset":b.to_string(),"affinity":"after"}})
}
fn select(a: &mut BreditorRichEditor, selection: &Value) -> Result {
    run(a, &json!({"kind":"setSelection","selection":selection}), "selection")
}
fn state(a: &BreditorRichEditor) -> Result<Value> {
    let r: Value = serde_json::from_str(&read(a.observe().standard_script_state_json())?)?;
    assert_eq!(r["format"], "breditor/standard-script-state");
    assert_eq!(r["formatVersion"], 1);
    Ok(r["state"].clone())
}
fn set(kind: &str) -> Value {
    json!({"kind":"set","formatsJson":json!([{"type":kind,"properties":{}}]).to_string()})
}
fn remove(kind: &str) -> Value {
    json!({"kind":"remove","formatsJson":json!([{"type":kind,"properties":{}}]).to_string()})
}
fn runs() -> Value {
    let run = |text: &str, kinds: &[&str]| json!({"kind":"text","text":text,"formats":kinds.iter().map(|k| json!({"type":k,"properties":{}})).collect::<Vec<_>>()});
    json!({"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"d"},"children":[
        {"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":"p"},"children":[
            run("ab", &[SUB]), run("cd", &[]), run("ef", &[SUP]), run("gh", &[SUB, SUP])
        ]}
    ]})
}

#[test]
fn frozen_reads_report_partial_and_conflicting_scripts_exactly() -> Result {
    let mut a = editor(true, &runs())?;
    let mixed = |conflicting, subscript, superscript| json!({"kind":"mixed","conflicting":conflicting,"subscript":subscript,"superscript":superscript});
    for ((x, y), expected) in [
        ((0, 2), json!({"kind":"subscript"})),
        ((2, 4), json!({"kind":"baseline"})),
        ((4, 6), json!({"kind":"superscript"})),
        // Partly sub, partly baseline, partly super.
        ((1, 5), mixed(false, true, true)),
        ((0, 3), mixed(false, true, false)),
        ((3, 6), mixed(false, false, true)),
        ((5, 7), mixed(true, true, true)),
        // Carets inherit their run.
        ((1, 1), json!({"kind":"subscript"})),
        ((7, 7), mixed(true, true, true)),
    ] {
        select(&mut a, &text(x, y))?;
        assert_eq!(state(&a)?, expected, "{x}..{y}");
    }
    // An observation is frozen: a later edit does not change its read.
    select(&mut a, &text(0, 3))?;
    let frozen = a.observe();
    let before = read(frozen.standard_script_state_json())?;
    run(
        &mut a,
        &json!({"kind":"changeSelectionFormats","data":{"changes":[remove(SUB), set(SUP)]}}),
        "content",
    )?;
    assert_eq!(read(frozen.standard_script_state_json())?, before);
    assert_eq!(state(&a)?, json!({"kind":"superscript"}));
    Ok(())
}

#[test]
fn caret_pending_formats_are_read_without_content_changes() -> Result {
    let mut a = editor(true, &runs())?;
    select(&mut a, &text(3, 3))?;
    assert_eq!(state(&a)?, json!({"kind":"baseline"}));
    let document = read(a.observe().document_json())?;
    run(
        &mut a,
        &json!({"kind":"changeSelectionFormats","data":{"changes":[set(SUB)]}}),
        "typing",
    )?;
    assert_eq!(state(&a)?, json!({"kind":"subscript"}));
    // The exclusive switch replaces the pending script.
    run(
        &mut a,
        &json!({"kind":"changeSelectionFormats","data":{"changes":[remove(SUB), set(SUP)]}}),
        "typing",
    )?;
    assert_eq!(state(&a)?, json!({"kind":"superscript"}));
    // Pending changes and reads never touch content.
    assert_eq!(read(a.observe().document_json())?, document);
    Ok(())
}

#[test]
fn grid_selections_use_selection_family_applicability_and_other_profiles_reject() -> Result {
    let mut a = editor(true, &fixture::root())?;
    let c = json!({"table":"t","row":"r1","column":"c1"});
    select(&mut a, &json!({"kind":"grid","anchor":c,"focus":c}))?;
    assert_eq!(state(&a)?, json!({"kind":"baseline"}));
    run(
        &mut a,
        &json!({"kind":"changeSelectionFormats","data":{"changes":[set(SUB)]}}),
        "content",
    )?;
    assert_eq!(state(&a)?, json!({"kind":"subscript"}));
    // The original inline read family stays unavailable for grids.
    let old: Value = serde_json::from_str(&read(a.observe().inline_format_state_json(SUB))?)?;
    assert_eq!(old["state"]["kind"], "unavailable");
    let plain = editor(false, &fixture::root())?;
    assert_eq!(plain.observe().standard_script_state_json().status(), "error");
    Ok(())
}
