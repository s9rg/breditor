//! Native HTML and Markdown export of one admitted rich document (interchange contract V1).
//!
//! This is a byte-for-byte port of the TypeScript `@breditor/interchange` exporters
//! (`exportHtml` and `exportMarkdown` with default options) for a whole document exported as
//! `flow` content, so a server can serialize a document without a JavaScript runtime:
//!
//! - HTML: `bounded-semantic-html-v1` ([`RICH_EXPORT_HTML_CONTRACT`]);
//! - Markdown: `commonmark-tables-strike-tasks-and-sanitized-html-v1`
//!   ([`RICH_EXPORT_MARKDOWN_CONTRACT`]), including the round-trip verification the TypeScript
//!   exporter runs through `markdown-it` before it uses a Markdown spelling (ported in
//!   `markdown_it.rs`) and the exact HTML fallback blocks.
//!
//! The input is Document V2 JSON (`{"format":"breditor/document",…,"root":…}`); its root children
//! are exported exactly as the TypeScript adapter exports an admitted clipboard root of kind
//! `flow`. Outputs, aggregated losses and failure codes are identical for the same document; the
//! differential goldens in `tests/fixtures/rich_export_goldens.json` are generated from the
//! TypeScript implementation and checked by `tests/rich_export_goldens.rs`.
//!
//! Not ported: importers, the `exportImage` host callback (images export as their alternative text
//! with an `image-reference` loss, exactly as TypeScript without that option), the Markdown contents
//! section option, email HTML, complete pages, DOCX and EPUB.
//!
//! Link targets are decided by the native `safeLinkV1` owner. For an admitted document this equals
//! the TypeScript canonicalizer except for an `xn--` host label that is real punycode under the
//! native check but that a WHATWG URL parser's UTS #46 validation rejects (TypeScript then reports
//! `unsafe-link` and drops the link); see `docs/RICH_INTERCHANGE.md`.

mod cross_references;
mod html;
mod markdown;
mod markdown_it;
mod model;
mod notes;
mod policy;
mod punctuation;
mod templates;

use serde_json::Value;
use std::collections::BTreeMap;

/// HTML grammar revision of [`export_rich_html`] (`interchangeContractV1.html`).
pub const RICH_EXPORT_HTML_CONTRACT: &str = "bounded-semantic-html-v1";
/// Markdown dialect revision of [`export_rich_markdown`] (`interchangeContractV1.markdown`).
pub const RICH_EXPORT_MARKDOWN_CONTRACT: &str =
    "commonmark-tables-strike-tasks-and-sanitized-html-v1";

/// Fixed conversion bounds shared with the TypeScript adapter (`interchangeLimits`).
pub(crate) mod limits {
    /// Inclusive UTF-8 bound of the exported source (the root's compact JSON in its clipboard envelope).
    pub(crate) const SOURCE_BYTES: usize = 1024 * 1024;
    /// Element nesting depth below the root.
    pub(crate) const DEPTH: usize = 48;
    /// Written blocks and text runs.
    pub(crate) const OUTPUT_NODES: usize = 16_384;
    /// Inclusive UTF-8 bound of one result.
    pub(crate) const OUTPUT_BYTES: usize = 1024 * 1024;
}

/// Export policy chosen by the host from the document's compiled language.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct RichExportOptions {
    /// The source language admits bookmarks and internal `#name` links (rich language V4,
    /// [`crate::schema::CompiledSchema::supports_rich_bookmarks`]): bookmarks export as
    /// `id="bm-<name>"` and internal links as fragment links. Without it the original V1–V3 output
    /// is kept.
    pub bookmarks: bool,
    /// The source language's link URL policy
    /// ([`crate::schema::CompiledSchema::rich_link_policy`]): `safeLinkV2` (rich V5) keeps canonical
    /// `mailto:`, `tel:` and `sms:` links (always same-window); the default `safeLinkV1` keeps the
    /// original output, where they report `unsafe-link`.
    pub link_policy: crate::rich_content::RichLinkPolicy,
    /// Number block equations (`embed-kind` math) (1), (2), … in document order
    /// (`InterchangeOptions.equationNumbers`, default off): HTML writes `data-equation-number` and a
    /// visible `<span class="breditor-equation-number">(n)</span>` after the source. Markdown has no
    /// equation numbers in its dialect, so it reports one `equation-number` loss per block equation.
    pub equation_numbers: bool,
}

