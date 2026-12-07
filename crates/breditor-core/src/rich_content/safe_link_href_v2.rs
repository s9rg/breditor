//! The rich V5 link URL policy (`safeLinkV2`): `safeLinkV1` plus contact links.
//!
//! `safeLinkV2` admits exactly what [`super::safe_link_href`] admits for
//! `http:`/`https:` (both its frozen stored-value and its new-input level), and
//! additionally `mailto:`, `tel:` and `sms:` targets in a closed canonical subset
//! that is its own WHATWG URL serialization (so a browser never rewrites it).
//! There is no canonicalizer here: a value is admitted only when it already is
//! its canonical spelling. The TypeScript mirror is `canonicalSafeLinkHrefV2`,
//! `isSafeLinkHrefV2` and `isNewSafeLinkHrefV2` in
//! `packages/breditor-browser/src/safe_link_href.ts` (byte-identical copy in
//! `@breditor/interchange`); the shared case table
//! `safe_link_href_v2_cases.json` beside this file runs against both. Only the
//! explicit rich V5 language selects this policy; V1–V4 keep `safeLinkV1`. See
//! `docs/LINK_URL_POLICY.md`, "safeLinkV2".
//!
//! Contact grammar (all ASCII, the whole value at most 2,048 bytes, scheme
//! lowercase, no whitespace, controls, backslashes or `#` anywhere):
//!
//! ```text
//! mailto-href  = "mailto:" addr-list ["?" hfield *("&" hfield)]
//! addr-list    = addr *("," addr)
//! addr         = local "@" domain
//! local        = atom *("." atom)                 ; 1-64 bytes
//! atom         = 1*(ALPHA / DIGIT / "!" / "$" / "'" / "*" / "+" / "-" / "_" / "~")
//! domain       = label 1*("." label)               ; at most 253 bytes, at least two labels
//! label        = 1-63 of (a-z / 0-9 / "-"), not starting or ending with "-";
//!                an "xn--" label must be real punycode; the final label is not all digits
//! hfield       = ("subject" / "body") "=" *text-char
//!              / ("cc" / "bcc") "=" addr-list    ; each name at most once, any order
//! tel-href     = "tel:" global-number
//! sms-href     = "sms:" global-number ["?body=" *text-char]
//! global-number = "+" DIGIT *(DIGIT / "-" / "." / "(" / ")")
//!                                                 ; 3-15 digits in all, ends with a DIGIT
//! text-char    = ALPHA / DIGIT / "-" / "." / "_" / "~"
//!              / "!" / "$" / "'" / "(" / ")" / "*" / "+" / "," / ";" / ":" / "@" / "/" / "?"
//!              / "%" HEXUP HEXUP                  ; uppercase hex, never an unreserved byte
//! ```
use super::safe_link_href::{
    SAFE_LINK_HREF_MAX_BYTES, is_canonical_href, is_new_canonical_href, valid_punycode,
};

/// One closed link URL policy of an explicit rich language.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Hash)]
pub enum RichLinkPolicy {
    /// Rich V1–V4: absolute credential-free `http:`/`https:` only.
    #[default]
    SafeLinkV1,
    /// Rich V5: `safeLinkV1` plus canonical `mailto:`, `tel:` and `sms:` targets.
    SafeLinkV2,
}

impl RichLinkPolicy {
    /// Public policy version (`1` for `safeLinkV1`, `2` for `safeLinkV2`).
    #[must_use]
    pub const fn version(self) -> u32 {
        match self {
            Self::SafeLinkV1 => 1,
            Self::SafeLinkV2 => 2,
        }
    }

    /// Stored-value admission: what document admission, journals and shared
    /// replay accept under this policy. It never tightens.
    #[must_use]
    pub fn admits_stored(self, value: &str) -> bool {
        match self {
            Self::SafeLinkV1 => is_canonical_href(value),
            Self::SafeLinkV2 => is_canonical_href(value) || is_canonical_contact_href(value),
        }
    }

