//! Current account rights and native pending-only transaction precede every durable reply.
use super::{ConnectionState, Host, Result};
use crate::server::continued_assets::HttpRasterStore;
use crate::{SuggestionRevisionAdmission, SuggestionRevisionRequest};
use serde_json::{Value, json};
pub(super) async fn publish(
    host: &Host,
    principal: String,
    state: ConnectionState,
    request: SuggestionRevisionRequest,
) -> Result<Value> {
    let assets = HttpRasterStore::of(host);
    let edits = host.edits.clone();
    let admission = host
        .transaction(move |room| {
            state.validate(room, &principal)?;
            HttpRasterStore::with_packet_asset_check(assets.as_ref(), |check| {
                let listed = check.is_some();
                let publish = |room: &mut crate::Room| {
                    room.revise_document_suggestion_checked(&principal, &request, check)
                };
                // Without a stored predecessor the relay refuses before decoding the revision.
                let previous = edits
                    .as_ref()
                    .and_then(|_| room.suggestion_revision_predecessor(&principal, &request));
                match (edits, previous) {
                    (Some(edits), Some(previous)) => edits.suggestion_revision(
                        room,
                        &principal,
                        &previous,
                        &request.revision_packet,
                        listed,
                        publish,
                    )?,
                    _ => publish(room),
                }
            })
        })
        .await?;
    if matches!(&admission,SuggestionRevisionAdmission::Durable(value) if !value.duplicate) {
        host.notify_document_suggestions();
    }
    Ok(json!({"kind":"suggestionRevisionAdmission","admission":admission}))
}
