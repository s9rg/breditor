//! Host configuration narrowing the standard inline V1 font and color domains.
//!
//! The standard inline V1 schema admits every RGB24 text/background color,
//! every integer CSS-pixel size from 8 through 96 and four font-family presets.
//! A host often wants less: a short font list with real fallback stacks, a size
//! range and step, and a palette instead of free colors. This record says so.
//!
//! It is a strict versioned host record, never a document, schema or history
//! value: it does not change the compiled schema, its fingerprint or any stored
//! document, and documents that already carry other values stay valid. It only
//! decides what the host's own entry points admit — toolbar controls, API calls
//! and foreign imports (HTML, Markdown with HTML, DOCX) — and how an outside
//! value is handled: kept, adjusted (clamped, snapped, nearest palette color,
//! default family) or rejected. See `docs/FONT_AND_COLOR_POLICY.md`.
//!
//! Parsing is complete and fail-closed: unknown or missing keys, wrong types,
//! out-of-domain numbers, duplicates and unsafe font names reject the whole
//! record with one typed [`StandardInlineValuePolicyErrorV1`]. Nothing panics.
use serde::Serialize;
use serde_json::{Map, Value};

/// Stable record format name.
pub const STANDARD_INLINE_VALUE_POLICY_V1_FORMAT: &str = "breditor/standard-inline-value-policy";
/// Largest accepted policy JSON text, in UTF-8 bytes.
pub const STANDARD_INLINE_VALUE_POLICY_V1_MAX_BYTES: usize = 64 * 1024;
/// Most font-family names one stack may list.
pub const STANDARD_FONT_STACK_V1_MAX_NAMES: usize = 8;
/// Longest font-family name or display label, in Unicode scalar values.
pub const STANDARD_INLINE_VALUE_POLICY_V1_MAX_LABEL: usize = 64;
/// Most entries in one color palette.
pub const STANDARD_COLOR_PALETTE_V1_MAX_ENTRIES: usize = 32;
/// Most source names a font-family match inspects.
pub const STANDARD_FONT_MATCH_V1_MAX_NAMES: usize = 64;
/// Smallest and largest size the standard inline V1 schema admits.
const SCHEMA_PIXELS: (i64, i64) = (8, 96);
const RGB24_MAX: i64 = 0x00ff_ffff;

/// The four standard inline V1 font-family presets (the schema's `breditor-inline/family` integer).
#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash, Ord, PartialOrd)]
pub enum StandardFontPresetV1 {
    /// Value 1, token `system`, canonical generic `system-ui`.
    System,
    /// Value 2, token `sans`, canonical generic `sans-serif`.
    Sans,
    /// Value 3, token `serif`, canonical generic `serif`.
    Serif,
    /// Value 4, token `mono`, canonical generic `monospace`.
    Mono,
}
const PRESETS: [StandardFontPresetV1; 4] = [
    StandardFontPresetV1::System,
    StandardFontPresetV1::Sans,
    StandardFontPresetV1::Serif,
    StandardFontPresetV1::Mono,
];
impl StandardFontPresetV1 {
    /// Schema integer stored in `breditor-inline/family`.
    #[must_use]
    pub const fn value(self) -> u8 {
        match self {
            Self::System => 1,
            Self::Sans => 2,
            Self::Serif => 3,
            Self::Mono => 4,
        }
    }
    /// Stable configuration token.
    #[must_use]
    pub const fn token(self) -> &'static str {
        match self {
            Self::System => "system",
            Self::Sans => "sans",
            Self::Serif => "serif",
            Self::Mono => "mono",
        }
    }
    /// The CSS generic family this preset stands for; every configured stack lists it.
    #[must_use]
    pub const fn generic(self) -> &'static str {
        match self {
            Self::System => "system-ui",
            Self::Sans => "sans-serif",
            Self::Serif => "serif",
            Self::Mono => "monospace",
        }
    }
    /// Preset for a schema integer.
    #[must_use]
    pub fn from_value(value: i64) -> Option<Self> {
        PRESETS.into_iter().find(|p| i64::from(p.value()) == value)
    }
    fn from_token(token: &str) -> Option<Self> {
        PRESETS.into_iter().find(|p| p.token() == token)
    }
    fn from_generic(name: &str) -> Option<Self> {
        PRESETS.into_iter().find(|p| p.generic().eq_ignore_ascii_case(name))
    }
}

