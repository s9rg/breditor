//! Immutable semantic splices over original characters, not whole-block shared writes.
use super::{
    RICH_SEARCH_MAX_INSERTED_BYTES, RICH_SEARCH_MAX_TEXT_BYTES, RichSearchError,
    RichSearchReplacement, RichSearchResults, domains, protected, replacement_template::Template,
};
use crate::{
    document::{FormatSet, NodeRef, TextFragment, TextRun},
    position::TextOffset,
    rich_content::{BlockId, RichDocument},
};
use std::{fmt, ops::Range};

/// One non-identity edit in original block-relative coordinates.
#[derive(Clone, Eq, PartialEq)]
pub struct RichSearchTextEdit {
    pub(super) block: BlockId,
    pub(super) start: TextOffset,
    pub(super) end: TextOffset,
    pub(super) bytes: Range<usize>,
    pub(super) inserted: TextFragment,
}

impl RichSearchTextEdit {
    /// Stable semantic text domain; not a DOM path or replication credential.
    #[must_use]
    pub const fn block(&self) -> &BlockId {
        &self.block
    }
    /// Inclusive original scalar-aligned UTF-16 boundary.
    #[must_use]
    pub const fn start(&self) -> TextOffset {
        self.start
    }
    /// Exclusive original boundary; equal endpoints describe insertion.
    #[must_use]
    pub const fn end(&self) -> TextOffset {
        self.end
    }
    /// Exact checked inserted text and its native inherited formatting.
    #[must_use]
    pub const fn inserted(&self) -> &TextFragment {
        &self.inserted
    }
}

impl fmt::Debug for RichSearchTextEdit {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("RichSearchTextEdit")
            .field("block", &self.block)
            .field("start", &self.start)
            .field("end", &self.end)
            .field("inserted_bytes", &self.inserted.text_bytes())
            .finish_non_exhaustive()
    }
}

/// Complete native replacement intent, retaining the exact accepted source tree.
///
/// Fields are private and no unchecked constructor/decoder exists. A shared owner
/// must additionally check its live causal observation and lower the original
/// character ranges. This plan is neither shared mutation nor durable query replay.
#[derive(Clone)]
pub struct RichSearchReplacePlan {
    pub(super) source: RichDocument,
    pub(super) edits: Vec<RichSearchTextEdit>,
    pub(super) selected_matches: usize,
    pub(super) protected_matches: usize,
    pub(super) inserted_bytes: usize,
}

impl RichSearchReplacePlan {
    /// Changed edits in semantic domain order and ascending original offsets.
    /// Identity replacements are absent, preserving all original formats/IDs.
    #[must_use]
    pub fn edits(&self) -> &[RichSearchTextEdit] {
        &self.edits
    }
    /// Planned hits, including identities which deliberately create no edit and
    /// excluding protected hits that Replace All skipped.
    #[must_use]
    pub const fn selected_matches(&self) -> usize {
        self.selected_matches
    }
    /// Hits Replace All skipped because they touch a footnote anchor or would inherit
    /// an entity format; never edited.
    #[must_use]
    pub const fn protected_matches(&self) -> usize {
        self.protected_matches
    }
    /// Aggregate changed insertion size admitted before allocating expanded text.
    #[must_use]
    pub const fn inserted_bytes(&self) -> usize {
        self.inserted_bytes
    }
    /// Check the entire original AST and binding, not only each matched substring.
    /// # Errors
    /// Rejects changed, foreign or schema-incompatible source documents.
    pub fn validate_for(&self, document: &RichDocument) -> Result<(), RichSearchError> {
        super::results::validate_source(&self.source, document)
    }
}

impl fmt::Debug for RichSearchReplacePlan {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("RichSearchReplacePlan")
            .field("selected_matches", &self.selected_matches)
            .field("protected_matches", &self.protected_matches)
            .field("edits", &self.edits.len())
            .field("inserted_bytes", &self.inserted_bytes)
            .finish_non_exhaustive()
    }
}

pub(super) struct Domain {
    pub(super) text: String,
    ends: Vec<(usize, FormatSet)>,
}
impl Domain {
    fn load(document: &RichDocument, block: &BlockId) -> Result<Self, RichSearchError> {
        let text = domains::text(document, block, RICH_SEARCH_MAX_TEXT_BYTES)?;
        Self::from_text(document, block, text)
    }
    pub(super) fn from_text(
        document: &RichDocument,
        block: &BlockId,
        text: String,
    ) -> Result<Self, RichSearchError> {
        let node = document
            .block_path(block)
            .and_then(|path| document.document().node_at(path).ok())
            .and_then(NodeRef::as_element)
            .ok_or(RichSearchError::Invariant)?;
        let mut end = 0;
        let mut ends = Vec::new();
        for child in node.children() {
            let run = child.as_text().ok_or(RichSearchError::Invariant)?;
            end += run.text().len();
            ends.push((end, run.formats().clone()));
        }
        Ok(Self { text, ends })
    }
    /// Formats of the run containing `byte` (the following run at a boundary).
    ///
    /// Shared by recorded semantic replacements (shared-search replay and case change),
    /// which must keep every original format, including footnotes.
    pub(super) fn formats(&self, byte: usize) -> FormatSet {
        let index = self.ends.partition_point(|(end, _)| *end <= byte);
        self.ends
            .get(index)
            .or_else(|| self.ends.last())
            .map_or_else(FormatSet::default, |(_, formats)| formats.clone())
    }
}

