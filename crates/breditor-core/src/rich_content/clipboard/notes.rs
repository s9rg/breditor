//! Rich V6 notes on the clipboard (slice 18): copy carries the notes its references name, in a
//! trailing notes container; paste splits them off, re-identifies colliding note ids and gives
//! their bodies fresh identities.

use super::{
    RichClipboardError, RichClipboardFragment, RichClipboardIdAllocator, RichClipboardIdentityKind,
    rekey,
};
use crate::{
    document::{FormatSet, NodeRef, PropertyValue, TextNode},
    rich_content::{
        CausalStamp, RichDocument, RichNoteReference, actions::rewrite_properties::with_properties,
        notes,
    },
    state::EditorContext,
};
use std::collections::{BTreeMap, BTreeSet};

pub(super) fn is_container(node: &NodeRef) -> bool {
    node.as_element().is_some_and(|element| element.kind().as_str() == notes::RICH_NOTES_KIND)
}

/// The note identities `nodes` reference.
fn referenced(nodes: &[NodeRef]) -> BTreeSet<String> {
    nodes.iter().flat_map(notes::references).map(|reference| reference.id().to_owned()).collect()
}

/// Paste-side split of a fragment that carries notes.
#[derive(Clone, Debug)]
pub struct RichClipboardNotes {
    /// The fragment without its notes container, references renamed where ids collided.
    pub content: RichClipboardFragment,
    /// The carried notes, renamed and with fresh block identities, in carried order.
    pub notes: Vec<NodeRef>,
}

impl RichClipboardFragment {
    /// Copy side: append the source notes the copied references name (and the notes those
    /// notes reference) in one trailing container. A fragment that already holds a notes
    /// container (a whole-document copy) is unchanged.
    pub(super) fn carrying_notes(
        self,
        context: &EditorContext,
        source: &RichDocument,
    ) -> Result<Self, RichClipboardError> {
        let root =
            self.document.document().root().as_element().ok_or(RichClipboardError::Invariant)?;
        if root.children().iter().any(is_container) {
            return Ok(self);
        }
        let stored = notes::notes(source.document().root());
        let mut wanted = referenced(root.children().as_slice());
        if stored.is_empty() || wanted.is_empty() {
            return Ok(self);
        }
        loop {
            let before = wanted.len();
            for (id, _, note) in &stored {
                if wanted.contains(*id) {
                    wanted.extend(referenced(note.children().as_slice()));
                }
            }
            if wanted.len() == before {
                break;
            }
        }
        let carried: Vec<NodeRef> = stored
            .iter()
            .filter(|(id, _, _)| wanted.contains(*id))
            .map(|(_, _, note)| NodeRef::element((*note).clone()))
            .collect();
        if carried.is_empty() {
            return Ok(self);
        }
        let mut children = root.children().to_vec();
        children.push(
            super::super::drafts::element(
                "notes",
                vec![("block-id", PropertyValue::from_string(notes::RICH_NOTES_BLOCK_ID))],
                carried,
            )
            .map_err(|_| RichClipboardError::Invariant)?,
        );
        Self::from_nodes(context, self.kind, children)
    }

    /// Paste side: split off the carried notes for `target`. A carried id the target already
    /// uses becomes `<id>-<n>` (the first free `n` from 2), in the note and in every pasted
    /// reference; note bodies get fresh block and image identities that avoid the target's.
    /// A note body may hold a table (inside a quote or list); its merges are authored with
    /// `merge_stamp`, the paste's host-supplied priority. Without one (a paste that allocates
    /// no identities) such a note is not carried and its references paste dangling.
    ///
    /// # Errors
    /// Malformed carried notes or a fragment that no longer admits.
    pub fn split_notes(
        &self,
        context: &EditorContext,
        target: &RichDocument,
        merge_stamp: Option<CausalStamp>,
    ) -> Result<RichClipboardNotes, RichClipboardError> {
        let root =
            self.document.document().root().as_element().ok_or(RichClipboardError::Invariant)?;
        let Some(container) = root.children().iter().find(|node| is_container(node)) else {
            return Ok(RichClipboardNotes { content: self.clone(), notes: Vec::new() });
        };
        let carried =
            container.as_element().ok_or(RichClipboardError::Invariant)?.children().to_vec();
        let target_ids: BTreeSet<String> = notes::notes(target.document().root())
            .iter()
            .map(|(id, _, _)| (*id).to_owned())
            .collect();
        let ids: Vec<String> = carried
            .iter()
            .map(|note| {
                note.as_element()
                    .and_then(notes::note_of)
                    .map(|(id, _)| id.to_owned())
                    .ok_or(RichClipboardError::Invariant)
            })
            .collect::<Result<_, _>>()?;
        // A fresh id avoids the target's notes and every carried id.
        let mut taken: BTreeSet<String> = target_ids.iter().chain(&ids).cloned().collect();
        let mut renames = BTreeMap::new();
        for id in &ids {
            if target_ids.contains(id) {
                let fresh = free_id(id, &taken).ok_or(RichClipboardError::Allocation)?;
                taken.insert(fresh.clone());
                renames.insert(id.clone(), fresh);
            }
        }
        let payload = root
            .children()
            .iter()
            .filter(|node| !is_container(node))
            .map(|node| renamed(node, &renames))
            .collect::<Result<Vec<_>, _>>()?;
        let mut moved = Vec::with_capacity(carried.len());
        for (note, id) in carried.iter().zip(&ids) {
            let note = renamed(note, &renames)?;
            moved.push(match renames.get(id) {
                Some(fresh) => with_properties(
                    &note,
                    [("note-id", Some(PropertyValue::from_string(fresh.as_str())))],
                )?,
                None => note,
            });
        }
        let mut allocator = DerivedIds::new(self, target, merge_stamp)?;
        let mut notes = Vec::with_capacity(moved.len());
        for note in &moved {
            match rekey::rekey_nodes(self, target, std::slice::from_ref(note), &mut allocator) {
                Ok(mut rekeyed) => notes.append(&mut rekeyed),
                Err(RichClipboardError::Allocation) if allocator.needed_merge_stamp => {
                    allocator.needed_merge_stamp = false;
                }
                Err(error) => return Err(error),
            }
        }
        Ok(RichClipboardNotes { content: Self::from_nodes(context, self.kind, payload)?, notes })
    }
}

