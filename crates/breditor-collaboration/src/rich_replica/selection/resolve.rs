//! Direction-preserving causal resolution and deterministic structural relocation.
use super::{AnchoredPoint, CellContext, FlowParentTarget, Selection, SelectionLoss};
use crate::{Error, anchor::Affinity};
use breditor_core::rich_content::{BlockId, RichDocument};
use loro::LoroDoc;
use serde::{Deserialize, Serialize, Serializer};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub(in crate::rich_replica) enum AnchoredSelection {
    Document {
        version: u32,
    },
    Text {
        anchor: Box<AnchoredPoint>,
        focus: Box<AnchoredPoint>,
    },
    Node {
        block: String,
    },
    Grid {
        anchor: Box<CellContext>,
        focus: Box<CellContext>,
    },
    /// Never written: journals and presence record a gap as `downgrade` gives it.
    #[serde(skip_deserializing)]
    Gap {
        parent: FlowParentTarget,
        before: Option<String>,
        /// The sibling before the gap when captured, for relocation.
        previous: Option<String>,
        /// The atom records fall back to.
        nearest: Option<String>,
    },
}

impl AnchoredSelection {
    /// The recorded form: a gap becomes its nearest atom's node selection, or none.
    pub(in crate::rich_replica) fn downgrade(&self) -> Option<Self> {
        match self {
            Self::Gap { nearest, .. } => {
                nearest.as_ref().map(|block| Self::Node { block: block.clone() })
            }
            other => Some(other.clone()),
        }
    }
}

/// Serialize an optional anchored selection in its recorded (downgraded) form.
/// `serialize_with` passes the field by reference, so the `&Option` shape is fixed.
#[allow(clippy::ref_option)]
pub(in crate::rich_replica) fn serialize_recorded<S: Serializer>(
    value: &Option<AnchoredSelection>,
    serializer: S,
) -> Result<S::Ok, S::Error> {
    value.as_ref().and_then(AnchoredSelection::downgrade).serialize(serializer)
}
pub(in crate::rich_replica) fn capture(
    doc: &LoroDoc,
    document: &RichDocument,
    selection: &Selection,
) -> Result<AnchoredSelection, Error> {
    selection.admit(document)?;
    Ok(match selection {
        Selection::TextRange { anchor, focus } => AnchoredSelection::Text {
            anchor: Box::new(AnchoredPoint::capture(doc, document, anchor)?),
            focus: Box::new(AnchoredPoint::capture(doc, document, focus)?),
        },
        Selection::Node { block } => AnchoredSelection::Node { block: block.clone() },
        Selection::Grid { anchor, focus } => AnchoredSelection::Grid {
            anchor: Box::new(CellContext::capture(document, anchor.clone())?),
            focus: Box::new(CellContext::capture(document, focus.clone())?),
        },
        Selection::Gap { parent, before } => {
            let admitted = selection.admit(document)?;
            let breditor_core::rich_content::RichSelectionKind::Gap(gap) = admitted.kind() else {
                return Err(Error::Contract("shared gap admission"));
            };
            let Ok(breditor_core::rich_content::ResolvedRichSelection::Gap { parent: path, index }) =
                admitted.resolve(document)
            else {
                return Err(Error::Contract("shared gap resolution"));
            };
            let previous = match index.checked_sub(1) {
                Some(index) => child_id(document, &path, index)?,
                None => None,
            };
            AnchoredSelection::Gap {
                parent: parent.clone(),
                before: before.clone(),
                previous,
                nearest: gap.nearest_atom().map(|id| id.as_str().into()),
            }
        }
    })
}

