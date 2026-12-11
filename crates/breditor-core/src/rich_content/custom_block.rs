//! Custom block kinds (`breditor/custom-block`) of the rich V6 language
//! (`docs/RICH_LANGUAGE_V6.md` slice 15).
//!
//! One generic, atomic, content-free block carries every extension block kind, so the V6 grammar
//! and its fingerprint never depend on which extensions a host installs. Each block stores a
//! qualified `custom-kind`, its attribute `custom-revision`, canonical JSON `custom-attributes`
//! and an optional plain-text `custom-fallback`. This opaque law is all an owner checks when it
//! admits a document, so a block of a kind the owner does not know round-trips byte for byte.
//! Authoring checks the stricter registered schema in [`super::custom_block_registry`].
use serde_json::{Map, Value};

use super::{BlockId, RichDocument};
use crate::{
    document::{ElementNode, NodeRef, PropertyInteger, PropertyValue},
    identity::QualifiedName,
};

/// Custom block element kind.
pub const RICH_CUSTOM_BLOCK_KIND: &str = "breditor/custom-block";
/// Largest canonical attributes object, in UTF-8 bytes.
pub const RICH_CUSTOM_ATTRIBUTES_BYTES: usize = 16 * 1024;
/// Largest fallback text, in UTF-8 bytes.
pub const RICH_CUSTOM_FALLBACK_BYTES: usize = 1024;
/// Largest attribute revision.
pub const RICH_CUSTOM_MAX_REVISION: u16 = u16::MAX;
/// Most entries of one attributes array or object.
const MAX_ENTRIES: usize = 64;
/// Deepest attributes nesting (the root object is level 1).
const MAX_DEPTH: usize = 4;
/// Largest safe integer shared by Rust and JavaScript.
const SAFE_INTEGER: i64 = (1 << 53) - 1;

const PROPERTIES: &[&str] =
    &["custom-attributes", "custom-fallback", "custom-kind", "custom-revision"];

/// Custom block command or value refusal.
#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
pub enum RichCustomBlockError {
    /// The language does not declare custom blocks.
    #[error("this rich language does not admit custom blocks")]
    Profile,
    /// The target is not a custom block.
    #[error("the target is not a custom block")]
    Target,
    /// The stored value breaks the opaque custom block law.
    #[error("custom block data is not canonical")]
    Value,
    /// The registry is malformed or outside its bounds.
    #[error("the custom block registry is invalid")]
    Registry,
    /// No registry is installed, or it does not register the kind.
    #[error("the custom block kind is not registered")]
    Unregistered,
    /// The block is stored at another revision than the registered one.
    #[error("the custom block is stored at another revision")]
    Revision,
    /// The attributes do not match the registered schema and options.
    #[error("the custom block attributes do not match the registered kind")]
    Attributes,
}

fn part_admitted(part: &str) -> bool {
    let mut bytes = part.bytes();
    (1..=64).contains(&part.len())
        && bytes.next().is_some_and(|first| first.is_ascii_lowercase())
        && bytes.all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
}

/// A qualified custom kind `namespace/name` outside the reserved `breditor` namespace.
#[must_use]
pub fn kind_admitted(kind: &str) -> bool {
    kind.split_once('/').is_some_and(|(namespace, name)| {
        namespace != "breditor" && part_admitted(namespace) && part_admitted(name)
    })
}

