//! Fresh typed clipboard births; asset references stay immutable and host scoped.

use super::{RichClipboardError, RichClipboardFragment};
use crate::{
    document::{ElementNode, NodeRef, PropertyObject, PropertyValue, TextNode},
    rich_content::{
        AssetGeneration, BlockId, CausalStamp, CellBounds, CellId, ColumnId, MergeId,
        RichTableLimits, RowId, TableId, TableShape,
        actions::rewrite_properties::with_properties,
        ast_properties,
        cross_references::{self, RichCrossReferenceTarget},
    },
    state::EditorContext,
};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::{Mutex, Weak},
};

/// Identity domain requested during a clipboard paste; assets themselves are not copied IDs.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd)]
pub enum RichClipboardIdentityKind {
    /// Every flow/container/text-block content node.
    Block,
    /// Whole table, distinct from its content-block identity.
    Table,
    /// Stable row axis.
    Row,
    /// Stable column axis.
    Column,
    /// Image node, not its immutable bitmap.
    Image,
    /// Fresh binding generation for each copied image.
    AssetGeneration,
    /// New active merge intent, not a source retraction/history record.
    Merge,
}

/// Host-owned durable allocation; consumed IDs are never rolled back or reused on failure.
///
/// The host must prevent historical/target namespace reuse, not merely collisions
/// in this fragment. The core checks syntax, source reuse and duplicate new IDs;
/// complete target admission runs when the captured paste action is applied.
pub trait RichClipboardIdAllocator {
    /// Allocate one fresh opaque ID in the declared domain.
    ///
    /// # Errors
    /// Return allocation failure without fabricating a substitute identity.
    fn next(&mut self, kind: RichClipboardIdentityKind) -> Result<String, RichClipboardError>;
    /// Supply the newly authored merge's causal priority, never a copied writer's priority.
    ///
    /// Shared adapters derive/verify this against the replicated action, not clipboard claims.
    ///
    /// # Errors
    /// Return failure if no valid current author/action priority is available.
    fn merge_stamp(&mut self) -> Result<CausalStamp, RichClipboardError>;
}

pub(super) type HeadingBirths = BTreeMap<BlockId, BlockId>;

/// Scoped to one local paste. The existing paste planner borrows its clipboard independently
/// from the dispatch that joins the carried notes.
#[derive(Debug)]
pub(super) struct CarriedHeadingBirths {
    reserved_blocks: BTreeSet<String>,
    body: Mutex<BTreeMap<BlockId, BTreeSet<BlockId>>>,
}

impl CarriedHeadingBirths {
    pub(super) fn new(reserved_blocks: BTreeSet<String>) -> Self {
        Self { reserved_blocks, body: Mutex::default() }
    }

    fn record_body(&self, births: HeadingBirths) -> Result<(), RichClipboardError> {
        let mut body = self.body.lock().map_err(|_| RichClipboardError::Invariant)?;
        for (source, fresh) in births {
            body.entry(source).or_default().insert(fresh);
        }
        Ok(())
    }

    pub(super) fn landed_in(
        &self,
        document: &crate::rich_content::RichDocument,
    ) -> Result<HeadingBirths, RichClipboardError> {
        let body = self.body.lock().map_err(|_| RichClipboardError::Invariant)?;
        body.iter()
            .map(|(source, births)| {
                // A caller can prepare several action candidates. The pasted body identifies
                // the allocation used by the real action. An omitted heading keeps a fresh dangling ID.
                let mut present = births.iter().filter(|id| document.block_path(id).is_some());
                let fresh = present.next().or_else(|| births.first());
                if present.next().is_some() {
                    return Err(RichClipboardError::Invariant);
                }
                Ok((source.clone(), fresh.ok_or(RichClipboardError::Invariant)?.clone()))
            })
            .collect()
    }
}

struct Scope {
    rows: BTreeMap<RowId, RowId>,
    columns: BTreeMap<ColumnId, ColumnId>,
}
struct Rekeyer<'a> {
    fragment: &'a RichClipboardFragment,
    allocator: &'a mut dyn RichClipboardIdAllocator,
    source: BTreeMap<RichClipboardIdentityKind, BTreeSet<String>>,
    used: BTreeMap<RichClipboardIdentityKind, BTreeSet<String>>,
    /// V6 template slot names the target and the slots pasted so far hold.
    slot_names: BTreeSet<String>,
    heading_births: Option<HeadingBirths>,
}