/// The block id of the element child at `index` of `parent`, if any.
fn child_id(
    document: &RichDocument,
    parent: &breditor_core::position::NodePath,
    index: usize,
) -> Result<Option<String>, Error> {
    let node = document
        .document()
        .node_at(parent)
        .map_err(|_| Error::Contract("shared gap parent"))?
        .as_element()
        .ok_or(Error::Contract("shared gap parent"))?;
    let key = breditor_core::identity::QualifiedName::try_new("breditor/block-id")
        .map_err(|_| Error::Contract("shared gap identity"))?;
    Ok(node
        .children()
        .get(index)
        .and_then(breditor_core::document::NodeRef::as_element)
        .and_then(|element| element.properties().get(&key))
        .and_then(breditor_core::document::PropertyValue::as_string)
        .map(Into::into))
}
pub(in crate::rich_replica) fn resolve(
    doc: &LoroDoc,
    document: &RichDocument,
    selection: &AnchoredSelection,
) -> Result<Result<(AnchoredSelection, Selection), SelectionLoss>, Error> {
    let (mapped, candidate) = match selection {
        AnchoredSelection::Document { .. } => {
            return Err(Error::Contract("document scope requires its explicit selection family"));
        }
        AnchoredSelection::Text { anchor, focus } => {
            let (anchor, ap) = match anchor.resolve(doc, document)? {
                Ok(value) => value,
                Err(loss) => return Ok(Err(loss)),
            };
            let (focus, fp) = match focus.resolve(doc, document)? {
                Ok(value) => value,
                Err(loss) => return Ok(Err(loss)),
            };
            (
                AnchoredSelection::Text { anchor: Box::new(anchor), focus: Box::new(focus) },
                Selection::TextRange { anchor: ap, focus: fp },
            )
        }
        AnchoredSelection::Node { block } => {
            if document
                .block_path(
                    &BlockId::try_new(block)
                        .map_err(|_| Error::Contract("shared node selection"))?,
                )
                .is_none()
            {
                return Ok(Err(SelectionLoss::TargetDeleted));
            }
            let candidate = Selection::Node { block: block.clone() };
            if candidate.admit(document).is_err()
                && super::kind(document, block)? == "breditor/table"
            {
                return Ok(Err(SelectionLoss::HiddenTable));
            }
            (selection.clone(), candidate)
        }
        AnchoredSelection::Gap { parent, before, previous, .. } => {
            match relocate_gap(document, parent, before.as_deref(), previous.as_deref()) {
                Some(candidate) => {
                    let mapped = capture(doc, document, &candidate)?;
                    return Ok(Ok((mapped, candidate)));
                }
                None => return Ok(Err(SelectionLoss::TargetDeleted)),
            }
        }
        AnchoredSelection::Grid { anchor, focus } => {
            let (ra, rf) = direction(&anchor.rows, &anchor.cell.row, &focus.cell.row)?;
            let (ca, cf) = direction(&anchor.columns, &anchor.cell.column, &focus.cell.column)?;
            let a = match anchor.relocate(document, ra, ca)? {
                Ok(value) => value,
                Err(loss) => return Ok(Err(loss)),
            };
            let f = match focus.relocate(document, rf, cf)? {
                Ok(value) => value,
                Err(loss) => return Ok(Err(loss)),
            };
            (
                AnchoredSelection::Grid {
                    anchor: Box::new(CellContext::capture(document, a.clone())?),
                    focus: Box::new(CellContext::capture(document, f.clone())?),
                },
                Selection::Grid { anchor: a, focus: f },
            )
        }
    };
    candidate.admit(document)?;
    Ok(Ok((mapped, candidate)))
}
fn direction(axes: &[String], anchor: &str, focus: &str) -> Result<(Affinity, Affinity), Error> {
    let a = axes
        .iter()
        .position(|id| id == anchor)
        .ok_or(Error::Contract("shared grid context anchor"))?;
    let f = axes
        .iter()
        .position(|id| id == focus)
        .ok_or(Error::Contract("shared grid context focus"))?;
    Ok((
        if a <= f { Affinity::After } else { Affinity::Before },
        if a < f { Affinity::Before } else { Affinity::After },
    ))
}

/// Concurrent edits: the same gap when still valid, else the gap after the old
/// previous sibling, else the surviving neighbour atom's node selection.
fn relocate_gap(
    document: &RichDocument,
    parent: &FlowParentTarget,
    before: Option<&str>,
    previous: Option<&str>,
) -> Option<Selection> {
    let same = Selection::Gap { parent: parent.clone(), before: before.map(Into::into) };
    if same.admit(document).is_ok() {
        return Some(same);
    }
    if let Some(previous) = previous
        && let Some(position) =
            BlockId::try_new(previous).ok().and_then(|id| document.flow_position_after(&id))
    {
        let gap = Selection::Gap {
            parent: parent.clone(),
            before: position.before().map(|id| id.as_str().into()),
        };
        if gap.admit(document).is_ok() {
            return Some(gap);
        }
    }
    [before, previous].into_iter().flatten().find_map(|block| {
        let node = Selection::Node { block: block.into() };
        node.admit(document).is_ok().then_some(node)
    })
}
