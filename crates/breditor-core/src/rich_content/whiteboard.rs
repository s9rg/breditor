//! Whiteboards (`breditor/whiteboard`) of the rich V6 language (`docs/RICH_LANGUAGE_V6.md`
//! slice 21).
//!
//! A board is a flow block whose children are only `breditor/whiteboard-object` elements. Child
//! order is creation order and carries no meaning: stacking is the `z` property. Every object
//! stores its block identity, a board-local `object-id` (what arrows attach to), its kind, a
//! stacking key, an optional palette color and the fields of its kind; boxes and arrows keep
//! their text as plain text children.
//!
//! This module is the native value law (complete-tree admission), the shared geometry, the
//! reading order and descriptions, and the deterministic SVG export. It is a line-for-line port
//! of `whiteboard.ts` and `whiteboard_svg.ts`: the SVG bytes are identical (the `v6-whiteboard`
//! export goldens compare them).
use std::{collections::BTreeMap, fmt::Write as _};

use serde_json::{Map, Value};

use crate::{
    document::{ElementNode, PropertyValue},
    identity::QualifiedName,
};

/// Board element kind.
pub const RICH_WHITEBOARD_KIND: &str = "breditor/whiteboard";
/// Board object element kind.
pub const RICH_WHITEBOARD_OBJECT_KIND: &str = "breditor/whiteboard-object";
/// Most boards in one document.
pub const RICH_WHITEBOARDS_PER_DOCUMENT: usize = 64;
/// Most objects on one board.
pub const RICH_WHITEBOARD_OBJECTS: usize = 2000;
/// Most stroke points on one board, all strokes together.
pub const RICH_WHITEBOARD_STROKE_POINTS: usize = 100_000;
/// Most points of one stroke.
pub const RICH_WHITEBOARD_PATH_POINTS: usize = 4096;
/// UTF-8 bytes of a board title.
pub const RICH_WHITEBOARD_TITLE_BYTES: usize = 256;
/// UTF-8 bytes of the text of a sticky note, shape or text box.
pub const RICH_WHITEBOARD_TEXT_BYTES: usize = 4096;
/// UTF-8 bytes of an arrow label.
pub const RICH_WHITEBOARD_ARROW_TEXT_BYTES: usize = 256;
/// UTF-8 bytes of a stroke's text alternative.
pub const RICH_WHITEBOARD_LABEL_BYTES: usize = 256;
/// Largest absolute board coordinate.
pub const RICH_WHITEBOARD_COORDINATE: i64 = 1_000_000;
/// Largest absolute stroke point offset.
pub const RICH_WHITEBOARD_PATH_COORDINATE: i64 = 20_000;
/// Smallest box width or height.
pub const RICH_WHITEBOARD_MIN_SIZE: i64 = 8;
/// Largest box width or height.
pub const RICH_WHITEBOARD_MAX_SIZE: i64 = 20_000;
/// Smallest board frame height (CSS pixels).
pub const RICH_WHITEBOARD_MIN_HEIGHT: i64 = 120;
/// Largest board frame height (CSS pixels).
pub const RICH_WHITEBOARD_MAX_HEIGHT: i64 = 4096;
/// Longest stacking key.
pub const RICH_WHITEBOARD_Z_BYTES: usize = 32;
/// Widest stroke.
pub const RICH_WHITEBOARD_STROKE_WIDTH: i64 = 32;

const BOARD_PROPERTIES: &[&str] = &["block-id", "title", "board-height"];
const OBJECT_PROPERTIES: &[&str] = &[
    "block-id",
    "object-id",
    "object-kind",
    "z",
    "color",
    "geometry",
    "shape",
    "arrow-start",
    "arrow-end",
    "arrow-head",
    "line",
    "path",
    "stroke-width",
    "label",
];
const SHAPES: &[&str] = &["rectangle", "rounded", "ellipse", "diamond", "triangle"];
const ANCHORS: &[&str] = &["center", "top", "right", "bottom", "left"];
const DATA_FIELDS: &[&str] = &[
    "color",
    "geometry",
    "shape",
    "arrow-start",
    "arrow-end",
    "arrow-head",
    "line",
    "path",
    "stroke-width",
    "label",
];

/// A whiteboard refusal (the TypeScript `RichWhiteboardError` codes).
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RichWhiteboardError {
    /// Not a board, or no identity.
    Board,
    /// The title is missing, empty, too long or not plain one-line text.
    Title,
    /// The frame height is outside 120–4096.
    Height,
    /// A child is not a board object.
    Object,
    /// An object identity is malformed.
    ObjectId,
    /// Two objects share an object id.
    DuplicateId,
    /// The object kind is unknown.
    Kind,
    /// The stacking key is malformed.
    Z,
    /// The color is not a palette token.
    Color,
    /// The geometry (or an arrow's head or line token) is out of bounds.
    Geometry,
    /// A shape token is missing or unknown.
    Shape,
    /// The text is formatted, too long or not allowed for the kind.
    Text,
    /// An arrow endpoint is malformed.
    Endpoint,
    /// An arrow attaches to a missing object or another arrow.
    Attachment,
    /// A stroke path is malformed.
    Path,
    /// A stroke width is out of bounds.
    StrokeWidth,
    /// A stroke label is not plain bounded text.
    Label,
    /// The board holds more than 2000 objects.
    ObjectsLimit,
    /// The board holds more than 100 000 stroke points.
    PointsLimit,
    /// A property the kind does not declare.
    UnknownProperty,
}

impl RichWhiteboardError {
    /// The stable code shared with TypeScript.
    #[must_use]
    pub const fn code(self) -> &'static str {
        match self {
            Self::Board => "board",
            Self::Title => "title",
            Self::Height => "height",
            Self::Object => "object",
            Self::ObjectId => "object-id",
            Self::DuplicateId => "duplicate-id",
            Self::Kind => "kind",
            Self::Z => "z",
            Self::Color => "color",
            Self::Geometry => "geometry",
            Self::Shape => "shape",
            Self::Text => "text",
            Self::Endpoint => "endpoint",
            Self::Attachment => "attachment",
            Self::Path => "path",
            Self::StrokeWidth => "stroke-width",
            Self::Label => "label",
            Self::ObjectsLimit => "objects-limit",
            Self::PointsLimit => "points-limit",
            Self::UnknownProperty => "unknown-property",
        }
    }
}

