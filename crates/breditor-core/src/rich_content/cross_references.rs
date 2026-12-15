//! Stored cross-references for the opt-in local and shared V6 profiles.
//!
//! The `headings-v1` profile admits heading targets with text and number displays. The
//! `targets-v1` profile adds bookmark, note and caption targets and the page and relative
//! displays. Both share one stored format; the grammar bounds the display code and the
//! validator bounds the target kinds.

use super::{BlockId, RichDocument, ast_properties::property};
use crate::{
    document::{
        ElementNode, Format, FormatSet, NodeRef, PropertyInteger, PropertyMap, PropertyValue,
    },
    identity::QualifiedName,
};
use std::collections::BTreeMap;

pub(crate) const FORMAT: &str = "breditor/cross-reference";
pub(crate) const TARGET: &str = "breditor/xref-target";
pub(crate) const DISPLAY: &str = "breditor/xref-display";
pub(crate) const CACHED: &str = "breditor/xref-cached";
pub(crate) const MAX_LABEL_BYTES: u32 = 1024;
pub(crate) const MAX_TARGET_BYTES: u32 = 136;
/// The cached value a new page reference stores until an exporter or import supplies one.
pub(crate) const UNMEASURED_PAGE: &str = "?";

/// The display options of a cross-reference.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RichCrossReferenceDisplay {
    /// The target's plain text.
    Text = 1,
    /// The target's number: heading, note or caption ordinal.
    Ordinal = 2,
    /// The target's page. Breditor does not measure pages, so the cached value is kept.
    Page = 3,
    /// "above" or "below", from the target's place in reading order.
    Relative = 4,
}

impl RichCrossReferenceDisplay {
    /// The stored display code.
    #[must_use]
    pub const fn code(self) -> i64 {
        self as i64
    }
    /// The display for one stored code.
    #[must_use]
    pub const fn from_code(code: i64) -> Option<Self> {
        Some(match code {
            1 => Self::Text,
            2 => Self::Ordinal,
            3 => Self::Page,
            4 => Self::Relative,
            _ => return None,
        })
    }
}

/// The stable identity a cross-reference points at.
#[derive(Clone, Debug, Eq, PartialEq, Ord, PartialOrd)]
pub enum RichCrossReferenceTarget {
    /// A block or inline bookmark, by name.
    Bookmark(String),
    /// A heading, by block identity.
    Heading(BlockId),
    /// A V6 footnote or endnote, by note identity.
    Note(String),
    /// A captioned table or image, by the table's or image's block identity.
    Caption(BlockId),
}

impl RichCrossReferenceTarget {
    /// Parse one stored `kind:identity` target.
    #[must_use]
    pub fn parse(value: &str) -> Option<Self> {
        let (kind, identity) = value.split_once(':')?;
        match kind {
            "bookmark" => super::bookmark::is_valid_name(identity)
                .then(|| Self::Bookmark(identity.to_owned())),
            "heading" => BlockId::try_new(identity).ok().map(Self::Heading),
            "note" => {
                super::notes::is_valid_note_id(identity).then(|| Self::Note(identity.to_owned()))
            }
            "caption" => BlockId::try_new(identity).ok().map(Self::Caption),
            _ => None,
        }
        .filter(|_| value.len() <= MAX_TARGET_BYTES as usize)
    }
    /// The stored `kind:identity` form.
    #[must_use]
    pub fn stored(&self) -> String {
        match self {
            Self::Bookmark(name) => format!("bookmark:{name}"),
            Self::Heading(block) => format!("heading:{}", block.as_str()),
            Self::Note(id) => format!("note:{id}"),
            Self::Caption(block) => format!("caption:{}", block.as_str()),
        }
    }
    /// Whether the heading-only profile admits this target.
    #[must_use]
    pub const fn is_heading(&self) -> bool {
        matches!(self, Self::Heading(_))
    }
}

/// Which targets and displays a profile admits.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RichCrossReferenceGrammar {
    /// `headings-v1`: heading targets with text and number displays.
    Headings,
    /// `targets-v1`: every target kind and display.
    Targets,
}

/// An invalid local cross-reference operation.
#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
pub enum RichCrossReferenceError {
    /// The owner needs an explicit cross-reference profile.
    #[error("cross-references require an opt-in V6 cross-reference profile")]
    Profile,
    /// The target or edited range is invalid for this operation.
    #[error("a cross-reference needs a live target, an admitted display and one prose range")]
    Target,
}

pub(crate) fn is_reference(format: &Format) -> bool {
    format.kind().as_str() == FORMAT
}

pub(crate) fn read(
    format: &Format,
) -> Option<(RichCrossReferenceTarget, RichCrossReferenceDisplay, &str)> {
    if !is_reference(format) {
        return None;
    }
    let properties = format.properties();
    let get = |name| properties.get(&QualifiedName::from_known_static(name));
    let target = RichCrossReferenceTarget::parse(get(TARGET)?.as_string()?)?;
    let display = RichCrossReferenceDisplay::from_code(get(DISPLAY)?.as_integer()?.get())?;
    let cached = get(CACHED)?.as_string()?;
    if !valid_cached_label(cached) {
        return None;
    }
    Some((target, display, cached))
}

