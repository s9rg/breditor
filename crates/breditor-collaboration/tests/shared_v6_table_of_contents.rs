//! Shared rich V6 contents block (`docs/RICH_LANGUAGE_V6.md` slice 11): `insert_table_of_contents`
//! and `delete_table_of_contents` are one writer-local history step each, the block is root-only,
//! moves with the ordinary `move_block`, converges with concurrent heading edits (its entries are
//! derived, never stored), and shared V5 refuses it.
#![allow(clippy::needless_pass_by_value)] // Helpers take owned JSON literals for readable call sites.
use breditor_collaboration::rich_replica::{
    Command, RichReplica, SharedRichProfile,
    actions::{DeleteTableOfContents, InsertTableOfContents, InsertText, MoveBlock},
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const SCHEMA: &str = "example/shared-v6-contents";
fn profile(version: u32) -> Result<SharedRichProfile> {
    let c = json!({"format":"breditor/shared-rich-profile","formatVersion":version,"schema":{"name":SCHEMA,"version":1},"extensions":[]}).to_string();
    Ok(match version {
        5 => SharedRichProfile::from_standard_configuration_json_v5(&c)?,
        _ => SharedRichProfile::from_standard_configuration_json_v6(&c)?,
    })
}
fn block(kind: &str, id: &str, text: &str, extra: Value) -> Value {
    let mut properties = json!({"breditor/block-id":id});
    for (key, value) in extra.as_object().cloned().unwrap_or_default() {
        properties[key] = value;
    }
    let children =
        if text.is_empty() { json!([]) } else { json!([{"kind":"text","text":text,"formats":[]}]) };
    json!({"kind":"element","type":format!("breditor/{kind}"),"entityId":null,"properties":properties,"children":children})
}
fn source(p: &SharedRichProfile, children: Vec<Value>) -> String {
    let root = json!({"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"room"},"children":children});
    json!({"format":"breditor/document","formatVersion":2,"schema":{"name":SCHEMA,"version":1},"schemaFingerprint":p.schema().fingerprint().to_string(),"root":root}).to_string()
}
fn body() -> Vec<Value> {
    vec![
        block("heading", "h1", "Intro", json!({"breditor/level":1})),
        block("paragraph", "p", "Text", json!({})),
        block("heading", "h2", "Details", json!({"breditor/level":2})),
    ]
}
fn ids(a: &RichReplica) -> Result<Vec<String>> {
    let doc = serde_json::from_str::<Value>(a.document_json())?;
    Ok(doc["root"]["children"]
        .as_array()
        .ok_or("children")?
        .iter()
        .map(|n| n["properties"]["breditor/block-id"].as_str().unwrap_or_default().to_owned())
        .collect())
}
fn sync(a: &mut RichReplica, b: &mut RichReplica) -> Result {
    let (x, y) = (a.update_frame()?, b.update_frame()?);
    a.receive_frame(&y)?;
    b.receive_frame(&x)?;
    assert_eq!(a.document_json(), b.document_json());
    Ok(())
}
fn insert(block: &str, before: Option<&str>, max_level: Option<u8>) -> Command {
    Command::InsertTableOfContents(InsertTableOfContents {
        block: block.into(),
        before: before.map(Into::into),
        max_level,
    })
}

#[test]
fn wire_shape_is_a_closed_snake_case_command() -> Result {
    let parsed: Vec<Command> = serde_json::from_value(json!([
        {"kind":"insert_table_of_contents","data":{"block":"toc","before":"h1","max_level":2}},
        {"kind":"insert_table_of_contents","data":{"block":"toc","before":null}},
        {"kind":"delete_table_of_contents","data":{"block":"toc","paragraph":null}},
    ]))?;
    assert_eq!(parsed[0], insert("toc", Some("h1"), Some(2)));
    assert_eq!(parsed[1], insert("toc", None, None));
    // An absent level stays absent on the wire.
    assert_eq!(serde_json::to_value(&parsed[1])?["data"], json!({"block":"toc","before":null}));
    Ok(())
}

#[test]
fn insert_move_and_delete_replicate_and_undo_per_writer() -> Result {
    let p = profile(6)?;
    let mut a = p.create(&source(&p, body()), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    assert!(a.apply(vec![insert("toc", Some("p"), Some(2))])?);
    // A concurrent heading edit on the peer: the block stores no entries, so nothing conflicts.
    assert!(b.apply(vec![Command::InsertText(InsertText {
        block: "h2".into(),
        offset: 7,
        text: "!".into()
    })])?);
    sync(&mut a, &mut b)?;
    assert_eq!(ids(&b)?, ["h1", "toc", "p", "h2"]);
    let doc = serde_json::from_str::<Value>(b.document_json())?;
    assert_eq!(doc["root"]["children"][1]["properties"]["breditor/max-level"], 2);
    assert_eq!(doc["root"]["children"][1]["children"], json!([]));
    assert_eq!(doc["root"]["children"][3]["children"][0]["text"], "Details!");
    // Move to the start with the ordinary move_block, then delete it.
    assert!(a.apply(vec![Command::MoveBlock(MoveBlock {
        block: "toc".into(),
        parent: None,
        before: Some("h1".into())
    })])?);
    sync(&mut a, &mut b)?;
    assert_eq!(ids(&b)?, ["toc", "h1", "p", "h2"]);
    assert!(a.apply(vec![Command::DeleteTableOfContents(DeleteTableOfContents {
        block: "toc".into(),
        paragraph: None
    })])?);
    sync(&mut a, &mut b)?;
    assert_eq!(ids(&b)?, ["h1", "p", "h2"]);
    // Writer A undoes its three steps; B's heading edit stays.
    for _ in 0..3 {
        assert!(a.undo()?);
    }
    sync(&mut a, &mut b)?;
    assert_eq!(ids(&b)?, ["h1", "p", "h2"]);
    let doc = serde_json::from_str::<Value>(b.document_json())?;
    assert_eq!(doc["root"]["children"][2]["children"][0]["text"], "Details!");
    Ok(())
}

#[test]
fn root_only_bounded_and_refused_by_shared_v5() -> Result {
    let p = profile(6)?;
    let mut a = p.create(&source(&p, body()), "101".into())?;
    let before = a.document_json().to_owned();
    assert!(a.apply(vec![insert("toc", Some("p"), Some(7))]).is_err());
    assert!(
        a.apply(vec![Command::DeleteTableOfContents(DeleteTableOfContents {
            block: "p".into(),
            paragraph: None
        })])
        .is_err()
    );
    assert_eq!(a.document_json(), before);
    let v5 = profile(5)?;
    let mut old = v5.create(&source(&v5, body()), "303".into())?;
    assert!(old.apply(vec![insert("toc", None, None)]).is_err());
    let mut seeded = body();
    seeded.insert(0, block("table-of-contents", "toc", "", json!({})));
    assert!(v5.create(&source(&v5, seeded), "404".into()).is_err());
    Ok(())
}
