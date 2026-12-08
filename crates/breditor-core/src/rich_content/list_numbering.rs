//! Bounded ordered-list numbering of the explicit rich V4, and the V6 list markers.
//!
//! Each ordered list owns its own optional marker style and reversed flag. A
//! nested list never inherits either value from its ancestors, and legal
//! multilevel counters such as `1.2.3` are not part of this language. No value
//! is arbitrary CSS, a DOM attribute or an executable counter style.
//!
//! Rich V6 adds three closed values: the `decimal-leading-zero` ordered style (code 6),
//! an optional stored bullet marker on a bullet list (`bullet-style`: disc, circle,
//! square) and an optional explicit ordinal on a list item (`list-item-value`, like HTML
//! `<li value>`). An item ordinal is meaningful only inside an ordered list: the item
//! shows it and the following items count on from it. Inside a bullet list it is stored
//! and retained exactly but never displayed, so moving an item never loses it.
use super::{BlockId, RichDocument, RichLayoutChange};
use crate::{
    block::{MAX_ORDERED_LIST_ORDINAL, OrderedListStart},
    document::{ElementNode, NodeRef, PropertyInteger, PropertyValue},
    identity::QualifiedName,
    state::EditorContext,
};

/// AST key of the optional marker style integer code.
pub(crate) const STYLE: &str = "list-style";
/// AST key of the optional reversed flag; only literal `true` is canonical.
pub(crate) const REVERSED: &str = "list-reversed";
/// AST key of the optional V6 stored legal numbering flag; only literal `true` is canonical.
pub(crate) const LEGAL: &str = "list-legal";
/// AST key of the optional V6 bullet marker integer code on a bullet list.
pub(crate) const BULLET_STYLE: &str = "bullet-style";
/// AST key of the optional V6 explicit ordinal on a list item.
pub(crate) const ITEM_VALUE: &str = "list-item-value";

/// Payload-free numbering admission failure.
#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
pub enum RichListNumberingError {
    /// The explicit rich V4 candidate profile is required; old profiles never widen.
    #[error("list numbering requires the explicit rich V4 profile")]
    Profile,
    /// Numbering belongs only to ordered lists.
    #[error("list numbering requires an ordered list")]
    Target,
    /// A value is outside its closed type, canonical form or inclusive bounds.
    #[error("invalid bounded list numbering value")]
    Value,
    /// An all-keep request is not an edit intent.
    #[error("list numbering patch must change at least one field")]
    EmptyPatch,
    /// The value exists only in rich V6 (list markers); V1–V5 never widen.
    #[error("list marker value requires the explicit rich V6 profile")]
    MarkerProfile,
}

/// Closed ordered-list marker family, encoded durably as integers 1 through 5 (V4)
/// and 6 (`decimal-leading-zero`, V6 only).
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u8)]
pub enum RichListNumberStyle {
    /// Decimal numbers, written explicitly (HTML `type="1"`).
    Decimal = 1,
    /// Lowercase ASCII letters (HTML `type="a"`).
    LowerAlpha = 2,
    /// Uppercase ASCII letters (HTML `type="A"`).
    UpperAlpha = 3,
    /// Lowercase roman numerals (HTML `type="i"`).
    LowerRoman = 4,
    /// Uppercase roman numerals (HTML `type="I"`).
    UpperRoman = 5,
    /// Decimal numbers padded with one leading zero below ten (CSS only; rich V6).
    DecimalLeadingZero = 6,
}

