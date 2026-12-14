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

#[test]
fn flow_paste_retargets_reference_to_its_own_fresh_heading() -> Result {
    let profile = profile(true)?;
    let mut target: Value = serde_json::from_str(&document(&profile, None)?)?;
    let heading = json!({"kind":"element","type":"breditor/heading","entityId":null,
        "properties":{"breditor/block-id":"source-heading","breditor/level":1},
        "children":[{"kind":"text","text":"Heading","formats":[]}]});
    target["root"]["children"].as_array_mut().ok_or("children")?.push(heading.clone());
    let mut owner =
        profile.create_editor(&target.to_string(), "20").take_editor().ok_or("owner")?;
    let root = json!({"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"breditor-clipboard"},"children":[
        {"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":"source-paragraph"},
         "children":[{"kind":"text","text":"Heading","formats":[{"type":"breditor/cross-reference","properties":{
         "breditor/xref-cached":"Heading","breditor/xref-display":1,"breditor/xref-target":"heading:source-heading"}}]}]}, heading]});
    let transfer: Value = serde_json::from_str(
        &owner.admit_clipboard_root("flow", &root.to_string()).take_value().ok_or("admit")?,
    )?;
    let paste = |prefix: &str, counter: &str| {
        json!({"kind":"pasteFlowClipboard","data":{
        "clipboardJson":transfer["structuredJson"],"position":{"parent":{"kind":"document"},"before":null},
        "allocation":{"prefix":prefix,"replica":"1","counter":counter,"lamport":counter}}})
    };
    let before = owner.observe().document_json().take_value().ok_or("before")?;
    for (prefix, counter) in [("fresh-one", "1"), ("fresh-two", "2")] {
        assert_eq!(
            owner.execute(&owner.observe(), &paste(prefix, counter).to_string()).status(),
            "content"
        );
    }
    let after = owner.observe().document_json().take_value().ok_or("after")?;
    let value: Value = serde_json::from_str(&after)?;
    let children = value["root"]["children"].as_array().ok_or("children")?;
    assert_eq!(children.len(), 6);
    for pair in children[2..].as_chunks::<2>().0 {
        let fresh = pair[1]["properties"]["breditor/block-id"].as_str().ok_or("fresh heading")?;
        assert_ne!(fresh, "source-heading");
        assert_eq!(
            pair[0]["children"][0]["formats"][0]["properties"]["breditor/xref-target"],
            format!("heading:{fresh}")
        );
    }
    let saved = owner.checkpoint_json().take_value().ok_or("checkpoint")?;
    let mut restored = profile.restore_editor(&saved).take_editor().ok_or("restore")?;
    assert_eq!(restored.checkpoint_json().take_value().as_deref(), Some(saved.as_str()));
    for _ in 0..2 {
        assert_eq!(restored.execute(&restored.observe(), r#"{"kind":"undo"}"#).status(), "undo");
    }
    assert_eq!(restored.observe().document_json().take_value().as_deref(), Some(before.as_str()));
    for _ in 0..2 {
        assert_eq!(restored.execute(&restored.observe(), r#"{"kind":"redo"}"#).status(), "redo");
    }
    assert_eq!(restored.observe().document_json().take_value().as_deref(), Some(after.as_str()));
    Ok(())
}

fn heading_reference_run(target: &str, cached: &str) -> Value {
    json!({"kind":"text","text":cached,"formats":[{"type":"breditor/cross-reference",
            "properties":{"breditor/xref-cached":cached,"breditor/xref-display":1,
                          "breditor/xref-target":format!("heading:{target}")}}]})
}

fn carried_heading_clipboard(profile: &BreditorRichProfile) -> Result<(Value, Value)> {
    let heading = |id, text| {
        json!({"kind":"element","type":"breditor/heading","entityId":null,
           "properties":{"breditor/block-id":id,"breditor/level":1},
           "children":[{"kind":"text","text":text,"formats":[]}]})
    };
    let paragraph = |id, children| {
        json!({"kind":"element","type":"breditor/paragraph","entityId":null,
           "properties":{"breditor/block-id":id},"children":children})
    };
    let notes = |note_block, children| {
        json!({"kind":"element","type":"breditor/notes","entityId":null,
        "properties":{"breditor/block-id":"breditor-notes"},"children":[
            {"kind":"element","type":"breditor/note","entityId":null,
             "properties":{"breditor/block-id":note_block,"breditor/note-id":"source-note",
                           "breditor/note-kind":1},"children":children}
        ]})
    };
    let mut target: Value = serde_json::from_str(&document(profile, None)?)?;
    let original_body = heading("body-heading", "Destination body");
    let original_note = heading("note-heading", "Destination note");
    target["root"]["children"] = json!([
        target["root"]["children"][0],
        original_body,
        notes("destination-note", vec![original_note]),
    ]);
    let body_references = paragraph(
        "pasted-references",
        vec![
            json!({"kind":"text","text":"n","formats":[{"type":"breditor/note-reference",
                "properties":{"breditor/note-id":"source-note","breditor/note-kind":1}}]}),
            heading_reference_run("note-heading", "Copied note"),
        ],
    );
    let root = json!({"kind":"element","type":"breditor/document","entityId":null,
    "properties":{"breditor/document-id":"breditor-clipboard"},"children":[
        heading("body-heading", "Copied body"),
        body_references,
        notes("pasted-note", vec![
            heading("note-heading", "Copied note"),
            paragraph("pasted-note-reference", vec![heading_reference_run("body-heading", "Copied body")]),
        ]),
    ]});
    Ok((target, root))
}

#[test]
fn carried_notes_and_body_retarget_copied_headings_to_the_same_paste() -> Result {
    let profile = profile(true)?;
    let (target, root) = carried_heading_clipboard(&profile)?;
    let mut owner =
        profile.create_editor(&target.to_string(), "20").take_editor().ok_or("owner")?;
    let transfer: Value = serde_json::from_str(
        &owner.admit_clipboard_root("flow", &root.to_string()).take_value().ok_or("admit")?,
    )?;
    let paste = |prefix: &str, counter: &str| {
        json!({"kind":"pasteFlowClipboard","data":{
            "clipboardJson":transfer["structuredJson"],
            "position":{"parent":{"kind":"document"},"before":null},
            "allocation":{"prefix":prefix,"replica":"1","counter":counter,"lamport":counter}
        }})
    };
    let document_json = |owner: &breditor_wasm::BreditorRichEditor| -> Result<String> {
        owner.observe().document_json().take_value().ok_or("document".into())
    };
    let before = document_json(&owner)?;
    assert_eq!(
        owner.execute(&owner.observe(), &paste("fresh-first", "1").to_string()).status(),
        "content"
    );
    let first = document_json(&owner)?;
    assert_eq!(
        owner.execute(&owner.observe(), &paste("fresh-second", "2").to_string()).status(),
        "content"
    );
    let second = document_json(&owner)?;
    let value: Value = serde_json::from_str(&second)?;
    let body = value["root"]["children"].as_array().ok_or("document children")?;
    assert_eq!(body.len(), 7);
    assert_eq!(body[1], target["root"]["children"][1]);
    let carried = body[6]["children"].as_array().ok_or("notes")?;
    assert_eq!(carried.len(), 3);
    assert_eq!(
        carried[0]["children"][0],
        target["root"]["children"][2]["children"][0]["children"][0]
    );
    let mut copies = Vec::new();
    for (index, pair) in body[2..6].as_chunks::<2>().0.iter().enumerate() {
        let note = &carried[index + 1];
        let note_id = format!("source-note-{}", index + 2);
        assert_eq!(note["properties"]["breditor/note-id"], note_id);
        assert_eq!(pair[1]["children"][0]["formats"][0]["properties"]["breditor/note-id"], note_id);
        let body_id = pair[0]["properties"]["breditor/block-id"].as_str().ok_or("body heading")?;
        let note_heading = note["children"][0]["properties"]["breditor/block-id"]
            .as_str()
            .ok_or("note heading")?;
        assert_ne!(body_id, "body-heading");
        assert_ne!(note_heading, "note-heading");
        assert_eq!(pair[1]["children"][1], heading_reference_run(note_heading, "Copied note"));
        assert_eq!(
            note["children"][1]["children"][0],
            heading_reference_run(body_id, "Copied body")
        );
        copies.push((body_id, note_heading));
    }
    assert_ne!(copies[0].0, copies[1].0);
    assert_ne!(copies[0].1, copies[1].1);

    let saved = owner.checkpoint_json().take_value().ok_or("checkpoint")?;
    let mut restored = profile.restore_editor(&saved).take_editor().ok_or("restore")?;
    assert_eq!(restored.checkpoint_json().take_value().as_deref(), Some(saved.as_str()));
    for expected in [&first, &before] {
        assert_eq!(restored.execute(&restored.observe(), r#"{"kind":"undo"}"#).status(), "undo");
        assert_eq!(&document_json(&restored)?, expected);
    }
    for expected in [&first, &second] {
        assert_eq!(restored.execute(&restored.observe(), r#"{"kind":"redo"}"#).status(), "redo");
        assert_eq!(&document_json(&restored)?, expected);
    }
    Ok(())
}
