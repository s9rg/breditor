//! Strict bounded `breditor/relay-operations` V1 host configuration. Both capabilities are off
//! unless named, and asset retention reports only unless it explicitly selects `delete`. `limits`
//! (single-room `serve` only) holds the per-address and per-socket abuse limits, with the
//! document API's keys, defaults and ranges; absent keys take their defaults.
use crate::{
    Error, Result,
    assets::{AssetRetentionPolicy, MAX_ASSET_RETENTION_DELETIONS, MAX_ASSET_RETENTION_PINS},
    event_log::{MAX_EVENT_LOG_FILE_BYTES, MAX_EVENT_LOG_FILES, MIN_EVENT_LOG_FILE_BYTES},
};
use serde::Deserialize;
use std::{collections::BTreeSet, path::PathBuf, time::Duration};

/// Default per-file event log size: 16 MiB.
pub const DEFAULT_EVENT_LOG_FILE_BYTES: u64 = 16 * 1024 * 1024;
/// Default event log file count including the active file: at most 128 MiB on disk.
pub const DEFAULT_EVENT_LOG_FILES: usize = 8;
/// Smallest configurable grace: well above the upload body deadline plus raster admission.
pub const MIN_ASSET_RETENTION_GRACE_SECONDS: u64 = 60 * 60;
/// Smallest configurable interval between live sweeps.
pub const MIN_ASSET_RETENTION_INTERVAL_SECONDS: u64 = 60;
/// Default interval between live sweeps: one day.
pub const DEFAULT_ASSET_RETENTION_INTERVAL_SECONDS: u64 = 24 * 60 * 60;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Raw {
    format: String,
    format_version: u32,
    #[serde(default)]
    event_log: Option<RawEventLog>,
    #[serde(default)]
    asset_retention: Option<RawAssetRetention>,
    #[serde(default)]
    limits: Option<super::abuse::RawAddressLimits>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RawEventLog {
    path: String,
    max_file_bytes: Option<u64>,
    max_files: Option<usize>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RawAssetRetention {
    mode: Option<String>,
    grace_seconds: Option<u64>,
    interval_seconds: Option<u64>,
    max_deletions_per_sweep: Option<usize>,
    #[serde(default)]
    pinned_assets: Vec<String>,
}

/// Rotating operational event log selection.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EventLogConfiguration {
    /// Active file path; rotated files are `PATH.1` .. `PATH.(max_files - 1)`.
    pub path: PathBuf,
    /// Per-file byte bound.
    pub max_file_bytes: u64,
    /// File count bound including the active file.
    pub max_files: usize,
}

/// Live asset retention selection.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AssetRetentionConfiguration {
    /// Policy applied by each sweep.
    pub policy: AssetRetentionPolicy,
    /// Delay before the first sweep and between sweeps.
    pub interval: Duration,
}

/// Complete validated operations configuration.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct RelayOperationsConfiguration {
    /// Absent: events stay on standard output only.
    pub event_log: Option<EventLogConfiguration>,
    /// Absent: no sweep runs and no asset is ever removed.
    pub asset_retention: Option<AssetRetentionConfiguration>,
    /// `limits`: the single-room relay's per-address and per-socket limits (every key defaults,
    /// as in the document API's `limits`). `serve-documents` takes these from its document API
    /// configuration and refuses them here.
    pub limits: super::ConnectionLimits,
    /// Whether `limits` was given.
    pub limits_configured: bool,
}

impl RelayOperationsConfiguration {
    /// Parse and validate one bounded JSON document.
    /// # Errors
    /// Rejects unknown fields, other formats/versions and out-of-range values.
    pub fn from_json(json: &str) -> Result<Self> {
        let raw: Raw = serde_json::from_str(json)?;
        if raw.format != "breditor/relay-operations" || raw.format_version != 1 {
            return Err(Error::Contract("relay operations configuration format"));
        }
        let event_log = raw
            .event_log
            .map(|log| {
                let max_file_bytes = log.max_file_bytes.unwrap_or(DEFAULT_EVENT_LOG_FILE_BYTES);
                let max_files = log.max_files.unwrap_or(DEFAULT_EVENT_LOG_FILES);
                if log.path.is_empty()
                    || !(MIN_EVENT_LOG_FILE_BYTES..=MAX_EVENT_LOG_FILE_BYTES)
                        .contains(&max_file_bytes)
                    || !(1..=MAX_EVENT_LOG_FILES).contains(&max_files)
                {
                    return Err(Error::Contract("relay event log configuration"));
                }
                Ok(EventLogConfiguration {
                    path: PathBuf::from(log.path),
                    max_file_bytes,
                    max_files,
                })
            })
            .transpose()?;
        let asset_retention = raw.asset_retention.map(Self::asset_retention).transpose()?;
        let limits_configured = raw.limits.is_some();
        let limits = super::ConnectionLimits::from_raw(&raw.limits.unwrap_or_default())?;
        Ok(Self { event_log, asset_retention, limits, limits_configured })
    }

