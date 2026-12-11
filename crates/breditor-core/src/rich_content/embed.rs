//! Embeds (`breditor/embed`) of the rich V6 language (`docs/RICH_LANGUAGE_V6.md` slice 12).
//!
//! An embed is an atomic, content-free flow block admitted wherever a horizontal rule is. Its
//! closed `embed-kind` says what it stores, and it stores only canonical data:
//!
//! - `video`: either a provider reference (`provider` youtube/vimeo/twitch, `provider-media`,
//!   a canonical `provider-id`, an optional `start` in seconds and, for `youtube` only, `privacy`)
//!   or a media asset binding (`asset-id`/`asset-generation`, an optional poster binding and an
//!   optional caption-track binding with its language); optional paired `width`/`height`.
//! - `audio`: a media asset binding.
//! - `iframe`: a canonical `https:` `url`, a required `title` and optional paired dimensions.
//! - `math`: bounded LaTeX `source`.
//! - `mermaid`: bounded Mermaid `source`.
//! - `html`: bounded `source` in the canonical sanitized HTML subset of [`html_snippet`].
//!
//! Every kind admits an optional accessible `title`. Nothing is fetched, rendered or executed by
//! the model: rendering is host-opt-in per kind, and exporters write links, media elements,
//! code blocks or the already-sanitized snippet.
use super::{BlockId, RichDocument};
use crate::{
    document::{ElementNode, NodeRef, PropertyValue},
    identity::QualifiedName,
};

/// Embed element kind.
pub const RICH_EMBED_KIND: &str = "breditor/embed";
/// UTF-8 bytes of a LaTeX source.
pub const RICH_EMBED_MATH_BYTES: usize = 8 * 1024;
/// UTF-8 bytes of a Mermaid or HTML snippet source.
pub const RICH_EMBED_SOURCE_BYTES: usize = 24 * 1024;
/// UTF-8 bytes of an accessible title.
pub const RICH_EMBED_TITLE_BYTES: usize = 256;
/// UTF-8 bytes of an iframe URL.
pub const RICH_EMBED_URL_BYTES: usize = 2048;
/// Largest stored playback start, in seconds (99:59:59).
pub const RICH_EMBED_MAX_START: i64 = 359_999;

/// The closed set of embed kinds.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd, Hash)]
pub enum RichEmbedKind {
    /// Provider video or a video asset.
    Video,
    /// An audio asset.
    Audio,
    /// A generic `https:` iframe.
    Iframe,
    /// Display LaTeX.
    Math,
    /// A Mermaid diagram.
    Mermaid,
    /// A sanitized HTML snippet.
    Html,
}

impl RichEmbedKind {
    /// The stored token.
    #[must_use]
    pub const fn token(self) -> &'static str {
        match self {
            Self::Video => "video",
            Self::Audio => "audio",
            Self::Iframe => "iframe",
            Self::Math => "math",
            Self::Mermaid => "mermaid",
            Self::Html => "html",
        }
    }
    /// Parse a stored token.
    #[must_use]
    pub fn from_token(value: &str) -> Option<Self> {
        Some(match value {
            "video" => Self::Video,
            "audio" => Self::Audio,
            "iframe" => Self::Iframe,
            "math" => Self::Math,
            "mermaid" => Self::Mermaid,
            "html" => Self::Html,
            _ => return None,
        })
    }
}

/// Payload-free embed admission failure.
#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
pub enum RichEmbedError {
    /// The explicit rich V6 profile is required; older profiles never widen.
    #[error("embeds require the explicit rich V6 profile")]
    Profile,
    /// The target is absent or is not an embed.
    #[error("embed action requires an embed")]
    Target,
    /// The stored data breaks the embed value law.
    #[error("embed data is not canonical for its kind")]
    Value,
}

/// Local property names an embed may carry.
const PROPERTIES: &[&str] = &[
    "embed-kind",
    "title",
    "provider",
    "provider-media",
    "provider-id",
    "start",
    "privacy",
    "asset-id",
    "asset-generation",
    "poster-asset-id",
    "poster-asset-generation",
    "captions-asset-id",
    "captions-asset-generation",
    "captions-language",
    "url",
    "width",
    "height",
    "source",
];

/// Whether `node` is an embed element.
pub(crate) fn is_embed(node: &NodeRef) -> bool {
    node.as_element().is_some_and(|element| element.kind().as_str() == RICH_EMBED_KIND)
}

