//! Opt-in rich AST, local actions, table geometry and immutable image bindings.
//!
//! The separate sealed rich-content schema adds AST admission without widening
//! existing profiles, editing/history codecs or browser behavior. Values are
//! independent of any replication library. Their identities are durable content identities, not
//! semantic `EntityId`, snapshot-local paths, DOM keys or authentication claims.

pub mod actions;
mod asset_references;
pub(crate) mod ast_properties;
mod atom_edit;
pub(crate) mod block_layout;
mod block_layout_draft;
mod block_layout_patch;
mod block_layout_state;
pub(crate) mod bookmark;
mod case_change;
pub(crate) mod clipboard;
mod code_language;
mod collapse_document_selection;
pub(crate) mod cross_references;
pub(crate) mod custom_block;
mod custom_block_registry;
pub(crate) mod details;
pub(crate) mod document_title;
mod drafts;
pub(crate) mod editable_range;
pub(crate) mod embed;
mod export;
mod flow_position;
mod footnote_v1;
mod gap;
pub(crate) mod general_html;
mod general_range_ids;
mod grid_destination;
pub(crate) mod html_comment;
pub(crate) mod html_comment_anchor;
pub(crate) mod html_policy;
mod identity;
mod image_binding;
mod image_draft;
pub(crate) mod image_layout;
pub(crate) mod image_link;
pub(crate) mod image_reference;
mod inline_format_state;
pub(crate) mod inline_math;
mod input_rules;
pub(crate) mod layout_table;
mod limits;
mod list_draft;
pub(crate) mod list_numbering;
pub(crate) mod local_session;
pub(crate) mod mention;
mod native_history_usage;
mod navigate_flow;
mod navigate_grid;
pub(crate) mod notes;
pub(crate) mod page_break;
pub(crate) mod page_running;
mod restricted_editing;
pub mod review;
mod rich_document;
mod rich_grid_selection;
mod rich_range_mapping;
mod rich_selection;
mod rich_selection_mapping;
mod rich_text_mapping;
pub mod root_set;
mod ruby_v1;
pub(crate) mod safe_link_href;
pub(crate) mod safe_link_href_v2;
mod search;
mod selection_coverage;
mod selection_format_change;
mod selection_format_state;
pub(crate) mod skip_item;
mod standard_inline_v1;
mod standard_inline_value_policy_v1;
mod standard_script_state_v1;
mod structural_drafts;
pub(crate) mod table_caption;
mod table_draft;
mod table_geometry;
pub(crate) mod table_of_contents;
mod table_paste_draft;
pub(crate) mod table_presentation;
pub(crate) mod templates;
pub(crate) mod text_direction;
pub(crate) mod text_language;
pub(crate) mod whiteboard;
mod writing_tools;