/// What happens to a valid schema value the policy does not list.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash)]
pub enum StandardOutsidePolicyV1 {
    /// Drop the value (the text keeps no such format) and report it.
    Reject,
    /// Replace it with the nearest admitted value (clamp, nearest palette color, default family).
    Adjust,
}

/// Accepted CSS color syntaxes when parsing foreign styles (HTML, Markdown with HTML).
#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash, Ord, PartialOrd)]
pub enum StandardColorSyntaxV1 {
    /// `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa` (alpha must be opaque).
    Hex,
    /// `rgb()`/`rgba()` with opaque alpha.
    Rgb,
    /// `hsl()`/`hsla()` with opaque alpha.
    Hsl,
    /// The documented CSS named-color subset.
    Named,
}
const SYNTAXES: [StandardColorSyntaxV1; 4] = [
    StandardColorSyntaxV1::Hex,
    StandardColorSyntaxV1::Rgb,
    StandardColorSyntaxV1::Hsl,
    StandardColorSyntaxV1::Named,
];
impl StandardColorSyntaxV1 {
    /// Stable configuration token.
    #[must_use]
    pub const fn token(self) -> &'static str {
        match self {
            Self::Hex => "hex",
            Self::Rgb => "rgb",
            Self::Hsl => "hsl",
            Self::Named => "named",
        }
    }
}

/// One configured font family: a preset, its display label and its CSS stack.
#[derive(Clone, Debug, Eq, PartialEq, Hash)]
pub struct StandardFontFamilyV1 {
    preset: StandardFontPresetV1,
    label: String,
    stack: Vec<String>,
}
impl StandardFontFamilyV1 {
    /// Schema preset this entry renders.
    #[must_use]
    pub const fn preset(&self) -> StandardFontPresetV1 {
        self.preset
    }
    /// Host display label.
    #[must_use]
    pub fn label(&self) -> &str {
        &self.label
    }
    /// CSS family names in fallback order; the last one is a generic family.
    #[must_use]
    pub fn stack(&self) -> &[String] {
        &self.stack
    }
}

/// One palette entry.
#[derive(Clone, Debug, Eq, PartialEq, Hash)]
pub struct StandardPaletteEntryV1 {
    label: String,
    rgb24: u32,
}
impl StandardPaletteEntryV1 {
    /// Host display label.
    #[must_use]
    pub fn label(&self) -> &str {
        &self.label
    }
    /// The RGB24 value.
    #[must_use]
    pub const fn rgb24(&self) -> u32 {
        self.rgb24
    }
}

/// Free colors or a closed palette for one color channel.
#[derive(Clone, Debug, Eq, PartialEq, Hash)]
pub enum StandardColorValuesV1 {
    /// Every RGB24 value is admitted.
    Free,
    /// Only these values; `outside` decides about others.
    Palette {
        /// Ordered, distinct entries; the first is the default.
        entries: Vec<StandardPaletteEntryV1>,
        /// `Adjust` picks the nearest entry (squared RGB distance, first on ties).
        outside: StandardOutsidePolicyV1,
    },
}

/// Policy for one color channel (text or background/highlight).
#[derive(Clone, Debug, Eq, PartialEq, Hash)]
pub struct StandardColorPolicyV1 {
    syntaxes: Vec<StandardColorSyntaxV1>,
    values: StandardColorValuesV1,
}
impl StandardColorPolicyV1 {
    /// Accepted foreign CSS syntaxes, in canonical order.
    #[must_use]
    pub fn syntaxes(&self) -> &[StandardColorSyntaxV1] {
        &self.syntaxes
    }
    /// Free or palette values.
    #[must_use]
    pub const fn values(&self) -> &StandardColorValuesV1 {
        &self.values
    }
}

/// Size range, step and out-of-range handling, in integer CSS pixels.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash)]
pub struct StandardTextSizePolicyV1 {
    minimum: u8,
    maximum: u8,
    step: u8,
    outside: StandardOutsidePolicyV1,
}
impl StandardTextSizePolicyV1 {
    /// Smallest admitted size.
    #[must_use]
    pub const fn minimum(&self) -> u8 {
        self.minimum
    }
    /// Largest admitted size; `maximum - minimum` is a multiple of `step`.
    #[must_use]
    pub const fn maximum(&self) -> u8 {
        self.maximum
    }
    /// Admitted sizes are `minimum + k * step`.
    #[must_use]
    pub const fn step(&self) -> u8 {
        self.step
    }
    /// `Adjust` clamps out-of-range sizes; off-step sizes inside the range always snap.
    #[must_use]
    pub const fn outside(&self) -> StandardOutsidePolicyV1 {
        self.outside
    }
}