    /// New-input admission: what an input, render or export boundary accepts.
    #[must_use]
    pub fn admits_new(self, value: &str) -> bool {
        match self {
            Self::SafeLinkV1 => is_new_canonical_href(value),
            Self::SafeLinkV2 => is_new_canonical_href(value) || is_canonical_contact_href(value),
        }
    }
}

/// Whether `value` is a contact target (`mailto:`, `tel:`, `sms:`) of `safeLinkV2`.
///
/// Contact targets have one admission level: the stored and the new-input check
/// are identical (there is no frozen history to keep).
#[must_use]
pub fn is_canonical_contact_href(value: &str) -> bool {
    if value.is_empty() || value.len() > SAFE_LINK_HREF_MAX_BYTES || !value.is_ascii() {
        return false;
    }
    if let Some(rest) = value.strip_prefix("mailto:") {
        mailto(rest)
    } else if let Some(rest) = value.strip_prefix("tel:") {
        global_number(rest)
    } else if let Some(rest) = value.strip_prefix("sms:") {
        match rest.split_once('?') {
            Some((number, query)) => {
                global_number(number) && query.strip_prefix("body=").is_some_and(text_value)
            }
            None => global_number(rest),
        }
    } else {
        false
    }
}

fn mailto(rest: &str) -> bool {
    let (to, query) = match rest.split_once('?') {
        Some((to, query)) => (to, Some(query)),
        None => (rest, None),
    };
    if !address_list(to) {
        return false;
    }
    let Some(query) = query else { return true };
    let mut seen = [false; 4];
    query.split('&').all(|field| {
        let Some((name, value)) = field.split_once('=') else { return false };
        let (slot, valid) = match name {
            "subject" => (0, text_value(value)),
            "body" => (1, text_value(value)),
            "cc" => (2, address_list(value)),
            "bcc" => (3, address_list(value)),
            _ => return false,
        };
        valid && !std::mem::replace(&mut seen[slot], true)
    })
}

fn address_list(value: &str) -> bool {
    value.split(',').all(address)
}

fn address(value: &str) -> bool {
    let Some((local, domain)) = value.split_once('@') else { return false };
    local_part(local) && email_domain(domain)
}

fn local_part(local: &str) -> bool {
    (1..=64).contains(&local.len())
        && local.split('.').all(|atom| {
            !atom.is_empty()
                && atom.bytes().all(|byte| {
                    byte.is_ascii_alphanumeric()
                        || matches!(byte, b'!' | b'$' | b'\'' | b'*' | b'+' | b'-' | b'_' | b'~')
                })
        })
}

fn email_domain(domain: &str) -> bool {
    if domain.is_empty() || domain.len() > 253 {
        return false;
    }
    let labels: Vec<&str> = domain.split('.').collect();
    labels.len() >= 2
        && labels.iter().all(|label| {
            (1..=63).contains(&label.len())
                && label.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label.strip_prefix("xn--").is_none_or(valid_punycode)
        })
        && labels.last().is_some_and(|last| !last.bytes().all(|byte| byte.is_ascii_digit()))
}

fn global_number(value: &str) -> bool {
    let Some(rest) = value.strip_prefix('+') else { return false };
    let bytes = rest.as_bytes();
    let digits = bytes.iter().filter(|byte| byte.is_ascii_digit()).count();
    bytes.first().is_some_and(u8::is_ascii_digit)
        && bytes.last().is_some_and(u8::is_ascii_digit)
        && (3..=15).contains(&digits)
        && bytes
            .iter()
            .all(|&byte| byte.is_ascii_digit() || matches!(byte, b'-' | b'.' | b'(' | b')'))
}

