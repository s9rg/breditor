//! Stored heading cross-references for the opt-in local V6 profile.

use super::{BlockId, RichDocument, ast_properties::property};
use crate::{
    document::{Format, FormatSet, PropertyInteger, PropertyMap, PropertyValue},
    identity::QualifiedName,
};
use std::collections::BTreeMap;

pub(crate) const FORMAT: &str = "breditor/cross-reference";
pub(crate) const TARGET: &str = "breditor/xref-target";
pub(crate) const DISPLAY: &str = "breditor/xref-display";
pub(crate) const CACHED: &str = "breditor/xref-cached";
pub(crate) const MAX_LABEL_BYTES: u32 = 1024;
pub(crate) const MAX_TARGET_BYTES: u32 = 136;

/// The display options supported by a local heading cross-reference.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RichCrossReferenceDisplay {
    /// The target heading's plain text.
    Text = 1,
    /// The target heading's one-based reading-order ordinal.
    Ordinal = 2,
}

/// An invalid local cross-reference operation.
#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
pub enum RichCrossReferenceError {
    /// The owner needs the explicit local V6 heading cross-reference profile.
    #[error("heading cross-references require the opt-in local V6 profile")]
    Profile,
    /// The target or edited range is invalid for this operation.
    #[error("a heading cross-reference needs a live heading and one prose range")]
    Target,
}

pub(crate) fn is_reference(format: &Format) -> bool {
    format.kind().as_str() == FORMAT
}

pub(crate) fn read(format: &Format) -> Option<(BlockId, RichCrossReferenceDisplay, &str)> {
    if !is_reference(format) {
        return None;
    }
    let properties = format.properties();
    let get = |name| properties.get(&QualifiedName::from_known_static(name));
    let target = get(TARGET)?.as_string()?.strip_prefix("heading:")?;
    let target = BlockId::try_new(target).ok()?;
    let display = match get(DISPLAY)?.as_integer()?.get() {
        1 => RichCrossReferenceDisplay::Text,
        2 => RichCrossReferenceDisplay::Ordinal,
        _ => return None,
    };
    let cached = get(CACHED)?.as_string()?;
    if !valid_cached_label(cached) {
        return None;
    }
    Some((target, display, cached))
}

pub(crate) fn with_reference(
    base: &FormatSet,
    target: &BlockId,
    display: RichCrossReferenceDisplay,
    cached: &str,
) -> FormatSet {
    let name = QualifiedName::from_known_static;
    let properties = PropertyMap::try_from_sorted(vec![
        (name(CACHED), PropertyValue::from_string(cached)),
        (
            name(DISPLAY),
            PropertyValue::from_integer(
                PropertyInteger::try_new(display as i64)
                    .unwrap_or_else(|_| unreachable!("a display code is a safe integer")),
            ),
        ),
        (name(TARGET), PropertyValue::from_string(format!("heading:{}", target.as_str()))),
    ])
    .unwrap_or_else(|_| unreachable!("distinct sorted cross-reference properties"));
    let mut formats: Vec<_> =
        base.iter().filter(|format| !super::mention::is_atomic_unit(format)).cloned().collect();
    formats.push(Format::new(name(FORMAT), properties));
    formats.sort_by(|left, right| left.kind().cmp(right.kind()));
    FormatSet::try_from_formats(formats)
        .unwrap_or_else(|_| unreachable!("distinct sorted cross-reference formats"))
}

pub(crate) fn valid_cached_label(label: &str) -> bool {
    !label.trim_ascii().is_empty()
        && label.len() <= MAX_LABEL_BYTES as usize
        && !label.chars().any(invalid_character)
}

pub(crate) fn heading_label(characters: impl Iterator<Item = char>) -> String {
    let mut label = String::new();
    for character in characters.map(|c| if invalid_character(c) { ' ' } else { c }) {
        if label.len() + character.len_utf8() > MAX_LABEL_BYTES as usize {
            break;
        }
        label.push(character);
    }
    let label = label.trim_ascii();
    if label.is_empty() { "Untitled heading".into() } else { label.into() }
}

fn invalid_character(character: char) -> bool {
    character.is_control()
        || matches!(character, '\u{2028}' | '\u{2029}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
}

#[derive(Default)]
pub(crate) struct Headings(BTreeMap<BlockId, (usize, String)>);

impl Headings {
    pub(crate) fn new(document: &RichDocument) -> Self {
        let mut headings = Self::default();
        let mut stack = vec![document.document().root()];
        while let Some(node) = stack.pop() {
            let Some(element) = node.as_element() else { continue };
            if element.kind().as_str() != "breditor/heading" {
                stack.extend(element.children().iter().rev());
                continue;
            }
            let Some(block) = property(element, "block-id")
                .and_then(PropertyValue::as_string)
                .and_then(|id| BlockId::try_new(id).ok())
            else {
                continue;
            };
            let characters = element
                .children()
                .iter()
                .filter_map(|child| child.as_text())
                .filter(|run| !run.formats().iter().any(is_reference))
                .flat_map(|run| run.text().chars());
            headings.0.insert(block, (headings.0.len() + 1, heading_label(characters)));
        }
        headings
    }

    pub(crate) fn resolve(
        &self,
        target: &BlockId,
        display: RichCrossReferenceDisplay,
    ) -> Option<String> {
        let (ordinal, label) = self.0.get(target)?;
        Some(match display {
            RichCrossReferenceDisplay::Text => label.clone(),
            RichCrossReferenceDisplay::Ordinal => ordinal.to_string(),
        })
    }
}
