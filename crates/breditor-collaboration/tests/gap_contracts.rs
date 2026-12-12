//! Shared gap cursor (docs/RICH_GAP_CURSOR.md): insertion at a gap is one writer-local
//! history step, typing there joins typing-v1, and concurrent insertions converge.
use breditor_collaboration::{
    anchor::Affinity,
    rich_replica::{
        ClipboardNamespace, PasteTarget, RichReplica, SharedRichProfile,
        selection::{FlowParentTarget, Selection, TextPoint},
    },
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn caret(block: &str, offset: u32) -> Selection {
    let p = TextPoint { block: block.into(), offset, affinity: Affinity::After };
    Selection::TextRange { anchor: p.clone(), focus: p }
}
/// The gap at the document's end, after the fixture's table.
fn end_gap() -> Selection {
    Selection::Gap { parent: FlowParentTarget::Document, before: None }
}
fn setup() -> Result<(RichReplica, RichReplica)> {
    let config=json!({"format":"breditor/shared-rich-profile","formatVersion":1,"schema":{"name":"example/shared-gap","version":1},"extensions":[]}).to_string();
    let profile = SharedRichProfile::from_configuration_json(&config)?;
    let mut root: Value = serde_json::from_str(include_str!(
        "../../breditor-core/tests/fixtures/rich-local-root.json"
    ))?;
    root["children"].as_array_mut().ok_or("children")?.insert(
        0,
        json!({"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":"before"},"children":[{"kind":"text","text":"ab","formats":[]}]}),
    );
    let input=json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/shared-gap","version":1},"schemaFingerprint":profile.schema().fingerprint().to_string(),"root":root}).to_string();
    let a = profile.create(&input, "101".into())?;
    let b = profile.join_frame("room".into(), "202".into(), &a.update_frame()?)?;
    Ok((a, b))
}
fn children(a: &RichReplica) -> Result<Vec<Value>> {
    let document: Value = serde_json::from_str(a.document_json())?;
    Ok(document["root"]["children"].as_array().ok_or("root children")?.clone())
}
fn ids(a: &RichReplica) -> Result<Vec<String>> {
    Ok(children(a)?
        .iter()
        .map(|n| n["properties"]["breditor/block-id"].as_str().unwrap_or_default().to_owned())
        .collect())
}

#[test]
fn typing_at_a_gap_joins_typing_v1_so_one_undo_removes_paragraph_and_run() -> Result {
    let (mut a, _) = setup()?;
    a.enable_typing_history_guarded(&a.observe()?)?;
    let original = a.document_json().to_owned();
    a.set_selection(Some(&end_gap()))?;
    assert!(!a.insert_typing_text_at_gap_guarded(&a.observe()?, "fresh", "", 100)?);
    assert!(a.insert_typing_text_at_gap_guarded(&a.observe()?, "fresh", "H", 100)?);
    a.insert_typing_text_guarded(&a.observe()?, "i", 200)?;
    assert_eq!(ids(&a)?.last().map(String::as_str), Some("fresh"));
    assert_eq!(a.selection()?, Some(caret("fresh", 2)));
    a.undo()?;
    assert_eq!(a.document_json(), original);
    Ok(())
}

#[test]
fn an_inline_paste_at_a_gap_is_one_fresh_paragraph_and_one_undo_step() -> Result {
    let (mut a, _) = setup()?;
    let original = a.document_json().to_owned();
    a.set_selection(Some(&Selection::TextRange {
        anchor: TextPoint { block: "before".into(), offset: 0, affinity: Affinity::After },
        focus: TextPoint { block: "before".into(), offset: 1, affinity: Affinity::After },
    }))?;
    let clipboard = a.copy_clipboard_guarded(&a.observe()?)?.ok_or("clipboard")?;
    a.set_selection(Some(&end_gap()))?;
    a.paste_clipboard_guarded(
        &a.observe()?,
        &clipboard.rich_json,
        PasteTarget::Gap { paragraph: "pasted".into() },
        &mut ClipboardNamespace::try_new("gap-paste")?,
    )?;
    let last = children(&a)?.last().cloned().ok_or("last")?;
    assert_eq!(last["properties"]["breditor/block-id"], "pasted");
    assert_eq!(last["children"][0]["text"], "a");
    assert_eq!(a.selection()?, Some(caret("pasted", 1)));
    a.undo()?;
    assert_eq!(a.document_json(), original);
    Ok(())
}

#[test]
fn plain_lines_at_a_gap_are_one_paragraph_each_in_one_undo_step() -> Result {
    let (mut a, _) = setup()?;
    let original = a.document_json().to_owned();
    a.set_selection(Some(&end_gap()))?;
    let three = ["l1".to_owned(), "l2".to_owned(), "l3".to_owned()];
    assert!(a.insert_lines_at_gap_guarded(&a.observe()?, &three[..2], "x\ny\r\nz").is_err());
    assert!(
        a.insert_lines_at_gap_guarded(&a.observe()?, &["l1".into(), "l1".into(), "l3".into()], "x\ny\nz")
            .is_err()
    );
    assert_eq!(a.document_json(), original);
    a.insert_lines_at_gap_guarded(&a.observe()?, &three, "x\ny\r\nz")?;
    assert_eq!(ids(&a)?[2..], ["l1", "l2", "l3"]);
    assert_eq!(a.selection()?, Some(caret("l3", 1)));
    a.undo()?;
    assert_eq!(a.document_json(), original);
    Ok(())
}

#[test]
fn two_writers_inserting_at_the_same_gap_converge_with_both_paragraphs() -> Result {
    let (mut a, mut b) = setup()?;
    a.set_selection(Some(&end_gap()))?;
    b.set_selection(Some(&end_gap()))?;
    a.insert_text_at_gap_guarded(&a.observe()?, "from-a", "A")?;
    b.insert_text_at_gap_guarded(&b.observe()?, "from-b", "B")?;
    let x = a.update_frame()?;
    let y = b.update_frame()?;
    a.receive_frame(&y)?;
    b.receive_frame(&x)?;
    assert_eq!(a.document_json(), b.document_json());
    let after = ids(&a)?;
    assert!(after.contains(&"from-a".to_owned()) && after.contains(&"from-b".to_owned()));
    // Each writer keeps its own caret in its own paragraph.
    assert_eq!(a.selection()?, Some(caret("from-a", 1)));
    assert_eq!(b.selection()?, Some(caret("from-b", 1)));
    Ok(())
}
