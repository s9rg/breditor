use super::{RichWritingError, RichWritingTools, counts::DomainCounts, inspect::read};
use crate::rich_content::{BlockId, RichDocument};
use std::collections::HashMap;

struct Entry {
    text: String,
    counts: DomainCounts,
}

/// Owner-held memo that keeps writing reads cheap across publications.
///
/// A read still walks the admitted block structure, which is linear in the number
/// of blocks, but Unicode segmentation (the expensive part) runs only for text
/// domains whose exact text changed since the previous read through this index.
/// Entries are keyed by stable block identity and compared by exact text, so the
/// result always equals [`inspect_rich_writing_tools`](super::inspect_rich_writing_tools)
/// for the same document; a stale entry can never be reused. Entries for blocks
/// absent from the latest successful read are dropped, so memory stays within the
/// same 4 MiB text and 8,192-domain read limits. A failed read leaves the memo of
/// the previous successful read unchanged.
#[derive(Default)]
pub struct RichWritingIndex {
    entries: HashMap<BlockId, Entry>,
    reused: usize,
    measured: usize,
}
impl std::fmt::Debug for RichWritingIndex {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // Body text stays out of diagnostics.
        f.debug_struct("RichWritingIndex")
            .field("entries", &self.entries.len())
            .field("reused", &self.reused)
            .field("measured", &self.measured)
            .finish()
    }
}
impl RichWritingIndex {
    /// An empty memo; the first read measures every text domain.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }
    /// Same result as `inspect_rich_writing_tools`, reusing unchanged domains.
    ///
    /// # Errors
    /// Exactly the errors of a complete uncached read.
    pub fn inspect(
        &mut self,
        document: &RichDocument,
    ) -> Result<RichWritingTools, RichWritingError> {
        let mut previous = std::mem::take(&mut self.entries);
        let mut next = HashMap::with_capacity(previous.len());
        let (mut reused, mut measured) = (0, 0);
        let result = read(document, &mut |block, text| {
            let counts = match previous.remove(block) {
                Some(entry) if entry.text == text => {
                    reused += 1;
                    entry.counts
                }
                _ => {
                    measured += 1;
                    DomainCounts::measure(text)?
                }
            };
            next.insert(block.clone(), Entry { text: text.to_owned(), counts });
            Ok(counts)
        });
        match result {
            Ok(result) => {
                self.entries = next;
                (self.reused, self.measured) = (reused, measured);
                Ok(result)
            }
            Err(error) => {
                // Unvisited and revisited entries are both still exact for their text.
                previous.extend(next);
                self.entries = previous;
                Err(error)
            }
        }
    }
    /// Text domains whose segmentation the latest successful read reused.
    #[must_use]
    pub const fn last_reused_blocks(&self) -> usize {
        self.reused
    }
    /// Text domains the latest successful read segmented afresh.
    #[must_use]
    pub const fn last_measured_blocks(&self) -> usize {
        self.measured
    }
    /// Drop every memoized domain, for example before retiring an owner.
    pub fn clear(&mut self) {
        self.entries.clear();
        (self.reused, self.measured) = (0, 0);
    }
}
