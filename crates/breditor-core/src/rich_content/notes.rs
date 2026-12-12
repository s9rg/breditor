//! Rich footnotes and endnotes of the rich V6 language (`docs/RICH_LANGUAGE_V6.md` slice 18).
//!
//! A note reference is the native inline format `breditor/note-reference` on one anchor
//! grapheme (controls always anchor one), with a required `breditor/note-id` and
//! `breditor/note-kind` (1 footnote, 2 endnote). Note bodies live in one trailing
//! `breditor/notes` container at the document root, whose block identity is always
//! [`RICH_NOTES_BLOCK_ID`] so that concurrent first notes converge on one container; it is
//! created by the first `insertNote` and kept (possibly empty) afterwards. Its children are
//! `breditor/note` blocks with a required, unique `note-id` and a `note-kind`.
//!
//! Numbering is derived, never stored: footnotes and endnotes each count distinct notes in
//! the order of their first reference. A reference whose note is missing is dangling; a note
//! with no reference is unreferenced. Both are valid. A note's kind is authoritative, and a
//! dangling reference takes no number (it renders as "?").
use crate::{
    document::{
        ElementNode, Format, FormatSet, NodeRef, PropertyInteger, PropertyMap, PropertyValue,
        TextRun,
    },
    identity::QualifiedName,
};
use std::collections::{BTreeMap, BTreeSet};

/// The note reference format kind.
pub const RICH_NOTE_REFERENCE_FORMAT: &str = "breditor/note-reference";
/// Required note identity (on references and notes).
pub const RICH_NOTE_ID_PROPERTY: &str = "breditor/note-id";
/// Required note kind code (on references and notes): 1 footnote, 2 endnote.
pub const RICH_NOTE_KIND_PROPERTY: &str = "breditor/note-kind";
/// The trailing notes container kind.
pub const RICH_NOTES_KIND: &str = "breditor/notes";
/// One note body kind.
pub const RICH_NOTE_KIND: &str = "breditor/note";
/// The fixed block identity of the notes container.
pub const RICH_NOTES_BLOCK_ID: &str = "breditor-notes";
/// Inclusive UTF-8 byte bound of one note identity.
pub const RICH_NOTE_ID_MAX_BYTES: u32 = 64;

/// A footnote or an endnote.
#[derive(Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
pub enum RichNoteKind {
    /// Code 1: numbered with footnotes, printed at the end of the page of its reference.
    Footnote,
    /// Code 2: numbered with endnotes, printed at the document end.
    Endnote,
}

impl RichNoteKind {
    /// Stored code.
    #[must_use]
    pub const fn code(self) -> i64 {
        match self {
            Self::Footnote => 1,
            Self::Endnote => 2,
        }
    }
    /// The kind of a stored code.
    #[must_use]
    pub const fn from_code(code: i64) -> Option<Self> {
        match code {
            1 => Some(Self::Footnote),
            2 => Some(Self::Endnote),
            _ => None,
        }
    }
    fn value(self) -> PropertyValue {
        PropertyValue::from_integer(
            PropertyInteger::try_new(self.code())
                .unwrap_or_else(|_| unreachable!("1 and 2 are safe integers")),
        )
    }
}

/// Typed note failures.
#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
pub enum RichNoteError {
    /// The profile is not rich V6.
    #[error("rich notes need rich language V6")]
    Profile,
    /// A note identity outside `[a-z0-9][a-z0-9-]{0,63}`.
    #[error("note identity must match [a-z0-9][a-z0-9-]{{0,63}}")]
    Id,
    /// The identity is already used by a note.
    #[error("a note with this identity already exists")]
    Duplicate,
    /// No note or reference carries this identity.
    #[error("no note has this identity")]
    Missing,
    /// The anchor is not a nonempty text range, or the body is empty or not a note flow.
    #[error("a note needs a nonempty anchor and a body of note flow blocks")]
    Target,
}

/// Whether `value` is an admitted note identity.
#[must_use]
pub fn is_valid_note_id(value: &str) -> bool {
    let mut bytes = value.bytes();
    bytes.next().is_some_and(|first| first.is_ascii_lowercase() || first.is_ascii_digit())
        && value.len() <= RICH_NOTE_ID_MAX_BYTES as usize
        && bytes.all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
}

fn name(value: &'static str) -> QualifiedName {
    QualifiedName::from_known_static(value)
}

/// One note reference literal.
#[derive(Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
pub struct RichNoteReference {
    id: Box<str>,
    kind: RichNoteKind,
}

