//! Gap cursor positions (`docs/RICH_GAP_CURSOR.md`): a place between two direct
//! children of a flow parent where a paragraph fits but no caret exists.
//!
//! A gap is selection state only. It never changes document content, the
//! schema, operations or the journal. Checkpoints and shared presence record a
//! gap as the node selection of its nearest atom ([`RichGap::nearest_atom`]),
//! so older readers never see a new record kind.
use super::{
    BlockId, FlowMove, FlowNavigationOutcome, RichDocument, RichFlowPosition, RichSelection,
    RichSelectionError, RichSelectionKind,
    navigate_flow::{navigate_flow, walk_from_gap},
    rich_selection::block,
};
use crate::{
    document::{ElementNode, NodeRef},
    position::NodePath,
};

/// A gap selection value: a stable flow position plus its derived nearest atom.
///
/// Construct candidates with [`Self::new`]. [`RichSelection::try_new`] validates
/// the position and fills [`Self::nearest_atom`]; equality compares positions only.
#[derive(Clone, Debug)]
pub struct RichGap {
    position: RichFlowPosition,
    nearest_atom: Option<BlockId>,
}

impl RichGap {
    /// A gap candidate at `position`; admission checks the gap rule.
    #[must_use]
    pub const fn new(position: RichFlowPosition) -> Self {
        Self { position, nearest_atom: None }
    }
    /// The stable position: the flow parent and the visible sibling after the gap.
    #[must_use]
    pub const fn position(&self) -> &RichFlowPosition {
        &self.position
    }
    /// The atom after the gap, else the atom before it; `None` in a flow with no
    /// visible stop, or on an unadmitted candidate. Records downgrade to it.
    #[must_use]
    pub const fn nearest_atom(&self) -> Option<&BlockId> {
        self.nearest_atom.as_ref()
    }
}

impl PartialEq for RichGap {
    fn eq(&self, other: &Self) -> bool {
        self.position == other.position
    }
}
impl Eq for RichGap {}

/// Rendering-free resolution of an admitted gap in one snapshot.
#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct ResolvedGap {
    pub(crate) parent: NodePath,
    pub(crate) index: usize,
    pub(crate) nearest_atom: Option<BlockId>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Side {
    Atom,
    Hidden,
    Edge,
    Other,
}

/// The flow node kinds with no caret of their own (`edge_stop`'s single stops).
pub(crate) fn is_atom_kind(kind: &str) -> bool {
    matches!(
        kind,
        "breditor/image"
            | "breditor/table"
            | "breditor/horizontal-rule"
            | "breditor/page-break"
            | "breditor/table-of-contents"
            | "breditor/html-comment"
            | "breditor/embed"
            | "breditor/custom-block"
    )
}

pub(crate) fn block_id(node: &ElementNode) -> Result<BlockId, RichSelectionError> {
    BlockId::try_new(
        super::ast_properties::string(node, "block-id")
            .map_err(|_| RichSelectionError::Invariant)?,
    )
    .map_err(|_| RichSelectionError::Invariant)
}

pub(crate) fn is_hidden_table(
    document: &RichDocument,
    node: &ElementNode,
) -> Result<bool, RichSelectionError> {
    if node.kind().as_str() != "breditor/table" {
        return Ok(false);
    }
    let table = super::TableId::try_new(
        super::ast_properties::string(node, "table-id")
            .map_err(|_| RichSelectionError::Invariant)?,
    )
    .map_err(|_| RichSelectionError::Invariant)?;
    Ok(document
        .table(&table)
        .map_err(|_| RichSelectionError::Invariant)?
        .ok_or(RichSelectionError::MissingTarget)?
        .geometry()
        .is_hidden())
}

fn side(document: &RichDocument, node: Option<&NodeRef>) -> Result<Side, RichSelectionError> {
    let Some(node) = node else {
        return Ok(Side::Edge);
    };
    let element = node.as_element().ok_or(RichSelectionError::Invariant)?;
    if is_hidden_table(document, element)? {
        Ok(Side::Hidden)
    } else if is_atom_kind(element.kind().as_str()) {
        Ok(Side::Atom)
    } else {
        Ok(Side::Other)
    }
}

pub(crate) fn element_at<'a>(
    document: &'a RichDocument,
    path: &NodePath,
) -> Result<&'a ElementNode, RichSelectionError> {
    document
        .document()
        .node_at(path)
        .ok()
        .and_then(NodeRef::as_element)
        .ok_or(RichSelectionError::Invariant)
}

