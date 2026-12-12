//! Canonical sanitized HTML: one allowlist checker shared by every rich feature that stores
//! author HTML (V6 slice 12 HTML snippet embeds; slice 17 General HTML Support passes its own
//! policy). A policy names its elements, its void elements, its attribute law and its depth
//! bound; the canonical form is the same for every policy.
//!
//! A stored fragment must already be canonical: lowercase allow-listed elements, allow-listed
//! attributes in ascending name order, each written `name="value"`, values and text escaped
//! exactly (`&amp;` `&lt;` `&gt;` and `&nbsp;` for U+00A0 in text, the same plus `&quot;` in
//! attribute values), void elements without a closing tag, every other element closed, at most
//! `max_depth` levels deep. No comments, doctype or unlisted element or attribute can be
//! represented, so what a policy does not list is never stored.

/// One allowlist: what a canonical fragment may contain. Elements are lowercase and the void
/// elements are a subset of them; attribute names are always `[a-z][a-z0-9-]*`.
#[derive(Clone, Copy)]
pub struct RichHtmlPolicy {
    /// Allow-listed elements (lowercase).
    pub elements: &'static [&'static str],
    /// The allow-listed elements written without a closing tag.
    pub void_elements: &'static [&'static str],
    /// Whether `element` may carry `attribute` with `value` (already unescaped).
    pub attribute: fn(element: &str, attribute: &str, value: &str) -> bool,
    /// Deepest admitted element nesting.
    pub max_depth: usize,
    /// `(element, attribute, value)`: every such element must carry exactly that attribute value
    /// (the embed policy's `<button type="button">`).
    pub required: &'static [(&'static str, &'static str, &'static str)],
}

impl std::fmt::Debug for RichHtmlPolicy {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RichHtmlPolicy")
            .field("elements", &self.elements)
            .field("void_elements", &self.void_elements)
            .field("max_depth", &self.max_depth)
            .field("required", &self.required)
            .finish_non_exhaustive()
    }
}

/// The V6 HTML snippet embed policy (slice 12): inert flow and phrasing content, links limited
/// to `safeLinkV1`, no `class`, `id`, `src`, event handler or resource-loading element. Its
/// layout extension (owner decision 2026-12-11) adds an inert `<button type="button">` (no
/// `form`, `formaction`, `name` or event attribute: the type is its only own attribute) and a
/// `style` attribute in the canonical declaration allowlist of [`embed_style_admitted`].
pub const RICH_EMBED_HTML_POLICY: RichHtmlPolicy = RichHtmlPolicy {
    elements: &[
        "a",
        "abbr",
        "article",
        "aside",
        "b",
        "blockquote",
        "br",
        "button",
        "caption",
        "cite",
        "code",
        "dd",
        "del",
        "div",
        "dl",
        "dt",
        "em",
        "figcaption",
        "figure",
        "footer",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "header",
        "hr",
        "i",
        "ins",
        "kbd",
        "li",
        "mark",
        "ol",
        "p",
        "pre",
        "q",
        "s",
        "samp",
        "section",
        "small",
        "span",
        "strong",
        "sub",
        "sup",
        "table",
        "tbody",
        "td",
        "tfoot",
        "th",
        "thead",
        "tr",
        "u",
        "ul",
        "var",
    ],
    void_elements: &["br", "hr"],
    attribute: embed_attribute_admitted,
    max_depth: 64,
    required: &[("button", "type", "button")],
};

/// The embed policy's attribute law.
#[must_use]
pub fn embed_attribute_admitted(element: &str, attribute: &str, value: &str) -> bool {
    let digits = |max: u32| {
        !value.is_empty()
            && !value.starts_with('0')
            && value.len() <= 4
            && value.chars().all(|c| c.is_ascii_digit())
            && value.parse::<u32>().is_ok_and(|value| value <= max)
    };
    match attribute {
        "title" => value.len() <= 1024,
        "lang" => super::text_language::is_canonical_tag(value),
        "dir" => matches!(value, "ltr" | "rtl" | "auto"),
        "href" => element == "a" && super::RichLinkPolicy::SafeLinkV1.admits_stored(value),
        "colspan" | "rowspan" => matches!(element, "td" | "th") && digits(1000),
        "start" => element == "ol" && digits(9999),
        // Layout extension.
        "type" => element == "button" && value == "button",
        "style" => embed_style_admitted(value),
        _ => false,
    }
}

