//! Version endpoints over the room's opt-in immutable version catalog: a bounded frozen-interval
//! list, one version's document snapshot, and restore as a NEW forward edit.
//!
//! Reads need current Reader access and restore current Editor access. Both are checked inside the
//! room transaction before a version ID is parsed or looked up, so a denied caller learns nothing
//! about which versions exist. Restore never rewrites history: the service writer authors one
//! ordinary native group (a guarded restore plan: fresh-identity paste of the version's content plus
//! deletion of the observed current root blocks) and the room admits it through `Room::admit`, the
//! same path as a browser submission. Connected clients converge through the ordinary catch-up
//! notification. Every authenticated restore attempt is recorded in the append-only audit log.
use super::{
    DocumentServer, Entry, Response, StatusCode, audit::Record, code, failure, injection, query,
    reply, valid_name,
};
use crate::{DocumentVersionCatalogEntry, DocumentVersionsCursor, Error, Result, credentials};
use axum::{
    extract::{Path, Request, State},
    http::{HeaderMap, Uri},
};
use serde::Deserialize;
use serde_json::{Value, json};

/// Catalog pages are at most this many entries (the room's own frozen page budget).
const MAX_LIMIT: usize = 64;
const MAX_VERSION_ID_BYTES: usize = 128;
const MAX_REVISION_BYTES: usize = 64 * 1024;

