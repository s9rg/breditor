//! Separately versioned exact single-user rich checkpoint, not a sync protocol.

use super::{
    DocumentJsonCodecV2, JsonFailure, RichSessionCodecError,
    json_size::JsonByteCounter,
    rich_session_decode::{
        compact_entries as decode_compact_entries,
        compact_entries_async as decode_compact_entries_async, entries, metadata,
    },
    rich_session_delta::{
        CompactRewrite, charge, compact_entries, compact_entries_async, replay_budget,
    },
    rich_session_encoding::CheckpointEncoding,
};
use crate::{
    rich_content::{
        RichDocument, RichLocalSession,
        local_session::durable::{Checkpoint, Entry},
    },
    session::HistoryCapacity,
    state::EditorContext,
};
use serde::Deserialize;
use serde_json::value::RawValue;
use std::future::Future;

/// Exact format family for local rich restart history; never a collaboration update.
pub const RICH_SESSION_FORMAT: &str = "breditor/rich-local-session";
/// First additive local rich checkpoint version; existing V7 is unchanged.
pub const RICH_SESSION_FORMAT_VERSION: u32 = 1;
/// Lossless branch splices for checkpoints exceeding the explicit V1 byte budget.
pub(super) const COMPACT_SESSION_FORMAT_VERSION: u32 = 2;

pub(super) struct EncodedSession {
    pub(super) json: String,
    pub(super) version: u32,
}

/// Strict, bounded, replay-proved local rich checkpoint codec bound to one host context.
///
/// It preserves retained undo/redo, selection, pending formats and exact revisions.
/// Decoding creates a new exclusive owner with fresh process-local observation tokens.
/// Assets remain semantic references: neither raster bytes nor upload status are embedded.
#[derive(Clone, Debug)]
pub struct RichSessionJsonCodec {
    pub(super) context: EditorContext,
    pub(super) max_json_bytes: usize,
    pub(super) max_entries: usize,
    pub(super) document_selection: bool,
}
impl RichSessionJsonCodec {
    /// Bind a separate local rich codec with a 16 MiB and 1000 retained-entry budget.
    #[must_use]
    pub fn new(context: EditorContext) -> Self {
        Self {
            context,
            max_json_bytes: 16 * 1024 * 1024,
            max_entries: 1000,
            document_selection: false,
        }
    }
    /// Set an independent serialized checkpoint byte budget; document limits still apply.
    #[must_use]
    pub const fn with_max_json_bytes(mut self, maximum: usize) -> Self {
        self.max_json_bytes = maximum;
        self
    }
    /// Set a checked independent retained-entry limit; runtime capacity is preserved separately.
    #[must_use]
    pub fn with_max_history_entries(mut self, maximum: HistoryCapacity) -> Self {
        self.max_entries = maximum.as_usize();
        self
    }
    /// Encode a coherent local owner after replay and active-policy admission.
    ///
    /// # Errors
    /// Rejects incompatible schemas, tighter host limits, incoherent history or byte/entry limits.
    pub fn encode(&self, session: &RichLocalSession) -> Result<String, RichSessionCodecError> {
        // Omitting an admitted partition would silently change future Undo/Redo.
        if session.typing_history_enabled() {
            return Err(RichSessionCodecError::Format);
        }
        Ok(self.encode_explicit_records(session, false)?.json)
    }
    pub(super) fn encode_explicit_records(
        &self,
        session: &RichLocalSession,
        force_compact: bool,
    ) -> Result<EncodedSession, RichSessionCodecError> {
        let checkpoint = session.durable_checkpoint()?;
        let base_bytes = self.validate_encode_snapshot(&checkpoint)?;
        if let Some(encoded) = self.try_explicit_encoding(&checkpoint, force_compact)? {
            return Ok(encoded);
        }
        let compact = compact_entries(self, &checkpoint, base_bytes)?;
        self.encode_compact_snapshot(&checkpoint, &compact)
    }