/// The first `<id>-<n>` (n ≥ 2, within the 64-byte bound) not in `taken`.
fn free_id(id: &str, taken: &BTreeSet<String>) -> Option<String> {
    (2_u32..10_000).find_map(|n| {
        let suffix = format!("-{n}");
        let keep = id.len().min(notes::RICH_NOTE_ID_MAX_BYTES as usize - suffix.len());
        let candidate = format!("{}{suffix}", &id[..keep]);
        (notes::is_valid_note_id(&candidate) && !taken.contains(&candidate)).then_some(candidate)
    })
}

/// `node` with every reference to a renamed note pointing at its new identity.
fn renamed(
    node: &NodeRef,
    renames: &BTreeMap<String, String>,
) -> Result<NodeRef, RichClipboardError> {
    if renames.is_empty() {
        return Ok(node.clone());
    }
    if let Some(text) = node.as_text() {
        let Some(reference) = RichNoteReference::in_formats(text.formats()) else {
            return Ok(node.clone());
        };
        let Some(fresh) = renames.get(reference.id()) else { return Ok(node.clone()) };
        let replacement = RichNoteReference::try_new(fresh, reference.kind())
            .map_err(|_| RichClipboardError::Invariant)?
            .format();
        let formats = text
            .formats()
            .iter()
            .map(|format| {
                if format.kind() == replacement.kind() {
                    replacement.clone()
                } else {
                    format.clone()
                }
            })
            .collect();
        let formats =
            FormatSet::try_from_formats(formats).map_err(|_| RichClipboardError::Invariant)?;
        return Ok(NodeRef::text(
            TextNode::try_new(text.text().to_owned(), formats)
                .map_err(|_| RichClipboardError::Invariant)?,
        ));
    }
    let Some(element) = node.as_element() else { return Ok(node.clone()) };
    let children = element
        .children()
        .iter()
        .map(|child| renamed(child, renames))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(NodeRef::element(
        element.try_with_children(children).map_err(|_| RichClipboardError::Invariant)?,
    ))
}

/// Deterministic fresh identities for carried note bodies (`breditor-pasted-note-<n>`), skipping
/// every identity the fragment or the target already uses. A table merge inside a note body is
/// authored with the paste's host stamp; without one the allocation fails for that note only.
struct DerivedIds {
    taken: BTreeSet<String>,
    next: u64,
    merge_stamp: Option<CausalStamp>,
    needed_merge_stamp: bool,
}
impl DerivedIds {
    fn new(
        fragment: &RichClipboardFragment,
        target: &RichDocument,
        merge_stamp: Option<CausalStamp>,
    ) -> Result<Self, RichClipboardError> {
        let mut inventory = BTreeMap::new();
        rekey::inventory(fragment.document.document().root(), &mut inventory)?;
        rekey::inventory(target.document().root(), &mut inventory)?;
        Ok(Self {
            taken: inventory.into_values().flatten().collect(),
            next: 0,
            merge_stamp,
            needed_merge_stamp: false,
        })
    }
}
impl RichClipboardIdAllocator for DerivedIds {
    fn next(&mut self, _: RichClipboardIdentityKind) -> Result<String, RichClipboardError> {
        loop {
            self.next = self.next.checked_add(1).ok_or(RichClipboardError::Allocation)?;
            let candidate = format!("breditor-pasted-note-{}", self.next);
            if self.taken.insert(candidate.clone()) {
                return Ok(candidate);
            }
        }
    }
    fn merge_stamp(&mut self) -> Result<CausalStamp, RichClipboardError> {
        self.merge_stamp.ok_or_else(|| {
            self.needed_merge_stamp = true;
            RichClipboardError::Allocation
        })
    }
}
