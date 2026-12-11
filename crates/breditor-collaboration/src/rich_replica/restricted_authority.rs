//! Room-authority restricted editing: the same pure `RichRestrictedPolicy::admits(before, after)`
//! a local owner applies to its own candidates, evaluated by a relay or server against a prepared
//! incoming writer group before it is accepted.
//!
//! The policy stays outside the frozen grammar and never enters the causal document, a journal or
//! a checkpoint: an authority keeps it as its own room state (for example per principal), reads it
//! at admission time, and refuses the whole group when the candidate changes protected content.
//! Because admission is serialized with the room's accepted operations, a policy read at admission
//! time is ordered with every accepted group. The admission test itself is
//! `PreparedWriterGroup::admitted_by_restricted_policy`.

use breditor_core::rich_content::{BlockId, RichRestrictedPolicy};

use crate::Error;

/// Largest accepted policy JSON.
pub const MAX_RESTRICTED_POLICY_BYTES: usize = 1024 * 1024;

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct PolicyRecord {
    format: String,
    #[serde(rename = "formatVersion")]
    format_version: u8,
    editable: Vec<String>,
    /// V6 inline editable exceptions named by range id (omitted when there are none).
    #[serde(default)]
    ranges: Vec<String>,
}

/// Parse `null` or `{"format":"breditor/rich-restricted-policy","formatVersion":1,"editable":[...]}`.
/// # Errors
/// Rejects oversized, malformed or over-bounded policies.
pub fn restricted_policy_from_json(input: &str) -> Result<Option<RichRestrictedPolicy>, Error> {
    if input.len() > MAX_RESTRICTED_POLICY_BYTES {
        return Err(Error::Limit("restricted editing policy bytes"));
    }
    let record: Option<PolicyRecord> =
        serde_json::from_str(input).map_err(|_| Error::Contract("restricted editing policy"))?;
    record
        .map(|record| {
            if record.format != "breditor/rich-restricted-policy" || record.format_version != 1 {
                return Err(Error::Contract("restricted editing policy"));
            }
            let ids = record
                .editable
                .into_iter()
                .map(BlockId::try_new)
                .collect::<Result<Vec<_>, _>>()
                .map_err(|_| Error::Contract("restricted editing policy"))?;
            let ranges = record
                .ranges
                .into_iter()
                .map(breditor_core::rich_content::RangeId::try_new)
                .collect::<Result<Vec<_>, _>>()
                .map_err(|_| Error::Contract("restricted editing policy"))?;
            RichRestrictedPolicy::try_new(ids)
                .and_then(|policy| policy.with_ranges(ranges))
                .map_err(|_| Error::Limit("restricted editing regions"))
        })
        .transpose()
}

/// Canonical JSON of a policy (editable ids in stable order), the inverse of
/// [`restricted_policy_from_json`].
#[must_use]
pub fn restricted_policy_json(policy: &RichRestrictedPolicy) -> String {
    let editable: Vec<&str> = policy.editable().map(BlockId::as_str).collect();
    let ranges: Vec<&str> =
        policy.ranges().map(breditor_core::rich_content::RangeId::as_str).collect();
    let mut value = serde_json::json!({"format":"breditor/rich-restricted-policy","formatVersion":1,"editable":editable});
    // Older policies stay byte-exact: V6 ranges are written only when present.
    if !ranges.is_empty() {
        value["ranges"] = serde_json::json!(ranges);
    }
    value.to_string()
}
