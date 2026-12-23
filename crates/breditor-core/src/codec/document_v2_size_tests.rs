use std::error::Error;

use super::DocumentV2SizeMemo;
use crate::{
    codec::DocumentJsonCodecV2,
    document::{Document, ElementNode, FormatSet, NodeRef, TextNode},
    schema::{CompiledSchema, DocumentLimits},
};

type TestResult = Result<(), Box<dyn Error>>;

fn paragraph(text: &str, strong: bool) -> String {
    let formats = if strong { r#"[{"type":"breditor/strong","properties":{}}]"# } else { "[]" };
    let text = serde_json::to_string(text).unwrap_or_default();
    format!(
        r#"{{"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{{}},"children":[{{"kind":"text","text":{text},"formats":{formats}}}]}}"#
    )
}

fn source(paragraphs: &[String]) -> Result<String, Box<dyn Error>> {
    let codec = DocumentJsonCodecV2::new(CompiledSchema::breditor_base());
    let v1 = format!(
        r#"{{"format":"breditor/document","formatVersion":1,"schema":{{"name":"breditor/base","version":1}},"root":{{"kind":"element","type":"breditor/document","entityId":null,"properties":{{}},"children":[{}]}}}}"#,
        paragraphs.join(",")
    );
    let document =
        crate::codec::DocumentJsonCodec::new(CompiledSchema::breditor_base()).decode(&v1)?;
    Ok(codec.encode(&document)?)
}

fn decode(json: &str) -> Result<Document, Box<dyn Error>> {
    Ok(DocumentJsonCodecV2::new(CompiledSchema::breditor_base()).decode(json)?)
}

fn encoded_len(document: &Document) -> Result<u64, Box<dyn Error>> {
    Ok(u64::try_from(
        DocumentJsonCodecV2::new(CompiledSchema::breditor_base()).encode(document)?.len(),
    )?)
}

/// A copy of `document` whose root children are `children`, sharing every node it reuses.
fn with_root_children(
    document: &Document,
    children: Vec<NodeRef>,
) -> Result<Document, Box<dyn Error>> {
    let root = document.root().as_element().ok_or("root element")?.try_with_children(children)?;
    Ok(Document::try_new(
        &CompiledSchema::breditor_base(),
        NodeRef::element(root),
        &DocumentLimits::default(),
    )?)
}

fn text_paragraph(
    document: &Document,
    index: usize,
    text: &str,
) -> Result<NodeRef, Box<dyn Error>> {
    let paragraph =
        document.root().as_element().ok_or("root")?.children().get(index).ok_or("child")?;
    let element: &ElementNode = paragraph.as_element().ok_or("paragraph")?;
    let leaf = TextNode::try_new(text.to_owned(), FormatSet::default())?;
    Ok(NodeRef::element(element.try_with_children(vec![NodeRef::text(leaf)])?))
}

#[test]
fn measures_exactly_the_codec_output_including_escapes() -> TestResult {
    let json = source(&[
        paragraph("plain", false),
        paragraph("quote \" slash \\ newline \n control \u{1} tab \t", true),
        paragraph("é 😀 \u{2028}", false),
    ])?;
    let document = decode(&json)?;
    assert_eq!(DocumentV2SizeMemo::default().measure(&document), u64::try_from(json.len())?);
    Ok(())
}

#[test]
fn incremental_measurements_match_a_full_encode_after_every_kind_of_change() -> TestResult {
    let paragraphs: Vec<String> =
        (0..12).map(|index| paragraph(&format!("paragraph {index}"), index % 3 == 0)).collect();
    let first = decode(&source(&paragraphs)?)?;
    let mut memo = DocumentV2SizeMemo::default();
    assert_eq!(memo.measure(&first), encoded_len(&first)?);

    let children = |document: &Document| -> Result<Vec<NodeRef>, Box<dyn Error>> {
        Ok(document.root().as_element().ok_or("root")?.children().to_vec())
    };

    // One leaf rewritten in place, with escapes that grow the encoding.
    let mut next = children(&first)?;
    next[4] = text_paragraph(&first, 4, "typed \" \u{1}")?;
    let typed = with_root_children(&first, next)?;
    assert_eq!(memo.measure(&typed), encoded_len(&typed)?);

    // A block inserted, then two removed, then the order reversed.
    let mut next = children(&typed)?;
    next.insert(7, text_paragraph(&typed, 2, "inserted")?);
    let inserted = with_root_children(&typed, next)?;
    assert_eq!(memo.measure(&inserted), encoded_len(&inserted)?);
    let mut next = children(&inserted)?;
    next.drain(0..2);
    let removed = with_root_children(&inserted, next)?;
    assert_eq!(memo.measure(&removed), encoded_len(&removed)?);
    let mut next = children(&removed)?;
    next.reverse();
    let reversed = with_root_children(&removed, next)?;
    assert_eq!(memo.measure(&reversed), encoded_len(&reversed)?);

    // Back to an earlier state (Undo), to one sharing nothing, and to a single block.
    assert_eq!(memo.measure(&typed), encoded_len(&typed)?);
    let unrelated = decode(&source(&[paragraph("unrelated", true)])?)?;
    assert_eq!(memo.measure(&unrelated), encoded_len(&unrelated)?);
    let single = with_root_children(&first, vec![text_paragraph(&first, 0, "x")?])?;
    assert_eq!(memo.measure(&single), encoded_len(&single)?);
    assert_eq!(memo.measure(&first), encoded_len(&first)?);
    Ok(())
}

#[test]
fn rebuilt_run_lists_are_counted_by_value_and_match_a_full_encode() -> TestResult {
    // One paragraph of alternating plain and strong runs (adjacent runs never merge).
    let runs: Vec<String> = (0..40)
        .map(|index| {
            let formats = if index % 2 == 1 {
                r#"[{"type":"breditor/strong","properties":{}}]"#
            } else {
                "[]"
            };
            format!(r#"{{"kind":"text","text":"run {index} \"q\"","formats":{formats}}}"#)
        })
        .collect();
    let long = format!(
        r#"{{"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{{}},"children":[{}]}}"#,
        runs.join(",")
    );
    let first = decode(&source(&[paragraph("before", false), long, paragraph("after", true)])?)?;
    let mut memo = DocumentV2SizeMemo::default();
    assert_eq!(memo.measure(&first), encoded_len(&first)?);

    let root = first.root().as_element().ok_or("root")?;
    let old_paragraph = root.children().get(1).ok_or("paragraph")?.as_element().ok_or("element")?;
    // Rebuild every run as a fresh allocation, as an edit that recomputes the run list does.
    let rebuilt =
        |edit: &dyn Fn(usize, &TextNode) -> Option<TextNode>| -> Result<Document, Box<dyn Error>> {
            let mut children = Vec::new();
            for (index, child) in old_paragraph.children().iter().enumerate() {
                let text = child.as_text().ok_or("run")?;
                if let Some(next) = edit(index, text) {
                    children.push(NodeRef::text(next));
                }
            }
            let paragraph = NodeRef::element(old_paragraph.try_with_children(children)?);
            let mut blocks = root.children().to_vec();
            blocks[1] = paragraph;
            with_root_children(&first, blocks)
        };
    let copy = |text: &TextNode| TextNode::try_new(text.text().to_owned(), text.formats().clone());

    // Typing in the first run: only that run differs by value.
    let typed = rebuilt(&|index, text| {
        Some(if index == 0 {
            TextNode::try_new(format!("x\u{1}{}", text.text()), text.formats().clone()).ok()?
        } else {
            copy(text).ok()?
        })
    })?;
    assert_eq!(memo.measure(&typed), encoded_len(&typed)?);
    // An unchanged rebuild, then a run in the middle that grows.
    let same = rebuilt(&|_, text| copy(text).ok())?;
    assert_eq!(memo.measure(&same), encoded_len(&same)?);
    let reformatted = rebuilt(&|index, text| {
        Some(if index == 21 {
            TextNode::try_new(format!("{}é\n", text.text()), text.formats().clone()).ok()?
        } else {
            copy(text).ok()?
        })
    })?;
    assert_eq!(memo.measure(&reformatted), encoded_len(&reformatted)?);
    // Runs removed from the end, then back to the first document (Undo).
    let shortened = rebuilt(&|index, text| (index < 30).then(|| copy(text).ok()).flatten())?;
    assert_eq!(memo.measure(&shortened), encoded_len(&shortened)?);
    assert_eq!(memo.measure(&first), encoded_len(&first)?);
    Ok(())
}
