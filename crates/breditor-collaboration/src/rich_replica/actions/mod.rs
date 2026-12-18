//! Shared semantic actions. Each mutation has its own named, documented source file.
mod change_document_formats_v1;
mod change_document_layout_v1;
mod clear_table_cells;
mod delete_block;
mod delete_column;
mod delete_horizontal_rule;
mod delete_text;
mod exit_task_item;
mod image_layout;
mod indent_list_items;
mod indent_task_items;
mod insert_blocks;
mod insert_column;
mod insert_general_paragraph_v1;
mod insert_horizontal_rule;
mod insert_inline_math;
mod insert_mention;
mod insert_row;
mod insert_text;
mod join_list_items;
mod join_task_items;
mod join_text_blocks;
mod list_style;
mod merge_cells;
mod move_block;
mod move_column;
mod outdent_list_items;
mod outdent_task_items;
pub(super) mod page_running;
mod paste_blocks;
mod paste_carried_notes;
mod paste_document_clipboard_v1;
mod paste_flow_at_text;
mod paste_general_flow_at_text_v1;
mod paste_table_cells;
mod replace_document_plain_text_v1;
mod replace_general_text_range_v1;
mod replace_image;
mod replace_masked_general_text_range_v1;
mod replace_text_range;
mod resize_column;
mod resize_image;
mod set_block_layout;
mod set_code_block;
mod set_code_language;
mod set_document_title;
mod set_format;
mod set_header;
mod set_heading;
mod set_image_alt;
mod set_image_caption;
mod set_image_link;
mod set_list_kind;
mod set_task_checked;
mod split_cell;
mod split_list_item;
mod split_list_item_block;
mod split_task_item;
mod split_text_block;
mod table_presentation;
mod table_role;
mod unwrap_blockquote;
mod unwrap_list;
mod unwrap_task_list;
mod v4_block_fields;
mod wrap_blockquote;
mod wrap_list;
mod wrap_task_list;
// Shared rich language V4 structure (sections, page breaks, table captions).
mod delete_custom_block;
mod delete_embed;
mod delete_page_break;
mod delete_table_of_contents;
mod insert_custom_block;
mod insert_embed;
mod insert_page_break;
mod insert_table_of_contents;
mod set_custom_block;
// Shared rich language V6 slice 16 (HTML comments).
mod html_comment;
// Shared rich language V6 slice 17 (General HTML Support).
mod cross_references;
mod general_html;
mod notes;
mod set_embed;
mod table_caption_v4;
mod templates;
mod unwrap_details;
mod whiteboards;
mod wrap_details;

use crate::{Error, register::Stamp};
pub use change_document_formats_v1::ChangeDocumentFormatsV1;
pub use change_document_layout_v1::ChangeDocumentLayoutV1;
pub use clear_table_cells::ClearTableCells;
pub use cross_references::{CrossReferenceEdit, UpdateCrossReferences};
pub use delete_block::DeleteBlock;
pub use delete_column::DeleteColumn;
pub use delete_custom_block::DeleteCustomBlock;
pub use delete_embed::DeleteEmbed;
pub use delete_horizontal_rule::DeleteHorizontalRule;
pub use delete_page_break::DeletePageBreak;
pub use delete_table_of_contents::DeleteTableOfContents;
pub use delete_text::DeleteText;
pub use exit_task_item::ExitTaskItem;
pub use general_html::{SetHtmlAttributes, UnwrapHtmlBlock, WrapHtmlBlock};
pub use html_comment::{DeleteHtmlComment, InsertHtmlComment, SetHtmlCommentText};
pub use image_layout::SetImageLayout;
pub use indent_list_items::IndentListItems;
pub use indent_task_items::IndentTaskItems;
pub use insert_blocks::InsertBlocks;
pub use insert_column::InsertColumn;
pub use insert_custom_block::InsertCustomBlock;
pub use insert_embed::InsertEmbed;
pub use insert_general_paragraph_v1::InsertGeneralParagraphV1;
pub use insert_horizontal_rule::InsertHorizontalRule;
pub use insert_inline_math::InsertInlineMath;
pub use insert_mention::{InsertMention, MentionEntity};
pub use insert_page_break::InsertPageBreak;
pub use insert_row::InsertRow;
pub use insert_table_of_contents::InsertTableOfContents;
pub use insert_text::InsertText;
pub use join_list_items::JoinListItems;
pub use join_task_items::JoinTaskItems;
pub use join_text_blocks::JoinTextBlocks;
pub use list_style::{ListStyle, NestedList};
use loro::LoroDoc;
pub use merge_cells::MergeCells;
pub use move_block::{MoveBlock, MoveBlockError};
pub use move_column::MoveColumn;
pub(super) use notes::KIND_FIELD as NOTE_KIND_FIELD;
pub use notes::{ConvertNote, InsertNote, RemoveNote};
pub use outdent_list_items::OutdentListItems;
pub use outdent_task_items::OutdentTaskItems;
pub use page_running::SetPageRunningContent;
pub use paste_blocks::PasteBlocks;
pub use paste_carried_notes::PasteCarriedNotes;
pub use paste_document_clipboard_v1::PasteDocumentClipboardV1;
pub use paste_flow_at_text::PasteFlowAtText;
pub use paste_general_flow_at_text_v1::PasteGeneralFlowAtTextV1;
pub use paste_table_cells::{PasteTableCells, PastedCell, PastedMerge};
pub use replace_document_plain_text_v1::ReplaceDocumentPlainTextV1;
pub use replace_general_text_range_v1::ReplaceGeneralTextRangeV1;
pub use replace_image::ReplaceImage;
pub use replace_masked_general_text_range_v1::{MaskedTextSpanV1, ReplaceMaskedGeneralTextRangeV1};
pub use replace_text_range::{RangeTextRun, ReplaceTextRange};
pub use resize_column::ResizeColumn;
pub use resize_image::ResizeImage;
use serde::{Deserialize, Serialize};
pub use set_block_layout::SetBlockLayout;
pub use set_code_block::{CodeFormatPolicy, SetCodeBlock};
pub use set_code_language::SetCodeLanguage;
pub use set_custom_block::SetCustomBlock;
pub use set_document_title::SetDocumentTitle;
pub use set_embed::SetEmbed;
pub use set_format::SetFormat;
pub use set_header::SetHeader;
pub use set_heading::SetHeading;
pub use set_image_alt::SetImageAlt;
pub use set_image_caption::SetImageCaption;
pub use set_image_link::SetImageLink;
pub use set_list_kind::SetListKind;
pub use set_task_checked::SetTaskChecked;
pub use split_cell::SplitCell;
pub use split_list_item::SplitListItem;
pub use split_list_item_block::SplitListItemBlock;
pub use split_task_item::SplitTaskItem;
pub use split_text_block::SplitTextBlock;
pub use table_caption_v4::{AddTableCaption, RemoveTableCaption};
pub use table_presentation::SetTablePresentation;
pub use table_role::SetTableRole;
pub use templates::{MergeFieldEdit, SetTemplateSlot, UnwrapTemplateSlot, WrapTemplateSlot};
pub use unwrap_blockquote::UnwrapBlockquote;
pub use unwrap_details::UnwrapDetails;
pub use unwrap_list::UnwrapList;
pub use unwrap_task_list::UnwrapTaskList;
pub use v4_block_fields::{
    ListStyleChange, RenameBookmark, SetBookmark, SetBulletStyle, SetDetailsOpen, SetListItemValue,
    SetListNumbering,
};
pub(super) use whiteboards::reserve_fields as reserve_whiteboard_fields;
pub use whiteboards::{
    AddWhiteboardObjects, DeleteWhiteboard, DeleteWhiteboardObjects, InsertWhiteboard,
    SetWhiteboard, SetWhiteboardObjectText, UpdateWhiteboardObjects,
};
pub use wrap_blockquote::WrapBlockquote;
pub use wrap_details::WrapDetails;
pub use wrap_list::WrapList;
pub use wrap_task_list::{NewTaskItem, WrapTaskList};

