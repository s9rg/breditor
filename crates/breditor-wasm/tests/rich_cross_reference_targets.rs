//! Local V6 `crossReferences: "targets-v1"` through the exact Wasm API: bookmark, note and
//! caption targets, and the page and relative displays.
#![cfg(feature = "experimental-rich-content")]
#![allow(clippy::needless_pass_by_value)]

use breditor_wasm::{BreditorRichEditor, BreditorRichProfile};
use serde_json::{Value, json};

type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn profile(option: &str) -> Result<BreditorRichProfile> {
    let config = json!({"format":"breditor/profile-bootstrap","formatVersion":11,
        "schema":{"name":"breditor-editor/standard","version":6},"extensions":[],"crossReferences":option});
    BreditorRichProfile::from_standard_bootstrap_json_v6(&config.to_string())
        .take_profile()
        .ok_or("missing profile".into())
}

fn element(kind: &str, properties: Value, children: Vec<Value>) -> Value {
    json!({"kind":"element","type":format!("breditor/{kind}"),"entityId":null,"properties":properties,"children":children})
}

fn text(value: &str) -> Value {
    json!({"kind":"text","text":value,"formats":[]})
}

fn document(profile: &BreditorRichProfile, extra: Vec<Value>) -> Result<String> {
    let descriptor: Value =
        serde_json::from_str(&profile.descriptor_json().take_value().ok_or("descriptor")?)?;
    let note = json!({"type":"breditor/note-reference","properties":{"breditor/note-id":"fn1","breditor/note-kind":1}});
    let mut children = vec![
        element("paragraph", json!({"breditor/block-id":"p"}), vec![text("See ")]),
        element(
            "heading",
            json!({"breditor/block-id":"h","breditor/level":1,"breditor/bookmark":"mark"}),
            vec![text("Heading")],
        ),
        element(
            "paragraph",
            json!({"breditor/block-id":"q"}),
            vec![text("Claim"), json!({"kind":"text","text":"*","formats":[note]})],
        ),
    ];
    children.extend(extra);
    children.push(element(
        "notes",
        json!({"breditor/block-id":"breditor-notes"}),
        vec![element(
            "note",
            json!({"breditor/block-id":"note","breditor/note-id":"fn1","breditor/note-kind":1}),
            vec![element(
                "paragraph",
                json!({"breditor/block-id":"body"}),
                vec![text("Note text")],
            )],
        )],
    ));
    let root = element("document", json!({"breditor/document-id":"doc"}), children);
    Ok(json!({"format":"breditor/document","formatVersion":2,"schema":descriptor["schema"],"schemaFingerprint":descriptor["schemaFingerprint"],"root":root}).to_string())
}

fn reference(target: &str, display: i64, cached: &str) -> Value {
    json!({"kind":"text","text":cached,"formats":[{"type":"breditor/cross-reference","properties":{
        "breditor/xref-cached":cached,"breditor/xref-display":display,"breditor/xref-target":target}}]})
}

fn children(owner: &BreditorRichEditor, block: usize) -> Result<Value> {
    let value: Value =
        serde_json::from_str(&owner.observe().document_json().take_value().ok_or("document")?)?;
    Ok(value["root"]["children"][block]["children"].clone())
}

#[test]
fn targets_v1_has_its_own_fingerprint_and_version() -> Result {
    let targets = profile("targets-v1")?;
    let headings = profile("headings-v1")?;
    let descriptor = |profile: &BreditorRichProfile| -> Result<Value> {
        Ok(serde_json::from_str(&profile.descriptor_json().take_value().ok_or("descriptor")?)?)
    };
    let (wide, narrow) = (descriptor(&targets)?, descriptor(&headings)?);
    assert_ne!(wide["schemaFingerprint"], narrow["schemaFingerprint"]);
    assert_eq!(wide["crossReferenceVersion"], 2);
    assert_eq!(narrow["crossReferenceVersion"], 1);
    let saved = reference("note:fn1", 3, "4");
    let owner = targets
        .create_editor(
            &document(
                &targets,
                vec![element("paragraph", json!({"breditor/block-id":"r"}), vec![saved.clone()])],
            )?,
            "20",
        )
        .take_editor()
        .ok_or("owner")?;
    assert_eq!(owner.cross_reference_version(), "2");
    let checkpoint = owner.checkpoint_json().take_value().ok_or("checkpoint")?;
    assert!(headings.restore_editor(&checkpoint).take_editor().is_none());
    // The heading-only grammar refuses other targets and displays in stored documents.
    for value in [reference("note:fn1", 1, "Note text"), reference("heading:h", 3, "4")] {
        let input = document(
            &headings,
            vec![element("paragraph", json!({"breditor/block-id":"r"}), vec![value])],
        )?;
        assert!(headings.create_editor(&input, "20").take_editor().is_none());
    }
    // The wide grammar refuses unknown kinds, invalid identities and display 5.
    for value in [
        reference("figure:h", 1, "x"),
        reference("note:Bad", 1, "x"),
        reference("heading:h", 5, "x"),
    ] {
        let input = document(
            &targets,
            vec![element("paragraph", json!({"breditor/block-id":"r"}), vec![value])],
        )?;
        assert!(targets.create_editor(&input, "20").take_editor().is_none());
    }
    Ok(())
}

#[test]
fn commands_resolve_every_target_and_display() -> Result {
    let profile = profile("targets-v1")?;
    let mut owner =
        profile.create_editor(&document(&profile, vec![])?, "20").take_editor().ok_or("owner")?;
    let mut offset = 4;
    let mut expected = vec![text("See ")];
    for (data, value) in [
        (
            json!({"target":"bookmark:mark","display":"text"}),
            reference("bookmark:mark", 1, "Heading"),
        ),
        (json!({"target":"note:fn1","display":"ordinal"}), reference("note:fn1", 2, "1")),
        (json!({"target":"note:fn1","display":"text"}), reference("note:fn1", 1, "Note text")),
        (json!({"heading":"h","display":"relative"}), reference("heading:h", 4, "below")),
        (json!({"target":"heading:h","display":"page"}), reference("heading:h", 3, "?")),
    ] {
        let point = json!({"block":"p","offset":offset.to_string(),"affinity":"after"});
        let mut data = data;
        data["selection"] = json!({"kind":"text","anchor":point,"focus":point});
        let command = json!({"kind":"insertCrossReference","data":data});
        assert_eq!(owner.execute(&owner.observe(), &command.to_string()).status(), "content");
        offset += value["text"].as_str().ok_or("text")?.encode_utf16().count();
        expected.push(value);
    }
    assert_eq!(children(&owner, 0)?, Value::Array(expected));
    let point = json!({"block":"p","offset":"0","affinity":"after"});
    for data in [
        json!({"target":"bookmark:absent","display":"text"}),
        json!({"target":"heading:h","heading":"h","display":"text"}),
        json!({"display":"text"}),
        json!({"target":"heading:h","display":"above"}),
    ] {
        let mut data = data;
        data["selection"] = json!({"kind":"text","anchor":point,"focus":point});
        let command = json!({"kind":"insertCrossReference","data":data});
        assert_ne!(owner.execute(&owner.observe(), &command.to_string()).status(), "content");
    }
    Ok(())
}
