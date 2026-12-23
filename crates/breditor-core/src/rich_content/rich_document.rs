//! Typed stable-ID directory over the existing immutable validated AST.

use std::{collections::BTreeMap, sync::Arc};

use thiserror::Error;

use crate::{
    document::{Document, ElementNode, NodeRef},
    position::{NodePath, NodePathCursor},
    schema::{CompiledSchema, DocumentLimits, ValidationReport},
};

use super::{
    BlockId, CellId, DocumentId, ImageBinding, ImageId, RichTableView, RowId, TableId,
    actions::RichActionError, ast_properties,
};

/// Admission/read failure without leaking document text or asset credentials.
#[derive(Debug, Error)]
pub enum RichDocumentError {
    /// The schema is not the exact separately compiled rich profile.
    #[error("a sealed rich-content schema is required")]
    UnsupportedSchema,
    /// Durable selector or fingerprint differs; no reinterpretation is attempted.
    #[error("document and rich schema durable bindings differ")]
    SchemaBinding,
    /// Complete revalidation under the active host limits failed.
    #[error(transparent)]
    Validation(#[from] ValidationReport),
    /// An internal typed-read invariant failed; payloads are never included.
    #[error("rich AST invariant failed: {0}")]
    Invariant(&'static str),
}

/// Rich-document view with a snapshot-local stable-content-ID directory.
///
/// The immutable [`Document`] remains the single AST; this value adds indices,
/// not another content store. IDs survive reordering, but returned [`NodePath`]
/// values belong only to this snapshot. Text-only branch rewrites can share
/// the directory when the new snapshot retains every indexed path.
#[derive(Clone, Debug)]
pub struct RichDocument {
    document: Document,
    id: DocumentId,
    directory: Arc<IdentityDirectory>,
}

#[derive(Debug, Default)]
struct IdentityDirectory {
    blocks: BTreeMap<BlockId, NodePath>,
    tables: BTreeMap<TableId, NodePath>,
    images: BTreeMap<ImageId, NodePath>,
    cells: BTreeMap<CellId, NodePath>,
}

impl RichDocument {
    /// Admit an already decoded immutable AST and build its typed directory.
    ///
    /// Matching durable identity is necessary but not sufficient: a different
    /// compiled proof or host resource policy triggers complete revalidation.
    /// The generic fingerprint-bearing document codec can carry research AST
    /// fixtures; this does not define a public rich session or sync wire family.
    ///
    /// # Errors
    /// Rejects non-rich schemas, mismatched bindings, host-limit violations or
    /// inconsistent internal identity/shape invariants. No partial view escapes.
    pub fn try_admit(
        schema: &CompiledSchema,
        document: Document,
        limits: &DocumentLimits,
    ) -> Result<Self, RichDocumentError> {
        if !schema.is_rich_content_profile() {
            return Err(RichDocumentError::UnsupportedSchema);
        }
        if document.schema() != schema.id() || document.schema_fingerprint() != schema.fingerprint()
        {
            return Err(RichDocumentError::SchemaBinding);
        }
        let document = if document.is_proven_for(schema, limits) {
            document
        } else {
            document.try_revalidate(schema, limits)?
        };
        let root =
            document.root().as_element().ok_or(RichDocumentError::Invariant("root element"))?;
        let id = DocumentId::try_new(
            ast_properties::string(root, "document-id").map_err(RichDocumentError::Invariant)?,
        )
        .map_err(|_| RichDocumentError::Invariant("document identity"))?;
        let mut directory = IdentityDirectory::default();
        // Share immutable node references while constructing indices; no full
        // AST copy is made, and the prior proof bounds this recursive walk.
        directory.index(document.root(), &mut NodePathCursor::default(), None, None)?;
        Ok(Self { document, id, directory: Arc::new(directory) })
    }

    pub(super) fn try_replace_branch(
        &self,
        schema: &CompiledSchema,
        limits: &DocumentLimits,
        path: &NodePath,
        replacement: &NodeRef,
    ) -> Result<Self, RichActionError> {
        if let Some(document) = replacement
            .as_element()
            .and_then(|element| {
                self.document.try_replace_plain_cell_text(schema, limits, path, element)
            })
            .or_else(|| {
                self.document.try_replace_root_paragraph_runs(schema, limits, path, replacement)
            })
        {
            return Ok(Self {
                document,
                id: self.id.clone(),
                directory: Arc::clone(&self.directory),
            });
        }
        let (root, previous) = replace_branch(self.document.root(), path.as_slice(), replacement)?;
        let document = Document::try_new(schema, root, limits)?;
        // The persistent rewrite keeps ancestor metadata and sibling positions.
        // Neither side of a text-only leaf replacement contains indexed descendants.
        if self.document.is_proven_for(schema, limits)
            && replacement.as_element().is_some_and(|next| {
                previous.kind() == next.kind()
                    && previous.entity_id() == next.entity_id()
                    && previous.properties() == next.properties()
                    && previous.children().iter().all(|child| child.as_text().is_some())
                    && next.children().iter().all(|child| child.as_text().is_some())
            })
        {
            return Ok(Self {
                document,
                id: self.id.clone(),
                directory: Arc::clone(&self.directory),
            });
        }
        Ok(Self::try_admit(schema, document, limits)?)
    }

    /// Underlying single immutable AST.
    #[must_use]
    pub const fn document(&self) -> &Document {
        &self.document
    }

    /// Transfer the underlying admitted immutable AST without copying its tree.
    #[must_use]
    pub fn into_document(self) -> Document {
        self.document
    }

    /// Host-scoped stable document ID, not authorization to join a room.
    #[must_use]
    pub const fn id(&self) -> &DocumentId {
        &self.id
    }

    /// Snapshot-local path of a stable content node, including row/cell nodes.
    #[must_use]
    pub fn block_path(&self, id: &BlockId) -> Option<&NodePath> {
        self.directory.blocks.get(id)
    }

    /// Internal immutable directory scan; ID order is not visual document order.
    pub(super) fn block_entries(&self) -> impl Iterator<Item = (&BlockId, &NodePath)> {
        self.directory.blocks.iter()
    }

    /// Snapshot-local path of a base cell, even when covered by a merge.
    #[must_use]
    pub fn cell_path(&self, id: &CellId) -> Option<&NodePath> {
        self.directory.cells.get(id)
    }

    /// Snapshot-local path of a stable table node.
    #[must_use]
    pub fn table_path(&self, id: &TableId) -> Option<&NodePath> {
        self.directory.tables.get(id)
    }

    /// Stable table IDs in canonical byte order, not document visual order.
    #[must_use]
    pub fn table_ids(&self) -> impl ExactSizeIterator<Item = &TableId> {
        self.directory.tables.keys()
    }

    /// Snapshot-local path of a stable image node.
    #[must_use]
    pub fn image_path(&self, id: &ImageId) -> Option<&NodePath> {
        self.directory.images.get(id)
    }

    /// Stable image IDs in canonical byte order, not document visual order.
    #[must_use]
    pub fn image_ids(&self) -> impl ExactSizeIterator<Item = &ImageId> {
        self.directory.images.keys()
    }

    /// Canonical base-cell identity directory, including covered cells.
    #[must_use]
    pub fn cell_entries(&self) -> impl ExactSizeIterator<Item = (&CellId, &NodePath)> {
        self.directory.cells.iter()
    }

    /// Derive geometry without flattening covered base-cell content.
    ///
    /// # Errors
    /// Returns an invariant error only if the proved AST and private directory disagree.
    pub fn table(&self, id: &TableId) -> Result<Option<RichTableView>, RichDocumentError> {
        let Some(path) = self.directory.tables.get(id) else { return Ok(None) };
        Ok(Some(
            ast_properties::table_view(self.element_at(path)?)
                .map_err(RichDocumentError::Invariant)?,
        ))
    }

    /// Read semantic asset binding; resolving bytes/URLs remains the host's job.
    ///
    /// # Errors
    /// Returns an invariant error only if the proved AST and private directory disagree.
    pub fn image(&self, id: &ImageId) -> Result<Option<ImageBinding>, RichDocumentError> {
        let Some(path) = self.directory.images.get(id) else { return Ok(None) };
        Ok(Some(
            ast_properties::image_binding(self.element_at(path)?)
                .map_err(RichDocumentError::Invariant)?,
        ))
    }

    fn element_at(
        &self,
        path: &NodePath,
    ) -> Result<&crate::document::ElementNode, RichDocumentError> {
        self.document
            .node_at(path)
            .ok()
            .and_then(NodeRef::as_element)
            .ok_or(RichDocumentError::Invariant("directory node"))
    }
}

fn replace_branch<'a>(
    node: &'a NodeRef,
    path: &[u32],
    replacement: &NodeRef,
) -> Result<(NodeRef, &'a ElementNode), RichActionError> {
    let element = node.as_element().ok_or(RichActionError::Rewrite)?;
    let Some((index, rest)) = path.split_first() else {
        return Ok((replacement.clone(), element));
    };
    let index = usize::try_from(*index).map_err(|_| RichActionError::Rewrite)?;
    let child = element.children().get(index).ok_or(RichActionError::Rewrite)?;
    let (updated, previous) = replace_branch(child, rest, replacement)?;
    let mut children = element.children().to_vec();
    children[index] = updated;
    let rewritten = element.try_with_children(children).map_err(|_| RichActionError::Rewrite)?;
    Ok((NodeRef::element(rewritten), previous))
}

impl IdentityDirectory {
    fn index(
        &mut self,
        node: &NodeRef,
        path: &mut NodePathCursor,
        owning_table: Option<&TableId>,
        owning_row: Option<&RowId>,
    ) -> Result<(), RichDocumentError> {
        let Some(element) = node.as_element() else { return Ok(()) };
        let parse =
            |local| ast_properties::string(element, local).map_err(RichDocumentError::Invariant);
        if element.kind().as_str() != "breditor/document" {
            let id = BlockId::try_new(parse("block-id")?)
                .map_err(|_| RichDocumentError::Invariant("block identity"))?;
            if self.blocks.insert(id, path.snapshot()).is_some() {
                return Err(RichDocumentError::Invariant("duplicate block identity"));
            }
        }
        let table = if element.kind().as_str() == "breditor/table" {
            let id = TableId::try_new(parse("table-id")?)
                .map_err(|_| RichDocumentError::Invariant("table identity"))?;
            if self.tables.insert(id.clone(), path.snapshot()).is_some() {
                return Err(RichDocumentError::Invariant("duplicate table identity"));
            }
            Some(id)
        } else {
            None
        };
        let row = if element.kind().as_str() == "breditor/table-row" {
            Some(
                RowId::try_new(parse("row-id")?)
                    .map_err(|_| RichDocumentError::Invariant("row identity"))?,
            )
        } else {
            None
        };
        if element.kind().as_str() == "breditor/table-cell" {
            let table = owning_table.ok_or(RichDocumentError::Invariant("cell owning table"))?;
            let row = owning_row.ok_or(RichDocumentError::Invariant("cell owning row"))?;
            let column = super::ColumnId::try_new(parse("column-id")?)
                .map_err(|_| RichDocumentError::Invariant("cell column identity"))?;
            if self
                .cells
                .insert(CellId::new(table.clone(), row.clone(), column), path.snapshot())
                .is_some()
            {
                return Err(RichDocumentError::Invariant("duplicate base cell"));
            }
        }
        if element.kind().as_str() == "breditor/image" {
            let id = ImageId::try_new(parse("image-id")?)
                .map_err(|_| RichDocumentError::Invariant("image identity"))?;
            if self.images.insert(id, path.snapshot()).is_some() {
                return Err(RichDocumentError::Invariant("duplicate image identity"));
            }
        }
        for (index, child) in element.children().iter().enumerate() {
            path.try_push(
                u32::try_from(index).map_err(|_| RichDocumentError::Invariant("child index"))?,
            )
            .map_err(|_| RichDocumentError::Invariant("path depth"))?;
            self.index(child, path, table.as_ref().or(owning_table), row.as_ref().or(owning_row))?;
            path.pop();
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        codec::DocumentJsonCodecV2,
        document::{FormatSet, PropertyMap, PropertyValue, TextNode},
        extension::{ExtensionLimits, ExtensionSet},
        identity::QualifiedName,
        schema::{SchemaId, SchemaVersion},
    };

    #[test]
    fn clones_share_the_immutable_identity_directory() -> Result<(), Box<dyn std::error::Error>> {
        let schema = CompiledSchema::try_compile_rich_content_profile(
            SchemaId::new(
                QualifiedName::try_new("example/directory-sharing")?,
                SchemaVersion::try_new(1)?,
            ),
            &ExtensionSet::try_new(vec![], ExtensionLimits::default())?,
        )?;
        let value = serde_json::json!({"format":"breditor/document","formatVersion":2,"schema":{"name":schema.id().name().as_str(),"version":1},"schemaFingerprint":schema.fingerprint().to_string(),"root":{"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"document-one"},"children":[{"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":"paragraph-one"},"children":[]}]}});
        let document = DocumentJsonCodecV2::new(schema.clone()).decode(&value.to_string())?;
        let rich = RichDocument::try_admit(&schema, document, &DocumentLimits::default())?;
        let cloned = rich.clone();
        assert!(Arc::ptr_eq(&rich.directory, &cloned.directory));
        assert_eq!(rich.document().root(), cloned.document().root());
        Ok(())
    }

    #[test]
    fn plain_table_cell_splice_matches_full_validation_and_exact_byte_limits()
    -> Result<(), Box<dyn std::error::Error>> {
        let extensions = ExtensionSet::try_new(vec![], ExtensionLimits::default())?;
        let schema_id = SchemaId::new(
            QualifiedName::try_new("example/cell-text-proof")?,
            SchemaVersion::try_new(1)?,
        );
        let schemas = [
            CompiledSchema::try_compile_rich_content_profile(schema_id.clone(), &extensions)?,
            CompiledSchema::try_compile_rich_content_profile_v4(schema_id, &extensions)?,
        ];
        let mut root: serde_json::Value =
            serde_json::from_str(include_str!("../../tests/fixtures/rich-local-root.json"))?;
        root["children"][0]["children"][0]["children"][0]["children"][0]["children"][0]["formats"] =
            serde_json::json!([]);
        for schema in schemas {
            let value = serde_json::json!({
                "format": "breditor/document",
                "formatVersion": 2,
                "schema": {"name": schema.id().name().as_str(), "version": 1},
                "schemaFingerprint": schema.fingerprint().to_string(),
                "root": root,
            });
            for limits in [
                DocumentLimits::default().with_max_text_bytes(7).with_max_total_text_bytes(14),
                DocumentLimits::default().with_max_text_bytes(8).with_max_total_text_bytes(13),
            ] {
                let codec = DocumentJsonCodecV2::new(schema.clone()).with_limits(limits.clone());
                let rich =
                    RichDocument::try_admit(&schema, codec.decode(&value.to_string())?, &limits)?;
                let path = NodePath::try_from_indices(vec![0, 0, 0, 0])?;
                let original = rich.document().node_at(&path)?.as_element().ok_or("paragraph")?;
                let replace = |text: &str| {
                    original.try_with_children(vec![NodeRef::text(TextNode::try_new(
                        text.to_owned(),
                        FormatSet::default(),
                    )?)])
                };
                let replacement = replace("a🙂bc")?;
                let proved = rich
                    .document()
                    .try_replace_plain_cell_text(&schema, &limits, &path, &replacement)
                    .ok_or("expected the bounded local proof")?;
                let fully_validated = Document::try_new(&schema, proved.root().clone(), &limits)?;
                assert_eq!(proved.summary(), fully_validated.summary());
                assert_eq!(codec.encode(&proved)?, codec.encode(&fully_validated)?);
                let inverse = proved
                    .try_replace_plain_cell_text(&schema, &limits, &path, original)
                    .ok_or("expected to reuse the proof on the inverse")?;
                assert_eq!(codec.encode(&inverse)?, codec.encode(rich.document())?);

                let updated = rich.try_replace_branch(
                    &schema,
                    &limits,
                    &path,
                    &NodeRef::element(replacement),
                )?;
                assert!(Arc::ptr_eq(&rich.directory, &updated.directory));
                assert_eq!(updated.document(), &fully_validated);

                let too_large = replace("a🙂bcd")?;
                assert!(
                    rich.document()
                        .try_replace_plain_cell_text(&schema, &limits, &path, &too_large)
                        .is_none()
                );
                assert!(matches!(
                    rich.try_replace_branch(&schema, &limits, &path, &NodeRef::element(too_large)),
                    Err(RichActionError::Validation(_))
                ));
                let empty = original.try_with_children(vec![])?;
                assert!(
                    rich.document()
                        .try_replace_plain_cell_text(&schema, &limits, &path, &empty)
                        .is_none()
                );
                assert!(
                    rich.document()
                        .try_replace_plain_cell_text(
                            &schema,
                            &limits.clone().with_max_nodes(10),
                            &path,
                            original
                        )
                        .is_none()
                );
            }
        }
        Ok(())
    }

    #[test]
    fn replacing_text_only_leaves_reuses_the_directory_after_full_validation()
    -> Result<(), Box<dyn std::error::Error>> {
        let schema = CompiledSchema::try_compile_rich_content_profile(
            SchemaId::new(
                QualifiedName::try_new("example/directory-rewrite")?,
                SchemaVersion::try_new(1)?,
            ),
            &ExtensionSet::try_new(vec![], ExtensionLimits::default())?,
        )?;
        let limits = DocumentLimits::default().with_max_text_bytes(4);
        let paragraph = |id: &str, text: &str| -> Result<NodeRef, Box<dyn std::error::Error>> {
            Ok(NodeRef::element(ElementNode::try_new(
                QualifiedName::try_new("breditor/paragraph")?,
                None,
                PropertyMap::try_from_sorted(vec![(
                    QualifiedName::try_new("breditor/block-id")?,
                    PropertyValue::from_string(id),
                )])?,
                vec![NodeRef::text(TextNode::try_new(text.to_owned(), FormatSet::default())?)],
            )?))
        };
        let root = NodeRef::element(ElementNode::try_new(
            QualifiedName::try_new("breditor/document")?,
            None,
            PropertyMap::try_from_sorted(vec![(
                QualifiedName::try_new("breditor/document-id")?,
                PropertyValue::from_string("document-one"),
            )])?,
            vec![paragraph("paragraph-one", "old")?, paragraph("paragraph-two", "next")?],
        )?);
        let rich =
            RichDocument::try_admit(&schema, Document::try_new(&schema, root, &limits)?, &limits)?;
        let first = BlockId::try_new("paragraph-one")?;
        let second = BlockId::try_new("paragraph-two")?;
        let path = NodePath::try_from_indices(vec![0])?;
        let edited = paragraph("paragraph-one", "new")?;
        let updated = rich.try_replace_branch(&schema, &limits, &path, &edited)?;
        assert!(Arc::ptr_eq(&rich.directory, &updated.directory));
        assert_eq!(updated.block_path(&first), Some(&path));
        assert_eq!(updated.block_path(&second), rich.block_path(&second));
        assert_eq!(updated.document().node_at(&path)?, &edited);

        assert!(matches!(
            rich.try_replace_branch(
                &schema,
                &limits,
                &path,
                &paragraph("paragraph-one", "longer")?
            ),
            Err(RichActionError::Validation(_))
        ));
        let rekeyed = rich.try_replace_branch(
            &schema,
            &limits,
            &path,
            &paragraph("paragraph-three", "new")?,
        )?;
        assert!(!Arc::ptr_eq(&rich.directory, &rekeyed.directory));
        assert_eq!(rekeyed.block_path(&first), None);
        assert_eq!(rekeyed.block_path(&BlockId::try_new("paragraph-three")?), Some(&path));
        Ok(())
    }

    #[test]
    #[allow(clippy::too_many_lines)] // Each proving and declining case beside its full-path twin.
    fn top_level_paragraph_runs_match_full_validation_and_fall_back_otherwise()
    -> Result<(), Box<dyn std::error::Error>> {
        use serde_json::{Value, json};
        let schema = CompiledSchema::try_compile_rich_content_profile_v6(
            SchemaId::new(QualifiedName::try_new("example/run-proof")?, SchemaVersion::try_new(1)?),
            &ExtensionSet::try_new(
                vec![crate::rich_content::standard_inline_extension_v1()],
                ExtensionLimits::default(),
            )?,
        )?;
        let strong = json!({"type":"breditor/strong","properties":{}});
        let anchor = |name: &str| json!({"type":"breditor/bookmark-anchor","properties":{"breditor/name":name}});
        let link = json!({"type":"breditor-inline/link","properties":{"breditor-inline/href":"#x","breditor-inline/new-window":false}});
        let run =
            |text: &str, formats: &[&Value]| json!({"kind":"text","text":text,"formats":formats});
        let paragraph = |id: &str, runs: Vec<Value>| json!({"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":id},"children":runs});
        let base_runs = vec![
            run("ab", &[]),
            run("cd", &[&strong]),
            run("ef", &[&anchor("x")]),
            run("gh", &[&link]),
        ];
        let mut bookmarked = paragraph("p1", vec![run("tail", &[])]);
        bookmarked["properties"]["breditor/bookmark"] = json!("bk");
        let decode = |blocks: Vec<Value>, limits: &DocumentLimits| {
            let value = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/run-proof","version":1},"schemaFingerprint":schema.fingerprint().to_string(),"root":{"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"room"},"children":blocks}});
            DocumentJsonCodecV2::new(schema.clone())
                .with_limits(limits.clone())
                .decode(&value.to_string())
        };
        let limits = DocumentLimits::default();
        let codec = DocumentJsonCodecV2::new(schema.clone());
        let rich = RichDocument::try_admit(
            &schema,
            decode(vec![paragraph("p0", base_runs.clone()), bookmarked.clone()], &limits)?,
            &limits,
        )?;
        let path = NodePath::try_from_indices(vec![0])?;
        let first = |runs: Vec<Value>| -> Result<NodeRef, Box<dyn std::error::Error>> {
            Ok(decode(vec![paragraph("p0", runs)], &limits)?
                .root()
                .as_element()
                .ok_or("root")?
                .children()
                .as_slice()[0]
                .clone())
        };
        let proves = |replacement: &NodeRef| -> Result<(), Box<dyn std::error::Error>> {
            let proved = rich
                .document()
                .try_replace_root_paragraph_runs(&schema, &limits, &path, replacement)
                .ok_or("expected the local paragraph proof")?;
            let full = Document::try_new(&schema, proved.root().clone(), &limits)?;
            assert_eq!(proved.summary(), full.summary());
            assert_eq!(codec.encode(&proved)?, codec.encode(&full)?);
            let updated = rich.try_replace_branch(&schema, &limits, &path, replacement)?;
            assert_eq!(updated.document(), &full);
            Ok(())
        };
        // Typing, a new formatted run (more nodes) and a removed link (fewer property values).
        proves(&first(vec![
            run("Zab", &[]),
            run("cd", &[&strong]),
            run("ef", &[&anchor("x")]),
            run("gh", &[&link]),
        ])?)?;
        proves(&first(vec![
            run("a", &[]),
            run("Z", &[&strong]),
            run("bcd", &[]),
            run("ef", &[&anchor("x")]),
            run("gh", &[&link]),
        ])?)?;
        proves(&first(vec![run("ab", &[]), run("cd", &[&strong]), run("ef", &[&anchor("x")])])?)?;

