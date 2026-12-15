//! Shared rich V6 cross-references under `crossReferences: "targets-v1"`
//! (`docs/RICH_LANGUAGE_V6.md` slice 20): bookmark, heading, note and caption targets with the
//! text, number, page and relative displays. The profile has its own fingerprint; the
//! `headings-v1` profile keeps refusing every other target and display.
#![allow(clippy::needless_pass_by_value)]
use breditor_collaboration::{
    anchor::Affinity,
    rich_replica::{
        Command, RichReplica, SharedRichProfile,
        actions::{CrossReferenceEdit, InsertText, RenameBookmark, UpdateCrossReferences},
        selection::TextPoint,
    },
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const SCHEMA: &str = "example/shared-v6-cross-reference-targets";
fn configuration(option: Option<&str>) -> String {
    let mut c = json!({"format":"breditor/shared-rich-profile","formatVersion":6,"schema":{"name":SCHEMA,"version":1},"extensions":[]});
    if let Some(option) = option {
        c["crossReferences"] = json!(option);
    }
    c.to_string()
}
fn profile(option: &str) -> Result<SharedRichProfile> {
    Ok(SharedRichProfile::from_standard_configuration_json_v6(&configuration(Some(option)))?)
}
fn text(value: &str) -> Value {
    json!({"kind":"text","text":value,"formats":[]})
}
fn element(kind: &str, properties: Value, children: Vec<Value>) -> Value {
    json!({"kind":"element","type":format!("breditor/{kind}"),"entityId":null,"properties":properties,"children":children})
}
fn paragraph(id: &str, children: Vec<Value>) -> Value {
    element("paragraph", json!({"breditor/block-id":id}), children)
}
fn table() -> Value {
    let cell = |row: &str, column: &str| {
        element(
            "table-cell",
            json!({"breditor/block-id":format!("cell-{row}-{column}"),"breditor/column-id":column,"breditor/header":false}),
            vec![paragraph(&format!("p-{row}-{column}"), vec![text(&format!("{row}{column}"))])],
        )
    };
    let row = |id: &str| {
        element(
            "table-row",
            json!({"breditor/block-id":format!("row-{id}"),"breditor/row-id":id}),
            vec![cell(id, "c1"), cell(id, "c2")],
        )
    };
    element(
        "table",
        json!({"breditor/block-id":"table","breditor/table-id":"t","breditor/columns":[{"id":"c1","width":160},{"id":"c2","width":160}],"breditor/merges":[],"breditor/retracted-merges":[]}),
        vec![row("r1"), row("r2"), paragraph("cap", vec![text("Sales figures")])],
    )
}
/// `[h1 (bookmark intro), p0 (inline anchor spot), p (note fn1), table (caption), h2, r, notes]`.
fn source(p: &SharedRichProfile) -> String {
    let anchor = json!({"type":"breditor/bookmark-anchor","properties":{"breditor/name":"spot"}});
    let note = json!({"type":"breditor/note-reference","properties":{"breditor/note-id":"fn1","breditor/note-kind":1}});
    let root = element(
        "document",
        json!({"breditor/document-id":"room"}),
        vec![
            element(
                "heading",
                json!({"breditor/block-id":"h1","breditor/level":1,"breditor/bookmark":"intro"}),
                vec![text("Intro")],
            ),
            paragraph(
                "p0",
                vec![text("Lead "), json!({"kind":"text","text":"Body","formats":[anchor]})],
            ),
            paragraph("p", vec![text("Claim"), json!({"kind":"text","text":"*","formats":[note]})]),
            table(),
            element(
                "heading",
                json!({"breditor/block-id":"h2","breditor/level":1}),
                vec![text("Method")],
            ),
            paragraph("r", vec![text("Refs: ")]),
            element(
                "notes",
                json!({"breditor/block-id":"breditor-notes"}),
                vec![element(
                    "note",
                    json!({"breditor/block-id":"note-fn1","breditor/note-id":"fn1","breditor/note-kind":1}),
                    vec![paragraph("fn1-body", vec![text("Footnote body")])],
                )],
            ),
        ],
    );
    json!({"format":"breditor/document","formatVersion":2,"schema":{"name":SCHEMA,"version":1},"schemaFingerprint":p.schema().fingerprint().to_string(),"root":root}).to_string()
}
fn root(a: &RichReplica) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(a.document_json())?["root"].clone())
}
fn sync(a: &mut RichReplica, b: &mut RichReplica) -> Result {
    let (x, y) = (a.update_frame()?, b.update_frame()?);
    a.receive_frame(&y)?;
    b.receive_frame(&x)?;
    assert_eq!(a.document_json(), b.document_json());
    Ok(())
}
fn edit(block: &str, offset: u32, target: &str, display: i64) -> CrossReferenceEdit {
    let point = TextPoint { block: block.into(), offset, affinity: Affinity::After };
    CrossReferenceEdit { anchor: point.clone(), focus: point, target: target.into(), display }
}
fn insert(block: &str, offset: u32, target: &str, display: i64) -> Command {
    Command::InsertCrossReference(edit(block, offset, target, display))
}
/// The `(target, display, cached)` of every cross-reference run in one block.
fn references(doc: &Value, index: usize) -> Vec<(String, i64, String)> {
    doc["children"][index]["children"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|run| {
            let format = run["formats"]
                .as_array()?
                .iter()
                .find(|format| format["type"] == "breditor/cross-reference")?;
            let properties = &format["properties"];
            assert_eq!(run["text"], properties["breditor/xref-cached"]);
            Some((
                properties["breditor/xref-target"].as_str()?.to_owned(),
                properties["breditor/xref-display"].as_i64()?,
                properties["breditor/xref-cached"].as_str()?.to_owned(),
            ))
        })
        .collect()
}
fn expect(target: &str, display: i64, cached: &str) -> (String, i64, String) {
    (target.into(), display, cached.into())
}