impl RichListNumberStyle {
    /// Every V4 style in code order.
    pub const ALL: [Self; 5] =
        [Self::Decimal, Self::LowerAlpha, Self::UpperAlpha, Self::LowerRoman, Self::UpperRoman];
    /// Every V6 style in code order (V4's plus `decimal-leading-zero`).
    pub const ALL_V6: [Self; 6] = [
        Self::Decimal,
        Self::LowerAlpha,
        Self::UpperAlpha,
        Self::LowerRoman,
        Self::UpperRoman,
        Self::DecimalLeadingZero,
    ];
    /// Whether only rich V6 admits this style.
    #[must_use]
    pub const fn requires_markers(self) -> bool {
        matches!(self, Self::DecimalLeadingZero)
    }
    /// Stable authored code.
    #[must_use]
    pub const fn code(self) -> u8 {
        self as u8
    }
    /// Closed intent/read token, equal to the CSS `list-style-type` keyword.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Decimal => "decimal",
            Self::LowerAlpha => "lower-alpha",
            Self::UpperAlpha => "upper-alpha",
            Self::LowerRoman => "lower-roman",
            Self::UpperRoman => "upper-roman",
            Self::DecimalLeadingZero => "decimal-leading-zero",
        }
    }
    /// Exact HTML `<ol type>` token. `decimal-leading-zero` has none (CSS
    /// `list-style-type` only); its closest `type` is decimal.
    #[must_use]
    pub const fn html_type(self) -> &'static str {
        match self {
            Self::Decimal | Self::DecimalLeadingZero => "1",
            Self::LowerAlpha => "a",
            Self::UpperAlpha => "A",
            Self::LowerRoman => "i",
            Self::UpperRoman => "I",
        }
    }
    /// Parse one closed token (V6 set); no case folding or CSS synonym is accepted.
    /// Callers check [`Self::requires_markers`] against the active language.
    #[must_use]
    pub fn from_token(token: &str) -> Option<Self> {
        Self::ALL_V6.into_iter().find(|style| style.as_str() == token)
    }
    /// Admit one style under a language: V4 refuses the V6-only styles.
    /// # Errors
    /// [`RichListNumberingError::MarkerProfile`] for a V6 style without list markers.
    pub const fn admit(self, markers: bool) -> Result<Self, RichListNumberingError> {
        if self.requires_markers() && !markers {
            Err(RichListNumberingError::MarkerProfile)
        } else {
            Ok(self)
        }
    }
}

impl TryFrom<u8> for RichListNumberStyle {
    type Error = RichListNumberingError;
    fn try_from(value: u8) -> Result<Self, Self::Error> {
        Self::ALL_V6
            .into_iter()
            .find(|style| style.code() == value)
            .ok_or(RichListNumberingError::Value)
    }
}

/// Closed V6 bullet marker family, encoded durably as integers 1 through 3.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u8)]
pub enum RichBulletStyle {
    /// Filled circle (HTML `type="disc"`).
    Disc = 1,
    /// Hollow circle (HTML `type="circle"`).
    Circle = 2,
    /// Filled square (HTML `type="square"`).
    Square = 3,
}

impl RichBulletStyle {
    /// Every style in code order.
    pub const ALL: [Self; 3] = [Self::Disc, Self::Circle, Self::Square];
    /// Stable authored code.
    #[must_use]
    pub const fn code(self) -> u8 {
        self as u8
    }
    /// Closed intent/read token, equal to the CSS `list-style-type` keyword and the
    /// HTML `<ul type>` token.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Disc => "disc",
            Self::Circle => "circle",
            Self::Square => "square",
        }
    }
    /// Parse one closed token; no case folding is accepted.
    #[must_use]
    pub fn from_token(token: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|style| style.as_str() == token)
    }
}

impl TryFrom<u8> for RichBulletStyle {
    type Error = RichListNumberingError;
    fn try_from(value: u8) -> Result<Self, Self::Error> {
        Self::ALL
            .into_iter()
            .find(|style| style.code() == value)
            .ok_or(RichListNumberingError::Value)
    }
}

/// Read one bullet list's stored V6 marker; `None` is the derived depth cycle.
/// # Errors
/// Rejects non-bullet nodes and values outside the closed domain.
pub(crate) fn bullet_style(
    node: &ElementNode,
) -> Result<Option<RichBulletStyle>, RichListNumberingError> {
    if node.kind().as_str() != "breditor/bullet-list" {
        return Err(RichListNumberingError::Target);
    }
    super::ast_properties::property(node, BULLET_STYLE)
        .map(|value| {
            value
                .as_integer()
                .map(PropertyInteger::get)
                .and_then(|value| u8::try_from(value).ok())
                .ok_or(RichListNumberingError::Value)
                .and_then(RichBulletStyle::try_from)
        })
        .transpose()
}

