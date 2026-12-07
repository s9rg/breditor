//! The one link URL policy (`safeLinkV1`) shared by every link path.
//!
//! Rendering, the link editor, clipboard, import/export and typed autolink all
//! decide link targets through this policy; the TypeScript packages mirror it in
//! `packages/breditor-browser/src/safe_link_href.ts` (and its byte-identical
//! copy in `@breditor/interchange`). This Rust owner is authoritative. The
//! shared case table `safe_link_href_v1_cases.json` beside this file is run
//! against this module, Rust typed autolink, and every TypeScript consumer
//! path, so the paths cannot drift. See `docs/LINK_URL_POLICY.md`.
//!
//! Policy summary: only absolute, credential-free `http:`/`https:` URLs are
//! admitted. Every other scheme (`javascript:`, `data:`, `vbscript:`,
//! `mailto:`, `tel:` …) and every relative form (`/x`, `./x`, `#frag`, `?q`,
//! protocol-relative `//host`) is rejected. Hosts are ASCII: an
//! internationalized host is admitted only in its punycode (`xn--`) spelling.
//! Mixed-script (homograph-prone) punycode is admitted and always stored and
//! shown in its visible `xn--` form. Native admission is a fixed point: there
//! is no canonicalizer here, so a value is admitted only when it is already its
//! own WHATWG serialization.
//!
//! Two levels exist on purpose:
//!
//! - [`is_canonical_href`] is **stored-value admission**. It is part of the
//!   frozen V4 document, journal and replay admission and must never tighten:
//!   a document or shared operation that an older build admitted must still
//!   load and replay identically.
//! - [`is_new_canonical_href`] is **new-input admission** (typed autolink, and
//!   the TypeScript canonicalizer at every input and render boundary). It
//!   additionally requires each `xn--` label to be real punycode. A stored value
//!   that passes only the first check still loads, but renders as an inert link.

/// Inclusive UTF-8 ceiling of one admitted link target.
pub(crate) const SAFE_LINK_HREF_MAX_BYTES: usize = 2048;

/// Whether `value` is a canonical safe absolute HTTP(S) URL in the closed subset.
///
/// The grammar (all ASCII, at most 2,048 bytes):
///
/// ```text
/// href      = ("http" / "https") "://" host [":" port] path ["?" query] ["#" fragment]
/// host      = ipv4 / domain                     ; lowercase, no empty label, no trailing dot
/// ipv4      = dec "." dec "." dec "." dec       ; 0-255, no leading zero
/// domain    = label *("." label)                ; label = 1*(a-z / 0-9 / "-" / "_"),
///                                               ; final label not all digits or 0x…
/// port      = 0-65535, no leading zero, never the scheme default (80 / 443)
/// path      = "/" segments                      ; no ".", "..", "%2e" dot segments
/// pchar     = ALPHA / DIGIT / "-._~!$&'()*+,;=:@" / pct-encoded
/// query     = *(pchar / "/" / "?")             ; except "'" (special-query escaped)
/// fragment  = *(pchar / "/" / "?")
/// ```
///
/// Each admitted value is its own WHATWG URL serialization (the parser leaves
/// it byte-for-byte unchanged), so no canonicalizer is needed for admission.
///
/// This is the frozen stored-value check used by V4 document admission and
/// shared replay; it does not validate punycode (see [`is_new_canonical_href`]).
pub(crate) fn is_canonical_href(value: &str) -> bool {
    if value.is_empty() || value.len() > SAFE_LINK_HREF_MAX_BYTES || !value.is_ascii() {
        return false;
    }
    let (rest, default_port) = if let Some(rest) = value.strip_prefix("https://") {
        (rest, 443)
    } else if let Some(rest) = value.strip_prefix("http://") {
        (rest, 80)
    } else {
        return false;
    };
    let authority_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let (authority, rest) = rest.split_at(authority_end);
    let (host, port) = match authority.split_once(':') {
        Some((host, port)) => (host, Some(port)),
        None => (authority, None),
    };
    if !valid_host(host) || port.is_some_and(|port| !valid_port(port, default_port)) {
        return false;
    }
    // A special URL always serializes a path, at least "/".
    let Some(rest) = rest.strip_prefix('/') else { return false };
    let (before_fragment, fragment) = match rest.split_once('#') {
        Some((before, fragment)) => (before, Some(fragment)),
        None => (rest, None),
    };
    let (path, query) = match before_fragment.split_once('?') {
        Some((path, query)) => (path, Some(query)),
        None => (before_fragment, None),
    };
    path.split('/').all(valid_segment)
        && query.is_none_or(|query| valid_chars(query, |byte| byte != b'\'' && query_char(byte)))
        && fragment.is_none_or(|fragment| valid_chars(fragment, query_char))
}

