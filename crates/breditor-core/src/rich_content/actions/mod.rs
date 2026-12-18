//! Guarded local rich-AST actions, separate from replication-owned undo.
//!
//! Each action has one named file. Applying it produces a completely admitted
//! immutable document and an exact inverse, or publishes nothing. These are
//! research primitives: legacy `Operation`/session codecs cannot encode them,
//! and sending a root AST replacement to collaborators is never permitted.

mod apply_batch;
mod boundary_patch;
mod branch_patch;
mod change_inline_formats;
mod clear_table_cells;
mod covered_range_plan;
mod delete_horizontal_rule;
mod delete_image;
mod delete_table;
mod delete_table_column;
mod delete_table_row;
mod delete_text;
mod exit_task_item;
mod flow_patch;
pub(crate) mod flow_siblings;
mod general_flow_paste_plan;
mod general_paragraph_plan;
mod general_range_plan;
mod guard;
mod indent_list_items;
mod indent_task_items;
mod insert_blocks;
mod insert_horizontal_rule;
mod insert_image;
mod insert_table;
mod insert_table_column;
mod insert_table_row;
mod insert_text;
mod join_list_items;
mod join_task_items;
mod join_text_blocks;
mod list_boundary_patch;
mod list_helpers;
mod list_parts;
pub(crate) mod local_replay;
mod masked_general_range_plan;
mod masked_text;
mod merge_table_cells;
mod move_axis;
mod move_block;
mod move_table_column;
mod move_table_row;
mod node_patch;
mod notes;
mod outdent_list_items;
mod outdent_task_items;
mod paste_table_cells;
mod patch_inline_format_properties;
mod replace_blocks;
mod replace_covered_range;
mod replace_document;
mod replace_image;
mod replace_text;
pub(crate) mod replace_text_range;
mod resize_image;
mod resize_table_column;
pub(crate) mod rewrite_properties;
mod set_block_layout;
mod set_bookmark;
mod set_code_block;
mod set_code_language;
mod set_custom_block;
mod set_details_open;
mod set_document_title;
mod set_embed;
mod set_heading;
mod set_html_attributes;
mod set_html_comment_text;
mod set_image_alt;
mod set_image_caption;
mod set_image_layout;
mod set_image_link;
mod set_inline_format;
mod set_list_kind;
mod set_list_markers;
mod set_list_numbering;
mod set_page_running;
mod set_table_caption;
mod set_table_header;
mod set_table_presentation;
mod set_table_role;
mod set_task_checked;
mod split_list_item;
mod split_table_cell;
mod split_task_item;
mod split_text_block;
mod table_body_rewrite;
mod table_merges;
mod table_patch;
mod task_list_helpers;
mod task_parts;
mod templates;
pub(crate) mod text_patch;
mod text_range_list;
mod unwrap_blockquote;
mod unwrap_details;
mod unwrap_html_block;
mod unwrap_list;
mod unwrap_task_list;
mod whiteboard;
mod wrap_blockquote;
mod wrap_details;
mod wrap_html_block;
mod wrap_list;
mod wrap_task_list;

