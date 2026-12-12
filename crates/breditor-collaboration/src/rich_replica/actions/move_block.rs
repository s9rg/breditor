//! A writer owns its placement occurrence; undo never relocates a later remote occurrence.
//!
//! Authoring admission mirrors the local core `MoveBlock`: besides a visible source, no cycle and a
//! before-anchor in the destination parent, a live move must leave every list or task item it
//! touches starting with a paragraph or heading (its lead line), must not empty the container it
//! leaves (nor leave a collapsible section with only its summary), and must keep the section
//! summary shape: a summary never moves, and nothing is placed before a section's summary. The rule is checked against the
//! projected document before each step of a batch, exactly like the local `commandGroup`, and only
//! when a writer authors the move: remote updates are merged by the replication engine and never
//! re-admitted, and journal replay re-executes already admitted entries. A merged tree in which an
//! item lost every lead block (two writers each moved one of two lead paragraphs away) converges on
//! every replica to the item's projected fallback paragraph (`docs/SHARED_BLOCK_DRAG.md`).
use crate::{Error, register::Stamp};
use loro::LoroDoc;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Items whose first child must stay a text line.
const LEAD_ITEMS: [&str; 2] = ["breditor/list-item", "breditor/task-item"];
/// Flow containers that may not be emptied by a move, as in the local core (list and task items
/// report a missing lead line instead; an image caption may leave its image).
const NON_EMPTY: [&str; 10] = [
    "breditor/document",
    "breditor/blockquote",
    "breditor/html-block",
    "breditor/template-slot",
    "breditor/note",
    "breditor/details",
    "breditor/table-cell",
    "breditor/bullet-list",
    "breditor/ordered-list",
    "breditor/task-list",
];
/// A collapsible section: its first child is its summary, followed by at least one body block.
const DETAILS: &str = "breditor/details";
/// A section summary is part of its section, never an independently movable block.
const SUMMARY: &str = "breditor/details-summary";

/// Typed refusal of one `move_block` command. Nothing is published when any step of a batch fails.
///
/// The stable [`code`](MoveBlockError::code) matches the block drag planner's rejection reasons and
/// is the parenthesized token of the display message, so hosts that only
/// receive the message (the WebAssembly boundary) can still classify it.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum MoveBlockError {
    /// The moved block is not visible in the current projection.
    #[error("move_block rejected (unknown_block): the moved block is not visible")]
    Source,
    /// The destination parent is the moved block or one of its descendants.
    #[error("move_block rejected (cyclic): the destination is inside the moved block")]
    Cycle,
    /// The before-anchor is missing or is not a child of the destination parent.
    #[error(
        "move_block rejected (invalid_target): the before-anchor is not a child of the destination"
    )]
    Anchor,
    /// A list or task item would no longer start with a paragraph or heading.
    #[error(
        "move_block rejected (item_lead): item `{item}` would no longer start with a paragraph or heading"
    )]
    ItemLead {
        /// Block ID of the list or task item that would lose its lead line.
        item: String,
    },
    /// The destination does not admit the block, so the placement did not land as requested.
    /// Also a moved section summary, or a block placed before a section's summary.
    #[error("move_block rejected (grammar): the destination does not admit the moved block")]
    Grammar,
    /// The move would leave its source container empty, or a section with only its summary.
    #[error(
        "move_block rejected (empties_source): container `{container}` would be left without a body block"
    )]
    EmptiesSource {
        /// Block ID of the container the move would empty (empty for the document root).
        container: String,
    },
}

impl MoveBlockError {
    /// Stable machine-readable reason (`unknown_block`, `cyclic`, `invalid_target`, `item_lead`,
    /// `grammar`, `empties_source`).
    #[must_use]
    pub const fn code(&self) -> &'static str {
        match self {
            Self::Source => "unknown_block",
            Self::Cycle => "cyclic",
            Self::Anchor => "invalid_target",
            Self::ItemLead { .. } => "item_lead",
            Self::Grammar => "grammar",
            Self::EmptiesSource { .. } => "empties_source",
        }
    }
}

/// Move one existing shared node before a sibling, or to the end of its parent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MoveBlock {
    /// Stable moved block.
    pub block: String,
    /// Stable destination parent, or the document root.
    pub parent: Option<String>,
    /// Stable sibling before-anchor, or append.
    pub before: Option<String>,
}
impl MoveBlock {
    fn check(&self, root: &Value) -> Result<(), MoveBlockError> {
        let node = super::super::creation::find(root, &self.block).ok_or(MoveBlockError::Source)?;
        if let Some(parent) = &self.parent
            && super::super::creation::find(node, parent).is_some()
        {
            return Err(MoveBlockError::Cycle);
        }
        if let Some(before) = &self.before {
            let (parent, _) = super::super::paragraphs::layout(root, before)
                .map_err(|_| MoveBlockError::Anchor)?;
            if parent != self.parent {
                return Err(MoveBlockError::Anchor);
            }
        }
        Ok(())
    }

