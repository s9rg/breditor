//! The encoded Document V2 byte limit (`DocumentLimits::max_json_bytes`) at local commit: an edit
//! to exactly the limit is admitted, one byte over is refused atomically with a document-limit
//! cause, and the owner stays readable, savable and editable. Growth only: an edit that keeps or
//! shrinks a document already above the limit is admitted.
#![cfg(feature = "experimental-rich-content")]
use breditor_core::{
    codec::{DocumentJsonCodecV2, RichSessionJsonCodec},
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, RichDocument, RichLimit, RichLimitCause, RichLocalOutcome, RichLocalSession,
        RichLocalSessionError, RichSelectionKind, RichTextPoint,
    },
    schema::{CompiledSchema, DocumentLimits, SchemaId, SchemaVersion},
    session::HistoryCapacity,
    state::EditorContext,
};
use serde_json::json;
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const TEXT: &str = "Quotes \" and slashes \\ encode as two bytes each.";

fn input(schema: &CompiledSchema) -> String {
    json!({"format":"breditor/document","formatVersion":2,
        "schema":{"name":schema.id().name().as_str(),"version":schema.id().version().get()},
        "schemaFingerprint":schema.fingerprint().to_string(),
        "root":{"kind":"element","type":"breditor/document","entityId":null,
            "properties":{"breditor/document-id":"room"},
            "children":[{"kind":"element","type":"breditor/paragraph","entityId":null,
                "properties":{"breditor/block-id":"p"},
                "children":[{"kind":"text","text":TEXT,"formats":[]}]}]}})
    .to_string()
}

/// An owner whose context allows `maximum` encoded bytes, opened on the fixture document.
fn owner(maximum: usize) -> Result<(EditorContext, RichLocalSession, usize)> {
    let schema = CompiledSchema::try_compile_rich_content_profile(
        SchemaId::new(QualifiedName::try_new("example/encoded-limit")?, SchemaVersion::try_new(1)?),
        &ExtensionSet::try_new(vec![], ExtensionLimits::default())?,
    )?;
    let json = input(&schema);
    let document = DocumentJsonCodecV2::new(schema.clone()).decode(&json)?;
    let context =
        EditorContext::new(schema, DocumentLimits::default().with_max_json_bytes(maximum));
    let document = RichDocument::try_admit(context.schema(), document, context.limits())?;
    let session =
        RichLocalSession::try_new(context.clone(), document, None, HistoryCapacity::try_new(100)?)?;
    Ok((context, session, json.len()))
}

fn point(offset: u64) -> Result<RichTextPoint> {
    Ok(RichTextPoint::new(BlockId::try_new("p")?, TextOffset::try_new(offset)?, Affinity::After))
}

fn select(session: &mut RichLocalSession, anchor: u64, focus: u64) -> Result {
    let kind = RichSelectionKind::TextRange { anchor: point(anchor)?, focus: point(focus)? };
    session.set_selection(&session.snapshot(), Some(kind))?;
    Ok(())
}

/// The document as the default 16 MiB codec writes it, even above the owner's own lower limit.
fn encoded(context: &EditorContext, session: &RichLocalSession) -> Result<String> {
    Ok(DocumentJsonCodecV2::new(context.schema().clone())
        .encode(session.state().document().document())?)
}

fn refused_unchanged(
    context: &EditorContext,
    session: &mut RichLocalSession,
    text: &str,
) -> Result {
    let before = encoded(context, session)?;
    let (revision, undo, redo) =
        (session.state().revision(), session.undo_depth(), session.redo_depth());
    let snapshot = session.snapshot();
    let error = session.insert_plain_text(&snapshot, text).err().ok_or("growth past the limit")?;
    assert!(matches!(error, RichLocalSessionError::EncodedSizeLimit), "{error:?}");
    assert_eq!(error.limit_cause(), Some(RichLimit::Document));
    assert_eq!(encoded(context, session)?, before);
    assert_eq!(session.state().revision(), revision);
    assert_eq!((session.undo_depth(), session.redo_depth()), (undo, redo));
    // The refusal publishes nothing, so the same observation is still current.
    assert_eq!(session.insert_plain_text(&snapshot, "")?, RichLocalOutcome::Unchanged);
    Ok(())
}

#[test]
fn an_edit_to_exactly_the_limit_commits_and_one_byte_over_is_refused() -> Result {
    let (_, measure, at) = owner(usize::MAX)?;
    drop(measure);
    let (context, mut session, _) = owner(at)?;
    assert_eq!(encoded(&context, &session)?.len(), at);
    let end = u64::try_from(TEXT.encode_utf16().count())?;

    // At the limit: one more letter is refused, and so is an escaped quote (two bytes).
    select(&mut session, end, end)?;
    refused_unchanged(&context, &mut session, "x")?;
    refused_unchanged(&context, &mut session, "\"")?;

    // Replace two letters with one: one byte below. Then one letter reaches exactly the limit.
    select(&mut session, 0, 2)?;
    assert_eq!(
        session.replace_selection_plain_text(&session.snapshot(), "q")?,
        RichLocalOutcome::ContentCommitted
    );
    assert_eq!(encoded(&context, &session)?.len(), at - 1);
    assert_eq!(
        session.insert_plain_text(&session.snapshot(), "r")?,
        RichLocalOutcome::ContentCommitted
    );
    let exact = encoded(&context, &session)?;
    assert_eq!(exact.len(), at);
    refused_unchanged(&context, &mut session, "s")?;

    // History, saving and later edits all keep working.
    assert_eq!(session.undo(&session.snapshot())?, RichLocalOutcome::UndoApplied);
    assert_eq!(encoded(&context, &session)?.len(), at - 1);
    assert_eq!(session.redo(&session.snapshot())?, RichLocalOutcome::RedoApplied);
    assert_eq!(encoded(&context, &session)?, exact);
    let checkpoint = RichSessionJsonCodec::new(context.clone()).encode(&session)?;
    let restored = RichSessionJsonCodec::new(context.clone()).decode(&checkpoint)?;
    assert_eq!(encoded(&context, &restored)?, exact);
    select(&mut session, 0, 1)?;
    assert_eq!(
        session.replace_selection_plain_text(&session.snapshot(), "Z")?,
        RichLocalOutcome::ContentCommitted
    );
    assert_eq!(encoded(&context, &session)?.len(), at);
    Ok(())
}

#[test]
fn a_document_already_above_the_limit_can_keep_or_shrink_its_size_but_not_grow() -> Result {
    let (_, measure, at) = owner(usize::MAX)?;
    drop(measure);
    // The owner's limit is ten bytes below the document it was handed.
    let (context, mut session, _) = owner(at - 10)?;
    let end = u64::try_from(TEXT.encode_utf16().count())?;
    select(&mut session, end, end)?;
    refused_unchanged(&context, &mut session, "x")?;
    // Same size (one letter for one letter) and smaller (two letters for one) are admitted.
    select(&mut session, 0, 1)?;
    assert_eq!(
        session.replace_selection_plain_text(&session.snapshot(), "Y")?,
        RichLocalOutcome::ContentCommitted
    );
    select(&mut session, 0, 2)?;
    assert_eq!(
        session.replace_selection_plain_text(&session.snapshot(), "Y")?,
        RichLocalOutcome::ContentCommitted
    );
    // Growing back by one byte is still growth above the limit.
    refused_unchanged(&context, &mut session, "x")?;
    Ok(())
}
