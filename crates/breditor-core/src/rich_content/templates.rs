//! Rich V6 merge fields and template slots (`docs/RICH_LANGUAGE_V6.md` slice 19).
//!
//! A merge field is the native inline format `breditor/merge-field` on an immutable unit whose
//! text is exactly the field's display label (as a mention's text is its prefix and label). It
//! carries a required `breditor/field-name` (`[A-Za-z_][A-Za-z0-9_.-]{0,63}`), a required
//! `breditor/field-label` (the mention label law) and an optional `breditor/field-default`
//! (0–1024 bytes of plain text). It is an atomic unit: `mention.rs` applies selection snapping,
//! no caret inheritance, whole-unit deletion and search protection to it.
//!
//! A template slot is a `breditor/template-slot` flow container admitted wherever a quote is,
//! with a required `breditor/slot-name` (a field-name token, unique per document), a required
//! `breditor/slot-label` and an optional `breditor/slot-required` that is `true` when present.
//! Slots never nest.
//!
//! Merging is a read of the host (`mergeRichTemplate` in TypeScript); it never edits a document.
use crate::{
    document::{ElementNode, Format, FormatSet, PropertyMap, PropertyValue},
    identity::QualifiedName,
};

/// The merge field format kind.
pub const RICH_MERGE_FIELD_FORMAT: &str = "breditor/merge-field";
/// Required field name.
pub const RICH_FIELD_NAME_PROPERTY: &str = "breditor/field-name";
/// Required field display label; the unit text is exactly this value.
pub const RICH_FIELD_LABEL_PROPERTY: &str = "breditor/field-label";
/// Optional plain default value.
pub const RICH_FIELD_DEFAULT_PROPERTY: &str = "breditor/field-default";
/// The template slot container kind.
pub const RICH_TEMPLATE_SLOT_KIND: &str = "breditor/template-slot";
/// Inclusive UTF-8 byte bound of a field or slot name.
pub const RICH_FIELD_NAME_MAX_BYTES: u32 = 64;
/// Inclusive UTF-8 byte bound of a field or slot label (the mention label bound).
pub const RICH_FIELD_LABEL_MAX_BYTES: u32 = 256;
/// Inclusive UTF-8 byte bound of a field default or merge value.
pub const RICH_FIELD_DEFAULT_MAX_BYTES: u32 = 1024;

/// Slot property local names.
pub(crate) const SLOT_NAME: &str = "slot-name";
pub(crate) const SLOT_LABEL: &str = "slot-label";
pub(crate) const SLOT_REQUIRED: &str = "slot-required";

/// Typed refusal of a merge field or template slot edit.
#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
pub enum RichTemplateError {
    /// The profile is not rich V6.
    #[error("merge fields and template slots need rich language V6")]
    Profile,
    /// A name outside `[A-Za-z_][A-Za-z0-9_.-]{0,63}`.
    #[error("field and slot names must match [A-Za-z_][A-Za-z0-9_.-]{{0,63}}")]
    Name,
    /// A label outside the bounded plain label law.
    #[error("field and slot labels must be 1-256 bytes of plain text without edge white space")]
    Label,
    /// A default outside the plain value law.
    #[error("a field default must be at most 1024 bytes of plain text")]
    Default,
    /// Another slot already uses this name.
    #[error("a template slot with this name already exists")]
    Duplicate,
    /// The target is not a range in one text block, a field, a slot, or the wrap would nest slots.
    #[error("the target is not an admitted merge field or template slot target")]
    Target,
}

/// Whether `value` is an admitted field or slot name.
#[must_use]
pub fn is_valid_field_name(value: &str) -> bool {
    let bytes = value.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= RICH_FIELD_NAME_MAX_BYTES as usize
        && (bytes[0].is_ascii_alphabetic() || bytes[0] == b'_')
        && bytes
            .iter()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'.' | b'-'))
}

/// Whether `value` is an admitted field or slot label (the mention label law).
#[must_use]
pub fn is_valid_field_label(value: &str) -> bool {
    super::mention::is_valid_label(value)
}

/// Whether `value` is an admitted field default or merge value: plain, at most 1024 bytes.
#[must_use]
pub fn is_valid_field_value(value: &str) -> bool {
    value.len() <= RICH_FIELD_DEFAULT_MAX_BYTES as usize
        && !value.chars().any(|character| {
            character.is_control()
                || matches!(
                    character,
                    '\u{2028}' | '\u{2029}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}'
                )
        })
}

