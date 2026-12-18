//! Compact exact local history change that keeps only the edited part of one branch.
//!
//! A history entry used to keep the complete documents before and after its edit.
//! Unchanged subtrees were shared, but each edit of a text leaf made a new copy of
//! the whole leaf, so typing into one large paragraph retained one copy of that
//! paragraph per entry. A delta keeps the smallest guarded branch (the same block
//! targeting as the durable local branch recipe), then only its changed children,
//! and for one changed text leaf with unchanged formats only the changed bytes.
//!
//! Undo and Redo rebuild the exact neighboring branch from the live document and
//! replace it through the same guarded local replay as reopened history. This is
//! in-memory only: checkpoints still encode complete branch recipes.

use super::{RichLocalSessionError, local_rewrite::block_id};
use crate::{
    document::{ElementNode, NodeRef, TextNode},
    position::NodePath,
    rich_content::{BlockId, RichDocument, actions::local_replay},
    state::EditorContext,
};

/// Replay direction through one retained change.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum Direction {
    /// From the after boundary back to the before boundary.
    Undo,
    /// From the before boundary to the after boundary.
    Redo,
}

#[derive(Clone, Debug)]
enum Change {
    /// The branch itself changed kind, identity or properties.
    Node { before: NodeRef, after: NodeRef },
    /// Changed children between `prefix` and `suffix` unchanged children.
    Children { before: Vec<NodeRef>, after: Vec<NodeRef> },
    /// One changed text leaf with unchanged formats; only its changed bytes.
    Text { head: usize, tail: usize, before: Box<str>, after: Box<str> },
}

/// One exact retained change, guarded by block identity and the changed content.
#[derive(Clone, Debug)]
pub(crate) struct HistoryDelta {
    target: Option<BlockId>,
    prefix: usize,
    suffix: usize,
    change: Change,
}

impl HistoryDelta {
    /// Capture the change between two admitted neighboring documents.
    pub(crate) fn between(before: &RichDocument, after: &RichDocument) -> Self {
        let (mut left, mut right) = (before.document().root(), after.document().root());
        let mut target = None;
        while let Some((child_left, child_right, id)) = changed_block(left, right) {
            (left, right, target) = (child_left, child_right, Some(id));
        }
        let (Some(left_element), Some(right_element)) = (left.as_element(), right.as_element())
        else {
            return Self::node(target, left, right);
        };
        if !same_shell(left_element, right_element) {
            return Self::node(target, left, right);
        }
        let (left_children, right_children) =
            (left_element.children().as_slice(), right_element.children().as_slice());
        let shared = left_children.len().min(right_children.len());
        let prefix = left_children.iter().zip(right_children).take_while(|(a, b)| a == b).count();
        let suffix = left_children[prefix..]
            .iter()
            .rev()
            .zip(right_children[prefix..].iter().rev())
            .take(shared - prefix)
            .take_while(|(a, b)| a == b)
            .count();
        let before = &left_children[prefix..left_children.len() - suffix];
        let after = &right_children[prefix..right_children.len() - suffix];
        let change = match (before, after) {
            ([left_leaf], [right_leaf]) => match (left_leaf.as_text(), right_leaf.as_text()) {
                (Some(left_text), Some(right_text))
                    if left_text.formats() == right_text.formats() =>
                {
                    text_change(left_text.text(), right_text.text())
                }
                _ => children_change(before, after),
            },
            _ => children_change(before, after),
        };
        Self { target, prefix, suffix, change }
    }

    fn node(target: Option<BlockId>, before: &NodeRef, after: &NodeRef) -> Self {
        Self {
            target,
            prefix: 0,
            suffix: 0,
            change: Change::Node { before: before.clone(), after: after.clone() },
        }
    }

    /// Rebuild the neighboring document from `document`, which must be this
    /// change's source boundary.
    ///
    /// # Errors
    /// Rejects a document whose target branch does not hold the source side of
    /// this change, or a replacement the active schema and limits refuse.
    pub(crate) fn apply(
        &self,
        context: &EditorContext,
        document: &RichDocument,
        direction: Direction,
    ) -> Result<RichDocument, RichLocalSessionError> {
        let root = NodePath::root();
        let path = match &self.target {
            Some(id) => document.block_path(id).ok_or(RichLocalSessionError::HistoryMismatch)?,
            None => &root,
        };
        let current = document
            .document()
            .node_at(path)
            .map_err(|_| RichLocalSessionError::HistoryMismatch)?;
        let replacement = self.replacement(current, direction)?;
        let result =
            local_replay::apply(context, document, self.target.as_ref(), current, &replacement)?;
        if result.document() == document.document() {
            return Err(RichLocalSessionError::HistoryMismatch);
        }
        Ok(result)
    }

