//! Rich V6 slice 10: replace the document's running page content (one Undo step).
use super::support::{checked, dispatch};
use crate::{BreditorError, rich_editor::error};
use breditor_core::{
    codec::decode_rich_page_running_command,
    rich_content::{
        RichLocalOutcome, RichLocalSession, RichLocalSnapshot,
        actions::{RichAction, SetPageRunningContent},
    },
};

/// `{"header"?, "footer"?, "firstPageDifferent"?, "firstHeader"?, "firstFooter"?}`.
pub(super) fn execute(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let content = decode_rich_page_running_command(owner.context(), input)
        .map_err(|_| error::rejected("breditor_rich.page_running_intent"))?;
    let action = checked(SetPageRunningContent::capture(owner.state().document(), &content))?;
    dispatch(owner, observation, RichAction::SetPageRunningContent(action))
}
