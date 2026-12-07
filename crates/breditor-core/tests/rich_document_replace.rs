//! Whole-document clipboard replacement for the original selection family: no document scope is
//! required or created, and Undo restores the exact previous content and text/node/grid selection.
#![cfg(feature = "experimental-rich-content")]
#[path = "support/coverage_fixture.rs"]
mod fixture;
use breditor_core::{
    codec::{DocumentJsonCodecV2, RichSessionJsonCodec, RichTypingSessionJsonCodec},
    document::{Format, FormatSet, PropertyMap},
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, CellId, ColumnId, RichClipboardFragment, RichClipboardNamespace, RichDocument,
        RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichSelection,
        RichSelectionKind, RichTextPoint, RowId, TableId, standard_inline_extension_v1,
    },
    schema::{CompiledSchema, DocumentLimits, SchemaId, SchemaVersion},
    session::HistoryCapacity,
    state::EditorContext,
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;
fn setup(root: &Value) -> Result<(EditorContext, RichLocalSession)> {
    let schema = CompiledSchema::try_compile_rich_content_profile_v3(
        SchemaId::new(
            QualifiedName::try_new("example/document-replace")?,
            SchemaVersion::try_new(1)?,
        ),
        &ExtensionSet::try_new(vec![standard_inline_extension_v1()], ExtensionLimits::default())?,
    )?;
    let context = EditorContext::new(schema, DocumentLimits::default());
    let input=json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/document-replace","version":1},"schemaFingerprint":context.schema().fingerprint().to_string(),"root":root}).to_string();
    let document = RichDocument::try_admit(
        context.schema(),
        DocumentJsonCodecV2::new(context.schema().clone()).decode(&input)?,
        context.limits(),
    )?;
    let session =
        RichLocalSession::try_new(context.clone(), document, None, HistoryCapacity::try_new(100)?)?;
    Ok((context, session))
}
/// Original-family checkpoints only: a document selection anywhere would make these refuse.
fn saved(c: &EditorContext, s: &RichLocalSession) -> Result<String> {
    Ok(if s.typing_history_enabled() {
        RichTypingSessionJsonCodec::new(c.clone()).encode(s)?
    } else {
        RichSessionJsonCodec::new(c.clone()).encode(s)?
    })
}
fn restored(c: &EditorContext, s: &RichLocalSession, input: &str) -> Result<RichLocalSession> {
    Ok(if s.typing_history_enabled() {
        RichTypingSessionJsonCodec::new(c.clone()).decode(input)?
    } else {
        RichSessionJsonCodec::new(c.clone()).decode(input)?
    })
}
fn point(id: &str, offset: u64) -> Result<RichTextPoint> {
    Ok(RichTextPoint::new(BlockId::try_new(id)?, TextOffset::try_new(offset)?, Affinity::After))
}
fn clipboard(
    c: &EditorContext,
    s: &RichLocalSession,
    kind: RichSelectionKind,
) -> Result<RichClipboardFragment> {
    let selection = RichSelection::try_new(s.state().document(), kind)?;
    RichClipboardFragment::copy_selection(c, s.state().document(), &selection)?
        .ok_or("clipboard".into())
}
fn selection(s: &RichLocalSession) -> Option<RichSelectionKind> {
    s.state().selection().map(|value| value.kind().clone())
}
fn clips(c: &EditorContext) -> Result<Vec<RichClipboardFragment>> {
    let (_, donor) = setup(&fixture::root())?;
    let cell = CellId::new(TableId::try_new("t")?, RowId::try_new("r1")?, ColumnId::try_new("c1")?);
    Ok(vec![
        clipboard(
            c,
            &donor,
            RichSelectionKind::TextRange { anchor: point("q1", 0)?, focus: point("q1", 2)? },
        )?,
        clipboard(c, &donor, RichSelectionKind::Node(BlockId::try_new("table")?))?,
        clipboard(c, &donor, RichSelectionKind::Node(BlockId::try_new("image")?))?,
        clipboard(c, &donor, RichSelectionKind::Grid { anchor: cell.clone(), focus: cell })?,
        clipboard(c, &donor, RichSelectionKind::Document)?,
    ])
}