/// Lowering revision of one recorded command group. Revision 1 records the explicit
/// unwrap marker beside an unwrap's wrapper deletion. A journal entry written before it
/// carries no revision and replays as revision 0, so its recorded effects stay exact.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Lowering {
    /// No unwrap marker: the wrapper deletion hides concurrently created children.
    Original,
    /// The unwrap marker lifts concurrently created children into the parent.
    UnwrapMarker,
    /// A new table axis snapshots the neighbouring cells' presentation at the group basis.
    AxisPresentation,
}
impl Lowering {
    pub(super) const CURRENT: Self = Self::UnwrapMarker;
    pub(super) const fn revision(self) -> u32 {
        match self {
            Self::Original => 0,
            Self::UnwrapMarker => 1,
            Self::AxisPresentation => 2,
        }
    }
    pub(super) const fn from_revision(revision: u32) -> Result<Self, Error> {
        match revision {
            0 => Ok(Self::Original),
            1 => Ok(Self::UnwrapMarker),
            2 => Ok(Self::AxisPresentation),
            _ => Err(Error::Contract("shared lowering revision")),
        }
    }
    /// The revision a new group records: unwraps lower differently, and any planning in a
    /// state with an unwrapped wrapper can consult the lifting projection.
    pub(super) fn of(commands: &[Command], lifting: bool) -> Self {
        if lifting || commands.iter().any(Command::unwraps) {
            Self::CURRENT
        } else {
            Self::Original
        }
    }
    pub(super) const fn marks_unwraps(self) -> bool {
        !matches!(self, Self::Original)
    }
    pub(super) const fn inherits_axis_presentation(self) -> bool {
        matches!(self, Self::AxisPresentation)
    }
    pub(super) fn for_commands(
        document: &breditor_core::rich_content::RichDocument,
        commands: &[Command],
        lifting: bool,
    ) -> Self {
        if commands
            .iter()
            .any(|command| super::axis_presentation::has_inheritance(document, command))
        {
            Self::AxisPresentation
        } else {
            Self::of(commands, lifting)
        }
    }
}

