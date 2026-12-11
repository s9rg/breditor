//! The custom block registry (`docs/RICH_LANGUAGE_V6.md` slice 15): the authoring policy a host
//! gives an owner, outside the grammar and its fingerprint.
//!
//! Each registered kind declares its revision, a label, a flat attribute schema and typed options
//! with defaults. The registry's `overrides` replace option defaults per kind (the option-override
//! model). Options never change what an owner admits from a document, journal or peer: an `enum`
//! attribute may name an `enum-set` option in `allowedBy`, which only narrows the values new
//! commands may write.
use std::collections::BTreeMap;

use serde::Deserialize;
use serde_json::{Map, Value};

use super::custom_block::{
    RichCustomBlockError, RichCustomBlockValue, attribute_key_admitted, kind_admitted,
};

/// Largest registry JSON.
pub const RICH_CUSTOM_REGISTRY_BYTES: usize = 256 * 1024;
const MAX_KINDS: usize = 64;
const MAX_FIELDS: usize = 32;
const MAX_VALUES: usize = 64;
const MAX_STRING_BYTES: u32 = 4096;
const SAFE_INTEGER: i64 = (1 << 53) - 1;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RegistryRecord {
    format: String,
    #[serde(rename = "formatVersion")]
    format_version: u8,
    kinds: Vec<KindRecord>,
    #[serde(default)]
    overrides: BTreeMap<String, BTreeMap<String, Value>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct KindRecord {
    kind: String,
    revision: u16,
    label: String,
    #[serde(default)]
    attributes: BTreeMap<String, AttributeRecord>,
    #[serde(default)]
    options: BTreeMap<String, OptionRecord>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AttributeRecord {
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    required: bool,
    #[serde(rename = "maxBytes")]
    max_bytes: Option<u32>,
    #[serde(default)]
    multiline: bool,
    minimum: Option<i64>,
    maximum: Option<i64>,
    values: Option<Vec<String>>,
    #[serde(rename = "allowedBy")]
    allowed_by: Option<String>,
    label: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct OptionRecord {
    #[serde(rename = "type")]
    kind: String,
    minimum: Option<i64>,
    maximum: Option<i64>,
    values: Option<Vec<String>>,
    default: Value,
}

#[derive(Clone, Debug, Eq, PartialEq)]
enum AttributeType {
    String { max_bytes: usize, multiline: bool },
    Integer { minimum: i64, maximum: i64 },
    Boolean,
    Enum { values: Vec<String>, allowed_by: Option<String> },
}

#[derive(Clone, Debug, Eq, PartialEq)]
struct Attribute {
    kind: AttributeType,
    required: bool,
    label: Option<String>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
enum OptionType {
    Boolean,
    Integer { minimum: i64, maximum: i64 },
    Enum { values: Vec<String> },
    EnumSet { values: Vec<String> },
}

#[derive(Clone, Debug, Eq, PartialEq)]
struct Registered {
    revision: u16,
    label: String,
    attributes: BTreeMap<String, Attribute>,
    options: BTreeMap<String, (OptionType, Value)>,
}

/// A compiled custom block registry with resolved options.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RichCustomBlockRegistry {
    kinds: BTreeMap<String, Registered>,
}

fn label_admitted(label: &str) -> bool {
    (1..=128).contains(&label.chars().count()) && !label.chars().any(char::is_control)
}

fn token_admitted(value: &str) -> bool {
    (1..=64).contains(&value.len()) && !value.chars().any(char::is_control)
}

fn values_admitted(values: &[String]) -> bool {
    !values.is_empty()
        && values.len() <= MAX_VALUES
        && values.iter().all(|value| token_admitted(value))
        && values.iter().enumerate().all(|(index, value)| !values[..index].contains(value))
}

fn bounds(minimum: Option<i64>, maximum: Option<i64>) -> Result<(i64, i64), RichCustomBlockError> {
    let minimum = minimum.unwrap_or(-SAFE_INTEGER);
    let maximum = maximum.unwrap_or(SAFE_INTEGER);
    if minimum < -SAFE_INTEGER || maximum > SAFE_INTEGER || minimum > maximum {
        return Err(RichCustomBlockError::Registry);
    }
    Ok((minimum, maximum))
}

impl OptionType {
    fn compile(record: &OptionRecord) -> Result<Self, RichCustomBlockError> {
        let plain = record.minimum.is_none() && record.maximum.is_none();
        match (record.kind.as_str(), &record.values) {
            ("boolean", None) if plain => Ok(Self::Boolean),
            ("integer", None) => {
                let (minimum, maximum) = bounds(record.minimum, record.maximum)?;
                Ok(Self::Integer { minimum, maximum })
            }
            ("enum", Some(values)) if plain && values_admitted(values) => {
                Ok(Self::Enum { values: values.clone() })
            }
            ("enum-set", Some(values)) if plain && values_admitted(values) => {
                Ok(Self::EnumSet { values: values.clone() })
            }
            _ => Err(RichCustomBlockError::Registry),
        }
    }
    /// The canonical form of an admitted option value (an `enum-set` in declared order).
    fn resolve(&self, value: &Value) -> Result<Value, RichCustomBlockError> {
        match (self, value) {
            (Self::Boolean, Value::Bool(_)) => Ok(value.clone()),
            (Self::Integer { minimum, maximum }, Value::Number(number))
                if number
                    .as_i64()
                    .is_some_and(|number| (*minimum..=*maximum).contains(&number)) =>
            {
                Ok(value.clone())
            }
            (Self::Enum { values }, Value::String(text)) if values.contains(text) => {
                Ok(value.clone())
            }
            (Self::EnumSet { values }, Value::Array(items)) => {
                let chosen = items
                    .iter()
                    .map(|item| {
                        item.as_str().filter(|item| values.iter().any(|value| value == item))
                    })
                    .collect::<Option<Vec<_>>>()
                    .ok_or(RichCustomBlockError::Registry)?;
                if chosen.iter().enumerate().any(|(index, item)| chosen[..index].contains(item)) {
                    return Err(RichCustomBlockError::Registry);
                }
                Ok(Value::Array(
                    values
                        .iter()
                        .filter(|value| chosen.contains(&value.as_str()))
                        .map(|value| Value::from(value.as_str()))
                        .collect(),
                ))
            }
            _ => Err(RichCustomBlockError::Registry),
        }
    }
}

impl Attribute {
    fn compile(
        record: &AttributeRecord,
        options: &BTreeMap<String, OptionRecord>,
    ) -> Result<Self, RichCustomBlockError> {
        let plain_numbers = record.minimum.is_none() && record.maximum.is_none();
        let kind = match (record.kind.as_str(), &record.values) {
            ("string", None) if plain_numbers && record.allowed_by.is_none() => {
                let max_bytes = record.max_bytes.unwrap_or(1024);
                if !(1..=MAX_STRING_BYTES).contains(&max_bytes) {
                    return Err(RichCustomBlockError::Registry);
                }
                AttributeType::String { max_bytes: max_bytes as usize, multiline: record.multiline }
            }
            ("integer", None) if record.allowed_by.is_none() => {
                let (minimum, maximum) = bounds(record.minimum, record.maximum)?;
                AttributeType::Integer { minimum, maximum }
            }
            ("boolean", None) if plain_numbers && record.allowed_by.is_none() => {
                AttributeType::Boolean
            }
            ("enum", Some(values)) if plain_numbers && values_admitted(values) => {
                // `allowedBy` names an enum-set option over a subset of these values.
                if let Some(option) = &record.allowed_by {
                    let ok = options.get(option).is_some_and(|option| {
                        option.kind == "enum-set"
                            && option
                                .values
                                .as_ref()
                                .is_some_and(|set| set.iter().all(|value| values.contains(value)))
                    });
                    if !ok {
                        return Err(RichCustomBlockError::Registry);
                    }
                }
                AttributeType::Enum {
                    values: values.clone(),
                    allowed_by: record.allowed_by.clone(),
                }
            }
            _ => return Err(RichCustomBlockError::Registry),
        };
        if (record.max_bytes.is_some() || record.multiline)
            && !matches!(kind, AttributeType::String { .. })
            || record.label.as_deref().is_some_and(|label| !label_admitted(label))
        {
            return Err(RichCustomBlockError::Registry);
        }
        Ok(Self { kind, required: record.required, label: record.label.clone() })
    }
    fn manifest(&self) -> Value {
        let mut out = Map::new();
        let kind = match &self.kind {
            AttributeType::String { max_bytes, multiline } => {
                out.insert("maxBytes".into(), Value::from(*max_bytes));
                out.insert("multiline".into(), Value::Bool(*multiline));
                "string"
            }
            AttributeType::Integer { minimum, maximum } => {
                out.insert("minimum".into(), Value::from(*minimum));
                out.insert("maximum".into(), Value::from(*maximum));
                "integer"
            }
            AttributeType::Boolean => "boolean",
            AttributeType::Enum { values, allowed_by } => {
                out.insert("values".into(), Value::from(values.clone()));
                if let Some(option) = allowed_by {
                    out.insert("allowedBy".into(), Value::from(option.as_str()));
                }
                "enum"
            }
        };
        out.insert("type".into(), Value::from(kind));
        out.insert("required".into(), Value::Bool(self.required));
        if let Some(label) = &self.label {
            out.insert("label".into(), Value::from(label.as_str()));
        }
        Value::Object(out)
    }
}

impl RichCustomBlockRegistry {
    /// Compile `{"format":"breditor/custom-block-registry","formatVersion":1,"kinds":[…],
    /// "overrides":{…}}`.
    /// # Errors
    /// [`RichCustomBlockError::Registry`] for an oversized or malformed registry, a duplicate or
    /// invalid kind, an attribute or option outside its type, or an override naming an unknown
    /// kind or option or a value outside the option's type.
    pub fn try_from_json(input: &str) -> Result<Self, RichCustomBlockError> {
        if input.len() > RICH_CUSTOM_REGISTRY_BYTES {
            return Err(RichCustomBlockError::Registry);
        }
        let record: RegistryRecord =
            serde_json::from_str(input).map_err(|_| RichCustomBlockError::Registry)?;
        if record.format != "breditor/custom-block-registry"
            || record.format_version != 1
            || record.kinds.len() > MAX_KINDS
        {
            return Err(RichCustomBlockError::Registry);
        }
        let mut kinds = BTreeMap::new();
        for kind in &record.kinds {
            if !kind_admitted(&kind.kind)
                || kind.revision == 0
                || !label_admitted(&kind.label)
                || kind.attributes.len() > MAX_FIELDS
                || kind.options.len() > MAX_FIELDS
                || kind
                    .attributes
                    .keys()
                    .chain(kind.options.keys())
                    .any(|key| !attribute_key_admitted(key))
                || kinds.contains_key(&kind.kind)
            {
                return Err(RichCustomBlockError::Registry);
            }
            let attributes = kind
                .attributes
                .iter()
                .map(|(name, record)| {
                    Ok((name.clone(), Attribute::compile(record, &kind.options)?))
                })
                .collect::<Result<BTreeMap<_, _>, RichCustomBlockError>>()?;
            let overrides = record.overrides.get(&kind.kind);
            if overrides
                .is_some_and(|values| values.keys().any(|name| !kind.options.contains_key(name)))
            {
                return Err(RichCustomBlockError::Registry);
            }
            let options = kind
                .options
                .iter()
                .map(|(name, option)| {
                    let kind = OptionType::compile(option)?;
                    // Declared defaults must be valid too; an override replaces the default.
                    let default = kind.resolve(&option.default)?;
                    let value = match overrides.and_then(|values| values.get(name)) {
                        Some(value) => kind.resolve(value)?,
                        None => default,
                    };
                    Ok((name.clone(), (kind, value)))
                })
                .collect::<Result<BTreeMap<_, _>, RichCustomBlockError>>()?;
            kinds.insert(
                kind.kind.clone(),
                Registered {
                    revision: kind.revision,
                    label: kind.label.clone(),
                    attributes,
                    options,
                },
            );
        }
        if record.overrides.keys().any(|kind| !kinds.contains_key(kind)) {
            return Err(RichCustomBlockError::Registry);
        }
        Ok(Self { kinds })
    }

    /// Whether `kind` is registered.
    #[must_use]
    pub fn registers(&self, kind: &str) -> bool {
        self.kinds.contains_key(kind)
    }

    /// The resolved public manifest: every registered kind (ascending) with its revision, label,
    /// attribute schema and resolved option values.
    #[must_use]
    pub fn manifest_json(&self) -> Value {
        Value::Array(
            self.kinds
                .iter()
                .map(|(kind, registered)| {
                    let mut out = Map::new();
                    out.insert("kind".into(), Value::from(kind.as_str()));
                    out.insert("revision".into(), Value::from(registered.revision));
                    out.insert("label".into(), Value::from(registered.label.as_str()));
                    out.insert(
                        "attributes".into(),
                        Value::Object(
                            registered
                                .attributes
                                .iter()
                                .map(|(name, attribute)| (name.clone(), attribute.manifest()))
                                .collect(),
                        ),
                    );
                    out.insert(
                        "options".into(),
                        Value::Object(
                            registered
                                .options
                                .iter()
                                .map(|(name, (_, value))| (name.clone(), value.clone()))
                                .collect(),
                        ),
                    );
                    Value::Object(out)
                })
                .collect(),
        )
    }

    /// Check a new value for `kind` against its registered schema and resolved options.
    /// # Errors
    /// [`RichCustomBlockError::Unregistered`] for an unknown kind, `Attributes` for attributes
    /// outside the schema or narrowed out by an option, and `Value` for a fallback that breaks the
    /// opaque law.
    pub fn admit(
        &self,
        kind: &str,
        attributes: &Map<String, Value>,
        fallback: Option<&str>,
    ) -> Result<RichCustomBlockValue, RichCustomBlockError> {
        let registered = self.kinds.get(kind).ok_or(RichCustomBlockError::Unregistered)?;
        for (name, value) in attributes {
            let attribute =
                registered.attributes.get(name).ok_or(RichCustomBlockError::Attributes)?;
            let ok = match (&attribute.kind, value) {
                (AttributeType::String { max_bytes, multiline }, Value::String(text)) => {
                    text.len() <= *max_bytes
                        && !text.chars().any(|c| c.is_control() && !(c == '\n' && *multiline))
                }
                (AttributeType::Integer { minimum, maximum }, Value::Number(number)) => {
                    number.as_i64().is_some_and(|number| (*minimum..=*maximum).contains(&number))
                }
                (AttributeType::Boolean, Value::Bool(_)) => true,
                (AttributeType::Enum { values, allowed_by }, Value::String(text)) => {
                    values.contains(text)
                        && allowed_by.as_ref().is_none_or(|option| {
                            registered.options.get(option).is_some_and(|(_, allowed)| {
                                allowed.as_array().is_some_and(|allowed| {
                                    allowed.iter().any(|item| item.as_str() == Some(text))
                                })
                            })
                        })
                }
                _ => false,
            };
            if !ok {
                return Err(RichCustomBlockError::Attributes);
            }
        }
        if registered
            .attributes
            .iter()
            .any(|(name, attribute)| attribute.required && !attributes.contains_key(name))
        {
            return Err(RichCustomBlockError::Attributes);
        }
        RichCustomBlockValue::try_new(kind, i64::from(registered.revision), attributes, fallback)
    }

    /// Whether a stored block may be edited: its kind is registered at the stored revision.
    /// # Errors
    /// [`RichCustomBlockError::Unregistered`] or [`RichCustomBlockError::Revision`].
    pub fn editable(&self, value: &RichCustomBlockValue) -> Result<(), RichCustomBlockError> {
        let registered = self.kinds.get(value.kind()).ok_or(RichCustomBlockError::Unregistered)?;
        if registered.revision == value.revision() {
            Ok(())
        } else {
            Err(RichCustomBlockError::Revision)
        }
    }
}
