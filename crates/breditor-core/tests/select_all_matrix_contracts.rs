//! Select All matrix (`docs/SELECT_ALL.md`): delete, replace (typing and paste) and format a
//! whole document containing nested lists, captioned tables, images, footnote anchors,
//! mentions, rules, page breaks and code, through native document scope and through full
//! keyboard ranges in both directions. Each edit is one Undo step that restores the exact
//! document and selection.
#![cfg(feature = "experimental-rich-content")]
#[path = "support/select_all_matrix.rs"]
mod matrix;
use breditor_core::{
    codec::DocumentJsonCodecV2,
    document::{Format, FormatSet, PropertyMap, TextFragment, TextRun},
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, RichBlockAlignment, RichBlockLayoutPatch, RichDocument, RichLayoutChange,
        RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichSelectionCoverage,
        RichSelectionFormatChange, RichSelectionKind, RichTextPoint, actions::RichActionError,
        footnote_extension_v1, standard_inline_extension_v1,
    },
    schema::{CompiledSchema, DocumentLimits, SchemaId, SchemaVersion},
    session::HistoryCapacity,
    state::EditorContext,
};
use matrix::{Doc, docs, elements, expected_range_delete, outline, runs, without_strong};
use serde_json::Value;
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn context() -> Result<EditorContext> {
    let id = SchemaId::new(QualifiedName::try_new(matrix::SCHEMA)?, SchemaVersion::try_new(1)?);
    let extensions = ExtensionSet::try_new(
        vec![standard_inline_extension_v1(), footnote_extension_v1()],
        ExtensionLimits::default(),
    )?;
    Ok(EditorContext::new(
        CompiledSchema::try_compile_rich_content_profile_v4(id, &extensions)?,
        DocumentLimits::default(),
    ))
}
fn setup(doc: &Doc) -> Result<(EditorContext, RichLocalSession)> {
    let c = context()?;
    let input = matrix::source(&c.schema().fingerprint().to_string(), &doc.children);
    let d = RichDocument::try_admit(
        c.schema(),
        DocumentJsonCodecV2::new(c.schema().clone()).decode(&input)?,
        c.limits(),
    )?;
    let s = RichLocalSession::try_new(c.clone(), d, None, HistoryCapacity::try_new(100)?)?;
    Ok((c, s))
}
fn root(c: &EditorContext, s: &RichLocalSession) -> Result<Value> {
    let encoded =
        DocumentJsonCodecV2::new(c.schema().clone()).encode(s.state().document().document())?;
    Ok(serde_json::from_str::<Value>(&encoded)?["root"].clone())
}
fn selection(s: &RichLocalSession) -> Option<RichSelectionKind> {
    s.state().selection().map(|x| x.kind().clone())
}
fn caret(block: &str, offset: u64) -> Result<RichSelectionKind> {
    let p =
        RichTextPoint::new(BlockId::try_new(block)?, TextOffset::try_new(offset)?, Affinity::After);
    Ok(RichSelectionKind::TextRange { anchor: p.clone(), focus: p })
}
/// Forward or backward range from the first text position to the last one (Ctrl+Home then
/// Shift+Ctrl+End, or Ctrl+End then Shift+Ctrl+Home).
fn full_range(s: &RichLocalSession, backward: bool) -> Result<RichSelectionKind> {
    let coverage = RichSelectionCoverage::document(s.state().document())?;
    let (first, last) =
        (coverage.text().first().ok_or("first text")?, coverage.text().last().ok_or("last")?);
    let start = RichTextPoint::new(first.block().clone(), first.start(), Affinity::After);
    let end = RichTextPoint::new(last.block().clone(), last.end(), Affinity::After);
    let (anchor, focus) = if backward { (end, start) } else { (start, end) };
    Ok(RichSelectionKind::TextRange { anchor, focus })
}
fn fragment(text: &str) -> Result<TextFragment> {
    Ok(if text.is_empty() {
        TextFragment::empty()
    } else {
        TextFragment::from(TextRun::try_new(text, FormatSet::default())?)
    })
}
fn floors(s: &RichLocalSession, inserted: &TextFragment) -> Result<Vec<BlockId>> {
    let count = s.plan_general_selection_text(&s.snapshot(), inserted)?.empty_blocks().len();
    Ok((0..count)
        .map(|n| BlockId::try_new(format!("floor-{n}")))
        .collect::<std::result::Result<Vec<_>, _>>()?)
}
fn bold() -> Result<[RichSelectionFormatChange; 1]> {
    let strong = Format::new(QualifiedName::try_new("breditor/strong")?, PropertyMap::default());
    Ok([RichSelectionFormatChange::Set(strong)])
}
fn center() -> Result<RichBlockLayoutPatch> {
    Ok(RichBlockLayoutPatch::try_new(
        RichLayoutChange::Set(RichBlockAlignment::Center),
        RichLayoutChange::Keep,
        RichLayoutChange::Keep,
        RichLayoutChange::Keep,
    )?)
}
/// One Undo restores the exact source tree and selection; Redo the exact result.
fn assert_one_exact_step(
    c: &EditorContext,
    s: &mut RichLocalSession,
    before: &Value,
    before_selection: Option<&RichSelectionKind>,
) -> Result {
    let (after, after_selection) = (root(c, s)?, selection(s));
    assert_eq!((s.undo_depth(), s.redo_depth()), (1, 0));
    s.undo(&s.snapshot())?;
    assert_eq!(&root(c, s)?, before);
    assert_eq!(selection(s).as_ref(), before_selection);
    assert_eq!((s.undo_depth(), s.redo_depth()), (0, 1));
    s.redo(&s.snapshot())?;
    assert_eq!(root(c, s)?, after);
    assert_eq!(selection(s), after_selection);
    Ok(())
}
/// Code cannot carry inline formats: the exact typed refusal, not some other failure.
fn code_refusal(result: &std::result::Result<RichLocalOutcome, RichLocalSessionError>) -> bool {
    matches!(result, Err(RichLocalSessionError::Action(RichActionError::TextTarget)))
}
const TEXT_BLOCKS: [&str; 3] = ["breditor/paragraph", "breditor/heading", "breditor/code-block"];