type Law<T> = Result<T, RichWhiteboardError>;

/// The palette tokens with their light-theme fill, stroke and text colors.
const PALETTE: &[(&str, &str, &str, &str)] = &[
    ("yellow", "#fff3b0", "#8a6d00", "#1f1a00"),
    ("orange", "#ffd8b0", "#a34a00", "#2b1400"),
    ("red", "#ffc9c9", "#b3261e", "#330a08"),
    ("pink", "#ffd1ec", "#a3226f", "#2e0a1f"),
    ("purple", "#e3d4ff", "#6b3fb3", "#1c0e33"),
    ("blue", "#cfe3ff", "#1f5fb3", "#0a1a33"),
    ("teal", "#c4f0ec", "#0f766e", "#062b28"),
    ("green", "#d3f5c8", "#2e7d32", "#0b2a0c"),
    ("gray", "#e8eaed", "#5f6368", "#1f1f1f"),
    ("black", "#ffffff", "#1f1f1f", "#1f1f1f"),
];

/// The fill, stroke and text colors of a palette token.
fn palette(color: &str) -> (&'static str, &'static str, &'static str) {
    PALETTE
        .iter()
        .find(|entry| entry.0 == color)
        .map_or(("#ffffff", "#1f1f1f", "#1f1f1f"), |entry| (entry.1, entry.2, entry.3))
}

/// The object kinds.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RichWhiteboardObjectKind {
    /// A sticky note.
    Sticky,
    /// A shape with a label.
    Shape,
    /// A text box.
    Text,
    /// An arrow.
    Arrow,
    /// A pen stroke.
    Stroke,
}

impl RichWhiteboardObjectKind {
    fn from_token(token: &str) -> Option<Self> {
        Some(match token {
            "sticky" => Self::Sticky,
            "shape" => Self::Shape,
            "text" => Self::Text,
            "arrow" => Self::Arrow,
            "stroke" => Self::Stroke,
            _ => return None,
        })
    }
    /// The stored token.
    #[must_use]
    pub const fn token(self) -> &'static str {
        match self {
            Self::Sticky => "sticky",
            Self::Shape => "shape",
            Self::Text => "text",
            Self::Arrow => "arrow",
            Self::Stroke => "stroke",
        }
    }
    const fn default_color(self) -> &'static str {
        match self {
            Self::Sticky => "yellow",
            Self::Shape => "blue",
            Self::Text | Self::Arrow | Self::Stroke => "black",
        }
    }
    fn declares(self, local: &str) -> bool {
        matches!(local, "block-id" | "object-id" | "object-kind" | "z" | "color")
            || match self {
                Self::Sticky | Self::Text => local == "geometry",
                Self::Shape => matches!(local, "geometry" | "shape"),
                Self::Arrow => matches!(local, "arrow-start" | "arrow-end" | "arrow-head" | "line"),
                Self::Stroke => matches!(local, "geometry" | "path" | "stroke-width" | "label"),
            }
    }
}

/// An arrow endpoint: a free point, or an attachment with its cached point.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RichWhiteboardEndpoint {
    /// Board x (the free point, or the last computed attached point).
    pub x: i64,
    /// Board y.
    pub y: i64,
    /// The attached object and anchor, if any.
    pub attachment: Option<(String, String)>,
}

/// One admitted board object.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RichWhiteboardObject {
    /// Board-local object id.
    pub id: String,
    /// Stacking key.
    pub z: String,
    /// Palette token (the kind's default when not stored).
    pub color: String,
    /// The kind with its fields.
    pub shape: RichWhiteboardShape,
}

/// The kind-specific fields of an object.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum RichWhiteboardShape {
    /// A sticky note, shape or text box.
    Box {
        /// Which boxed kind.
        kind: RichWhiteboardObjectKind,
        /// Left.
        x: i64,
        /// Top.
        y: i64,
        /// Width.
        width: i64,
        /// Height.
        height: i64,
        /// Rotation in degrees.
        rotation: i64,
        /// The shape token (shapes only).
        shape: Option<String>,
        /// Plain text.
        text: String,
    },
    /// An arrow.
    Arrow {
        /// Start.
        start: RichWhiteboardEndpoint,
        /// End.
        end: RichWhiteboardEndpoint,
        /// `end`, `both` or `none`.
        head: String,
        /// `solid` or `dashed`.
        line: String,
        /// Plain label text.
        text: String,
    },
    /// A pen stroke.
    Stroke {
        /// Origin x.
        x: i64,
        /// Origin y.
        y: i64,
        /// Relative points `[dx0, dy0, …]`.
        path: Vec<i64>,
        /// Width.
        width: i64,
        /// Text alternative.
        label: Option<String>,
    },
}

impl RichWhiteboardObject {
    /// The object kind.
    #[must_use]
    pub const fn kind(&self) -> RichWhiteboardObjectKind {
        match &self.shape {
            RichWhiteboardShape::Box { kind, .. } => *kind,
            RichWhiteboardShape::Arrow { .. } => RichWhiteboardObjectKind::Arrow,
            RichWhiteboardShape::Stroke { .. } => RichWhiteboardObjectKind::Stroke,
        }
    }
}

/// One admitted board.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RichWhiteboard {
    /// Block identity.
    pub id: String,
    /// Title (accessible name and caption).
    pub title: String,
    /// Frame height in CSS pixels.
    pub height: i64,
    /// Objects in child order.
    pub objects: Vec<RichWhiteboardObject>,
}

/// A board element, in a neutral form read from the document model or from Document JSON.
#[derive(Clone, Debug)]
pub(crate) struct StoredElement {
    pub(crate) kind: String,
    /// Properties by full qualified name.
    pub(crate) properties: Map<String, Value>,
    pub(crate) children: Vec<StoredChild>,
}

#[derive(Clone, Debug)]
pub(crate) enum StoredChild {
    Text { text: String, formatted: bool },
    Element(StoredElement),
}

