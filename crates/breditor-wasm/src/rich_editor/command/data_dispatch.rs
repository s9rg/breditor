//! Routing only; each rich action's parsing and implementation lives in its own file.
use super::CommandTag;
use crate::BreditorError;
use breditor_core::rich_content::{RichLocalOutcome, RichLocalSession, RichLocalSnapshot};
#[allow(clippy::too_many_lines)] // One arm per command tag keeps dispatch auditable.
pub(super) fn execute(
    tag: CommandTag,
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    match tag {
        CommandTag::NavigateFlow => super::navigate_flow::execute(owner, observation, input),
        CommandTag::NavigateFlowWithGaps => super::gap::navigate(owner, observation, input),
        CommandTag::InsertTextAtGap => super::gap::insert_text(owner, observation, input),
        CommandTag::PasteTextClipboardAtGap => super::gap::paste_text(owner, observation, input),
        CommandTag::InsertTypingTextAtGap => {
            super::gap::insert_typing_text(owner, observation, input)
        }
        CommandTag::SelectGapNeighbour => super::gap::select_neighbour(owner, observation, input),
        CommandTag::InsertParagraphAdjacent => {
            super::insert_paragraph_adjacent::execute(owner, observation, input)
        }
        CommandTag::InsertTypingText => {
            super::insert_typing_text::execute(owner, observation, input)
        }
        CommandTag::DeleteTypingRange => {
            super::delete_typing_range::execute(owner, observation, input)
        }
        CommandTag::IndentTaskItems => super::indent_task_items::execute(owner, observation, input),
        CommandTag::OutdentTaskItems => {
            super::outdent_task_items::execute(owner, observation, input)
        }
        CommandTag::ExitTaskItem => super::exit_task_item::execute(owner, observation, input),
        CommandTag::SplitTaskItem => super::split_task_item::execute(owner, observation, input),
        CommandTag::JoinTaskItems => super::join_task_items::execute(owner, observation, input),
        CommandTag::SetCodeBlock => super::set_code_block::execute(owner, observation, input),
        CommandTag::SetCodeLanguage => super::set_code_language::execute(owner, observation, input),
        CommandTag::ExitCodeBlock => super::exit_code_block::execute(owner, observation, input),
        CommandTag::SetTaskChecked => super::set_task_checked::execute(owner, observation, input),
        CommandTag::WrapBlockquote => super::wrap_blockquote::execute(owner, observation, input),
        CommandTag::UnwrapBlockquote => {
            super::unwrap_blockquote::execute(owner, observation, input)
        }
        CommandTag::WrapTaskList => super::wrap_task_list::execute(owner, observation, input),
        CommandTag::UnwrapTaskList => super::unwrap_task_list::execute(owner, observation, input),
        CommandTag::InsertHorizontalRule => {
            super::insert_horizontal_rule::execute(owner, observation, input)
        }
        CommandTag::DeleteHorizontalRule => {
            super::delete_horizontal_rule::execute(owner, observation, input)
        }
        CommandTag::InsertParagraph => super::insert_paragraph::execute(owner, observation, input),
        CommandTag::PasteFlowAtText => {
            super::paste_flow_at_text::execute(owner, observation, input)
        }
        CommandTag::ReplaceTextRange => {
            super::replace_text_range::execute(owner, observation, input)
        }
        CommandTag::PasteInlineClipboard => {
            super::paste_inline_clipboard::execute(owner, observation, input)
        }
        CommandTag::PasteFlowClipboard => {
            super::paste_flow_clipboard::execute(owner, observation, input)
        }
        CommandTag::PasteGridClipboard => {
            super::paste_grid_clipboard::execute(owner, observation, input)
        }
        CommandTag::InsertTable => super::insert_table::execute(owner, observation, input),
        CommandTag::InsertImage => super::insert_image::execute(owner, observation, input),
        CommandTag::DeleteTable => super::delete_table::execute(owner, observation, input),
        CommandTag::DeleteImage => super::delete_image::execute(owner, observation, input),
        CommandTag::InsertTableRow => super::insert_table_row::execute(owner, observation, input),
        CommandTag::DeleteTableRow => super::delete_table_row::execute(owner, observation, input),
        CommandTag::DeleteTableColumn => {
            super::delete_table_column::execute(owner, observation, input)
        }
        CommandTag::MoveBlock => super::move_block::execute(owner, observation, input),
        CommandTag::DropText => super::drop_text::execute(owner, observation, input),
        CommandTag::DropGeneralText => super::drop_general_text::execute(owner, observation, input),
        CommandTag::DropTextAtGap => super::drop_text_at_gap::execute(owner, observation, input),
        CommandTag::MoveTableRow => super::move_table_row::execute(owner, observation, input),
        CommandTag::MoveTableColumn => super::move_table_column::execute(owner, observation, input),
        CommandTag::ResizeTableColumn => {
            super::resize_table_column::execute(owner, observation, input)
        }
        CommandTag::SplitTableCell => super::split_table_cell::execute(owner, observation, input),
        CommandTag::ReplaceImage => super::replace_image::execute(owner, observation, input),
        CommandTag::SetImageAlt => super::set_image_alt::execute(owner, observation, input),
        CommandTag::ResizeImage => super::resize_image::execute(owner, observation, input),
        CommandTag::SetImageCaption => super::set_image_caption::execute(owner, observation, input),
        CommandTag::SetTableHeader => super::set_table_header::execute(owner, observation, input),
        CommandTag::InsertBlocks => super::insert_blocks::execute(owner, observation, input),
        CommandTag::InsertTableColumn => {
            super::insert_table_column::execute(owner, observation, input)
        }
        CommandTag::MergeTableCells => super::merge_table_cells::execute(owner, observation, input),
        CommandTag::ClearTableCells => super::clear_table_cells::execute(owner, observation, input),
        CommandTag::NavigateGrid => super::navigate_grid::execute(owner, observation, input),
        CommandTag::WrapList => super::wrap_list::execute(owner, observation, input),
        CommandTag::UnwrapList => super::unwrap_list::execute(owner, observation, input),
        CommandTag::SetListKind => super::set_list_kind::execute(owner, observation, input),
        CommandTag::OutdentListItems => {
            super::outdent_list_items::execute(owner, observation, input)
        }
        CommandTag::JoinTextBlocks => super::join_text_blocks::execute(owner, observation, input),
        CommandTag::JoinListItems => super::join_list_items::execute(owner, observation, input),
        CommandTag::ReplaceBlocks => super::replace_blocks::execute(owner, observation, input),
        CommandTag::IndentListItems => super::indent_list_items::execute(owner, observation, input),
        CommandTag::InsertFormattedText => {
            super::insert_formatted_text::execute(owner, observation, input)
        }
        CommandTag::SetInlineFormat => super::set_inline_format::execute(owner, observation, input),
        CommandTag::ChangeInlineFormats => {
            super::change_inline_formats::execute(owner, observation, input)
        }
        CommandTag::SplitTextBlock => super::split_text_block::execute(owner, observation, input),
        CommandTag::SplitListItem => super::split_list_item::execute(owner, observation, input),
        CommandTag::ChangeSelectionCase => {
            super::change_selection_case::execute(owner, observation, input)
        }
        CommandTag::SplitListItemBlock => {
            super::split_list_item_block::execute(owner, observation, input)
        }
        _ => candidate_v4(tag, owner, observation, input),
    }
}
/// Rich V4 commands; each decoder refuses a non-V4 context itself.
fn candidate_v4(
    tag: CommandTag,
    owner: &mut RichLocalSession,
    observation: &RichLocalSnapshot,
    input: &str,
) -> Result<RichLocalOutcome, BreditorError> {
    match tag {
        CommandTag::SetListNumbering => super::list_numbering::execute(owner, observation, input),
        CommandTag::SetBulletStyle => {
            super::list_numbering::execute_bullet_style(owner, observation, input)
        }
        CommandTag::SetListItemValue => {
            super::list_numbering::execute_item_value(owner, observation, input)
        }
        CommandTag::SetTextLanguage => super::set_text_language::execute(owner, observation, input),
        CommandTag::SetTextDirection => {
            super::set_text_direction::execute(owner, observation, input)
        }
        CommandTag::SetBookmarkAnchor => {
            super::set_bookmark_anchor::execute(owner, observation, input)
        }
        CommandTag::SetTableCellPresentation => {
            super::table_presentation::cells(owner, observation, input)
        }
        CommandTag::SetTablePresentation => {
            super::table_presentation::table(owner, observation, input)
        }
        CommandTag::SetTableRole => super::table_role::execute(owner, observation, input),
        CommandTag::SetImageLink => super::set_image_link::execute(owner, observation, input),
        CommandTag::SetImageLayout => super::image_layout::execute(owner, observation, input),
        CommandTag::SetPageRunningContent => {
            super::page_running::execute(owner, observation, input)
        }
        CommandTag::WrapDetails => super::details::wrap(owner, observation, input),
        CommandTag::UnwrapDetails => super::details::unwrap(owner, observation, input),
        CommandTag::SetDetailsOpen => super::details::set_open(owner, observation, input),
        CommandTag::EnterDetailsBody => super::details::enter_body(owner, observation, input),
        CommandTag::SetDocumentTitle => super::document_title::set(owner, observation, input),
        CommandTag::EnterDocumentBody => {
            super::document_title::enter_body(owner, observation, input)
        }
        CommandTag::PasteDocumentTitle => super::document_title::paste(owner, observation, input),
        CommandTag::InsertMention => super::insert_mention::execute(owner, observation, input),
        CommandTag::InsertInlineMath => {
            super::insert_inline_math::execute(owner, observation, input)
        }
        CommandTag::AddTableCaption => super::table_caption::add(owner, observation, input),
        CommandTag::RemoveTableCaption => super::table_caption::remove(owner, observation, input),
        CommandTag::InsertPageBreak => super::page_break::insert(owner, observation, input),
        CommandTag::DeletePageBreak => super::page_break::delete(owner, observation, input),
        CommandTag::InsertTableOfContents => {
            super::table_of_contents::insert(owner, observation, input)
        }
        CommandTag::InsertEmbed => super::embed::insert(owner, observation, input),
        CommandTag::SetEmbed => super::embed::set(owner, observation, input),
        CommandTag::DeleteEmbed => super::embed::delete(owner, observation, input),
        CommandTag::InsertWhiteboard => super::whiteboard::insert(owner, observation, input),
        CommandTag::DeleteWhiteboard => super::whiteboard::delete(owner, observation, input),
        CommandTag::SetWhiteboard
        | CommandTag::AddWhiteboardObjects
        | CommandTag::UpdateWhiteboardObjects
        | CommandTag::DeleteWhiteboardObjects
        | CommandTag::SetWhiteboardObjectText => {
            super::whiteboard::edit(tag, owner, observation, input)
        }
        CommandTag::InsertCustomBlock => super::custom_block::insert(owner, observation, input),
        CommandTag::SetCustomBlock => super::custom_block::set(owner, observation, input),
        CommandTag::DeleteCustomBlock => super::custom_block::delete(owner, observation, input),
        CommandTag::DeleteTableOfContents => {
            super::table_of_contents::delete(owner, observation, input)
        }
        CommandTag::InsertHtmlComment => super::html_comment::insert(owner, observation, input),
        CommandTag::SetHtmlCommentText => super::html_comment::set(owner, observation, input),
        CommandTag::DeleteHtmlComment => super::html_comment::delete(owner, observation, input),
        CommandTag::SetHtmlAttributes => {
            super::general_html::set_attributes(owner, observation, input)
        }
        CommandTag::WrapHtmlBlock => super::general_html::wrap(owner, observation, input),
        CommandTag::UnwrapHtmlBlock => super::general_html::unwrap(owner, observation, input),
        CommandTag::SetHtmlInline => super::general_html::set_inline(owner, observation, input),
        CommandTag::InsertNote => super::notes::insert(owner, observation, input),
        CommandTag::RemoveNote => super::notes::remove(owner, observation, input),
        CommandTag::ConvertNote => super::notes::convert(owner, observation, input),
        CommandTag::InsertCrossReference => {
            super::cross_references::write(owner, observation, input, false)
        }
        CommandTag::SetCrossReference => {
            super::cross_references::write(owner, observation, input, true)
        }
        CommandTag::InsertMergeField => super::templates::insert_field(owner, observation, input),
        CommandTag::SetMergeField => super::templates::set_field(owner, observation, input),
        CommandTag::WrapTemplateSlot => super::templates::wrap(owner, observation, input),
        CommandTag::SetTemplateSlot => super::templates::set(owner, observation, input),
        CommandTag::UnwrapTemplateSlot => super::templates::unwrap(owner, observation, input),
        CommandTag::SetBookmark => super::bookmark::set(owner, observation, input),
        CommandTag::RenameBookmark => super::bookmark::rename(owner, observation, input),
        _ => Err(super::invalid()),
    }
}
