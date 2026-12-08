//! Shared rich V6 document title: `set_document_title` inserts, replaces the text of or removes
//! the root's leading title in one history step; typing in it is ordinary character text that
//! replicates and merges. Concurrent titles converge on one leading title (later ones project
//! as level-1 headings), and the title text bound holds after concurrent typing. Shared V4 and
//! V5 refuse the command.
use breditor_collaboration::rich_replica::{
    Command, RichReplica, SharedRichProfile,
    actions::{InsertText, SetDocumentTitle},
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const SCHEMA: &str = "example/shared-v6-title";
fn config(revision: u32) -> String {
    json!({"format":"breditor/shared-rich-profile","formatVersion":revision,"schema":{"name":SCHEMA,"version":1},"extensions":[]}).to_string()
}
fn profile(version: u32) -> Result<SharedRichProfile> {
    let c = config(version);
    Ok(match version {
        4 => SharedRichProfile::from_standard_configuration_json_v4(&c)?,
        5 => SharedRichProfile::from_standard_configuration_json_v5(&c)?,
        _ => SharedRichProfile::from_standard_configuration_json_v6(&c)?,
    })
}
fn el(kind: &str, id: &str, children: Vec<Value>) -> Value {
    let mut node = json!({"kind":"element","type":format!("breditor/{kind}"),"entityId":null,"properties":{"breditor/block-id":id},"children":[]});
    node["children"] = Value::Array(children);
    node
}
fn text(value: &str) -> Vec<Value> {
    if value.is_empty() { vec![] } else { vec![json!({"kind":"text","text":value,"formats":[]})] }
}
fn root(children: Vec<Value>) -> Value {
    let mut root = el("document", "unused", children);
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn source(p: &SharedRichProfile, root: &Value) -> String {
    json!({"format":"breditor/document","formatVersion":2,"schema":{"name":SCHEMA,"version":1},"schemaFingerprint":p.schema().fingerprint().to_string(),"root":root}).to_string()
}
fn children(a: &RichReplica) -> Result<Vec<Value>> {
    let doc = serde_json::from_str::<Value>(a.document_json())?;
    Ok(doc["root"]["children"].as_array().cloned().unwrap_or_default())
}
fn set(block: Option<&str>, value: Option<&str>) -> Command {
    Command::SetDocumentTitle(SetDocumentTitle {
        block: block.map(str::to_owned),
        text: value.map(str::to_owned),
    })
}
fn sync(peers: &mut [&mut RichReplica]) -> Result {
    let frames =
        peers.iter().map(|p| p.update_frame()).collect::<std::result::Result<Vec<_>, _>>()?;
    for (i, peer) in peers.iter_mut().enumerate() {
        for (j, frame) in frames.iter().enumerate() {
            if i != j {
                peer.receive_frame(frame)?;
            }
        }
    }
    for peer in peers.iter() {
        assert_eq!(peer.document_json(), peers[0].document_json());
    }
    Ok(())
}

#[test]
fn wire_shape_is_a_closed_snake_case_command() -> Result {
    let parsed: Vec<Command> = serde_json::from_value(json!([
        {"kind":"set_document_title","data":{"block":"t","text":"Plan"}},
        {"kind":"set_document_title","data":{"text":null}},
    ]))?;
    assert_eq!(parsed[0], set(Some("t"), Some("Plan")));
    assert_eq!(parsed[1], set(None, None));
    assert_eq!(
        serde_json::to_value(&parsed[1])?,
        json!({"kind":"set_document_title","data":{"text":null}})
    );
    for bad in [
        json!({"kind":"set_document_title","data":{"block":"t"}}),
        json!({"kind":"set_document_title","data":{"text":"x","x":1}}),
    ] {
        assert!(serde_json::from_value::<Command>(bad.clone()).is_err(), "{bad}");
    }
    Ok(())
}

#[test]
fn the_title_inserts_replaces_and_removes_and_replicates() -> Result {
    let p = profile(6)?;
    let mut a =
        p.create(&source(&p, &root(vec![el("paragraph", "p", text("Body"))])), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    let seed = a.document_json().to_owned();
    assert!(a.apply(vec![set(Some("t"), Some("Plan"))])?);
    sync(&mut [&mut a, &mut b])?;
    assert_eq!(children(&b)?[0], el("document-title", "t", text("Plan")));
    // Typing in the title is ordinary text that merges with the other writer's.
    assert!(b.apply(vec![Command::InsertText(InsertText {
        block: "t".into(),
        offset: 4,
        text: " B".into()
    })])?);
    assert!(a.apply(vec![Command::InsertText(InsertText {
        block: "t".into(),
        offset: 0,
        text: "A ".into()
    })])?);
    sync(&mut [&mut a, &mut b])?;
    assert_eq!(children(&a)?[0], el("document-title", "t", text("A Plan B")));
    // Replacing keeps the identity; removing hides the block.
    assert!(a.apply(vec![set(None, Some("Final"))])?);
    assert_eq!(children(&a)?[0], el("document-title", "t", text("Final")));
    assert!(a.apply(vec![set(None, None)])?);
    assert_eq!(children(&a)?, vec![el("paragraph", "p", text("Body"))]);
    assert!(!a.apply(vec![set(None, None)])?, "removing an absent title is a no-op");
    // Exact checkpoint replay, then every writer's Undo converges on the seed.
    let restored = p.restore("room", &a.checkpoint()?)?;
    assert_eq!(restored.document_json(), a.document_json());
    while a.undo()? {}
    while b.undo()? {}
    sync(&mut [&mut a, &mut b])?;
    assert_eq!(a.document_json(), seed);
    // Native rules refuse bad text and a missing identity.
    for refused in [set(None, Some("x")), set(Some("t2"), Some("a\nb")), set(Some("p"), Some("x"))]
    {
        assert!(a.apply(vec![refused]).is_err());
    }
    Ok(())
}

#[test]
fn concurrent_titles_converge_on_one_leading_title() -> Result {
    let p = profile(6)?;
    let mut a =
        p.create(&source(&p, &root(vec![el("paragraph", "p", text("Body"))])), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    assert!(a.apply(vec![set(Some("ta"), Some("From A"))])?);
    assert!(b.apply(vec![set(Some("tb"), Some("From B"))])?);
    sync(&mut [&mut a, &mut b])?;
    let merged = children(&a)?;
    assert_eq!(merged[0]["type"], "breditor/document-title");
    assert_eq!(merged[1]["type"], "breditor/heading");
    assert_eq!(merged[1]["properties"]["breditor/level"], 1);
    assert_eq!(merged[2], el("paragraph", "p", text("Body")));
    // Concurrent typing past the 1024-byte bound stays causal but is cut in the projection.
    let title = merged[0]["properties"]["breditor/block-id"].as_str().ok_or("title")?.to_owned();
    let long = "x".repeat(600);
    for peer in [&mut a, &mut b] {
        assert!(peer.apply(vec![Command::InsertText(InsertText {
            block: title.clone(),
            offset: 0,
            text: long.clone()
        })])?);
    }
    sync(&mut [&mut a, &mut b])?;
    let cut = children(&a)?[0]["children"][0]["text"].as_str().ok_or("text")?.len();
    assert_eq!(cut, 1024);
    Ok(())
}

#[test]
fn v4_and_v5_refuse_the_title() -> Result {
    for version in [4, 5] {
        let p = profile(version)?;
        let mut a =
            p.create(&source(&p, &root(vec![el("paragraph", "p", text("Body"))])), "101".into())?;
        assert!(a.apply(vec![set(Some("t"), Some("Plan"))]).is_err());
        let titled =
            root(vec![el("document-title", "t", text("T")), el("paragraph", "p", text(""))]);
        assert!(p.create(&source(&p, &titled), "101".into()).is_err());
    }
    Ok(())
}

#[test]
fn a_title_inserts_before_the_derived_fallback_paragraph() -> Result {
    let p = profile(6)?;
    let mut a =
        p.create(&source(&p, &root(vec![el("paragraph", "p", text("Body"))])), "101".into())?;
    // Deleting the only block leaves the derived empty fallback paragraph.
    assert!(a.apply(vec![Command::DeleteBlock(
        breditor_collaboration::rich_replica::actions::DeleteBlock { block: "p".into() }
    )])?);
    assert!(a.apply(vec![set(Some("t"), Some("Plan"))])?);
    let shown = children(&a)?;
    assert_eq!(shown.len(), 2);
    assert_eq!(shown[0], el("document-title", "t", text("Plan")));
    assert_eq!(shown[1]["type"], "breditor/paragraph");
    // An empty title is inserted too, and removing it restores the fallback-only document.
    assert!(a.apply(vec![set(None, Some(""))])?);
    assert_eq!(children(&a)?[0], el("document-title", "t", text("")));
    assert!(a.apply(vec![set(None, None)])?);
    assert_eq!(children(&a)?.len(), 1);
    let restored = p.restore("room", &a.checkpoint()?)?;
    assert_eq!(restored.document_json(), a.document_json());
    Ok(())
}

#[test]
fn pasted_flow_carries_a_copied_title_as_a_heading() -> Result {
    use breditor_collaboration::{
        anchor::Affinity,
        rich_replica::{
            ClipboardNamespace,
            selection::{Selection, TextPoint},
        },
    };
    let p = profile(6)?;
    let titled =
        root(vec![el("document-title", "t", text("Plan")), el("paragraph", "p", text("Body"))]);
    let mut a = p.create(&source(&p, &titled), "101".into())?;
    let whole = a.copy_whole_document_clipboard_guarded(&a.observe()?)?.ok_or("copy")?.rich_json;
    let point = TextPoint { block: "p".into(), offset: 2, affinity: Affinity::After };
    a.set_selection(Some(&Selection::TextRange { anchor: point.clone(), focus: point }))?;
    let o = a.observe()?;
    assert!(a.paste_flow_at_text_guarded(
        &o,
        &whole,
        "right",
        &mut ClipboardNamespace::try_new("title-paste")?
    )?);
    let kinds = children(&a)?
        .iter()
        .map(|node| node["type"].as_str().unwrap_or_default().to_owned())
        .collect::<Vec<_>>();
    assert_eq!(kinds[0], "breditor/document-title");
    assert_eq!(kinds.iter().filter(|kind| *kind == "breditor/document-title").count(), 1);
    assert!(kinds.contains(&"breditor/heading".to_owned()));
    Ok(())
}