    fn replacement(
        &self,
        current: &NodeRef,
        direction: Direction,
    ) -> Result<NodeRef, RichLocalSessionError> {
        let mismatch = || RichLocalSessionError::HistoryMismatch;
        match &self.change {
            Change::Node { before, after } => {
                let (from, to) = sides(direction, before, after);
                if current != from {
                    return Err(mismatch());
                }
                Ok(to.clone())
            }
            Change::Children { before, after } => {
                let (from, to) = sides(direction, before.as_slice(), after.as_slice());
                self.rebuild(current, from.len(), |source, next| {
                    if source != from {
                        return Err(mismatch());
                    }
                    next.extend_from_slice(to);
                    Ok(())
                })
            }
            Change::Text { head, tail, before, after } => {
                let (from, to) = sides(direction, before.as_ref(), after.as_ref());
                self.rebuild(current, 1, |source, next| {
                    let leaf = source.first().and_then(NodeRef::as_text).ok_or_else(mismatch)?;
                    next.push(NodeRef::text(splice(leaf, *head, *tail, from, to)?));
                    Ok(())
                })
            }
        }
    }

    /// Keep the unchanged prefix and suffix children; `fill` replaces the middle.
    fn rebuild(
        &self,
        current: &NodeRef,
        middle: usize,
        fill: impl FnOnce(&[NodeRef], &mut Vec<NodeRef>) -> Result<(), RichLocalSessionError>,
    ) -> Result<NodeRef, RichLocalSessionError> {
        let mismatch = || RichLocalSessionError::HistoryMismatch;
        let element = current.as_element().ok_or_else(mismatch)?;
        let children = element.children().as_slice();
        if self.prefix.checked_add(middle).and_then(|end| end.checked_add(self.suffix))
            != Some(children.len())
        {
            return Err(mismatch());
        }
        let (head, rest) = children.split_at(self.prefix);
        let (source, tail) = rest.split_at(middle);
        let mut next = Vec::with_capacity(children.len());
        next.extend_from_slice(head);
        fill(source, &mut next)?;
        next.extend_from_slice(tail);
        Ok(NodeRef::element(element.try_with_children(next).map_err(|_| mismatch())?))
    }

    /// Nodes and text this change keeps alive outside the live document.
    #[cfg(test)]
    pub(super) fn retained(&self) -> (Vec<&NodeRef>, Vec<&str>) {
        match &self.change {
            Change::Node { before, after } => (vec![before, after], vec![]),
            Change::Children { before, after } => (before.iter().chain(after).collect(), vec![]),
            Change::Text { before, after, .. } => (vec![], vec![before, after]),
        }
    }
}

fn sides<T>(direction: Direction, before: T, after: T) -> (T, T) {
    match direction {
        Direction::Undo => (after, before),
        Direction::Redo => (before, after),
    }
}

fn splice(
    leaf: &TextNode,
    head: usize,
    tail: usize,
    from: &str,
    to: &str,
) -> Result<TextNode, RichLocalSessionError> {
    let mismatch = || RichLocalSessionError::HistoryMismatch;
    let text = leaf.text();
    let middle_end = head.checked_add(from.len()).ok_or_else(mismatch)?;
    if middle_end.checked_add(tail) != Some(text.len()) || text.get(head..middle_end) != Some(from)
    {
        return Err(mismatch());
    }
    let (Some(kept_head), Some(kept_tail)) = (text.get(..head), text.get(middle_end..)) else {
        return Err(mismatch());
    };
    let mut next = String::with_capacity(head + to.len() + tail);
    next.push_str(kept_head);
    next.push_str(to);
    next.push_str(kept_tail);
    TextNode::try_new(next, leaf.formats().clone()).map_err(|_| mismatch())
}

fn children_change(before: &[NodeRef], after: &[NodeRef]) -> Change {
    Change::Children { before: before.to_vec(), after: after.to_vec() }
}

fn text_change(before: &str, after: &str) -> Change {
    let mut head = before.bytes().zip(after.bytes()).take_while(|(a, b)| a == b).count();
    while !before.is_char_boundary(head) || !after.is_char_boundary(head) {
        head -= 1;
    }
    let mut tail = before.as_bytes()[head..]
        .iter()
        .rev()
        .zip(after.as_bytes()[head..].iter().rev())
        .take_while(|(a, b)| a == b)
        .count();
    while !before.is_char_boundary(before.len() - tail)
        || !after.is_char_boundary(after.len() - tail)
    {
        tail -= 1;
    }
    Change::Text {
        head,
        tail,
        before: before[head..before.len() - tail].into(),
        after: after[head..after.len() - tail].into(),
    }
}

fn same_shell(left: &ElementNode, right: &ElementNode) -> bool {
    left.kind() == right.kind()
        && left.entity_id() == right.entity_id()
        && left.properties() == right.properties()
}

/// The single changed child block with an unchanged parent shell and identity.
fn changed_block<'a>(
    left: &'a NodeRef,
    right: &'a NodeRef,
) -> Option<(&'a NodeRef, &'a NodeRef, BlockId)> {
    let (left_element, right_element) = (left.as_element()?, right.as_element()?);
    if !same_shell(left_element, right_element)
        || left_element.children().len() != right_element.children().len()
    {
        return None;
    }
    let mut changed =
        left_element.children().iter().zip(right_element.children().iter()).filter(|(a, b)| a != b);
    let (child_left, child_right) = changed.next()?;
    if changed.next().is_some() || child_left.as_element().is_none() {
        return None;
    }
    let id = block_id(child_left)?;
    (block_id(child_right).as_ref() == Some(&id)).then_some((child_left, child_right, id))
}
