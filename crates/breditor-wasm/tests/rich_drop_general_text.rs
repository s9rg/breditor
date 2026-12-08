//! Multi-block inline drag-and-drop (`dropGeneralText`) through the Wasm command boundary: one
//! undo unit, open first/last blocks merged into the target, fresh middle blocks, and typed
//! refusals that publish nothing.
#![cfg(feature = "experimental-rich-content")]
#![allow(clippy::needless_pass_by_value)] // Helpers take owned JSON literals for readable call sites.
#[path = "../../breditor-core/tests/support/coverage_fixture.rs"]
#[allow(dead_code)]
mod fixture;
use breditor_wasm::{BreditorRichEditor, BreditorRichProfile, BreditorStringResult};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;
fn read(mut r: BreditorStringResult) -> Result<String> {
    r.take_value().ok_or("read".into())
}
fn profile() -> Result<BreditorRichProfile> {
    let bootstrap = json!({"format":"breditor/profile-bootstrap","formatVersion":9,"schema":{"name":"example/layout","version":1},"extensions":[]});
    BreditorRichProfile::from_standard_bootstrap_json_v4(&bootstrap.to_string())
        .take_profile()
        .ok_or("profile".into())
}
fn bold() -> Value {
    json!({"type":"breditor/strong","properties":{}})
}
/// `a` = `ab` + bold `c`, `b` = `def`, `c` = `ghi`, `d` = `jkl`, `e` = `mno`, and list `L` with
/// item `I` holding `ip`.
fn root() -> Value {
    let mut a = fixture::paragraph("a", "");
    a["children"] = json!([{"kind":"text","text":"ab","formats":[]},{"kind":"text","text":"c","formats":[bold()]}]);
    let item = fixture::element("list-item", "I", vec![fixture::paragraph("ip", "ip")]);
    let mut root = fixture::element(
        "document",
        "unused",
        vec![
            a,
            fixture::paragraph("b", "def"),
            fixture::paragraph("c", "ghi"),
            fixture::paragraph("d", "jkl"),
            fixture::paragraph("e", "mno"),
            fixture::element("bullet-list", "L", vec![item]),
        ],
    );
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn owner() -> Result<BreditorRichEditor> {
    let p = profile()?;
    let d: Value = serde_json::from_str(&read(p.descriptor_json())?)?;
    p.create_editor(&json!({"format":"breditor/document","formatVersion":2,"schema":d["schema"],"schemaFingerprint":d["schemaFingerprint"],"root":root()}).to_string(), "100").take_editor().ok_or("owner".into())
}
fn point(block: &str, offset: u32) -> Value {
    json!({"block":block,"offset":offset.to_string(),"affinity":"after"})
}
fn span(from: (&str, u32), to: (&str, u32)) -> Value {
    json!({"kind":"text","anchor":point(from.0, from.1),"focus":point(to.0, to.1)})
}
fn drop(source: Value, target: Value, effect: &str, n: u32) -> Value {
    json!({"kind":"dropGeneralText","data":{"source":source,"target":target,"effect":effect,
        "allocation":{"prefix":format!("drag-{n}"),"replica":"1","counter":n.to_string(),"lamport":(n + 10).to_string()},
        "right":format!("right-{n}")}})
}
fn run(a: &mut BreditorRichEditor, c: &Value) -> String {
    a.execute(&a.observe(), &c.to_string()).status()
}
fn code(a: &mut BreditorRichEditor, c: &Value) -> Result<String> {
    let result = a.execute(&a.observe(), &c.to_string());
    Ok(result.error().ok_or("expected an error")?.code())
}
fn document(a: &BreditorRichEditor) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(&read(a.observe().document_json())?)?["root"].clone())
}
fn text(node: &Value) -> String {
    node["children"].as_array().map_or_else(String::new, |children| {
        children
            .iter()
            .map(|child| child["text"].as_str().map_or_else(|| text(child), str::to_owned))
            .collect()
    })
}
/// Top-level `(id, text)` pairs.
fn blocks(a: &BreditorRichEditor) -> Result<Vec<(String, String)>> {
    Ok(document(a)?["children"]
        .as_array()
        .ok_or("children")?
        .iter()
        .map(|node| {
            (node["properties"]["breditor/block-id"].as_str().unwrap_or("").to_owned(), text(node))
        })
        .collect())
}
fn texts(a: &BreditorRichEditor) -> Result<Vec<String>> {
    Ok(blocks(a)?.into_iter().map(|(_, text)| text).collect())
}
fn view(a: &BreditorRichEditor) -> Result<Value> {
    Ok(serde_json::from_str(&read(a.observe().view_json())?)?)
}

