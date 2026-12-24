//! A lock-free, in-memory view of a held log's retained size for operator monitoring.
//!
//! The log publishes its figures with two relaxed atomic stores whenever it is checked ready
//! (before every append, read cut and capacity report) and after every append and recovery, so
//! a reader never takes the room lock. The figures are those of the log's last operation: a
//! room that is idle after a maintenance step reports the value from before that step until its
//! next operation.
use super::{Log, MAX_RECORDS};
use std::sync::{
    Arc,
    atomic::{AtomicU64, Ordering::Relaxed},
};

/// Retained size of one room log at its last operation.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct LogUsage {
    /// Records the log holds against its record bound: every record of an original log, or
    /// every record since the current segment began for a generation log.
    pub records_retained: u64,
    /// Additional records before the log's lifetime record bound (the `retained` allowance of
    /// the owner's storage capacity report).
    pub records_remaining: u64,
    /// On-disk bytes held by the active write-ahead log and every retained closed generation.
    pub retained_bytes: u64,
}

/// A cloneable reader of one room log's [`LogUsage`]; it never locks the room.
#[derive(Clone, Debug, Default)]
pub struct LogUsageHandle(Arc<Cell>);

#[derive(Debug, Default)]
struct Cell {
    records_retained: AtomicU64,
    records_remaining: AtomicU64,
    retained_bytes: AtomicU64,
}

impl LogUsageHandle {
    /// The figures the log published at its last operation.
    #[must_use]
    pub fn read(&self) -> LogUsage {
        LogUsage {
            records_retained: self.0.records_retained.load(Relaxed),
            records_remaining: self.0.records_remaining.load(Relaxed),
            retained_bytes: self.0.retained_bytes.load(Relaxed),
        }
    }
}

impl Log {
    /// The live reader of this log's published usage.
    pub(crate) fn usage(&self) -> LogUsageHandle {
        self.usage.clone()
    }
    /// Publish the current in-memory figures. No file system access.
    pub(super) fn publish_usage(&self) {
        let (retained, remaining, bytes) = match &self.generations {
            Some(state) => {
                let active = self.next.saturating_sub(state.active_first());
                let slots = u64::try_from(state.remaining_rotation_slots()).unwrap_or(u64::MAX);
                (
                    self.next.saturating_sub(state.segment_first()),
                    MAX_RECORDS
                        .saturating_sub(active)
                        .saturating_add(slots.saturating_mul(MAX_RECORDS)),
                    state.closed_bytes().saturating_add(self.bytes),
                )
            }
            None => (self.next, MAX_RECORDS.saturating_sub(self.next), self.bytes),
        };
        self.usage.0.records_retained.store(retained, Relaxed);
        self.usage.0.records_remaining.store(remaining, Relaxed);
        self.usage.0.retained_bytes.store(bytes, Relaxed);
    }
}