const fn query_char(byte: u8) -> bool {
    matches!(byte, b'/' | b'?') || pchar(byte)
}

const fn pchar(byte: u8) -> bool {
    byte.is_ascii_alphanumeric()
        || matches!(
            byte,
            b'-' | b'.'
                | b'_'
                | b'~'
                | b'!'
                | b'$'
                | b'&'
                | b'\''
                | b'('
                | b')'
                | b'*'
                | b'+'
                | b','
                | b';'
                | b'='
                | b':'
                | b'@'
        )
}

/// Every byte is allowed and every `%` starts a complete two-digit escape.
fn valid_chars(value: &str, allowed: impl Fn(u8) -> bool) -> bool {
    let bytes = value.as_bytes();
    let mut index = 0;
    while let Some(&byte) = bytes.get(index) {
        if byte == b'%' {
            let escape = bytes.get(index + 1..index + 3);
            if !escape.is_some_and(|pair| pair.iter().all(u8::is_ascii_hexdigit)) {
                return false;
            }
            index += 3;
        } else if allowed(byte) {
            index += 1;
        } else {
            return false;
        }
    }
    true
}

fn valid_segment(segment: &str) -> bool {
    let lower = segment.to_ascii_lowercase();
    !matches!(lower.as_str(), "." | ".." | "%2e" | ".%2e" | "%2e." | "%2e%2e")
        && valid_chars(segment, pchar)
}

fn valid_port(port: &str, default_port: u32) -> bool {
    if port.is_empty() || port.len() > 5 || !port.bytes().all(|byte| byte.is_ascii_digit()) {
        return false;
    }
    if port.len() > 1 && port.starts_with('0') {
        return false;
    }
    port.parse::<u32>().is_ok_and(|value| value <= 65_535 && value != default_port)
}

fn valid_host(host: &str) -> bool {
    if host.is_empty() {
        return false;
    }
    let labels: Vec<&str> = host.split('.').collect();
    if labels.iter().any(|label| {
        label.is_empty()
            || !label.bytes().all(|byte| {
                byte.is_ascii_lowercase() || byte.is_ascii_digit() || matches!(byte, b'-' | b'_')
            })
    }) {
        return false;
    }
    let last = labels.last().copied().unwrap_or_default();
    // A host whose final label is numeric is an IPv4 address to a URL parser.
    let numeric = last.bytes().all(|byte| byte.is_ascii_digit()) || last.starts_with("0x");
    if !numeric {
        return true;
    }
    labels.len() == 4
        && labels.iter().all(|label| {
            label.bytes().all(|byte| byte.is_ascii_digit())
                && (label.len() == 1 || !label.starts_with('0'))
                && label.parse::<u16>().is_ok_and(|value| value <= 255)
        })
}

/// New-input admission: [`is_canonical_href`] plus a real-punycode check on
/// every `xn--` host label. Used where a new target enters the document (typed
/// autolink); never for stored documents, journals or shared replay.
pub(crate) fn is_new_canonical_href(value: &str) -> bool {
    is_canonical_href(value) && host_labels_are_real_punycode(value)
}

/// Every `xn--` label of an already admitted value's host is valid punycode.
fn host_labels_are_real_punycode(value: &str) -> bool {
    let rest = value.split_once("://").map_or("", |(_, rest)| rest);
    let authority = &rest[..rest.find(['/', '?', '#']).unwrap_or(rest.len())];
    let host = authority.split_once(':').map_or(authority, |(host, _)| host);
    host.split('.').all(|label| label.strip_prefix("xn--").is_none_or(valid_punycode))
}

