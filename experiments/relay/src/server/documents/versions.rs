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

/// Read-only restore preview: the native semantic comparison of one version against the current
/// accepted content, and whether restore would author anything, computed at `revision`. Nothing is
/// authored, appended, audited or allocated, so it needs only current Reader access (the same as
/// reading the version and the document). A client restores with `baseRevision` set to the
/// returned `revision`; restore refuses with 409 if the room moved on in between.
pub(super) async fn preview(
    State(server): State<DocumentServer>,
    Path((name, id)): Path<(String, String)>,
    headers: HeaderMap,
) -> Response {
    let (principal, permit) = admitted!(server, headers);
    if id.len() > MAX_VERSION_ID_BYTES {
        return code(StatusCode::BAD_REQUEST, "invalid_request");
    }
    let entry = room!(server, name);
    let edits = entry.host.edits.clone();
    // A tenant whose inputs keep crashing or hanging workers gets no mirror time.
    if edits.is_some()
        && let Err(refusal) = server.inner.quotas.admit_worker(&principal)
    {
        return refusal.response();
    }
    let found = ran!(
        server
            .run(&entry.host, &permit, move |room| {
                if !room.document_versions_enabled(&principal)? {
                    return Ok(None);
                }
                let revision = room.document_revision()?;
                let preview =
                    |room: &mut crate::Room| room.document_version_restore_preview(&principal, &id);
                // The confined mirror compares the stored version first.
                let preview = match (&edits, room.document_version_entry(&principal, &id)?) {
                    (Some(edits), Some((_, packet))) => {
                        edits.compare_version(room, &principal, &packet, preview)?
                    }
                    _ => preview(room),
                };
                Ok(preview?.map(|p| (p, revision)))
            })
            .await
    );
    let Some((preview, revision)) = found else {
        return code(StatusCode::NOT_FOUND, "not_found");
    };
    let comparison = match serde_json::to_value(&preview.comparison) {
        Ok(comparison) => comparison,
        Err(error) => return failure(&error.into()),
    };
    reply(
        StatusCode::OK,
        &json!({"kind":"restorePreview","room":name,"version":comparison["versionId"],
            "revision":revision,
            "outcome":if preview.unchanged { "unchanged" } else { "restore" },
            "restoreEnabled":server.inner.config.version_restore,
            "identical":comparison["identical"],"changes":comparison["changes"],
            "versionAssets":comparison["versionAssets"],"currentAssets":comparison["currentAssets"]}),
    )
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PublishRequest {
    name: String,
    #[serde(default)]
    base_revision: Option<String>,
}
/// `POST /documents/v1/rooms/{room}/versions` (`versions.publish`): capture the exact current
/// accepted content server-side as a named version authored by the caller, through the ordinary
/// publication path (current Editor grant, native source proof, publication asset check, catalog
/// budgets). An optional `baseRevision` refuses with 409 unless it is still current.
pub(super) async fn publish(
    State(server): State<DocumentServer>,
    Path(name): Path<String>,
    headers: HeaderMap,
    request: Request,
) -> Response {
    let (principal, permit) = admitted!(server, headers);
    if !server.inner.config.version_publish {
        return code(StatusCode::NOT_FOUND, "version_publish_disabled");
    }
    let entry = room!(server, name);
    if let Err(refusal) = server.inner.quotas.admit_write(&name) {
        return refusal.response();
    }
    let body = match server.read_body(request).await {
        Ok(body) => body,
        Err(response) => return response,
    };
    let Some(request) = serde_json::from_slice::<PublishRequest>(&body).ok().filter(|r| {
        r.name.len() <= 1024
            && r.base_revision.as_ref().is_none_or(|b| b.len() <= MAX_REVISION_BYTES)
    }) else {
        return code(StatusCode::BAD_REQUEST, "invalid_request");
    };
    let created_at = (server.inner.clock)().to_string();
    let assets = HttpRasterStore::of(&entry.host);
    let (quotas, room_name) = (server.inner.quotas.clone(), name.clone());
    let outcome = ran!(
        server
            .run(&entry.host, &permit, move |room| {
                room.require_editor(&principal)?;
                if !room.document_versions_enabled(&principal)? {
                    return Ok(Published::Disabled);
                }
                let revision = room.document_revision()?;
                if request.base_revision.as_ref().is_some_and(|base| *base != revision) {
                    return Ok(Published::Stale(revision));
                }
                let admission =
                    HttpRasterStore::with_packet_asset_check(assets.as_ref(), |check| {
                        room.publish_current_document_version(
                            &principal,
                            &request.name,
                            &created_at,
                            check,
                        )
                    });
                Ok(match admission {
                    Ok(crate::DocumentVersionAdmission::Durable(ack)) => {
                        if !ack.duplicate {
                            quotas.refresh_log(&room_name);
                        }
                        Published::Durable(ack.entry, ack.duplicate, revision)
                    }
                    Ok(crate::DocumentVersionAdmission::Pending { .. }) => {
                        return Err(Error::NeedsRecovery);
                    }
                    Err(Error::Contract("version catalog budget")) => Published::Full,
                    Err(error) => return Err(error),
                })
            })
            .await
    );
    match outcome {
        Published::Disabled => code(StatusCode::CONFLICT, "versions_not_enabled"),
        Published::Full => code(StatusCode::CONFLICT, "version_catalog_full"),
        Published::Stale(current) => reply(
            StatusCode::CONFLICT,
            &json!({"kind":"error","code":"stale_revision","revision":current}),
        ),
        Published::Durable(version, duplicate, revision) => {
            if !duplicate {
                entry.host.notify_document_versions();
            }
            let mut body = entry_json(&version);
            body["kind"] = json!("published");
            body["room"] = json!(name);
            body["revision"] = json!(revision);
            body["duplicate"] = json!(duplicate);
            reply(if duplicate { StatusCode::OK } else { StatusCode::CREATED }, &body)
        }
    }
}
enum Published {
    Disabled,
    Full,
    Stale(String),
    Durable(DocumentVersionCatalogEntry, bool, String),
}
/// `POST /documents/v1/rooms/{room}/versions/catalog` (`versions.publish`): the room owner enables
/// the room's immutable version catalog once. Idempotent; only the owner may enable it.
pub(super) async fn enable(
    State(server): State<DocumentServer>,
    Path(name): Path<String>,
    headers: HeaderMap,
) -> Response {
    let (principal, permit) = admitted!(server, headers);
    if !server.inner.config.version_publish {
        return code(StatusCode::NOT_FOUND, "version_publish_disabled");
    }
    let entry = room!(server, name);
    let (quotas, room_name) = (server.inner.quotas.clone(), name.clone());
    let created = ran!(
        server
            .run(&entry.host, &permit, move |room| {
                let enabled = room.document_versions_enabled(&principal)?;
                room.enable_document_versions(&principal)?;
                if !enabled {
                    // Enabling appends a durable record: re-measure inside the transaction, so
                    // the figure is current even if the handler deadline drops this response.
                    quotas.refresh_log(&room_name);
                }
                Ok(!enabled)
            })
            .await
    );
    if created {
        entry.host.notify_document_versions();
    }
    reply(
        if created { StatusCode::CREATED } else { StatusCode::OK },
        &json!({"kind":"versionCatalog","room":name,"enabled":true}),
    )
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
    /// The transaction failed after the `started` record was written (a panic, or a custody
    /// check after the closure), so the restore may or may not be durable; read the outcome from
    /// the room.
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
#[allow(clippy::too_many_arguments)]
fn restore_step(
    room: &mut crate::Room,
    assets: Option<&HttpRasterStore>,
    edits: Option<&super::super::edit_isolation::EditIsolation>,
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
        // Nothing is authored, but the answer must not depend on it: the service principal needs
        // its current Editor grant exactly as for a real restore.
        let writer = service.lock().map_err(|_| Error::NeedsRecovery)?;
        return match room.require_editor(writer.principal()) {
            Ok(()) => Ok(Step::Unchanged(current)),
            Err(Error::Permission) => Ok(Step::Failed(Error::Permission)),
            Err(error) => Err(error),
        };
    }
    // Fail closed: no mutation without a durable `started` audit record.
    started()?;
    // A fresh identity namespace, consumed even if this restore fails.
    let prefix = format!("restore-{}", &credentials::issue()?[..32]);
    let mut writer = service.lock().map_err(|_| Error::NeedsRecovery)?;
    let mut restore =
        |room: &mut crate::Room| writer.restore(room, principal, assets, base, &packet, &prefix);
    let restored = match edits {
        // The confined mirror rehearses the same plan and application first.
        Some(edits) => match edits.restore(room, principal, &packet, &prefix, restore) {
            Ok(restored) => restored,
            Err(error) => return Ok(Step::Failed(error)),
        },
        None => restore(room),
    };
    Ok(match restored {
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
        // A verified but revoked identity is a real actor: its attempt is audited as denied, at
        // most once per actor per minute so a revoked holder cannot grow the log without bound.
        // Every other refusal has no verified actor and stays out of the log.
        Err(refused) => {
            // The clock is read only for a revoked actor, never for other refusals.
            let revoked = refused.revoked.filter(|_| addressable);
            return match revoked
                .map(|actor| ((server.inner.clock)(), actor))
                .filter(|(at, actor)| server.inner.revoked_denials.admit(actor, *at))
            {
                Some((at, actor)) => {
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
    if let Err(refusal) = server.inner.quotas.admit_write(&name) {
        let record = record.outcome("rejected", Some("quota_exceeded"));
        return audited(&server, record, refusal.response()).await;
    }
    // With `isolation.edits` the restore needs mirror time; a tenant whose inputs keep crashing
    // or hanging workers gets none.
    if entry.host.edits.is_some()
        && let Err(refusal) = server.inner.quotas.admit_worker(&principal)
    {
        let record = record.outcome("rejected", Some("rate_limited"));
        return audited(&server, record, refusal.response()).await;
    }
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
    // It also holds the operation permit, so a timed-out restore still counts against
    // `concurrentOperations` until its transaction and audit record are done.
    let task = tokio::spawn(run_restore(
        server.clone(),
        entry,
        principal,
        service,
        id.clone(),
        base.clone(),
        record,
        permit,
    ));
    let (step, recorded) =
        match tokio::time::timeout(server.inner.config.limits.deadline, task).await {
            Ok(Ok(done)) => done,
            Ok(Err(_)) => return failure(&Error::NeedsRecovery),
            Err(_) => return code(StatusCode::SERVICE_UNAVAILABLE, "deadline_exceeded"),
        };
    restore_response(&server, &name, &id, &base, step, recorded)
}

fn restore_response(
    server: &DocumentServer,
    name: &str,
    id: &str,
    base: &str,
    step: Step,
    recorded: bool,
) -> Response {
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
/// after a durable restore whether or not the HTTP caller is still waiting. `_permit` (the
/// caller's operation slot) is released only when this task ends.
#[allow(clippy::too_many_arguments)]
async fn run_restore(
    server: DocumentServer,
    entry: Entry,
    principal: String,
    service: std::sync::Arc<std::sync::Mutex<injection::ServiceWriter>>,
    id: String,
    base: String,
    record: Record,
    _permit: std::sync::Arc<tokio::sync::OwnedSemaphorePermit>,
) -> (Step, bool) {
    use std::sync::atomic::Ordering::SeqCst;
    let audit = server.clone();
    let terminal = record.clone();
    let assets = HttpRasterStore::of(&entry.host);
    let edits = entry.host.edits.clone();
    // How far the closure got. Only a transaction error after `started` was durably written can
    // follow a mutation (and so is `uncertain`); one after the terminal record must not append a
    // second.
    let stage = std::sync::Arc::new(std::sync::atomic::AtomicU8::new(0));
    let reached = stage.clone();
    #[cfg(test)]
    let room_name = terminal.room.clone();
    let result = entry
        .host
        .transaction(move |room| {
            reached.fetch_or(ENTERED, SeqCst);
            #[cfg(test)]
            faults::inject(&room_name, faults::Fault::Entered)?;
            let started = record.clone().outcome("started", None);
            let started = || {
                audit.inner.audit.append(&started)?;
                reached.fetch_or(STARTED, SeqCst);
                Ok(())
            };
            let step = restore_step(
                room,
                assets.as_ref(),
                edits.as_deref(),
                &principal,
                &service,
                &id,
                &base,
                &started,
            )
            .unwrap_or_else(Step::Failed);
            if reached.load(SeqCst) & STARTED != 0 {
                audit.inner.quotas.refresh_log(&record.room);
            }
            #[cfg(test)]
            faults::inject(&room_name, faults::Fault::BeforeTerminal)?;
            let recorded = audit.inner.audit.append(&step.record(record)).is_ok();
            // Only a terminal record that was actually written stands in for a fallback one.
            if recorded {
                reached.fetch_or(TERMINAL, SeqCst);
            }
            #[cfg(test)]
            faults::inject(&room_name, faults::Fault::AfterTerminal)?;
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
        Err(error) => {
            let reached = stage.load(SeqCst);
            // `started` was written, then the transaction failed (a panic surfacing as a
            // `JoinError`, or a custody check after the closure): the restore may be durable, so
            // clients resync and the outcome is `uncertain`, never `failed`. Before that (the
            // closure never ran, or failed before `started`, including a post-check failing after
            // a denied/stale/not-found terminal record) nothing was applied: `failed`.
            let step = if reached & STARTED == 0 {
                Step::Failed(error)
            } else {
                entry.host.notify();
                Step::Uncertain(error)
            };
            let recorded =
                reached & TERMINAL != 0 || append(&server, step.record(terminal)).await.is_ok();
            (step, recorded)
        }
    }
}
/// Stage bits of [`run_restore`]'s transaction closure.
const ENTERED: u8 = 1;
const STARTED: u8 = 2;
const TERMINAL: u8 = 4;

/// Test-only fault injection: fail the restore transaction (as a post-check would) at one stage,
/// for one room name, once.
#[cfg(test)]
pub(super) mod faults {
    use crate::{Error, Result};
    use std::sync::Mutex;
    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    pub(in crate::server) enum Fault {
        Entered,
        BeforeTerminal,
        AfterTerminal,
    }
    static ARMED: Mutex<Vec<(String, Fault)>> = Mutex::new(Vec::new());
    pub(in crate::server) fn arm(room: &str, fault: Fault) {
        ARMED.lock().unwrap_or_else(std::sync::PoisonError::into_inner).push((room.into(), fault));
    }
    pub(super) fn inject(room: &str, at: Fault) -> Result<()> {
        let mut armed = ARMED.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        match armed.iter().position(|(name, fault)| name == room && *fault == at) {
            Some(index) => {
                armed.remove(index);
                Err(Error::NeedsRecovery)
            }
            None => Ok(()),
        }
    }
}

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