/// Read one list item's explicit V6 ordinal; `None` counts on from the previous item.
/// # Errors
/// Rejects non-item nodes and values outside `1..=MAX_ORDERED_LIST_ORDINAL`.
pub(crate) fn item_value(node: &ElementNode) -> Result<Option<u32>, RichListNumberingError> {
    if node.kind().as_str() != "breditor/list-item" {
        return Err(RichListNumberingError::Target);
    }
    super::ast_properties::property(node, ITEM_VALUE)
        .map(|value| {
            value
                .as_integer()
                .map(PropertyInteger::get)
                .and_then(|value| u32::try_from(value).ok())
                .filter(|value| (1..=MAX_ORDERED_LIST_ORDINAL).contains(value))
                .ok_or(RichListNumberingError::Value)
        })
        .transpose()
}

/// Read the stored V6 bullet marker of one admitted bullet list.
/// # Errors
/// Rejects a language without list markers, unproven documents and non-bullet targets.
pub fn read_bullet_style(
    context: &EditorContext,
    document: &RichDocument,
    list: &BlockId,
) -> Result<Option<RichBulletStyle>, RichListNumberingError> {
    if !context.schema().supports_rich_list_markers()
        || !document.document().is_proven_for(context.schema(), context.limits())
    {
        return Err(RichListNumberingError::MarkerProfile);
    }
    let path = document.block_path(list).ok_or(RichListNumberingError::Target)?;
    let node = document.document().node_at(path).map_err(|_| RichListNumberingError::Target)?;
    bullet_style(node.as_element().ok_or(RichListNumberingError::Target)?)
}

/// Read the explicit V6 ordinal of one admitted list item.
/// # Errors
/// Rejects a language without list markers, unproven documents and non-item targets.
pub fn read_item_value(
    context: &EditorContext,
    document: &RichDocument,
    item: &BlockId,
) -> Result<Option<u32>, RichListNumberingError> {
    if !context.schema().supports_rich_list_markers()
        || !document.document().is_proven_for(context.schema(), context.limits())
    {
        return Err(RichListNumberingError::MarkerProfile);
    }
    let path = document.block_path(item).ok_or(RichListNumberingError::Target)?;
    let node = document.document().node_at(path).map_err(|_| RichListNumberingError::Target)?;
    item_value(node.as_element().ok_or(RichListNumberingError::Target)?)
}

/// Exact admitted numbering of one ordered list.
///
/// `start` is always explicit (it is required on every rich ordered list). A
/// reversed list displays `start, start - 1, ...`; ordinals may reach zero or
/// below, exactly as an HTML `<ol reversed start>` presents them.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct RichListNumbering {
    start: OrderedListStart,
    style: Option<RichListNumberStyle>,
    reversed: bool,
    legal: bool,
}