    fn asset_retention(raw: RawAssetRetention) -> Result<AssetRetentionConfiguration> {
        let defaults = AssetRetentionPolicy::default();
        let delete = match raw.mode.as_deref() {
            None | Some("report") => false,
            Some("delete") => true,
            Some(_) => return Err(Error::Contract("asset retention mode")),
        };
        let grace = raw.grace_seconds.unwrap_or(defaults.grace.as_secs());
        let interval = raw.interval_seconds.unwrap_or(DEFAULT_ASSET_RETENTION_INTERVAL_SECONDS);
        let max_deletions = raw.max_deletions_per_sweep.unwrap_or(defaults.max_deletions);
        if grace < MIN_ASSET_RETENTION_GRACE_SECONDS
            || interval < MIN_ASSET_RETENTION_INTERVAL_SECONDS
            || max_deletions == 0
            || max_deletions > MAX_ASSET_RETENTION_DELETIONS
            || raw.pinned_assets.len() > MAX_ASSET_RETENTION_PINS
        {
            return Err(Error::Contract("asset retention configuration bounds"));
        }
        let policy = AssetRetentionPolicy {
            delete,
            grace: Duration::from_secs(grace),
            max_deletions,
            pinned: raw.pinned_assets.into_iter().collect::<BTreeSet<_>>(),
        };
        policy.validate()?;
        Ok(AssetRetentionConfiguration { policy, interval: Duration::from_secs(interval) })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn defaults_are_off_or_report_only_and_bounds_refuse() {
        let empty = json!({"format":"breditor/relay-operations","formatVersion":1}).to_string();
        assert_eq!(
            RelayOperationsConfiguration::from_json(&empty).ok(),
            Some(RelayOperationsConfiguration::default())
        );
        let report = json!({
            "format":"breditor/relay-operations","formatVersion":1,
            "eventLog":{"path":"events.log"},"assetRetention":{}
        })
        .to_string();
        let parsed = RelayOperationsConfiguration::from_json(&report).ok();
        let retention = parsed.as_ref().and_then(|c| c.asset_retention.clone());
        assert_eq!(
            retention.map(|r| (r.policy.delete, r.policy.grace.as_secs(), r.interval.as_secs())),
            Some((false, 30 * 24 * 60 * 60, 24 * 60 * 60))
        );
        assert_eq!(
            parsed.and_then(|c| c.event_log).map(|l| (l.max_file_bytes, l.max_files)),
            Some((16 * 1024 * 1024, 8))
        );
        for invalid in [
            json!({"format":"breditor/relay-operations","formatVersion":2}),
            json!({"format":"breditor/relay-operations","formatVersion":1,"extra":true}),
            json!({"format":"breditor/relay-operations","formatVersion":1,
                "assetRetention":{"mode":"purge"}}),
            json!({"format":"breditor/relay-operations","formatVersion":1,
                "assetRetention":{"graceSeconds":59}}),
            json!({"format":"breditor/relay-operations","formatVersion":1,
                "assetRetention":{"intervalSeconds":1}}),
            json!({"format":"breditor/relay-operations","formatVersion":1,
                "assetRetention":{"maxDeletionsPerSweep":0}}),
            json!({"format":"breditor/relay-operations","formatVersion":1,
                "assetRetention":{"pinnedAssets":["not-canonical"]}}),
            json!({"format":"breditor/relay-operations","formatVersion":1,
                "eventLog":{"path":"e.log","maxFiles":0}}),
            json!({"format":"breditor/relay-operations","formatVersion":1,
                "eventLog":{"path":"e.log","maxFileBytes":10}}),
        ] {
            assert!(RelayOperationsConfiguration::from_json(&invalid.to_string()).is_err());
        }
    }
}
