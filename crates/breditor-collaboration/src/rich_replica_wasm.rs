//! Thin Wasm ownership boundary over the canonical shared rich editor.
mod atom_edit;
mod block_layout;
mod case_change;
mod clipboard_interchange;
mod clipboard_text_projection;
mod copy_general_clipboard;
mod document_replace;
mod document_selection;
mod document_versions;
mod drop_general_text;
mod exit_code_block;
mod flow_navigation;
mod general_history;
mod general_range;
mod initial_read_only;
mod inline_v4;
mod input_rules;
mod insert_general_paragraph;
mod language_v4;
mod native_branch_union;
mod native_branch_union_authorizations;
mod packet_asset_references;
mod paste_general_flow_clipboard;
mod paste_general_inline_clipboard;
mod placeholder_empty;
mod recovery_origin;
mod retained_asset_references;
mod retained_document_branch;
mod review;
mod reviewed_history;
mod search;
mod segmented_history;
mod selection_formatting;
mod suggestions;
mod typing;
mod v4_block_fields;
mod verify_retained_native_branch;
mod writer_clock_at;
mod writer_transport_v2;
mod writing_tools;
// Shared rich language V4 structure commands (sections, page breaks, table captions).
mod structure_v4;
use crate::{
    Error,
    rich_replica::{
        Command, PendingFormatsUpdate, RichReplica, SelectionUpdate, SharedObservation,
        selection::Selection,
    },
};
#[cfg(feature = "research")]
use breditor_core::codec::DocumentJsonCodecV2;
use breditor_core::rich_content::GridMove;
use serde::Deserialize;
use wasm_bindgen::prelude::*;
fn error(value: impl std::fmt::Display) -> JsValue {
    JsValue::from_str(&value.to_string())
}
#[cfg(feature = "research")]
fn codec() -> Result<DocumentJsonCodecV2, JsValue> {
    Ok(DocumentJsonCodecV2::new(crate::rich_ast_fixture::schema().map_err(error)?))
}