pub use apply_batch::{RichBatchEdit, apply_batch};
pub use clear_table_cells::ClearTableCells;
pub use covered_range_plan::{RichRangeFloor, RichRangeReplacementPlan};
pub use delete_horizontal_rule::DeleteHorizontalRule;
pub use delete_image::DeleteImage;
pub use delete_table::DeleteTable;
pub use delete_table_column::DeleteTableColumn;
pub use delete_table_row::DeleteTableRow;
pub use delete_text::DeleteText;
pub use exit_task_item::ExitTaskItem;
pub use general_flow_paste_plan::RichGeneralFlowPastePlan;
pub use general_paragraph_plan::{RichGeneralParagraphKind, RichGeneralParagraphPlan};
pub use general_range_plan::{RichGeneralRangeKind, RichGeneralRangePlan};
pub use indent_list_items::IndentListItems;
pub use indent_task_items::IndentTaskItems;
pub use insert_blocks::InsertBlocks;
pub use insert_horizontal_rule::InsertHorizontalRule;
pub use insert_image::InsertImage;
pub use insert_table::InsertTable;
pub use insert_table_column::InsertTableColumn;
pub use insert_table_row::InsertTableRow;
pub use insert_text::InsertText;
pub use join_list_items::JoinListItems;
pub use join_task_items::JoinTaskItems;
pub use join_text_blocks::JoinTextBlocks;
pub use masked_general_range_plan::RichMaskedGeneralRangePlan;
pub use masked_text::RichMaskedTextSpan;
pub use merge_table_cells::MergeTableCells;
pub use move_block::MoveBlock;
pub use move_table_column::MoveTableColumn;
pub use move_table_row::MoveTableRow;
pub use notes::{ConvertNote, InsertNote, RemoveNote};
pub use outdent_list_items::OutdentListItems;
pub use outdent_task_items::OutdentTaskItems;
pub use paste_table_cells::PasteTableCells;
pub use patch_inline_format_properties::{RichFormatPropertyPatch, RichPatchedFormatRun};
pub use replace_blocks::ReplaceBlocks;
pub use replace_covered_range::ReplaceCoveredRange;
pub use replace_document::ReplaceDocument;
pub use replace_image::ReplaceImage;
pub use replace_text::ReplaceText;
pub use replace_text_range::ReplaceTextRange;
pub use resize_image::ResizeImage;
pub use resize_table_column::ResizeColumn;
pub use set_block_layout::SetBlockLayout;
pub use set_bookmark::SetBookmark;
pub use set_code_block::{CodeFormatPolicy, SetCodeBlock};
pub use set_code_language::SetCodeLanguage;
pub use set_custom_block::SetCustomBlock;
pub use set_details_open::SetDetailsOpen;
pub use set_document_title::SetDocumentTitle;
pub use set_embed::SetEmbed;
pub use set_heading::SetHeading;
pub use set_html_attributes::SetHtmlAttributes;
pub use set_html_comment_text::SetHtmlCommentText;
pub use set_image_alt::SetImageAlt;
pub use set_image_caption::SetImageCaption;
pub use set_image_layout::SetImageLayout;
pub use set_image_link::SetImageLink;
pub use set_inline_format::{RichFormatChange, SetInlineFormat};
pub use set_list_kind::SetListKind;
pub use set_list_markers::{SetBulletStyle, SetListItemValue};
pub use set_list_numbering::SetListNumbering;
pub use set_page_running::SetPageRunningContent;
pub use set_table_caption::SetTableCaption;
pub use set_table_header::SetTableHeader;
pub use set_table_presentation::SetTablePresentation;
pub use set_table_role::SetTableRole;
pub use set_task_checked::SetTaskChecked;
pub use split_list_item::SplitListItem;
pub use split_table_cell::SplitTableCell;
pub use split_task_item::SplitTaskItem;
pub use split_text_block::SplitTextBlock;
pub use templates::{SetTemplateSlot, UnwrapTemplateSlot, WrapTemplateSlot};
pub use unwrap_blockquote::UnwrapBlockquote;
pub use unwrap_details::UnwrapDetails;
pub use unwrap_html_block::UnwrapHtmlBlock;
pub use unwrap_list::UnwrapList;
pub use unwrap_task_list::UnwrapTaskList;
pub(crate) use whiteboard::empty_whiteboard;
pub use whiteboard::{
    EditWhiteboard, RichWhiteboardChange, RichWhiteboardNewObject, RichWhiteboardObjectPatch,
};
pub use wrap_blockquote::WrapBlockquote;
pub use wrap_details::WrapDetails;
pub use wrap_html_block::WrapHtmlBlock;
pub use wrap_list::WrapList;
pub use wrap_task_list::WrapTaskList;

use super::{RichDocument, RichDocumentError};
use crate::{schema::ValidationReport, state::EditorContext};