impl RichListNumbering {
    /// Explicit first displayed ordinal.
    #[must_use]
    pub const fn start(self) -> OrderedListStart {
        self.start
    }
    /// Authored marker style; `None` leaves the host/user-agent default (decimal).
    #[must_use]
    pub const fn style(self) -> Option<RichListNumberStyle> {
        self.style
    }
    /// Whether ordinals count down from `start`.
    #[must_use]
    pub const fn reversed(self) -> bool {
        self.reversed
    }
    /// Whether this list stores rich V6 legal multi-level numbering (`1.`, `1.2.`), which
    /// also applies to the ordered lists nested directly in its items.
    #[must_use]
    pub const fn legal(self) -> bool {
        self.legal
    }
    /// Displayed ordinal of the zero-based item, which may be zero or negative when reversed.
    #[must_use]
    pub fn ordinal_at(self, index: u32) -> i64 {
        let start = i64::from(self.start.get());
        if self.reversed { start - i64::from(index) } else { start + i64::from(index) }
    }
    pub(crate) fn from_node(node: &ElementNode) -> Result<Self, RichListNumberingError> {
        if !supports_kind(node.kind().as_str()) {
            return Err(RichListNumberingError::Target);
        }
        let start = super::ast_properties::property(node, "start")
            .and_then(PropertyValue::as_integer)
            .map(PropertyInteger::get)
            .and_then(|value| u32::try_from(value).ok())
            .and_then(|value| OrderedListStart::try_new(value).ok())
            .ok_or(RichListNumberingError::Value)?;
        let style = super::ast_properties::property(node, STYLE)
            .map(|value| {
                value
                    .as_integer()
                    .map(PropertyInteger::get)
                    .and_then(|value| u8::try_from(value).ok())
                    .ok_or(RichListNumberingError::Value)
                    .and_then(RichListNumberStyle::try_from)
            })
            .transpose()?;
        let reversed = match super::ast_properties::property(node, REVERSED) {
            None => false,
            Some(value) if value.as_boolean() == Some(true) => true,
            Some(_) => return Err(RichListNumberingError::Value),
        };
        let legal = match super::ast_properties::property(node, LEGAL) {
            None => false,
            Some(value) if value.as_boolean() == Some(true) => true,
            Some(_) => return Err(RichListNumberingError::Value),
        };
        Ok(Self { start, style, reversed, legal })
    }
    /// Read one admitted ordered list under its exact explicit rich V4 context.
    /// # Errors
    /// Rejects incompatible profile/proof/limits, absent IDs and non-ordered nodes.
    pub fn read(
        context: &EditorContext,
        document: &RichDocument,
        list: &BlockId,
    ) -> Result<Self, RichListNumberingError> {
        if !context.schema().supports_rich_list_numbering()
            || !document.document().is_proven_for(context.schema(), context.limits())
        {
            return Err(RichListNumberingError::Profile);
        }
        let path = document.block_path(list).ok_or(RichListNumberingError::Target)?;
        let node = document.document().node_at(path).map_err(|_| RichListNumberingError::Target)?;
        Self::from_node(node.as_element().ok_or(RichListNumberingError::Target)?)
    }
}

/// A nonempty typed numbering patch; no arbitrary property name crosses this boundary.
///
/// Style distinguishes keep, set and clear. `reversed` is keep (`None`) or an
/// explicit Boolean; `false` removes the canonical flag. `start` is keep or one
/// checked explicit ordinal, so a reversal and its start change can be one edit.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct RichListNumberingPatch {
    style: RichLayoutChange<RichListNumberStyle>,
    reversed: Option<bool>,
    start: Option<OrderedListStart>,
    legal: Option<bool>,
}

