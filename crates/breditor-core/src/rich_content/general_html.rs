//! General HTML Support of the rich V6 language (`docs/RICH_LANGUAGE_V6.md` slice 17).
//!
//! Elements and attributes outside the native schema are kept only from closed,
//! safety-reviewed sets sealed here:
//!
//! - `breditor/html-attributes`: an optional string property on text blocks, lists, tables,
//!   table cells, images and HTML blocks. It holds a canonical attribute list: `name="value"`
//!   pairs in ascending name order joined by one space, values escaped as in
//!   [`super::html_policy`] and in NFC, 1–32 attributes and at most 4096 bytes.
//! - `breditor/html-block`: a container whose required `breditor/html-name` is a sealed block
//!   element name; its children are the container flow of a quote.
//! - `breditor/html-inline`: an inline format whose required `breditor/html-stack` is 1–4
//!   canonical open tags of sealed inline elements, outer to inner (at most 2048 bytes).
//!
//! Which of the sealed names a host admits is host policy ([`RichGeneralHtmlPolicy`]), not
//! grammar, so the language fingerprint stays host-independent.
use super::html_policy::{self, RichHtmlPolicy};
use crate::{
    document::{ElementNode, PropertyValue},
    identity::QualifiedName,
};
use unicode_normalization::UnicodeNormalization;

/// Anchor prefixes HTML export writes itself (bookmarks, contents entries, footnotes).
const RESERVED_ID_PREFIXES: [&str; 4] = ["bm-", "toc-", "fn-", "fnref-"];
/// The HTML block container kind.
pub const RICH_HTML_BLOCK_KIND: &str = "breditor/html-block";
/// The inline element stack format.
pub const RICH_HTML_INLINE_FORMAT: &str = "breditor/html-inline";
/// The inline format's required stack property.
pub const RICH_HTML_STACK_PROPERTY: &str = "breditor/html-stack";
/// Local name of the optional attribute list property.
pub(crate) const ATTRIBUTES: &str = "html-attributes";
/// Local name of the HTML block's required element name.
pub(crate) const NAME: &str = "html-name";
/// Most attributes in one stored attribute list.
pub const RICH_HTML_ATTRIBUTES_MAX_COUNT: usize = 32;
/// Most UTF-8 bytes of one stored attribute list.
pub const RICH_HTML_ATTRIBUTES_MAX_BYTES: usize = 4096;
/// Most UTF-8 bytes of one stored inline stack.
pub const RICH_HTML_STACK_MAX_BYTES: usize = 2048;
/// Most elements in one inline stack.
pub const RICH_HTML_STACK_MAX_DEPTH: usize = 4;

/// The sealed block element names an HTML block may carry.
pub const RICH_GENERAL_HTML_BLOCK_ELEMENTS: &[&str] = &[
    "address", "article", "aside", "center", "dd", "details", "div", "dl", "dt", "figure",
    "footer", "header", "hgroup", "main", "section", "summary",
];
/// The sealed inline element names an inline stack may carry.
pub const RICH_GENERAL_HTML_INLINE_ELEMENTS: &[&str] = &[
    "abbr", "acronym", "bdi", "big", "cite", "data", "del", "dfn", "font", "ins", "kbd", "q", "s",
    "samp", "small", "span", "time", "u", "var",
];
/// The sealed exact attribute names (besides the `aria-*` and `data-*` families).
pub const RICH_GENERAL_HTML_ATTRIBUTES: &[&str] = &[
    "cite",
    "class",
    "colspan",
    "datetime",
    "id",
    "lang",
    "open",
    "role",
    "rowspan",
    "style",
    "title",
    "translate",
    "value",
];
/// ARIA attributes whose value names other elements by ID; GHS never admits them.
const ARIA_ID_REFERENCES: &[&str] = &[
    "aria-activedescendant",
    "aria-controls",
    "aria-describedby",
    "aria-details",
    "aria-errormessage",
    "aria-flowto",
    "aria-labelledby",
    "aria-owns",
];
/// The sealed CSS properties a stored `style` may declare.
const STYLE_PROPERTIES: &[&str] = &[
    "border",
    "border-bottom",
    "border-collapse",
    "border-color",
    "border-left",
    "border-radius",
    "border-right",
    "border-spacing",
    "border-style",
    "border-top",
    "border-width",
    "clear",
    "float",
    "height",
    "letter-spacing",
    "line-height",
    "margin",
    "margin-bottom",
    "margin-left",
    "margin-right",
    "margin-top",
    "max-height",
    "max-width",
    "min-height",
    "min-width",
    "padding",
    "padding-bottom",
    "padding-left",
    "padding-right",
    "padding-top",
    "text-indent",
    "text-transform",
    "vertical-align",
    "width",
    "word-spacing",
];
/// CSS functions a stored declaration value may call.
const STYLE_FUNCTIONS: &[&str] = &["calc", "hsl", "hsla", "rgb", "rgba"];

