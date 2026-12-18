//! Schema-bound inline clipboard paste uses native general planning and exact selective history.
use super::{
    ClipboardNamespace, RichReplica, SharedObservation, actions::PasteCarriedNotes,
    replace_general_selection_text::GeneralInput, selection::Selection,
};
use crate::Error;
use breditor_core::{
    codec::RichClipboardJsonCodec,
    rich_content::{BlockId, RichClipboardFragment, actions::RichGeneralRangePlan},
};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Record {
    selection: Selection,
    clipboard_json: String,
    prefix: String,
}
impl RichReplica {
    /// Decode a closed clipboard request only after the exact guard, mode and write checks.
    /// The clipboard remains opaque to hosts; Rust proves its schema, kind and literal styles.
    /// # Errors
    /// Stale/read-only/disabled reject before parsing. Malformed content, wrong kinds,
    /// reused floors or final admission failures publish no partial history or UI.
    pub fn paste_general_inline_clipboard_namespace_json_guarded(
        &mut self,
        observation: &SharedObservation,
        input: &str,
    ) -> Result<bool, Error> {
        super::general_range_input_json::authorize(self, observation)?;
        let r: Record = super::general_range_input_json::decode(input)?;
        let context = super::paragraphs::context(&self.codec);
        let clipboard =
            RichClipboardJsonCodec::new(context.clone()).decode(&r.clipboard_json).map_err(
                |error| crate::limit_or_contract(&error, "general inline clipboard admission"),
            )?;
        let (clipboard, notes) =
            self.split_clipboard_notes(&clipboard, &mut ClipboardNamespace::try_new(&r.prefix)?)?;
        let inserted = clipboard
            .text_fragment(&context)
            .map_err(|_| Error::Contract("general inline clipboard kind"))?;
        let plan = RichGeneralRangePlan::capture(
            &self.document,
            &r.selection.admit(&self.document)?,
            &inserted,
        )
        .map_err(|_| Error::Contract("general inline clipboard plan"))?;
        let empty = breditor_core::rich_content::allocate_general_range_paragraphs(
            &r.prefix,
            plan.empty_blocks().len(),
        )
        .map_err(|_| Error::Contract("general inline clipboard namespace"))?;
        self.paste_admitted_general_inline(observation, &r.selection, &clipboard, &empty, notes)
    }
    /// Paste an admitted inline fragment at a proved general target, preserving actual before-UI.
    /// # Errors
    /// Wrong guard/mode/policy/schema/kind, invalid IDs or resource failures reject atomically.
    pub fn paste_general_inline_clipboard_guarded(
        &mut self,
        observation: &SharedObservation,
        target: &Selection,
        clipboard: &RichClipboardFragment,
        empty: &[BlockId],
    ) -> Result<bool, Error> {
        super::general_range_input_json::authorize(self, observation)?;
        let mut allocator = self.internal_note_namespace()?;
        let (clipboard, notes) = self.split_clipboard_notes(clipboard, &mut allocator)?;
        self.paste_admitted_general_inline(observation, target, &clipboard, empty, notes)
    }

    fn paste_admitted_general_inline(
        &mut self,
        observation: &SharedObservation,
        target: &Selection,
        clipboard: &RichClipboardFragment,
        empty: &[BlockId],
        notes: Option<PasteCarriedNotes>,
    ) -> Result<bool, Error> {
        let inserted = clipboard
            .text_fragment(&super::paragraphs::context(&self.codec))
            .map_err(|_| Error::Contract("general inline clipboard kind/schema"))?;
        // V6 inline exceptions: a paste at or inside a named span joins it, like typing.
        let inserted = match (self.restricted.as_deref(), target) {
            (Some(policy), Selection::TextRange { anchor, focus }) => {
                let (start, _) = super::range_plan::ordered(&self.document, anchor, focus)?;
                match (
                    BlockId::try_new(&start.block),
                    breditor_core::position::TextOffset::try_new(u64::from(start.offset)),
                ) {
                    (Ok(block), Ok(offset)) => {
                        policy.join_range_at(&self.document, &block, offset, &inserted)
                    }
                    _ => inserted,
                }
            }
            _ => inserted,
        };
        self.replace_general_range_input(
            observation,
            &inserted,
            empty,
            GeneralInput { target, typing: None, pending: None, notes },
        )
    }
}
