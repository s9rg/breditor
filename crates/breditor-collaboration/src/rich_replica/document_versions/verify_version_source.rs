//! Strong historical content proof for hosts publishing a version, separate from imported claims.
use super::{DocumentVersionInfo, VersionAssetReference, packet::Packet};
use crate::{
    Error,
    rich_replica::{RichReplica, WriterDependency, packet_asset_references},
};
use breditor_core::rich_content::inspect_rich_asset_references;
use serde::Serialize;

/// Native source proof; authorization, accepted group boundaries and durable ordering remain host laws.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DocumentVersionSource {
    /// Snapshot equals the exact canonical document at its causally closed historical source cut.
    Verified {
        /// Validated descriptive version metadata, not a permission grant.
        version: DocumentVersionInfo,
        /// Nonzero exclusive document operation ends, sorted by numeric writer identity.
        clocks: Vec<WriterDependency>,
    },
    /// This owner cannot prove the version until all captured source operations arrive.
    Pending {
        /// Validated descriptive metadata; this is not an acceptance receipt.
        version: DocumentVersionInfo,
        /// Missing exclusive operation ends, not a request to import version content as operations.
        missing: Vec<WriterDependency>,
    },
}

impl RichReplica {
    /// Prove saved semantic content against retained native history, including old revisions.
    /// Unlike `read_document_version`, this does not trust a rehashed imported source/content claim.
    /// # Errors
    /// Wrong envelope/content/binding, non-closed cuts or unequal historical snapshots reject purely.
    pub fn verify_document_version_source(
        &self,
        input: &str,
    ) -> Result<DocumentVersionSource, Error> {
        Ok(self.document_version_source_proof(input, false)?.0)
    }

    /// Prove the historical snapshot and collect the image bindings it retains.
    /// Pending sources have no complete asset proof.
    /// # Errors
    /// The same source validation, plus bounded image-reference admission.
    pub fn verify_document_version_source_with_assets(
        &self,
        input: &str,
    ) -> Result<(DocumentVersionSource, Vec<VersionAssetReference>), Error> {
        self.document_version_source_proof(input, true)
    }

    fn document_version_source_proof(
        &self,
        input: &str,
        assets: bool,
    ) -> Result<(DocumentVersionSource, Vec<VersionAssetReference>), Error> {
        let (packet, document) = Packet::read(self, input)?;
        let version = packet.info();
        let Some(source) = self.historical_review_document(&packet.data.source_anchor_json)? else {
            let missing =
                self.review_anchor_missing_dependencies(&packet.data.source_anchor_json)?;
            return Ok((DocumentVersionSource::Pending { version, missing }, Vec::new()));
        };
        if source.canonical != packet.data.document_json {
            return Err(Error::Contract("version content differs from its historical source cut"));
        }
        let references = if assets {
            let pairs = inspect_rich_asset_references(&document)
                .map_err(|_| Error::Limit("packet asset admitted snapshot read"))?;
            packet_asset_references::collect(pairs)?
        } else {
            Vec::new()
        };
        Ok((DocumentVersionSource::Verified { version, clocks: source.clocks }, references))
    }
}
