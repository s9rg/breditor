//! V6 contents blocks (slice 11) through the exclusive local owner.
//!
//! Inserting places one atomic contents block at an explicit root-flow position and maps the
//! current selection; deleting removes one contents block and, when it is node-selected,
//! recovers the selection exactly like whole-atom deletion. Each is one history group
//! with an exact inverse.
use super::{
    RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichLocalSnapshot,
    RichSelectionUpdate,
};
use crate::{
    document::TextFragment,
    rich_content::{
        BlockId, FlowMove, RichBlockDraft, RichFlowParent, RichFlowPosition, RichSelectionKind,
        RichTableOfContentsError,
        actions::{InsertBlocks, ReplaceBlocks, RichAction, RichActionError},
    },
};

impl RichLocalSession {
    /// Insert one contents block with the fresh identity `block` and an optional deepest
    /// listed heading level at `position`, which must be a document-root position, as one
    /// history group. The selection is mapped.
    /// # Errors
    /// A non-root position ([`RichTableOfContentsError::Placement`]), a level outside 1–6, a
    /// non-V6 context, a reused
    /// identity, a missing anchor, stale/read-only owners and admission failures are atomic.
    pub fn insert_table_of_contents(
        &mut self,
        snapshot: &RichLocalSnapshot,
        position: &RichFlowPosition,
        block: &BlockId,
        max_level: Option<u8>,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_table_of_contents()?;
        if *position.parent() != RichFlowParent::Document {
            return Err(RichActionError::from(RichTableOfContentsError::Placement).into());
        }
        if max_level.is_some_and(|level| !(1..=6).contains(&level)) {
            return Err(RichActionError::from(RichTableOfContentsError::Level).into());
        }
        let draft =
            RichBlockDraft::table_of_contents(block, max_level).map_err(RichActionError::from)?;
        let action = InsertBlocks::capture(&self.state.document, position, vec![draft])?;
        self.dispatch(snapshot, &[RichAction::InsertBlocks(action)], RichSelectionUpdate::Map)
    }

    /// Delete the contents block `block` as one history group.
    ///
    /// A node selection of that contents block recovers to an adjacent native stop exactly
    /// like [`Self::delete_atom`]; any other selection is mapped. `paragraph` is the fresh
    /// floor identity used only when the root would otherwise become empty (or no stop
    /// survives a node-selected deletion).
    /// # Errors
    /// A target that is not a contents block ([`RichTableOfContentsError::Target`]), a non-V6
    /// context, a reused floor identity, stale/read-only owners and admission failures
    /// are atomic.
    pub fn delete_table_of_contents(
        &mut self,
        snapshot: &RichLocalSnapshot,
        block: &BlockId,
        paragraph: &BlockId,
    ) -> Result<RichLocalOutcome, RichLocalSessionError> {
        self.check(snapshot)?;
        self.require_writable()?;
        self.require_table_of_contents()?;
        let document = &self.state.document;
        if !document.is_table_of_contents(block) {
            return Err(RichActionError::from(RichTableOfContentsError::Target).into());
        }
        if matches!(
            self.state.selection.as_ref().map(crate::rich_content::RichSelection::kind),
            Some(RichSelectionKind::Node(selected)) if selected == block
        ) {
            return self.delete_atom(snapshot, paragraph, FlowMove::After);
        }
        let sole =
            document.document().root().as_element().is_some_and(|root| root.children().len() == 1);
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

    fn require_table_of_contents(&self) -> Result<(), RichLocalSessionError> {
        if self.context.schema().supports_rich_table_of_contents() {
            Ok(())
        } else {
            Err(RichActionError::from(RichTableOfContentsError::Profile).into())
        }
    }
}
