//! Rich V6 whiteboards (`docs/RICH_LANGUAGE_V6.md` slice 21): a board block in root and
//! container flow whose children are only board objects, admitted under one value law with every
//! bound checked; V5 refuses it; HTML export writes the deterministic SVG in a marked figure and
//! reports clipped text; Markdown keeps the figure as HTML.
#![cfg(feature = "experimental-rich-content")]
#[path = "support/coverage_fixture.rs"]
#[allow(dead_code)]
mod fixture;
use breditor_core::{
    codec::DocumentJsonCodecV2,
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    rich_content::{
        BlockId, CausalStamp, RichClipboardError, RichClipboardFragment, RichClipboardIdAllocator,
        RichClipboardIdentityKind, RichDocument, RichExportOptions, RichFlowParent,
        RichFlowPosition, RichSelection, RichSelectionCoverage, RichSelectionKind,
        actions::InsertBlocks, export_rich_html, export_rich_markdown,
        standard_inline_extension_v1,
    },
    schema::{CompiledSchema, DocumentLimits, SchemaId, SchemaVersion},
    state::EditorContext,
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn context(revision: u32) -> Result<EditorContext> {
    let id = SchemaId::new(QualifiedName::try_new("example/layout")?, SchemaVersion::try_new(1)?);
    let extensions =
        ExtensionSet::try_new(vec![standard_inline_extension_v1()], ExtensionLimits::default())?;
    let schema = match revision {
        5 => CompiledSchema::try_compile_rich_content_profile_v5(id, &extensions)?,
        6 => CompiledSchema::try_compile_rich_content_profile_v6(id, &extensions)?,
        _ => return Err("revision".into()),
    };
    Ok(EditorContext::new(schema, DocumentLimits::default()))
}
fn input(c: &EditorContext, root: &Value) -> String {
    let mut input = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/layout","version":1},"schemaFingerprint":c.schema().fingerprint().to_string(),"root":null});
    input["root"] = root.clone();
    input.to_string()
}
fn admit(c: &EditorContext, root: &Value) -> Result<RichDocument> {
    Ok(RichDocument::try_admit(
        c.schema(),
        DocumentJsonCodecV2::new(c.schema().clone()).decode(&input(c, root))?,
        c.limits(),
    )?)
}
/// Admission under raised document limits, so the board's own bounds are what is tested.
fn admit_large(c: &EditorContext, root: &Value) -> Result<RichDocument> {
    let limits = DocumentLimits::default()
        .with_max_property_values(2_000_000)
        .with_max_json_bytes(64 * 1024 * 1024)
        .with_max_nodes(1_000_000);
    Ok(RichDocument::try_admit(
        c.schema(),
        DocumentJsonCodecV2::new(c.schema().clone())
            .with_limits(limits.clone())
            .decode(&input(c, root))?,
        &limits,
    )?)
}
fn root(children: Vec<Value>) -> Value {
    let mut root = fixture::element("document", "unused", children);
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn text(value: &str) -> Value {
    json!({"kind":"text","text":value,"formats":[]})
}
fn object(block: &str, fields: Value, children: Vec<Value>) -> Value {
    let mut node = fixture::element("whiteboard-object", block, children);
    if let Value::Object(fields) = fields {
        for (name, value) in fields {
            node["properties"][format!("breditor/{name}")] = value;
        }
    }
    node
}
fn board(id: &str, title: &str, height: i64, objects: Vec<Value>) -> Value {
    let mut node = fixture::element("whiteboard", id, objects);
    node["properties"]["breditor/title"] = json!(title);
    node["properties"]["breditor/board-height"] = json!(height);
    node
}
fn sticky(id: &str, z: &str, text_value: &str) -> Value {
    object(
        &format!("o-{id}"),
        json!({"object-id":id,"object-kind":"sticky","z":z,"geometry":[0,0,160,120,0]}),
        if text_value.is_empty() { vec![] } else { vec![text(text_value)] },
    )
}
/// One object of every kind and shape, an attached and a free arrow, and a labelled stroke.
fn sample() -> Vec<Value> {
    vec![
        object(
            "o-a",
            json!({"object-id":"idea","object-kind":"sticky","z":"h","color":"pink","geometry":[0,0,160,120,0]}),
            vec![text("Idea\nfirst")],
        ),
        object(
            "o-b",
            json!({"object-id":"plan","object-kind":"shape","z":"i","shape":"diamond","geometry":[320,40,120,80,15]}),
            vec![text("Plan")],
        ),
        object(
            "o-c",
            json!({"object-id":"note","object-kind":"text","z":"j","geometry":[-40,200,200,40,0]}),
            vec![text("A note")],
        ),
        object(
            "o-d",
            json!({"object-id":"link","object-kind":"arrow","z":"k","arrow-start":{"x":160,"y":60,"object":"idea","anchor":"right"},"arrow-end":{"x":320,"y":80,"object":"plan","anchor":"left"},"arrow-head":"both","line":"dashed"}),
            vec![text("then")],
        ),
        object(
            "o-e",
            json!({"object-id":"free","object-kind":"arrow","z":"l","arrow-start":{"x":0,"y":300},"arrow-end":{"x":100,"y":300}}),
            vec![],
        ),
        object(
            "o-f",
            json!({"object-id":"pen","object-kind":"stroke","z":"m","geometry":[10,400],"path":[0,0,20,5,40,-3],"stroke-width":5,"label":"Signature"}),
            vec![],
        ),
        object(
            "o-g",
            json!({"object-id":"oval","object-kind":"shape","z":"n","shape":"ellipse","color":"teal","geometry":[500,300,81,41,0]}),
            vec![],
        ),
    ]
}

#[test]
fn v6_admits_boards_in_root_and_container_flow_and_v5_refuses_them() -> Result {
    let v6 = context(6)?;
    assert!(v6.schema().supports_rich_whiteboards());
    admit(&v6, &root(vec![board("wb", "Plan", 480, sample()), fixture::paragraph("p", "")]))?;
    admit(&v6, &root(vec![board("wb", "Empty", 120, vec![])]))?;
    let quoted = fixture::element("blockquote", "q", vec![board("wb", "Plan", 480, sample())]);
    admit(&v6, &root(vec![quoted]))?;
    // Never in a list item or a table cell, and never inside another board.
    let item = fixture::element(
        "list-item",
        "li",
        vec![fixture::paragraph("lp", "x"), board("wb", "Plan", 480, vec![])],
    );
    let list = fixture::element("bullet-list", "ul", vec![item]);
    assert!(admit(&v6, &root(vec![list])).is_err());
    let nested = board("outer", "Outer", 480, vec![board("inner", "Inner", 480, vec![])]);
    assert!(admit(&v6, &root(vec![nested])).is_err());
    let v5 = context(5)?;
    assert!(!v5.schema().supports_rich_whiteboards());
    assert!(admit(&v5, &root(vec![board("wb", "Plan", 480, vec![])])).is_err());
    Ok(())
}

#[test]
fn copied_boards_get_new_block_and_object_identities_and_keep_their_attachments() -> Result {
    struct Ids(u64);
    impl RichClipboardIdAllocator for Ids {
        fn next(
            &mut self,
            _kind: RichClipboardIdentityKind,
        ) -> std::result::Result<String, RichClipboardError> {
            self.0 += 1;
            Ok(format!("pasted-board-node-{}", self.0))
        }
        fn merge_stamp(&mut self) -> std::result::Result<CausalStamp, RichClipboardError> {
            Err(RichClipboardError::Allocation)
        }
    }
    let context = context(6)?;
    let original = root(vec![board("wb", "Plan", 480, sample())]);
    let document = admit(&context, &original)?;
    let selection =
        RichSelection::try_new(&document, RichSelectionKind::Node(BlockId::try_new("wb")?))?;
    let fragment = RichClipboardFragment::copy_selection(&context, &document, &selection)?
        .ok_or("expected board clipboard fragment")?;
    let mut ids = Ids(0);
    let first = fragment.flow_drafts(&context, &mut ids)?;
    let second = fragment.flow_drafts(&context, &mut ids)?;
    let position = RichFlowPosition::new(RichFlowParent::Document, None);
    let insertion = InsertBlocks::capture(&document, &position, [first, second].concat())?;
    let pasted = insertion.apply(&context, &document)?.ok_or("expected inserted boards")?;
    let codec = DocumentJsonCodecV2::new(context.schema().clone());
    let encoded: Value = serde_json::from_str(&codec.encode(pasted.document().document())?)?;
    let all = encoded["root"]["children"].as_array().ok_or("board children")?;
    assert_eq!(all.len(), 3);
    let mut blocks = std::collections::BTreeSet::new();
    let mut objects = std::collections::BTreeSet::new();
    for board in all {
        let property =
            |node: &Value, key: &str| node["properties"][format!("breditor/{key}")].clone();
        assert!(blocks.insert(property(board, "block-id").to_string()));
        let children = board["children"].as_array().ok_or("objects")?;
        for object in children {
            assert!(blocks.insert(property(object, "block-id").to_string()));
            assert!(objects.insert(property(object, "object-id").to_string()));
        }
        let arrow = &children[3];
        assert_eq!(property(arrow, "arrow-start")["object"], property(&children[0], "object-id"));
        assert_eq!(property(arrow, "arrow-end")["object"], property(&children[1], "object-id"));
        assert_eq!(children[0]["children"], original["children"][0]["children"][0]["children"]);
    }
    Ok(())
}

#[test]
fn every_bound_and_refusal_of_the_value_law_is_enforced() -> Result {
    let c = context(6)?;
    let refused = |objects: Vec<Value>| -> Result<bool> {
        Ok(admit(&c, &root(vec![board("wb", "Plan", 480, objects)])).is_err())
    };
    let with = |fields: Value, children: Vec<Value>| object("o-x", fields, children);
    // Board fields.
    for (title, height) in [("", 480), ("a\nb", 480), ("Plan", 119), ("Plan", 4097)] {
        assert!(
            admit(&c, &root(vec![board("wb", title, height, vec![])])).is_err(),
            "{title} {height}"
        );
    }
    assert!(admit(&c, &root(vec![board("wb", &"t".repeat(257), 480, vec![])])).is_err());
    admit(&c, &root(vec![board("wb", &"t".repeat(256), 4096, vec![])]))?;
    let mut extra = board("wb", "Plan", 480, vec![]);
    extra["properties"]["breditor/color"] = json!("red");
    assert!(admit(&c, &root(vec![extra])).is_err());
    // Object identity, kind, stacking key and color.
    for fields in [
        json!({"object-id":"Bad","object-kind":"sticky","z":"h","geometry":[0,0,8,8,0]}),
        json!({"object-id":"a","object-kind":"cloud","z":"h","geometry":[0,0,8,8,0]}),
        json!({"object-id":"a","object-kind":"sticky","z":"H","geometry":[0,0,8,8,0]}),
        json!({"object-id":"a","object-kind":"sticky","z":"h".repeat(33),"geometry":[0,0,8,8,0]}),
        json!({"object-id":"a","object-kind":"sticky","z":"h","color":"#ff0000","geometry":[0,0,8,8,0]}),
        json!({"object-id":"a","object-kind":"sticky","z":"h","shape":"ellipse","geometry":[0,0,8,8,0]}),
    ] {
        assert!(refused(vec![with(fields.clone(), vec![])])?, "{fields}");
    }
    // Box geometry bounds.
    for geometry in [
        json!([0, 0, 7, 8, 0]),
        json!([0, 0, 8, 20_001, 0]),
        json!([0, 0, 8, 8, 360]),
        json!([1_000_001, 0, 8, 8, 0]),
        json!([0, 0, 8, 8]),
    ] {
        let fields = json!({"object-id":"a","object-kind":"sticky","z":"h","geometry":geometry});
        assert!(refused(vec![with(fields, vec![])])?, "{geometry}");
    }
    assert!(!refused(vec![with(
        json!({"object-id":"a","object-kind":"sticky","z":"h","geometry":[-1_000_000,1_000_000,20_000,8,359]}),
        vec![]
    )])?);
    // Shapes need a known shape token; text is plain and bounded.
    assert!(refused(vec![with(
        json!({"object-id":"a","object-kind":"shape","z":"h","geometry":[0,0,8,8,0]}),
        vec![]
    )])?);
    let box_fields = json!({"object-id":"a","object-kind":"sticky","z":"h","geometry":[0,0,8,8,0]});
    assert!(refused(vec![with(box_fields.clone(), vec![text(&"x".repeat(4097))])])?);
    assert!(!refused(vec![with(box_fields.clone(), vec![text(&"x".repeat(4096))])])?);
    let bold = json!({"kind":"text","text":"x","formats":[{"type":"breditor-inline/strong","properties":{}}]});
    assert!(refused(vec![with(box_fields, vec![bold])])?);
    Ok(())
}

#[test]
fn arrow_and_stroke_bounds_and_identities_are_enforced() -> Result {
    let c = context(6)?;
    let refused = |objects: Vec<Value>| -> Result<bool> {
        Ok(admit(&c, &root(vec![board("wb", "Plan", 480, objects)])).is_err())
    };
    let with = |fields: Value, children: Vec<Value>| object("o-x", fields, children);
    // Arrows: endpoints, attachment targets, tokens and label bound.
    let arrow = |start: Value, end: Value| {
        with(
            json!({"object-id":"r","object-kind":"arrow","z":"k","arrow-start":start,"arrow-end":end}),
            vec![],
        )
    };
    assert!(refused(vec![sticky("a", "h", ""), arrow(json!({"x":0}), json!({"x":1,"y":1}))])?);
    assert!(refused(vec![arrow(
        json!({"x":0,"y":0,"object":"gone","anchor":"top"}),
        json!({"x":1,"y":1})
    )])?);
    assert!(refused(vec![
        sticky("a", "h", ""),
        arrow(json!({"x":0,"y":0,"object":"a","anchor":"middle"}), json!({"x":1,"y":1}))
    ])?);
    assert!(refused(vec![arrow(
        json!({"x":0,"y":0,"object":"r","anchor":"top"}),
        json!({"x":1,"y":1})
    )])?);
    assert!(!refused(vec![
        sticky("a", "h", ""),
        arrow(json!({"x":0,"y":0,"object":"a","anchor":"top"}), json!({"x":1,"y":1}))
    ])?);
    assert!(refused(vec![with(
        json!({"object-id":"r","object-kind":"arrow","z":"k","arrow-start":{"x":0,"y":0},"arrow-end":{"x":1,"y":1},"arrow-head":"start"}),
        vec![]
    )])?);
    assert!(refused(vec![with(
        json!({"object-id":"r","object-kind":"arrow","z":"k","arrow-start":{"x":0,"y":0},"arrow-end":{"x":1,"y":1}}),
        vec![text(&"x".repeat(257))]
    )])?);
    // Strokes: origin, path shape and bounds, width, label, no text.
    let stroke = |extra: Value| {
        let mut fields = json!({"object-id":"s","object-kind":"stroke","z":"m","geometry":[0,0],"path":[0,0,1,1]});
        if let (Value::Object(base), Value::Object(extra)) = (&mut fields, extra) {
            base.extend(extra);
        }
        with(fields, vec![])
    };
    assert!(!refused(vec![stroke(json!({}))])?);
    for extra in [
        json!({"path":[0,0]}),
        json!({"path":[0,0,1]}),
        json!({"path":[0,0,20_001,0]}),
        json!({"stroke-width":0}),
        json!({"stroke-width":33}),
        json!({"label":""}),
        json!({"geometry":[0,0,8,8,0]}),
    ] {
        assert!(refused(vec![stroke(extra.clone())])?, "{extra}");
    }
    assert!(refused(vec![with(
        json!({"object-id":"s","object-kind":"stroke","z":"m","geometry":[0,0],"path":[0,0,1,1]}),
        vec![text("x")]
    )])?);
    // Duplicate object ids, and an object without a block identity.
    assert!(refused(vec![sticky("a", "h", ""), sticky("a", "i", "")])?);
    let mut anonymous = sticky("a", "h", "");
    anonymous["properties"].as_object_mut().ok_or("object")?.remove("breditor/block-id");
    assert!(refused(vec![anonymous])?);
    Ok(())
}

#[test]
fn board_object_and_point_limits_are_checked_at_admission() -> Result {
    let c = context(6)?;
    // Default document limits (10 000 property values) refuse a full board before the board law
    // does: hosts that allow large boards raise them.
    assert!(
        admit(
            &c,
            &root(vec![board(
                "wb",
                "Full",
                480,
                (0..2000).map(|i| sticky(&format!("s{i}"), "h", "")).collect()
            )])
        )
        .is_err()
    );
    let many = |count: usize| -> Vec<Value> {
        (0..count).map(|i| sticky(&format!("s{i}"), "h", "")).collect()
    };
    admit_large(&c, &root(vec![board("wb", "Full", 480, many(2000))]))?;
    assert!(admit_large(&c, &root(vec![board("wb", "Over", 480, many(2001))])).is_err());
    // 100 000 points in all: 25 strokes of 4096 points pass the per-stroke bound but not the board's.
    let path: Vec<i64> = (0..8192).map(|i| i % 7).collect();
    let strokes = |count: usize| -> Vec<Value> {
        (0..count)
            .map(|i| {
                object(
                    &format!("o-{i}"),
                    json!({"object-id":format!("p{i}"),"object-kind":"stroke","z":"m","geometry":[0,0],"path":path}),
                    vec![],
                )
            })
            .collect()
    };
    admit_large(&c, &root(vec![board("wb", "Ink", 480, strokes(24))]))?;
    assert!(admit_large(&c, &root(vec![board("wb", "Ink", 480, strokes(25))])).is_err());
    // At most 64 boards in a document.
    let boards = |count: usize| -> Vec<Value> {
        (0..count).map(|i| board(&format!("wb{i}"), "Board", 120, vec![])).collect()
    };
    admit_large(&c, &root(boards(64)))?;
    assert!(admit_large(&c, &root(boards(65))).is_err());
    Ok(())
}

#[test]
fn html_export_writes_the_svg_figure_and_markdown_keeps_it_as_html() -> Result {
    let c = context(6)?;
    let raw = input(&c, &root(vec![board("wb", "Plan & <review>", 480, sample())]));
    let html = export_rich_html(&raw, RichExportOptions::default())?;
    let value = &html.value;
    assert!(value.starts_with(
        r#"<figure data-breditor-whiteboard="" data-board-height="480"><svg xmlns="http://www.w3.org/2000/svg" version="1.1" viewBox=""#
    ));
    assert!(value.ends_with("</svg><figcaption>Plan &amp; &lt;review&gt;</figcaption></figure>"));
    for expected in [
        r#"<title id="wb-wb-title">Plan &amp; &lt;review&gt;</title>"#,
        r##"<g data-breditor-object="idea" data-object-kind="sticky" data-z="h" data-color="pink" data-geometry="[0,0,160,120,0]"><rect x="0" y="0" width="160" height="120" rx="4" fill="#ffd1ec" stroke="#a3226f" stroke-width="2">"##,
        r#"data-arrow-start="{&quot;anchor&quot;:&quot;right&quot;,&quot;object&quot;:&quot;idea&quot;,&quot;x&quot;:160,&quot;y&quot;:60}""#,
        r#"stroke-dasharray="8 6""#,
        r##"<polyline points="10,400 30,405 50,397" fill="none" stroke="#1f1f1f" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">"##,
        r##"<ellipse cx="540.5" cy="320.5" rx="40.5" ry="20.5" fill="#c4f0ec" stroke="#0f766e" stroke-width="2">"##,
        r#"<tspan x="12" y="26">Idea</tspan><tspan x="12" y="46">first</tspan>"#,
        "Arrow from Idea first to Plan: then",
        "Drawing: Signature",
        "Shape (diamond), blue: Plan",
    ] {
        assert!(value.contains(expected), "missing {expected} in {value}");
    }
    // The text box's line fits, so nothing is clipped.
    assert!(html.losses.iter().all(|loss| loss.code != "whiteboard-text-wrap"));
    let markdown = export_rich_markdown(&raw, RichExportOptions::default())?;
    assert!(
        markdown.value.contains(r#"<figure data-breditor-whiteboard="" data-board-height="480">"#)
    );
    assert!(markdown.losses.iter().any(|loss| loss.code == "markdown-feature"));
    // Clipped text reports `whiteboard-text-wrap` once per export.
    let long = input(
        &c,
        &root(vec![board("wb", "Long", 480, vec![sticky("a", "h", &"word ".repeat(40))])]),
    );
    let clipped = export_rich_html(&long, RichExportOptions::default())?;
    assert!(clipped.losses.iter().any(|loss| loss.code == "whiteboard-text-wrap"));
    Ok(())
}

#[test]
fn whole_document_coverage_treats_the_board_as_one_atom() -> Result {
    let c = context(6)?;
    let document = admit(
        &c,
        &root(vec![fixture::paragraph("p", "Lead"), board("wb", "Plan", 480, sample())]),
    )?;
    let coverage = RichSelectionCoverage::document(&document)?;
    let kinds: Vec<&str> = coverage.nodes().iter().map(|node| node.kind().as_str()).collect();
    assert_eq!(kinds, ["breditor/paragraph", "breditor/whiteboard"]);
    assert_eq!(coverage.selected_utf16(), 4);
    Ok(())
}
