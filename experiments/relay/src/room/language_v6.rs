//! Explicit rich-language V6 room construction (V5 plus the V1 parity grammar slices).
//! Old seed tags never acquire V6 semantics.
use super::{ProfileSeed, Room};
use crate::{Result, access};
use breditor_collab_feasibility::rich_replica::SharedRichProfile;
use std::path::Path;

impl Room {
    /// Create a rich-language V6 room with configuration 6, causal model 16 and journal 17.
    /// # Errors
    /// Rejects wrong profile revisions, invalid content/owner and existing or unwritable logs.
    pub fn create_language_v6(
        path: &Path,
        configuration: &str,
        document: &str,
        owner: &str,
    ) -> Result<Self> {
        access::principal(owner)?;
        let profile = SharedRichProfile::from_configuration_json_v6(configuration)?;
        Self::create_bound(
            path,
            configuration,
            document,
            owner,
            profile,
            ProfileSeed::LanguageV6(false),
        )
    }

    /// Compose the standard inline declarations with the explicitly selected V6 room.
    /// # Errors
    /// Rejects wrong revisions, conflicting declarations, invalid room state and persistence failure.
    pub fn create_standard_language_v6(
        path: &Path,
        configuration: &str,
        document: &str,
        owner: &str,
    ) -> Result<Self> {
        access::principal(owner)?;
        let profile = SharedRichProfile::from_standard_configuration_json_v6(configuration)?;
        Self::create_bound(
            path,
            configuration,
            document,
            owner,
            profile,
            ProfileSeed::LanguageV6(true),
        )
    }
}
