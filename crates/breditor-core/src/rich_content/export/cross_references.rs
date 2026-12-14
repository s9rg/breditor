//! The local heading-field projection for semantic HTML and Markdown fallback blocks.
use super::{
    Budget,
    model::{Literal, Node, Run},
    notes::{NOTES, RichNotes},
    policy::{BOOKMARK_ID_PREFIX, LINK_FORMAT, is_bookmark_name},
};
use crate::rich_content::{
    BlockId,
    cross_references::{CACHED, DISPLAY, FORMAT, TARGET, heading_label, valid_cached_label},
};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone)]
pub(super) struct Reference {
    pub(super) block: String,
    pub(super) display: u8,
    cached: String,
}

fn reference(format: &Literal) -> Option<Reference> {
    let block = format.property(TARGET)?.as_str()?.strip_prefix("heading:")?;
    let block = BlockId::try_new(block).ok()?.as_str().to_owned();
    let display = format.property(DISPLAY)?.as_u64().and_then(|value| u8::try_from(value).ok())?;
    let cached = format.property(CACHED)?.as_str()?;
    ((display == 1 || display == 2) && valid_cached_label(cached)).then(|| Reference {
        block,
        display,
        cached: cached.to_owned(),
    })
}

fn literal(node: &Node) -> Option<&Literal> {
    node.as_run()?.literal(FORMAT)
}

pub(super) fn has_references(nodes: &[Node]) -> bool {
    nodes.iter().any(|node| literal(node).is_some())
}

pub(super) struct Heading {
    pub(super) anchor: String,
    ordinal: usize,
    text: String,
}

/// Count native heading ordinals across all stored flow. A heading and the fields that want it
/// contribute links only when their main flow or note body actually appears in this HTML export.
pub(super) fn headings(
    nodes: &[Node],
    note_inventory: Option<&RichNotes>,
    bookmarks: bool,
    contents: bool,
    markdown: bool,
) -> BTreeMap<String, Heading> {
    let emitted_notes: BTreeSet<&str> = note_inventory
        .into_iter()
        .flat_map(|inventory| {
            inventory.ordered.iter().skip(usize::from(inventory.skip_footnotes)).flatten()
        })
        .map(String::as_str)
        .collect();
    let mut stack: Vec<_> = nodes.iter().rev().map(|node| (node, true)).collect();
    let mut ordinal = 0;
    let mut headings = Vec::new();
    let mut wanted = BTreeSet::new();
    while let Some((node, emitted)) = stack.pop() {
        match node {
            Node::Element(element) if element.is(NOTES) => {
                stack.extend(element.children.iter().rev().map(|note| {
                    let note_emitted = emitted
                        && note
                            .as_element()
                            .and_then(|note| note.property("note-id"))
                            .and_then(Value::as_str)
                            .is_some_and(|id| emitted_notes.contains(id));
                    (note, note_emitted)
                }));
            }
            Node::Element(element) => {
                if element.is("breditor/heading") {
                    ordinal += 1;
                    if emitted || markdown {
                        headings.push((ordinal, element, emitted));
                    }
                }
                stack.extend(element.children.iter().rev().map(|child| (child, emitted)));
            }
            Node::Text(_) if emitted => {
                if let Some(reference) = literal(node).and_then(reference) {
                    wanted.insert(reference.block);
                }
            }
            Node::Text(_) => {}
        }
    }
    // Callers normally supply natively admitted documents. A raw Markdown export with
    // ambiguous input must not let a duplicate identity decide which heading a field links.
    let mut seen = BTreeSet::new();
    let mut ambiguous = BTreeSet::new();
    if markdown {
        for (_, node, _) in &headings {
            if let Some(block) = node.property("block-id").and_then(Value::as_str)
                && wanted.contains(block)
                && !seen.insert(block)
            {
                ambiguous.insert(block);
            }
        }
    }
    headings
        .into_iter()
        .filter_map(|(ordinal, node, emitted)| {
            let block = node.property("block-id")?.as_str()?;
            if !emitted || !wanted.contains(block) || ambiguous.contains(block) {
                return None;
            }
            let bookmark = node
                .property("bookmark")
                .filter(|value| bookmarks && is_bookmark_name(Some(value)))
                .and_then(Value::as_str);
            let anchor = bookmark.map_or_else(
                || format!("{}-{block}", if contents || markdown { "toc" } else { "xref" }),
                |name| format!("{BOOKMARK_ID_PREFIX}{name}"),
            );
            let characters = node
                .children
                .iter()
                .filter_map(Node::as_run)
                .filter(|run| !run.has(FORMAT))
                .flat_map(|run| run.text.chars());
            Some((block.to_owned(), Heading { anchor, ordinal, text: heading_label(characters) }))
        })
        .collect()
}

pub(super) enum Unit {
    Nodes(Vec<Node>),
    Reference { field: Reference, pieces: Vec<Node> },
}

pub(super) fn units(nodes: &[Node], budget: &mut Budget) -> Vec<Unit> {
    fn plain(out: &mut Vec<Unit>, node: Node) {
        if let Some(Unit::Nodes(last)) = out.last_mut() {
            last.push(node);
        } else {
            out.push(Unit::Nodes(vec![node]));
        }
    }
    let mut out = Vec::new();
    let mut index = 0;
    while let Some(node) = nodes.get(index) {
        let Some((first, field)) = literal(node).and_then(|first| Some((first, reference(first)?)))
        else {
            if literal(node).is_some() {
                budget.loss("removed-content");
            }
            plain(&mut out, node.clone());
            index += 1;
            continue;
        };
        let mut end = index + 1;
        while nodes.get(end).and_then(literal) == Some(first) {
            end += 1;
        }
        let stretch: Vec<_> = nodes[index..end].iter().filter_map(Node::as_run).collect();
        let width = field.cached.len();
        let text: String = stretch.iter().map(|run| run.text.as_str()).collect();
        if !text.len().is_multiple_of(width) || text != field.cached.repeat(text.len() / width) {
            budget.loss("removed-content");
            for node in unlinked_pieces(nodes[index..end].to_vec(), budget) {
                plain(&mut out, node);
            }
            index = end;
            continue;
        }
        let (mut pieces, mut used) = (Vec::new(), 0);
        for run in stretch {
            let formats = run.without(FORMAT).formats;
            let mut rest = run.text.as_str();
            while !rest.is_empty() {
                let count = rest.len().min(width - used);
                let (piece, tail) = rest.split_at(count);
                pieces.push(Node::Text(Run { text: piece.to_owned(), formats: formats.clone() }));
                rest = tail;
                used += count;
                if used == width {
                    out.push(Unit::Reference {
                        field: field.clone(),
                        pieces: std::mem::take(&mut pieces),
                    });
                    used = 0;
                }
            }
        }
        index = end;
    }
    out
}

pub(super) fn linked_pieces(
    field: &Reference,
    heading: &Heading,
    mut pieces: Vec<Node>,
    budget: &mut Budget,
) -> Vec<Node> {
    let value = if field.display == 1 { heading.text.clone() } else { heading.ordinal.to_string() };
    if field.cached != value {
        pieces.truncate(1);
        if let Some(Node::Text(run)) = pieces.first_mut() {
            run.text = value;
        }
    }
    unlinked_pieces(pieces, budget)
}

pub(super) fn unlinked_pieces(mut pieces: Vec<Node>, budget: &mut Budget) -> Vec<Node> {
    for piece in &mut pieces {
        if let Node::Text(run) = piece
            && run.has(LINK_FORMAT)
        {
            *run = run.without(LINK_FORMAT);
            budget.loss("style-approximation");
        }
    }
    pieces
}
