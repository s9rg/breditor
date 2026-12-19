//! Publish an immutable native intent under the socket's authenticated principal, not a packet claim.
use super::{ConnectionState, Host, Result, bound};
use crate::DocumentSuggestionAdmission;
use crate::server::continued_assets::HttpRasterStore;
use serde_json::{Value, json};
pub(super) async fn publish(
    host: &Host,
    principal: String,
    state: ConnectionState,
    binding: String,
    packet: String,
) -> Result<Value> {
    let assets = HttpRasterStore::of(host);
    let edits = host.edits.clone();
    let admission = host
        .transaction(move |room| {
            state.validate(room, &principal)?;
            bound(room, &principal, &binding)?;
            HttpRasterStore::with_packet_asset_check(assets.as_ref(), |check| {
                let listed = check.is_some();
                let publish = |room: &mut crate::Room| {
                    room.publish_document_suggestion_checked(&principal, &packet, check)
                };
                // An account that may not propose is refused before any packet decode.
                match edits {
                    Some(edits) if room.suggestion_permissions(&principal)?.can_propose => {
                        edits.suggestion(room, &principal, &packet, listed, publish)?
                    }
                    _ => publish(room),
                }
            })
        })
        .await?;
    if matches!(&admission, DocumentSuggestionAdmission::Durable(receipt) if !receipt.duplicate) {
        host.notify_document_suggestions();
    }
    Ok(json!({"kind":"suggestionAdmission","admission":admission}))
}
