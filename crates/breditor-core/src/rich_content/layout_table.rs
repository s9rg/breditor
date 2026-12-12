//! Rich V6 layout and nested tables (`docs/RICH_LANGUAGE_V6.md` slice 5).
//!
//! A table may store `breditor/table-role`: 1 data (the default, also when absent) or
//! 2 layout. A layout table has no header cells; it renders `role="presentation"` and is
//! skipped by table announcements. Table cells admit a table as a flow child, so tables nest,
//! bounded by [`RICH_TABLE_NESTING_LIMIT`].

use crate::{
    document::{ElementNode, NodeRef, PropertyInteger, PropertyValue},
    identity::QualifiedName,
};

/// Local name of the stored role property on `breditor/table`.
pub const RICH_TABLE_ROLE_PROPERTY: &str = "table-role";
/// How many tables may enclose one another: a table inside a table cell is admitted, a
/// table inside that table's cells is not.
pub const RICH_TABLE_NESTING_LIMIT: usize = 2;

/// The closed role of a table.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Hash)]
pub enum RichTableRole {
    /// A data table (code 1, the default).
    #[default]
    Data,
    /// A layout table (code 2): no header cells, `role="presentation"`.
    Layout,
}

impl RichTableRole {
    /// The command and state token.
    #[must_use]
    pub const fn token(self) -> &'static str {
        match self {
            Self::Data => "data",
            Self::Layout => "layout",
        }
    }

    /// The role of `token`.
    #[must_use]
    pub fn from_token(token: &str) -> Option<Self> {
        match token {
            "data" => Some(Self::Data),
            "layout" => Some(Self::Layout),
            _ => None,
        }
    }

    /// The stored code.
    #[must_use]
    pub const fn code(self) -> i64 {
        match self {
            Self::Data => 1,
            Self::Layout => 2,
        }
    }

    /// The role stored on `table` (absent or out of range is data).
    #[must_use]
    pub fn of(table: &ElementNode) -> Self {
        match super::ast_properties::property(table, RICH_TABLE_ROLE_PROPERTY)
            .and_then(PropertyValue::as_integer)
            .map(PropertyInteger::get)
        {
            Some(2) => Self::Layout,
            _ => Self::Data,
        }
    }
}

/// Whether V6 slice 5 declares `name` on `kind`.
pub(crate) fn allows_property(kind: &str, name: &QualifiedName) -> bool {
    kind == "breditor/table"
        && name.namespace() == "breditor"
        && name.local_name() == RICH_TABLE_ROLE_PROPERTY
}

/// Complete-tree law of one table: the role is 1 or 2, and a layout table has no header cell.
pub(crate) fn validate(node: &ElementNode) -> Result<(), &'static str> {
    if node.kind().as_str() != "breditor/table" {
        return Ok(());
    }
    let Some(value) = super::ast_properties::property(node, RICH_TABLE_ROLE_PROPERTY) else {
        return Ok(());
    };
    match value.as_integer().map(PropertyInteger::get) {
        Some(2) if has_header_cell(node) => Err("a layout table cannot have header cells"),
        Some(1 | 2) => Ok(()),
        _ => Err("invalid table role"),
    }
}

fn has_header_cell(table: &ElementNode) -> bool {
    table.children().iter().filter_map(NodeRef::as_element).any(|row| {
        row.children().iter().filter_map(NodeRef::as_element).any(|cell| {
            cell.kind().as_str() == "breditor/table-cell"
                && super::ast_properties::property(cell, "header")
                    .and_then(PropertyValue::as_boolean)
                    == Some(true)
        })
    })
}

/// The role of the table covered by `selection` (the table presentation coverage), or
/// `None` when no table is covered.
#[must_use]
pub fn table_role_state(
    document: &super::RichDocument,
    selection: &super::RichSelection,
) -> Option<RichTableRole> {
    let table = super::actions::SetTablePresentation::covered_table(document, selection).ok()?;
    let path = document.table_path(&table)?;
    Some(RichTableRole::of(document.document().node_at(path).ok()?.as_element()?))
}

/// Payload-free failure for a table role change.
#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
pub enum RichTableRoleError {
    /// The token is not `data` or `layout`.
    #[error("table role is outside its closed set")]
    Token,
}