/// Most bytes of one embed `style` attribute.
pub const EMBED_STYLE_MAX_BYTES: usize = 1024;
/// Most declarations in one embed `style` attribute.
pub const EMBED_STYLE_MAX_DECLARATIONS: usize = 32;
/// Most bytes of one declaration value.
const EMBED_STYLE_MAX_VALUE_BYTES: usize = 256;

/// Layout and presentation properties an embed `style` may set. No `position` other than
/// `static`/`relative` (never `fixed` or `sticky`), no `z-index`, `transform`, `content`,
/// `cursor`, `pointer-events`, background images or custom properties.
pub const EMBED_STYLE_PROPERTIES: &[&str] = &[
    "align-content",
    "align-items",
    "align-self",
    "background-color",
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
    "bottom",
    "box-sizing",
    "clear",
    "color",
    "column-gap",
    "display",
    "flex",
    "flex-basis",
    "flex-direction",
    "flex-flow",
    "flex-grow",
    "flex-shrink",
    "flex-wrap",
    "float",
    "font-size",
    "font-style",
    "font-weight",
    "gap",
    "grid-auto-columns",
    "grid-auto-flow",
    "grid-auto-rows",
    "grid-column",
    "grid-column-end",
    "grid-column-start",
    "grid-row",
    "grid-row-end",
    "grid-row-start",
    "grid-template-columns",
    "grid-template-rows",
    "height",
    "justify-content",
    "justify-items",
    "justify-self",
    "left",
    "letter-spacing",
    "line-height",
    "list-style-type",
    "margin",
    "margin-bottom",
    "margin-left",
    "margin-right",
    "margin-top",
    "max-height",
    "max-width",
    "min-height",
    "min-width",
    "opacity",
    "order",
    "overflow",
    "overflow-wrap",
    "overflow-x",
    "overflow-y",
    "padding",
    "padding-bottom",
    "padding-left",
    "padding-right",
    "padding-top",
    "place-content",
    "place-items",
    "place-self",
    "position",
    "right",
    "row-gap",
    "table-layout",
    "text-align",
    "text-decoration",
    "text-indent",
    "text-transform",
    "top",
    "vertical-align",
    "white-space",
    "width",
    "word-break",
];
/// The only CSS functions a value may call (no `url`, `image-set`, `var`, `env`, `attr`,
/// `expression` or anything else).
const EMBED_STYLE_FUNCTIONS: &[&str] =
    &["calc", "clamp", "hsl", "hsla", "max", "min", "minmax", "repeat", "rgb", "rgba"];

/// Whether `style` is a canonical embed declaration list: `name:value` pairs joined by `;` (no
/// trailing `;`, no spaces around `:` or `;`), allow-listed property names, each at most once,
/// values lowercase with single inner spaces and only `[a-z0-9#%.,()+-/ ]`, functions from the
/// allowlist only, `position` only `static` or `relative`, within the byte and count bounds.
#[must_use]
pub fn embed_style_admitted(style: &str) -> bool {
    if style.is_empty() || style.len() > EMBED_STYLE_MAX_BYTES {
        return false;
    }
    let declarations: Vec<&str> = style.split(';').collect();
    if declarations.len() > EMBED_STYLE_MAX_DECLARATIONS {
        return false;
    }
    let mut seen: Vec<&str> = Vec::with_capacity(declarations.len());
    declarations.into_iter().all(|declaration| {
        let Some((name, value)) = declaration.split_once(':') else { return false };
        if seen.contains(&name) || !EMBED_STYLE_PROPERTIES.contains(&name) {
            return false;
        }
        seen.push(name);
        embed_style_value_admitted(name, value)
    })
}

