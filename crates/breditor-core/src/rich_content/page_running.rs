//! Rich V6 running header, footer and page fields (`docs/RICH_LANGUAGE_V6.md` slice 10).
//!
//! The document root may store `breditor/page-header` and `breditor/page-footer` (running text
//! on every page), `breditor/page-first-different` (only ever `true`; absent means false) and,
//! only while that flag is set, `breditor/page-first-header` and `breditor/page-first-footer`
//! (absent means a blank first-page header or footer, as in Word).
//!
//! Running text is one line of 1–256 Unicode scalar values without control characters or
//! U+2028/U+2029. Braces form closed tokens only: `{page}` (the current page number), `{pages}`
//! (the total page count), and `{{` / `}}` for literal braces. An empty value is never stored:
//! it means absent. Page content is not flow: selection, navigation, clipboard and search never
//! reach it.

use crate::{
    document::{ElementNode, PropertyValue},
    identity::QualifiedName,
};

/// Local name of the running header on every page (`breditor/page-header`).
pub const RICH_PAGE_HEADER_PROPERTY: &str = "page-header";
/// Local name of the running footer on every page (`breditor/page-footer`).
pub const RICH_PAGE_FOOTER_PROPERTY: &str = "page-footer";
/// Local name of the first-page flag (`breditor/page-first-different`, stored only as `true`).
pub const RICH_PAGE_FIRST_DIFFERENT_PROPERTY: &str = "page-first-different";
/// Local name of the first page's header (`breditor/page-first-header`).
pub const RICH_PAGE_FIRST_HEADER_PROPERTY: &str = "page-first-header";
/// Local name of the first page's footer (`breditor/page-first-footer`).
pub const RICH_PAGE_FIRST_FOOTER_PROPERTY: &str = "page-first-footer";

/// The five root properties, in [`RichPageRunningContent::property_values`] order.
pub const RICH_PAGE_RUNNING_PROPERTIES: [&str; 5] = [
    RICH_PAGE_HEADER_PROPERTY,
    RICH_PAGE_FOOTER_PROPERTY,
    RICH_PAGE_FIRST_DIFFERENT_PROPERTY,
    RICH_PAGE_FIRST_HEADER_PROPERTY,
    RICH_PAGE_FIRST_FOOTER_PROPERTY,
];

/// The most Unicode scalar values one running text holds.
pub const RICH_RUNNING_TEXT_MAX_CHARS: usize = 256;

/// One piece of running text.
#[derive(Clone, Debug, Eq, PartialEq, Hash)]
pub enum RichRunningSegment {
    /// Literal text (escaped braces already resolved).
    Text(String),
    /// The current page number (`{page}`).
    Page,
    /// The total page count (`{pages}`).
    Pages,
}

/// Checked running text: one line with closed field tokens.
#[derive(Clone, Debug, Eq, PartialEq, Hash)]
pub struct RichRunningText(String);

impl RichRunningText {
    /// Check one stored or authored running text.
    /// # Errors
    /// Empty text, more than 256 scalars, a control character, U+2028/U+2029 or any brace
    /// outside `{page}`, `{pages}`, `{{` and `}}`.
    pub fn try_new(value: impl Into<String>) -> Result<Self, RichPageRunningError> {
        let value = value.into();
        let count = value.chars().count();
        if count == 0
            || count > RICH_RUNNING_TEXT_MAX_CHARS
            || value.chars().any(|c| c.is_control() || matches!(c, '\u{2028}' | '\u{2029}'))
        {
            return Err(RichPageRunningError::Text);
        }
        parse(&value).ok_or(RichPageRunningError::Text)?;
        Ok(Self(value))
    }

    /// The stored spelling (tokens and escapes unresolved).
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// The text split into literal pieces and page fields; adjacent literals are merged.
    #[must_use]
    pub fn segments(&self) -> Vec<RichRunningSegment> {
        parse(&self.0).unwrap_or_default()
    }
}

fn parse(value: &str) -> Option<Vec<RichRunningSegment>> {
    let mut segments = Vec::new();
    let mut literal = String::new();
    let mut rest = value;
    while let Some(c) = rest.chars().next() {
        let (token, length) = if rest.starts_with("{{") || rest.starts_with("}}") {
            (None, 2)
        } else if rest.starts_with("{pages}") {
            (Some(RichRunningSegment::Pages), 7)
        } else if rest.starts_with("{page}") {
            (Some(RichRunningSegment::Page), 6)
        } else if c == '{' || c == '}' {
            return None;
        } else {
            literal.push(c);
            rest = &rest[c.len_utf8()..];
            continue;
        };
        match token {
            None => literal.push(c),
            Some(token) => {
                if !literal.is_empty() {
                    segments.push(RichRunningSegment::Text(std::mem::take(&mut literal)));
                }
                segments.push(token);
            }
        }
        rest = &rest[length..];
    }
    if !literal.is_empty() {
        segments.push(RichRunningSegment::Text(literal));
    }
    Some(segments)
}