impl RichListNumberingPatch {
    /// Construct one complete intent without silently filling omitted fields.
    /// # Errors
    /// Rejects an all-keep request.
    pub const fn try_new(
        style: RichLayoutChange<RichListNumberStyle>,
        reversed: Option<bool>,
        start: Option<OrderedListStart>,
    ) -> Result<Self, RichListNumberingError> {
        if matches!(style, RichLayoutChange::Keep) && reversed.is_none() && start.is_none() {
            return Err(RichListNumberingError::EmptyPatch);
        }
        Ok(Self { style, reversed, start, legal: None })
    }
    /// Remove both optional V4 numbering properties, keeping the explicit start.
    #[must_use]
    pub const fn clear() -> Self {
        Self { style: RichLayoutChange::Clear, reversed: Some(false), start: None, legal: None }
    }
    /// Construct one complete rich V6 intent that may also set or remove stored legal
    /// numbering (`Some(false)` removes it).
    /// # Errors
    /// Rejects an all-keep request.
    pub const fn try_with_legal(
        style: RichLayoutChange<RichListNumberStyle>,
        reversed: Option<bool>,
        start: Option<OrderedListStart>,
        legal: Option<bool>,
    ) -> Result<Self, RichListNumberingError> {
        if matches!(style, RichLayoutChange::Keep)
            && reversed.is_none()
            && start.is_none()
            && legal.is_none()
        {
            return Err(RichListNumberingError::EmptyPatch);
        }
        Ok(Self { style, reversed, start, legal })
    }
    /// Exact legal-numbering intent; `None` keeps the observed value.
    #[must_use]
    pub const fn legal(self) -> Option<bool> {
        self.legal
    }
    /// Exact style intent.
    #[must_use]
    pub const fn style(self) -> RichLayoutChange<RichListNumberStyle> {
        self.style
    }
    /// Exact reversed intent; `None` keeps the observed value.
    #[must_use]
    pub const fn reversed(self) -> Option<bool> {
        self.reversed
    }
    /// Exact start intent; `None` keeps the observed start.
    #[must_use]
    pub const fn start(self) -> Option<OrderedListStart> {
        self.start
    }
    /// Derive the exact complete result, retaining every kept observed field.
    #[must_use]
    pub const fn apply_to(self, previous: RichListNumbering) -> RichListNumbering {
        RichListNumbering {
            start: match self.start {
                Some(start) => start,
                None => previous.start,
            },
            style: match self.style {
                RichLayoutChange::Keep => previous.style,
                RichLayoutChange::Set(style) => Some(style),
                RichLayoutChange::Clear => None,
            },
            reversed: match self.reversed {
                Some(reversed) => reversed,
                None => previous.reversed,
            },
            legal: match self.legal {
                Some(legal) => legal,
                None => previous.legal,
            },
        }
    }
    pub(crate) fn properties(self) -> Vec<(&'static str, Option<PropertyValue>)> {
        let mut result = vec![];
        match self.style {
            RichLayoutChange::Keep => {}
            RichLayoutChange::Clear => result.push((STYLE, None)),
            RichLayoutChange::Set(style) => {
                result.push((STYLE, Some(integer(style.code().into()))));
            }
        }
        if let Some(reversed) = self.reversed {
            result.push((REVERSED, reversed.then(|| PropertyValue::boolean(true))));
        }
        if let Some(legal) = self.legal {
            result.push((LEGAL, legal.then(|| PropertyValue::boolean(true))));
        }
        if let Some(start) = self.start {
            result.push(("start", Some(integer(start.get().into()))));
        }
        result
    }
}

fn integer(value: i64) -> PropertyValue {
    PropertyValue::from_integer(
        PropertyInteger::try_new(value).unwrap_or_else(|_| unreachable!("bounded list integer")),
    )
}

pub(crate) fn supports_kind(kind: &str) -> bool {
    kind == "breditor/ordered-list"
}

pub(crate) fn allows_property(kind: &str, name: &QualifiedName, markers: bool) -> bool {
    if name.namespace() != "breditor" {
        return false;
    }
    match (kind, name.local_name()) {
        ("breditor/ordered-list", STYLE | REVERSED) => true,
        ("breditor/ordered-list", LEGAL)
        | ("breditor/bullet-list", BULLET_STYLE)
        | ("breditor/list-item", ITEM_VALUE) => markers,
        _ => false,
    }
}

/// Whether `kind` carries a list-marker value law (ordered list, and with V6 markers
/// also bullet lists and list items).
pub(crate) fn validates_kind(kind: &str, markers: bool) -> bool {
    supports_kind(kind)
        || (markers && matches!(kind, "breditor/bullet-list" | "breditor/list-item"))
}

/// Whether an ordered list counts down. Old profiles never admit the flag.
pub(crate) fn is_reversed(node: &ElementNode) -> bool {
    super::ast_properties::property(node, REVERSED).and_then(PropertyValue::as_boolean)
        == Some(true)
}

/// First ordinal of a continuation that begins `offset` items into `source`.
///
/// Ascending lists add the offset. Reversed lists subtract it. A V6 explicit item
/// ordinal restarts the count at that item, exactly as [`displayed_ordinals`] shows it.
/// `None` means the continuation start is outside the positive native ordinal domain.
pub(crate) fn continuation_start(source: &ElementNode, offset: usize) -> Option<u32> {
    let value = displayed_ordinal(source, offset)?;
    u32::try_from(value).ok().filter(|value| (1..=MAX_ORDERED_LIST_ORDINAL).contains(value))
}

