use std::{fmt, sync::Arc};

use crate::{
    extension::ExtensionSet,
    identity::QualifiedName,
    schema::{DurableSchemaBinding, SchemaCompilationError, SchemaFingerprint, SchemaId},
};

use super::child_grammar::{ChildConstraint, ChildKind};
use super::compiler::{
    CompiledSchemaDefinition, GlobalConstraints, compile_base_text_profile, compile_breditor_base,
    is_exact_breditor_base, supports_base_text_operations, supports_paragraph_structure_operations,
    supports_text_splice_operations,
};

/// The immutable schema used to validate a document.
///
/// Semantic equality compares the complete compiled definition and deliberately
/// excludes the process-local proof allocation. Two independently created
/// compiled-schema instances may therefore be semantically equal while
/// remaining unable to exchange proof identity.
#[derive(Clone)]
pub struct CompiledSchema {
    definition: Arc<CompiledSchemaDefinition>,
    fingerprint: SchemaFingerprint,
    proof: CompiledSchemaProof,
    supports_text_splice_operations: bool,
    supports_paragraph_structure_operations: bool,
    supports_base_text_operations: bool,
    #[cfg(feature = "experimental-structural-properties")]
    text_block_kind_capability: Option<TextBlockKindCapability>,
    #[cfg(feature = "experimental-structural-properties")]
    flat_list_capability: Option<FlatListCapability>,
    #[cfg(feature = "experimental-rich-content")]
    rich_content_capability: Option<RichContentCapability>,
}

/// Presence records the compiler's exact experimental structural-language proof.
#[cfg(feature = "experimental-structural-properties")]
#[derive(Clone)]
struct TextBlockKindCapability;

#[cfg(feature = "experimental-structural-properties")]
#[derive(Clone)]
struct FlatListCapability;

#[cfg(feature = "experimental-rich-content")]
#[derive(Clone)]
struct RichContentCapability {
    revision: u32,
}

/// Cloneable crate-private handle to one process-local schema-proof allocation.
///
/// Equality is deliberately unavailable: proof comparisons must go through
/// [`CompiledSchema::shares_proof`] so an allocation address never becomes
/// data, diagnostics, or a durable identifier.
#[derive(Clone)]
pub(crate) struct CompiledSchemaProof(Arc<CompiledSchemaProofAllocation>);

struct CompiledSchemaProofAllocation;

impl CompiledSchemaProof {
    fn fresh() -> Self {
        Self(Arc::new(CompiledSchemaProofAllocation))
    }
}

impl fmt::Debug for CompiledSchemaProof {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.debug_tuple("CompiledSchemaProof").field(&"<process-local>").finish()
    }
}

impl CompiledSchema {
    /// Returns the minimal Breditor proof schema.
    ///
    /// The trusted built-in declaration is passed through the same private,
    /// declarative compiler used by schema-compiler parity tests. It accepts one
    /// document root, one or more paragraphs, non-empty text leaves, and the
    /// `breditor/strong` format.
    #[must_use]
    pub fn breditor_base() -> Self {
        compile_breditor_base()
    }

    /// Compiles a sealed base-text schema from one resolved extension set.
    ///
    /// The root, paragraph, text, built-in strong-format, element-property,
    /// entity, and canonicality laws remain fixed by Breditor. Each manifest may
    /// add [`crate::extension::InlineFormatSpecV1`] declarations and optional
    /// closed typed property contracts for those formats.
    /// `schema_id` must use a non-`breditor/*` name: `breditor/base@1` continues
    /// to mean exactly the original strong-only schema. The complete operation
    /// is deterministic and publishes no partial schema on failure.
    ///
    /// # Errors
    ///
    /// Returns [`SchemaCompilationError`] for a reserved schema or extension
    /// identity, an aggregate format-limit violation, duplicate ownership, or
    /// an attempted core-format impersonation.
    pub fn try_compile_base_text_profile(
        schema_id: SchemaId,
        extensions: &ExtensionSet,
    ) -> Result<Self, SchemaCompilationError> {
        compile_base_text_profile(schema_id, extensions)
    }