impl RichExportOptions {
    /// The export policy of one exact compiled language: its bookmark capability and link policy.
    #[must_use]
    pub fn for_schema(schema: &crate::schema::CompiledSchema) -> Self {
        Self {
            bookmarks: schema.supports_rich_bookmarks(),
            link_policy: schema
                .rich_link_policy()
                .unwrap_or(crate::rich_content::RichLinkPolicy::SafeLinkV1),
            equation_numbers: false,
        }
    }
}

/// Whether a reported loss dropped information or only changed its spelling.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RichExportLossEffect {
    /// Content, structure or presentation was dropped or approximated.
    Loss,
    /// The output uses a compatible fallback spelling (`markdown-feature`).
    Compatibility,
}

impl RichExportLossEffect {
    /// The interchange spelling: `loss` or `compatibility`.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Loss => "loss",
            Self::Compatibility => "compatibility",
        }
    }
}

/// One aggregated loss: no source text, URL or identifier is echoed.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct RichExportLoss {
    /// Stable interchange loss code (`unsafe-link`, `image-reference`, `markdown-feature`, …).
    pub code: &'static str,
    /// How many times it occurred.
    pub count: u64,
    /// Its effect.
    pub effect: RichExportLossEffect,
}

/// A successful export.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RichExportOutput {
    /// The HTML fragment or Markdown text.
    pub value: String,
    /// Losses sorted by code.
    pub losses: Vec<RichExportLoss>,
}

/// Closed failure codes, spelled as the TypeScript `InterchangeErrorCode`.
#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
pub enum RichExportErrorCode {
    /// The input is not Document JSON with a `root` element.
    #[error("invalid-source")]
    InvalidSource,
    /// A fixed bound (source size, depth, written nodes or output size) was exceeded.
    #[error("resource-limit")]
    ResourceLimit,
    /// Text contains U+0000.
    #[error("unsupported-content")]
    UnsupportedContent,
    /// The document breaks a native grammar law the exporter relies on.
    #[error("native-admission")]
    NativeAdmission,
}

impl RichExportErrorCode {
    /// The interchange spelling of this code.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::InvalidSource => "invalid-source",
            Self::ResourceLimit => "resource-limit",
            Self::UnsupportedContent => "unsupported-content",
            Self::NativeAdmission => "native-admission",
        }
    }
}

/// A refused export with the losses counted before the refusal.
#[derive(Clone, Debug, Eq, PartialEq, thiserror::Error)]
#[error("rich export failed: {error}")]
pub struct RichExportFailure {
    /// Why the export was refused.
    pub error: RichExportErrorCode,
    /// Losses recorded before the refusal, sorted by code.
    pub losses: Vec<RichExportLoss>,
}

/// Internal refusal carrying only its code; losses live in [`Budget`].
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) struct Fail(pub(crate) RichExportErrorCode);
pub(crate) type Outcome<T> = Result<T, Fail>;

pub(crate) const fn fail<T>(code: RichExportErrorCode) -> Outcome<T> {
    Err(Fail(code))
}

/// Aggregated loss counts of one conversion.
#[derive(Debug, Default)]
pub(crate) struct Budget {
    losses: BTreeMap<&'static str, u64>,
}

impl Budget {
    pub(crate) fn loss(&mut self, code: &'static str) {
        *self.losses.entry(code).or_insert(0) += 1;
    }
    fn losses(&self) -> Vec<RichExportLoss> {
        self.losses
            .iter()
            .map(|(&code, &count)| RichExportLoss {
                code,
                count,
                effect: if code == "markdown-feature" || code == "html-repaired" {
                    RichExportLossEffect::Compatibility
                } else {
                    RichExportLossEffect::Loss
                },
            })
            .collect()
    }
}