    pub(super) async fn encode_snapshot_async<F>(
        &self,
        checkpoint: &Checkpoint,
        force_compact: bool,
        digest: &mut impl FnMut(&str) -> F,
    ) -> Result<EncodedSession, RichSessionCodecError>
    where
        F: Future<Output = Result<Option<String>, RichSessionCodecError>>,
    {
        let base_bytes = self.validate_encode_snapshot(checkpoint)?;
        if let Some(encoded) = self.try_explicit_encoding(checkpoint, force_compact)? {
            return Ok(encoded);
        }
        let compact = compact_entries_async(self, checkpoint, base_bytes, digest).await?;
        self.encode_compact_snapshot(checkpoint, &compact)
    }

    fn validate_encode_snapshot(
        &self,
        checkpoint: &Checkpoint,
    ) -> Result<usize, RichSessionCodecError> {
        let document_scope = |m: &crate::rich_content::local_session::durable::Metadata| {
            matches!(m.selection, Some(crate::rich_content::RichSelectionKind::Document))
        };
        if !self.document_selection
            && (document_scope(&checkpoint.base_metadata)
                || document_scope(&checkpoint.current)
                || checkpoint
                    .entries
                    .iter()
                    .any(|e| document_scope(&e.before) || document_scope(&e.after)))
        {
            return Err(RichSessionCodecError::Format);
        }
        if checkpoint.entries.len() > self.max_entries {
            return Err(RichSessionCodecError::Limit);
        }
        RichLocalSession::restore_checkpoint(self.context.clone(), checkpoint.clone())?;
        // The embedded base must fit its own Document V2 byte budget as well
        // as the outer checkpoint budget, so every emitted checkpoint decodes.
        Ok(DocumentJsonCodecV2::new(self.context.schema().clone())
            .with_limits(self.context.limits().clone())
            .encode(checkpoint.base.document())?
            .len())
    }

    fn try_explicit_encoding(
        &self,
        checkpoint: &Checkpoint,
        force_compact: bool,
    ) -> Result<Option<EncodedSession>, RichSessionCodecError> {
        if force_compact {
            return Ok(None);
        }
        let explicit = CheckpointEncoding(checkpoint, self.document_selection, None, &self.context);
        match self.encode_checked(&explicit) {
            Ok(json) => Ok(Some(EncodedSession { json, version: RICH_SESSION_FORMAT_VERSION })),
            Err(RichSessionCodecError::Limit) => Ok(None),
            Err(error) => Err(error),
        }
    }

    fn encode_compact_snapshot(
        &self,
        checkpoint: &Checkpoint,
        compact: &[CompactRewrite],
    ) -> Result<EncodedSession, RichSessionCodecError> {
        let encoding =
            CheckpointEncoding(checkpoint, self.document_selection, Some(compact), &self.context);
        let json = self.encode_checked(&encoding)?;
        Ok(EncodedSession { json, version: COMPACT_SESSION_FORMAT_VERSION })
    }

    fn encode_checked(
        &self,
        encoding: &CheckpointEncoding<'_>,
    ) -> Result<String, RichSessionCodecError> {
        let mut counter = JsonByteCounter::new(self.max_json_bytes);
        let result = serde_json::to_writer(&mut counter, encoding);
        if counter.exceeded() {
            return Err(RichSessionCodecError::Limit);
        }
        result.map_err(|error| JsonFailure::from_serde(&error))?;
        serde_json::to_string(encoding).map_err(|error| JsonFailure::from_serde(&error).into())
    }
    /// Decode and replay every retained local entry before returning a fresh exclusive owner.
    ///
    /// # Errors
    /// Rejects unknown/duplicate fields, unsupported envelopes, invalid boundaries,
    /// stale branch guards, bad saved metadata or resource limits atomically.
    pub fn decode(&self, input: &str) -> Result<RichLocalSession, RichSessionCodecError> {
        self.decode_records(input, None)
    }

