//! Explicit rich V5: V4's grammar with the `safeLinkV2` link URL policy. Contact links
//! (`mailto:`, `tel:`, `sms:`) are admitted only by V5; V1–V4 stay exact and refuse them.
#![cfg(feature = "experimental-rich-content")]
#[path = "support/coverage_fixture.rs"]
#[allow(dead_code)]
mod fixture;
#[path = "support/rich_v4_frozen.rs"]
mod frozen;
use breditor_core::{
    codec::{DocumentJsonCodecV2, RichSessionJsonCodec, decode_rich_image_link_command},
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    rich_content::{
        ImageId, RichDocument, RichImageHref, RichImageLink, RichImageLinkError, RichLinkPolicy,
        RichLocalSession, actions::SetImageLink, is_canonical_contact_href,
        standard_inline_extension_v1,
    },
    schema::{CompiledSchema, DocumentLimits, SchemaId, SchemaVersion},
    session::HistoryCapacity,
    state::EditorContext,
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn schema(revision: u32) -> Result<CompiledSchema> {
    let id = SchemaId::new(QualifiedName::try_new("example/layout")?, SchemaVersion::try_new(1)?);
    let extensions =
        ExtensionSet::try_new(vec![standard_inline_extension_v1()], ExtensionLimits::default())?;
    Ok(match revision {
        1 => CompiledSchema::try_compile_rich_content_profile(id, &extensions)?,
        2 => CompiledSchema::try_compile_rich_content_profile_v2(id, &extensions)?,
        3 => CompiledSchema::try_compile_rich_content_profile_v3(id, &extensions)?,
        4 => CompiledSchema::try_compile_rich_content_profile_v4(id, &extensions)?,
        5 => CompiledSchema::try_compile_rich_content_profile_v5(id, &extensions)?,
        _ => return Err("revision".into()),
    })
}
fn context(revision: u32) -> Result<EditorContext> {
    Ok(EditorContext::new(schema(revision)?, DocumentLimits::default()))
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
/// Paragraph `p` whose text carries one inline link, then a linkable image `img`.
fn root(inline_href: Option<&str>, image_href: Option<&str>) -> Value {
    let mut paragraph = fixture::paragraph("p", "Hello");
    if let Some(href) = inline_href {
        paragraph["children"] = json!([{"kind":"text","text":"Hello","formats":[{"type":"breditor-inline/link","properties":{"breditor-inline/href":href,"breditor-inline/new-window":false}}]}]);
    }
    let mut image = fixture::element("image", "fig", vec![]);
    image["properties"] = json!({"breditor/block-id":"fig","breditor/image-id":"img","breditor/asset-id":"asset","breditor/asset-generation":"gen","breditor/decorative":false,"breditor/alt-text":"Chart"});
    if let Some(href) = image_href {
        image["properties"]["breditor/image-href"] = json!(href);
    }
    let mut root = fixture::element("document", "unused", vec![paragraph, image]);
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}

const CONTACTS: [&str; 6] = [
    "mailto:jane@example.com",
    "mailto:a@example.com,b@example.org?subject=Hi%20there&body=See%20you&cc=c@example.net",
    "tel:+15555550100",
    "tel:+44(0)20.7946.0000",
    "sms:+15555550100",
    "sms:+1-555-555-0100?body=On%20my%20way",
];
const REJECTED: [&str; 10] = [
    "javascript:alert(1)",
    "MAILTO:jane@example.com",
    "mailto:jane@Example.com",
    "mailto:jane@example.com?subject=Hello there",
    "mailto:jane@example.com#x",
    "mailto:jane@localhost",
    "tel:5555550100",
    "tel:+1555;ext=2",
    "sms:+15555550100,+15555550101",
    "vbscript:x",
];

#[test]
fn v5_compiles_with_its_own_fingerprint_and_link_policy() -> Result {
    let (v4, v5) = (schema(4)?, schema(5)?);
    assert_eq!(v4.fingerprint().to_string(), frozen::V4_LAYOUT_FINGERPRINT, "{}", frozen::FROZEN);
    assert_ne!(v5.fingerprint(), v4.fingerprint());
    assert_eq!(v5.rich_content_revision(), Some(5));
    assert_eq!(v5.rich_link_policy(), Some(RichLinkPolicy::SafeLinkV2));
    assert_eq!(v5.rich_link_policy_version(), Some(2));
    for revision in 1..=4 {
        assert_eq!(schema(revision)?.rich_link_policy_version(), Some(1), "{revision}");
    }
    Ok(())
}

#[test]
fn v5_admits_contact_links_and_v1_to_v4_refuse_them() -> Result {
    let v5 = context(5)?;
    for href in CONTACTS {
        assert!(is_canonical_contact_href(href), "{href}");
        admit(&v5, &root(Some(href), None))?;
        admit(&v5, &root(None, Some(href)))?;
        assert_eq!(
            RichImageHref::try_new_with_policy(href, RichLinkPolicy::SafeLinkV2)?.as_str(),
            href
        );
        assert_eq!(RichImageHref::try_new(href), Err(RichImageLinkError::Value));
        for revision in 1..=4 {
            let old = context(revision)?;
            assert!(admit(&old, &root(Some(href), None)).is_err(), "{revision} {href}");
        }
        assert!(admit(&context(4)?, &root(None, Some(href))).is_err(), "{href}");
    }
    // http(s) targets are admitted by every language exactly as before.
    for revision in 1..=5 {
        admit(&context(revision)?, &root(Some("https://example.com/"), None))?;
    }
    Ok(())
}

#[test]
fn v5_refuses_everything_safe_link_v2_refuses() -> Result {
    let v5 = context(5)?;
    for href in REJECTED {
        assert!(admit(&v5, &root(Some(href), None)).is_err(), "{href}");
        assert!(admit(&v5, &root(None, Some(href))).is_err(), "{href}");
        assert!(
            RichImageHref::try_new_with_policy(href, RichLinkPolicy::SafeLinkV2).is_err(),
            "{href}"
        );
    }
    Ok(())
}

#[test]
fn image_link_intent_follows_the_owner_policy() -> Result {
    let request = json!({"image":"img","href":"mailto:jane@example.com"}).to_string();
    let (image, link) = decode_rich_image_link_command(&context(5)?, &request)?;
    assert_eq!(image, ImageId::try_new("img")?);
    assert_eq!(link.ok_or("link")?.href().as_str(), "mailto:jane@example.com");
    assert!(decode_rich_image_link_command(&context(4)?, &request).is_err());
    // A V5-admitted target captured against a V4 owner is still refused on apply.
    let v4 = context(4)?;
    let document = admit(&v4, &root(None, None))?;
    let href = RichImageHref::try_new_with_policy("tel:+15555550100", RichLinkPolicy::SafeLinkV2)?;
    let action = SetImageLink::capture(
        &document,
        &ImageId::try_new("img")?,
        Some(&RichImageLink::new(href, false)),
    )?;
    assert!(action.apply(&v4, &document).is_err());
    Ok(())
}

#[test]
fn documents_and_checkpoints_never_cross_v4_and_v5() -> Result {
    let (v4, v5) = (context(4)?, context(5)?);
    let linked = root(Some("mailto:jane@example.com"), Some("tel:+15555550100"));
    let document = admit(&v5, &linked)?;
    // A V5-bound document never decodes under V4, even without contact links.
    assert!(
        DocumentJsonCodecV2::new(v4.schema().clone())
            .decode(&input(&v5, &root(None, None)))
            .is_err()
    );
    assert!(
        DocumentJsonCodecV2::new(v5.schema().clone())
            .decode(&input(&v4, &root(None, None)))
            .is_err()
    );
    let session =
        RichLocalSession::try_new(v5.clone(), document, None, HistoryCapacity::try_new(10)?)?;
    let checkpoint = RichSessionJsonCodec::new(v5.clone()).encode(&session)?;
    let restored = RichSessionJsonCodec::new(v5).decode(&checkpoint)?;
    assert_eq!(restored.state().document().document(), session.state().document().document());
    assert!(RichSessionJsonCodec::new(v4).decode(&checkpoint).is_err());
    Ok(())
}