/// The standard inline value kinds a policy governs.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash)]
pub enum StandardInlineValueKindV1 {
    /// `breditor-inline/text-color` RGB24.
    TextColor,
    /// `breditor-inline/background-color` RGB24 (highlight).
    BackgroundColor,
    /// `breditor-inline/text-size` pixels.
    TextSize,
    /// `breditor-inline/font-family` preset integer.
    FontFamily,
}
impl StandardInlineValueKindV1 {
    /// Stable request token.
    #[must_use]
    pub const fn token(self) -> &'static str {
        match self {
            Self::TextColor => "text-color",
            Self::BackgroundColor => "background-color",
            Self::TextSize => "text-size",
            Self::FontFamily => "font-family",
        }
    }
    /// Kind for a request token.
    #[must_use]
    pub fn from_token(token: &str) -> Option<Self> {
        [Self::TextColor, Self::BackgroundColor, Self::TextSize, Self::FontFamily]
            .into_iter()
            .find(|k| k.token() == token)
    }
}

/// Outcome of admitting one value.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash)]
pub enum StandardInlineValueAdmissionV1 {
    /// The value is admitted unchanged.
    Kept(u32),
    /// The value was replaced by this admitted value (report an approximation).
    Adjusted(u32),
    /// The value is not admitted; drop the format (report the loss).
    Rejected,
}

/// A font-family match against the configured stacks.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash)]
pub struct StandardFontMatchV1 {
    preset: StandardFontPresetV1,
    first: bool,
}
impl StandardFontMatchV1 {
    /// Matched configured preset.
    #[must_use]
    pub const fn preset(&self) -> StandardFontPresetV1 {
        self.preset
    }
    /// Whether the source's first (preferred) name matched; otherwise a fallback name did.
    #[must_use]
    pub const fn first(&self) -> bool {
        self.first
    }
}

/// Why a policy record was refused; [`code`](Self::code) is the stable wire spelling.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash, thiserror::Error)]
pub enum StandardInlineValuePolicyErrorV1 {
    /// Not JSON, too large, or a value has the wrong type, a missing or unknown key, or an unknown token.
    #[error("malformed standard inline value policy")]
    Shape,
    /// The `format` or `formatVersion` is not this record.
    #[error("unsupported standard inline value policy format")]
    Format,
    /// The family list is empty, longer than four entries, or repeats a preset.
    #[error("invalid font-family list")]
    FontFamilies,
    /// A family or palette label is empty, blank, too long or contains control characters.
    #[error("invalid display label")]
    Label,
    /// A font stack is empty, too long, has an unsafe name, repeats a name, does not end in a
    /// generic family, or omits its preset's generic family.
    #[error("invalid font stack")]
    FontStack,
    /// Two families list the same non-generic font name.
    #[error("font name listed by two families")]
    FontNameConflict,
    /// The unit is not `px`, or the size range is empty or outside 8 through 96.
    #[error("invalid text-size range")]
    TextSizeRange,
    /// The step is outside 1 through 88 or does not divide the range.
    #[error("invalid text-size step")]
    TextSizeStep,
    /// The syntax list is empty, unordered or repeats a syntax.
    #[error("invalid color syntax list")]
    ColorSyntaxes,
    /// A palette is empty, too long, has a non-`#rrggbb` color or repeats a color.
    #[error("invalid color palette")]
    ColorPalette,
}
impl StandardInlineValuePolicyErrorV1 {
    /// Stable kebab-case error code, shared with the TypeScript mirror.
    #[must_use]
    pub const fn code(self) -> &'static str {
        match self {
            Self::Shape => "shape",
            Self::Format => "format",
            Self::FontFamilies => "font-families",
            Self::Label => "label",
            Self::FontStack => "font-stack",
            Self::FontNameConflict => "font-name-conflict",
            Self::TextSizeRange => "text-size-range",
            Self::TextSizeStep => "text-size-step",
            Self::ColorSyntaxes => "color-syntaxes",
            Self::ColorPalette => "color-palette",
        }
    }
}
type Error = StandardInlineValuePolicyErrorV1;

