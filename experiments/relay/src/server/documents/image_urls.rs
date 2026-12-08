//! `export.imageUrls`: the document server's host image URL policy for HTML and Markdown export
//! (the TypeScript `exportImage` callback). Without it every image exports as its alternative text
//! with an `image-reference` loss.
//!
//! The policy is one URL template with the placeholders `{asset}` (required), `{generation}` and
//! `{room}`. Each placeholder expands to its value percent-encoded (every byte outside the RFC 3986
//! unreserved set), so a stored asset id or generation can never add a path segment, query, fragment
//! or scheme. The template must be an absolute `https://` URL (or `http://` for `localhost` or
//! `127.0.0.1`),
//! and its expansion must be its own canonical safe-link (`safeLinkV1`) form, which is checked once
//! when the configuration is compiled and again for every exported image.
use crate::{Error, Result};
use breditor_core::rich_content::RichLinkPolicy;

const MAX_TEMPLATE_BYTES: usize = 1024;
const PLACEHOLDERS: [&str; 3] = ["{asset}", "{generation}", "{room}"];

/// A compiled image URL template.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct ImageUrls {
    template: String,
}

fn encode(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            out.push(char::from(byte));
        } else {
            out.push('%');
            out.push(char::from(b"0123456789ABCDEF"[usize::from(byte >> 4)]));
            out.push(char::from(b"0123456789ABCDEF"[usize::from(byte & 15)]));
        }
    }
    out
}

/// Whether an `http://` authority is a loopback host: `localhost` or `127.0.0.1`, with no userinfo.
/// (A bracketed IPv6 literal is parsed whole, but no IPv6 literal is a canonical safe link.)
fn loopback(rest: &str) -> bool {
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    if authority.contains('@') {
        return false;
    }
    let host = if let Some(bracketed) = authority.strip_prefix('[') {
        match bracketed.split_once(']') {
            Some((inner, port)) if port.is_empty() || port.starts_with(':') => inner,
            _ => return false,
        }
    } else {
        authority.split_once(':').map_or(authority, |(host, _)| host)
    };
    matches!(host, "localhost" | "127.0.0.1" | "::1")
}

impl ImageUrls {
    /// Compile `export.imageUrls`.
    /// # Errors
    /// An oversized, non-ASCII or non-absolute template, an unknown or missing placeholder, or one
    /// whose sample expansion is not a canonical safe link.
    pub(super) fn compile(template: &str) -> Result<Self> {
        let invalid = Error::Contract("export image URL template");
        if template.len() > MAX_TEMPLATE_BYTES
            || !template.is_ascii()
            || template.bytes().any(|b| b.is_ascii_control() || b == b' ')
            || !template.contains("{asset}")
        {
            return Err(invalid);
        }
        let secure = template.strip_prefix("https://").is_some();
        let local = template.strip_prefix("http://").is_some_and(loopback);
        if !secure && !local {
            return Err(invalid);
        }
        let mut rest = template.to_owned();
        for placeholder in PLACEHOLDERS {
            rest = rest.replace(placeholder, "");
        }
        if rest.contains(['{', '}']) {
            return Err(invalid);
        }
        let urls = Self { template: template.into() };
        if urls.expand("room", "asset", "1").is_none() {
            return Err(invalid);
        }
        Ok(urls)
    }
    /// The URL of one image, or `None` when the expansion is not a canonical safe link.
    pub(super) fn expand(&self, room: &str, asset: &str, generation: &str) -> Option<String> {
        let url = self
            .template
            .replace("{asset}", &encode(asset))
            .replace("{generation}", &encode(generation))
            .replace("{room}", &encode(room));
        RichLinkPolicy::SafeLinkV1.admits_new(&url).then_some(url)
    }
}

#[cfg(test)]
mod tests {
    use super::ImageUrls;

    #[test]
    fn templates_expand_percent_encoded_values_only() {
        let urls = ImageUrls::compile(
            "https://cdn.example/rooms/{room}/assets/{asset}?generation={generation}",
        )
        .unwrap();
        assert_eq!(
            urls.expand("r-1", "a/../b?c#d", "7").as_deref(),
            Some("https://cdn.example/rooms/r-1/assets/a%2F..%2Fb%3Fc%23d?generation=7")
        );
        assert!(ImageUrls::compile("http://localhost:8080/a/{asset}").is_ok());
        assert!(ImageUrls::compile("http://127.0.0.1:8080/a/{asset}").is_ok());
    }

    #[test]
    fn unsafe_or_ambiguous_templates_are_refused() {
        for template in [
            "http://cdn.example/{asset}",
            "http://localhost:80@cdn.example/{asset}",
            "http://localhost@cdn.example/{asset}",
            // IPv6 literals are not canonical safe links.
            "http://[::1]/{asset}",
            "javascript:{asset}",
            "/relative/{asset}",
            "https://cdn.example/static.png",
            "https://cdn.example/{asset}/{other}",
            "https://cdn.example/{asset} x",
            "https://cdn.example/\u{e9}/{asset}",
        ] {
            assert!(ImageUrls::compile(template).is_err(), "{template}");
        }
        assert!(
            ImageUrls::compile(&format!("https://cdn.example/{}{{asset}}", "a".repeat(1100)))
                .is_err()
        );
    }
}
