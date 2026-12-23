//! Exact incremental size of the compact Document V2 JSON that [`DocumentJsonCodecV2`] writes.
//!
//! [`DocumentJsonCodecV2`]: super::DocumentJsonCodecV2

use serde::{Serialize, ser::SerializeSeq};

use crate::{
    document::{Document, NodeRef},
    schema::{SchemaFingerprint, SchemaId},
};

use super::{
    document_encoding::{NodeEncoding, serialize_element, serialize_v2_envelope},
    json_size::JsonByteCounter,
};

/// Exact encoded byte count of a document's Document V2 JSON, remembered between measurements.
///
/// The count equals the length of [`DocumentJsonCodecV2::encode`] output for the same
/// document. After the first measurement, a later one counts only the children that differ from
/// the previously measured document (shared allocations are skipped without a comparison), so
/// measuring each edit of a large document costs about the size of the edited branch, not the
/// whole document.
///
/// The memo is process-local runtime state: it is never persisted, compared or encoded.
///
/// [`DocumentJsonCodecV2::encode`]: super::DocumentJsonCodecV2::encode
#[derive(Clone, Debug, Default)]
pub struct DocumentV2SizeMemo {
    last: Option<Measured>,
}

#[derive(Clone, Debug)]
struct Measured {
    schema: SchemaId,
    fingerprint: SchemaFingerprint,
    root: NodeRef,
    bytes: u64,
}

impl DocumentV2SizeMemo {
    /// Returns the exact encoded byte count of `document` and remembers it.
    ///
    /// A count that cannot be represented saturates at [`u64::MAX`], so callers that compare it
    /// with a limit fail closed.
    pub fn measure(&mut self, document: &Document) -> u64 {
        let bytes = match &self.last {
            Some(last)
                if &last.schema == document.schema()
                    && last.fingerprint == document.schema_fingerprint() =>
            {
                let mut delta = Delta::default();
                delta.between(&last.root, document.root());
                last.bytes.saturating_add(delta.added).saturating_sub(delta.removed)
            }
            _ => document_bytes(document),
        };
        self.last = Some(Measured {
            schema: document.schema().clone(),
            fingerprint: document.schema_fingerprint(),
            root: document.root().clone(),
            bytes,
        });
        bytes
    }
}

/// Bytes added and removed between two trees; kept apart so neither side ever goes negative.
#[derive(Default)]
struct Delta {
    added: u64,
    removed: u64,
}

impl Delta {
    fn between(&mut self, old: &NodeRef, new: &NodeRef) {
        if old.shares_allocation_with(new) {
            return;
        }
        let (Some(old_element), Some(new_element)) = (old.as_element(), new.as_element()) else {
            self.replace(std::slice::from_ref(old), std::slice::from_ref(new));
            return;
        };
        self.add(element_header_bytes(new_element), element_header_bytes(old_element));
        let old_children = old_element.children();
        let new_children = new_element.children();
        let (old_len, new_len) = (old_children.len(), new_children.len());
        let shared = old_len.min(new_len);
        // Equal children encode to equal bytes. Compare values, not only allocations: an edit that
        // rebuilds a long run list (typing in a paragraph of formatted runs) shares no run with
        // the old list, and counting both lists would cost the whole paragraph. `==` returns at
        // once for a shared allocation.
        let same = |old_index: usize, new_index: usize| {
            matches!(
                (old_children.get(old_index), new_children.get(new_index)),
                (Some(old), Some(new)) if old == new
            )
        };
        let mut prefix = 0;
        while prefix < shared && same(prefix, prefix) {
            prefix += 1;
        }
        let mut suffix = 0;
        while prefix + suffix < shared && same(old_len - 1 - suffix, new_len - 1 - suffix) {
            suffix += 1;
        }
        // Commas between children: n children are joined by n - 1 separators.
        self.add(as_u64(new_len.saturating_sub(1)), as_u64(old_len.saturating_sub(1)));
        let old_middle: Vec<&NodeRef> =
            old_children.iter().skip(prefix).take(old_len - prefix - suffix).collect();
        let new_middle: Vec<&NodeRef> =
            new_children.iter().skip(prefix).take(new_len - prefix - suffix).collect();
        if let ([old_child], [new_child]) = (old_middle.as_slice(), new_middle.as_slice()) {
            // One child rewritten in place (typing, a format change): descend into it.
            self.between(old_child, new_child);
        } else {
            for child in new_middle {
                self.added = self.added.saturating_add(node_bytes(child));
            }
            for child in old_middle {
                self.removed = self.removed.saturating_add(node_bytes(child));
            }
        }
    }

    fn replace(&mut self, old: &[NodeRef], new: &[NodeRef]) {
        for node in new {
            self.added = self.added.saturating_add(node_bytes(node));
        }
        for node in old {
            self.removed = self.removed.saturating_add(node_bytes(node));
        }
    }

    fn add(&mut self, added: u64, removed: u64) {
        self.added = self.added.saturating_add(added);
        self.removed = self.removed.saturating_add(removed);
    }
}

fn document_bytes(document: &Document) -> u64 {
    // The envelope around a `null` root, minus those four bytes, plus the root itself.
    count(|counter| serialize_v2_envelope(document, &(), &mut serde_json::Serializer::new(counter)))
        .saturating_sub(4)
        .saturating_add(node_bytes(document.root()))
}

fn node_bytes(node: &NodeRef) -> u64 {
    count(|counter| NodeEncoding(node).serialize(&mut serde_json::Serializer::new(counter)))
}

/// One element record with an empty child list (`[]`).
fn element_header_bytes(element: &crate::document::ElementNode) -> u64 {
    count(|counter| {
        serialize_element(element, &NoChildren, &mut serde_json::Serializer::new(counter))
    })
}

struct NoChildren;

impl Serialize for NoChildren {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_seq(Some(0))?.end()
    }
}

fn count(write: impl FnOnce(&mut JsonByteCounter) -> Result<(), serde_json::Error>) -> u64 {
    let mut counter = JsonByteCounter::new(usize::MAX);
    match write(&mut counter) {
        Ok(()) => as_u64(counter.bytes()),
        Err(_) => u64::MAX,
    }
}

fn as_u64(value: usize) -> u64 {
    u64::try_from(value).unwrap_or(u64::MAX)
}

#[cfg(test)]
#[path = "document_v2_size_tests.rs"]
mod tests;