pub use asset_references::{
    RICH_ASSET_REFERENCE_MAX_BINDINGS, RichAssetReference, RichAssetReferenceError,
    inspect_rich_asset_references,
};
pub use ast_properties::{RichColumn, RichTableView};
pub use atom_edit::{AtomDeletionPlan, plan_atom_deletion, selected_flow_atom};
pub use block_layout::{
    RichBlockAlignment, RichBlockDirection, RichBlockIndent, RichBlockLayout, RichBlockLayoutError,
    RichLineHeight,
};
pub use block_layout_patch::{RichBlockLayoutPatch, RichLayoutChange};
pub use block_layout_state::{RichBlockLayoutState, RichLayoutFieldState, inspect_block_layout};
pub use bookmark::{
    RICH_BOOKMARK_ANCHOR_FORMAT, RICH_BOOKMARK_ANCHOR_NAME_PROPERTY, RICH_BOOKMARK_NAME_MAX_BYTES,
    RICH_INTERNAL_LINK_PREFIX, RichBookmarkEntry, RichBookmarkError, RichBookmarkIndex,
    RichBookmarkName, RichInternalLink, internal_link_name,
    is_valid_name as is_valid_bookmark_name,
};
pub use case_change::{
    RICH_CASE_MAX_MINOR_WORD_BYTES, RICH_CASE_MAX_MINOR_WORDS, RichCaseChange, RichCaseChangeError,
    RichCaseChangePlan, RichCaseOptions, RichCaseRequest, default_title_minor_words,
    plan_rich_case_change,
};
pub use clipboard::{
    RichClipboardError, RichClipboardFragment, RichClipboardIdAllocator, RichClipboardIdentityKind,
    RichClipboardKind, RichClipboardNamespace, RichClipboardNotes, RichClipboardTextProjection,
    RichDocumentClipboardPlan,
};
pub use code_language::{CodeLanguage, CodeLanguageError};
pub use collapse_document_selection::collapse_document_selection;
pub use custom_block::{
    RICH_CUSTOM_ATTRIBUTES_BYTES, RICH_CUSTOM_BLOCK_KIND, RICH_CUSTOM_FALLBACK_BYTES,
    RICH_CUSTOM_MAX_REVISION, RichCustomBlockError, RichCustomBlockValue,
    attribute_key_admitted as rich_custom_attribute_key_admitted,
    attributes_admitted as rich_custom_attributes_admitted,
    canonical_attributes as rich_custom_canonical_attributes,
    fallback_admitted as rich_custom_fallback_admitted, kind_admitted as rich_custom_kind_admitted,
};
pub use custom_block_registry::{RICH_CUSTOM_REGISTRY_BYTES, RichCustomBlockRegistry};
pub use details::{
    RICH_DETAILS_KIND, RICH_DETAILS_MAX_DEPTH, RICH_DETAILS_SUMMARY_KIND, RichDetailsError,
};
pub use document_title::{
    RICH_DOCUMENT_TITLE_KIND, RICH_DOCUMENT_TITLE_MAX_BYTES, RichDocumentTitle,
    RichDocumentTitleError,
};
pub use drafts::{RichBlockDraft, RichDraftError, TableCellDraft, TableColumnDraft, TableRowDraft};
pub use editable_range::{
    RICH_EDITABLE_RANGE_FORMAT, RICH_EDITABLE_RANGE_ID_MAX_BYTES, RICH_EDITABLE_RANGE_ID_PROPERTY,
};
pub use embed::{
    RICH_EMBED_ALIGNMENTS, RICH_EMBED_KIND, RICH_EMBED_MATH_BYTES, RICH_EMBED_MAX_START,
    RICH_EMBED_SOURCE_BYTES, RICH_EMBED_STYLE_TOKEN_BYTES, RICH_EMBED_TITLE_BYTES,
    RICH_EMBED_URL_BYTES, RichEmbedError, RichEmbedFields, RichEmbedKind,
    html_snippet as rich_embed_html_snippet, iframe_url_admitted as rich_embed_iframe_url_admitted,
    provider_id_admitted as rich_embed_provider_id_admitted,
    provider_url as rich_embed_provider_url,
    style_token_admitted as rich_embed_style_token_admitted,
};
pub use export::{
    ImageUrls as RichExportImageUrls, RICH_EXPORT_HTML_CONTRACT, RICH_EXPORT_MARKDOWN_CONTRACT,
    RichExportErrorCode, RichExportFailure, RichExportLoss, RichExportLossEffect,
    RichExportOptions, RichExportOutput, export_rich_html, export_rich_html_with_images,
    export_rich_markdown, export_rich_markdown_with_images,
};
pub use flow_position::{RichFlowParent, RichFlowPosition};
pub use footnote_v1::{
    RICH_FOOTNOTE_EXTENSION_V1_NAME, RICH_FOOTNOTE_FORMAT_V1, RICH_FOOTNOTE_ID_MAX_BYTES,
    RICH_FOOTNOTE_ID_V1, RICH_FOOTNOTE_TEXT_MAX_BYTES, RICH_FOOTNOTE_TEXT_V1, RichFootnote,
    RichFootnoteError, footnote_extension_v1,
};
pub use gap::{RichGap, gap_neighbour_atom, navigate_flow_with_gaps};
pub use general_html::{
    RICH_GENERAL_HTML_ATTRIBUTES, RICH_GENERAL_HTML_BLOCK_ELEMENTS,
    RICH_GENERAL_HTML_INLINE_ELEMENTS, RICH_GENERAL_HTML_POLICY, RICH_HTML_ATTRIBUTES_MAX_BYTES,
    RICH_HTML_ATTRIBUTES_MAX_COUNT, RICH_HTML_BLOCK_KIND, RICH_HTML_INLINE_FORMAT,
    RICH_HTML_STACK_MAX_BYTES, RICH_HTML_STACK_MAX_DEPTH, RICH_HTML_STACK_PROPERTY,
    RichGeneralHtmlError, RichGeneralHtmlPolicy, general_attribute_admitted, html_inline_format,
    html_stack_close, html_stack_entries, is_canonical_style, is_html_block_name,
    is_html_inline_name, is_valid_html_attributes, is_valid_html_stack, stack_of as html_stack_of,
};
pub use general_range_ids::allocate_general_range_paragraphs;
pub use html_comment::{
    RICH_HTML_COMMENT_JOIN, RICH_HTML_COMMENT_KIND, RICH_HTML_COMMENT_MAX_BYTES,
    RichHtmlCommentError, is_valid_html_comment_text,
};
pub use html_comment_anchor::{
    RICH_HTML_COMMENT_ANCHOR_FORMAT, RICH_HTML_COMMENT_ID_MAX_BYTES, RICH_HTML_COMMENT_ID_PROPERTY,
    RICH_HTML_COMMENT_PLACEMENT_PROPERTY, RICH_HTML_COMMENT_TEXT_PROPERTY, RichHtmlCommentAnchor,
    RichHtmlCommentPlacement,
};
pub use html_policy::{
    EMBED_STYLE_MAX_BYTES as RICH_EMBED_STYLE_MAX_BYTES,
    EMBED_STYLE_MAX_DECLARATIONS as RICH_EMBED_STYLE_MAX_DECLARATIONS,
    EMBED_STYLE_PROPERTIES as RICH_EMBED_STYLE_PROPERTIES, RICH_EMBED_HTML_POLICY, RichHtmlPolicy,
    admitted as rich_html_admitted, embed_attribute_admitted as rich_embed_html_attribute_admitted,
    embed_style_admitted as rich_embed_style_admitted,
};
pub use image_draft::ImageDraft;
pub use image_layout::{RICH_IMAGE_LAYOUT_PROPERTY, RichImageLayout, RichImageLayoutError};
pub use image_link::{
    RICH_IMAGE_LINK_HREF_MAX_BYTES, RichImageHref, RichImageLink, RichImageLinkError,
};
pub use image_reference::{RICH_IMAGE_SRC_PROPERTY, RichImageReference, RichImageReferenceError};
pub use inline_format_state::{
    RichInlineFormatState, RichInlineFormatStateError, inspect_inline_format,
};
pub use inline_math::{
    RICH_INLINE_MATH_FORMAT, RICH_INLINE_MATH_SOURCE_BYTES, RICH_INLINE_MATH_SOURCE_PROPERTY,
    RichInlineMathError, inline_math_format as rich_inline_math_format,
    inline_math_source_admitted as rich_inline_math_source_admitted,
};
pub use input_rules::{
    RICH_INPUT_RULE_MAX_RUNS, RICH_INPUT_RULE_WINDOW_UTF16, RICH_MARKDOWN_INLINE_DELIMITERS,
    RichAutolinkCandidate, RichInputRuleError, RichInputRuleKind, RichInputRuleOutcome,
    RichInputRulePlan, RichInputRuleSet, RichInputRuleStep, is_rich_markdown_input_rule_trigger,
    plan_rich_input_rule, plan_rich_markdown_input_rule, plan_rich_paragraph_autolink_input_rule,
    rich_autolink_candidate,
};
pub use input_rules::{
    RICH_TYPOGRAPHY_DEFAULT_GROUPS, RICH_TYPOGRAPHY_GROUPS, RichQuoteStyle, RichTypographyConfig,
    RichTypographyConfigError, RichTypographyMatch, RichTypographyRequest, RichTypographyRule,
    rich_typography_replacement,
};
pub use layout_table::{
    RICH_TABLE_NESTING_LIMIT, RICH_TABLE_ROLE_PROPERTY, RichTableRole, RichTableRoleError,
    table_role_state,
};
pub use limits::{RICH_MAX_DOCUMENT_IMAGES, RichLimit, RichLimitCause};
pub use list_draft::{RichListDraft, RichListItemDraft, RichListKind};
pub use list_numbering::{
    RichBulletStyle, RichListNumberStyle, RichListNumbering, RichListNumberingError,
    RichListNumberingPatch, displayed_ordinals, read_bullet_style, read_item_value,
};
pub use local_session::{
    RICH_COMMAND_GROUP_MAX_STEPS, RICH_TYPING_GROUP_MAX_STEPS, RICH_TYPING_GROUP_WINDOW_MS,
    RichCommandGroupError, RichGapTextDropPlan, RichGeneralPlainRangePlan, RichGeneralTextDropPlan,
    RichHistoryProbe, RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichLocalSnapshot,
    RichLocalState, RichPendingFormatsUpdate, RichSelectionUpdate, RichTextDropEffect,
    RichTextDropError, RichTriggerStepError, RichTypingDeleteDirection,
};
pub use mention::{
    RICH_MENTION_FORMAT, RICH_MENTION_ID_MAX_BYTES, RICH_MENTION_ID_PROPERTY,
    RICH_MENTION_KIND_MAX_BYTES_V6, RICH_MENTION_KIND_PROPERTY, RICH_MENTION_LABEL_MAX_BYTES,
    RICH_MENTION_LABEL_PROPERTY, RICH_MENTION_PREFIX, RICH_MENTION_PREFIX_MAX_BYTES,
    RICH_MENTION_PREFIX_PROPERTY, RichMention, RichMentionError, RichMentionId, RichMentionKind,
    RichMentionLabel, RichMentionPrefix,
};
pub use native_history_usage::NativeHistoryUsage;
pub use navigate_flow::{FlowMove, FlowNavigationOutcome, navigate_flow};
pub use navigate_grid::{
    GridBoundary, GridMove, GridNavigationMode, GridNavigationOutcome, navigate_grid,
};
pub use notes::{
    RICH_NOTE_ID_MAX_BYTES, RICH_NOTE_ID_PROPERTY, RICH_NOTE_KIND, RICH_NOTE_KIND_PROPERTY,
    RICH_NOTE_REFERENCE_FORMAT, RICH_NOTES_BLOCK_ID, RICH_NOTES_KIND, RichNoteError, RichNoteKind,
    RichNoteNumbering, RichNoteReference, is_valid_note_id, note_of, notes as stored_notes,
    notes_container, references as note_references,
};
pub use page_break::{RICH_PAGE_BREAK_KIND, RichPageBreakError};
pub use page_running::{
    RICH_PAGE_FIRST_DIFFERENT_PROPERTY, RICH_PAGE_FIRST_FOOTER_PROPERTY,
    RICH_PAGE_FIRST_HEADER_PROPERTY, RICH_PAGE_FOOTER_PROPERTY, RICH_PAGE_HEADER_PROPERTY,
    RICH_PAGE_RUNNING_PROPERTIES, RICH_RUNNING_TEXT_MAX_CHARS, RichPageRunningContent,
    RichPageRunningError, RichRunningSegment, RichRunningText,
};
pub use restricted_editing::{
    RICH_RESTRICTED_MAX_REGIONS, RichRestrictedPolicy, RichRestrictedPolicyError,
    RichRestrictedRegion,
};
pub use rich_document::{RichDocument, RichDocumentError};
pub use rich_grid_selection::ResolvedRichGrid;
pub use rich_selection::{
    ResolvedRichSelection, RichSelection, RichSelectionError, RichSelectionKind, RichTextPoint,
};
pub use rich_selection_mapping::{
    RichSelectionLoss, RichSelectionMapping, RichSelectionMappingOutcome, rebase_rich_selection,
};
pub use ruby_v1::{
    RICH_RUBY_ANNOTATION_MAX_BYTES, RICH_RUBY_ANNOTATION_V1, RICH_RUBY_EXTENSION_V1_NAME,
    RICH_RUBY_FORMAT_V1, RichRubyAnnotation, RichRubyError, ruby_extension_v1,
};
pub use safe_link_href_v2::{RichLinkPolicy, is_canonical_contact_href};
pub use search::{
    RICH_SEARCH_MAX_ENGINE_BYTES, RICH_SEARCH_MAX_INSERTED_BYTES, RICH_SEARCH_MAX_MATCHES,
    RICH_SEARCH_MAX_PATTERN_BYTES, RICH_SEARCH_MAX_REPLACEMENT_BYTES, RICH_SEARCH_MAX_TEXT_BYTES,
    RICH_SEARCH_MAX_VISITED_NODES, RichSearchDirection, RichSearchEquivalence, RichSearchError,
    RichSearchMatch, RichSearchMode, RichSearchPreview, RichSearchQuery, RichSearchReplacePlan,
    RichSearchReplacement, RichSearchReplacementMode, RichSearchResults, RichSearchTextEdit,
    RichSearchTextReplacement, find_rich_text, plan_rich_search_replace_all,
    plan_rich_search_replace_one,
};
pub use selection_coverage::{
    RichCoverageDomain, RichCoverageExtent, RichCoveredNode, RichCoveredText, RichSelectionCoverage,
};
pub use selection_format_change::RichSelectionFormatChange;
pub use selection_format_state::inspect_selection_format;
pub use standard_inline_v1::{
    STANDARD_INLINE_EXTENSION_V1_NAME, STANDARD_INLINE_FAMILY_V1, STANDARD_INLINE_HREF_V1,
    STANDARD_INLINE_NEW_WINDOW_V1, STANDARD_INLINE_PIXELS_V1, STANDARD_INLINE_RGB24_V1,
    StandardInlineFormatV1, standard_inline_extension_v1,
};
pub use standard_inline_value_policy_v1::{
    STANDARD_COLOR_PALETTE_V1_MAX_ENTRIES, STANDARD_FONT_MATCH_V1_MAX_NAMES,
    STANDARD_FONT_STACK_V1_MAX_NAMES, STANDARD_INLINE_VALUE_POLICY_V1_FORMAT,
    STANDARD_INLINE_VALUE_POLICY_V1_MAX_BYTES, STANDARD_INLINE_VALUE_POLICY_V1_MAX_LABEL,
    StandardColorPolicyV1, StandardColorSyntaxV1, StandardColorValuesV1, StandardFontFamilyV1,
    StandardFontMatchV1, StandardFontPresetV1, StandardInlineValueAdmissionV1,
    StandardInlineValueKindV1, StandardInlineValuePolicyErrorV1, StandardInlineValuePolicyV1,
    StandardOutsidePolicyV1, StandardPaletteEntryV1, StandardTextSizePolicyV1,
};
pub use standard_script_state_v1::{StandardScriptStateV1, inspect_standard_script_v1};
pub use structural_drafts::{RichTaskItemDraft, RichTaskListDraft};
pub use table_caption::RichTableCaptionError;
pub use table_draft::TableDraft;
pub use table_of_contents::{
    RICH_TABLE_OF_CONTENTS_KIND, RICH_TABLE_OF_CONTENTS_LABEL_BYTES,
    RICH_TABLE_OF_CONTENTS_MAX_ENTRIES, RichTableOfContentsEntry, RichTableOfContentsError,
    table_of_contents_entries,
};
pub use table_paste_draft::{TableCellPasteDraft, TablePasteDraft, TablePasteMerge};
pub use table_presentation::{
    RICH_PRESENTATION_PALETTE, RICH_PRESENTATION_PALETTE_LIGHT, RichPresentationField,
    RichPresentationPatch, RichPresentationValue, RichTablePresentationError,
    RichTablePresentationState, presentation_css, table_presentation_state,
};
pub use templates::{
    RICH_FIELD_DEFAULT_MAX_BYTES, RICH_FIELD_DEFAULT_PROPERTY, RICH_FIELD_LABEL_MAX_BYTES,
    RICH_FIELD_LABEL_PROPERTY, RICH_FIELD_NAME_MAX_BYTES, RICH_FIELD_NAME_PROPERTY,
    RICH_MERGE_FIELD_FORMAT, RICH_TEMPLATE_SLOT_KIND, RichMergeField, RichTemplateError,
    RichTemplateSlot, is_valid_field_label as rich_field_label_admitted,
    is_valid_field_name as rich_field_name_admitted,
    is_valid_field_value as rich_field_value_admitted,
};
pub use text_direction::{
    RICH_TEXT_DIRECTION_FORMAT, RICH_TEXT_DIRECTION_PROPERTY, RichTextDirection,
    RichTextDirectionError,
};
pub use text_language::{
    RICH_LANGUAGE_TAG_MAX_BYTES, RICH_LANGUAGE_TAG_MIN_BYTES, RICH_TEXT_LANGUAGE_FORMAT,
    RICH_TEXT_LANGUAGE_TAG_PROPERTY, RichLanguageTag, RichTextLanguageError,
};
pub use whiteboard::{
    RICH_WHITEBOARD_ARROW_TEXT_BYTES, RICH_WHITEBOARD_COORDINATE, RICH_WHITEBOARD_KIND,
    RICH_WHITEBOARD_LABEL_BYTES, RICH_WHITEBOARD_MAX_HEIGHT, RICH_WHITEBOARD_MAX_SIZE,
    RICH_WHITEBOARD_MIN_HEIGHT, RICH_WHITEBOARD_MIN_SIZE, RICH_WHITEBOARD_OBJECT_KIND,
    RICH_WHITEBOARD_OBJECTS, RICH_WHITEBOARD_PATH_COORDINATE, RICH_WHITEBOARD_PATH_POINTS,
    RICH_WHITEBOARD_STROKE_POINTS, RICH_WHITEBOARD_STROKE_WIDTH, RICH_WHITEBOARD_TEXT_BYTES,
    RICH_WHITEBOARD_TITLE_BYTES, RICH_WHITEBOARD_Z_BYTES, RICH_WHITEBOARDS_PER_DOCUMENT,
    RichWhiteboard, RichWhiteboardEndpoint, RichWhiteboardError, RichWhiteboardObject,
    RichWhiteboardObjectKind, RichWhiteboardShape,
};
pub use writing_tools::{
    RICH_WRITING_MAX_TEXT_BLOCKS, RICH_WRITING_MAX_TEXT_BYTES, RICH_WRITING_MAX_VISITED_NODES,
    RICH_WRITING_OUTLINE_LABEL_BYTES, RichHeadingOutlineEntry, RichWritingCounts, RichWritingError,
    RichWritingIndex, RichWritingTools, inspect_rich_writing_selection, inspect_rich_writing_tools,
    is_rich_placeholder_empty,
};

pub use identity::{
    AssetGeneration, AssetId, BlockId, CellId, ChangeId, ColumnId, DocumentId, ImageId, MergeId,
    RangeId, ReplicaId, RichIdentityError, RowId, TableId,
};
pub use image_binding::{
    ImageAlt, ImageBinding, ImageBindingError, ImageSize, ImageSource, UploadCompletionMatch,
    UploadToken,
};
pub use table_geometry::{
    CausalStamp, CellBounds, MergeConflict, MergeConflictReason, MergeRegion, ResolvedCell,
    ResolvedTable, RichTableLimits, TableGeometryError, TableShape,
};

pub use cross_references::{
    RichCrossReferenceDisplay, RichCrossReferenceError, RichCrossReferenceGrammar,
    RichCrossReferenceTarget,
};
pub use local_session::{RichCrossReferenceRefresh, stale_cross_references};
