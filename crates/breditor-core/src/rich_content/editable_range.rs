//! Rich V6 inline editable exceptions (`docs/RICH_LANGUAGE_V6.md` slice 9).
//!
//! `breditor/editable-range` is an inline format with one required `breditor/range-id`. It
//! marks one contiguous span inside a single text block that a host restricted-editing
//! policy may name next to block regions (see [`super::RichRestrictedPolicy`]). The
//! sealed V6 rule: every range id marks one contiguous run of characters in one block
//! and is unique in the document. The mark is a permission anchor, not content: copied
//! fragments and interchange exports omit it.
use super::RangeId;
use crate::document::{ElementNode, Format, FormatSet, NodeRef, PropertyValue, TextNode};
use crate::identity::QualifiedName;

/// Inline editable-exception format kind.
pub const RICH_EDITABLE_RANGE_FORMAT: &str = "breditor/editable-range";
/// Required range identity property.
pub const RICH_EDITABLE_RANGE_ID_PROPERTY: &str = "breditor/range-id";
/// Maximum UTF-8 bytes of a range identity (the shared content-identity grammar).
pub const RICH_EDITABLE_RANGE_ID_MAX_BYTES: u32 = 128;

/// The range identity a text run carries, if any (and if it is well formed).
#[must_use]
pub(crate) fn range_of(formats: &FormatSet) -> Option<RangeId> {
    let kind = QualifiedName::from_known_static(RICH_EDITABLE_RANGE_FORMAT);
    let format = formats.get(&kind)?;
    range_id(format)
}

pub(crate) fn range_id(format: &Format) -> Option<RangeId> {
    let name = QualifiedName::from_known_static(RICH_EDITABLE_RANGE_ID_PROPERTY);
    format
        .properties()
        .get(&name)
        .and_then(PropertyValue::as_string)
        .and_then(|id| RangeId::try_new(id).ok())
}

/// The canonical editable-range format literal for `id`.
pub(crate) fn format(id: &RangeId) -> Result<Format, crate::document::PropertyMapError> {
    let properties = crate::document::PropertyMap::try_from_sorted(vec![(
        QualifiedName::from_known_static(RICH_EDITABLE_RANGE_ID_PROPERTY),
        PropertyValue::from_string(id.as_str()),
    )])?;
    Ok(Format::new(QualifiedName::from_known_static(RICH_EDITABLE_RANGE_FORMAT), properties))
}

/// Whether a format literal is an editable range.
#[must_use]
pub(crate) fn is_editable_range(format: &Format) -> bool {
    format.kind().as_str() == RICH_EDITABLE_RANGE_FORMAT
}

/// The distinct range identities of one text block, in order, when each is one contiguous
/// span. `Err` names the law broken (a split span).
pub(crate) fn block_ranges(element: &ElementNode) -> Result<Vec<RangeId>, &'static str> {
    let mut order: Vec<RangeId> = Vec::new();
    let mut previous: Option<RangeId> = None;
    for child in element.children() {
        let current = child.as_text().and_then(|text| range_of(text.formats()));
        if let Some(id) = &current
            && previous.as_ref() != Some(id)
        {
            if order.contains(id) {
                return Err("an editable range must be one contiguous span");
            }
            order.push(id.clone());
        }
        previous = current;
    }
    Ok(order)
}

/// `nodes` with every editable-range format removed (copied fragments carry no permission).
pub(crate) fn strip(nodes: &[NodeRef]) -> Vec<NodeRef> {
    nodes.iter().map(strip_node).collect()
}

fn strip_node(node: &NodeRef) -> NodeRef {
    if let Some(text) = node.as_text() {
        if range_of(text.formats()).is_none() {
            return node.clone();
        }
        let formats = text
            .formats()
            .iter()
            .filter(|format| !is_editable_range(format))
            .cloned()
            .collect::<Vec<_>>();
        return FormatSet::try_from_formats(formats)
            .ok()
            .and_then(|formats| TextNode::try_new(text.text().to_owned(), formats).ok())
            .map_or_else(|| node.clone(), NodeRef::text);
    }
    let Some(element) = node.as_element() else { return node.clone() };
    let stripped = strip(element.children().as_slice());
    if stripped.iter().zip(element.children().iter()).all(|(a, b)| a == b) {
        return node.clone();
    }
    // Neighbours that now carry equal formats merge into one canonical run.
    let mut children: Vec<NodeRef> = Vec::with_capacity(stripped.len());
    for child in stripped {
        if let (Some(previous), Some(text)) =
            (children.last().and_then(NodeRef::as_text), child.as_text())
            && previous.formats() == text.formats()
            && let Ok(merged) = TextNode::try_new(
                format!("{}{}", previous.text(), text.text()),
                text.formats().clone(),
            )
        {
            *children.last_mut().unwrap_or_else(|| unreachable!("checked last")) =
                NodeRef::text(merged);
            continue;
        }
        children.push(child);
    }
    element.try_with_children(children).map_or_else(|_| node.clone(), NodeRef::element)
}
