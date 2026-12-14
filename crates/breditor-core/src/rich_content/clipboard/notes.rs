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
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::Arc,
};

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

pub(crate) struct PendingCarriedNotes {
    nodes: Vec<NodeRef>,
    heading_births: Option<Arc<rekey::CarriedHeadingBirths>>,
}

impl PendingCarriedNotes {
    pub(crate) fn for_body(self, body: &RichDocument) -> Result<Vec<NodeRef>, RichClipboardError> {
        match self.heading_births {
            Some(headings) => {
                rekey::retarget_heading_references(self.nodes, &headings.landed_in(body)?)
            }
            None => Ok(self.nodes),
        }
    }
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
        self.with_carried_notes(context, carried)
    }

    /// Attach note bodies to a clipboard payload in its one trailing notes container.
    /// # Errors
    /// Rejects an existing container or an inadmissible result.
    pub fn with_carried_notes(
        &self,
        context: &EditorContext,
        carried: Vec<NodeRef>,
    ) -> Result<Self, RichClipboardError> {
        if carried.is_empty() {
            return Ok(self.clone());
        }
        let root =
            self.document.document().root().as_element().ok_or(RichClipboardError::Invariant)?;
        if root.children().iter().any(is_container) {
            return Err(RichClipboardError::Invariant);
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
        self.split_local_notes(context, target, merge_stamp, false).map(|(split, _)| split)
    }

    pub(crate) fn split_notes_for_local_paste(
        &self,
        context: &EditorContext,
        target: &RichDocument,
        merge_stamp: Option<CausalStamp>,
        attach_notes: bool,
    ) -> Result<(Self, Option<PendingCarriedNotes>), RichClipboardError> {
        let track_headings = attach_notes && context.schema().supports_rich_cross_references();
        let (split, heading_births) =
            self.split_local_notes(context, target, merge_stamp, track_headings)?;
        let notes = (attach_notes && !split.notes.is_empty())
            .then_some(PendingCarriedNotes { nodes: split.notes, heading_births });
        Ok((split.content, notes))
    }

    fn split_local_notes(
        &self,
        context: &EditorContext,
        target: &RichDocument,
        merge_stamp: Option<CausalStamp>,
        track_headings: bool,
    ) -> Result<(RichClipboardNotes, Option<Arc<rekey::CarriedHeadingBirths>>), RichClipboardError>
    {
        let split = self.split_note_payload(context, |ids| {
            let target_ids: BTreeSet<String> = notes::notes(target.document().root())
                .iter()
                .map(|(id, _, _)| (*id).to_owned())
                .collect();
            let mut taken: BTreeSet<String> = target_ids.iter().chain(ids).cloned().collect();
            let mut renames = BTreeMap::new();
            for id in ids.iter().filter(|id| target_ids.contains(*id)) {
                let fresh = free_id(id, &taken).ok_or(RichClipboardError::Allocation)?;
                taken.insert(fresh.clone());
                renames.insert(id.clone(), fresh);
            }
            Ok(renames)
        })?;
        if split.notes.is_empty() {
            return Ok((split, None));
        }
        let mut allocator = DerivedIds::new(self, target, merge_stamp)?;
        let mut notes = Vec::with_capacity(split.notes.len());
        let mut note_headings = rekey::HeadingBirths::new();
        for note in &split.notes {
            match rekey::rekey_nodes(
                self,
                target,
                std::slice::from_ref(note),
                &mut allocator,
                track_headings,
            ) {
                Ok((mut rekeyed, headings)) => {
                    notes.append(&mut rekeyed);
                    note_headings.extend(headings);
                }
                Err(RichClipboardError::Allocation) if allocator.needed_merge_stamp => {
                    allocator.needed_merge_stamp = false;
                }
                Err(error) => return Err(error),
            }
        }
        let mut body = split.content;
        if !track_headings || notes.is_empty() {
            return Ok((RichClipboardNotes { content: body, notes }, None));
        }
        if !note_headings.is_empty() {
            let body_nodes = body
                .document
                .document()
                .root()
                .as_element()
                .ok_or(RichClipboardError::Invariant)?
                .children()
                .to_vec();
            let body_nodes = rekey::retarget_heading_references(body_nodes, &note_headings)?;
            body = Self::from_nodes(context, body.kind, body_nodes)?;
            notes = rekey::retarget_heading_references(notes, &note_headings)?;
        }

        let mut reserved = BTreeMap::new();
        for note in &notes {
            rekey::inventory(note, &mut reserved)?;
        }
        let mut reserved_blocks =
            reserved.remove(&RichClipboardIdentityKind::Block).unwrap_or_default();
        reserved_blocks.extend(
            self.document
                .block_entries()
                .chain(target.block_entries())
                .map(|(id, _)| id.as_str().to_owned()),
        );
        let heading_births = Arc::new(rekey::CarriedHeadingBirths::new(reserved_blocks));
        body.carried_heading_births = Some(Arc::downgrade(&heading_births));
        Ok((RichClipboardNotes { content: body, notes }, Some(heading_births)))
    }

    /// Split and allocate every carried note and its body for an independently authored paste.
    /// The caller provides a namespace that cannot be reused by another writer or paste.
    /// # Errors
    /// Rejects invalid or reused allocations, malformed notes and inadmissible payloads.
    pub fn split_notes_with_fresh_ids(
        &self,
        context: &EditorContext,
        target: &RichDocument,
        allocator: &mut dyn RichClipboardIdAllocator,
        mut next_note_id: impl FnMut() -> Result<String, RichClipboardError>,
    ) -> Result<RichClipboardNotes, RichClipboardError> {
        let split = self.split_note_payload(context, |ids| {
            let mut taken = referenced(&[
                target.document().root().clone(),
                self.document.document().root().clone(),
            ]);
            taken.extend(
                notes::notes(target.document().root()).into_iter().map(|(id, _, _)| id.to_owned()),
            );
            taken.extend(ids.iter().cloned());
            ids.iter()
                .map(|id| {
                    for _ in 0..=taken.len() {
                        let fresh = next_note_id()?;
                        if !notes::is_valid_note_id(&fresh) {
                            return Err(RichClipboardError::Allocation);
                        }
                        if taken.insert(fresh.clone()) {
                            return Ok((id.clone(), fresh));
                        }
                    }
                    Err(RichClipboardError::Allocation)
                })
                .collect()
        })?;
        if split.notes.is_empty() {
            return Ok(split);
        }
        let (notes, _) = rekey::rekey_nodes(self, target, &split.notes, allocator, false)?;
        Ok(RichClipboardNotes { content: split.content, notes })
    }

    fn split_note_payload(
        &self,
        context: &EditorContext,
        rename: impl FnOnce(&[String]) -> Result<BTreeMap<String, String>, RichClipboardError>,
    ) -> Result<RichClipboardNotes, RichClipboardError> {
        let root =
            self.document.document().root().as_element().ok_or(RichClipboardError::Invariant)?;
        let Some(container) = root.children().iter().find(|node| is_container(node)) else {
            return Ok(RichClipboardNotes { content: self.clone(), notes: Vec::new() });
        };
        let carried = container.as_element().ok_or(RichClipboardError::Invariant)?.children();
        let ids = carried
            .iter()
            .map(|note| {
                note.as_element()
                    .and_then(notes::note_of)
                    .map(|(id, _)| id.to_owned())
                    .ok_or(RichClipboardError::Invariant)
            })
            .collect::<Result<Vec<_>, _>>()?;
        let renames = rename(&ids)?;
        let payload = root
            .children()
            .iter()
            .filter(|node| !is_container(node))
            .map(|node| renamed(node, &renames))
            .collect::<Result<Vec<_>, _>>()?;
        let notes = carried
            .iter()
            .zip(ids)
            .map(|(note, id)| {
                let note = renamed(note, &renames)?;
                if let Some(fresh) = renames.get(&id) {
                    Ok(with_properties(
                        &note,
                        [("note-id", Some(PropertyValue::from_string(fresh.as_str())))],
                    )?)
                } else {
                    Ok(note)
                }
            })
            .collect::<Result<Vec<_>, RichClipboardError>>()?;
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