    /// Compiles the experimental direct-root paragraph/heading language.
    ///
    /// This feature-gated Rust research surface admits only block-kind changes;
    /// existing paragraph-only editing operations reject it. It is not a
    /// browser profile. Existing V1–V3 operation/history codecs cannot encode
    /// its new operations. Inline-format extensions retain their exact contracts.
    ///
    /// # Errors
    ///
    /// Returns [`SchemaCompilationError`] for the same reserved identities,
    /// duplicate formats and aggregate limits as the base-text compiler.
    #[cfg(feature = "experimental-structural-properties")]
    pub fn try_compile_text_block_profile(
        schema_id: SchemaId,
        extensions: &ExtensionSet,
    ) -> Result<Self, SchemaCompilationError> {
        super::compiler::compile_text_block_profile(schema_id, extensions)
    }

    /// Compiles the experimental flat-list document language.
    ///
    /// Root children are paragraphs, headings or bullet/ordered lists. Each list
    /// has at least one item; each item owns exactly one paragraph or heading.
    /// Ordered-list start and final ordinals must be in `1..=2147483647`.
    /// Nested lists, multiple blocks per item, item numbering overrides and
    /// entity IDs are rejected. Inline extensions retain their exact contracts.
    ///
    /// This grants only the separate flat-list operation capability, not the
    /// existing paragraph/heading capabilities. Durable history and browser
    /// integration are separate gates.
    /// Existing schema fingerprints and document languages remain unchanged.
    ///
    /// # Errors
    ///
    /// Returns [`SchemaCompilationError`] for reserved identities, duplicate
    /// formats or aggregate limits, as with the base-text compiler.
    #[cfg(feature = "experimental-structural-properties")]
    pub fn try_compile_flat_list_profile(
        schema_id: SchemaId,
        extensions: &ExtensionSet,
    ) -> Result<Self, SchemaCompilationError> {
        super::compiler::compile_flat_list_profile(schema_id, extensions)
    }

    /// Compiles experimental nested-list document admission.
    ///
    /// Each item has one paragraph or heading followed by zero or more child
    /// lists. This does not grant flat-list editing capabilities or browser,
    /// history/replay, or session-codec support. Existing profiles are unchanged.
    ///
    /// # Errors
    /// Returns [`SchemaCompilationError`] for reserved identities, invalid
    /// extension declarations or compiler limits.
    #[cfg(feature = "experimental-structural-properties")]
    pub fn try_compile_nested_list_profile(
        schema_id: SchemaId,
        extensions: &ExtensionSet,
    ) -> Result<Self, SchemaCompilationError> {
        super::compiler::compile_nested_list_profile(schema_id, extensions)
    }

    /// Compiles the separate opt-in rich-content AST admission language.
    ///
    /// Flow blocks have stable content IDs. Tables retain all base cells and
    /// non-destructive merge intents; images carry checked immutable asset
    /// bindings and an optional paragraph caption. Nested tables are forbidden
    /// anywhere below another table, including through lists. The compiler
    /// fingerprint includes the sealed rich-rule revision. Existing profiles,
    /// editing capabilities and session/history codecs are not widened.
    ///
    /// # Errors
    /// Rejects reserved schema identities, invalid extensions or compiler limits.
    #[cfg(feature = "experimental-rich-content")]
    pub fn try_compile_rich_content_profile(
        schema_id: SchemaId,
        extensions: &ExtensionSet,
    ) -> Result<Self, SchemaCompilationError> {
        super::compiler::compile_rich_content_profile(schema_id, extensions)
    }

    /// Compile explicit rich-language V2 with blockquotes, plain-text code, rules and task lists.
    ///
    /// V1 remains unchanged. The new grammar has a distinct fingerprint even with
    /// the same schema selector. This grants native AST/local editing admission,
    /// not browser or replication support for the new kinds.
    ///
    /// # Errors
    /// Rejects reserved schema identities, invalid extensions or compiler limits.
    #[cfg(feature = "experimental-rich-content")]
    pub fn try_compile_rich_content_profile_v2(
        schema_id: SchemaId,
        extensions: &ExtensionSet,
    ) -> Result<Self, SchemaCompilationError> {
        super::compiler::compile_rich_content_profile_v2(schema_id, extensions)
    }

    /// Compile explicit rich V3: V2 structure plus closed optional text-block layout.
    ///
    /// Old profiles and fingerprints are unchanged; this does not migrate old documents.
    /// # Errors
    /// Rejects reserved identities, incompatible extensions and compiler limits.
    #[cfg(feature = "experimental-rich-content")]
    pub fn try_compile_rich_content_profile_v3(
        schema_id: SchemaId,
        extensions: &ExtensionSet,
    ) -> Result<Self, SchemaCompilationError> {
        super::compiler::compile_rich_content_profile_v3(schema_id, extensions)
    }

