//! Frozen Rust-derived shared read view; no DOM paths are stored as durable selection identities.
use super::{
    RichReplica,
    selection::{CellTarget, SelectionOutcome},
};
use crate::Error;
use breditor_core::rich_content::ResolvedRichSelection;
use serde_json::json;

impl RichReplica {
    /// Immutable binding for the opt-in browser coordinator, independent of live observations.
    #[must_use]
    pub fn descriptor_json(&self) -> String {
        let mut descriptor = json!({"format":"breditor/shared-rich-owner","abiVersion":1,"modelVersion":self.model_version(),"journalVersion":self.journal_version(),
            "schema":{"name":self.codec.schema().id().name().as_str(),"version":self.codec.schema().id().version().get()},"schemaFingerprint":self.codec.schema().fingerprint().to_string()});
        self.protocol.describe(&mut descriptor);
        if self.cross_reference_version() != 0 {
            descriptor["crossReferenceVersion"] = json!(self.cross_reference_version());
        }
        descriptor.to_string()
    }
    /// Whether this owner's schema is an opt-in V6 cross-reference grammar (slice 20).
    #[must_use]
    pub fn supports_cross_references(&self) -> bool {
        self.codec.schema().supports_rich_cross_references()
    }
    /// 1 for `headings-v1`, 2 for `targets-v1` (every target and display), 0 for neither.
    #[must_use]
    pub fn cross_reference_version(&self) -> u8 {
        match self.codec.schema().rich_cross_reference_grammar() {
            Some(breditor_core::rich_content::RichCrossReferenceGrammar::Headings) => 1,
            Some(breditor_core::rich_content::RichCrossReferenceGrammar::Targets) => 2,
            None => 0,
        }
    }
    /// Exact typed inline declarations of this owner's schema (the profile's catalog), so a
    /// browser owner can report optional extension capabilities such as ruby. Grants no authority.
    #[must_use]
    pub fn inline_catalog_json(&self) -> String {
        breditor_core::codec::encode_inline_format_catalog(self.codec.schema())
    }
    /// Read content, causal/version strings, selection, pending formats and original core geometry.
    /// # Errors
    /// Read admission/serialization failure has no shared or local mutation.
    pub fn view_json(&self) -> Result<String, Error> {
        if self.document_selected() {
            return Err(Error::Contract("use document selection view family"));
        }
        self.encode_view(false)
    }
    /// Read the explicitly selected extended view family without changing owner state.
    /// # Errors
    /// Wrong family, invalid UI or read/serialization failures reject without publication.
    pub fn document_view_json(&self) -> Result<String, Error> {
        if !self.document_selection_enabled() {
            return Err(Error::Contract("document view family required"));
        }
        self.encode_view(true)
    }
    fn encode_view(&self, document_scope: bool) -> Result<String, Error> {
        let selection = self.selection_for_mapping()?;
        let resolved = selection
            .as_ref()
            .map(|selection| {
                selection
                    .admit(&self.document)?
                    .resolve(&self.document)
                    .map_err(|_| Error::Contract("shared view selection"))
            })
            .transpose()?;
        let grid = match resolved {
            Some(ResolvedRichSelection::Grid(grid)) => Some(
                json!({"cells":grid.cells().iter().map(CellTarget::from_core).collect::<Vec<_>>(),"masters":grid.masters().iter().map(CellTarget::from_core).collect::<Vec<_>>()}),
            ),
            _ => None,
        };
        let mut tables = vec![];
        for id in self.document.table_ids() {
            let table = self
                .document
                .table(id)
                .map_err(|_| Error::Contract("shared view table"))?
                .ok_or(Error::Contract("shared view table"))?;
            let cells=table.geometry().cells().iter().map(|cell|json!({"base":CellTarget::from_core(cell.base()),"master":CellTarget::from_core(cell.master()),"rowSpan":cell.row_span(),"columnSpan":cell.column_span(),"sources":cell.source_cells().iter().map(CellTarget::from_core).collect::<Vec<_>>()})).collect::<Vec<_>>();
            tables.push(json!({"id":id.as_str(),"hidden":table.geometry().is_hidden(),"rows":table.rows().iter().map(breditor_core::rich_content::RowId::as_str).collect::<Vec<_>>(),"columns":table.columns().iter().map(|value|json!({"id":value.id().as_str(),"width":value.width()})).collect::<Vec<_>>(),"cells":cells}));
        }
        let mut view = json!({"format":if document_scope{"breditor/shared-document-view"}else{"breditor/shared-rich-view"},"formatVersion":1,"documentJson":self.canonical,"revision":self.journal.publication,"causalVersion":self.causal_version(),"selection":if self.document_selected(){json!({"kind":"document"})}else{serde_json::to_value(selection)?},
            "selectionOutcome":self.journal.ui.outcome,"pendingFormatsJson":self.pending_formats().map(serde_json::to_string).transpose()?,"undoDepth":self.undo_count(),"redoDepth":self.redo_count(),"historyCapacity":1000,"tables":tables,"grid":grid});
        if self.read_only {
            view["readOnly"] = json!(true);
        }
        // Present only under a live host policy, so default view bytes stay unchanged.
        if let Some(policy) = &self.restricted {
            let editable = policy
                .regions(&self.document)
                .into_iter()
                .map(|region| region.block.as_str().to_owned())
                .collect::<Vec<_>>();
            view["restricted"] = json!({"editable":editable,"selectionEditable":self.restricted_selection_editable()?});
            // V6 inline exceptions: named range ids, only when the policy names any.
            if policy.ranges().len() > 0 {
                view["restricted"]["ranges"] = json!(
                    policy
                        .ranges()
                        .map(breditor_core::rich_content::RangeId::as_str)
                        .collect::<Vec<_>>()
                );
            }
        }
        if document_scope {
            view["selectionEditing"] = json!("document-v1");
        }
        if self.general_ranges_enabled() {
            view["rangeEditing"] = json!("general-v1");
        }
        if self.typing_history_enabled() {
            view["historyGrouping"] = json!("typing-v1");
            view["historyStepCount"] = json!(self.history_step_count());
        }
        if self.reviewed_history_enabled() {
            view["historyPolicy"] = json!("reviewed-v1");
            view["historyStepCount"] = json!(self.history_step_count());
        }
        if let Some(revision) = &self.read_only_revision {
            view["readOnlyRevision"] = json!(revision);
        }
        Ok(view.to_string())
    }
    /// Last explicit selection mapping result, independent of shared content mutation.
    #[must_use]
    pub fn selection_outcome(&self) -> SelectionOutcome {
        self.journal.ui.outcome
    }
}
