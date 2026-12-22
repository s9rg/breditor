//! Whole-document clipboard replacement for every selection family. Flow and deletion use the
//! original commands. A V6 paste can append a carried-note command to the same history group.
use super::{
    Command, PendingFormatsUpdate, RichReplica, SelectionUpdate, SharedObservation,
    actions::{DeleteBlock, PasteBlocks},
    paste_document_clipboard::MAX_DOCUMENT_CLIPBOARD_REQUEST_BYTES,
};
use crate::{Error, register::Stamp};
use breditor_core::{
    codec::RichClipboardJsonCodec,
    rich_content::{
        CausalStamp, ChangeId, ReplicaId, RichClipboardNamespace, RichDocumentClipboardPlan,
    },
};
use serde::Deserialize;
use serde_json::Value;
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Record {
    clipboard_json: String,
    prefix: String,
}
/// One group carries at most 64 steps; fresh roots are pasted in chunks of at most 64 nodes.
const MAX_STEPS: usize = 64;
const MAX_PASTED_BLOCKS: usize = 64;
impl RichReplica {
    /// Replace the whole document with native text/flow/grid as one writer-local Undo group,
    /// whatever the current selection: no document selection is required or created. Fresh
    /// identities come from the same native whole-document plan as the document-family paste
    /// (`RichDocumentClipboardPlan`), lowered to ordinary `PasteBlocks` births before the first
    /// observed root and `DeleteBlock` visibility edits of every observed root. The result is a
    /// collapsed caret at the insertion end; Undo restores this writer's observed content and the
    /// previous text/node/grid selection. The host namespace stays permanently consumed.
    /// # Errors
    /// Stale/read-only guards precede parsing; request JSON, clipboard/schema admission, reused or
    /// historical IDs, the 64-step group budget (observed roots plus 64-node paste chunks) and
    /// exact replay failures retain content, UI, pending formats, both stacks and observation.
    pub fn replace_document_clipboard_namespace_json_guarded(
        &mut self,
        observation: &SharedObservation,
        input: &str,
    ) -> Result<bool, Error> {
        self.check(observation)?;
        self.require_writable()?;
        if input.len() > MAX_DOCUMENT_CLIPBOARD_REQUEST_BYTES {
            return Err(Error::Limit("document clipboard request bytes"));
        }
        let r: Record = serde_json::from_str(input)?;
        crate::identity::validate_id(&r.prefix)?;
        let context = super::paragraphs::context(&self.codec);
        let clipboard = RichClipboardJsonCodec::new(context.clone())
            .decode(&r.clipboard_json)
            .map_err(|error| crate::limit_or_contract(&error, "document clipboard admission"))?;
        let (lamport, writer, counter) = Stamp::next(&self.doc)?.words();
        let clock = CausalStamp::new(
            lamport,
            ChangeId::new(
                ReplicaId::try_new(writer)
                    .map_err(|_| Error::Contract("document replacement author"))?,
                u64::from(counter),
            ),
        );
        let mut ids = RichClipboardNamespace::with_stamp(&r.prefix, clock)
            .map_err(|_| Error::Contract("document replacement namespace"))?;
        let (clipboard, carried) = self.split_clipboard_notes(&clipboard, &mut ids)?;
        let plan =
            RichDocumentClipboardPlan::capture(&context, &self.document, &clipboard, &mut ids)
                .map_err(|_| Error::Contract("document clipboard native plan"))?;
        let mut nodes = root_children(&self.codec.encode(plan.document().document()))?;
        nodes.retain(|node| node["type"] != "breditor/notes");
        let old = root_children(&self.codec.encode(self.document.document()))?;
        let removed = old
            .iter()
            .map(super::creation::block)
            .filter_map(|result| match result {
                Ok(id) if id.starts_with(super::model::VIRTUAL_PREFIX) => None,
                Ok(id) => Some(Ok(id.to_owned())),
                Err(e) => Some(Err(e)),
            })
            .collect::<Result<Vec<_>, Error>>()?;
        let chunks = nodes.chunks(MAX_PASTED_BLOCKS);
        if chunks.len() + removed.len() + usize::from(carried.is_some()) > MAX_STEPS {
            return Err(Error::Limit("document replacement steps"));
        }
        let before = removed.first().cloned();
        let mut commands: Vec<Command> = chunks
            .map(|chunk| {
                Command::PasteBlocks(PasteBlocks {
                    parent: None,
                    before: before.clone(),
                    nodes: chunk.to_vec(),
                })
            })
            .collect();
        commands
            .extend(removed.into_iter().map(|block| Command::DeleteBlock(DeleteBlock { block })));
        commands.extend(carried.map(Command::PasteCarriedNotes));
        let point = super::atom_edit::selection(
            &breditor_core::rich_content::RichSelectionKind::TextRange {
                anchor: plan.insertion_end().clone(),
                focus: plan.insertion_end().clone(),
            },
        )?;
        self.apply_with_state_inner(
            commands,
            SelectionUpdate::Set(Some(point)),
            PendingFormatsUpdate::Set(None),
            None,
            Some(plan.document()),
        )
    }
}
fn root_children<E>(encoded: &Result<String, E>) -> Result<Vec<Value>, Error> {
    let raw: Value = serde_json::from_str(
        encoded.as_ref().map_err(|_| Error::Contract("document replacement export"))?,
    )?;
    raw["root"]["children"].as_array().cloned().ok_or(Error::Contract("document replacement root"))
}
