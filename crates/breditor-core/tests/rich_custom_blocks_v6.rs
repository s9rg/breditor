//! Rich V6 custom block kinds (`docs/RICH_LANGUAGE_V6.md` slice 15): one generic atomic block
//! whose opaque law is all a document needs, a registry outside the grammar that checks
//! authoring (schema, revision and option overrides), one history group per command, and the
//! byte-exact HTML form.
#![cfg(feature = "experimental-rich-content")]
#[path = "support/coverage_fixture.rs"]
#[allow(dead_code)]
mod fixture;
use breditor_core::{
    codec::{DocumentJsonCodecV2, RichSessionJsonCodec},
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, RichCustomBlockError, RichCustomBlockRegistry, RichCustomBlockValue, RichDocument,
        RichExportOptions, RichFlowParent, RichFlowPosition, RichLocalSession,
        RichLocalSessionError, RichSelectionKind, RichTextPoint, actions::RichActionError,
        export_rich_html, export_rich_markdown, rich_custom_attributes_admitted,
        standard_inline_extension_v1,
    },
    schema::{CompiledSchema, DocumentLimits, SchemaId, SchemaVersion},
    session::HistoryCapacity,
    state::EditorContext,
};
use serde_json::{Map, Value, json};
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
fn encode(c: &EditorContext, d: &RichDocument) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(
        &DocumentJsonCodecV2::new(c.schema().clone()).encode(d.document())?,
    )?["root"]
        .clone())
}
fn custom(id: &str, kind: &str, revision: i64, attributes: &str, fallback: Option<&str>) -> Value {
    let mut node = fixture::element("custom-block", id, vec![]);
    node["properties"]["breditor/custom-kind"] = json!(kind);
    node["properties"]["breditor/custom-revision"] = json!(revision);
    node["properties"]["breditor/custom-attributes"] = json!(attributes);
    if let Some(fallback) = fallback {
        node["properties"]["breditor/custom-fallback"] = json!(fallback);
    }
    node
}
fn root(children: Vec<Value>) -> Value {
    let mut root = fixture::element("document", "unused", children);
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn caret(block: &str) -> Result<RichSelectionKind> {
    let point =
        RichTextPoint::new(BlockId::try_new(block)?, TextOffset::try_new(0)?, Affinity::After);
    Ok(RichSelectionKind::TextRange { anchor: point.clone(), focus: point })
}
fn object(value: Value) -> Map<String, Value> {
    match value {
        Value::Object(map) => map,
        _ => Map::new(),
    }
}
fn registry(overrides: Value) -> Result<RichCustomBlockRegistry> {
    let mut record = json!({"format":"breditor/custom-block-registry","formatVersion":1,"kinds":[{
        "kind":"acme/callout","revision":2,"label":"Callout",
        "attributes":{
            "tone":{"type":"enum","values":["info","warning","danger"],"required":true,"allowedBy":"tones"},
            "title":{"type":"string","maxBytes":40},
            "body":{"type":"string","maxBytes":200,"multiline":true},
            "level":{"type":"integer","minimum":1,"maximum":3},
            "open":{"type":"boolean"}},
        "options":{"tones":{"type":"enum-set","values":["info","warning","danger"],"default":["info","warning","danger"]},
                   "compact":{"type":"boolean","default":false}}}]});
    record["overrides"] = overrides;
    Ok(RichCustomBlockRegistry::try_from_json(&record.to_string())?)
}
#[allow(clippy::needless_pass_by_value)] // Used as `Option::and_then(action)`.
fn action(error: RichLocalSessionError) -> Option<RichCustomBlockError> {
    match error {
        RichLocalSessionError::Action(RichActionError::CustomBlock(error)) => Some(error),
        _ => None,
    }
}

#[test]
fn v6_admits_unregistered_kinds_under_the_opaque_law_and_v5_refuses_them() -> Result {
    let v6 = context(6)?;
    assert!(v6.schema().supports_rich_custom_blocks());
    let attributes = r#"{"a":[1,true,null,"x\ny"],"b":{"c":{"d":-5}},"z":"tab\there"}"#;
    assert!(rich_custom_attributes_admitted(attributes));
    let unknown = custom("u", "other-vendor/chart", 7, attributes, Some("A chart\nof sales"));
    let document = admit(&v6, &root(vec![unknown.clone(), fixture::paragraph("p", "")]))?;
    // Byte-exact preservation without any registry.
    assert_eq!(encode(&v6, &document)?["children"][0], unknown);
    let quoted = fixture::element("blockquote", "q", vec![custom("i", "a/b", 1, "{}", None)]);
    admit(&v6, &root(vec![quoted]))?;
    let v5 = context(5)?;
    assert!(!v5.schema().supports_rich_custom_blocks());
    assert!(admit(&v5, &root(vec![custom("u", "a/b", 1, "{}", None)])).is_err());
    Ok(())
}

#[test]
fn noncanonical_or_out_of_bounds_values_are_refused() -> Result {
    let v6 = context(6)?;
    // Four nested objects are the limit; a fifth level is refused.
    assert!(rich_custom_attributes_admitted(r#"{"a":{"b":{"c":{"d":1}}}}"#));
    let deep = r#"{"a":{"b":{"c":{"d":{"e":1}}}}}"#;
    for (kind, revision, attributes, fallback) in [
        ("breditor/callout", 1, "{}", None),  // reserved namespace
        ("Acme/callout", 1, "{}", None),      // uppercase
        ("acme", 1, "{}", None),              // not qualified
        ("acme/callout", 0, "{}", None),      // revision 0
        ("acme/callout", 65_536, "{}", None), // revision too large
        ("acme/callout", 1, r#"{"b":1,"a":2}"#, None), // keys out of order
        ("acme/callout", 1, r#"{ "a":1}"#, None), // whitespace
        ("acme/callout", 1, r#"{"a":1.5}"#, None), // float
        ("acme/callout", 1, r#"{"a":9007199254740992}"#, None), // unsafe integer
        ("acme/callout", 1, r#"{"a":1,"a":2}"#, None), // duplicate key
        ("acme/callout", 1, r#"{"1a":1}"#, None), // key grammar
        ("acme/callout", 1, "[]", None),      // not an object
        ("acme/callout", 1, deep, None),      // nested too deep
        ("acme/callout", 1, r#"{"a":"\u0007"}"#, None), // control character
        ("acme/callout", 1, "{}", Some("tab\tin fallback")),
    ] {
        let node = custom("c", kind, revision, attributes, fallback);
        assert!(admit(&v6, &root(vec![node])).is_err(), "{kind} {revision} {attributes}");
    }
    let mut extra = custom("c", "acme/callout", 1, "{}", None);
    extra["properties"]["breditor/title"] = json!("x");
    assert!(admit(&v6, &root(vec![extra])).is_err());
    let long = format!(r#"{{"a":"{}"}}"#, "x".repeat(16 * 1024));
    assert!(admit(&v6, &root(vec![custom("c", "a/b", 1, &long, None)])).is_err());
    assert!(admit(&v6, &root(vec![custom("c", "a/b", 1, "{}", Some(&"x".repeat(1025)))])).is_err());
    Ok(())
}

#[test]
fn the_registry_resolves_overrides_and_refuses_invalid_declarations() -> Result {
    let narrowed = registry(json!({"acme/callout":{"tones":["danger","info"],"compact":true}}))?;
    assert_eq!(
        narrowed.manifest_json()[0]["options"],
        json!({"compact":true,"tones":["info","danger"]})
    );
    assert_eq!(narrowed.manifest_json()[0]["attributes"]["tone"]["allowedBy"], "tones");
    for overrides in [
        json!({"acme/other":{}}),                          // unknown kind
        json!({"acme/callout":{"missing":true}}),          // unknown option
        json!({"acme/callout":{"tones":["purple"]}}),      // outside the enum-set
        json!({"acme/callout":{"tones":["info","info"]}}), // duplicate
        json!({"acme/callout":{"compact":"yes"}}),         // wrong type
    ] {
        assert!(registry(overrides.clone()).is_err(), "{overrides}");
    }
    let base = |kind: Value| {
        RichCustomBlockRegistry::try_from_json(
            &json!({"format":"breditor/custom-block-registry","formatVersion":1,"kinds":[kind]})
                .to_string(),
        )
    };
    for kind in [
        json!({"kind":"breditor/x","revision":1,"label":"X"}),
        json!({"kind":"a/b","revision":0,"label":"X"}),
        json!({"kind":"a/b","revision":1,"label":""}),
        json!({"kind":"a/b","revision":1,"label":"X","attributes":{"t":{"type":"enum","values":["a"],"allowedBy":"nope"}}}),
        json!({"kind":"a/b","revision":1,"label":"X","attributes":{"t":{"type":"string","maxBytes":0}}}),
        json!({"kind":"a/b","revision":1,"label":"X","attributes":{"t":{"type":"integer","minimum":5,"maximum":1}}}),
        json!({"kind":"a/b","revision":1,"label":"X","attributes":{"t":{"type":"float"}}}),
        json!({"kind":"a/b","revision":1,"label":"X","options":{"o":{"type":"enum","values":["a"],"default":"b"}}}),
        json!({"kind":"a/b","revision":1,"label":"X","unknown":true}),
    ] {
        assert!(base(kind.clone()).is_err(), "{kind}");
    }
    Ok(())
}

#[test]
#[allow(clippy::too_many_lines)] // One scenario: refusals, then each command and its Undo.
fn authoring_needs_the_registry_and_each_command_is_one_history_group() -> Result {
    let c = context(6)?;
    let quoted = fixture::element("blockquote", "q", vec![fixture::paragraph("qp", "Quote")]);
    let stored_other = custom("old", "acme/callout", 1, r#"{"tone":"info"}"#, Some("Old"));
    let unknown = custom("unknown", "vendor/chart", 1, "{}", None);
    let mut a = RichLocalSession::try_new(
        c.clone(),
        admit(&c, &root(vec![fixture::paragraph("p", "Text"), quoted, stored_other, unknown]))?,
        Some(caret("p")?),
        HistoryCapacity::default(),
    )?;
    let full = registry(json!({}))?;
    let inside = RichFlowPosition::new(
        RichFlowParent::Blockquote(BlockId::try_new("q")?),
        Some(BlockId::try_new("qp")?),
    );
    let callout = BlockId::try_new("c")?;
    let attributes = object(json!({"tone":"warning","title":"Heads up","level":2,"open":true}));
    // Without a registry, or for an unregistered kind, insertion is refused.
    let refused = a
        .insert_custom_block(&a.snapshot(), &inside, &callout, "acme/callout", &attributes, None)
        .err()
        .and_then(action);
    assert_eq!(refused, Some(RichCustomBlockError::Unregistered));
    a.set_custom_block_registry(Some(full.clone()));
    let refused = a
        .insert_custom_block(&a.snapshot(), &inside, &callout, "vendor/chart", &Map::new(), None)
        .err()
        .and_then(action);
    assert_eq!(refused, Some(RichCustomBlockError::Unregistered));
    // Attributes outside the schema are refused.
    for bad in [
        json!({"title":"No tone"}),
        json!({"tone":"purple"}),
        json!({"tone":"info","level":4}),
        json!({"tone":"info","title":"x".repeat(41)}),
        json!({"tone":"info","title":"two\nlines"}),
        json!({"tone":"info","extra":1}),
        json!({"tone":"info","open":"yes"}),
    ] {
        let refused = a
            .insert_custom_block(
                &a.snapshot(),
                &inside,
                &callout,
                "acme/callout",
                &object(bad.clone()),
                None,
            )
            .err()
            .and_then(action);
        assert_eq!(refused, Some(RichCustomBlockError::Attributes), "{bad}");
    }
    assert_eq!(a.undo_depth(), 0);
    a.insert_custom_block(
        &a.snapshot(),
        &inside,
        &callout,
        "acme/callout",
        &attributes,
        Some("Heads up"),
    )?;
    assert_eq!(a.undo_depth(), 1);
    let stored = encode(&c, a.state().document())?;
    let node = &stored["children"][1]["children"][0];
    assert_eq!(node["properties"]["breditor/custom-revision"], 2);
    assert_eq!(
        node["properties"]["breditor/custom-attributes"],
        r#"{"level":2,"open":true,"title":"Heads up","tone":"warning"}"#
    );
    // An option override narrows what new commands may write…
    let narrowed = registry(json!({"acme/callout":{"tones":["info"]}}))?;
    a.set_custom_block_registry(Some(narrowed));
    let refused = a
        .set_custom_block(&a.snapshot(), &callout, &object(json!({"tone":"danger"})), None)
        .err()
        .and_then(action);
    assert_eq!(refused, Some(RichCustomBlockError::Attributes));
    // …but the stored "warning" stays valid, and a body-only change keeps the narrowed set.
    a.set_custom_block(
        &a.snapshot(),
        &callout,
        &object(json!({"tone":"info","body":"line one\nline two"})),
        None,
    )?;
    assert_eq!(a.undo_depth(), 2);
    let codec = RichSessionJsonCodec::new(c.clone());
    let mut b = codec.decode(&codec.encode(&a)?)?;
    b.undo(&b.snapshot())?;
    assert_eq!(encode(&c, b.state().document())?, stored);
    // A block stored at another revision, or of an unknown kind, is preserved but not editable.
    a.set_custom_block_registry(Some(full.clone()));
    let old = BlockId::try_new("old")?;
    let refused = a
        .set_custom_block(&a.snapshot(), &old, &object(json!({"tone":"info"})), None)
        .err()
        .and_then(action);
    assert_eq!(refused, Some(RichCustomBlockError::Revision));
    let unknown = BlockId::try_new("unknown")?;
    let refused =
        a.set_custom_block(&a.snapshot(), &unknown, &Map::new(), None).err().and_then(action);
    assert_eq!(refused, Some(RichCustomBlockError::Unregistered));
    let refused = a
        .set_custom_block(&a.snapshot(), &BlockId::try_new("p")?, &attributes, None)
        .err()
        .and_then(action);
    assert_eq!(refused, Some(RichCustomBlockError::Target));
    // Any custom block can be deleted, registered or not; Undo restores it exactly.
    a.delete_custom_block(&a.snapshot(), &unknown, &BlockId::try_new("floor")?)?;
    assert_eq!(a.undo_depth(), 3);
    assert!(!a.state().document().is_custom_block(&unknown));
    a.undo(&a.snapshot())?;
    assert!(a.state().document().is_custom_block(&unknown));
    // V5 refuses the commands.
    let v5 = context(5)?;
    let mut old_owner = RichLocalSession::try_new(
        v5.clone(),
        admit(&v5, &root(vec![fixture::paragraph("p", "Text")]))?,
        Some(caret("p")?),
        HistoryCapacity::default(),
    )?;
    old_owner.set_custom_block_registry(Some(full.clone()));
    let position = RichFlowPosition::new(RichFlowParent::Document, Some(BlockId::try_new("p")?));
    let refused = old_owner
        .insert_custom_block(
            &old_owner.snapshot(),
            &position,
            &callout,
            "acme/callout",
            &attributes,
            None,
        )
        .err()
        .and_then(action);
    assert_eq!(refused, Some(RichCustomBlockError::Profile));
    Ok(())
}

#[test]
fn html_writes_the_exact_opaque_form_and_markdown_keeps_it() -> Result {
    let c = context(6)?;
    let raw = input(
        &c,
        &root(vec![
            custom(
                "c",
                "acme/callout",
                2,
                r#"{"title":"<b>&\"q\"","tone":"info"}"#,
                Some("Line <1>\nLine 2"),
            ),
            custom("d", "vendor/chart", 1, "{}", None),
        ]),
    );
    let html = export_rich_html(&raw, RichExportOptions::default())?;
    assert!(html.losses.is_empty(), "{:?}", html.losses);
    assert!(html.value.contains(r#"<div class="breditor-custom-block" data-custom-kind="acme/callout" data-custom-revision="2" data-custom-attributes="{&quot;title&quot;:&quot;&lt;b&gt;&amp;\&quot;q\&quot;&quot;,&quot;tone&quot;:&quot;info&quot;}" style="white-space:pre-wrap">Line &lt;1&gt;
Line 2</div>"#), "{}", html.value);
    assert!(html.value.contains(r#"<div class="breditor-custom-block" data-custom-kind="vendor/chart" data-custom-revision="1" data-custom-attributes="{}" style="white-space:pre-wrap"></div>"#));
    let markdown = export_rich_markdown(&raw, RichExportOptions::default())?;
    assert!(markdown.value.contains(r#"data-custom-kind="vendor/chart""#), "{}", markdown.value);
    assert!(markdown.losses.iter().any(|loss| loss.code == "markdown-feature"));
    // The wire form round-trips through the value type.
    let value = RichCustomBlockValue::try_from_json(
        &json!({"kind":"acme/callout","revision":2,"attributes":{"tone":"info"},"fallback":"F"}),
    )?;
    assert_eq!(value.attributes(), r#"{"tone":"info"}"#);
    assert_eq!(RichCustomBlockValue::try_from_json(&value.to_json())?, value);
    Ok(())
}

#[test]
fn deleting_the_only_body_block_after_a_title_leaves_a_floor_paragraph() -> Result {
    let c = context(6)?;
    let title = fixture::element(
        "document-title",
        "t",
        vec![json!({"kind":"text","text":"Title","formats":[]})],
    );
    let only = custom("only", "vendor/chart", 1, "{}", None);
    let mut a = RichLocalSession::try_new(
        c.clone(),
        admit(&c, &root(vec![title, only]))?,
        None,
        HistoryCapacity::default(),
    )?;
    a.delete_custom_block(&a.snapshot(), &BlockId::try_new("only")?, &BlockId::try_new("floor")?)?;
    let children = encode(&c, a.state().document())?["children"].clone();
    let types: Vec<_> = children
        .as_array()
        .ok_or("children")?
        .iter()
        .map(|n| n["type"].as_str().unwrap_or_default().to_owned())
        .collect();
    assert_eq!(types, ["breditor/document-title", "breditor/paragraph"]);
    Ok(())
}
