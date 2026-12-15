//! Rich V4 mention laws: closed property domains and whole-label immutability.

use crate::{document::Format, identity::QualifiedName, position::NodePathCursor};

use super::{ValidationCode, ValidationDetail, ValidationState, ValidationSubject};

impl ValidationState<'_> {
    /// A mention value must be a closed kind, a bounded charset id and a plain bounded label.
    pub(super) fn validate_rich_mention(
        &mut self,
        format: &Format,
        path: &NodePathCursor,
        index: usize,
    ) {
        if self.schema.supports_rich_mentions()
            && crate::rich_content::inline_math::is_inline_math(format)
        {
            // V6 inline math: a nonblank single-line source (the contract bounds its bytes).
            if let Err(reason) = crate::rich_content::inline_math::validate_format(format) {
                let name =
                    QualifiedName::from_known_static(crate::rich_content::RICH_INLINE_MATH_FORMAT);
                self.format_property_issue(
                    ValidationCode::RichContentContract,
                    path,
                    index,
                    &name,
                    ValidationDetail::None,
                    reason.to_owned(),
                );
            }
            return;
        }
        if !self.schema.supports_rich_mentions()
            || !crate::rich_content::mention::is_mention(format)
        {
            return;
        }
        // Presence, string type and byte bounds are the declared property contract.
        if let Err(reason) = crate::rich_content::mention::validate_format(format) {
            let name = QualifiedName::from_known_static(crate::rich_content::RICH_MENTION_FORMAT);
            self.format_property_issue(
                ValidationCode::RichContentContract,
                path,
                index,
                &name,
                ValidationDetail::None,
                reason.to_owned(),
            );
        }
    }

    /// Every contiguous stretch of one mention format is whole copies of `@` + label.
    pub(super) fn validate_rich_mention_text(
        &mut self,
        element: &crate::document::ElementNode,
        path: &NodePathCursor,
    ) {
        if !self.schema.supports_rich_mentions() || self.report_is_saturated() {
            return;
        }
        if let Err(reason) = crate::rich_content::mention::validate_segments(element) {
            self.issue(
                ValidationCode::RichContentContract,
                path,
                ValidationSubject::Node,
                ValidationDetail::None,
                reason.to_owned(),
            );
        } else if self.schema.rich_cross_reference_grammar()
            == Some(crate::rich_content::RichCrossReferenceGrammar::Headings)
            && !crate::rich_content::cross_references::heading_targets_only(element)
        {
            self.issue(
                ValidationCode::RichContentContract,
                path,
                ValidationSubject::Node,
                ValidationDetail::None,
                "the headings-v1 cross-reference profile admits heading targets only".to_owned(),
            );
        }
    }

    /// V6 slice 16: an inline comment has an admitted identity, placement and comment data.
    pub(super) fn validate_rich_html_comment_anchor(
        &mut self,
        format: &Format,
        path: &NodePathCursor,
        index: usize,
    ) {
        if !self.schema.supports_rich_html_comments()
            || !crate::rich_content::html_comment_anchor::is_html_comment_anchor(format)
        {
            return;
        }
        if let Err(reason) = crate::rich_content::html_comment_anchor::validate_format(format) {
            let name = QualifiedName::from_known_static(
                crate::rich_content::RICH_HTML_COMMENT_ANCHOR_FORMAT,
            );
            self.format_property_issue(
                ValidationCode::RichContentContract,
                path,
                index,
                &name,
                ValidationDetail::None,
                reason.to_owned(),
            );
        }
    }

    /// V6 slice 18: a note reference has an admitted identity and kind.
    pub(super) fn validate_rich_note_reference(
        &mut self,
        format: &Format,
        path: &NodePathCursor,
        index: usize,
    ) {
        if !self.schema.supports_rich_notes()
            || format.kind().as_str() != crate::rich_content::RICH_NOTE_REFERENCE_FORMAT
        {
            return;
        }
        if let Err(reason) = crate::rich_content::notes::validate_reference_format(format) {
            let name =
                QualifiedName::from_known_static(crate::rich_content::RICH_NOTE_REFERENCE_FORMAT);
            self.format_property_issue(
                ValidationCode::RichContentContract,
                path,
                index,
                &name,
                ValidationDetail::None,
                reason.to_owned(),
            );
        }
    }

    /// V6 slice 19: a merge field has a name token, a plain label and an optional plain default.
    pub(super) fn validate_rich_merge_field(
        &mut self,
        format: &Format,
        path: &NodePathCursor,
        index: usize,
    ) {
        if !self.schema.supports_rich_templates()
            || !crate::rich_content::templates::is_merge_field(format)
        {
            return;
        }
        if let Err(reason) = crate::rich_content::templates::validate_format(format) {
            let name =
                QualifiedName::from_known_static(crate::rich_content::RICH_MERGE_FIELD_FORMAT);
            self.format_property_issue(
                ValidationCode::RichContentContract,
                path,
                index,
                &name,
                ValidationDetail::None,
                reason.to_owned(),
            );
        }
    }

    /// V6 slice 17: an inline element stack is 1-4 canonical sealed inline open tags.
    pub(super) fn validate_rich_html_inline(
        &mut self,
        format: &Format,
        path: &NodePathCursor,
        index: usize,
    ) {
        if !self.schema.supports_rich_general_html()
            || format.kind().as_str() != crate::rich_content::RICH_HTML_INLINE_FORMAT
        {
            return;
        }
        if let Err(reason) = crate::rich_content::general_html::validate_format(format) {
            let name =
                QualifiedName::from_known_static(crate::rich_content::RICH_HTML_INLINE_FORMAT);
            self.format_property_issue(
                ValidationCode::RichContentContract,
                path,
                index,
                &name,
                ValidationDetail::None,
                reason.to_owned(),
            );
        }
    }
}
