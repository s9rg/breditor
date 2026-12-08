//! Rich V6 mention kinds and prefixes (`docs/RICH_LANGUAGE_V6.md` slice 14): an open kind token
//! and a required stored prefix; the unit text is prefix + label. V4/V5 stay closed and refuse
//! a prefix in documents and commands.
#![cfg(feature = "experimental-rich-content")]
#[path = "support/coverage_fixture.rs"]
#[allow(dead_code)]
mod fixture;
use breditor_core::{
    codec::{DocumentJsonCodecV2, decode_rich_mention},
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, RichDocument, RichLocalOutcome, RichLocalSession, RichMention, RichMentionId,
        RichMentionKind, RichMentionLabel, RichMentionPrefix, RichSelectionKind, RichTextPoint,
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
        4 => CompiledSchema::try_compile_rich_content_profile_v4(id, &extensions)?,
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
fn format(kind: &str, id: &str, label: &str, prefix: Option<&str>) -> Value {
    let mut value = json!({"type":"breditor/mention","properties":{"breditor/mention-id":id,"breditor/mention-kind":kind,"breditor/mention-label":label}});
    if let Some(prefix) = prefix {
        value["properties"]["breditor/mention-prefix"] = json!(prefix);
    }
    value
}
fn run(text: &str, formats: &[Value]) -> Value {
    json!({"kind":"text","text":text,"formats":formats})
}
fn root(runs: Vec<Value>) -> Value {
    let mut root =
        fixture::element("document", "unused", vec![fixture::element("paragraph", "p", runs)]);
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn range(start: u64, end: u64) -> Result<RichSelectionKind> {
    let point = |offset| -> Result<RichTextPoint> {
        Ok(RichTextPoint::new(
            BlockId::try_new("p")?,
            TextOffset::try_new(offset)?,
            Affinity::After,
        ))
    };
    Ok(RichSelectionKind::TextRange { anchor: point(start)?, focus: point(end)? })
}

#[test]
fn v6_admits_open_kinds_with_their_stored_prefix_and_older_languages_refuse() -> Result {
    let v6 = context(6)?;
    assert!(v6.schema().supports_rich_mention_kinds());
    let ticket =
        root(vec![run("See ", &[]), run("#T-7", &[format("ticket", "t-7", "T-7", Some("#"))])]);
    admit(&v6, &ticket)?;
    admit(&v6, &root(vec![run("@Ann", &[format("user", "u-1", "Ann", Some("@"))])]))?;
    for revision in [4, 5] {
        let old = context(revision)?;
        assert!(!old.schema().supports_rich_mention_kinds());
        assert!(admit(&old, &ticket).is_err());
        assert!(
            admit(&old, &root(vec![run("@Ann", &[format("user", "u-1", "Ann", Some("@"))])]))
                .is_err()
        );
        admit(&old, &root(vec![run("@Ann", &[format("user", "u-1", "Ann", None)])]))?;
    }
    // V6 requires the prefix, and the unit text is exactly prefix + label.
    for bad in [
        root(vec![run("@Ann", &[format("user", "u-1", "Ann", None)])]),
        root(vec![run("@T-7", &[format("ticket", "t-7", "T-7", Some("#"))])]),
        root(vec![run("#T-", &[format("ticket", "t-7", "T-7", Some("#"))])]),
        root(vec![run("aT-7", &[format("ticket", "t-7", "T-7", Some("a"))])]),
        root(vec![run("#T-7", &[format("Ticket", "t-7", "T-7", Some("#"))])]),
    ] {
        assert!(admit(&v6, &bad).is_err(), "{bad}");
    }
    Ok(())
}

#[test]
fn v6_insertion_writes_the_prefix_unit_in_one_history_group() -> Result {
    let c = context(6)?;
    let raw = root(vec![run("Fix #T", &[])]);
    let mut a = RichLocalSession::try_new(
        c.clone(),
        admit(&c, &raw)?,
        Some(range(6, 6)?),
        HistoryCapacity::default(),
    )?;
    let original = encode(&c, a.state().document())?;
    let mention = RichMention::new(
        RichMentionKind::parse_open("ticket")?,
        RichMentionId::try_new("t-7")?,
        RichMentionLabel::try_new("T-7")?,
    )
    .with_prefix(RichMentionPrefix::try_new("#")?);
    assert_eq!(
        a.insert_mention(&a.snapshot(), &range(4, 6)?, &mention)?,
        RichLocalOutcome::ContentCommitted
    );
    assert_eq!(
        encode(&c, a.state().document())?["children"][0]["children"],
        json!([
            run("Fix ", &[]),
            run("#T-7", &[format("ticket", "t-7", "T-7", Some("#"))]),
            run(" ", &[])
        ])
    );
    assert_eq!(a.undo_depth(), 1);
    a.undo(&a.snapshot())?;
    assert_eq!(encode(&c, a.state().document())?, original);
    // A V5 owner refuses a prefixed mention atomically.
    let old = context(5)?;
    let mut b = RichLocalSession::try_new(
        old.clone(),
        admit(&old, &raw)?,
        Some(range(6, 6)?),
        HistoryCapacity::default(),
    )?;
    assert!(b.insert_mention(&b.snapshot(), &range(4, 6)?, &mention).is_err());
    assert_eq!(b.undo_depth(), 0);
    Ok(())
}

#[test]
fn strict_mention_intent_requires_the_prefix_only_in_v6() -> Result {
    let (v6, v5) = (context(6)?, context(5)?);
    let m = decode_rich_mention(&v6, r#"{"kind":"team","id":"x-1","label":"Core","prefix":"+"}"#)?;
    assert_eq!(
        (m.kind().as_str(), m.prefix().map(RichMentionPrefix::as_str), m.text()),
        ("team", Some("+"), "+Core".to_owned())
    );
    for bad in [
        r#"{"kind":"user","id":"u","label":"Ann"}"#,
        r#"{"kind":"Team","id":"u","label":"Ann","prefix":"@"}"#,
        r#"{"kind":"team","id":"u","label":"Ann","prefix":"a"}"#,
        r#"{"kind":"team","id":"u","label":"Ann","prefix":""}"#,
        r#"{"kind":"team","id":"u","label":"Ann","prefix":"@@@@@"}"#,
    ] {
        assert!(decode_rich_mention(&v6, bad).is_err(), "{bad}");
    }
    assert!(
        decode_rich_mention(&v5, r#"{"kind":"user","id":"u","label":"Ann","prefix":"@"}"#).is_err()
    );
    assert!(decode_rich_mention(&v5, r#"{"kind":"team","id":"u","label":"Ann"}"#).is_err());
    // An explicit `null` prefix is refused in every language, never read as an absent prefix.
    for context in [&v5, &v6] {
        let null = r#"{"kind":"user","id":"u","label":"Ann","prefix":null}"#;
        assert!(decode_rich_mention(context, null).is_err());
    }
    assert_eq!(
        decode_rich_mention(&v5, r#"{"kind":"user","id":"u","label":"Ann"}"#)?.text(),
        "@Ann"
    );
    Ok(())
}
