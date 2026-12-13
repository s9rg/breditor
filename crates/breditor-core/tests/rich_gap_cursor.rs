//! Gap cursor (`docs/RICH_GAP_CURSOR.md`): admission, movement, text at a gap,
//! Backspace/Delete neighbour selection and the checkpoint downgrade.
#![cfg(feature = "experimental-rich-content")]
use breditor_core::{
    codec::{DocumentJsonCodecV2, RichSessionJsonCodec},
    document::{FormatSet, TextFragment, TextRun},
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, CausalStamp, ChangeId, FlowMove, FlowNavigationOutcome, ReplicaId,
        RichClipboardError, RichClipboardIdAllocator, RichClipboardIdentityKind, RichDocument,
        RichFlowParent, RichFlowPosition, RichGap, RichLocalOutcome, RichLocalSession,
        RichLocalSessionError, RichSelection, RichSelectionError, RichSelectionKind,
        RichTextDropEffect, RichTextDropError, RichTextPoint, navigate_flow,
        navigate_flow_with_gaps,
    },
    schema::{CompiledSchema, DocumentLimits, SchemaId, SchemaVersion},
    session::HistoryCapacity,
    state::EditorContext,
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn id(s: &str) -> Result<BlockId> {
    Ok(BlockId::try_new(s)?)
}
fn node(s: &str) -> Result<RichSelectionKind> {
    Ok(RichSelectionKind::Node(id(s)?))
}
fn gap(before: Option<&str>) -> Result<RichSelectionKind> {
    Ok(RichSelectionKind::Gap(RichGap::new(RichFlowPosition::new(
        RichFlowParent::Document,
        before.map(id).transpose()?,
    ))))
}
fn prose(s: &str, value: &str) -> Value {
    json!({"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":s},"children":[{"kind":"text","text":value,"formats":[]}]})
}
fn context() -> Result<EditorContext> {
    let schema_id =
        SchemaId::new(QualifiedName::try_new("example/gap-cursor")?, SchemaVersion::try_new(1)?);
    let extensions = ExtensionSet::try_new(vec![], ExtensionLimits::default())?;
    let schema = CompiledSchema::try_compile_rich_content_profile(schema_id, &extensions)?;
    Ok(EditorContext::new(schema, DocumentLimits::default()))
}
/// The fixture's table, alone or between two paragraphs.
fn session(
    c: &EditorContext,
    with_text: bool,
    selection: RichSelectionKind,
) -> Result<RichLocalSession> {
    let mut root: Value = serde_json::from_str(include_str!("fixtures/rich-local-root.json"))?;
    if with_text {
        let children = root["children"].as_array_mut().ok_or("root")?;
        children.insert(0, prose("before", "ab"));
        children.push(prose("after", "End"));
    }
    let input=json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/gap-cursor","version":1},"schemaFingerprint":c.schema().fingerprint().to_string(),"root":root}).to_string();
    let doc = RichDocument::try_admit(
        c.schema(),
        DocumentJsonCodecV2::new(c.schema().clone())
            .with_limits(c.limits().clone())
            .decode(&input)?,
        c.limits(),
    )?;
    Ok(RichLocalSession::try_new(c.clone(), doc, Some(selection), HistoryCapacity::default())?)
}
fn moved(
    a: &RichLocalSession,
    source: RichSelectionKind,
    movement: FlowMove,
) -> Result<RichSelectionKind> {
    let doc = a.state().document();
    let proof = RichSelection::try_new(doc, source)?;
    let FlowNavigationOutcome::Moved(result) = navigate_flow_with_gaps(doc, &proof, movement)?
    else {
        return Err("expected move".into());
    };
    Ok(result.kind().clone())
}

