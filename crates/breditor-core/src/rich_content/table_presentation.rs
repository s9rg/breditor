//! Rich V6 table and cell presentation (`docs/RICH_LANGUAGE_V6.md` slice 4).
//!
//! Every value is a closed integer token: no free CSS, RGB value or length is stored.
//! A table cell admits `cell-vertical-align` (1 top, 2 middle, 3 bottom), `cell-fill`
//! (1–8, the palette below) and `cell-padding` (1 compact, 2 normal, 3 relaxed). A table
//! admits `caption-side` (1 top, 2 bottom), `table-border` (1 none, 2 light, 3 normal,
//! 4 strong), `table-background` (the palette) and `table-width` (1 auto, 2 full).
//! Absence is the default look (top, no fill, normal padding, caption below, normal
//! border, no background, auto width), so no older document changes appearance.

use crate::{
    document::{ElementNode, PropertyInteger, PropertyValue},
    identity::QualifiedName,
};

/// The eight closed palette tokens shared by `cell-fill` and `table-background`, in code
/// order (code 1 is `gray`).
pub const RICH_PRESENTATION_PALETTE: [&str; 8] =
    ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "red"];

/// One stored presentation field of a table or a table cell.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd, Hash)]
pub enum RichPresentationField {
    /// Cell: `top`, `middle`, `bottom`.
    CellVerticalAlign,
    /// Cell: one palette token.
    CellFill,
    /// Cell: `compact`, `normal`, `relaxed`.
    CellPadding,
    /// Table: `top`, `bottom` (where the caption is shown).
    CaptionSide,
    /// Table: `none`, `light`, `normal`, `strong`.
    TableBorder,
    /// Table: one palette token.
    TableBackground,
    /// Table: `auto`, `full`.
    TableWidth,
}

impl RichPresentationField {
    /// The cell fields, in wire order.
    pub const CELL: [Self; 3] = [Self::CellVerticalAlign, Self::CellFill, Self::CellPadding];
    /// The table fields, in wire order.
    pub const TABLE: [Self; 4] =
        [Self::CaptionSide, Self::TableBorder, Self::TableBackground, Self::TableWidth];

    /// Local name of the stored `breditor/…` property.
    #[must_use]
    pub const fn local_name(self) -> &'static str {
        match self {
            Self::CellVerticalAlign => "cell-vertical-align",
            Self::CellFill => "cell-fill",
            Self::CellPadding => "cell-padding",
            Self::CaptionSide => "caption-side",
            Self::TableBorder => "table-border",
            Self::TableBackground => "table-background",
            Self::TableWidth => "table-width",
        }
    }

    /// The command and state JSON key.
    #[must_use]
    pub const fn key(self) -> &'static str {
        match self {
            Self::CellVerticalAlign => "verticalAlign",
            Self::CellFill => "fill",
            Self::CellPadding => "padding",
            Self::CaptionSide => "captionSide",
            Self::TableBorder => "border",
            Self::TableBackground => "background",
            Self::TableWidth => "width",
        }
    }

    /// The closed tokens; a token's code is its index plus one.
    #[must_use]
    pub const fn tokens(self) -> &'static [&'static str] {
        match self {
            Self::CellVerticalAlign => &["top", "middle", "bottom"],
            Self::CellFill | Self::TableBackground => &RICH_PRESENTATION_PALETTE,
            Self::CellPadding => &["compact", "normal", "relaxed"],
            Self::CaptionSide => &["top", "bottom"],
            Self::TableBorder => &["none", "light", "normal", "strong"],
            Self::TableWidth => &["auto", "full"],
        }
    }

    /// Whether this field belongs to a table cell (otherwise to a table).
    #[must_use]
    pub const fn is_cell(self) -> bool {
        matches!(self, Self::CellVerticalAlign | Self::CellFill | Self::CellPadding)
    }

    /// The element kind that carries this field.
    #[must_use]
    pub const fn kind(self) -> &'static str {
        if self.is_cell() { "breditor/table-cell" } else { "breditor/table" }
    }

    /// The code of `token`, if it is one of this field's tokens.
    #[must_use]
    pub fn code(self, token: &str) -> Option<i64> {
        let index = self.tokens().iter().position(|candidate| *candidate == token)?;
        i64::try_from(index + 1).ok()
    }

    /// The token of `code`, if it is in range.
    #[must_use]
    pub fn token(self, code: i64) -> Option<&'static str> {
        let index = usize::try_from(code.checked_sub(1)?).ok()?;
        self.tokens().get(index).copied()
    }

    fn from_local(kind: &str, local: &str) -> Option<Self> {
        let fields: &[Self] = match kind {
            "breditor/table-cell" => &Self::CELL,
            "breditor/table" => &Self::TABLE,
            _ => return None,
        };
        fields.iter().copied().find(|field| field.local_name() == local)
    }

    /// The stored code of this field on `node`, if present and in range.
    #[must_use]
    pub fn read(self, node: &ElementNode) -> Option<i64> {
        let code = super::ast_properties::property(node, self.local_name())?.as_integer()?.get();
        self.token(code).map(|_| code)
    }

    pub(crate) fn value(code: i64) -> PropertyValue {
        PropertyValue::from_integer(
            PropertyInteger::try_new(code)
                .unwrap_or_else(|_| unreachable!("bounded presentation code")),
        )
    }
}

