//! Rich V6 footnotes and endnotes (slice 18): each command rewrites the reference runs and
//! the trailing notes container in one exact root patch, so it is one Undo step with an
//! exact inverse.
use super::{
    RichAction, RichActionError, RichEdit, RichFormatChange, flow_patch::FlowPatch,
    text_patch::block_node,
};
use crate::{
    position::TextOffset,
    rich_content::{
        BlockId, RichBlockDraft, RichDocument, RichNoteError, RichNoteKind, RichNoteReference,
        notes,
    },
    state::EditorContext,
};

fn has_note(document: &RichDocument, id: &str) -> bool {
    notes::notes(document.document().root()).iter().any(|(note, _, _)| *note == id)
}

/// Create a reference on `anchor` and its note with `body`, creating the notes container on
/// the first note.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InsertNote {
    patch: FlowPatch,
}
impl InsertNote {
    /// Capture one new note `id` of `kind` referenced from `start..end` of text block `block`.
    /// A new notes container is named [`crate::rich_content::RICH_NOTES_BLOCK_ID`].
    /// # Errors
    /// An identity outside the note grammar or already used, an empty or invalid anchor and an
    /// empty body; final grammar, identity and limit checks run on apply.
    pub fn capture(
        document: &RichDocument,
        block: &BlockId,
        start: TextOffset,
        end: TextOffset,
        kind: RichNoteKind,
        id: &str,
        body: Vec<RichBlockDraft>,
    ) -> Result<Self, RichActionError> {
        Self::capture_in(document, block, start, end, kind, id, body, None)
    }
    /// [`Self::capture`] with the note block identity `note` and the identity of a new
    /// container (shared owners derive both).
    /// # Errors
    /// As [`Self::capture`].
    #[allow(clippy::too_many_arguments)]
    pub fn capture_in(
        document: &RichDocument,
        block: &BlockId,
        start: TextOffset,
        end: TextOffset,
        kind: RichNoteKind,
        id: &str,
        body: Vec<RichBlockDraft>,
        identities: Option<(&BlockId, &BlockId)>,
    ) -> Result<Self, RichActionError> {
        let reference = RichNoteReference::try_new(id, kind)?;
        if has_note(document, id) {
            return Err(RichNoteError::Duplicate.into());
        }
        if body.is_empty() {
            return Err(RichNoteError::Target.into());
        }
        block_node(document, block)?;
        let anchored = super::change_inline_formats::capture(
            document,
            block,
            start,
            end,
            &[RichFormatChange::Set(reference.format())],
        )?;
        let path = document.block_path(block).ok_or(RichActionError::MissingTarget)?.to_vec();
        let root =
            notes::replace_at(document.document().root(), &path, anchored.replacement().clone())?;
        let note = notes::note_element(
            id,
            kind,
            body.into_iter().map(RichBlockDraft::into_node).collect(),
            identities.map(|(note, _)| note.as_str()),
        )?;
        let container =
            identities.map_or(crate::rich_content::RICH_NOTES_BLOCK_ID, |(_, c)| c.as_str());
        Ok(Self {
            patch: FlowPatch::replace_root(document, notes::with_note(&root, note, container)?),
        })
    }
    /// Add notes a paste carried (V6 clipboard): their references arrive with the pasted
    /// content, so only the bodies join the container, creating it on the first note.
    /// `None` when nothing is carried.
    /// # Errors
    /// A carried identity the document already uses, or a malformed note.
    pub fn carried(
        document: &RichDocument,
        carried: &[crate::document::NodeRef],
    ) -> Result<Option<Self>, RichActionError> {
        if carried.is_empty() {
            return Ok(None);
        }
        let mut root = document.document().root().clone();
        for note in carried {
            let (id, _) =
                note.as_element().and_then(notes::note_of).ok_or(RichNoteError::Target)?;
            if notes::notes(&root).iter().any(|(stored, _, _)| *stored == id) {
                return Err(RichNoteError::Duplicate.into());
            }
            root = notes::with_note(&root, note.clone(), crate::rich_content::RICH_NOTES_BLOCK_ID)?;
        }
        Ok(Some(Self { patch: FlowPatch::replace_root(document, root) }))
    }
    /// Publish the reference and the note.
    /// # Errors
    /// Stale sources, duplicate identities, grammar or host-limit failures.
    pub fn apply(
        &self,
        context: &EditorContext,
        document: &RichDocument,
    ) -> Result<Option<RichEdit>, RichActionError> {
        self.patch.edit(
            context,
            document,
            RichAction::RemoveNote(RemoveNote { patch: self.patch.inverse() }),
        )
    }
}

/// Remove note `id` and every reference to it.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RemoveNote {
    patch: FlowPatch,
}
impl RemoveNote {
    /// Capture the removal of the note and all its references (dangling references too).
    /// # Errors
    /// [`RichNoteError::Missing`] when neither a note nor a reference carries `id`.
    pub fn capture(document: &RichDocument, id: &str) -> Result<Self, RichActionError> {
        let root = document.document().root();
        let unreferenced = notes::rewrite_references(root, id, None)?;
        let base = unreferenced.as_ref().unwrap_or(root);
        let removed = notes::map_note(base, id, |_| Ok(None))?;
        let Some(replacement) = removed.or(unreferenced) else {
            return Err(RichNoteError::Missing.into());
        };
        Ok(Self { patch: FlowPatch::replace_root(document, replacement) })
    }
    /// Publish the removal.
    /// # Errors
    /// Stale sources or grammar failures.
    pub fn apply(
        &self,
        context: &EditorContext,
        document: &RichDocument,
    ) -> Result<Option<RichEdit>, RichActionError> {
        self.patch.edit(
            context,
            document,
            RichAction::InsertNote(InsertNote { patch: self.patch.inverse() }),
        )
    }
}

/// Switch note `id` and all its references between footnote and endnote.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ConvertNote {
    patch: FlowPatch,
}
impl ConvertNote {
    /// Capture the conversion of the note and every reference to it.
    /// # Errors
    /// [`RichNoteError::Missing`] when neither a note nor a reference carries `id`.
    pub fn capture(
        document: &RichDocument,
        id: &str,
        kind: RichNoteKind,
    ) -> Result<Self, RichActionError> {
        let root = document.document().root();
        let referenced = notes::rewrite_references(root, id, Some(kind))?;
        let base = referenced.as_ref().unwrap_or(root);
        let converted =
            notes::map_note(base, id, |note| notes::with_note_kind(note, kind).map(Some))?;
        if converted.is_none() && referenced.is_none() {
            return Err(RichNoteError::Missing.into());
        }
        Ok(Self {
            patch: FlowPatch::replace_root(
                document,
                converted.or(referenced).unwrap_or_else(|| root.clone()),
            ),
        })
    }
    /// Publish the conversion (a no-op when already of that kind).
    /// # Errors
    /// Stale sources or grammar failures.
    pub fn apply(
        &self,
        context: &EditorContext,
        document: &RichDocument,
    ) -> Result<Option<RichEdit>, RichActionError> {
        self.patch.edit(
            context,
            document,
            RichAction::ConvertNote(Self { patch: self.patch.inverse() }),
        )
    }
}