impl RichNoteReference {
    /// Admit one reference.
    /// # Errors
    /// [`RichNoteError::Id`] for an identity outside the note identity grammar.
    pub fn try_new(id: &str, kind: RichNoteKind) -> Result<Self, RichNoteError> {
        if !is_valid_note_id(id) {
            return Err(RichNoteError::Id);
        }
        Ok(Self { id: id.into(), kind })
    }
    /// Note identity.
    #[must_use]
    pub fn id(&self) -> &str {
        &self.id
    }
    /// The reference's own kind.
    #[must_use]
    pub const fn kind(&self) -> RichNoteKind {
        self.kind
    }
    /// The complete format literal.
    #[must_use]
    pub fn format(&self) -> Format {
        Format::new(
            name(RICH_NOTE_REFERENCE_FORMAT),
            PropertyMap::try_from_sorted(vec![
                (name(RICH_NOTE_ID_PROPERTY), PropertyValue::from_string(self.id())),
                (name(RICH_NOTE_KIND_PROPERTY), self.kind.value()),
            ])
            .unwrap_or_else(|_| unreachable!("two sorted distinct properties")),
        )
    }
    /// The admitted reference of one format literal, if it is one.
    #[must_use]
    pub fn of(format: &Format) -> Option<Self> {
        if format.kind().as_str() != RICH_NOTE_REFERENCE_FORMAT || format.properties().len() != 2 {
            return None;
        }
        let get = |property| format.properties().get(&name(property));
        let kind = RichNoteKind::from_code(get(RICH_NOTE_KIND_PROPERTY)?.as_integer()?.get())?;
        Self::try_new(get(RICH_NOTE_ID_PROPERTY)?.as_string()?, kind).ok()
    }
    /// The reference carried by one format set, if any.
    #[must_use]
    pub fn in_formats(formats: &FormatSet) -> Option<Self> {
        formats.get(&name(RICH_NOTE_REFERENCE_FORMAT)).and_then(Self::of)
    }
}

/// The value law of one stored reference literal (sealed V6 rule).
pub(crate) fn validate_reference_format(format: &Format) -> Result<(), &'static str> {
    RichNoteReference::of(format)
        .map(|_| ())
        .ok_or("note reference needs an admitted note id and note kind 1 or 2")
}

/// The identity and kind of one `breditor/note` element.
#[must_use]
pub fn note_of(element: &ElementNode) -> Option<(&str, RichNoteKind)> {
    if element.kind().as_str() != RICH_NOTE_KIND {
        return None;
    }
    let id = element.properties().get(&name(RICH_NOTE_ID_PROPERTY))?.as_string()?;
    let kind = RichNoteKind::from_code(
        element.properties().get(&name(RICH_NOTE_KIND_PROPERTY))?.as_integer()?.get(),
    )?;
    is_valid_note_id(id).then_some((id, kind))
}

/// The sealed note laws of a `breditor/note` or `breditor/notes` element.
pub(crate) fn validate(element: &ElementNode) -> Result<(), &'static str> {
    match element.kind().as_str() {
        RICH_NOTE_KIND => {
            let (id, _) =
                note_of(element).ok_or("note needs an admitted note id and kind 1 or 2")?;
            let block = element
                .properties()
                .get(&name("breditor/block-id"))
                .and_then(PropertyValue::as_string);
            if block != Some(format!("note-{id}").as_str()) {
                return Err("a note's block id is note- followed by its note id");
            }
            Ok(())
        }
        RICH_NOTES_KIND => {
            let id = element
                .properties()
                .get(&name("breditor/block-id"))
                .and_then(PropertyValue::as_string);
            if id != Some(RICH_NOTES_BLOCK_ID) {
                return Err("the notes container's block id is breditor-notes");
            }
            let mut seen = BTreeSet::new();
            for child in element.children() {
                let Some((id, _)) = child.as_element().and_then(note_of) else {
                    return Err("notes container holds only notes");
                };
                if !seen.insert(id) {
                    return Err("note ids are unique");
                }
            }
            Ok(())
        }
        _ => Ok(()),
    }
}

/// The notes container among the root's children: its index and element.
#[must_use]
pub fn notes_container(root: &NodeRef) -> Option<(usize, &ElementNode)> {
    let element = root.as_element()?;
    element.children().iter().enumerate().find_map(|(index, child)| {
        child.as_element().filter(|e| e.kind().as_str() == RICH_NOTES_KIND).map(|e| (index, e))
    })
}

/// The stored notes in container order.
#[must_use]
pub fn notes(root: &NodeRef) -> Vec<(&str, RichNoteKind, &ElementNode)> {
    notes_container(root)
        .map(|(_, container)| {
            container
                .children()
                .iter()
                .filter_map(NodeRef::as_element)
                .filter_map(|note| note_of(note).map(|(id, kind)| (id, kind, note)))
                .collect()
        })
        .unwrap_or_default()
}