/// Whether element `kind` carries embed properties.
pub(crate) fn supports_kind(kind: &str) -> bool {
    kind == RICH_EMBED_KIND
}

/// The V6 language declares the embed properties on embeds.
pub(crate) fn allows_property(kind: &str, name: &QualifiedName) -> bool {
    supports_kind(kind) && name.namespace() == "breditor" && PROPERTIES.contains(&name.local_name())
}

/// Complete-tree value law for one embed.
pub(crate) fn validate(node: &ElementNode) -> Result<(), &'static str> {
    check(node).map(|_| ()).map_err(|_| "embed data is not canonical for its kind")
}

fn string<'a>(node: &'a ElementNode, local: &str) -> Result<Option<&'a str>, RichEmbedError> {
    super::ast_properties::property(node, local)
        .map(|value| value.as_string().ok_or(RichEmbedError::Value))
        .transpose()
}

fn integer(
    node: &ElementNode,
    local: &str,
    min: i64,
    max: i64,
) -> Result<Option<i64>, RichEmbedError> {
    super::ast_properties::property(node, local)
        .map(|value| {
            value
                .as_integer()
                .map(crate::document::PropertyInteger::get)
                .filter(|value| (min..=max).contains(value))
                .ok_or(RichEmbedError::Value)
        })
        .transpose()
}

/// Nonblank, bounded text without control characters other than tab.
fn label(value: &str, bytes: usize) -> bool {
    !value.trim().is_empty()
        && value.len() <= bytes
        && !value.chars().any(|character| character.is_control() && character != '\t')
}

/// Bounded source text: nonblank, no NUL, no carriage return (canonical line feeds).
fn source(value: &str, bytes: usize) -> bool {
    !value.trim().is_empty() && value.len() <= bytes && !value.contains(['\0', '\r'])
}

/// A canonical provider identifier for `provider`/`media`.
#[must_use]
pub fn provider_id_admitted(provider: &str, media: &str, id: &str) -> bool {
    let word = |c: char| c.is_ascii_alphanumeric() || c == '_' || c == '-';
    match (provider, media) {
        ("youtube", "video") => id.len() == 11 && id.chars().all(word),
        ("vimeo", "video") => {
            (1..=12).contains(&id.len())
                && id.chars().all(|c| c.is_ascii_digit())
                && !id.starts_with('0')
        }
        ("twitch", "video") => {
            (1..=12).contains(&id.len())
                && id.chars().all(|c| c.is_ascii_digit())
                && !id.starts_with('0')
        }
        ("twitch", "clip") => (1..=100).contains(&id.len()) && id.chars().all(word),
        ("twitch", "channel") => {
            (3..=25).contains(&id.len())
                && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
        }
        _ => false,
    }
}

fn asset(node: &ElementNode, prefix: &str) -> Result<bool, RichEmbedError> {
    let (id, generation) = if prefix.is_empty() {
        ("asset-id".to_owned(), "asset-generation".to_owned())
    } else {
        (format!("{prefix}-asset-id"), format!("{prefix}-asset-generation"))
    };
    match (string(node, &id)?, string(node, &generation)?) {
        (None, None) => Ok(false),
        (Some(id), Some(generation)) => super::RichAssetReference::try_new(id, generation)
            .map(|_| true)
            .map_err(|_| RichEmbedError::Value),
        _ => Err(RichEmbedError::Value),
    }
}

fn size(node: &ElementNode) -> Result<(), RichEmbedError> {
    match (integer(node, "width", 1, 4096)?, integer(node, "height", 1, 4096)?) {
        (None, None) | (Some(_), Some(_)) => Ok(()),
        _ => Err(RichEmbedError::Value),
    }
}

/// Only `allowed` (plus `embed-kind`, `title` and `block-id`) may be present.
fn only(node: &ElementNode, allowed: &[&str]) -> Result<(), RichEmbedError> {
    for (name, _) in node.properties() {
        let local = name.local_name();
        if !matches!(local, "block-id" | "embed-kind" | "title") && !allowed.contains(&local) {
            return Err(RichEmbedError::Value);
        }
    }
    Ok(())
}