#[test]
fn a_sole_atom_has_gaps_on_both_sides_with_its_nearest_atom() -> Result {
    let c = context()?;
    let a = session(&c, false, node("table-block")?)?;
    assert_eq!(moved(&a, node("table-block")?, FlowMove::After)?, gap(None)?);
    assert_eq!(moved(&a, node("table-block")?, FlowMove::Before)?, gap(Some("table-block"))?);
    for kind in [gap(None)?, gap(Some("table-block"))?] {
        let admitted = RichSelection::try_new(a.state().document(), kind)?;
        let RichSelectionKind::Gap(value) = admitted.kind() else { return Err("gap".into()) };
        assert_eq!(value.nearest_atom(), Some(&id("table-block")?));
    }
    // From a gap, the atom on the side of travel; past the edge, nothing.
    assert_eq!(moved(&a, gap(None)?, FlowMove::Before)?, node("table-block")?);
    assert_eq!(moved(&a, gap(Some("table-block"))?, FlowMove::After)?, node("table-block")?);
    let proof = RichSelection::try_new(a.state().document(), gap(None)?)?;
    assert!(matches!(
        navigate_flow_with_gaps(a.state().document(), &proof, FlowMove::After)?,
        FlowNavigationOutcome::Boundary(FlowMove::After)
    ));
    Ok(())
}

#[test]
fn no_gap_where_a_caret_exists_and_gap_free_navigation_is_unchanged() -> Result {
    let c = context()?;
    let a = session(&c, true, node("table-block")?)?;
    let doc = a.state().document();
    for before in [None, Some("before"), Some("table-block"), Some("after")] {
        assert!(matches!(
            RichSelection::try_new(doc, gap(before)?),
            Err(RichSelectionError::NotAGap)
        ));
    }
    assert!(matches!(
        RichSelection::try_new(doc, gap(Some("missing"))?),
        Err(RichSelectionError::MissingTarget)
    ));
    let proof = RichSelection::try_new(doc, node("table-block")?)?;
    for movement in [FlowMove::Before, FlowMove::After] {
        let FlowNavigationOutcome::Moved(plain) = navigate_flow(doc, &proof, movement)? else {
            return Err("plain move".into());
        };
        assert_eq!(&moved(&a, node("table-block")?, movement)?, plain.kind());
    }
    Ok(())
}

#[test]
fn text_at_a_gap_is_one_paragraph_and_one_undo_step() -> Result {
    let c = context()?;
    for (before, text) in [(None, "Hi 🙂"), (Some("table-block"), ""), (None, "")] {
        let mut a = session(&c, false, gap(before)?)?;
        let original = a.state().document().document().clone();
        a.insert_text_at_gap(&a.snapshot(), &id("fresh")?, text)?;
        let doc = a.state().document();
        let path = doc.block_path(&id("fresh")?).ok_or("fresh paragraph")?;
        assert_eq!(path.to_vec(), vec![u32::from(before.is_none())]);
        let RichSelectionKind::TextRange { anchor, focus } =
            a.state().selection().ok_or("selection")?.kind()
        else {
            return Err("caret".into());
        };
        let end = RichTextPoint::new(
            id("fresh")?,
            TextOffset::try_new(text.encode_utf16().count() as u64)?,
            Affinity::After,
        );
        assert_eq!((anchor, focus), (&end, &end));
        a.undo(&a.snapshot())?;
        assert_eq!(a.state().document().document(), &original);
    }
    Ok(())
}

#[test]
fn text_at_a_gap_rejects_line_breaks_reused_ids_and_non_gaps_atomically() -> Result {
    let c = context()?;
    let mut a = session(&c, false, gap(None)?)?;
    let original = a.state().document().document().clone();
    assert!(a.insert_text_at_gap(&a.snapshot(), &id("fresh")?, "a\nb").is_err());
    assert!(a.insert_text_at_gap(&a.snapshot(), &id("table-block")?, "x").is_err());
    let mut b = session(&c, false, node("table-block")?)?;
    assert!(b.insert_text_at_gap(&b.snapshot(), &id("fresh")?, "x").is_err());
    assert_eq!(a.state().document().document(), &original);
    assert_eq!(a.state().selection().ok_or("selection")?.kind(), &gap(None)?);
    Ok(())
}

