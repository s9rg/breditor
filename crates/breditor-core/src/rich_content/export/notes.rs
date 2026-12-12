//! `richNotes`: V6 slice 18 note numbering over the export model, shared by the HTML and
//! Markdown writers. Each kind counts distinct stored notes in first-reference order (main flow,
//! then note bodies) under the note's own kind; a dangling reference takes no number; adjacent runs of one literal are one
//! reference.
use super::model::{Element, Literal, Node};
use serde_json::Value;
use std::collections::HashMap;

pub(crate) const NOTE_REFERENCE: &str = "breditor/note-reference";
pub(crate) const NOTES: &str = "breditor/notes";

/// A reference literal's admitted identity and kind (1 footnote, 2 endnote).
pub(crate) fn reference_of(literal: &Literal) -> Option<(String, i64)> {
    if literal.properties.len() != 2 {
        return None;
    }
    let id = literal.property(crate::rich_content::RICH_NOTE_ID_PROPERTY)?.as_str()?;
    let kind = literal.property(crate::rich_content::RICH_NOTE_KIND_PROPERTY)?.as_i64()?;
    (crate::rich_content::is_valid_note_id(id) && matches!(kind, 1 | 2))
        .then(|| (id.to_owned(), kind))
}

/// The reference carried by one inline node, if any (an inadmissible literal counts as none).
pub(crate) fn reference_at(node: &Node) -> Option<(String, i64)> {
    node.as_run()?.literal(NOTE_REFERENCE).and_then(reference_of)
}

/// The stored notes: identity, kind and body element, in container order.
pub(crate) fn stored(root: &[Node]) -> Vec<(String, i64, &Element)> {
    let Some(container) = root.iter().find_map(|node| match node {
        Node::Element(e) if e.is(NOTES) => Some(e),
        _ => None,
    }) else {
        return Vec::new();
    };
    container
        .children
        .iter()
        .filter_map(|node| match node {
            Node::Element(note) => Some((
                note.property("note-id")?.as_str()?.to_owned(),
                note.property("note-kind")
                    .and_then(Value::as_i64)
                    .filter(|k| matches!(k, 1 | 2))?,
                note,
            )),
            Node::Text(_) => None,
        })
        .collect()
}

/// Every reference in document order.
fn references(nodes: &[Node], out: &mut Vec<(String, i64)>) {
    let mut previous: Option<(String, i64)> = None;
    for node in nodes {
        match node {
            Node::Text(_) => {
                let reference = reference_at(node);
                if let Some(reference) = &reference
                    && previous.as_ref() != Some(reference)
                {
                    out.push(reference.clone());
                }
                previous = reference;
            }
            Node::Element(element) => {
                previous = None;
                references(&element.children, out);
            }
        }
    }
}

/// Derived numbers and per-note reference counts of one exported root.
#[derive(Default)]
pub(crate) struct RichNotes {
    /// Identity → (kind, number).
    numbers: HashMap<String, (i64, usize)>,
    /// Identity → how many references name it.
    counts: HashMap<String, usize>,
    /// Identity → references written so far.
    written: HashMap<String, usize>,
    /// Referenced note identities in number order, per kind (index 0 footnotes, 1 endnotes).
    pub(crate) ordered: [Vec<String>; 2],
    stored: HashMap<String, i64>,
    /// Markdown: footnotes are GFM definitions, so the HTML sections hold endnotes only.
    pub(crate) skip_footnotes: bool,
}

impl RichNotes {
    pub(crate) fn of(root: &[Node]) -> Option<Self> {
        let stored: HashMap<String, i64> =
            stored(root).into_iter().map(|(id, kind, _)| (id, kind)).collect();
        let mut all = Vec::new();
        references(root, &mut all);
        if all.is_empty() && stored.is_empty() {
            return None;
        }
        let mut notes = Self { stored, ..Self::default() };
        for (id, _) in all {
            *notes.counts.entry(id.clone()).or_default() += 1;
            // A dangling reference shows "?" and takes no number.
            let Some(kind) = notes.stored.get(&id).copied() else { continue };
            if notes.numbers.contains_key(&id) {
                continue;
            }
            let list = &mut notes.ordered[usize::from(kind == 2)];
            list.push(id.clone());
            notes.numbers.insert(id, (kind, list.len()));
        }
        Some(notes)
    }
    /// The kind and number of a referenced identity.
    pub(crate) fn number(&self, id: &str) -> Option<(i64, usize)> {
        self.numbers.get(id).copied()
    }
    /// How many references name `id`.
    pub(crate) fn count(&self, id: &str) -> usize {
        self.counts.get(id).copied().unwrap_or(0)
    }
    /// Record one written reference and return its 1-based occurrence.
    pub(crate) fn occurrence(&mut self, id: &str) -> usize {
        let entry = self.written.entry(id.to_owned()).or_default();
        *entry += 1;
        *entry
    }
    /// Stored notes no reference names.
    pub(crate) fn unreferenced(&self) -> usize {
        self.stored.keys().filter(|id| !self.numbers.contains_key(*id)).count()
    }
}

/// `noteAnchor`: the fragment identity of note `n` of `kind`, and of its `k`-th reference.
pub(crate) fn note_anchor(kind: i64, n: usize) -> String {
    format!("fn-{}-{n}", if kind == 2 { "endnote" } else { "note" })
}
pub(crate) fn reference_anchor(kind: i64, n: usize, k: usize) -> String {
    let base = format!("fnref-{}-{n}", if kind == 2 { "endnote" } else { "note" });
    if k == 1 { base } else { format!("{base}-{k}") }
}