/// Every admitted template slot name in `node`'s subtree.
fn slot_names(node: &NodeRef, out: &mut BTreeSet<String>) {
    if let Some(element) = node.as_element() {
        if let Some(slot) = crate::rich_content::templates::slot_of(element) {
            out.insert(slot.name);
        }
        for child in element.children() {
            slot_names(child, out);
        }
    }
}

pub(super) fn prepare(
    context: &EditorContext,
    fragment: &RichClipboardFragment,
    allocator: &mut dyn RichClipboardIdAllocator,
) -> Result<RichClipboardFragment, RichClipboardError> {
    prepare_avoiding(context, fragment, None, allocator)
}

pub(super) fn prepare_avoiding(
    context: &EditorContext,
    fragment: &RichClipboardFragment,
    target: Option<&crate::rich_content::RichDocument>,
    allocator: &mut dyn RichClipboardIdAllocator,
) -> Result<RichClipboardFragment, RichClipboardError> {
    RichClipboardFragment::try_admit(context, fragment.kind, fragment.document.document().clone())?;
    let mut source = BTreeMap::new();
    inventory(fragment.document.document().root(), &mut source)?;
    let carried = fragment.carried_heading_births.as_ref().and_then(Weak::upgrade);
    if let Some(carried) = &carried {
        source
            .entry(RichClipboardIdentityKind::Block)
            .or_default()
            .extend(carried.reserved_blocks.iter().cloned());
    }
    let mut names = BTreeSet::new();
    if let Some(target) = target {
        inventory(target.document().root(), &mut source)?;
        slot_names(target.document().root(), &mut names);
    }
    let mut rekeyer = Rekeyer {
        fragment,
        allocator,
        source,
        used: BTreeMap::new(),
        slot_names: names,
        heading_births: context.schema().supports_rich_cross_references().then(BTreeMap::new),
    };
    let root =
        fragment.document.document().root().as_element().ok_or(RichClipboardError::Invariant)?;
    let nodes = rekeyer.nodes(root.children().iter(), None)?;
    let births = rekeyer.heading_births.unwrap_or_default();
    let nodes = retarget_heading_references(nodes, &births)?;
    let fresh = RichClipboardFragment::from_nodes(context, fragment.kind, nodes)?;
    if let Some(carried) = carried {
        carried.record_body(births)?;
    }
    Ok(fresh)
}

/// Fresh identities for nodes moving into `target` outside the fragment flow (V6 carried
/// note bodies), checked against the fragment's and the target's identities.
pub(super) fn rekey_nodes(
    fragment: &RichClipboardFragment,
    target: &crate::rich_content::RichDocument,
    nodes: &[NodeRef],
    allocator: &mut dyn RichClipboardIdAllocator,
    track_headings: bool,
) -> Result<(Vec<NodeRef>, HeadingBirths), RichClipboardError> {
    let mut source = BTreeMap::new();
    inventory(fragment.document.document().root(), &mut source)?;
    inventory(target.document().root(), &mut source)?;
    let mut names = BTreeSet::new();
    slot_names(target.document().root(), &mut names);
    let mut rekeyer = Rekeyer {
        fragment,
        allocator,
        source,
        used: BTreeMap::new(),
        slot_names: names,
        heading_births: track_headings.then(HeadingBirths::new),
    };
    let nodes = rekeyer.nodes(nodes.iter(), None)?;
    Ok((nodes, rekeyer.heading_births.unwrap_or_default()))
}

pub(super) fn retarget_heading_references(
    nodes: Vec<NodeRef>,
    births: &HeadingBirths,
) -> Result<Vec<NodeRef>, RichClipboardError> {
    if births.is_empty() {
        return Ok(nodes);
    }
    nodes.iter().map(|node| retarget_heading_reference(node, births)).collect()
}

fn retarget_heading_reference(
    node: &NodeRef,
    births: &HeadingBirths,
) -> Result<NodeRef, RichClipboardError> {
    if let Some(run) = node.as_text() {
        let reference = run.formats().iter().find_map(cross_references::read);
        let reborn = reference.as_ref().and_then(|(source, _, _)| match source {
            RichCrossReferenceTarget::Heading(block) => {
                births.get(block).cloned().map(RichCrossReferenceTarget::Heading)
            }
            RichCrossReferenceTarget::Caption(block) => {
                births.get(block).cloned().map(RichCrossReferenceTarget::Caption)
            }
            _ => None,
        });
        if let (Some((_, display, cached)), Some(target)) = (reference, reborn) {
            let formats = cross_references::with_reference(run.formats(), &target, display, cached);
            return TextNode::try_new(run.text().to_owned(), formats)
                .map(NodeRef::text)
                .map_err(|_| RichClipboardError::Invariant);
        }
    }
    if let Some(element) = node.as_element() {
        let children = element
            .children()
            .iter()
            .map(|child| retarget_heading_reference(child, births))
            .collect::<Result<Vec<_>, _>>()?;
        return element
            .try_with_children(children)
            .map(NodeRef::element)
            .map_err(|_| RichClipboardError::Invariant);
    }
    Ok(node.clone())
}