    /// Simulate the move on the projection: require a lead line in every touched item, a non-empty
    /// source container and the section summary shape, like the local `MoveBlock`. An emptied
    /// source is returned rather than raised so the destination grammar is reported first, in the
    /// planner's order.
    fn check_shape(&self, root: &Value) -> Result<Option<MoveBlockError>, MoveBlockError> {
        let (source, moved) = parent_of(root, &self.block).ok_or(MoveBlockError::Source)?;
        if kind(moved) == Some(SUMMARY) {
            return Err(MoveBlockError::Grammar);
        }
        // A destination missing from the projection is refused by `apply` as a grammar failure.
        let destination = match &self.parent {
            None => Some(root),
            Some(parent) => super::super::creation::find(root, parent),
        };
        let same = destination.is_some_and(|destination| std::ptr::eq(source, destination));
        // Source item: the remaining children (or the reordered children for an in-place move).
        if is_item(source) {
            let mut children: Vec<&Value> = children(source).iter().collect();
            children.retain(|child| !std::ptr::eq(*child, moved));
            if same {
                insert(&mut children, moved, self.before.as_deref())?;
            }
            require_lead(source, &children)?;
        }
        // The container the block leaves keeps a body: not empty, and a section keeps more than
        // its summary.
        let remaining = children(source).len() - 1;
        let guarded = kind(source).is_some_and(|kind| NON_EMPTY.contains(&kind));
        let empties = (!same
            && guarded
            && (remaining == 0 || kind(source) == Some(DETAILS) && remaining == 1))
            .then(|| MoveBlockError::EmptiesSource {
                container: id(source).unwrap_or_default().to_owned(),
            });
        if let Some(destination) = destination {
            let mut children: Vec<&Value> = children(destination).iter().collect();
            if same {
                children.retain(|child| !std::ptr::eq(*child, moved));
            }
            insert(&mut children, moved, self.before.as_deref())?;
            // A section's summary stays its first child.
            if kind(destination) == Some(DETAILS)
                && children.first().is_some_and(|first| kind(first) != Some(SUMMARY))
            {
                return Err(MoveBlockError::Grammar);
            }
            if !same && is_item(destination) {
                require_lead(destination, &children)?;
            }
        }
        Ok(empties)
    }

    /// Check the step against the projection the previous steps left (once), then move. A writer's
    /// own step (`authoring`) also gets the item lead-line, non-empty source and section summary
    /// rules; replay re-executes admitted entries, so older journals replay unchanged.
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        stamp: Stamp,
        ordinal: usize,
        authoring: bool,
    ) -> Result<(), Error> {
        if self.before.as_deref() == Some(&self.block) {
            return Ok(());
        }
        let raw = super::super::materialize::envelope(doc)?;
        self.check(&raw["root"])?;
        let empties = if authoring { self.check_shape(&raw["root"])? } else { None };
        super::super::placement::move_block(
            doc,
            &self.block,
            self.parent.as_deref(),
            self.before.as_deref(),
            stamp,
            ordinal,
        )?;
        super::super::captions::inserted(doc, self.parent.as_deref(), &self.block, stamp)?;
        doc.commit();
        let after = super::super::materialize::envelope(doc)?;
        let (parent, before) = super::super::paragraphs::layout(&after["root"], &self.block)
            .map_err(|_| MoveBlockError::Grammar)?;
        if parent != self.parent || before != self.before {
            return Err(MoveBlockError::Grammar.into());
        }
        // The staged step is discarded with the whole batch, so nothing is published.
        if let Some(error) = empties {
            return Err(error.into());
        }
        Ok(())
    }
}

fn id(node: &Value) -> Option<&str> {
    node.pointer("/properties/breditor~1block-id").and_then(Value::as_str)
}
fn kind(node: &Value) -> Option<&str> {
    node.get("type").and_then(Value::as_str)
}
fn children(node: &Value) -> &[Value] {
    node.get("children").and_then(Value::as_array).map_or(&[], Vec::as_slice)
}
fn is_item(node: &Value) -> bool {
    kind(node).is_some_and(|kind| LEAD_ITEMS.contains(&kind))
}
fn parent_of<'a>(node: &'a Value, block: &str) -> Option<(&'a Value, &'a Value)> {
    children(node).iter().find_map(|child| {
        if id(child) == Some(block) { Some((node, child)) } else { parent_of(child, block) }
    })
}
fn insert<'a>(
    children: &mut Vec<&'a Value>,
    moved: &'a Value,
    before: Option<&str>,
) -> Result<(), MoveBlockError> {
    let index = match before {
        None => children.len(),
        Some(before) => children
            .iter()
            .position(|child| id(child) == Some(before))
            .ok_or(MoveBlockError::Anchor)?,
    };
    children.insert(index, moved);
    Ok(())
}
fn require_lead(item: &Value, children: &[&Value]) -> Result<(), MoveBlockError> {
    let lead = children
        .first()
        .and_then(|first| kind(first))
        .is_some_and(|kind| matches!(kind, "breditor/paragraph" | "breditor/heading"));
    if lead {
        return Ok(());
    }
    Err(MoveBlockError::ItemLead { item: id(item).unwrap_or_default().to_owned() })
}
