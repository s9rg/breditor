//! Narrow, synchronous WebAssembly boundary for Breditor's Rust editor engine.
//!
//! The crate deliberately owns no DOM, browser event, clock, queue, framework,
//! or storage API. JavaScript holds opaque engine observations and presents one
//! back with every command. The wrapped [`breditor_core::engine::EditorEngine`]
//! remains authoritative and repeats its complete observation check immediately
//! before every mutation.
//!
//! All public failures are returned as structured, payload-redacting result
//! objects. Commit, document, state, and checkpoint encoding are separate read
//! operations: a serialization failure can therefore never disguise an
//! already-published editor mutation.

mod action_state;
mod action_value_json;
mod command;
mod command_result;
mod compiled_profile_engine_v3;
#[cfg(feature = "experimental-text-blocks")]
mod compiled_profile_engine_v5;
#[cfg(feature = "experimental-flat-lists")]
mod compiled_profile_engine_v6;
#[cfg(feature = "experimental-nested-lists")]
mod compiled_profile_engine_v7;
mod document_json;
mod engine;
mod engine_result;
mod error;
mod from_document_json;
mod from_session_checkpoint_json;
mod intent;
mod observation;
mod profile;
mod projection;
mod read_observation;
#[cfg(feature = "experimental-rich-content")]
mod rich_editor;
mod selection;
mod session_checkpoint_json;
mod state_json;
mod string_result;
mod typescript;
mod version;

pub use action_state::{BreditorActionStateSnapshot, BreditorActionStatesResult};
pub use command_result::BreditorCommandResult;
pub use engine::BreditorEngine;
pub use engine_result::BreditorEngineResult;
pub use error::BreditorError;
pub use intent::BreditorIntentResult;
pub use observation::BreditorObservation;
/// Extension manifest and diagnostics for the rich extension SDK (`docs/EXTENSION_SDK.md`).
#[cfg(feature = "experimental-rich-content")]
pub use profile::diagnose_profile_bootstrap_json;
pub use profile::{
    BreditorCompiledProfile, BreditorCompiledProfileDescriptor, BreditorCompiledProfileResult,
    BreditorProfileGeneration,
};
#[cfg(feature = "diagnostic-projection-child-count")]
pub use projection::debug_last_projection_child_count;
#[cfg(feature = "diagnostic-projection-format-count")]
pub use projection::debug_last_projection_format_count;
pub use projection::{BreditorProjection, BreditorProjectionResult, BreditorProjectionUpdate};
#[cfg(feature = "experimental-rich-content")]
pub use rich_editor::{
    BREDITOR_RICH_ABI_VERSION, BreditorRichCommandResult, BreditorRichEditor,
    BreditorRichEditorResult, BreditorRichObservation, BreditorRichProfile,
    BreditorRichProfileResult, BreditorRichRootSet, BreditorRichSearchResults,
    BreditorRichSearchResultsResult, rich_standard_inline_value_admission_json,
    rich_standard_inline_value_policy_json,
};
pub use selection::{BreditorSelection, BreditorSelectionResult};
pub use string_result::BreditorStringResult;
pub use version::{BREDITOR_WASM_ABI_VERSION, breditor_version, breditor_wasm_abi_version};