/// Opaque exact live-publication observation with independently owned frozen read values.
#[cfg_attr(feature = "research", wasm_bindgen)]
#[cfg_attr(not(feature = "research"), wasm_bindgen(js_name = SharedObservation))]
pub struct RichSharedObservation {
    inner: SharedObservation,
    review: Option<breditor_core::rich_content::review::ReviewObservation>,
}
#[cfg_attr(feature = "research", wasm_bindgen)]
#[cfg_attr(not(feature = "research"), wasm_bindgen(js_class = SharedObservation))]
impl RichSharedObservation {
    /// Read the frozen shared view even after later publications or owner disposal.
    pub fn view_json(&self) -> String {
        self.inner.view_json().into()
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Dispatch {
    commands: Vec<Command>,
    #[serde(default)]
    selection_update: SelectionUpdate,
    #[serde(default)]
    pending_formats_update: PendingFormatsUpdate,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ClipboardPaste {
    fragment: String,
    target: crate::rich_replica::PasteTarget,
    identities: Vec<crate::rich_clipboard_ids::AllocatedId>,
}

/// Exclusive shared writer whose exported content is an admitted Breditor rich AST.
#[cfg_attr(feature = "research", wasm_bindgen)]
#[cfg_attr(not(feature = "research"), wasm_bindgen(js_name = SharedEditorOwner))]
pub struct RichReplicaProbe {
    inner: RichReplica,
    review: Option<breditor_core::rich_content::review::ReviewSession>,
    search_reads: std::sync::Arc<()>,
    initial_read_only: crate::rich_replica::initial_read_only::InitialReadOnly,
}
impl RichReplicaProbe {
    pub(crate) fn from_replica(inner: RichReplica) -> Self {
        Self {
            inner,
            review: None,
            search_reads: std::sync::Arc::new(()),
            initial_read_only: crate::rich_replica::initial_read_only::InitialReadOnly::new(),
        }
    }
}
#[cfg_attr(feature = "research", wasm_bindgen)]
#[cfg_attr(not(feature = "research"), wasm_bindgen(js_class = SharedEditorOwner))]
impl RichReplicaProbe {
    /// Additive host editing policy capability, independent of persisted protocols.
    #[allow(clippy::unused_self)] // Instance capability must be discoverable on the live JS owner.
    pub fn read_only_version(&self) -> String {
        "1".to_owned()
    }
    /// Change local editing policy under the exact native publication guard.
    pub fn set_read_only(
        &mut self,
        observation: &RichSharedObservation,
        read_only: bool,
    ) -> Result<bool, JsValue> {
        self.inner.set_read_only_guarded(&observation.inner, read_only).map_err(error)
    }
    /// Additive commit/join probe capability for host history journals (multi-root editing).
    #[allow(clippy::unused_self)]
    pub fn history_probe_version(&self) -> String {
        "1".to_owned()
    }
    /// The newest keys and depths of this writer's own Undo and Redo stacks, as JSON. Pure.
    pub fn history_probe_json(&self) -> Result<String, JsValue> {
        serde_json::to_string(&self.inner.history_probe()).map_err(error)
    }
    /// Additive restricted-editing capability: block-region host policy and `restricted` view field.
    #[allow(clippy::unused_self)]
    pub fn restricted_editing_version(&self) -> String {
        "1".to_owned()
    }
    /// Rich V6 slice 17: replace the local host General HTML allowlist (`null` empties it) under
    /// the exact guard. Local changes that add refused markup fail with `GeneralHtmlPolicy`.
    pub fn set_general_html_policy(
        &mut self,
        observation: &RichSharedObservation,
        policy_json: &str,
    ) -> Result<bool, JsValue> {
        self.inner
            .set_general_html_policy_json_guarded(&observation.inner, policy_json)
            .map_err(error)
    }
    /// The live host General HTML allowlist as `{"elements":[...],"attributes":[...]}`.
    #[must_use]
    pub fn general_html_policy_json(&self) -> String {
        self.inner.general_html_policy_json()
    }
    /// Install, replace or clear (`null`) the local restricted-editing policy under the exact guard.
    pub fn set_restricted_editing(
        &mut self,
        observation: &RichSharedObservation,
        policy_json: &str,
    ) -> Result<bool, JsValue> {
        self.inner
            .set_restricted_editing_json_guarded(&observation.inner, policy_json)
            .map_err(error)
    }
    /// Publish only a guarded local selection move between adjacent editable regions.
    pub fn navigate_restricted_region(
        &mut self,
        observation: &RichSharedObservation,
        forward: bool,
    ) -> Result<bool, JsValue> {
        self.inner.navigate_restricted_region_guarded(&observation.inner, forward).map_err(error)
    }
    /// Guarded field-only intent; only existing complete-format operations are persisted.
    pub fn patch_inline_format_properties(
        &mut self,
        observation: &RichSharedObservation,
        input: &str,
    ) -> Result<bool, JsValue> {
        self.inner
            .patch_inline_format_properties_json_guarded(&observation.inner, input)
            .map_err(error)
    }
    /// Read exact formatting properties under the current complete publication guard.
    pub fn inline_format_state_json(
        &self,
        observation: &RichSharedObservation,
        kind: &str,
    ) -> Result<String, JsValue> {
        self.inner.inline_format_state_json_guarded(&observation.inner, kind).map_err(error)
    }
    /// Exact read-only effective caret styles; an older module lacks this capability.
    pub fn caret_formats_json(
        &self,
        observation: &RichSharedObservation,
    ) -> Result<String, JsValue> {
        self.inner.caret_formats_json_guarded(&observation.inner).map_err(error)
    }
    /// Export complete, single-writer action windows under the exact live observation.
    pub fn writer_groups(
        &self,
        observation: &RichSharedObservation,
        after: &str,
    ) -> Result<String, JsValue> {
        self.inner.writer_groups_guarded(&observation.inner, after).map_err(error)
    }
    /// Read an applied author's exact counter and canonical prefix digest, never a credential.
    pub fn writer_clock(&self, writer: &str) -> Result<String, JsValue> {
        serde_json::to_string(&self.inner.writer_clock(writer).map_err(error)?).map_err(error)
    }
    /// Capture read-only ephemeral causal selection under the exact current observation.
    pub fn presence_frame(&self, observation: &RichSharedObservation) -> Result<String, JsValue> {
        self.inner.presence_frame_guarded(&observation.inner).map_err(error)
    }
    /// Resolve authorized host presence without changing document, local UI or history.
    pub fn resolve_presence(&self, frame: &str) -> Result<String, JsValue> {
        serde_json::to_string(&self.inner.resolve_presence_frame(frame).map_err(error)?)
            .map_err(error)
    }
    /// "1" when this owner captures and resolves the whiteboard object-selection presence
    /// sidecar (an explicit shared V6 owner); "0" otherwise.
    #[must_use]
    pub fn whiteboard_presence_version(&self) -> String {
        if self.inner.rich_language_version() == 6 { "1" } else { "0" }.into()
    }
    /// Capture this writer's held objects on one board (`objects` is a JSON string array) as a
    /// sidecar beside the ordinary presence frame. Never publishes content or history.
    pub fn whiteboard_presence_frame(
        &self,
        observation: &RichSharedObservation,
        block: &str,
        objects: &str,
    ) -> Result<String, JsValue> {
        if objects.len() > 4 * crate::rich_replica::WHITEBOARD_PRESENCE_BYTES {
            return Err(error(Error::Limit("shared whiteboard presence bytes")));
        }
        let objects: Vec<String> = serde_json::from_str(objects).map_err(|_| error(Error::Json))?;
        self.inner
            .whiteboard_presence_frame_guarded(&observation.inner, block, &objects)
            .map_err(error)
    }
    /// Resolve another writer's board presence sidecar, dropping unknown or deleted objects.
    pub fn resolve_whiteboard_presence(&self, frame: &str) -> Result<String, JsValue> {
        serde_json::to_string(&self.inner.resolve_whiteboard_presence_frame(frame).map_err(error)?)
            .map_err(error)
    }
    /// Read the matching ABI, private projection/history revisions and immutable schema binding.
    pub fn descriptor_json(&self) -> String {
        self.inner.descriptor_json()
    }
    /// Additive: the owner schema's typed inline catalog (as `SharedRichProfile.inline_catalog_json`).
    pub fn inline_catalog_json(&self) -> String {
        self.inner.inline_catalog_json()
    }
    /// Replace selected text with rich flow in one original-source-preserving Undo group.
    pub fn paste_flow_at_text_namespace(
        &mut self,
        observation: &RichSharedObservation,
        fragment: &str,
        right: &str,
        prefix: &str,
    ) -> Result<bool, JsValue> {
        self.inner.check(&observation.inner).map_err(error)?;
        let mut ids = crate::rich_replica::ClipboardNamespace::try_new(prefix).map_err(error)?;
        self.inner
            .paste_flow_at_text_guarded(&observation.inner, fragment, right, &mut ids)
            .map_err(error)
    }
    /// Replace a native beforeinput target range with one exact text/selection history group.
    pub fn replace_plain_text(
        &mut self,
        observation: &RichSharedObservation,
        selection: &str,
        text: &str,
    ) -> Result<bool, JsValue> {
        self.inner.check(&observation.inner).map_err(error)?;
        if selection.len() > 64 * 1024 {
            return Err(error(Error::Limit("rich selection JSON bytes")));
        }
        let selection: Selection =
            serde_json::from_str(selection).map_err(|_| error(Error::Json))?;
        self.inner.replace_plain_text_guarded(&observation.inner, &selection, text).map_err(error)
    }
    /// Prepare IDs inside Rust from one fresh, permanently consumed host paste prefix.
    pub fn paste_clipboard_namespace(
        &mut self,
        observation: &RichSharedObservation,
        fragment: &str,
        target: &str,
        prefix: &str,
    ) -> Result<bool, JsValue> {
        self.inner.check(&observation.inner).map_err(error)?;
        if target.len() > 64 * 1024 {
            return Err(error(Error::Limit("clipboard target JSON bytes")));
        }
        let target = serde_json::from_str(target).map_err(|_| error(Error::Json))?;
        let mut ids = crate::rich_replica::ClipboardNamespace::try_new(prefix).map_err(error)?;
        self.inner
            .paste_clipboard_guarded(&observation.inner, fragment, target, &mut ids)
            .map_err(error)
    }
    /// Navigate admitted merged geometry; return explicit edges without inventing content.
    pub fn navigate_grid(
        &mut self,
        observation: &RichSharedObservation,
        movement: &str,
        extend: bool,
    ) -> Result<String, JsValue> {
        self.inner.check(&observation.inner).map_err(error)?;
        let movement = match movement {
            "next" => GridMove::Next,
            "previous" => GridMove::Previous,
            "left" => GridMove::Left,
            "right" => GridMove::Right,
            "up" => GridMove::Up,
            "down" => GridMove::Down,
            "rowStart" => GridMove::RowStart,
            "rowEnd" => GridMove::RowEnd,
            "tableStart" => GridMove::TableStart,
            "tableEnd" => GridMove::TableEnd,
            _ => return Err(error(Error::Contract("shared grid movement"))),
        };
        serde_json::to_string(
            &self
                .inner
                .navigate_grid_guarded(&observation.inner, movement, extend)
                .map_err(error)?,
        )
        .map_err(error)
    }
    /// Read selected rich/plain content without changing this observation or history.
    pub fn copy_clipboard(&self, observation: &RichSharedObservation) -> Result<String, JsValue> {
        serde_json::to_string(
            &self.inner.copy_clipboard_guarded(&observation.inner).map_err(error)?,
        )
        .map_err(error)
    }
    /// Paste semantic content with explicit target policy and durable host-allocated IDs.
    /// All supplied IDs remain consumed by the host on failure, including unused reservations.
    pub fn paste_clipboard(
        &mut self,
        observation: &RichSharedObservation,
        input: &str,
    ) -> Result<bool, JsValue> {
        self.inner.check(&observation.inner).map_err(error)?;
        if input.len() > 5 * 1024 * 1024 {
            return Err(error(Error::Limit("shared clipboard request bytes")));
        }
        let request: ClipboardPaste =
            serde_json::from_str(input).map_err(|_| error(Error::Json))?;
        let mut ids = crate::rich_clipboard_ids::Ids::new(request.identities).map_err(error)?;
        self.inner
            .paste_clipboard_guarded(
                &observation.inner,
                &request.fragment,
                request.target,
                &mut ids,
            )
            .map_err(error)
    }
    /// Capture content, selection, typing state and history with an exact opaque guard.
    pub fn observe(&self) -> Result<RichSharedObservation, JsValue> {
        Ok(self.with_review_observation(self.inner.observe().map_err(error)?))
    }
    /// Read the current shared view; its serialized revision alone never authorizes a mutation.
    pub fn view_json(&self) -> Result<String, JsValue> {
        self.inner.view_json().map_err(error)
    }
    /// Reject stale/foreign publication guards before decoding the complete action/UI envelope.
    pub fn dispatch(
        &mut self,
        observation: &RichSharedObservation,
        input: &str,
    ) -> Result<bool, JsValue> {
        self.inner.check(&observation.inner).map_err(error)?;
        if input.len() > 1024 * 1024 {
            return Err(error(Error::Limit("rich action JSON bytes")));
        }
        let request: Dispatch = serde_json::from_str(input).map_err(|_| error(Error::Json))?;
        self.inner
            .apply_guarded(
                &observation.inner,
                request.commands,
                request.selection_update,
                request.pending_formats_update,
            )
            .map_err(error)
    }
    /// Set local directional text/node/grid selection without shared operations or content history.
    pub fn set_selection(
        &mut self,
        observation: &RichSharedObservation,
        input: &str,
    ) -> Result<bool, JsValue> {
        self.inner.check(&observation.inner).map_err(error)?;
        if input.len() > 64 * 1024 {
            return Err(error(Error::Limit("rich selection JSON bytes")));
        }
        let selection: Option<Selection> =
            serde_json::from_str(input).map_err(|_| error(Error::Json))?;
        self.inner.set_selection_guarded(&observation.inner, selection.as_ref()).map_err(error)
    }
    /// Set complete admitted pending caret formats; null derives and an empty array types plain.
    pub fn set_pending_formats(
        &mut self,
        observation: &RichSharedObservation,
        input: &str,
    ) -> Result<bool, JsValue> {
        self.inner.check(&observation.inner).map_err(error)?;
        if input.len() > 64 * 1024 {
            return Err(error(Error::Limit("rich pending JSON bytes")));
        }
        self.inner.set_pending_formats_json(input).map_err(error)
    }
    /// Type with current pending/derived formats and publish the advanced caret atomically.
    pub fn insert_plain_text(
        &mut self,
        observation: &RichSharedObservation,
        input: &str,
    ) -> Result<bool, JsValue> {
        self.inner.insert_plain_text_guarded(&observation.inner, input).map_err(error)
    }
    /// Author exactly one LF under the current opaque observation and selective-history group.
    pub fn insert_hard_break(
        &mut self,
        observation: &RichSharedObservation,
    ) -> Result<bool, JsValue> {
        self.inner.insert_hard_break_guarded(&observation.inner).map_err(error)
    }
    /// Guard selective Undo against every content, UI and history publication.
    pub fn undo_observed(&mut self, observation: &RichSharedObservation) -> Result<bool, JsValue> {
        self.inner.undo_guarded(&observation.inner).map_err(error)
    }
    /// Guard selective Redo and restore the original action's post-selection.
    pub fn redo_observed(&mut self, observation: &RichSharedObservation) -> Result<bool, JsValue> {
        self.inner.redo_guarded(&observation.inner).map_err(error)
    }
    /// Seed a room once from a fingerprint-bound admitted Document V2.
    #[cfg(feature = "research")]
    #[wasm_bindgen(constructor)]
    pub fn new(document: &str, writer: String) -> Result<Self, JsValue> {
        Ok(Self::from_replica(RichReplica::new(codec()?, document, writer).map_err(error)?))
    }
    /// Join existing causal state with a newly leased writer.
    #[cfg(feature = "research")]
    pub fn join(document: String, writer: String, bytes: &[u8]) -> Result<Self, JsValue> {
        Ok(Self::from_replica(
            RichReplica::join(codec()?, document, writer, bytes.to_vec()).map_err(error)?,
        ))
    }
    /// Resume the exact same writer after reacquiring its exclusive lease.
    #[cfg(feature = "research")]
    pub fn restore(document: &str, journal: &str) -> Result<Self, JsValue> {
        Ok(Self::from_replica(RichReplica::restore(codec()?, document, journal).map_err(error)?))
    }
    /// Apply one bounded closed shared action group through staged Rust adoption.
    #[cfg(feature = "research")]
    pub fn apply(&mut self, input: &str) -> Result<bool, JsValue> {
        if input.len() > 1024 * 1024 {
            return Err(error(Error::Limit("rich action JSON bytes")));
        }
        let commands: Vec<Command> = serde_json::from_str(input).map_err(|_| error(Error::Json))?;
        self.inner.apply(commands).map_err(error)
    }

    /// Exact canonical writer/counter strings for asynchronous content guards.
    pub fn causal_version(&self) -> String {
        self.inner.causal_version()
    }

    /// Reject old shared coordinates before parsing the action JSON.
    #[cfg(feature = "research")]
    pub fn apply_at(&mut self, version: &str, input: &str) -> Result<bool, JsValue> {
        if version.len() > 64 * 1024 || version != self.inner.causal_version() {
            return Err(error(Error::Contract("stale shared causal version")));
        }
        if input.len() > 1024 * 1024 {
            return Err(error(Error::Limit("rich action JSON bytes")));
        }
        let commands: Vec<Command> = serde_json::from_str(input).map_err(|_| error(Error::Json))?;
        self.inner.apply_at(version, commands).map_err(error)
    }
    /// Import changes supplied by an authorized host; no networking side effect.
    #[cfg(feature = "research")]
    pub fn receive(&mut self, bytes: &[u8]) -> Result<(), JsValue> {
        self.inner.receive(bytes.to_vec()).map_err(error)
    }

    /// Join the original versioned room/schema/model envelope before engine admission.
    #[cfg(feature = "research")]
    pub fn join_frame(document: String, writer: String, input: &str) -> Result<Self, JsValue> {
        Ok(Self::from_replica(
            RichReplica::join_frame(codec()?, document, writer, input).map_err(error)?,
        ))
    }
    /// Export a versioned bound update; the host still authenticates transport/writers.
    pub fn update_frame(&self) -> Result<String, JsValue> {
        self.inner.update_frame().map_err(error)
    }
    /// Check all declared bindings before any staged engine import.
    pub fn receive_frame(&mut self, input: &str) -> Result<(), JsValue> {
        self.inner.receive_frame(input).map_err(error)
    }
    /// Undo only this writer's effect, including writer-owned placement/deletion.
    #[cfg(feature = "research")]
    pub fn undo(&mut self) -> Result<bool, JsValue> {
        self.inner.undo().map_err(error)
    }
    /// Redo the original effect and causal priority.
    #[cfg(feature = "research")]
    pub fn redo(&mut self) -> Result<bool, JsValue> {
        self.inner.redo().map_err(error)
    }
    /// Exact current Breditor Document V2, not probe values or CRDT JSON.
    pub fn document_json(&self) -> String {
        self.inner.document_json().into()
    }
    /// Opaque causal engine changes for the host transport.
    #[cfg(feature = "research")]
    pub fn updates(&self) -> Result<Vec<u8>, JsValue> {
        self.inner.updates().map_err(error)
    }
    /// Same-writer journal with checked future undo/redo identities.
    pub fn checkpoint(&self) -> Result<String, JsValue> {
        self.inner.checkpoint().map_err(error)
    }
    /// Exact small bounded writer-local undo count.
    pub fn undo_count(&self) -> u32 {
        u32::try_from(self.inner.undo_count()).unwrap_or(u32::MAX)
    }
    /// Exact small bounded writer-local redo count.
    pub fn redo_count(&self) -> u32 {
        u32::try_from(self.inner.redo_count()).unwrap_or(u32::MAX)
    }
}
