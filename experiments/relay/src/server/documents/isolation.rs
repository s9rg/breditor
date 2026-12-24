//! Opt-in isolated decode (`isolation.decode`): the document server's untrusted-input native
//! decode and admission paths run first in a supervised one-shot `document-worker-v1` process.
//!
//! * `create`: the worker parses the bounded creation body and runs the selected constructor's
//!   profile compilation, Document V2 decode and seed admission ([`Room::check_creation`]) without
//!   touching storage. Only an admitted request reaches the real in-process creation, which runs
//!   the same deterministic code again on input the worker already admitted under limits.
//! * `inject`: the worker parses the bounded injection body and decodes and checks the command
//!   batch (budget, injectable kinds, native command decode). The parent then applies it.
//! * asset uploads go through the shared `raster-worker-v1` worker.
//!
//! Request protocol (stdin): one header JSON line, `\n`, then the raw HTTP request body.
//! `create` takes `{"owner":PRINCIPAL}`, `inject` takes `{"maxCommands":N}`. Reply (stdout, at most
//! [`MAX_REPLY_BYTES`]): `{"status":"admitted"}` or `{"status":"refused","code":CODE}` with a closed
//! [`Refusal`] code. A refusal renders exactly like the in-process path's error for that input;
//! a timeout, crash, unsuccessful exit or unreadable/oversized reply is
//! `503 {"code":"decode_unavailable"}` and nothing is created or applied.
use super::{CreateRequest, InjectRequest, code, config::INJECTABLE};
use crate::{Error, Result, Room, server::serving_sessions::TaskCompletions};
use axum::{body::Bytes, http::StatusCode, response::Response};
use breditor_collab_feasibility::rich_replica::Command;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    io::{self, Read, Write},
    path::PathBuf,
    sync::{Arc, Mutex, PoisonError},
    time::Duration,
};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

const MAX_REPLY_BYTES: u64 = 256;
const MAX_HEADER_BYTES: usize = 4 * 1024;
/// The largest `limits.maxRequestBytes` plus one header line.
const MAX_INPUT_BYTES: u64 = 4 * 1024 * 1024 + MAX_HEADER_BYTES as u64 + 1;

/// A closed refusal class. Each renders exactly like the in-process response for the same input.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum Refusal {
    PermissionDenied,
    LeaseRejected,
    StorageUnavailable,
    EntropyUnavailable,
    GroupRejected,
    InvalidRequest,
    CommandBudget,
    CommandNotInjectable,
}
impl Refusal {
    pub(super) fn of(error: &Error) -> Self {
        match super::super::wire::error_code(error) {
            "permission_denied" => Self::PermissionDenied,
            "lease_rejected" => Self::LeaseRejected,
            "storage_unavailable" => Self::StorageUnavailable,
            "entropy_unavailable" => Self::EntropyUnavailable,
            "group_rejected" => Self::GroupRejected,
            _ => Self::InvalidRequest,
        }
    }
    fn code(self) -> &'static str {
        match self {
            Self::PermissionDenied => "permission_denied",
            Self::LeaseRejected => "lease_rejected",
            Self::StorageUnavailable => "storage_unavailable",
            Self::EntropyUnavailable => "entropy_unavailable",
            Self::GroupRejected => "group_rejected",
            Self::InvalidRequest => "invalid_request",
            Self::CommandBudget => "command_budget",
            Self::CommandNotInjectable => "command_not_injectable",
        }
    }
    pub(super) fn response(self) -> Response {
        match self {
            Self::CommandBudget | Self::CommandNotInjectable => {
                code(StatusCode::BAD_REQUEST, self.code())
            }
            other => super::super::http::failure_code(other.code()),
        }
    }
}

/// Decode and check an injection batch: budget, injectable kinds, native command decode. Shared
/// by the in-process handler and the worker so both refuse identically.
pub(super) fn decode_commands(
    values: Vec<Value>,
    max: usize,
) -> std::result::Result<Vec<Command>, Refusal> {
    if values.is_empty() || values.len() > max {
        return Err(Refusal::CommandBudget);
    }
    values
        .into_iter()
        .map(|value| {
            if !value["kind"].as_str().is_some_and(|kind| INJECTABLE.contains(&kind)) {
                return Err(Refusal::CommandNotInjectable);
            }
            serde_json::from_value(value).map_err(|error| Refusal::of(&error.into()))
        })
        .collect()
}

/// Creation admission without storage, shared by the worker and its tests.
fn check_create(owner: &str, body: &[u8]) -> std::result::Result<(), Refusal> {
    let request: CreateRequest =
        serde_json::from_slice(body).map_err(|error| Refusal::of(&error.into()))?;
    Room::check_creation(
        request.language_version,
        request.standard,
        &request.configuration.to_string(),
        &request.document.to_string(),
        owner,
    )
    .map_err(|error| Refusal::of(&error))
}

