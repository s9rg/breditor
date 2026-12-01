//! Select All matrix documents shared by the local and shared-replica contracts.
//!
//! Every document mixes the structures a whole-document edit must handle: nested lists,
//! tables with captions, images with and without captions, footnote anchors, mentions,
//! horizontal rules, page breaks and code blocks. `docs/SELECT_ALL.md` documents the
//! expected results that the contracts assert.
#![allow(dead_code)]
use serde_json::{Value, json};

/// Rich V4 schema name shared by both contracts.
pub(crate) const SCHEMA: &str = "example/select-all";

pub(crate) fn element(kind: &str, id: &str, children: Vec<Value>) -> Value {
    let mut node = json!({"kind":"element","type":format!("breditor/{kind}"),"entityId":null,"properties":{"breditor/block-id":id}});
    node["children"] = Value::Array(children);
    node
}
pub(crate) fn run(text: &str, formats: &Value) -> Value {
    json!({"kind":"text","text":text,"formats":formats})
}
pub(crate) fn paragraph(id: &str, text: &str) -> Value {
    element("paragraph", id, if text.is_empty() { vec![] } else { vec![run(text, &json!([]))] })
}
fn heading(id: &str, text: &str) -> Value {
    let mut node = element("heading", id, vec![run(text, &json!([]))]);
    node["properties"]["breditor/level"] = json!(1);
    node
}
fn image(id: &str, caption: Option<&str>) -> Value {
    let children = caption.map(|c| vec![paragraph(&format!("{id}-cap"), c)]).unwrap_or_default();
    let mut node = element("image", id, children);
    node["properties"] = json!({"breditor/block-id":id,"breditor/image-id":format!("{id}-img"),"breditor/asset-id":"asset","breditor/asset-generation":"gen","breditor/decorative":false,"breditor/alt-text":"Diagram"});
    node
}
fn table(id: &str, caption: Option<&str>) -> Value {
    let mut children: Vec<Value> = ["r1", "r2"]
        .iter()
        .map(|r| {
            let cells = ["c1", "c2"]
                .iter()
                .map(|c| {
                    let body = paragraph(&format!("{id}-{r}{c}"), &format!("{r}{c}"));
                    let mut cell = element("table-cell", &format!("{id}-cell-{r}{c}"), vec![body]);
                    cell["properties"]["breditor/column-id"] = json!(c);
                    cell["properties"]["breditor/header"] = json!(*r == "r1");
                    cell
                })
                .collect();
            let mut row = element("table-row", &format!("{id}-row-{r}"), cells);
            row["properties"]["breditor/row-id"] = json!(r);
            row
        })
        .collect();
    if let Some(text) = caption {
        children.push(paragraph(&format!("{id}-cap"), text));
    }
    let mut node = element("table", id, children);
    node["properties"] = json!({"breditor/block-id":id,"breditor/table-id":format!("{id}-t"),"breditor/columns":[{"id":"c1","width":160},{"id":"c2","width":160}],"breditor/merges":[],"breditor/retracted-merges":[]});
    node
}
fn nested_list() -> Value {
    let inner = element(
        "bullet-list",
        "inner",
        vec![element("list-item", "i2", vec![paragraph("i2-p", "Two")])],
    );
    element(
        "bullet-list",
        "outer",
        vec![
            element("list-item", "i1", vec![paragraph("i1-p", "One"), inner]),
            element("list-item", "i3", vec![paragraph("i3-p", "Three")]),
        ],
    )
}
fn ordered_list() -> Value {
    let mut node = element(
        "ordered-list",
        "ord",
        vec![element("list-item", "o1", vec![paragraph("o1-p", "Last")])],
    );
    node["properties"]["breditor/start"] = json!(1);
    node
}
/// A paragraph with a mention entity and a footnote anchor as inline atoms.
fn inline_atoms() -> Value {
    let mention = json!([{"type":"breditor/mention","properties":{"breditor/mention-id":"u-1","breditor/mention-kind":"user","breditor/mention-label":"Ann"}}]);
    let note = json!([{"type":"breditor-footnote/footnote","properties":{"breditor-footnote/id":"n1","breditor-footnote/text":"Source."}}]);
    element(
        "paragraph",
        "inline",
        vec![
            run("Hi ", &json!([])),
            run("@Ann", &mention),
            run(" see", &json!([])),
            run("1", &note),
        ],
    )
}
fn code() -> Value {
    element("code-block", "code", vec![run("let x", &json!([]))])
}

