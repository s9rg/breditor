//! Strict decimal offsets and stable cell coordinates for snapshot-local selection candidates.
use crate::{Error, anchor::Affinity};
use breditor_core::{
    position::TextOffset,
    rich_content::{
        BlockId, CellId, ColumnId, RichDocument, RichFlowParent, RichFlowPosition, RichGap,
        RichSelection, RichSelectionKind, RichTextPoint, RowId, TableId,
    },
};
use serde::{Deserialize, Serialize};

/// An admitted scalar boundary candidate; serialized UTF-16 offsets are canonical decimal strings.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TextPoint {
    /// Stable paragraph/heading block, including captions and cell text.
    pub block: String,
    /// Bounded exact UTF-16 coordinate, not a persisted causal identity.
    #[serde(with = "decimal")]
    pub offset: u32,
    /// Which side of a concurrent insertion keeps the endpoint.
    pub affinity: Affinity,
}

/// A stable table-scoped base-cell coordinate, independent of DOM paths or merge masters.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CellTarget {
    /// Stable table entity ID, not its block ID.
    pub table: String,
    /// Stable logical row ID.
    pub row: String,
    /// Stable logical column ID.
    pub column: String,
}

/// A directional selection candidate admitted against the current immutable rich document.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Selection {
    /// A directional text range, including collapsed carets.
    #[serde(rename = "text")]
    TextRange {
        /// Fixed endpoint.
        anchor: TextPoint,
        /// Moving endpoint; never sorted with the anchor.
        focus: TextPoint,
    },
    /// One flow node such as an image or table.
    Node {
        /// Stable selected block ID.
        block: String,
    },
    /// A directional rectangle, resolved with the existing core's merged closure.
    Grid {
        /// Fixed base cell.
        anchor: CellTarget,
        /// Moving base cell.
        focus: CellTarget,
    },
    /// A gap cursor beside an atom (`docs/RICH_GAP_CURSOR.md`). Presence publishes
    /// it as its nearest atom's node selection, so peers never see this kind.
    Gap {
        /// The flow parent.
        parent: FlowParentTarget,
        /// The direct child after the gap; `None` at the parent's end.
        before: Option<String>,
    },
}

/// A stable flow parent, the same shape as a command `FlowPosition` parent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum FlowParentTarget {
    /// The document root flow.
    Document,
    /// One base cell's flow.
    Cell {
        /// The cell.
        cell: CellTarget,
    },
    /// A list item's flow after its leading text.
    ListItem {
        /// The item block.
        block: String,
    },
    /// A blockquote's flow.
    Blockquote {
        /// The quote block.
        block: String,
    },
    /// A task item's flow after its leading prose.
    TaskItem {
        /// The item block.
        block: String,
    },
    /// A collapsible section's body.
    Details {
        /// The section block.
        block: String,
    },
    /// A General HTML block's flow.
    HtmlBlock {
        /// The HTML block.
        block: String,
    },
    /// A footnote or endnote body.
    Note {
        /// The note block.
        block: String,
    },
    /// A template slot's flow (V6 slice 19).
    TemplateSlot {
        /// The slot block.
        block: String,
    },
}

impl FlowParentTarget {
    fn core(&self) -> Result<RichFlowParent, Error> {
        let id = |block: &str| {
            BlockId::try_new(block).map_err(|_| Error::Contract("shared gap parent block"))
        };
        Ok(match self {
            Self::Document => RichFlowParent::Document,
            Self::Cell { cell } => RichFlowParent::Cell(cell.core()?),
            Self::ListItem { block } => RichFlowParent::ListItem(id(block)?),
            Self::Blockquote { block } => RichFlowParent::Blockquote(id(block)?),
            Self::TaskItem { block } => RichFlowParent::TaskItem(id(block)?),
            Self::Details { block } => RichFlowParent::Details(id(block)?),
            Self::HtmlBlock { block } => RichFlowParent::HtmlBlock(id(block)?),
            Self::Note { block } => RichFlowParent::Note(id(block)?),
            Self::TemplateSlot { block } => RichFlowParent::TemplateSlot(id(block)?),
        })
    }
    pub(in crate::rich_replica) fn from_core(parent: &RichFlowParent) -> Self {
        match parent {
            RichFlowParent::Document => Self::Document,
            RichFlowParent::Cell(cell) => Self::Cell { cell: CellTarget::from_core(cell) },
            RichFlowParent::ListItem(id) => Self::ListItem { block: id.as_str().into() },
            RichFlowParent::Blockquote(id) => Self::Blockquote { block: id.as_str().into() },
            RichFlowParent::TaskItem(id) => Self::TaskItem { block: id.as_str().into() },
            RichFlowParent::Details(id) => Self::Details { block: id.as_str().into() },
            RichFlowParent::HtmlBlock(id) => Self::HtmlBlock { block: id.as_str().into() },
            RichFlowParent::Note(id) => Self::Note { block: id.as_str().into() },
            RichFlowParent::TemplateSlot(id) => Self::TemplateSlot { block: id.as_str().into() },
        }
    }
    /// The parent's own block, if it is a block.
    #[must_use]
    pub fn block(&self) -> Option<&str> {
        match self {
            Self::Document | Self::Cell { .. } => None,
            Self::ListItem { block }
            | Self::Blockquote { block }
            | Self::TaskItem { block }
            | Self::Details { block }
            | Self::HtmlBlock { block }
            | Self::Note { block }
            | Self::TemplateSlot { block } => Some(block),
        }
    }
}

