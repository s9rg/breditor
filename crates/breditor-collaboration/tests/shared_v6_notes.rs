//! Shared rich V6 footnotes and endnotes (`docs/RICH_LANGUAGE_V6.md` slice 18): `insert_note`,
//! `remove_note` and `convert_note` are one writer-local history step each; notes are stored at
//! the root and projected into the trailing container, so concurrent first notes converge;
//! note bodies replicate like any container; typing after a reference never extends it; and
//! shared V5 refuses all of it.
#![allow(clippy::needless_pass_by_value)]
use breditor_collaboration::rich_replica::{
    Command, RichReplica, SharedRichProfile,
    actions::{ConvertNote, InsertNote, InsertText, RemoveNote},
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
