//! The room's review (comment) lane over the document API: the owner enables review V1 once
//! (`Room::enable_review`, the same durable `EnableReviewV1` record a host `with_room` call
//! appends) and any Reader reads whether it is on and its public descriptor. There is no disable:
//! the in-process lane has none. The owner also grants and revokes members' comment roles
//! (`Room::grant_review`, the same durable `GrantReviewV1` record a socket `reviewGrant` appends).
use super::{DocumentServer, Response, StatusCode, code, failure, quotas, reply};
use crate::{Error, ReviewDescriptor, ReviewRole};
use axum::{
    extract::{Path, Request, State},
    http::HeaderMap,
    response::IntoResponse,
};
use serde::Deserialize;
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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MemberReviewRole {
    // Required: `null` revokes, an absent field is a malformed request.
    #[serde(deserialize_with = "Option::deserialize")]
    role: Option<ReviewRole>,
}

/// Why a review-role change was refused inside the room transaction.
enum ReviewRoleRefusal {
    OwnerRole,
    NotEnabled,
    UnknownPrincipal,
    Budget,
    Quota(quotas::Refusal),
}

/// Owner-only: grant (`comment` / `moderator`) or revoke (`null`) a member's review (comment)
/// role. Granting needs the principal's current document Reader access or above; a revoke does
/// not, so an owner can always withdraw a former member's role. Setting the current role appends
/// nothing; only a grant is metered against the owner tenant's byte quota.
pub(super) async fn set_member_role(
    State(server): State<DocumentServer>,
    Path((name, target)): Path<(String, String)>,
    headers: HeaderMap,
    request: Request,
) -> Response {
    let (principal, permit) = admitted!(server, headers);
    let body = ran!(server.read_body(request).await);
    let request: MemberReviewRole = match serde_json::from_slice(&body) {
        Ok(request) => request,
        Err(error) => return failure(&error.into()),
    };
    if crate::access::principal(&target).is_err() {
        return code(StatusCode::BAD_REQUEST, "invalid_request");
    }
    if server.inner.config.service_principal.as_deref() == Some(target.as_str()) {
        return code(StatusCode::CONFLICT, "service_principal");
    }
    let entry = room!(server, name);
    let role = request.role;
    let (host, quotas, room_name, lookup) =
        (entry.host.clone(), server.inner.quotas.clone(), name.clone(), target.clone());
    let outcome = ran!(
        server
            .run(&entry.host, &permit, move |room| {
                // Ownership first: a non-owner learns nothing about the lane, members or quota.
                if !room.is_owner(&principal)? {
                    return Err(Error::Permission);
                }
                if lookup == room.owner() {
                    return Ok(Err(ReviewRoleRefusal::OwnerRole));
                }
                if !room.review_enabled(&principal)? {
                    return Ok(Err(ReviewRoleRefusal::NotEnabled));
                }
                let state = room.review_grant_state(&principal, &lookup)?;
                if role.is_some() && !state.member {
                    return Ok(Err(ReviewRoleRefusal::UnknownPrincipal));
                }
                if state.current != role {
                    if role.is_some() {
                        if state.budget_full {
                            return Ok(Err(ReviewRoleRefusal::Budget));
                        }
                        if let Err(refusal) = quotas.admit_write(&room_name) {
                            return Ok(Err(ReviewRoleRefusal::Quota(refusal)));
                        }
                    }
                    room.grant_review(&principal, &lookup, role)?;
                    quotas.refresh_log(&room_name);
                    // Finish the durable change and wake fenced review sockets even if the
                    // caller left.
                    host.notify_review();
                }
                Ok(Ok(role))
            })
            .await
    );
    match outcome {
        Ok(role) => reply(
            StatusCode::OK,
            &json!({"kind":"reviewRole","room":name,"principal":target,"role":role}),
        ),
        Err(ReviewRoleRefusal::OwnerRole) => code(StatusCode::CONFLICT, "owner_role"),
        Err(ReviewRoleRefusal::NotEnabled) => code(StatusCode::CONFLICT, "review_not_enabled"),
        Err(ReviewRoleRefusal::UnknownPrincipal) => {
            code(StatusCode::NOT_FOUND, "unknown_principal")
        }
        Err(ReviewRoleRefusal::Budget) => code(StatusCode::CONFLICT, "review_account_budget"),
        Err(ReviewRoleRefusal::Quota(refusal)) => refusal.response(),
    }
}