impl StoredElement {
    fn property(&self, local: &str) -> Option<&Value> {
        self.properties.get(&format!("breditor/{local}"))
    }
    /// The stored properties without the `breditor/` prefix (round-trip data of an object).
    pub(crate) fn stored(&self) -> BTreeMap<String, Value> {
        self.properties
            .iter()
            .filter_map(|(name, value)| {
                name.strip_prefix("breditor/").map(|local| (local.to_owned(), value.clone()))
            })
            .collect()
    }
    /// Read a board element from the document model.
    pub(crate) fn from_node(node: &ElementNode) -> Self {
        Self {
            kind: node.kind().as_str().to_owned(),
            properties: node
                .properties()
                .iter()
                .map(|(name, value)| (name.as_str().to_owned(), property_json(value)))
                .collect(),
            children: node
                .children()
                .iter()
                .map(|child| match (child.as_element(), child.as_text()) {
                    (Some(element), _) => StoredChild::Element(Self::from_node(element)),
                    (None, Some(text)) => StoredChild::Text {
                        text: text.text().to_owned(),
                        formatted: !text.formats().is_empty(),
                    },
                    (None, None) => StoredChild::Text { text: String::new(), formatted: true },
                })
                .collect(),
        }
    }
}

/// Each object's stored properties by object id (the round-trip data of the SVG export).
pub(crate) fn stored_objects(board: &StoredElement) -> BTreeMap<String, BTreeMap<String, Value>> {
    board
        .children
        .iter()
        .filter_map(|child| match child {
            StoredChild::Element(object) => object
                .property("object-id")
                .and_then(Value::as_str)
                .map(|id| (id.to_owned(), object.stored())),
            StoredChild::Text { .. } => None,
        })
        .collect()
}

/// A property value as JSON (integers stay integers; object keys stay in canonical order).
pub(crate) fn property_json(value: &PropertyValue) -> Value {
    if let Some(text) = value.as_string() {
        return Value::String(text.to_owned());
    }
    if let Some(integer) = value.as_integer() {
        return Value::from(integer.get());
    }
    if let Some(flag) = value.as_boolean() {
        return Value::Bool(flag);
    }
    if let Some(items) = value.as_array() {
        return Value::Array(items.iter().map(property_json).collect());
    }
    if let Some(object) = value.as_object() {
        return Value::Object(
            object.iter().map(|(key, value)| (key.to_owned(), property_json(value))).collect(),
        );
    }
    Value::Null
}

fn id_admitted(value: &str) -> bool {
    let bytes = value.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= 32
        && (bytes[0].is_ascii_lowercase() || bytes[0].is_ascii_digit())
        && bytes.iter().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
}

/// Whether a stacking key is admitted (`[0-9a-z]{1,32}`).
#[must_use]
pub fn z_admitted(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= RICH_WHITEBOARD_Z_BYTES
        && value.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
}

fn integer_in(value: Option<&Value>, min: i64, max: i64) -> Option<i64> {
    value.and_then(Value::as_i64).filter(|v| (min..=max).contains(v))
}

fn plain(value: Option<&Value>, max: usize) -> Option<&str> {
    value
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty() && text.len() <= max && !text.contains(['\0', '\r']))
}

fn plain_text(children: &[StoredChild]) -> Option<String> {
    let mut out = String::new();
    for child in children {
        match child {
            StoredChild::Text { text, formatted: false } => out.push_str(text),
            _ => return None,
        }
    }
    Some(out)
}

fn endpoint(value: Option<&Value>) -> Law<RichWhiteboardEndpoint> {
    let object = value.and_then(Value::as_object).ok_or(RichWhiteboardError::Endpoint)?;
    let c = RICH_WHITEBOARD_COORDINATE;
    let (Some(x), Some(y)) =
        (integer_in(object.get("x"), -c, c), integer_in(object.get("y"), -c, c))
    else {
        return Err(RichWhiteboardError::Endpoint);
    };
    if object.len() == 2 {
        return Ok(RichWhiteboardEndpoint { x, y, attachment: None });
    }
    let target = object.get("object").and_then(Value::as_str).filter(|id| id_admitted(id));
    let anchor = object.get("anchor").and_then(Value::as_str).filter(|a| ANCHORS.contains(a));
    match (object.len(), target, anchor) {
        (4, Some(target), Some(anchor)) => Ok(RichWhiteboardEndpoint {
            x,
            y,
            attachment: Some((target.to_owned(), anchor.to_owned())),
        }),
        _ => Err(RichWhiteboardError::Endpoint),
    }
}

fn read_object(child: &StoredChild) -> Law<RichWhiteboardObject> {
    let StoredChild::Element(node) = child else {
        return Err(RichWhiteboardError::Object);
    };
    if node.kind != RICH_WHITEBOARD_OBJECT_KIND {
        return Err(RichWhiteboardError::Object);
    }
    let kind = node
        .property("object-kind")
        .and_then(Value::as_str)
        .and_then(RichWhiteboardObjectKind::from_token)
        .ok_or(RichWhiteboardError::Kind)?;
    if node
        .properties
        .keys()
        .any(|name| name.strip_prefix("breditor/").is_none_or(|local| !kind.declares(local)))
    {
        return Err(RichWhiteboardError::UnknownProperty);
    }
    let id = node
        .property("object-id")
        .and_then(Value::as_str)
        .filter(|id| id_admitted(id))
        .ok_or(RichWhiteboardError::ObjectId)?
        .to_owned();
    let z = node
        .property("z")
        .and_then(Value::as_str)
        .filter(|z| z_admitted(z))
        .ok_or(RichWhiteboardError::Z)?
        .to_owned();
    let color = match node.property("color") {
        None => kind.default_color().to_owned(),
        Some(value) => value
            .as_str()
            .filter(|color| PALETTE.iter().any(|entry| entry.0 == *color))
            .ok_or(RichWhiteboardError::Color)?
            .to_owned(),
    };
    let shape = match kind {
        RichWhiteboardObjectKind::Arrow => {
            let text = plain_text(&node.children)
                .filter(|text| {
                    text.len() <= RICH_WHITEBOARD_ARROW_TEXT_BYTES && !text.contains('\r')
                })
                .ok_or(RichWhiteboardError::Text)?;
            let head = token(node.property("arrow-head"), "end", &["end", "both", "none"])?;
            let line = token(node.property("line"), "solid", &["solid", "dashed"])?;
            RichWhiteboardShape::Arrow {
                start: endpoint(node.property("arrow-start"))?,
                end: endpoint(node.property("arrow-end"))?,
                head,
                line,
                text,
            }
        }
        RichWhiteboardObjectKind::Stroke => read_stroke(node)?,
        _ => read_box(node, kind)?,
    };
    Ok(RichWhiteboardObject { id, z, color, shape })
}

