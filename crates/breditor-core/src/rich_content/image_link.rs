//! Bounded image links of the explicit rich V4.
//!
//! A link wraps one image only (never its caption). Its target is one absolute
//! HTTP(S) URL in the exact canonical spelling a WHATWG URL parser serializes,
//! restricted to a closed subset that is safe to emit verbatim as an HTML
//! attribute. Admission is the single shared link URL policy in
//! [`super::safe_link_href`] (see `docs/LINK_URL_POLICY.md`): every admitted
//! value is already its own canonical serialization, so equal targets compare
//! equal byte for byte. Browser boundaries canonicalize with the TypeScript
//! mirror of that policy before sending intent; the Rust owner remains
//! authoritative.
//!
//! A linked image needs an accessible name, so a decorative image (empty alt)
//! can never carry a link.
use super::{
    ImageId, RichDocument, safe_link_href::SAFE_LINK_HREF_MAX_BYTES,
    safe_link_href_v2::RichLinkPolicy,
};
use crate::{
    document::{ElementNode, PropertyValue},
    identity::QualifiedName,
    state::EditorContext,
};

/// AST key of the optional canonical link target.
pub(crate) const HREF: &str = "image-href";
/// AST key of the optional new-window flag; only literal `true` is canonical.
pub(crate) const NEW_WINDOW: &str = "image-link-new-window";
/// Inclusive UTF-8 ceiling, identical to the inline `safeLinkV1` link policy.
pub const RICH_IMAGE_LINK_HREF_MAX_BYTES: usize = SAFE_LINK_HREF_MAX_BYTES;

/// Payload-free image-link admission failure.
#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
pub enum RichImageLinkError {
    /// The explicit rich V4 candidate profile is required; old profiles never widen.
    #[error("image links require the explicit rich V4 profile")]
    Profile,
    /// Links belong only to an existing image node.
    #[error("image link requires an image")]
    Target,
    /// The target is not a canonical safe HTTP(S) URL, or a flag is non-canonical.
    #[error("invalid bounded image link value")]
    Value,
    /// A decorative image has no accessible name, so it cannot be a link.
    #[error("a decorative image cannot carry a link")]
    Decorative,
}

/// One admitted canonical link target: a credential-free absolute HTTP(S) URL (`safeLinkV1`),
/// or under rich V5 also a canonical `mailto:`, `tel:` or `sms:` target (`safeLinkV2`).
#[derive(Clone, Debug, Eq, PartialEq, Ord, PartialOrd, Hash)]
pub struct RichImageHref(String);

impl RichImageHref {
    /// Admit one already canonical target.
    ///
    /// No repair is attempted: uppercase scheme or host, default ports, dot
    /// segments, raw spaces, quotes, angle brackets, backslashes, credentials and
    /// any non-ASCII character are rejected rather than rewritten.
    /// # Errors
    /// Returns [`RichImageLinkError::Value`] for anything outside the canonical subset.
    pub fn try_new(value: impl Into<String>) -> Result<Self, RichImageLinkError> {
        Self::try_new_with_policy(value, RichLinkPolicy::SafeLinkV1)
    }
    /// Admit one already canonical target under an explicit link URL policy.
    ///
    /// `safeLinkV1` is exactly [`Self::try_new`]; `safeLinkV2` (rich V5) also admits
    /// canonical `mailto:`, `tel:` and `sms:` targets. Use the owner's
    /// [`crate::schema::CompiledSchema::rich_link_policy`]: document admission of a
    /// V1–V4 owner still refuses a contact target.
    /// # Errors
    /// Returns [`RichImageLinkError::Value`] for anything the policy does not store.
    pub fn try_new_with_policy(
        value: impl Into<String>,
        policy: RichLinkPolicy,
    ) -> Result<Self, RichImageLinkError> {
        let value = value.into();
        if policy.admits_stored(&value) { Ok(Self(value)) } else { Err(RichImageLinkError::Value) }
    }
    /// Exact canonical target.
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// Exact admitted link of one image.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RichImageLink {
    href: RichImageHref,
    new_window: bool,
}