/// Export a whole admitted Document V2 as `bounded-semantic-html-v1`, byte-identical to the
/// TypeScript `exportHtml` over the same document with default options.
///
/// # Errors
/// Returns the interchange failure code (with losses counted so far) for malformed input, a
/// broken grammar law, U+0000 in text or an exceeded fixed bound.
pub fn export_rich_html(
    document_json: &str,
    options: RichExportOptions,
) -> Result<RichExportOutput, RichExportFailure> {
    run(document_json, options, None, html::export_root)
}

/// The host image URL policy of an export (TypeScript `exportImage`): an image's asset id and
/// asset generation to its URL, or `None` to export that image as its alternative text.
pub type ImageUrls<'a> = dyn Fn(&str, &str) -> Option<String> + 'a;

/// [`export_rich_html`] with a host image URL policy, byte-identical to the TypeScript `exportHtml`
/// with an `exportImage` callback returning the same URLs. A URL is used only when it is already
/// its own canonical safe-link (`safeLinkV1`) form; any other answer exports the image as its
/// alternative text with an `image-reference` loss.
///
/// # Errors
/// As [`export_rich_html`].
pub fn export_rich_html_with_images(
    document_json: &str,
    options: RichExportOptions,
    images: &ImageUrls<'_>,
) -> Result<RichExportOutput, RichExportFailure> {
    run(document_json, options, Some(images), html::export_root)
}

/// [`export_rich_markdown`] with a host image URL policy (see [`export_rich_html_with_images`]):
/// a plain image whose `![alt](<src>)` spelling round-trips exports as Markdown; others stay HTML.
///
/// # Errors
/// As [`export_rich_html`].
pub fn export_rich_markdown_with_images(
    document_json: &str,
    options: RichExportOptions,
    images: &ImageUrls<'_>,
) -> Result<RichExportOutput, RichExportFailure> {
    run(document_json, options, Some(images), markdown::export_root)
}

/// Export a whole admitted Document V2 as Markdown
/// (`commonmark-tables-strike-tasks-and-sanitized-html-v1`), byte-identical to the TypeScript
/// `exportMarkdown` over the same document with default options (no contents section).
///
/// # Errors
/// As [`export_rich_html`].
pub fn export_rich_markdown(
    document_json: &str,
    options: RichExportOptions,
) -> Result<RichExportOutput, RichExportFailure> {
    run(document_json, options, None, markdown::export_root)
}

