//! Shared rich V6 cross-references (`docs/RICH_LANGUAGE_V6.md` slice 20):
//! `insert_cross_reference`, `set_cross_reference` and `update_cross_references` mirror the
//! local commands. Each is one writer-local history step; the update rewrites only stale units
//! in one group; journals replay exactly; the opt-in grammar has its own fingerprint, so stock
//! V6 and V5 owners refuse it.
#![allow(clippy::needless_pass_by_value)]
use breditor_collaboration::{
    anchor::Affinity,
    rich_replica::{
        Command, RichReplica, SharedRichProfile,
        actions::{CrossReferenceEdit, InsertText, UpdateCrossReferences},
        selection::TextPoint,
    },
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const SCHEMA: &str = "example/shared-v6-cross-references";
fn configuration(version: u32, opt_in: bool) -> String {
    let mut c = json!({"format":"breditor/shared-rich-profile","formatVersion":version,"schema":{"name":SCHEMA,"version":1},"extensions":[]});
    if opt_in {
        c["crossReferences"] = json!("headings-v1");
    }
    c.to_string()
}
fn profile() -> Result<SharedRichProfile> {
    Ok(SharedRichProfile::from_standard_configuration_json_v6(&configuration(6, true))?)
}
fn paragraph(id: &str, text: &str) -> Value {
    json!({"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":id},"children":[{"kind":"text","text":text,"formats":[]}]})
}
fn heading(id: &str, text: &str) -> Value {
    json!({"kind":"element","type":"breditor/heading","entityId":null,"properties":{"breditor/block-id":id,"breditor/level":1},"children":[{"kind":"text","text":text,"formats":[]}]})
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
fn edit(block: &str, start: u32, end: u32, heading: &str, display: i64) -> CrossReferenceEdit {
    CrossReferenceEdit {
        anchor: point(block, start),
        focus: point(block, end),
        target: format!("heading:{heading}"),
        display,
    }
}
fn update() -> Command {
    Command::UpdateCrossReferences(UpdateCrossReferences {})
}
fn typing(block: &str, offset: u32, text: &str) -> Command {
    Command::InsertText(InsertText { block: block.into(), offset, text: text.into() })
}
/// The `(text, target, display, cached)` of every cross-reference run in one block.
fn references(doc: &Value, index: usize) -> Vec<(String, String, i64, String)> {
    doc["children"][index]["children"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|run| {
            let format = run["formats"]
                .as_array()?
                .iter()
                .find(|format| format["type"] == "breditor/cross-reference")?;
            let properties = &format["properties"];
            Some((
                run["text"].as_str()?.to_owned(),
                properties["breditor/xref-target"].as_str()?.to_owned(),
                properties["breditor/xref-display"].as_i64()?,
                properties["breditor/xref-cached"].as_str()?.to_owned(),
            ))
        })
        .collect()
}
fn reference(text: &str, target: &str, display: i64) -> (String, String, i64, String) {
    (text.into(), format!("heading:{target}"), display, text.into())
}

#[test]
fn wire_shape_is_a_closed_snake_case_command() -> Result {
    let anchor = json!({"block":"p","offset":"0","affinity":"after"});
    let parsed: Vec<Command> = serde_json::from_value(json!([
        {"kind":"insert_cross_reference","data":{"anchor":anchor,"focus":anchor,"target":"heading:h","display":1}},
        {"kind":"set_cross_reference","data":{"anchor":anchor,"focus":anchor,"target":"heading:h","display":2}},
        {"kind":"update_cross_references","data":{}},
    ]))?;
    assert_eq!(parsed[0], Command::InsertCrossReference(edit("p", 0, 0, "h", 1)));
    assert_eq!(parsed[1], Command::SetCrossReference(edit("p", 0, 0, "h", 2)));
    assert_eq!(parsed[2], update());
    for invalid in [
        json!([{"kind":"update_cross_references","data":{"x":1}}]),
        json!([{"kind":"insert_cross_reference","data":{"anchor":anchor,"focus":anchor,"target":"heading:h"}}]),
    ] {
        assert!(serde_json::from_value::<Vec<Command>>(invalid).is_err());
    }
    Ok(())
}

#[test]
fn the_opt_in_grammar_is_its_own_shared_v6_profile() -> Result {
    let opted = profile()?;
    let stock = SharedRichProfile::from_standard_configuration_json_v6(&configuration(6, false))?;
    assert_ne!(opted.schema().fingerprint(), stock.schema().fingerprint());
    let descriptor: Value = serde_json::from_str(&opted.descriptor_json())?;
    assert_eq!(descriptor["modelVersion"], 16);
    assert_eq!(descriptor["journalVersion"], 17);
    assert_eq!(descriptor["crossReferenceVersion"], 1);
    let descriptor: Value = serde_json::from_str(&stock.descriptor_json())?;
    assert!(descriptor.get("crossReferenceVersion").is_none());
    // Only configuration format 6 names the option, and only the one known value.
    assert!(
        SharedRichProfile::from_standard_configuration_json_v5(&configuration(5, true)).is_err()
    );
    for invalid in [json!(null), json!("v0"), json!(true)] {
        let mut c: Value = serde_json::from_str(&configuration(6, false))?;
        c["crossReferences"] = invalid;
        assert!(SharedRichProfile::from_standard_configuration_json_v6(&c.to_string()).is_err());
    }
    // A stock owner neither admits the unit nor accepts the commands.
    let mut a = stock.create(
        &source(&stock, vec![heading("h", "Intro"), paragraph("p", "See ")]),
        "101".into(),
    )?;
    assert!(a.apply(vec![Command::InsertCrossReference(edit("p", 4, 4, "h", 1))]).is_err());
    assert!(a.apply(vec![update()]).is_err());
    // A journal of the opt-in room never restores under the stock profile.
    let b = opted.create(
        &source(&opted, vec![heading("h", "Intro"), paragraph("p", "See ")]),
        "101".into(),
    )?;
    assert!(stock.restore("room", &b.checkpoint()?).is_err());
    Ok(())
}

#[test]
fn references_replicate_retarget_and_undo_per_writer() -> Result {
    let p = profile()?;
    let mut a = p.create(
        &source(
            &p,
            vec![heading("h1", "Intro"), heading("h2", "Method"), paragraph("p", "See X.")],
        ),
        "101".into(),
    )?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    let before = a.document_json().to_owned();
    assert!(a.apply(vec![Command::InsertCrossReference(edit("p", 4, 5, "h1", 1))])?);
    sync(&mut a, &mut b)?;
    assert_eq!(references(&root(&b)?, 2), vec![reference("Intro", "h1", 1)]);
    assert_eq!(root(&b)?["children"][2]["children"][2]["text"], ".");
    // Set replaces exactly the one selected unit: retarget and show the ordinal.
    assert!(a.apply(vec![Command::SetCrossReference(edit("p", 4, 9, "h2", 2))])?);
    sync(&mut a, &mut b)?;
    assert_eq!(references(&root(&b)?, 2), vec![reference("2", "h2", 2)]);
    // Set refuses anything but one whole unit, and the heading itself is never a target.
    assert!(a.apply(vec![Command::SetCrossReference(edit("p", 0, 3, "h1", 1))]).is_err());
    assert!(a.apply(vec![Command::InsertCrossReference(edit("h1", 0, 0, "h1", 1))]).is_err());
    assert!(a.apply(vec![Command::InsertCrossReference(edit("p", 0, 0, "missing", 1))]).is_err());
    // Typing after a unit never extends it (the cross-reference is not inherited).
    assert!(b.apply(vec![typing("p", 5, "!")])?);
    sync(&mut a, &mut b)?;
    assert_eq!(references(&root(&a)?, 2), vec![reference("2", "h2", 2)]);
    assert_eq!(root(&a)?["children"][2]["children"][2]["text"], "!.");
    // Each command is one writer-local step; b's typing survives a's undo.
    assert!(a.undo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(references(&root(&b)?, 2), vec![reference("Intro", "h1", 1)]);
    assert!(a.undo()?);
    sync(&mut a, &mut b)?;
    assert!(references(&root(&b)?, 2).is_empty());
    assert_ne!(a.document_json(), before, "b's typing stays");
    assert!(a.redo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(references(&root(&b)?, 2), vec![reference("Intro", "h1", 1)]);
    Ok(())
}

#[test]
fn update_rewrites_only_stale_units_in_one_group() -> Result {
    let p = profile()?;
    let mut a = p.create(
        &source(
            &p,
            vec![
                heading("h1", "Intro"),
                heading("h2", "Method"),
                paragraph("p", "A  B  C  D "),
                paragraph("q", "E "),
            ],
        ),
        "101".into(),
    )?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    // Later offsets first so the earlier coordinates stay exact.
    assert!(a.apply(vec![
        Command::InsertCrossReference(edit("q", 2, 2, "h1", 2)),
        Command::InsertCrossReference(edit("p", 10, 10, "h2", 1)),
        Command::InsertCrossReference(edit("p", 7, 7, "h1", 2)),
        Command::InsertCrossReference(edit("p", 4, 4, "h2", 2)),
        Command::InsertCrossReference(edit("p", 1, 1, "h1", 1)),
    ])?);
    sync(&mut a, &mut b)?;
    // With nothing stale the update is a no-op and authors no history step.
    let undo = a.undo_count();
    assert!(!a.apply(vec![update()])?);
    assert_eq!(a.undo_count(), undo);
    // A peer renames h1 and moves h2 above it: four of the five units go stale.
    assert!(b.apply(vec![typing("h1", 5, "duction")])?);
    assert!(b.apply(vec![Command::MoveBlock(
        breditor_collaboration::rich_replica::actions::MoveBlock {
            block: "h2".into(),
            parent: None,
            before: Some("h1".into()),
        }
    )])?);
    sync(&mut a, &mut b)?;
    let stale = root(&a)?;
    assert_eq!(stale["children"][0]["properties"]["breditor/block-id"], "h2");
    assert_eq!(references(&stale, 2)[0], reference("Intro", "h1", 1));
    let snapshot = a.document_json().to_owned();
    assert!(a.apply(vec![update()])?);
    assert_eq!(a.undo_count(), undo + 1, "one group");
    sync(&mut a, &mut b)?;
    let doc = root(&b)?;
    assert_eq!(
        references(&doc, 2),
        vec![
            reference("Introduction", "h1", 1),
            reference("1", "h2", 2),
            reference("2", "h1", 2),
            reference("Method", "h2", 1),
        ]
    );
    assert_eq!(references(&doc, 3), vec![reference("2", "h1", 2)]);
    let text: String = doc["children"][2]["children"]
        .as_array()
        .ok_or("runs")?
        .iter()
        .filter_map(|run| run["text"].as_str())
        .collect();
    assert_eq!(text, "AIntroduction  B1  C2  DMethod ", "the plain text between units stays");
    // A dangling unit keeps its cache and is not stale; one Undo restores every cache.
    assert!(a.undo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(a.document_json(), snapshot);
    assert!(a.redo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(references(&root(&a)?, 2)[0], reference("Introduction", "h1", 1));
    Ok(())
}

#[test]
fn dangling_references_keep_their_cache() -> Result {
    let p = profile()?;
    let mut a = p.create(
        &source(&p, vec![heading("h1", "Intro"), heading("h2", "Gone"), paragraph("p", "x ")]),
        "101".into(),
    )?;
    assert!(a.apply(vec![
        Command::InsertCrossReference(edit("p", 2, 2, "h2", 1)),
        Command::InsertCrossReference(edit("p", 0, 0, "h1", 2)),
    ])?);
    assert!(a.apply(vec![Command::DeleteBlock(
        breditor_collaboration::rich_replica::actions::DeleteBlock { block: "h2".into() }
    )])?);
    // h1 is now ordinal 1 still; h2 is missing: nothing is stale.
    assert!(!a.apply(vec![update()])?);
    assert_eq!(
        references(&root(&a)?, 1),
        vec![reference("1", "h1", 2), reference("Gone", "h2", 1)]
    );
    Ok(())
}

#[test]
fn journals_replay_references_and_updates_exactly() -> Result {
    let p = profile()?;
    let mut a =
        p.create(&source(&p, vec![heading("h1", "Intro"), paragraph("p", "See .")]), "101".into())?;
    assert!(a.apply(vec![Command::InsertCrossReference(edit("p", 4, 4, "h1", 1))])?);
    assert!(a.apply(vec![typing("h1", 5, "!")])?);
    assert!(a.apply(vec![update()])?);
    let journal = a.checkpoint()?;
    let mut reopened = p.restore("room", &journal)?;
    assert_eq!(reopened.document_json(), a.document_json());
    assert_eq!(reopened.checkpoint()?, journal);
    assert_eq!(references(&root(&reopened)?, 1), vec![reference("Intro!", "h1", 1)]);
    assert!(reopened.undo()?);
    assert_eq!(references(&root(&reopened)?, 1), vec![reference("Intro", "h1", 1)]);
    assert!(reopened.undo()?);
    assert!(reopened.undo()?);
    assert!(references(&root(&reopened)?, 1).is_empty());
    assert!(reopened.redo()?);
    assert!(reopened.redo()?);
    assert!(reopened.redo()?);
    assert_eq!(reopened.document_json(), a.document_json());
    Ok(())
}

#[test]
fn concurrent_updates_converge_on_whole_units() -> Result {
    let p = profile()?;
    let mut a =
        p.create(&source(&p, vec![heading("h1", "Intro"), paragraph("p", "See .")]), "101".into())?;
    assert!(a.apply(vec![Command::InsertCrossReference(edit("p", 4, 4, "h1", 1))])?);
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    assert!(a.apply(vec![typing("h1", 5, "!")])?);
    sync(&mut a, &mut b)?;
    // Both writers refresh the same stale unit concurrently; the merge never splits a unit
    // and every remaining stretch is a whole live reference.
    assert!(a.apply(vec![update()])?);
    assert!(b.apply(vec![update()])?);
    sync(&mut a, &mut b)?;
    let units = references(&root(&a)?, 1);
    assert!(!units.is_empty());
    for (text, _, _, cached) in &units {
        assert!(!text.is_empty() && text.len() % cached.len() == 0);
        assert_eq!(cached, "Intro!");
    }
    assert!(!a.apply(vec![update()])?, "nothing is stale after the merge");
    Ok(())
}