/// An attributes object key: ASCII `[A-Za-z][A-Za-z0-9_-]{0,63}`.
#[must_use]
pub fn attribute_key_admitted(key: &str) -> bool {
    let mut bytes = key.bytes();
    (1..=64).contains(&key.len())
        && bytes.next().is_some_and(|first| first.is_ascii_alphabetic())
        && bytes.all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

/// An attribute string: no control character other than tab and line feed.
fn string_admitted(text: &str) -> bool {
    !text.chars().any(|c| c.is_control() && c != '\t' && c != '\n')
}

/// A fallback text: at most 1024 bytes, no control character other than line feed.
#[must_use]
pub fn fallback_admitted(text: &str) -> bool {
    text.len() <= RICH_CUSTOM_FALLBACK_BYTES && !text.chars().any(|c| c.is_control() && c != '\n')
}

fn value_admitted(value: &Value, depth: usize) -> bool {
    match value {
        Value::Null | Value::Bool(_) => true,
        Value::Number(number) => {
            number.as_i64().is_some_and(|number| (-SAFE_INTEGER..=SAFE_INTEGER).contains(&number))
        }
        Value::String(text) => string_admitted(text),
        Value::Array(items) => {
            depth < MAX_DEPTH
                && items.len() <= MAX_ENTRIES
                && items.iter().all(|item| value_admitted(item, depth + 1))
        }
        Value::Object(entries) => object_admitted(entries, depth + 1),
    }
}

fn object_admitted(entries: &Map<String, Value>, depth: usize) -> bool {
    depth <= MAX_DEPTH
        && entries.len() <= MAX_ENTRIES
        && entries
            .iter()
            .all(|(key, value)| attribute_key_admitted(key) && value_admitted(value, depth))
}

fn write_canonical(value: &Value, out: &mut String) {
    match value {
        Value::Object(entries) => {
            // Keys are ASCII, so byte order is the order of every language's string sort.
            let mut keys: Vec<&String> = entries.keys().collect();
            keys.sort_unstable();
            out.push('{');
            for (index, key) in keys.into_iter().enumerate() {
                if index > 0 {
                    out.push(',');
                }
                out.push_str(&Value::from(key.as_str()).to_string());
                out.push(':');
                if let Some(value) = entries.get(key) {
                    write_canonical(value, out);
                }
            }
            out.push('}');
        }
        Value::Array(items) => {
            out.push('[');
            for (index, item) in items.iter().enumerate() {
                if index > 0 {
                    out.push(',');
                }
                write_canonical(item, out);
            }
            out.push(']');
        }
        other => out.push_str(&other.to_string()),
    }
}

/// The canonical bytes of an admitted attributes object (keys ascending, no whitespace), if the
/// object satisfies the opaque law.
#[must_use]
pub fn canonical_attributes(entries: &Map<String, Value>) -> Option<String> {
    if !object_admitted(entries, 1) {
        return None;
    }
    let mut out = String::new();
    write_canonical(&Value::Object(entries.clone()), &mut out);
    (out.len() <= RICH_CUSTOM_ATTRIBUTES_BYTES).then_some(out)
}

/// Whether `text` is exactly the canonical form of an admitted attributes object.
#[must_use]
pub fn attributes_admitted(text: &str) -> bool {
    text.len() <= RICH_CUSTOM_ATTRIBUTES_BYTES
        && matches!(serde_json::from_str::<Value>(text), Ok(Value::Object(entries))
            if canonical_attributes(&entries).as_deref() == Some(text))
}

pub(crate) fn is_custom_block(node: &NodeRef) -> bool {
    node.as_element().is_some_and(|element| element.kind().as_str() == RICH_CUSTOM_BLOCK_KIND)
}

/// Whether element `kind` carries custom block properties.
pub(crate) fn supports_kind(kind: &str) -> bool {
    kind == RICH_CUSTOM_BLOCK_KIND
}

/// The V6 language declares the custom block properties on custom blocks.
pub(crate) fn allows_property(kind: &str, name: &QualifiedName) -> bool {
    supports_kind(kind) && name.namespace() == "breditor" && PROPERTIES.contains(&name.local_name())
}

/// Complete-tree opaque law for one custom block.
pub(crate) fn validate(node: &ElementNode) -> Result<(), &'static str> {
    RichCustomBlockValue::from_element(node)
        .map(|_| ())
        .map_err(|_| "custom block data is not canonical")
}

/// One custom block's stored value, checked by the opaque law.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RichCustomBlockValue {
    kind: String,
    revision: u16,
    attributes: String,
    fallback: Option<String>,
}