/// The slice 17 sanitizer policy: every sealed element plus the native carriers whose
/// attribute lists it checks (`p`, `h1`–`h6`, `pre`, `li`, `ul`, `ol`, `table`, `td`, `img`).
pub const RICH_GENERAL_HTML_POLICY: RichHtmlPolicy = RichHtmlPolicy {
    elements: &[
        "abbr", "acronym", "address", "article", "aside", "bdi", "big", "center", "cite", "data",
        "dd", "del", "details", "dfn", "div", "dl", "dt", "figure", "font", "footer", "h1", "h2",
        "h3", "h4", "h5", "h6", "header", "hgroup", "img", "ins", "kbd", "li", "main", "ol", "p",
        "pre", "q", "s", "samp", "section", "small", "span", "summary", "table", "td", "time", "u",
        "ul", "var",
    ],
    void_elements: &["img"],
    attribute: general_attribute_admitted,
    max_depth: RICH_HTML_STACK_MAX_DEPTH,
    // No element must carry a fixed attribute (unlike the embed policy's inert button).
    required: &[],
};

/// Payload-free General HTML Support failure.
#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
pub enum RichGeneralHtmlError {
    /// The explicit rich V6 profile is required; older profiles never widen.
    #[error("General HTML Support requires the explicit rich V6 profile")]
    Profile,
    /// The target cannot carry the requested HTML markup.
    #[error("General HTML Support target cannot carry this markup")]
    Target,
    /// The element name is outside the sealed set.
    #[error("HTML element name is outside the sealed General HTML Support set")]
    Name,
    /// The attribute list is not a canonical sealed attribute list for its element.
    #[error("HTML attributes are not a canonical sealed attribute list")]
    Attributes,
    /// The inline stack is not 1–4 canonical sealed inline open tags.
    #[error("HTML inline stack is not 1-4 canonical sealed inline elements")]
    Stack,
    /// The host's General HTML policy does not admit this name.
    #[error("the host General HTML policy does not admit this markup")]
    Policy,
}

/// Whether `value` is free of C0 controls (other than TAB and LF) and DEL.
fn printable(value: &str) -> bool {
    !value.chars().any(|c| c.is_ascii_control() && c != '\t' && c != '\n')
}