    /// Compile the explicit frozen rich V4: V3 plus its eight local slices.
    ///
    /// V4's grammar, sealed rule revision and fingerprint are frozen (locked by
    /// `tests/rich_language_v4_frozen.rs`), so hosts may persist V4 data bound to the
    /// exact fingerprint. Any later grammar or rule change is a new language (V5). Old
    /// profiles and fingerprints are unchanged; this does not migrate old documents.
    /// # Errors
    /// Rejects reserved identities, incompatible extensions and compiler limits.
    #[cfg(feature = "experimental-rich-content")]
    pub fn try_compile_rich_content_profile_v4(
        schema_id: SchemaId,
        extensions: &ExtensionSet,
    ) -> Result<Self, SchemaCompilationError> {
        super::compiler::compile_rich_content_profile_v4(schema_id, extensions)
    }

    /// Compile explicit rich V5: exactly V4's grammar, slices and rules, with links
    /// admitted by the `safeLinkV2` URL policy (`safeLinkV1` plus canonical `mailto:`,
    /// `tel:` and `sms:` targets; see `docs/LINK_URL_POLICY.md`).
    ///
    /// V5 has its own sealed rule revision (5) and fingerprint; V1–V4 profiles and
    /// fingerprints are unchanged and this does not migrate old documents.
    /// # Errors
    /// Rejects reserved identities, incompatible extensions and compiler limits.
    #[cfg(feature = "experimental-rich-content")]
    pub fn try_compile_rich_content_profile_v5(
        schema_id: SchemaId,
        extensions: &ExtensionSet,
    ) -> Result<Self, SchemaCompilationError> {
        super::compiler::compile_rich_content_profile_v5(schema_id, extensions)
    }

    /// Compile the explicit rich V6 (`docs/RICH_LANGUAGE_V6.md`): V5 plus the V1 parity
    /// grammar slices. V6 is not frozen while its slices land.
    ///
    /// # Errors
    /// Rejects reserved identities, incompatible extensions and compiler limits.
    #[cfg(feature = "experimental-rich-content")]
    pub fn try_compile_rich_content_profile_v6(
        schema_id: SchemaId,
        extensions: &ExtensionSet,
    ) -> Result<Self, SchemaCompilationError> {
        super::compiler::compile_rich_content_profile_v6(schema_id, extensions, None)
    }

    /// Compile local V6 with heading cross-references and a distinct durable fingerprint.
    /// # Errors
    /// Rejects reserved identities, incompatible extensions and compiler limits.
    #[cfg(feature = "experimental-rich-content")]
    pub fn try_compile_rich_content_profile_v6_with_heading_cross_references(
        schema_id: SchemaId,
        extensions: &ExtensionSet,
    ) -> Result<Self, SchemaCompilationError> {
        super::compiler::compile_rich_content_profile_v6(
            schema_id,
            extensions,
            Some(crate::rich_content::RichCrossReferenceGrammar::Headings),
        )
    }

    /// Compile local V6 with every cross-reference target and display (`targets-v1`) and its
    /// own durable fingerprint.
    /// # Errors
    /// Rejects reserved identities, incompatible extensions and compiler limits.
    #[cfg(feature = "experimental-rich-content")]
    pub fn try_compile_rich_content_profile_v6_with_cross_references(
        schema_id: SchemaId,
        extensions: &ExtensionSet,
    ) -> Result<Self, SchemaCompilationError> {
        super::compiler::compile_rich_content_profile_v6(
            schema_id,
            extensions,
            Some(crate::rich_content::RichCrossReferenceGrammar::Targets),
        )
    }

    /// The cross-reference grammar this exact profile admits, if any.
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub fn rich_cross_reference_grammar(
        &self,
    ) -> Option<crate::rich_content::RichCrossReferenceGrammar> {
        use crate::{
            extension::InlineFormatPropertyTypeV1, rich_content::cross_references as xref,
        };
        let contract =
            self.inline_format_property_contract(&QualifiedName::from_known_static(xref::FORMAT))?;
        let display = contract.property(&QualifiedName::from_known_static(xref::DISPLAY))?;
        Some(match display.value_type() {
            InlineFormatPropertyTypeV1::Integer(range)
                if range.maximum().is_some_and(|maximum| maximum.get() <= 2) =>
            {
                crate::rich_content::RichCrossReferenceGrammar::Headings
            }
            _ => crate::rich_content::RichCrossReferenceGrammar::Targets,
        })
    }

