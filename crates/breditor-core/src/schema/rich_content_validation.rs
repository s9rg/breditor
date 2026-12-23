//! Rich semantic checks are part of the existing bounded complete-tree proof.

use std::{collections::btree_map::Entry, sync::Arc};

use crate::{
    document::{ElementNode, Format, PropertyValue},
    identity::QualifiedName,
    position::NodePathCursor,
    rich_content::{BlockId, ImageId, TableId, ast_properties},
};

use super::{ValidationCode, ValidationDetail, ValidationState, ValidationSubject};

impl ValidationState<'_> {
    /// V6 slice 5: a table may sit inside one table's cell (older languages admit none), and a
    /// layout table's role is closed and excludes header cells.
    fn validate_table_nesting_and_role(&mut self, element: &ElementNode, path: &NodePathCursor) {
        let layout = self.schema.supports_rich_layout_tables();
        let limit = if layout { crate::rich_content::RICH_TABLE_NESTING_LIMIT - 1 } else { 0 };
        if self.rich_table_depth > limit {
            self.rich_issue(ValidationCode::NestedTable, path, "tables cannot contain tables");
        }
        if layout && let Err(reason) = crate::rich_content::layout_table::validate(element) {
            self.rich_issue(ValidationCode::RichContentContract, path, reason);
        }
    }

    /// Slice 6b: a V6 reference image stands in `image-src` for the asset pair.
    fn is_reference_image(&self, element: &ElementNode) -> bool {
        element.kind().as_str() == "breditor/image"
            && self.schema.supports_rich_image_references()
            && element
                .properties()
                .get(&QualifiedName::from_known_static("breditor/image-src"))
                .is_some()
    }

    pub(super) fn validate_rich_content(&mut self, element: &ElementNode, path: &NodePathCursor) {
        let kind = element.kind().as_str();
        let reference = self.is_reference_image(element);
        for local in ast_properties::required_properties(kind) {
            if self.report_is_saturated() {
                return;
            }
            if reference && ast_properties::IMAGE_ASSET_PROPERTIES.contains(local) {
                continue;
            }
            if ast_properties::property(element, local).is_some() {
                continue;
            }
            let Ok(name) = QualifiedName::try_new(format!("breditor/{local}")) else { continue };
            self.element_property_issue(
                ValidationCode::MissingRequiredElementProperty,
                path,
                &name,
                ValidationDetail::None,
                "required rich-content property is missing",
            );
        }
        for (name, _) in element.properties().iter().take(self.limits.max_properties_per_owner) {
            if self.report_is_saturated() {
                return;
            }
            if !self.rich_property_allowed(kind, name) {
                self.element_property_issue(
                    ValidationCode::UnknownElementProperty,
                    path,
                    name,
                    ValidationDetail::None,
                    "rich-content element has an undeclared property",
                );
            }
        }
        if let Err(reason) =
            ast_properties::validate_values(element, self.schema.supports_rich_skip_items())
        {
            self.rich_issue(ValidationCode::RichContentContract, path, reason);
        }
        if self.schema.supports_rich_block_layout()
            && crate::rich_content::block_layout::supports_kind(kind)
            && crate::rich_content::RichBlockLayout::from_node(element).is_err()
        {
            self.rich_issue(
                ValidationCode::RichContentContract,
                path,
                "invalid bounded block layout value",
            );
        }
        self.validate_rich_list_markers(element, path);
        if self.schema.supports_rich_image_links()
            && crate::rich_content::image_link::supports_kind(kind)
            && let Err(reason) = crate::rich_content::image_link::validate(element, self.schema)
        {
            self.rich_issue(ValidationCode::RichContentContract, path, reason);
        }
        self.validate_rich_details(element, path);
        self.validate_rich_bookmark(element, path);
        self.validate_rich_bookmark_anchors(element, path);
        self.validate_rich_html_comment(element, path);
        self.validate_rich_general_html(element, path);
        self.validate_rich_template_slot(element, path);
        self.validate_rich_atoms(element, path);
        if kind != "breditor/document"
            && let Ok(id) = ast_properties::string(element, "block-id")
            && BlockId::try_new(id).is_ok()
        {
            self.retain_rich_identity("block", id, path);
        }
        let content_domain = match kind {
            "breditor/table" => Some(("table", "table-id")),
            "breditor/image" => Some(("image", "image-id")),
            _ => None,
        };
        if let Some((domain, property)) = content_domain
            && let Ok(id) = ast_properties::string(element, property)
            && match domain {
                "table" => TableId::try_new(id).is_ok(),
                _ => ImageId::try_new(id).is_ok(),
            }
        {
            self.retain_rich_identity(domain, id, path);
        }
        if kind == "breditor/table" {
            self.validate_table_nesting_and_role(element, path);
            if let Err(reason) = ast_properties::table_view(element) {
                // Same code and text as before; the detail makes the supported-limit cause typed.
                let detail = if ast_properties::table_exceeds_limits(element) {
                    ValidationDetail::RichTableLimit
                } else {
                    ValidationDetail::None
                };
                self.issue(
                    ValidationCode::RichContentContract,
                    path,
                    ValidationSubject::Node,
                    detail,
                    reason.to_owned(),
                );
            }
        }
    }

    /// Whether the exact language declares property `name` on element `kind`.
    fn rich_property_allowed(&self, kind: &str, name: &QualifiedName) -> bool {
        use crate::rich_content::{block_layout, bookmark, details, image_link, list_numbering};
        let schema = self.schema;
        ast_properties::allows_property(kind, name)
            || (schema.supports_rich_block_layout() && block_layout::allows_property(kind, name))
            || (schema.supports_rich_list_numbering()
                && list_numbering::allows_property(kind, name, schema.supports_rich_list_markers()))
            || (schema.supports_rich_image_links() && image_link::allows_property(kind, name))
            || (schema.supports_rich_details() && details::allows_property(kind, name))
            || (schema.supports_rich_bookmarks() && bookmark::allows_property(kind, name))
            || (schema.supports_rich_table_of_contents()
                && crate::rich_content::table_of_contents::allows_property(kind, name))
            || (schema.supports_rich_html_comments()
                && crate::rich_content::html_comment::allows_property(kind, name))
            || (schema.supports_rich_embeds()
                && crate::rich_content::embed::allows_property(kind, name))
            || (schema.supports_rich_general_html()
                && crate::rich_content::general_html::allows_property(kind, name))
            || (schema.supports_rich_custom_blocks()
                && crate::rich_content::custom_block::allows_property(kind, name))
            || (schema.supports_rich_table_presentation()
                && crate::rich_content::table_presentation::allows_property(kind, name))
            || (schema.supports_rich_image_layout()
                && crate::rich_content::image_layout::allows_property(kind, name))
            || (schema.supports_rich_image_references()
                && crate::rich_content::image_reference::allows_property(kind, name))
            || (schema.supports_rich_layout_tables()
                && crate::rich_content::layout_table::allows_property(kind, name))
            || (schema.supports_rich_templates()
                && crate::rich_content::templates::allows_property(kind, name))
            || (schema.supports_rich_whiteboards()
                && crate::rich_content::whiteboard::allows_property(kind, name))
            || (schema.supports_rich_page_running()
                && crate::rich_content::page_running::allows_property(kind, name))
    }

    /// Rich V6 atomic blocks: the contents block (slice 11) and the embed field value law
    /// (slice 12, `rich_content/embed.rs`).
    fn validate_rich_atoms(&mut self, element: &ElementNode, path: &NodePathCursor) {
        let kind = element.kind().as_str();
        if self.schema.supports_rich_table_of_contents()
            && crate::rich_content::table_of_contents::supports_kind(kind)
            && let Err(reason) = crate::rich_content::table_of_contents::validate(element)
        {
            self.rich_issue(ValidationCode::RichContentContract, path, reason);
        }
        if self.schema.supports_rich_embeds()
            && crate::rich_content::embed::supports_kind(element.kind().as_str())
            && let Err(reason) = crate::rich_content::embed::validate(element)
        {
            self.rich_issue(ValidationCode::RichContentContract, path, reason);
        }
        if self.schema.supports_rich_custom_blocks()
            && crate::rich_content::custom_block::supports_kind(kind)
            && let Err(reason) = crate::rich_content::custom_block::validate(element)
        {
            self.rich_issue(ValidationCode::RichContentContract, path, reason);
        }
        // Slice 21: the whole board under its value law, and at most 64 boards per document.
        if self.schema.supports_rich_whiteboards()
            && kind == crate::rich_content::RICH_WHITEBOARD_KIND
        {
            if let Err(reason) = crate::rich_content::whiteboard::validate(element) {
                self.rich_issue(ValidationCode::RichContentContract, path, reason);
            }
            self.rich_whiteboards += 1;
            if self.rich_whiteboards > crate::rich_content::RICH_WHITEBOARDS_PER_DOCUMENT {
                self.rich_issue(
                    ValidationCode::RichContentContract,
                    path,
                    "the document holds more than 64 whiteboards",
                );
            }
        }
        // Slice 4: table and cell presentation tokens.
        if self.schema.supports_rich_table_presentation()
            && crate::rich_content::table_presentation::supports_kind(kind)
            && let Err(reason) = crate::rich_content::table_presentation::validate(element)
        {
            self.rich_issue(ValidationCode::RichContentContract, path, reason);
        }
        // Slice 10: the root's running page content.
        if self.schema.supports_rich_page_running()
            && kind == "breditor/document"
            && let Err(reason) = crate::rich_content::page_running::validate(element)
        {
            self.rich_issue(ValidationCode::RichContentContract, path, reason);
        }
        // Slice 6: the closed image layout token.
        if self.schema.supports_rich_image_layout()
            && crate::rich_content::image_layout::supports_kind(kind)
            && let Err(reason) = crate::rich_content::image_layout::validate(element)
        {
            self.rich_issue(ValidationCode::RichContentContract, path, reason);
        }
    }

    /// V6 slice 17: sealed HTML block names, attribute lists and the HTML figure rule.
    fn validate_rich_general_html(&mut self, element: &ElementNode, path: &NodePathCursor) {
        use crate::rich_content::general_html;
        let kind = element.kind().as_str();
        if self.schema.supports_rich_general_html()
            && (general_html::carries_attributes(kind))
            && let Err(reason) = general_html::validate(element)
        {
            self.rich_issue(ValidationCode::RichContentContract, path, reason);
        }
        // V6 slice 18: note identity and kind, the container identity and unique note ids.
        if self.schema.supports_rich_notes()
            && let Err(reason) = crate::rich_content::notes::validate(element)
        {
            self.rich_issue(ValidationCode::RichContentContract, path, reason);
        }
    }

    /// V6 slice 19: a template slot's value law, a unique name and no slot ancestor.
    fn validate_rich_template_slot(&mut self, element: &ElementNode, path: &NodePathCursor) {
        use crate::rich_content::templates;
        if !self.schema.supports_rich_templates()
            || !templates::supports_kind(element.kind().as_str())
        {
            return;
        }
        if let Err(reason) = templates::validate(element) {
            self.rich_issue(ValidationCode::RichContentContract, path, reason);
        }
        // The slot itself is not yet in scope: its children are entered after this check.
        if self.rich_slot_depth > 0 {
            self.rich_issue(ValidationCode::RichContentContract, path, "template slots never nest");
        }
        if let Some(slot) = templates::slot_of(element) {
            self.retain_rich_identity("template-slot", &slot.name, path);
        }
    }

    /// V6 slice 16: a block comment carries exactly its comment data under the sealed law.
    fn validate_rich_html_comment(&mut self, element: &ElementNode, path: &NodePathCursor) {
        if self.schema.supports_rich_html_comments()
            && crate::rich_content::html_comment::supports_kind(element.kind().as_str())
            && let Err(reason) = crate::rich_content::html_comment::validate(element)
        {
            self.rich_issue(ValidationCode::RichContentContract, path, reason);
        }
    }
    /// V4 ordered-list numbering and the V6 list markers (bullet marker, item ordinal).
    fn validate_rich_list_markers(&mut self, element: &ElementNode, path: &NodePathCursor) {
        use crate::rich_content::list_numbering;
        let markers = self.schema.supports_rich_list_markers();
        if self.schema.supports_rich_list_numbering()
            && list_numbering::validates_kind(element.kind().as_str(), markers)
            && let Err(reason) = list_numbering::validate(element, markers)
        {
            self.rich_issue(ValidationCode::RichContentContract, path, reason);
        }
    }

    /// V4 sections: the open-flag value law and the nesting bound.
    fn validate_rich_details(&mut self, element: &ElementNode, path: &NodePathCursor) {
        if !self.schema.supports_rich_details()
            || !crate::rich_content::details::supports_kind(element.kind().as_str())
        {
            return;
        }
        if let Err(reason) = crate::rich_content::details::validate(element) {
            self.rich_issue(ValidationCode::RichContentContract, path, reason);
        }
        if self.rich_details_depth >= crate::rich_content::RICH_DETAILS_MAX_DEPTH {
            self.rich_issue(
                ValidationCode::RichContentContract,
                path,
                "collapsible sections exceed the nesting bound",
            );
        }
    }

    /// V4 bookmarks: a bounded name, unique per document.
    fn validate_rich_bookmark(&mut self, element: &ElementNode, path: &NodePathCursor) {
        use crate::rich_content::bookmark;
        if !self.schema.supports_rich_bookmarks()
            || !bookmark::supports_kind(element.kind().as_str())
        {
            return;
        }
        if let Err(reason) = bookmark::validate(element) {
            self.rich_issue(ValidationCode::RichContentContract, path, reason);
        } else if let Some(name) = bookmark::name_of(element) {
            if self.content_ids.contains_key(&("bookmark-anchor", Arc::from(name))) {
                self.rich_issue(
                    ValidationCode::DuplicateContentId,
                    path,
                    "a bookmark name is already an inline anchor",
                );
            }
            self.retain_rich_identity("bookmark", name, path);
        }
    }

    /// V6 inline bookmark anchors: a name may mark several stretches, but is never also a
    /// block bookmark name.
    fn validate_rich_bookmark_anchors(&mut self, element: &ElementNode, path: &NodePathCursor) {
        use crate::rich_content::bookmark;
        if !self.schema.supports_rich_inline_bookmarks() {
            return;
        }
        for name in bookmark::block_anchors(element) {
            if self.content_ids.contains_key(&("bookmark", Arc::from(name))) {
                self.rich_issue(
                    ValidationCode::DuplicateContentId,
                    path,
                    "an inline anchor name is already a block bookmark",
                );
            }
            self.content_ids
                .entry(("bookmark-anchor", Arc::from(name)))
                .or_insert_with(|| path.snapshot());
        }
    }

    /// V6: an inline anchor name follows the bookmark-name grammar.
    pub(super) fn validate_rich_bookmark_anchor(
        &mut self,
        format: &Format,
        path: &NodePathCursor,
        index: usize,
    ) {
        use crate::rich_content::bookmark;
        if !self.schema.supports_rich_inline_bookmarks() {
            return;
        }
        if let Err(reason) = bookmark::validate_anchor(format) {
            let name =
                QualifiedName::from_known_static(bookmark::RICH_BOOKMARK_ANCHOR_NAME_PROPERTY);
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

    /// V4: an internal link target is `#` + a bookmark name, same window.
    pub(super) fn validate_rich_internal_link(
        &mut self,
        format: &Format,
        path: &NodePathCursor,
        index: usize,
    ) {
        if !self.schema.supports_rich_bookmarks() {
            return;
        }
        if let Err(reason) = crate::rich_content::bookmark::validate_link(format) {
            let name = format.kind().clone();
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

    /// Native `safeLinkV1` admission of a standard inline link target.
    ///
    /// The `breditor-inline/href` of a `breditor-inline/link` format must be a
    /// canonical safe absolute HTTP(S) URL under the frozen stored-value check
    /// ([`crate::rich_content::safe_link_href`]), or, in a profile with
    /// bookmarks, an internal `#` target (whose name law is
    /// [`Self::validate_rich_internal_link`]). This is the same subset image
    /// links use, so document admission, actions, operations, journal replay and
    /// shared materialization cannot store `javascript:` or relative targets.
    pub(super) fn validate_safe_inline_link_href(
        &mut self,
        format: &Format,
        path: &NodePathCursor,
        index: usize,
    ) {
        use crate::rich_content::RichLinkPolicy;
        if format.kind().as_str() != "breditor-inline/link" {
            return;
        }
        // Rich V5 admits `safeLinkV2`; every other profile keeps the frozen `safeLinkV1`.
        let policy = self.schema.rich_link_policy().unwrap_or(RichLinkPolicy::SafeLinkV1);
        let href = QualifiedName::from_known_static("breditor-inline/href");
        let Some(value) = format.properties().get(&href).and_then(PropertyValue::as_string) else {
            return;
        };
        let internal = self.schema.supports_rich_bookmarks()
            && value.starts_with(crate::rich_content::RICH_INTERNAL_LINK_PREFIX);
        if !internal && !policy.admits_stored(value) {
            let reason = match policy {
                RichLinkPolicy::SafeLinkV1 => {
                    "link target is not a canonical safe http(s) URL (safeLinkV1)"
                }
                RichLinkPolicy::SafeLinkV2 => {
                    "link target is not a canonical safe http(s), mailto, tel or sms URL (safeLinkV2)"
                }
            };
            self.format_property_issue(
                ValidationCode::RichContentContract,
                path,
                index,
                &href,
                ValidationDetail::None,
                reason.to_owned(),
            );
        }
    }

    /// Enter one element's children: count table and section ancestors for their laws.
    pub(super) fn enter_rich_scope(&mut self, element: &ElementNode) -> (bool, bool, bool) {
        let rich = self.schema.is_rich_content_profile();
        let table = rich && element.kind().as_str() == "breditor/table";
        let details = rich && element.kind().as_str() == "breditor/details";
        let slot = rich && crate::rich_content::templates::supports_kind(element.kind().as_str());
        self.rich_table_depth += usize::from(table);
        self.rich_details_depth += usize::from(details);
        self.rich_slot_depth += usize::from(slot);
        (table, details, slot)
    }

    /// Leave the scope entered by [`Self::enter_rich_scope`].
    pub(super) fn leave_rich_scope(&mut self, (table, details, slot): (bool, bool, bool)) {
        self.rich_table_depth -= usize::from(table);
        self.rich_details_depth -= usize::from(details);
        self.rich_slot_depth -= usize::from(slot);
    }

    /// V6: a range identity follows the content-identity grammar.
    pub(super) fn validate_rich_editable_range(
        &mut self,
        format: &Format,
        path: &NodePathCursor,
        index: usize,
    ) {
        use crate::rich_content::editable_range;
        if !self.schema.supports_rich_editable_ranges()
            || !editable_range::is_editable_range(format)
        {
            return;
        }
        if editable_range::range_id(format).is_none() {
            let name =
                QualifiedName::from_known_static(editable_range::RICH_EDITABLE_RANGE_ID_PROPERTY);
            self.format_property_issue(
                ValidationCode::RichContentContract,
                path,
                index,
                &name,
                ValidationDetail::None,
                "editable range identity is not a content identity".to_owned(),
            );
        }
    }

    /// V4: a text-language value must be the canonical bounded BCP 47 form.
    pub(super) fn validate_rich_text_language(
        &mut self,
        format: &Format,
        path: &NodePathCursor,
        index: usize,
    ) {
        use crate::rich_content::{RICH_TEXT_LANGUAGE_FORMAT, RICH_TEXT_LANGUAGE_TAG_PROPERTY};
        if !self.schema.supports_rich_text_language()
            || format.kind().as_str() != RICH_TEXT_LANGUAGE_FORMAT
        {
            return;
        }
        let name = QualifiedName::from_known_static(RICH_TEXT_LANGUAGE_TAG_PROPERTY);
        // Presence and the string type/byte bounds are the declared property contract.
        if let Some(value) = format.properties().get(&name).and_then(PropertyValue::as_string)
            && !crate::rich_content::text_language::is_canonical_tag(value)
        {
            self.format_property_issue(
                ValidationCode::RichContentContract,
                path,
                index,
                &name,
                ValidationDetail::None,
                "text language is not a canonical bounded language tag".to_owned(),
            );
        }
    }

    fn retain_rich_identity(&mut self, domain: &'static str, id: &str, path: &NodePathCursor) {
        match self.content_ids.entry((domain, Arc::from(id))) {
            Entry::Vacant(entry) => {
                entry.insert(path.snapshot());
            }
            Entry::Occupied(_) => self.rich_issue(
                ValidationCode::DuplicateContentId,
                path,
                "a stable content identity is reused within its typed domain",
            ),
        }
    }

    fn rich_issue(&mut self, code: ValidationCode, path: &NodePathCursor, reason: &'static str) {
        self.issue(code, path, ValidationSubject::Node, ValidationDetail::None, reason.to_owned());
    }
}