/// The value law of one embed element.
/// # Errors
/// [`RichEmbedError::Value`] for any noncanonical or kind-foreign data.
pub(crate) fn check(node: &ElementNode) -> Result<RichEmbedKind, RichEmbedError> {
    let kind = string(node, "embed-kind")?
        .and_then(RichEmbedKind::from_token)
        .ok_or(RichEmbedError::Value)?;
    if string(node, "title")?.is_some_and(|title| !label(title, RICH_EMBED_TITLE_BYTES)) {
        return Err(RichEmbedError::Value);
    }
    match kind {
        RichEmbedKind::Video => {
            if let Some(provider) = string(node, "provider")? {
                only(
                    node,
                    &[
                        "provider",
                        "provider-media",
                        "provider-id",
                        "start",
                        "privacy",
                        "width",
                        "height",
                    ],
                )?;
                let media = string(node, "provider-media")?.ok_or(RichEmbedError::Value)?;
                let id = string(node, "provider-id")?.ok_or(RichEmbedError::Value)?;
                if !provider_id_admitted(provider, media, id) {
                    return Err(RichEmbedError::Value);
                }
                if integer(node, "start", 1, RICH_EMBED_MAX_START)?.is_some() && media != "video" {
                    return Err(RichEmbedError::Value);
                }
                match super::ast_properties::property(node, "privacy") {
                    None => {}
                    Some(value) if value.as_boolean() == Some(true) && provider == "youtube" => {}
                    Some(_) => return Err(RichEmbedError::Value),
                }
            } else {
                only(
                    node,
                    &[
                        "asset-id",
                        "asset-generation",
                        "poster-asset-id",
                        "poster-asset-generation",
                        "captions-asset-id",
                        "captions-asset-generation",
                        "captions-language",
                        "width",
                        "height",
                    ],
                )?;
                if !asset(node, "")? {
                    return Err(RichEmbedError::Value);
                }
                asset(node, "poster")?;
                let captions = asset(node, "captions")?;
                match string(node, "captions-language")? {
                    Some(tag) if captions && super::text_language::is_canonical_tag(tag) => {}
                    None if !captions => {}
                    _ => return Err(RichEmbedError::Value),
                }
            }
            size(node)
        }
        RichEmbedKind::Audio => {
            only(node, &["asset-id", "asset-generation"])?;
            if asset(node, "")? { Ok(()) } else { Err(RichEmbedError::Value) }
        }
        RichEmbedKind::Iframe => {
            only(node, &["url", "width", "height"])?;
            let url = string(node, "url")?.ok_or(RichEmbedError::Value)?;
            if !iframe_url_admitted(url) || string(node, "title")?.is_none() {
                return Err(RichEmbedError::Value);
            }
            size(node)
        }
        RichEmbedKind::Math | RichEmbedKind::Mermaid | RichEmbedKind::Html => {
            only(node, &["source"])?;
            let text = string(node, "source")?.ok_or(RichEmbedError::Value)?;
            let bytes = if kind == RichEmbedKind::Math {
                RICH_EMBED_MATH_BYTES
            } else {
                RICH_EMBED_SOURCE_BYTES
            };
            if !source(text, bytes)
                || (kind == RichEmbedKind::Html && !html_snippet::admitted(text))
            {
                return Err(RichEmbedError::Value);
            }
            Ok(())
        }
    }
    .map(|()| kind)
}

/// A canonical `safeLinkV1` `https:` URL within [`RICH_EMBED_URL_BYTES`].
#[must_use]
pub fn iframe_url_admitted(url: &str) -> bool {
    url.len() <= RICH_EMBED_URL_BYTES
        && url.starts_with("https://")
        && super::RichLinkPolicy::SafeLinkV1.admits_stored(url)
}

/// The public provider page of a provider reference (`None` for other embeds).
#[must_use]
pub fn provider_url(provider: &str, media: &str, id: &str, start: Option<i64>) -> Option<String> {
    let start = start.filter(|start| *start > 0);
    Some(match (provider, media) {
        ("youtube", "video") => match start {
            Some(start) => format!("https://www.youtube.com/watch?v={id}&t={start}s"),
            None => format!("https://www.youtube.com/watch?v={id}"),
        },
        ("vimeo", "video") => match start {
            Some(start) => format!("https://vimeo.com/{id}#t={start}s"),
            None => format!("https://vimeo.com/{id}"),
        },
        ("twitch", "video") => match start {
            Some(start) => format!("https://www.twitch.tv/videos/{id}?t={}", twitch_time(start)),
            None => format!("https://www.twitch.tv/videos/{id}"),
        },
        ("twitch", "clip") => format!("https://clips.twitch.tv/{id}"),
        ("twitch", "channel") => format!("https://www.twitch.tv/{id}"),
        _ => return None,
    })
}