impl RichCustomBlockValue {
    /// Check a value given as its parts.
    /// # Errors
    /// [`RichCustomBlockError::Value`] when a part breaks the opaque law.
    pub fn try_new(
        kind: &str,
        revision: i64,
        attributes: &Map<String, Value>,
        fallback: Option<&str>,
    ) -> Result<Self, RichCustomBlockError> {
        let revision = u16::try_from(revision)
            .ok()
            .filter(|revision| *revision >= 1)
            .ok_or(RichCustomBlockError::Value)?;
        let attributes = canonical_attributes(attributes).ok_or(RichCustomBlockError::Value)?;
        if !kind_admitted(kind) || fallback.is_some_and(|text| !fallback_admitted(text)) {
            return Err(RichCustomBlockError::Value);
        }
        Ok(Self {
            kind: kind.to_owned(),
            revision,
            attributes,
            fallback: fallback.map(str::to_owned),
        })
    }
    /// Read the value of an admitted custom block element.
    pub(crate) fn from_element(node: &ElementNode) -> Result<Self, RichCustomBlockError> {
        let mut kind = None;
        let mut revision = None;
        let mut attributes = None;
        let mut fallback = None;
        for (name, value) in node.properties() {
            match name.local_name() {
                "block-id" => {}
                "custom-kind" => kind = value.as_string(),
                "custom-revision" => revision = value.as_integer().map(PropertyInteger::get),
                "custom-attributes" => attributes = value.as_string(),
                "custom-fallback" => {
                    fallback = Some(value.as_string().ok_or(RichCustomBlockError::Value)?);
                }
                _ => return Err(RichCustomBlockError::Value),
            }
        }
        let (Some(kind), Some(revision), Some(attributes)) = (kind, revision, attributes) else {
            return Err(RichCustomBlockError::Value);
        };
        if !attributes_admitted(attributes) {
            return Err(RichCustomBlockError::Value);
        }
        let Ok(Value::Object(entries)) = serde_json::from_str::<Value>(attributes) else {
            return Err(RichCustomBlockError::Value);
        };
        Self::try_new(kind, revision, &entries, fallback)
    }
    /// The qualified kind.
    #[must_use]
    pub fn kind(&self) -> &str {
        &self.kind
    }
    /// The attribute revision.
    #[must_use]
    pub const fn revision(&self) -> u16 {
        self.revision
    }
    /// The canonical attributes JSON.
    #[must_use]
    pub fn attributes(&self) -> &str {
        &self.attributes
    }
    /// The attributes object.
    #[must_use]
    pub fn attributes_object(&self) -> Map<String, Value> {
        match serde_json::from_str::<Value>(&self.attributes) {
            Ok(Value::Object(entries)) => entries,
            _ => Map::new(),
        }
    }
    /// The fallback text, if stored.
    #[must_use]
    pub fn fallback(&self) -> Option<&str> {
        self.fallback.as_deref()
    }
    /// `{kind, revision, attributes, fallback?}` (the shared wire form).
    #[must_use]
    pub fn to_json(&self) -> Value {
        let mut out = Map::new();
        out.insert("kind".into(), Value::from(self.kind.as_str()));
        out.insert("revision".into(), Value::from(self.revision));
        out.insert("attributes".into(), Value::Object(self.attributes_object()));
        if let Some(fallback) = &self.fallback {
            out.insert("fallback".into(), Value::from(fallback.as_str()));
        }
        Value::Object(out)
    }
    /// Read the wire form `{kind, revision, attributes, fallback?}`.
    /// # Errors
    /// [`RichCustomBlockError::Value`] for another shape or a law failure.
    pub fn try_from_json(value: &Value) -> Result<Self, RichCustomBlockError> {
        let object = value.as_object().ok_or(RichCustomBlockError::Value)?;
        if object
            .keys()
            .any(|key| !matches!(key.as_str(), "kind" | "revision" | "attributes" | "fallback"))
        {
            return Err(RichCustomBlockError::Value);
        }
        let kind = object.get("kind").and_then(Value::as_str).ok_or(RichCustomBlockError::Value)?;
        let revision =
            object.get("revision").and_then(Value::as_i64).ok_or(RichCustomBlockError::Value)?;
        let attributes = object
            .get("attributes")
            .and_then(Value::as_object)
            .ok_or(RichCustomBlockError::Value)?;
        let fallback = match object.get("fallback") {
            None => None,
            Some(Value::String(text)) => Some(text.as_str()),
            Some(_) => return Err(RichCustomBlockError::Value),
        };
        Self::try_new(kind, revision, attributes, fallback)
    }
    /// The custom block element with identity `block`.
    pub(crate) fn element(&self, block: &BlockId) -> Result<NodeRef, RichCustomBlockError> {
        let mut properties = vec![
            ("block-id", PropertyValue::from_string(block.as_str())),
            ("custom-kind", PropertyValue::from_string(&self.kind)),
            (
                "custom-revision",
                PropertyValue::from_integer(
                    PropertyInteger::try_new(i64::from(self.revision))
                        .map_err(|_| RichCustomBlockError::Value)?,
                ),
            ),
            ("custom-attributes", PropertyValue::from_string(&self.attributes)),
        ];
        if let Some(fallback) = &self.fallback {
            properties.push(("custom-fallback", PropertyValue::from_string(fallback)));
        }
        super::drafts::element("custom-block", properties, vec![])
            .map_err(|_| RichCustomBlockError::Value)
    }
}

impl RichDocument {
    /// Whether `block` identifies a custom block in this snapshot.
    #[must_use]
    pub fn is_custom_block(&self, block: &BlockId) -> bool {
        self.block_path(block)
            .and_then(|path| self.document().node_at(path).ok())
            .is_some_and(is_custom_block)
    }
    /// The stored value of custom block `block`.
    /// # Errors
    /// [`RichCustomBlockError::Target`] when `block` is not a custom block.
    pub fn custom_block(
        &self,
        block: &BlockId,
    ) -> Result<RichCustomBlockValue, RichCustomBlockError> {
        let node = self
            .block_path(block)
            .and_then(|path| self.document().node_at(path).ok())
            .filter(|node| is_custom_block(node))
            .ok_or(RichCustomBlockError::Target)?;
        RichCustomBlockValue::from_element(node.as_element().ok_or(RichCustomBlockError::Target)?)
    }
}
