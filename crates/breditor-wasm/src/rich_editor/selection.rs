//! Closed stable-ID rich selection DTO; text offsets are canonical decimal u64 strings.

use super::error;
use crate::BreditorError;
use breditor_core::{
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, CellId, ColumnId, RichFlowParent, RichFlowPosition, RichGap, RichSelectionKind,
        RichTextPoint, RowId, TableId,
    },
};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Value, json};

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(super) enum SelectionRecord {
    Text {
        anchor: PointRecord,
        focus: PointRecord,
    },
    Node {
        block: String,
    },
    Grid {
        anchor: CellRecord,
        focus: CellRecord,
    },
    Gap {
        parent: ParentRecord,
        #[serde(deserialize_with = "nullable")]
        before: Option<String>,
    },
}
/// The flow parent of a gap; the same shape as a command's `FlowPosition` parent.
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(super) enum ParentRecord {
    Document,
    Cell { cell: CellRecord },
    ListItem { block: String },
    Blockquote { block: String },
    TaskItem { block: String },
    Details { block: String },
    HtmlBlock { block: String },
    Note { block: String },
    TemplateSlot { block: String },
}
fn nullable<'de, D: Deserializer<'de>>(decoder: D) -> Result<Option<String>, D::Error> {
    Option::<String>::deserialize(decoder)
}
fn id(value: String) -> Result<BlockId, BreditorError> {
    BlockId::try_new(value).map_err(|_| invalid())
}
impl ParentRecord {
    fn into_parent(self) -> Result<RichFlowParent, BreditorError> {
        Ok(match self {
            Self::Document => RichFlowParent::Document,
            Self::Cell { cell } => RichFlowParent::Cell(cell.into_cell()?),
            Self::ListItem { block } => RichFlowParent::ListItem(id(block)?),
            Self::Blockquote { block } => RichFlowParent::Blockquote(id(block)?),
            Self::TaskItem { block } => RichFlowParent::TaskItem(id(block)?),
            Self::Details { block } => RichFlowParent::Details(id(block)?),
            Self::HtmlBlock { block } => RichFlowParent::HtmlBlock(id(block)?),
            Self::Note { block } => RichFlowParent::Note(id(block)?),
            Self::TemplateSlot { block } => RichFlowParent::TemplateSlot(id(block)?),
        })
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct PointRecord {
    block: String,
    #[serde(deserialize_with = "decimal")]
    offset: u64,
    affinity: Side,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum Side {
    Before,
    After,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct CellRecord {
    table: String,
    row: String,
    column: String,
}
#[derive(Serialize)]
pub(super) struct CellAddress<'a> {
    column: &'a str,
    row: &'a str,
    table: &'a str,
}
impl<'a> From<&'a CellId> for CellAddress<'a> {
    fn from(cell: &'a CellId) -> Self {
        Self {
            column: cell.column().as_str(),
            row: cell.row().as_str(),
            table: cell.table().as_str(),
        }
    }
}
pub(super) fn decimal<'de, D: Deserializer<'de>>(decoder: D) -> Result<u64, D::Error> {
    let input = String::deserialize(decoder)?;
    if input.is_empty()
        || !input.bytes().all(|byte| byte.is_ascii_digit())
        || (input.len() > 1 && input.starts_with('0'))
    {
        return Err(serde::de::Error::custom("canonical unsigned decimal required"));
    }
    input.parse().map_err(serde::de::Error::custom)
}
impl SelectionRecord {
    pub(super) fn into_kind(self) -> Result<RichSelectionKind, BreditorError> {
        Ok(match self {
            Self::Text { anchor, focus } => RichSelectionKind::TextRange {
                anchor: anchor.into_point()?,
                focus: focus.into_point()?,
            },
            Self::Node { block } => {
                RichSelectionKind::Node(BlockId::try_new(block).map_err(|_| invalid())?)
            }
            Self::Grid { anchor, focus } => {
                RichSelectionKind::Grid { anchor: anchor.into_cell()?, focus: focus.into_cell()? }
            }
            Self::Gap { parent, before } => RichSelectionKind::Gap(RichGap::new(
                RichFlowPosition::new(parent.into_parent()?, before.map(id).transpose()?),
            )),
        })
    }
}
impl PointRecord {
    pub(super) fn into_point(self) -> Result<RichTextPoint, BreditorError> {
        Ok(RichTextPoint::new(
            BlockId::try_new(self.block).map_err(|_| invalid())?,
            TextOffset::try_new(self.offset).map_err(|_| invalid())?,
            match self.affinity {
                Side::Before => Affinity::Before,
                Side::After => Affinity::After,
            },
        ))
    }
}
impl CellRecord {
    pub(super) fn into_cell(self) -> Result<CellId, BreditorError> {
        Ok(CellId::new(
            TableId::try_new(self.table).map_err(|_| invalid())?,
            RowId::try_new(self.row).map_err(|_| invalid())?,
            ColumnId::try_new(self.column).map_err(|_| invalid())?,
        ))
    }
}
const fn invalid() -> BreditorError {
    error::rejected("breditor_rich.selection_rejected")
}
pub(super) fn encode(kind: &RichSelectionKind) -> Value {
    match kind {
        RichSelectionKind::Document => json!({"kind":"document"}),
        RichSelectionKind::TextRange { anchor, focus } => {
            json!({"kind":"text","anchor":point(anchor),"focus":point(focus)})
        }
        RichSelectionKind::Node(block) => json!({"kind":"node","block":block.as_str()}),
        RichSelectionKind::Grid { anchor, focus } => {
            json!({"kind":"grid","anchor":CellAddress::from(anchor),"focus":CellAddress::from(focus)})
        }
        RichSelectionKind::Gap(gap) => json!({
            "kind":"gap",
            "parent":parent(gap.position().parent()),
            "before":gap.position().before().map(BlockId::as_str),
        }),
    }
}
fn parent(parent: &RichFlowParent) -> Value {
    match parent {
        RichFlowParent::Document => json!({"kind":"document"}),
        RichFlowParent::Cell(cell) => json!({"kind":"cell","cell":CellAddress::from(cell)}),
        RichFlowParent::ListItem(block) => json!({"kind":"listItem","block":block.as_str()}),
        RichFlowParent::Blockquote(block) => json!({"kind":"blockquote","block":block.as_str()}),
        RichFlowParent::TaskItem(block) => json!({"kind":"taskItem","block":block.as_str()}),
        RichFlowParent::Details(block) => json!({"kind":"details","block":block.as_str()}),
        RichFlowParent::HtmlBlock(block) => json!({"kind":"htmlBlock","block":block.as_str()}),
        RichFlowParent::Note(block) => json!({"kind":"note","block":block.as_str()}),
        RichFlowParent::TemplateSlot(block) => {
            json!({"kind":"templateSlot","block":block.as_str()})
        }
    }
}
fn point(point: &RichTextPoint) -> Value {
    json!({"block":point.block().as_str(),"offset":point.offset().get().to_string(),"affinity":if point.affinity()==Affinity::Before {"before"} else {"after"}})
}
