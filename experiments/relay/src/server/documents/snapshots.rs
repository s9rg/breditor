//! `automatic-version-snapshots-on-change@1`: an opt-in, off-hot-path room observer that publishes
//! the exact current content to the room's immutable version catalog after accepted changes.
//!
//! The observer subscribes to the same coalesced change channel as sockets and webhooks. It counts
//! durably accepted document writer groups (not notifications), so presence, review and catalog
//! traffic never trigger a snapshot. A snapshot is due when either configured trigger fires:
//!
//! - `afterChanges`: at least N groups were accepted since the last snapshot decision;
//! - `afterSeconds`: T seconds passed since the first group accepted after that decision. During
//!   continuous editing this yields at most one snapshot per T seconds; an idle room yields none.
//!
//! Debounce: nothing is published while no group was accepted since the last decision, and a
//! snapshot whose content equals the newest catalog version is skipped. Every snapshot goes
//! through the ordinary publication path as the configured service principal (current Editor
//! grant, native source proof, publication asset check and the catalog's 1,024-version /
//! 64 MiB budgets). A refusal (catalog not enabled, service access revoked, budget exhausted)
//! appends nothing, is counted, and resets the trigger window, so a full catalog is retried at
//! most once per window rather than on every change.
//!
//! Restart: the trigger baseline is recovered from durable log order, not process memory. It is
//! the number of accepted groups the newest automatic snapshot covers (the service principal's
//! newest catalog version named [`SNAPSHOT_NAME`]); without one it is the count when the catalog
//! was enabled, and with no catalog the room's current count. Groups accepted after that point
//! and before a restart stay pending: the count threshold still counts them, and the time window
//! restarts at server start, so unsaved changes are snapshotted at most `afterSeconds` after a
//! restart even when no new edit arrives. Only appended snapshots are durable decisions: a due
//! decision that was skipped as identical or refused is decided once more after a restart, which
//! appends nothing new unless the content differs. Removing `versions.automaticSnapshots` and
//! restarting stops new automatic entries; retained snapshots are immutable and never altered.
use super::{super::Host, DocumentServerClock, HttpRasterStore};
use crate::{DocumentVersionAdmission, Error, Result};
use std::sync::{
    Arc,
    atomic::{AtomicBool, AtomicU64, Ordering::Relaxed},
};
use std::time::Duration;
use tokio::{sync::watch, time::Instant};

/// Catalog name of every automatic snapshot.
pub(super) const SNAPSHOT_NAME: &str = "Automatic snapshot";

/// Compiled `versions.automaticSnapshots` triggers; at least one is present.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Policy {
    pub(super) after_changes: Option<u64>,
    pub(super) after_millis: Option<u64>,
}
impl Policy {
    /// Whether a snapshot is due with `accepted` groups since the last decision, the first of them
    /// accepted `elapsed` ago. Never due without an accepted group.
    pub(super) fn due(self, accepted: u64, elapsed: Duration) -> bool {
        accepted > 0
            && (self.after_changes.is_some_and(|n| accepted >= n)
                || self.after_millis.is_some_and(|ms| elapsed >= Duration::from_millis(ms)))
    }
}

