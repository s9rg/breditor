//! Shared rich V6 footnotes and endnotes (`docs/RICH_LANGUAGE_V6.md` slice 18): `insert_note`,
//! `remove_note` and `convert_note` are one writer-local history step each; notes are stored at
//! the root and projected into the trailing container, so concurrent first notes converge;
//! note bodies replicate like any container; typing after a reference never extends it; and
//! shared V5 refuses all of it.
#![allow(clippy::needless_pass_by_value)]
use breditor_collaboration::{
    anchor::Affinity,
    rich_replica::{
        ClipboardNamespace, Command, PasteTarget, RichReplica, SharedRichProfile,
        actions::{ConvertNote, InsertNote, InsertText, RemoveNote},
        selection::{CellTarget, FlowParentTarget, Selection, TextPoint},
    },
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const SCHEMA: &str = "example/shared-v6-notes";
fn profile(version: u32) -> Result<SharedRichProfile> {
    let c = json!({"format":"breditor/shared-rich-profile","formatVersion":version,"schema":{"name":SCHEMA,"version":1},"extensions":[]}).to_string();
    Ok(match version {
        5 => SharedRichProfile::from_standard_configuration_json_v5(&c)?,
        _ => SharedRichProfile::from_standard_configuration_json_v6(&c)?,
    })
}
fn paragraph(id: &str, text: &str) -> Value {
    json!({"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":id},"children":[{"kind":"text","text":text,"formats":[]}]})
}
fn source(p: &SharedRichProfile, children: Vec<Value>) -> String {
    let root = json!({"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"room"},"children":children});
    json!({"format":"breditor/document","formatVersion":2,"schema":{"name":SCHEMA,"version":1},"schemaFingerprint":p.schema().fingerprint().to_string(),"root":root}).to_string()
}
fn root(a: &RichReplica) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(a.document_json())?["root"].clone())
}
fn sync(a: &mut RichReplica, b: &mut RichReplica) -> Result {
    let (x, y) = (a.update_frame()?, b.update_frame()?);
    a.receive_frame(&y)?;
    b.receive_frame(&x)?;
    assert_eq!(a.document_json(), b.document_json());
    Ok(())
}
fn insert(block: &str, offset: u32, id: &str, kind: i64, note: &str, text: &str) -> Command {
    Command::InsertNote(InsertNote {
        block: block.into(),
        offset,
        length: 1,
        kind,
        id: id.into(),
        note: note.into(),
        body: vec![paragraph(&format!("{note}-p"), text)],
    })
}
fn reference(id: &str, kind: i64) -> Value {
    json!({"type":"breditor/note-reference","properties":{"breditor/note-id":id,"breditor/note-kind":kind}})
}

fn range(block: &str, start: u32, end: u32) -> Selection {
    let point = |offset| TextPoint { block: block.into(), offset, affinity: Affinity::After };
    Selection::TextRange { anchor: point(start), focus: point(end) }
}

fn copy_noted_text(a: &mut RichReplica) -> Result<String> {
    a.set_selection(Some(&range("p", 0, 1)))?;
    Ok(a.copy_clipboard_guarded(&a.observe()?)?.ok_or("note clipboard")?.rich_json)
}

fn note_bodies(a: &RichReplica) -> Result<Vec<Value>> {
    let root = root(a)?;
    Ok(root["children"]
        .as_array()
        .ok_or("root children")?
        .iter()
        .find(|node| node["type"] == "breditor/notes")
        .and_then(|node| node["children"].as_array())
        .cloned()
        .unwrap_or_default())
}

fn note_reference(node: &Value) -> Result<&str> {
    node["children"]
        .as_array()
        .ok_or("text children")?
        .iter()
        .filter_map(|run| run["formats"].as_array())
        .flatten()
        .find(|format| format["type"] == "breditor/note-reference")
        .and_then(|format| format["properties"]["breditor/note-id"].as_str())
        .ok_or_else(|| "note reference".into())
}

#[test]
fn wire_shape_is_a_closed_snake_case_command() -> Result {
    let parsed: Vec<Command> = serde_json::from_value(json!([
        {"kind":"insert_note","data":{"block":"p","offset":0,"length":1,"kind":1,"id":"a","note":"n","body":[paragraph("n-p","x")]}},
        {"kind":"remove_note","data":{"id":"a"}},
        {"kind":"convert_note","data":{"id":"a","kind":2}},
    ]))?;
    assert_eq!(parsed[0], insert("p", 0, "a", 1, "n", "x"));
    assert!(
        serde_json::from_value::<Vec<Command>>(
            json!([{"kind":"remove_note","data":{"id":"a","x":1}}])
        )
        .is_err()
    );
    Ok(())
}

