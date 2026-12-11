//! Shared rich V6 HTML comments (`docs/RICH_LANGUAGE_V6.md` slice 16): `insert_html_comment`,
//! `set_html_comment_text` and `delete_html_comment` are one writer-local history step each, block
//! comments live in any flow, inline comments are the generic `set_format` literal that typing never
//! inherits, the data law is enforced on every path, and shared V5 refuses both.
#![allow(clippy::needless_pass_by_value)] // Helpers take owned JSON literals for readable call sites.
use breditor_collaboration::rich_replica::{
    Command, RichReplica, SharedRichProfile,
    actions::{DeleteHtmlComment, InsertHtmlComment, InsertText, SetHtmlCommentText},
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const SCHEMA: &str = "example/shared-v6-comments";
fn profile(version: u32) -> Result<SharedRichProfile> {
    let c = json!({"format":"breditor/shared-rich-profile","formatVersion":version,"schema":{"name":SCHEMA,"version":1},"extensions":[]}).to_string();
    Ok(match version {
        5 => SharedRichProfile::from_standard_configuration_json_v5(&c)?,
        _ => SharedRichProfile::from_standard_configuration_json_v6(&c)?,
    })
}
fn block(kind: &str, id: &str, text: &str, children: Vec<Value>) -> Value {
    let children = if children.is_empty() && !text.is_empty() {
        json!([{"kind":"text","text":text,"formats":[]}])
    } else {
        json!(children)
    };
    json!({"kind":"element","type":format!("breditor/{kind}"),"entityId":null,"properties":{"breditor/block-id":id},"children":children})
}
fn comment(id: &str, text: &str) -> Value {
    json!({"kind":"element","type":"breditor/html-comment","entityId":null,"properties":{"breditor/block-id":id,"breditor/comment-text":text},"children":[]})
}
fn source(p: &SharedRichProfile, children: Vec<Value>) -> String {
    let root = json!({"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"room"},"children":children});
    json!({"format":"breditor/document","formatVersion":2,"schema":{"name":SCHEMA,"version":1},"schemaFingerprint":p.schema().fingerprint().to_string(),"root":root}).to_string()
}
fn body() -> Vec<Value> {
    vec![
        block("paragraph", "p", "Text", vec![]),
        block("blockquote", "q", "", vec![block("paragraph", "qp", "Quote", vec![])]),
    ]
}
fn root(a: &RichReplica) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(a.document_json())?["root"].clone())
}
fn ids(value: &Value) -> Vec<String> {
    value["children"]
        .as_array()
        .map(|children| {
            children
                .iter()
                .map(|n| {
                    n["properties"]["breditor/block-id"].as_str().unwrap_or_default().to_owned()
                })
                .collect()
        })
        .unwrap_or_default()
}
fn sync(a: &mut RichReplica, b: &mut RichReplica) -> Result {
    let (x, y) = (a.update_frame()?, b.update_frame()?);
    a.receive_frame(&y)?;
    b.receive_frame(&x)?;
    assert_eq!(a.document_json(), b.document_json());
    Ok(())
}
fn insert(block: &str, parent: Option<&str>, before: Option<&str>, text: &str) -> Command {
    Command::InsertHtmlComment(InsertHtmlComment {
        block: block.into(),
        parent: parent.map(Into::into),
        before: before.map(Into::into),
        text: text.into(),
    })
}

#[test]
fn wire_shape_is_a_closed_snake_case_command() -> Result {
    let parsed: Vec<Command> = serde_json::from_value(json!([
        {"kind":"insert_html_comment","data":{"block":"c","parent":"q","before":null,"text":" x "}},
        {"kind":"set_html_comment_text","data":{"block":"c","text":"y"}},
        {"kind":"delete_html_comment","data":{"block":"c","paragraph":null}},
    ]))?;
    assert_eq!(parsed[0], insert("c", Some("q"), None, " x "));
    assert!(
        serde_json::from_value::<Vec<Command>>(json!([
            {"kind":"set_html_comment_text","data":{"block":"c","text":"y","extra":1}}
        ]))
        .is_err()
    );
    Ok(())
}

#[test]
fn insert_change_and_delete_replicate_and_undo_per_writer() -> Result {
    let p = profile(6)?;
    let mut a = p.create(&source(&p, body()), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    assert!(a.apply(vec![insert("c1", None, Some("q"), " root ")])?);
    assert!(a.apply(vec![insert("c2", Some("q"), None, "quoted")])?);
    assert!(b.apply(vec![Command::InsertText(InsertText {
        block: "qp".into(),
        offset: 5,
        text: "!".into()
    })])?);
    sync(&mut a, &mut b)?;
    let doc = root(&b)?;
    assert_eq!(ids(&doc), ["p", "c1", "q"]);
    assert_eq!(ids(&doc["children"][2]), ["qp", "c2"]);
    assert_eq!(doc["children"][1]["properties"]["breditor/comment-text"], " root ");
    assert!(b.apply(vec![Command::SetHtmlCommentText(SetHtmlCommentText {
        block: "c1".into(),
        text: "changed".into()
    })])?);
    sync(&mut a, &mut b)?;
    assert_eq!(root(&a)?["children"][1]["properties"]["breditor/comment-text"], "changed");
    assert!(a.apply(vec![Command::DeleteHtmlComment(DeleteHtmlComment {
        block: "c2".into(),
        paragraph: None
    })])?);
    sync(&mut a, &mut b)?;
    assert_eq!(ids(&root(&b)?["children"][2]), ["qp"]);
    // B undoes its data change; A undoes its delete and both inserts.
    assert!(b.undo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(root(&a)?["children"][1]["properties"]["breditor/comment-text"], " root ");
    for _ in 0..3 {
        assert!(a.undo()?);
    }
    sync(&mut a, &mut b)?;
    let doc = root(&b)?;
    assert_eq!(ids(&doc), ["p", "q"]);
    assert_eq!(doc["children"][1]["children"][0]["children"][0]["text"], "Quote!");
    Ok(())
}

#[test]
fn a_lone_comment_leaves_the_fresh_floor_and_bad_data_is_refused() -> Result {
    let p = profile(6)?;
    let mut a = p.create(
        &source(
            &p,
            vec![
                block("paragraph", "p", "x", vec![]),
                block("blockquote", "q", "", vec![comment("c", "only")]),
            ],
        ),
        "101".into(),
    )?;
    let before = a.document_json().to_owned();
    assert!(a.apply(vec![insert("c2", None, None, "a-->b")]).is_err());
    assert!(
        a.apply(vec![Command::SetHtmlCommentText(SetHtmlCommentText {
            block: "c".into(),
            text: "--!>".into()
        })])
        .is_err()
    );
    assert!(
        a.apply(vec![Command::SetHtmlCommentText(SetHtmlCommentText {
            block: "p".into(),
            text: "x".into()
        })])
        .is_err()
    );
    assert!(
        a.apply(vec![Command::DeleteHtmlComment(DeleteHtmlComment {
            block: "p".into(),
            paragraph: None
        })])
        .is_err()
    );
    assert_eq!(a.document_json(), before);
    assert!(a.apply(vec![Command::DeleteHtmlComment(DeleteHtmlComment {
        block: "c".into(),
        paragraph: Some("f".into())
    })])?);
    assert_eq!(ids(&root(&a)?["children"][1]), ["f"]);
    assert!(a.undo()?);
    assert_eq!(a.document_json(), before);
    Ok(())
}

#[test]
fn shared_v5_refuses_comments() -> Result {
    let v5 = profile(5)?;
    let mut old = v5.create(&source(&v5, body()), "303".into())?;
    assert!(old.apply(vec![insert("c", None, None, "x")]).is_err());
    let mut seeded = body();
    seeded.insert(0, comment("c", "x"));
    assert!(v5.create(&source(&v5, seeded), "404".into()).is_err());
    Ok(())
}