/// Outcome counters across every room of one server (monotonic, process lifetime).
#[derive(Default)]
pub(super) struct Counters {
    published: AtomicU64,
    identical: AtomicU64,
    refused: AtomicU64,
}
/// Automatic snapshot outcomes so far, from [`super::DocumentServer::automatic_snapshot_counters`].
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct AutomaticSnapshotCounters {
    /// Snapshots appended to a catalog.
    pub published: u64,
    /// Due snapshots skipped because the newest catalog version already holds the content.
    pub identical: u64,
    /// Due snapshots refused without appending (catalog off, no Editor grant, budget, storage).
    pub refused: u64,
}
impl Counters {
    pub(super) fn read(&self) -> AutomaticSnapshotCounters {
        AutomaticSnapshotCounters {
            published: self.published.load(Relaxed),
            identical: self.identical.load(Relaxed),
            refused: self.refused.load(Relaxed),
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Outcome {
    Published,
    Identical,
}
/// One serialized room transaction: read the accepted-group count and publish the current content
/// as the service principal unless the newest version already holds it. Returns the count the
/// decision covered, or `None` when it was refused.
///
/// The outcome is counted inside the transaction, so a reader of the room (the catalog, through
/// its own transaction) never sees a snapshot that the counters do not include yet. A refusal is
/// counted here only when the closure decided nothing: a post-transaction check can still fail
/// after a durable append, which was counted as published already.
async fn snapshot(
    host: &Host,
    principal: String,
    clock: &DocumentServerClock,
    counters: &Arc<Counters>,
) -> Option<u64> {
    let created_at = clock().to_string();
    let assets = HttpRasterStore::of(host);
    let decided = Arc::new(AtomicBool::new(false));
    let (inside, recorded, quota) = (counters.clone(), decided.clone(), host.quota.clone());
    let result = host
        .transaction(move |room| {
            let accepted = room.accepted_document_groups()?;
            let outcome = if room.newest_document_version_matches_current(&principal)? {
                Outcome::Identical
            } else {
                let admission =
                    HttpRasterStore::with_packet_asset_check(assets.as_ref(), |check| {
                        room.publish_current_document_version(
                            &principal,
                            SNAPSHOT_NAME,
                            &created_at,
                            check,
                        )
                    })?;
                match admission {
                    DocumentVersionAdmission::Durable(_) => {
                        // Re-measure the appended snapshot before anyone can observe it.
                        if let Some(quota) = &quota {
                            quota.log_written();
                        }
                        Outcome::Published
                    }
                    // The room's own accepted replica cannot lack its own dependencies.
                    DocumentVersionAdmission::Pending { .. } => return Err(Error::NeedsRecovery),
                }
            };
            match outcome {
                Outcome::Published => inside.published.fetch_add(1, Relaxed),
                Outcome::Identical => inside.identical.fetch_add(1, Relaxed),
            };
            recorded.store(true, Relaxed);
            Ok((accepted, outcome))
        })
        .await;
    let Ok((accepted, outcome)) = result else {
        if !decided.load(Relaxed) {
            counters.refused.fetch_add(1, Relaxed);
        }
        return None;
    };
    if outcome == Outcome::Published {
        host.notify_document_versions();
    }
    Some(accepted)
}
async fn accepted(host: &Host) -> Result<u64> {
    host.transaction(|room| room.accepted_document_groups()).await
}
/// The recovered baseline and the current count: groups covered by the newest automatic snapshot
/// (or catalog enabling) in durable order, or the current count without a catalog.
async fn recovered(host: &Host, principal: String) -> Result<(u64, u64)> {
    host.transaction(move |room| {
        let now = room.accepted_document_groups()?;
        let covered = room.document_groups_covered_by_newest_version(&principal, SNAPSHOT_NAME)?;
        Ok((covered.unwrap_or(now).min(now), now))
    })
    .await
}

/// Watch one room until `stop`; see the module documentation for the trigger rules.
pub(super) fn spawn(
    host: Host,
    principal: String,
    policy: Policy,
    clock: DocumentServerClock,
    counters: Arc<Counters>,
    mut stop: watch::Receiver<bool>,
) {
    tokio::spawn(async move {
        let mut changed = host.changed.subscribe();
        let Ok((mut baseline, now)) = recovered(&host, principal.clone()).await else { return };
        // When the first group after `baseline` was seen; `None` while nothing is pending. Groups
        // left pending across a restart start their window at server start.
        let mut first: Option<Instant> = (now > baseline).then(Instant::now);
        // A restart with enough pending groups is due at once under the count threshold.
        let mut due_now = policy.after_changes.is_some_and(|n| now - baseline >= n);
        loop {
            let deadline =
                first.zip(policy.after_millis).map(|(at, ms)| at + Duration::from_millis(ms));
            tokio::select! {
                _ = stop.changed() => break,
                () = std::future::ready(()), if due_now => {}
                update = changed.changed() => {
                    if update.is_err() { break; }
                    changed.borrow_and_update();
                    let Ok(now) = accepted(&host).await else { continue };
                    if now <= baseline { continue; }
                    let since = *first.get_or_insert_with(Instant::now);
                    if !policy.due(now - baseline, since.elapsed()) { continue; }
                }
                () = tokio::time::sleep_until(deadline.unwrap_or_else(Instant::now)),
                    if deadline.is_some() => {}
            }
            due_now = false;
            if *stop.borrow() {
                break;
            }
            baseline = match snapshot(&host, principal.clone(), &clock, &counters).await {
                Some(at) => at,
                None => accepted(&host).await.unwrap_or(baseline),
            };
            first = None;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::Policy;
    use std::time::Duration;

    #[test]
    fn triggers_need_an_accepted_group_and_fire_on_either_threshold() {
        let both = Policy { after_changes: Some(3), after_millis: Some(2_000) };
        assert!(!both.due(0, Duration::from_secs(3600)), "no change, no snapshot");
        assert!(!both.due(2, Duration::from_millis(1_999)));
        assert!(both.due(3, Duration::ZERO), "count threshold");
        assert!(both.due(1, Duration::from_millis(2_000)), "time threshold");
        let count = Policy { after_changes: Some(1), after_millis: None };
        assert!(count.due(1, Duration::ZERO) && !count.due(0, Duration::MAX));
        let time = Policy { after_changes: None, after_millis: Some(1_000) };
        assert!(!time.due(10_000, Duration::from_millis(999)));
        assert!(time.due(1, Duration::from_secs(1)));
    }
}