fn token(value: Option<&Value>, default: &str, allowed: &[&str]) -> Law<String> {
    match value {
        None => Ok(default.to_owned()),
        Some(value) => value
            .as_str()
            .filter(|v| allowed.contains(v))
            .map(str::to_owned)
            .ok_or(RichWhiteboardError::Geometry),
    }
}

fn read_stroke(node: &StoredElement) -> Law<RichWhiteboardShape> {
    if !node.children.is_empty() {
        return Err(RichWhiteboardError::Text);
    }
    let c = RICH_WHITEBOARD_COORDINATE;
    let geometry = node.property("geometry").and_then(Value::as_array);
    let origin = geometry
        .filter(|g| g.len() == 2)
        .and_then(|g| Some((integer_in(g.first(), -c, c)?, integer_in(g.get(1), -c, c)?)))
        .ok_or(RichWhiteboardError::Geometry)?;
    let p = RICH_WHITEBOARD_PATH_COORDINATE;
    let path = node
        .property("path")
        .and_then(Value::as_array)
        .filter(|path| {
            path.len() >= 4 && path.len() % 2 == 0 && path.len() <= 2 * RICH_WHITEBOARD_PATH_POINTS
        })
        .and_then(|path| {
            path.iter().map(|v| integer_in(Some(v), -p, p)).collect::<Option<Vec<i64>>>()
        })
        .ok_or(RichWhiteboardError::Path)?;
    let width = match node.property("stroke-width") {
        None => 3,
        some => integer_in(some, 1, RICH_WHITEBOARD_STROKE_WIDTH)
            .ok_or(RichWhiteboardError::StrokeWidth)?,
    };
    let label = match node.property("label") {
        None => None,
        some => Some(
            plain(some, RICH_WHITEBOARD_LABEL_BYTES).ok_or(RichWhiteboardError::Label)?.to_owned(),
        ),
    };
    Ok(RichWhiteboardShape::Stroke { x: origin.0, y: origin.1, path, width, label })
}

fn read_box(node: &StoredElement, kind: RichWhiteboardObjectKind) -> Law<RichWhiteboardShape> {
    let c = RICH_WHITEBOARD_COORDINATE;
    let (lo, hi) = (RICH_WHITEBOARD_MIN_SIZE, RICH_WHITEBOARD_MAX_SIZE);
    let g = node
        .property("geometry")
        .and_then(Value::as_array)
        .filter(|g| g.len() == 5)
        .ok_or(RichWhiteboardError::Geometry)?;
    let (Some(x), Some(y), Some(width), Some(height), Some(rotation)) = (
        integer_in(g.first(), -c, c),
        integer_in(g.get(1), -c, c),
        integer_in(g.get(2), lo, hi),
        integer_in(g.get(3), lo, hi),
        integer_in(g.get(4), 0, 359),
    ) else {
        return Err(RichWhiteboardError::Geometry);
    };
    let shape = if kind == RichWhiteboardObjectKind::Shape {
        Some(
            node.property("shape")
                .and_then(Value::as_str)
                .filter(|shape| SHAPES.contains(shape))
                .ok_or(RichWhiteboardError::Shape)?
                .to_owned(),
        )
    } else {
        None
    };
    let text = plain_text(&node.children)
        .filter(|text| text.len() <= RICH_WHITEBOARD_TEXT_BYTES && !text.contains('\r'))
        .ok_or(RichWhiteboardError::Text)?;
    Ok(RichWhiteboardShape::Box { kind, x, y, width, height, rotation, shape, text })
}

/// Read and admit one stored board.
pub(crate) fn read(node: &StoredElement) -> Law<RichWhiteboard> {
    if node.kind != RICH_WHITEBOARD_KIND {
        return Err(RichWhiteboardError::Board);
    }
    if node.properties.keys().any(|name| {
        name.strip_prefix("breditor/").is_none_or(|local| !BOARD_PROPERTIES.contains(&local))
    }) {
        return Err(RichWhiteboardError::UnknownProperty);
    }
    let id = node.property("block-id").and_then(Value::as_str).ok_or(RichWhiteboardError::Board)?;
    let title = plain(node.property("title"), RICH_WHITEBOARD_TITLE_BYTES)
        .filter(|title| !title.contains('\n'))
        .ok_or(RichWhiteboardError::Title)?;
    let height = integer_in(
        node.property("board-height"),
        RICH_WHITEBOARD_MIN_HEIGHT,
        RICH_WHITEBOARD_MAX_HEIGHT,
    )
    .ok_or(RichWhiteboardError::Height)?;
    if node.children.len() > RICH_WHITEBOARD_OBJECTS {
        return Err(RichWhiteboardError::ObjectsLimit);
    }
    let objects = node.children.iter().map(read_object).collect::<Law<Vec<_>>>()?;
    let mut ids = std::collections::BTreeSet::new();
    let mut points = 0;
    for object in &objects {
        if !ids.insert(object.id.as_str()) {
            return Err(RichWhiteboardError::DuplicateId);
        }
        if let RichWhiteboardShape::Stroke { path, .. } = &object.shape {
            points += path.len() / 2;
        }
    }
    if points > RICH_WHITEBOARD_STROKE_POINTS {
        return Err(RichWhiteboardError::PointsLimit);
    }
    for object in &objects {
        if let RichWhiteboardShape::Arrow { start, end, .. } = &object.shape {
            for end in [start, end] {
                if let Some((target, _)) = &end.attachment {
                    let found = objects.iter().find(|o| &o.id == target);
                    if found.is_none_or(|o| o.kind() == RichWhiteboardObjectKind::Arrow) {
                        return Err(RichWhiteboardError::Attachment);
                    }
                }
            }
        }
    }
    Ok(RichWhiteboard { id: id.to_owned(), title: title.to_owned(), height, objects })
}

