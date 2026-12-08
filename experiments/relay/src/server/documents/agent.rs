//! `POST /documents/v1/rooms/{room}/suggestions/proposals`: an agent files native commands as one
//! reviewable proposal in the room's suggestion lane instead of changing accepted content.
//!
//! Authority is checked twice, independently. The caller must be an allowlisted agent account
//! (`injection.injectors`, the same allowlist as `/injections`) and must itself hold the room's
//! current propose right (a suggestion role, or ownership). Commands are the same allowlisted native
//! commands as injection, decoded with the same bounds. The server captures them at exactly the
//! caller's `baseRevision` from the caller's own Reader view, authored by the caller, and publishes
//! the packet through the ordinary suggestion admission (native source proof, budgets, asset
//! check). Accepted content, history and the Undo stacks of connected clients do not change.
//!
//! Every attempt by an authenticated account on an existing room is audited
//! (`suggestion.propose`): refusals as one terminal record, a publication as `started` (fail closed:
//! nothing is published unless it is durable) then `proposed` or `duplicate` with the proposal id.
use super::{
    DocumentServer, HttpRasterStore, Response, StatusCode, audit::Record, code, commands,
    decode_request, failure, reply,
};
use crate::{
    CommandProposalCapture, DocumentSuggestionAdmission, DurableDocumentSuggestion, Error, Result,
    Room,
};
use axum::{
    extract::{Path, Request, State},
    http::HeaderMap,
    response::IntoResponse as _,
};
use serde::Deserialize;
use serde_json::{Value, json};

/// Base revisions and titles longer than this are not revisions or titles.
const MAX_REVISION_BYTES: usize = 64 * 1024;
const MAX_TITLE_BYTES: usize = 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProposeRequest {
    base_revision: String,
    title: String,
    commands: Vec<Value>,
}

enum Step {
    Denied,
    Disabled,
    Stale(String),
    Rejected(Error),
    Proposed(Box<DurableDocumentSuggestion>, String),
    Failed(Error),
    AuditUnavailable,
}
impl Step {
    fn record(&self, record: Record) -> Record {
        match self {
            Self::Denied => record.without_base().outcome("denied", Some("permission_denied")),
            Self::Disabled => {
                record.without_base().outcome("rejected", Some("suggestions_not_enabled"))
            }
            Self::Stale(current) => {
                record.result_revision(current).outcome("stale", Some("stale_revision"))
            }
            Self::Rejected(error) => record.outcome("rejected", Some(&error_code(error))),
            Self::Proposed(durable, revision) => record
                .result_revision(revision)
                .suggestion(&durable.publication.suggestion.id)
                .outcome(if durable.duplicate { "duplicate" } else { "proposed" }, None),
            Self::Failed(error) => record.outcome("failed", Some(&error_code(error))),
            Self::AuditUnavailable => record.outcome("failed", Some("audit_unavailable")),
        }
    }
}
fn error_code(error: &Error) -> String {
    super::super::wire::error(error)["code"].as_str().unwrap_or("invalid_request").to_owned()
}

/// Append a record on a blocking thread (the `sync_data` never runs on an async worker).
async fn audited(server: &DocumentServer, record: Record, response: Response) -> Response {
    let audit = server.clone();
    match tokio::task::spawn_blocking(move || audit.inner.audit.append(&record)).await {
        Ok(Ok(())) => response,
        _ => code(StatusCode::SERVICE_UNAVAILABLE, "audit_unavailable"),
    }
}

/// Capture, then (after a durable `started` record) publish, inside one room transaction.
fn propose_step(
    room: &mut Room,
    principal: &str,
    request: (&str, &str, &str),
    commands: Vec<breditor_collab_feasibility::rich_replica::Command>,
    assets: Option<&HttpRasterStore>,
    started: &dyn Fn() -> Result<()>,
) -> Step {
    let (base, title, created_at_ms) = request;
    match room.document_suggestions_enabled(principal) {
        Ok(true) => {}
        Ok(false) => return Step::Disabled,
        Err(Error::Permission) => return Step::Denied,
        Err(error) => return Step::Failed(error),
    }
    let packet = match room.capture_document_command_proposal(
        principal,
        base,
        title,
        created_at_ms,
        commands,
    ) {
        Ok(CommandProposalCapture::Captured(packet)) => packet,
        Ok(CommandProposalCapture::Stale(current)) => return Step::Stale(current),
        // A retry of an undecided identical proposal: nothing is appended, so no `started`.
        Ok(CommandProposalCapture::Duplicate(existing)) => {
            return match room.document_revision() {
                Ok(revision) => Step::Proposed(existing, revision),
                Err(error) => Step::Failed(error),
            };
        }
        Err(Error::Permission) => return Step::Denied,
        Err(error @ (Error::NeedsRecovery | Error::Io(_))) => return Step::Failed(error),
        Err(error) => return Step::Rejected(error),
    };
    // Fail closed: nothing is published without a durable `started` record.
    if started().is_err() {
        return Step::AuditUnavailable;
    }
    let admission = HttpRasterStore::with_packet_asset_check(assets, |check| {
        room.publish_document_suggestion_checked(principal, &packet, check)
    });
    match admission {
        Ok(DocumentSuggestionAdmission::Durable(durable)) => match room.document_revision() {
            Ok(revision) => Step::Proposed(Box::new(durable), revision),
            Err(error) => Step::Failed(error),
        },
        // The packet's source is the current document, so nothing can be missing.
        Ok(DocumentSuggestionAdmission::Pending { .. }) => {
            Step::Failed(Error::Contract("proposal source pending"))
        }
        Err(Error::Permission) => Step::Denied,
        Err(error) => Step::Failed(error),
    }
}

