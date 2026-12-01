//! Canonical (NFD) and full-case-folded literal keys, mapped back to whole grapheme clusters.
//!
//! Each extended grapheme cluster of a domain is keyed independently as
//! `NFD(fold(NFD(cluster)))` (folding only for case-insensitive queries). A key
//! occurrence is admitted only when it starts and ends exactly on cluster key
//! boundaries, so a reported original range is always a run of whole clusters:
//! it never splits a combining sequence, an emoji sequence or a surrogate pair.
//!
//! Folding is the Unicode default *full* case folding (`CaseFolding.txt` status C
//! and F, never T): `ß`, `ẞ` and `SS` are equal, `ﬁ` equals `fi`, final sigma
//! equals sigma. No locale tailoring is applied. In particular the Turkic
//! dotless `ı` (U+0131) folds only to itself, so it matches neither `i` nor `I`;
//! `I` folds to `i`; and dotted capital `İ` (U+0130) folds to `i` + U+0307, so it
//! matches `i̇` but not a plain `i`.
use super::RichSearchError;
use unicode_normalization::UnicodeNormalization;
use unicode_segmentation::UnicodeSegmentation;

/// The comparison key of a pattern or one cluster.
pub(super) fn key(text: &str, fold: bool) -> String {
    if !fold {
        return text.nfd().collect();
    }
    let mut folded = String::with_capacity(text.len());
    for character in text.nfd() {
        fold_char(character, &mut folded);
    }
    folded.nfd().collect()
}

/// Default full case folding for one scalar.
///
/// `lower(upper(lower(c)))` reproduces the default full folding equivalence
/// classes (for example `ẞ` → `ß` → `SS` → `ss`), except for U+0131, whose only
/// case mapping is the Turkic tailoring that default folding excludes.
fn fold_char(character: char, output: &mut String) {
    if character == '\u{131}' {
        output.push(character);
        return;
    }
    for lower in character.to_lowercase() {
        for upper in lower.to_uppercase() {
            output.extend(upper.to_lowercase());
        }
    }
}

/// One domain's concatenated cluster keys with their original byte boundaries.
pub(super) struct KeyedDomain {
    pub(super) key: String,
    /// Ascending `(key byte, original byte)` cluster starts plus the closing pair.
    boundaries: Vec<(usize, usize)>,
}

impl KeyedDomain {
    /// Key every cluster, charging the produced key bytes against `budget`.
    pub(super) fn new(text: &str, fold: bool, budget: &mut usize) -> Result<Self, RichSearchError> {
        let mut result = Self { key: String::with_capacity(text.len()), boundaries: Vec::new() };
        for (start, cluster) in text.grapheme_indices(true) {
            result.boundaries.push((result.key.len(), start));
            result.key.push_str(&key(cluster, fold));
            if result.key.len() > *budget {
                return Err(RichSearchError::WorkLimit);
            }
        }
        result.boundaries.push((result.key.len(), text.len()));
        *budget -= result.key.len();
        Ok(result)
    }
    /// The original byte offset of a key boundary, or `None` inside a cluster key.
    pub(super) fn original(&self, key_offset: usize) -> Option<usize> {
        self.boundaries
            .binary_search_by_key(&key_offset, |(key, _)| *key)
            .ok()
            .and_then(|index| self.boundaries.get(index))
            .map(|(_, original)| *original)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn default_full_folding_samples_follow_case_folding_txt() {
        for (input, expected) in [
            ("ß", "ss"),
            ("ẞ", "ss"),
            ("SS", "ss"),
            ("ﬁ", "fi"),
            ("ς", "σ"),
            ("Σ", "σ"),
            ("ſ", "s"),
            ("K", "k"),
            ("µ", "μ"),
            ("ŉ", "ʼn"),
            ("ᾼ", "αι"),
            ("İ", "i\u{307}"),
            ("I", "i"),
            ("ı", "ı"),
        ] {
            assert_eq!(key(input, true), key(expected, false), "{input:?}");
        }
    }
    #[test]
    fn canonical_keys_identify_composed_and_decomposed_spellings() {
        assert_eq!(key("é", false), key("e\u{301}", false));
        assert_eq!(key("Å", false), key("Å", false));
        assert_eq!(key("É", true), key("e\u{301}", true));
        // Canonical reordering of combining marks (dot below ccc 220 before acute 230).
        assert_eq!(key("e\u{301}\u{323}", false), key("e\u{323}\u{301}", false));
        assert_ne!(key("é", false), key("E\u{301}", false));
    }
    #[test]
    fn key_boundaries_never_fall_inside_a_cluster() -> Result<(), RichSearchError> {
        let mut budget = usize::MAX;
        let domain = KeyedDomain::new("a\u{1F44D}\u{1F3FD}ﬁ", true, &mut budget)?;
        assert_eq!(domain.key, "a\u{1F44D}\u{1F3FD}fi");
        assert_eq!(domain.original(0), Some(0));
        assert_eq!(domain.original(1), Some(1));
        assert_eq!(domain.original(5), None);
        assert_eq!(domain.original(9), Some(9));
        assert_eq!(domain.original(10), None);
        assert_eq!(domain.original(11), Some(12));
        let mut small = 2;
        assert!(KeyedDomain::new("abc", false, &mut small).is_err());
        Ok(())
    }
}