/// Every reference in document order (main flow first, then note bodies in note order).
#[must_use]
pub fn references(root: &NodeRef) -> Vec<RichNoteReference> {
    fn walk(node: &NodeRef, out: &mut Vec<RichNoteReference>) {
        if let Some(text) = node.as_text() {
            if let Some(reference) = RichNoteReference::in_formats(text.formats())
                && out.last() != Some(&reference)
            {
                out.push(reference);
            }
            return;
        }
        if let Some(element) = node.as_element() {
            // Adjacent runs of one literal are one reference; an element boundary separates.
            let mut previous: Option<RichNoteReference> = None;
            for child in element.children() {
                if let Some(text) = child.as_text() {
                    let reference = RichNoteReference::in_formats(text.formats());
                    if let Some(reference) = &reference
                        && previous.as_ref() != Some(reference)
                    {
                        out.push(reference.clone());
                    }
                    previous = reference;
                } else {
                    previous = None;
                    walk(child, out);
                }
            }
        }
    }
    let mut out = Vec::new();
    walk(root, &mut out);
    out
}

/// Derived note numbers.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct RichNoteNumbering {
    numbers: BTreeMap<String, (RichNoteKind, u32)>,
    footnotes: Vec<String>,
    endnotes: Vec<String>,
}

impl RichNoteNumbering {
    /// Number one document: each kind counts distinct notes in first-reference order.
    #[must_use]
    pub fn of(root: &NodeRef) -> Self {
        let stored: BTreeMap<&str, RichNoteKind> =
            notes(root).into_iter().map(|(id, kind, _)| (id, kind)).collect();
        let mut numbering = Self::default();
        for reference in references(root) {
            let Some(kind) = stored.get(reference.id()).copied() else { continue };
            if numbering.numbers.contains_key(reference.id()) {
                continue;
            }
            let list = match kind {
                RichNoteKind::Footnote => &mut numbering.footnotes,
                RichNoteKind::Endnote => &mut numbering.endnotes,
            };
            list.push(reference.id().to_owned());
            let number = u32::try_from(list.len()).unwrap_or(u32::MAX);
            numbering.numbers.insert(reference.id().to_owned(), (kind, number));
        }
        numbering
    }
    /// The kind and number of a referenced note identity.
    #[must_use]
    pub fn number(&self, id: &str) -> Option<(RichNoteKind, u32)> {
        self.numbers.get(id).copied()
    }
    /// Referenced note identities of one kind in number order.
    #[must_use]
    pub fn ordered(&self, kind: RichNoteKind) -> &[String] {
        match kind {
            RichNoteKind::Footnote => &self.footnotes,
            RichNoteKind::Endnote => &self.endnotes,
        }
    }
}

/// Rewrite every text run carrying a reference to `id`: `None` removes the reference,
/// `Some(kind)` sets that kind. Adjacent runs that become equal merge. Returns `None` when no
/// run changed.
pub(crate) fn rewrite_references(
    node: &NodeRef,
    id: &str,
    kind: Option<RichNoteKind>,
) -> Result<Option<NodeRef>, RichNoteError> {
    let Some(element) = node.as_element() else {
        return Ok(None);
    };
    let mut changed = false;
    let mut children: Vec<NodeRef> = Vec::with_capacity(element.children().len());
    for child in element.children() {
        let replacement = if let Some(text) = child.as_text() {
            match RichNoteReference::in_formats(text.formats()) {
                Some(reference) if reference.id() == id => {
                    let mut formats: Vec<Format> = text
                        .formats()
                        .iter()
                        .filter(|format| format.kind().as_str() != RICH_NOTE_REFERENCE_FORMAT)
                        .cloned()
                        .collect();
                    if let Some(kind) = kind {
                        formats.push(RichNoteReference::try_new(id, kind)?.format());
                    }
                    let formats =
                        FormatSet::try_from_formats(formats).map_err(|_| RichNoteError::Target)?;
                    changed = true;
                    NodeRef::text(
                        TextRun::try_new(text.text(), formats)
                            .map_err(|_| RichNoteError::Target)?
                            .into_text_node(),
                    )
                }
                _ => child.clone(),
            }
        } else if let Some(rewritten) = rewrite_references(child, id, kind)? {
            changed = true;
            rewritten
        } else {
            child.clone()
        };
        // Merge equal neighbouring runs so the fragment stays canonical.
        if let (Some(previous), Some(text)) =
            (children.last().and_then(NodeRef::as_text), replacement.as_text())
            && previous.formats() == text.formats()
        {
            let merged = TextRun::try_new(
                format!("{}{}", previous.text(), text.text()),
                text.formats().clone(),
            )
            .map_err(|_| RichNoteError::Target)?;
            children.pop();
            children.push(NodeRef::text(merged.into_text_node()));
            continue;
        }
        children.push(replacement);
    }
    if !changed {
        return Ok(None);
    }
    Ok(Some(NodeRef::element(
        element.try_with_children(children).map_err(|_| RichNoteError::Target)?,
    )))
}

