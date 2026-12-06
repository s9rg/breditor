//! Shared fixture contract for the standard inline value policy (`docs/FONT_AND_COLOR_POLICY.md`).
//! The TypeScript mirror runs the same fixture file; Rust is authoritative.
#![cfg(feature = "experimental-rich-content")]
use breditor_core::rich_content::{
    StandardFontPresetV1, StandardInlineValueAdmissionV1, StandardInlineValueKindV1,
    StandardInlineValuePolicyErrorV1, StandardInlineValuePolicyV1,
};
use serde_json::{Value, json};

type TestResult = Result<(), Box<dyn std::error::Error>>;

fn fixture() -> Result<Value, serde_json::Error> {
    serde_json::from_str(include_str!("fixtures/standard-inline-value-policy-v1.json"))
}
fn policy(fixture: &Value, name: &str) -> Result<StandardInlineValuePolicyV1, String> {
    StandardInlineValuePolicyV1::try_from_value(&fixture["policies"][name])
        .map_err(|e| format!("{name}: {e}"))
}
fn patch(mut value: Value, operations: &[Value]) -> Result<Value, String> {
    for operation in operations {
        let path = operation["path"].as_array().ok_or("path")?;
        let (last, parents) = path.split_last().ok_or("empty path")?;
        let mut target = &mut value;
        for key in parents {
            target = match key {
                Value::String(k) => target.get_mut(k.as_str()),
                Value::Number(n) => {
                    n.as_u64().and_then(|i| usize::try_from(i).ok()).and_then(|i| target.get_mut(i))
                }
                _ => None,
            }
            .ok_or("missing path")?;
        }
        let delete = operation["delete"].as_bool() == Some(true);
        match (last, target) {
            (Value::String(k), Value::Object(map)) => {
                if delete {
                    map.remove(k);
                } else {
                    map.insert(k.clone(), operation["value"].clone());
                }
            }
            (Value::Number(n), Value::Array(items)) => {
                let index = n.as_u64().and_then(|i| usize::try_from(i).ok()).ok_or("index")?;
                *items.get_mut(index).ok_or("index")? = operation["value"].clone();
            }
            _ => return Err("bad patch".into()),
        }
    }
    Ok(value)
}

#[test]
fn valid_policies_are_canonical() -> TestResult {
    let fixture = fixture()?;
    for name in ["narrow", "strict", "schema", "unicode"] {
        let parsed = policy(&fixture, name)?;
        let canonical: Value = serde_json::from_str(&parsed.to_json())?;
        assert_eq!(canonical, fixture["canonical"][name], "{name}");
        assert_eq!(StandardInlineValuePolicyV1::try_from_json(&parsed.to_json())?, parsed);
    }
    let schema: Value =
        serde_json::from_str(&StandardInlineValuePolicyV1::schema_default().to_json())?;
    assert_eq!(schema, fixture["canonical"]["schema"]);
    Ok(())
}

#[test]
fn malformed_policies_fail_with_the_fixture_code() -> TestResult {
    let fixture = fixture()?;
    for case in fixture["invalid"].as_array().ok_or("invalid")? {
        let name = case["name"].as_str().ok_or("name")?;
        let result = if let Some(text) = case["inputText"].as_str() {
            StandardInlineValuePolicyV1::try_from_json(text)
        } else if case.get("input").is_some() {
            StandardInlineValuePolicyV1::try_from_value(&case["input"])
        } else {
            let base = fixture["policies"][case["base"].as_str().ok_or("base")?].clone();
            let input = patch(base, case["patch"].as_array().ok_or("patch")?)?;
            StandardInlineValuePolicyV1::try_from_json(&input.to_string())
        };
        let code = result.err().map(StandardInlineValuePolicyErrorV1::code);
        assert_eq!(code, case["error"].as_str(), "{name}");
    }
    Ok(())
}

#[test]
fn admissions_match_the_fixture() -> TestResult {
    let fixture = fixture()?;
    for case in fixture["admissions"].as_array().ok_or("admissions")? {
        let policy = policy(&fixture, case["policy"].as_str().ok_or("policy")?)?;
        let kind = StandardInlineValueKindV1::from_token(case["kind"].as_str().ok_or("kind")?)
            .ok_or("kind")?;
        let value = case["value"].as_i64().ok_or("value")?;
        let actual = match policy.admit(kind, value) {
            StandardInlineValueAdmissionV1::Kept(v) => json!({"kind":"kept","value":v}),
            StandardInlineValueAdmissionV1::Adjusted(v) => json!({"kind":"adjusted","value":v}),
            StandardInlineValueAdmissionV1::Rejected => json!({"kind":"rejected"}),
        };
        assert_eq!(actual, case["result"], "{case}");
    }
    Ok(())
}

#[test]
fn font_matches_match_the_fixture() -> TestResult {
    let fixture = fixture()?;
    for case in fixture["fontMatches"].as_array().ok_or("fontMatches")? {
        let policy = policy(&fixture, case["policy"].as_str().ok_or("policy")?)?;
        let names: Vec<&str> =
            case["names"].as_array().ok_or("names")?.iter().filter_map(Value::as_str).collect();
        let actual = policy
            .match_font_family(&names)
            .map_or(Value::Null, |m| json!({"preset":m.preset().token(),"first":m.first()}));
        assert_eq!(actual, case["result"], "{case}");
    }
    Ok(())
}

#[test]
fn presets_round_trip_their_schema_integers() {
    for value in 1..=4 {
        let preset = StandardFontPresetV1::from_value(value);
        assert_eq!(preset.map(|p| i64::from(p.value())), Some(value));
    }
    assert_eq!(StandardFontPresetV1::from_value(0), None);
    assert_eq!(StandardFontPresetV1::from_value(5), None);
}

#[test]
fn oversized_input_is_a_shape_error() {
    let text = format!("{{\"format\":\"{}\"}}", "x".repeat(70 * 1024));
    assert_eq!(
        StandardInlineValuePolicyV1::try_from_json(&text),
        Err(StandardInlineValuePolicyErrorV1::Shape)
    );
}
