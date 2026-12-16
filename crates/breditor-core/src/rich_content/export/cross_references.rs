//! The local cross-reference projection for semantic HTML and Markdown fallback blocks.
use super::{
    Budget,
    model::{Element, Literal, Node, Run},
    notes::{NOTES, RichNotes, note_anchor},
    policy::{BOOKMARK_ID_PREFIX, LINK_FORMAT, is_bookmark_name},
};
use crate::rich_content::{
    RICH_BOOKMARK_ANCHOR_FORMAT, RICH_BOOKMARK_ANCHOR_NAME_PROPERTY, RichCrossReferenceTarget,
    cross_references::{CACHED, DISPLAY, FORMAT, TARGET, heading_label, valid_cached_label},
};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone)]
pub(super) struct Reference {
    /// The stored `kind:identity` target.
    pub(super) target: String,
    /// The heading block a heading field names.
    heading: Option<String>,
    pub(super) display: u8,
    cached: String,
}

fn reference(format: &Literal) -> Option<Reference> {
    let target = RichCrossReferenceTarget::parse(format.property(TARGET)?.as_str()?)?;
    let display = format.property(DISPLAY)?.as_u64().and_then(|value| u8::try_from(value).ok())?;
    let cached = format.property(CACHED)?.as_str()?;
    ((1..=4).contains(&display) && valid_cached_label(cached)).then(|| Reference {
        heading: match &target {
            RichCrossReferenceTarget::Heading(block) => Some(block.as_str().to_owned()),
            _ => None,
        },
        target: target.stored(),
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

/// The linkable targets of one export.
pub(super) struct Targets {
    pub(super) headings: BTreeMap<String, Heading>,
    /// The fragment of every linkable stored target.
    links: BTreeMap<String, String>,
    captions: BTreeSet<String>,
    /// Block bookmarks a field links; Markdown keeps their block's id as HTML.
    bookmarked: BTreeSet<String>,
}

impl Targets {
    /// The `id` (and HTML marker) of a captioned table or image a field links.
    pub(super) fn caption_anchor(
        &self,
        node: &Element,
        markdown: bool,
    ) -> Option<(String, String)> {
        let block = node.property("block-id")?.as_str()?;
        self.captions.contains(block).then(|| {
            let marker = if markdown { String::new() } else { block.to_owned() };
            (format!("xref-{block}"), marker)
        })
    }
    /// Markdown: a block whose fragment a field links must be written as HTML.
    pub(super) fn forces_html(&self, node: &Element) -> bool {
        anchored_block(node).is_some_and(|name| self.bookmarked.contains(name))
            || node.property("block-id").and_then(Value::as_str).is_some_and(|block| {
                if node.is("breditor/heading") {
                    self.headings.contains_key(block)
                } else {
                    self.captions.contains(block) && has_caption(node)
                }
            })
    }
    pub(super) fn link(&self, field: &Reference) -> Option<&str> {
        self.links.get(&field.target).map(String::as_str)
    }
    /// The refreshed heading of a heading text or number field.
    pub(super) fn heading(&self, field: &Reference) -> Option<&Heading> {
        field
            .heading
            .as_ref()
            .filter(|_| field.display <= 2)
            .and_then(|block| self.headings.get(block))
    }
}

/// Whether a table or image holds the caption a `caption:` target names.
fn has_caption(node: &Element) -> bool {
    if node.is("breditor/table") {
        let elements: Vec<_> = node.children.iter().filter_map(Node::as_element).collect();
        elements.len() > 1 && elements.last().is_some_and(|last| last.is("breditor/paragraph"))
    } else {
        node.is("breditor/image")
            && node
                .children
                .first()
                .and_then(Node::as_element)
                .is_some_and(|first| first.is("breditor/paragraph"))
    }
}

/// The bookmark name of a paragraph, heading or code block, whose HTML carries its `bm-` id.
fn anchored_block(node: &Element) -> Option<&str> {
    let name = node.property("bookmark");
    (["breditor/paragraph", "breditor/heading", "breditor/code-block"]
        .iter()
        .any(|kind| node.is(kind))
        && is_bookmark_name(name))
    .then(|| name.and_then(Value::as_str))
    .flatten()
}

fn anchor_name(run: &Run) -> Option<&str> {
    let name =
        run.literal(RICH_BOOKMARK_ANCHOR_FORMAT)?.property(RICH_BOOKMARK_ANCHOR_NAME_PROPERTY)?;
    is_bookmark_name(Some(name)).then(|| name.as_str()).flatten()
}

/// Count native heading ordinals across all stored flow. A target and the fields that want it
/// contribute links only when their main flow or note body actually appears in this HTML export:
/// a bookmark's `bm-` id (with `bookmarks`), an emitted note section item, or an emitted
/// captioned table or image (TypeScript `exportTargets`).
#[allow(clippy::too_many_lines)] // One walk, kept in TypeScript's order.
pub(super) fn targets(
    nodes: &[Node],
    note_inventory: Option<&RichNotes>,
    bookmarks: bool,
    contents: bool,
    markdown: bool,
) -> Targets {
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
    let mut names = BTreeSet::new();
    let mut blocks = BTreeSet::new();
    let mut caption_blocks = Vec::new();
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
                if emitted {
                    if bookmarks && let Some(name) = anchored_block(element) {
                        names.insert(name.to_owned());
                        blocks.insert(name);
                    }
                    if let Some(block) = element.property("block-id").and_then(Value::as_str)
                        && crate::rich_content::BlockId::try_new(block).is_ok()
                        && has_caption(element)
                    {
                        caption_blocks.push(block);
                    }
                }
                stack.extend(element.children.iter().rev().map(|child| (child, emitted)));
            }
            Node::Text(run) if emitted => {
                if let Some(reference) = literal(node).and_then(reference) {
                    wanted.insert(reference.target);
                }
                if bookmarks && let Some(name) = anchor_name(run) {
                    names.insert(name.to_owned());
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
                && crate::rich_content::BlockId::try_new(block).is_ok()
                && !seen.insert(block)
            {
                ambiguous.insert(block);
            }
        }
    }
    let mut links = BTreeMap::new();
    let headings: BTreeMap<String, Heading> = headings
        .into_iter()
        .filter_map(|(ordinal, node, emitted)| {
            let block = node.property("block-id")?.as_str()?;
            if !emitted
                || !wanted.contains(&format!("heading:{block}"))
                || ambiguous.contains(block)
            {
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
            links.insert(format!("heading:{block}"), anchor.clone());
            Some((block.to_owned(), Heading { anchor, ordinal, text: heading_label(characters) }))
        })
        .collect();
    for name in &names {
        let key = format!("bookmark:{name}");
        if wanted.contains(&key) {
            links.insert(key, format!("{BOOKMARK_ID_PREFIX}{name}"));
        }
    }
    let bookmarked = blocks
        .into_iter()
        .filter(|name| wanted.contains(&format!("bookmark:{name}")))
        .map(str::to_owned)
        .collect();
    for key in &wanted {
        if let Some(RichCrossReferenceTarget::Note(id)) = RichCrossReferenceTarget::parse(key)
            && let Some(notes) = note_inventory
            && let Some((kind, n)) = notes.number(&id)
            && (kind == 2 || !notes.skip_footnotes)
        {
            links.insert(key.clone(), note_anchor(kind, n));
        }
    }
    let mut captions = BTreeSet::new();
    for block in caption_blocks {
        let key = format!("caption:{block}");
        if wanted.contains(&key) {
            captions.insert(block.to_owned());
            links.insert(key, format!("xref-{block}"));
        }
    }
    Targets { headings, links, captions, bookmarked }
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
