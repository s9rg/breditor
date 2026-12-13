//! Exact-owner metadata bridge; never a new saved/history family.
use super::{RichReplica, SharedObservation};
use crate::Error;
use breditor_core::{
    codec::{
        RichWritingCodecError, encode_rich_writing_selection, encode_rich_writing_tools,
        encode_rich_writing_tools_indexed,
    },
    rich_content::{RichSelection, RichSelectionKind, RichWritingError},
};

impl RichReplica {
    /// Encode accepted counts/headings with the current guarded publication.
    /// # Errors
    /// Rejects stale/foreign observations and complete native/output limits before
    /// returning any text. Read-only owners are supported without publication.
    pub fn writing_tools_json_guarded(
        &self,
        observed: &SharedObservation,
    ) -> Result<String, Error> {
        self.check(observed)?;
        let revision = self
            .journal
            .publication
            .parse::<u64>()
            .map_err(|_| Error::Contract("writing read publication"))?;
        // Reuse unchanged blocks' segmentation; a busy or poisoned memo reads in full.
        match self.writing_index.try_lock() {
            Ok(mut index) => {
                encode_rich_writing_tools_indexed(self.document(), revision, &mut index)
            }
            Err(_) => encode_rich_writing_tools(self.document(), revision),
        }
        .map_err(|error| writing_error(&error))
    }

    /// Encode selected text metrics for an exact current observation, including read-only owners.
    /// # Errors
    /// Rejects stale or foreign observations, invalid selections, and bounded-reading failures.
    pub fn writing_selection_counts_json_guarded(
        &self,
        observed: &SharedObservation,
    ) -> Result<String, Error> {
        self.check(observed)?;
        let document = self.document();
        let selection = if self.document_selected() {
            Some(
                RichSelection::try_new(document, RichSelectionKind::Document)
                    .map_err(|_| Error::Contract("writing read selection"))?,
            )
        } else {
            self.selection()?.map(|selection| selection.admit(document)).transpose()?
        };
        encode_rich_writing_selection(document, selection.as_ref())
            .map_err(|error| writing_error(&error))
    }
}

const fn writing_error(error: &RichWritingCodecError) -> Error {
    match error {
        RichWritingCodecError::ReadLimit
        | RichWritingCodecError::Read(RichWritingError::DocumentLimit) => {
            Error::Limit("writing read document or encoded bytes")
        }
        _ => Error::Contract("writing read encoding"),
    }
}
