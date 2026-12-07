//! Explicit shared rich language V5: V4's grammar and conflict policies with the safeLinkV2
//! link policy, causal model 15 and journal 16. Contact links (mailto/tel/sms) replicate,
//! persist and replay only in V5; V4 keeps refusing them and the two never cross.
use breditor_collaboration::rich_replica::{
    Command, RichReplica, SharedRichProfile,
    actions::{InsertText, SetFormat, SetImageLink},
};
use breditor_core::{
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    rich_content::standard_inline_extension_v1,
    schema::{CompiledSchema, DocumentLimits, SchemaId, SchemaVersion},
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const SCHEMA: &str = "example/shared-v5";
const MAILTO: &str = "mailto:jane@example.com?subject=Hello%20there";
fn config(revision: u32) -> String {
    json!({"format":"breditor/shared-rich-profile","formatVersion":revision,"schema":{"name":SCHEMA,"version":1},"extensions":[]}).to_string()
}
fn v5() -> Result<SharedRichProfile> {
    Ok(SharedRichProfile::from_standard_configuration_json_v5(&config(5))?)
}
fn v4() -> Result<SharedRichProfile> {
    Ok(SharedRichProfile::from_standard_configuration_json_v4(&config(4))?)
}
fn link(href: &str) -> Value {
    json!({"type":"breditor-inline/link","properties":{"breditor-inline/href":href,"breditor-inline/new-window":false}})
}
fn para(id: &str, text: &str, formats: &[Value]) -> Value {
    json!({"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":id},
        "children":[{"kind":"text","text":text,"formats":formats}]})
}
/// Paragraph `p` (optionally linked), a linkable image `fig` and paragraph `tail`.
fn root(inline: Option<&str>, image: Option<&str>) -> Value {
    let formats: Vec<Value> = inline.map(link).into_iter().collect();
    let mut figure = json!({"kind":"element","type":"breditor/image","entityId":null,"properties":{"breditor/block-id":"fig","breditor/image-id":"img","breditor/asset-id":"asset","breditor/asset-generation":"gen","breditor/decorative":false,"breditor/alt-text":"Chart"},"children":[]});
    if let Some(href) = image {
        figure["properties"]["breditor/image-href"] = json!(href);
    }
    json!({"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"room"},
        "children":[para("p", "Email Jane", &formats), figure, para("tail", "Tail", &[])]})
}
fn source(p: &SharedRichProfile, root: &Value) -> String {
    json!({"format":"breditor/document","formatVersion":2,"schema":{"name":SCHEMA,"version":1},"schemaFingerprint":p.schema().fingerprint().to_string(),"root":root}).to_string()
}
fn set_link(href: &str) -> Command {
    Command::SetFormat(SetFormat {
        block: "p".into(),
        offset: 6,
        length: 4,
        format: link(href),
        enabled: true,
    })
}
fn image_link(href: &str) -> Command {
    Command::SetImageLink(SetImageLink {
        block: "fig".into(),
        href: Some(href.into()),
        new_window: true,
    })
}
fn ast(a: &RichReplica) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(a.document_json())?["root"].clone())
}
fn hrefs(a: &RichReplica) -> Result<(Vec<String>, Option<String>)> {
    let root = ast(a)?;
    let inline = root["children"][0]["children"]
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|run| run["formats"].as_array().cloned().unwrap_or_default())
        .filter_map(|f| f["properties"]["breditor-inline/href"].as_str().map(str::to_owned))
        .collect();
    let image =
        root["children"][1]["properties"]["breditor/image-href"].as_str().map(str::to_owned);
    Ok((inline, image))
}
fn sync(a: &mut RichReplica, b: &mut RichReplica) -> Result {
    let (x, y) = (a.update_frame()?, b.update_frame()?);
    a.receive_frame(&y)?;
    b.receive_frame(&x)?;
    assert_eq!(a.document_json(), b.document_json());
    Ok(())
}

