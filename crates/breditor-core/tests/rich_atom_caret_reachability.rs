//! Every atom block kind keeps a reachable, valid caret: text edges and whole-node
//! stops around it, atoms as first/last/only/adjacent blocks, soft breaks beside an
//! atom, Enter/typing on a selected atom, and empty-document recovery through Undo/Redo.
//!
//! The atom kinds are enumerated from the frozen rich V4 grammar: images, visible
//! tables, horizontal rules and page breaks (`selected_flow_atom`). Browser arrow
//! keys map onto exactly these native moves (`docs/RICH_FLOW_NAVIGATION.md`).
#![cfg(feature = "experimental-rich-content")]
use breditor_core::{
    codec::DocumentJsonCodecV2,
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, FlowMove, RichDocument, RichLocalOutcome, RichLocalSession, RichSelection,
        RichSelectionKind, RichTextPoint, selected_flow_atom,
    },
    schema::{CompiledSchema, DocumentLimits, SchemaId, SchemaVersion},
    session::HistoryCapacity,
    state::EditorContext,
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const ATOMS: [&str; 4] = ["image", "table", "horizontal-rule", "page-break"];

fn id(s: &str) -> Result<BlockId> {
    Ok(BlockId::try_new(s)?)
}
fn caret_at(block: &str, offset: u64, affinity: Affinity) -> Result<RichSelectionKind> {
    let point = RichTextPoint::new(id(block)?, TextOffset::try_new(offset)?, affinity);
    Ok(RichSelectionKind::TextRange { anchor: point.clone(), focus: point })
}
fn node(block: &str) -> Result<RichSelectionKind> {
    Ok(RichSelectionKind::Node(id(block)?))
}
fn element(kind: &str, block: &str, children: &[Value], extra: &Value) -> Value {
    let mut properties = json!({ "breditor/block-id": block });
    if let (Some(target), Some(source)) = (properties.as_object_mut(), extra.as_object()) {
        target.extend(source.clone());
    }
    json!({"kind":"element","type":format!("breditor/{kind}"),"entityId":null,"properties":properties,"children":children})
}
fn paragraph(block: &str, text: &str) -> Value {
    let children = if text.is_empty() {
        vec![]
    } else {
        vec![json!({"kind":"text","text":text,"formats":[]})]
    };
    element("paragraph", block, &children, &json!({}))
}
fn atom(kind: &str, block: &str) -> Value {
    match kind {
        "image" => element(
            "image",
            block,
            &[paragraph(&format!("{block}-caption"), "Caption")],
            &json!({"breditor/image-id":format!("{block}-image"),"breditor/asset-id":"asset","breditor/asset-generation":"generation","breditor/decorative":false,"breditor/alt-text":"Chart"}),
        ),
        "table" => {
            let cell = element(
                "table-cell",
                &format!("{block}-cell"),
                &[paragraph(&format!("{block}-text"), "Cell")],
                &json!({"breditor/column-id":"c","breditor/header":false}),
            );
            let row = element(
                "table-row",
                &format!("{block}-row"),
                &[cell],
                &json!({"breditor/row-id":"r"}),
            );
            element(
                "table",
                block,
                &[row],
                &json!({"breditor/table-id":format!("{block}-table"),"breditor/columns":[{"id":"c","width":120}],"breditor/merges":[],"breditor/retracted-merges":[]}),
            )
        }
        _ => element(kind, block, &[], &json!({})),
    }
}
fn session(children: &[Value], selection: Option<RichSelectionKind>) -> Result<RichLocalSession> {
    let schema = CompiledSchema::try_compile_rich_content_profile_v4(
        SchemaId::new(QualifiedName::try_new("example/atom-caret")?, SchemaVersion::try_new(4)?),
        &ExtensionSet::try_new(vec![], ExtensionLimits::default())?,
    )?;
    let context = EditorContext::new(schema, DocumentLimits::default());
    let root = json!({"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"room"},"children":children});
    let input=json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/atom-caret","version":4},"schemaFingerprint":context.schema().fingerprint().to_string(),"root":root}).to_string();
    let document = RichDocument::try_admit(
        context.schema(),
        DocumentJsonCodecV2::new(context.schema().clone()).decode(&input)?,
        context.limits(),
    )?;
    let mut s =
        RichLocalSession::try_new(context, document, selection, HistoryCapacity::try_new(100)?)?;
    s.enable_typing_history(&s.snapshot())?;
    Ok(s)
}
/// The published selection must exist and resolve against the published document.
fn selection(s: &RichLocalSession) -> Result<RichSelectionKind> {
    let current = s.state().selection().ok_or("every published state keeps a selection")?;
    current.resolve(s.state().document())?;
    Ok(current.kind().clone())
}
fn kinds(s: &RichLocalSession) -> Result<Vec<String>> {
    let encoded = DocumentJsonCodecV2::new(s.context().schema().clone())
        .encode(s.state().document().document())?;
    let value: Value = serde_json::from_str(&encoded)?;
    Ok(value["root"]["children"]
        .as_array()
        .ok_or("children")?
        .iter()
        .map(|n| {
            let kind = n["type"].as_str().unwrap_or("").trim_start_matches("breditor/");
            if kind == "paragraph" {
                let text: String = n["children"]
                    .as_array()
                    .map(|c| c.iter().filter_map(|t| t["text"].as_str()).collect())
                    .unwrap_or_default();
                format!("p:{text}")
            } else {
                kind.to_owned()
            }
        })
        .collect())
}
fn navigate(s: &mut RichLocalSession, movement: FlowMove) -> Result<RichSelectionKind> {
    s.navigate_flow(&s.snapshot(), movement)?;
    selection(s)
}

#[test]
fn every_flow_atom_kind_is_a_single_whole_node_stop() -> Result {
    for kind in ATOMS {
        let s = session(&[atom(kind, "x")], Some(node("x")?))?;
        let proof = RichSelection::try_new(s.state().document(), node("x")?)?;
        assert_eq!(selected_flow_atom(s.state().document(), &proof)?.as_str(), "x", "{kind}");
    }
    Ok(())
}

#[test]
fn text_edges_and_atom_stops_alternate_in_both_directions() -> Result {
    for kind in ATOMS {
        let mut s = session(
            &[paragraph("a", "Before"), atom(kind, "x"), paragraph("b", "After")],
            Some(caret_at("a", 6, Affinity::After)?),
        )?;
        // Forward from the end of the preceding text: the atom, then the start of the following text.
        assert_eq!(navigate(&mut s, FlowMove::After)?, node("x")?, "{kind}");
        assert_eq!(
            navigate(&mut s, FlowMove::After)?,
            caret_at("b", 0, Affinity::After)?,
            "{kind}"
        );
        // Backward: the atom, then the end of the preceding text with before affinity.
        assert_eq!(navigate(&mut s, FlowMove::Before)?, node("x")?, "{kind}");
        assert_eq!(
            navigate(&mut s, FlowMove::Before)?,
            caret_at("a", 6, Affinity::Before)?,
            "{kind}"
        );
        // An interior caret is not a flow edge; it is retained rather than skipping the atom.
        s.set_selection(&s.snapshot(), Some(caret_at("a", 3, Affinity::After)?))?;
        assert_eq!(s.navigate_flow(&s.snapshot(), FlowMove::After)?, RichLocalOutcome::Unchanged);
        assert_eq!(selection(&s)?, caret_at("a", 3, Affinity::After)?);
        assert_eq!(s.undo_depth(), 0, "{kind}: navigation is not an edit");
    }
    Ok(())
}

#[test]
fn first_last_only_and_adjacent_atoms_keep_reachable_text_through_explicit_paragraphs() -> Result {
    for kind in ATOMS {
        // Only block: both directions are boundaries that retain the node, and Enter /
        // Shift+Enter (insert_paragraph_adjacent) are the way to a caret after / before it.
        for movement in [FlowMove::After, FlowMove::Before] {
            let mut s = session(&[atom(kind, "x")], Some(node("x")?))?;
            let only = kinds(&s)?;
            assert_eq!(s.navigate_flow(&s.snapshot(), movement)?, RichLocalOutcome::Unchanged);
            assert_eq!(selection(&s)?, node("x")?);
            s.insert_paragraph_adjacent(&s.snapshot(), &id("fresh")?, movement)?;
            assert_eq!(selection(&s)?, caret_at("fresh", 0, Affinity::After)?, "{kind}");
            let expected = if movement == FlowMove::After {
                [only[0].as_str(), "p:"]
            } else {
                ["p:", only[0].as_str()]
            };
            assert_eq!(kinds(&s)?, expected, "{kind}");
            s.undo(&s.snapshot())?;
            assert_eq!(selection(&s)?, node("x")?, "{kind}: Undo restores the atom selection");
            s.redo(&s.snapshot())?;
            assert_eq!(selection(&s)?, caret_at("fresh", 0, Affinity::After)?, "{kind}");
        }
        // First block: Before is a boundary; After reaches the following text.
        let mut s = session(&[atom(kind, "x"), paragraph("b", "After")], Some(node("x")?))?;
        assert_eq!(s.navigate_flow(&s.snapshot(), FlowMove::Before)?, RichLocalOutcome::Unchanged);
        assert_eq!(navigate(&mut s, FlowMove::After)?, caret_at("b", 0, Affinity::After)?);
        assert_eq!(navigate(&mut s, FlowMove::Before)?, node("x")?);
        // Last block: After is a boundary; Before reaches the preceding text end.
        let mut s = session(&[paragraph("a", "Before"), atom(kind, "x")], Some(node("x")?))?;
        assert_eq!(s.navigate_flow(&s.snapshot(), FlowMove::After)?, RichLocalOutcome::Unchanged);
        assert_eq!(navigate(&mut s, FlowMove::Before)?, caret_at("a", 6, Affinity::Before)?);
        // Two adjacent atoms with no text between: each is its own stop, and an explicit
        // paragraph creates the caret position between them.
        let mut s = session(&[atom(kind, "x"), atom(kind, "y")], Some(node("x")?))?;
        assert_eq!(navigate(&mut s, FlowMove::After)?, node("y")?, "{kind}");
        assert_eq!(s.navigate_flow(&s.snapshot(), FlowMove::After)?, RichLocalOutcome::Unchanged);
        assert_eq!(navigate(&mut s, FlowMove::Before)?, node("x")?, "{kind}");
        s.insert_paragraph_adjacent(&s.snapshot(), &id("between")?, FlowMove::After)?;
        assert_eq!(selection(&s)?, caret_at("between", 0, Affinity::After)?);
        assert_eq!(kinds(&s)?[1], "p:", "{kind}");
        assert_eq!(navigate(&mut s, FlowMove::After)?, node("y")?, "{kind}");
    }
    Ok(())
}

#[test]
fn a_soft_break_beside_an_atom_stays_in_the_text_block() -> Result {
    for kind in ATOMS {
        let mut s = session(
            &[paragraph("a", "Before"), atom(kind, "x"), paragraph("b", "After")],
            Some(caret_at("a", 6, Affinity::After)?),
        )?;
        let source = kinds(&s)?;
        s.insert_hard_break(&s.snapshot())?;
        assert_eq!(kinds(&s)?, ["p:Before\n", source[1].as_str(), "p:After"], "{kind}");
        assert_eq!(selection(&s)?, caret_at("a", 7, Affinity::After)?);
        // The new end of the text block is still the edge next to the atom.
        assert_eq!(navigate(&mut s, FlowMove::After)?, node("x")?);
        s.set_selection(&s.snapshot(), Some(caret_at("b", 0, Affinity::After)?))?;
        s.insert_hard_break(&s.snapshot())?;
        assert_eq!(kinds(&s)?[2], "p:\nAfter");
        s.undo(&s.snapshot())?;
        s.undo(&s.snapshot())?;
        assert_eq!(kinds(&s)?, source, "{kind}");
        assert!(matches!(selection(&s)?, RichSelectionKind::TextRange { .. }));
    }
    Ok(())
}

#[test]
fn enter_and_typing_on_a_selected_atom_create_text_with_a_caret() -> Result {
    for kind in ATOMS {
        let children = [paragraph("a", "Before"), atom(kind, "x"), paragraph("b", "After")];
        // Enter: paragraph after; Shift+Enter: paragraph before. The atom is retained.
        for (movement, slot) in [(FlowMove::After, 2), (FlowMove::Before, 1)] {
            let mut s = session(&children, Some(node("x")?))?;
            s.insert_paragraph_adjacent(&s.snapshot(), &id("fresh")?, movement)?;
            assert_eq!(kinds(&s)?[slot], "p:", "{kind}");
            assert_eq!(kinds(&s)?.len(), 4);
            assert_eq!(selection(&s)?, caret_at("fresh", 0, Affinity::After)?);
        }
        // Typing replaces the atom with a paragraph holding the key, caret after it.
        let mut s = session(&children, Some(node("x")?))?;
        s.replace_atom_typing_text(&s.snapshot(), &id("typed")?, "Z", 1)?;
        assert_eq!(kinds(&s)?, ["p:Before", "p:Z", "p:After"], "{kind}");
        assert_eq!(selection(&s)?, caret_at("typed", 1, Affinity::After)?);
        s.undo(&s.snapshot())?;
        assert_eq!(selection(&s)?, node("x")?, "{kind}");
        s.redo(&s.snapshot())?;
        assert_eq!(selection(&s)?, caret_at("typed", 1, Affinity::After)?);
    }
    Ok(())
}

#[test]
fn empty_document_recovery_always_leaves_a_valid_caret() -> Result {
    for kind in ATOMS {
        // Deleting the last atom installs an empty floor paragraph at the atom's slot.
        for movement in [FlowMove::Before, FlowMove::After] {
            let mut s = session(&[atom(kind, "x")], Some(node("x")?))?;
            s.delete_atom(&s.snapshot(), &id("floor")?, movement)?;
            assert_eq!(kinds(&s)?, ["p:"], "{kind}");
            assert_eq!(selection(&s)?, caret_at("floor", 0, Affinity::After)?);
            s.undo(&s.snapshot())?;
            assert_eq!(selection(&s)?, node("x")?, "{kind}");
            s.redo(&s.snapshot())?;
            assert_eq!(selection(&s)?, caret_at("floor", 0, Affinity::After)?);
        }
        // Two atoms: deleting one keeps the other selected, deleting that needs the floor.
        let mut s = session(&[atom(kind, "x"), atom(kind, "y")], Some(node("x")?))?;
        s.delete_atom(&s.snapshot(), &id("unused")?, FlowMove::Before)?;
        assert_eq!(selection(&s)?, node("y")?, "{kind}");
        s.delete_atom(&s.snapshot(), &id("floor")?, FlowMove::Before)?;
        assert_eq!(selection(&s)?, caret_at("floor", 0, Affinity::After)?);
        s.undo(&s.snapshot())?;
        s.undo(&s.snapshot())?;
        assert_eq!(kinds(&s)?.len(), 2);
        assert_eq!(selection(&s)?, node("x")?, "{kind}");
        // Select All + Delete on text and an atom: one empty paragraph with a caret, and
        // Undo returns to the whole-document selection; Redo to the caret.
        let mut s = session(
            &[paragraph("a", "Before"), atom(kind, "x")],
            Some(caret_at("a", 0, Affinity::After)?),
        )?;
        s.select_document(&s.snapshot())?;
        s.replace_document_plain_text(&s.snapshot(), &id("empty")?, "")?;
        assert_eq!(kinds(&s)?, ["p:"], "{kind}");
        assert_eq!(selection(&s)?, caret_at("empty", 0, Affinity::After)?);
        s.undo(&s.snapshot())?;
        assert_eq!(selection(&s)?, RichSelectionKind::Document);
        assert_eq!(kinds(&s)?.len(), 2);
        s.redo(&s.snapshot())?;
        assert_eq!(selection(&s)?, caret_at("empty", 0, Affinity::After)?);
    }
    Ok(())
}
