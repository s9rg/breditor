//! Version endpoints over the room's opt-in immutable version catalog: a bounded frozen-interval
//! list, one version's document snapshot, and restore as a NEW forward edit.
//!
//! Reads need current Reader access and restore current Editor access. Both are checked inside the
//! room transaction before the catalog, a version ID or a revision is examined, so a denied caller
//! learns nothing about which versions exist. Only request-syntax checks that read no room state
//! (query bounds, ID length, body shape) run earlier. Restore never rewrites history: the service writer authors one
//! ordinary native group (a guarded restore plan: fresh-identity paste of the version's content plus
//! deletion of the observed current root blocks) and the room checks publication assets through
//! the ordinary browser admission path. Connected clients converge through the ordinary catch-up
//! notification. Every authenticated restore attempt is recorded in the append-only audit log.
use super::{
    DocumentServer, Entry, HttpRasterStore, Response, StatusCode, audit::Record, code, failure,
    injection, query, reply, valid_name,
};
use crate::{DocumentVersionCatalogEntry, DocumentVersionsCursor, Error, Result, credentials};
use axum::{
    extract::{Path, Request, State},
    http::{HeaderMap, Uri},
    response::IntoResponse,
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
    let (principal, permit) = admitted!(server, headers);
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
            .run(&entry.host, &permit, move |room| {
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
    let (principal, permit) = admitted!(server, headers);
    let entry = room!(server, name);
    let found = ran!(
        server
            .run(&entry.host, &permit, move |room| {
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
    AssetsRequired(Vec<String>, String),
    Restored(crate::DurableReceipt, String),
    Unchanged(String),
    Failed(Error),
    /// The transaction failed after the restore closure began (a panic, or a custody check
    /// after it), so the restore may or may not be durable; read the outcome from the room.
    Uncertain(Error),
}
impl Step {
    /// The terminal audit record for this outcome. Denied and not-found records omit the
    /// caller-supplied base revision, so refused callers cannot grow the log with their input.
    fn record(&self, record: Record) -> Record {
        match self {
            Self::Denied => record.without_base().outcome("denied", Some("permission_denied")),
            Self::NotFound => record.without_base().outcome("not_found", Some("not_found")),
            Self::Stale(current) => {
                record.result_revision(current).outcome("stale", Some("stale_revision"))
            }
            Self::AssetsRequired(_, revision) => {
                record.result_revision(revision).outcome("failed", Some("asset_bytes_required"))
            }
            Self::Unchanged(revision) => {
                record.result_revision(revision).outcome("unchanged", None)
            }
            Self::Restored(_, revision) => {
                record.result_revision(revision).outcome("restored", None)
            }
            Self::Failed(error) => record.outcome("failed", Some(&error_code(error))),
            Self::Uncertain(error) => record.outcome("uncertain", Some(&error_code(error))),
        }
    }
}
fn restore_step(
    room: &mut crate::Room,
    assets: Option<&HttpRasterStore>,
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
    // Restoring the exact current content is a no-op: nothing is authored or appended.
    let saved: Value = serde_json::from_str(&packet)?;
    let saved: Value = serde_json::from_str(saved["data"]["documentJson"].as_str().unwrap_or(""))?;
    let now: Value = serde_json::from_str(&room.document_snapshot(principal)?.document)?;
    if saved == now {
        return Ok(Step::Unchanged(current));
    }
    // Fail closed: no mutation without a durable `started` audit record.
    started()?;
    // A fresh identity namespace, consumed even if this restore fails.
    let prefix = format!("restore-{}", &credentials::issue()?[..32]);
    let mut writer = service.lock().map_err(|_| Error::NeedsRecovery)?;
    Ok(match writer.restore(room, assets, base, &packet, &prefix) {
        Ok(injection::Outcome::Durable(receipt)) => {
            Step::Restored(receipt, room.document_revision()?)
        }
        Ok(injection::Outcome::Unchanged) => Step::Unchanged(current),
        Err(injection::Failure::Refused(injection::Refusal::Stale)) => {
            Step::Stale(room.document_revision()?)
        }
        Err(injection::Failure::Refused(injection::Refusal::AssetsRequired(assets))) => {
            Step::AssetsRequired(assets, room.document_revision()?)
        }
        Err(injection::Failure::Relay(error)) => Step::Failed(error),
    })
}
fn error_code(error: &Error) -> String {
    super::super::wire::error(error)["code"].as_str().unwrap_or("invalid_request").to_owned()
}
/// Append one audit record on a blocking thread; the `sync_data` never runs on an async worker.
async fn append(server: &DocumentServer, record: Record) -> Result<()> {
    let server = server.clone();
    tokio::task::spawn_blocking(move || server.inner.audit.append(&record))
        .await
        .map_err(|_| Error::NeedsRecovery)?
}
async fn audited(server: &DocumentServer, record: Record, response: Response) -> Response {
    match append(server, record).await {
        Ok(()) => response,
        Err(_) => code(StatusCode::SERVICE_UNAVAILABLE, "audit_unavailable"),
    }
}

pub(super) async fn restore(
    State(server): State<DocumentServer>,
    Path((name, id)): Path<(String, String)>,
    headers: HeaderMap,
    request: Request,
) -> Response {
    // No room can have an invalid name, and over-long IDs are not catalog IDs: neither reaches a
    // room, so neither is an attempt on a real version and both stay out of the audit log.
    let addressable = server.inner.config.version_restore
        && valid_name(&name)
        && id.len() <= MAX_VERSION_ID_BYTES;
    let (principal, permit) = match server.admit(&headers).await {
        Ok(admitted) => admitted,
        // A verified but revoked identity is a real actor: its attempt is audited as denied.
        // Every other refusal has no verified actor and stays out of the log.
        Err(refused) => {
            return match refused.revoked.filter(|_| addressable) {
                Some(actor) => {
                    let at = (server.inner.clock)();
                    let record = Record::restore(at, &actor, &name, &id);
                    audited(&server, record.outcome("denied", Some("revoked")), refused.response)
                        .await
                }
                None => refused.response,
            };
        }
    };
    if !server.inner.config.version_restore {
        return code(StatusCode::NOT_FOUND, "version_restore_disabled");
    }
    if !valid_name(&name) {
        return code(StatusCode::NOT_FOUND, "not_found");
    }
    if id.len() > MAX_VERSION_ID_BYTES {
        return code(StatusCode::BAD_REQUEST, "invalid_request");
    }
    let record = Record::restore((server.inner.clock)(), &principal, &name, &id);
    let Some(entry) = server.entry(&name) else {
        let record = record.outcome("not_found", Some("not_found"));
        return audited(&server, record, code(StatusCode::NOT_FOUND, "not_found")).await;
    };
    let Some(service) = entry.service.clone() else {
        // Unreachable while configuration requires a service principal for restore.
        let record = record.outcome("rejected", Some("injection_disabled"));
        return audited(&server, record, code(StatusCode::NOT_FOUND, "injection_disabled")).await;
    };
    let base = match server.read_body(request).await.map(|body| {
        serde_json::from_slice::<RestoreRequest>(&body)
            .ok()
            .filter(|r| r.base_revision.len() <= MAX_REVISION_BYTES)
    }) {
        Ok(Some(request)) => request.base_revision,
        Ok(None) => {
            let record = record.outcome("rejected", Some("invalid_request"));
            return audited(&server, record, code(StatusCode::BAD_REQUEST, "invalid_request"))
                .await;
        }
        Err(response) => {
            let status = response.status().as_u16().to_string();
            return audited(&server, record.outcome("rejected", Some(&status)), response).await;
        }
    };
    let record = record.base_revision(&base);
    // The transaction runs in its own task: if the handler's deadline expires first, the restore
    // may still be admitted later. That task (not the handler) writes the terminal audit record
    // and notifies connected clients, so the log and the clients follow what actually happened.
    let work =
        run_restore(server.clone(), entry, principal, service, id.clone(), base.clone(), record);
    let task = tokio::spawn(async move {
        // The request may time out or disconnect before the terminal audit is durable.
        let _permit = permit;
        work.await
    });
    let (step, recorded) =
        match tokio::time::timeout(server.inner.config.limits.deadline, task).await {
            Ok(Ok(done)) => done,
            Ok(Err(_)) => return failure(&Error::NeedsRecovery),
            Err(_) => return code(StatusCode::SERVICE_UNAVAILABLE, "deadline_exceeded"),
        };
    let response = match step {
        Step::Denied => failure(&Error::Permission),
        Step::NotFound => code(StatusCode::NOT_FOUND, "not_found"),
        Step::Stale(current) => reply(
            StatusCode::CONFLICT,
            &json!({"kind":"error","code":"stale_revision","revision":current}),
        ),
        Step::AssetsRequired(assets, revision) => reply(
            StatusCode::CONFLICT,
            &json!({"kind":"error","code":"asset_bytes_required","revision":revision,"assets":assets}),
        ),
        Step::Unchanged(revision) => {
            reply(StatusCode::OK, &json!({"kind":"unchanged","revision":revision}))
        }
        Step::Failed(error) => failure(&error),
        Step::Uncertain(_) => code(StatusCode::SERVICE_UNAVAILABLE, "outcome_uncertain"),
        // Already durable, with its `started` record. A failed terminal record does not turn a
        // durable edit into an error; the room revision is the truth.
        Step::Restored(receipt, revision) => {
            return reply(
                StatusCode::OK,
                &json!({"kind":"restored","room":name,"version":id,
                    "author":server.inner.config.service_principal,
                    "fromRevision":base,"revision":revision,"receipt":receipt}),
            );
        }
    };
    if recorded { response } else { code(StatusCode::SERVICE_UNAVAILABLE, "audit_unavailable") }
}
/// One serialized room transaction: authorize, check the precondition, write `started`, restore,
/// then write the terminal record, all on the blocking transaction thread. Clients are notified
/// after a durable restore whether or not the HTTP caller is still waiting.
async fn run_restore(
    server: DocumentServer,
    entry: Entry,
    principal: String,
    service: std::sync::Arc<std::sync::Mutex<injection::ServiceWriter>>,
    id: String,
    base: String,
    record: Record,
) -> (Step, bool) {
    let audit = server.clone();
    let terminal = record.clone();
    let assets = HttpRasterStore::of(&entry.host);
    // How far the closure got: a transaction error after it began may follow a durable restore,
    // and one after its terminal record must not append a second.
    let stage = std::sync::Arc::new(std::sync::atomic::AtomicU8::new(NOT_ENTERED));
    let reached = stage.clone();
    let result = entry
        .host
        .transaction(move |room| {
            reached.store(ENTERED, std::sync::atomic::Ordering::SeqCst);
            let started = record.clone().outcome("started", None);
            let started = || audit.inner.audit.append(&started);
            let step =
                restore_step(room, assets.as_ref(), &principal, &service, &id, &base, &started)
                    .unwrap_or_else(Step::Failed);
            let recorded = audit.inner.audit.append(&step.record(record)).is_ok();
            // Only a terminal record that was actually written stands in for the `uncertain` one.
            if recorded {
                reached.store(TERMINAL, std::sync::atomic::Ordering::SeqCst);
            }
            Ok((step, recorded))
        })
        .await;
    match result {
        Ok((step, recorded)) => {
            if matches!(step, Step::Restored(..)) {
                entry.host.notify();
            }
            (step, recorded)
        }
        Err(error) => match stage.load(std::sync::atomic::Ordering::SeqCst) {
            // The closure never ran (for example a deployment fence refused the transaction), so
            // nothing was written.
            NOT_ENTERED => {
                let step = Step::Failed(error);
                let recorded = append(&server, step.record(terminal)).await.is_ok();
                (step, recorded)
            }
            // The closure ran, then the transaction failed: a panic surfacing as a `JoinError`, or
            // a custody check after it. The restore may be durable, so clients resync and the log
            // says `uncertain`, never `failed`. A terminal record already written stands.
            reached => {
                entry.host.notify();
                let step = Step::Uncertain(error);
                let recorded =
                    reached == TERMINAL || append(&server, step.record(terminal)).await.is_ok();
                (step, recorded)
            }
        },
    }
}
const NOT_ENTERED: u8 = 0;
const ENTERED: u8 = 1;
const TERMINAL: u8 = 2;

#[cfg(test)]
mod tests {
    use super::{Record, Step};
    use crate::Error;

    #[test]
    fn a_transaction_failure_after_entry_is_audited_as_uncertain_not_failed() {
        let record = Record::restore(1, "alice", "notes", "sha256:v");
        let uncertain = Step::Uncertain(Error::NeedsRecovery).record(record.clone());
        assert_eq!(uncertain.outcome, "uncertain");
        assert_eq!(uncertain.code.as_deref(), Some("storage_unavailable"));
        let failed = Step::Failed(Error::NeedsRecovery).record(record);
        assert_eq!(failed.outcome, "failed");
    }
}