/// Whether `kind` is a board or board object.
pub(crate) fn supports_kind(kind: &str) -> bool {
    kind == RICH_WHITEBOARD_KIND || kind == RICH_WHITEBOARD_OBJECT_KIND
}

/// The V6 language declares the board and object properties.
pub(crate) fn allows_property(kind: &str, name: &QualifiedName) -> bool {
    name.namespace() == "breditor"
        && match kind {
            RICH_WHITEBOARD_KIND => BOARD_PROPERTIES.contains(&name.local_name()),
            RICH_WHITEBOARD_OBJECT_KIND => OBJECT_PROPERTIES.contains(&name.local_name()),
            _ => false,
        }
}

/// Complete-tree value law for one board (objects are checked with their board).
pub(crate) fn validate(node: &ElementNode) -> Result<(), &'static str> {
    if node.kind().as_str() != RICH_WHITEBOARD_KIND {
        return Ok(());
    }
    read(&StoredElement::from_node(node)).map(|_| ()).map_err(|_| "whiteboard breaks its value law")
}

// ---- geometry ---------------------------------------------------------------------------------

/// JavaScript `Math.floor(value + 0.5)` without a negative zero.
fn round(value: f64) -> i64 {
    #[allow(clippy::cast_possible_truncation)]
    let rounded = (value + 0.5).floor() as i64;
    rounded
}

#[allow(clippy::cast_precision_loss)]
const fn f(value: i64) -> f64 {
    value as f64
}

/// A point of a box rotated around its center by its rotation, rounded to integers.
fn box_point(b: &BoxGeometry, px: f64, py: f64) -> (i64, i64) {
    if b.rotation == 0 {
        return (round(px), round(py));
    }
    let cx = f(b.x) + f(b.width) / 2.0;
    let cy = f(b.y) + f(b.height) / 2.0;
    let r = f(b.rotation) * std::f64::consts::PI / 180.0;
    let (c, s) = (r.cos(), r.sin());
    (round(cx + (px - cx) * c - (py - cy) * s), round(cy + (px - cx) * s + (py - cy) * c))
}

#[derive(Clone, Copy)]
struct BoxGeometry {
    x: i64,
    y: i64,
    width: i64,
    height: i64,
    rotation: i64,
}

fn box_geometry(object: &RichWhiteboardObject) -> Option<BoxGeometry> {
    match &object.shape {
        RichWhiteboardShape::Box { x, y, width, height, rotation, .. } => {
            Some(BoxGeometry { x: *x, y: *y, width: *width, height: *height, rotation: *rotation })
        }
        _ => None,
    }
}

fn anchor_point(b: &BoxGeometry, anchor: &str) -> (i64, i64) {
    let (x, y, w, h) = (f(b.x), f(b.y), f(b.width), f(b.height));
    let (px, py) = match anchor {
        "top" => (x + w / 2.0, y),
        "right" => (x + w, y + h / 2.0),
        "bottom" => (x + w / 2.0, y + h),
        "left" => (x, y + h / 2.0),
        _ => (x + w / 2.0, y + h / 2.0),
    };
    box_point(b, px, py)
}

/// The live point of an arrow endpoint: its attached anchor while the target exists, else its
/// cached point.
fn endpoint_point(board: &RichWhiteboard, end: &RichWhiteboardEndpoint) -> (i64, i64) {
    if let Some((target, anchor)) = &end.attachment
        && let Some(target) = board.objects.iter().find(|o| &o.id == target)
    {
        if let Some(b) = box_geometry(target) {
            return anchor_point(&b, anchor);
        }
        if target.kind() == RichWhiteboardObjectKind::Stroke {
            let b = object_bounds(board, target);
            return (round(f(b.x) + f(b.width) / 2.0), round(f(b.y) + f(b.height) / 2.0));
        }
    }
    (end.x, end.y)
}

/// Axis-aligned integer bounds.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct RichWhiteboardBounds {
    /// Left.
    pub x: i64,
    /// Top.
    pub y: i64,
    /// Width.
    pub width: i64,
    /// Height.
    pub height: i64,
}

fn bounds_of(points: &[(i64, i64)]) -> RichWhiteboardBounds {
    let x = points.iter().map(|p| p.0).min().unwrap_or(0);
    let y = points.iter().map(|p| p.1).min().unwrap_or(0);
    let right = points.iter().map(|p| p.0).max().unwrap_or(0);
    let bottom = points.iter().map(|p| p.1).max().unwrap_or(0);
    RichWhiteboardBounds { x, y, width: right - x, height: bottom - y }
}

/// Bounds of an object as drawn (rotated corners for boxes).
fn object_bounds(board: &RichWhiteboard, object: &RichWhiteboardObject) -> RichWhiteboardBounds {
    match &object.shape {
        RichWhiteboardShape::Arrow { start, end, .. } => {
            bounds_of(&[endpoint_point(board, start), endpoint_point(board, end)])
        }
        RichWhiteboardShape::Stroke { x, y, path, .. } => bounds_of(
            &path.chunks_exact(2).map(|pair| (x + pair[0], y + pair[1])).collect::<Vec<_>>(),
        ),
        RichWhiteboardShape::Box { x, y, width, height, rotation, .. } => {
            let b =
                BoxGeometry { x: *x, y: *y, width: *width, height: *height, rotation: *rotation };
            let (l, t, r, d) = (f(*x), f(*y), f(x + width), f(y + height));
            bounds_of(&[
                box_point(&b, l, t),
                box_point(&b, r, t),
                box_point(&b, r, d),
                box_point(&b, l, d),
            ])
        }
    }
}

fn board_bounds(board: &RichWhiteboard) -> Option<RichWhiteboardBounds> {
    if board.objects.is_empty() {
        return None;
    }
    let all: Vec<_> = board.objects.iter().map(|o| object_bounds(board, o)).collect();
    let x = all.iter().map(|b| b.x).min().unwrap_or(0);
    let y = all.iter().map(|b| b.y).min().unwrap_or(0);
    let right = all.iter().map(|b| b.x + b.width).max().unwrap_or(0);
    let bottom = all.iter().map(|b| b.y + b.height).max().unwrap_or(0);
    Some(RichWhiteboardBounds { x, y, width: right - x, height: bottom - y })
}