#[test]
fn select_all_then_delete_type_or_paste_leaves_exactly_one_plain_paragraph() -> Result {
    // (inserted text, natural first-key typing): delete, one typed key, a multi-line paste.
    for (text, typing) in [("", false), ("x", true), ("Pasted 🙂\nlines", false)] {
        for doc in docs() {
            let (c, mut s) = setup(&doc)?;
            if typing {
                s.enable_typing_history(&s.snapshot())?;
            }
            assert_eq!(s.select_document(&s.snapshot())?, RichLocalOutcome::SelectionOnly);
            let (before, before_selection) = (root(&c, &s)?, selection(&s));
            assert_eq!(before_selection, Some(RichSelectionKind::Document));
            let fresh = BlockId::try_new("fresh")?;
            let outcome = if typing {
                s.replace_document_typing_text(&s.snapshot(), &fresh, text, 10)?
            } else {
                s.replace_document_plain_text(&s.snapshot(), &fresh, text)?
            };
            assert_eq!(outcome, RichLocalOutcome::ContentCommitted, "{}", doc.name);
            let expected = if text.is_empty() {
                "document#[paragraph#fresh[]]".to_owned()
            } else {
                format!("document#[paragraph#fresh[{text:?}]]")
            };
            assert_eq!(outline(&root(&c, &s)?), expected, "{}", doc.name);
            let length = u64::try_from(text.encode_utf16().count())?;
            assert_eq!(selection(&s), Some(caret("fresh", length)?), "{}", doc.name);
            assert_one_exact_step(&c, &mut s, &before, before_selection.as_ref())?;
        }
    }
    Ok(())
}

#[test]
fn select_all_bold_formats_every_text_run_keeps_atoms_and_refuses_code_atomically() -> Result {
    for doc in docs() {
        let (c, mut s) = setup(&doc)?;
        s.select_document(&s.snapshot())?;
        let (before, before_selection) = (root(&c, &s)?, selection(&s));
        let result = s.change_selection_formats(&s.snapshot(), &bold()?);
        if doc.code {
            // Code forbids inline formats: the whole request refuses rather than skipping code.
            assert!(code_refusal(&result), "{}: {result:?}", doc.name);
            assert_eq!((root(&c, &s)?, selection(&s)), (before, before_selection));
            assert_eq!((s.undo_depth(), s.redo_depth()), (0, 0));
            continue;
        }
        assert_eq!(result?, RichLocalOutcome::ContentCommitted, "{}", doc.name);
        let after = root(&c, &s)?;
        let mut text = Vec::new();
        runs(&after, &mut text);
        assert!(!text.is_empty());
        for run in &text {
            let formats = run["formats"].as_array().ok_or("formats")?;
            assert!(formats.iter().any(|f| f["type"] == "breditor/strong"), "{}: {run}", doc.name);
        }
        // Only formats changed: atoms, entities, captions and structure are untouched.
        assert_eq!(without_strong(&after), before, "{}", doc.name);
        assert_eq!(selection(&s), Some(RichSelectionKind::Document));
        assert_one_exact_step(&c, &mut s, &before, before_selection.as_ref())?;
    }
    Ok(())
}

#[test]
fn select_all_block_layout_reaches_every_text_block_including_code_and_no_atom() -> Result {
    for doc in docs() {
        let (c, mut s) = setup(&doc)?;
        s.select_document(&s.snapshot())?;
        let (before, before_selection) = (root(&c, &s)?, selection(&s));
        let outcome = s.change_selection_layout(&s.snapshot(), &center()?)?;
        assert_eq!(outcome, RichLocalOutcome::ContentCommitted);
        let mut nodes = Vec::new();
        elements(&root(&c, &s)?, &mut nodes);
        for node in &nodes {
            let text_block = TEXT_BLOCKS.contains(&node["type"].as_str().unwrap_or(""));
            let aligned = node["properties"].get("breditor/block-align").is_some();
            assert_eq!(aligned, text_block, "{}: {}", doc.name, node["type"]);
        }
        assert_eq!(selection(&s), Some(RichSelectionKind::Document));
        assert_one_exact_step(&c, &mut s, &before, before_selection.as_ref())?;
    }
    Ok(())
}

