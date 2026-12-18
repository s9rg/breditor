//! Borrowed deterministic checkpoint encoding with exact decimal revisions.

use super::{
    document_encoding::{DocumentEncodingV2, FormatSetEncoding, NodeEncoding},
    rich_selection_record::SelectionRecord,
    rich_session_delta::CompactRewrite,
    rich_session_json::{
        COMPACT_SESSION_FORMAT_VERSION, RICH_SESSION_FORMAT, RICH_SESSION_FORMAT_VERSION,
    },
};
use crate::{
    record::DecimalU64Record,
    rich_content::local_session::{
        durable::{Checkpoint, Entry, Metadata},
        local_rewrite::LocalRewrite,
    },
    state::EditorContext,
};
use serde::{
    Serialize,
    ser::{SerializeSeq, SerializeStruct},
};

pub(super) struct CheckpointEncoding<'a>(
    pub(super) &'a Checkpoint,
    pub(super) bool,
    pub(super) Option<&'a [CompactRewrite]>,
    pub(super) &'a EditorContext,
);
impl Serialize for CheckpointEncoding<'_> {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut record = serializer.serialize_struct("RichSessionV1", 8)?;
        record.serialize_field(
            "format",
            if self.1 {
                super::rich_document_session_json::RICH_DOCUMENT_SESSION_FORMAT
            } else {
                RICH_SESSION_FORMAT
            },
        )?;
        record.serialize_field(
            "formatVersion",
            &if self.2.is_some() {
                COMPACT_SESSION_FORMAT_VERSION
            } else if self.1 {
                super::rich_document_session_json::RICH_DOCUMENT_SESSION_FORMAT_VERSION
            } else {
                RICH_SESSION_FORMAT_VERSION
            },
        )?;
        record.serialize_field("baseDocument", &DocumentEncodingV2::new(self.0.base.document()))?;
        record.serialize_field("baseState", &MetadataEncoding(&self.0.base_metadata, self.1))?;
        record.serialize_field("entries", &EntriesEncoding(self.0, self.1, self.2, self.3))?;
        record.serialize_field("cursor", &self.0.cursor)?;
        record.serialize_field("historyCapacity", &self.0.capacity.get())?;
        record.serialize_field("currentState", &MetadataEncoding(&self.0.current, self.1))?;
        record.end()
    }
}
struct MetadataEncoding<'a>(&'a Metadata, bool);
impl Serialize for MetadataEncoding<'_> {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut record = serializer.serialize_struct("RichStateMetadataV1", 3)?;
        let selection = self.0.selection.as_ref().and_then(SelectionRecord::downgrade);
        record.serialize_field(
            "selection",
            &selection.as_deref().map(|s| SelectionEncoding(s, self.1)),
        )?;
        record
            .serialize_field("pendingFormats", &self.0.pending.as_ref().map(FormatSetEncoding))?;
        record.serialize_field("revision", &DecimalU64Record::new(self.0.revision.get()))?;
        record.end()
    }
}
struct EntriesEncoding<'a>(&'a Checkpoint, bool, Option<&'a [CompactRewrite]>, &'a EditorContext);
impl Serialize for EntriesEncoding<'_> {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut seq = serializer.serialize_seq(Some(self.0.entries.len()))?;
        if let Some(compact) = self.2 {
            // Compact records already carry their target; no branch replay is needed.
            for (entry, rewrite) in self.0.entries.iter().zip(compact) {
                seq.serialize_element(&EntryEncoding(entry, self.1, Branch::Compact(rewrite)))?;
            }
            return seq.end();
        }
        // Explicit records replay one boundary at a time to derive each branch.
        for step in self.0.replay(self.3) {
            let step = step.map_err(|_| serde::ser::Error::custom("local history replay"))?;
            seq.serialize_element(&EntryEncoding(step.entry, self.1, Branch::Full(&step.rewrite)))?;
        }
        seq.end()
    }
}
enum Branch<'a> {
    Full(&'a LocalRewrite),
    Compact(&'a CompactRewrite),
}
struct EntryEncoding<'a>(&'a Entry, bool, Branch<'a>);
impl Serialize for EntryEncoding<'_> {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut record = serializer.serialize_struct("RichEntryV1", 5)?;
        let target = match &self.2 {
            Branch::Full(rewrite) => rewrite.target.as_ref(),
            Branch::Compact(rewrite) => rewrite.target.as_ref(),
        };
        record.serialize_field("target", &target.map(crate::rich_content::BlockId::as_str))?;
        match &self.2 {
            Branch::Compact(rewrite) => {
                record.serialize_field("expectedSha256", &rewrite.expected_sha256)?;
                record.serialize_field("replacement", &rewrite.replacement)?;
            }
            Branch::Full(rewrite) => {
                record.serialize_field("expected", &NodeEncoding(&rewrite.expected))?;
                record.serialize_field("replacement", &NodeEncoding(&rewrite.replacement))?;
            }
        }
        record.serialize_field("before", &MetadataEncoding(&self.0.before, self.1))?;
        record.serialize_field("after", &MetadataEncoding(&self.0.after, self.1))?;
        record.end()
    }
}
struct SelectionEncoding<'a>(&'a crate::rich_content::RichSelectionKind, bool);
impl Serialize for SelectionEncoding<'_> {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        if let Some(record) = SelectionRecord::from_kind(self.0) {
            return record.serialize(serializer);
        }
        if !self.1 {
            return Err(serde::ser::Error::custom(
                "document selection requires its explicit session family",
            ));
        }
        let mut record = serializer.serialize_struct("RichDocumentSelectionV1", 1)?;
        record.serialize_field("kind", "document")?;
        record.end()
    }
}
