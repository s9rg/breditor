//! Host identity adapters: the one interface the document server uses to turn a request's
//! credentials into an authenticated principal, plus host-pluggable revocation.
//!
//! An [`IdentityAdapter`] only answers "who is this?". It never grants a room role: every room
//! still checks the principal's current Reader/Editor/owner role inside its own serialized
//! transaction. The relay ships two adapters:
//!
//! - [`Authentication`](super::Authentication): the original `breditor/relay-auth` static account
//!   tokens (`X-Breditor-Principal` + `Authorization: Bearer`), refactored onto this trait without
//!   behavior change.
//! - [`OidcJwtAdapter`]: a reference OIDC/JWT bearer-token adapter (RS256/ES256 JWS, issuer,
//!   audience and time checks with bounded skew against an injected clock, keys from a
//!   host-supplied JWKS).
//!
//! See `docs/IDENTITY_ADAPTERS.md` for the contract, the HTTP mapping and the revocation bound.
mod configuration;
mod gate;
mod https;
mod jwks;
mod jwt;
mod provider;
mod revocation;
#[cfg(test)]
mod tests;

use std::sync::Arc;

pub use configuration::{
    BuiltIdentity, FileRevocations, IdentityConfiguration, IdentityKeySource, read_client_secret,
};
pub(super) use gate::IdentityGate;
pub use https::{HttpsClient, HttpsError, HttpsRequest, HttpsUrl};
pub use jwks::{
    CachedJwks, CachedJwksPolicy, JsonWebKey, JsonWebKeySet, JwksProvider, JwksSource, StaticJwks,
};
pub use jwt::{JwsAlgorithm, OidcJwtAdapter, OidcJwtConfiguration};
pub use provider::{
    HttpsIntrospection, HttpsJwksSource, IntrospectionConfiguration, IntrospectionTransport,
    OidcProviderMetadata, TokenIntrospectionAdapter, discover, discovery_url,
};
pub use revocation::{RevocationCheck, RevocationList};

/// Host-supplied wall clock in Unix milliseconds. Identity checks never read time implicitly, so
/// expiry, not-before and cache ages are deterministic under test.
pub type IdentityClock = Arc<dyn Fn() -> u64 + Send + Sync>;

/// Upper bound of a bearer credential the server hands to an adapter. Longer values are refused as
/// [`IdentityError::Malformed`] before any adapter work.
pub const MAX_CREDENTIAL_BYTES: usize = 8 * 1024;

/// The credentials a request presented. Both values are exactly as received (already bounded).
#[derive(Clone, Copy, Debug, Default)]
pub struct Credentials<'a> {
    /// The `Authorization: Bearer` value (REST) or the socket handshake `token`.
    pub bearer: Option<&'a str>,
    /// The `X-Breditor-Principal` header (REST) or the socket handshake `principal`, if any.
    /// Static accounts require it; token adapters ignore it, and the server separately refuses a
    /// present, non-empty claim that differs from the authenticated subject.
    pub claimed_principal: Option<&'a str>,
}

/// A verified identity. `subject` is the stable room principal every role check uses.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AuthenticatedPrincipal {
    subject: String,
    issuer: String,
    display_name: Option<String>,
    token_id: Option<String>,
    session_id: Option<String>,
    expires_at_ms: Option<u64>,
}

const MAX_ATTRIBUTE_BYTES: usize = 256;
/// Whether a principal can carry `value` as an attribute (issuer, display name, token or session
/// ID): 1–256 bytes without control characters.
fn valid_handle(value: &str) -> bool {
    !value.is_empty() && value.len() <= MAX_ATTRIBUTE_BYTES && !value.contains(char::is_control)
}
fn attribute(value: Option<String>) -> Option<String> {
    value.filter(|v| valid_handle(v))
}