fn name(value: &'static str) -> QualifiedName {
    QualifiedName::from_known_static(value)
}

/// One admitted merge field literal.
#[derive(Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
pub struct RichMergeField {
    name: Box<str>,
    label: Box<str>,
    default: Option<Box<str>>,
}

impl RichMergeField {
    /// Admit one field.
    /// # Errors
    /// [`RichTemplateError::Name`], [`RichTemplateError::Label`] or
    /// [`RichTemplateError::Default`] for a value outside its law.
    pub fn try_new(
        field_name: &str,
        label: &str,
        default: Option<&str>,
    ) -> Result<Self, RichTemplateError> {
        if !is_valid_field_name(field_name) {
            return Err(RichTemplateError::Name);
        }
        if !is_valid_field_label(label) {
            return Err(RichTemplateError::Label);
        }
        if default.is_some_and(|value| !is_valid_field_value(value)) {
            return Err(RichTemplateError::Default);
        }
        Ok(Self { name: field_name.into(), label: label.into(), default: default.map(Into::into) })
    }
    /// Field name.
    #[must_use]
    pub fn name(&self) -> &str {
        &self.name
    }
    /// Display label (the unit text).
    #[must_use]
    pub fn label(&self) -> &str {
        &self.label
    }
    /// Optional default value.
    #[must_use]
    pub fn default_value(&self) -> Option<&str> {
        self.default.as_deref()
    }
    /// The stored literal.
    #[must_use]
    pub fn format(&self) -> Format {
        let mut properties = vec![
            (name(RICH_FIELD_LABEL_PROPERTY), PropertyValue::from_string(&*self.label)),
            (name(RICH_FIELD_NAME_PROPERTY), PropertyValue::from_string(&*self.name)),
        ];
        if let Some(default) = &self.default {
            properties
                .push((name(RICH_FIELD_DEFAULT_PROPERTY), PropertyValue::from_string(&**default)));
        }
        properties.sort_by(|left, right| left.0.cmp(&right.0));
        Format::new(
            name(RICH_MERGE_FIELD_FORMAT),
            PropertyMap::try_from_sorted(properties)
                .unwrap_or_else(|_| unreachable!("distinct sorted field properties")),
        )
    }
    /// The admitted field of one literal (exactly its required and optional properties).
    /// # Errors
    /// [`RichTemplateError::Target`] for another kind or unknown properties, and the value
    /// failures of [`Self::try_new`].
    pub fn from_format(format: &Format) -> Result<Self, RichTemplateError> {
        if !is_merge_field(format) {
            return Err(RichTemplateError::Target);
        }
        let properties = format.properties();
        let known =
            [RICH_FIELD_NAME_PROPERTY, RICH_FIELD_LABEL_PROPERTY, RICH_FIELD_DEFAULT_PROPERTY];
        if properties.iter().any(|(key, _)| !known.contains(&key.as_str())) {
            return Err(RichTemplateError::Target);
        }
        let read = |key: &'static str| properties.get(&name(key)).map(PropertyValue::as_string);
        let field_name = read(RICH_FIELD_NAME_PROPERTY).flatten().ok_or(RichTemplateError::Name)?;
        let label = read(RICH_FIELD_LABEL_PROPERTY).flatten().ok_or(RichTemplateError::Label)?;
        let default = match read(RICH_FIELD_DEFAULT_PROPERTY) {
            None => None,
            Some(Some(value)) => Some(value),
            Some(None) => return Err(RichTemplateError::Default),
        };
        Self::try_new(field_name, label, default)
    }
}

/// Whether one format is a merge field (any value).
pub(crate) fn is_merge_field(format: &Format) -> bool {
    format.kind().as_str() == RICH_MERGE_FIELD_FORMAT
}

/// The exact unit text of an admitted merge field literal.
pub(crate) fn unit_text(format: &Format) -> Option<String> {
    RichMergeField::from_format(format).ok().map(|field| field.label().to_owned())
}

/// `base` without any atomic unit, plus one merge field literal, in canonical order.
pub(crate) fn with_merge_field(base: &FormatSet, field: &RichMergeField) -> FormatSet {
    let mut formats: Vec<Format> =
        base.iter().filter(|format| !super::mention::is_atomic_unit(format)).cloned().collect();
    formats.push(field.format());
    formats.sort_by(|left, right| left.kind().cmp(right.kind()));
    FormatSet::try_from_formats(formats)
        .unwrap_or_else(|_| unreachable!("distinct kinds sorted canonically"))
}