/// Whether `encoded` (an `xn--` label without its prefix) is RFC 3492 punycode
/// that decodes to at least one non-ASCII scalar, none of which is a control,
/// a surrogate or Unicode whitespace. Basic code points were already checked
/// as lowercase label characters. This is not full UTS #46 validation; a
/// browser URL parser may still reject some admitted labels (see the policy doc).
pub(super) fn valid_punycode(encoded: &str) -> bool {
    const BASE: u32 = 36;
    const TMIN: u32 = 1;
    const TMAX: u32 = 26;
    let (basic, extended) = match encoded.rfind('-') {
        Some(index) => (&encoded[..index], &encoded[index + 1..]),
        None => ("", encoded),
    };
    if extended.is_empty() {
        return false;
    }
    let Ok(mut length) = u32::try_from(basic.len()) else { return false };
    let (mut code_point, mut index, mut bias) = (0x80_u32, 0_u32, 72_u32);
    let mut digits = extended.bytes();
    let mut next = digits.next();
    while next.is_some() {
        let previous = index;
        let mut weight = 1_u32;
        let mut k = BASE;
        loop {
            let digit = match next {
                Some(byte @ b'a'..=b'z') => u32::from(byte - b'a'),
                Some(byte @ b'0'..=b'9') => u32::from(byte - b'0') + 26,
                _ => return false,
            };
            next = digits.next();
            let Some(sum) = digit.checked_mul(weight).and_then(|delta| index.checked_add(delta))
            else {
                return false;
            };
            index = sum;
            let threshold = if k <= bias {
                TMIN
            } else if k >= bias + TMAX {
                TMAX
            } else {
                k - bias
            };
            if digit < threshold {
                break;
            }
            let Some(product) = weight.checked_mul(BASE - threshold) else { return false };
            weight = product;
            k += BASE;
        }
        length += 1;
        bias = punycode_adapt(index - previous, length, previous == 0);
        let Some(scalar) = code_point.checked_add(index / length) else { return false };
        code_point = scalar;
        index %= length;
        if !admissible_idn_scalar(code_point) {
            return false;
        }
        index += 1;
    }
    true
}

const fn punycode_adapt(delta: u32, points: u32, first: bool) -> u32 {
    let mut delta = if first { delta / 700 } else { delta / 2 };
    delta += delta / points;
    let mut k = 0;
    while delta > ((36 - 1) * 26) / 2 {
        delta /= 36 - 1;
        k += 36;
    }
    k + (36 * delta) / (delta + 38)
}

/// A decoded IDN scalar: non-ASCII, a Unicode scalar value, and neither a C1
/// control nor one of the Unicode whitespace scalars the TypeScript raw guard
/// rejects.
const fn admissible_idn_scalar(value: u32) -> bool {
    value >= 0xa0
        && value <= 0x10_ffff
        && !matches!(value, 0xd800..=0xdfff)
        && !matches!(
            value,
            0xa0 | 0x1680 | 0x2000..=0x200a | 0x2028 | 0x2029 | 0x202f | 0x205f | 0x3000
        )
}

#[cfg(test)]
mod tests {
    use super::{is_canonical_href, is_new_canonical_href};
    use crate::rich_content::rich_autolink_candidate;
    use serde_json::Value;

    /// One row of the shared table (also read by every TypeScript consumer test).
    struct Case {
        input: String,
        admitted: Option<String>,
        /// Frozen stored-value admission when it differs from new input.
        stored: Option<bool>,
        autolink: Option<String>,
    }

    fn cases() -> Vec<Case> {
        let table: Value = serde_json::from_str(include_str!("safe_link_href_v1_cases.json"))
            .unwrap_or(Value::Null);
        let rows = table.get("cases").and_then(Value::as_array).cloned().unwrap_or_default();
        assert!(rows.len() > 60, "shared link URL policy table must load");
        rows.iter()
            .map(|row| {
                let text = |key: &str| row.get(key).and_then(Value::as_str).map(str::to_owned);
                let input = text("input");
                assert!(input.is_some(), "row needs an input: {row}");
                Case {
                    input: input.unwrap_or_default(),
                    admitted: text("admitted"),
                    stored: row.get("stored").and_then(Value::as_bool),
                    autolink: text("autolink"),
                }
            })
            .collect()
    }

    #[test]
    fn native_admission_matches_the_shared_table() {
        for case in cases() {
            // Native admission is a fixed point: only the canonical spelling itself is admitted.
            let new = case.admitted.as_deref() == Some(case.input.as_str());
            assert_eq!(is_new_canonical_href(&case.input), new, "new {:?}", case.input);
            // Stored-value admission is frozen: it may only be wider than new input.
            let stored = case.stored.unwrap_or(new);
            assert!(stored || !new, "stored must cover new input: {:?}", case.input);
            assert_eq!(is_canonical_href(&case.input), stored, "stored {:?}", case.input);
            if let Some(admitted) = &case.admitted {
                assert!(is_new_canonical_href(admitted), "canonical {admitted:?}");
            }
        }
    }