impl AuthenticatedPrincipal {
    /// A principal with a stable subject (the room principal: 1–128 bytes, no control characters)
    /// and the issuer that vouched for it.
    /// # Errors
    /// [`IdentityError::Malformed`] for an invalid subject or an empty/over-long issuer.
    pub fn new(
        subject: impl Into<String>,
        issuer: impl Into<String>,
    ) -> Result<Self, IdentityError> {
        let subject = subject.into();
        crate::access::principal(&subject).map_err(|_| IdentityError::Malformed)?;
        let issuer = attribute(Some(issuer.into())).ok_or(IdentityError::Malformed)?;
        Ok(Self {
            subject,
            issuer,
            display_name: None,
            token_id: None,
            session_id: None,
            expires_at_ms: None,
        })
    }
    /// Attach an optional display name (dropped when empty, over 256 bytes or containing control
    /// characters). It is informational only and never used for authorization.
    #[must_use]
    pub fn with_display_name(mut self, name: Option<String>) -> Self {
        self.display_name = attribute(name);
        self
    }
    /// Attach the credential's token ID (`jti`), consulted by revocation checks. An empty,
    /// over-long (> 256 bytes) or control-character value is dropped, and a dropped ID can never
    /// match a revocation entry: adapters must refuse such credentials instead (the reference
    /// [`OidcJwtAdapter`] answers [`IdentityError::Malformed`]).
    #[must_use]
    pub fn with_token_id(mut self, id: Option<String>) -> Self {
        self.token_id = attribute(id);
        self
    }
    /// Attach the credential's session ID (`sid`), consulted by revocation checks. Invalid values
    /// are dropped exactly as for [`Self::with_token_id`]; adapters must refuse them instead.
    #[must_use]
    pub fn with_session_id(mut self, id: Option<String>) -> Self {
        self.session_id = attribute(id);
        self
    }
    /// The instant (Unix milliseconds) after which the credential no longer authenticates. Live
    /// sockets admitted with it are closed once the server's clock reaches it.
    #[must_use]
    pub fn with_expiry_ms(mut self, at: Option<u64>) -> Self {
        self.expires_at_ms = at;
        self
    }
    /// The stable room principal.
    #[must_use]
    pub fn subject(&self) -> &str {
        &self.subject
    }
    /// The issuer that vouched for the subject.
    #[must_use]
    pub fn issuer(&self) -> &str {
        &self.issuer
    }
    /// Optional informational display name.
    #[must_use]
    pub fn display_name(&self) -> Option<&str> {
        self.display_name.as_deref()
    }
    /// The credential's token ID (`jti`), if any.
    #[must_use]
    pub fn token_id(&self) -> Option<&str> {
        self.token_id.as_deref()
    }
    /// The credential's session ID (`sid`), if any.
    #[must_use]
    pub fn session_id(&self) -> Option<&str> {
        self.session_id.as_deref()
    }
    /// Credential expiry in Unix milliseconds, if any.
    #[must_use]
    pub fn expires_at_ms(&self) -> Option<u64> {
        self.expires_at_ms
    }
}

/// Why credentials did not authenticate. The server logs nothing from these and never echoes
/// them: every variant except [`IdentityError::Unavailable`] answers the same `401
/// unauthenticated`, and `Unavailable` answers `503 identity_unavailable`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
#[non_exhaustive]
pub enum IdentityError {
    /// No credentials were presented.
    #[error("credentials missing")]
    Missing,
    /// The credentials could not be parsed (encoding, structure, required claims, size).
    #[error("credentials malformed")]
    Malformed,
    /// The credential's lifetime has ended (beyond the allowed clock skew).
    #[error("credentials expired")]
    Expired,
    /// The credential is not valid yet (`nbf`/`iat` in the future beyond the allowed skew).
    #[error("credentials not yet valid")]
    NotYetValid,
    /// The signature does not verify, or the algorithm is not acceptable for the key (including
    /// `alg: none`, symmetric algorithms and algorithm/key-type confusion).
    #[error("credential signature rejected")]
    BadSignature,
    /// The signing key ID is not in the host's current key set.
    #[error("credential signing key unknown")]
    UnknownKey,
    /// The credential was not issued for this server's audience.
    #[error("credential audience rejected")]
    WrongAudience,
    /// The credential was issued by an issuer this server does not trust.
    #[error("credential issuer rejected")]
    WrongIssuer,
    /// Well-formed credentials that name no account (for example a wrong static token), or a
    /// claimed principal that differs from the authenticated subject.
    #[error("credentials rejected")]
    Rejected,
    /// The host's revocation check refused the subject, token ID or session.
    #[error("credentials revoked")]
    Revoked,
    /// The adapter or revocation check could not decide (key source or revocation store down).
    /// The only class that is not the caller's fault.
    #[error("identity adapter unavailable")]
    Unavailable,
}
impl IdentityError {
    /// `true` only for [`IdentityError::Unavailable`] (`503`); everything else is `401`.
    #[must_use]
    pub fn is_unavailable(self) -> bool {
        self == Self::Unavailable
    }
    /// The HTTP status a document server answers for this error: `503` or `401`.
    #[must_use]
    pub fn http_status(self) -> u16 {
        if self.is_unavailable() { 503 } else { 401 }
    }
    /// The stable, non-detailed error code: `identity_unavailable` or `unauthenticated`.
    #[must_use]
    pub fn code(self) -> &'static str {
        if self.is_unavailable() { "identity_unavailable" } else { "unauthenticated" }
    }
}

/// Turns a request's credentials into an [`AuthenticatedPrincipal`].
///
/// Contract:
/// - Pure decision over the credentials, host state and the injected clock; no side effects that
///   a refused request could amplify. The server bounds credentials to
///   [`MAX_CREDENTIAL_BYTES`] first.
/// - May block briefly (for example a cache refresh through a host [`JwksSource`]): the document
///   server calls non-static adapters on Tokio's blocking pool, never on an async worker.
/// - Must return [`IdentityError::Unavailable`] (and nothing else) when it cannot decide, so
///   callers see `503` rather than a false `401`.
/// - Errors are classified for the host's own tests and metrics; the server never returns or logs
///   the class to the caller beyond `401`/`503`.
pub trait IdentityAdapter: Send + Sync {
    /// Authenticate the presented credentials.
    /// # Errors
    /// One [`IdentityError`] class describing why the credentials do not authenticate.
    fn identify(
        &self,
        credentials: &Credentials<'_>,
    ) -> Result<AuthenticatedPrincipal, IdentityError>;
}