/// A validated, immutable standard inline value policy.
#[derive(Clone, Debug, Eq, PartialEq, Hash)]
pub struct StandardInlineValuePolicyV1 {
    families: Vec<StandardFontFamilyV1>,
    unlisted_family: StandardOutsidePolicyV1,
    text_size: StandardTextSizePolicyV1,
    text_color: StandardColorPolicyV1,
    background_color: StandardColorPolicyV1,
}

impl StandardInlineValuePolicyV1 {
    /// The permissive policy equal to the schema domains: four presets with the reference
    /// stacks, 8–96 px in steps of 1 and free colors in every syntax.
    #[must_use]
    pub fn schema_default() -> Self {
        let family = |preset, label: &str, stack: &[&str]| StandardFontFamilyV1 {
            preset,
            label: label.to_owned(),
            stack: stack.iter().map(|s| (*s).to_owned()).collect(),
        };
        let color = || StandardColorPolicyV1 {
            syntaxes: SYNTAXES.to_vec(),
            values: StandardColorValuesV1::Free,
        };
        Self {
            families: vec![
                family(
                    StandardFontPresetV1::System,
                    "System",
                    &["system-ui", "-apple-system", "BlinkMacSystemFont", "sans-serif"],
                ),
                family(
                    StandardFontPresetV1::Sans,
                    "Sans serif",
                    &["Arial", "Helvetica", "Calibri", "sans-serif"],
                ),
                family(
                    StandardFontPresetV1::Serif,
                    "Serif",
                    &["Georgia", "Times New Roman", "Times", "serif"],
                ),
                family(
                    StandardFontPresetV1::Mono,
                    "Monospace",
                    &["ui-monospace", "Courier New", "Courier", "monospace"],
                ),
            ],
            unlisted_family: StandardOutsidePolicyV1::Reject,
            text_size: StandardTextSizePolicyV1 {
                minimum: 8,
                maximum: 96,
                step: 1,
                outside: StandardOutsidePolicyV1::Reject,
            },
            text_color: color(),
            background_color: color(),
        }
    }

    /// Strictly parse and validate one policy JSON text.
    /// # Errors
    /// Any malformed, unknown, missing or out-of-domain field rejects the whole record.
    pub fn try_from_json(input: &str) -> Result<Self, Error> {
        if input.len() > STANDARD_INLINE_VALUE_POLICY_V1_MAX_BYTES {
            return Err(Error::Shape);
        }
        let value: Value = serde_json::from_str(input).map_err(|_| Error::Shape)?;
        Self::try_from_value(&value)
    }

    /// Strictly validate one already-parsed policy value.
    /// # Errors
    /// See [`try_from_json`](Self::try_from_json).
    pub fn try_from_value(value: &Value) -> Result<Self, Error> {
        let root = object(
            value,
            &["format", "formatVersion", "fontFamily", "textSize", "textColor", "backgroundColor"],
        )?;
        if string(&root["format"])? != STANDARD_INLINE_VALUE_POLICY_V1_FORMAT
            || integer(&root["formatVersion"])? != 1
        {
            return Err(Error::Format);
        }
        let (families, unlisted_family) = font_family(&root["fontFamily"])?;
        let text_size = text_size(&root["textSize"])?;
        let text_color = color(&root["textColor"])?;
        let background_color = color(&root["backgroundColor"])?;
        Ok(Self { families, unlisted_family, text_size, text_color, background_color })
    }

    /// Canonical JSON text: fixed key order, lowercase colors, otherwise the input values.
    #[must_use]
    pub fn to_json(&self) -> String {
        serde_json::to_string(&self.wire()).unwrap_or_default()
    }

