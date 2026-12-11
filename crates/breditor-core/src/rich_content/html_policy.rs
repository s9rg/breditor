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
}

impl std::fmt::Debug for RichHtmlPolicy {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RichHtmlPolicy")
            .field("elements", &self.elements)
            .field("void_elements", &self.void_elements)
            .field("max_depth", &self.max_depth)
            .finish_non_exhaustive()
    }
}

/// The V6 HTML snippet embed policy (slice 12): inert flow and phrasing content, links limited
/// to `safeLinkV1`, no `style`, `class`, `id`, `src`, event handler or resource-loading element.
pub const RICH_EMBED_HTML_POLICY: RichHtmlPolicy = RichHtmlPolicy {
    elements: &[
        "a",
        "abbr",
        "article",
        "aside",
        "b",
        "blockquote",
        "br",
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
        _ => false,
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
    loop {
        if let Some(tail) = rest.strip_prefix('>') {
            return Some((name, tail));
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
        if !escaped(raw, true) || !(policy.attribute)(name, attribute, &unescape(raw)) {
            return None;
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
