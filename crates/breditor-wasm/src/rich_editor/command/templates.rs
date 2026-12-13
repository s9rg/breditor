//! Rich V6 merge fields and template slots (slice 19): strict records, Rust-owned actions.
//!
//! `insertMergeField {selection, name, label, default}` and `setMergeField` (same record)
//! replace a text range by one field unit (`default` is `null` or a plain string);
//! `wrapTemplateSlot {first, last, wrapper, name, label, required}` wraps a direct sibling
//! range; `setTemplateSlot {slot, name, label, required}` changes one;
//! `unwrapTemplateSlot {slot}` removes one. Every record rejects unknown and missing fields;
//! non-V6 owners refuse natively.
use super::support::{checked, nullable};
use crate::{
    BreditorError,
    rich_editor::{error, selection::SelectionRecord},
};
use breditor_core::rich_content::{BlockId, RichLocalOutcome, RichLocalSession, RichLocalSnapshot};
use serde::Deserialize;

/// A record is a JSON object: serde would also take a struct as an array of its fields.
fn decode<'a, T: serde::Deserialize<'a>>(input: &'a str) -> Result<T, BreditorError> {
    if input.trim_start().starts_with('[') {
        return Err(error::rejected("breditor_rich.command_json"));
    }
    super::support::decode(input)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FieldRecord {
    selection: SelectionRecord,
    name: String,
    label: String,
    #[serde(deserialize_with = "nullable")]
    default: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WrapRecord {
    first: String,
    last: String,
    wrapper: String,
    name: String,
    label: String,
    required: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SetRecord {
    slot: String,
    name: String,
    label: String,
    required: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct UnwrapRecord {
    slot: String,
}

pub(super) fn insert_field(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: FieldRecord = decode(input)?;
    owner
        .insert_merge_field(
            observation,
            &record.selection.into_kind()?,
            &record.name,
            &record.label,
            record.default.as_deref(),
        )
        .map_err(|value| error::session(&value))
}

pub(super) fn set_field(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: FieldRecord = decode(input)?;
    owner
        .set_merge_field(
            observation,
            &record.selection.into_kind()?,
            &record.name,
            &record.label,
            record.default.as_deref(),
        )
        .map_err(|value| error::session(&value))
}

pub(super) fn wrap(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: WrapRecord = decode(input)?;
    let first = checked(BlockId::try_new(record.first))?;
    let last = checked(BlockId::try_new(record.last))?;
    let wrapper = checked(BlockId::try_new(record.wrapper))?;
    owner
        .wrap_template_slot(
            observation,
            &first,
            &last,
            &wrapper,
            &record.name,
            &record.label,
            record.required,
        )
        .map_err(|value| error::session(&value))
}

pub(super) fn set(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: SetRecord = decode(input)?;
    let slot = checked(BlockId::try_new(record.slot))?;
    owner
        .set_template_slot(observation, &slot, &record.name, &record.label, record.required)
        .map_err(|value| error::session(&value))
}

pub(super) fn unwrap(
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    let record: UnwrapRecord = decode(input)?;
    let slot = checked(BlockId::try_new(record.slot))?;
    owner.unwrap_template_slot(observation, &slot).map_err(|value| error::session(&value))
}

#[cfg(test)]
mod tests {
    use super::{FieldRecord, UnwrapRecord, decode};

    #[test]
    fn records_are_objects_with_every_field() {
        assert!(decode::<UnwrapRecord>(r#"{"slot":"s"}"#).is_ok());
        assert!(decode::<UnwrapRecord>(r#" ["s"]"#).is_err());
        let selection = r#"{"kind":"node","block":"p"}"#;
        let record = |default: &str| {
            format!(r#"{{"selection":{selection},"name":"n","label":"N"{default}}}"#)
        };
        assert!(decode::<FieldRecord>(&record(r#","default":null"#)).is_ok());
        assert!(decode::<FieldRecord>(&record(r#","default":"x""#)).is_ok());
        assert!(decode::<FieldRecord>(&record("")).is_err());
    }
}