    #[test]
    fn typed_autolink_matches_the_shared_table() {
        for case in cases() {
            let found = rich_autolink_candidate(&case.input).map(|c| c.href().to_owned());
            assert_eq!(found, case.autolink, "{:?}", case.input);
            if let Some(href) = &found {
                assert!(is_new_canonical_href(href), "autolink {href:?}");
            }
        }
    }

    #[test]
    fn stored_admission_stays_frozen_for_xn_labels() {
        // Admitted by earlier builds (and by Chromium/WebKit URL parsers): saved V4
        // documents and shared journals holding these must still load and replay.
        for stored in [
            "https://xn--a.com/",
            "https://xn--abc-.com/",
            "https://xn--zz--.example/",
            "https://xn--a/",
            "https://xn--bcher-kva.de/",
        ] {
            assert!(is_canonical_href(stored), "{stored}");
            // Document admission of an image link goes through this check.
            assert!(crate::rich_content::RichImageHref::try_new(stored).is_ok(), "{stored}");
        }
        // New input additionally requires real punycode.
        for rejected in ["https://xn--a.com/", "https://xn--abc-.com/", "https://xn--/"] {
            assert!(!is_new_canonical_href(rejected), "{rejected}");
        }
        assert!(is_new_canonical_href("https://xn--bcher-kva.de/"));
        assert!(is_new_canonical_href("https://xn--pple-43d.com/"));
    }

    #[test]
    fn canonical_subset_accepts_only_fixed_point_safe_targets() {
        for good in [
            "https://example.com/",
            "http://example.com/",
            "https://a/",
            "https://www.example.com/path/to/page.html",
            "https://example.com/a%20b?q=1&r=two#frag",
            "https://example.com/?",
            "https://example.com/#",
            "https://example.com:8080/",
            "http://example.com:443/",
            "https://example.com:0/",
            "https://127.0.0.1/",
            "https://255.255.255.255/x",
            "https://xn--bcher-kva.de/",
            "https://sub_domain.example-site.co/",
            "https://example.com/it's/ok",
            "https://example.com/a?x=/y?z",
            "https://example.com/#a/b?c",
            "https://example.com//double",
            "https://example.com/...",
        ] {
            assert!(is_canonical_href(good), "{good}");
        }
        let long = format!("https://example.com/{}", "a".repeat(2048 - 20));
        assert_eq!(long.len(), 2048);
        assert!(is_canonical_href(&long));
        for bad in [
            "",
            "https://example.com",
            "HTTPS://example.com/",
            "https://Example.com/",
            "ftp://example.com/",
            "javascript:alert(1)",
            "mailto:someone@example.com",
            "data:text/html,x",
            "//example.com/",
            "/relative",
            "https:///x",
            "https://user:pass@example.com/",
            "https://user@example.com/",
            "https://example.com:443/",
            "http://example.com:80/",
            "https://example.com:/",
            "https://example.com:08/",
            "https://example.com:65536/",
            "https://exa%6dple.com/",
            "https://example..com/",
            "https://example.com./",
            "https://127.1/",
            "https://01.2.3.4/",
            "https://256.1.1.1/",
            "https://example.123/",
            "https://0x7f/",
            "https://[::1]/",
            "https://example.com/a b",
            "https://example.com/a\tb",
            "https://example.com\\evil/",
            "https://example.com/a\\b",
            "https://example.com/\"quote\"",
            "https://example.com/<tag>",
            "https://example.com/`tick`",
            "https://example.com/{brace}",
            "https://example.com/a|b",
            "https://example.com/a^b",
            "https://example.com/./a",
            "https://example.com/a/..",
            "https://example.com/%2E%2e/a",
            "https://example.com/%zz",
            "https://example.com/%2",
            "https://example.com/?q='x'",
            "https://example.com/#a#b",
            "https://example.com/é",
        ] {
            assert!(!is_canonical_href(bad), "{bad}");
        }
        assert!(!is_canonical_href(&format!("{long}a")));
    }
}