#[test]
fn explicit_v5_factories_bind_model15_journal16_and_the_local_v5_grammar() -> Result {
    let p = v5()?;
    let a = p.create(&source(&p, &root(None, None)), "101".into())?;
    for descriptor in [p.descriptor_json(), a.descriptor_json()] {
        let v: Value = serde_json::from_str(&descriptor)?;
        assert_eq!(
            (v["modelVersion"].clone(), v["journalVersion"].clone()),
            (json!(15), json!(16))
        );
        assert_eq!(v["richLanguageVersion"], 5);
        assert_eq!(v["linkPolicyVersion"], 2);
        assert_eq!(v["blockLayoutVersion"], 1);
        for slice in
            ["listNumberingVersion", "imageLinkVersion", "bookmarkVersion", "mentionVersion"]
        {
            assert_eq!(v[slice], 1, "{slice}");
        }
    }
    assert_eq!((a.model_version(), a.journal_version(), a.rich_language_version()), (15, 16, 5));
    // V4 descriptors stay exact: no link policy field.
    let old: Value = serde_json::from_str(&v4()?.descriptor_json())?;
    assert!(old.get("linkPolicyVersion").is_none());
    assert_eq!(old["modelVersion"], 14);
    // The shared grammar is the local V5 grammar, fingerprint for fingerprint.
    let extensions =
        ExtensionSet::try_new(vec![standard_inline_extension_v1()], ExtensionLimits::default())?;
    let id = SchemaId::new(QualifiedName::try_new(SCHEMA)?, SchemaVersion::try_new(1)?);
    let local = CompiledSchema::try_compile_rich_content_profile_v5(id.clone(), &extensions)?;
    assert_eq!(p.schema().fingerprint(), local.fingerprint());
    assert_ne!(p.schema().fingerprint(), v4()?.schema().fingerprint());
    // Configuration formats and schema revisions never cross.
    assert!(SharedRichProfile::from_standard_configuration_json_v5(&config(4)).is_err());
    assert!(SharedRichProfile::from_configuration_json_v5(&config(6)).is_err());
    assert!(SharedRichProfile::from_standard_configuration_json_v4(&config(5)).is_err());
    let local_v4 = CompiledSchema::try_compile_rich_content_profile_v4(id, &extensions)?;
    assert!(SharedRichProfile::from_schema_v5(local_v4, DocumentLimits::default()).is_err());
    assert!(SharedRichProfile::from_schema_v4(local, DocumentLimits::default()).is_err());
    Ok(())
}

#[test]
fn v5_replicas_converge_on_contact_links_and_replay_them_exactly() -> Result {
    let p = v5()?;
    let mut a = p.create(&source(&p, &root(None, Some("tel:+15555550100"))), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    assert!(a.apply(vec![set_link(MAILTO)])?);
    assert!(b.apply(vec![image_link("sms:+15555550100?body=Hi")])?);
    sync(&mut a, &mut b)?;
    assert_eq!(hrefs(&a)?, (vec![MAILTO.to_owned()], Some("sms:+15555550100?body=Hi".into())));
    // Concurrent text edits keep the link; the stored new-window flag is preserved exactly.
    assert!(b.apply(vec![Command::InsertText(InsertText {
        block: "tail".into(),
        offset: 4,
        text: "!".into()
    })])?);
    sync(&mut a, &mut b)?;
    assert_eq!(ast(&a)?["children"][1]["properties"]["breditor/image-link-new-window"], true);
    // Journal replay restores the exact document and history; Undo/Redo stay exact.
    let mut restored = p.restore("room", &a.checkpoint()?)?;
    assert_eq!(restored.document_json(), a.document_json());
    assert_eq!(restored.checkpoint()?, a.checkpoint()?);
    assert!(restored.undo()? && a.undo()?);
    assert_eq!(hrefs(&restored)?.0, Vec::<String>::new());
    assert!(restored.redo()? && a.redo()?);
    assert_eq!(restored.document_json(), a.document_json());
    assert_eq!(hrefs(&restored)?.0, vec![MAILTO.to_owned()]);
    // A V4 profile refuses the V5 journal and a V5 seed frame.
    assert!(v4()?.restore("room", &a.checkpoint()?).is_err());
    assert!(v4()?.join_frame("room".into(), "303".into(), &a.update_frame()?).is_err());
    Ok(())
}

#[test]
fn v5_refuses_everything_safe_link_v2_refuses_and_v4_refuses_contact_links() -> Result {
    let p = v5()?;
    let mut a = p.create(&source(&p, &root(None, None)), "101".into())?;
    let before = a.checkpoint()?;
    for href in [
        "javascript:alert(1)",
        "MAILTO:jane@example.com",
        "mailto:jane@Example.com",
        "mailto:jane@example.com?subject=Hello there",
        "tel:5555550100",
        "sms:+15555550100?subject=x",
    ] {
        assert!(a.apply(vec![set_link(href)]).is_err(), "{href}");
        assert!(a.apply(vec![image_link(href)]).is_err(), "{href}");
        assert!(p.create(&source(&p, &root(Some(href), None)), "101".into()).is_err(), "{href}");
    }
    assert_eq!(a.checkpoint()?, before);
    let old = v4()?;
    let mut b = old.create(&source(&old, &root(None, None)), "101".into())?;
    let before = b.checkpoint()?;
    for href in [MAILTO, "tel:+15555550100", "sms:+15555550100"] {
        assert!(b.apply(vec![set_link(href)]).is_err(), "{href}");
        assert!(b.apply(vec![image_link(href)]).is_err(), "{href}");
        assert!(
            old.create(&source(&old, &root(Some(href), None)), "101".into()).is_err(),
            "{href}"
        );
    }
    assert_eq!(b.checkpoint()?, before);
    // http(s) is unchanged in both languages.
    assert!(a.apply(vec![set_link("https://example.com/")])?);
    assert!(b.apply(vec![set_link("https://example.com/")])?);
    Ok(())
}
