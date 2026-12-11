//! Shared rich V6 General HTML Support (`docs/RICH_LANGUAGE_V6.md` slice 17): `wrap_html_block`,
//! `unwrap_html_block` and `set_html_attributes` are one writer-local history step each, an HTML
//! block is a flow container like a quote, a carrier's attribute list is one last-writer register,
//! inline element stacks are the generic `set_format` literal that edge typing never extends,
//! the sealed laws are enforced on every path, and shared V5 refuses all of it.
#![allow(clippy::needless_pass_by_value)] // Helpers take owned JSON literals for readable call sites.
use breditor_collaboration::{
    anchor::Affinity,
    rich_replica::{
        Command, RichReplica, SharedRichProfile,
        actions::{InsertText, SetFormat, SetHtmlAttributes, UnwrapHtmlBlock, WrapHtmlBlock},
        selection::{Selection, TextPoint},
    },
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const SCHEMA: &str = "example/shared-v6-general-html";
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
fn body() -> Vec<Value> {
    vec![paragraph("p", "One"), paragraph("p2", "Two")]
}
fn root(a: &RichReplica) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(a.document_json())?["root"].clone())
}
/// A host allowlist admitting everything these tests write.
fn allow(a: &mut RichReplica) -> Result {
    let policy =
        r#"{"elements":["section","aside","abbr"],"attributes":["class","title","data-*"]}"#;
    a.set_general_html_policy_json_guarded(&a.observe()?, policy)?;
    Ok(())
}
fn sync(a: &mut RichReplica, b: &mut RichReplica) -> Result {
    let (x, y) = (a.update_frame()?, b.update_frame()?);
    a.receive_frame(&y)?;
    b.receive_frame(&x)?;
    assert_eq!(a.document_json(), b.document_json());
    Ok(())
}
fn wrap(name: &str, attributes: Option<&str>) -> Command {
    Command::WrapHtmlBlock(WrapHtmlBlock {
        first: "p".into(),
        last: "p2".into(),
        wrapper: "w".into(),
        name: name.into(),
        attributes: attributes.map(Into::into),
    })
}
fn attributes(block: &str, list: Option<&str>) -> Command {
    Command::SetHtmlAttributes(SetHtmlAttributes {
        block: block.into(),
        attributes: list.map(Into::into),
    })
}