/// One matrix document: its name, root children and whether it contains code.
pub(crate) struct Doc {
    pub name: &'static str,
    pub children: Vec<Value>,
    pub code: bool,
    /// Both root edges are text blocks, so a keyboard range from the first text
    /// position to the last one covers every root child.
    pub text_edges: bool,
}
pub(crate) fn docs() -> Vec<Doc> {
    vec![
        Doc {
            name: "lists",
            children: vec![nested_list(), paragraph("mid", "Middle"), ordered_list()],
            code: false,
            text_edges: true,
        },
        Doc {
            name: "table",
            children: vec![
                paragraph("start", "Start"),
                table("tbl", Some("Caption")),
                paragraph("end", "End"),
            ],
            code: false,
            text_edges: true,
        },
        Doc {
            name: "atoms",
            children: vec![
                paragraph("start", "Start"),
                image("img1", Some("Cap")),
                inline_atoms(),
                element("horizontal-rule", "rule", vec![]),
                element("page-break", "pb", vec![]),
                image("img2", None),
                paragraph("end", "End"),
            ],
            code: false,
            text_edges: true,
        },
        Doc {
            name: "atom-edges",
            children: vec![
                image("img1", None),
                paragraph("mid", "Middle"),
                table("tbl", Some("Caption")),
                element("horizontal-rule", "rule", vec![]),
            ],
            code: false,
            text_edges: false,
        },
        Doc {
            name: "mixed",
            children: vec![
                heading("title", "Title"),
                nested_list(),
                table("tbl", Some("Caption")),
                image("img1", Some("Cap")),
                inline_atoms(),
                element("horizontal-rule", "rule", vec![]),
                code(),
                paragraph("end", "End"),
            ],
            code: true,
            text_edges: true,
        },
    ]
}
pub(crate) fn root(children: &[Value]) -> Value {
    let mut root = element("document", "unused", children.to_vec());
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
pub(crate) fn source(fingerprint: &str, children: &[Value]) -> String {
    json!({"format":"breditor/document","formatVersion":2,"schema":{"name":SCHEMA,"version":1},"schemaFingerprint":fingerprint,"root":root(children)}).to_string()
}
/// Compact structural outline: `kind#id[children]`, text as quoted runs with `<formats>`.
pub(crate) fn outline(v: &Value) -> String {
    if v["kind"] == "text" {
        let mut formats: Vec<&str> = v["formats"]
            .as_array()
            .map(|a| a.iter().filter_map(|f| f["type"].as_str()?.rsplit('/').next()).collect())
            .unwrap_or_default();
        formats.sort_unstable();
        let text = v["text"].as_str().unwrap_or("");
        return if formats.is_empty() {
            format!("{text:?}")
        } else {
            format!("{text:?}<{}>", formats.join(","))
        };
    }
    let kind = v["type"].as_str().unwrap_or("").rsplit('/').next().unwrap_or("");
    let id = v["properties"]["breditor/block-id"].as_str().unwrap_or("");
    let children: Vec<String> =
        v["children"].as_array().map(|a| a.iter().map(outline).collect()).unwrap_or_default();
    format!("{kind}#{id}[{}]", children.join(" "))
}
/// The same tree with every `breditor/strong` format removed, for "bold changed only text" checks.
pub(crate) fn without_strong(v: &Value) -> Value {
    let mut v = v.clone();
    if let Some(formats) = v.get_mut("formats").and_then(Value::as_array_mut) {
        formats.retain(|f| f["type"] != "breditor/strong");
    }
    if let Some(children) = v.get_mut("children").and_then(Value::as_array_mut) {
        for child in children {
            *child = without_strong(child);
        }
    }
    v
}
/// Every text run, in document order.
pub(crate) fn runs(v: &Value, out: &mut Vec<Value>) {
    if v["kind"] == "text" {
        out.push(v.clone());
    }
    for child in v["children"].as_array().into_iter().flatten() {
        runs(child, out);
    }
}
/// Every element with its kind, in document order.
pub(crate) fn elements(v: &Value, out: &mut Vec<Value>) {
    if v["kind"] == "element" {
        out.push(v.clone());
    }
    for child in v["children"].as_array().into_iter().flatten() {
        elements(child, out);
    }
}
/// Expected outline after deleting a full keyboard range (first to last text position)
/// in either direction: the general-range policy keeps the logical-beginning block with
/// its kind and owners, removes wholly enclosed structures, and never joins across list
/// bodies, cells, captions or a code/prose boundary.
pub(crate) fn expected_range_delete(name: &str) -> Option<&'static str> {
    Some(match name {
        "lists" => {
            "document#[bullet-list#outer[list-item#i1[paragraph#i1-p[]]] ordered-list#ord[list-item#o1[paragraph#o1-p[]]]]"
        }
        "table" | "atoms" => "document#[paragraph#start[]]",
        "mixed" => "document#[heading#title[]]",
        _ => return None,
    })
}
