//! Shared rich V6 mention kinds and prefixes: an open lowercase kind and a stored trigger prefix
//! ride the same whole-unit mention as V4, replicate, converge, undo as one step and replay
//! exactly from checkpoints. Shared V4 and V5 refuse a prefix and keep their exact journal bytes.
use breditor_collaboration::{
    anchor::Affinity,
    rich_replica::{
        RichReplica, SharedRichProfile,
        actions::MentionEntity,
        selection::{Selection, TextPoint},
    },
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const SCHEMA: &str = "example/shared-v6-mentions";
fn config(revision: u32) -> String {
    json!({"format":"breditor/shared-rich-profile","formatVersion":revision,"schema":{"name":SCHEMA,"version":1},"extensions":[]}).to_string()
}
fn profile(version: u32) -> Result<SharedRichProfile> {
    let c = config(version);
    Ok(match version {
        4 => SharedRichProfile::from_standard_configuration_json_v4(&c)?,
        5 => SharedRichProfile::from_standard_configuration_json_v5(&c)?,
        _ => SharedRichProfile::from_standard_configuration_json_v6(&c)?,
    })
}
fn root() -> Value {
    json!({"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"room"},"children":[
        {"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":"p"},"children":[
            {"kind":"text","text":"See #T for it","formats":[]}
        ]}
    ]})
}
fn source(p: &SharedRichProfile) -> String {
    json!({"format":"breditor/document","formatVersion":2,"schema":{"name":SCHEMA,"version":1},"schemaFingerprint":p.schema().fingerprint().to_string(),"root":root()}).to_string()
}
fn range(start: u32, end: u32) -> Selection {
    let point = |offset| TextPoint { block: "p".into(), offset, affinity: Affinity::After };
    Selection::TextRange { anchor: point(start), focus: point(end) }
}
fn runs(a: &RichReplica) -> Result<Vec<Value>> {
    let doc = serde_json::from_str::<Value>(a.document_json())?;
    Ok(doc["root"]["children"][0]["children"].as_array().cloned().unwrap_or_default())
}
fn input(mention: &Value) -> String {
    json!({"selection":range(4, 6),"mention":mention}).to_string()
}
fn ticket() -> Value {
    json!({"kind":"ticket","id":"t-7","label":"T-7","prefix":"#"})
}

#[test]
fn a_v6_mention_stores_an_open_kind_and_its_prefix_and_converges() -> Result {
    let p = profile(6)?;
    let mut a = p.create(&source(&p), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    let before = a.document_json().to_owned();
    assert!(a.insert_mention_json_guarded(&a.observe()?, &input(&ticket()))?);
    let runs_a = runs(&a)?;
    assert_eq!(runs_a[1]["text"], "#T-7");
    assert_eq!(
        runs_a[1]["formats"],
        json!([{"type":"breditor/mention","properties":{"breditor/mention-id":"t-7","breditor/mention-kind":"ticket","breditor/mention-label":"T-7","breditor/mention-prefix":"#"}}])
    );
    b.receive_frame(&a.update_frame()?)?;
    assert_eq!(a.document_json(), b.document_json());
    // Exact checkpoint replay keeps the prefix.
    let restored = p.restore("room", &a.checkpoint()?)?;
    assert_eq!(restored.document_json(), a.document_json());
    a.undo()?;
    assert_eq!(a.document_json(), before);
    a.redo()?;
    assert_eq!(runs(&a)?[1]["text"], "#T-7");
    Ok(())
}

#[test]
fn v6_refuses_a_missing_or_invalid_prefix_and_a_non_canonical_kind() -> Result {
    let p = profile(6)?;
    let mut a = p.create(&source(&p), "101".into())?;
    for mention in [
        json!({"kind":"ticket","id":"t-7","label":"T-7"}),
        json!({"kind":"ticket","id":"t-7","label":"T-7","prefix":""}),
        json!({"kind":"ticket","id":"t-7","label":"T-7","prefix":"# "}),
        json!({"kind":"ticket","id":"t-7","label":"T-7","prefix":"abc"}),
        json!({"kind":"Ticket","id":"t-7","label":"T-7","prefix":"#"}),
        json!({"kind":"9t","id":"t-7","label":"T-7","prefix":"#"}),
    ] {
        let before = a.checkpoint()?;
        assert!(
            a.insert_mention_json_guarded(&a.observe()?, &input(&mention)).is_err(),
            "{mention}"
        );
        assert_eq!(a.checkpoint()?, before);
    }
    Ok(())
}

#[test]
fn v4_and_v5_refuse_a_prefix_and_an_open_kind_and_keep_their_entity_bytes() -> Result {
    for version in [4, 5] {
        let p = profile(version)?;
        let mut a = p.create(&source(&p), "101".into())?;
        for mention in [
            ticket(),
            json!({"kind":"user","id":"u","label":"U","prefix":"@"}),
            json!({"kind":"ticket","id":"t","label":"T"}),
        ] {
            assert!(
                a.insert_mention_json_guarded(&a.observe()?, &input(&mention)).is_err(),
                "{version} {mention}"
            );
        }
        assert!(a.insert_mention_json_guarded(
            &a.observe()?,
            &input(&json!({"kind":"user","id":"u","label":"U"}))
        )?);
        assert_eq!(runs(&a)?[1]["text"], "@U");
    }
    // An explicit `null` prefix is refused, never read as an absent prefix.
    let null = json!({"kind":"user","id":"u","label":"U","prefix":null});
    assert!(serde_json::from_value::<MentionEntity>(null).is_err());
    let entity: MentionEntity =
        serde_json::from_value(json!({"kind":"user","id":"u","label":"U"}))?;
    assert_eq!(serde_json::to_value(&entity)?, json!({"kind":"user","id":"u","label":"U"}));
    Ok(())
}