/// The sealed General HTML attribute law: whether `element` may carry `attribute = value`.
#[must_use]
pub fn general_attribute_admitted(element: &str, attribute: &str, value: &str) -> bool {
    if !printable(value) {
        return false;
    }
    if let Some(family) = attribute.strip_prefix("aria-") {
        return !family.is_empty()
            && !ARIA_ID_REFERENCES.contains(&attribute)
            && value.len() <= 1024;
    }
    if let Some(family) = attribute.strip_prefix("data-") {
        return !family.is_empty()
            && !family.starts_with("breditor-")
            && !family.starts_with("rich-")
            && family != "breditor"
            && family != "rich"
            && value.len() <= 1024;
    }
    let token = |max: usize, ok: fn(u8) -> bool| {
        !value.is_empty()
            && value.len() <= max
            && value.split(' ').all(|part| !part.is_empty() && part.bytes().all(ok))
    };
    let digits = |max: u32| {
        !value.starts_with('0')
            && (1..=4).contains(&value.len())
            && value.bytes().all(|b| b.is_ascii_digit())
            && value.parse::<u32>().is_ok_and(|value| value <= max)
    };
    match attribute {
        // The exporter's own anchor prefixes stay reserved, so a stored id never retargets a
        // bookmark, contents or footnote link.
        "id" => {
            (1..=128).contains(&value.len())
                && value.bytes().next().is_some_and(|b| b.is_ascii_alphabetic())
                && value.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_:.".contains(&b))
                && !RESERVED_ID_PREFIXES.iter().any(|prefix| value.starts_with(prefix))
        }
        "class" => token(1024, |b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'),
        "title" => value.len() <= 1024,
        "lang" => super::text_language::is_canonical_tag(value),
        "translate" => matches!(value, "yes" | "no"),
        "role" => token(128, |b| b.is_ascii_lowercase() || b == b'-'),
        "style" => is_canonical_style(value),
        "datetime" => {
            matches!(element, "time" | "del" | "ins")
                && (1..=64).contains(&value.len())
                && value.bytes().all(|b| b.is_ascii_alphanumeric() || b":+-. ".contains(&b))
        }
        "value" => matches!(element, "data" | "li") && (1..=256).contains(&value.len()),
        "cite" => {
            matches!(element, "q" | "blockquote" | "del" | "ins")
                && super::RichLinkPolicy::SafeLinkV2.admits_stored(value)
        }
        "open" => element == "details" && value.is_empty(),
        "colspan" | "rowspan" => element == "td" && digits(1000),
        _ => false,
    }
}

/// Whether `value` is a canonical stored style: 1–32 `property: value` declarations of the
/// sealed properties, joined by `; `, no property twice, each value 1–256 bytes of safe
/// characters whose only functions are `calc`, `rgb`, `rgba`, `hsl` and `hsla`.
#[must_use]
pub fn is_canonical_style(value: &str) -> bool {
    if value.is_empty() || value.len() > 2048 {
        return false;
    }
    let mut seen: Vec<&str> = Vec::new();
    for declaration in value.split("; ") {
        let Some((property, value)) = declaration.split_once(": ") else { return false };
        if !STYLE_PROPERTIES.contains(&property) || seen.contains(&property) {
            return false;
        }
        seen.push(property);
        if !style_value(value) {
            return false;
        }
    }
    seen.len() <= 32
}

fn style_value(value: &str) -> bool {
    if value.is_empty()
        || value.len() > 256
        || value.starts_with(' ')
        || value.ends_with(' ')
        || value.contains("  ")
        || !value.bytes().all(|b| b.is_ascii_alphanumeric() || b" #%.,()+-/".contains(&b))
    {
        return false;
    }
    // Every `(` must open one of the admitted functions.
    let mut rest = value;
    while let Some(open) = rest.find('(') {
        let head = &rest[..open];
        let name_start =
            head.rfind(|c: char| !(c.is_ascii_alphanumeric() || c == '-')).map_or(0, |i| i + 1);
        if !STYLE_FUNCTIONS.contains(&&head[name_start..]) {
            return false;
        }
        rest = &rest[open + 1..];
    }
    value.matches('(').count() == value.matches(')').count()
}

/// Whether `attributes` is a canonical sealed attribute list that `element` may carry.
#[must_use]
pub fn is_valid_html_attributes(element: &str, attributes: &str) -> bool {
    if attributes.is_empty()
        || attributes.len() > RICH_HTML_ATTRIBUTES_MAX_BYTES
        || attributes.nfc().ne(attributes.chars())
        || attribute_names(attributes).count() > RICH_HTML_ATTRIBUTES_MAX_COUNT
    {
        return false;
    }
    let fragment = if element == "img" {
        format!("<img {attributes}>")
    } else {
        format!("<{element} {attributes}></{element}>")
    };
    html_policy::admitted(&RICH_GENERAL_HTML_POLICY, &fragment)
}

/// The attribute names of a canonical attribute list, in order.
pub(crate) fn attribute_names(attributes: &str) -> impl Iterator<Item = &str> {
    attribute_pairs(attributes).map(|(name, _)| name)
}

/// The `(name, escaped value)` pairs of a canonical attribute list, in order.
pub(crate) fn attribute_pairs(attributes: &str) -> impl Iterator<Item = (&str, &str)> {
    let mut rest = attributes;
    std::iter::from_fn(move || {
        let rest_trimmed = rest.strip_prefix(' ').unwrap_or(rest);
        let equals = rest_trimmed.find("=\"")?;
        let name = &rest_trimmed[..equals];
        let value_start = &rest_trimmed[equals + 2..];
        let close = value_start.find('"')?;
        rest = &value_start[close + 1..];
        Some((name, &value_start[..close]))
    })
}

/// Whether `name` is a sealed HTML block element name.
#[must_use]
pub fn is_html_block_name(name: &str) -> bool {
    RICH_GENERAL_HTML_BLOCK_ELEMENTS.contains(&name)
}

/// Whether `name` is a sealed inline element name.
#[must_use]
pub fn is_html_inline_name(name: &str) -> bool {
    RICH_GENERAL_HTML_INLINE_ELEMENTS.contains(&name)
}

/// The `(element, attribute list)` entries of an inline stack, outer to inner (`None` when
/// it is not 1–4 canonical sealed inline open tags).
#[must_use]
pub fn html_stack_entries(stack: &str) -> Option<Vec<(&str, &str)>> {
    if stack.is_empty() || stack.len() > RICH_HTML_STACK_MAX_BYTES {
        return None;
    }
    let mut entries = Vec::new();
    let mut rest = stack;
    while !rest.is_empty() {
        let tag = rest.strip_prefix('<')?;
        // A tag ends at the first `>` outside a quoted value (values escape `>`).
        let end = tag.find('>')?;
        let inner = &tag[..end];
        rest = &tag[end + 1..];
        let (name, attributes) = match inner.split_once(' ') {
            Some((_, "")) => return None,
            Some(split) => split,
            None => (inner, ""),
        };
        if !is_html_inline_name(name)
            || (!attributes.is_empty() && !is_valid_html_attributes(name, attributes))
            || entries.len() == RICH_HTML_STACK_MAX_DEPTH
        {
            return None;
        }
        entries.push((name, attributes));
    }
    Some(entries)
}

/// Whether `stack` is a valid stored inline stack.
#[must_use]
pub fn is_valid_html_stack(stack: &str) -> bool {
    stack.nfc().eq(stack.chars()) && html_stack_entries(stack).is_some()
}

/// The closing tags of a valid stack, inner to outer.
#[must_use]
pub fn html_stack_close(stack: &str) -> String {
    let mut out = String::new();
    for (name, _) in html_stack_entries(stack).unwrap_or_default().iter().rev() {
        out.push_str("</");
        out.push_str(name);
        out.push('>');
    }
    out
}

/// The HTML element a native carrier's attribute list is checked against (`None` when the
/// kind cannot carry General HTML attributes).
pub(crate) fn carrier_element(node: &ElementNode) -> Option<&str> {
    Some(match node.kind().as_str() {
        "breditor/paragraph" | "breditor/heading" | "breditor/code-block" => "p",
        "breditor/list-item" | "breditor/task-item" => "li",
        "breditor/bullet-list" | "breditor/task-list" => "ul",
        "breditor/ordered-list" => "ol",
        "breditor/table" => "table",
        "breditor/table-cell" => "td",
        "breditor/image" => "img",
        RICH_HTML_BLOCK_KIND => block_name(node)?,
        _ => return None,
    })
}

/// Whether element `kind` may carry an attribute list.
pub(crate) fn carries_attributes(kind: &str) -> bool {
    matches!(
        kind,
        "breditor/paragraph"
            | "breditor/heading"
            | "breditor/code-block"
            | "breditor/list-item"
            | "breditor/task-item"
            | "breditor/bullet-list"
            | "breditor/task-list"
            | "breditor/ordered-list"
            | "breditor/table"
            | "breditor/table-cell"
            | "breditor/image"
            | RICH_HTML_BLOCK_KIND
    )
}

/// The V6 language declares `html-attributes` on carriers and `html-name` on HTML blocks.
pub(crate) fn allows_property(kind: &str, name: &QualifiedName) -> bool {
    name.namespace() == "breditor"
        && ((name.local_name() == ATTRIBUTES && carries_attributes(kind))
            || (name.local_name() == NAME && kind == RICH_HTML_BLOCK_KIND))
}

/// The stored element name of an HTML block.
pub(crate) fn block_name(node: &ElementNode) -> Option<&str> {
    super::ast_properties::property(node, NAME).and_then(PropertyValue::as_string)
}

/// The stored attribute list of a carrier.
pub(crate) fn attributes(node: &ElementNode) -> Option<&str> {
    super::ast_properties::property(node, ATTRIBUTES).and_then(PropertyValue::as_string)
}

/// Complete-tree value law for one carrier or HTML block.
pub(crate) fn validate(node: &ElementNode) -> Result<(), &'static str> {
    let kind = node.kind().as_str();
    if kind == RICH_HTML_BLOCK_KIND {
        match block_name(node) {
            Some(name) if is_html_block_name(name) => {}
            Some(_) => return Err("HTML block name is outside the sealed set"),
            None => return Err("HTML block requires html-name"),
        }
        // A figure keeps its native picture model: an HTML figure holds no image directly.
        if block_name(node) == Some("figure")
            && node.children().iter().any(|child| {
                child.as_element().is_some_and(|e| e.kind().as_str() == "breditor/image")
            })
        {
            return Err("an HTML figure cannot hold an image");
        }
    }
    let Some(stored) = super::ast_properties::property(node, ATTRIBUTES) else { return Ok(()) };
    let Some(value) = stored.as_string() else { return Err("html-attributes must be a string") };
    let element = carrier_element(node).ok_or("HTML attributes on a non-carrier")?;
    // A rich table cell's span is native geometry, never an attribute.
    if kind == "breditor/table-cell"
        && attribute_names(value).any(|name| name == "colspan" || name == "rowspan")
    {
        return Err("table cell spans are native geometry");
    }
    if is_valid_html_attributes(element, value) {
        Ok(())
    } else {
        Err("html-attributes is not a canonical sealed attribute list")
    }
}