#[test]
fn targets_v1_is_its_own_profile_and_headings_v1_stays_narrow() -> Result {
    let targets = profile("targets-v1")?;
    let headings = profile("headings-v1")?;
    let stock = SharedRichProfile::from_standard_configuration_json_v6(&configuration(None))?;
    let fingerprints =
        [&targets, &headings, &stock].map(|profile| profile.schema().fingerprint().to_string());
    assert_ne!(fingerprints[0], fingerprints[1]);
    assert_ne!(fingerprints[0], fingerprints[2]);
    let descriptor: Value = serde_json::from_str(&targets.descriptor_json())?;
    assert_eq!(descriptor["crossReferenceVersion"], 2);
    assert_eq!(descriptor["modelVersion"], 16);
    let a = targets.create(&source(&targets), "101".into())?;
    let owner: Value = serde_json::from_str(&a.descriptor_json())?;
    assert_eq!(owner["crossReferenceVersion"], 2);
    // The heading-only room refuses every other target and the page and relative displays.
    let mut h = headings.create(&source(&headings), "101".into())?;
    for command in [
        insert("r", 6, "bookmark:intro", 1),
        insert("r", 6, "note:fn1", 1),
        insert("r", 6, "caption:table", 1),
        insert("r", 6, "heading:h1", 3),
        insert("r", 6, "heading:h1", 4),
    ] {
        assert!(h.apply(vec![command]).is_err());
    }
    assert!(h.apply(vec![insert("r", 6, "heading:h1", 2)])?);
    // Journals never cross the two grammars.
    assert!(headings.restore("room", &a.checkpoint()?).is_err());
    assert!(targets.restore("room", &h.checkpoint()?).is_err());
    Ok(())
}

