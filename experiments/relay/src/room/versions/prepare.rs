//! Native historical content proof plus authenticated author and durable semantic-group cuts.
use super::{MAX_CATALOG_BYTES, MAX_PACKET_BYTES, MAX_VERSIONS, Room};
use crate::{Error, Result, room::CheckPacketAssets};
use breditor_collab_feasibility::rich_replica::{
    DocumentVersionInfo, DocumentVersionSource, WriterDependency,
};

pub(super) enum Preparation {
    Duplicate(String),
    Pending(Vec<WriterDependency>),
    New(DocumentVersionInfo),
}
impl Room {
    /// Whether version publication would decode `packet` for `principal`: a confined mirror
    /// rehearses only packets the relay reads.
    #[cfg(feature = "server")]
    pub(crate) fn document_version_decodes(&self, principal: &str, packet: &str) -> bool {
        self.editor(principal).is_ok()
            && self.versions_state().is_ok()
            && packet.len() <= MAX_PACKET_BYTES
    }

    pub(super) fn prepare_document_version(
        &self,
        principal: &str,
        packet: &str,
    ) -> Result<Preparation> {
        self.prepare_document_version_checked(principal, packet, None)
    }

    pub(super) fn prepare_document_version_checked(
        &self,
        principal: &str,
        packet: &str,
        check_assets: Option<CheckPacketAssets<'_>>,
    ) -> Result<Preparation> {
        self.editor(principal)?;
        let state = self.versions_state()?;
        if packet.len() > MAX_PACKET_BYTES {
            return Err(Error::Contract("version packet byte budget"));
        }
        let info = self.replica.read_document_version(packet)?;
        if info.author.as_str() != principal {
            return Err(Error::Permission);
        }
        if state.entries.contains_key(&info.id) {
            return Ok(Preparation::Duplicate(info.id));
        }
        if state.entries.len() >= MAX_VERSIONS
            || packet.len() > MAX_CATALOG_BYTES.saturating_sub(state.bytes)
        {
            return Err(Error::Contract("version catalog budget"));
        }
        let (proof, references) = if check_assets.is_some() {
            self.replica.verify_document_version_source_with_assets(packet)?
        } else {
            (self.replica.verify_document_version_source(packet)?, Vec::new())
        };
        match proof {
            DocumentVersionSource::Pending { missing, .. } => {
                for clock in &missing {
                    self.check_document_source_writer(&clock.writer)?;
                }
                Ok(Preparation::Pending(missing))
            }
            DocumentVersionSource::Verified { version, clocks } => {
                self.check_document_source_cuts(&clocks)?;
                if let Some(check_assets) = check_assets {
                    check_assets(references)?;
                }
                Ok(Preparation::New(version))
            }
        }
    }
}