/// The complete running content of one document (all absent by default).
#[derive(Clone, Debug, Default, Eq, PartialEq, Hash)]
pub struct RichPageRunningContent {
    /// Header on every page (on every page after the first while first-different is set).
    pub header: Option<RichRunningText>,
    /// Footer on every page (on every page after the first while first-different is set).
    pub footer: Option<RichRunningText>,
    /// Whether the first page has its own header and footer.
    pub first_page_different: bool,
    /// The first page's header (blank when absent); only while `first_page_different`.
    pub first_header: Option<RichRunningText>,
    /// The first page's footer (blank when absent); only while `first_page_different`.
    pub first_footer: Option<RichRunningText>,
}

impl RichPageRunningContent {
    /// Check the first-page law.
    /// # Errors
    /// A first-page header or footer without the first-page flag.
    pub fn check(&self) -> Result<(), RichPageRunningError> {
        if !self.first_page_different
            && (self.first_header.is_some() || self.first_footer.is_some())
        {
            return Err(RichPageRunningError::FirstPage);
        }
        Ok(())
    }

    /// Whether nothing is stored.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }

    /// The content stored on `root`.
    /// # Errors
    /// A stored value outside the slice 10 laws.
    pub fn of(root: &ElementNode) -> Result<Self, RichPageRunningError> {
        let text = |local: &str| -> Result<Option<RichRunningText>, RichPageRunningError> {
            match super::ast_properties::property(root, local) {
                None => Ok(None),
                Some(value) => value
                    .as_string()
                    .ok_or(RichPageRunningError::Stored)
                    .and_then(|value| {
                        RichRunningText::try_new(value).map_err(|_| RichPageRunningError::Stored)
                    })
                    .map(Some),
            }
        };
        let first_page_different =
            match super::ast_properties::property(root, RICH_PAGE_FIRST_DIFFERENT_PROPERTY) {
                None => false,
                Some(value) if value.as_boolean() == Some(true) => true,
                Some(_) => return Err(RichPageRunningError::Stored),
            };
        let content = Self {
            header: text(RICH_PAGE_HEADER_PROPERTY)?,
            footer: text(RICH_PAGE_FOOTER_PROPERTY)?,
            first_page_different,
            first_header: text(RICH_PAGE_FIRST_HEADER_PROPERTY)?,
            first_footer: text(RICH_PAGE_FIRST_FOOTER_PROPERTY)?,
        };
        content.check().map_err(|_| RichPageRunningError::Stored)?;
        Ok(content)
    }

    /// The stored values in [`RICH_PAGE_RUNNING_PROPERTIES`] order (`None` removes).
    #[must_use]
    pub fn property_values(&self) -> [Option<PropertyValue>; 5] {
        let text = |value: &Option<RichRunningText>| {
            value.as_ref().map(|text| PropertyValue::from_string(text.as_str()))
        };
        [
            text(&self.header),
            text(&self.footer),
            self.first_page_different.then(|| PropertyValue::boolean(true)),
            text(&self.first_header),
            text(&self.first_footer),
        ]
    }
}

/// Whether V6 slice 10 declares `name` on `kind`.
pub(crate) fn allows_property(kind: &str, name: &QualifiedName) -> bool {
    kind == "breditor/document"
        && name.namespace() == "breditor"
        && RICH_PAGE_RUNNING_PROPERTIES.contains(&name.local_name())
}

/// Whether any slice 10 property is stored on `root`.
pub(crate) fn has_content(root: &ElementNode) -> bool {
    RICH_PAGE_RUNNING_PROPERTIES
        .iter()
        .any(|local| super::ast_properties::property(root, local).is_some())
}

/// Complete-node law of the document root.
pub(crate) fn validate(root: &ElementNode) -> Result<(), &'static str> {
    RichPageRunningContent::of(root).map(|_| ()).map_err(|_| "invalid page running content")
}

/// Payload-free failure for running page content.
#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
pub enum RichPageRunningError {
    /// A running text breaks the one-line, length or field-token law.
    #[error("running page text is outside its law")]
    Text,
    /// A first-page header or footer was given without the first-page flag.
    #[error("first-page running content needs the first-page flag")]
    FirstPage,
    /// The stored root properties break the slice 10 laws.
    #[error("stored running page content is invalid")]
    Stored,
    /// The owner's language does not admit running page content.
    #[error("running page content requires rich language V6")]
    Profile,
}

#[cfg(test)]
mod tests {
    use super::{RichPageRunningError, RichRunningSegment as S, RichRunningText};

    #[test]
    fn running_text_tokens_and_laws() {
        let text = RichRunningText::try_new("Page {page} of {pages} {{x}}").ok();
        assert_eq!(
            text.map(|text| text.segments()),
            Some(vec![
                S::Text("Page ".into()),
                S::Page,
                S::Text(" of ".into()),
                S::Pages,
                S::Text(" {x}".into()),
            ])
        );
        for bad in [
            "",
            "{",
            "}",
            "{x}",
            "{page",
            "page}",
            "a\nb",
            "a\u{2028}",
            "a\u{2029}",
            "{Page}",
            "\t",
            "\u{85}",
        ] {
            assert_eq!(RichRunningText::try_new(bad), Err(RichPageRunningError::Text), "{bad:?}");
        }
        assert!(RichRunningText::try_new("é".repeat(256)).is_ok());
        assert!(RichRunningText::try_new("é".repeat(257)).is_err());
        assert_eq!(
            RichRunningText::try_new("{{page}}").ok().map(|t| t.segments()),
            Some(vec![S::Text("{page}".into())])
        );
    }
}
