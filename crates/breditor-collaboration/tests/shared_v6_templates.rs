//! Shared rich V6 merge fields and template slots (`docs/RICH_LANGUAGE_V6.md` slice 19): the
//! five commands are one writer-local history step each; a field is one immutable unit (the
//! projection shows a concurrently split stretch as plain text); concurrent slots with
//! one name or nested slots project the later or inner slot as its content; each slot
//! property is its own register; and shared V5 refuses all of it.
#![allow(clippy::needless_pass_by_value)]
use breditor_collaboration::{
    anchor::Affinity,
    rich_replica::{
        Command, RichReplica, SharedRichProfile,
        actions::{
            InsertText, MergeFieldEdit, SetTemplateSlot, UnwrapTemplateSlot, WrapTemplateSlot,
        },
        selection::TextPoint,
    },
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const SCHEMA: &str = "example/shared-v6-templates";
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
fn point(block: &str, offset: u32) -> TextPoint {
    TextPoint { block: block.into(), offset, affinity: Affinity::After }
}
fn field(block: &str, start: u32, end: u32, name: &str, label: &str) -> MergeFieldEdit {
    MergeFieldEdit {
        anchor: point(block, start),
        focus: point(block, end),
        name: name.into(),
        label: label.into(),
        default: None,
    }
}
fn wrap(first: &str, last: &str, wrapper: &str, name: &str) -> Command {
    Command::WrapTemplateSlot(WrapTemplateSlot {
        first: first.into(),
        last: last.into(),
        wrapper: wrapper.into(),
        name: name.into(),
        label: "Label".into(),
        required: false,
    })
}

#[test]
fn wire_shape_is_a_closed_snake_case_command() -> Result {
    // `TextPoint.offset` is a canonical decimal string on the wire.
    let anchor = json!({"block":"p","offset":"0","affinity":"after"});
    assert_eq!(serde_json::to_value(point("p", 0))?, anchor);
    let parsed: Vec<Command> = serde_json::from_value(json!([
        {"kind":"insert_merge_field","data":{"anchor":anchor,"focus":anchor,"name":"n","label":"N","default":null}},
        {"kind":"set_merge_field","data":{"anchor":anchor,"focus":anchor,"name":"n","label":"N","default":"d"}},
        {"kind":"wrap_template_slot","data":{"first":"p","last":"p","wrapper":"w","name":"s","label":"S","required":true}},
        {"kind":"set_template_slot","data":{"slot":"w","name":"s","label":"S","required":false}},
        {"kind":"unwrap_template_slot","data":{"slot":"w"}},
    ]))?;
    assert_eq!(parsed.len(), 5);
    assert!(
        serde_json::from_value::<Vec<Command>>(
            json!([{"kind":"unwrap_template_slot","data":{"slot":"w","x":1}}])
        )
        .is_err()
    );
    Ok(())
}

#[test]
fn fields_replicate_and_merge_with_concurrent_typing() -> Result {
    let p = profile(6)?;
    let mut a = p.create(&source(&p, vec![paragraph("p", "Dear X,")]), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    let before = a.document_json().to_owned();
    assert!(a.apply(vec![Command::InsertMergeField(field("p", 5, 6, "first_name", "Name"))])?);
    sync(&mut a, &mut b)?;
    let doc = root(&b)?;
    assert_eq!(doc["children"][0]["children"][1]["text"], "Name");
    assert_eq!(doc["children"][0]["children"][1]["formats"][0]["type"], "breditor/merge-field");
    assert!(a.apply(vec![Command::SetMergeField(field("p", 5, 9, "last_name", "Last"))])?);
    sync(&mut a, &mut b)?;
    assert_eq!(root(&b)?["children"][0]["children"][1]["text"], "Last");
    // Concurrent: a renames the field while b types right after its unit; both survive.
    assert!(a.apply(vec![Command::SetMergeField(field("p", 5, 9, "x", "Lost"))])?);
    assert!(b.apply(vec![Command::InsertText(InsertText {
        block: "p".into(),
        offset: 9,
        text: "!".into()
    })])?);
    sync(&mut a, &mut b)?;
    assert!(a.undo()?);
    assert!(a.undo()?);
    assert!(a.undo()?);
    sync(&mut a, &mut b)?;
    assert_ne!(a.document_json(), before, "b's typing stays");
    Ok(())
}

#[test]
fn slots_replicate_and_conflicts_project_as_content() -> Result {
    let p = profile(6)?;
    let mut a = p.create(
        &source(&p, vec![paragraph("p", "One"), paragraph("q", "Two"), paragraph("r", "Three")]),
        "101".into(),
    )?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    assert!(a.apply(vec![wrap("p", "p", "s", "intro")])?);
    sync(&mut a, &mut b)?;
    assert_eq!(root(&b)?["children"][0]["type"], "breditor/template-slot");
    // Each property is its own register: concurrent changes of one slot converge.
    assert!(a.apply(vec![Command::SetTemplateSlot(SetTemplateSlot {
        slot: "s".into(),
        name: "opening".into(),
        label: "Opening".into(),
        required: true,
    })])?);
    sync(&mut a, &mut b)?;
    let doc = root(&b)?;
    assert_eq!(doc["children"][0]["properties"]["breditor/slot-name"], "opening");
    assert_eq!(doc["children"][0]["properties"]["breditor/slot-required"], true);
    // Concurrent slots with one name: the later one in document order shows as its content.
    assert!(a.apply(vec![wrap("q", "q", "t", "body")])?);
    assert!(b.apply(vec![wrap("r", "r", "u", "body")])?);
    sync(&mut a, &mut b)?;
    let doc = root(&a)?;
    assert_eq!(doc["children"][1]["type"], "breditor/template-slot");
    assert_eq!(doc["children"][2]["type"], "breditor/paragraph");
    assert!(b.undo()?);
    sync(&mut a, &mut b)?;
    assert!(a.apply(vec![Command::UnwrapTemplateSlot(UnwrapTemplateSlot { slot: "s".into() })])?);
    sync(&mut a, &mut b)?;
    assert_eq!(root(&b)?["children"][0]["type"], "breditor/paragraph");
    assert!(a.undo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(root(&b)?["children"][0]["type"], "breditor/template-slot");
    Ok(())
}

#[test]
fn shared_v5_refuses_templates() -> Result {
    let p = profile(5)?;
    let mut a = p.create(&source(&p, vec![paragraph("p", "One")]), "101".into())?;
    assert!(a.apply(vec![Command::InsertMergeField(field("p", 0, 0, "x", "X"))]).is_err());
    assert!(a.apply(vec![wrap("p", "p", "s", "intro")]).is_err());
    Ok(())
}