    /// Configured families, the first being the default.
    #[must_use]
    pub fn families(&self) -> &[StandardFontFamilyV1] {
        &self.families
    }
    /// Handling of a valid preset the policy does not list.
    #[must_use]
    pub const fn unlisted_family(&self) -> StandardOutsidePolicyV1 {
        self.unlisted_family
    }
    /// Size policy.
    #[must_use]
    pub const fn text_size(&self) -> &StandardTextSizePolicyV1 {
        &self.text_size
    }
    /// Text color policy.
    #[must_use]
    pub const fn text_color(&self) -> &StandardColorPolicyV1 {
        &self.text_color
    }
    /// Background/highlight color policy.
    #[must_use]
    pub const fn background_color(&self) -> &StandardColorPolicyV1 {
        &self.background_color
    }

    /// Admit one schema value of `kind`. Values outside the schema domain are always rejected.
    #[must_use]
    pub fn admit(
        &self,
        kind: StandardInlineValueKindV1,
        value: i64,
    ) -> StandardInlineValueAdmissionV1 {
        use StandardInlineValueAdmissionV1 as A;
        match kind {
            StandardInlineValueKindV1::TextColor => admit_color(&self.text_color, value),
            StandardInlineValueKindV1::BackgroundColor => {
                admit_color(&self.background_color, value)
            }
            StandardInlineValueKindV1::TextSize => self.admit_size(value),
            StandardInlineValueKindV1::FontFamily => {
                let Some(preset) = StandardFontPresetV1::from_value(value) else {
                    return A::Rejected;
                };
                if self.families.iter().any(|f| f.preset == preset) {
                    return A::Kept(u32::from(preset.value()));
                }
                match (self.unlisted_family, self.families.first()) {
                    (StandardOutsidePolicyV1::Adjust, Some(first)) => {
                        A::Adjusted(u32::from(first.preset.value()))
                    }
                    _ => A::Rejected,
                }
            }
        }
    }

    fn admit_size(&self, value: i64) -> StandardInlineValueAdmissionV1 {
        use StandardInlineValueAdmissionV1 as A;
        let s = &self.text_size;
        let (minimum, maximum, step) =
            (i64::from(s.minimum), i64::from(s.maximum), i64::from(s.step));
        let adjusted = |v: i64| A::Adjusted(u32::try_from(v).unwrap_or_default());
        if value < minimum || value > maximum {
            return match s.outside {
                StandardOutsidePolicyV1::Reject => A::Rejected,
                StandardOutsidePolicyV1::Adjust => adjusted(value.clamp(minimum, maximum)),
            };
        }
        let offset = (value - minimum) % step;
        if offset == 0 {
            return A::Kept(u32::try_from(value).unwrap_or_default());
        }
        // Nearest step, half rounds up; the range end is always a step.
        let lower = value - offset;
        let snapped =
            if offset * 2 >= step && lower + step <= maximum { lower + step } else { lower };
        adjusted(snapped)
    }

    /// Match foreign font-family names (already unquoted, in source order) against the stacks.
    ///
    /// The first source name that a family lists as a non-generic name, or that is the canonical
    /// generic of a configured preset, decides. Names are compared ASCII case-insensitively;
    /// at most [`STANDARD_FONT_MATCH_V1_MAX_NAMES`] are inspected.
    #[must_use]
    pub fn match_font_family(&self, names: &[&str]) -> Option<StandardFontMatchV1> {
        for (index, name) in names.iter().take(STANDARD_FONT_MATCH_V1_MAX_NAMES).enumerate() {
            let name = name.trim();
            let listed = self.families.iter().find(|f| {
                f.stack.iter().any(|s| {
                    StandardFontPresetV1::from_generic(s).is_none() && s.eq_ignore_ascii_case(name)
                })
            });
            let preset = listed.map(|f| f.preset).or_else(|| {
                StandardFontPresetV1::from_generic(name)
                    .filter(|p| self.families.iter().any(|f| f.preset == *p))
            });
            if let Some(preset) = preset {
                return Some(StandardFontMatchV1 { preset, first: index == 0 });
            }
        }
        None
    }

    fn wire(&self) -> WirePolicy<'_> {
        WirePolicy {
            format: STANDARD_INLINE_VALUE_POLICY_V1_FORMAT,
            format_version: 1,
            font_family: WireFontFamily {
                families: self
                    .families
                    .iter()
                    .map(|f| WireFamily {
                        preset: f.preset.token(),
                        label: &f.label,
                        stack: &f.stack,
                    })
                    .collect(),
                unlisted: outside_token(self.unlisted_family, "default"),
            },
            text_size: WireTextSize {
                unit: "px",
                minimum: self.text_size.minimum,
                maximum: self.text_size.maximum,
                step: self.text_size.step,
                out_of_range: outside_token(self.text_size.outside, "clamp"),
            },
            text_color: wire_color(&self.text_color),
            background_color: wire_color(&self.background_color),
        }
    }
}