#[test]
fn every_target_and_display_resolves_replicates_and_refreshes() -> Result {
    let p = profile("targets-v1")?;
    let mut a = p.create(&source(&p), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    let before = a.document_json().to_owned();
    let mut offset = 6;
    let mut expected = Vec::new();
    for (target, display, value) in [
        ("bookmark:intro", 1, "Intro"),
        ("bookmark:spot", 1, "Body"),
        ("bookmark:spot", 2, "1"),
        ("note:fn1", 1, "Footnote body"),
        ("note:fn1", 2, "1"),
        ("caption:table", 1, "Sales figures"),
        ("caption:table", 2, "1"),
        ("heading:h2", 4, "above"),
        ("caption:table", 3, "?"),
    ] {
        assert!(a.apply(vec![insert("r", offset, target, display)])?, "{target} {display}");
        offset += u32::try_from(value.len())?;
        expected.push(expect(target, display, value));
    }
    // A reference before its target reads "below".
    assert!(b.apply(vec![insert("p0", 0, "heading:h2", 4)])?);
    sync(&mut a, &mut b)?;
    assert_eq!(references(&root(&b)?, 5), expected);
    assert_eq!(references(&root(&b)?, 1), vec![expect("heading:h2", 4, "below")]);
    // Absent targets and targets without a value for the display are refused.
    for command in [
        insert("r", 0, "bookmark:absent", 1),
        insert("r", 0, "note:absent", 1),
        insert("r", 0, "caption:h1", 1),
        insert("r", 0, "caption:absent", 2),
        insert("r", 0, "heading:h1", 5),
        insert("r", 0, "figure:table", 1),
    ] {
        assert!(a.apply(vec![command]).is_err());
    }
    // Edit the caption and the bookmarked heading: their text references go stale.
    assert!(b.apply(vec![Command::InsertText(InsertText {
        block: "cap".into(),
        offset: 0,
        text: "Q1 ".into()
    })])?);
    assert!(b.apply(vec![Command::InsertText(InsertText {
        block: "h1".into(),
        offset: 5,
        text: "duction".into()
    })])?);
    sync(&mut a, &mut b)?;
    let edited = a.document_json().to_owned();
    assert!(a.apply(vec![Command::UpdateCrossReferences(UpdateCrossReferences {})])?);
    sync(&mut a, &mut b)?;
    expected[0] = expect("bookmark:intro", 1, "Introduction");
    expected[5] = expect("caption:table", 1, "Q1 Sales figures");
    assert_eq!(references(&root(&b)?, 5), expected, "the page keeps its cache");
    // Nothing is stale now: a second update authors no step.
    assert!(!a.apply(vec![Command::UpdateCrossReferences(UpdateCrossReferences {})])?);
    // One writer group: a single undo restores every refreshed unit.
    assert!(a.undo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(a.document_json(), edited);
    // Journals replay exactly.
    let restored = p.restore("room", &a.checkpoint()?)?;
    assert_eq!(restored.document_json(), a.document_json());
    assert_ne!(a.document_json(), before);
    Ok(())
}

#[test]
fn renaming_a_bookmark_retargets_its_references_in_the_same_group() -> Result {
    let p = profile("targets-v1")?;
    let mut a = p.create(&source(&p), "101".into())?;
    let mut b = p.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    assert!(a.apply(vec![insert("r", 6, "bookmark:intro", 1)])?);
    assert!(a.apply(vec![insert("r", 11, "bookmark:spot", 2)])?);
    assert!(a.apply(vec![insert("r", 12, "bookmark:intro", 4)])?);
    sync(&mut a, &mut b)?;
    let before = a.document_json().to_owned();
    for (from, to) in [("intro", "start"), ("spot", "place")] {
        assert!(b.apply(vec![Command::RenameBookmark(RenameBookmark {
            from: from.into(),
            to: to.into()
        })])?);
    }
    sync(&mut a, &mut b)?;
    assert_eq!(
        references(&root(&a)?, 5),
        vec![
            expect("bookmark:start", 1, "Intro"),
            expect("bookmark:place", 2, "1"),
            expect("bookmark:start", 4, "above"),
        ]
    );
    assert!(!a.apply(vec![Command::UpdateCrossReferences(UpdateCrossReferences {})])?);
    assert!(b.undo()?);
    assert!(b.undo()?);
    sync(&mut a, &mut b)?;
    assert_eq!(a.document_json(), before);
    Ok(())
}
