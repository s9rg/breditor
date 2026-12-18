//! Shared rich V6 slice 10: running header, footer and page fields.
//!
//! The same input JSON as the local `setPageRunningContent`: the native action is previewed on
//! the basis first, then one owned-field command publishes all five root properties as one
//! writer-local history group.
use super::{
    Command, PendingFormatsUpdate, RichReplica, SelectionUpdate, SharedObservation,
    actions::SetPageRunningContent,
};
use crate::Error;
use breditor_core::{
    codec::decode_rich_page_running_command, rich_content::actions::SetPageRunningContent as Core,
};

impl RichReplica {
    /// `{"header"?, "footer"?, "firstPageDifferent"?, "firstHeader"?, "firstFooter"?}`: replace
    /// the document's running page content (absent or empty texts clear).
    /// # Errors
    /// Stale/foreign observations, read-only or non-V6 owners and an invalid intent are
    /// refused atomically. An unchanged content is an exact no-op (`false`).
    pub fn set_page_running_content_json_guarded(
        &mut self,
        observation: &SharedObservation,
        input: &str,
    ) -> Result<bool, Error> {
        self.check(observation)?;
        self.require_writable()?;
        let context = super::paragraphs::context(&self.codec);
        let intent = decode_rich_page_running_command(&context, input)
            .map_err(|_| Error::Contract("page running intent"))?;
        let action = Core::capture(&self.document, &intent)
            .map_err(|_| Error::Contract("page running target"))?;
        let Some(edit) = action
            .apply(&context, &self.document)
            .map_err(|error| crate::limit_or_contract(&error, "page running admission"))?
        else {
            return Ok(false);
        };
        let expected = edit.document().clone();
        self.apply_with_state_inner(
            vec![Command::SetPageRunningContent(SetPageRunningContent::from_content(&intent))],
            SelectionUpdate::Map,
            PendingFormatsUpdate::Map,
            None,
            Some(&expected),
        )
    }
}