/// Why a selection cannot remain visible after a structural change.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SelectionLoss {
    /// The target or all safe original-axis neighbours were removed.
    TargetDeleted,
    /// A retained table has zero visible rows or columns.
    HiddenTable,
    /// A surviving neighbour has no text caret target.
    NoTextTarget,
}

/// Observable mapping result, separate from content/history success.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum SelectionOutcome {
    /// Stable targets and visible coordinates remain unchanged.
    #[default]
    Preserved,
    /// Coordinates or deleted targets moved according to explicit causal/fallback laws.
    Relocated,
    /// No safe visible selection remains.
    Cleared {
        /// Machine-readable clearing reason.
        reason: SelectionLoss,
    },
}

impl TextPoint {
    pub(in crate::rich_replica) fn from_core(point: &RichTextPoint) -> Result<Self, Error> {
        Ok(Self {
            block: point.block().as_str().into(),
            offset: u32::try_from(point.offset().get()).map_err(|_| Error::Offset)?,
            affinity: match point.affinity() {
                breditor_core::position::Affinity::Before => Affinity::Before,
                breditor_core::position::Affinity::After => Affinity::After,
            },
        })
    }

    fn core(&self) -> Result<RichTextPoint, Error> {
        Ok(RichTextPoint::new(
            BlockId::try_new(&self.block)
                .map_err(|_| Error::Contract("shared text point block"))?,
            TextOffset::try_new(u64::from(self.offset)).map_err(|_| Error::Offset)?,
            super::core_affinity(self.affinity),
        ))
    }
}
impl CellTarget {
    pub(super) fn core(&self) -> Result<CellId, Error> {
        Ok(CellId::new(
            TableId::try_new(&self.table).map_err(|_| Error::Contract("shared grid table"))?,
            RowId::try_new(&self.row).map_err(|_| Error::Contract("shared grid row"))?,
            ColumnId::try_new(&self.column).map_err(|_| Error::Contract("shared grid column"))?,
        ))
    }
    pub(in crate::rich_replica) fn from_core(cell: &CellId) -> Self {
        Self {
            table: cell.table().as_str().into(),
            row: cell.row().as_str().into(),
            column: cell.column().as_str().into(),
        }
    }
}
impl Selection {
    /// Admit current coordinates and obtain a snapshot-bound original Breditor selection.
    /// # Errors
    /// Rejects missing/wrong-kind targets, hidden/cross-table grids and non-scalar text positions.
    pub fn admit(&self, document: &RichDocument) -> Result<RichSelection, Error> {
        let kind = match self {
            Self::TextRange { anchor, focus } => {
                RichSelectionKind::TextRange { anchor: anchor.core()?, focus: focus.core()? }
            }
            Self::Node { block } => RichSelectionKind::Node(
                BlockId::try_new(block).map_err(|_| Error::Contract("shared node selection"))?,
            ),
            Self::Grid { anchor, focus } => {
                RichSelectionKind::Grid { anchor: anchor.core()?, focus: focus.core()? }
            }
            Self::Gap { parent, before } => {
                RichSelectionKind::Gap(RichGap::new(RichFlowPosition::new(
                    parent.core()?,
                    before
                        .as_deref()
                        .map(BlockId::try_new)
                        .transpose()
                        .map_err(|_| Error::Contract("shared gap anchor"))?,
                )))
            }
        };
        RichSelection::try_new(document, kind)
            .map_err(|_| Error::Contract("shared selection admission"))
    }
    /// The shared form of an admitted core gap.
    pub(in crate::rich_replica) fn from_gap(gap: &RichGap) -> Self {
        Self::Gap {
            parent: FlowParentTarget::from_core(gap.position().parent()),
            before: gap.position().before().map(|id| id.as_str().into()),
        }
    }
    /// What presence and other peers see: a gap becomes its nearest atom's node
    /// selection (or nothing in a flow with no visible stop); others are unchanged.
    #[must_use]
    pub fn downgraded(&self, document: &RichDocument) -> Option<Self> {
        match self {
            Self::Gap { .. } => {
                let RichSelectionKind::Gap(gap) = self.admit(document).ok()?.kind().clone() else {
                    return None;
                };
                gap.nearest_atom().map(|atom| Self::Node { block: atom.as_str().into() })
            }
            other => Some(other.clone()),
        }
    }
    /// Collapsed caret without discarding affinity or directional range values.
    #[must_use]
    pub fn caret(&self) -> Option<&TextPoint> {
        let Self::TextRange { anchor, focus } = self else {
            return None;
        };
        (anchor.block == focus.block && anchor.offset == focus.offset).then_some(focus)
    }
}

mod decimal {
    use serde::{Deserialize, Deserializer, Serializer, de::Error};
    #[allow(clippy::trivially_copy_pass_by_ref)] // Serde's field serializer requires a reference.
    pub(super) fn serialize<S: Serializer>(value: &u32, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&value.to_string())
    }
    pub(super) fn deserialize<'de, D: Deserializer<'de>>(deserializer: D) -> Result<u32, D::Error> {
        let text = String::deserialize(deserializer)?;
        let value = text.parse::<u32>().map_err(|_| D::Error::custom("bounded UTF-16 decimal"))?;
        if value.to_string() != text {
            return Err(D::Error::custom("canonical UTF-16 decimal"));
        }
        Ok(value)
    }
}