fn admit_color(policy: &StandardColorPolicyV1, value: i64) -> StandardInlineValueAdmissionV1 {
    use StandardInlineValueAdmissionV1 as A;
    let Ok(rgb) = u32::try_from(value) else {
        return A::Rejected;
    };
    if value > RGB24_MAX {
        return A::Rejected;
    }
    match &policy.values {
        StandardColorValuesV1::Free => A::Kept(rgb),
        StandardColorValuesV1::Palette { entries, outside } => {
            if entries.iter().any(|e| e.rgb24 == rgb) {
                return A::Kept(rgb);
            }
            if *outside == StandardOutsidePolicyV1::Reject {
                return A::Rejected;
            }
            let distance = |other: u32| {
                [16, 8, 0].iter().fold(0_i64, |sum, shift| {
                    let d = i64::from((rgb >> shift) & 0xff) - i64::from((other >> shift) & 0xff);
                    sum + d * d
                })
            };
            let mut best: Option<(i64, u32)> = None;
            for entry in entries {
                let d = distance(entry.rgb24);
                if best.is_none_or(|(b, _)| d < b) {
                    best = Some((d, entry.rgb24));
                }
            }
            best.map_or(A::Rejected, |(_, v)| A::Adjusted(v))
        }
    }
}

const fn outside_token(outside: StandardOutsidePolicyV1, adjust: &'static str) -> &'static str {
    match outside {
        StandardOutsidePolicyV1::Reject => "reject",
        StandardOutsidePolicyV1::Adjust => adjust,
    }
}
fn wire_color(policy: &StandardColorPolicyV1) -> WireColor<'_> {
    WireColor {
        syntaxes: policy.syntaxes.iter().map(|s| s.token()).collect(),
        values: match &policy.values {
            StandardColorValuesV1::Free => WireValues::Free { kind: "free" },
            StandardColorValuesV1::Palette { entries, outside } => WireValues::Palette {
                kind: "palette",
                entries: entries
                    .iter()
                    .map(|e| WireEntry { label: &e.label, color: format!("#{:06x}", e.rgb24) })
                    .collect(),
                off_palette: outside_token(*outside, "nearest"),
            },
        },
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WirePolicy<'a> {
    format: &'static str,
    format_version: u8,
    font_family: WireFontFamily<'a>,
    text_size: WireTextSize,
    text_color: WireColor<'a>,
    background_color: WireColor<'a>,
}
#[derive(Serialize)]
struct WireFontFamily<'a> {
    families: Vec<WireFamily<'a>>,
    unlisted: &'static str,
}
#[derive(Serialize)]
struct WireFamily<'a> {
    preset: &'static str,
    label: &'a str,
    stack: &'a [String],
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WireTextSize {
    unit: &'static str,
    minimum: u8,
    maximum: u8,
    step: u8,
    out_of_range: &'static str,
}
#[derive(Serialize)]
struct WireColor<'a> {
    syntaxes: Vec<&'static str>,
    values: WireValues<'a>,
}
#[derive(Serialize)]
#[serde(untagged)]
enum WireValues<'a> {
    Free {
        kind: &'static str,
    },
    Palette {
        kind: &'static str,
        entries: Vec<WireEntry<'a>>,
        #[serde(rename = "offPalette")]
        off_palette: &'static str,
    },
}
#[derive(Serialize)]
struct WireEntry<'a> {
    label: &'a str,
    color: String,
}

// --- Strict readers (shared order with the TypeScript mirror) -------------------------------

