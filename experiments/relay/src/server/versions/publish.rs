//! Receive raw bounded semantic JSON; serialized Room admission rechecks live authority before fsync.
use super::{
    Error, Host, IntoResponse, Response, StatusCode, account, binding, body, bound, cors, failure,
    origin,
};
use crate::server::continued_assets::HttpRasterStore;
use axum::extract::{Request, State};
use serde_json::json;
pub(in crate::server) async fn publish(State(host): State<Host>, request: Request) -> Response {
    let (parts, bytes) = request.into_parts();
    let Some(allowed) = origin(&host, &parts.headers) else {
        return StatusCode::FORBIDDEN.into_response();
    };
    let principal = match account(&host, &parts.headers) {
        Ok(p) => p,
        Err(e) => return cors(failure(&e), allowed),
    };
    let binding = match binding(&parts.headers) {
        Ok(b) => b,
        Err(e) => return cors(failure(&e), allowed),
    };
    let Ok(permit) = host.version_operations.clone().try_acquire_owned() else {
        return cors(StatusCode::SERVICE_UNAVAILABLE.into_response(), allowed);
    };
    let p = principal.clone();
    let b = binding.clone();
    let permit = match host
        .transaction(move |room| {
            bound(room, &p, &b)?;
            room.editor(&p)?;
            Ok(permit)
        })
        .await
    {
        Ok(permit) => permit,
        Err(error) => return cors(failure(&error), allowed),
    };
    if parts.headers.get("content-type").and_then(|h| h.to_str().ok()) != Some("application/json") {
        return cors(failure(&Error::Contract("version packet content type")), allowed);
    }
    let bytes = match body(bytes, 4 * 1024 * 1024).await {
        Ok(bytes) => bytes,
        Err(status) => return cors(status.into_response(), allowed),
    };
    let Ok(packet) = String::from_utf8(bytes) else {
        return cors(failure(&Error::Contract("version packet encoding")), allowed);
    };
    let assets = HttpRasterStore::of(&host);
    let edits = host.edits.clone();
    let result = host.transaction(move |room| {
        let descriptor = bound(room, &principal, &binding)?;
        let admission = HttpRasterStore::with_packet_asset_check(assets.as_ref(), |check| {
            let listed = check.is_some();
            let publish = |room: &mut crate::Room| {
                room.publish_document_version_checked(&principal, &packet, check)
            };
            // The confined mirror reads and proves the packet first, when the relay would.
            match edits {
                Some(edits) if room.document_version_decodes(&principal, &packet) => {
                    edits.version_publication(room, &packet, &principal, listed, publish)?
                }
                _ => publish(room),
            }
        })?;
        let changed = matches!(&admission,crate::DocumentVersionAdmission::Durable(receipt)if !receipt.duplicate);
        let bytes = serde_json::to_vec(&json!({
            "format":"breditor/relay-document-version-admission", "formatVersion":1,
            "descriptor":descriptor, "admission":admission,
        }))?;
        Ok((bytes, changed, permit))
    }).await;
    let response = match result {
        Ok((bytes, changed, permit)) => {
            if changed {
                host.notify_document_versions();
            }
            super::json(bytes, permit)
        }
        Err(error) => failure(&error),
    };
    cors(response, allowed)
}