pub(super) async fn propose(
    State(server): State<DocumentServer>,
    Path(name): Path<String>,
    headers: HeaderMap,
    request: Request,
) -> Response {
    let (principal, permit) = match server.admit(&headers).await {
        Ok(admitted) => admitted,
        Err(refused) => return refused.response,
    };
    let config = &server.inner.config;
    if !config.injection {
        return code(StatusCode::NOT_FOUND, "injection_disabled");
    }
    // Unknown rooms are not targets: they stay out of the audit log.
    let Some(entry) = server.entry(&name) else {
        return code(StatusCode::NOT_FOUND, "not_found");
    };
    let at = (server.inner.clock)();
    let record = Record::write("suggestion.propose", at, &principal, &name);
    if !config.injectors.contains(&principal) {
        // At most one record per actor per window, so refused accounts cannot grow the log freely.
        if !server.inner.write_denials.admit(&principal, at) {
            return failure(&Error::Permission);
        }
        let record = record.outcome("denied", Some("permission_denied"));
        return audited(&server, record, failure(&Error::Permission)).await;
    }
    if let Err(refusal) = server.inner.quotas.admit_write(&name) {
        let record = record.outcome("rejected", Some("quota_exceeded"));
        return audited(&server, record, refusal.response()).await;
    }
    let body = match server.read_body(request).await {
        Ok(body) => body,
        Err(response) => {
            let status = response.status().as_u16().to_string();
            return audited(&server, record.outcome("rejected", Some(&status)), response).await;
        }
    };
    let request: ProposeRequest = match decode_request(&body) {
        Ok(request) => request,
        Err(response) => {
            let record = record.outcome("rejected", Some("invalid_request"));
            return audited(&server, record, response).await;
        }
    };
    drop(body);
    if request.base_revision.len() > MAX_REVISION_BYTES || request.title.len() > MAX_TITLE_BYTES {
        let record = record.outcome("rejected", Some("invalid_request"));
        return audited(&server, record, code(StatusCode::BAD_REQUEST, "invalid_request")).await;
    }
    let record = record.base_revision(&request.base_revision);
    let commands = match commands(request.commands, config.limits.max_commands) {
        Ok(commands) => commands,
        Err(response) => {
            let record = record.outcome("rejected", Some("invalid_request"));
            return audited(&server, record, response).await;
        }
    };
    let assets = HttpRasterStore::of(&entry.host);
    let (audit, room_name, host) = (server.clone(), name.clone(), entry.host.clone());
    let (base, title, created_at_ms) = (request.base_revision, request.title, at.to_string());
    let outcome = server
        .run(&entry.host, &permit, move |room| {
            let started_record = record.clone().outcome("started", None);
            let started = || audit.inner.audit.append(&started_record);
            let step = propose_step(
                room,
                &principal,
                (&base, &title, &created_at_ms),
                commands,
                assets.as_ref(),
                &started,
            );
            if matches!(&step, Step::Proposed(durable, _) if !durable.duplicate) {
                audit.inner.quotas.refresh_log(&room_name);
                // Inside the transaction: clients learn of it even if the handler timed out.
                host.notify_document_suggestions();
            }
            let recorded = audit.inner.audit.append(&step.record(record)).is_ok();
            Ok((step, recorded))
        })
        .await;
    let (step, recorded) = match outcome {
        Ok(done) => done,
        Err(error) => return error.into_response(),
    };
    let response = match step {
        Step::Proposed(durable, revision) => {
            // Already durable: a failed terminal record does not turn it into an error.
            return reply(
                if durable.duplicate { StatusCode::OK } else { StatusCode::CREATED },
                &json!({"kind":"proposed","room":name,"revision":revision,
                    "suggestion":durable.publication,"duplicate":durable.duplicate}),
            );
        }
        Step::Denied => failure(&Error::Permission),
        Step::Disabled => code(StatusCode::CONFLICT, "suggestions_not_enabled"),
        Step::Stale(current) => reply(
            StatusCode::CONFLICT,
            &json!({"kind":"error","code":"stale_revision","revision":current}),
        ),
        Step::Rejected(error) | Step::Failed(error) => failure(&error),
        Step::AuditUnavailable => code(StatusCode::SERVICE_UNAVAILABLE, "audit_unavailable"),
    };
    if recorded { response } else { code(StatusCode::SERVICE_UNAVAILABLE, "audit_unavailable") }
}
