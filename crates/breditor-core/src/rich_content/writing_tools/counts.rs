use super::RichWritingError;
use unicode_segmentation::UnicodeSegmentation;

/// Counts of accepted visible body text, without metadata or invented separators.
///
/// Each paragraph/heading/code domain is segmented after concatenating its format
/// runs. Blocks are never joined into a word or grapheme. Newlines and whitespace
/// present in the body count as characters; structural separators do not.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct RichWritingCounts {
    words: u64,
    graphemes: u64,
    scalars: u64,
    utf16: u64,
    utf8: u64,
    blocks: u64,
    paragraphs: u64,
}

impl RichWritingCounts {
    /// Unicode word segments containing letters/numbers, not language morphology.
    #[must_use]
    pub const fn words(&self) -> u64 {
        self.words
    }
    /// Extended graphemes, including body whitespace/newlines and emoji clusters.
    #[must_use]
    pub const fn graphemes(&self) -> u64 {
        self.graphemes
    }
    /// Unicode scalar count, distinct from graphemes and UTF-16 positions.
    #[must_use]
    pub const fn unicode_scalars(&self) -> u64 {
        self.scalars
    }
    /// UTF-16 code units in the accepted text, not cross-block editor positions.
    #[must_use]
    pub const fn utf16_units(&self) -> u64 {
        self.utf16
    }
    /// UTF-8 bytes in the accepted text, excluding structure and metadata.
    #[must_use]
    pub const fn utf8_bytes(&self) -> u64 {
        self.utf8
    }
    /// Paragraphs, headings and code blocks, including empty text domains.
    #[must_use]
    pub const fn text_blocks(&self) -> u64 {
        self.blocks
    }
    /// Paragraph blocks holding at least one non-whitespace character.
    ///
    /// Headings, code blocks and collapsible-section summaries are not paragraphs.
    /// Paragraphs inside lists, tasks, quotes and visible table cells count once
    /// each. Empty or whitespace-only paragraphs are excluded, as word processors do.
    #[must_use]
    pub const fn paragraphs(&self) -> u64 {
        self.paragraphs
    }

    pub(super) fn add(
        &mut self,
        domain: &DomainCounts,
        paragraph: bool,
    ) -> Result<(), RichWritingError> {
        fn add(total: &mut u64, count: u64) -> Result<(), RichWritingError> {
            *total = total.checked_add(count).ok_or(RichWritingError::DocumentLimit)?;
            Ok(())
        }
        add(&mut self.words, domain.words)?;
        add(&mut self.graphemes, domain.graphemes)?;
        add(&mut self.scalars, domain.scalars)?;
        add(&mut self.utf16, domain.utf16)?;
        add(&mut self.utf8, domain.utf8)?;
        add(&mut self.blocks, 1)?;
        add(&mut self.paragraphs, u64::from(paragraph && domain.nonblank))
    }
}

/// Segmentation of one text domain, reusable while its exact text is unchanged.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub(super) struct DomainCounts {
    words: u64,
    graphemes: u64,
    scalars: u64,
    utf16: u64,
    utf8: u64,
    nonblank: bool,
}
impl DomainCounts {
    pub(super) fn measure(text: &str) -> Result<Self, RichWritingError> {
        fn count(value: usize) -> Result<u64, RichWritingError> {
            u64::try_from(value).map_err(|_| RichWritingError::DocumentLimit)
        }
        Ok(Self {
            words: count(text.unicode_words().count())?,
            graphemes: count(text.graphemes(true).count())?,
            scalars: count(text.chars().count())?,
            utf16: count(text.encode_utf16().count())?,
            utf8: count(text.len())?,
            nonblank: text.chars().any(|scalar| !scalar.is_whitespace()),
        })
    }
}
