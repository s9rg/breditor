//! Restore and verify an exact retained original outside the serving room and epoch locks.
use super::{
    ParticipantArchive, RelaySegmentClientJournalPin, RetainedJournals,
    branches::{OriginalParticipantBranch, restore_original},
    selected::SelectedSources,
    verify::clocks::AcceptedHistories,
};
use crate::{
    Error, Result, Room, RoomParticipantInventoryMetadata,
    archive_input::ArchiveSlice,
    room::{RelaySegmentServingCustody, recovered_discussion::DiscussionRecord},
};
use breditor_collab_feasibility::{
    review::ReviewSession,
    rich_replica::{RichReplica, SharedRichProfile},
};
use sha2::{Digest, Sha256};

pub(crate) struct RecoveredDiscussionSource {
    profile: SharedRichProfile,
    inventory: RoomParticipantInventoryMetadata,
}

/// Keeps the verified transcript bound to the packet that was compared.
pub(crate) struct VerifiedRecoveredDiscussion {
    source: OriginalParticipantBranch,
    pin: RelaySegmentClientJournalPin,
    packet: String,
}

impl Room {
    pub(crate) fn recovered_discussion_source(
        &self,
        owner: &str,
    ) -> Result<RecoveredDiscussionSource> {
        Ok(RecoveredDiscussionSource {
            profile: self.profile.clone(),
            inventory: current_inventory(self, owner)?,
        })
    }
}

impl RecoveredDiscussionSource {
    /// The owner's registrations the original is selected and compared against.
    pub(crate) fn inventory(&self) -> &RoomParticipantInventoryMetadata {
        &self.inventory
    }
}

impl RelaySegmentServingCustody {
    fn retained_original(
        &self,
        archive: [u8; 32],
    ) -> Result<(&RetainedJournals, usize, &RelaySegmentClientJournalPin)> {
        let alternatives = self
            .alternatives
            .as_ref()
            .ok_or(Error::Contract("no retained alternate participant archives"))?;
        let (index, pin) = alternatives
            .pins()
            .iter()
            .enumerate()
            .find(|(_, pin)| pin.sha256 == archive)
            .ok_or(Error::Contract("recovered discussion source is not retained"))?;
        Ok((alternatives, index, pin))
    }

    /// The exact bytes of the retained original `archive`, for a confined mirror that cannot open
    /// the file, with the same checks in the same order as [`Self::prepare_recovered_discussion`]
    /// (the packet's record read was already rehearsed). An original over `limit` bytes is
    /// refused before it is read.
    pub(crate) fn recovered_discussion_original(
        &self,
        archive: [u8; 32],
        packet: &str,
        limit: u64,
    ) -> Result<(RelaySegmentClientJournalPin, Vec<u8>)> {
        let (alternatives, index, pin) = self.retained_original(archive)?;
        DiscussionRecord::read(packet)?;
        if pin.bytes > limit {
            return Err(Error::Contract(
                "recovered discussion original exceeds the isolated rehearsal budget",
            ));
        }
        let bytes = alternatives.part(index)?.read(limit)?.into_owned();
        alternatives.check()?;
        Ok((pin.clone(), bytes))
    }

    pub(crate) fn prepare_recovered_discussion(
        &self,
        room: &RecoveredDiscussionSource,
        archive: [u8; 32],
        packet: String,
    ) -> Result<VerifiedRecoveredDiscussion> {
        let (alternatives, index, pin) = self.retained_original(archive)?;
        let record = DiscussionRecord::read(&packet)?;
        let part = alternatives.part(index)?;
        let source =
            restore_discussion_original(&room.profile, &room.inventory, pin, part, &record)?;
        alternatives.check()?;
        Ok(VerifiedRecoveredDiscussion { source, pin: pin.clone(), packet })
    }
}

/// Restore the retained original and check the packet's transcript against it.
fn restore_discussion_original(
    profile: &SharedRichProfile,
    inventory: &RoomParticipantInventoryMetadata,
    pin: &RelaySegmentClientJournalPin,
    part: ArchiveSlice<'_>,
    record: &DiscussionRecord<'_>,
) -> Result<OriginalParticipantBranch> {
    let original = ParticipantArchive::open(part, &pin.owner)?;
    let selected = SelectedSources::read(inventory, std::slice::from_ref(pin))?;
    let source = restore_original(profile, inventory, &selected, &original, part)?;
    record.verify_original(&pin.sha256, &source.endpoint, &source.comments)?;
    Ok(source)
}

/// The accepted replica and review session a confined mirror compares an original with.
pub(crate) struct MirrorHistories<'a> {
    pub(crate) profile: &'a SharedRichProfile,
    pub(crate) atomic_transport_v2: bool,
    pub(crate) replica: &'a RichReplica,
    pub(crate) review: Option<&'a ReviewSession>,
}

/// A confined mirror's rehearsal of one recovered-discussion publication: the relay's own
/// restore of the retained original from `archive` (its exact bytes, checked against `pin`), the
/// packet's transcript check and the comparison with the accepted histories, as publication
/// runs them.
pub(crate) fn rehearse_recovered_discussion(
    accepted: &MirrorHistories<'_>,
    inventory: &RoomParticipantInventoryMetadata,
    pin: &RelaySegmentClientJournalPin,
    archive: &[u8],
    packet: &str,
) -> Result<()> {
    if archive.len() as u64 != pin.bytes || <[u8; 32]>::from(Sha256::digest(archive)) != pin.sha256
    {
        return Err(Error::Contract("retained client journal digest differs"));
    }
    let record = DiscussionRecord::read(packet)?;
    let source = restore_discussion_original(
        accepted.profile,
        inventory,
        pin,
        ArchiveSlice::Bytes(archive),
        &record,
    )?;
    let selected = SelectedSources::read(inventory, std::slice::from_ref(pin))?;
    let histories = AcceptedHistories {
        atomic_transport_v2: accepted.atomic_transport_v2,
        replica: accepted.replica,
        review: accepted.review,
    };
    source.compare(&histories, &selected, pin)?;
    Ok(())
}

impl VerifiedRecoveredDiscussion {
    pub(crate) fn publish(
        self,
        room: &mut Room,
        owner: &str,
        thread: &breditor_collab_feasibility::review::ReviewThreadId,
    ) -> Result<crate::room::recovered_discussion::DiscussionEntry> {
        let Self { source, pin, packet } = self;
        room.publish_recovered_discussion(owner, thread, pin.sha256, packet, |room| {
            let current = current_inventory(room, owner)?;
            let selected = SelectedSources::read(&current, std::slice::from_ref(&pin))?;
            source.compare(&room.into(), &selected, &pin)?;
            Ok(())
        })
    }
}

fn current_inventory(room: &Room, owner: &str) -> Result<RoomParticipantInventoryMetadata> {
    let head = room.log.generation_descriptor()?;
    let records = head
        .next_sequence
        .parse()
        .map_err(|_| Error::Contract("recovered discussion source cut"))?;
    let cut = room.native_identity_at(records, head.terminal_digest);
    Ok(room.capture_participant_inventory_at(owner, cut)?.metadata())
}