/// Whether the V6 presentation declares `name` on `kind`.
pub(crate) fn allows_property(kind: &str, name: &QualifiedName) -> bool {
    name.namespace() == "breditor"
        && RichPresentationField::from_local(kind, name.local_name()).is_some()
}

/// Whether `kind` carries a presentation value law.
pub(crate) fn supports_kind(kind: &str) -> bool {
    matches!(kind, "breditor/table" | "breditor/table-cell")
}

/// Complete-tree value law: every stored presentation field is an integer token in range.
pub(crate) fn validate(node: &ElementNode) -> Result<(), &'static str> {
    let fields: &[RichPresentationField] = match node.kind().as_str() {
        "breditor/table-cell" => &RichPresentationField::CELL,
        "breditor/table" => &RichPresentationField::TABLE,
        _ => return Ok(()),
    };
    for field in fields {
        if let Some(value) = super::ast_properties::property(node, field.local_name()) {
            let code = value.as_integer().map(PropertyInteger::get);
            if code.and_then(|code| field.token(code)).is_none() {
                return Err("invalid table presentation token");
            }
        }
    }
    Ok(())
}

/// Payload-free failure for one presentation patch.
#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
pub enum RichTablePresentationError {
    /// The patch names a field of the other target (a table field for cells or back).
    #[error("presentation field does not belong to this target")]
    Target,
    /// A token is not one of the field's closed tokens.
    #[error("presentation token is outside its closed set")]
    Token,
    /// Nothing is covered (no table or cell under the selection).
    #[error("no table or cell is covered")]
    Coverage,
}

/// Keep/set/clear per field. A field absent from the patch is kept.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct RichPresentationPatch {
    changes: Vec<(RichPresentationField, Option<i64>)>,
}

impl RichPresentationPatch {
    /// Build a patch for cells (`cell`) or for a table: each change is a field with a token
    /// (`Some`) or a clear (`None`).
    /// # Errors
    /// A field of the other target or a token outside the field's closed set.
    pub fn try_new<'a>(
        cell: bool,
        changes: impl IntoIterator<Item = (RichPresentationField, Option<&'a str>)>,
    ) -> Result<Self, RichTablePresentationError> {
        let mut result = Vec::new();
        for (field, token) in changes {
            if field.is_cell() != cell {
                return Err(RichTablePresentationError::Target);
            }
            let code = token
                .map(|token| field.code(token).ok_or(RichTablePresentationError::Token))
                .transpose()?;
            result.retain(|(existing, _)| *existing != field);
            result.push((field, code));
        }
        result.sort_by_key(|(field, _)| *field);
        Ok(Self { changes: result })
    }

    /// Whether the patch keeps every field.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.changes.is_empty()
    }

    /// The stored property changes this patch makes (`None` removes).
    pub(crate) fn properties(&self) -> Vec<(&'static str, Option<PropertyValue>)> {
        self.changes
            .iter()
            .map(|(field, code)| (field.local_name(), code.map(RichPresentationField::value)))
            .collect()
    }

    /// The field changes (`None` clears).
    #[must_use]
    pub fn changes(&self) -> &[(RichPresentationField, Option<i64>)] {
        &self.changes
    }
}

