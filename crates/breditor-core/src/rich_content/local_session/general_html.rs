//! V6 General HTML Support (slice 17) through the exclusive local owner.
//!
//! The four commands are one history group each with an exact inverse. Which sealed names
//! the editor admits is the live host [`RichGeneralHtmlPolicy`] (empty by default, which
//! admits nothing); it is never document, history or checkpoint data. It gates the commands
//! and every native paste; stored documents load under the grammar alone.
use super::{
    RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichLocalSnapshot,
    RichSelectionUpdate,
};
use crate::{
    document::NodeRef,
    rich_content::{
        BlockId, RichGeneralHtmlError, RichGeneralHtmlPolicy, RichSelectionFormatChange,
        actions::{RichAction, RichActionError, SetHtmlAttributes, UnwrapHtmlBlock, WrapHtmlBlock},
        general_html,
    },
};

impl RichLocalSession {
    /// The live host General HTML policy (empty by default).
    #[must_use]
    pub fn general_html_policy(&self) -> &RichGeneralHtmlPolicy {
        &self.general_html
    }

    /// Replace the host General HTML policy; returns whether it changed. Content, selection
    /// and history are retained, and nothing is published: the policy gates later commands
    /// and pastes only.
    pub fn set_general_html_policy(&mut self, policy: RichGeneralHtmlPolicy) -> bool {
        if self.general_html == policy {
            return false;
        }
        self.general_html = policy;
        true
    }

    /// Replace (`Some`) or remove (`None`) the attribute list of carrier `block`.
    /// # Errors
    /// A non-carrier target, a list outside the sealed law, a name the host policy does not
    /// admit ([`RichGeneralHtmlError::Policy`]), a non-V6 context and stale/read-only owners are
    /// atomic.
    pub fn set_html_attributes(
        &mut self,
        snapshot: &RichLocalSnapshot,
        block: &BlockId,
        attributes: Option<&str>,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_general_html()?;
        if attributes.is_some_and(|list| !self.general_html.admits_attributes(list)) {
            return Err(RichActionError::from(RichGeneralHtmlError::Policy).into());
        }
        // An HTML block the policy no longer admits may lose its list, never gain or change one.
        if attributes.is_some()
            && self
                .state
                .document
                .block_path(block)
                .and_then(|path| self.state.document.document().node_at(path).ok())
                .and_then(|node| node.as_element())
                .and_then(general_html::block_name)
                .is_some_and(|name| !self.general_html.admits_element(name))
        {
            return Err(RichActionError::from(RichGeneralHtmlError::Policy).into());
        }
        let action = SetHtmlAttributes::capture(&self.state.document, block, attributes)?;
        self.dispatch(snapshot, &[RichAction::SetHtmlAttributes(action)], RichSelectionUpdate::Map)
    }

    /// Wrap the direct sibling range `first..=last` in one HTML block `name` with the fresh
    /// identity `wrapper` and optional `attributes`. The selection is mapped.
    /// # Errors
    /// A name or attribute outside the sealed sets or the host policy, invalid boundaries, a
    /// reused identity, a non-V6 context and stale/read-only owners are atomic.
    pub fn wrap_html_block(
        &mut self,
        snapshot: &RichLocalSnapshot,
        first: &BlockId,
        last: &BlockId,
        wrapper: &BlockId,
        name: &str,
        attributes: Option<&str>,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_general_html()?;
        if !general_html::is_html_block_name(name) {
            return Err(RichActionError::from(RichGeneralHtmlError::Name).into());
        }
        if !self.general_html.admits_element(name)
            || attributes.is_some_and(|list| !self.general_html.admits_attributes(list))
        {
            return Err(RichActionError::from(RichGeneralHtmlError::Policy).into());
        }
        let action =
            WrapHtmlBlock::capture(&self.state.document, first, last, wrapper, name, attributes)?;
        self.dispatch(snapshot, &[RichAction::WrapHtmlBlock(action)], RichSelectionUpdate::Map)
    }

    /// Remove the HTML block `block`, keeping its flow in place. Always admitted by the host
    /// policy (it only removes markup).
    /// # Errors
    /// A target that is not an HTML block, a non-V6 context and stale/read-only owners are
    /// atomic.
    pub fn unwrap_html_block(
        &mut self,
        snapshot: &RichLocalSnapshot,
        block: &BlockId,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_general_html()?;
        let action = UnwrapHtmlBlock::capture(&self.state.document, block)?;
        self.dispatch(snapshot, &[RichAction::UnwrapHtmlBlock(action)], RichSelectionUpdate::Map)
    }

    /// Set (`Some`) or clear (`None`) the inline element stack of the current selection, as
    /// one selection-format change (a caret changes pending typing formats only).
    /// # Errors
    /// A stack outside the sealed law or the host policy, a non-V6 context, a missing or code
    /// selection and stale/read-only owners are atomic.
    pub fn set_html_inline(
        &mut self,
        snapshot: &RichLocalSnapshot,
        stack: Option<&str>,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_general_html()?;
        let change = match stack {
            Some(stack) => {
                if !general_html::is_valid_html_stack(stack) {
                    return Err(RichActionError::from(RichGeneralHtmlError::Stack).into());
                }
                if !self.general_html.admits_stack(stack) {
                    return Err(RichActionError::from(RichGeneralHtmlError::Policy).into());
                }
                RichSelectionFormatChange::Set(general_html::html_inline_format(stack))
            }
            // A removal carries one complete admitted literal of the kind.
            None => RichSelectionFormatChange::Remove(general_html::html_inline_format("<span>")),
        };
        self.change_selection_formats(snapshot, &[change])
    }

    /// Every HTML block, attribute list and inline stack in a pasted tree must be admitted by
    /// the host policy.
    pub(super) fn require_general_html_admits(
        &self,
        root: &NodeRef,
    ) -> Result<(), RichLocalSessionError> {
        if !self.context.schema().supports_rich_general_html()
            || self.general_html.admits_tree(root)
        {
            Ok(())
        } else {
            Err(RichActionError::from(RichGeneralHtmlError::Policy).into())
        }
    }

    fn require_general_html(&self) -> Result<(), RichLocalSessionError> {
        if self.context.schema().supports_rich_general_html() {
            Ok(())
        } else {
            Err(RichActionError::from(RichGeneralHtmlError::Profile).into())
        }
    }
}
