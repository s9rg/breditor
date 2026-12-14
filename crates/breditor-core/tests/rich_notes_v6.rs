//! Rich V6 footnotes and endnotes (`docs/RICH_LANGUAGE_V6.md` slice 18): the reference
//! format and the trailing notes container; identity, kind, container and uniqueness laws;
//! derived numbering with dangling and unreferenced notes; the three commands are one history
//! group each; V5 refuses all of it.
#![cfg(feature = "experimental-rich-content")]
#![allow(clippy::needless_pass_by_value, clippy::too_many_lines, clippy::many_single_char_names)]
#[path = "support/coverage_fixture.rs"]
#[allow(dead_code)]
mod fixture;
use breditor_core::{
    codec::DocumentJsonCodecV2,
    document::TextFragment,
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, RichBlockDraft, RichDocument, RichLocalOutcome, RichLocalSession,
        RichLocalSessionError, RichNoteError, RichNoteKind, RichNoteNumbering, RichSelectionKind,
        RichTextPoint, actions::RichActionError, standard_inline_extension_v1,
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
        5 => CompiledSchema::try_compile_rich_content_profile_v5(id, &extensions)?,
        6 => CompiledSchema::try_compile_rich_content_profile_v6(id, &extensions)?,
        _ => return Err("revision".into()),
    };
    Ok(EditorContext::new(schema, DocumentLimits::default()))
}
fn input(c: &EditorContext, root: &Value) -> String {
    let mut input = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/layout","version":1},"schemaFingerprint":c.schema().fingerprint().to_string(),"root":null});
    input["root"] = root.clone();
    input.to_string()
}
fn admit(c: &EditorContext, root: &Value) -> Result<RichDocument> {
    Ok(RichDocument::try_admit(
        c.schema(),
        DocumentJsonCodecV2::new(c.schema().clone()).decode(&input(c, root))?,
        c.limits(),
    )?)
}
fn encode(c: &EditorContext, d: &RichDocument) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(
        &DocumentJsonCodecV2::new(c.schema().clone()).encode(d.document())?,
    )?["root"]
        .clone())
}
fn root(children: Vec<Value>) -> Value {
    let mut root = fixture::element("document", "unused", children);
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn reference(id: &str, kind: i64) -> Value {
    json!({"type":"breditor/note-reference","properties":{"breditor/note-id":id,"breditor/note-kind":kind}})
}
fn anchored(block: &str, before: &str, anchor: &str, formats: Vec<Value>) -> Value {
    let mut node = fixture::paragraph(block, "");
    node["children"] = json!([
        {"kind":"text","text":before,"formats":[]},
        {"kind":"text","text":anchor,"formats":formats},
    ]);
    node
}
fn note(id: &str, kind: i64, children: Vec<Value>) -> Value {
    let mut node = fixture::element("note", &format!("note-{id}"), children);
    node["properties"]["breditor/note-id"] = json!(id);
    node["properties"]["breditor/note-kind"] = json!(kind);
    node
}
fn notes(children: Vec<Value>) -> Value {
    fixture::element("notes", "breditor-notes", children)
}
fn caret(block: &str, offset: u64) -> Result<RichSelectionKind> {
    let point =
        RichTextPoint::new(BlockId::try_new(block)?, TextOffset::try_new(offset)?, Affinity::After);
    Ok(RichSelectionKind::TextRange { anchor: point.clone(), focus: point })
}
fn body(id: &str) -> Result<Vec<RichBlockDraft>> {
    Ok(vec![RichBlockDraft::paragraph(&BlockId::try_new(id)?, &TextFragment::empty())?])
}
fn offset(value: u64) -> Result<TextOffset> {
    Ok(TextOffset::try_new(value)?)
}

#[test]
fn v6_admits_references_and_notes_and_v5_refuses_them() -> Result {
    let c = context(6)?;
    let doc = root(vec![
        anchored("p", "Claim", ".", vec![reference("a", 1)]),
        notes(vec![note("a", 1, vec![fixture::paragraph("ap", "Source")])]),
    ]);
    admit(&c, &doc)?;
    assert!(admit(&context(5)?, &doc).is_err());
    // A dangling reference and an unreferenced note are both valid; an empty container too.
    admit(&c, &root(vec![anchored("p", "x", "y", vec![reference("gone", 2)])]))?;
    admit(
        &c,
        &root(vec![
            fixture::paragraph("p", "x"),
            notes(vec![note("lone", 2, vec![fixture::paragraph("lp", "")])]),
        ]),
    )?;
    admit(&c, &root(vec![fixture::paragraph("p", "x"), notes(vec![])]))?;
    let refused = [
        // Identity grammar, kind code, uniqueness.
        root(vec![anchored("p", "x", "y", vec![reference("Bad", 1)])]),
        root(vec![anchored("p", "x", "y", vec![reference("a", 3)])]),
        root(vec![
            fixture::paragraph("p", "x"),
            notes(vec![
                note("a", 1, vec![fixture::paragraph("ap", "")]),
                note("a", 2, vec![fixture::paragraph("bp", "")]),
            ]),
        ]),
        // No tables in a note; flow never follows the container; one container only.
        root(vec![
            fixture::paragraph("p", "x"),
            notes(vec![note("a", 1, vec![fixture::element("table", "t", vec![])])]),
        ]),
        root(vec![notes(vec![]), fixture::paragraph("p", "x")]),
        root(vec![fixture::paragraph("p", "x"), notes(vec![]), notes(vec![])]),
    ];
    for (index, doc) in refused.iter().enumerate() {
        assert!(admit(&c, doc).is_err(), "case {index}");
    }
    Ok(())
}

#[test]
fn numbering_is_derived_per_kind_in_first_reference_order() -> Result {
    let c = context(6)?;
    let doc = root(vec![
        anchored("p1", "A", "1", vec![reference("e", 2)]),
        anchored("p2", "B", "2", vec![reference("f", 1)]),
        anchored("p3", "C", "3", vec![reference("e", 2)]),
        anchored("p4", "D", "4", vec![reference("g", 1)]),
        anchored("p5", "E", "5", vec![reference("dangling", 2)]),
        notes(vec![
            note("f", 1, vec![fixture::paragraph("fp", "F")]),
            note("e", 2, vec![fixture::paragraph("ep", "E")]),
            // The note's kind wins over its reference's.
            note("g", 2, vec![fixture::paragraph("gp", "G")]),
            note("unreferenced", 1, vec![fixture::paragraph("up", "U")]),
        ]),
    ]);
    let d = admit(&c, &doc)?;
    let n = RichNoteNumbering::of(d.document().root());
    assert_eq!(n.number("e"), Some((RichNoteKind::Endnote, 1)));
    assert_eq!(n.number("f"), Some((RichNoteKind::Footnote, 1)));
    assert_eq!(n.number("g"), Some((RichNoteKind::Endnote, 2)));
    assert_eq!(n.number("dangling"), None, "a dangling reference takes no number");
    assert_eq!(n.number("unreferenced"), None);
    assert_eq!(n.ordered(RichNoteKind::Footnote), ["f"]);
    Ok(())
}

#[test]
fn the_three_commands_are_one_history_group_each() -> Result {
    let c = context(6)?;
    let start = root(vec![fixture::paragraph("p", "One two")]);
    let mut a = RichLocalSession::try_new(
        c.clone(),
        admit(&c, &start)?,
        Some(caret("p", 0)?),
        HistoryCapacity::default(),
    )?;
    let before = encode(&c, a.state().document())?;
    let p = BlockId::try_new("p")?;
    assert_eq!(
        a.insert_note(
            &a.snapshot(),
            &p,
            offset(2)?,
            offset(3)?,
            RichNoteKind::Footnote,
            "a",
            body("ap")?
        )?,
        RichLocalOutcome::ContentCommitted
    );
    let one = encode(&c, a.state().document())?;
    assert_eq!(one["children"][0]["children"][1]["text"], "e");
    assert_eq!(one["children"][0]["children"][1]["formats"][0], reference("a", 1));
    assert_eq!(one["children"][1]["type"], "breditor/notes");
    assert_eq!(one["children"][1]["children"][0]["properties"]["breditor/block-id"], "note-a");
    a.insert_note(
        &a.snapshot(),
        &p,
        offset(6)?,
        offset(7)?,
        RichNoteKind::Endnote,
        "b",
        body("bp")?,
    )?;
    // Identity reuse and the identity grammar are atomic.
    let error = a
        .insert_note(
            &a.snapshot(),
            &p,
            offset(0)?,
            offset(1)?,
            RichNoteKind::Footnote,
            "a",
            body("cp")?,
        )
        .err()
        .ok_or("duplicate")?;
    assert!(
        matches!(
            error,
            RichLocalSessionError::Action(RichActionError::Note(RichNoteError::Duplicate))
        ),
        "{error:?}"
    );
    assert!(
        a.insert_note(
            &a.snapshot(),
            &p,
            offset(0)?,
            offset(1)?,
            RichNoteKind::Footnote,
            "No",
            body("cp")?
        )
        .is_err()
    );
    a.convert_note(&a.snapshot(), "a", RichNoteKind::Endnote)?;
    let converted = encode(&c, a.state().document())?;
    assert_eq!(converted["children"][0]["children"][1]["formats"][0], reference("a", 2));
    assert_eq!(converted["children"][1]["children"][0]["properties"]["breditor/note-kind"], 2);
    a.remove_note(&a.snapshot(), "a")?;
    let removed = encode(&c, a.state().document())?;
    assert_eq!(removed["children"][0]["children"][0]["text"], "One tw", "runs merge again");
    assert_eq!(removed["children"][1]["children"].as_array().ok_or("notes")?.len(), 1);
    // Removing the last note removes the container.
    let mut z = RichLocalSession::try_new(
        c.clone(),
        admit(&c, &start)?,
        Some(caret("p", 0)?),
        HistoryCapacity::default(),
    )?;
    z.insert_note(
        &z.snapshot(),
        &p,
        offset(0)?,
        offset(1)?,
        RichNoteKind::Footnote,
        "z",
        body("zp")?,
    )?;
    z.remove_note(&z.snapshot(), "z")?;
    assert_eq!(encode(&c, z.state().document())?, before);
    assert!(a.remove_note(&a.snapshot(), "a").is_err(), "missing");
    assert_eq!(a.undo_depth(), 4);
    a.undo(&a.snapshot())?;
    assert_eq!(encode(&c, a.state().document())?, converted);
    a.undo(&a.snapshot())?;
    a.undo(&a.snapshot())?;
    assert_eq!(encode(&c, a.state().document())?, one);
    a.undo(&a.snapshot())?;
    assert_eq!(encode(&c, a.state().document())?, before);
    a.redo(&a.snapshot())?;
    assert_eq!(encode(&c, a.state().document())?, one);
    // V5 refuses the commands.
    let c5 = context(5)?;
    let mut b = RichLocalSession::try_new(
        c5.clone(),
        admit(&c5, &start)?,
        Some(caret("p", 0)?),
        HistoryCapacity::default(),
    )?;
    let error = b
        .insert_note(
            &b.snapshot(),
            &p,
            offset(0)?,
            offset(1)?,
            RichNoteKind::Footnote,
            "a",
            body("ap")?,
        )
        .err()
        .ok_or("v5")?;
    assert!(
        matches!(
            error,
            RichLocalSessionError::Action(RichActionError::Note(RichNoteError::Profile))
        ),
        "{error:?}"
    );
    Ok(())
}

#[test]
fn html_and_markdown_write_markers_and_note_sections() -> Result {
    use breditor_core::rich_content::{RichExportOptions, export_rich_html, export_rich_markdown};
    let c = context(6)?;
    let doc = root(vec![
        anchored("p1", "Claim", ".", vec![reference("a", 1)]),
        anchored("p2", "Again", "!", vec![reference("a", 1)]),
        anchored("p3", "Later", "?", vec![reference("b", 2)]),
        anchored("p4", "Gone", ";", vec![reference("x", 1)]),
        notes(vec![
            note("a", 1, vec![fixture::paragraph("ap", "Source A")]),
            note("b", 2, vec![fixture::paragraph("bp", "End B")]),
            note("u", 1, vec![fixture::paragraph("up", "Unused")]),
        ]),
    ]);
    let html = export_rich_html(&input(&c, &doc), RichExportOptions::default())?;
    let out = html.value.clone();
    println!("{out}\n{:?}", html.losses);
    assert!(out.contains(r##"Claim.<sup id="fnref-note-1"><a href="#fn-note-1" role="doc-noteref">1</a></sup></p>"##), "{out}");
    assert!(out.contains(
        r##"<sup id="fnref-note-1-2"><a href="#fn-note-1" role="doc-noteref">1</a></sup>"##
    ));
    assert!(out.contains(r#"Gone;<sup><a role="doc-noteref">?</a></sup>"#));
    assert!(out.contains(r##"<section role="doc-footnotes"><ol><li id="fn-note-1"><p style="white-space:pre-wrap">Source A</p><p><a href="#fnref-note-1" role="doc-backlink">↩</a> <a href="#fnref-note-1-2" role="doc-backlink">↩</a></p></li></ol></section><section role="doc-endnotes"><ol><li id="fn-endnote-1"><p style="white-space:pre-wrap">End B</p>"##), "{out}");
    assert!(!out.contains("Unused"));
    let markdown = export_rich_markdown(&input(&c, &doc), RichExportOptions::default())?;
    println!("{}\n{:?}", markdown.value, markdown.losses);
    Ok(())
}

#[test]
fn copy_carries_referenced_notes_and_paste_reidentifies_colliding_ids() -> Result {
    use breditor_core::rich_content::{RichClipboardFragment, RichSelection};
    let c = context(6)?;
    let start = root(vec![
        anchored("p", "One ", "x", vec![reference("f", 1)]),
        fixture::paragraph("q", "Plain"),
        notes(vec![
            note("f", 1, vec![anchored("fp", "Body ", "y", vec![reference("g", 2)])]),
            note("g", 2, vec![fixture::paragraph("gp", "Nested")]),
            note("h", 1, vec![fixture::paragraph("hp", "Other")]),
        ]),
    ]);
    let document = admit(&c, &start)?;
    let range = |block: &str, from: u64, to: u64| -> Result<RichSelectionKind> {
        let point = |offset| {
            Ok::<_, Box<dyn std::error::Error>>(RichTextPoint::new(
                BlockId::try_new(block)?,
                TextOffset::try_new(offset)?,
                Affinity::After,
            ))
        };
        Ok(RichSelectionKind::TextRange { anchor: point(from)?, focus: point(to)? })
    };
    // Copy "e x": the reference names f, whose body names g; h is not carried.
    let copied = RichClipboardFragment::copy_selection(
        &c,
        &document,
        &RichSelection::try_new(&document, range("p", 2, 5)?)?,
    )?
    .ok_or("payload")?;
    let fragment = encode(&c, copied.document())?;
    let carried = &fragment["children"][1];
    assert_eq!(carried["type"], "breditor/notes");
    let ids: Vec<&Value> = carried["children"]
        .as_array()
        .ok_or("notes")?
        .iter()
        .map(|n| &n["properties"]["breditor/note-id"])
        .collect();
    assert_eq!(ids, [&json!("f"), &json!("g")]);
    // A copy without references carries nothing.
    let plain = RichClipboardFragment::copy_selection(
        &c,
        &document,
        &RichSelection::try_new(&document, range("q", 0, 5)?)?,
    )?
    .ok_or("payload")?;
    assert_eq!(encode(&c, plain.document())?["children"].as_array().ok_or("children")?.len(), 1);

    // Paste into the same document: both ids collide, so the copies become f-2 and g-2 and
    // the pasted references (also the one inside f-2's body) follow; one Undo removes all.
    let mut session = RichLocalSession::try_new(
        c.clone(),
        document,
        Some(caret("q", 5)?),
        HistoryCapacity::default(),
    )?;
    let before = encode(&c, session.state().document())?;
    let outcome = session.paste_general_inline_clipboard(
        &session.snapshot(),
        &caret("q", 5)?,
        &copied,
        &[],
    )?;
    assert_eq!(outcome, RichLocalOutcome::ContentCommitted);
    let after = encode(&c, session.state().document())?;
    let pasted = &after["children"][1]["children"];
    assert_eq!(pasted[0]["text"], "Plaine ");
    assert_eq!(pasted[1]["formats"][0], reference("f-2", 1));
    let container = after["children"][2]["children"].as_array().ok_or("notes")?;
    assert_eq!(container.len(), 5);
    assert_eq!(container[3]["properties"]["breditor/note-id"], "f-2");
    assert_eq!(container[4]["properties"]["breditor/note-id"], "g-2");
    assert_eq!(container[3]["children"][0]["children"][1]["formats"][0], reference("g-2", 2));
    // Carried bodies get fresh identities.
    assert_ne!(container[3]["properties"]["breditor/block-id"], "note-f");
    assert_ne!(container[3]["children"][0]["properties"]["breditor/block-id"], "fp");
    session.undo(&session.snapshot())?;
    assert_eq!(encode(&c, session.state().document())?, before);

    // Into a document without those notes, ids are kept and the container is created.
    let other = admit(&c, &root(vec![fixture::paragraph("z", "Target")]))?;
    let mut session = RichLocalSession::try_new(
        c.clone(),
        other,
        Some(caret("z", 6)?),
        HistoryCapacity::default(),
    )?;
    session.paste_general_inline_clipboard(&session.snapshot(), &caret("z", 6)?, &copied, &[])?;
    let after = encode(&c, session.state().document())?;
    assert_eq!(after["children"][0]["children"][1]["formats"][0], reference("f", 1));
    let container = &after["children"][1];
    assert_eq!(container["type"], "breditor/notes");
    assert_eq!(container["children"][0]["properties"]["breditor/note-id"], "f");
    assert_eq!(container["children"][1]["properties"]["breditor/note-id"], "g");
    Ok(())
}

#[test]
fn document_paste_places_the_insertion_caret_before_carried_notes() -> Result {
    use breditor_core::rich_content::{
        RichClipboardFragment, RichClipboardNamespace, RichSelection,
    };

    let c = context(6)?;
    let source = admit(
        &c,
        &root(vec![
            anchored("p", "Claim", ".", vec![reference("source", 1)]),
            notes(vec![note("source", 1, vec![fixture::paragraph("note-text", "Source")])]),
        ]),
    )?;
    let clipboard = RichClipboardFragment::copy_selection(
        &c,
        &source,
        &RichSelection::try_new(&source, RichSelectionKind::Document)?,
    )?
    .ok_or("document clipboard")?;
    let target = admit(&c, &root(vec![fixture::paragraph("target", "Before")]))?;
    let before = encode(&c, &target)?;
    for source_apply in [false, true] {
        let selection =
            if source_apply { caret("target", 3)? } else { RichSelectionKind::Document };
        let mut session = RichLocalSession::try_new(
            c.clone(),
            target.clone(),
            Some(selection.clone()),
            HistoryCapacity::default(),
        )?;
        let mut ids = RichClipboardNamespace::try_new("whole-notes")?;
        let snapshot = session.snapshot();
        let result = if source_apply {
            session.replace_document_clipboard(&snapshot, &clipboard, &mut ids)?
        } else {
            session.paste_document_clipboard(&snapshot, &clipboard, &mut ids)?
        };
        assert_eq!(result, RichLocalOutcome::ContentCommitted);
        assert_eq!(session.undo_depth(), 1);
        let after = encode(&c, session.state().document())?;
        let blocks = after["children"].as_array().ok_or("root children")?;
        assert_eq!(blocks.len(), 3);
        assert_eq!(blocks[0]["children"][1]["formats"][0], reference("source", 1));
        assert_eq!(blocks[1]["type"], "breditor/paragraph");
        assert_eq!(blocks[1]["children"], json!([]));
        let floor =
            blocks[1]["properties"]["breditor/block-id"].as_str().ok_or("insertion block")?;
        let insertion = caret(floor, 0)?;
        assert_eq!(session.state().selection().map(RichSelection::kind), Some(&insertion));
        assert_eq!(blocks[2]["type"], "breditor/notes");
        assert_eq!(blocks[2]["children"][0]["children"][0]["children"][0]["text"], "Source");
        session.undo(&session.snapshot())?;
        assert_eq!(encode(&c, session.state().document())?, before);
        assert_eq!(session.state().selection().map(RichSelection::kind), Some(&selection));
        session.redo(&session.snapshot())?;
        assert_eq!(encode(&c, session.state().document())?, after);
        assert_eq!(session.state().selection().map(RichSelection::kind), Some(&insertion));
    }
    Ok(())
}

/// Review fixes for the clipboard carry: the plain flavour leaves the notes out, restricted
/// editing pastes references dangling instead of refusing, a merged table inside a note body
/// needs the paste's merge stamp, and a paste only adds the notes its result references.
#[test]
fn carried_notes_stay_out_of_plain_text_restricted_pastes_and_unstamped_merges() -> Result {
    use breditor_core::rich_content::{
        CausalStamp, ChangeId, ReplicaId, RichClipboardFragment, RichRestrictedPolicy,
        RichSelection,
    };
    let c = context(6)?;
    let range = |block: &str, from: u64, to: u64| -> Result<RichSelectionKind> {
        let point = |offset| {
            Ok::<_, Box<dyn std::error::Error>>(RichTextPoint::new(
                BlockId::try_new(block)?,
                TextOffset::try_new(offset)?,
                Affinity::After,
            ))
        };
        Ok(RichSelectionKind::TextRange { anchor: point(from)?, focus: point(to)? })
    };
    // A note whose body quotes a table with one merge.
    let mut table = fixture::root()["children"][2].clone();
    table["children"][2]["children"][1]["children"] = json!([fixture::paragraph("p-2-1", "x")]);
    let quote = fixture::element("blockquote", "nq", vec![fixture::paragraph("nqp", "Q"), table]);
    let document = admit(
        &c,
        &root(vec![
            anchored("p", "One ", "x", vec![reference("f", 1)]),
            anchored("r", "Two ", "y", vec![reference("t", 1)]),
            notes(vec![
                note("f", 1, vec![fixture::paragraph("fp", "Body")]),
                note("t", 1, vec![quote]),
            ]),
        ]),
    )?;
    let copy = |block: &str| -> Result<RichClipboardFragment> {
        Ok(RichClipboardFragment::copy_selection(
            &c,
            &document,
            &RichSelection::try_new(&document, range(block, 2, 5)?)?,
        )?
        .ok_or("payload")?)
    };
    let copied = copy("p")?;
    // The plain flavour is the copied text alone.
    assert_eq!(copied.plain_text()?, "e x");

    // Restricted editing: the container is protected, so the paste lands without its note.
    let other = admit(&c, &root(vec![fixture::paragraph("z", "Target")]))?;
    let mut session = RichLocalSession::try_new(
        c.clone(),
        other.clone(),
        Some(caret("z", 6)?),
        HistoryCapacity::default(),
    )?;
    session.set_restricted_editing(
        &session.snapshot(),
        Some(RichRestrictedPolicy::try_new([BlockId::try_new("z")?])?),
    )?;
    let outcome = session.paste_general_inline_clipboard(
        &session.snapshot(),
        &caret("z", 6)?,
        &copied,
        &[],
    )?;
    assert_eq!(outcome, RichLocalOutcome::ContentCommitted);
    let after = encode(&c, session.state().document())?;
    assert_eq!(after["children"].as_array().ok_or("children")?.len(), 1);
    assert_eq!(after["children"][0]["children"][1]["formats"][0], reference("f", 1));

    // A merged table in a carried body: carried with the host stamp, left out without one.
    let tabled = copy("r")?;
    let stamp = CausalStamp::new(9, ChangeId::new(ReplicaId::try_new(7)?, 3));
    let stamped = tabled.split_notes(&c, &other, Some(stamp))?;
    assert_eq!(stamped.notes.len(), 1);
    let unstamped = tabled.split_notes(&c, &other, None)?;
    assert!(unstamped.notes.is_empty());
    let mut session = RichLocalSession::try_new(
        c.clone(),
        other.clone(),
        Some(caret("z", 6)?),
        HistoryCapacity::default(),
    )?;
    session.paste_general_inline_clipboard(&session.snapshot(), &caret("z", 6)?, &tabled, &[])?;
    let after = encode(&c, session.state().document())?;
    assert_eq!(after["children"].as_array().ok_or("children")?.len(), 1);
    assert_eq!(after["children"][0]["children"][1]["formats"][0], reference("t", 1));
    Ok(())
}