/// The cell fields a row or column inserted beside `neighbour` copies (Word's behaviour).
pub(crate) fn inherited_cell_fields(
    neighbour: &ElementNode,
) -> Vec<(&'static str, Option<PropertyValue>)> {
    RichPresentationField::CELL
        .iter()
        .filter_map(|field| {
            field
                .read(neighbour)
                .map(|code| (field.local_name(), Some(RichPresentationField::value(code))))
        })
        .collect()
}

/// One field's state over the covered targets: every target has `value` (a token, or `None`
/// for the default), or the targets disagree (`mixed`).
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RichPresentationValue {
    /// Every covered target stores this token (`None`: none stores the field).
    Uniform(Option<&'static str>),
    /// The covered targets disagree.
    Mixed,
}

/// The presentation of the covered cells and table, for controls: `None` when nothing of
/// that kind is covered.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RichTablePresentationState {
    /// Cell fields in [`RichPresentationField::CELL`] order.
    pub cell: Option<Vec<(RichPresentationField, RichPresentationValue)>>,
    /// Table fields in [`RichPresentationField::TABLE`] order.
    pub table: Option<Vec<(RichPresentationField, RichPresentationValue)>>,
}

fn state_of(
    fields: &[RichPresentationField],
    nodes: &[&ElementNode],
) -> Vec<(RichPresentationField, RichPresentationValue)> {
    fields
        .iter()
        .map(|field| {
            let mut values =
                nodes.iter().map(|node| field.read(node).and_then(|code| field.token(code)));
            let first = values.next().flatten();
            let value = if values.all(|value| value == first) {
                RichPresentationValue::Uniform(first)
            } else {
                RichPresentationValue::Mixed
            };
            (*field, value)
        })
        .collect()
}

/// Read the presentation under `selection` (the same coverage as the commands).
#[must_use]
pub fn table_presentation_state(
    document: &super::RichDocument,
    selection: &super::RichSelection,
) -> RichTablePresentationState {
    use super::actions::SetTablePresentation;
    let cell = SetTablePresentation::covered_cells(document, selection).ok().map(|(_, cells)| {
        let nodes: Vec<&ElementNode> = cells
            .iter()
            .filter_map(|cell| document.cell_path(cell))
            .filter_map(|path| document.document().node_at(path).ok())
            .filter_map(crate::document::NodeRef::as_element)
            .collect();
        state_of(&RichPresentationField::CELL, &nodes)
    });
    let table = SetTablePresentation::covered_table(document, selection).ok().and_then(|table| {
        let path = document.table_path(&table)?;
        let node = document.document().node_at(path).ok()?.as_element()?;
        Some(state_of(&RichPresentationField::TABLE, &[node]))
    });
    RichTablePresentationState { cell, table }
}

/// Light (export) colour of each palette token, in code order. Exported HTML and DOCX use
/// these; import maps a colour to the nearest token against them.
pub const RICH_PRESENTATION_PALETTE_LIGHT: [&str; 8] =
    ["#e8eaed", "#eee0da", "#fbe4d0", "#fdf3c4", "#dcf0dc", "#dbe8fb", "#ebe0f7", "#fbdcdc"];

/// The exported CSS declaration of one stored token, or `None` for a default token (top,
/// normal padding, caption below, normal border, auto width), which exports nothing so
/// that re-import is exact and older documents stay byte-exact.
#[must_use]
pub fn presentation_css(field: RichPresentationField, code: i64) -> Option<String> {
    let token = field.token(code)?;
    let palette = || {
        usize::try_from(code - 1).ok().and_then(|index| RICH_PRESENTATION_PALETTE_LIGHT.get(index))
    };
    Some(match (field, token) {
        (RichPresentationField::CellVerticalAlign, "middle" | "bottom") => {
            format!("vertical-align:{token}")
        }
        (RichPresentationField::CellFill | RichPresentationField::TableBackground, _) => {
            format!("background-color:{}", palette()?)
        }
        (RichPresentationField::CellPadding, "compact") => "padding:2px 4px".into(),
        (RichPresentationField::CellPadding, "relaxed") => "padding:8px 12px".into(),
        (RichPresentationField::TableBorder, "none") => "border:none".into(),
        (RichPresentationField::TableBorder, "light") => "border:1px solid #c8ccd0".into(),
        (RichPresentationField::TableBorder, "strong") => "border:2px solid #24292f".into(),
        (RichPresentationField::TableWidth, "full") => "width:100%".into(),
        _ => return None,
    })
}