    /// Whether this exact profile admits heading cross-references.
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub fn supports_rich_cross_references(&self) -> bool {
        self.inline_format_property_contract(&QualifiedName::from_known_static(
            crate::rich_content::cross_references::FORMAT,
        ))
        .is_some()
    }

    /// Whether this exact language admits bounded text-block layout (rich V3–V6).
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_block_layout(&self) -> bool {
        matches!(self.rich_content_revision(), Some(3..=6))
    }

    /// Whether this exact language admits bounded ordered-list numbering (rich V4–V6).
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_list_numbering(&self) -> bool {
        matches!(self.rich_content_revision(), Some(4..=6))
    }

    /// Whether this exact language admits list marker properties beyond V4 numbering:
    /// the `decimal-leading-zero` ordered style, a stored bullet marker style and a
    /// per-item ordinal override (rich V6 only).
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_list_markers(&self) -> bool {
        matches!(self.rich_content_revision(), Some(6))
    }

    /// Whether this exact language admits table and cell presentation (rich V6 slice 4):
    /// closed vertical alignment, fill and padding tokens on cells and caption side, border,
    /// background and width tokens on tables.
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_table_presentation(&self) -> bool {
        matches!(self.rich_content_revision(), Some(6))
    }

    /// Whether this exact language admits image layout (rich V6 slice 6): the closed
    /// `image-layout` token (block, wrap-start, wrap-end, inline) on images.
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_image_layout(&self) -> bool {
        matches!(self.rich_content_revision(), Some(6))
    }

    /// Whether this exact language admits reference images (rich V6 slice 6b): an image
    /// with a canonical public `https:` `image-src` in place of its asset binding.
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_image_references(&self) -> bool {
        matches!(self.rich_content_revision(), Some(6))
    }

    /// Whether this exact language admits layout and nested tables (rich V6 slice 5): the
    /// `table-role` property (data or layout) and tables inside table cells, two deep.
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_layout_tables(&self) -> bool {
        matches!(self.rich_content_revision(), Some(6))
    }

    /// Whether this exact language admits inline bookmark anchors (rich V6): the
    /// `breditor/bookmark-anchor` format, a bookmark on characters inside a text block.
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_inline_bookmarks(&self) -> bool {
        matches!(self.rich_content_revision(), Some(6))
    }

    /// Whether this exact language admits inline editable exceptions (rich V6): the
    /// `breditor/editable-range` format that a restricted-editing policy can name.
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_editable_ranges(&self) -> bool {
        matches!(self.rich_content_revision(), Some(6))
    }

    /// Whether this exact language admits skip-level list items (rich V6): a list item whose
    /// only child is one nested list.
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_skip_items(&self) -> bool {
        matches!(self.rich_content_revision(), Some(6))
    }

    /// Whether this exact language admits the optional leading document title (rich V6).
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_document_title(&self) -> bool {
        matches!(self.rich_content_revision(), Some(6))
    }

    /// Whether this exact language admits open mention kinds with a stored prefix (rich V6).
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_mention_kinds(&self) -> bool {
        matches!(self.rich_content_revision(), Some(6))
    }

    /// Whether this exact language admits the root-level contents block (rich V6).
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_table_of_contents(&self) -> bool {
        matches!(self.rich_content_revision(), Some(6))
    }

    /// Whether this exact language admits custom blocks in flow (rich V6 slice 15).
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_custom_blocks(&self) -> bool {
        matches!(self.rich_content_revision(), Some(6))
    }

    /// Whether this exact language admits block and inline HTML comments (rich V6 slice 16).
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_html_comments(&self) -> bool {
        matches!(self.rich_content_revision(), Some(6))
    }

    /// Whether this exact language admits General HTML Support (rich V6 slice 17).
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_general_html(&self) -> bool {
        matches!(self.rich_content_revision(), Some(6))
    }

    /// Whether this exact language admits rich footnotes and endnotes (rich V6 slice 18).
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_notes(&self) -> bool {
        matches!(self.rich_content_revision(), Some(6))
    }