impl RichImageLink {
    /// Combine one admitted target with its explicit new-window intent.
    #[must_use]
    pub const fn new(href: RichImageHref, new_window: bool) -> Self {
        Self { href, new_window }
    }
    /// Canonical target.
    #[must_use]
    pub const fn href(&self) -> &RichImageHref {
        &self.href
    }
    /// Whether activation opens a new browsing context (`target="_blank"`).
    #[must_use]
    pub const fn new_window(&self) -> bool {
        self.new_window
    }
    /// Read one image's exact link; `None` means the image is not linked.
    pub(crate) fn from_node(
        node: &ElementNode,
        policy: RichLinkPolicy,
    ) -> Result<Option<Self>, RichImageLinkError> {
        if !supports_kind(node.kind().as_str()) {
            return Err(RichImageLinkError::Target);
        }
        let new_window = match super::ast_properties::property(node, NEW_WINDOW) {
            None => false,
            Some(value) if value.as_boolean() == Some(true) => true,
            Some(_) => return Err(RichImageLinkError::Value),
        };
        let Some(value) = super::ast_properties::property(node, HREF) else {
            return if new_window { Err(RichImageLinkError::Value) } else { Ok(None) };
        };
        let href = RichImageHref::try_new_with_policy(
            value.as_string().ok_or(RichImageLinkError::Value)?,
            policy,
        )?;
        if super::ast_properties::property(node, "decorative").and_then(PropertyValue::as_boolean)
            != Some(false)
        {
            return Err(RichImageLinkError::Decorative);
        }
        Ok(Some(Self { href, new_window }))
    }
    /// Read one admitted image's link under its exact explicit rich V4 context.
    /// # Errors
    /// Rejects incompatible profile/proof/limits and absent images.
    pub fn read(
        context: &EditorContext,
        document: &RichDocument,
        image: &ImageId,
    ) -> Result<Option<Self>, RichImageLinkError> {
        if !context.schema().supports_rich_image_links()
            || !document.document().is_proven_for(context.schema(), context.limits())
        {
            return Err(RichImageLinkError::Profile);
        }
        let path = document.image_path(image).ok_or(RichImageLinkError::Target)?;
        let node = document.document().node_at(path).map_err(|_| RichImageLinkError::Target)?;
        let policy = context.schema().rich_link_policy().unwrap_or(RichLinkPolicy::SafeLinkV1);
        Self::from_node(node.as_element().ok_or(RichImageLinkError::Target)?, policy)
    }
    /// Complete replacement properties; `None` removes both link properties.
    pub(crate) fn properties(link: Option<&Self>) -> [(&'static str, Option<PropertyValue>); 2] {
        [
            (HREF, link.map(|link| PropertyValue::from_string(link.href.as_str()))),
            (NEW_WINDOW, link.filter(|link| link.new_window).map(|_| PropertyValue::boolean(true))),
        ]
    }
}

pub(crate) fn supports_kind(kind: &str) -> bool {
    kind == "breditor/image"
}

pub(crate) fn allows_property(kind: &str, name: &QualifiedName) -> bool {
    supports_kind(kind)
        && name.namespace() == "breditor"
        && matches!(name.local_name(), HREF | NEW_WINDOW)
}

/// Complete-tree value law for V4 link properties on one image. The link URL policy is the
/// exact rich language's (`safeLinkV2` for rich V5, `safeLinkV1` otherwise).
pub(crate) fn validate(
    node: &ElementNode,
    schema: &crate::schema::CompiledSchema,
) -> Result<(), &'static str> {
    let policy = schema.rich_link_policy().unwrap_or(RichLinkPolicy::SafeLinkV1);
    match RichImageLink::from_node(node, policy) {
        Ok(_) => Ok(()),
        Err(RichImageLinkError::Decorative) => Err("a decorative image cannot carry a link"),
        Err(_) => Err("invalid bounded image link value"),
    }
}