/// Displayed ordinal of the item at `index` (which may be one past the last item) of an
/// ordered list, following HTML `<ol start reversed>` and `<li value>` semantics.
fn displayed_ordinal(source: &ElementNode, index: usize) -> Option<i64> {
    let start = super::ast_properties::property(source, "start")
        .and_then(PropertyValue::as_integer)
        .map(PropertyInteger::get)?;
    let step = if is_reversed(source) { -1 } else { 1 };
    // The nearest explicit item ordinal at or before `index` anchors the count.
    let anchor = source.children().iter().take(index.saturating_add(1)).enumerate().rev().find_map(
        |(position, child)| {
            child
                .as_element()
                .and_then(|item| super::ast_properties::property(item, ITEM_VALUE))
                .and_then(PropertyValue::as_integer)
                .map(|value| (position, value.get()))
        },
    );
    let (base_index, base) = anchor.unwrap_or((0, start));
    let distance = i64::try_from(index.checked_sub(base_index)?).ok()?;
    base.checked_add(distance.checked_mul(step)?)
}

/// Displayed ordinal of every item of one ordered list (V4 start/reversal plus V6 item
/// ordinals). Used by renderers, exporters and tests; bullet lists have no ordinals.
#[must_use]
pub fn displayed_ordinals(list: &ElementNode) -> Vec<i64> {
    (0..list.children().len()).filter_map(|index| displayed_ordinal(list, index)).collect()
}

/// Rebuilt ordered-list nodes keep the source list's own V4 numbering properties.
///
/// A replacement that is not an ordered list (for example a bullet list) never
/// acquires them. Sources without these properties return the replacement
/// unchanged, so V1–V3 rewrites stay byte-exact.
pub(crate) fn retain(source: &NodeRef, replacement: NodeRef) -> Option<NodeRef> {
    let source = source.as_element()?;
    if !replacement.as_element().is_some_and(|node| supports_kind(node.kind().as_str())) {
        return Some(replacement);
    }
    let replacement_kind = replacement.as_element()?.kind().as_str().to_owned();
    if source.kind().as_str() != replacement_kind {
        // A kind change (bullet to numbered or back) never carries a marker across.
        return Some(replacement);
    }
    let locals: &[&'static str] = match replacement_kind.as_str() {
        "breditor/ordered-list" => &[STYLE, REVERSED, LEGAL],
        "breditor/bullet-list" => &[BULLET_STYLE],
        _ => return Some(replacement),
    };
    let changes: Vec<_> = locals
        .iter()
        .map(|local| (*local, super::ast_properties::property(source, local).cloned()))
        .collect();
    if changes.iter().all(|(_, value)| value.is_none()) {
        return Some(replacement);
    }
    super::actions::rewrite_properties::with_properties(&replacement, changes).ok()
}

/// Complete-tree value law for list-marker properties on one list or list item. Without
/// V6 markers, `decimal-leading-zero` is refused (the other marker properties are not
/// declared at all there).
pub(crate) fn validate(node: &ElementNode, markers: bool) -> Result<(), &'static str> {
    const INVALID: &str = "invalid bounded list numbering value";
    match node.kind().as_str() {
        "breditor/ordered-list" => {
            let numbering = RichListNumbering::from_node(node).map_err(|_| INVALID)?;
            if numbering.legal() && !markers {
                return Err(INVALID);
            }
            match numbering.style() {
                Some(style) => style.admit(markers).map(|_| ()).map_err(|_| INVALID),
                None => Ok(()),
            }
        }
        "breditor/bullet-list" => bullet_style(node).map(|_| ()).map_err(|_| INVALID),
        "breditor/list-item" => item_value(node).map(|_| ()).map_err(|_| INVALID),
        _ => Ok(()),
    }
}