    /// Whether this exact language admits merge fields and template slots (rich V6 slice 19).
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_templates(&self) -> bool {
        matches!(self.rich_content_revision(), Some(6))
    }

    /// Whether this exact language admits running page content (rich V6 slice 10): the root's
    /// `page-header`, `page-footer`, `page-first-different` and first-page variants.
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_page_running(&self) -> bool {
        matches!(self.rich_content_revision(), Some(6))
    }

    /// Whether this exact language admits whiteboards in flow (rich V6 slice 21).
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_whiteboards(&self) -> bool {
        matches!(self.rich_content_revision(), Some(6))
    }

    /// Whether this exact language admits embeds in flow (rich V6 slice 12).
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_embeds(&self) -> bool {
        matches!(self.rich_content_revision(), Some(6))
    }

    /// Whether this exact language admits the explicit per-run text-direction format (rich V6).
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_text_direction(&self) -> bool {
        matches!(self.rich_content_revision(), Some(6))
    }

    /// Whether this exact language admits the native text-language inline format (rich V4–V6).
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_text_language(&self) -> bool {
        matches!(self.rich_content_revision(), Some(4..=6))
    }

    /// Whether this exact language admits bounded image links (rich V4–V6).
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_image_links(&self) -> bool {
        matches!(self.rich_content_revision(), Some(4..=6))
    }

    /// Whether this exact language admits collapsible sections (rich V4–V6).
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_details(&self) -> bool {
        matches!(self.rich_content_revision(), Some(4..=6))
    }

    /// Whether this exact language admits one trailing table caption paragraph (rich V4–V6).
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_table_captions(&self) -> bool {
        matches!(self.rich_content_revision(), Some(4..=6))
    }

    /// Whether this exact language admits explicit root-level page breaks (rich V4–V6).
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_page_breaks(&self) -> bool {
        matches!(self.rich_content_revision(), Some(4..=6))
    }

    /// Whether this exact language admits named bookmarks on text blocks and internal
    /// `#name` link targets (rich V4–V6).
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_bookmarks(&self) -> bool {
        matches!(self.rich_content_revision(), Some(4..=6))
    }

    /// Whether this exact language admits native mention entities (rich V4–V6).
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn supports_rich_mentions(&self) -> bool {
        matches!(self.rich_content_revision(), Some(4..=6))
    }

    /// The link URL policy this exact rich language admits for inline links and image
    /// links: `safeLinkV1` for rich V1–V4, `safeLinkV2` (plus `mailto:`, `tel:`, `sms:`)
    /// for rich V5 and V6. `None` for a schema that is not a rich language.
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn rich_link_policy(&self) -> Option<crate::rich_content::RichLinkPolicy> {
        match self.rich_content_revision() {
            Some(5 | 6) => Some(crate::rich_content::RichLinkPolicy::SafeLinkV2),
            Some(_) => Some(crate::rich_content::RichLinkPolicy::SafeLinkV1),
            None => None,
        }
    }

    /// Public version of [`Self::rich_link_policy`]: `Some(1)` for rich V1–V4,
    /// `Some(2)` for rich V5 and V6, `None` for a non-rich schema.
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn rich_link_policy_version(&self) -> Option<u32> {
        match self.rich_link_policy() {
            Some(policy) => Some(policy.version()),
            None => None,
        }
    }

    /// Exact admitted rich-language revision; unrecognized lookalikes return `None`.
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn rich_content_revision(&self) -> Option<u32> {
        match &self.rich_content_capability {
            Some(value) => Some(value.revision),
            None => None,
        }
    }

    /// Whether this schema proves one of the exact sealed rich-content languages.
    ///
    /// This read-only query does not grant editing or replication authority.
    #[cfg(feature = "experimental-rich-content")]
    #[must_use]
    pub const fn is_rich_content_profile(&self) -> bool {
        self.rich_content_capability.is_some()
    }

    /// Recognizes the exact nested grammar for the experimental reframe primitive.
    #[cfg(feature = "experimental-structural-properties")]
    pub(crate) fn supports_nested_list_reframe(&self) -> bool {
        super::compiler::supports_nested_list_reframe(&self.definition)
    }

    /// Returns a test-only schema with the base selector and different content meaning.
    ///
    /// This narrow factory exists only so crate tests can prove that a matching
    /// [`SchemaId`] cannot substitute for a fingerprint or process-local proof.
    #[cfg(test)]
    pub(crate) fn test_semantic_variant_same_id() -> Self {
        super::compiler::compile_test_semantic_variant_same_id()
    }