/// Per-format value law (the declared contract supplies presence and byte bounds).
pub(crate) fn validate_format(format: &Format) -> Result<(), &'static str> {
    match RichMergeField::from_format(format) {
        Ok(_) => Ok(()),
        Err(RichTemplateError::Name) => Err("merge field name is not a field-name token"),
        Err(RichTemplateError::Label) => Err("merge field label is not a bounded plain label"),
        Err(RichTemplateError::Default) => Err("merge field default is not a bounded plain value"),
        Err(_) => Err("invalid merge field format"),
    }
}

/// Whether `kind` is the template slot.
pub(crate) fn supports_kind(kind: &str) -> bool {
    kind == RICH_TEMPLATE_SLOT_KIND
}

/// Whether the slot declares property `name` (the required ones are in `ast_properties`).
pub(crate) fn allows_property(kind: &str, name: &QualifiedName) -> bool {
    supports_kind(kind) && name.namespace() == "breditor" && name.local_name() == SLOT_REQUIRED
}

/// One stored slot's name, label and required flag.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RichTemplateSlot {
    /// Slot name, unique per document.
    pub name: String,
    /// Display label.
    pub label: String,
    /// Whether merging reports the slot when it is empty.
    pub required: bool,
}

/// The admitted slot of one element, if it is a slot under the value law.
pub(crate) fn slot_of(node: &ElementNode) -> Option<RichTemplateSlot> {
    if !supports_kind(node.kind().as_str()) {
        return None;
    }
    let read = |local| super::ast_properties::property(node, local);
    let slot_name = read(SLOT_NAME)?.as_string().filter(|value| is_valid_field_name(value))?;
    let label = read(SLOT_LABEL)?.as_string().filter(|value| is_valid_field_label(value))?;
    let required = match read(SLOT_REQUIRED) {
        None => false,
        Some(value) if value.as_boolean() == Some(true) => true,
        Some(_) => return None,
    };
    Some(RichTemplateSlot { name: slot_name.to_owned(), label: label.to_owned(), required })
}

/// Complete-tree value law for one slot (uniqueness and nesting are checked by validation).
pub(crate) fn validate(node: &ElementNode) -> Result<(), &'static str> {
    if !supports_kind(node.kind().as_str()) || slot_of(node).is_some() {
        Ok(())
    } else {
        Err("template slot needs a name token, a plain label and slot-required true when present")
    }
}

/// The slot properties of a new or changed slot, sorted by local name.
pub(crate) fn slot_properties(
    slot_name: &str,
    label: &str,
    required: bool,
) -> Result<[(&'static str, Option<PropertyValue>); 3], RichTemplateError> {
    if !is_valid_field_name(slot_name) {
        return Err(RichTemplateError::Name);
    }
    if !is_valid_field_label(label) {
        return Err(RichTemplateError::Label);
    }
    Ok([
        (SLOT_LABEL, Some(PropertyValue::from_string(label))),
        (SLOT_NAME, Some(PropertyValue::from_string(slot_name))),
        (SLOT_REQUIRED, required.then(|| PropertyValue::boolean(true))),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn field_and_slot_laws() {
        for good in ["a", "_x", "first_name", "customer.address-1", &"a".repeat(64)] {
            assert!(is_valid_field_name(good), "{good}");
        }
        for bad in ["", "1a", "-a", ".a", "a b", "a/b", "é", &"a".repeat(65)] {
            assert!(!is_valid_field_name(bad), "{bad:?}");
        }
        assert!(is_valid_field_label("First name"));
        assert!(!is_valid_field_label(" First"));
        assert!(!is_valid_field_label(""));
        assert!(is_valid_field_value(""));
        assert!(!is_valid_field_value("a\nb"));
        assert!(!is_valid_field_value(&"a".repeat(1025)));
        let field = RichMergeField::try_new("first_name", "First name", Some("friend"))
            .unwrap_or_else(|error| panic!("{error}"));
        assert_eq!(RichMergeField::from_format(&field.format()), Ok(field.clone()));
        assert_eq!(unit_text(&field.format()).as_deref(), Some("First name"));
        assert_eq!(
            RichMergeField::try_new("x", "X", Some("a\u{2028}")),
            Err(RichTemplateError::Default)
        );
    }
}
