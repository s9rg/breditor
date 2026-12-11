//! Separately negotiated root-set manifest requests (`rootSetManifestV1`). The socket's
//! authenticated principal and the room's current roles authorize every request; nothing in a
//! payload names a principal or a role.
use super::{ConnectionState, Host, Request};
use crate::{Error, Result, Room};
use axum::extract::ws::WebSocket;
use serde_json::{Value, json};

/// `{manifest, canEdit}` when this room hosts a manifest, else `null`.
pub(super) fn state(room: &Room, principal: &str) -> Result<Value> {
    if !room.root_set_manifest_enabled(principal)? {
        return Ok(Value::Null);
    }
    Ok(json!({
        "manifest": room.root_set_manifest(principal)?,
        "canEdit": room.root_set_manifest_can_edit(principal)?,
    }))
}

pub(super) fn handles(request: &Request) -> bool {
    matches!(
        request,
        Request::RootSetManifestEnable { .. }
            | Request::RootSetManifestRead
            | Request::RootSetManifestApply { .. }
    )
}

pub(super) async fn dispatch(
    host: &Host,
    principal: &str,
    state: &ConnectionState,
    request: Request,
) -> Result<Value> {
    if !state.root_set_manifest {
        return Err(Error::Contract("root set manifest V1 capability required"));
    }
    let principal = principal.to_owned();
    let connection = state.clone();
    match request {
        Request::RootSetManifestEnable { set } => {
            let (value, created) = host
                .transaction(move |room| {
                    connection.validate(room, &principal)?;
                    let created = !room.root_set_manifest_enabled(&principal)?;
                    room.enable_root_set_manifest(&principal, &set)?;
                    Ok((self::state(room, &principal)?, created))
                })
                .await?;
            if created {
                host.notify_root_set_manifest();
            }
            Ok(json!({"kind":"rootSetManifest","state":value}))
        }
        Request::RootSetManifestRead => {
            let value = host
                .transaction(move |room| {
                    connection.validate(room, &principal)?;
                    self::state(room, &principal)
                })
                .await?;
            Ok(json!({"kind":"rootSetManifest","state":value}))
        }
        Request::RootSetManifestApply { binding, operation } => {
            let admission = host
                .transaction(move |room| {
                    connection.validate(room, &principal)?;
                    room.apply_root_set_manifest(&principal, &binding, &operation)
                })
                .await?;
            if admission.applied {
                host.notify_root_set_manifest();
            }
            Ok(json!({"kind":"rootSetManifestAdmission","admission":admission}))
        }
        _ => Err(Error::Contract("not a root set manifest request")),
    }
}

/// Push the current manifest and edit right after any change or role grant, when one exists.
pub(super) async fn send_changed(
    host: &Host,
    principal: &str,
    state: &ConnectionState,
    socket: &mut WebSocket,
) -> bool {
    let principal = principal.to_owned();
    let connection = state.clone();
    match host
        .transaction(move |room| {
            connection.validate(room, &principal)?;
            self::state(room, &principal)
        })
        .await
    {
        // A room without a manifest has nothing to push; activation always pushes a state.
        Ok(Value::Null) => true,
        Ok(value) => {
            super::send(socket, None, json!({"kind":"rootSetManifestChanged","state":value})).await
        }
        Err(error) => {
            super::send(socket, None, super::super::wire::error(&error)).await;
            false
        }
    }
}