fn entry_json(entry: &DocumentVersionCatalogEntry) -> Value {
    json!({"id":entry.version.id,"sequence":entry.sequence,"name":entry.version.name,
        "author":entry.version.author.as_str(),"createdAtMs":entry.version.created_at_ms})
}
/// Opaque cursor text: `<binding>.<after>.<through>`, all canonical ASCII.
fn encode_cursor(cursor: &DocumentVersionsCursor) -> String {
    format!("{}.{}.{}", cursor.binding, cursor.after, cursor.through)
}
fn decode_cursor(text: &str) -> Option<DocumentVersionsCursor> {
    if text.len() > 160 {
        return None;
    }
    let mut parts = text.split('.');
    let (binding, after, through) = (parts.next()?, parts.next()?, parts.next()?);
    if parts.next().is_some()
        || !binding.bytes().all(|b| b.is_ascii_hexdigit())
        || ![after, through].iter().all(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
    {
        return None;
    }
    Some(DocumentVersionsCursor {
        binding: binding.into(),
        after: after.into(),
        through: through.into(),
    })
}

pub(super) async fn list(
    State(server): State<DocumentServer>,
    Path(name): Path<String>,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let (principal, _permit) = admitted!(server, headers);
    let limit = match query(&uri, "limit").map(|l| l.parse::<usize>()) {
        None => MAX_LIMIT,
        Some(Ok(limit)) if (1..=MAX_LIMIT).contains(&limit) => limit,
        Some(_) => return code(StatusCode::BAD_REQUEST, "invalid_request"),
    };
    let cursor = match query(&uri, "cursor").map(|c| decode_cursor(&c)) {
        None => None,
        Some(Some(cursor)) => Some(cursor),
        Some(None) => return code(StatusCode::BAD_REQUEST, "invalid_request"),
    };
    let entry = room!(server, name);
    let page = ran!(
        server
            .run(&entry.host, move |room| {
                if !room.document_versions_enabled(&principal)? {
                    return Ok(None);
                }
                room.document_versions_page(&principal, cursor.as_ref()).map(Some)
            })
            .await
    );
    let Some(mut page) = page else {
        return reply(
            StatusCode::OK,
            &json!({"kind":"versions","room":name,"enabled":false,"versions":[],"nextCursor":null}),
        );
    };
    if page.entries.len() > limit {
        page.entries.truncate(limit);
        page.more = true;
        if let Some(last) = page.entries.last() {
            page.cursor.after.clone_from(&last.sequence);
        }
    }
    let versions: Vec<Value> = page.entries.iter().map(entry_json).collect();
    reply(
        StatusCode::OK,
        &json!({"kind":"versions","room":name,"enabled":true,"versions":versions,
            "nextCursor":page.more.then(|| encode_cursor(&page.cursor))}),
    )
}

pub(super) async fn get(
    State(server): State<DocumentServer>,
    Path((name, id)): Path<(String, String)>,
    headers: HeaderMap,
) -> Response {
    let (principal, _permit) = admitted!(server, headers);
    let entry = room!(server, name);
    let found = ran!(
        server
            .run(&entry.host, move |room| {
                if !room.document_versions_enabled(&principal)? {
                    return Ok(None);
                }
                room.document_version_entry(&principal, &id)
            })
            .await
    );
    let Some((entry, packet)) = found else {
        return code(StatusCode::NOT_FOUND, "not_found");
    };
    let document = serde_json::from_str::<Value>(&packet).and_then(|packet| {
        let text = packet["data"]["documentJson"].as_str().unwrap_or_default().to_owned();
        serde_json::from_str::<Value>(&text)
    });
    let document = match document {
        Ok(document) => document,
        Err(error) => return failure(&error.into()),
    };
    let mut body = entry_json(&entry);
    body["format"] = json!("breditor/relay-document-version");
    body["formatVersion"] = json!(1);
    body["room"] = json!(name);
    body["document"] = document;
    reply(StatusCode::OK, &body)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RestoreRequest {
    base_revision: String,
}
enum Step {
    Denied,
    NotFound,
    Stale(String),
    Restored(crate::DurableReceipt, String),
    Unchanged(String),
    Failed(Error),
}
fn restore_step(
    room: &mut crate::Room,
    principal: &str,
    service: &std::sync::Mutex<injection::ServiceWriter>,
    id: &str,
    base: &str,
    started: &dyn Fn() -> Result<()>,
) -> Result<Step> {
    // Write permission first: a denied caller learns nothing about versions or revisions.
    match room.require_editor(principal) {
        Ok(()) => {}
        Err(Error::Permission) => return Ok(Step::Denied),
        Err(error) => return Err(error),
    }
    if !room.document_versions_enabled(principal)? {
        return Ok(Step::NotFound);
    }
    let Some((_, packet)) = room.document_version_entry(principal, id)? else {
        return Ok(Step::NotFound);
    };
    let current = room.document_revision()?;
    if base != current {
        return Ok(Step::Stale(current));
    }
    // Fail closed: no mutation without a durable `started` audit record.
    started()?;
    // A fresh identity namespace, consumed even if this restore fails.
    let prefix = format!("restore-{}", &credentials::issue()?[..32]);
    let mut writer = service.lock().map_err(|_| Error::NeedsRecovery)?;
    Ok(match writer.restore(room, base, &packet, &prefix) {
        Ok(injection::Outcome::Durable(receipt)) => {
            Step::Restored(receipt, room.document_revision()?)
        }
        Ok(injection::Outcome::Unchanged) => Step::Unchanged(current),
        Err(injection::Failure::Stale) => Step::Stale(room.document_revision()?),
        Err(injection::Failure::Relay(error)) => Step::Failed(error),
    })
}
fn error_code(error: &Error) -> String {
    super::super::wire::error(error)["code"].as_str().unwrap_or("invalid_request").to_owned()
}

pub(super) async fn restore(
    State(server): State<DocumentServer>,
    Path((name, id)): Path<(String, String)>,
    headers: HeaderMap,
    request: Request,
) -> Response {
    let (principal, _permit) = admitted!(server, headers);
    // No room can have an invalid name, and over-long IDs are not catalog IDs: neither reaches a
    // room, so neither is an attempt on a real version and both stay out of the bounded audit log.
    if !valid_name(&name) {
        return code(StatusCode::NOT_FOUND, "not_found");
    }
    if id.len() > MAX_VERSION_ID_BYTES {
        return code(StatusCode::BAD_REQUEST, "invalid_request");
    }
    let record = Record::restore((server.inner.clock)(), &principal, &name, &id);
    let audited = |record: Record, response: Response| -> Response {
        match server.inner.audit.append(&record) {
            Ok(()) => response,
            Err(_) => code(StatusCode::SERVICE_UNAVAILABLE, "audit_unavailable"),
        }
    };
    let Some(entry) = server.entry(&name) else {
        return audited(
            record.outcome("not_found", Some("not_found")),
            code(StatusCode::NOT_FOUND, "not_found"),
        );
    };
    let Some(service) = entry.service.clone() else {
        return audited(
            record.outcome("rejected", Some("injection_disabled")),
            code(StatusCode::NOT_FOUND, "injection_disabled"),
        );
    };
    let base = match server.read_body(request).await.map(|body| {
        serde_json::from_slice::<RestoreRequest>(&body)
            .ok()
            .filter(|r| r.base_revision.len() <= MAX_REVISION_BYTES)
    }) {
        Ok(Some(request)) => request.base_revision,
        Ok(None) => {
            return audited(
                record.outcome("rejected", Some("invalid_request")),
                code(StatusCode::BAD_REQUEST, "invalid_request"),
            );
        }
        Err(response) => {
            let status = response.status().as_u16().to_string();
            return audited(record.outcome("rejected", Some(&status)), response);
        }
    };
    let record = record.base_revision(&base);
    let step = run_restore(&server, &entry, principal, service, id.clone(), base.clone(), &record);
    let step = match step.await {
        Ok(step) => step,
        Err(response) => {
            // A room-transaction timeout can leave admission uncertain; re-read the room.
            return audited(record.outcome("failed", Some("deadline_exceeded")), response);
        }
    };
    match step {
        Step::Denied => audited(
            record.outcome("denied", Some("permission_denied")),
            failure(&Error::Permission),
        ),
        Step::NotFound => audited(
            record.outcome("not_found", Some("not_found")),
            code(StatusCode::NOT_FOUND, "not_found"),
        ),
        Step::Stale(current) => audited(
            record.result_revision(&current).outcome("stale", Some("stale_revision")),
            reply(
                StatusCode::CONFLICT,
                &json!({"kind":"error","code":"stale_revision","revision":current}),
            ),
        ),
        Step::Unchanged(revision) => audited(
            record.result_revision(&revision).outcome("unchanged", None),
            reply(StatusCode::OK, &json!({"kind":"unchanged","revision":revision})),
        ),
        Step::Failed(error) => {
            let code = error_code(&error);
            audited(record.outcome("failed", Some(&code)), failure(&error))
        }
        Step::Restored(receipt, revision) => {
            entry.host.notify();
            // The restore is already durable and its `started` record exists. A failed terminal
            // record does not turn a durable edit into an error; the room revision is the truth.
            let _ = server
                .inner
                .audit
                .append(&record.clone().result_revision(&revision).outcome("restored", None));
            reply(
                StatusCode::OK,
                &json!({"kind":"restored","room":name,"version":id,
                    "author":server.inner.config.service_principal,
                    "fromRevision":base,"revision":revision,"receipt":receipt}),
            )
        }
    }
}
async fn run_restore(
    server: &DocumentServer,
    entry: &Entry,
    principal: String,
    service: std::sync::Arc<std::sync::Mutex<injection::ServiceWriter>>,
    id: String,
    base: String,
    record: &Record,
) -> std::result::Result<Step, Response> {
    let started = record.clone().outcome("started", None);
    let audit = server.clone();
    server
        .run(&entry.host, move |room| {
            let started = || audit.inner.audit.append(&started);
            Ok(restore_step(room, &principal, &service, &id, &base, &started)
                .unwrap_or_else(Step::Failed))
        })
        .await
}
