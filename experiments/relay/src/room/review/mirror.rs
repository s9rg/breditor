//! The review session a confined room mirror keeps, so it can rehearse `reviewSubmit` comment
//! frames and recovered-discussion thread lookups before the relay decodes them.
use super::{ReviewLease, ReviewSource, ReviewState, Room, SERVER_ACTOR, checkpoint::ReviewFamily};
use crate::Result;
use breditor_collab_feasibility::{
    review::{
        ReviewAccess, ReviewActorId, ReviewActorPolicy, ReviewPrincipalId, ReviewSession,
        ReviewThreadId,
    },
    rich_replica::{DocumentReviewBatchPreparation, RichReplica},
};
use serde::{Deserialize, Serialize};

/// A served room's exact review session, as a mirror restores it.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct MirrorReviewSeed {
    owner: String,
    family: ReviewFamily,
    history: String,
    batches: usize,
}

/// A room's review session with no storage, roles, writers or leases.
pub(crate) struct MirrorReview {
    session: ReviewSession,
    /// Accepted comment batches, so the mirror's version follows each admission.
    batches: usize,
}

/// The review part of a mirror's version: the session's history family and its accepted batch
/// count. A sealed generation or an admitted batch changes it.
fn marker(session: &ReviewSession, batches: usize) -> String {
    let family = if session.has_continued_history() {
        "continued"
    } else if session.has_segmented_history() {
        "segmented"
    } else {
        "original"
    };
    format!("review:{family}:{batches}")
}

impl MirrorReview {
    /// Restore a served room's review session against the mirror's restored replica.
    pub(crate) fn restore(replica: &RichReplica, seed: &MirrorReviewSeed) -> Result<Self> {
        // The relay's own receiver policy; see `Room::review_receiver_policy`.
        let policy = ReviewActorPolicy {
            actor: ReviewActorId::try_new(SERVER_ACTOR)?,
            principal: ReviewPrincipalId::try_new(&seed.owner)?,
            access: ReviewAccess::ReadOnly,
        };
        let session = seed.family.restore(replica, policy, &seed.history)?;
        Ok(Self { session, batches: seed.batches })
    }

    pub(crate) fn marker(&self) -> String {
        marker(&self.session, self.batches)
    }

    /// The restored session, as accepted-history comparisons read it.
    pub(crate) fn session(&self) -> &ReviewSession {
        &self.session
    }

    /// Prepare one comment frame from `source` as review admission does, and adopt it if it
    /// prepared.
    pub(crate) fn admit(
        &mut self,
        replica: &RichReplica,
        source: &ReviewSource,
        frame: &str,
    ) -> Result<()> {
        let prepared = replica.prepare_review_batch_guarded(
            &replica.observe()?,
            &self.session,
            &self.session.observe(),
            &source.policy(),
            frame,
        )?;
        if let DocumentReviewBatchPreparation::Prepared(prepared) = prepared {
            replica.commit_review_batch(&mut self.session, *prepared)?;
            self.batches += 1;
        }
        Ok(())
    }

    /// Read one thread's native birth, as a recovered-discussion link check does.
    pub(crate) fn read_birth(&self, thread: &ReviewThreadId) -> Result<()> {
        self.session.read_thread_birth(&self.session.observe(), thread)?;
        Ok(())
    }
}

impl ReviewState {
    pub(in crate::room) fn mirror_marker(&self) -> String {
        marker(&self.session, self.batches.len())
    }

    pub(in crate::room) fn mirror_seed(&self, owner: &str) -> Result<MirrorReviewSeed> {
        let (family, history) = ReviewFamily::capture(&self.session)?;
        Ok(MirrorReviewSeed { owner: owner.into(), family, history, batches: self.batches.len() })
    }

    pub(in crate::room) fn into_mirror(self) -> MirrorReview {
        MirrorReview { session: self.session, batches: self.batches.len() }
    }
}

impl Room {
    /// The authenticated source a confined mirror needs to rehearse a comment frame from `lease`,
    /// or `None` when review admission refuses before it decodes the frame.
    pub(crate) fn review_rehearsal_source(
        &self,
        principal: &str,
        lease: &ReviewLease,
    ) -> Option<ReviewSource> {
        self.validate_review_lease(principal, lease).ok()?;
        self.review_source(principal, &lease.actor).ok()
    }
}