/// Objects in drawing order: by `z`, then object id.
fn stacking_order(board: &RichWhiteboard) -> Vec<&RichWhiteboardObject> {
    let mut order: Vec<_> = board.objects.iter().collect();
    order.sort_by(|p, q| p.z.cmp(&q.z).then_with(|| p.id.cmp(&q.id)));
    order
}

/// Reading order: top to bottom, then left to right (by bounds), then object id.
fn reading_order(board: &RichWhiteboard) -> Vec<&RichWhiteboardObject> {
    let mut keyed: Vec<_> = board.objects.iter().map(|o| (o, object_bounds(board, o))).collect();
    keyed.sort_by(|(p, pb), (q, qb)| {
        pb.y.cmp(&qb.y).then(pb.x.cmp(&qb.x)).then_with(|| p.id.cmp(&q.id))
    });
    keyed.into_iter().map(|(o, _)| o).collect()
}

// ---- text alternatives (the default English labels) -------------------------------------------

/// JavaScript `\s` (the whitespace `String.prototype.trim` and regular expressions use).
const fn is_js_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{0B}' | '\u{0C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200A}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202F}'
                | '\u{205F}'
                | '\u{3000}'
                | '\u{FEFF}'
    )
}

fn one_line(text: &str) -> String {
    let mut out = String::new();
    let mut space = false;
    for c in text.chars() {
        if is_js_space(c) {
            space = true;
        } else {
            if space && !out.is_empty() {
                out.push(' ');
            }
            space = false;
            out.push(c);
        }
    }
    out
}

fn shape_name(shape: Option<&str>) -> &'static str {
    match shape {
        Some("rounded") => "rounded rectangle",
        Some("ellipse") => "ellipse",
        Some("diamond") => "diamond",
        Some("triangle") => "triangle",
        _ => "rectangle",
    }
}

fn object_name(object: &RichWhiteboardObject) -> String {
    match &object.shape {
        RichWhiteboardShape::Stroke { label, .. } => {
            label.clone().unwrap_or_else(|| "Drawing".to_owned())
        }
        RichWhiteboardShape::Arrow { text, .. } => {
            let text = one_line(text);
            if text.is_empty() { "Arrow".to_owned() } else { text }
        }
        RichWhiteboardShape::Box { kind, shape, text, .. } => {
            let text = one_line(text);
            if !text.is_empty() {
                return text;
            }
            match kind {
                RichWhiteboardObjectKind::Shape => shape_name(shape.as_deref()).to_owned(),
                RichWhiteboardObjectKind::Sticky => "Sticky note".to_owned(),
                _ => "Text".to_owned(),
            }
        }
    }
}

/// The announced description of an object (the export `desc` uses the same words).
fn describe_object(board: &RichWhiteboard, object: &RichWhiteboardObject) -> String {
    match &object.shape {
        RichWhiteboardShape::Arrow { start, end, text, .. } => {
            let name = |end: &RichWhiteboardEndpoint| {
                end.attachment
                    .as_ref()
                    .and_then(|(target, _)| board.objects.iter().find(|o| &o.id == target))
                    .map_or_else(|| "a point".to_owned(), object_name)
            };
            let text = one_line(text);
            let mut out = format!("Arrow from {} to {}", name(start), name(end));
            if !text.is_empty() {
                let _ = write!(out, ": {text}");
            }
            out
        }
        RichWhiteboardShape::Stroke { label, .. } => {
            label.as_ref().map_or_else(|| "Drawing".to_owned(), |label| format!("Drawing: {label}"))
        }
        RichWhiteboardShape::Box { kind, shape, text, .. } => {
            let text = one_line(text);
            let text = if text.is_empty() { "empty".to_owned() } else { text };
            let kind = match kind {
                RichWhiteboardObjectKind::Sticky => "Sticky note".to_owned(),
                RichWhiteboardObjectKind::Shape => {
                    format!("Shape ({})", shape_name(shape.as_deref()))
                }
                _ => "Text".to_owned(),
            };
            format!("{kind}, {}: {text}", object.color)
        }
    }
}

/// Object texts in reading order (DOCX/ODT fallback lists and plain-text projections).
pub(crate) fn reading_descriptions(board: &RichWhiteboard) -> Vec<String> {
    reading_order(board).into_iter().map(|o| describe_object(board, o)).collect()
}

// ---- SVG ----------------------------------------------------------------------------------------

const MARGIN: i64 = 32;
const FONT_SIZE: i64 = 16;
const LINE_HEIGHT: i64 = 20;
const PADDING: i64 = 12;

/// JavaScript `String(number)` for the integers and halves the drawing writes.
fn n(value: f64) -> String {
    if value.fract() == 0.0 {
        #[allow(clippy::cast_possible_truncation)]
        let integer = value as i64;
        integer.to_string()
    } else {
        format!("{value}")
    }
}

fn ni(value: i64) -> String {
    value.to_string()
}

/// Whether a line of text likely overflows its box (the 0.6em average glyph estimate).
fn line_overflows(line: &str, width: i64) -> bool {
    f(i64::try_from(line.chars().count()).unwrap_or(i64::MAX)) * f(FONT_SIZE) * 0.6
        > f(width - 2 * PADDING)
}

/// Whether exporting the board clips any text line (`whiteboard-text-wrap`).
pub(crate) fn text_clipped(board: &RichWhiteboard) -> bool {
    board.objects.iter().any(|o| match &o.shape {
        RichWhiteboardShape::Box { width, height, text, .. } => {
            text.split('\n').any(|line| line_overflows(line, *width))
                || i64::try_from(text.split('\n').count()).unwrap_or(i64::MAX) * LINE_HEIGHT
                    + PADDING
                    > *height
        }
        _ => false,
    })
}

struct Svg {
    out: String,
}