fn twitch_time(seconds: i64) -> String {
    format!("{}h{}m{}s", seconds / 3600, seconds / 60 % 60, seconds % 60)
}

/// The canonical sanitized HTML subset of an `html` embed.
///
/// The stored snippet must already be in canonical form: lowercase allow-listed elements,
/// allow-listed attributes in ascending name order, each written `name="value"`, values and
/// text escaped exactly (`&amp;` `&lt;` `&gt;` and `&nbsp;` for U+00A0 in text, the same plus
/// `&quot;` in attribute values), void `br`/`hr` without a closing tag, every other element
/// closed, at most 64 levels deep. Links are canonical `safeLinkV1` targets. No comments,
/// doctype, script, style, event handler, `style`, `class`, `id` or `src` attribute can be
/// represented, so a stored snippet is inert in every renderer.
pub mod html_snippet {
    /// Allow-listed elements.
    pub const ELEMENTS: &[&str] = &[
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
    ];
    const VOID: &[&str] = &["br", "hr"];
    const DEPTH: usize = 64;

    /// Whether `element` may carry `attribute` with `value` (already unescaped).
    #[must_use]
    pub fn attribute_admitted(element: &str, attribute: &str, value: &str) -> bool {
        let digits = |max: u32| {
            !value.is_empty()
                && !value.starts_with('0')
                && value.len() <= 4
                && value.chars().all(|c| c.is_ascii_digit())
                && value.parse::<u32>().is_ok_and(|value| value <= max)
        };
        match attribute {
            "title" => value.len() <= 1024,
            "lang" => super::super::text_language::is_canonical_tag(value),
            "dir" => matches!(value, "ltr" | "rtl" | "auto"),
            "href" => {
                element == "a" && super::super::RichLinkPolicy::SafeLinkV1.admits_stored(value)
            }
            "colspan" | "rowspan" => matches!(element, "td" | "th") && digits(1000),
            "start" => element == "ol" && digits(9999),
            _ => false,
        }
    }

