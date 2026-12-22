//! Bounded history sequence and preflighted canonical branch/format admission.

use super::{
    JsonFailure, RichSessionCodecError,
    document_json::RecordBuilder,
    document_preflight::{preflight_document_root, preflight_document_root_failure},
    rich_selection_record::SelectionRecord,
    rich_session_delta::{BranchDelta, branch_digest, branch_json},
    rich_session_json::RichSessionJsonCodec,
};
use crate::{
    document::NodeRef,
    position::NodePath,
    record::{DecimalU64Record, FormatRecordV1, NodeRecordV1},
    rich_content::{
        BlockId, RichDocument,
        local_session::{
            durable::{Entry, Metadata, Recipe},
            history_delta::HistoryDelta,
            local_rewrite::LocalRewrite,
        },
    },
    state::Revision,
};
use serde::{
    Deserialize, Deserializer as _,
    de::{DeserializeSeed, Error as _, IgnoredAny, SeqAccess, Visitor},
};
use serde_json::value::RawValue;
use std::{fmt, future::Future};

pub(super) fn metadata(
    codec: &RichSessionJsonCodec,
    input: &str,
) -> Result<Metadata, RichSessionCodecError> {
    let record: StateRecord<'_> =
        serde_json::from_str(input).map_err(|error| json_failure(&error))?;
    let pending = if record.pending_formats.get() == "null" {
        None
    } else {
        // Use the existing canonical text-node grammar for formats, with a
        // nonempty sentinel solely for construction. Never admit it as content.
        let raw = format!(
            "{{\"kind\":\"text\",\"text\":\"\",\"formats\":{}}}",
            record.pending_formats.get()
        );
        preflight_document_root(&raw, codec.context.limits())
            .map_err(|error| json_failure(&error))?;
        let formats: Vec<FormatRecordV1> = serde_json::from_str(record.pending_formats.get())
            .map_err(|error| json_failure(&error))?;
        let node = RecordBuilder::new()
            .build_root(&NodeRecordV1::Text { text: "x".to_owned(), formats })?;
        Some(node.as_text().ok_or(RichSessionCodecError::Value)?.formats().clone())
    };
    Ok(Metadata {
        selection: record.selection.map(|raw| selection(codec, raw.get())).transpose()?,
        pending,
        revision: Revision::new(record.revision.get()),
    })
}

fn json_failure(error: &serde_json::Error) -> RichSessionCodecError {
    JsonFailure::from_serde(error).into()
}
fn selection(
    codec: &RichSessionJsonCodec,
    input: &str,
) -> Result<crate::rich_content::RichSelectionKind, RichSessionCodecError> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    enum DocumentSelectionKind {
        Document,
    }
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct DocumentSelection {
        kind: DocumentSelectionKind,
    }
    if codec.document_selection
        && matches!(
            serde_json::from_str::<DocumentSelection>(input),
            Ok(DocumentSelection { kind: DocumentSelectionKind::Document })
        )
    {
        return Ok(crate::rich_content::RichSelectionKind::Document);
    }
    let record: SelectionRecord = serde_json::from_str(input).map_err(|e| json_failure(&e))?;
    record.into_kind()
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct StateRecord<'a> {
    #[serde(deserialize_with = "required_option")]
    #[serde(borrow)]
    selection: Option<&'a RawValue>,
    #[serde(borrow)]
    pending_formats: &'a RawValue,
    revision: DecimalU64Record,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EntryRecord<'a> {
    #[serde(deserialize_with = "required_option")]
    target: Option<String>,
    #[serde(borrow)]
    expected: &'a RawValue,
    #[serde(borrow)]
    replacement: &'a RawValue,
    #[serde(borrow)]
    before: &'a RawValue,
    #[serde(borrow)]
    after: &'a RawValue,
}
fn required_option<'de, D: serde::Deserializer<'de>, T: Deserialize<'de>>(
    deserializer: D,
) -> Result<Option<T>, D::Error> {
    Option::<T>::deserialize(deserializer)
}