fn escape_text(value: &str, out: &mut String) {
    for c in value.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            _ => out.push(c),
        }
    }
}

impl Svg {
    fn open(&mut self, tag: &str, attributes: &[(&str, String)]) {
        self.out.push('<');
        self.out.push_str(tag);
        for (name, value) in attributes {
            let _ = write!(self.out, " {name}=\"");
            for c in value.chars() {
                match c {
                    '&' => self.out.push_str("&amp;"),
                    '<' => self.out.push_str("&lt;"),
                    '>' => self.out.push_str("&gt;"),
                    '"' => self.out.push_str("&quot;"),
                    _ => self.out.push(c),
                }
            }
            self.out.push('"');
        }
        self.out.push('>');
    }
    fn close(&mut self, tag: &str) {
        let _ = write!(self.out, "</{tag}>");
    }
    fn leaf(&mut self, tag: &str, attributes: &[(&str, String)], text: Option<&str>) {
        self.open(tag, attributes);
        if let Some(text) = text {
            escape_text(text, &mut self.out);
        }
        self.close(tag);
    }
    fn text(
        &mut self,
        lines: &[&str],
        x: i64,
        y: i64,
        anchor: &str,
        fill: &str,
        clip: Option<&str>,
    ) {
        let mut attributes = vec![
            ("x", ni(x)),
            ("y", ni(y)),
            ("font-family", "sans-serif".to_owned()),
            ("font-size", FONT_SIZE.to_string()),
            ("fill", fill.to_owned()),
            ("text-anchor", anchor.to_owned()),
        ];
        if let Some(clip) = clip {
            attributes.push(("clip-path", format!("url(#{clip})")));
        }
        self.open("text", &attributes);
        for (i, line) in lines.iter().enumerate() {
            let dy = i64::try_from(i).unwrap_or(0) * LINE_HEIGHT;
            self.leaf("tspan", &[("x", ni(x)), ("y", ni(y + dy))], Some(line));
        }
        self.close("text");
    }
    fn arrow_head(&mut self, from: (i64, i64), to: (i64, i64), fill: &str) {
        let angle = (f(to.1) - f(from.1)).atan2(f(to.0) - f(from.0));
        let (length, half) = (12.0, 6.0);
        let bx = f(to.0) - length * angle.cos();
        let by = f(to.1) - length * angle.sin();
        let left = (round(bx + half * angle.sin()), round(by - half * angle.cos()));
        let right = (round(bx - half * angle.sin()), round(by + half * angle.cos()));
        self.leaf(
            "polygon",
            &[
                (
                    "points",
                    format!("{},{} {},{} {},{}", to.0, to.1, left.0, left.1, right.0, right.1),
                ),
                ("fill", fill.to_owned()),
            ],
            None,
        );
    }
    fn box_shape(
        &mut self,
        kind: RichWhiteboardObjectKind,
        shape: Option<&str>,
        b: &BoxGeometry,
        color: &str,
    ) {
        let (fill, stroke, _) = palette(color);
        let paint: Vec<(&str, String)> = if kind == RichWhiteboardObjectKind::Text {
            vec![("fill", "none".to_owned()), ("stroke", "none".to_owned())]
        } else {
            vec![
                ("fill", fill.to_owned()),
                ("stroke", stroke.to_owned()),
                ("stroke-width", "2".to_owned()),
            ]
        };
        let (x, y, w, h) = (f(b.x), f(b.y), f(b.width), f(b.height));
        let rect = |rx: Option<&str>| {
            let mut a = vec![
                ("x", ni(b.x)),
                ("y", ni(b.y)),
                ("width", ni(b.width)),
                ("height", ni(b.height)),
            ];
            if let Some(rx) = rx {
                a.push(("rx", rx.to_owned()));
            }
            a
        };
        let (tag, mut attributes) = match (kind, shape) {
            (RichWhiteboardObjectKind::Sticky, _) => ("rect", rect(Some("4"))),
            (RichWhiteboardObjectKind::Text, _) => ("rect", rect(None)),
            (_, Some("ellipse")) => (
                "ellipse",
                vec![
                    ("cx", n(x + w / 2.0)),
                    ("cy", n(y + h / 2.0)),
                    ("rx", n(w / 2.0)),
                    ("ry", n(h / 2.0)),
                ],
            ),
            (_, Some("diamond")) => (
                "polygon",
                vec![(
                    "points",
                    format!(
                        "{},{} {},{} {},{} {},{}",
                        n(x + w / 2.0),
                        n(y),
                        n(x + w),
                        n(y + h / 2.0),
                        n(x + w / 2.0),
                        n(y + h),
                        n(x),
                        n(y + h / 2.0)
                    ),
                )],
            ),
            (_, Some("triangle")) => (
                "polygon",
                vec![(
                    "points",
                    format!(
                        "{},{} {},{} {},{}",
                        n(x + w / 2.0),
                        n(y),
                        n(x + w),
                        n(y + h),
                        n(x),
                        n(y + h)
                    ),
                )],
            ),
            (_, Some("rounded")) => ("rect", rect(Some("12"))),
            _ => ("rect", rect(None)),
        };
        attributes.extend(paint);
        self.leaf(tag, &attributes, None);
    }
}

/// Canonical JSON (object keys ascending), as `JSON.stringify` writes the stored values.
fn canonical_json(value: &Value) -> String {
    // `serde_json::Map` keeps keys sorted, and its string escaping matches `JSON.stringify` for
    // the identifiers and tokens a board stores.
    serde_json::to_string(value).unwrap_or_default()
}

fn object_data(
    object: &RichWhiteboardObject,
    stored: Option<&BTreeMap<String, Value>>,
) -> Vec<(&'static str, String)> {
    let mut data = vec![
        ("data-breditor-object", object.id.clone()),
        ("data-object-kind", object.kind().token().to_owned()),
        ("data-z", object.z.clone()),
    ];
    for name in DATA_FIELDS {
        let Some(value) = stored.and_then(|stored| stored.get(*name)) else {
            continue;
        };
        let text = value.as_str().map_or_else(|| canonical_json(value), str::to_owned);
        data.push((data_name(name), text));
    }
    data
}

