//! Staged authenticated-origin admission; persistence/lease policy belongs to the reference relay.
use super::{
    super::{RichReplica, SharedObservation, retained_asset_references::read_causal_asset_span},
    WriterDependency,
    frame::{self, GroupKind},
    version::Version,
};
use crate::Error;
use breditor_core::rich_content::RichAssetReference;
use loro::{ContainerID, ContainerType, IdSpan, VersionVector};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
mod checkpoint_reviewed_history;
mod checkpoint_segmented_history;

/// Integrated operation identity suitable for a relay's later durable acknowledgement.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WriterReceipt {
    /// Author authorized by the host, not selected by the payload.
    pub writer: String,
    /// Atomic group start.
    pub from: String,
    /// Fully integrated atomic group end.
    pub through: String,
    /// Exact canonical author history through the integrated end.
    pub prefix_digest: String,
    /// Exact canonical operations in this action group.
    pub group_digest: String,
}
/// Outcome before any server append or publication. Pending groups must remain outside the owner.
pub enum WriterGroupPreparation {
    /// Full semantic admission succeeded on an exclusive, unpublished candidate.
    Prepared(Box<PreparedWriterGroup>),
    /// The exact group is already integrated; no extra history/publication is created.
    Duplicate(WriterReceipt),
    /// Required applied operations are missing. Retain only under a bounded relay pending budget.
    Pending {
        /// Canonical author identity.
        writer: String,
        /// Required exclusive ends, including an own-stream gap if present.
        missing: Vec<WriterDependency>,
    },
}
/// Exclusive staged result: persist before commit while holding the room's serialization lock.
///
/// The exact original observation fences publication. A host must never acknowledge this as
/// durable merely because preparation succeeded or a socket write completed.
pub struct PreparedWriterGroup {
    basis: SharedObservation,
    candidate: RichReplica,
    receipt: WriterReceipt,
}
impl PreparedWriterGroup {
    /// Exact recovery for a receiver explicitly selecting the search history family.
    /// # Errors
    /// Disabled search history, invalid retained state or the whole-save budget rejects.
    pub fn search_checkpoint(&self) -> Result<String, Error> {
        self.candidate.search_checkpoint()
    }
    /// Integrated writer range/lineage, before any durability claim.
    #[must_use]
    pub const fn receipt(&self) -> &WriterReceipt {
        &self.receipt
    }
    /// Image bindings written in this exact author's newly admitted group.
    ///
    /// Includes losing or invisible contributions from the group and excludes bindings
    /// carried only by its dependencies or earlier groups.
    /// # Errors
    /// Invalid or discontinuous causal metadata or existing read budgets reject.
    pub fn introduced_asset_references(&self) -> Result<Vec<RichAssetReference>, Error> {
        let writer = self.receipt.writer.parse().map_err(|_| Error::Offset)?;
        let from = self.receipt.from.parse().map_err(|_| Error::Offset)?;
        let through = self.receipt.through.parse().map_err(|_| Error::Offset)?;
        let mut references = BTreeSet::new();
        read_causal_asset_span(&self.candidate.doc, writer, from, through, &mut references)?;
        Ok(references.into_iter().collect())
    }
    /// Exact candidate journal to append/checkpoint durably before publication.
    /// # Errors
    /// Rejects existing journal budgets or serialization failures.
    pub fn checkpoint(&self) -> Result<String, Error> {
        self.candidate.checkpoint()
    }
    /// Exact grouped candidate recovery, explicitly separate from the original journal factory.
    /// # Errors
    /// Rejects disabled grouping or existing whole-envelope/resource limits.
    pub fn typing_checkpoint(&self) -> Result<String, Error> {
        self.candidate.typing_checkpoint()
    }
    /// Save a candidate whose server owner explicitly selected general semantic history.
    /// # Errors
    /// Wrong family or existing journal/resource budgets reject.
    pub fn general_checkpoint(&self) -> Result<String, Error> {
        self.candidate.general_checkpoint()
    }
    /// Save a candidate with both explicit general semantics and natural history.
    /// # Errors
    /// Wrong family or existing envelope/resource budgets reject.
    pub fn general_typing_checkpoint(&self) -> Result<String, Error> {
        self.candidate.general_typing_checkpoint()
    }
    /// Admitted candidate server catchup frame; preparation does not broadcast it.
    /// # Errors
    /// Rejects existing full-state frame budgets or engine encoding failures.
    pub fn update_frame(&self) -> Result<String, Error> {
        self.candidate.update_frame()
    }
    /// Whether this prepared group changes nothing `policy` protects, relative to `basis` (the
    /// accepted replica it was prepared against). Judges the materialized documents before and
    /// after the complete group with the same `RichRestrictedPolicy::admits` rule local owners
    /// use, so every command family, Undo/Redo and atomic mixed group is judged by its effect.
    /// Room authorities (relays, servers) call it before accepting a restricted writer's group.
    #[must_use]
    pub fn admitted_by_restricted_policy(
        &self,
        basis: &RichReplica,
        policy: &breditor_core::rich_content::RichRestrictedPolicy,
    ) -> bool {
        policy.admits(&basis.document, &self.candidate.document)
    }
    /// Exact admitted candidate document, with no access to mutate the staged owner.
    #[must_use]
    pub fn document_json(&self) -> &str {
        self.candidate.document_json()
    }
}
/// A group's standing against the owner before anything is staged.
enum Admissible {
    /// Pending or duplicate: nothing is staged.
    Settled(WriterGroupPreparation),
    /// A new complete group with every dependency applied, and the owner's applied version.
    Ready(Box<(frame::Checked, VersionVector)>),
}
/// One author's freshly computed canonical prefix digest at an integrated boundary.
///
/// Engine history below an integrated counter never changes, so the digest an admission
/// computed for its receipt is the exact digest of the same prefix when that author's next
/// group claims it as `previousDigest`. Every receipt still hashes its prefix fresh. The owner
/// keeps the latest one per author (derived, never journaled, rebuilt by every cold replay).
#[derive(Clone)]
pub(in crate::rich_replica) struct WriterPrefix {
    version: u32,
    through: i32,
    digest: String,
}
impl RichReplica {
    /// Canonical digest of `writer`'s history before `through`, reusing that author's last
    /// fresh receipt digest when it is for exactly this boundary and digest version.
    fn writer_prefix_digest(
        &self,
        version: Version,
        writer: u64,
        through: i32,
    ) -> Result<String, Error> {
        if let Some(prefix) = self.writer_prefix.get(&writer)
            && prefix.version == version.number()
            && prefix.through == through
        {
            return Ok(prefix.digest.clone());
        }
        version.operations(self, writer, 0, through)
    }
}
fn receipt(
    owner: &RichReplica,
    checked: &frame::Checked,
    version: Version,
) -> Result<WriterReceipt, Error> {
    Ok(WriterReceipt {
        writer: checked.frame.writer.clone(),
        from: checked.frame.from.clone(),
        through: checked.frame.through.clone(),
        prefix_digest: version.operations(owner, checked.writer, 0, checked.through)?,
        group_digest: checked.frame.group_digest.clone(),
    })
}
impl RichReplica {
    /// Stage one single-writer atomic group under a host-authenticated writer identity.
    ///
    /// Missing dependencies are not imported into live or staged history. This avoids a pending
    /// invalid group poisoning later admission of another author's valid dependencies.
    /// # Errors
    /// Rejects bindings, author/range forgery, divergent lineage, partial integration or invalid
    /// rich state atomically. The host separately authenticates accounts, roles and writer leases.
    pub fn prepare_writer_group(
        &self,
        authenticated_writer: &str,
        input: &str,
    ) -> Result<WriterGroupPreparation, Error> {
        self.prepare_writer_group_version(authenticated_writer, input, Version::Original)
    }
    /// Stage an explicitly version-two group with packing-independent causal lineage.
    ///
    /// Original entry points reject this format, and this entry point rejects the
    /// original format. Host authentication and durable publication remain mandatory.
    /// # Errors
    /// All original authority, dependency, fork, semantic and budget guards apply.
    pub fn prepare_writer_group_v2(
        &self,
        authenticated_writer: &str,
        input: &str,
    ) -> Result<WriterGroupPreparation, Error> {
        self.prepare_writer_group_version(authenticated_writer, input, Version::Atomic)
    }
    fn prepare_writer_group_version(
        &self,
        authenticated_writer: &str,
        input: &str,
        version: Version,
    ) -> Result<WriterGroupPreparation, Error> {
        let (checked, before) = match self.admissible(authenticated_writer, input, version)? {
            Admissible::Settled(outcome) => return Ok(outcome),
            Admissible::Ready(ready) => *ready,
        };
        let basis = self.observe()?;
        let mut candidate = self.staged()?;
        let receipt = candidate.integrate_writer_group(&checked, &before, version)?;
        Ok(WriterGroupPreparation::Prepared(Box::new(PreparedWriterGroup {
            basis,
            candidate,
            receipt,
        })))
    }
    /// Every check a group passes against the owner before anything is staged.
    fn admissible(
        &self,
        authenticated_writer: &str,
        input: &str,
        version: Version,
    ) -> Result<Admissible, Error> {
        let checked = frame::decode(self, authenticated_writer, input, version)?;
        if checked.frame.kind == GroupKind::Genesis {
            return Err(Error::Contract("shared genesis requires room creation authority"));
        }
        let before = self.doc.state_vv();
        let current = before.get(&checked.writer).copied().unwrap_or(0);
        if checked.from > current {
            return Ok(Admissible::Settled(WriterGroupPreparation::Pending {
                writer: checked.frame.writer.clone(),
                missing: vec![WriterDependency {
                    writer: checked.frame.writer,
                    counter: checked.from.to_string(),
                }],
            }));
        }
        if self.writer_prefix_digest(version, checked.writer, checked.from)?
            != checked.frame.previous_digest
        {
            return Err(Error::Contract("shared writer history fork"));
        }
        if checked.through <= current {
            if version.operations(self, checked.writer, checked.from, checked.through)?
                != checked.frame.group_digest
            {
                return Err(Error::Contract("shared writer history fork"));
            }
            return Ok(Admissible::Settled(WriterGroupPreparation::Duplicate(receipt(
                self, &checked, version,
            )?)));
        }
        if checked.from != current {
            return Err(Error::Contract("shared writer group overlaps integrated boundary"));
        }
        let missing = checked
            .dependencies
            .iter()
            .filter(|(writer, count)| before.get(writer).copied().unwrap_or(0) < *count)
            .map(|(writer, count)| WriterDependency {
                writer: writer.to_string(),
                counter: count.to_string(),
            })
            .collect::<Vec<_>>();
        if !missing.is_empty() {
            return Ok(Admissible::Settled(WriterGroupPreparation::Pending {
                writer: checked.frame.writer,
                missing,
            }));
        }
        Ok(Admissible::Ready(Box::new((checked, before))))
    }
    /// Receive one admissible group into `self`, an exclusive candidate (a fresh [`Self::staged`]
    /// fork, or an owner being replayed in place), and check its complete integration.
    fn integrate_writer_group(
        &mut self,
        checked: &frame::Checked,
        before: &VersionVector,
        version: Version,
    ) -> Result<WriterReceipt, Error> {
        // `self` is already exclusive; receiving into it forks no second copy.
        self.receive_staged(checked.frame.bytes.clone())?;
        let after = self.doc.state_vv();
        if after.get(&checked.writer).copied().unwrap_or(0) != checked.through
            || after.iter().any(|(writer, count)| {
                *writer != checked.writer && *count != before.get(writer).copied().unwrap_or(0)
            })
        {
            return Err(Error::Contract("shared writer group not completely integrated"));
        }
        let binding = ContainerID::new_root("binding", ContainerType::Map);
        if self
            .doc
            .export_json_in_id_span(IdSpan::new(checked.writer, checked.from, checked.through))
            .iter()
            .any(|change| change.ops.iter().any(|op| op.container == binding))
        {
            return Err(Error::Contract("ordinary writer group contains room initialization"));
        }
        if version.operations(self, checked.writer, checked.from, checked.through)?
            != checked.frame.group_digest
        {
            return Err(Error::Contract("shared writer group canonical digest"));
        }
        let receipt = receipt(self, checked, version)?;
        self.writer_prefix.insert(
            checked.writer,
            WriterPrefix {
                version: version.number(),
                through: checked.through,
                digest: receipt.prefix_digest.clone(),
            },
        );
        Ok(receipt)
    }
    /// Replay one durably accepted original-format group into this owner in place.
    ///
    /// Only for cold replay of a private owner that nothing has observed or published, and that
    /// the caller discards on any error (a failed replay may leave it partly changed). Every
    /// check of [`Self::prepare_writer_group`] runs unchanged (decode, authority, claimed prefix,
    /// dependencies, import, semantic record, full adoption validation, complete integration,
    /// group digest and a freshly hashed receipt); only the staging fork, which exists to keep a
    /// live owner unchanged on refusal and to fence publication, is not made.
    /// # Errors
    /// Every refusal of [`Self::prepare_writer_group`]; a pending or duplicate group refuses too,
    /// because a durable acceptance record always integrates a new complete group.
    pub fn replay_durable_writer_group(
        &mut self,
        authenticated_writer: &str,
        input: &str,
    ) -> Result<WriterReceipt, Error> {
        self.replay_durable_writer_group_version(authenticated_writer, input, Version::Original)
    }
    /// [`Self::replay_durable_writer_group`] for a version-two group
    /// ([`Self::prepare_writer_group_v2`]); the same private, discard-on-error contract applies.
    /// # Errors
    /// Every refusal of [`Self::prepare_writer_group_v2`], and a pending or duplicate group.
    pub fn replay_durable_writer_group_v2(
        &mut self,
        authenticated_writer: &str,
        input: &str,
    ) -> Result<WriterReceipt, Error> {
        self.replay_durable_writer_group_version(authenticated_writer, input, Version::Atomic)
    }
    fn replay_durable_writer_group_version(
        &mut self,
        authenticated_writer: &str,
        input: &str,
        version: Version,
    ) -> Result<WriterReceipt, Error> {
        let Admissible::Ready(ready) = self.admissible(authenticated_writer, input, version)?
        else {
            return Err(Error::Contract("durable group did not prepare"));
        };
        let (checked, before) = *ready;
        self.stage_in_place();
        self.integrate_writer_group(&checked, &before, version)
    }
    /// Adopt a durably saved candidate exactly once under the room's serialization lock.
    /// # Errors
    /// A stale/foreign preparation rejects without mutation. The relay must not append another
    /// commit concurrently between prepare, durable append and this guarded publication.
    pub fn commit_writer_group(
        &mut self,
        prepared: PreparedWriterGroup,
    ) -> Result<WriterReceipt, Error> {
        self.check(&prepared.basis)?;
        *self = prepared.candidate;
        Ok(prepared.receipt)
    }
}