#[test]
fn backspace_and_delete_at_a_gap_select_the_neighbour_atom_and_delete_nothing() -> Result {
    let c = context()?;
    let mut a = session(&c, false, gap(None)?)?;
    assert_eq!(
        a.select_gap_neighbour(&a.snapshot(), FlowMove::After)?,
        RichLocalOutcome::Unchanged
    );
    a.select_gap_neighbour(&a.snapshot(), FlowMove::Before)?;
    assert_eq!(a.state().selection().ok_or("selection")?.kind(), &node("table-block")?);
    let mut b = session(&c, false, gap(Some("table-block"))?)?;
    b.select_gap_neighbour(&b.snapshot(), FlowMove::After)?;
    assert_eq!(b.state().selection().ok_or("selection")?.kind(), &node("table-block")?);
    Ok(())
}

#[test]
fn session_navigation_moves_through_gaps_without_content_or_history() -> Result {
    let c = context()?;
    let mut a = session(&c, false, node("table-block")?)?;
    let original = a.state().document().document().clone();
    a.navigate_flow_with_gaps(&a.snapshot(), FlowMove::After)?;
    assert_eq!(a.state().selection().ok_or("selection")?.kind(), &gap(None)?);
    a.navigate_flow_with_gaps(&a.snapshot(), FlowMove::Before)?;
    assert_eq!(a.state().selection().ok_or("selection")?.kind(), &node("table-block")?);
    assert_eq!(a.state().document().document(), &original);
    assert!(a.undo(&a.snapshot()).is_err() || a.state().document().document() == &original);
    Ok(())
}

#[test]
fn checkpoints_record_a_gap_as_its_nearest_atom() -> Result {
    let c = context()?;
    let a = session(&c, false, gap(None)?)?;
    let saved = RichSessionJsonCodec::new(c.clone()).encode(&a)?;
    assert!(!saved.contains("\"gap\""));
    let restored = RichSessionJsonCodec::new(c.clone()).decode(&saved)?;
    assert_eq!(restored.state().selection().ok_or("selection")?.kind(), &node("table-block")?);
    Ok(())
}

#[test]
fn typing_at_a_gap_joins_the_typing_group_so_one_undo_removes_paragraph_and_run() -> Result {
    let c = context()?;
    let mut a = session(&c, false, gap(None)?)?;
    a.enable_typing_history(&a.snapshot())?;
    let original = a.state().document().document().clone();
    assert_eq!(
        a.insert_typing_text_at_gap(&a.snapshot(), &id("fresh")?, "", 100)?,
        RichLocalOutcome::Unchanged
    );
    a.insert_typing_text_at_gap(&a.snapshot(), &id("fresh")?, "H", 100)?;
    a.insert_typing_text(&a.snapshot(), "i", 200)?;
    assert!(a.state().document().block_path(&id("fresh")?).is_some());
    a.undo(&a.snapshot())?;
    assert_eq!(a.state().document().document(), &original);
    // Without typing history the typing variant refuses (the controller uses insert_text_at_gap).
    let mut b = session(&c, false, gap(None)?)?;
    assert!(b.insert_typing_text_at_gap(&b.snapshot(), &id("fresh")?, "H", 1).is_err());
    Ok(())
}

#[test]
fn an_inline_paste_at_a_gap_is_one_fresh_paragraph_and_one_undo_step() -> Result {
    let c = context()?;
    let mut a = session(&c, false, gap(Some("table-block"))?)?;
    let original = a.state().document().document().clone();
    let fragment = TextFragment::from(TextRun::try_new("Pasted", FormatSet::default())?);
    a.paste_text_at_gap(&a.snapshot(), &id("fresh")?, &fragment)?;
    assert_eq!(a.state().document().block_path(&id("fresh")?).ok_or("fresh")?.to_vec(), vec![0]);
    let end = RichTextPoint::new(id("fresh")?, TextOffset::try_new(6)?, Affinity::After);
    assert_eq!(
        a.state().selection().ok_or("selection")?.kind(),
        &RichSelectionKind::TextRange { anchor: end.clone(), focus: end }
    );
    a.undo(&a.snapshot())?;
    assert_eq!(a.state().document().document(), &original);
    Ok(())
}