/// One host's General HTML allowlist: a subset of the sealed element and attribute names.
/// Attribute entries are sealed exact names, `aria-*` or `data-*` (each family), or one
/// exact family member such as `aria-label` or `data-id`. The empty policy admits nothing.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct RichGeneralHtmlPolicy {
    elements: Vec<String>,
    attributes: Vec<String>,
}

impl RichGeneralHtmlPolicy {
    /// Validate a host allowlist against the sealed sets.
    ///
    /// # Errors
    /// [`RichGeneralHtmlError::Name`] for an element and [`RichGeneralHtmlError::Attributes`]
    /// for an attribute outside the sealed sets (or more than 256 entries).
    pub fn try_new(
        elements: Vec<String>,
        attributes: Vec<String>,
    ) -> Result<Self, RichGeneralHtmlError> {
        if elements.len() > 256 || attributes.len() > 256 {
            return Err(RichGeneralHtmlError::Attributes);
        }
        if !elements.iter().all(|name| is_html_block_name(name) || is_html_inline_name(name)) {
            return Err(RichGeneralHtmlError::Name);
        }
        let sealed = |name: &str| {
            RICH_GENERAL_HTML_ATTRIBUTES.contains(&name)
                || name == "aria-*"
                || name == "data-*"
                || (name.starts_with("aria-") && general_attribute_admitted("span", name, ""))
                || (name.starts_with("data-") && general_attribute_admitted("span", name, ""))
        };
        if !attributes.iter().all(|name| {
            sealed(name) && name.len() <= 64 && name.bytes().all(|b| b != b' ' && b != b'"')
        }) {
            return Err(RichGeneralHtmlError::Attributes);
        }
        let mut elements = elements;
        let mut attributes = attributes;
        elements.sort();
        elements.dedup();
        attributes.sort();
        attributes.dedup();
        Ok(Self { elements, attributes })
    }
    /// Admitted element names (sorted).
    pub fn elements(&self) -> impl ExactSizeIterator<Item = &str> {
        self.elements.iter().map(String::as_str)
    }
    /// Admitted attribute entries (sorted).
    pub fn attributes(&self) -> impl ExactSizeIterator<Item = &str> {
        self.attributes.iter().map(String::as_str)
    }
    /// Whether the policy admits element `name`.
    #[must_use]
    pub fn admits_element(&self, name: &str) -> bool {
        self.elements.iter().any(|element| element == name)
    }
    /// Whether the policy admits attribute `name`.
    #[must_use]
    pub fn admits_attribute(&self, name: &str) -> bool {
        self.attributes.iter().any(|entry| {
            entry == name
                || (entry == "aria-*" && name.starts_with("aria-"))
                || (entry == "data-*" && name.starts_with("data-"))
        })
    }
    /// Whether every attribute of a canonical list is admitted.
    #[must_use]
    pub fn admits_attributes(&self, attributes: &str) -> bool {
        attribute_names(attributes).all(|name| self.admits_attribute(name))
    }
    /// Whether every element and attribute of a valid inline stack is admitted.
    #[must_use]
    pub fn admits_stack(&self, stack: &str) -> bool {
        html_stack_entries(stack).is_some_and(|entries| {
            entries.iter().all(|(name, attributes)| {
                self.admits_element(name) && self.admits_attributes(attributes)
            })
        })
    }
    /// Whether every HTML block, attribute list and inline stack under `node` (inclusive) is
    /// admitted.
    #[must_use]
    pub fn admits_tree(&self, node: &crate::document::NodeRef) -> bool {
        if let Some(text) = node.as_text() {
            return text.formats().iter().all(|format| self.admits_format(format));
        }
        let Some(element) = node.as_element() else { return true };
        if element.kind().as_str() == RICH_HTML_BLOCK_KIND
            && !block_name(element).is_some_and(|name| self.admits_element(name))
        {
            return false;
        }
        if attributes(element).is_some_and(|list| !self.admits_attributes(list)) {
            return false;
        }
        element.children().iter().all(|child| self.admits_tree(child))
    }
    /// Whether `after` adds no HTML block name, attribute list or inline stack this policy
    /// refuses that `before` did not already hold. Refused markup that arrived earlier (from a
    /// peer or under an earlier policy) may stay, move or be removed; a shared owner checks
    /// each local adoption with this.
    #[must_use]
    pub fn admits_change(&self, before: &super::RichDocument, after: &super::RichDocument) -> bool {
        let mut added = std::collections::BTreeSet::new();
        self.collect_refused(after.document().root(), &mut added);
        if added.is_empty() {
            return true;
        }
        let mut held = std::collections::BTreeSet::new();
        self.collect_refused(before.document().root(), &mut held);
        added.is_subset(&held)
    }
    fn collect_refused(
        &self,
        node: &crate::document::NodeRef,
        out: &mut std::collections::BTreeSet<(u8, String)>,
    ) {
        if let Some(text) = node.as_text() {
            for format in text.formats() {
                if !self.admits_format(format) {
                    out.insert((2, stack_of(format).unwrap_or_default().to_owned()));
                }
            }
            return;
        }
        let Some(element) = node.as_element() else { return };
        let refused_block = element.kind().as_str() == RICH_HTML_BLOCK_KIND
            && block_name(element).is_some_and(|name| !self.admits_element(name));
        if refused_block && let Some(name) = block_name(element) {
            out.insert((0, name.to_owned()));
        }
        // A refused block's list counts as refused too: it may stay or go, never change.
        if let Some(list) = attributes(element)
            && (refused_block || !self.admits_attributes(list))
        {
            out.insert((1, list.to_owned()));
        }
        for child in element.children() {
            self.collect_refused(child, out);
        }
    }
    /// Whether a format literal is not an inline stack, or one this policy admits.
    #[must_use]
    pub fn admits_format(&self, format: &crate::document::Format) -> bool {
        format.kind().as_str() != RICH_HTML_INLINE_FORMAT
            || stack_of(format).is_some_and(|stack| self.admits_stack(stack))
    }
}

