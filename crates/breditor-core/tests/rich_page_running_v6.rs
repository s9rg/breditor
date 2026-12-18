//! Rich V6 running header, footer and page fields (`docs/RICH_LANGUAGE_V6.md` slice 10): the
//! root properties and their laws, the strict command decoder, one Undo step per change with an
//! exact restore, clipboard refusal and V5 refusal.
#![cfg(feature = "experimental-rich-content")]
#[path = "support/coverage_fixture.rs"]
#[allow(dead_code)]
mod fixture;
use breditor_core::{
    codec::{DocumentJsonCodecV2, RichSessionJsonCodec, decode_rich_page_running_command},
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    rich_content::{
        BlockId, RichDocument, RichLocalOutcome, RichLocalSession, RichPageRunningContent,
        RichRunningSegment, RichRunningText, RichSelectionKind, RichSelectionUpdate,
        actions::{RichAction, RichActionError, SetPageRunningContent},
        standard_inline_extension_v1,
    },
    schema::{CompiledSchema, DocumentLimits, SchemaId, SchemaVersion},
    session::HistoryCapacity,
    state::EditorContext,
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn context(revision: u32) -> Result<EditorContext> {
    let id = SchemaId::new(QualifiedName::try_new("example/pages")?, SchemaVersion::try_new(1)?);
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
    let mut input = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/pages","version":1},"schemaFingerprint":c.schema().fingerprint().to_string(),"root":null});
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
/// Two paragraphs under a root with `properties` added to its document identity.
fn root(properties: &Value) -> Value {
    let mut root = fixture::element(
        "document",
        "unused",
        vec![fixture::paragraph("p", "Hello"), fixture::paragraph("q", "After")],
    );
    root["properties"] = json!({"breditor/document-id":"room"});
    for (name, value) in properties.as_object().into_iter().flatten() {
        root["properties"][format!("breditor/{name}")] = value.clone();
    }
    root
}
fn owner(c: &EditorContext, raw: &Value) -> Result<RichLocalSession> {
    Ok(RichLocalSession::try_new(
        c.clone(),
        admit(c, raw)?,
        Some(RichSelectionKind::Node(BlockId::try_new("p")?)),
        HistoryCapacity::default(),
    )?)
}
fn set(a: &mut RichLocalSession, intent: &str) -> Result<RichLocalOutcome> {
    let content = decode_rich_page_running_command(a.context(), intent)?;
    let action = SetPageRunningContent::capture(a.state().document(), &content)?;
    Ok(a.dispatch(
        &a.snapshot(),
        &[RichAction::SetPageRunningContent(action)],
        RichSelectionUpdate::Map,
    )?)
}
fn stored(c: &EditorContext, a: &RichLocalSession) -> Result<Value> {
    let mut properties = encode(c, a.state().document())?["properties"].clone();
    properties.as_object_mut().ok_or("properties")?.remove("breditor/document-id");
    Ok(properties)
}

#[test]
fn v6_admits_running_content_on_the_root_and_v5_refuses_it() -> Result {
    let v6 = context(6)?;
    assert!(v6.schema().supports_rich_page_running());
    for good in [
        json!({}),
        json!({"page-header":"Report — page {page} of {pages}"}),
        json!({"page-footer":"{{draft}}","page-first-different":true}),
        json!({"page-first-different":true,"page-first-header":"Cover","page-first-footer":"{page}"}),
    ] {
        admit(&v6, &root(&good))?;
    }
    for bad in [
        json!({"page-header":""}),
        json!({"page-header":"two\nlines"}),
        json!({"page-header":"{chapter}"}),
        json!({"page-header":"{"}),
        json!({"page-header":"x".repeat(257)}),
        json!({"page-header":7}),
        json!({"page-first-different":false}),
        json!({"page-first-header":"Cover"}),
        json!({"page-first-footer":"Cover","page-first-different":"yes"}),
        json!({"page-margin":"1in"}),
    ] {
        assert!(admit(&v6, &root(&bad)).is_err(), "{bad}");
    }
    // Only the root carries running content.
    let mut misplaced = root(&json!({}));
    misplaced["children"][0]["properties"]["breditor/page-header"] = json!("Header");
    assert!(admit(&v6, &misplaced).is_err());
    let v5 = context(5)?;
    assert!(!v5.schema().supports_rich_page_running());
    assert!(admit(&v5, &root(&json!({"page-header":"Header"}))).is_err());
    admit(&v5, &root(&json!({})))?;
    Ok(())
}

#[test]
fn the_command_decoder_is_strict_and_v6_only() -> Result {
    let c = context(6)?;
    let content = decode_rich_page_running_command(
        &c,
        r#"{"header":"Page {page}","footer":"","firstPageDifferent":true,"firstHeader":null,"firstFooter":"{pages}"}"#,
    )?;
    assert_eq!(content.header.as_ref().map(RichRunningText::as_str), Some("Page {page}"));
    assert_eq!(content.footer, None, "an empty text clears its field");
    assert!(content.first_page_different);
    assert_eq!(content.first_header, None);
    assert_eq!(
        content.first_footer.as_ref().map(RichRunningText::segments),
        Some(vec![RichRunningSegment::Pages])
    );
    assert_eq!(decode_rich_page_running_command(&c, "{}")?, RichPageRunningContent::default());
    for bad in [
        r#"{"header":"{x}"}"#,
        r#"{"header":"a b"}"#,
        r#"{"firstHeader":"Cover"}"#,
        r#"{"firstPageDifferent":false,"firstFooter":"Cover"}"#,
        r#"{"header":"x","margin":1}"#,
        r#"{"header":1}"#,
        r#"["header"]"#,
        "null",
    ] {
        assert!(decode_rich_page_running_command(&c, bad).is_err(), "{bad}");
    }
    let long = format!(r#"{{"header":"{}"}}"#, " ".repeat(9000));
    assert!(decode_rich_page_running_command(&c, &long).is_err());
    assert!(decode_rich_page_running_command(&context(5)?, r#"{"header":"x"}"#).is_err());
    Ok(())
}

#[test]
fn each_change_is_one_undo_step_and_checkpoints_restore() -> Result {
    let c = context(6)?;
    let mut a = owner(&c, &root(&json!({"page-footer":"Old"})))?;
    let original = encode(&c, a.state().document())?;
    assert_eq!(
        set(&mut a, r#"{"header":"Report","footer":"Page {page} of {pages}"}"#)?,
        RichLocalOutcome::ContentCommitted
    );
    assert_eq!(
        stored(&c, &a)?,
        json!({"breditor/page-header":"Report","breditor/page-footer":"Page {page} of {pages}"})
    );
    // The flow is untouched and an identical value is an exact no-op.
    assert_eq!(encode(&c, a.state().document())?["children"], original["children"]);
    assert_eq!(
        set(&mut a, r#"{"header":"Report","footer":"Page {page} of {pages}"}"#)?,
        RichLocalOutcome::Unchanged
    );
    let titled = encode(&c, a.state().document())?;
    assert_eq!(
        set(&mut a, r#"{"header":"Report","firstPageDifferent":true,"firstHeader":"Cover"}"#)?,
        RichLocalOutcome::ContentCommitted
    );
    assert_eq!(
        stored(&c, &a)?,
        json!({"breditor/page-header":"Report","breditor/page-first-different":true,"breditor/page-first-header":"Cover"})
    );
    assert_eq!(set(&mut a, "{}")?, RichLocalOutcome::ContentCommitted);
    assert_eq!(stored(&c, &a)?, json!({}));
    assert_eq!(a.undo_depth(), 3);
    let codec = RichSessionJsonCodec::new(c.clone());
    let mut b = codec.decode(&codec.encode(&a)?)?;
    b.undo(&b.snapshot())?;
    b.undo(&b.snapshot())?;
    assert_eq!(encode(&c, b.state().document())?, titled);
    b.undo(&b.snapshot())?;
    assert_eq!(encode(&c, b.state().document())?, original);
    b.redo(&b.snapshot())?;
    assert_eq!(encode(&c, b.state().document())?, titled);
    Ok(())
}

#[test]
fn a_v5_owner_a_stale_capture_and_a_clipboard_root_are_refused() -> Result {
    let c = context(6)?;
    let mut a = owner(&c, &root(&json!({})))?;
    let stale = SetPageRunningContent::capture(
        a.state().document(),
        &decode_rich_page_running_command(&c, r#"{"header":"One"}"#)?,
    )?;
    set(&mut a, r#"{"header":"Two"}"#)?;
    assert!(matches!(
        stale.apply(a.context(), a.state().document()),
        Err(RichActionError::StaleTarget)
    ));
    let v5 = context(5)?;
    let mut old = owner(&v5, &root(&json!({})))?;
    let action = SetPageRunningContent::capture(
        old.state().document(),
        &decode_rich_page_running_command(&c, r#"{"header":"One"}"#)?,
    )?;
    assert!(
        old.dispatch(
            &old.snapshot(),
            &[RichAction::SetPageRunningContent(action)],
            RichSelectionUpdate::Map
        )
        .is_err()
    );
    // A clipboard record never carries running content.
    let mut clip = root(&json!({"page-header":"Header"}));
    clip["properties"]["breditor/document-id"] = json!("breditor-clipboard");
    let mut record = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/pages","version":1},"schemaFingerprint":c.schema().fingerprint().to_string(),"root":null});
    record["root"] = clip;
    let input = json!({"format":"breditor/rich-clipboard","formatVersion":1,"kind":"flow","document":record}).to_string();
    let codec = breditor_core::codec::RichClipboardJsonCodec::new(c.clone());
    assert!(codec.decode(&input).is_err());
    record["root"]["properties"] = json!({"breditor/document-id":"breditor-clipboard"});
    let input = json!({"format":"breditor/rich-clipboard","formatVersion":1,"kind":"flow","document":record}).to_string();
    codec.decode(&input)?;
    Ok(())
}
