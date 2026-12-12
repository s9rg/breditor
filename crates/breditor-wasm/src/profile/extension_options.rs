//! Typed extension options with per-profile overrides (bootstrap V11 only; `docs/EXTENSION_SDK.md`,
//! "Extension options"). An extension declares bounded typed options with defaults; the bootstrap's
//! `extensionOptions` overrides them per extension identity. A boolean option may gate the
//! extension's inline formats (`enabledBy`): a gated format that resolves to `false` stays in the
//! grammar but is not advertised for authoring. Options never change the grammar, so the schema
//! fingerprint is the same for every effective configuration.
use std::collections::BTreeMap;

use serde::Deserialize;
use serde_json::Value;

/// Bootstrap format version that admits options, overrides and `enabledBy`.
pub(super) const OPTIONS_BOOTSTRAP_VERSION: u32 = 11;
/// At most this many options per extension.
pub(super) const MAX_OPTIONS_PER_EXTENSION: usize = 16;
/// At most this many override entries per bootstrap.
pub(super) const MAX_OPTION_OVERRIDES: usize = 64;
/// At most this many values per enum option.
const MAX_ENUM_VALUES: usize = 16;
/// Bytes of one enum value.
const MAX_ENUM_VALUE_BYTES: usize = 64;
/// The JavaScript safe-integer range, so every value round-trips through the browser exactly.
const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(super) struct ExtensionOptionRecord {
    name: String,
    value_type: OptionTypeRecord,
    default: Value,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
enum OptionTypeRecord {
    Boolean,
    Integer { minimum: i64, maximum: i64 },
    Enum { values: Vec<String> },
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct OptionOverrideRecord {
    extension: OverrideIdRecord,
    values: Vec<OptionValueRecord>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct OverrideIdRecord {
    name: String,
    version: u32,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct OptionValueRecord {
    name: String,
    value: Value,
}

/// A rejected option configuration: the message names the declaration, and `declaration` is the
/// index of the extension in `extensions[]` when one is at fault.
#[cfg_attr(not(feature = "experimental-rich-content"), allow(dead_code))]
pub(super) struct OptionError {
    pub(super) message: String,
    pub(super) declaration: Option<usize>,
}

fn error(message: String, declaration: Option<usize>) -> OptionError {
    OptionError { message, declaration }
}

/// One extension's declared options and its gated behaviours, as read from the bootstrap.
pub(super) struct DeclaredOptions<'a> {
    /// `name@version`, for matching overrides.
    pub(super) id: String,
    pub(super) options: &'a [ExtensionOptionRecord],
    /// `enabledBy` of each inline format, in declaration order.
    pub(super) gates: Vec<Option<&'a str>>,
}

/// Effective options of one extension (name order) and which of its formats are advertised.
pub(super) struct ResolvedOptions {
    pub(super) values: BTreeMap<String, Value>,
    pub(super) retained: Vec<bool>,
}

fn admitted(value_type: &OptionTypeRecord, value: &Value) -> bool {
    match value_type {
        OptionTypeRecord::Boolean => value.is_boolean(),
        OptionTypeRecord::Integer { minimum, maximum } => {
            value.as_i64().is_some_and(|value| value >= *minimum && value <= *maximum)
        }
        OptionTypeRecord::Enum { values } => {
            value.as_str().is_some_and(|value| values.iter().any(|allowed| allowed == value))
        }
    }
}

fn check_declaration(index: usize, option: &ExtensionOptionRecord) -> Result<(), OptionError> {
    let at = |detail: &str| {
        error(
            format!("extension declaration {index} option {:?} {detail}", option.name),
            Some(index),
        )
    };
    if breditor_core::identity::QualifiedName::try_new(option.name.clone()).is_err() {
        return Err(at("is not a qualified name"));
    }
    match &option.value_type {
        OptionTypeRecord::Boolean => {}
        OptionTypeRecord::Integer { minimum, maximum } => {
            if minimum > maximum || *minimum < -MAX_SAFE_INTEGER || *maximum > MAX_SAFE_INTEGER {
                return Err(at("has integer bounds outside the safe range or reversed"));
            }
        }
        OptionTypeRecord::Enum { values } => {
            let valid = |value: &String| {
                !value.is_empty()
                    && value.len() <= MAX_ENUM_VALUE_BYTES
                    && !value.chars().any(char::is_control)
            };
            let mut sorted: Vec<&String> = values.iter().collect();
            sorted.sort();
            sorted.dedup();
            if values.is_empty()
                || values.len() > MAX_ENUM_VALUES
                || sorted.len() != values.len()
                || !values.iter().all(valid)
            {
                return Err(at(
                    "needs 1 to 16 distinct enum values of 1 to 64 bytes without control characters",
                ));
            }
        }
    }
    if !admitted(&option.value_type, &option.default) {
        return Err(at("has a default outside its type"));
    }
    Ok(())
}

/// Validate every declaration and override and resolve each extension's effective options.
/// `declared[i]` is extension declaration `i`; the result is in the same order.
pub(super) fn resolve(
    declared: &[DeclaredOptions<'_>],
    overrides: &[OptionOverrideRecord],
) -> Result<Vec<ResolvedOptions>, OptionError> {
    if overrides.len() > MAX_OPTION_OVERRIDES {
        return Err(error(
            format!("extensionOptions has more than {MAX_OPTION_OVERRIDES} entries"),
            None,
        ));
    }
    let mut resolved = defaults(declared)?;
    let mut seen = Vec::<String>::new();
    for (entry, record) in overrides.iter().enumerate() {
        let id = format!("{}@{}", record.extension.name, record.extension.version);
        let Some(index) = declared.iter().position(|extension| extension.id == id) else {
            return Err(error(
                format!("extensionOptions[{entry}] names {id}, which is not declared"),
                None,
            ));
        };
        if seen.contains(&id) {
            return Err(error(
                format!("extensionOptions[{entry}] overrides {id} a second time"),
                Some(index),
            ));
        }
        seen.push(id.clone());
        let mut named = Vec::<&str>::new();
        for value in &record.values {
            let Some(option) =
                declared[index].options.iter().find(|option| option.name == value.name)
            else {
                return Err(error(
                    format!(
                        "extensionOptions[{entry}] sets {:?}, which {id} does not declare",
                        value.name
                    ),
                    Some(index),
                ));
            };
            if named.contains(&value.name.as_str()) {
                return Err(error(
                    format!("extensionOptions[{entry}] sets {:?} twice", value.name),
                    Some(index),
                ));
            }
            named.push(&value.name);
            if !admitted(&option.value_type, &value.value) {
                return Err(error(
                    format!(
                        "extensionOptions[{entry}] value for {id} option {:?} is outside its type",
                        value.name
                    ),
                    Some(index),
                ));
            }
            resolved[index].values.insert(value.name.clone(), value.value.clone());
        }
    }
    gate(declared, &mut resolved)?;
    Ok(resolved)
}

/// Each declaration's checked options at their defaults.
fn defaults(declared: &[DeclaredOptions<'_>]) -> Result<Vec<ResolvedOptions>, OptionError> {
    let mut resolved = Vec::with_capacity(declared.len());
    for (index, extension) in declared.iter().enumerate() {
        if extension.options.len() > MAX_OPTIONS_PER_EXTENSION {
            return Err(error(
                format!(
                    "extension declaration {index} has more than {MAX_OPTIONS_PER_EXTENSION} options"
                ),
                Some(index),
            ));
        }
        let mut values = BTreeMap::new();
        for option in extension.options {
            check_declaration(index, option)?;
            if values.insert(option.name.clone(), option.default.clone()).is_some() {
                return Err(error(
                    format!(
                        "extension declaration {index} declares option {:?} twice",
                        option.name
                    ),
                    Some(index),
                ));
            }
        }
        resolved.push(ResolvedOptions { values, retained: Vec::new() });
    }
    Ok(resolved)
}

/// Resolve each format gate (`enabledBy`) against the effective values.
fn gate(
    declared: &[DeclaredOptions<'_>],
    resolved: &mut [ResolvedOptions],
) -> Result<(), OptionError> {
    for (index, extension) in declared.iter().enumerate() {
        let mut retained = Vec::with_capacity(extension.gates.len());
        for gate in &extension.gates {
            retained.push(match gate {
                None => true,
                Some(name) => {
                    let boolean = extension.options.iter().any(|option| {
                        option.name == *name && matches!(option.value_type, OptionTypeRecord::Boolean)
                    });
                    if !boolean {
                        return Err(error(
                            format!(
                                "extension declaration {index} gates a format by {name:?}, which is not one of its boolean options"
                            ),
                            Some(index),
                        ));
                    }
                    resolved[index].values.get(*name) == Some(&Value::Bool(true))
                }
            });
        }
        resolved[index].retained = retained;
    }
    Ok(())
}