    pub(super) fn decode_records(
        &self,
        input: &str,
        expected_version: Option<u32>,
    ) -> Result<RichLocalSession, RichSessionCodecError> {
        let (record, base) = self.prepare_records(input, expected_version)?;
        let entries = if record.format_version == COMPACT_SESSION_FORMAT_VERSION {
            decode_compact_entries(
                self,
                record.entries.get(),
                base.clone(),
                self.compact_budget(&record)?,
            )?
        } else {
            entries(self, record.entries.get())?
        };
        self.restore_records(&record, base, entries)
    }

    pub(super) async fn decode_records_async<F>(
        &self,
        input: &str,
        expected_version: u32,
        digest: impl FnMut(&str) -> F,
    ) -> Result<RichLocalSession, RichSessionCodecError>
    where
        F: Future<Output = Result<Option<String>, RichSessionCodecError>>,
    {
        let (record, base) = self.prepare_records(input, Some(expected_version))?;
        let entries = if record.format_version == COMPACT_SESSION_FORMAT_VERSION {
            decode_compact_entries_async(
                self,
                record.entries.get(),
                base.clone(),
                self.compact_budget(&record)?,
                digest,
            )
            .await?
        } else {
            entries(self, record.entries.get())?
        };
        self.restore_records(&record, base, entries)
    }

    fn prepare_records<'a>(
        &self,
        input: &'a str,
        expected_version: Option<u32>,
    ) -> Result<(Envelope<'a>, RichDocument), RichSessionCodecError> {
        if input.len() > self.max_json_bytes {
            return Err(RichSessionCodecError::Limit);
        }
        let record: Envelope<'_> =
            serde_json::from_str(input).map_err(|error| JsonFailure::from_serde(&error))?;
        let format = if self.document_selection {
            super::rich_document_session_json::RICH_DOCUMENT_SESSION_FORMAT
        } else {
            RICH_SESSION_FORMAT
        };
        let version = if self.document_selection {
            super::rich_document_session_json::RICH_DOCUMENT_SESSION_FORMAT_VERSION
        } else {
            RICH_SESSION_FORMAT_VERSION
        };
        if record.format != format
            || (record.format_version != version
                && record.format_version != COMPACT_SESSION_FORMAT_VERSION)
            || expected_version.is_some_and(|expected| expected != record.format_version)
        {
            return Err(RichSessionCodecError::Format);
        }
        let codec = DocumentJsonCodecV2::new(self.context.schema().clone())
            .with_limits(self.context.limits().clone());
        let base = RichDocument::try_admit(
            self.context.schema(),
            codec.decode(record.base_document.get())?,
            self.context.limits(),
        )?;
        Ok((record, base))
    }

    fn compact_budget(&self, record: &Envelope<'_>) -> Result<usize, RichSessionCodecError> {
        let mut remaining = replay_budget(self);
        charge(&mut remaining, record.base_document.get().len())?;
        Ok(remaining)
    }

    fn restore_records(
        &self,
        record: &Envelope<'_>,
        base: RichDocument,
        entries: Vec<Entry>,
    ) -> Result<RichLocalSession, RichSessionCodecError> {
        let checkpoint = Checkpoint {
            base,
            base_metadata: metadata(self, record.base_state.get())?,
            entries,
            current: metadata(self, record.current_state.get())?,
            cursor: usize::try_from(record.cursor).map_err(|_| RichSessionCodecError::Value)?,
            capacity: HistoryCapacity::try_new(record.history_capacity)
                .map_err(|_| RichSessionCodecError::Value)?,
        };
        Ok(RichLocalSession::restore_checkpoint(self.context.clone(), checkpoint)?)
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Envelope<'a> {
    format: String,
    format_version: u32,
    #[serde(borrow)]
    base_document: &'a RawValue,
    #[serde(borrow)]
    base_state: &'a RawValue,
    #[serde(borrow)]
    entries: &'a RawValue,
    cursor: u32,
    history_capacity: u32,
    #[serde(borrow)]
    current_state: &'a RawValue,
}