    /// Whether `snippet` is in the canonical sanitized subset.
    #[must_use]
    pub fn admitted(snippet: &str) -> bool {
        let mut stack: Vec<&str> = Vec::new();
        let mut rest = snippet;
        while !rest.is_empty() {
            if let Some(after) = rest.strip_prefix("</") {
                let Some(end) = after.find('>') else { return false };
                if stack.pop() != Some(&after[..end]) {
                    return false;
                }
                rest = &after[end + 1..];
            } else if let Some(after) = rest.strip_prefix('<') {
                let Some((name, tail)) = open_tag(after) else { return false };
                rest = tail;
                if !VOID.contains(&name) {
                    if stack.len() == DEPTH {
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
    fn open_tag(input: &str) -> Option<(&str, &str)> {
        let end = input.find([' ', '>'])?;
        let name = &input[..end];
        let name = *ELEMENTS.iter().find(|element| **element == name)?;
        let mut rest = &input[end..];
        let mut previous = "";
        loop {
            if let Some(tail) = rest.strip_prefix('>') {
                return Some((name, tail));
            }
            let after = rest.strip_prefix(' ')?;
            let equals = after.find("=\"")?;
            let attribute = &after[..equals];
            if attribute <= previous {
                return None;
            }
            let value_start = &after[equals + 2..];
            let close = value_start.find('"')?;
            let raw = &value_start[..close];
            if !escaped(raw, true) || !attribute_admitted(name, attribute, &unescape(raw)) {
                return None;
            }
            previous = attribute;
            rest = &value_start[close + 1..];
        }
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
}

impl RichDocument {
    /// Whether `block` identifies an embed in this snapshot.
    #[must_use]
    pub fn is_embed(&self, block: &BlockId) -> bool {
        self.block_path(block)
            .and_then(|path| self.document().node_at(path).ok())
            .is_some_and(is_embed)
    }
}

/// One embed's stored fields (local property name → value) without its `block-id`, checked by
/// the embed value law.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RichEmbedFields {
    kind: RichEmbedKind,
    entries: Vec<(&'static str, PropertyValue)>,
}

impl RichEmbedFields {
    /// Check explicit fields.
    /// # Errors
    /// [`RichEmbedError::Value`] for an unknown name, a duplicate, `block-id`, or data that
    /// breaks the embed value law.
    pub fn try_new(
        fields: impl IntoIterator<Item = (String, PropertyValue)>,
    ) -> Result<Self, RichEmbedError> {
        let mut entries: Vec<(&'static str, PropertyValue)> = Vec::new();
        for (name, value) in fields {
            let local = PROPERTIES
                .iter()
                .copied()
                .find(|local| *local == name)
                .ok_or(RichEmbedError::Value)?;
            if entries.iter().any(|(existing, _)| *existing == local) {
                return Err(RichEmbedError::Value);
            }
            entries.push((local, value));
        }
        entries.sort_by(|left, right| left.0.cmp(right.0));
        let probe = Self::node(&entries, "embed")?;
        let kind = check(probe.as_element().ok_or(RichEmbedError::Value)?)?;
        Ok(Self { kind, entries })
    }
    /// Check fields given as a JSON object of strings, safe integers and booleans.
    /// # Errors
    /// [`RichEmbedError::Value`] for any other JSON value or a value-law failure.
    pub fn try_from_json(
        fields: &serde_json::Map<String, serde_json::Value>,
    ) -> Result<Self, RichEmbedError> {
        let entries = fields
            .iter()
            .map(|(name, value)| {
                let value = match value {
                    serde_json::Value::String(text) => PropertyValue::from_string(text),
                    serde_json::Value::Bool(flag) => PropertyValue::boolean(*flag),
                    serde_json::Value::Number(number) => PropertyValue::from_integer(
                        number
                            .as_i64()
                            .and_then(|number| {
                                crate::document::PropertyInteger::try_new(number).ok()
                            })
                            .ok_or(RichEmbedError::Value)?,
                    ),
                    _ => return Err(RichEmbedError::Value),
                };
                Ok((name.clone(), value))
            })
            .collect::<Result<Vec<_>, _>>()?;
        Self::try_new(entries)
    }
    /// Every local property name an embed may store besides `block-id`.
    #[must_use]
    pub const fn property_names() -> &'static [&'static str] {
        PROPERTIES
    }
    /// The checked kind.
    #[must_use]
    pub const fn kind(&self) -> RichEmbedKind {
        self.kind
    }
    /// The fields as a JSON object (the shared wire form).
    #[must_use]
    pub fn to_json(&self) -> serde_json::Map<String, serde_json::Value> {
        self.entries
            .iter()
            .map(|(name, value)| {
                let value = if let Some(text) = value.as_string() {
                    serde_json::Value::from(text)
                } else if let Some(flag) = value.as_boolean() {
                    serde_json::Value::from(flag)
                } else {
                    serde_json::Value::from(
                        value.as_integer().map_or(0, crate::document::PropertyInteger::get),
                    )
                };
                ((*name).to_owned(), value)
            })
            .collect()
    }
    /// Read the fields of an admitted embed element.
    pub(crate) fn from_element(node: &ElementNode) -> Result<Self, RichEmbedError> {
        Self::try_new(
            node.properties()
                .iter()
                .filter(|(name, _)| name.local_name() != "block-id")
                .map(|(name, value)| (name.local_name().to_owned(), value.clone())),
        )
    }
    fn node(
        entries: &[(&'static str, PropertyValue)],
        id: &str,
    ) -> Result<NodeRef, RichEmbedError> {
        let mut properties = vec![("block-id", PropertyValue::from_string(id))];
        properties.extend(entries.iter().cloned());
        super::drafts::element("embed", properties, vec![]).map_err(|_| RichEmbedError::Value)
    }
    /// The embed element with identity `block`.
    pub(crate) fn element(&self, block: &BlockId) -> Result<NodeRef, RichEmbedError> {
        Self::node(&self.entries, block.as_str())
    }
}

impl RichDocument {
    /// The stored fields of embed `block`.
    /// # Errors
    /// [`RichEmbedError::Target`] when `block` is not an embed.
    pub fn embed_fields(&self, block: &BlockId) -> Result<RichEmbedFields, RichEmbedError> {
        let node = self
            .block_path(block)
            .and_then(|path| self.document().node_at(path).ok())
            .filter(|node| is_embed(node))
            .ok_or(RichEmbedError::Target)?;
        RichEmbedFields::from_element(node.as_element().ok_or(RichEmbedError::Target)?)
    }
}
