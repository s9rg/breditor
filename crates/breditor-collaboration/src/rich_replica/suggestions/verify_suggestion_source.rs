//! Prove the captured command batch against the retained native source, not a supplied AST claim.
use super::{
    DocumentSuggestionInfo,
    source_evaluation::{SourceEvaluation, evaluate_source},
};
use crate::{
    Error,
    rich_replica::{
        RichReplica, VersionAssetReference, WriterDependency, packet_asset_references,
        retained_asset_references::collect_causal_asset_references,
    },
};
use serde::Serialize;
/// Pure native source proof; it is neither an authenticated publication nor an accepted decision.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DocumentSuggestionSource {
    /// Some captured document operations are not available yet.
    Pending {
        /// Original exclusive operation ends, in numeric writer order.
        missing: Vec<WriterDependency>,
    },
    /// Original commands have a valid nonempty semantic result at their captured causal cut.
    Verified {
        /// Descriptive attribution, still requiring independent host authentication.
        info: DocumentSuggestionInfo,
        /// Exact captured native source operation ends; host acceptance boundaries are separate.
        clocks: Vec<WriterDependency>,
    },
}
impl RichReplica {
    /// Verify a proposal's actual source intent without changing any live field or history lane.
    /// # Errors
    /// Noncausal/incomplete-mark cuts, invalid native commands, no effect or limits reject.
    pub fn verify_document_suggestion_source(
        &self,
        input: &str,
    ) -> Result<DocumentSuggestionSource, Error> {
        Ok(self.document_suggestion_source_proof(input, false)?.0)
    }

    /// Prove the proposal and read its retained bindings from the same native evaluation.
    /// Pending proposals have no complete asset proof.
    /// # Errors
    /// The same source validation, plus bounded causal asset admission.
    pub fn verify_document_suggestion_source_with_assets(
        &self,
        input: &str,
    ) -> Result<(DocumentSuggestionSource, Vec<VersionAssetReference>), Error> {
        self.document_suggestion_source_proof(input, true)
    }

    fn document_suggestion_source_proof(
        &self,
        input: &str,
        assets: bool,
    ) -> Result<(DocumentSuggestionSource, Vec<VersionAssetReference>), Error> {
        match evaluate_source(self, input)? {
            SourceEvaluation::Pending { missing, .. } => {
                Ok((DocumentSuggestionSource::Pending { missing }, Vec::new()))
            }
            SourceEvaluation::Verified { info, clocks, native } => {
                let references = if assets {
                    packet_asset_references::collect(collect_causal_asset_references(
                        &native.doc,
                        &native.document,
                    )?)?
                } else {
                    Vec::new()
                };
                Ok((DocumentSuggestionSource::Verified { info, clocks }, references))
            }
        }
    }
}