    pub(super) fn from_compilation(
        definition: Arc<CompiledSchemaDefinition>,
        fingerprint: SchemaFingerprint,
    ) -> Self {
        let supports_text_splice_operations = supports_text_splice_operations(&definition);
        let supports_paragraph_structure_operations =
            supports_paragraph_structure_operations(&definition);
        let supports_base_text_operations = supports_base_text_operations(&definition);
        #[cfg(feature = "experimental-structural-properties")]
        let text_block_kind_capability =
            super::compiler::supports_text_block_kind_operations(&definition)
                .then_some(TextBlockKindCapability);
        #[cfg(feature = "experimental-structural-properties")]
        let flat_list_capability = super::compiler::supports_flat_list_operations(&definition)
            .then_some(FlatListCapability);
        #[cfg(feature = "experimental-rich-content")]
        let rich_content_capability = super::compiler::rich_content_revision(&definition)
            .map(|revision| RichContentCapability { revision });
        Self {
            definition,
            fingerprint,
            proof: CompiledSchemaProof::fresh(),
            supports_text_splice_operations,
            supports_paragraph_structure_operations,
            supports_base_text_operations,
            #[cfg(feature = "experimental-structural-properties")]
            text_block_kind_capability,
            #[cfg(feature = "experimental-structural-properties")]
            flat_list_capability,
            #[cfg(feature = "experimental-rich-content")]
            rich_content_capability,
        }
    }

    pub(super) const fn definition(&self) -> &Arc<CompiledSchemaDefinition> {
        &self.definition
    }

    /// Returns the persisted schema selector.
    ///
    /// This human-readable identity is not sufficient to prove content meaning;
    /// use [`Self::fingerprint`] for durable admission and the core's private
    /// proof identity for process-local validated values.
    #[must_use]
    pub fn id(&self) -> &SchemaId {
        self.definition.id()
    }

    /// Returns the collision-resistant identity of this compiled definition.
    #[must_use]
    pub const fn fingerprint(&self) -> SchemaFingerprint {
        self.fingerprint
    }

    /// Returns the owned durable selector-and-fingerprint binding.
    ///
    /// This value deliberately excludes the process-local compiled proof.
    #[must_use]
    pub fn durable_binding(&self) -> DurableSchemaBinding {
        DurableSchemaBinding::from_compiled(self)
    }

    /// Returns the required root element kind.
    #[must_use]
    pub fn root_kind(&self) -> &QualifiedName {
        self.definition.root_kind()
    }

    /// Returns whether a format is registered and permits no properties.
    ///
    /// This read-only query does not authorize an action or establish
    /// ownership. It reports only the compiled document-language rule.
    #[must_use]
    pub fn is_property_free_inline_format(&self, kind: &QualifiedName) -> bool {
        self.definition
            .inline_format(kind)
            .is_some_and(|format| format.property_contract().is_none())
    }

    /// Returns the typed property contract for one admitted inline format.
    ///
    /// `None` means either the format is unknown or it is property-free; use
    /// [`Self::is_property_free_inline_format`] to distinguish those cases.
    #[must_use]
    pub fn inline_format_property_contract(
        &self,
        kind: &QualifiedName,
    ) -> Option<&crate::extension::InlineFormatPropertyContractV1> {
        self.definition.inline_format(kind)?.property_contract()
    }

    /// Iterates every admitted inline-format identity in canonical lexical order.
    pub(crate) fn inline_formats(
        &self,
    ) -> impl ExactSizeIterator<
        Item = (
            &QualifiedName,
            crate::schema::PersistedTypeRevision,
            Option<&crate::extension::InlineFormatPropertyContractV1>,
        ),
    > {
        self.definition
            .inline_formats()
            .map(|(kind, format)| (kind, format.revision(), format.property_contract()))
    }

    pub(crate) fn paragraph_kind(&self) -> &QualifiedName {
        self.definition.paragraph_kind()
    }

    pub(crate) fn strong_kind(&self) -> &QualifiedName {
        self.definition.strong_kind()
    }

    pub(crate) fn is_text_container(&self, kind: &QualifiedName) -> bool {
        self.element_child_constraint(kind)
            .is_some_and(|constraint| matches!(constraint.single(), Some((ChildKind::Text, _))))
    }