fn embed_style_value_admitted(name: &str, value: &str) -> bool {
    let canonical = !value.is_empty()
        && value.len() <= EMBED_STYLE_MAX_VALUE_BYTES
        && !value.starts_with(' ')
        && !value.ends_with(' ')
        && !value.contains("  ")
        && value
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b" #%.,()+-/".contains(&b));
    if !canonical {
        return false;
    }
    // Every `ident(` is an allow-listed function.
    let bytes = value.as_bytes();
    let functions_ok = bytes.iter().enumerate().filter(|(_, b)| **b == b'(').all(|(at, _)| {
        let start = bytes[..at]
            .iter()
            .rposition(|b| !(b.is_ascii_lowercase() || *b == b'-'))
            .map_or(0, |index| index + 1);
        EMBED_STYLE_FUNCTIONS.contains(&&value[start..at])
    });
    functions_ok
        && match name {
            "position" => matches!(value, "static" | "relative"),
            _ => true,
        }
}

/// Whether `fragment` is canonical under `policy`.
#[must_use]
pub fn admitted(policy: &RichHtmlPolicy, fragment: &str) -> bool {
    let mut stack: Vec<&str> = Vec::new();
    let mut rest = fragment;
    while !rest.is_empty() {
        if let Some(after) = rest.strip_prefix("</") {
            let Some(end) = after.find('>') else { return false };
            if stack.pop() != Some(&after[..end]) {
                return false;
            }
            rest = &after[end + 1..];
        } else if let Some(after) = rest.strip_prefix('<') {
            let Some((name, tail)) = open_tag(policy, after) else { return false };
            rest = tail;
            if !policy.void_elements.contains(&name) {
                if stack.len() == policy.max_depth {
                    return false;
                }
                stack.push(name);
            }
        } else {
            let end = rest.find('<').unwrap_or(rest.len());
            if !escaped(&rest[..end], false) {
                return false;
            }
            rest = &rest[end..];
        }
    }
    stack.is_empty()
}

/// Parse `name( attr="value")*>`; returns the element name and the rest after `>`.
fn open_tag<'a>(policy: &RichHtmlPolicy, input: &'a str) -> Option<(&'static str, &'a str)> {
    let end = input.find([' ', '>'])?;
    let name = &input[..end];
    let name = *policy.elements.iter().find(|element| **element == name)?;
    let mut rest = &input[end..];
    let mut previous = "";
    let mut required = policy.required.iter().filter(|(element, ..)| *element == name).count();
    loop {
        if let Some(tail) = rest.strip_prefix('>') {
            return (required == 0).then_some((name, tail));
        }
        let after = rest.strip_prefix(' ')?;
        let equals = after.find("=\"")?;
        let attribute = &after[..equals];
        // Attribute names are canonical for every policy, so a permissive attribute law (a
        // `data-*` prefix, say) can never admit a name that hides markup such as `x>y`.
        if attribute <= previous || !attribute_name(attribute) {
            return None;
        }
        let value_start = &after[equals + 2..];
        let close = value_start.find('"')?;
        let raw = &value_start[..close];
        let value = unescape(raw);
        if !escaped(raw, true) || !(policy.attribute)(name, attribute, &value) {
            return None;
        }
        if policy.required.iter().any(|(element, required_attribute, required_value)| {
            *element == name && *required_attribute == attribute && *required_value == value
        }) {
            required -= 1;
        }
        previous = attribute;
        rest = &value_start[close + 1..];
    }
}

/// `[a-z][a-z0-9-]*`, at most 64 bytes.
fn attribute_name(name: &str) -> bool {
    name.len() <= 64
        && name.bytes().next().is_some_and(|b| b.is_ascii_lowercase())
        && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// Whether `text` uses only the canonical escapes (attribute values when `attribute`).
fn escaped(text: &str, attribute: bool) -> bool {
    let mut rest = text;
    while let Some(index) = rest.find(['&', '<', '>', '"', '\u{a0}', '\0', '\r']) {
        let tail = &rest[index..];
        let entity = if attribute {
            ["&amp;", "&quot;", "&lt;", "&gt;", "&nbsp;"].as_slice()
        } else {
            ["&amp;", "&lt;", "&gt;", "&nbsp;"].as_slice()
        };
        let Some(matched) = entity.iter().find(|entity| tail.starts_with(**entity)) else {
            // `"` stays raw in text; every other listed character must be escaped.
            if !attribute && tail.starts_with('"') {
                rest = &tail[1..];
                continue;
            }
            return false;
        };
        rest = &tail[matched.len()..];
    }
    true
}

fn unescape(value: &str) -> String {
    value
        .replace("&quot;", "\"")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&nbsp;", "\u{a0}")
        .replace("&amp;", "&")
}