pub(crate) fn with_reference(
    base: &FormatSet,
    target: &RichCrossReferenceTarget,
    display: RichCrossReferenceDisplay,
    cached: &str,
) -> FormatSet {
    let name = QualifiedName::from_known_static;
    let properties = PropertyMap::try_from_sorted(vec![
        (name(CACHED), PropertyValue::from_string(cached)),
        (
            name(DISPLAY),
            PropertyValue::from_integer(
                PropertyInteger::try_new(display.code())
                    .unwrap_or_else(|_| unreachable!("a display code is a safe integer")),
            ),
        ),
        (name(TARGET), PropertyValue::from_string(target.stored())),
    ])
    .unwrap_or_else(|_| unreachable!("distinct sorted cross-reference properties"));
    let mut formats: Vec<_> =
        base.iter().filter(|format| !super::mention::is_atomic_unit(format)).cloned().collect();
    formats.push(Format::new(name(FORMAT), properties));
    formats.sort_by(|left, right| left.kind().cmp(right.kind()));
    FormatSet::try_from_formats(formats)
        .unwrap_or_else(|_| unreachable!("distinct sorted cross-reference formats"))
}

/// Whether every cross-reference in one text block targets a heading.
pub(crate) fn heading_targets_only(element: &ElementNode) -> bool {
    element
        .children()
        .iter()
        .filter_map(NodeRef::as_text)
        .all(|run| run.formats().iter().filter_map(read).all(|(target, _, _)| target.is_heading()))
}

pub(crate) fn valid_cached_label(label: &str) -> bool {
    !label.trim_ascii().is_empty()
        && label.len() <= MAX_LABEL_BYTES as usize
        && !label.chars().any(invalid_character)
}

pub(crate) fn heading_label(characters: impl Iterator<Item = char>) -> String {
    bounded_label(characters, "Untitled heading")
}

/// A plain label of at most 1024 UTF-8 bytes: unsafe characters become spaces, the result is
/// trimmed, and an empty label becomes `fallback`.
pub(crate) fn bounded_label(characters: impl Iterator<Item = char>, fallback: &str) -> String {
    let mut label = String::new();
    for character in characters.map(|c| if invalid_character(c) { ' ' } else { c }) {
        if label.len() + character.len_utf8() > MAX_LABEL_BYTES as usize {
            break;
        }
        label.push(character);
    }
    let label = label.trim_ascii();
    if label.is_empty() { fallback.into() } else { label.into() }
}

fn invalid_character(character: char) -> bool {
    character.is_control()
        || matches!(character, '\u{2028}' | '\u{2029}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
}

/// Text of one element's direct text children, skipping cross-reference units.
fn own_text(element: &ElementNode) -> impl Iterator<Item = char> + '_ {
    element
        .children()
        .iter()
        .filter_map(NodeRef::as_text)
        .filter(|run| !run.formats().iter().any(is_reference))
        .flat_map(|run| run.text().chars())
}

/// Text of every text block under `element` (itself included), one space between blocks.
fn subtree_text(element: &ElementNode) -> String {
    let mut pieces = Vec::new();
    let mut stack = vec![element];
    while let Some(node) = stack.pop() {
        let text: String = own_text(node).collect();
        if !text.is_empty() {
            pieces.push(text);
        }
        stack.extend(node.children().iter().rev().filter_map(NodeRef::as_element));
    }
    pieces.join(" ")
}

fn block_id(element: &ElementNode) -> Option<BlockId> {
    property(element, "block-id")
        .and_then(PropertyValue::as_string)
        .and_then(|id| BlockId::try_new(id).ok())
}

/// One resolvable target: its label, its number when it has one, and its reading position.
#[derive(Clone, Debug)]
struct Entry {
    label: String,
    number: Option<usize>,
    position: usize,
}

/// Every target of one document, in reading order (a pre-order walk of all elements, the
/// notes container included).
#[derive(Default)]
pub(crate) struct Targets {
    entries: BTreeMap<RichCrossReferenceTarget, Entry>,
    positions: BTreeMap<BlockId, usize>,
}

