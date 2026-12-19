//! Shared exact-Origin/account admission and non-sensitive HTTP failure rendering.
use super::{Host, identity::IdentityError};
use crate::{Error, Result};
use axum::{
    body::{Body, Bytes},
    http::{HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
};
struct ResponsePayload<Permit> {
    bytes: Vec<u8>,
    _permit: Permit,
}

impl<Permit> AsRef<[u8]> for ResponsePayload<Permit> {
    fn as_ref(&self) -> &[u8] {
        &self.bytes
    }
}

pub(super) fn retained_body(bytes: Vec<u8>, permit: impl Send + 'static) -> Body {
    // The slot follows the payload while the transport retains or shares its bytes.
    Body::from(Bytes::from_owner(ResponsePayload { bytes, _permit: permit }))
}
pub(super) fn origin<'a>(host: &Host, headers: &'a HeaderMap) -> Option<&'a str> {
    headers.get("origin").and_then(|h| h.to_str().ok()).filter(|o| host.authentication.origin(o))
}
pub(super) fn account(host: &Host, headers: &HeaderMap) -> Result<String> {
    account_for(&host.authentication, headers)
}
pub(super) fn account_for(
    authentication: &super::Authentication,
    headers: &HeaderMap,
) -> Result<String> {
    let principal = headers
        .get("x-breditor-principal")
        .and_then(|h| h.to_str().ok())
        .ok_or(Error::Permission)?;
    let token = headers
        .get("authorization")
        .and_then(|h| h.to_str().ok())
        .and_then(|h| h.strip_prefix("Bearer "))
        .ok_or(Error::Permission)?;
    authentication.authenticate(principal, token)?;
    Ok(principal.into())
}
/// The `Authorization: Bearer` value and `X-Breditor-Principal` header, read exactly as the static
/// account check always has (a non-text header counts as absent).
pub(super) fn presented(headers: &HeaderMap) -> (Option<String>, Option<String>) {
    let bearer = headers
        .get("authorization")
        .and_then(|h| h.to_str().ok())
        .and_then(|h| h.strip_prefix("Bearer "))
        .map(str::to_owned);
    let claimed =
        headers.get("x-breditor-principal").and_then(|h| h.to_str().ok()).map(str::to_owned);
    (bearer, claimed)
}
/// Render an identity refusal. Static-account (legacy) mode keeps its original
/// `403 permission_denied`; adapter mode answers `401 unauthenticated` (with a bare
/// `WWW-Authenticate: Bearer`) or `503 identity_unavailable`. Neither names the failing check.
/// A refusal of the presented credentials (not an unavailable provider) is marked for the
/// document server's per-address failed-authentication budget.
pub(super) fn refused(gate: &super::identity::IdentityGate, error: IdentityError) -> Response {
    if gate.legacy() {
        return super::abuse::mark_refused(failure(&Error::Permission));
    }
    let status = if error.is_unavailable() {
        StatusCode::SERVICE_UNAVAILABLE
    } else {
        StatusCode::UNAUTHORIZED
    };
    let mut response = (
        status,
        [("content-type", "application/json"), ("cache-control", "no-store")],
        serde_json::json!({"kind":"error","code":error.code()}).to_string(),
    )
        .into_response();
    if status == StatusCode::UNAUTHORIZED {
        response.headers_mut().insert("www-authenticate", HeaderValue::from_static("Bearer"));
        return super::abuse::mark_refused(response);
    }
    response
}
/// Account for a per-room HTTP route: through the document server's identity adapter when the
/// room has one, otherwise the original static-account check.
// Short-circuits with an already-rendered response, like the document handlers.
#[allow(clippy::result_large_err)]
pub(super) async fn identified(
    host: &Host,
    headers: &HeaderMap,
) -> std::result::Result<String, Response> {
    let Some(gate) = &host.identity else {
        return account(host, headers).map_err(|error| super::abuse::mark_refused(failure(&error)));
    };
    let (bearer, claimed) = presented(headers);
    match gate.admit(bearer, claimed).await {
        Ok(principal) => Ok(principal.subject().to_owned()),
        Err(refusal) => Err(refused(gate, refusal.error)),
    }
}
pub(super) fn cors(mut response: Response, allowed: &str) -> Response {
    let headers = response.headers_mut();
    if let Ok(value) = HeaderValue::from_str(allowed) {
        headers.insert("access-control-allow-origin", value);
    }
    headers.insert("vary", HeaderValue::from_static("Origin"));
    headers.insert("cache-control", HeaderValue::from_static("no-store"));
    headers.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
    response
}
pub(super) fn failure(error: &Error) -> Response {
    // Room-authority restricted editing: a refusal of the caller's authority, with its reason.
    if matches!(error, Error::Core(breditor_collab_feasibility::Error::Restricted)) {
        return (
            StatusCode::FORBIDDEN,
            [("content-type", "application/json")],
            super::wire::error(error).to_string(),
        )
            .into_response();
    }
    if let Error::RasterBytesRequired(_) = error {
        return (
            StatusCode::CONFLICT,
            [("content-type", "application/json")],
            super::wire::error(error).to_string(),
        )
            .into_response();
    }
    failure_code(super::wire::error_code(error))
}
/// Render a closed error class returned by a decode worker.
pub(super) fn failure_code(code: &str) -> Response {
    let status = match code {
        "permission_denied" | "lease_rejected" => StatusCode::FORBIDDEN,
        "storage_unavailable" | "entropy_unavailable" => StatusCode::SERVICE_UNAVAILABLE,
        _ => StatusCode::BAD_REQUEST,
    };
    (
        status,
        [("content-type", "application/json")],
        serde_json::json!({"kind":"error","code":code}).to_string(),
    )
        .into_response()
}