/// Replace the node at `path` (child indices below `node`) with `replacement`.
pub(crate) fn replace_at(
    node: &NodeRef,
    path: &[u32],
    replacement: NodeRef,
) -> Result<NodeRef, RichNoteError> {
    let Some((first, rest)) = path.split_first() else {
        return Ok(replacement);
    };
    let element = node.as_element().ok_or(RichNoteError::Target)?;
    let mut children = element.children().to_vec();
    let index = usize::try_from(*first).map_err(|_| RichNoteError::Target)?;
    let child = children.get(index).ok_or(RichNoteError::Target)?;
    children[index] = replace_at(child, rest, replacement)?;
    Ok(NodeRef::element(element.try_with_children(children).map_err(|_| RichNoteError::Target)?))
}

/// One `breditor/note` element with `body` as its children.
pub(crate) fn note_element(
    id: &str,
    kind: RichNoteKind,
    body: Vec<NodeRef>,
) -> Result<NodeRef, RichNoteError> {
    let element = super::drafts::element(
        "note",
        vec![
            ("block-id", PropertyValue::from_string(format!("note-{id}"))),
            ("note-id", PropertyValue::from_string(id)),
            ("note-kind", kind.value()),
        ],
        body,
    )
    .map_err(|_| RichNoteError::Target)?;
    Ok(element)
}

/// Set the kind property of one note element.
pub(crate) fn with_note_kind(note: &NodeRef, kind: RichNoteKind) -> Result<NodeRef, RichNoteError> {
    let element = note.as_element().ok_or(RichNoteError::Target)?;
    let mut properties: BTreeMap<QualifiedName, PropertyValue> =
        element.properties().iter().map(|(name, value)| (name.clone(), value.clone())).collect();
    properties.insert(name(RICH_NOTE_KIND_PROPERTY), kind.value());
    Ok(NodeRef::element(
        ElementNode::try_new(
            element.kind().clone(),
            element.entity_id().cloned(),
            PropertyMap::try_from_sorted(properties.into_iter().collect())
                .map_err(|_| RichNoteError::Target)?,
            element.children().to_vec(),
        )
        .map_err(|_| RichNoteError::Target)?,
    ))
}

/// A root with `note` appended to its notes container, creating the container when absent.
pub(crate) fn with_note(root: &NodeRef, note: NodeRef) -> Result<NodeRef, RichNoteError> {
    let element = root.as_element().ok_or(RichNoteError::Target)?;
    let mut children = element.children().to_vec();
    if let Some((index, container)) = notes_container(root) {
        let mut notes = container.children().to_vec();
        notes.push(note);
        children[index] = NodeRef::element(
            container.try_with_children(notes).map_err(|_| RichNoteError::Target)?,
        );
    } else {
        children.push(
            super::drafts::element(
                "notes",
                vec![("block-id", PropertyValue::from_string(RICH_NOTES_BLOCK_ID))],
                vec![note],
            )
            .map_err(|_| RichNoteError::Target)?,
        );
    }
    Ok(NodeRef::element(element.try_with_children(children).map_err(|_| RichNoteError::Target)?))
}

/// A root whose note `id` is replaced by `map(note)` (`None` removes it). The container is
/// kept even when it becomes empty.
pub(crate) fn map_note(
    root: &NodeRef,
    id: &str,
    map: impl FnOnce(&NodeRef) -> Result<Option<NodeRef>, RichNoteError>,
) -> Result<Option<NodeRef>, RichNoteError> {
    let element = root.as_element().ok_or(RichNoteError::Target)?;
    let Some((index, container)) = notes_container(root) else {
        return Ok(None);
    };
    let Some(position) = container
        .children()
        .iter()
        .position(|child| child.as_element().and_then(note_of).is_some_and(|(n, _)| n == id))
    else {
        return Ok(None);
    };
    let mut notes = container.children().to_vec();
    match map(&notes[position])? {
        Some(note) => notes[position] = note,
        None => {
            notes.remove(position);
        }
    }
    let mut children = element.children().to_vec();
    children[index] =
        NodeRef::element(container.try_with_children(notes).map_err(|_| RichNoteError::Target)?);
    Ok(Some(NodeRef::element(
        element.try_with_children(children).map_err(|_| RichNoteError::Target)?,
    )))
}