/// One loaded domain and its footnote-anchor byte ranges.
type CachedDomain<'a> = (&'a BlockId, Domain, Vec<(usize, usize)>);

/// What a plan does with a protected hit (footnote anchor or entity inheritance).
#[derive(Clone, Copy, Eq, PartialEq)]
pub(super) enum ProtectedHits {
    /// Replace One: refuse the whole plan with [`RichSearchError::Protected`].
    Refuse,
    /// Replace All: leave the hit unchanged and count it.
    Skip,
}

/// Whether replacement must leave this hit unchanged (a footnote anchor it touches, or an
/// entity format its replacement would inherit).
fn is_protected(domain: &Domain, anchors: &[(usize, usize)], span: &Range<usize>) -> bool {
    protected::touches(anchors, span.start, span.end)
        || protected::inherits_entity(&domain.formats(span.start))
}
/// Matches every replacement plan treats as protected: Replace One refuses them and Replace
/// All skips them. It depends only on the retained source and the hit, not on the replacement.
pub(super) fn protected_count(results: &RichSearchResults) -> Result<usize, RichSearchError> {
    let mut count = 0;
    let mut cached: Option<CachedDomain<'_>> = None;
    for found in &results.matches {
        if cached.as_ref().is_none_or(|(block, _, _)| *block != &found.block) {
            cached = Some((
                &found.block,
                Domain::load(&results.source, &found.block)?,
                protected::footnote_anchors(&results.source, &found.block)?,
            ));
        }
        let (_, domain, anchors) = cached.as_ref().ok_or(RichSearchError::Invariant)?;
        let span =
            found.captures.first().and_then(Clone::clone).ok_or(RichSearchError::Invariant)?;
        count += usize::from(is_protected(domain, anchors, &span));
    }
    Ok(count)
}

pub(super) fn build(
    results: &RichSearchResults,
    indices: impl IntoIterator<Item = usize>,
    replacement: &RichSearchReplacement,
    policy: ProtectedHits,
) -> Result<RichSearchReplacePlan, RichSearchError> {
    let template = Template::compile(replacement, results)?;
    let mut plan = RichSearchReplacePlan {
        source: results.source.clone(),
        edits: Vec::new(),
        selected_matches: 0,
        protected_matches: 0,
        inserted_bytes: 0,
    };
    let mut cached: Option<CachedDomain<'_>> = None;
    for index in indices {
        let found = results.matches.get(index).ok_or(RichSearchError::Index)?;
        if cached.as_ref().is_none_or(|(block, _, _)| *block != &found.block) {
            cached = Some((
                &found.block,
                Domain::load(&results.source, &found.block)?,
                protected::footnote_anchors(&results.source, &found.block)?,
            ));
        }
        let (_, domain, anchors) = cached.as_ref().ok_or(RichSearchError::Invariant)?;
        let span =
            found.captures.first().and_then(Clone::clone).ok_or(RichSearchError::Invariant)?;
        if is_protected(domain, anchors, &span) {
            if policy == ProtectedHits::Refuse {
                return Err(RichSearchError::Protected);
            }
            plan.protected_matches += 1;
            continue;
        }
        plan.selected_matches += 1;
        let Some(text) = template.expand(
            &domain.text,
            found,
            RICH_SEARCH_MAX_INSERTED_BYTES - plan.inserted_bytes,
        )?
        else {
            continue;
        };
        let bytes =
            found.captures.first().and_then(Clone::clone).ok_or(RichSearchError::Invariant)?;
        plan.inserted_bytes += text.len();
        let inserted = if text.is_empty() {
            TextFragment::empty()
        } else {
            TextRun::try_new(text, domain.formats(bytes.start))
                .map(TextFragment::from)
                .map_err(|_| RichSearchError::ReplacementLimit)?
        };
        plan.edits.push(RichSearchTextEdit {
            block: found.block.clone(),
            start: found.start,
            end: found.end,
            bytes,
            inserted,
        });
    }
    Ok(plan)
}
