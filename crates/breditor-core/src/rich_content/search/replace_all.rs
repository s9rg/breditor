//! Replace All: capture every complete native match as one bounded, source-proved plan.
//!
//! 1. **Identity.** Not a serialized command: the query and template are transient
//!    intent. Local history records the planned splices through the existing
//!    recovered-rewrite recipe; shared history records `breditor/shared-search-session`
//!    format 1 semantic replacements (`docs/RICH_SEARCH.md`).
//! 2. **Preconditions.** The results must be complete and bound to the exact source;
//!    owners re-check the live publication, write policy and restricted-editing policy.
//! 3. **Operations.** One ordered set of original-character text splices, one per
//!    changed hit, assembled once and admitted as a whole final tree.
//! 4. **Selection and pending formats.** The actual selection is mapped through the
//!    descending splices; a mapped caret keeps its admitted pending formats.
//! 5. **History.** Every replacement is one Undo group, separate from adjacent typing.
//!    Identity-only or no-hit plans publish nothing and keep Redo.
//! 6. **Stale input and replay.** A changed source fails with
//!    [`RichSearchError::StaleSource`]; replay never reruns the query.
//! 7. **Failures.** Payload-free [`RichSearchError`] values; no prefix is installed.
//! 8. **Laws.** Hits touching a mention are never results. If any hit touches a
//!    footnote anchor, or its insertion would inherit a mention or footnote format,
//!    the whole plan fails with [`RichSearchError::Protected`]: a mixed
//!    protected/editable Replace All changes nothing, and callers narrow the query
//!    to the eligible hits instead. Formats are never stripped, and a successful
//!    plan reports zero [`RichSearchReplacePlan::protected_matches`]. For example,
//!    replacing canonical
//!    `cafe` + U+0301 in `Café cafe\u{301}` with `tea` yields `tea tea` and one Undo
//!    step restores both spellings exactly.
use super::{RichSearchError, RichSearchReplacePlan, RichSearchReplacement, RichSearchResults};

/// Plan all non-overlapping source matches; failure returns no truncated prefix.
/// # Errors
/// Rejects invalid capture templates even without hits, any protected hit
/// ([`RichSearchError::Protected`]), excessive aggregate expansion or contradictions
/// of the retained native source. This function never mutates an owner.
pub fn plan_rich_search_replace_all(
    results: &RichSearchResults,
    replacement: &RichSearchReplacement,
) -> Result<RichSearchReplacePlan, RichSearchError> {
    super::replacement_plan::build(results, 0..results.matches().len(), replacement)
}