fn node(codec: &RichSessionJsonCodec, raw: &str) -> Result<NodeRef, RichSessionCodecError> {
    // Flag a refused resource ceiling so an over-limit history node gets the typed limit code.
    preflight_document_root_failure(raw, codec.context.limits())?;
    let record: NodeRecordV1 = super::document_preflight::from_preflighted_str(raw)
        .map_err(|error| json_failure(&error))?;
    Ok(RecordBuilder::new().build_root(&record)?)
}
impl EntryRecord<'_> {
    fn into_entry(self, codec: &RichSessionJsonCodec) -> Result<Entry, RichSessionCodecError> {
        Ok(Entry {
            before: metadata(codec, self.before.get())?,
            after: metadata(codec, self.after.get())?,
            recipe: Recipe::Rewrite(LocalRewrite {
                target: self
                    .target
                    .map(|value| BlockId::try_new(value).map_err(|_| RichSessionCodecError::Value))
                    .transpose()?,
                expected: node(codec, self.expected.get())?,
                replacement: node(codec, self.replacement.get())?,
            }),
        })
    }
}

pub(super) fn entries(
    codec: &RichSessionJsonCodec,
    input: &str,
) -> Result<Vec<Entry>, RichSessionCodecError> {
    let mut decoder = serde_json::Deserializer::from_str(input);
    let result =
        EntriesSeed(codec).deserialize(&mut decoder).map_err(|error| json_failure(&error))?;
    decoder.end().map_err(|error| json_failure(&error))?;
    Ok(result)
}
struct EntriesSeed<'a>(&'a RichSessionJsonCodec);
impl<'de> DeserializeSeed<'de> for EntriesSeed<'_> {
    type Value = Vec<Entry>;
    fn deserialize<D: serde::Deserializer<'de>>(self, decoder: D) -> Result<Self::Value, D::Error> {
        decoder.deserialize_seq(self)
    }
}
impl<'de> Visitor<'de> for EntriesSeed<'_> {
    type Value = Vec<Entry>;
    fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("a bounded rich local history sequence")
    }
    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
        let mut result = Vec::new();
        while result.len() < self.0.max_entries {
            let Some(record) = seq.next_element::<EntryRecord<'de>>()? else { return Ok(result) };
            result.push(record.into_entry(self.0).map_err(A::Error::custom)?);
        }
        if seq.next_element::<IgnoredAny>()?.is_some() {
            return Err(A::Error::custom("rich local history entry budget exceeded"));
        }
        Ok(result)
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct CompactEntryRecord<'a> {
    #[serde(deserialize_with = "required_option")]
    target: Option<String>,
    expected_sha256: &'a str,
    replacement: BranchDelta,
    #[serde(borrow)]
    before: &'a RawValue,
    #[serde(borrow)]
    after: &'a RawValue,
}

impl CompactEntryRecord<'_> {
    fn prepare(
        &mut self,
        document: &RichDocument,
    ) -> Result<PreparedBranch, RichSessionCodecError> {
        let target = self
            .target
            .take()
            .map(|value| BlockId::try_new(value).map_err(|_| RichSessionCodecError::Value))
            .transpose()?;
        let root = NodePath::root();
        let path = match &target {
            Some(id) => document.block_path(id).ok_or(RichSessionCodecError::Value)?,
            None => &root,
        };
        let expected =
            document.document().node_at(path).map_err(|_| RichSessionCodecError::Value)?.clone();
        let json = branch_json(&expected)?;
        Ok(PreparedBranch { target, expected, json })
    }

    fn into_entry(
        self,
        branch: PreparedBranch,
        digest: &str,
        codec: &RichSessionJsonCodec,
        document: &mut RichDocument,
        remaining: &mut usize,
    ) -> Result<Entry, RichSessionCodecError> {
        if digest != self.expected_sha256 {
            return Err(RichSessionCodecError::Value);
        }
        let replacement_json = self.replacement.reconstruct(
            &branch.json,
            codec.context.limits().max_json_bytes(),
            remaining,
        )?;
        let recipe = LocalRewrite {
            target: branch.target,
            expected: branch.expected,
            replacement: node(codec, &replacement_json)?,
        };
        let next = recipe.apply(&codec.context, document)?;
        // Keep only the compact change, never one complete branch copy per entry.
        let delta = HistoryDelta::between(document, &next);
        *document = next;
        Ok(Entry {
            before: metadata(codec, self.before.get())?,
            after: metadata(codec, self.after.get())?,
            recipe: Recipe::Delta(delta),
        })
    }
}

