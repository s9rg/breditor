//! Rich V6 image layout (`docs/RICH_LANGUAGE_V6.md` slice 6).
//!
//! An image may store `breditor/image-layout`: 1 block (the default, also when absent),
//! 2 wrap-start, 3 wrap-end or 4 inline. Wrapping floats the image to the start or end
//! edge of the flow (direction-aware); inline shows it as an inline block among the
//! surrounding blocks. The value only changes presentation: the image stays a block in
//! the flow, so selection, navigation and history are unchanged.

use crate::{
    document::{ElementNode, PropertyInteger, PropertyValue},
    identity::QualifiedName,
};

/// Local name of the stored layout property on `breditor/image`.
pub const RICH_IMAGE_LAYOUT_PROPERTY: &str = "image-layout";

/// The closed layout of an image.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Hash)]
pub enum RichImageLayout {
    /// A block on its own line (code 1, the default).
    #[default]
    Block,
    /// Floated to the start edge; following content wraps beside it (code 2).
    WrapStart,
    /// Floated to the end edge; following content wraps beside it (code 3).
    WrapEnd,
    /// An inline block among the surrounding blocks (code 4).
    Inline,
}

impl RichImageLayout {
    /// Every layout, in code order.
    pub const ALL: [Self; 4] = [Self::Block, Self::WrapStart, Self::WrapEnd, Self::Inline];

    /// The command and state token.
    #[must_use]
    pub const fn token(self) -> &'static str {
        match self {
            Self::Block => "block",
            Self::WrapStart => "wrap-start",
            Self::WrapEnd => "wrap-end",
            Self::Inline => "inline",
        }
    }

    /// The layout of `token`.
    #[must_use]
    pub fn from_token(token: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|layout| layout.token() == token)
    }

    /// The stored code.
    #[must_use]
    pub const fn code(self) -> i64 {
        match self {
            Self::Block => 1,
            Self::WrapStart => 2,
            Self::WrapEnd => 3,
            Self::Inline => 4,
        }
    }

    /// The layout of a stored code.
    #[must_use]
    pub fn from_code(code: i64) -> Option<Self> {
        Self::ALL.into_iter().find(|layout| layout.code() == code)
    }

    /// The layout stored on `image` (absent or out of range is block).
    #[must_use]
    pub fn of(image: &ElementNode) -> Self {
        super::ast_properties::property(image, RICH_IMAGE_LAYOUT_PROPERTY)
            .and_then(PropertyValue::as_integer)
            .map(PropertyInteger::get)
            .and_then(Self::from_code)
            .unwrap_or_default()
    }

    /// The stored property value: `None` for the default block layout.
    #[must_use]
    pub fn property_value(self) -> Option<PropertyValue> {
        match self {
            Self::Block => None,
            other => PropertyInteger::try_new(other.code()).ok().map(PropertyValue::from_integer),
        }
    }
}

/// Whether V6 slice 6 declares `name` on `kind`.
pub(crate) fn allows_property(kind: &str, name: &QualifiedName) -> bool {
    kind == "breditor/image"
        && name.namespace() == "breditor"
        && name.local_name() == RICH_IMAGE_LAYOUT_PROPERTY
}

/// Whether the slice 6 value law applies to `kind`.
pub(crate) fn supports_kind(kind: &str) -> bool {
    kind == "breditor/image"
}

/// Complete-node law of one image: a stored layout is 1–4.
pub(crate) fn validate(node: &ElementNode) -> Result<(), &'static str> {
    match super::ast_properties::property(node, RICH_IMAGE_LAYOUT_PROPERTY) {
        None => Ok(()),
        Some(value) => match value.as_integer().map(PropertyInteger::get) {
            Some(1..=4) => Ok(()),
            _ => Err("invalid image layout"),
        },
    }
}

/// Payload-free failure for an image layout change.
#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
pub enum RichImageLayoutError {
    /// The token is outside the closed set.
    #[error("image layout is outside its closed set")]
    Token,
    /// The target is not an image of this document.
    #[error("image layout target is not an image")]
    Target,
    /// The owner's language does not admit image layout.
    #[error("image layout requires rich language V6")]
    Profile,
}
