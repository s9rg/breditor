//! Sealed profile selects causal semantics; a remote descriptor never selects them.
//!
//! V1 deliberately writes no extra genesis operation. V2, V3, V4, V5 and V6 have distinct
//! causal markers, checked against the compiled schema before projection or publication.
use crate::Error;
use breditor_core::codec::DocumentJsonCodecV2;
use loro::LoroDoc;

/// Descriptor fields of the eight frozen V4 slices, each version 1.
pub(super) const V4_SLICE_VERSIONS: [&str; 8] = [
    "listNumberingVersion",
    "textLanguageVersion",
    "imageLinkVersion",
    "detailsVersion",
    "mentionVersion",
    "tableCaptionVersion",
    "pageBreakVersion",
    "bookmarkVersion",
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Protocol {
    Original,
    StructuralV2,
    LayoutV3,
    /// Frozen rich language V4: causal model 14 and journal 15.
    LanguageV4,
    /// Rich language V5 (V4 plus the safeLinkV2 link policy): causal model 15 and journal 16.
    LanguageV5,
    /// Rich language V6 (V5 plus the V1 parity grammar slices): causal model 16 and journal 17.
    LanguageV6,
}
impl Protocol {
    pub fn from_codec(codec: &DocumentJsonCodecV2) -> Result<Self, Error> {
        match codec.schema().rich_content_revision() {
            Some(1) => Ok(Self::Original),
            Some(2) => Ok(Self::StructuralV2),
            Some(3) => Ok(Self::LayoutV3),
            Some(4) => Ok(Self::LanguageV4),
            Some(5) => Ok(Self::LanguageV5),
            Some(6) => Ok(Self::LanguageV6),
            _ => Err(Error::Contract("shared profile rich grammar revision")),
        }
    }
    pub const fn model(self) -> u32 {
        match self {
            Self::Original => super::MODEL_VERSION,
            Self::StructuralV2 => 12,
            Self::LayoutV3 => 13,
            Self::LanguageV4 => 14,
            Self::LanguageV5 => 15,
            Self::LanguageV6 => 16,
        }
    }
    pub const fn journal(self) -> u32 {
        match self {
            Self::Original => super::session::JOURNAL_VERSION,
            Self::StructuralV2 => 13,
            Self::LayoutV3 => 14,
            Self::LanguageV4 => 15,
            Self::LanguageV5 => 16,
            Self::LanguageV6 => 17,
        }
    }
    pub fn text(self, kind: &str) -> bool {
        matches!(kind, "breditor/paragraph" | "breditor/heading")
            || (self.structural() && kind == "breditor/code-block")
            || (self.v4() && kind == "breditor/details-summary")
            || (self.document_title() && kind == "breditor/document-title")
    }
    pub fn stored_text(self, kind: &str) -> bool {
        self.text(kind) || (self.whiteboards() && kind == "breditor/whiteboard-object")
    }
    pub fn flow(self, kind: &str) -> bool {
        matches!(
            kind,
            "breditor/paragraph"
                | "breditor/heading"
                | "breditor/bullet-list"
                | "breditor/ordered-list"
                | "breditor/table"
                | "breditor/image"
        ) || (self.structural()
            && matches!(
                kind,
                "breditor/blockquote"
                    | "breditor/code-block"
                    | "breditor/horizontal-rule"
                    | "breditor/task-list"
            ))
            || (self.v4() && kind == "breditor/details")
            || (self.html_comments() && kind == "breditor/html-comment")
            || (self.general_html() && kind == "breditor/html-block")
            || (self.templates() && kind == "breditor/template-slot")
            || (self.whiteboards() && kind == "breditor/whiteboard")
            || (self.document_title() && matches!(kind, "breditor/embed" | "breditor/custom-block"))
    }
    /// V4 root-only kinds: admitted directly below the document and nowhere else.
    pub fn root_only(self, kind: &str) -> bool {
        (self.v4() && kind == "breditor/page-break")
            || (self.document_title() && kind == "breditor/table-of-contents")
    }
    /// Text blocks owning the four bounded layout fields. A V4 section summary is a text
    /// line that carries no block layout.
    pub fn layout_owner(self, kind: &str) -> bool {
        self.layout()
            && self.text(kind)
            && !matches!(kind, "breditor/details-summary" | "breditor/document-title")
    }
    /// Rich V6 slice 18: footnotes and endnotes (model 16). Notes are stored as root-placed
    /// `breditor/note` blocks; the projection gathers them into the trailing container.
    pub const fn notes(self) -> bool {
        matches!(self, Self::LanguageV6)
    }
    /// Rich V6 slice 21: boards and writer-owned objects.
    pub const fn whiteboards(self) -> bool {
        matches!(self, Self::LanguageV6)
    }
    /// Rich V6 slice 19: merge fields and template slots (model 16).
    pub const fn templates(self) -> bool {
        matches!(self, Self::LanguageV6)
    }
    /// Rich V6 slice 17: General HTML Support (model 16).
    pub const fn general_html(self) -> bool {
        matches!(self, Self::LanguageV6)
    }
    /// Rich V6 slice 16: block and inline HTML comments (model 16).
    pub const fn html_comments(self) -> bool {
        matches!(self, Self::LanguageV6)
    }
    /// The V4 slices: rich V4 and, unchanged, rich V5 and V6.
    pub const fn v4(self) -> bool {
        matches!(self, Self::LanguageV4 | Self::LanguageV5 | Self::LanguageV6)
    }
    /// Bounded block layout fields are owned by V3 and, unchanged, by V4, V5 and V6.
    pub const fn layout(self) -> bool {
        matches!(self, Self::LayoutV3 | Self::LanguageV4 | Self::LanguageV5 | Self::LanguageV6)
    }
    /// The safeLinkV2 link policy: rich V5 and V6.
    pub const fn safe_link_v2(self) -> bool {
        matches!(self, Self::LanguageV5 | Self::LanguageV6)
    }
    /// The V6 document title (slice 13): an optional leading root text block.
    pub const fn document_title(self) -> bool {
        matches!(self, Self::LanguageV6)
    }
    /// The V6 running header, footer and page fields (slice 10).
    pub const fn page_running(self) -> bool {
        matches!(self, Self::LanguageV6)
    }
    /// The V6 list markers and stored legal numbering (slices 1–2).
    pub const fn list_markers(self) -> bool {
        matches!(self, Self::LanguageV6)
    }
    pub fn require_original(codec: &DocumentJsonCodecV2) -> Result<(), Error> {
        if Self::from_codec(codec)? != Self::Original {
            return Err(Error::Contract("shared model 11 requires rich-language V1"));
        }
        Ok(())
    }
    pub fn seed(self, doc: &LoroDoc) -> Result<(), Error> {
        if self.structural() {
            doc.get_map("binding").insert("model-version", self.model().to_string())?;
            doc.commit();
        }
        Ok(())
    }
    pub fn require(self, doc: &LoroDoc) -> Result<(), Error> {
        if Self::read(doc)? != self {
            return Err(Error::Contract("immutable shared causal model binding"));
        }
        Ok(())
    }
    pub fn read(doc: &LoroDoc) -> Result<Self, Error> {
        match doc.get_map("binding").get("model-version") {
            None => Ok(Self::Original),
            Some(value)
                if value
                    .as_value()
                    .and_then(loro::LoroValue::as_string)
                    .is_some_and(|value| value.as_str() == "12") =>
            {
                Ok(Self::StructuralV2)
            }
            Some(value)
                if value
                    .as_value()
                    .and_then(loro::LoroValue::as_string)
                    .is_some_and(|value| value.as_str() == "13") =>
            {
                Ok(Self::LayoutV3)
            }
            Some(value)
                if value
                    .as_value()
                    .and_then(loro::LoroValue::as_string)
                    .is_some_and(|value| value.as_str() == "14") =>
            {
                Ok(Self::LanguageV4)
            }
            Some(value)
                if value
                    .as_value()
                    .and_then(loro::LoroValue::as_string)
                    .is_some_and(|value| value.as_str() == "15") =>
            {
                Ok(Self::LanguageV5)
            }
            Some(value)
                if value
                    .as_value()
                    .and_then(loro::LoroValue::as_string)
                    .is_some_and(|value| value.as_str() == "16") =>
            {
                Ok(Self::LanguageV6)
            }
            _ => Err(Error::Contract("shared causal model marker")),
        }
    }
    pub const fn structural(self) -> bool {
        matches!(
            self,
            Self::StructuralV2
                | Self::LayoutV3
                | Self::LanguageV4
                | Self::LanguageV5
                | Self::LanguageV6
        )
    }
    pub const fn rich_language(self) -> u32 {
        match self {
            Self::Original => 1,
            Self::StructuralV2 => 2,
            Self::LayoutV3 => 3,
            Self::LanguageV4 => 4,
            Self::LanguageV5 => 5,
            Self::LanguageV6 => 6,
        }
    }
    /// Add the explicit language/capability fields of a profile or owner descriptor.
    /// V1 adds none; V4 names every frozen slice so a host can never confuse it with V3.
    pub fn describe(self, descriptor: &mut serde_json::Value) {
        if self.structural() {
            descriptor["richLanguageVersion"] = serde_json::json!(self.rich_language());
        }
        if self.layout() {
            descriptor["blockLayoutVersion"] = serde_json::json!(1);
        }
        if self.v4() {
            for name in V4_SLICE_VERSIONS {
                descriptor[name] = serde_json::json!(1);
            }
        }
        // V5 and V6 name their safeLinkV2 link policy; V1–V4 descriptors stay byte-exact.
        if self.safe_link_v2() {
            descriptor["linkPolicyVersion"] = serde_json::json!(2);
        }
        // V6 names each slice; V1–V5 descriptors stay byte-exact.
        if self.list_markers() {
            descriptor["listMarkerVersion"] = serde_json::json!(1);
            descriptor["mentionKindVersion"] = serde_json::json!(1);
            // Slice 3: skip-level list items (`indent_list_items` with `skip_item`).
            descriptor["skipItemVersion"] = serde_json::json!(1);
            // Slice 9: inline editable exceptions (`breditor/editable-range`).
            descriptor["editableRangeVersion"] = serde_json::json!(1);
            // Slice 8: inline bookmarks (`breditor/bookmark-anchor`).
            descriptor["inlineBookmarkVersion"] = serde_json::json!(1);
            // Slice 4: table and cell presentation.
            descriptor["tablePresentationVersion"] = serde_json::json!(1);
            // Slice 6: image layout.
            descriptor["imageLayoutVersion"] = serde_json::json!(1);
            // Slice 10: running header, footer and page fields.
            descriptor["pageRunningVersion"] = serde_json::json!(1);
            // Slice 5: layout and nested tables.
            descriptor["layoutTablesVersion"] = serde_json::json!(1);
        }
        if self.document_title() {
            descriptor["documentTitleVersion"] = serde_json::json!(1);
            // Slice 11: the root-level contents block (`insert_table_of_contents`).
            descriptor["tableOfContentsVersion"] = serde_json::json!(1);
            // Slice 16: block and inline HTML comments (`insert_html_comment`).
            descriptor["htmlCommentVersion"] = serde_json::json!(1);
            // Slice 17: General HTML Support (`set_html_attributes`, `wrap_html_block`, ...).
            descriptor["generalHtmlVersion"] = serde_json::json!(1);
            // Slice 18: rich footnotes and endnotes (`insert_note`, `remove_note`, ...).
            descriptor["noteVersion"] = serde_json::json!(1);
            // Slice 12: embeds (`insert_embed`, `set_embed`, `delete_embed`).
            descriptor["embedVersion"] = serde_json::json!(1);
            descriptor["whiteboardVersion"] = serde_json::json!(1);
            // Slice 15: custom blocks (`insert_custom_block`, `set_custom_block`,
            // `delete_custom_block`).
            descriptor["customBlockVersion"] = serde_json::json!(1);
            // Slice 7: explicit per-run text direction (`set_text_direction`).
            descriptor["textDirectionVersion"] = serde_json::json!(1);
        }
    }
    pub fn require_structural(doc: &LoroDoc) -> Result<(), Error> {
        if !Self::read(doc)?.structural() {
            return Err(Error::Contract("shared structural V2/V3/V4 model required"));
        }
        Ok(())
    }
}