fn check_inject(max_commands: usize, body: &[u8]) -> std::result::Result<(), Refusal> {
    let request: InjectRequest =
        serde_json::from_slice(body).map_err(|error| Refusal::of(&error.into()))?;
    decode_commands(request.commands, max_commands).map(drop)
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CreateHeader {
    owner: String,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct InjectHeader {
    max_commands: usize,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case", deny_unknown_fields)]
enum Reply {
    Admitted,
    Refused { code: Refusal },
}

/// Worker entry point (`document-worker-v1 create|inject`): read one bounded request from stdin
/// and write one closed reply to stdout. No file is opened or written.
/// # Errors
/// An unknown mode, an over-budget or malformed request envelope, or a broken reply channel.
pub fn run_decode_worker(kind: &str) -> Result<()> {
    let mut input = Vec::new();
    io::stdin().lock().take(MAX_INPUT_BYTES + 1).read_to_end(&mut input)?;
    if u64::try_from(input.len()).unwrap_or(u64::MAX) > MAX_INPUT_BYTES {
        return Err(Error::Contract("document worker input budget"));
    }
    let split = input
        .iter()
        .take(MAX_HEADER_BYTES + 1)
        .position(|&b| b == b'\n')
        .ok_or(Error::Contract("document worker header"))?;
    let (header, body) = (&input[..split], &input[split + 1..]);
    let outcome = match kind {
        "create" => {
            let header: CreateHeader = serde_json::from_slice(header)?;
            check_create(&header.owner, body)
        }
        "inject" => {
            let header: InjectHeader = serde_json::from_slice(header)?;
            check_inject(header.max_commands, body)
        }
        _ => return Err(Error::Contract("document worker mode")),
    };
    let reply = match outcome {
        Ok(()) => Reply::Admitted,
        Err(code) => Reply::Refused { code },
    };
    let mut stdout = io::stdout().lock();
    serde_json::to_writer(&mut stdout, &reply)?;
    stdout.flush()?;
    Ok(())
}

/// Aggregate outcomes of one decode kind. No request data is retained.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DecodeWorkerStats {
    /// Inputs the worker admitted (the parent then ran the real operation).
    pub admitted: u64,
    /// Inputs the worker refused with a closed refusal code.
    pub refused: u64,
    /// Workers killed at the decode deadline.
    pub timed_out: u64,
    /// Workers that failed to start, crashed, exited unsuccessfully or replied unreadably.
    pub failed: u64,
}

/// The supervised decode facility of one document server.
pub(super) struct Isolation {
    executable: PathBuf,
    deadline: Duration,
    create: Mutex<DecodeWorkerStats>,
    inject: Mutex<DecodeWorkerStats>,
    raster: Arc<super::super::raster_worker::Worker>,
    /// Server-wide live-child budget (`limits.concurrentOperations`) shared by every decode and
    /// raster worker: a permit is taken before spawning and released only after the reap.
    children: Arc<Semaphore>,
    completions: TaskCompletions,
    /// Serialises the parent's own post-admission decode, so at most one admitted input is
    /// being decoded in-process at a time.
    parent: Arc<Semaphore>,
}

enum Outcome {
    Admitted,
    Refused(Refusal),
    TimedOut,
    Failed,
}

impl Isolation {
    pub(super) fn new(executable: PathBuf, deadline: Duration, children: usize) -> Result<Self> {
        if !executable.is_absolute() {
            return Err(Error::Contract("absolute decode worker executable required"));
        }
        let children = Arc::new(Semaphore::new(children));
        let completions = TaskCompletions::new();
        Ok(Self {
            raster: Arc::new(
                super::super::raster_worker::Worker::new(executable.clone())?.bounded(
                    deadline,
                    children.clone(),
                    completions.clone(),
                ),
            ),
            children,
            completions,
            parent: Arc::new(Semaphore::new(1)),
            executable,
            deadline,
            create: Mutex::default(),
            inject: Mutex::default(),
        })
    }
    /// The raster worker every room of this server shares for asset uploads.
    pub(super) fn raster(&self) -> Arc<super::super::raster_worker::Worker> {
        self.raster.clone()
    }
    /// The single parent-decode slot; hold it across the in-process decode/apply of an admitted
    /// input.
    pub(super) async fn parent_decode(
        &self,
    ) -> std::result::Result<OwnedSemaphorePermit, Response> {
        self.parent.clone().acquire_owned().await.map_err(|_| super::failure(&Error::NeedsRecovery))
    }
    /// Admit a creation body for `owner` in the worker. The operation permit is held until the
    /// worker is reaped, even if the HTTP caller goes away.
    pub(super) async fn create(
        self: &Arc<Self>,
        owner: &str,
        body: Bytes,
        permit: Arc<OwnedSemaphorePermit>,
    ) -> std::result::Result<(), Response> {
        let header = serde_json::to_vec(&CreateHeader { owner: owner.into() })
            .map_err(|error| super::failure(&error.into()))?;
        self.decode("create", header, body, permit).await
    }
    /// Decode and check an injection body in the worker.
    pub(super) async fn inject(
        self: &Arc<Self>,
        max_commands: usize,
        body: Bytes,
        permit: Arc<OwnedSemaphorePermit>,
    ) -> std::result::Result<(), Response> {
        let header = serde_json::to_vec(&InjectHeader { max_commands })
            .map_err(|error| super::failure(&error.into()))?;
        self.decode("inject", header, body, permit).await
    }
    async fn decode(
        self: &Arc<Self>,
        kind: &'static str,
        mut input: Vec<u8>,
        body: Bytes,
        permit: Arc<OwnedSemaphorePermit>,
    ) -> std::result::Result<(), Response> {
        let this = self.clone();
        // Detached: a disconnecting caller never cancels the supervised child before it is
        // reaped and counted.
        let completion = self.completions.enter();
        let task = tokio::spawn(async move {
            let _completion = completion;
            let _operation = permit;
            let Ok(child) = this.children.clone().acquire_owned().await else {
                this.record(kind, &Outcome::Failed);
                return Outcome::Failed;
            };
            // Keep the body-sized framing buffer within the live-child slot.
            input.push(b'\n');
            input.extend_from_slice(&body);
            drop(body);
            let outcome = match super::super::supervised_worker::exchange(
                &this.executable,
                &["document-worker-v1", kind],
                &input,
                this.deadline,
                MAX_REPLY_BYTES,
            )
            .await
            {
                Ok(reply) => match serde_json::from_slice(&reply) {
                    Ok(Reply::Admitted) => Outcome::Admitted,
                    Ok(Reply::Refused { code }) => Outcome::Refused(code),
                    Err(_) => Outcome::Failed,
                },
                Err(super::super::supervised_worker::ExchangeFailure::TimedOut) => {
                    Outcome::TimedOut
                }
                Err(super::super::supervised_worker::ExchangeFailure::Failed(_)) => Outcome::Failed,
            };
            drop(input);
            // The exchange has reaped the child (or it never started): free its slot.
            drop(child);
            this.record(kind, &outcome);
            outcome
        });
        match task.await {
            Ok(Outcome::Admitted) => Ok(()),
            Ok(Outcome::Refused(refusal)) => Err(refusal.response()),
            Ok(Outcome::TimedOut | Outcome::Failed) | Err(_) => {
                Err(code(StatusCode::SERVICE_UNAVAILABLE, "decode_unavailable"))
            }
        }
    }
    fn record(&self, kind: &str, outcome: &Outcome) {
        let stats = if kind == "create" { &self.create } else { &self.inject };
        let mut stats = stats.lock().unwrap_or_else(PoisonError::into_inner);
        let count = match outcome {
            Outcome::Admitted => &mut stats.admitted,
            Outcome::Refused(_) => &mut stats.refused,
            Outcome::TimedOut => &mut stats.timed_out,
            Outcome::Failed => &mut stats.failed,
        };
        *count = count.saturating_add(1);
    }
    fn snapshot(stats: &Mutex<DecodeWorkerStats>) -> DecodeWorkerStats {
        *stats.lock().unwrap_or_else(PoisonError::into_inner)
    }
    /// `(create, inject)` counters for the operator metrics (raster outcomes are read from the
    /// shared raster worker's monitor).
    pub(super) fn counters(&self) -> (DecodeWorkerStats, DecodeWorkerStats) {
        (Self::snapshot(&self.create), Self::snapshot(&self.inject))
    }
    /// Wait for queued and running workers to be reaped and counted after ingress stops.
    pub(super) async fn wait_for_idle(&self) {
        self.completions.wait_for_idle().await;
    }

    /// `GET /documents/v1/workers` body for an isolated server.
    pub(super) fn report(&self) -> Value {
        let raster = self.raster.monitor().snapshot();
        json!({"kind":"workers","isolation":{"decode":true,
            "deadlineMillis":u64::try_from(self.deadline.as_millis()).unwrap_or(u64::MAX)},
            "create":Self::snapshot(&self.create),"inject":Self::snapshot(&self.inject),
            "raster":{"admitted":raster.admitted,"refused":raster.rejected,
                "timedOut":raster.timed_out,"failed":raster.failed}})
    }
}

/// `GET /documents/v1/workers` body when decode isolation is off.
pub(super) fn report_disabled() -> Value {
    json!({"kind":"workers","isolation":{"decode":false}})
}