/// Inline anchors and note references of one element. The first stretch of each anchor name in
/// reading order is its target; the first reference of a note places it.
fn inline_targets(
    element: &ElementNode,
    here: usize,
    bookmarks: &mut Vec<(String, String, usize)>,
    note_positions: &mut BTreeMap<String, usize>,
) {
    let mut previous: Option<&str> = None;
    for child in element.children() {
        let Some(run) = child.as_text() else {
            previous = None;
            continue;
        };
        let anchor = super::bookmark::anchor_of(run.formats());
        if let Some(name) = anchor {
            let text = run.text();
            let skip = run.formats().iter().any(is_reference);
            if previous == Some(name) {
                if let Some(last) = bookmarks.last_mut().filter(|(n, _, p)| n == name && *p == here)
                    && !skip
                {
                    last.1.push_str(text);
                }
            } else if !bookmarks.iter().any(|(n, _, _)| n == name) {
                bookmarks.push((
                    name.to_owned(),
                    if skip { String::new() } else { text.to_owned() },
                    here,
                ));
            }
        }
        previous = anchor;
        if let Some(reference) = super::notes::RichNoteReference::in_formats(run.formats()) {
            note_positions.entry(reference.id().to_owned()).or_insert(here);
        }
    }
}

impl Targets {
    pub(crate) fn new(document: &RichDocument) -> Self {
        let root = document.document().root();
        let numbering = super::notes::RichNoteNumbering::of(root);
        let mut targets = Self::default();
        let mut headings: Vec<(usize, usize)> = Vec::new();
        let mut bookmarks: Vec<(String, String, usize)> = Vec::new();
        let mut note_positions: BTreeMap<String, usize> = BTreeMap::new();
        let mut notes: Vec<(String, String, usize)> = Vec::new();
        let (mut tables, mut images) = (0, 0);
        let mut position = 0;
        let mut stack = vec![root];
        while let Some(node) = stack.pop() {
            let Some(element) = node.as_element() else { continue };
            let here = position;
            position += 1;
            let block = block_id(element);
            if let Some(block) = &block {
                targets.positions.entry(block.clone()).or_insert(here);
            }
            let kind = element.kind().as_str();
            if kind == "breditor/heading"
                && let Some(block) = &block
            {
                let ordinal = headings.len() + 1;
                headings.push((here, ordinal));
                targets.entries.entry(RichCrossReferenceTarget::Heading(block.clone())).or_insert(
                    Entry {
                        label: heading_label(own_text(element)),
                        number: Some(ordinal),
                        position: here,
                    },
                );
            }
            if let Some(name) = super::bookmark::name_of(element) {
                bookmarks.push((name.to_owned(), subtree_text(element), here));
            }
            inline_targets(element, here, &mut bookmarks, &mut note_positions);
            if let Some((id, _)) = super::notes::note_of(element) {
                notes.push((id.to_owned(), subtree_text(element), here));
            }
            let caption = match kind {
                "breditor/table" => super::table_caption::caption(element).map(|caption| {
                    tables += 1;
                    (caption, tables)
                }),
                "breditor/image" => element
                    .children()
                    .iter()
                    .filter_map(NodeRef::as_element)
                    .find(|child| child.kind().as_str() == "breditor/paragraph")
                    .map(|caption| {
                        images += 1;
                        (caption, images)
                    }),
                _ => None,
            };
            if let (Some((caption, ordinal)), Some(block)) = (caption, &block) {
                targets.entries.entry(RichCrossReferenceTarget::Caption(block.clone())).or_insert(
                    Entry {
                        label: bounded_label(own_text(caption), "Untitled caption"),
                        number: Some(ordinal),
                        position: here,
                    },
                );
            }
            stack.extend(element.children().iter().rev());
        }
        for (name, text, here) in bookmarks {
            // A bookmark's number is its own heading's, or the nearest heading before it.
            let number = headings.iter().rev().find(|(at, _)| *at <= here).map(|(_, n)| *n);
            targets.entries.entry(RichCrossReferenceTarget::Bookmark(name)).or_insert(Entry {
                label: bounded_label(text.chars(), "Untitled bookmark"),
                number,
                position: here,
            });
        }
        for (id, text, here) in notes {
            let number = numbering.number(&id).and_then(|(_, number)| usize::try_from(number).ok());
            let position = note_positions.get(&id).copied().unwrap_or(here);
            targets.entries.entry(RichCrossReferenceTarget::Note(id)).or_insert(Entry {
                label: bounded_label(text.chars(), "Untitled note"),
                number,
                position,
            });
        }
        targets
    }

    /// The reading position of one block, for relative displays.
    pub(crate) fn position(&self, block: &BlockId) -> Option<usize> {
        self.positions.get(block).copied()
    }

    /// The live value of one reference held in the block at `from`. A page keeps `cached`;
    /// `None` when the target is absent or has no value for `display`.
    pub(crate) fn resolve(
        &self,
        target: &RichCrossReferenceTarget,
        display: RichCrossReferenceDisplay,
        from: Option<usize>,
        cached: &str,
    ) -> Option<String> {
        let entry = self.entries.get(target)?;
        Some(match display {
            RichCrossReferenceDisplay::Text => entry.label.clone(),
            RichCrossReferenceDisplay::Ordinal => entry.number?.to_string(),
            RichCrossReferenceDisplay::Page => cached.to_owned(),
            RichCrossReferenceDisplay::Relative => {
                if entry.position <= from? { "above" } else { "below" }.to_owned()
            }
        })
    }
}