/// Closed local action set; not a replicated operation or public wire record.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum RichAction {
    /// Explicit complete root flow replacement with exact local inverse.
    ReplaceDocument(ReplaceDocument),
    /// General native text coverage replacement, retaining partial structural owners.
    ReplaceCoveredRange(ReplaceCoveredRange),
    /// Patch bounded independent V3 text-block layout fields without replacing content.
    SetBlockLayout(SetBlockLayout),
    /// Nest tasks with retained completion values and complete rich bodies.
    IndentTaskItems(IndentTaskItems),
    /// Promote/unlist tasks without losing ordered tails or exact inverse metadata.
    OutdentTaskItems(OutdentTaskItems),
    /// Exit one truly empty task, never silently dropping a trailing rich body.
    ExitTaskItem(ExitTaskItem),
    /// Split a task head, retaining left completion and creating an unchecked right task.
    SplitTaskItem(SplitTaskItem),
    /// Join adjacent tasks with explicit left-completion precedence and exact inverse.
    JoinTaskItems(JoinTaskItems),
    /// Convert one prose/code block with an explicit formatting-loss policy.
    SetCodeBlock(SetCodeBlock),
    /// Change an existing code block's inert optional language token.
    SetCodeLanguage(SetCodeLanguage),
    /// Rich V6 slice 16: replace one block HTML comment's comment data.
    SetHtmlCommentText(SetHtmlCommentText),
    /// Rich V6 slice 17: replace or remove one carrier's General HTML attribute list.
    SetHtmlAttributes(SetHtmlAttributes),
    /// Rich V6 slice 17: wrap a sibling range in one General HTML block.
    WrapHtmlBlock(WrapHtmlBlock),
    /// Rich V6 slice 17: remove one General HTML block, keeping its flow.
    UnwrapHtmlBlock(UnwrapHtmlBlock),
    /// Rich V6 slice 18: create one note reference and its note.
    InsertNote(InsertNote),
    /// Rich V6 slice 18: remove one note and all its references.
    RemoveNote(RemoveNote),
    /// Rich V6 slice 18: switch one note between footnote and endnote.
    ConvertNote(ConvertNote),
    /// Rich V6 slice 19: wrap a sibling range in one template slot.
    WrapTemplateSlot(WrapTemplateSlot),
    /// Rich V6 slice 19: remove one template slot, keeping its flow.
    UnwrapTemplateSlot(UnwrapTemplateSlot),
    /// Rich V6 slice 19: change one template slot's name, label and required flag.
    SetTemplateSlot(SetTemplateSlot),
    /// Replace an existing V6 embed's stored fields.
    SetEmbed(SetEmbed),
    /// Edit one whiteboard without changing the board or existing objects' identities.
    EditWhiteboard(EditWhiteboard),
    /// Replace one custom block's value (V6 slice 15).
    SetCustomBlock(SetCustomBlock),
    /// Set explicit task completion without changing its retained rich body.
    SetTaskChecked(SetTaskChecked),
    /// Wrap a rich sibling range in one explicitly identified blockquote.
    WrapBlockquote(WrapBlockquote),
    /// Remove one blockquote layer, preserving every ordered child subtree.
    UnwrapBlockquote(UnwrapBlockquote),
    /// Wrap prose-led groups in an explicitly identified checked task list.
    WrapTaskList(WrapTaskList),
    /// Remove one task-list layer with exact metadata retained for Undo.
    UnwrapTaskList(UnwrapTaskList),
    /// Insert one explicitly identified atomic rule in stable flow space.
    InsertHorizontalRule(InsertHorizontalRule),
    /// Delete one rule with an explicit replacement when its flow would be empty.
    DeleteHorizontalRule(DeleteHorizontalRule),
    /// Atomically replace an admitted same-block or sibling-flow text range.
    ReplaceTextRange(ReplaceTextRange),
    /// Replace a matching rich cell rectangle and translated non-destructive merge intent.
    PasteTableCells(PasteTableCells),
    /// Clear selected base bodies with explicit empty-block IDs, retaining geometry and headers.
    ClearTableCells(ClearTableCells),
    /// Insert an explicitly identified rich flow fragment in stable sibling space.
    InsertBlocks(InsertBlocks),
    /// Replace/remove an ordered rich flow range without flattening media or structure.
    ReplaceBlocks(ReplaceBlocks),
    /// Indent a contiguous range of rich list items without changing their bodies.
    IndentListItems(IndentListItems),
    /// Promote nested items or unlist a top-level item range, preserving order and ordinals.
    OutdentListItems(OutdentListItems),
    /// Split an item's leading text, moving its tail into one explicitly identified new item.
    SplitListItem(SplitListItem),
    /// Join adjacent items without placing later text before earlier rich content.
    JoinListItems(JoinListItems),
    /// Wrap a rich flow range without flattening media or nested bodies.
    WrapList(WrapList),
    /// Remove one list layer, retaining every item's full rich body.
    UnwrapList(UnwrapList),
    /// Change one stable list's bullet/numbered style or start.
    SetListKind(SetListKind),
    /// Patch one ordered list's bounded V4 marker style, reversal or start.
    SetListNumbering(SetListNumbering),
    /// Set or clear one bullet list's stored rich V6 marker.
    SetBulletStyle(SetBulletStyle),
    /// Set or clear one list item's explicit rich V6 ordinal.
    SetListItemValue(SetListItemValue),
    /// Set, replace or clear one image's bounded V4 link.
    SetImageLink(SetImageLink),
    /// Set, clear or rename (retargeting internal links) V4 bookmarks.
    SetBookmark(SetBookmark),
    /// Wrap a rich sibling range as the body of one V4 collapsible section.
    WrapDetails(WrapDetails),
    /// Remove one section, keeping its summary as a paragraph and its whole body.
    UnwrapDetails(UnwrapDetails),
    /// Expand or collapse one section (persisted document state).
    SetDetailsOpen(SetDetailsOpen),
    /// Insert, replace or remove the V6 document title.
    SetDocumentTitle(SetDocumentTitle),
    /// Split one rich text block with an explicit fresh right-block identity.
    SplitTextBlock(SplitTextBlock),
    /// Join two adjacent rich text blocks, retaining the left identity.
    JoinTextBlocks(JoinTextBlocks),
    /// Convert a text block to a paragraph or ranked heading, preserving its identity.
    SetHeading(SetHeading),
    /// Insert canonical text at a stable rich text position.
    InsertText(InsertText),
    /// Delete a checked same-block text range without removing its block.
    DeleteText(DeleteText),
    /// Replace one rich text range as an atomic undo unit.
    ReplaceText(ReplaceText),
    /// Change one semantic format across a rich text range.
    SetInlineFormat(SetInlineFormat),
    /// Replace an image's immutable asset and guard generation as one paired value.
    ReplaceImage(ReplaceImage),
    /// Add, remove or replace the whole optional paragraph caption.
    SetImageCaption(SetImageCaption),
    /// V4: add or remove a table's trailing paragraph caption.
    SetTableCaption(SetTableCaption),
    /// Insert a whole explicitly drafted table in stable flow space.
    InsertTable(InsertTable),
    /// Remove a whole table with exact retained restoration data.
    DeleteTable(DeleteTable),
    /// Insert an asset-bound image and optional caption atomically.
    InsertImage(InsertImage),
    /// Remove an image flow node, without deleting shared asset bytes.
    DeleteImage(DeleteImage),
    /// Move one retained block subtree to a stable parent/before-anchor position.
    MoveBlock(MoveBlock),
    /// Move one stable row and every owned body together.
    MoveTableRow(MoveTableRow),
    /// Move one stable column, its width and its per-row bodies together.
    MoveTableColumn(MoveTableColumn),
    /// Merge a complete grid without flattening base bodies.
    MergeTableCells(MergeTableCells),
    /// Retract observed merges covering one presentation cell.
    SplitTableCell(SplitTableCell),
    /// Set explicit header intent for selected base cells.
    SetTableHeader(SetTableHeader),
    /// Set or clear rich V6 table or cell presentation tokens (slice 4).
    SetTablePresentation(SetTablePresentation),
    /// Set or clear a rich V6 image layout (slice 6).
    SetImageLayout(SetImageLayout),
    /// Replace the rich V6 running page content on the root (slice 10).
    SetPageRunningContent(SetPageRunningContent),
    /// Mark a table as a rich V6 data or layout table (slice 5).
    SetTableRole(SetTableRole),
    /// Insert one drafted stable row with its explicit cell bodies.
    InsertTableRow(InsertTableRow),
    /// Delete one row while retaining its exact subtree in the local inverse.
    DeleteTableRow(DeleteTableRow),
    /// Insert one stable column and its explicit per-row bodies.
    InsertTableColumn(InsertTableColumn),
    /// Delete one column while retaining exact local restoration data.
    DeleteTableColumn(DeleteTableColumn),
    /// Atomically change or clear both image display dimensions.
    ResizeImage(ResizeImage),
    /// Atomically change the image description and explicit decorative intent.
    SetImageAlt(SetImageAlt),
    /// Change one stable table-column display width.
    ResizeColumn(ResizeColumn),
}