#[test]
fn replacement_needs_no_document_scope_and_undo_restores_exact_previous_selection() -> Result {
    let (context, _) = setup(&fixture::root())?;
    let befores = [
        None,
        Some(RichSelectionKind::TextRange { anchor: point("q1", 1)?, focus: point("q1", 1)? }),
        Some(RichSelectionKind::TextRange { anchor: point("q1", 0)?, focus: point("code", 3)? }),
        Some(RichSelectionKind::Node(BlockId::try_new("image")?)),
    ];
    for natural in [false, true] {
        for before_selection in &befores {
            for (index, clip) in clips(&context)?.iter().enumerate() {
                let (_, mut s) = setup(&fixture::root())?;
                if natural {
                    s.enable_typing_history(&s.snapshot())?;
                }
                s.set_selection(&s.snapshot(), before_selection.clone())?;
                let before = s.state().document().document().clone();
                let outcome = s.replace_document_clipboard(
                    &s.snapshot(),
                    clip,
                    &mut RichClipboardNamespace::try_new(&format!("replace-{index}"))?,
                )?;
                assert_eq!(outcome, RichLocalOutcome::ContentCommitted);
                assert_eq!((s.undo_depth(), s.redo_depth()), (1, 0));
                assert!(s.state().pending_formats().is_none());
                let after = s.state().document().document().clone();
                let caret = selection(&s).ok_or("caret")?;
                let RichSelectionKind::TextRange { anchor, focus } = &caret else {
                    return Err("collapsed caret".into());
                };
                assert_eq!(anchor, focus);
                let root = after.root().as_element().ok_or("root")?;
                let last = root
                    .children()
                    .get(root.children().len() - 1)
                    .and_then(breditor_core::document::NodeRef::as_element)
                    .ok_or("tail")?;
                if index == 0 {
                    assert_eq!(root.children().len(), 1);
                    assert_eq!(focus.offset().get(), 2);
                } else {
                    assert_eq!(last.kind().as_str(), "breditor/paragraph");
                    assert!(last.children().is_empty());
                    assert_eq!(focus.offset(), TextOffset::ZERO);
                }
                // The original family saves and restores every state, including the before-UI.
                let exact = saved(&context, &s)?;
                let mut recovered = restored(&context, &s, &exact)?;
                assert_eq!(saved(&context, &recovered)?, exact);
                for undo in [true, false, true, false] {
                    if undo {
                        assert_eq!(s.undo(&s.snapshot())?, RichLocalOutcome::UndoApplied);
                        recovered.undo(&recovered.snapshot())?;
                        assert_eq!(s.state().document().document(), &before);
                        assert_eq!(&selection(&s), before_selection);
                    } else {
                        assert_eq!(s.redo(&s.snapshot())?, RichLocalOutcome::RedoApplied);
                        recovered.redo(&recovered.snapshot())?;
                        assert_eq!(s.state().document().document(), &after);
                        assert_eq!(selection(&s).as_ref(), Some(&caret));
                    }
                    assert_eq!(saved(&context, &s)?, saved(&context, &recovered)?);
                }
            }
        }
    }
    Ok(())
}

#[test]
fn replacement_clears_pending_formats_and_isolates_natural_typing() -> Result {
    let (context, mut s) = setup(&fixture::root())?;
    let clip = clipboard(&context, &s, RichSelectionKind::Document)?;
    s.enable_typing_history(&s.snapshot())?;
    s.set_selection(
        &s.snapshot(),
        Some(RichSelectionKind::TextRange { anchor: point("q1", 0)?, focus: point("q1", 0)? }),
    )?;
    for (text, clock) in [("A", 1), ("B", 2)] {
        s.insert_typing_text(&s.snapshot(), text, clock)?;
    }
    let strong = Format::new(QualifiedName::try_new("breditor/strong")?, PropertyMap::default());
    s.set_pending_formats(&s.snapshot(), Some(FormatSet::try_from_formats(vec![strong])?))?;
    assert!(s.state().pending_formats().is_some());
    let typed = s.state().document().clone();
    let typed_selection = selection(&s);
    s.replace_document_clipboard(
        &s.snapshot(),
        &clip,
        &mut RichClipboardNamespace::try_new("burst")?,
    )?;
    assert!(s.state().pending_formats().is_none());
    for (text, clock) in [("C", 3), ("D", 4)] {
        s.insert_typing_text(&s.snapshot(), text, clock)?;
    }
    assert_eq!(s.undo_depth(), 3);
    let bytes = saved(&context, &s)?;
    assert_eq!(serde_json::from_str::<Value>(&bytes)?["groups"], json!([2, 1, 2]));
    s.undo(&s.snapshot())?;
    s.undo(&s.snapshot())?;
    assert_eq!(s.state().document().document(), typed.document());
    assert_eq!(selection(&s), typed_selection);
    Ok(())
}