#[test]
fn wire_shape_is_a_closed_snake_case_command() -> Result {
    let parsed: Vec<Command> = serde_json::from_value(json!([
        {"kind":"wrap_html_block","data":{"first":"p","last":"p2","wrapper":"w","name":"section","attributes":null}},
        {"kind":"unwrap_html_block","data":{"wrapper":"w"}},
        {"kind":"set_html_attributes","data":{"block":"p","attributes":"class=\"x\""}},
    ]))?;
    assert_eq!(parsed[0], wrap("section", None));
    assert_eq!(parsed[2], attributes("p", Some(r#"class="x""#)));
    assert!(
        serde_json::from_value::<Vec<Command>>(json!([
            {"kind":"unwrap_html_block","data":{"wrapper":"w","extra":1}}
        ]))
        .is_err()
    );
    Ok(())
}

#[test]
fn wrap_attributes_and_unwrap_replicate_and_undo_per_writer() -> Result {
    let p = profile(6)?;
    let mut a = p.create(&source(&p, body()), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    allow(&mut a)?;
    allow(&mut b)?;
    let before = a.document_json().to_owned();
    assert!(a.apply(vec![wrap("section", Some(r#"class="card""#))])?);
    assert!(b.apply(vec![Command::InsertText(InsertText {
        block: "p2".into(),
        offset: 3,
        text: "!".into()
    })])?);
    sync(&mut a, &mut b)?;
    let doc = root(&b)?;
    assert_eq!(doc["children"][0]["type"], "breditor/html-block");
    assert_eq!(doc["children"][0]["properties"]["breditor/html-name"], "section");
    assert_eq!(doc["children"][0]["children"][1]["children"][0]["text"], "Two!");
    // Concurrent attribute writes on one carrier: the later causal stamp wins on both peers.
    assert!(a.apply(vec![attributes("p", Some(r#"class="a""#))])?);
    assert!(b.apply(vec![attributes("w", Some(r#"data-n="2""#))])?);
    sync(&mut a, &mut b)?;
    let doc = root(&a)?;
    assert_eq!(doc["children"][0]["properties"]["breditor/html-attributes"], r#"data-n="2""#);
    assert_eq!(
        doc["children"][0]["children"][0]["properties"]["breditor/html-attributes"],
        r#"class="a""#
    );
    assert!(a.apply(vec![attributes("p", None)])?);
    sync(&mut a, &mut b)?;
    assert!(
        root(&b)?["children"][0]["children"][0]["properties"]["breditor/html-attributes"].is_null()
    );
    assert!(b.apply(vec![Command::UnwrapHtmlBlock(UnwrapHtmlBlock { wrapper: "w".into() })])?);
    sync(&mut a, &mut b)?;
    assert_eq!(root(&a)?["children"][0]["properties"]["breditor/block-id"], "p");
    // Each writer undoes its own steps.
    assert!(b.undo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(root(&a)?["children"][0]["type"], "breditor/html-block");
    assert!(b.undo()?);
    assert!(b.undo()?);
    for _ in 0..3 {
        assert!(a.undo()?);
    }
    sync(&mut a, &mut b)?;
    assert_eq!(a.document_json(), before);
    Ok(())
}

#[test]
fn inline_stacks_are_a_format_and_edge_typing_stays_outside() -> Result {
    let p = profile(6)?;
    let mut a = p.create(&source(&p, body()), "101".into())?;
    allow(&mut a)?;
    assert!(a.apply(vec![Command::SetFormat(SetFormat {
        block: "p".into(),
        offset: 0,
        length: 3,
        format: json!({"type":"breditor/html-inline","properties":{"breditor/html-stack":"<abbr title=\"x\">"}}),
        enabled: true,
    })])?);
    let point = TextPoint { block: "p".into(), offset: 3, affinity: Affinity::After };
    a.set_selection(Some(&Selection::TextRange { anchor: point.clone(), focus: point }))?;
    assert!(a.insert_plain_text("s")?);
    let runs = root(&a)?["children"][0]["children"].clone();
    assert_eq!(runs[0]["text"], "One", "{runs}");
    assert_eq!(runs[1]["text"], "s");
    assert_eq!(runs[1]["formats"], json!([]));
    // A stack outside the sealed law is refused.
    assert!(
        a.apply(vec![Command::SetFormat(SetFormat {
            block: "p2".into(),
            offset: 0,
            length: 1,
            format: json!({"type":"breditor/html-inline","properties":{"breditor/html-stack":"<script>"}}),
            enabled: true,
        })])
        .is_err()
    );
    Ok(())
}

#[test]
fn laws_are_enforced_and_shared_v5_refuses_general_html() -> Result {
    let p = profile(6)?;
    let mut a = p.create(&source(&p, body()), "101".into())?;
    allow(&mut a)?;
    let before = a.document_json().to_owned();
    assert!(a.apply(vec![wrap("script", None)]).is_err());
    assert!(a.apply(vec![attributes("p", Some(r#"onclick="x""#))]).is_err());
    assert!(
        a.apply(vec![Command::UnwrapHtmlBlock(UnwrapHtmlBlock { wrapper: "p".into() })]).is_err()
    );
    assert_eq!(a.document_json(), before);
    let v5 = profile(5)?;
    let mut old = v5.create(&source(&v5, body()), "303".into())?;
    assert!(old.apply(vec![wrap("section", None)]).is_err());
    assert!(old.apply(vec![attributes("p", Some(r#"class="x""#))]).is_err());
    let mut seeded = body();
    seeded[0]["properties"]["breditor/html-attributes"] = json!(r#"class="x""#);
    assert!(v5.create(&source(&v5, seeded), "404".into()).is_err());
    Ok(())
}

#[test]
fn the_host_allowlist_gates_local_changes_only() -> Result {
    let p = profile(6)?;
    let mut a = p.create(&source(&p, body()), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    // Empty by default: nothing is admitted locally, and the document is untouched.
    assert_eq!(a.general_html_policy_json(), r#"{"attributes":[],"elements":[]}"#);
    let before = a.document_json().to_owned();
    assert!(a.apply(vec![wrap("section", None)]).is_err());
    assert!(a.apply(vec![attributes("p", Some(r#"class="x""#))]).is_err());
    let stack = |value: &str| {
        Command::SetFormat(SetFormat {
            block: "p".into(),
            offset: 0,
            length: 1,
            format: json!({"type":"breditor/html-inline","properties":{"breditor/html-stack":value}}),
            enabled: true,
        })
    };
    assert!(a.apply(vec![stack("<abbr>")]).is_err());
    assert_eq!(a.document_json(), before);
    // A policy outside the sealed sets is refused; a sealed one is installed.
    assert!(
        a.set_general_html_policy_json_guarded(
            &a.observe()?,
            r#"{"elements":["script"],"attributes":[]}"#
        )
        .is_err()
    );
    assert!(a.set_general_html_policy_json_guarded(
        &a.observe()?,
        r#"{"elements":["section"],"attributes":["class"]}"#
    )?);
    assert!(!a.set_general_html_policy_json_guarded(
        &a.observe()?,
        r#"{"elements":["section"],"attributes":["class"]}"#
    )?);
    assert!(a.apply(vec![wrap("aside", None)]).is_err());
    assert!(a.apply(vec![wrap("section", Some(r#"title="t""#))]).is_err());
    assert!(a.apply(vec![wrap("section", Some(r#"class="c""#))])?);
    // Peer content is admitted whatever this owner's policy is, and may then be edited around
    // or removed locally; adding more refused markup stays refused.
    allow(&mut b)?;
    sync(&mut a, &mut b)?;
    assert!(b.apply(vec![attributes("p2", Some(r#"title="peer""#))])?);
    sync(&mut a, &mut b)?;
    assert!(a.apply(vec![Command::InsertText(InsertText {
        block: "p2".into(),
        offset: 0,
        text: "x".into()
    })])?);
    assert!(a.apply(vec![attributes("p", Some(r#"title="mine""#))]).is_err());
    assert!(a.apply(vec![attributes("p2", None)])?);
    // Emptying the policy keeps content; unwrapping (a removal) is still admitted.
    assert!(a.set_general_html_policy_json_guarded(&a.observe()?, "null")?);
    // A block whose element is no longer listed may lose its list, never change it.
    assert!(a.apply(vec![attributes("w", Some(r#"class="d""#))]).is_err());
    assert!(a.apply(vec![attributes("w", None)])?);
    assert!(a.apply(vec![Command::UnwrapHtmlBlock(UnwrapHtmlBlock { wrapper: "w".into() })])?);
    // Undo would re-add the refused block, so it is refused too.
    assert!(a.undo().is_err());
    Ok(())
}
