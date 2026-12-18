//! Optional original shared rich editor with one canonical Rust implementation.
//!
//! The application build excludes research schemas, probes and fixture exports.
//! The old feasibility manifest deliberately compiles this source with `research`
//! for compatibility qualification. Neither build changes the original default
//! editor dependency graph, document protocol, shared model or selective history.

#[cfg(feature = "research")]
pub mod actions;
pub mod anchor;
pub mod archive_digest;
#[cfg(feature = "research")]
pub mod engine_history_fixture;
#[cfg(feature = "research")]
pub mod feature_action_fixture;
mod identity;
mod register;
#[cfg(feature = "research")]
pub mod rich_ast_fixture;
#[cfg(feature = "research")]
pub mod rich_clipboard_fixture;
#[cfg(feature = "research")]
pub mod rich_fixture;
#[cfg(feature = "research")]
pub mod rich_flow_fixture;
#[cfg(feature = "research")]
pub mod rich_local_fixture;
#[cfg(feature = "research")]
pub mod rich_navigation_fixture;
#[cfg(feature = "research")]
pub mod rich_paste_fixture;
#[cfg(feature = "research")]
pub mod rich_recovery_fixture;
pub mod rich_replica;
pub use breditor_core::rich_content::NativeHistoryUsage;
/// Canonical opt-in Rust review metadata types; host authority remains separate from payload claims.
pub use breditor_core::rich_content::review;
#[cfg(feature = "research")]
pub mod session;
#[cfg(feature = "research")]
pub mod table_axis_fixture;
#[cfg(feature = "research")]
mod text_projection;
#[cfg(feature = "research")]
pub use rich_replica::text_flow::fixture as text_flow_fixture;
#[cfg(feature = "research")]
mod validation;

#[cfg(all(target_arch = "wasm32", feature = "research"))]
mod wasm;

#[cfg(target_arch = "wasm32")]
mod rich_clipboard_ids;
#[cfg(target_arch = "wasm32")]
mod rich_replica_wasm;

#[cfg(target_arch = "wasm32")]
mod shared_profile_wasm;

#[cfg(target_arch = "wasm32")]
mod shared_archive_digest_wasm;

/// Failures isolated before a candidate session replaces published state.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    /// Native search/query/replacement admission failed without echoing user payloads.
    #[error(transparent)]
    Search(#[from] breditor_core::rich_content::RichSearchError),
    /// The separate native review lane rejected an action, authority or recovery contract.
    #[error(transparent)]
    Review(#[from] breditor_core::rich_content::review::ReviewError),
    /// The live host policy forbids authoring content, history or pending styles.
    #[error("shared editor is read-only")]
    ReadOnly,
    /// The live restricted-editing policy forbids changing content outside editable regions.
    #[error("shared change touches content outside the editable regions")]
    Restricted,
    /// The live host General HTML allowlist does not admit an element or attribute the change adds.
    #[error("shared change adds HTML the host General HTML policy does not admit")]
    GeneralHtmlPolicy,
    /// Released replication engine rejected an operation.
    #[error(transparent)]
    Engine(#[from] loro::LoroError),
    /// Released replication codec could not export its changes.
    #[error(transparent)]
    Encode(#[from] loro::LoroEncodeError),
    /// A serialized envelope is malformed.
    #[error("invalid JSON envelope")]
    Json,
    /// A UTF-16 offset is outside text or splits a surrogate pair.
    #[error("invalid scalar-aligned UTF-16 offset")]
    Offset,
    /// A stable cursor is malformed or cannot be resolved.
    #[error("invalid or unresolvable stable text anchor")]
    Anchor,
    /// A command or journal violates a closed contract.
    #[error("contract violation: {0}")]
    Contract(&'static str),
    /// A live `move_block` was refused with a typed, stable reason; nothing was published.
    #[error(transparent)]
    MoveBlock(#[from] rich_replica::actions::MoveBlockError),
    /// A provisional feasibility budget has been reached.
    #[error("feasibility budget exceeded: {0}")]
    Limit(&'static str),
    /// Another writer attempted to extend this writer's counter stream.
    #[error("remote update extends the exclusively owned writer identity")]
    WriterCollision,
    /// Replay did not generate precisely the saved causal changes.
    #[error("journal replay differs from the saved operation identities/effects")]
    ReplayMismatch,
}

/// A document admission failure: a supported document, table or image limit keeps a typed limit
/// name (`docs/SUPPORTED_LIMITS.md#shared-owner-refusals`); any other failure is `contract`.
pub(crate) fn limit_or_contract(
    error: &impl breditor_core::rich_content::RichLimitCause,
    contract: &'static str,
) -> Error {
    use breditor_core::rich_content::RichLimit;
    match error.limit_cause() {
        Some(RichLimit::Document) => Error::Limit("rich document limit"),
        Some(RichLimit::Table) => Error::Limit("rich table limit"),
        Some(RichLimit::Image) => Error::Limit("rich document image count"),
        None => Error::Contract(contract),
    }
}

impl From<serde_json::Error> for Error {
    fn from(_error: serde_json::Error) -> Self {
        Self::Json
    }
}
