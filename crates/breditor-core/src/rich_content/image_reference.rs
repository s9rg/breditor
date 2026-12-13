//! Rich V6 reference ("hotlinked") images (`docs/RICH_LANGUAGE_V6.md` slice 6).
//!
//! A V6 image may carry `breditor/image-src`, a canonical absolute `https:` URL, instead of
//! the `asset-id`/`asset-generation` binding. The URL is a stored `safeLinkV1` value
//! ([`super::safe_link_href::is_canonical_href`]) narrowed to `https:` and a public DNS
//! host: no credentials, IP literals, `localhost`, single-label or reserved private-network
//! names. Whether a given origin is actually fetched is host policy
//! (`imageReferencePolicy`), never document data.

use crate::identity::QualifiedName;

/// Local name of the stored reference URL on `breditor/image`.
pub const RICH_IMAGE_SRC_PROPERTY: &str = "image-src";

/// Why a reference image is inadmissible.
#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
pub enum RichImageReferenceError {
    /// Not a canonical public `https:` URL.
    #[error("an image reference must be a canonical public https URL")]
    Url,
    /// An image with both a reference and an asset binding, or with neither.
    #[error("an image needs exactly one source: an asset binding or a reference URL")]
    Source,
    /// The owner is not an explicit rich V6 profile.
    #[error("reference images require the explicit rich V6 language")]
    Profile,
}

/// One checked reference image URL.
#[derive(Clone, Debug, Eq, PartialEq, Hash, PartialOrd, Ord)]
pub struct RichImageReference(String);

impl RichImageReference {
    /// Check a stored reference URL.
    ///
    /// # Errors
    /// [`RichImageReferenceError::Url`].
    pub fn try_new(value: impl Into<String>) -> Result<Self, RichImageReferenceError> {
        let value = value.into();
        if !is_reference_url(&value) {
            return Err(RichImageReferenceError::Url);
        }
        Ok(Self(value))
    }

    /// The exact stored URL.
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// The URL's origin (`https://host[:port]`).
    #[must_use]
    pub fn origin(&self) -> &str {
        let rest = &self.0["https://".len()..];
        let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
        &self.0[.."https://".len() + end]
    }
}

fn is_reference_url(value: &str) -> bool {
    if value.len() > 2048
        || !value.starts_with("https://")
        || !super::safe_link_href::is_canonical_href(value)
    {
        return false;
    }
    let rest = &value["https://".len()..];
    let authority = &rest[..rest.find(['/', '?', '#']).unwrap_or(rest.len())];
    if authority.contains('@') || authority.starts_with('[') {
        return false;
    }
    let host = authority.rsplit_once(':').map_or(authority, |(host, _)| host);
    public_host(host)
}

/// A dotted DNS name that is not an IP literal or a reserved private-network name.
fn public_host(host: &str) -> bool {
    let host = host.strip_suffix('.').unwrap_or(host);
    let Some((_, top)) = host.rsplit_once('.') else { return false };
    if top.bytes().all(|byte| byte.is_ascii_digit()) {
        // A numeric top label is an IPv4 literal (or an invalid name).
        return false;
    }
    let private = ["localhost", "local", "internal", "intranet", "lan", "home", "corp", "test"];
    let invalid = ["invalid", "example", "onion", "arpa"];
    !private.contains(&top) && !invalid.contains(&top)
}

/// Whether `name` is the reference property of `kind`.
pub(crate) fn allows_property(kind: &str, name: &QualifiedName) -> bool {
    kind == "breditor/image"
        && name.namespace() == "breditor"
        && name.local_name() == RICH_IMAGE_SRC_PROPERTY
}

#[cfg(test)]
mod tests {
    use super::RichImageReference;

    #[test]
    fn reference_urls_are_public_https() {
        for good in [
            "https://images.example.com/a.png",
            "https://cdn.xn--bcher-kva.de/x.jpg?w=2",
            "https://a.b:8443/p",
        ] {
            assert!(RichImageReference::try_new(good).is_ok(), "{good}");
        }
        for bad in [
            "http://images.example.com/a.png",
            "https://user:pass@images.example.com/a.png",
            "https://localhost/a.png",
            "https://printer.local/a.png",
            "https://10.0.0.1/a.png",
            "https://[::1]/a.png",
            "https://intranet/a.png",
            "data:image/png;base64,AAAA",
            "blob:https://example.com/1",
            "https://Images.example.com/a.png",
            "javascript:alert(1)",
        ] {
            assert!(RichImageReference::try_new(bad).is_err(), "{bad}");
        }
        let reference = RichImageReference::try_new("https://a.b:8443/p?q#f");
        assert_eq!(
            reference.map(|r| r.origin().to_owned()).ok().as_deref(),
            Some("https://a.b:8443")
        );
    }
}
