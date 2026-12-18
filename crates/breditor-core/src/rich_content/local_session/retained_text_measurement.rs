//! Observe retained paragraph text in the native rich owner at a fixed leaf size.
//!
//! The census counts each text buffer once across the current document and
//! retained before/after boundaries. It excludes recipe-only allocations, tree
//! metadata, transient copies, allocator overhead, Wasm pages and process RSS.

use super::{RichLocalOutcome, RichLocalSession};
use crate::{
    codec::DocumentJsonCodecV2,
    document::{FormatSet, TextFragment, TextRun},
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    position::{Affinity, TextOffset},
    rich_content::{BlockId, RichDocument, RichSelectionKind, RichTextPoint},
    schema::{CompiledSchema, DocumentLimits, SchemaId, SchemaVersion},
    session::HistoryCapacity,
    state::EditorContext,
};
use serde_json::{Value, json};
use std::{collections::HashSet, error::Error};

type TestResult<T = ()> = Result<T, Box<dyn Error>>;
type TextBacking = (*const u8, usize);

const SENTENCE: &str = "Long session typing keeps the editor busy. ";
const PASTE_LINE: &str = "Pasted paragraph content for the long session memory run. ";
const SEED: &str = "Large paragraph baseline for the installed local editor. ";

fn make_owner(text: &str, capacity: HistoryCapacity) -> TestResult<RichLocalSession> {
    let schema = CompiledSchema::try_compile_rich_content_profile(
        SchemaId::new(
            QualifiedName::try_new("example/retained-text-measurement")?,
            SchemaVersion::try_new(1)?,
        ),
        &ExtensionSet::try_new(vec![], ExtensionLimits::default())?,
    )?;
    let context = EditorContext::new(schema, DocumentLimits::default());
    let mut root: Value =
        serde_json::from_str(include_str!("../../../tests/fixtures/rich-local-root.json"))?;
    root["children"] = json!([{
        "kind": "element",
        "type": "breditor/paragraph",
        "entityId": null,
        "properties": {"breditor/block-id": "p"},
        "children": [{"kind": "text", "text": text, "formats": []}],
    }]);
    let input = json!({
        "format": "breditor/document",
        "formatVersion": 2,
        "schema": {"name": context.schema().id().name().as_str(), "version": 1},
        "schemaFingerprint": context.schema().fingerprint().to_string(),
        "root": root,
    });
    let document = DocumentJsonCodecV2::new(context.schema().clone()).decode(&input.to_string())?;
    let document = RichDocument::try_admit(context.schema(), document, context.limits())?;
    let mut owner = RichLocalSession::try_new(context, document, None, capacity)?;
    assert!(owner.enable_typing_history(&owner.snapshot())?);
    Ok(owner)
}

fn paragraph_text(document: &RichDocument) -> TestResult<&str> {
    let root = document.document().root().as_element().ok_or("document root")?;
    assert_eq!(root.children().len(), 1, "expected one paragraph in the measurement fixture");
    let paragraph =
        root.children().get(0).and_then(|node| node.as_element()).ok_or("paragraph element")?;
    assert_eq!(paragraph.children().len(), 1, "expected one text leaf in the measurement fixture");
    let leaf =
        paragraph.children().get(0).and_then(|node| node.as_text()).ok_or("paragraph text")?;
    Ok(leaf.text())
}

fn text_backing(document: &RichDocument) -> TestResult<TextBacking> {
    let text = paragraph_text(document)?;
    Ok((text.as_ptr(), text.len()))
}

fn report_text_backings(label: &str, owner: &RichLocalSession) -> TestResult {
    let current = text_backing(owner.state().document())?;
    let mut backings = HashSet::from([current]);
    // Entries retain compact changes; count every text buffer they keep alive.
    let mut census = super::retained_history_bytes::TextCensus::default();
    for entry in &owner.entries {
        let (nodes, texts) = entry.delta.retained();
        for node in nodes {
            census.node(node);
        }
        for text in texts {
            census.text(text);
        }
    }
    backings.extend(census.buffers());

    let payload_bytes: usize = backings.iter().map(|&(_, bytes)| bytes).sum();
    println!(
        "{label}: retained_steps={} unique_retained_text_buffers={} \
         retained_text_payload_bytes={payload_bytes} history_only_text_payload_bytes={}",
        owner.history_step_count(),
        backings.len(),
        payload_bytes - current.1,
    );
    Ok(())
}

fn range(start: usize, end: usize) -> TestResult<RichSelectionKind> {
    let block = BlockId::try_new("p")?;
    let point = |offset| -> TestResult<RichTextPoint> {
        Ok(RichTextPoint::new(
            block.clone(),
            TextOffset::try_new(u64::try_from(offset)?)?,
            Affinity::After,
        ))
    };
    Ok(RichSelectionKind::TextRange { anchor: point(start)?, focus: point(end)? })
}