#[test]
fn move_merges_the_open_ends_into_the_target_in_one_undo_step() -> Result {
    let mut a = owner()?;
    let before = document(&a)?;
    let depth = view(&a)?["undoDepth"].as_u64().ok_or("depth")?;
    // "a|bc" / "de|f" dropped at "j|kl": the first block's tail joins the target's prefix and
    // the last block's head starts the target's fresh suffix.
    assert_eq!(run(&mut a, &drop(span(("a", 1), ("b", 2)), point("d", 1), "move", 1)), "content");
    assert_eq!(texts(&a)?, ["af", "ghi", "jbc", "dekl", "mno", "ip"]);
    assert_eq!(blocks(&a)?[3].0, "right-1");
    // Every run keeps its formats.
    assert_eq!(
        document(&a)?["children"][2]["children"][1],
        json!({"kind":"text","text":"c","formats":[bold()]})
    );
    let after = view(&a)?;
    assert_eq!(after["selection"], span(("d", 1), ("right-1", 2)));
    assert_eq!(after["undoDepth"].as_u64(), Some(depth + 1));
    assert_eq!(run(&mut a, &json!({"kind":"undo"})), "undo");
    assert_eq!(document(&a)?, before);
    assert_eq!(view(&a)?["selection"], Value::Null);
    assert_eq!(run(&mut a, &json!({"kind":"redo"})), "redo");
    assert_eq!(texts(&a)?, ["af", "ghi", "jbc", "dekl", "mno", "ip"]);
    Ok(())
}

#[test]
fn backward_sources_targets_before_and_after_and_middle_blocks() -> Result {
    let mut a = owner()?;
    // A backward source dropped before itself.
    assert_eq!(run(&mut a, &drop(span(("d", 2), ("c", 1)), point("a", 1), "move", 1)), "content");
    assert_eq!(texts(&a)?, ["ahi", "jkbc", "def", "gl", "mno", "ip"]);
    let mut a = owner()?;
    // A target in the source's last block, after the source, maps through the join.
    assert_eq!(run(&mut a, &drop(span(("a", 1), ("b", 1)), point("b", 3), "move", 2)), "content");
    assert_eq!(texts(&a)?, ["aefbc", "d", "ghi", "jkl", "mno", "ip"]);
    assert_eq!(view(&a)?["selection"], span(("a", 3), ("right-2", 1)));
    let mut a = owner()?;
    // A target before the source in the source's own first block.
    assert_eq!(run(&mut a, &drop(span(("a", 2), ("b", 1)), point("a", 1), "move", 5)), "content");
    assert_eq!(texts(&a)?, ["ac", "dbef", "ghi", "jkl", "mno", "ip"]);
    let mut a = owner()?;
    // The same moved across the middle block.
    assert_eq!(run(&mut a, &drop(span(("a", 2), ("c", 1)), point("e", 3), "move", 6)), "content");
    assert_eq!(texts(&a)?, ["abhi", "jkl", "mnoc", "def", "g", "ip"]);
    let mut a = owner()?;
    // Whole blocks in between are inserted with fresh identities; a copy keeps its source.
    assert_eq!(run(&mut a, &drop(span(("a", 2), ("c", 1)), point("e", 3), "copy", 3)), "content");
    assert_eq!(texts(&a)?, ["abc", "def", "ghi", "jkl", "mnoc", "def", "g", "ip"]);
    let ids: Vec<_> = blocks(&a)?.into_iter().map(|(id, _)| id).collect();
    assert_ne!(ids[5], "b");
    assert_eq!(ids[6], "right-3");
    // A copy may land on an edge of its own source.
    assert_eq!(run(&mut a, &drop(span(("a", 2), ("b", 1)), point("a", 2), "copy", 4)), "content");
    assert_eq!(texts(&a)?[..3], ["abc", "dc", "def"]);
    Ok(())
}