#[test]
fn stale_read_only_and_identity_refusals_retain_everything() -> Result {
    use breditor_core::rich_content::{
        CausalStamp, RichClipboardError, RichClipboardIdAllocator,
        RichClipboardIdentityKind as Kind,
    };
    struct Collision {
        safe: RichClipboardNamespace,
        kind: Kind,
        value: String,
    }
    impl RichClipboardIdAllocator for Collision {
        fn next(&mut self, kind: Kind) -> std::result::Result<String, RichClipboardError> {
            if kind == self.kind { Ok(self.value.clone()) } else { self.safe.next(kind) }
        }
        fn merge_stamp(&mut self) -> std::result::Result<CausalStamp, RichClipboardError> {
            self.safe.merge_stamp()
        }
    }
    let (c, mut s) = setup(&fixture::root())?;
    let copied = clipboard(&c, &s, RichSelectionKind::Document)?
        .rekeyed(&c, &mut RichClipboardNamespace::try_new("donor")?)?;
    // Some history on both stacks, a text selection and pending formats must all survive refusal.
    s.set_selection(
        &s.snapshot(),
        Some(RichSelectionKind::TextRange { anchor: point("q1", 0)?, focus: point("q1", 0)? }),
    )?;
    s.insert_plain_text(&s.snapshot(), "one")?;
    s.insert_plain_text(&s.snapshot(), "two")?;
    s.undo(&s.snapshot())?;
    let strong = Format::new(QualifiedName::try_new("breditor/strong")?, PropertyMap::default());
    s.set_pending_formats(&s.snapshot(), Some(FormatSet::try_from_formats(vec![strong])?))?;
    let exact = saved(&c, &s)?;
    let revision = s.snapshot();
    for (kind, value) in [
        (Kind::Block, "q1"),
        (Kind::Table, "t"),
        (Kind::Row, "r0"),
        (Kind::Column, "c0"),
        (Kind::Image, "img"),
        (Kind::AssetGeneration, "gen"),
        (Kind::Merge, "m"),
    ] {
        let mut ids =
            Collision { safe: RichClipboardNamespace::try_new("safe")?, kind, value: value.into() };
        assert!(s.replace_document_clipboard(&s.snapshot(), &copied, &mut ids).is_err());
        assert_eq!(saved(&c, &s)?, exact);
        assert_eq!((s.undo_depth(), s.redo_depth()), (1, 1));
    }
    s.set_read_only(&s.snapshot(), true)?;
    let read_only = saved(&c, &s)?;
    assert!(matches!(
        s.replace_document_clipboard(
            &revision,
            &copied,
            &mut RichClipboardNamespace::try_new("guard")?
        ),
        Err(RichLocalSessionError::StaleSnapshot)
    ));
    assert!(matches!(
        s.replace_document_clipboard(
            &s.snapshot(),
            &copied,
            &mut RichClipboardNamespace::try_new("guard")?
        ),
        Err(RichLocalSessionError::ReadOnly)
    ));
    assert_eq!(saved(&c, &s)?, read_only);
    Ok(())
}

#[test]
fn whole_root_replacement_is_not_limited_to_sixty_four_blocks() -> Result {
    let mut root = fixture::root();
    root["children"] =
        json!((0..70).map(|i| fixture::paragraph(&format!("source-{i}"), "S")).collect::<Vec<_>>());
    let (c, donor) = setup(&root)?;
    let copied = clipboard(&c, &donor, RichSelectionKind::Document)?;
    let (_, mut s) = setup(&root)?;
    s.replace_document_clipboard(
        &s.snapshot(),
        &copied,
        &mut RichClipboardNamespace::try_new("many")?,
    )?;
    assert_eq!(
        s.state().document().document().root().as_element().ok_or("root")?.children().len(),
        71
    );
    Ok(())
}