impl RichAction {
    fn inverse_position_maps(
        &self,
    ) -> Result<Vec<super::rich_text_mapping::RichPositionMap>, super::RichSelectionError> {
        if let Self::ReplaceCoveredRange(action) = self {
            return action
                .maps
                .iter()
                .rev()
                .map(|map| Ok(super::rich_text_mapping::RichPositionMap::Text(map.inverse()?)))
                .collect();
        }
        Ok(self.inverse_position_map()?.into_iter().collect())
    }
    fn inverse_position_map(
        &self,
    ) -> Result<Option<super::rich_text_mapping::RichPositionMap>, super::RichSelectionError> {
        use super::rich_text_mapping::RichPositionMap;
        let map = match self {
            Self::ReplaceTextRange(action) => Some(action.map.clone()),
            Self::InsertText(action) => Some(RichPositionMap::Text(action.patch.map.clone())),
            Self::DeleteText(action) => Some(RichPositionMap::Text(action.patch.map.clone())),
            Self::ReplaceText(action) => Some(RichPositionMap::Text(action.patch.map.clone())),
            Self::SplitTextBlock(action) => {
                Some(RichPositionMap::Boundary(action.patch.map.clone()))
            }
            Self::JoinTextBlocks(action) => {
                Some(RichPositionMap::Boundary(action.patch.map.clone()))
            }
            Self::SplitListItem(action) => action.patch.map.clone().map(RichPositionMap::Boundary),
            Self::SplitTaskItem(action) => action.patch.map.clone().map(RichPositionMap::Boundary),
            Self::JoinTaskItems(action) => action.patch.map.clone().map(RichPositionMap::Boundary),
            Self::JoinListItems(action) => action.patch.map.clone().map(RichPositionMap::Boundary),
            _ => None,
        };
        map.map(|map| map.inverse()).transpose()
    }
    /// Apply a captured guarded action to an immutable rich snapshot.
    ///
    /// # Errors
    /// Rejects a different document/schema, a missing or stale target, or active
    /// host limits. A true no-op returns `None` only after guard/policy admission.
    pub fn apply(
        &self,
        context: &EditorContext,
        document: &RichDocument,
    ) -> Result<Option<RichEdit>, RichActionError> {
        match self {
            Self::ReplaceCoveredRange(action) => action.apply(context, document),
            Self::IndentTaskItems(action) => action.apply(context, document),
            Self::OutdentTaskItems(action) => action.apply(context, document),
            Self::ExitTaskItem(action) => action.apply(context, document),
            Self::SetCodeBlock(action) => action.apply(context, document),
            Self::SetBlockLayout(action) => action.apply(context, document),
            Self::SetCodeLanguage(action) => action.apply(context, document),
            Self::SetHtmlCommentText(action) => action.apply(context, document),
            Self::SetHtmlAttributes(action) => action.apply(context, document),
            Self::WrapHtmlBlock(action) => action.apply(context, document),
            Self::UnwrapHtmlBlock(action) => action.apply(context, document),
            Self::InsertNote(action) => action.apply(context, document),
            Self::RemoveNote(action) => action.apply(context, document),
            Self::ConvertNote(action) => action.apply(context, document),
            Self::WrapTemplateSlot(action) => action.apply(context, document),
            Self::UnwrapTemplateSlot(action) => action.apply(context, document),
            Self::SetTemplateSlot(action) => action.apply(context, document),
            Self::SetEmbed(action) => action.apply(context, document),
            Self::EditWhiteboard(action) => action.apply(context, document),
            Self::SetCustomBlock(action) => action.apply(context, document),
            Self::SetTaskChecked(action) => action.apply(context, document),
            Self::WrapBlockquote(action) => action.apply(context, document),
            Self::UnwrapBlockquote(action) => action.apply(context, document),
            Self::WrapTaskList(action) => action.apply(context, document),
            Self::UnwrapTaskList(action) => action.apply(context, document),
            Self::InsertHorizontalRule(action) => action.apply(context, document),
            Self::DeleteHorizontalRule(action) => action.apply(context, document),
            Self::ReplaceTextRange(action) => action.apply(context, document),
            Self::PasteTableCells(action) => action.apply(context, document),
            Self::ClearTableCells(action) => action.apply(context, document),
            Self::InsertBlocks(action) => action.apply(context, document),
            Self::ReplaceBlocks(action) => action.apply(context, document),
            Self::ReplaceDocument(action) => action.apply(context, document),
            Self::IndentListItems(action) => action.apply(context, document),
            Self::OutdentListItems(action) => action.apply(context, document),
            Self::SplitListItem(action) => action.apply(context, document),
            Self::SplitTaskItem(action) => action.apply(context, document),
            Self::JoinTaskItems(action) => action.apply(context, document),
            Self::JoinListItems(action) => action.apply(context, document),
            Self::WrapList(action) => action.apply(context, document),
            Self::UnwrapList(action) => action.apply(context, document),
            Self::SetListKind(action) => action.apply(context, document),
            Self::SetListNumbering(action) => action.apply(context, document),
            Self::SetBulletStyle(action) => action.apply(context, document),
            Self::SetListItemValue(action) => action.apply(context, document),
            Self::SetImageLink(action) => action.apply(context, document),
            Self::SetBookmark(action) => action.apply(context, document),
            Self::WrapDetails(action) => action.apply(context, document),
            Self::UnwrapDetails(action) => action.apply(context, document),
            Self::SetDetailsOpen(action) => action.apply(context, document),
            Self::SetDocumentTitle(action) => action.apply(context, document),
            Self::SplitTextBlock(action) => action.apply(context, document),
            Self::JoinTextBlocks(action) => action.apply(context, document),
            Self::SetHeading(action) => action.apply(context, document),
            Self::InsertText(action) => action.apply(context, document),
            Self::DeleteText(action) => action.apply(context, document),
            Self::ReplaceText(action) => action.apply(context, document),
            Self::SetInlineFormat(action) => action.apply(context, document),
            Self::ReplaceImage(action) => action.apply(context, document),
            Self::SetImageCaption(action) => action.apply(context, document),
            Self::SetTableCaption(action) => action.apply(context, document),
            Self::InsertTable(action) => action.apply(context, document),
            Self::DeleteTable(action) => action.apply(context, document),
            Self::InsertImage(action) => action.apply(context, document),
            Self::DeleteImage(action) => action.apply(context, document),
            Self::MoveBlock(action) => action.apply(context, document),
            Self::MoveTableRow(action) => action.apply(context, document),
            Self::MoveTableColumn(action) => action.apply(context, document),
            Self::MergeTableCells(action) => action.apply(context, document),
            Self::SplitTableCell(action) => action.apply(context, document),
            Self::SetTableHeader(action) => action.apply(context, document),
            Self::SetTablePresentation(action) => action.apply(context, document),
            Self::SetImageLayout(action) => action.apply(context, document),
            Self::SetPageRunningContent(action) => action.apply(context, document),
            Self::SetTableRole(action) => action.apply(context, document),
            Self::InsertTableRow(action) => action.apply(context, document),
            Self::DeleteTableRow(action) => action.apply(context, document),
            Self::InsertTableColumn(action) => action.apply(context, document),
            Self::DeleteTableColumn(action) => action.apply(context, document),
            Self::ResizeImage(action) => action.apply(context, document),
            Self::SetImageAlt(action) => action.apply(context, document),
            Self::ResizeColumn(action) => action.apply(context, document),
        }
    }
}

