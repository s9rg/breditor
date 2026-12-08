//! Reference OIDC/JWT bearer-token adapter: compact JWS (RS256/ES256) verified against a
//! host-supplied JWKS, then issuer, audience and time claims checked against an injected clock.
use super::{
    AuthenticatedPrincipal, Credentials, IdentityAdapter, IdentityClock, IdentityError,
    JwksProvider, MAX_CREDENTIAL_BYTES,
};
use crate::{Error, Result};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::Deserialize;
use serde_json::{Map, Value};
use std::{collections::BTreeSet, sync::Arc, time::Duration};

/// Asymmetric JWS algorithms the reference adapter verifies. There is deliberately no `none` and
/// no HMAC (`HS*`) variant: a verifier holding only public keys must never accept them.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum JwsAlgorithm {
    /// RSASSA-PKCS1-v1_5 with SHA-256, 2048–8192-bit keys.
    Rs256,
    /// ECDSA P-256 with SHA-256, fixed-length `r || s` signatures.
    Es256,
}
impl JwsAlgorithm {
    fn parse(name: &str) -> Option<Self> {
        match name {
            "RS256" => Some(Self::Rs256),
            "ES256" => Some(Self::Es256),
            _ => None,
        }
    }
}

const MAX_SKEW: Duration = Duration::from_secs(300);
const MAX_AUDIENCES: usize = 16;
const MAX_CLAIM_NAME_BYTES: usize = 64;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RawConfiguration {
    format: String,
    format_version: u32,
    issuer: String,
    audience: String,
    #[serde(default)]
    subject_claim: Option<String>,
    #[serde(default)]
    display_name_claim: Option<String>,
    #[serde(default)]
    algorithms: Option<Vec<String>>,
    #[serde(default)]
    clock_skew_seconds: Option<u64>,
}

/// Validated settings for [`OidcJwtAdapter`] (`breditor/relay-oidc` V1 when read from JSON).
#[derive(Clone, Debug)]
pub struct OidcJwtConfiguration {
    issuer: String,
    audience: String,
    subject_claim: String,
    display_name_claim: Option<String>,
    algorithms: BTreeSet<JwsAlgorithm>,
    clock_skew: Duration,
}
fn claim_name(name: String) -> Result<String> {
    if name.is_empty() || name.len() > MAX_CLAIM_NAME_BYTES || !name.is_ascii() {
        return Err(Error::Contract("OIDC claim name"));
    }
    Ok(name)
}
impl OidcJwtConfiguration {
    /// The trusted issuer.
    #[must_use]
    pub fn issuer(&self) -> &str {
        &self.issuer
    }
    /// Trust exactly one `issuer` (compared byte-for-byte with `iss`) for one `audience` (must be
    /// `aud` or an element of it). Defaults: subject from `sub`, no display name, RS256 and
    /// ES256, 60 s clock skew.
    /// # Errors
    /// Rejects an empty or over-long issuer/audience (1–1024 bytes).
    pub fn new(issuer: impl Into<String>, audience: impl Into<String>) -> Result<Self> {
        let (issuer, audience) = (issuer.into(), audience.into());
        if [&issuer, &audience].iter().any(|v| v.is_empty() || v.len() > 1024) {
            return Err(Error::Contract("OIDC issuer and audience"));
        }
        Ok(Self {
            issuer,
            audience,
            subject_claim: "sub".into(),
            display_name_claim: None,
            algorithms: [JwsAlgorithm::Rs256, JwsAlgorithm::Es256].into(),
            clock_skew: Duration::from_secs(60),
        })
    }
    /// The string claim mapped to the room principal (for example `sub`, `email` or
    /// `preferred_username`). Its value must be a valid principal (1–128 bytes, no controls).
    /// # Errors
    /// Rejects an empty, non-ASCII or over-long (64 bytes) claim name.
    pub fn with_subject_claim(mut self, claim: impl Into<String>) -> Result<Self> {
        self.subject_claim = claim_name(claim.into())?;
        Ok(self)
    }
    /// An optional informational display-name claim (for example `name`).
    /// # Errors
    /// Rejects an empty, non-ASCII or over-long claim name.
    pub fn with_display_name_claim(mut self, claim: impl Into<String>) -> Result<Self> {
        self.display_name_claim = Some(claim_name(claim.into())?);
        Ok(self)
    }
    /// Restrict the accepted algorithms (a non-empty subset of RS256/ES256).
    /// # Errors
    /// Rejects an empty set.
    pub fn with_algorithms(mut self, algorithms: &[JwsAlgorithm]) -> Result<Self> {
        if algorithms.is_empty() {
            return Err(Error::Contract("OIDC algorithms"));
        }
        self.algorithms = algorithms.iter().copied().collect();
        Ok(self)
    }
    /// Allowed clock skew for `exp`, `nbf` and `iat` (0–300 s).
    /// # Errors
    /// Rejects more than 300 s.
    pub fn with_clock_skew(mut self, skew: Duration) -> Result<Self> {
        if skew > MAX_SKEW {
            return Err(Error::Contract("OIDC clock skew out of range"));
        }
        self.clock_skew = skew;
        Ok(self)
    }
    /// Compile a bounded `breditor/relay-oidc` V1 host file: `{ "format", "formatVersion": 1,
    /// "issuer", "audience", "subjectClaim"?, "displayNameClaim"?, "algorithms"?,
    /// "clockSkewSeconds"? }`.
    /// # Errors
    /// Rejects unknown fields/versions, unknown algorithms and out-of-range values.
    pub fn from_json(input: &str) -> Result<Self> {
        if input.len() > 16 * 1024 {
            return Err(Error::Contract("OIDC configuration budget"));
        }
        let raw: RawConfiguration = serde_json::from_str(input)?;
        if raw.format != "breditor/relay-oidc" || raw.format_version != 1 {
            return Err(Error::Contract("OIDC configuration"));
        }
        let mut config = Self::new(raw.issuer, raw.audience)?;
        if let Some(claim) = raw.subject_claim {
            config = config.with_subject_claim(claim)?;
        }
        if let Some(claim) = raw.display_name_claim {
            config = config.with_display_name_claim(claim)?;
        }
        if let Some(names) = raw.algorithms {
            let algorithms = names
                .iter()
                .map(|name| JwsAlgorithm::parse(name).ok_or(Error::Contract("OIDC algorithm")))
                .collect::<Result<Vec<_>>>()?;
            config = config.with_algorithms(&algorithms)?;
        }
        if let Some(seconds) = raw.clock_skew_seconds {
            config = config.with_clock_skew(Duration::from_secs(seconds))?;
        }
        Ok(config)
    }
}