fn object<'a>(value: &'a Value, keys: &[&str]) -> Result<&'a Map<String, Value>, Error> {
    let map = value.as_object().ok_or(Error::Shape)?;
    if map.len() != keys.len() || keys.iter().any(|k| !map.contains_key(*k)) {
        return Err(Error::Shape);
    }
    Ok(map)
}
fn string(value: &Value) -> Result<&str, Error> {
    value.as_str().ok_or(Error::Shape)
}
fn integer(value: &Value) -> Result<i64, Error> {
    // JSON integers only; `8.0`, fractions and values beyond i64 are shapes errors.
    if !value.is_i64() && !value.is_u64() {
        return Err(Error::Shape);
    }
    value.as_i64().ok_or(Error::Shape)
}
fn array(value: &Value) -> Result<&[Value], Error> {
    value.as_array().map(Vec::as_slice).ok_or(Error::Shape)
}
fn outside(value: &Value, adjust: &str) -> Result<StandardOutsidePolicyV1, Error> {
    match string(value)? {
        "reject" => Ok(StandardOutsidePolicyV1::Reject),
        token if token == adjust => Ok(StandardOutsidePolicyV1::Adjust),
        _ => Err(Error::Shape),
    }
}
fn label(value: &Value) -> Result<String, Error> {
    let text = string(value)?;
    let count = text.chars().count();
    if count == 0
        || count > STANDARD_INLINE_VALUE_POLICY_V1_MAX_LABEL
        || text.trim().is_empty()
        || text.chars().any(char::is_control)
    {
        return Err(Error::Label);
    }
    Ok(text.to_owned())
}
/// Words of Unicode letters and digits (`char::is_alphabetic`/`is_numeric`) plus `_` and `-`, joined by
/// single spaces, at most 64 UTF-8 bytes. The first word may start with one `-` and then a letter; later
/// words may start with a digit. No quote, punctuation, control, format or other space character can occur,
/// so a name is safe inside a quoted CSS string. ASCII names keep the earlier grammar exactly.
fn safe_font_name(name: &str) -> bool {
    if name.is_empty() || name.len() > STANDARD_INLINE_VALUE_POLICY_V1_MAX_LABEL {
        return false;
    }
    let word_char = |c: char| c.is_alphabetic() || c.is_numeric() || c == '_' || c == '-';
    name.split(' ').enumerate().all(|(index, word)| {
        let body = if index == 0 { word.strip_prefix('-').unwrap_or(word) } else { word };
        let mut chars = body.chars();
        match chars.next() {
            None => false,
            Some(first) => {
                (first.is_alphabetic() || index > 0 && first.is_numeric()) && chars.all(word_char)
            }
        }
    })
}

fn font_family(
    value: &Value,
) -> Result<(Vec<StandardFontFamilyV1>, StandardOutsidePolicyV1), Error> {
    let map = object(value, &["families", "unlisted"])?;
    let entries = array(&map["families"])?;
    let mut families = Vec::with_capacity(entries.len());
    for entry in entries {
        let fields = object(entry, &["preset", "label", "stack"])?;
        let preset =
            StandardFontPresetV1::from_token(string(&fields["preset"])?).ok_or(Error::Shape)?;
        let label = label(&fields["label"])?;
        let stack = array(&fields["stack"])?
            .iter()
            .map(|v| string(v).map(str::to_owned))
            .collect::<Result<Vec<_>, _>>()?;
        families.push(StandardFontFamilyV1 { preset, label, stack });
    }
    let unlisted = outside(&map["unlisted"], "default")?;
    if families.is_empty() || families.len() > PRESETS.len() {
        return Err(Error::FontFamilies);
    }
    for (index, family) in families.iter().enumerate() {
        if families[..index].iter().any(|f| f.preset == family.preset) {
            return Err(Error::FontFamilies);
        }
    }
    for family in &families {
        let stack = &family.stack;
        let last_generic = stack.last().and_then(|s| StandardFontPresetV1::from_generic(s));
        let duplicate = stack
            .iter()
            .enumerate()
            .any(|(i, s)| stack[..i].iter().any(|o| o.eq_ignore_ascii_case(s)));
        if stack.is_empty()
            || stack.len() > STANDARD_FONT_STACK_V1_MAX_NAMES
            || !stack.iter().all(|s| safe_font_name(s))
            || duplicate
            || last_generic.is_none()
            || !stack.iter().any(|s| s.eq_ignore_ascii_case(family.preset.generic()))
        {
            return Err(Error::FontStack);
        }
    }
    for (index, family) in families.iter().enumerate() {
        for name in family.stack.iter().filter(|s| StandardFontPresetV1::from_generic(s).is_none())
        {
            if families[..index]
                .iter()
                .any(|other| other.stack.iter().any(|o| o.eq_ignore_ascii_case(name)))
            {
                return Err(Error::FontNameConflict);
            }
        }
    }
    Ok((families, unlisted))
}