/// A `subject`/`body` value: `text-char`s, with complete uppercase escapes that
/// never encode an unreserved byte (which has exactly one spelling: itself).
fn text_value(value: &str) -> bool {
    let bytes = value.as_bytes();
    let mut index = 0;
    while let Some(&byte) = bytes.get(index) {
        if byte == b'%' {
            let Some(&[high, low]) = bytes.get(index + 1..index + 3) else { return false };
            let (Some(high), Some(low)) = (upper_hex(high), upper_hex(low)) else { return false };
            if unreserved(high * 16 + low) {
                return false;
            }
            index += 3;
        } else if unreserved(byte)
            || matches!(
                byte,
                b'!' | b'$'
                    | b'\''
                    | b'('
                    | b')'
                    | b'*'
                    | b'+'
                    | b','
                    | b';'
                    | b':'
                    | b'@'
                    | b'/'
                    | b'?'
            )
        {
            index += 1;
        } else {
            return false;
        }
    }
    true
}

const fn unreserved(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~')
}

const fn upper_hex(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::{RichLinkPolicy, is_canonical_contact_href};
    use serde_json::Value;

    struct Case {
        input: String,
        admitted: Option<String>,
        stored: Option<bool>,
    }

    fn table(source: &str) -> Vec<Case> {
        let table: Value = serde_json::from_str(source).unwrap_or(Value::Null);
        let rows = table.get("cases").and_then(Value::as_array).cloned().unwrap_or_default();
        rows.iter()
            .map(|row| {
                let text = |key: &str| row.get(key).and_then(Value::as_str).map(str::to_owned);
                assert!(text("input").is_some(), "row needs an input: {row}");
                Case {
                    input: text("input").unwrap_or_default(),
                    admitted: text("admitted"),
                    stored: row.get("stored").and_then(Value::as_bool),
                }
            })
            .collect()
    }

    #[test]
    fn native_v2_admission_matches_the_shared_v2_table() {
        let cases = table(include_str!("safe_link_href_v2_cases.json"));
        assert!(cases.len() > 60, "shared safeLinkV2 table must load");
        for case in cases {
            let new = case.admitted.as_deref() == Some(case.input.as_str());
            let policy = RichLinkPolicy::SafeLinkV2;
            assert_eq!(policy.admits_new(&case.input), new, "new {:?}", case.input);
            let stored = case.stored.unwrap_or(new);
            assert_eq!(policy.admits_stored(&case.input), stored, "stored {:?}", case.input);
            if let Some(admitted) = &case.admitted {
                assert!(policy.admits_new(admitted), "canonical {admitted:?}");
            }
        }
    }

    #[test]
    fn v2_is_exactly_v1_for_every_http_row_of_the_v1_table() {
        for case in table(include_str!("safe_link_href_v1_cases.json")) {
            if case.input.starts_with("mailto:")
                || case.input.starts_with("tel:")
                || case.input.starts_with("sms:")
            {
                assert!(is_canonical_contact_href(&case.input), "{:?}", case.input);
                continue;
            }
            for value in [Some(case.input.as_str()), case.admitted.as_deref()].into_iter().flatten()
            {
                assert_eq!(
                    RichLinkPolicy::SafeLinkV1.admits_new(value),
                    RichLinkPolicy::SafeLinkV2.admits_new(value),
                    "{value:?}"
                );
                assert_eq!(
                    RichLinkPolicy::SafeLinkV1.admits_stored(value),
                    RichLinkPolicy::SafeLinkV2.admits_stored(value),
                    "{value:?}"
                );
            }
        }
    }

    #[test]
    fn policy_versions_are_public_and_v1_never_admits_contacts() {
        assert_eq!(RichLinkPolicy::SafeLinkV1.version(), 1);
        assert_eq!(RichLinkPolicy::SafeLinkV2.version(), 2);
        for contact in ["mailto:a@example.com", "tel:+15550100", "sms:+15550100?body=Hi"] {
            assert!(RichLinkPolicy::SafeLinkV2.admits_stored(contact), "{contact}");
            assert!(!RichLinkPolicy::SafeLinkV1.admits_stored(contact), "{contact}");
            assert!(!RichLinkPolicy::SafeLinkV1.admits_new(contact), "{contact}");
        }
        let long = format!("mailto:a@example.com?body={}", "a".repeat(2048 - 26));
        assert_eq!(long.len(), 2048);
        assert!(is_canonical_contact_href(&long));
        assert!(!is_canonical_contact_href(&format!("{long}a")));
    }
}
