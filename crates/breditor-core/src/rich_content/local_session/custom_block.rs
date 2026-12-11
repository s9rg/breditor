//! V6 custom blocks (slice 15) through the exclusive local owner.
//!
//! Authoring reads the host's [`RichCustomBlockRegistry`] installed on the owner (live policy,
//! never document, history or checkpoint data): inserting needs a
//! registered kind and attributes that match its schema and resolved options; setting needs the
//! block's kind registered at its stored revision; deleting needs neither, so a block of an
//! unknown kind can always be removed. Each is one history group with an exact inverse.
use super::{
    RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichLocalSnapshot,
    RichSelectionUpdate,
};
use crate::{
    document::TextFragment,
    rich_content::{
        BlockId, FlowMove, RichBlockDraft, RichCustomBlockError, RichCustomBlockRegistry,
        RichFlowPosition, RichSelectionKind,
        actions::{InsertBlocks, ReplaceBlocks, RichAction, RichActionError, SetCustomBlock},
    },
};

impl RichLocalSession {
    /// Install or clear the host's custom block registry. It only gates authoring commands; it
    /// never changes what the owner admits, stores or reports.
    pub fn set_custom_block_registry(&mut self, registry: Option<RichCustomBlockRegistry>) {
        self.custom_blocks = registry.map(std::sync::Arc::new);
    }

    /// The installed custom block registry, if any.
    #[must_use]
    pub fn custom_block_registry(&self) -> Option<&RichCustomBlockRegistry> {
        self.custom_blocks.as_deref()
    }

    /// Insert one registered custom block at an explicit admitted flow position.
    /// # Errors
    /// Refuses a stale observation, a read-only or pre-V6 owner, an unregistered kind,
    /// attributes outside the registered schema, an inadmissible position or a reused identity.
    pub fn insert_custom_block(
        &mut self,
        snapshot: &RichLocalSnapshot,
        position: &RichFlowPosition,
        block: &BlockId,
        kind: &str,
        attributes: &serde_json::Map<String, serde_json::Value>,
        fallback: Option<&str>,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_custom_blocks()?;
        let registry = self
            .custom_blocks
            .clone()
            .ok_or(RichActionError::from(RichCustomBlockError::Unregistered))?;
        let value = registry.admit(kind, attributes, fallback).map_err(RichActionError::from)?;
        let draft = RichBlockDraft::custom_block(block, &value).map_err(RichActionError::from)?;
        let action = InsertBlocks::capture(&self.state.document, position, vec![draft])?;
        self.dispatch(snapshot, &[RichAction::InsertBlocks(action)], RichSelectionUpdate::Map)
    }

    /// Replace the attributes and fallback of a custom block whose kind is registered at its
    /// stored revision.
    /// # Errors
    /// Refuses a stale observation, a read-only or pre-V6 owner, a non-custom target, an
    /// unregistered kind or revision, or attributes outside the registered schema.
    pub fn set_custom_block(
        &mut self,
        snapshot: &RichLocalSnapshot,
        block: &BlockId,
        attributes: &serde_json::Map<String, serde_json::Value>,
        fallback: Option<&str>,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_custom_blocks()?;
        let stored = self.state.document.custom_block(block).map_err(RichActionError::from)?;
        let registry = self
            .custom_blocks
            .clone()
            .ok_or(RichActionError::from(RichCustomBlockError::Unregistered))?;
        registry.editable(&stored).map_err(RichActionError::from)?;
        let value =
            registry.admit(stored.kind(), attributes, fallback).map_err(RichActionError::from)?;
        let action = SetCustomBlock::capture(&self.state.document, block, &value)?;
        self.dispatch(snapshot, &[RichAction::SetCustomBlock(action)], RichSelectionUpdate::Map)
    }

    /// Delete a custom block of any kind; a sole flow child is replaced by empty paragraph
    /// `paragraph`, and a node selection on it recovers like whole-atom deletion.
    /// # Errors
    /// Refuses a stale observation, a read-only or pre-V6 owner, a non-custom target or a reused
    /// paragraph identity.
    pub fn delete_custom_block(
        &mut self,
        snapshot: &RichLocalSnapshot,
        block: &BlockId,
        paragraph: &BlockId,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_custom_blocks()?;
        let document = &self.state.document;
        if !document.is_custom_block(block) {
            return Err(RichActionError::from(RichCustomBlockError::Target).into());
        }
        if matches!(
            self.state.selection.as_ref().map(crate::rich_content::RichSelection::kind),
            Some(RichSelectionKind::Node(selected)) if selected == block
        ) {
            return self.delete_atom(snapshot, paragraph, FlowMove::After);
        }
        let path = document
            .block_path(block)
            .ok_or(RichActionError::from(RichCustomBlockError::Target))?;
        let sole = path
            .parent()
            .and_then(|parent| document.document().node_at(&parent).ok())
            .and_then(|parent| {
                // The V6 document title is not a flow block: a block beside only the title is
                // still the sole body block and needs the floor paragraph.
                parent.as_element().map(|parent| {
                    parent
                        .children()
                        .iter()
                        .filter(|child| {
                            child.as_element().is_none_or(|child| {
                                child.kind().as_str() != "breditor/document-title"
                            })
                        })
                        .count()
                        == 1
                })
            })
            .unwrap_or(false);
        let replacement = if sole {
            if document.block_path(paragraph).is_some() {
                return Err(RichLocalSessionError::AtomIdentityReuse);
            }
            vec![
                RichBlockDraft::paragraph(paragraph, &TextFragment::empty())
                    .map_err(RichActionError::from)?,
            ]
        } else {
            vec![]
        };
        let action = ReplaceBlocks::capture(document, block, block, replacement)?;
        self.dispatch(snapshot, &[RichAction::ReplaceBlocks(action)], RichSelectionUpdate::Map)
    }

    fn require_custom_blocks(&self) -> Result<(), RichLocalSessionError> {
        if self.context.schema().supports_rich_custom_blocks() {
            Ok(())
        } else {
            Err(RichActionError::from(RichCustomBlockError::Profile).into())
        }
    }
}
