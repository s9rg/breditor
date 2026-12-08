//! `GET /documents/v1/rooms/{room}?format=html|markdown`: the room's accepted document exported by
//! the native interchange exporters (`breditor_core::rich_content::export_rich_html` and
//! `export_rich_markdown`, byte-identical to the TypeScript `@breditor/interchange` `exportHtml`
//! and `exportMarkdown` with default options). Reading needs current Reader access, exactly like
//! the JSON snapshot; nothing is appended, leased or cached.
use super::image_urls::ImageUrls;
use super::reply;
use crate::room::DocumentSnapshot;
use axum::{http::StatusCode, response::Response};
use breditor_core::rich_content::{
    RICH_EXPORT_HTML_CONTRACT, RICH_EXPORT_MARKDOWN_CONTRACT, RichExportLoss, RichExportOptions,
    export_rich_html, export_rich_html_with_images, export_rich_markdown,
    export_rich_markdown_with_images,
};
use serde_json::{Value, json};

/// A requested export format.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ExportFormat {
    Html,
    Markdown,
}

impl ExportFormat {
    /// `html` or `markdown`; anything else is not an export format.
    pub(super) fn parse(value: &str) -> Option<Self> {
        match value {
            "html" => Some(Self::Html),
            "markdown" => Some(Self::Markdown),
            _ => None,
        }
    }
    const fn name(self) -> &'static str {
        match self {
            Self::Html => "html",
            Self::Markdown => "markdown",
        }
    }
    const fn contract(self) -> &'static str {
        match self {
            Self::Html => RICH_EXPORT_HTML_CONTRACT,
            Self::Markdown => RICH_EXPORT_MARKDOWN_CONTRACT,
        }
    }
}

fn losses(losses: &[RichExportLoss]) -> Vec<Value> {
    losses
        .iter()
        .map(|loss| json!({"code":loss.code,"count":loss.count,"effect":loss.effect.as_str()}))
        .collect()
}

/// Export one snapshot under the room language's policy ([`RichExportOptions::for_schema`]: its
/// bookmark capability (rich V4/V5) and link policy (`safeLinkV2` keeps contact links in rich V5)).
///
/// With `export.imageUrls` configured, each image's URL comes from that template (see
/// `image_urls.rs`); without it, images export as their alternative text.
///
/// A document the exporter refuses (an exceeded 1 MiB source or output bound, nesting deeper than
/// 48) answers `422 export_refused` with the interchange `reason` and the losses counted so far.
pub(super) fn respond(
    room: &str,
    snapshot: &DocumentSnapshot,
    options: RichExportOptions,
    format: ExportFormat,
    images: Option<&ImageUrls>,
) -> Response {
    let document = &snapshot.document;
    let result = match (images, format) {
        (None, ExportFormat::Html) => export_rich_html(document, options),
        (None, ExportFormat::Markdown) => export_rich_markdown(document, options),
        (Some(images), format) => {
            let url = |asset: &str, generation: &str| images.expand(room, asset, generation);
            match format {
                ExportFormat::Html => export_rich_html_with_images(document, options, &url),
                ExportFormat::Markdown => export_rich_markdown_with_images(document, options, &url),
            }
        }
    };
    match result {
        Ok(output) => reply(
            StatusCode::OK,
            &json!({"format":"breditor/relay-document-export","formatVersion":1,"room":room,
                "documentId":snapshot.document_id,"revision":snapshot.revision,
                "exportFormat":format.name(),"contract":format.contract(),
                "content":output.value,"losses":losses(&output.losses)}),
        ),
        Err(failure) => reply(
            StatusCode::UNPROCESSABLE_ENTITY,
            &json!({"kind":"error","code":"export_refused",
                "reason":failure.error.as_str(),"losses":losses(&failure.losses)}),
        ),
    }
}