type Export =
    fn(&[model::Node], &mut Budget, RichExportOptions, Option<&ImageUrls<'_>>) -> Outcome<String>;

fn run(
    document_json: &str,
    options: RichExportOptions,
    images: Option<&ImageUrls<'_>>,
    export: Export,
) -> Result<RichExportOutput, RichExportFailure> {
    let mut budget = Budget::default();
    let result = policy::with_link_policy(options.link_policy, || {
        source_nodes(document_json).and_then(|nodes| export(&nodes, &mut budget, options, images))
    });
    match result {
        Ok(value) => Ok(RichExportOutput { value, losses: budget.losses() }),
        Err(Fail(error)) => Err(RichExportFailure { error, losses: budget.losses() }),
    }
}

/// The root children of Document JSON, bounded like the TypeScript clipboard source.
fn source_nodes(document_json: &str) -> Outcome<Vec<model::Node>> {
    let Ok(document) = serde_json::from_str::<Value>(document_json) else {
        return fail(RichExportErrorCode::InvalidSource);
    };
    let Some(root) = document.get("root").filter(|root| root.is_object()) else {
        return fail(RichExportErrorCode::InvalidSource);
    };
    // The TypeScript adapter bounds `{"document":{"root":…}}` (22 bytes of envelope).
    let Ok(encoded) = serde_json::to_string(root) else {
        return fail(RichExportErrorCode::InvalidSource);
    };
    if encoded.len() + 22 > limits::SOURCE_BYTES {
        return fail(RichExportErrorCode::ResourceLimit);
    }
    let Some(children) = root.get("children").and_then(Value::as_array) else {
        return fail(RichExportErrorCode::NativeAdmission);
    };
    children.iter().map(model::Node::parse).collect()
}

/// The UTF-8 output bound every exporter applies to its final result.
#[allow(clippy::needless_pass_by_value)] // Takes the finished result by value to return it.
pub(crate) fn bounded(result: String) -> Outcome<String> {
    if result.len() > limits::OUTPUT_BYTES {
        fail(RichExportErrorCode::ResourceLimit)
    } else {
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::{
        RichExportErrorCode, RichExportOptions, export_rich_html, export_rich_markdown, limits,
    };
    use serde_json::{Value, json};

    fn paragraph(text: &str) -> Value {
        json!({"kind": "element", "type": "breditor/paragraph", "entityId": null,
            "properties": {"breditor/block-id": "p"},
            "children": [{"kind": "text", "text": text, "formats": []}]})
    }
    fn document(children: &[Value]) -> String {
        json!({"format": "breditor/document", "formatVersion": 2, "root": {"kind": "element",
            "type": "breditor/document", "entityId": null,
            "properties": {"breditor/document-id": "d"}, "children": children}})
        .to_string()
    }
    fn refused(source: &str) -> [Option<RichExportErrorCode>; 2] {
        let options = RichExportOptions::default();
        [
            export_rich_html(source, options).err().map(|failure| failure.error),
            export_rich_markdown(source, options).err().map(|failure| failure.error),
        ]
    }

    #[test]
    fn malformed_sources_and_unencodable_text_are_refused() {
        assert_eq!(refused("not json"), [Some(RichExportErrorCode::InvalidSource); 2]);
        assert_eq!(refused("{\"root\":1}"), [Some(RichExportErrorCode::InvalidSource); 2]);
        assert_eq!(
            refused(&document(&[paragraph("nul \u{0} inside")])),
            [Some(RichExportErrorCode::UnsupportedContent); 2]
        );
        let heading = json!({"kind": "element", "type": "breditor/heading", "entityId": null,
            "properties": {"breditor/block-id": "h", "breditor/level": 7}, "children": []});
        assert_eq!(refused(&document(&[heading])), [Some(RichExportErrorCode::NativeAdmission); 2]);
        assert_eq!(refused(&document(&[])), [None, None]);
    }

    #[test]
    fn fixed_bounds_refuse_with_resource_limit() {
        let mut nested = paragraph("deep");
        for _ in 0..=limits::DEPTH {
            nested = json!({"kind": "element", "type": "breditor/blockquote", "entityId": null,
                "properties": {"breditor/block-id": "q"}, "children": [nested]});
        }
        assert_eq!(refused(&document(&[nested])), [Some(RichExportErrorCode::ResourceLimit); 2]);
        // A paragraph and each of its runs count as written nodes; Markdown writes none as HTML.
        let mut many = paragraph("x");
        many["children"] = Value::Array(vec![
            json!({"kind": "text", "text": "x", "formats": []});
            limits::OUTPUT_NODES
        ]);
        assert_eq!(refused(&document(&[many])), [Some(RichExportErrorCode::ResourceLimit), None]);
        let large = vec![paragraph(&"y".repeat(limits::SOURCE_BYTES))];
        assert_eq!(refused(&document(&large)), [Some(RichExportErrorCode::ResourceLimit); 2]);
        // `<` doubles in Markdown (`\<`) and quadruples in HTML (`&lt;`).
        let wide = vec![paragraph(&"<".repeat(600_000))];
        assert_eq!(refused(&document(&wide)), [Some(RichExportErrorCode::ResourceLimit); 2]);
    }
}
