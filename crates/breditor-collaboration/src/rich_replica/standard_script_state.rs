//! Read-only combined subscript/superscript state guarded by the complete local publication.
use super::{RichReplica, SharedObservation};
use crate::Error;
use breditor_core::{
    codec::{RichFormatsJsonCodec, encode_standard_script_state_v1},
    rich_content::inspect_standard_script_v1,
};

impl RichReplica {
    /// Read `breditor/standard-script-state` V1 after causal selection resolution.
    ///
    /// Applicability is that of the selection-format read: an owner bound to the
    /// explicit document-selection family reads its whole-document selection,
    /// as `document_selection_format_state_json_guarded` does.
    /// # Errors
    /// Stale/foreign guard, a profile without the standard script formats or a
    /// failed native read/encoding publishes nothing.
    pub fn standard_script_state_json_guarded(
        &self,
        observation: &SharedObservation,
    ) -> Result<String, Error> {
        self.check(observation)?;
        let context = super::paragraphs::context(&self.codec);
        let selection = if self.document_selection_enabled() {
            self.document_tool_selection()?
        } else {
            self.selection()?.as_ref().map(|s| s.admit(&self.document)).transpose()?
        };
        let pending = self
            .pending_formats()
            .map(|p| {
                RichFormatsJsonCodec::new(context.clone())
                    .decode(&serde_json::to_string(p)?)
                    .map_err(|_| Error::Contract("standard script pending"))
            })
            .transpose()?;
        let state = inspect_standard_script_v1(
            &context,
            &self.document,
            selection.as_ref(),
            pending.as_ref(),
        )
        .map_err(|_| Error::Contract("standard script state"))?;
        encode_standard_script_state_v1(&context, &state)
            .map_err(|_| Error::Contract("standard script state encoding"))
    }
}