const fn data_name(name: &str) -> &'static str {
    match name.as_bytes() {
        b"color" => "data-color",
        b"geometry" => "data-geometry",
        b"shape" => "data-shape",
        b"arrow-start" => "data-arrow-start",
        b"arrow-end" => "data-arrow-end",
        b"arrow-head" => "data-arrow-head",
        b"line" => "data-line",
        b"path" => "data-path",
        b"stroke-width" => "data-stroke-width",
        _ => "data-label",
    }
}

/// The SVG `viewBox` bounds of an export: the objects' bounds plus a 32-unit margin.
fn export_bounds(board: &RichWhiteboard) -> RichWhiteboardBounds {
    board_bounds(board).map_or(RichWhiteboardBounds { x: 0, y: 0, width: 64, height: 64 }, |b| {
        RichWhiteboardBounds {
            x: b.x - MARGIN,
            y: b.y - MARGIN,
            width: b.width.max(1) + 2 * MARGIN,
            height: b.height.max(1) + 2 * MARGIN,
        }
    })
}

/// `exportWhiteboardSvg`: the standalone, deterministic SVG 1.1 document of one board. `stored`
/// holds each object's stored properties (by object id, without the `breditor/` prefix) for the
/// round-trip `data-*` attributes.
pub(crate) fn export_svg(
    board: &RichWhiteboard,
    stored: &BTreeMap<String, BTreeMap<String, Value>>,
) -> String {
    let prefix = format!("wb-{}-", board.id);
    let b = export_bounds(board);
    let desc = reading_descriptions(board).join("\n");
    let mut svg = Svg { out: String::new() };
    svg.open(
        "svg",
        &[
            ("xmlns", "http://www.w3.org/2000/svg".to_owned()),
            ("version", "1.1".to_owned()),
            ("viewBox", format!("{} {} {} {}", b.x, b.y, b.width, b.height)),
            ("width", ni(b.width)),
            ("height", ni(b.height)),
            ("role", "img".to_owned()),
            ("aria-labelledby", format!("{prefix}title {prefix}desc")),
        ],
    );
    svg.leaf("title", &[("id", format!("{prefix}title"))], Some(&board.title));
    svg.leaf("desc", &[("id", format!("{prefix}desc"))], Some(&desc));
    for object in stacking_order(board) {
        let (_, stroke, text_color) = palette(&object.color);
        let data = object_data(object, stored.get(&object.id));
        match &object.shape {
            RichWhiteboardShape::Arrow { start, end, head, line, text } => {
                let from = endpoint_point(board, start);
                let to = endpoint_point(board, end);
                svg.open("g", &data);
                let mut attributes = vec![
                    ("x1", ni(from.0)),
                    ("y1", ni(from.1)),
                    ("x2", ni(to.0)),
                    ("y2", ni(to.1)),
                    ("stroke", stroke.to_owned()),
                    ("stroke-width", "2".to_owned()),
                ];
                if line == "dashed" {
                    attributes.push(("stroke-dasharray", "8 6".to_owned()));
                }
                svg.leaf("line", &attributes, None);
                if head != "none" {
                    svg.arrow_head(from, to, stroke);
                }
                if head == "both" {
                    svg.arrow_head(to, from, stroke);
                }
                if !text.is_empty() {
                    let lines: Vec<&str> = text.split('\n').collect();
                    let x = round((f(from.0) + f(to.0)) / 2.0);
                    let y = round((f(from.1) + f(to.1)) / 2.0) - 6;
                    svg.text(&lines, x, y, "middle", text_color, None);
                }
                svg.close("g");
            }
            RichWhiteboardShape::Stroke { x, y, path, width, .. } => {
                svg.open("g", &data);
                let points: Vec<String> =
                    path.chunks_exact(2).map(|p| format!("{},{}", x + p[0], y + p[1])).collect();
                svg.leaf(
                    "polyline",
                    &[
                        ("points", points.join(" ")),
                        ("fill", "none".to_owned()),
                        ("stroke", stroke.to_owned()),
                        ("stroke-width", width.to_string()),
                        ("stroke-linecap", "round".to_owned()),
                        ("stroke-linejoin", "round".to_owned()),
                    ],
                    None,
                );
                svg.close("g");
            }
            RichWhiteboardShape::Box { kind, x, y, width, height, rotation, shape, text } => {
                let g = BoxGeometry {
                    x: *x,
                    y: *y,
                    width: *width,
                    height: *height,
                    rotation: *rotation,
                };
                let clip = format!("{prefix}{}", object.id);
                let lines: Vec<&str> = text.split('\n').collect();
                let mut attributes = data;
                if *rotation != 0 {
                    attributes.push((
                        "transform",
                        format!(
                            "rotate({rotation} {} {})",
                            n(f(*x) + f(*width) / 2.0),
                            n(f(*y) + f(*height) / 2.0)
                        ),
                    ));
                }
                svg.open("g", &attributes);
                svg.box_shape(*kind, shape.as_deref(), &g, &object.color);
                if !text.is_empty() {
                    svg.open("clipPath", &[("id", clip.clone())]);
                    svg.leaf(
                        "rect",
                        &[
                            ("x", ni(*x)),
                            ("y", ni(*y)),
                            ("width", ni(*width)),
                            ("height", ni(*height)),
                        ],
                        None,
                    );
                    svg.close("clipPath");
                    let middle = *kind == RichWhiteboardObjectKind::Shape;
                    let count = i64::try_from(lines.len()).unwrap_or(0);
                    let top = if middle {
                        round(
                            f(*y) + f(*height) / 2.0 - f(count * LINE_HEIGHT) / 2.0 + f(FONT_SIZE)
                                - 2.0,
                        )
                    } else {
                        y + PADDING + FONT_SIZE - 2
                    };
                    let left = if middle { round(f(*x) + f(*width) / 2.0) } else { x + PADDING };
                    let fill =
                        if *kind == RichWhiteboardObjectKind::Text { stroke } else { text_color };
                    svg.text(
                        &lines,
                        left,
                        top,
                        if middle { "middle" } else { "start" },
                        fill,
                        Some(&clip),
                    );
                }
                svg.close("g");
            }
        }
    }
    svg.close("svg");
    svg.out
}