/// Whether a flow at `parent` is inside (or is) a collapsed section's hidden body.
fn collapsed(document: &RichDocument, parent: &NodePath) -> Result<bool, RichSelectionError> {
    let indices = parent.to_vec();
    for depth in 0..=indices.len() {
        let prefix = NodePath::try_from_indices(indices[..depth].to_vec())
            .map_err(|_| RichSelectionError::Invariant)?;
        let node = element_at(document, &prefix)?;
        if node.kind().as_str() == "breditor/details" && super::details::is_collapsed(node) {
            // The section itself is the gap's parent (its body), or the path enters its body.
            if depth == indices.len() || indices[depth] != 0 {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

/// The leading children a gap may never precede: a list or task item's text,
/// a section's summary and the document title.
fn leading(parent: &ElementNode) -> usize {
    match parent.kind().as_str() {
        "breditor/list-item" | "breditor/task-item" | "breditor/details" => 1,
        "breditor/document" => usize::from(
            parent
                .children()
                .get(0)
                .and_then(NodeRef::as_element)
                .is_some_and(|node| node.kind().as_str() == "breditor/document-title"),
        ),
        _ => 0,
    }
}

/// Apply the gap rule to a candidate position in this snapshot.
///
/// # Errors
/// [`RichSelectionError::MissingTarget`] for an absent parent or anchor, and
/// [`RichSelectionError::NotAGap`] where a caret already exists or no paragraph fits.
pub(crate) fn resolve_gap(
    document: &RichDocument,
    position: &RichFlowPosition,
) -> Result<ResolvedGap, RichSelectionError> {
    let parent = position.parent().path(document).ok_or(RichSelectionError::MissingTarget)?;
    let node = element_at(document, &parent)?;
    let children = node.children();
    let index = match position.before() {
        Some(id) => children
            .iter()
            .position(|child| {
                child.as_element().and_then(|e| block_id(e).ok()).as_ref() == Some(id)
            })
            .ok_or(RichSelectionError::MissingTarget)?,
        None => children.len(),
    };
    let lead = leading(node);
    if index < lead || collapsed(document, &parent)? {
        return Err(RichSelectionError::NotAGap);
    }
    let previous = index.checked_sub(1).and_then(|i| children.get(i));
    let next = children.get(index);
    let (before, after) = (side(document, previous)?, side(document, next)?);
    if before == Side::Other || after == Side::Other {
        return Err(RichSelectionError::NotAGap);
    }
    if before != Side::Atom && after != Side::Atom {
        // A flow with no visible stop at all (empty, or only hidden tables).
        let mut stops = false;
        for child in children.iter().skip(lead) {
            stops |= side(document, Some(child))? != Side::Hidden;
        }
        if lead > 0 || stops {
            return Err(RichSelectionError::NotAGap);
        }
    }
    let atom =
        |node: Option<&NodeRef>, side: Side| -> Result<Option<BlockId>, RichSelectionError> {
            match (node.and_then(NodeRef::as_element), side) {
                (Some(element), Side::Atom) => block_id(element).map(Some),
                _ => Ok(None),
            }
        };
    let nearest_atom = match atom(next, after)? {
        Some(id) => Some(id),
        None => atom(previous, before)?,
    };
    Ok(ResolvedGap { parent, index, nearest_atom })
}

/// Admit a gap candidate, filling its nearest atom.
pub(crate) fn admit(document: &RichDocument, gap: &RichGap) -> Result<RichGap, RichSelectionError> {
    let resolved = resolve_gap(document, gap.position())?;
    Ok(RichGap { position: gap.position.clone(), nearest_atom: resolved.nearest_atom })
}

/// Flow navigation with gap stops; the gap-free [`navigate_flow`] is unchanged.
///
/// From a selected atom, the valid gap on the side of travel comes first. From a
/// gap, the atom on that side is selected; past a hidden table or the parent's
/// edge the ordinary flow walk continues, and a cell or caption is never left.
///
/// # Errors
/// Rejects stale/foreign snapshot selections and contradictions of the admitted tree.
pub fn navigate_flow_with_gaps(
    document: &RichDocument,
    selection: &RichSelection,
    movement: FlowMove,
) -> Result<FlowNavigationOutcome, RichSelectionError> {
    selection.resolve(document)?;
    match selection.kind() {
        RichSelectionKind::Node(id) if is_atom_kind(block(document, id)?.kind().as_str()) => {
            let position = match movement {
                FlowMove::Before => document.flow_position_before(id),
                FlowMove::After => document.flow_position_after(id),
            };
            if let Some(position) = position {
                match RichSelection::try_new(
                    document,
                    RichSelectionKind::Gap(RichGap::new(position)),
                ) {
                    Ok(gap) => return Ok(FlowNavigationOutcome::Moved(gap)),
                    Err(RichSelectionError::NotAGap) => {}
                    Err(error) => return Err(error),
                }
            }
            navigate_flow(document, selection, movement)
        }
        RichSelectionKind::Gap(gap) => {
            let resolved = resolve_gap(document, gap.position())?;
            let children = element_at(document, &resolved.parent)?.children();
            let neighbour = match movement {
                FlowMove::Before => resolved.index.checked_sub(1).and_then(|i| children.get(i)),
                FlowMove::After => children.get(resolved.index),
            };
            if let Some(element) = neighbour.and_then(NodeRef::as_element)
                && is_atom_kind(element.kind().as_str())
                && !is_hidden_table(document, element)?
            {
                return Ok(FlowNavigationOutcome::Moved(RichSelection::try_new(
                    document,
                    RichSelectionKind::Node(block_id(element)?),
                )?));
            }
            walk_from_gap(document, &resolved.parent, resolved.index, movement)
        }
        _ => navigate_flow(document, selection, movement),
    }
}

/// The atom a Backspace (`Before`) or Delete (`After`) at a gap selects: the
/// visible atom on that side, or `None` (nothing happens, nothing is deleted).
///
/// # Errors
/// Rejects a gap that is no longer valid in this snapshot.
pub fn gap_neighbour_atom(
    document: &RichDocument,
    gap: &RichGap,
    movement: FlowMove,
) -> Result<Option<BlockId>, RichSelectionError> {
    let resolved = resolve_gap(document, gap.position())?;
    let children = element_at(document, &resolved.parent)?.children();
    let neighbour = match movement {
        FlowMove::Before => resolved.index.checked_sub(1).and_then(|i| children.get(i)),
        FlowMove::After => children.get(resolved.index),
    };
    match neighbour.and_then(NodeRef::as_element) {
        Some(element)
            if is_atom_kind(element.kind().as_str()) && !is_hidden_table(document, element)? =>
        {
            block_id(element).map(Some)
        }
        _ => Ok(None),
    }
}