/// Fresh clipboard identities for drops, as a host allocation would give them.
#[derive(Default)]
struct DropIds(u64);
impl RichClipboardIdAllocator for DropIds {
    fn next(
        &mut self,
        kind: RichClipboardIdentityKind,
    ) -> std::result::Result<String, RichClipboardError> {
        self.0 += 1;
        Ok(format!("drop-{kind:?}-{}", self.0))
    }
    fn merge_stamp(&mut self) -> std::result::Result<CausalStamp, RichClipboardError> {
        Ok(CausalStamp::new(
            100,
            ChangeId::new(ReplicaId::try_new(7).map_err(|_| RichClipboardError::Allocation)?, 10),
        ))
    }
}
/// `a` = `ab` + strong `c`, `b` = `def`, the fixture's table, then `extra` blocks.
fn drop_session(c: &EditorContext, extra: Vec<Value>) -> Result<RichLocalSession> {
    let mut root: Value = serde_json::from_str(include_str!("fixtures/rich-local-root.json"))?;
    let children = root["children"].as_array_mut().ok_or("root")?;
    children.insert(0, prose("b", "def"));
    children.insert(
        0,
        json!({"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":"a"},"children":[
            {"kind":"text","text":"ab","formats":[]},
            {"kind":"text","text":"c","formats":[{"type":"breditor/strong","properties":{}}]}]}),
    );
    children.extend(extra);
    let input=json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/gap-cursor","version":1},"schemaFingerprint":c.schema().fingerprint().to_string(),"root":root}).to_string();
    let doc = RichDocument::try_admit(
        c.schema(),
        DocumentJsonCodecV2::new(c.schema().clone())
            .with_limits(c.limits().clone())
            .decode(&input)?,
        c.limits(),
    )?;
    Ok(RichLocalSession::try_new(c.clone(), doc, None, HistoryCapacity::default())?)
}
fn range(from: (&str, u64), to: (&str, u64)) -> Result<RichSelectionKind> {
    Ok(RichSelectionKind::TextRange {
        anchor: RichTextPoint::new(id(from.0)?, TextOffset::try_new(from.1)?, Affinity::After),
        focus: RichTextPoint::new(id(to.0)?, TextOffset::try_new(to.1)?, Affinity::After),
    })
}
fn end_position() -> RichFlowPosition {
    RichFlowPosition::new(RichFlowParent::Document, None)
}
fn root_children(c: &EditorContext, a: &RichLocalSession) -> Result<Vec<Value>> {
    let json: Value = serde_json::from_str(
        &DocumentJsonCodecV2::new(c.schema().clone()).encode(a.state().document().document())?,
    )?;
    Ok(json["root"]["children"].as_array().ok_or("children")?.clone())
}

#[test]
fn a_one_block_drop_onto_a_gap_moves_its_runs_with_formats_in_one_undo_step() -> Result {
    let c = context()?;
    let mut a = drop_session(&c, vec![])?;
    let original = a.state().document().document().clone();
    a.drop_text_at_gap(
        &a.snapshot(),
        range(("a", 1), ("a", 3))?,
        &end_position(),
        RichTextDropEffect::Move,
        &mut DropIds::default(),
    )?;
    let children = root_children(&c, &a)?;
    let moved = children.last().ok_or("moved")?;
    assert_eq!(moved["type"], "breditor/paragraph");
    assert_eq!(
        moved["children"],
        json!([{"kind":"text","text":"b","formats":[]},
               {"kind":"text","text":"c","formats":[{"type":"breditor/strong","properties":{}}]}])
    );
    assert_eq!(children[0]["children"], json!([{"kind":"text","text":"a","formats":[]}]));
    let fresh = id(moved["properties"]["breditor/block-id"].as_str().ok_or("id")?)?;
    assert_eq!(
        a.state().selection().ok_or("selection")?.kind(),
        &RichSelectionKind::TextRange {
            anchor: RichTextPoint::new(fresh.clone(), TextOffset::ZERO, Affinity::After),
            focus: RichTextPoint::new(fresh, TextOffset::try_new(2)?, Affinity::After),
        }
    );
    a.undo(&a.snapshot())?;
    assert_eq!(a.state().document().document(), &original);
    Ok(())
}

