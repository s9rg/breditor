//! Rich V6 embeds (`docs/RICH_LANGUAGE_V6.md` slice 12): one atomic flow block with a closed
//! kind and canonical data, admitted in root and container flow; insert, set and delete are one
//! history group each; V5 refuses it; exporters write links, media, code and the snippet.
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
        BlockId, RichDocument, RichEmbedError, RichEmbedFields, RichEmbedKind, RichExportOptions,
        RichFlowParent, RichFlowPosition, RichLocalOutcome, RichLocalSession, RichSelectionKind,
        RichTextPoint, actions::RichActionError, export_rich_html, export_rich_html_with_images,
        export_rich_markdown, inspect_rich_asset_references, standard_inline_extension_v1,
    },
    schema::{CompiledSchema, DocumentLimits, SchemaId, SchemaVersion},
    session::HistoryCapacity,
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
fn encode(c: &EditorContext, d: &RichDocument) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(
        &DocumentJsonCodecV2::new(c.schema().clone()).encode(d.document())?,
    )?["root"]
        .clone())
}
fn embed(id: &str, fields: Value) -> Value {
    let mut node = fixture::element("embed", id, vec![]);
    if let Value::Object(fields) = fields {
        for (name, value) in fields {
            node["properties"][format!("breditor/{name}")] = value;
        }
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
fn fields(value: Value) -> Result<RichEmbedFields> {
    let Value::Object(map) = value else { return Err("object".into()) };
    Ok(RichEmbedFields::try_from_json(&map)?)
}
fn valid() -> Vec<Value> {
    vec![
        json!({"embed-kind":"video","provider":"youtube","provider-media":"video","provider-id":"dQw4w9WgXcQ","start":30,"privacy":true,"width":640,"height":360,"title":"Talk"}),
        json!({"embed-kind":"video","provider":"vimeo","provider-media":"video","provider-id":"76979871"}),
        json!({"embed-kind":"video","provider":"twitch","provider-media":"video","provider-id":"1234567","start":90}),
        json!({"embed-kind":"video","provider":"twitch","provider-media":"clip","provider-id":"AwkwardHelplessSalamanderSwiftRage"}),
        json!({"embed-kind":"video","provider":"twitch","provider-media":"channel","provider-id":"some_channel"}),
        json!({"embed-kind":"video","asset-id":"clip","asset-generation":"g1","poster-asset-id":"poster","poster-asset-generation":"g1","captions-asset-id":"vtt","captions-asset-generation":"g1","captions-language":"en"}),
        json!({"embed-kind":"audio","asset-id":"song","asset-generation":"g1"}),
        json!({"embed-kind":"iframe","url":"https://example.com/widget","title":"Widget","width":400,"height":300}),
        json!({"embed-kind":"math","source":"\\frac{1}{2}"}),
        json!({"embed-kind":"mermaid","source":"flowchart LR\n  A --> B\n"}),
        json!({"embed-kind":"html","source":"<p dir=\"ltr\">Hi <a href=\"https://example.com/\">there</a> &amp; <strong>bye</strong><br></p>"}),
    ]
}

#[test]
fn v6_admits_every_embed_kind_in_root_and_container_flow_and_v5_refuses_it() -> Result {
    let v6 = context(6)?;
    assert!(v6.schema().supports_rich_embeds());
    for (index, value) in valid().into_iter().enumerate() {
        let id = format!("e{index}");
        admit(&v6, &root(vec![embed(&id, value.clone()), fixture::paragraph("p", "")]))?;
        let quoted = fixture::element("blockquote", "q", vec![embed(&id, value.clone())]);
        admit(&v6, &root(vec![quoted]))?;
        fields(value)?;
    }
    let v5 = context(5)?;
    assert!(!v5.schema().supports_rich_embeds());
    assert!(admit(&v5, &root(vec![embed("e", valid()[1].clone())])).is_err());
    Ok(())
}

#[test]
fn noncanonical_or_unsafe_data_is_refused() -> Result {
    let v6 = context(6)?;
    for bad in [
        json!({"embed-kind":"video"}),
        json!({"embed-kind":"widget"}),
        json!({"embed-kind":"video","provider":"youtube","provider-media":"video","provider-id":"short"}),
        json!({"embed-kind":"video","provider":"vimeo","provider-media":"video","provider-id":"1","privacy":true}),
        json!({"embed-kind":"video","provider":"twitch","provider-media":"clip","provider-id":"x","start":5}),
        json!({"embed-kind":"video","provider":"youtube","provider-media":"video","provider-id":"dQw4w9WgXcQ","width":640}),
        json!({"embed-kind":"video","asset-id":"clip","asset-generation":"g1","captions-asset-id":"vtt","captions-asset-generation":"g1"}),
        json!({"embed-kind":"audio","asset-id":"song","asset-generation":"g1","width":10,"height":10}),
        json!({"embed-kind":"iframe","url":"http://example.com/","title":"Widget"}),
        json!({"embed-kind":"iframe","url":"https://example.com/"}),
        json!({"embed-kind":"iframe","url":"javascript:alert(1)","title":"x"}),
        json!({"embed-kind":"math","source":" "}),
        json!({"embed-kind":"math","source":"x".repeat(8193)}),
        json!({"embed-kind":"mermaid","source":"a\r\nb"}),
        json!({"embed-kind":"html","source":"<script>alert(1)</script>"}),
        json!({"embed-kind":"html","source":"<p onclick=\"x\">a</p>"}),
        json!({"embed-kind":"html","source":"<p style=\"position:fixed\">a</p>"}),
        json!({"embed-kind":"html","source":"<p style=\"color: red\">a</p>"}),
        json!({"embed-kind":"html","source":"<button type=\"submit\">a</button>"}),
        json!({"embed-kind":"html","source":"<a href=\"javascript:alert(1)\">a</a>"}),
        json!({"embed-kind":"html","source":"<P>a</P>"}),
        json!({"embed-kind":"html","source":"<p>a"}),
        json!({"embed-kind":"html","source":"<p>a & b</p>"}),
        json!({"embed-kind":"html","source":"<!-- x --><p>a</p>"}),
        json!({"embed-kind":"html","source":"<td rowspan=\"2\" colspan=\"1\">a</td>"}),
        json!({"embed-kind":"html","source":"<p title=\"a\" dir=\"ltr\">a</p>"}),
        json!({"embed-kind":"math","source":"x","title":""}),
        json!({"embed-kind":"math","source":"x","url":"https://example.com/"}),
    ] {
        assert!(
            admit(&v6, &root(vec![embed("e", bad.clone()), fixture::paragraph("p", "")])).is_err(),
            "{bad}"
        );
        assert_eq!(
            fields(bad.clone()).err().map(|e| e.to_string()),
            Some(RichEmbedError::Value.to_string()),
            "{bad}"
        );
    }
    let mut with_child = embed("e", valid()[8].clone());
    with_child["children"] = json!([{"kind":"text","text":"x","formats":[]}]);
    assert!(admit(&v6, &root(vec![with_child, fixture::paragraph("p", "")])).is_err());
    Ok(())
}

#[test]
fn insert_set_and_delete_are_one_history_group_each_and_restore_exactly() -> Result {
    let c = context(6)?;
    let quoted = fixture::element("blockquote", "q", vec![fixture::paragraph("qp", "Quote")]);
    let mut a = RichLocalSession::try_new(
        c.clone(),
        admit(&c, &root(vec![fixture::paragraph("p", "Text"), quoted]))?,
        Some(caret("p")?),
        HistoryCapacity::default(),
    )?;
    let video = fields(valid()[0].clone())?;
    assert_eq!(video.kind(), RichEmbedKind::Video);
    let inside = RichFlowPosition::new(
        RichFlowParent::Blockquote(BlockId::try_new("q")?),
        Some(BlockId::try_new("qp")?),
    );
    assert_eq!(
        a.insert_embed(&a.snapshot(), &inside, &BlockId::try_new("v")?, &video)?,
        RichLocalOutcome::ContentCommitted
    );
    assert_eq!(a.undo_depth(), 1);
    let stored = encode(&c, a.state().document())?;
    assert_eq!(
        stored["children"][1]["children"][0]["properties"]["breditor/provider-id"],
        "dQw4w9WgXcQ"
    );
    assert_eq!(a.state().document().embed_fields(&BlockId::try_new("v")?)?, video);
    // Changing options is one more group; Undo restores the earlier options exactly.
    let mut changed = valid()[0].clone();
    changed["start"] = json!(75);
    changed.as_object_mut().ok_or("o")?.remove("privacy");
    a.set_embed(&a.snapshot(), &BlockId::try_new("v")?, &fields(changed)?)?;
    assert_eq!(a.undo_depth(), 2);
    assert_eq!(
        encode(&c, a.state().document())?["children"][1]["children"][0]["properties"]["breditor/start"],
        75
    );
    let codec = RichSessionJsonCodec::new(c.clone());
    let mut b = codec.decode(&codec.encode(&a)?)?;
    b.undo(&b.snapshot())?;
    assert_eq!(encode(&c, b.state().document())?, stored);
    // Delete (the sole other child keeps the quote nonempty) is one more group.
    a.delete_embed(&a.snapshot(), &BlockId::try_new("v")?, &BlockId::try_new("floor")?)?;
    assert_eq!(a.undo_depth(), 3);
    assert!(!a.state().document().is_embed(&BlockId::try_new("v")?));
    a.undo(&a.snapshot())?;
    assert!(a.state().document().is_embed(&BlockId::try_new("v")?));
    // A non-embed target is refused atomically.
    let error =
        a.set_embed(&a.snapshot(), &BlockId::try_new("p")?, &video).err().ok_or("refused")?;
    assert!(
        matches!(
            error,
            breditor_core::rich_content::RichLocalSessionError::Action(RichActionError::Embed(
                RichEmbedError::Target
            ))
        ),
        "{error:?}"
    );
    Ok(())
}

#[test]
fn exports_write_links_media_code_and_the_snippet_and_report_media_assets() -> Result {
    let c = context(6)?;
    let children: Vec<Value> =
        valid().into_iter().enumerate().map(|(i, v)| embed(&format!("e{i}"), v)).collect();
    let raw = input(&c, &root(children));
    let html = export_rich_html(&raw, RichExportOptions::default())?;
    let value = &html.value;
    for expected in [
        r#"<figure data-breditor-embed="video" title="Talk" data-provider="youtube" data-provider-media="video" data-provider-id="dQw4w9WgXcQ" data-start="30" data-privacy="" data-width="640" data-height="360"><a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ&amp;t=30s">Talk</a></figure>"#,
        r#"<a href="https://vimeo.com/76979871">https://vimeo.com/76979871</a>"#,
        r#"href="https://www.twitch.tv/videos/1234567?t=0h1m30s""#,
        r#"href="https://clips.twitch.tv/AwkwardHelplessSalamanderSwiftRage""#,
        r#"<video data-breditor-embed="video" data-asset-id="clip" data-asset-generation="g1" data-poster-asset-id="poster" data-poster-asset-generation="g1" data-captions-asset-id="vtt" data-captions-asset-generation="g1" data-captions-language="en" controls></video>"#,
        r#"<audio data-breditor-embed="audio" data-asset-id="song" data-asset-generation="g1" controls></audio>"#,
        r#"<figure data-breditor-embed="iframe" title="Widget" data-url="https://example.com/widget" data-width="400" data-height="300"><a href="https://example.com/widget">Widget</a></figure>"#,
        r#"<pre data-breditor-embed="math"><code class="language-latex">\frac{1}{2}</code></pre>"#,
        "<pre data-breditor-embed=\"mermaid\"><code class=\"language-mermaid\">flowchart LR\n  A --&gt; B\n</code></pre>",
        r#"<div data-breditor-embed="html"><p dir="ltr">Hi <a href="https://example.com/">there</a> &amp; <strong>bye</strong><br></p></div>"#,
    ] {
        assert!(value.contains(expected), "{expected}\n{value}");
    }
    assert!(html.losses.iter().any(|loss| loss.code == "media-reference" && loss.count == 4));
    let resolved =
        export_rich_html_with_images(&raw, RichExportOptions::default(), &|asset, _| {
            Some(format!("https://cdn.example/{asset}"))
        })?;
    assert!(resolved.value.contains(r#"controls src="https://cdn.example/clip" poster="https://cdn.example/poster"><track kind="captions" srclang="en" src="https://cdn.example/vtt"></video>"#), "{}", resolved.value);
    assert!(!resolved.losses.iter().any(|loss| loss.code == "media-reference"));
    let markdown = export_rich_markdown(&raw, RichExportOptions::default())?.value;
    assert!(markdown.contains("```math\n\\frac{1}{2}\n```"), "{markdown}");
    assert!(markdown.contains("```mermaid\nflowchart LR\n  A --> B\n```"), "{markdown}");
    let document = admit(
        &c,
        &root(valid().into_iter().enumerate().map(|(i, v)| embed(&format!("e{i}"), v)).collect()),
    )?;
    let assets: Vec<_> = inspect_rich_asset_references(&document)?
        .into_iter()
        .map(|reference| reference.asset().as_str().to_owned())
        .collect();
    assert_eq!(assets, ["clip", "poster", "song", "vtt"]);
    Ok(())
}

#[test]
fn placement_stores_a_built_in_alignment_and_a_lawful_style_token_on_every_kind() -> Result {
    let v6 = context(6)?;
    for (i, mut value) in valid().into_iter().enumerate() {
        value["align"] = json!(["start", "center", "end", "full"][i % 4]);
        value["style"] = json!("side-note2");
        admit(&v6, &root(vec![embed(&format!("e{i}"), value.clone())]))?;
        assert_eq!(fields(value)?.to_json()["style"], json!("side-note2"));
    }
    let base = || json!({"embed-kind":"math","source":"x"});
    for (name, bad) in [
        ("align", json!("left")),
        ("align", json!("Center")),
        ("align", json!("")),
        ("align", json!(1)),
        ("style", json!("")),
        ("style", json!("Wide")),
        ("style", json!("1wide")),
        ("style", json!("-wide")),
        ("style", json!("wide-")),
        ("style", json!("wide--card")),
        ("style", json!("wide card")),
        ("style", json!("wide_card")),
        ("style", json!("url(x)")),
        ("style", json!("a".repeat(33))),
        ("style", json!(true)),
    ] {
        let mut value = base();
        value[name] = bad.clone();
        assert!(fields(value.clone()).is_err(), "{name} {bad}");
        assert!(admit(&v6, &root(vec![embed("e", value)])).is_err(), "{name} {bad}");
    }
    assert!(breditor_core::rich_content::rich_embed_style_token_admitted(&"a".repeat(32)));
    let mut placed = base();
    placed["align"] = json!("center");
    placed["style"] = json!("callout");
    let html = export_rich_html(
        &input(&v6, &root(vec![embed("e", placed)])),
        RichExportOptions::default(),
    )?;
    assert!(
        html.value.contains(r#"<pre data-breditor-embed="math" data-breditor-embed-align="center" data-breditor-embed-style="callout"><code"#),
        "{}",
        html.value
    );
    Ok(())
}