struct PreparedBranch {
    target: Option<BlockId>,
    expected: NodeRef,
    json: String,
}

pub(super) fn compact_entries(
    codec: &RichSessionJsonCodec,
    input: &str,
    document: RichDocument,
    remaining: usize,
) -> Result<Vec<Entry>, RichSessionCodecError> {
    let mut decoder = serde_json::Deserializer::from_str(input);
    let result = decoder
        .deserialize_seq(CompactEntries { codec, document, remaining })
        .map_err(|error| json_failure(&error))?;
    decoder.end().map_err(|error| json_failure(&error))?;
    Ok(result)
}

struct CompactEntries<'a> {
    codec: &'a RichSessionJsonCodec,
    document: RichDocument,
    remaining: usize,
}

impl<'de> Visitor<'de> for CompactEntries<'_> {
    type Value = Vec<Entry>;
    fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("a bounded compact rich local history sequence")
    }
    fn visit_seq<A: SeqAccess<'de>>(mut self, mut seq: A) -> Result<Self::Value, A::Error> {
        let mut result = Vec::new();
        while result.len() < self.codec.max_entries {
            let Some(mut record) = seq.next_element::<CompactEntryRecord<'de>>()? else {
                return Ok(result);
            };
            let branch = record.prepare(&self.document).map_err(A::Error::custom)?;
            let digest = branch_digest(&branch.json);
            let entry = record
                .into_entry(branch, &digest, self.codec, &mut self.document, &mut self.remaining)
                .map_err(A::Error::custom)?;
            result.push(entry);
        }
        if seq.next_element::<IgnoredAny>()?.is_some() {
            return Err(A::Error::custom("rich local history entry budget exceeded"));
        }
        Ok(result)
    }
}

pub(super) async fn compact_entries_async<F>(
    codec: &RichSessionJsonCodec,
    input: &str,
    mut document: RichDocument,
    mut remaining: usize,
    mut digest: impl FnMut(&str) -> F,
) -> Result<Vec<Entry>, RichSessionCodecError>
where
    F: Future<Output = Result<Option<String>, RichSessionCodecError>>,
{
    let mut decoder = serde_json::Deserializer::from_str(input);
    let records = decoder
        .deserialize_seq(CompactRecords(codec.max_entries))
        .map_err(|error| json_failure(&error))?;
    decoder.end().map_err(|error| json_failure(&error))?;
    let mut entries = Vec::with_capacity(records.len());
    for raw in records {
        let mut record: CompactEntryRecord<'_> =
            serde_json::from_str(raw.get()).map_err(|error| json_failure(&error))?;
        let branch = record.prepare(&document).map_err(replay_json_failure)?;
        let digest = digest(&branch.json).await?.unwrap_or_else(|| branch_digest(&branch.json));
        let entry = record
            .into_entry(branch, &digest, codec, &mut document, &mut remaining)
            .map_err(replay_json_failure)?;
        entries.push(entry);
    }
    Ok(entries)
}

fn replay_json_failure(error: RichSessionCodecError) -> RichSessionCodecError {
    json_failure(&serde_json::Error::custom(error))
}

struct CompactRecords(usize);

impl<'de> Visitor<'de> for CompactRecords {
    type Value = Vec<&'de RawValue>;
    fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("a bounded compact rich local history sequence")
    }
    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
        let mut records = Vec::new();
        while records.len() < self.0 {
            let Some(record) = seq.next_element::<&RawValue>()? else { return Ok(records) };
            records.push(record);
        }
        if seq.next_element::<IgnoredAny>()?.is_some() {
            return Err(A::Error::custom("compact rich local history entry budget exceeded"));
        }
        Ok(records)
    }
}