fn string<'a>(node: &'a ElementNode, local: &str) -> Result<&'a str, RichClipboardError> {
    ast_properties::string(node, local).map_err(|_| RichClipboardError::Invariant)
}
pub(super) fn inventory(
    node: &NodeRef,
    values: &mut BTreeMap<RichClipboardIdentityKind, BTreeSet<String>>,
) -> Result<(), RichClipboardError> {
    use RichClipboardIdentityKind as K;
    let Some(node) = node.as_element() else { return Ok(()) };
    for (local, kind) in [
        ("block-id", K::Block),
        ("table-id", K::Table),
        ("row-id", K::Row),
        ("column-id", K::Column),
        ("image-id", K::Image),
        ("asset-generation", K::AssetGeneration),
    ] {
        if let Some(value) =
            ast_properties::property(node, local).and_then(PropertyValue::as_string)
        {
            values.entry(kind).or_default().insert(value.to_owned());
        }
    }
    if node.kind().as_str() == "breditor/table" {
        if let Some(retracted) =
            ast_properties::property(node, "retracted-merges").and_then(PropertyValue::as_array)
        {
            for id in retracted {
                values
                    .entry(K::Merge)
                    .or_default()
                    .insert(id.as_string().ok_or(RichClipboardError::Invariant)?.to_owned());
            }
        }
        for (local, kind) in [("columns", K::Column), ("merges", K::Merge)] {
            for value in ast_properties::property(node, local)
                .and_then(PropertyValue::as_array)
                .ok_or(RichClipboardError::Invariant)?
            {
                let id = value
                    .as_object()
                    .and_then(|value| value.get("id"))
                    .and_then(PropertyValue::as_string)
                    .ok_or(RichClipboardError::Invariant)?;
                values.entry(kind).or_default().insert(id.to_owned());
            }
        }
    }
    for child in node.children() {
        inventory(child, values)?;
    }
    Ok(())
}

pub(super) fn fresh_document_floor(
    target: &crate::rich_content::RichDocument,
    original: &RichClipboardFragment,
    fresh: &RichClipboardFragment,
    allocator: &mut dyn RichClipboardIdAllocator,
) -> Result<BlockId, RichClipboardError> {
    let mut reserved = BTreeMap::new();
    for root in [
        target.document().root(),
        original.document.document().root(),
        fresh.document.document().root(),
    ] {
        inventory(root, &mut reserved)?;
    }
    let value = allocator.next(RichClipboardIdentityKind::Block)?;
    if reserved.get(&RichClipboardIdentityKind::Block).is_some_and(|ids| ids.contains(&value)) {
        return Err(RichClipboardError::Allocation);
    }
    BlockId::try_new(value).map_err(|_| RichClipboardError::Allocation)
}