/// One shared semantic command; ordered batches form one writer-local history group.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "data", rename_all = "snake_case", deny_unknown_fields)]
pub enum Command {
    /// Whole-document native formats; one command only in the explicit document history family.
    ChangeDocumentFormatsV1(ChangeDocumentFormatsV1),
    /// Whole-document native V3 layout; independently owned fields in one document-family action.
    ChangeDocumentLayoutV1(ChangeDocumentLayoutV1),
    /// Whole-document semantic clipboard replacement; sole command in explicit document history.
    PasteDocumentClipboardV1(PasteDocumentClipboardV1),
    /// Whole-document plain replacement; sole command in explicitly selected document history.
    ReplaceDocumentPlainTextV1(ReplaceDocumentPlainTextV1),
    /// Additive general paragraph Enter with native list/task policy and one exact history unit.
    InsertGeneralParagraphV1(InsertGeneralParagraphV1),
    /// Additive atomic general-range flow paste; requires explicitly enabled general history.
    PasteGeneralFlowAtTextV1(PasteGeneralFlowAtTextV1),
    /// Explicit current-coordinate masked replacement; sole command in general history.
    ReplaceMaskedGeneralTextRangeV1(ReplaceMaskedGeneralTextRangeV1),
    /// Patch independently owned bounded layout fields under explicit shared model 13.
    SetBlockLayout(SetBlockLayout),
    /// Insert one V2 atomic rule at an explicit flow position.
    InsertHorizontalRule(InsertHorizontalRule),
    /// Delete one V2 rule with an explicit optional fresh replacement.
    DeleteHorizontalRule(DeleteHorizontalRule),
    /// Wrap retained sibling flow in an explicit V2 quote.
    WrapBlockquote(WrapBlockquote),
    /// Remove exactly one V2 quote layer.
    UnwrapBlockquote(UnwrapBlockquote),
    /// Wrap prose-led rich groups in explicit V2 task identities/completion.
    WrapTaskList(WrapTaskList),
    /// Unlist one V2 task wrapper without flattening nested bodies.
    UnwrapTaskList(UnwrapTaskList),
    /// Nest retained V2 tasks under the preceding task.
    IndentTaskItems(IndentTaskItems),
    /// Promote or unlist V2 task bodies in rich reading order.
    OutdentTaskItems(OutdentTaskItems),
    /// Exit exactly one truly empty V2 task.
    ExitTaskItem(ExitTaskItem),
    /// Route a V2 task suffix into a fresh unchecked right task.
    SplitTaskItem(SplitTaskItem),
    /// Join adjacent V2 tasks, retaining left completion and causal bodies.
    JoinTaskItems(JoinTaskItems),
    /// Explicit structural V2 code conversion with declared observed-format loss.
    SetCodeBlock(SetCodeBlock),
    /// Update a V2 code language independently of kind and text.
    SetCodeLanguage(SetCodeLanguage),
    /// Set V2 task completion independently of its rich body.
    SetTaskChecked(SetTaskChecked),
    /// Replace selected text with fresh rich flow while routing the original suffix source.
    PasteFlowAtText(PasteFlowAtText),
    /// Paste freshly allocated flow, authoring new merge clocks rather than importing history.
    PasteBlocks(PasteBlocks),
    /// Add the fresh note bodies referenced by the preceding paste in this group.
    PasteCarriedNotes(PasteCarriedNotes),
    /// Paste an exact rich rectangle with independent owned source-cell bodies.
    PasteTableCells(PasteTableCells),
    /// Clear/cut a merge-closed rectangle without deleting axes or merge geometry.
    ClearTableCells(ClearTableCells),
    /// Wrap sibling flow without copying any retained body.
    WrapList(WrapList),
    /// Remove one list layer, preserving nested and rich body order.
    UnwrapList(UnwrapList),
    /// Own a paired bullet/numbered presentation choice.
    SetListKind(SetListKind),
    /// Nest a retained item interval under its preceding sibling.
    IndentListItems(IndentListItems),
    /// Promote or unlist retained items, including numbered suffixes.
    OutdentListItems(OutdentListItems),
    /// Split an item's leading text and move its rich tail.
    SplitListItem(SplitListItem),
    /// Join adjacent items without violating media reading order.
    JoinListItems(JoinListItems),
    /// Replace a rich selected range without recreating its retained suffix characters.
    ReplaceTextRange(ReplaceTextRange),
    /// Convert one text block's kind/rank without replacing text or another writer's intent.
    SetHeading(SetHeading),
    /// Split one admitted flow text block without recreating character identities.
    SplitTextBlock(SplitTextBlock),
    /// Join adjacent admitted text blocks, retaining both original source containers.
    JoinTextBlocks(JoinTextBlocks),
    /// Capture a merge-closed rectangle and own one non-destructive merge intent.
    MergeCells(MergeCells),
    /// Retract observed overlapping intents without redistributing cell text.
    SplitCell(SplitCell),
    /// Create fresh flow content and its independent descendants.
    InsertBlocks(InsertBlocks),
    /// Create a stable table row with canonical empty intersections.
    InsertRow(InsertRow),
    /// Create a stable table column with canonical empty intersections.
    InsertColumn(InsertColumn),
    /// Set each selected base cell's independently owned header flag.
    SetHeader(SetHeader),
    /// Insert scalar-aligned text into a stable block.
    InsertText(InsertText),
    /// Delete scalar-aligned text without replacing its container.
    DeleteText(DeleteText),
    /// Own one typed-format contribution; undo cannot erase another writer's format.
    SetFormat(SetFormat),
    /// Set the paired description/decorative semantic field.
    SetImageAlt(SetImageAlt),
    /// Select a fresh retained paragraph caption or explicit absence.
    SetImageCaption(SetImageCaption),
    /// Replace the paired immutable asset/generation semantic field.
    ReplaceImage(ReplaceImage),
    /// Set or clear paired image dimensions.
    ResizeImage(ResizeImage),
    /// Set a stable table/column width contribution.
    ResizeColumn(ResizeColumn),
    /// Move an existing structural node with retained identity and descendants.
    MoveBlock(MoveBlock),
    /// Hide an existing structural node; descendant text remains causal state.
    DeleteBlock(DeleteBlock),
    /// Move a stable column without rebuilding cell bodies.
    MoveColumn(MoveColumn),
    /// Hide one column without deleting its underlying cell content.
    DeleteColumn(DeleteColumn),
    /// V4: replace a typed `@query` by one mention unit and a plain space (local semantics).
    InsertMention(InsertMention),
    /// V6: replace a text range (or a selected formula) by one inline math unit (local semantics).
    InsertInlineMath(InsertInlineMath),
    /// V4: set/clear the paired image link field (href and new window change together).
    SetImageLink(SetImageLink),
    /// V4: set marker style and/or counting order of one ordered list (owned fields).
    SetListNumbering(SetListNumbering),
    /// V5: set or clear one bullet list's stored marker (owned field).
    SetBulletStyle(SetBulletStyle),
    /// V6: set or clear presentation tokens on one table or table cell (owned fields).
    SetTablePresentation(SetTablePresentation),
    /// V6: set one image's layout (owned field).
    SetImageLayout(SetImageLayout),
    /// V6 slice 10: replace the document's running header, footer and page fields (owned field).
    SetPageRunningContent(SetPageRunningContent),
    /// V6: set one table's data or layout role (owned field; layout clears header cells).
    SetTableRole(SetTableRole),
    /// V5: set or clear one list item's explicit ordinal (owned field).
    SetListItemValue(SetListItemValue),
    /// V4: set, replace or clear one text block's bookmark (owned field; links untouched).
    SetBookmark(SetBookmark),
    /// V4: rename a bookmark and retarget every internal link to it in one group.
    RenameBookmark(RenameBookmark),
    /// V4: expand or collapse one section (owned persisted open state).
    SetDetailsOpen(SetDetailsOpen),
    /// V4: wrap retained sibling flow in a fresh section with an empty summary.
    WrapDetails(WrapDetails),
    /// V4: remove one section; its summary becomes a paragraph with the same identity.
    UnwrapDetails(UnwrapDetails),
    /// V4: insert one page break directly below the document root.
    InsertPageBreak(InsertPageBreak),
    /// V4: delete one page break with an explicit optional fresh floor paragraph.
    DeletePageBreak(DeletePageBreak),
    /// Rich V6 slice 11: insert one root-level contents block.
    InsertTableOfContents(InsertTableOfContents),
    /// Rich V6 slice 11: delete one contents block.
    DeleteTableOfContents(DeleteTableOfContents),
    /// Rich V6 slice 16: insert one block HTML comment at a flow position.
    InsertHtmlComment(InsertHtmlComment),
    /// Rich V6 slice 16: replace one block HTML comment's data.
    SetHtmlCommentText(SetHtmlCommentText),
    /// Rich V6 slice 17: wrap a sibling range in one HTML block.
    WrapHtmlBlock(WrapHtmlBlock),
    /// Rich V6 slice 17: remove one HTML block layer.
    UnwrapHtmlBlock(UnwrapHtmlBlock),
    /// Rich V6 slice 17: replace or remove a carrier's attribute list.
    SetHtmlAttributes(SetHtmlAttributes),
    /// Rich V6 slice 18: create one note and its reference.
    InsertNote(InsertNote),
    /// Rich V6 slice 18: remove one note and its references.
    RemoveNote(RemoveNote),
    /// Rich V6 slice 18: switch one note between footnote and endnote.
    ConvertNote(ConvertNote),
    /// Rich V6 slice 19: replace a text range by one merge field unit (local semantics).
    InsertMergeField(MergeFieldEdit),
    /// Rich V6 slice 19: replace the merge field unit(s) a range covers by one field.
    SetMergeField(MergeFieldEdit),
    /// Rich V6 slice 19: wrap a sibling range in one template slot.
    WrapTemplateSlot(WrapTemplateSlot),
    /// Rich V6 slice 20: replace a text range by one cross-reference unit (local semantics).
    InsertCrossReference(CrossReferenceEdit),
    /// Rich V6 slice 20: replace one whole selected cross-reference unit.
    SetCrossReference(CrossReferenceEdit),
    /// Rich V6 slice 20: refresh every stale cross-reference cache in one group.
    UpdateCrossReferences(UpdateCrossReferences),
    /// Rich V6 slice 19: remove one template slot layer.
    UnwrapTemplateSlot(UnwrapTemplateSlot),
    /// Rich V6 slice 19: replace one slot's name, label and required flag.
    SetTemplateSlot(SetTemplateSlot),
    /// Rich V6 slice 16: delete one block HTML comment.
    DeleteHtmlComment(DeleteHtmlComment),
    /// Rich V6 slice 12: insert one embed at a flow position.
    InsertEmbed(InsertEmbed),
    /// Rich V6 slice 12: replace one embed's stored fields.
    SetEmbed(SetEmbed),
    /// Rich V6 slice 12: delete one embed.
    DeleteEmbed(DeleteEmbed),
    /// Insert a V6 whiteboard.
    InsertWhiteboard(InsertWhiteboard),
    /// Set a V6 whiteboard title or height.
    SetWhiteboard(SetWhiteboard),
    /// Delete a V6 whiteboard.
    DeleteWhiteboard(DeleteWhiteboard),
    /// Add objects to a V6 whiteboard.
    AddWhiteboardObjects(AddWhiteboardObjects),
    /// Update independent V6 object fields.
    UpdateWhiteboardObjects(UpdateWhiteboardObjects),
    /// Delete objects from a V6 whiteboard.
    DeleteWhiteboardObjects(DeleteWhiteboardObjects),
    /// Edit one V6 whiteboard object's text.
    SetWhiteboardObjectText(SetWhiteboardObjectText),
    /// Rich V6 slice 15: insert one registered custom block at a flow position.
    InsertCustomBlock(InsertCustomBlock),
    /// Rich V6 slice 15: replace one custom block's attributes and fallback.
    SetCustomBlock(SetCustomBlock),
    /// Rich V6 slice 15: delete one custom block of any kind.
    DeleteCustomBlock(DeleteCustomBlock),
    /// V4: add one fresh empty caption paragraph to a table without a caption.
    AddTableCaption(AddTableCaption),
    /// V4: remove a table's caption; an absent caption is a no-op.
    RemoveTableCaption(RemoveTableCaption),
    /// Insert, replace the text of or remove the V6 document title (model 16).
    SetDocumentTitle(SetDocumentTitle),
    /// Move a later item paragraph/heading and its following flow into a fresh sibling item.
    SplitListItemBlock(SplitListItemBlock),
}
impl Command {
    pub(super) const fn whiteboard(&self) -> bool {
        matches!(
            self,
            Self::InsertWhiteboard(_)
                | Self::SetWhiteboard(_)
                | Self::DeleteWhiteboard(_)
                | Self::AddWhiteboardObjects(_)
                | Self::UpdateWhiteboardObjects(_)
                | Self::DeleteWhiteboardObjects(_)
                | Self::SetWhiteboardObjectText(_)
        )
    }
    pub(super) fn requires_structural_v2(&self) -> bool {
        matches!(
            self,
            Self::InsertHorizontalRule(_)
                | Self::DeleteHorizontalRule(_)
                | Self::WrapBlockquote(_)
                | Self::UnwrapBlockquote(_)
                | Self::WrapTaskList(_)
                | Self::UnwrapTaskList(_)
                | Self::IndentTaskItems(_)
                | Self::OutdentTaskItems(_)
                | Self::ExitTaskItem(_)
                | Self::SplitTaskItem(_)
                | Self::JoinTaskItems(_)
                | Self::SetCodeBlock(_)
                | Self::SetCodeLanguage(_)
                | Self::SetTaskChecked(_)
        )
    }
    /// Whether this command removes one wrapper layer (and records the unwrap marker).
    pub(super) const fn unwraps(&self) -> bool {
        matches!(
            self,
            Self::UnwrapBlockquote(_)
                | Self::UnwrapList(_)
                | Self::UnwrapTaskList(_)
                | Self::UnwrapDetails(_)
                | Self::UnwrapHtmlBlock(_)
                | Self::UnwrapTemplateSlot(_)
        )
    }
    pub(super) fn prepare(
        &self,
        doc: &LoroDoc,
        codec: &breditor_core::codec::DocumentJsonCodecV2,
        document: &breditor_core::rich_content::RichDocument,
    ) -> Result<(), Error> {
        self.prepare_lowered(doc, codec, document, Lowering::CURRENT)
    }
    #[allow(clippy::too_many_lines)] // One exhaustive arm per command keeps preparation auditable.
    pub(super) fn prepare_lowered(
        &self,
        doc: &LoroDoc,
        codec: &breditor_core::codec::DocumentJsonCodecV2,
        document: &breditor_core::rich_content::RichDocument,
        lowering: Lowering,
    ) -> Result<(), Error> {
        match self {
            Self::PasteDocumentClipboardV1(value) => value.prepare(doc, codec, document)?,
            Self::ChangeDocumentFormatsV1(value) => value.prepare(doc, codec, document)?,
            Self::ChangeDocumentLayoutV1(value) => value.prepare(doc, codec, document)?,
            Self::ReplaceDocumentPlainTextV1(value) => value.prepare(doc, codec, document)?,
            Self::InsertGeneralParagraphV1(value) => value.prepare(doc, codec, document)?,
            Self::PasteGeneralFlowAtTextV1(value) => value.prepare(doc, codec, document)?,
            Self::ReplaceMaskedGeneralTextRangeV1(value) => value.prepare(doc, codec, document)?,
            Self::SetBlockLayout(value) => value.prepare(doc)?,
            Self::InsertHorizontalRule(value) => value.prepare(doc)?,
            Self::DeleteHorizontalRule(value) => value.prepare(doc)?,
            Self::WrapBlockquote(value) => value.prepare(doc)?,
            Self::UnwrapBlockquote(value) => value.prepare(doc, lowering)?,
            Self::WrapTaskList(value) => value.prepare(doc)?,
            Self::UnwrapTaskList(value) => value.prepare(doc, lowering)?,
            Self::IndentTaskItems(value) => value.prepare(doc)?,
            Self::OutdentTaskItems(value) => value.prepare(doc)?,
            Self::ExitTaskItem(value) => value.prepare(doc)?,
            Self::SplitTaskItem(value) => value.prepare(doc)?,
            Self::JoinTaskItems(value) => value.prepare(doc)?,
            Self::SetCodeBlock(value) => value.prepare(doc)?,
            Self::SetCodeLanguage(value) => value.prepare(doc)?,
            Self::SetTaskChecked(value) => value.prepare(doc)?,
            Self::PasteFlowAtText(value) => value.prepare(doc)?,
            Self::PasteBlocks(value) => value.prepare(doc)?,
            Self::PasteCarriedNotes(value) => value.prepare(doc)?,
            Self::PasteTableCells(value) => value.prepare(doc)?,
            Self::ClearTableCells(value) => value.prepare(doc)?,
            Self::WrapList(value) => value.prepare(doc)?,
            Self::UnwrapList(value) => value.prepare(doc, lowering)?,
            Self::SetListKind(value) => value.prepare(doc)?,
            Self::IndentListItems(value) => value.prepare(doc)?,
            Self::OutdentListItems(value) => value.prepare(doc)?,
            Self::SplitListItem(value) => value.prepare(doc)?,
            Self::SplitListItemBlock(value) => value.prepare(doc)?,
            Self::JoinListItems(value) => value.prepare(doc)?,
            Self::ReplaceTextRange(value) => value.prepare(doc)?,
            Self::SetHeading(value) => value.prepare(doc)?,
            Self::SplitTextBlock(value) => value.prepare(doc)?,
            Self::JoinTextBlocks(value) => value.prepare(doc)?,
            Self::MergeCells(value) => value.prepare(doc)?,
            Self::SplitCell(value) => value.prepare(doc)?,
            Self::InsertBlocks(value) => value.prepare(doc)?,
            Self::InsertRow(value) => {
                value.prepare(doc)?;
                super::axis_presentation::prepare(doc, document, self, lowering)?;
            }
            Self::InsertColumn(value) => {
                value.prepare(doc)?;
                super::axis_presentation::prepare(doc, document, self, lowering)?;
            }
            Self::SetHeader(value) => value.prepare(doc)?,
            Self::InsertText(value) => {
                super::text_flow::prepare_root(doc, &value.block)?;
            }
            Self::DeleteText(value) => {
                super::text_flow::prepare_root(doc, &value.block)?;
            }
            Self::SetFormat(value) => {
                super::text_flow::prepare_root(doc, &value.block)?;
            }
            Self::SetImageAlt(value) => {
                prepare_field(doc, &value.block, "image-alt")?;
            }
            Self::SetImageCaption(value) => value.prepare(doc)?,
            Self::ReplaceImage(value) => {
                prepare_field(doc, &value.block, "image-asset")?;
            }
            Self::ResizeImage(value) => {
                prepare_field(doc, &value.block, "image-size")?;
            }
            Self::DeleteBlock(value) => {
                super::model::metadata(doc, &value.block)?.ensure_mergeable_map("deletions")?;
            }
            Self::DeleteColumn(value) => {
                doc.get_map("columns")
                    .ensure_mergeable_map(&value.block)?
                    .ensure_mergeable_map("deletions")?
                    .ensure_mergeable_map(&value.column)?;
            }
            Self::MoveBlock(value) => {
                if let Some(parent) = &value.parent
                    && super::model::optional_metadata(doc, parent).is_none()
                {
                    super::creation::activate_cell(doc, parent)?;
                }
                super::placement::prepare(doc, value.parent.as_deref())?;
                super::captions::prepare_parent(doc, value.parent.as_deref())?;
                super::model::metadata(doc, &value.block)?.ensure_mergeable_map("placements")?;
            }
            Self::MoveColumn(value) => {
                doc.get_map("columns")
                    .ensure_mergeable_map(&value.block)?
                    .ensure_mergeable_map("placements")?
                    .ensure_mergeable_map(&value.column)?;
            }
            Self::ResizeColumn(value) => {
                doc.get_map("columns")
                    .ensure_mergeable_map(&value.block)?
                    .ensure_mergeable_map("widths")?
                    .ensure_mergeable_map(&value.column)?
                    .ensure_mergeable_map("width")?;
            }
            Self::InsertMention(value) => value.prepare(doc)?,
            Self::InsertInlineMath(value) => value.prepare(doc)?,
            Self::SetImageLink(value) => value.prepare(doc, codec, document)?,
            Self::SetListNumbering(value) => value.prepare(doc)?,
            Self::SetBulletStyle(value) => value.prepare(doc)?,
            Self::SetTablePresentation(value) => value.prepare(doc)?,
            Self::SetImageLayout(value) => value.prepare(doc)?,
            Self::SetPageRunningContent(value) => value.prepare(doc)?,
            Self::SetTableRole(value) => value.prepare(doc)?,
            Self::SetListItemValue(value) => value.prepare(doc)?,
            Self::SetBookmark(value) => value.prepare(doc)?,
            Self::RenameBookmark(value) => value.prepare(doc, codec, document)?,
            Self::SetDetailsOpen(value) => value.prepare(doc)?,
            Self::WrapDetails(value) => value.prepare(doc)?,
            Self::UnwrapDetails(value) => value.prepare(doc, lowering)?,
            Self::InsertPageBreak(value) => value.prepare(doc)?,
            Self::DeletePageBreak(value) => value.prepare(doc)?,
            Self::InsertTableOfContents(value) => value.prepare(doc)?,
            Self::DeleteTableOfContents(value) => value.prepare(doc)?,
            Self::InsertHtmlComment(value) => value.prepare(doc)?,
            Self::SetHtmlCommentText(value) => value.prepare(doc)?,
            Self::WrapHtmlBlock(value) => value.prepare(doc)?,
            Self::UnwrapHtmlBlock(value) => value.prepare(doc, lowering)?,
            Self::SetHtmlAttributes(value) => value.prepare(doc)?,
            Self::InsertNote(value) => value.prepare(doc)?,
            Self::RemoveNote(value) => value.prepare(doc, codec, document)?,
            Self::ConvertNote(value) => value.prepare(doc, codec, document)?,
            Self::InsertMergeField(value) | Self::SetMergeField(value) => value.prepare(doc)?,
            Self::InsertCrossReference(value) | Self::SetCrossReference(value) => {
                value.prepare(doc)?;
            }
            Self::UpdateCrossReferences(value) => value.prepare(doc, codec, document)?,
            Self::WrapTemplateSlot(value) => value.prepare(doc)?,
            Self::UnwrapTemplateSlot(value) => value.prepare(doc, lowering)?,
            Self::SetTemplateSlot(value) => value.prepare(doc)?,
            Self::DeleteHtmlComment(value) => value.prepare(doc)?,
            Self::InsertEmbed(value) => value.prepare(doc)?,
            Self::SetEmbed(value) => value.prepare(doc)?,
            Self::DeleteEmbed(value) => value.prepare(doc)?,
            Self::InsertWhiteboard(value) => value.prepare(doc)?,
            Self::DeleteWhiteboard(value) => value.prepare(doc, codec, document)?,
            Self::AddWhiteboardObjects(value) => whiteboards::prepare_objects(doc, value)?,
            Self::SetWhiteboard(value) => {
                whiteboards::prepare_edit(doc, codec, document, &value.block)?;
            }
            Self::UpdateWhiteboardObjects(value) => {
                whiteboards::prepare_edit(doc, codec, document, &value.block)?;
            }
            Self::DeleteWhiteboardObjects(value) => {
                whiteboards::prepare_edit(doc, codec, document, &value.block)?;
            }
            Self::SetWhiteboardObjectText(value) => {
                whiteboards::prepare_edit(doc, codec, document, &value.block)?;
            }
            Self::InsertCustomBlock(value) => value.prepare(doc)?,
            Self::SetCustomBlock(value) => value.prepare(doc)?,
            Self::DeleteCustomBlock(value) => value.prepare(doc)?,
            Self::AddTableCaption(value) => value.prepare(doc)?,
            Self::RemoveTableCaption(value) => value.prepare(doc)?,
            Self::SetDocumentTitle(value) => value.prepare(doc, document)?,
        }
        Ok(())
    }
    pub(super) fn apply(
        &self,
        doc: &LoroDoc,
        codec: &breditor_core::codec::DocumentJsonCodecV2,
        document: &breditor_core::rich_content::RichDocument,
        stamp: Stamp,
        ordinal: usize,
    ) -> Result<(), Error> {
        self.apply_lowered(doc, codec, document, stamp, ordinal, Lowering::CURRENT, false)
    }
    /// Apply one step against the projection the previous steps left. `authoring` adds the
    /// authoring-only admission (the `move_block` item lead-line rule, checked in the same pass as the
    /// move's other checks); remote merges never apply commands, and journal replay and suggestion
    /// evaluation pass `false`.
    #[allow(clippy::too_many_lines, clippy::too_many_arguments)] // One exhaustive arm per command keeps lowering auditable.
    pub(super) fn apply_lowered(
        &self,
        doc: &LoroDoc,
        codec: &breditor_core::codec::DocumentJsonCodecV2,
        document: &breditor_core::rich_content::RichDocument,
        stamp: Stamp,
        ordinal: usize,
        lowering: Lowering,
        authoring: bool,
    ) -> Result<(), Error> {
        match self {
            Self::PasteDocumentClipboardV1(value) => value.apply(doc, codec, document, stamp),
            Self::ChangeDocumentFormatsV1(value) => value.apply(doc, codec, document, stamp),
            Self::ChangeDocumentLayoutV1(value) => value.apply(doc, codec, document, stamp),
            Self::ReplaceDocumentPlainTextV1(value) => value.apply(doc, codec, document, stamp),
            Self::InsertGeneralParagraphV1(value) => value.apply(doc, codec, document, stamp),
            Self::PasteGeneralFlowAtTextV1(value) => value.apply(doc, codec, document, stamp),
            Self::ReplaceMaskedGeneralTextRangeV1(value) => {
                value.apply(doc, codec, document, stamp)
            }
            Self::SetBlockLayout(value) => value.apply(doc, codec, document, stamp),
            Self::InsertHorizontalRule(value) => value.apply(doc, codec, document, stamp, ordinal),
            Self::DeleteHorizontalRule(value) => value.apply(doc, codec, document, stamp, ordinal),
            Self::WrapBlockquote(value) => value.apply(doc, codec, document, stamp),
            Self::UnwrapBlockquote(value) => value.apply(doc, codec, document, stamp, lowering),
            Self::WrapTaskList(value) => value.apply(doc, codec, document, stamp),
            Self::UnwrapTaskList(value) => value.apply(doc, codec, document, stamp, lowering),
            Self::IndentTaskItems(value) => value.apply(doc, codec, document, stamp),
            Self::OutdentTaskItems(value) => value.apply(doc, codec, document, stamp),
            Self::ExitTaskItem(value) => value.apply(doc, codec, document, stamp),
            Self::SplitTaskItem(value) => value.apply(doc, codec, document, stamp),
            Self::JoinTaskItems(value) => value.apply(doc, codec, document, stamp),
            Self::SetCodeBlock(value) => value.apply(doc, codec, document, stamp),
            Self::SetCodeLanguage(value) => value.apply(doc, codec, document, stamp),
            Self::SetTaskChecked(value) => value.apply(doc, codec, document, stamp),
            Self::PasteFlowAtText(value) => value.apply(doc, codec, document, stamp),
            Self::PasteBlocks(value) => value.apply(doc, codec, document, stamp, ordinal),
            Self::PasteCarriedNotes(value) => value.apply(doc, codec, document, stamp),
            Self::PasteTableCells(value) => value.apply(doc, codec, document, stamp),
            Self::ClearTableCells(value) => value.apply(doc, codec, document, stamp),
            Self::WrapList(value) => value.apply(doc, codec, document, stamp),
            Self::UnwrapList(value) => value.apply(doc, codec, document, stamp, lowering),
            Self::SetListKind(value) => value.apply(doc, codec, document, stamp),
            Self::IndentListItems(value) => value.apply(doc, codec, document, stamp),
            Self::OutdentListItems(value) => value.apply(doc, codec, document, stamp),
            Self::SplitListItem(value) => value.apply(doc, codec, document, stamp),
            Self::SplitListItemBlock(value) => value.apply(doc, codec, document, stamp),
            Self::JoinListItems(value) => value.apply(doc, codec, document, stamp),
            Self::ReplaceTextRange(value) => value.apply(doc, codec, document, stamp),
            Self::SetHeading(value) => value.apply(doc, codec, document, stamp),
            Self::SplitTextBlock(value) => value.apply(doc, codec, document, stamp, ordinal),
            Self::JoinTextBlocks(value) => value.apply(doc, codec, document),
            Self::MergeCells(value) => value.apply(doc, codec, document, stamp),
            Self::SplitCell(value) => value.apply(doc, codec, document, stamp),
            Self::InsertBlocks(value) => value.apply(doc, stamp, ordinal),
            Self::InsertRow(value) => value.apply(doc, stamp, ordinal),
            Self::InsertColumn(value) => value.apply(doc, stamp),
            Self::SetHeader(value) => value.apply(doc, stamp),
            Self::InsertText(value) => value.apply(doc, stamp),
            Self::DeleteText(value) => value.apply(doc),
            Self::SetFormat(value) => value.apply(doc, stamp, ordinal),
            Self::SetImageAlt(value) => value.apply(doc, stamp),
            Self::SetImageCaption(value) => value.apply(doc, codec, document, stamp, ordinal),
            Self::ReplaceImage(value) => value.apply(doc, stamp),
            Self::ResizeImage(value) => value.apply(doc, stamp),
            Self::ResizeColumn(value) => value.apply(doc, stamp),
            Self::MoveBlock(value) => value.apply(doc, stamp, ordinal, authoring),
            Self::DeleteBlock(value) => value.apply(doc, stamp),
            Self::MoveColumn(value) => value.apply(doc, stamp, ordinal),
            Self::DeleteColumn(value) => value.apply(doc, stamp),
            Self::InsertMention(value) => value.apply(doc, codec, document, stamp),
            Self::InsertInlineMath(value) => value.apply(doc, codec, document, stamp),
            Self::SetImageLink(value) => value.apply(doc, stamp),
            Self::SetListNumbering(value) => value.apply(doc, codec, document, stamp),
            Self::SetBulletStyle(value) => value.apply(doc, codec, document, stamp),
            Self::SetTablePresentation(value) => value.apply(doc, codec, document, stamp),
            Self::SetImageLayout(value) => value.apply(doc, codec, document, stamp),
            Self::SetPageRunningContent(value) => value.apply(doc, codec, document, stamp),
            Self::SetTableRole(value) => value.apply(doc, codec, document, stamp),
            Self::SetListItemValue(value) => value.apply(doc, codec, document, stamp),
            Self::SetBookmark(value) => value.apply(doc, codec, document, stamp),
            Self::RenameBookmark(value) => value.apply(doc, codec, document, stamp, ordinal),
            Self::SetDetailsOpen(value) => value.apply(doc, codec, document, stamp),
            Self::WrapDetails(value) => value.apply(doc, codec, document, stamp),
            Self::UnwrapDetails(value) => value.apply(doc, codec, document, stamp, lowering),
            Self::InsertPageBreak(value) => value.apply(doc, codec, document, stamp, ordinal),
            Self::DeletePageBreak(value) => value.apply(doc, codec, document, stamp, ordinal),
            Self::InsertTableOfContents(value) => value.apply(doc, codec, document, stamp, ordinal),
            Self::DeleteTableOfContents(value) => value.apply(doc, codec, document, stamp, ordinal),
            Self::InsertHtmlComment(value) => value.apply(doc, codec, document, stamp, ordinal),
            Self::SetHtmlCommentText(value) => value.apply(doc, codec, document, stamp),
            Self::WrapHtmlBlock(value) => value.apply(doc, codec, document, stamp),
            Self::UnwrapHtmlBlock(value) => value.apply(doc, codec, document, stamp, lowering),
            Self::SetHtmlAttributes(value) => value.apply(doc, codec, document, stamp),
            Self::InsertNote(value) => value.apply(doc, codec, document, stamp, ordinal),
            Self::RemoveNote(value) => value.apply(doc, codec, document, stamp, ordinal),
            Self::ConvertNote(value) => value.apply(doc, codec, document, stamp, ordinal),
            Self::InsertMergeField(value) => value.apply(doc, codec, document, stamp, false),
            Self::SetMergeField(value) => value.apply(doc, codec, document, stamp, true),
            Self::InsertCrossReference(value) => value.apply(doc, codec, document, stamp, false),
            Self::SetCrossReference(value) => value.apply(doc, codec, document, stamp, true),
            Self::UpdateCrossReferences(value) => value.apply(doc, codec, document, stamp),
            Self::WrapTemplateSlot(value) => value.apply(doc, codec, document, stamp),
            Self::UnwrapTemplateSlot(value) => value.apply(doc, codec, document, stamp, lowering),
            Self::SetTemplateSlot(value) => value.apply(doc, codec, document, stamp),
            Self::DeleteHtmlComment(value) => value.apply(doc, codec, document, stamp, ordinal),
            Self::InsertEmbed(value) => value.apply(doc, codec, document, stamp, ordinal),
            Self::SetEmbed(value) => value.apply(doc, codec, document, stamp),
            Self::DeleteEmbed(value) => value.apply(doc, codec, document, stamp, ordinal),
            Self::InsertWhiteboard(value) => value.apply(doc, codec, document, stamp, ordinal),
            Self::DeleteWhiteboard(value) => value.apply(doc, codec, document, stamp, ordinal),
            Self::SetWhiteboard(_)
            | Self::AddWhiteboardObjects(_)
            | Self::UpdateWhiteboardObjects(_)
            | Self::DeleteWhiteboardObjects(_)
            | Self::SetWhiteboardObjectText(_) => {
                whiteboards::apply_edit(self, doc, codec, document, stamp, ordinal)
            }
            Self::InsertCustomBlock(value) => value.apply(doc, codec, document, stamp, ordinal),
            Self::SetCustomBlock(value) => value.apply(doc, codec, document, stamp),
            Self::DeleteCustomBlock(value) => value.apply(doc, codec, document, stamp, ordinal),
            Self::AddTableCaption(value) => value.apply(doc, codec, document, stamp, ordinal),
            Self::RemoveTableCaption(value) => value.apply(doc, codec, document, stamp),
            Self::SetDocumentTitle(value) => value.apply(doc, codec, document, stamp, ordinal),
        }
    }
}

fn prepare_field(doc: &LoroDoc, block: &str, field: &str) -> Result<(), Error> {
    super::model::metadata(doc, block)?
        .ensure_mergeable_map("effects")?
        .ensure_mergeable_map(field)?;
    Ok(())
}
