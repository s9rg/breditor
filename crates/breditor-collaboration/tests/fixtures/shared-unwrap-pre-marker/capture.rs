//! Capture program for `journal.json` and `cursors.json` (see README.md).
//! Copy into `crates/breditor-collaboration/tests/` of the producer commit and run
//! `BREDITOR_CAPTURE_DIR=<dir> cargo test --test capture -- --exact capture`.
use breditor_collaboration::rich_replica::{
    Command, SharedRichProfile,
    actions::{SplitTextBlock, UnwrapBlockquote, UnwrapDetails, UnwrapList, UnwrapTaskList},
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const PROFILE: &str = r#"{"format":"breditor/shared-rich-profile","formatVersion":4,"schema":{"name":"example/shared-unwrap-history","version":1},"extensions":[]}"#;

fn el(kind: &str, id: &str, children: Vec<Value>) -> Value {
    json!({"kind":"element","type":format!("breditor/{kind}"),"entityId":null,"properties":{"breditor/block-id":id},"children":children})
}
fn para(id: &str, text: &str) -> Value {
    el("paragraph", id, vec![json!({"kind":"text","text":text,"formats":[]})])
}
fn root() -> Value {
    let mut task = el("task-item", "t1", vec![para("tp1", "Task")]);
    task["properties"]["breditor/checked"] = json!(true);
    let summary = el("details-summary", "sum", vec![json!({"kind":"text","text":"More","formats":[]})]);
    let mut section = el("details", "sec", vec![summary, para("body", "Body")]);
    section["properties"]["breditor/details-open"] = json!(true);
    let mut root = el(
        "document",
        "unused",
        vec![
            para("before", "Before"),
            el("blockquote", "quote", vec![para("q1", "One"), para("q2", "Two")]),
            el("bullet-list", "list", vec![el("list-item", "li1", vec![para("l1", "Item")])]),
            el("task-list", "tasks", vec![task]),
            section,
            para("after", "After"),
        ],
    );
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}

#[test]
fn capture() -> Result {
    let Some(dir) = std::env::var_os("BREDITOR_CAPTURE_DIR") else { return Ok(()) };
    let dir = std::path::PathBuf::from(dir);
    let profile = SharedRichProfile::from_standard_configuration_json_v4(PROFILE)?;
    let source = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/shared-unwrap-history","version":1},"schemaFingerprint":profile.schema().fingerprint().to_string(),"root":root()});
    let mut a = profile.create(&source.to_string(), "101".into())?;
    let mut b = profile.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    // The pre-marker race: writer 202 splits a quote paragraph while 101 unwraps the quote.
    assert!(a.apply(vec![Command::UnwrapBlockquote(UnwrapBlockquote { wrapper: "quote".into() })])?);
    assert!(b.apply(vec![Command::SplitTextBlock(SplitTextBlock {
        block: "q2".into(),
        offset: 1,
        right: "q3".into(),
        right_heading: None,
    })])?);
    a.receive_frame(&b.update_frame()?)?;
    assert!(a.apply(vec![Command::UnwrapList(UnwrapList { container: "list".into() })])?);
    assert!(a.apply(vec![Command::UnwrapTaskList(UnwrapTaskList { container: "tasks".into() })])?);
    assert!(a.apply(vec![Command::UnwrapDetails(UnwrapDetails { wrapper: "sec".into() })])?);
    assert!(a.undo()?);
    assert!(a.redo()?);
    assert!(a.undo()?);
    let journal = a.checkpoint()?;
    // Reopen before each step and record every document of a full history traversal.
    let mut cursors = vec![json!({"step":"saved","document":a.document_json()})];
    let mut owner = profile.restore("room", &journal)?;
    for step in ["undo", "undo", "undo", "redo", "redo", "redo", "redo"] {
        assert!(if step == "redo" { owner.redo()? } else { owner.undo()? });
        cursors.push(json!({"step":step,"document":owner.document_json()}));
        owner = profile.restore("room", &owner.checkpoint()?)?;
    }
    std::fs::write(dir.join("profile.json"), format!("{PROFILE}\n"))?;
    std::fs::write(dir.join("journal.json"), format!("{journal}\n"))?;
    std::fs::write(
        dir.join("cursors.json"),
        format!("{}\n", serde_json::to_string_pretty(&cursors)?),
    )?;
    Ok(())
}