fn check_state(
    owner: &RichLocalSession,
    prefix: &str,
    inserted: &str,
    tail: &str,
    selection: &RichSelectionKind,
    pending: Option<&FormatSet>,
) -> TestResult {
    let state = owner.state();
    let text = paragraph_text(state.document())?;
    assert!(
        text.strip_prefix(prefix).and_then(|text| text.strip_prefix(inserted)) == Some(tail),
        "paragraph contents differ from the expected edit boundary",
    );
    assert_eq!(state.selection().map(crate::rich_content::RichSelection::kind), Some(selection));
    assert_eq!(state.pending_formats(), pending);
    Ok(())
}

fn measure_text_history(leaf_bytes: usize, capacity: HistoryCapacity) -> TestResult {
    let seed = SEED.repeat(leaf_bytes.div_ceil(SEED.len()));
    let (initial_prefix, tail) = seed[..leaf_bytes].split_at(SENTENCE.len());
    let mut owner = make_owner(&seed[..leaf_bytes], capacity)?;
    let prefixes = ['A', 'B', 'C', 'D'].map(|letter| format!("{letter}{}", &SENTENCE[1..]));
    let paste = PASTE_LINE.repeat(16);
    let unformatted = FormatSet::default();
    let paste_fragment = TextFragment::from(TextRun::try_new(paste.as_str(), unformatted.clone())?);
    let selected_prefix = range(0, SENTENCE.len())?;
    let typed_caret = range(SENTENCE.len(), SENTENCE.len())?;
    let pasted_offset = SENTENCE.len() + paste.len();
    let pasted_caret = range(pasted_offset, pasted_offset)?;
    let mut prefix = initial_prefix;
    let mut reported_midpoint = false;
    // Every fourth cycle undoes its prefix replacement. Include enough later
    // cycles to exercise the eviction path after original steps fill up.
    let cycles = (capacity.as_usize() * 4).div_ceil(3) + 8;
    report_text_backings("start", &owner)?;

    for cycle in 0..cycles {
        owner.set_selection(&owner.snapshot(), Some(selected_prefix.clone()))?;
        let before_prefix = prefix;
        let before_formats = owner.state().pending_formats().cloned();
        prefix = &prefixes[cycle % prefixes.len()];
        assert_eq!(
            owner.replace_selection_plain_text(&owner.snapshot(), prefix)?,
            RichLocalOutcome::ContentCommitted,
        );
        check_state(&owner, prefix, "", tail, &typed_caret, Some(&unformatted))?;

        assert_eq!(
            owner.replace_selection_text(&owner.snapshot(), &paste_fragment)?,
            RichLocalOutcome::ContentCommitted,
        );
        check_state(&owner, prefix, &paste, tail, &pasted_caret, Some(&unformatted))?;
        assert_eq!(owner.undo(&owner.snapshot())?, RichLocalOutcome::UndoApplied);
        check_state(&owner, prefix, "", tail, &typed_caret, Some(&unformatted))?;

        if cycle + 1 == cycles {
            let revision = owner.state().revision().get();
            assert_eq!(owner.redo(&owner.snapshot())?, RichLocalOutcome::RedoApplied);
            assert_eq!(owner.state().revision().get(), revision + 1);
            check_state(&owner, prefix, &paste, tail, &pasted_caret, Some(&unformatted))?;
            assert_eq!(owner.undo(&owner.snapshot())?, RichLocalOutcome::UndoApplied);
            check_state(&owner, prefix, "", tail, &typed_caret, Some(&unformatted))?;
        }
        if (cycle + 1).is_multiple_of(4) {
            assert_eq!(owner.undo(&owner.snapshot())?, RichLocalOutcome::UndoApplied);
            prefix = before_prefix;
            check_state(&owner, prefix, "", tail, &selected_prefix, before_formats.as_ref())?;
        }
        assert!(owner.history_step_count() <= capacity.get());
        if !reported_midpoint && owner.history_step_count() >= capacity.get() / 2 {
            report_text_backings("partially-filled", &owner)?;
            reported_midpoint = true;
        }
    }

    assert_eq!(owner.history_step_count(), capacity.get());
    report_text_backings("full", &owner)
}

#[test]
fn retained_text_measurement_checks_history_at_small_scale() -> TestResult {
    measure_text_history(2_048, HistoryCapacity::try_new(4)?)
}

#[test]
#[ignore = "opt-in native near-limit text measurement"]
fn retained_text_measurement_near_limit() -> TestResult {
    measure_text_history(1_040_384, HistoryCapacity::default())
}