#[test]
fn notes_replicate_convert_and_remove_per_writer() -> Result {
    let p = profile(6)?;
    let mut a = p.create(&source(&p, vec![paragraph("p", "One two")]), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    let before = a.document_json().to_owned();
    assert!(a.apply(vec![insert("p", 2, "a", 1, "na", "Source")])?);
    sync(&mut a, &mut b)?;
    let doc = root(&b)?;
    assert_eq!(doc["children"][0]["children"][1]["formats"][0], reference("a", 1));
    assert_eq!(doc["children"][1]["type"], "breditor/notes");
    assert_eq!(doc["children"][1]["children"][0]["properties"]["breditor/note-id"], "a");
    assert_eq!(doc["children"][1]["children"][0]["children"][0]["children"][0]["text"], "Source");
    // The body is an ordinary container: a peer edits it; typing after the anchor stays plain.
    assert!(b.apply(vec![Command::InsertText(InsertText {
        block: "na-p".into(),
        offset: 6,
        text: "!".into()
    })])?);
    assert!(b.apply(vec![Command::InsertText(InsertText {
        block: "p".into(),
        offset: 3,
        text: "X".into()
    })])?);
    sync(&mut a, &mut b)?;
    let doc = root(&a)?;
    assert_eq!(doc["children"][1]["children"][0]["children"][0]["children"][0]["text"], "Source!");
    assert_eq!(doc["children"][0]["children"][1]["text"], "e");
    assert_eq!(doc["children"][0]["children"][2]["formats"], json!([]));
    assert!(a.apply(vec![Command::ConvertNote(ConvertNote { id: "a".into(), kind: 2 })])?);
    sync(&mut a, &mut b)?;
    let doc = root(&b)?;
    assert_eq!(doc["children"][0]["children"][1]["formats"][0], reference("a", 2));
    assert_eq!(doc["children"][1]["children"][0]["properties"]["breditor/note-kind"], 2);
    assert!(a.apply(vec![Command::RemoveNote(RemoveNote { id: "a".into() })])?);
    sync(&mut a, &mut b)?;
    let doc = root(&b)?;
    assert_eq!(
        doc["children"].as_array().ok_or("root")?.len(),
        1,
        "the container goes with the last note"
    );
    assert_eq!(doc["children"][0]["children"][0]["text"], "OneX two");
    // Each command is one writer-local Undo step; b's body edit survives a's undo of the
    // removal.
    assert!(a.undo()?);
    sync(&mut a, &mut b)?;
    let doc = root(&a)?;
    assert_eq!(doc["children"][1]["children"][0]["properties"]["breditor/note-kind"], 2);
    assert_eq!(doc["children"][1]["children"][0]["children"][0]["children"][0]["text"], "Source!");
    assert_eq!(doc["children"][0]["children"][1]["formats"][0], reference("a", 2));
    assert!(a.undo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(root(&b)?["children"][0]["children"][1]["formats"][0], reference("a", 1));
    assert!(a.undo()?);
    sync(&mut a, &mut b)?;
    let doc = root(&b)?;
    assert_eq!(doc["children"].as_array().ok_or("root")?.len(), 1);
    assert_ne!(a.document_json(), before, "b's typing stays");
    Ok(())
}

#[test]
fn concurrent_first_notes_share_one_container() -> Result {
    let p = profile(6)?;
    let mut a =
        p.create(&source(&p, vec![paragraph("p", "One"), paragraph("q", "Two")]), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    assert!(a.apply(vec![insert("p", 2, "a", 1, "na", "A")])?);
    assert!(b.apply(vec![insert("q", 2, "b", 2, "nb", "B")])?);
    sync(&mut a, &mut b)?;
    let doc = root(&a)?;
    let notes = doc["children"][2]["children"].as_array().ok_or("notes")?;
    assert_eq!(doc["children"][2]["type"], "breditor/notes");
    assert_eq!(notes.len(), 2);
    Ok(())
}

#[test]
fn shared_v5_refuses_notes() -> Result {
    let p = profile(5)?;
    let mut a = p.create(&source(&p, vec![paragraph("p", "One")]), "101".into())?;
    assert!(a.apply(vec![insert("p", 0, "a", 1, "na", "A")]).is_err());
    Ok(())
}

#[test]
fn earlier_profile_refuses_v6_note_clipboard_without_a_partial_paste() -> Result {
    let v6 = profile(6)?;
    let mut source_owner = v6.create(&source(&v6, vec![paragraph("p", "Source")]), "101".into())?;
    source_owner.apply(vec![insert("p", 0, "original", 1, "original-note", "Body")])?;
    let clipboard = copy_noted_text(&mut source_owner)?;

    let v5 = profile(5)?;
    let mut earlier = v5.create(&source(&v5, vec![paragraph("p", "Target")]), "202".into())?;
    earlier.set_selection(Some(&range("p", 0, 0)))?;
    let before = (earlier.checkpoint()?, earlier.update_frame()?);
    assert!(
        earlier
            .paste_clipboard_guarded(
                &earlier.observe()?,
                &clipboard,
                PasteTarget::Text,
                &mut ClipboardNamespace::try_new("v5-profile")?,
            )
            .is_err()
    );
    assert_eq!((earlier.checkpoint()?, earlier.update_frame()?), before);
    Ok(())
}

#[test]
fn concurrent_inline_pastes_keep_distinct_referenced_notes_and_exact_writer_history() -> Result {
    let p = profile(6)?;
    let mut a = p.create(
        &source(
            &p,
            vec![paragraph("p", "Source"), paragraph("q", "Left"), paragraph("r", "Right")],
        ),
        "101".into(),
    )?;
    a.apply(vec![insert("p", 0, "shared-id", 1, "original-note", "Rich note")])?;
    a.apply(vec![insert("original-note-p", 0, "nested", 2, "nested-note", "Endnote")])?;
    a.apply(vec![insert("q", 3, "unrelated", 1, "unrelated-note", "Outside the selection")])?;
    let clipboard = copy_noted_text(&mut a)?;
    assert!(!clipboard.contains("Outside the selection"));
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    let depth_a = a.undo_count();
    for (peer, block, prefix) in [(&mut a, "q", "left-paste"), (&mut b, "r", "right-paste")] {
        peer.set_selection(Some(&range(block, 0, 0)))?;
        assert!(peer.paste_clipboard_guarded(
            &peer.observe()?,
            &clipboard,
            PasteTarget::Text,
            &mut ClipboardNamespace::try_new(prefix)?
        )?);
    }
    assert_eq!(a.undo_count(), depth_a + 1);
    assert_eq!(b.undo_count(), 1);
    sync(&mut a, &mut b)?;
    let projected = root(&a)?;
    let left = note_reference(&projected["children"][1])?;
    let right = note_reference(&projected["children"][2])?;
    assert_ne!(left, right);
    assert_ne!(left, "shared-id");
    let bodies = note_bodies(&a)?;
    assert_eq!(bodies.len(), 7);
    for id in [left, right] {
        let body = bodies
            .iter()
            .find(|n| n["properties"]["breditor/note-id"] == id)
            .ok_or("copied body")?;
        let nested = note_reference(&body["children"][0])?;
        assert_ne!(nested, "nested");
        assert!(bodies.iter().any(|n| n["properties"]["breditor/note-id"] == nested
            && n["children"][0]["children"][0]["text"] == "Endnote"));
    }
    let exact = a.document_json().to_owned();
    assert!(a.undo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(note_bodies(&b)?.len(), 5);
    assert_eq!(note_reference(&root(&b)?["children"][2])?, right);
    assert!(a.redo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(a.document_json(), exact);
    let checkpoint = a.checkpoint()?;
    assert_eq!(p.restore("room", &checkpoint)?.checkpoint()?, checkpoint);
    Ok(())
}

#[test]
fn general_inline_paste_replays_with_its_note_in_the_same_history_step() -> Result {
    let p = profile(6)?;
    let mut a = p.create(
        &source(&p, vec![paragraph("p", "Source"), paragraph("q", "Target")]),
        "101".into(),
    )?;
    a.apply(vec![insert("p", 0, "a", 1, "original-note", "Body")])?;
    let clipboard = copy_noted_text(&mut a)?;
    a.enable_general_ranges_guarded(&a.observe()?)?;
    let before = a.document_json().to_owned();
    let request =
        json!({"selection":range("q",0,1),"clipboardJson":clipboard,"prefix":"general-notes"});
    assert!(a.paste_general_inline_clipboard_namespace_json_guarded(
        &a.observe()?,
        &request.to_string()
    )?);
    assert_eq!(note_bodies(&a)?.len(), 2);
    let checkpoint = a.general_checkpoint()?;
    let mut restored = p.restore_general("room", &checkpoint)?;
    assert_eq!(restored.general_checkpoint()?, checkpoint);
    assert!(restored.undo()?);
    assert_eq!(restored.document_json(), before);
    assert!(restored.redo()?);
    assert_eq!(restored.document_json(), a.document_json());
    Ok(())
}

#[test]
fn whole_document_paste_in_either_mode_keeps_old_notes_and_adds_the_new_body() -> Result {
    let p = profile(6)?;
    for (document_selection, whole_clipboard) in
        [(false, false), (true, false), (false, true), (true, true)]
    {
        let mut a = p.create(
            &source(&p, vec![paragraph("p", "Source"), paragraph("q", "Rest")]),
            "101".into(),
        )?;
        a.apply(vec![insert("p", 0, "a", 1, "original-note", "Retained body")])?;
        let clipboard = if whole_clipboard {
            a.copy_whole_document_clipboard_guarded(&a.observe()?)?
                .ok_or("whole clipboard")?
                .rich_json
        } else {
            copy_noted_text(&mut a)?
        };
        let before = a.document_json().to_owned();
        let request = json!({"clipboardJson":clipboard,"prefix":"replacement"}).to_string();
        if document_selection {
            a.enable_document_selection_guarded(&a.observe()?)?;
            a.select_document_guarded(&a.observe_document()?)?;
            assert!(a.paste_document_clipboard_namespace_json_guarded(
                &a.observe_document()?,
                &request
            )?);
        } else {
            assert!(a.replace_document_clipboard_namespace_json_guarded(&a.observe()?, &request)?);
        }
        let bodies = note_bodies(&a)?;
        assert_eq!(bodies.len(), 2);
        assert_eq!(bodies[0]["properties"]["breditor/note-id"], "a");
        assert_ne!(note_reference(&root(&a)?["children"][0])?, "a");
        assert_eq!(bodies[1]["children"][0]["children"][0]["text"], "Retained body");
        let pasted = a.document_json().to_owned();
        let mut restored = if document_selection {
            let journal = a.document_checkpoint()?;
            let restored = p.restore_document("room", &journal)?;
            assert_eq!(restored.document_checkpoint()?, journal);
            restored
        } else {
            let journal = a.checkpoint()?;
            let restored = p.restore("room", &journal)?;
            assert_eq!(restored.checkpoint()?, journal);
            restored
        };
        assert!(restored.undo()?);
        assert_eq!(restored.document_json(), before);
        assert!(restored.redo()?);
        assert_eq!(restored.document_json(), pasted);
    }
    Ok(())
}

#[test]
fn flow_paste_carries_notes_at_a_root_slot_and_at_text_in_both_history_families() -> Result {
    let p = profile(6)?;
    for mode in ["root", "text", "general"] {
        let mut a = p.create(
            &source(&p, vec![paragraph("p", "Source"), paragraph("q", "Target")]),
            "101".into(),
        )?;
        a.apply(vec![insert("p", 0, "a", 1, "original-note", "Flow note")])?;
        a.set_selection(Some(&Selection::Node { block: "p".into() }))?;
        let clipboard = a.copy_clipboard_guarded(&a.observe()?)?.ok_or("flow clipboard")?.rich_json;
        let before = a.document_json().to_owned();
        let depth = a.undo_count();
        a.set_selection(Some(&range("q", 1, 2)))?;
        let mut ids = ClipboardNamespace::try_new("flow-paste")?;
        let changed = match mode {
            "root" => a.paste_clipboard_guarded(
                &a.observe()?,
                &clipboard,
                PasteTarget::Flow { parent: None, before: None },
                &mut ids,
            )?,
            "text" => a.paste_flow_at_text_guarded(&a.observe()?, &clipboard, "right", &mut ids)?,
            _ => {
                a.enable_general_ranges_guarded(&a.observe()?)?;
                let request = json!({"selection":range("q",1,2),"clipboardJson":clipboard,"prefix":"general-flow-notes","right":"right"});
                a.paste_general_flow_clipboard_namespace_json_guarded(
                    &a.observe()?,
                    &request.to_string(),
                )?
            }
        };
        assert!(changed, "{mode}");
        assert_eq!(a.undo_count(), depth + 1, "{mode}");
        assert_eq!(note_bodies(&a)?.len(), 2, "{mode}");
        assert!(a.undo()?);
        assert_eq!(a.document_json(), before, "{mode}");
    }
    Ok(())
}

#[test]
fn grid_paste_carries_the_source_cells_note() -> Result {
    let p = profile(6)?;
    let table = |name: &str, block, value| {
        let cell = json!({"kind":"element","type":"breditor/table-cell","entityId":null,"properties":{
            "breditor/block-id":format!("{name}-cell"),"breditor/column-id":"c","breditor/header":false},"children":[paragraph(block,value)]});
        let row = json!({"kind":"element","type":"breditor/table-row","entityId":null,"properties":{
            "breditor/block-id":format!("{name}-row"),"breditor/row-id":"r"},"children":[cell]});
        json!({"kind":"element","type":"breditor/table","entityId":null,"properties":{"breditor/block-id":name,"breditor/table-id":name,
            "breditor/columns":[{"id":"c","width":160}],"breditor/merges":[],"breditor/retracted-merges":[]},"children":[row]})
    };
    let grid = |table: &str| {
        let target = CellTarget { table: table.into(), row: "r".into(), column: "c".into() };
        Selection::Grid { anchor: target.clone(), focus: target }
    };
    let mut a = p.create(
        &source(&p, vec![table("from", "p", "Source"), table("to", "q", "Target")]),
        "101".into(),
    )?;
    a.apply(vec![insert("p", 0, "a", 1, "original-note", "Grid note")])?;
    a.set_selection(Some(&grid("from")))?;
    let clipboard = a.copy_clipboard_guarded(&a.observe()?)?.ok_or("grid clipboard")?.rich_json;
    let before = a.document_json().to_owned();
    a.set_selection(Some(&grid("to")))?;
    assert!(a.paste_clipboard_guarded(
        &a.observe()?,
        &clipboard,
        PasteTarget::Grid,
        &mut ClipboardNamespace::try_new("noted-grid")?
    )?);
    assert_eq!(note_bodies(&a)?.len(), 2);
    assert_ne!(
        note_reference(&root(&a)?["children"][1]["children"][0]["children"][0]["children"][0])?,
        "a"
    );
    assert!(a.undo()?);
    assert_eq!(a.document_json(), before);
    Ok(())
}
#[test]
fn note_paste_at_an_atom_gap_adds_the_reference_and_body_in_one_step() -> Result {
    let p = profile(6)?;
    let rule = |id| {
        json!({"kind":"element","type":"breditor/horizontal-rule","entityId":null,
        "properties":{"breditor/block-id":id},"children":[]})
    };
    let mut a = p.create(
        &source(&p, vec![paragraph("p", "Source"), rule("previous-rule"), rule("rule")]),
        "101".into(),
    )?;
    a.apply(vec![insert("p", 0, "original", 1, "original-note", "Body at a gap")])?;
    let clipboard = copy_noted_text(&mut a)?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    let before = a.document_json().to_owned();
    let depth = a.undo_count();
    a.set_selection(Some(&Selection::Gap {
        parent: FlowParentTarget::Document,
        before: Some("rule".into()),
    }))?;
    assert!(a.paste_clipboard_guarded(
        &a.observe()?,
        &clipboard,
        PasteTarget::Gap { paragraph: "noted-gap".into() },
        &mut ClipboardNamespace::try_new("gap-with-note")?,
    )?);
    sync(&mut a, &mut b)?;
    let after = root(&b)?;
    assert_eq!(after["children"][2]["properties"]["breditor/block-id"], "noted-gap");
    assert_ne!(note_reference(&after["children"][2])?, "original");
    assert_eq!(note_bodies(&b)?.len(), 2);
    assert_eq!(a.undo_count(), depth + 1);
    let checkpoint = a.checkpoint()?;
    let mut restored = p.restore("room", &checkpoint)?;
    assert_eq!(restored.checkpoint()?, checkpoint);
    assert!(restored.undo()?);
    assert_eq!(restored.document_json(), before);
    assert!(restored.redo()?);
    assert_eq!(restored.document_json(), a.document_json());
    assert!(a.undo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(b.document_json(), before);
    Ok(())
}
