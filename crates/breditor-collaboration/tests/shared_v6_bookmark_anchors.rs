//! Shared rich V6 inline bookmarks: a `breditor/bookmark-anchor` replicates as inline
//! data, a rename rewrites every stretch and every `#name` link in one group, and a block
//! bookmark can never take an inline anchor's name.
use breditor_collaboration::rich_replica::{
    Command, SharedRichProfile,
    actions::{RenameBookmark, SetBookmark},
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const SCHEMA: &str = "example/shared-v6-anchors";
fn profile() -> Result<SharedRichProfile> {
    let config = json!({"format":"breditor/shared-rich-profile","formatVersion":6,"schema":{"name":SCHEMA,"version":1},"extensions":[]}).to_string();
    Ok(SharedRichProfile::from_standard_configuration_json_v6(&config)?)
}
fn source(p: &SharedRichProfile) -> String {
    let anchor = json!({"type":"breditor/bookmark-anchor","properties":{"breditor/name":"terms"}});
    let link = json!({"type":"breditor-inline/link","properties":{"breditor-inline/href":"#terms","breditor-inline/new-window":false}});
    let root = json!({"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"room"},"children":[
        {"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":"p"},"children":[
            {"kind":"text","text":"See the ","formats":[]},{"kind":"text","text":"clause","formats":[anchor]},{"kind":"text","text":" below.","formats":[]}
        ]},
        {"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":"q"},"children":[
            {"kind":"text","text":"Read ","formats":[]},{"kind":"text","text":"it","formats":[link]}
        ]}
    ]});
    json!({"format":"breditor/document","formatVersion":2,"schema":{"name":SCHEMA,"version":1},"schemaFingerprint":p.schema().fingerprint().to_string(),"root":root}).to_string()
}

#[test]
fn a_shared_rename_rewrites_the_anchor_and_its_links_and_replicates() -> Result {
    let p = profile()?;
    let mut a = p.create(&source(&p), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    let descriptor: Value = serde_json::from_str(&p.descriptor_json())?;
    assert_eq!(descriptor["inlineBookmarkVersion"], 1);
    // A block bookmark may not take the inline anchor's name.
    assert!(
        a.apply(vec![Command::SetBookmark(SetBookmark {
            block: "q".into(),
            name: Some("terms".into())
        })])
        .is_err()
    );
    assert!(a.apply(vec![Command::RenameBookmark(RenameBookmark {
        from: "terms".into(),
        to: "scope".into()
    })])?);
    b.receive_frame(&a.update_frame()?)?;
    for document in [a.document_json(), b.document_json()] {
        assert!(
            document.contains(r#""breditor/name":"scope""#) && document.contains("#scope"),
            "{document}"
        );
        assert!(!document.contains("terms"), "{document}");
    }
    Ok(())
}
