//! Typed classification of supported-limit refusals (see `docs/SUPPORTED_LIMITS.md`).
//!
//! Hosts branch on [`RichLimit`] rather than on diagnostic text: a failure either names the
//! supported limit that caused it or is not a limit failure at all.

use super::{
    RichClipboardError, RichDocumentError, RichDraftError, RichLocalSessionError,
    TableGeometryError, actions::RichActionError,
};
use crate::{
    codec::{DocumentV2CodecError, RichClipboardCodecError, RichSessionCodecError},
    schema::{LimitKind, ValidationCode, ValidationDetail, ValidationReport, ValidationSubject},
};

/// Most image nodes a local edit may grow a rich document to.
///
/// Enforced on growth only (paste and image insertion), never at load or restore: frozen rich
/// languages V1–V4 admitted documents with any number of images, and those keep loading.
pub const RICH_MAX_DOCUMENT_IMAGES: usize = 1024;

/// The supported limit that caused a refusal.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum RichLimit {
    /// A document resource limit: encoded bytes, node count/depth, children, text or properties.
    Document,
    /// A rich table row, column, base-cell or merge-record ceiling.
    Table,
    /// The per-document image count ([`RICH_MAX_DOCUMENT_IMAGES`]) on growth.
    Image,
}

/// A failure that may have been caused by a supported limit.
pub trait RichLimitCause {
    /// The supported limit that caused this failure, or `None` for any other failure.
    fn limit_cause(&self) -> Option<RichLimit>;
}

impl RichLimitCause for ValidationReport {
    fn limit_cause(&self) -> Option<RichLimit> {
        if self.iter().any(|issue| issue.detail() == &ValidationDetail::RichTableLimit) {
            Some(RichLimit::Table)
        } else if self.iter().any(|issue| {
            // The synthetic "too many issues" marker reports a malformed document, not a limit.
            issue.code() == ValidationCode::LimitExceeded
                && !matches!(
                    issue.subject(),
                    ValidationSubject::Limit { kind: LimitKind::ValidationIssueCount }
                )
        }) {
            Some(RichLimit::Document)
        } else {
            None
        }
    }
}

impl RichLimitCause for DocumentV2CodecError {
    fn limit_cause(&self) -> Option<RichLimit> {
        match self {
            Self::InputTooLarge { .. } => Some(RichLimit::Document),
            Self::InvalidJson(failure) if failure.is_resource_limit() => Some(RichLimit::Document),
            Self::Validation(report) => report.limit_cause(),
            _ => None,
        }
    }
}

impl RichLimitCause for RichDocumentError {
    fn limit_cause(&self) -> Option<RichLimit> {
        match self {
            Self::Validation(report) => report.limit_cause(),
            _ => None,
        }
    }
}

impl RichLimitCause for TableGeometryError {
    fn limit_cause(&self) -> Option<RichLimit> {
        (*self == Self::Limit).then_some(RichLimit::Table)
    }
}

impl RichLimitCause for RichDraftError {
    fn limit_cause(&self) -> Option<RichLimit> {
        (*self == Self::AxisLimit).then_some(RichLimit::Table)
    }
}

impl RichLimitCause for RichActionError {
    fn limit_cause(&self) -> Option<RichLimit> {
        match self {
            Self::TableLimit => Some(RichLimit::Table),
            Self::Geometry(error) => error.limit_cause(),
            Self::Draft(error) => error.limit_cause(),
            Self::Validation(report) => report.limit_cause(),
            Self::Document(error) => error.limit_cause(),
            _ => None,
        }
    }
}

impl RichLimitCause for RichClipboardError {
    fn limit_cause(&self) -> Option<RichLimit> {
        match self {
            Self::Action(error) => error.limit_cause(),
            Self::Document(error) => error.limit_cause(),
            Self::Validation(report) => report.limit_cause(),
            Self::Draft(error) => error.limit_cause(),
            Self::Geometry(error) => error.limit_cause(),
            _ => None,
        }
    }
}

impl RichLimitCause for RichClipboardCodecError {
    fn limit_cause(&self) -> Option<RichLimit> {
        match self {
            // The independent clipboard byte budget bounds the pasted document fragment.
            Self::Limit => Some(RichLimit::Document),
            Self::Document(error) => error.limit_cause(),
            Self::Clipboard(error) => error.limit_cause(),
            _ => None,
        }
    }
}

impl RichLimitCause for RichLocalSessionError {
    fn limit_cause(&self) -> Option<RichLimit> {
        match self {
            Self::ImageLimit => Some(RichLimit::Image),
            Self::EncodedSizeLimit => Some(RichLimit::Document),
            Self::Clipboard(error) => error.limit_cause(),
            Self::Validation(report) => report.limit_cause(),
            Self::Document(error) => error.limit_cause(),
            Self::Action(error) => error.limit_cause(),
            _ => None,
        }
    }
}

impl RichLimitCause for RichSessionCodecError {
    /// The checkpoint's own byte/entry budget ([`Self::Limit`]) is a history budget, not a
    /// document limit, and keeps its existing generic classification.
    fn limit_cause(&self) -> Option<RichLimit> {
        match self {
            Self::Json(failure) if failure.is_resource_limit() => Some(RichLimit::Document),
            Self::Document(error) => error.limit_cause(),
            Self::Validation(report) => report.limit_cause(),
            Self::RichDocument(error) => error.limit_cause(),
            Self::Replay(error) => error.limit_cause(),
            _ => None,
        }
    }
}