#[test]
fn full_keyboard_ranges_edit_identically_in_both_directions_and_undo_restores_direction() -> Result
{
    for doc in docs() {
        for text in ["", "x"] {
            let mut results = Vec::new();
            for backward in [false, true] {
                let (c, mut s) = setup(&doc)?;
                let range = full_range(&s, backward)?;
                s.set_selection(&s.snapshot(), Some(range.clone()))?;
                let before = root(&c, &s)?;
                let inserted = fragment(text)?;
                let ids = floors(&s, &inserted)?;
                let outcome = s.replace_general_selection_text(&s.snapshot(), &inserted, &ids)?;
                assert_eq!(outcome, RichLocalOutcome::ContentCommitted);
                results.push((outline(&root(&c, &s)?), selection(&s)));
                // Undo restores the exact range direction, not a normalized forward range.
                assert_one_exact_step(&c, &mut s, &before, Some(&range))?;
            }
            assert_eq!(results[0], results[1], "{} {text:?}", doc.name);
            if let Some(expected) = expected_range_delete(doc.name) {
                let expected = if text.is_empty() {
                    expected.to_owned()
                } else {
                    expected.replacen("[]", &format!("[{text:?}]"), 1)
                };
                assert_eq!(results[0].0, expected, "{}", doc.name);
            }
        }
    }
    Ok(())
}

#[test]
fn full_keyboard_range_formatting_equals_select_all_formatting_in_both_directions() -> Result {
    for doc in docs() {
        let (c, mut whole) = setup(&doc)?;
        whole.select_document(&whole.snapshot())?;
        let expected = match whole.change_selection_formats(&whole.snapshot(), &bold()?) {
            Ok(_) => Some(root(&c, &whole)?),
            Err(_) => None,
        };
        assert_eq!(expected.is_none(), doc.code, "{}", doc.name);
        for backward in [false, true] {
            let (c, mut s) = setup(&doc)?;
            let range = full_range(&s, backward)?;
            s.set_selection(&s.snapshot(), Some(range.clone()))?;
            let before = root(&c, &s)?;
            let result = s.change_selection_formats(&s.snapshot(), &bold()?);
            let Some(expected) = &expected else {
                assert!(code_refusal(&result), "{}: {result:?}", doc.name);
                assert_eq!(root(&c, &s)?, before);
                continue;
            };
            result?;
            assert_eq!(&root(&c, &s)?, expected, "{}", doc.name);
            // A range keeps its exact direction after formatting.
            assert_eq!(selection(&s), Some(range.clone()));
            assert_one_exact_step(&c, &mut s, &before, Some(&range))?;
        }
    }
    Ok(())
}

#[test]
fn keyboard_ranges_keep_unselected_edge_atoms_that_select_all_removes() -> Result {
    let doc = docs().into_iter().find(|d| !d.text_edges).ok_or("atom-edge document")?;
    let (c, mut s) = setup(&doc)?;
    s.set_selection(&s.snapshot(), Some(full_range(&s, true)?))?;
    let ids = floors(&s, &TextFragment::empty())?;
    s.replace_general_selection_text(&s.snapshot(), &TextFragment::empty(), &ids)?;
    let after = outline(&root(&c, &s)?);
    // The leading image and trailing rule lie outside the text endpoints.
    assert!(after.starts_with("document#[image#img1[]"), "{after}");
    assert!(after.ends_with("horizontal-rule#rule[]]"), "{after}");
    let (c, mut s) = setup(&doc)?;
    s.select_document(&s.snapshot())?;
    s.replace_document_plain_text(&s.snapshot(), &BlockId::try_new("fresh")?, "")?;
    assert_eq!(outline(&root(&c, &s)?), "document#[paragraph#fresh[]]");
    Ok(())
}

#[test]
fn full_keyboard_range_block_layout_equals_select_all_layout_in_both_directions() -> Result {
    for doc in docs() {
        let (c, mut whole) = setup(&doc)?;
        whole.select_document(&whole.snapshot())?;
        whole.change_selection_layout(&whole.snapshot(), &center()?)?;
        let expected = root(&c, &whole)?;
        for backward in [false, true] {
            let (c, mut s) = setup(&doc)?;
            let range = full_range(&s, backward)?;
            s.set_selection(&s.snapshot(), Some(range.clone()))?;
            let before = root(&c, &s)?;
            let outcome = s.change_selection_layout(&s.snapshot(), &center()?)?;
            assert_eq!(outcome, RichLocalOutcome::ContentCommitted);
            assert_eq!(root(&c, &s)?, expected, "{} backward={backward}", doc.name);
            assert_eq!(selection(&s), Some(range.clone()));
            assert_one_exact_step(&c, &mut s, &before, Some(&range))?;
        }
    }
    Ok(())
}