#[test]
fn a_multi_block_drop_onto_a_gap_moves_whole_blocks_and_a_copy_keeps_the_source() -> Result {
    let c = context()?;
    let mut a = drop_session(&c, vec![])?;
    let original = a.state().document().document().clone();
    a.drop_text_at_gap(
        &a.snapshot(),
        range(("b", 2), ("a", 1))?,
        &end_position(),
        RichTextDropEffect::Move,
        &mut DropIds::default(),
    )?;
    let children = root_children(&c, &a)?;
    let texts: Vec<String> = children
        .iter()
        .map(|n| {
            n["children"]
                .as_array()
                .map_or_else(String::new, |r| r.iter().filter_map(|t| t["text"].as_str()).collect())
        })
        .collect();
    // The joined deletion leaves "a" + "f"; the moved blocks follow the table.
    assert_eq!(texts.first().map(String::as_str), Some("af"));
    assert_eq!(texts[texts.len() - 2..], ["bc".to_owned(), "de".to_owned()]);
    assert_eq!(
        children[children.len() - 2]["children"][1]["formats"],
        json!([{"type":"breditor/strong","properties":{}}])
    );
    a.undo(&a.snapshot())?;
    assert_eq!(a.state().document().document(), &original);
    let mut b = drop_session(&c, vec![])?;
    b.drop_text_at_gap(
        &b.snapshot(),
        range(("a", 0), ("b", 3))?,
        &end_position(),
        RichTextDropEffect::Copy,
        &mut DropIds::default(),
    )?;
    let copied = root_children(&c, &b)?;
    assert_eq!(copied.len(), 5);
    assert_eq!(copied[1]["children"], json!([{"kind":"text","text":"def","formats":[]}]));
    Ok(())
}

#[test]
fn a_drop_onto_a_gap_inside_its_source_or_onto_a_non_gap_publishes_nothing() -> Result {
    let c = context()?;
    let rule = json!({"kind":"element","type":"breditor/image","entityId":null,"properties":{"breditor/block-id":"r","breditor/image-id":"image-r","breditor/asset-id":"asset","breditor/asset-generation":"generation","breditor/decorative":true,"breditor/alt-text":""},"children":[
        {"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":"r-caption"},"children":[]}]});
    let mut a = drop_session(&c, vec![rule, prose("z", "xyz")])?;
    let original = a.state().document().document().clone();
    // The gap between the table and the image lies inside a range from `a` to `z`.
    let inside = RichFlowPosition::new(RichFlowParent::Document, Some(id("r")?));
    assert!(matches!(
        a.drop_text_at_gap(
            &a.snapshot(),
            range(("a", 1), ("z", 1))?,
            &inside,
            RichTextDropEffect::Move,
            &mut DropIds::default()
        ),
        Err(RichLocalSessionError::TextDrop(RichTextDropError::InsideSource))
    ));
    // Before `b` is beside text, so it is not a gap.
    let text_side = RichFlowPosition::new(RichFlowParent::Document, Some(id("b")?));
    assert!(
        a.drop_text_at_gap(
            &a.snapshot(),
            range(("a", 0), ("a", 1))?,
            &text_side,
            RichTextDropEffect::Move,
            &mut DropIds::default()
        )
        .is_err()
    );
    // A collapsed source is refused.
    assert!(
        a.drop_text_at_gap(
            &a.snapshot(),
            range(("a", 1), ("a", 1))?,
            &inside,
            RichTextDropEffect::Move,
            &mut DropIds::default()
        )
        .is_err()
    );
    assert_eq!(a.state().document().document(), &original);
    // The same gap accepts a source outside it, and one Undo restores the document.
    a.drop_text_at_gap(
        &a.snapshot(),
        range(("z", 0), ("z", 1))?,
        &inside,
        RichTextDropEffect::Move,
        &mut DropIds::default(),
    )?;
    assert_ne!(a.state().document().document(), &original);
    a.undo(&a.snapshot())?;
    assert_eq!(a.state().document().document(), &original);
    Ok(())
}
