//! Explicit per-run text direction of the rich V6 language (`docs/RICH_LANGUAGE_V6.md` slice 7).
//!
//! One native inline format, `breditor/text-direction`, stores one required integer:
//! 1 left to right, 2 right to left. It is independent of `breditor/text-language`;
//! when present, the run's rendered and exported `dir` is this value instead of the
//! direction derived from its language tag. Like every valued inline format, a
//! character carries at most one value and setting a new value replaces the old one.
//! Run direction never changes block direction.
use crate::{
    document::{Format, PropertyInteger, PropertyMap, PropertyValue},
    identity::QualifiedName,
};

/// Native inline format kind (rich V6 only).
pub const RICH_TEXT_DIRECTION_FORMAT: &str = "breditor/text-direction";
/// Its single required integer property: 1 ltr, 2 rtl.
pub const RICH_TEXT_DIRECTION_PROPERTY: &str = "breditor/direction";

/// Payload-free text-direction admission failure.
#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
pub enum RichTextDirectionError {
    /// The explicit rich V6 profile is required; older profiles never widen.
    #[error("text direction requires the explicit rich V6 profile")]
    Profile,
    /// The value is not 1 (ltr) or 2 (rtl), or the format is malformed.
    #[error("invalid text direction")]
    Value,
}

/// One admitted explicit run direction.
#[derive(Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
pub enum RichTextDirection {
    /// Left to right (stored as 1).
    Ltr,
    /// Right to left (stored as 2).
    Rtl,
}

impl RichTextDirection {
    /// Admit the stored integer code.
    /// # Errors
    /// Anything but 1 or 2.
    pub const fn try_from_code(code: i64) -> Result<Self, RichTextDirectionError> {
        match code {
            1 => Ok(Self::Ltr),
            2 => Ok(Self::Rtl),
            _ => Err(RichTextDirectionError::Value),
        }
    }

    /// Admit the HTML/command token (`ltr` or `rtl`, exact lowercase).
    /// # Errors
    /// Any other token.
    pub fn try_from_token(token: &str) -> Result<Self, RichTextDirectionError> {
        match token {
            "ltr" => Ok(Self::Ltr),
            "rtl" => Ok(Self::Rtl),
            _ => Err(RichTextDirectionError::Value),
        }
    }

    /// Stored integer code.
    #[must_use]
    pub const fn code(self) -> i64 {
        match self {
            Self::Ltr => 1,
            Self::Rtl => 2,
        }
    }

    /// HTML `dir` token.
    #[must_use]
    pub const fn token(self) -> &'static str {
        match self {
            Self::Ltr => "ltr",
            Self::Rtl => "rtl",
        }
    }

    /// Native format kind.
    #[must_use]
    pub fn format_kind() -> QualifiedName {
        QualifiedName::from_known_static(RICH_TEXT_DIRECTION_FORMAT)
    }

    /// Complete native format literal carrying this direction.
    #[must_use]
    pub fn format(self) -> Format {
        let property = QualifiedName::from_known_static(RICH_TEXT_DIRECTION_PROPERTY);
        let value = PropertyInteger::try_new(self.code())
            .unwrap_or_else(|_| unreachable!("1 and 2 are safe integers"));
        let properties =
            PropertyMap::try_from_sorted(vec![(property, PropertyValue::from_integer(value))])
                .unwrap_or_else(|_| unreachable!("one property is sorted"));
        Format::new(Self::format_kind(), properties)
    }

    /// Read the strict direction of one `breditor/text-direction` format.
    /// # Errors
    /// Rejects another kind, a missing/extra/ill-typed property or an unknown code.
    pub fn from_format(format: &Format) -> Result<Self, RichTextDirectionError> {
        if format.kind().as_str() != RICH_TEXT_DIRECTION_FORMAT || format.properties().len() != 1 {
            return Err(RichTextDirectionError::Value);
        }
        let property = QualifiedName::from_known_static(RICH_TEXT_DIRECTION_PROPERTY);
        let value = format.properties().get(&property).and_then(PropertyValue::as_integer);
        Self::try_from_code(value.ok_or(RichTextDirectionError::Value)?.get())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_tokens_and_formats_round_trip() {
        for direction in [RichTextDirection::Ltr, RichTextDirection::Rtl] {
            assert_eq!(RichTextDirection::try_from_code(direction.code()), Ok(direction));
            assert_eq!(RichTextDirection::try_from_token(direction.token()), Ok(direction));
            assert_eq!(RichTextDirection::from_format(&direction.format()), Ok(direction));
        }
        for code in [0, 3, -1] {
            assert_eq!(RichTextDirection::try_from_code(code), Err(RichTextDirectionError::Value));
        }
        for token in ["", "auto", "RTL", " rtl"] {
            assert_eq!(
                RichTextDirection::try_from_token(token),
                Err(RichTextDirectionError::Value)
            );
        }
    }
}
