//! Measure history-only retained text while typing into one large paragraph.
//!
//! The census counts each distinct text buffer once across the current document
//! and everything the history entries keep alive. It reports the bytes that
//! only history keeps (all retained text minus the current document's text).
//! Tree metadata, allocator overhead, Wasm pages and process RSS are excluded.

use super::{RichLocalOutcome, RichLocalSession, RichTypingDeleteDirection};
use crate::{
    codec::DocumentJsonCodecV2,
    document::NodeRef,
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    position::{Affinity, TextOffset},
    rich_content::{BlockId, RichDocument, RichSelectionKind, RichTextPoint},
    schema::{CompiledSchema, DocumentLimits, SchemaId, SchemaVersion},
    session::HistoryCapacity,
    state::EditorContext,
};
use serde_json::{Value, json};
use std::{collections::HashMap, error::Error};

type TestResult<T = ()> = Result<T, Box<dyn Error>>;

const SEED: &str = "Large paragraph baseline for the installed local editor. ";
const TYPED: &str = "Long session typing keeps the editor busy. ";

fn make_owner(text: &str, capacity: HistoryCapacity) -> TestResult<RichLocalSession> {
    let schema = CompiledSchema::try_compile_rich_content_profile(
        SchemaId::new(
            QualifiedName::try_new("example/retained-history-bytes")?,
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

fn range(start: usize, end: usize) -> TestResult<RichSelectionKind> {
    let point = |offset: usize| -> TestResult<RichTextPoint> {
        Ok(RichTextPoint::new(
            BlockId::try_new("p")?,
            TextOffset::try_new(u64::try_from(offset)?)?,
            Affinity::After,
        ))
    };
    Ok(RichSelectionKind::TextRange { anchor: point(start)?, focus: point(end)? })
}

/// Distinct text buffers keyed by address, with their byte length.
#[derive(Default)]
pub(super) struct TextCensus(HashMap<usize, usize>);

impl TextCensus {
    pub(super) fn node(&mut self, node: &NodeRef) {
        let mut stack = vec![node];
        while let Some(node) = stack.pop() {
            if let Some(text) = node.as_text() {
                self.text(text.text());
            } else if let Some(element) = node.as_element() {
                stack.extend(element.children().iter());
            }
        }
    }
    pub(super) fn text(&mut self, text: &str) {
        self.0.insert(text.as_ptr() as usize, text.len());
    }
    pub(super) fn buffers(&self) -> impl Iterator<Item = (*const u8, usize)> + '_ {
        self.0.iter().map(|(&address, &bytes)| (address as *const u8, bytes))
    }
    fn bytes(&self) -> usize {
        self.0.values().sum()
    }
}

struct Census {
    steps: u32,
    buffers: usize,
    history_only_bytes: usize,
}

fn census(owner: &RichLocalSession) -> Census {
    let mut current = TextCensus::default();
    current.node(owner.state().document().document().root());
    let mut all = TextCensus::default();
    all.node(owner.state().document().document().root());
    owner.census_history_text(&mut all);
    Census {
        steps: owner.history_step_count(),
        buffers: all.0.len(),
        history_only_bytes: all.bytes() - current.bytes(),
    }
}

/// Type `keystrokes` characters (with periodic deletes and a pause every
/// 32 keys) into the middle of one `paragraph_bytes` paragraph, then check
/// every retained Undo and Redo boundary against the recorded documents.
fn measure(
    paragraph_bytes: usize,
    keystrokes: usize,
    capacity: HistoryCapacity,
) -> TestResult<Census> {
    let seed = SEED.repeat(paragraph_bytes.div_ceil(SEED.len()));
    let mut owner = make_owner(&seed[..paragraph_bytes], capacity)?;
    let mut offset = paragraph_bytes / 2;
    owner.set_selection(&owner.snapshot(), Some(range(offset, offset)?))?;
    let mut clock = 0_u64;
    let mut boundaries = vec![owner.state().document().clone()];
    for (index, character) in TYPED.chars().cycle().take(keystrokes).enumerate() {
        clock += if index % 32 == 31 { 2_000 } else { 40 };
        let outcome = if index % 7 == 6 {
            let target = range(offset - 1, offset)?;
            offset -= 1;
            owner.delete_typing_range(
                &owner.snapshot(),
                &target,
                RichTypingDeleteDirection::Backward,
                clock,
            )?
        } else {
            offset += character.len_utf8();
            owner.insert_typing_text(
                &owner.snapshot(),
                character.encode_utf8(&mut [0; 4]),
                clock,
            )?
        };
        assert_eq!(outcome, RichLocalOutcome::ContentCommitted);
        boundaries.push(owner.state().document().clone());
        let retained = usize::try_from(owner.history_step_count())?;
        boundaries.drain(..boundaries.len() - retained - 1);
    }
    let measured = census(&owner);

    // Exact Undo then Redo through every retained group.
    let undos = owner.undo_depth();
    for _ in 0..undos {
        assert_eq!(owner.undo(&owner.snapshot())?, RichLocalOutcome::UndoApplied);
        let current = owner.state().document().document();
        assert!(boundaries.iter().any(|document| document.document() == current));
    }
    assert_eq!(boundaries[0].document(), owner.state().document().document());
    for _ in 0..undos {
        assert_eq!(owner.redo(&owner.snapshot())?, RichLocalOutcome::RedoApplied);
    }
    assert_eq!(
        boundaries.last().ok_or("boundary")?.document(),
        owner.state().document().document()
    );
    Ok(measured)
}

impl RichLocalSession {
    fn census_history_text(&self, census: &mut TextCensus) {
        for entry in &self.entries {
            let (nodes, texts) = entry.delta.retained();
            for node in nodes {
                census.node(node);
            }
            for text in texts {
                census.text(text);
            }
        }
    }
}

fn report(label: &str, paragraph_bytes: usize, keystrokes: usize, census: &Census) {
    println!(
        "{label}: paragraph_bytes={paragraph_bytes} keystrokes={keystrokes} retained_steps={} \
         distinct_text_buffers={} history_only_text_bytes={}",
        census.steps, census.buffers, census.history_only_bytes,
    );
}

#[test]
fn retained_history_text_is_independent_of_paragraph_size() -> TestResult {
    let capacity = HistoryCapacity::default();
    let keystrokes = capacity.as_usize() * 2;
    let small = measure(4_096, keystrokes, capacity)?;
    report("small", 4_096, keystrokes, &small);
    let large = measure(262_144, keystrokes, capacity)?;
    report("large", 262_144, keystrokes, &large);
    assert_eq!(small.steps, capacity.get());
    assert_eq!(large.steps, capacity.get());
    // History keeps only the typed and deleted characters, whatever the paragraph size.
    assert_eq!(small.history_only_bytes, large.history_only_bytes);
    assert!(large.history_only_bytes <= capacity.as_usize());
    Ok(())
}

/// Walk every retained group back and forward, comparing each boundary.
fn walk(owner: &mut RichLocalSession, reopened: &mut RichLocalSession) -> TestResult {
    let same = |a: &RichLocalSession, b: &RichLocalSession| {
        a.state().document().document() == b.state().document().document()
            && a.state().selection() == b.state().selection()
            && a.state().pending_formats() == b.state().pending_formats()
    };
    assert!(same(owner, reopened));
    while owner.can_undo() {
        assert_eq!(owner.undo(&owner.snapshot())?, RichLocalOutcome::UndoApplied);
        assert_eq!(reopened.undo(&reopened.snapshot())?, RichLocalOutcome::UndoApplied);
        assert!(same(owner, reopened));
    }
    assert!(!reopened.can_undo());
    while owner.can_redo() {
        assert_eq!(owner.redo(&owner.snapshot())?, RichLocalOutcome::RedoApplied);
        assert_eq!(reopened.redo(&reopened.snapshot())?, RichLocalOutcome::RedoApplied);
        assert!(same(owner, reopened));
    }
    assert!(!reopened.can_redo());
    Ok(())
}

#[test]
fn compact_history_reopens_exactly_in_both_checkpoint_encodings() -> TestResult {
    use crate::codec::RichTypingSessionJsonCodec;
    // 64 KiB fits the explicit encoding; 1 MiB times 16 entries needs the compact one.
    for paragraph_bytes in [65_536_usize, 1_040_384] {
        let seed = SEED.repeat(paragraph_bytes.div_ceil(SEED.len()));
        let mut owner = make_owner(&seed[..paragraph_bytes], HistoryCapacity::try_new(16)?)?;
        let mut offset = paragraph_bytes / 2;
        owner.set_selection(&owner.snapshot(), Some(range(offset, offset)?))?;
        // Multibyte input: a shared UTF-8 lead byte must never split a scalar.
        for (index, text) in
            ["é", "ê", "🙂", "🙃", "a", "\u{301}"].iter().cycle().take(24).enumerate()
        {
            let clock = u64::try_from(index)? * 1_000;
            owner.insert_typing_text(&owner.snapshot(), text, clock)?;
            offset += text.encode_utf16().count();
            if index % 5 == 4 {
                let width = text.encode_utf16().count();
                let target = range(offset - width, offset)?;
                owner.delete_typing_range(
                    &owner.snapshot(),
                    &target,
                    RichTypingDeleteDirection::Backward,
                    clock + 1,
                )?;
                offset -= width;
            }
        }
        // Leave a redo branch so both cursor sides are encoded.
        owner.undo(&owner.snapshot())?;
        owner.undo(&owner.snapshot())?;
        let codec = RichTypingSessionJsonCodec::new(owner.context().clone());
        let json = codec.encode(&owner)?;
        let mut reopened = codec.decode(&json)?;
        let reopened_history = census(&reopened).history_only_bytes;
        println!(
            "reopen: paragraph_bytes={paragraph_bytes} checkpoint_json_bytes={} \
             history_only_text_bytes={reopened_history}",
            json.len()
        );
        assert!(reopened_history <= 1_024);
        walk(&mut owner, &mut reopened)?;
    }
    Ok(())
}

#[test]
#[ignore = "opt-in native near-limit history measurement"]
fn retained_history_text_near_limit() -> TestResult {
    let capacity = HistoryCapacity::default();
    let keystrokes = capacity.as_usize() * 4;
    let census = measure(1_040_384, keystrokes, capacity)?;
    report("near-limit", 1_040_384, keystrokes, &census);
    assert!(census.history_only_bytes <= capacity.as_usize());
    Ok(())
}
