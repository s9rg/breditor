//! V6 embeds (slice 12) through the exclusive local owner.
//!
//! Inserting places one atomic embed at an explicit admitted flow position and maps the
//! current selection; setting replaces its stored fields; deleting removes it and, when it is
//! node-selected, recovers the selection exactly like whole-atom deletion. Each is one history
//! group with an exact inverse.
use super::{
    RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichLocalSnapshot,
    RichSelectionUpdate,
};
use crate::{
    document::TextFragment,
    rich_content::{
        BlockId, FlowMove, RichBlockDraft, RichEmbedError, RichEmbedFields, RichFlowPosition,
        RichSelectionKind,
        actions::{InsertBlocks, ReplaceBlocks, RichAction, RichActionError, SetEmbed},
    },
};

impl RichLocalSession {
    /// Insert one embed with the fresh identity `block` and checked `fields` at `position` (any
    /// flow position that admits a horizontal rule) as one history group. The selection is
    /// mapped.
    /// # Errors
    /// A non-V6 context, an inadmissible position, a reused identity, a missing anchor,
    /// stale/read-only owners and admission failures are atomic.
    pub fn insert_embed(
        &mut self,
        snapshot: &RichLocalSnapshot,
        position: &RichFlowPosition,
        block: &BlockId,
        fields: &RichEmbedFields,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_embeds()?;
        let draft = RichBlockDraft::embed(block, fields).map_err(RichActionError::from)?;
        let action = InsertBlocks::capture(&self.state.document, position, vec![draft])?;
        self.dispatch(snapshot, &[RichAction::InsertBlocks(action)], RichSelectionUpdate::Map)
    }

    /// Replace every stored field of embed `block` with `fields` as one history group; its
    /// identity, position and the selection are unchanged.
    /// # Errors
    /// A target that is not an embed ([`RichEmbedError::Target`]), a non-V6 context,
    /// stale/read-only owners and admission failures are atomic.
    pub fn set_embed(
        &mut self,
        snapshot: &RichLocalSnapshot,
        block: &BlockId,
        fields: &RichEmbedFields,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_embeds()?;
        let action = SetEmbed::capture(&self.state.document, block, fields)?;
        self.dispatch(snapshot, &[RichAction::SetEmbed(action)], RichSelectionUpdate::Map)
    }

    /// Delete embed `block` as one history group.
    ///
    /// A node selection of that embed recovers to an adjacent native stop exactly like
    /// [`Self::delete_atom`]; any other selection is mapped. `paragraph` is the fresh floor
    /// identity used only when its flow parent would otherwise become empty.
    /// # Errors
    /// A target that is not an embed ([`RichEmbedError::Target`]), a non-V6 context, a reused
    /// floor identity, stale/read-only owners and admission failures are atomic.
    pub fn delete_embed(
        &mut self,
        snapshot: &RichLocalSnapshot,
        block: &BlockId,
        paragraph: &BlockId,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_embeds()?;
        let document = &self.state.document;
        if !document.is_embed(block) {
            return Err(RichActionError::from(RichEmbedError::Target).into());
        }
        if matches!(
            self.state.selection.as_ref().map(crate::rich_content::RichSelection::kind),
            Some(RichSelectionKind::Node(selected)) if selected == block
        ) {
            return self.delete_atom(snapshot, paragraph, FlowMove::After);
        }
        let path =
            document.block_path(block).ok_or(RichActionError::from(RichEmbedError::Target))?;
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

    fn require_embeds(&self) -> Result<(), RichLocalSessionError> {
        if self.context.schema().supports_rich_embeds() {
            Ok(())
        } else {
            Err(RichActionError::from(RichEmbedError::Profile).into())
        }
    }
}