#[derive(Deserialize)]
struct Header {
    alg: String,
    kid: Option<String>,
}

/// Verifies compact-serialized JWS bearer tokens. Order: size and structure, header (`alg` must be
/// an accepted asymmetric algorithm, `kid` required, no `crit` member at all), key lookup (unknown `kid`:
/// [`IdentityError::UnknownKey`]), key type must match `alg` and the signature must verify
/// ([`IdentityError::BadSignature`]); only then are claims parsed: `iss`
/// ([`IdentityError::WrongIssuer`]), `aud` ([`IdentityError::WrongAudience`]), required numeric
/// `exp` ([`IdentityError::Expired`]), optional `nbf`/`iat` ([`IdentityError::NotYetValid`]),
/// all with the configured skew, and the subject claim ([`IdentityError::Malformed`]). `jti` and
/// `sid` are carried to the revocation check; a present `jti`/`sid` that is not a 1–256-byte
/// string without control characters is [`IdentityError::Malformed`], so no admitted token
/// carries a handle the revocation list could not match. Header URLs (`jku`, `x5u`) and embedded keys (`jwk`)
/// are never followed or trusted.
pub struct OidcJwtAdapter {
    config: OidcJwtConfiguration,
    keys: Arc<dyn JwksProvider>,
    clock: IdentityClock,
}
fn segment(text: &str) -> std::result::Result<Vec<u8>, IdentityError> {
    URL_SAFE_NO_PAD.decode(text).map_err(|_| IdentityError::Malformed)
}
/// A JSON `NumericDate` in whole seconds; fractional values round toward the safe side by the caller.
fn seconds(value: &Value) -> Option<u64> {
    value.as_u64().or_else(|| {
        value.as_f64().filter(|v| v.is_finite() && *v >= 0.0 && *v < 1.0e15).map(|v| {
            // Bounded above, non-negative: the cast is exact after `floor`.
            #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
            let whole = v.floor() as u64;
            whole
        })
    })
}
fn string(claims: &Map<String, Value>, name: &str) -> Option<String> {
    claims.get(name).and_then(Value::as_str).map(str::to_owned)
}
/// A revocation handle (`jti`, `sid`): absent, or a string the principal can carry verbatim
/// (1–256 bytes, no control characters). Anything else could never match a revocation entry, so
/// a token carrying it is refused rather than admitted unrevocably.
fn handle(
    claims: &Map<String, Value>,
    name: &str,
) -> std::result::Result<Option<String>, IdentityError> {
    match claims.get(name) {
        None => Ok(None),
        Some(Value::String(value)) if super::valid_handle(value) => Ok(Some(value.clone())),
        Some(_) => Err(IdentityError::Malformed),
    }
}
impl OidcJwtAdapter {
    /// Verify tokens for `config` with keys from `keys`, at times from `clock` (Unix ms).
    #[must_use]
    pub fn new(
        config: OidcJwtConfiguration,
        keys: Arc<dyn JwksProvider>,
        clock: IdentityClock,
    ) -> Self {
        Self { config, keys, clock }
    }
    fn claims(&self, token: &str) -> std::result::Result<Map<String, Value>, IdentityError> {
        if token.len() > MAX_CREDENTIAL_BYTES || !token.is_ascii() {
            return Err(IdentityError::Malformed);
        }
        let mut parts = token.split('.');
        let (Some(header), Some(payload), Some(signature), None) =
            (parts.next(), parts.next(), parts.next(), parts.next())
        else {
            return Err(IdentityError::Malformed);
        };
        // Any `crit` member, including `crit: null`, names extensions this verifier does not
        // understand: refuse it by key presence, not by value.
        let header = match serde_json::from_slice(&segment(header)?) {
            Ok(Value::Object(header)) if !header.contains_key("crit") => header,
            _ => return Err(IdentityError::Malformed),
        };
        let header: Header =
            serde_json::from_value(Value::Object(header)).map_err(|_| IdentityError::Malformed)?;
        let algorithm = JwsAlgorithm::parse(&header.alg)
            .filter(|algorithm| self.config.algorithms.contains(algorithm))
            .ok_or(IdentityError::BadSignature)?;
        let kid = header.kid.filter(|kid| !kid.is_empty()).ok_or(IdentityError::Malformed)?;
        let key = self.keys.lookup(&kid)?.ok_or(IdentityError::UnknownKey)?;
        if key.algorithm() != algorithm {
            return Err(IdentityError::BadSignature);
        }
        let signed = &token[..token.len() - signature.len() - 1];
        if !key.verify(signed.as_bytes(), &segment(signature)?) {
            return Err(IdentityError::BadSignature);
        }
        match serde_json::from_slice(&segment(payload)?) {
            Ok(Value::Object(claims)) => Ok(claims),
            _ => Err(IdentityError::Malformed),
        }
    }
}
impl IdentityAdapter for OidcJwtAdapter {
    fn identify(
        &self,
        credentials: &Credentials<'_>,
    ) -> std::result::Result<AuthenticatedPrincipal, IdentityError> {
        let token = credentials.bearer.ok_or(IdentityError::Missing)?;
        let claims = self.claims(token)?;
        if claims.get("iss").and_then(Value::as_str) != Some(self.config.issuer.as_str()) {
            return Err(IdentityError::WrongIssuer);
        }
        let audience_ok = match claims.get("aud") {
            Some(Value::String(aud)) => *aud == self.config.audience,
            Some(Value::Array(auds)) => {
                auds.len() <= MAX_AUDIENCES
                    && auds.iter().any(|aud| aud.as_str() == Some(self.config.audience.as_str()))
            }
            _ => false,
        };
        if !audience_ok {
            return Err(IdentityError::WrongAudience);
        }
        let now = (self.clock)() / 1000;
        let skew = self.config.clock_skew.as_secs();
        let exp = claims.get("exp").map(seconds).ok_or(IdentityError::Malformed)?;
        let exp = exp.ok_or(IdentityError::Malformed)?;
        if now >= exp.saturating_add(skew) {
            return Err(IdentityError::Expired);
        }
        for name in ["nbf", "iat"] {
            if let Some(value) = claims.get(name) {
                let at = seconds(value).ok_or(IdentityError::Malformed)?;
                if at > now.saturating_add(skew) {
                    return Err(IdentityError::NotYetValid);
                }
            }
        }
        let subject =
            string(&claims, &self.config.subject_claim).ok_or(IdentityError::Malformed)?;
        let display = self.config.display_name_claim.as_deref().and_then(|c| string(&claims, c));
        let (token_id, session_id) = (handle(&claims, "jti")?, handle(&claims, "sid")?);
        Ok(AuthenticatedPrincipal::new(subject, self.config.issuer.clone())?
            .with_display_name(display)
            .with_token_id(token_id)
            .with_session_id(session_id)
            .with_expiry_ms(Some(exp.saturating_add(skew).saturating_mul(1000))))
    }
}
