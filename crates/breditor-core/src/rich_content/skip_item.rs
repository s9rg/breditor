//! Rich V6 skip-level list items (`docs/RICH_LANGUAGE_V6.md` slice 3).
//!
//! A *skip item* is a `breditor/list-item` whose only child is one bullet or ordered list:
//! it has no head of its own, so its nested list starts one level deeper than its
//! siblings. It consumes its ordinal like HTML's placeholder `<li>`, shows no marker and
//! never holds a caret. Only rich V6 admits it; older languages still require every item
//! to begin with a paragraph or heading. Task items never skip.
use crate::document::{ElementNode, NodeRef};

/// Whether `node` is a skip item: a list item whose only child is a bullet or ordered list.
#[must_use]
pub(crate) fn is_skip_item(node: &ElementNode) -> bool {
    node.kind().as_str() == "breditor/list-item"
        && matches!(node.children().as_slice(), [only] if is_list(only))
}

/// Whether `node` is a skip-item element.
#[must_use]
pub(crate) fn is_skip_node(node: &NodeRef) -> bool {
    node.as_element().is_some_and(is_skip_item)
}

fn is_list(node: &NodeRef) -> bool {
    node.as_element().is_some_and(|node| {
        matches!(node.kind().as_str(), "breditor/bullet-list" | "breditor/ordered-list")
    })
}
