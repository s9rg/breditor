//! The room's review (comment) lane over the document API: the owner enables review V1 once
//! (`Room::enable_review`, the same durable `EnableReviewV1` record a host `with_room` call
//! appends) and any Reader reads whether it is on and its public descriptor. There is no disable:
//! the in-process lane has none.
use super::{DocumentServer, Response, StatusCode, code, reply};
use crate::{Error, ReviewDescriptor};
use axum::{
    extract::{Path, State},
    http::HeaderMap,
    response::IntoResponse,
};
use serde_json::json;

fn lane_reply(status: StatusCode, room: &str, descriptor: Option<&ReviewDescriptor>) -> Response {
    reply(
        status,
        &json!({"kind":"reviewLane","room":room,"enabled":descriptor.is_some(),
            "descriptor":descriptor}),
    )
}

/// Owner-only: enable the room's review lane (idempotent). `201` when newly enabled, `200` when it
/// already was. Enabling appends one durable record, so it is metered like a role grant and the
/// room is re-measured inside the transaction. Sockets that negotiated a review capability are
/// told with `reviewChanged`.
pub(super) async fn enable(
    State(server): State<DocumentServer>,
    Path(name): Path<String>,
    headers: HeaderMap,
) -> Response {
    let (principal, permit) = admitted!(server, headers);
    let entry = room!(server, name);
    let (quotas, room_name) = (server.inner.quotas.clone(), name.clone());
    let outcome = ran!(
        server
            .run(&entry.host, &permit, move |room| {
                if !room.is_owner(&principal)? {
                    return Err(Error::Permission);
                }
                if room.review_enabled(&principal)? {
                    return Ok(Ok((false, room.review_descriptor(&principal)?)));
                }
                if let Err(refusal) = quotas.admit_write(&room_name) {
                    return Ok(Err(refusal));
                }
                let descriptor = room.enable_review(&principal)?;
                quotas.refresh_log(&room_name);
                Ok(Ok((true, descriptor)))
            })
            .await
    );
    match outcome {
        Ok((created, descriptor)) => {
            if created {
                entry.host.notify_review();
            }
            let status = if created { StatusCode::CREATED } else { StatusCode::OK };
            lane_reply(status, &name, Some(&descriptor))
        }
        Err(refusal) => refusal.response(),
    }
}

/// Reader: whether the review lane is enabled, with its descriptor (`null` while disabled).
pub(super) async fn status(
    State(server): State<DocumentServer>,
    Path(name): Path<String>,
    headers: HeaderMap,
) -> Response {
    let (principal, permit) = admitted!(server, headers);
    let entry = room!(server, name);
    let descriptor = ran!(
        server
            .run(&entry.host, &permit, move |room| {
                if !room.review_enabled(&principal)? {
                    return Ok(None);
                }
                Ok(Some(room.review_descriptor(&principal)?))
            })
            .await
    );
    lane_reply(StatusCode::OK, &name, descriptor.as_ref())
}
