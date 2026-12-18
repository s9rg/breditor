//! Closed target checks of the shared V4 structure commands (sections, page breaks and
//! table captions). Final shape admission is the frozen core action on the staged owner.
use super::{Command, paragraphs::id, protocol::Protocol, target_kinds::TargetKinds};
use crate::Error;
use breditor_core::rich_content::RichDocument;

/// `Ok(false)` for every other command.
#[allow(clippy::too_many_lines)] // One closed target arm per structure command.
pub(super) fn validate(
    protocol: Protocol,
    command: &Command,
    document: &RichDocument,
    declared: &TargetKinds,
) -> Result<bool, Error> {
    let kind = |block: &str| declared.kind(document, &id(block)?);
    let require = |block: &str, expected: &str| -> Result<(), Error> {
        if kind(block)? == expected {
            Ok(())
        } else {
            Err(Error::Contract("shared V4 structure target kind"))
        }
    };
    let v4 = || {
        if protocol.v4() {
            Ok(())
        } else {
            Err(Error::Contract("shared V4 structure command requires model 14"))
        }
    };
    let gate = |enabled: bool, message: &'static str| {
        if enabled { Ok(()) } else { Err(Error::Contract(message)) }
    };
    match command {
        Command::WrapDetails(value) => {
            v4()?;
            kind(&value.first)?;
            kind(&value.last)?;
        }
        Command::UnwrapDetails(value) => {
            v4()?;
            require(&value.wrapper, "breditor/details")?;
        }
        Command::InsertPageBreak(value) => {
            v4()?;
            if let Some(before) = &value.before {
                kind(before)?;
            }
        }
        Command::DeletePageBreak(value) => {
            v4()?;
            require(&value.block, "breditor/page-break")?;
        }
        Command::InsertTableOfContents(value) => {
            gate(protocol.document_title(), "shared contents block requires model 16")?;
            if let Some(before) = &value.before {
                kind(before)?;
            }
        }
        Command::InsertEmbed(value) => {
            gate(protocol.document_title(), "shared embed requires model 16")?;
            if let Some(parent) = &value.parent {
                kind(parent)?;
            }
            if let Some(before) = &value.before {
                kind(before)?;
            }
        }
        Command::SetEmbed(value) => {
            gate(protocol.document_title(), "shared embed requires model 16")?;
            require(&value.block, "breditor/embed")?;
        }
        Command::DeleteEmbed(value) => {
            gate(protocol.document_title(), "shared embed requires model 16")?;
            require(&value.block, "breditor/embed")?;
        }
        Command::InsertCustomBlock(_)
        | Command::SetCustomBlock(_)
        | Command::DeleteCustomBlock(_) => custom_block(protocol, command, document, declared)?,
        Command::DeleteTableOfContents(value) => {
            gate(protocol.document_title(), "shared contents block requires model 16")?;
            require(&value.block, "breditor/table-of-contents")?;
        }
        Command::InsertHtmlComment(value) => {
            gate(protocol.html_comments(), "shared HTML comment requires model 16")?;
            if let Some(parent) = &value.parent {
                kind(parent)?;
            }
            if let Some(before) = &value.before {
                kind(before)?;
            }
        }
        Command::SetHtmlCommentText(value) => {
            gate(protocol.html_comments(), "shared HTML comment requires model 16")?;
            require(&value.block, "breditor/html-comment")?;
        }
        Command::DeleteHtmlComment(value) => {
            gate(protocol.html_comments(), "shared HTML comment requires model 16")?;
            require(&value.block, "breditor/html-comment")?;
        }
        Command::WrapHtmlBlock(value) => {
            gate(protocol.general_html(), "shared General HTML requires model 16")?;
            kind(&value.first)?;
            kind(&value.last)?;
        }
        Command::UnwrapHtmlBlock(value) => {
            gate(protocol.general_html(), "shared General HTML requires model 16")?;
            require(&value.wrapper, "breditor/html-block")?;
        }
        Command::SetHtmlAttributes(value) => {
            gate(protocol.general_html(), "shared General HTML requires model 16")?;
            kind(&value.block)?;
        }
        Command::InsertNote(value) => {
            gate(protocol.notes(), "shared notes require model 16")?;
            kind(&value.block)?;
        }
        Command::RemoveNote(_) | Command::ConvertNote(_) => {
            gate(protocol.notes(), "shared notes require model 16")?;
        }
        // The planner refuses every owner without the opt-in cross-reference grammar.
        Command::UpdateCrossReferences(_) => {
            gate(protocol.templates(), "shared cross-references require model 16")?;
        }
        Command::WrapTemplateSlot(value) => {
            gate(protocol.templates(), "shared template slots require model 16")?;
            kind(&value.first)?;
            kind(&value.last)?;
        }
        Command::UnwrapTemplateSlot(value) => {
            gate(protocol.templates(), "shared template slots require model 16")?;
            require(&value.slot, "breditor/template-slot")?;
        }
        Command::SetTemplateSlot(value) => {
            gate(protocol.templates(), "shared template slots require model 16")?;
            require(&value.slot, "breditor/template-slot")?;
        }
        Command::AddTableCaption(value) => {
            v4()?;
            require(&value.block, "breditor/table")?;
        }
        Command::RemoveTableCaption(value) => {
            v4()?;
            require(&value.block, "breditor/table")?;
        }
        Command::SetDocumentTitle(_) => {
            gate(protocol.document_title(), "shared document title requires model 16")?;
        }
        Command::SetPageRunningContent(_) => {
            gate(protocol.page_running(), "shared page running content requires model 16")?;
        }
        _ => return Ok(false),
    }
    Ok(true)
}

/// V6 slice 15: custom block commands need model 16; anchors and targets are checked like embeds.
fn custom_block(
    protocol: Protocol,
    command: &Command,
    document: &RichDocument,
    declared: &TargetKinds,
) -> Result<(), Error> {
    if !protocol.document_title() {
        return Err(Error::Contract("shared custom block requires model 16"));
    }
    let target = match command {
        Command::InsertCustomBlock(value) => {
            for anchor in [&value.parent, &value.before].into_iter().flatten() {
                declared.kind(document, &id(anchor)?)?;
            }
            return Ok(());
        }
        Command::SetCustomBlock(value) => &value.block,
        Command::DeleteCustomBlock(value) => &value.block,
        _ => return Ok(()),
    };
    if declared.kind(document, &id(target)?)? == "breditor/custom-block" {
        Ok(())
    } else {
        Err(Error::Contract("shared V4 structure target kind"))
    }
}