        let declines = |replacement: &NodeRef, limits: &DocumentLimits| {
            rich.document()
                .try_replace_root_paragraph_runs(&schema, limits, &path, replacement)
                .is_none()
        };
        // A changed anchor set is left to full validation, which still admits it...
        let without_anchor = first(vec![run("abcd", &[]), run("ef", &[&strong])])?;
        assert!(declines(&without_anchor, &limits));
        assert!(rich.try_replace_branch(&schema, &limits, &path, &without_anchor).is_ok());
        // ...or refuses an anchor named like a block bookmark.
        let clash = first(vec![run("ab", &[&anchor("bk")])])?;
        assert!(declines(&clash, &limits));
        assert!(matches!(
            rich.try_replace_branch(&schema, &limits, &path, &clash),
            Err(RichActionError::Validation(_))
        ));
        let original = rich.document().node_at(&path)?.as_element().ok_or("paragraph")?;
        assert!(declines(&NodeRef::element(original.try_with_children(vec![])?), &limits));
        // Document totals stay within the active limits of a document admitted at them.
        let grown = first(vec![
            run("a", &[]),
            run("Z", &[&strong]),
            run("bcd", &[]),
            run("ef", &[&anchor("x")]),
            run("gh", &[&link]),
        ])?;
        let longer = first(vec![
            run("Zab", &[]),
            run("cd", &[&strong]),
            run("ef", &[&anchor("x")]),
            run("gh", &[&link]),
        ])?;
        let leaf = first(vec![run("Zabcd", &[]), run("ef", &[&anchor("x")])])?;
        let summary = rich.document().summary();
        for (tight, replacement) in [
            // A leaf past the per-leaf limit fails the detached validation itself.
            (limits.clone().with_max_text_bytes(4), &leaf),
            (limits.clone().with_max_nodes(usize::try_from(summary.node_count())?), &grown),
            (
                limits
                    .clone()
                    .with_max_total_text_bytes(usize::try_from(summary.total_text_bytes())?),
                &longer,
            ),
        ] {
            let at_limit = RichDocument::try_admit(
                &schema,
                decode(vec![paragraph("p0", base_runs.clone()), bookmarked.clone()], &tight)?,
                &tight,
            )?;
            assert!(at_limit.document().is_proven_for(&schema, &tight));
            assert!(
                at_limit
                    .document()
                    .try_replace_root_paragraph_runs(&schema, &tight, &path, replacement)
                    .is_none()
            );
            assert!(matches!(
                at_limit.try_replace_branch(&schema, &tight, &path, replacement),
                Err(RichActionError::Validation(_))
            ));
        }
        // Only top-level paragraphs are proved here.
        let tail = rich.document().node_at(&NodePath::try_from_indices(vec![1])?)?.clone();
        assert!(
            rich.document()
                .try_replace_root_paragraph_runs(
                    &schema,
                    &limits,
                    &NodePath::try_from_indices(vec![0, 0])?,
                    &tail
                )
                .is_none()
        );
        Ok(())
    }
}
