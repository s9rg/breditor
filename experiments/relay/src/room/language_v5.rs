//! Explicit rich-language V5 room construction (V4 plus the safeLinkV2 link policy).
//! Old seed tags never acquire V5 semantics.
use super::{ProfileSeed, Room};
use crate::{Result, access};
use breditor_collab_feasibility::rich_replica::SharedRichProfile;
use std::path::Path;

impl Room {
    /// Create a rich-language V5 room with configuration 5, causal model 15 and journal 16.
    /// # Errors
    /// Rejects wrong profile revisions, invalid content/owner and existing or unwritable logs.
    pub fn create_language_v5(
        path: &Path,
        configuration: &str,
        document: &str,
        owner: &str,
    ) -> Result<Self> {
        access::principal(owner)?;
        let profile = SharedRichProfile::from_configuration_json_v5(configuration)?;
        Self::create_bound(
            path,
            configuration,
            document,
            owner,
            profile,
            ProfileSeed::LanguageV5(false),
        )
    }

    /// Compose the standard inline declarations with the explicitly selected V5 room.
    /// # Errors
    /// Rejects wrong revisions, conflicting declarations, invalid room state and persistence failure.
    pub fn create_standard_language_v5(
        path: &Path,
        configuration: &str,
        document: &str,
        owner: &str,
    ) -> Result<Self> {
        access::principal(owner)?;
        let profile = SharedRichProfile::from_standard_configuration_json_v5(configuration)?;
        Self::create_bound(
            path,
            configuration,
            document,
            owner,
            profile,
            ProfileSeed::LanguageV5(true),
        )
    }
}