fn text_size(value: &Value) -> Result<StandardTextSizePolicyV1, Error> {
    let map = object(value, &["unit", "minimum", "maximum", "step", "outOfRange"])?;
    let unit = string(&map["unit"])?;
    let minimum = integer(&map["minimum"])?;
    let maximum = integer(&map["maximum"])?;
    let step = integer(&map["step"])?;
    let outside = outside(&map["outOfRange"], "clamp")?;
    if unit != "px" || minimum < SCHEMA_PIXELS.0 || maximum > SCHEMA_PIXELS.1 || minimum > maximum {
        return Err(Error::TextSizeRange);
    }
    if !(1..=SCHEMA_PIXELS.1 - SCHEMA_PIXELS.0).contains(&step) || (maximum - minimum) % step != 0 {
        return Err(Error::TextSizeStep);
    }
    let byte = |v: i64| u8::try_from(v).map_err(|_| Error::TextSizeRange);
    Ok(StandardTextSizePolicyV1 {
        minimum: byte(minimum)?,
        maximum: byte(maximum)?,
        step: u8::try_from(step).map_err(|_| Error::TextSizeStep)?,
        outside,
    })
}

fn color(value: &Value) -> Result<StandardColorPolicyV1, Error> {
    let map = object(value, &["syntaxes", "values"])?;
    let tokens = array(&map["syntaxes"])?
        .iter()
        .map(|v| {
            let token = string(v)?;
            SYNTAXES.into_iter().find(|s| s.token() == token).ok_or(Error::Shape)
        })
        .collect::<Result<Vec<_>, _>>()?;
    let values_map = map["values"].as_object().ok_or(Error::Shape)?;
    let values = match values_map.get("kind").map(string).transpose()? {
        Some("free") => {
            object(&map["values"], &["kind"])?;
            StandardColorValuesV1::Free
        }
        Some("palette") => {
            let fields = object(&map["values"], &["kind", "entries", "offPalette"])?;
            let mut entries = Vec::new();
            for entry in array(&fields["entries"])? {
                let e = object(entry, &["label", "color"])?;
                let label = label(&e["label"])?;
                let text = string(&e["color"])?;
                let hex = text
                    .strip_prefix('#')
                    .filter(|h| h.len() == 6 && h.bytes().all(|b| b.is_ascii_hexdigit()));
                let rgb24 =
                    hex.and_then(|h| u32::from_str_radix(h, 16).ok()).ok_or(Error::ColorPalette)?;
                entries.push(StandardPaletteEntryV1 { label, rgb24 });
            }
            let outside = outside(&fields["offPalette"], "nearest")?;
            if entries.is_empty()
                || entries.len() > STANDARD_COLOR_PALETTE_V1_MAX_ENTRIES
                || entries
                    .iter()
                    .enumerate()
                    .any(|(i, e)| entries[..i].iter().any(|o| o.rgb24 == e.rgb24))
            {
                return Err(Error::ColorPalette);
            }
            StandardColorValuesV1::Palette { entries, outside }
        }
        _ => return Err(Error::Shape),
    };
    if tokens.is_empty() || tokens.windows(2).any(|w| w[0] >= w[1]) {
        return Err(Error::ColorSyntaxes);
    }
    Ok(StandardColorPolicyV1 { syntaxes: tokens, values })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn schema_default_round_trips_canonically() {
        let policy = StandardInlineValuePolicyV1::schema_default();
        let json = policy.to_json();
        assert_eq!(StandardInlineValuePolicyV1::try_from_json(&json), Ok(policy));
    }

    #[test]
    fn safe_font_names() {
        for ok in [
            "Arial",
            "Times New Roman",
            "-apple-system",
            "Noto Sans 2",
            "ui-monospace",
            "Font\u{e9}",
            "\u{5b8b}\u{4f53}",
        ] {
            assert!(safe_font_name(ok), "{ok}");
        }
        for bad in [
            "",
            " Arial",
            "Arial ",
            "A  B",
            "1Font",
            "A;B",
            "a\"b",
            "--x",
            "Font\u{a0}X",
            "F\u{200b}o",
        ] {
            assert!(!safe_font_name(bad), "{bad}");
        }
    }
}
