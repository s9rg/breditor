//! Rich V6 image layout (`docs/RICH_LANGUAGE_V6.md` slice 6): the closed `image-layout` token on
//! images, the strict command decoder, one Undo step per change with exact restore, and V5
//! refusal. HTML export is covered by the `v6-image-layout` export goldens.
#![cfg(feature = "experimental-rich-content")]
#[path = "support/coverage_fixture.rs"]
#[allow(dead_code)]
mod fixture;
use breditor_core::{
    codec::{DocumentJsonCodecV2, RichSessionJsonCodec, decode_rich_image_layout_command},
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    rich_content::{
        BlockId, ImageId, RichDocument, RichImageLayout, RichLocalOutcome, RichLocalSession,
        RichSelectionKind, RichSelectionUpdate,
        actions::{RichAction, RichActionError, SetImageLayout},
        standard_inline_extension_v1,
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
fn admit(c: &EditorContext, root: &Value) -> Result<RichDocument> {
    let mut input = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/layout","version":1},"schemaFingerprint":c.schema().fingerprint().to_string(),"root":null});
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
/// `p` paragraph, then image `fig` (`img`, alt "Chart", caption `cap`) with `layout` stored.
fn root(layout: Option<Value>) -> Value {
    let mut image = fixture::element("image", "fig", vec![fixture::paragraph("cap", "Caption")]);
    image["properties"] = json!({"breditor/block-id":"fig","breditor/image-id":"img","breditor/asset-id":"asset","breditor/asset-generation":"gen","breditor/decorative":false,"breditor/alt-text":"Chart"});
    if let Some(layout) = layout {
        image["properties"]["breditor/image-layout"] = layout;
    }
    let mut root = fixture::element(
        "document",
        "unused",
        vec![fixture::paragraph("p", "Hello"), image, fixture::paragraph("q", "After")],
    );
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn owner(c: &EditorContext, raw: &Value) -> Result<RichLocalSession> {
    Ok(RichLocalSession::try_new(
        c.clone(),
        admit(c, raw)?,
        Some(RichSelectionKind::Node(BlockId::try_new("fig")?)),
        HistoryCapacity::default(),
    )?)
}
fn set(a: &mut RichLocalSession, layout: RichImageLayout) -> Result<RichLocalOutcome> {
    let action = SetImageLayout::capture(a.state().document(), &ImageId::try_new("img")?, layout)?;
    Ok(a.dispatch(&a.snapshot(), &[RichAction::SetImageLayout(action)], RichSelectionUpdate::Map)?)
}
fn stored(c: &EditorContext, a: &RichLocalSession) -> Result<Value> {
    Ok(encode(c, a.state().document())?["children"][1]["properties"]["breditor/image-layout"]
        .clone())
}

#[test]
fn v6_admits_the_closed_layout_token_and_v5_refuses_it() -> Result {
    let v6 = context(6)?;
    assert!(v6.schema().supports_rich_image_layout());
    for code in 1..=4 {
        admit(&v6, &root(Some(json!(code))))?;
    }
    for bad in [json!(0), json!(5), json!("wrap-start"), json!(true)] {
        assert!(admit(&v6, &root(Some(bad.clone()))).is_err(), "{bad}");
    }
    let v5 = context(5)?;
    assert!(!v5.schema().supports_rich_image_layout());
    assert!(admit(&v5, &root(Some(json!(2)))).is_err());
    admit(&v5, &root(None))?;
    Ok(())
}

#[test]
fn the_command_decoder_is_strict_and_v6_only() -> Result {
    let c = context(6)?;
    let (image, layout) =
        decode_rich_image_layout_command(&c, r#"{"image":"img","layout":"wrap-end"}"#)?;
    assert_eq!((image.as_str(), layout), ("img", RichImageLayout::WrapEnd));
    for bad in [
        r#"{"image":"img","layout":"float"}"#,
        r#"{"image":"img"}"#,
        r#"{"image":"img","layout":"inline","x":1}"#,
        r#"{"image":"img","layout":null}"#,
        r#"["img","inline"]"#,
    ] {
        assert!(decode_rich_image_layout_command(&c, bad).is_err(), "{bad}");
    }
    let long = format!(r#"{{"image":"{}","layout":"inline"}}"#, "i".repeat(1100));
    assert!(decode_rich_image_layout_command(&c, &long).is_err());
    assert!(
        decode_rich_image_layout_command(&context(5)?, r#"{"image":"img","layout":"inline"}"#)
            .is_err()
    );
    Ok(())
}

#[test]
fn each_change_is_one_undo_step_block_clears_and_checkpoints_restore() -> Result {
    let c = context(6)?;
    let mut a = owner(&c, &root(None))?;
    let original = encode(&c, a.state().document())?;
    assert_eq!(set(&mut a, RichImageLayout::WrapStart)?, RichLocalOutcome::ContentCommitted);
    assert_eq!(stored(&c, &a)?, json!(2));
    assert_eq!(a.undo_depth(), 1);
    // The caption and every other image property are untouched.
    let wrapped = encode(&c, a.state().document())?;
    assert_eq!(wrapped["children"][1]["children"], original["children"][1]["children"]);
    assert_eq!(wrapped["children"][1]["properties"]["breditor/alt-text"], "Chart");
    // The same layout again is an exact no-op.
    assert_eq!(set(&mut a, RichImageLayout::WrapStart)?, RichLocalOutcome::Unchanged);
    assert_eq!(set(&mut a, RichImageLayout::Inline)?, RichLocalOutcome::ContentCommitted);
    assert_eq!(stored(&c, &a)?, json!(4));
    // Block is the default: it clears the stored value.
    assert_eq!(set(&mut a, RichImageLayout::Block)?, RichLocalOutcome::ContentCommitted);
    assert_eq!(stored(&c, &a)?, Value::Null);
    assert_eq!(a.undo_depth(), 3);
    let codec = RichSessionJsonCodec::new(c.clone());
    let mut b = codec.decode(&codec.encode(&a)?)?;
    b.undo(&b.snapshot())?;
    assert_eq!(stored(&c, &b)?, json!(4));
    b.undo(&b.snapshot())?;
    assert_eq!(encode(&c, b.state().document())?, wrapped);
    b.undo(&b.snapshot())?;
    assert_eq!(encode(&c, b.state().document())?, original);
    assert_eq!(
        RichImageLayout::of(&fixture_image(&c, &root(Some(json!(3))))?),
        RichImageLayout::WrapEnd
    );
    Ok(())
}

#[test]
fn a_missing_image_and_a_v5_owner_are_refused() -> Result {
    let c = context(6)?;
    let a = owner(&c, &root(None))?;
    assert!(matches!(
        SetImageLayout::capture(
            a.state().document(),
            &ImageId::try_new("nope")?,
            RichImageLayout::Inline
        ),
        Err(RichActionError::MissingTarget)
    ));
    let v5 = context(5)?;
    let mut old = owner(&v5, &root(None))?;
    let action = SetImageLayout::capture(
        old.state().document(),
        &ImageId::try_new("img")?,
        RichImageLayout::Inline,
    )?;
    assert!(
        old.dispatch(
            &old.snapshot(),
            &[RichAction::SetImageLayout(action)],
            RichSelectionUpdate::Map
        )
        .is_err()
    );
    Ok(())
}

fn fixture_image(c: &EditorContext, raw: &Value) -> Result<breditor_core::document::ElementNode> {
    let document = admit(c, raw)?;
    let path = document.image_path(&ImageId::try_new("img")?).ok_or("image")?.clone();
    Ok(document.document().node_at(&path)?.as_element().ok_or("element")?.clone())
}