    pub(crate) fn allows_text_format(&self, kind: &QualifiedName) -> bool {
        self.definition.inline_format(kind).is_some()
    }

    /// Borrows one immutable rule set for an entire element validation visit.
    pub(super) fn element_definition(
        &self,
        kind: &QualifiedName,
    ) -> Option<&super::compiler::ElementDefinition> {
        self.definition.element(kind)
    }

    pub(crate) fn format_property_contract(
        &self,
        kind: &QualifiedName,
    ) -> Option<&crate::extension::InlineFormatPropertyContractV1> {
        self.definition.inline_format(kind)?.property_contract()
    }

    pub(super) fn element_child_constraint(
        &self,
        kind: &QualifiedName,
    ) -> Option<&ChildConstraint> {
        self.definition.element(kind).map(super::compiler::ElementDefinition::children)
    }

    pub(super) fn global_constraints(&self) -> GlobalConstraints {
        self.definition.constraints()
    }

    /// Borrows the opaque process-local proof for storage on a proved value.
    pub(crate) const fn proof(&self) -> &CompiledSchemaProof {
        &self.proof
    }

    /// Returns whether `proof` belongs to this exact minted proof lineage.
    pub(crate) fn shares_proof(&self, proof: &CompiledSchemaProof) -> bool {
        Arc::ptr_eq(&self.proof.0, &proof.0)
    }

    pub(crate) fn is_exact_breditor_base(&self) -> bool {
        is_exact_breditor_base(&self.definition)
    }

    /// Returns whether the compiled schema preserves the sealed base text
    /// container shape required by paragraph-local guarded splices.
    ///
    /// Like the structural-operation capability, this permits typed inline
    /// formats because a `TextSplice` carries complete format instances in
    /// both its source guard and replacement.
    pub(crate) const fn supports_text_splice_operations(&self) -> bool {
        self.supports_text_splice_operations
    }

    /// Returns whether the compiled schema preserves the sealed root,
    /// paragraph, and text shape required by paragraph split, join, and
    /// root-text replacement operations.
    ///
    /// Complete typed inline-format instances are admitted because structural
    /// operations carry exact source guards and replacement fragments.
    pub(crate) const fn supports_paragraph_structure_operations(&self) -> bool {
        self.supports_paragraph_structure_operations
    }

    /// Returns whether the schema supports the frozen property-free operation
    /// generations. New typed structural code must use the more specific
    /// capability queries above.
    pub(crate) const fn supports_base_text_operations(&self) -> bool {
        self.supports_base_text_operations
    }

    #[cfg(feature = "experimental-structural-properties")]
    pub(crate) const fn supports_text_block_kind_operations(&self) -> bool {
        self.text_block_kind_capability.is_some()
    }

    #[cfg(feature = "experimental-structural-properties")]
    pub(crate) const fn supports_flat_list_operations(&self) -> bool {
        self.flat_list_capability.is_some()
    }
}

impl fmt::Debug for CompiledSchema {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("CompiledSchema")
            .field("id", self.id())
            .field("fingerprint", &self.fingerprint)
            .field("root_kind", self.root_kind())
            .field("proof", &"<process-local>")
            .finish_non_exhaustive()
    }
}

impl PartialEq for CompiledSchema {
    fn eq(&self, other: &Self) -> bool {
        self.definition == other.definition && self.fingerprint == other.fingerprint
    }
}

impl Eq for CompiledSchema {}

impl Default for CompiledSchema {
    fn default() -> Self {
        Self::breditor_base()
    }
}

#[cfg(test)]
mod tests {
    use super::CompiledSchema;

    #[test]
    fn clones_share_proof_and_independent_factories_do_not() {
        let first = CompiledSchema::breditor_base();
        let clone = first.clone();
        let independently_compiled = CompiledSchema::breditor_base();

        assert_eq!(first, clone);
        assert_eq!(first, independently_compiled);
        assert!(first.shares_proof(clone.proof()));
        assert!(!first.shares_proof(independently_compiled.proof()));
    }

    #[test]
    fn debug_does_not_expose_the_proof_allocation() {
        let schema = CompiledSchema::breditor_base();
        let debug = format!("{schema:?}");
        assert!(debug.contains("<process-local>"));
        assert!(!debug.contains("0x"));
    }
}