#[test]
fn refusals_publish_nothing() -> Result {
    let mut a = owner()?;
    let checkpoint = read(a.checkpoint_json())?;
    let revision = view(&a)?["revision"].clone();
    // A move to either edge of its own source is unchanged.
    assert_eq!(run(&mut a, &drop(span(("a", 1), ("c", 1)), point("a", 1), "move", 1)), "unchanged");
    assert_eq!(run(&mut a, &drop(span(("a", 1), ("c", 1)), point("c", 1), "move", 2)), "unchanged");
    assert_eq!(view(&a)?["revision"], revision);
    for (command, expected) in [
        // Inside the source, in its first, middle or last block.
        (drop(span(("a", 1), ("c", 1)), point("a", 2), "move", 3), "breditor_rich.text_drop"),
        (drop(span(("a", 1), ("c", 1)), point("b", 0), "copy", 4), "breditor_rich.text_drop"),
        (drop(span(("c", 1), ("a", 1)), point("c", 0), "move", 5), "breditor_rich.text_drop"),
        // A single-block source belongs to `dropText`.
        (drop(span(("a", 1), ("a", 2)), point("d", 0), "move", 6), "breditor_rich.text_drop"),
        (
            drop(span(("a", 1), ("b", 1)), point("missing", 0), "move", 8),
            "breditor_rich.command_rejected",
        ),
        (
            json!({"kind":"dropGeneralText","data":{"source":span(("a", 1), ("b", 1)),"target":point("d", 0),"effect":"move"}}),
            "breditor_rich.command_json",
        ),
    ] {
        assert_eq!(code(&mut a, &command)?, expected, "{command}");
        assert_eq!(read(a.checkpoint_json())?, checkpoint);
    }
    assert_eq!(run(&mut a, &drop(span(("e", 1), ("ip", 1)), point("a", 0), "copy", 9)), "content");
    assert_eq!(read(a.set_read_only(&a.observe(), true))?, "true");
    assert_eq!(
        code(&mut a, &drop(span(("a", 1), ("b", 1)), point("d", 0), "move", 10))?,
        "breditor_rich.read_only"
    );
    Ok(())
}

/// Compact outline `type#id['text'][children]` of the document.
fn outline(a: &BreditorRichEditor) -> Result<String> {
    fn walk(node: &Value) -> String {
        let id = node["properties"]["breditor/block-id"].as_str().unwrap_or("");
        let kind = node["type"].as_str().unwrap_or("").trim_start_matches("breditor/");
        let own: String = node["children"]
            .as_array()
            .map(|c| c.iter().filter_map(|c| c["text"].as_str()).collect())
            .unwrap_or_default();
        let inner: Vec<String> = node["children"]
            .as_array()
            .map(|c| c.iter().filter(|c| c["kind"] == "element").map(walk).collect())
            .unwrap_or_default();
        format!(
            "{kind}#{id}{}{}",
            if own.is_empty() { String::new() } else { format!("'{own}'") },
            if inner.is_empty() { String::new() } else { format!("[{}]", inner.join(",")) }
        )
    }
    Ok(document(a)?["children"]
        .as_array()
        .ok_or("children")?
        .iter()
        .map(walk)
        .collect::<Vec<_>>()
        .join(" "))
}
fn owner_with(children: Vec<Value>) -> Result<BreditorRichEditor> {
    let p = profile()?;
    let d: Value = serde_json::from_str(&read(p.descriptor_json())?)?;
    let mut root = fixture::element("document", "unused", children);
    root["properties"] = json!({"breditor/document-id":"room"});
    p.create_editor(&json!({"format":"breditor/document","formatVersion":2,"schema":d["schema"],"schemaFingerprint":d["schemaFingerprint"],"root":root}).to_string(), "100").take_editor().ok_or("owner".into())
}
fn quote_doc() -> Vec<Value> {
    vec![
        fixture::paragraph("x", "xyz"),
        fixture::element(
            "blockquote",
            "Q",
            vec![fixture::paragraph("q1", "Quote"), fixture::paragraph("q2", "Tail")],
        ),
        fixture::paragraph("y", "end"),
    ]
}
fn item_doc() -> Vec<Value> {
    let nested = fixture::element(
        "bullet-list",
        "N",
        vec![fixture::element("list-item", "NI", vec![fixture::paragraph("nt", "Nested")])],
    );
    vec![
        fixture::paragraph("x", "xyz"),
        fixture::element(
            "bullet-list",
            "L",
            vec![fixture::element(
                "list-item",
                "I",
                vec![fixture::paragraph("head", "Head"), nested],
            )],
        ),
        fixture::paragraph("y", "end"),
    ]
}