impl Rekeyer<'_> {
    fn fresh(&mut self, kind: RichClipboardIdentityKind) -> Result<String, RichClipboardError> {
        let value = self.allocator.next(kind)?;
        BlockId::try_new(&value).map_err(|_| RichClipboardError::Allocation)?;
        if self.source.get(&kind).is_some_and(|ids| ids.contains(&value))
            || !self.used.entry(kind).or_default().insert(value.clone())
        {
            return Err(RichClipboardError::Allocation);
        }
        Ok(value)
    }
    /// Rekey sibling nodes. A V6 template slot whose name the target or an earlier pasted slot
    /// already holds pastes as its content: slot names are document-unique, like bookmarks.
    fn nodes<'n>(
        &mut self,
        nodes: impl Iterator<Item = &'n NodeRef>,
        scope: Option<&Scope>,
    ) -> Result<Vec<NodeRef>, RichClipboardError> {
        let mut out = Vec::new();
        for node in nodes {
            if let Some(element) = node.as_element()
                && let Some(slot) = crate::rich_content::templates::slot_of(element)
                && !self.slot_names.insert(slot.name)
            {
                out.extend(self.nodes(element.children().iter(), scope)?);
                continue;
            }
            out.push(self.node(node, scope)?);
        }
        Ok(out)
    }
    fn node(
        &mut self,
        node: &NodeRef,
        scope: Option<&Scope>,
    ) -> Result<NodeRef, RichClipboardError> {
        use RichClipboardIdentityKind as K;
        let Some(element) = node.as_element() else { return Ok(node.clone()) };
        let block = self.fresh(K::Block)?;
        // Heading and caption targets follow their block into the pasted copy.
        if matches!(
            element.kind().as_str(),
            "breditor/heading" | "breditor/table" | "breditor/image"
        ) && let Some(births) = &mut self.heading_births
        {
            let source = BlockId::try_new(string(element, "block-id")?)
                .map_err(|_| RichClipboardError::Invariant)?;
            let fresh = BlockId::try_new(&block).map_err(|_| RichClipboardError::Invariant)?;
            births.insert(source, fresh);
        }
        if element.kind().as_str() == "breditor/table" {
            return self.table(node, block);
        }
        if element.kind().as_str() == "breditor/whiteboard" {
            return self.whiteboard(element, &block);
        }
        // A pasted block never carries a bookmark: names are document-unique anchors,
        // like identities, so copied content gets none (cut content loses its anchor).
        let mut changes = vec![
            ("block-id", Some(PropertyValue::from_string(block))),
            (crate::rich_content::bookmark::BOOKMARK, None),
        ];
        match element.kind().as_str() {
            "breditor/table-row" => {
                let old = RowId::try_new(string(element, "row-id")?)
                    .map_err(|_| RichClipboardError::Invariant)?;
                let id = scope
                    .and_then(|scope| scope.rows.get(&old))
                    .ok_or(RichClipboardError::Invariant)?;
                changes.push(("row-id", Some(PropertyValue::from_string(id.as_str()))));
            }
            "breditor/table-cell" => {
                let old = ColumnId::try_new(string(element, "column-id")?)
                    .map_err(|_| RichClipboardError::Invariant)?;
                let id = scope
                    .and_then(|scope| scope.columns.get(&old))
                    .ok_or(RichClipboardError::Invariant)?;
                changes.push(("column-id", Some(PropertyValue::from_string(id.as_str()))));
            }
            "breditor/image" => {
                changes.push(("image-id", Some(PropertyValue::from_string(self.fresh(K::Image)?))));
                let generation = AssetGeneration::try_new(self.fresh(K::AssetGeneration)?)
                    .map_err(|_| RichClipboardError::Allocation)?;
                changes.push((
                    "asset-generation",
                    Some(PropertyValue::from_string(generation.as_str())),
                ));
            }
            _ => {}
        }
        let children = self.nodes(element.children().iter(), scope)?;
        let node = NodeRef::element(
            element.try_with_children(children).map_err(|_| RichClipboardError::Invariant)?,
        );
        Ok(with_properties(&node, changes)?)
    }
    fn whiteboard(
        &mut self,
        board: &ElementNode,
        block: &str,
    ) -> Result<NodeRef, RichClipboardError> {
        let children = board
            .children()
            .iter()
            .map(|child| {
                let object = child.as_element().ok_or(RichClipboardError::Invariant)?;
                Ok((child, object, string(object, "object-id")?))
            })
            .collect::<Result<Vec<_>, RichClipboardError>>()?;
        let mut reserved: BTreeSet<_> =
            children.iter().map(|(_, _, id)| (*id).to_owned()).collect();
        let mut identities = BTreeMap::new();
        for (_, _, source) in &children {
            let block = self.fresh(RichClipboardIdentityKind::Block)?;
            // Block IDs may contain punctuation and exceed the board-local token limit.
            let digest = Sha256::digest(block.as_bytes());
            let prefix = digest[..16].try_into().map_err(|_| RichClipboardError::Invariant)?;
            let id = format!("{:032x}", u128::from_be_bytes(prefix));
            if !reserved.insert(id.clone()) {
                return Err(RichClipboardError::Allocation);
            }
            identities.insert(*source, (block, id));
        }
        let mut objects = Vec::with_capacity(children.len());
        for (child, object, source) in children {
            let (block, id) = &identities[source];
            let mut changes = vec![
                ("block-id", Some(PropertyValue::from_string(block))),
                ("object-id", Some(PropertyValue::from_string(id))),
            ];
            for field in ["arrow-start", "arrow-end"] {
                let Some(endpoint) =
                    ast_properties::property(object, field).and_then(PropertyValue::as_object)
                else {
                    continue;
                };
                let Some(target) = endpoint.get("object").and_then(PropertyValue::as_string) else {
                    continue;
                };
                let (_, replacement) =
                    identities.get(target).ok_or(RichClipboardError::Invariant)?;
                let mut properties: BTreeMap<_, _> = endpoint
                    .iter()
                    .map(|(field, value)| (field.to_owned(), value.clone()))
                    .collect();
                properties.insert("object".to_owned(), PropertyValue::from_string(replacement));
                let value = PropertyObject::try_from_map(properties)
                    .map_err(|_| RichClipboardError::Invariant)?;
                changes.push((field, Some(PropertyValue::object(value))));
            }
            objects.push(with_properties(child, changes)?);
        }
        let node = NodeRef::element(
            board.try_with_children(objects).map_err(|_| RichClipboardError::Invariant)?,
        );
        Ok(with_properties(&node, [("block-id", Some(PropertyValue::from_string(block)))])?)
    }

    fn table(&mut self, node: &NodeRef, block: String) -> Result<NodeRef, RichClipboardError> {
        use RichClipboardIdentityKind as K;
        let element = node.as_element().ok_or(RichClipboardError::Invariant)?;
        let old = TableId::try_new(string(element, "table-id")?)
            .map_err(|_| RichClipboardError::Invariant)?;
        let view = self.fragment.document.table(&old)?.ok_or(RichClipboardError::Invariant)?;
        let id =
            TableId::try_new(self.fresh(K::Table)?).map_err(|_| RichClipboardError::Allocation)?;
        let rows = view
            .rows()
            .iter()
            .map(|row| {
                Ok((
                    row.clone(),
                    RowId::try_new(self.fresh(K::Row)?)
                        .map_err(|_| RichClipboardError::Allocation)?,
                ))
            })
            .collect::<Result<BTreeMap<_, _>, RichClipboardError>>()?;
        let columns = view
            .columns()
            .iter()
            .map(|column| {
                Ok((
                    column.id().clone(),
                    ColumnId::try_new(self.fresh(K::Column)?)
                        .map_err(|_| RichClipboardError::Allocation)?,
                ))
            })
            .collect::<Result<BTreeMap<_, _>, RichClipboardError>>()?;
        let scope = Scope { rows, columns };
        let old_shape = TableShape::try_new(
            old,
            view.rows().to_vec(),
            view.columns().iter().map(|column| column.id().clone()).collect(),
            RichTableLimits::default(),
        )?;
        let new_shape = TableShape::try_new(
            id.clone(),
            view.rows().iter().map(|row| scope.rows[row].clone()).collect(),
            view.columns().iter().map(|column| scope.columns[column.id()].clone()).collect(),
            RichTableLimits::default(),
        )?;
        let mut merges = Vec::new();
        for record in ast_properties::property(element, "merges")
            .and_then(PropertyValue::as_array)
            .ok_or(RichClipboardError::Invariant)?
        {
            let region = ast_properties::merge(view.id(), record)
                .map_err(|_| RichClipboardError::Invariant)?;
            let (r0, r1, c0, c1) =
                old_shape.rectangle(&region).ok_or(RichClipboardError::Invariant)?;
            let merge = MergeId::try_new(self.fresh(K::Merge)?)
                .map_err(|_| RichClipboardError::Allocation)?;
            let cell = |r: usize, c: usize| {
                CellId::new(
                    id.clone(),
                    scope.rows[&view.rows()[r]].clone(),
                    scope.columns[view.columns()[c].id()].clone(),
                )
            };
            let region = new_shape.capture_merge(
                merge,
                self.allocator.merge_stamp()?,
                &CellBounds::new(cell(r0, c0), cell(r1, c1)),
            )?;
            merges.push(
                ast_properties::merge_property(&region)
                    .map_err(|_| RichClipboardError::Invariant)?,
            );
        }
        merges.sort_by(|a, b| merge_id(a).cmp(&merge_id(b)));
        let column_records = view
            .columns()
            .iter()
            .map(|column| {
                crate::rich_content::TableColumnDraft::try_new(
                    scope.columns[column.id()].clone(),
                    column.width(),
                )?
                .property()
            })
            .collect::<Result<Vec<_>, _>>()?;
        let children = self.nodes(element.children().iter(), Some(&scope))?;
        let node = NodeRef::element(
            element.try_with_children(children).map_err(|_| RichClipboardError::Invariant)?,
        );
        Ok(with_properties(
            &node,
            [
                ("block-id", Some(PropertyValue::from_string(block))),
                ("table-id", Some(PropertyValue::from_string(id.as_str()))),
                ("columns", Some(PropertyValue::array(column_records))),
                ("merges", Some(PropertyValue::array(merges))),
                ("retracted-merges", Some(PropertyValue::array(vec![]))),
            ],
        )?)
    }
}
fn merge_id(value: &PropertyValue) -> Option<&str> {
    value.as_object().and_then(|value| value.get("id")).and_then(PropertyValue::as_string)
}