/// One completely admitted local edit and its guarded exact inverse.
#[derive(Clone, Debug)]
pub struct RichEdit {
    before: RichDocument,
    document: RichDocument,
    inverse: RichAction,
}

impl RichEdit {
    /// Map a snapshot-proved selection through this exact local edit.
    ///
    /// # Errors
    /// Rejects a stale source selection, binding mismatch or unsupported text mutation.
    pub fn map_selection(
        &self,
        selection: &super::RichSelection,
    ) -> Result<super::RichSelectionMapping, super::RichSelectionError> {
        let maps = self.inverse.inverse_position_maps()?;
        super::rich_selection_mapping::rebase_with_text_maps(
            &self.before,
            &self.document,
            selection,
            &maps,
        )
    }
    /// Candidate snapshot; the caller's old snapshot remains untouched.
    #[must_use]
    pub const fn document(&self) -> &RichDocument {
        &self.document
    }
    /// Exact guarded inverse for a future local history coordinator.
    #[must_use]
    pub const fn inverse(&self) -> &RichAction {
        &self.inverse
    }
    /// Transfer both immutable result and inverse to the local coordinator.
    #[must_use]
    pub fn into_parts(self) -> (RichDocument, RichAction) {
        (self.document, self.inverse)
    }
}

/// Payload-free failure of a captured local rich-content action.
#[derive(Debug, thiserror::Error)]
pub enum RichActionError {
    /// A masked replacement cannot remove a whole rich atom containing unselected text.
    #[error("rich masked replacement would remove retained text inside a whole atom")]
    MaskedStructure,
    /// General range repair requires exactly one fresh, non-reused block ID per native floor.
    #[error("rich range floor identities must be exact, unique and fresh")]
    RangeFloorIds,
    /// Typed layout profile, target or value admission failed without exposing metadata.
    #[error(transparent)]
    BlockLayout(#[from] super::RichBlockLayoutError),
    /// Typed V4 list-numbering profile, target or value admission failed.
    #[error(transparent)]
    ListNumbering(#[from] super::RichListNumberingError),
    /// Typed V4 image-link profile, target, value or decorative-image admission failed.
    #[error(transparent)]
    ImageLink(#[from] super::RichImageLinkError),
    /// Typed V4 bookmark profile, target, name or uniqueness admission failed.
    #[error(transparent)]
    Bookmark(#[from] super::RichBookmarkError),
    /// Typed V4 collapsible-section profile, target or shape admission failed.
    #[error(transparent)]
    Details(#[from] super::RichDetailsError),
    /// Typed V6 document-title profile, text or target admission failed.
    #[error(transparent)]
    DocumentTitle(#[from] super::RichDocumentTitleError),
    /// Typed V4 table-caption profile, target or existing-caption admission failed.
    #[error(transparent)]
    TableCaption(#[from] super::RichTableCaptionError),
    /// Typed V6 table-presentation target, token or coverage admission failed.
    #[error(transparent)]
    TablePresentation(#[from] super::RichTablePresentationError),
    /// Typed V6 image-layout profile, target or token admission failed.
    #[error(transparent)]
    ImageLayout(#[from] super::RichImageLayoutError),
    /// Typed V6 running page content profile or law admission failed.
    #[error(transparent)]
    PageRunning(#[from] super::RichPageRunningError),
    /// Typed V4 page-break profile, target or placement admission failed.
    #[error(transparent)]
    PageBreak(#[from] super::RichPageBreakError),
    /// Typed V4 text-language profile or tag admission failed.
    #[error(transparent)]
    TextLanguage(#[from] super::RichTextLanguageError),
    /// Typed V6 per-run text-direction profile or value admission failed.
    #[error(transparent)]
    TextDirection(#[from] super::RichTextDirectionError),
    /// Typed V6 HTML comment profile, target or comment data admission failed.
    #[error(transparent)]
    HtmlComment(#[from] super::RichHtmlCommentError),
    /// Typed V6 General HTML profile, target, name, attribute, stack or host policy failure.
    #[error(transparent)]
    GeneralHtml(#[from] super::RichGeneralHtmlError),
    /// Typed V6 note profile, identity, target or missing-note failure.
    #[error(transparent)]
    Note(#[from] super::RichNoteError),
    /// Typed V6 merge field or template slot failure (slice 19).
    #[error(transparent)]
    Template(#[from] super::RichTemplateError),
    /// A typed heading cross-reference refusal.
    #[error(transparent)]
    CrossReference(#[from] super::RichCrossReferenceError),
    /// Typed V6 contents-block profile, target, placement or level admission failed.
    #[error(transparent)]
    TableOfContents(#[from] super::RichTableOfContentsError),
    /// V6 embed failure.
    #[error(transparent)]
    Embed(#[from] super::RichEmbedError),
    /// V6 whiteboard refusal.
    #[error(transparent)]
    Whiteboard(#[from] super::RichWhiteboardError),
    /// Typed V4 mention profile, target or value admission failed.
    #[error(transparent)]
    Mention(#[from] super::RichMentionError),
    /// V6 inline math profile, target or source admission failed.
    #[error(transparent)]
    InlineMath(#[from] super::RichInlineMathError),
    /// Rich V6 slice 15 custom block refusal.
    #[error(transparent)]
    CustomBlock(#[from] super::RichCustomBlockError),
    /// The operation requires an existing code block rather than arbitrary prose/flow.
    #[error("rich code action requires a code block")]
    CodeTarget,
    /// A task-state/list operation received an ordinary list or non-task identity.
    #[error("rich task action target has the wrong kind")]
    TaskTarget,
    /// Empty-task exit must not discard text or any trailing rich flow.
    #[error("rich task exit requires an empty head and no trailing flow")]
    TaskNotEmpty,
    /// A quote unwrap requires an actual blockquote identity.
    #[error("rich quote action requires a blockquote")]
    QuoteTarget,
    /// A rule deletion requires an actual horizontal-rule identity.
    #[error("rich rule action requires a horizontal rule")]
    RuleTarget,
    /// Pasted body dimensions or replacement-ID counts do not match the complete target grid.
    #[error("rich table paste dimensions must exactly match the target grid")]
    PasteShape,
    /// A selected first item has no preceding parent for indentation.
    #[error("rich list item has no preceding indentation target")]
    ListBoundary,
    /// The target is not a valid ordered list/item range or required list shape.
    #[error("rich list action target or item shape differs")]
    ListShape,
    /// Flow boundaries must be ordered direct siblings in the required adjacency.
    #[error("rich flow boundaries must be ordered direct siblings")]
    FlowRange,
    /// The target is not an admitted paragraph or heading text container.
    #[error("rich text action requires a paragraph or heading")]
    TextTarget,
    /// The range is reversed, outside the block or not scalar-aligned.
    #[error("rich text range must be ordered and scalar-aligned within its block")]
    TextRange,
    /// A canonical fragment/run invariant failed without exposing its text.
    #[error("rich text fragment invariant failed")]
    TextPrimitive,
    /// A compound format edit is empty or changes one kind more than once.
    #[error("rich format changes require nonempty unique format kinds")]
    FormatChanges,
    /// A typed image asset/generation replacement violates its semantic contract.
    #[error(transparent)]
    ImageBinding(#[from] super::ImageBindingError),
    /// The parent is absent or is not a rich flow container.
    #[error("rich flow parent is absent or has the wrong kind")]
    FlowParent,
    /// A block move source is a row, cell, caption or other non-flow child.
    #[error("rich block move source is not a movable flow or item child")]
    MoveSource,
    /// A block move destination is the moved block itself or inside its subtree.
    #[error("rich block move destination is inside the moved block")]
    MoveCycle,
    /// A block move before-anchor is not a direct child of the destination parent.
    #[error("rich block move before-anchor is not a child of the destination")]
    MoveAnchor,
    /// A block move would leave a list or task item without a leading text line.
    #[error("rich block move would leave an item without a leading paragraph or heading")]
    MoveItemLead,
    /// Deletion needs an explicit replacement to retain a nonempty flow container.
    #[error("rich flow deletion requires an explicit replacement for the sole child")]
    FlowWouldBeEmpty,
    /// The command requires a validated grid selection rather than text/node selection.
    #[error("rich action requires a grid selection")]
    SelectionKind,
    /// A new merge identity was already observed or retracted in this table.
    #[error("rich merge identity is already present or retracted")]
    MergeIdentityReuse,
    /// Selection admission or mapping failed before publication.
    #[error(transparent)]
    Selection(#[from] super::RichSelectionError),
    /// A checked geometry command failed before publication.
    #[error(transparent)]
    Geometry(#[from] super::TableGeometryError),
    /// New axes exceed one of the independent rich table ceilings.
    #[error("rich table axis/product ceiling exceeded")]
    TableLimit,
    /// A new axis attempts to reuse an existing stable identity.
    #[error("rich table axis identity is already present")]
    AxisIdentityReuse,
    /// Draft row/cell bindings do not exactly match the intended axes.
    #[error("rich table draft axes do not match the target")]
    AxisShape,
    /// A checked insertion draft failed before schema admission.
    #[error(transparent)]
    Draft(#[from] super::RichDraftError),
    /// The group exceeds the context's action-count ceiling.
    #[error("rich local action group exceeds the operation-count ceiling")]
    TooManyActions,
    /// The captured document or active durable schema binding differs.
    #[error("rich action document/schema binding differs")]
    Binding,
    /// A stable target no longer exists in this snapshot.
    #[error("rich action target is absent")]
    MissingTarget,
    /// The target's captured identity or semantic metadata has changed.
    #[error("rich action target changed since capture")]
    StaleTarget,
    /// A column width is outside the provisional display contract.
    #[error("column width must be 32–4096 logical pixels")]
    ColumnWidth,
    /// New or existing content violates the active host policy.
    #[error(transparent)]
    Validation(#[from] ValidationReport),
    /// A typed AST read/admission invariant failed.
    #[error(transparent)]
    Document(#[from] RichDocumentError),
    /// A private persistent-rewrite invariant failed without exposing values.
    #[error("rich action rewrite invariant failed")]
    Rewrite,
}
