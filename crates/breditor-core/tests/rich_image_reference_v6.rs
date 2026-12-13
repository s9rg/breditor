//! Rich V6 reference images (`docs/RICH_LANGUAGE_V6.md` slice 6): an image may carry a canonical
//! public `https:` `image-src` instead of its asset binding (never both, never neither), V5 refuses
//! it, a reference binds no host asset, and replacing it with an uploaded asset is one Undo step
//! that restores the URL exactly. HTML/Markdown export is covered by the `v6-image-reference`
//! export goldens.
#![cfg(feature = "experimental-rich-content")]
#[path = "support/coverage_fixture.rs"]
#[allow(dead_code)]
mod fixture;
use breditor_core::{
    codec::DocumentJsonCodecV2,
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    rich_content::{
        AssetGeneration, AssetId, BlockId, ImageAlt, ImageBinding, ImageDraft, ImageId,
        ImageSource, RichDocument, RichFlowParent, RichFlowPosition, RichImageReference,
        RichLocalOutcome, RichLocalSession, RichSelectionKind, RichSelectionUpdate,
        actions::{InsertImage, ReplaceImage, RichAction},
        inspect_rich_asset_references, standard_inline_extension_v1,
    },
    schema::{CompiledSchema, DocumentLimits, SchemaId, SchemaVersion},
    session::HistoryCapacity,
    state::EditorContext,
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const URL: &str = "https://images.example.com/chart.png?w=640";

fn context(revision: u32) -> Result<EditorContext> {
    let id =
        SchemaId::new(QualifiedName::try_new("example/reference")?, SchemaVersion::try_new(1)?);
    let extensions =
        ExtensionSet::try_new(vec![standard_inline_extension_v1()], ExtensionLimits::default())?;
    let schema = match revision {
        5 => CompiledSchema::try_compile_rich_content_profile_v5(id, &extensions)?,
        6 => CompiledSchema::try_compile_rich_content_profile_v6(id, &extensions)?,
        _ => return Err("revision".into()),
    };
    Ok(EditorContext::new(schema, DocumentLimits::default()))
}
fn admit(c: &EditorContext, root: &Value) -> Result<RichDocument> {
    let mut input = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/reference","version":1},"schemaFingerprint":c.schema().fingerprint().to_string(),"root":null});
    input["root"] = root.clone();
    Ok(RichDocument::try_admit(
        c.schema(),
        DocumentJsonCodecV2::new(c.schema().clone()).decode(&input.to_string())?,
        c.limits(),
    )?)
}
fn encode(c: &EditorContext, d: &RichDocument) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(
        &DocumentJsonCodecV2::new(c.schema().clone()).encode(d.document())?,
    )?["root"]
        .clone())
}
/// Image `fig` (`img`, alt "Chart") with the given source properties, between two paragraphs.
fn root(source: &Value) -> Value {
    let mut image = fixture::element("image", "fig", vec![]);
    image["properties"] = json!({"breditor/block-id":"fig","breditor/image-id":"img","breditor/decorative":false,"breditor/alt-text":"Chart"});
    for (key, value) in source.as_object().into_iter().flatten() {
        image["properties"][format!("breditor/{key}")] = value.clone();
    }
    let mut root = fixture::element(
        "document",
        "unused",
        vec![fixture::paragraph("p", "Hello"), image, fixture::paragraph("q", "After")],
    );
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn reference() -> Value {
    json!({"image-src": URL})
}

#[test]
fn v6_admits_exactly_one_public_https_source_and_v5_refuses_a_reference() -> Result {
    let v6 = context(6)?;
    assert!(v6.schema().supports_rich_image_references());
    let document = admit(&v6, &root(&reference()))?;
    let binding = document.image(&ImageId::try_new("img")?)?.ok_or("image")?;
    assert_eq!(binding.reference_url().map(RichImageReference::as_str), Some(URL));
    assert!(binding.asset().is_none() && binding.generation().is_none());
    assert!(binding.upload_token().is_none());
    assert!(matches!(binding.source(), ImageSource::Reference(_)));
    // A reference binds no host asset.
    assert!(inspect_rich_asset_references(&document)?.is_empty());
    for bad in [
        json!({"image-src": "http://images.example.com/a.png"}),
        json!({"image-src": "https://localhost/a.png"}),
        json!({"image-src": "https://10.0.0.1/a.png"}),
        json!({"image-src": "https://Images.example.com/a.png"}),
        json!({"image-src": 7}),
        json!({"image-src": URL, "asset-id": "asset", "asset-generation": "gen"}),
        json!({"image-src": URL, "asset-id": "asset"}),
        json!({}),
    ] {
        assert!(admit(&v6, &root(&bad)).is_err(), "{bad}");
    }
    let v5 = context(5)?;
    assert!(!v5.schema().supports_rich_image_references());
    assert!(admit(&v5, &root(&reference())).is_err());
    admit(&v5, &root(&json!({"asset-id": "asset", "asset-generation": "gen"})))?;
    Ok(())
}

#[test]
fn a_reference_draft_inserts_with_its_url_only() -> Result {
    let c = context(6)?;
    let binding = ImageBinding::reference(
        ImageId::try_new("img")?,
        RichImageReference::try_new(URL)?,
        ImageAlt::try_description("Chart".to_owned())?,
        None,
    );
    let mut without = root(&reference());
    let image = without["children"].as_array_mut().ok_or("children")?.remove(1);
    let mut a = RichLocalSession::try_new(
        c.clone(),
        admit(&c, &without)?,
        Some(RichSelectionKind::Node(BlockId::try_new("p")?)),
        HistoryCapacity::default(),
    )?;
    let position = RichFlowPosition::new(RichFlowParent::Document, Some(BlockId::try_new("q")?));
    let draft = ImageDraft::try_new(&BlockId::try_new("fig")?, &binding, None)?;
    let insert = InsertImage::capture(a.state().document(), &position, draft)?;
    a.dispatch(&a.snapshot(), &[RichAction::InsertImage(insert)], RichSelectionUpdate::Map)?;
    // The inserted node stores only the URL, exactly as the admitted reference image does.
    let inserted = encode(&c, a.state().document())?["children"][1].clone();
    assert_eq!(inserted["properties"], image["properties"]);
    assert_eq!(a.state().document().image(&ImageId::try_new("img")?)?.ok_or("image")?, binding);
    // V5 refuses the same insertion at admission.
    let v5 = context(5)?;
    let mut old = RichLocalSession::try_new(
        v5.clone(),
        admit(&v5, &without)?,
        Some(RichSelectionKind::Node(BlockId::try_new("p")?)),
        HistoryCapacity::default(),
    )?;
    let draft = ImageDraft::try_new(&BlockId::try_new("fig")?, &binding, None)?;
    let insert = InsertImage::capture(old.state().document(), &position, draft)?;
    assert!(
        old.dispatch(&old.snapshot(), &[RichAction::InsertImage(insert)], RichSelectionUpdate::Map)
            .is_err()
    );
    Ok(())
}

#[test]
fn replacing_a_reference_with_an_asset_is_one_step_and_undo_restores_the_url() -> Result {
    let c = context(6)?;
    let mut a = RichLocalSession::try_new(
        c.clone(),
        admit(&c, &root(&reference()))?,
        Some(RichSelectionKind::Node(BlockId::try_new("fig")?)),
        HistoryCapacity::default(),
    )?;
    let original = encode(&c, a.state().document())?;
    let replace = ReplaceImage::capture(
        a.state().document(),
        &ImageId::try_new("img")?,
        AssetId::try_new("uploaded")?,
        AssetGeneration::try_new("gen-1")?,
    )?;
    assert_eq!(
        a.dispatch(&a.snapshot(), &[RichAction::ReplaceImage(replace)], RichSelectionUpdate::Map)?,
        RichLocalOutcome::ContentCommitted
    );
    let replaced = encode(&c, a.state().document())?["children"][1]["properties"].clone();
    assert_eq!(replaced["breditor/asset-id"], "uploaded");
    assert_eq!(replaced["breditor/image-src"], Value::Null);
    assert_eq!(replaced["breditor/alt-text"], "Chart");
    assert_eq!(a.undo_depth(), 1);
    a.undo(&a.snapshot())?;
    assert_eq!(encode(&c, a.state().document())?, original);
    a.redo(&a.snapshot())?;
    assert_eq!(encode(&c, a.state().document())?["children"][1]["properties"], replaced);
    Ok(())
}