/// Every character of a block's own text, in document order.
fn chars(a: &BreditorRichEditor) -> Result<Vec<char>> {
    let mut all: Vec<char> = text(&document(a)?).chars().collect();
    all.sort_unstable();
    Ok(all)
}
/// A cross-container move: one undo unit, boundaries trimmed in place (never joined), the moved
/// content re-keyed at the target, and the document's characters preserved.
fn moves(mut a: BreditorRichEditor, command: Value, expected: &str, selection: Value) -> Result {
    let (before, letters) = (document(&a)?, chars(&a)?);
    let depth = view(&a)?["undoDepth"].as_u64().ok_or("depth")?;
    assert_eq!(run(&mut a, &command), "content", "{command}");
    assert_eq!(outline(&a)?, expected);
    assert_eq!(chars(&a)?, letters);
    let after = view(&a)?;
    assert_eq!(after["selection"], selection);
    assert_eq!(after["undoDepth"].as_u64(), Some(depth + 1));
    let moved = document(&a)?;
    assert_eq!(run(&mut a, &json!({"kind":"undo"})), "undo");
    assert_eq!(document(&a)?, before);
    assert_eq!(run(&mut a, &json!({"kind":"redo"})), "redo");
    assert_eq!(document(&a)?, moved);
    Ok(())
}

#[test]
fn cross_container_moves_trim_both_boundaries_in_one_undo_step() -> Result {
    // "m|no" through "i|p" (paragraph tail into a list item head), dropped at "|abc".
    moves(
        owner()?,
        drop(span(("e", 1), ("ip", 1)), point("a", 0), "move", 7),
        "paragraph#a'no' bullet-list#drag-7:b:1[list-item#drag-7:b:2[paragraph#drag-7:b:3'i']] \
         paragraph#right-7'abc' paragraph#b'def' paragraph#c'ghi' paragraph#d'jkl' paragraph#e'm' \
         bullet-list#L[list-item#I[paragraph#ip'p']]",
        span(("a", 0), ("right-7", 0)),
    )?;
    // A quote's tail "Ta|il" plus "e|nd" after the quote, dropped at "x|yz".
    moves(
        owner_with(quote_doc())?,
        drop(span(("q2", 2), ("y", 1)), point("x", 1), "move", 1),
        "paragraph#x'x' blockquote#drag-1:b:0[paragraph#drag-1:b:1'il'] paragraph#right-1'eyz' \
         blockquote#Q[paragraph#q1'Quote',paragraph#q2'Ta'] paragraph#y'nd'",
        span(("x", 1), ("right-1", 1)),
    )?;
    // Backward source: the same range selected from its end.
    moves(
        owner_with(quote_doc())?,
        drop(span(("y", 1), ("q2", 2)), point("x", 1), "move", 2),
        "paragraph#x'x' blockquote#drag-2:b:0[paragraph#drag-2:b:1'il'] paragraph#right-2'eyz' \
         blockquote#Q[paragraph#q1'Quote',paragraph#q2'Ta'] paragraph#y'nd'",
        span(("x", 1), ("right-2", 1)),
    )
}

#[test]
fn a_move_that_empties_a_retained_item_head_gets_a_fresh_floor_after_the_capture_ids() -> Result {
    // "x|yz" through "Ne|sted": item I keeps its nested list, so its required prose head becomes
    // a fresh empty floor paragraph, drawn from the drop's allocation after the re-keyed capture.
    moves(
        owner_with(item_doc())?,
        drop(span(("x", 1), ("nt", 2)), point("y", 3), "move", 1),
        "paragraph#x'x' bullet-list#L[list-item#I[paragraph#drag-1:b:7,bullet-list#N[list-item#NI[paragraph#nt'sted']]]] \
         paragraph#y'endyz' bullet-list#drag-1:b:1[list-item#drag-1:b:2[paragraph#drag-1:b:3'Head',\
         bullet-list#drag-1:b:4[list-item#drag-1:b:5[paragraph#drag-1:b:6'Ne']]]] paragraph#right-1",
        span(("y", 3), ("right-1", 0)),
    )
}
