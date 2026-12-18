//! Evaluate original commands on a disposable causal fork; no fake journal or live checkout.
use super::packet::{DocumentSuggestionDraft, DocumentSuggestionEdit, DocumentSuggestionScope};
use crate::{
    Error,
    register::Stamp,
    rich_replica::{RichReplica, actions::Lowering, target_validation},
};
use breditor_core::rich_content::RichDocument;
use loro::{Frontiers, LoroDoc};

pub(super) struct NativeEvaluation {
    pub doc: LoroDoc,
    pub document: RichDocument,
    pub before: Frontiers,
    pub after: Frontiers,
    pub canonical: String,
}

pub(super) fn evaluate(
    owner: &RichReplica,
    doc: &LoroDoc,
    document: &RichDocument,
    canonical: &str,
    draft: &DocumentSuggestionDraft,
) -> Result<String, Error> {
    Ok(evaluate_as_writer(owner, doc, document, canonical, draft, owner.doc.peer_id())?.canonical)
}

/// Disposable original native lowering. Explicit writer selection belongs only to this private
/// fork; neither caller-supplied operations nor a mutable live owner can escape this function.
pub(super) fn evaluate_as_writer(
    owner: &RichReplica,
    doc: &LoroDoc,
    document: &RichDocument,
    canonical: &str,
    draft: &DocumentSuggestionDraft,
    writer: u64,
) -> Result<NativeEvaluation, Error> {
    evaluate_lowered(owner, doc, document, canonical, draft, writer, lowering(document, draft))
}

pub(super) fn lowering(document: &RichDocument, draft: &DocumentSuggestionDraft) -> Lowering {
    match &draft.edit {
        DocumentSuggestionEdit::Commands(commands) => {
            Lowering::for_commands(document, commands, true)
        }
        DocumentSuggestionEdit::GeneralText(_) => Lowering::CURRENT,
    }
}

/// The same evaluation under an explicit lowering revision. An effect accepted by a runtime
/// that predates the unwrap marker is proven against its own (`Original`) lowering.
pub(super) fn evaluate_lowered(
    owner: &RichReplica,
    doc: &LoroDoc,
    document: &RichDocument,
    canonical: &str,
    draft: &DocumentSuggestionDraft,
    writer: u64,
    lowering: Lowering,
) -> Result<NativeEvaluation, Error> {
    draft.check()?;
    let doc = doc.fork();
    super::super::text_flow::configure(&doc);
    // Only the private fork can use this writer's next counters. It is never imported or published.
    doc.set_peer_id(writer)?;
    doc.set_record_timestamp(false);
    let header = super::super::materialize::header(&doc)?;
    let commands = match &draft.edit {
        DocumentSuggestionEdit::GeneralText(action) => {
            let plan = action.plan(&owner.codec, document)?;
            let stamp = Stamp::next(&doc)?;
            action.prepare(&doc, &plan)?;
            doc.commit();
            super::super::paragraphs::verify(&doc, &owner.codec, document)?;
            let before = doc.state_frontiers();
            action.apply(&doc, &owner.codec, document, stamp, &plan)?;
            doc.commit();
            let (document, canonical) = project(owner, &doc, &header)?;
            return Ok(NativeEvaluation {
                before,
                after: doc.state_frontiers(),
                canonical,
                doc,
                document,
            });
        }
        DocumentSuggestionEdit::Commands(commands) => commands,
    };
    target_validation::validate_context(
        &target_validation::Context {
            codec: &owner.codec,
            doc: &doc,
            document,
            canonical,
            protocol: owner.protocol,
            general: true,
            document_scope: draft.scope == DocumentSuggestionScope::Document,
        },
        commands,
    )?;
    let stamp = Stamp::next(&doc)?;
    for command in commands {
        command.prepare_lowered(&doc, &owner.codec, document, lowering)?;
    }
    doc.commit();
    let before = doc.state_frontiers();
    let mut document = document.clone();
    let mut canonical = canonical.to_owned();
    for (ordinal, command) in commands.iter().enumerate() {
        let stamp = if ordinal == 0 { stamp } else { Stamp::next(&doc)? };
        command.apply_lowered(&doc, &owner.codec, &document, stamp, ordinal, lowering, false)?;
        doc.commit();
        (document, canonical) = project(owner, &doc, &header)?;
    }
    Ok(NativeEvaluation { before, after: doc.state_frontiers(), canonical, doc, document })
}
pub(super) fn project(
    owner: &RichReplica,
    doc: &LoroDoc,
    header: &serde_json::Value,
) -> Result<(RichDocument, String), Error> {
    owner.protocol.require(doc)?;
    super::super::layout_fields::validate(doc)?;
    if super::super::materialize::header(doc)? != *header {
        return Err(Error::Contract("suggestion immutable document binding"));
    }
    let raw = super::super::materialize::envelope(doc)?;
    let decoded = owner
        .codec
        .decode(&raw.to_string())
        .map_err(|error| crate::limit_or_contract(&error, "suggestion schema admission"))?;
    let document = RichDocument::try_admit(owner.codec.schema(), decoded, owner.codec.limits())
        .map_err(|error| crate::limit_or_contract(&error, "suggestion rich admission"))?;
    if document.id().as_str() != owner.document_id() {
        return Err(Error::Contract("suggestion document binding"));
    }
    let canonical = owner
        .codec
        .encode(document.document())
        .map_err(|_| Error::Contract("suggestion canonical encoding"))?;
    Ok((document, canonical))
}