/// The stored stack of an inline element format.
#[must_use]
pub fn stack_of(format: &crate::document::Format) -> Option<&str> {
    if format.kind().as_str() != RICH_HTML_INLINE_FORMAT || format.properties().len() != 1 {
        return None;
    }
    format
        .properties()
        .get(&QualifiedName::from_known_static(RICH_HTML_STACK_PROPERTY))
        .and_then(PropertyValue::as_string)
}

/// The format literal carrying one inline stack.
#[must_use]
pub fn html_inline_format(stack: &str) -> crate::document::Format {
    crate::document::Format::new(
        QualifiedName::from_known_static(RICH_HTML_INLINE_FORMAT),
        crate::document::PropertyMap::try_from_sorted(vec![(
            QualifiedName::from_known_static(RICH_HTML_STACK_PROPERTY),
            PropertyValue::from_string(stack),
        )])
        .unwrap_or_else(|_| unreachable!("one property")),
    )
}

/// Value law of one stored inline stack (the contract bounds presence, type and bytes).
pub(crate) fn validate_format(format: &crate::document::Format) -> Result<(), &'static str> {
    stack_of(format)
        .filter(|stack| is_valid_html_stack(stack))
        .map(|_| ())
        .ok_or("html-stack is not 1-4 canonical sealed inline elements")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attribute_lists_are_canonical_and_sealed() {
        assert!(is_valid_html_attributes("p", r#"class="a b" id="x""#));
        assert!(is_valid_html_attributes("p", r#"data-x="1&quot;" title="t""#));
        assert!(!is_valid_html_attributes("p", r#"id="x" class="a""#), "unsorted");
        assert!(!is_valid_html_attributes("p", r#"onclick="x""#));
        assert!(!is_valid_html_attributes("p", r#"data-breditor-x="1""#));
        assert!(!is_valid_html_attributes("p", r#"aria-labelledby="x""#));
        assert!(is_valid_html_attributes("p", r#"aria-label="x""#));
        assert!(!is_valid_html_attributes("p", r#"cite="https://e.test/""#));
        assert!(is_valid_html_attributes("q", r#"cite="https://e.test/""#));
        assert!(!is_valid_html_attributes("q", r#"cite="javascript:x""#));
        assert!(!is_valid_html_attributes("p", ""));
        assert!(!is_valid_html_attributes("p", "title=\"e\u{301}\""), "not NFC");
        assert!(is_valid_html_attributes(
            "p",
            r#"style="margin-left: 2em; width: calc(100% - 1px)""#
        ));
        assert!(!is_valid_html_attributes("p", r#"style="background: url(x)""#));
        assert!(!is_valid_html_attributes("p", r#"style="width: var(--x)""#));
        assert!(!is_valid_html_attributes("p", r#"style="margin: 0;width: 1px""#));
    }

    #[test]
    fn stacks_are_one_to_four_sealed_inline_tags() {
        assert!(is_valid_html_stack(r#"<span class="x"><abbr title="y">"#));
        assert!(is_valid_html_stack("<kbd>"));
        assert!(!is_valid_html_stack(""));
        assert!(!is_valid_html_stack("<div>"));
        assert!(!is_valid_html_stack("<span><span><span><span><span>"));
        assert!(!is_valid_html_stack("<span >"));
        assert_eq!(html_stack_close("<span><abbr>"), "</abbr></span>");
    }

    #[test]
    fn host_policy_is_a_sealed_subset() -> Result<(), RichGeneralHtmlError> {
        let policy = RichGeneralHtmlPolicy::try_new(
            vec!["span".into(), "section".into()],
            vec!["class".into(), "data-*".into()],
        )?;
        assert!(policy.admits_stack(r#"<span class="x" data-y="1">"#));
        assert!(!policy.admits_stack(r#"<span id="x">"#));
        assert!(!policy.admits_element("div"));
        assert_eq!(
            RichGeneralHtmlPolicy::try_new(vec!["script".into()], vec![]),
            Err(RichGeneralHtmlError::Name)
        );
        assert_eq!(
            RichGeneralHtmlPolicy::try_new(vec![], vec!["onclick".into()]),
            Err(RichGeneralHtmlError::Attributes)
        );
        Ok(())
    }
}
