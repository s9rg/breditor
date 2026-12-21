//! Account-authenticated socket lifecycle and native transaction dispatch.
use super::{
    Host, abuse,
    continued_assets::HttpRasterStore,
    identity::AuthenticatedPrincipal,
    publication_connections::{self, Connections, WebSocketDrain},
    wire::{self, Envelope, Request},
};
use crate::{Admission, Error, Lease, Result, ReviewLease, Room};
use axum::extract::ws::{CloseFrame, Message, WebSocket, close_code};
use serde_json::{Value, json};
use std::{future::Future, time::Duration};
mod capabilities;
mod document_observer;
mod review;
mod root_set_manifest;
mod suggestions;

#[derive(Clone, Copy, PartialEq, Eq)]
enum SuggestionMode {
    None,
    Original,
    Revisions,
}
impl SuggestionMode {
    fn from_capabilities(capabilities: &[String]) -> Self {
        if capabilities.iter().any(|c| c == "documentSuggestionRevisionsV1") {
            Self::Revisions
        } else if capabilities.iter().any(|c| c == "documentSuggestionsV1") {
            Self::Original
        } else {
            Self::None
        }
    }
    fn enabled(self) -> bool {
        self != Self::None
    }
    fn revisions(self) -> bool {
        self == Self::Revisions
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum PresenceMode {
    None,
    Original,
    DocumentV1,
}
impl PresenceMode {
    fn from_capabilities(capabilities: &[String]) -> Self {
        if capabilities.iter().any(|c| c == "documentPresenceV1") {
            Self::DocumentV1
        } else if capabilities.iter().any(|c| c == "presence") {
            Self::Original
        } else {
            Self::None
        }
    }
}
#[derive(Clone, Copy, PartialEq, Eq)]
enum ReviewMode {
    None,
    Original,
    Lineage,
    Observers,
}
impl ReviewMode {
    fn from_capabilities(capabilities: &[String]) -> Self {
        let has = |name| capabilities.iter().any(|c| c == name);
        if has("reviewObserverV1") {
            Self::Observers
        } else if has("reviewLineageV1") {
            Self::Lineage
        } else if has("reviewV1") {
            Self::Original
        } else {
            Self::None
        }
    }
    fn enabled(self) -> bool {
        self != Self::None
    }
    fn lineage(self) -> bool {
        matches!(self, Self::Lineage | Self::Observers)
    }
    fn observers(self) -> bool {
        self == Self::Observers
    }
}
#[derive(Clone, Copy, PartialEq, Eq)]
enum ReviewLeaseKind {
    Author,
    Observer,
}

#[derive(Clone)]
#[expect(clippy::struct_excessive_bools, reason = "independently negotiated capabilities")]
struct ConnectionState {
    lease: Option<Lease>,
    observer: bool,
    review_lease: Option<ReviewLease>,
    review_mode: ReviewMode,
    review_lease_kind: ReviewLeaseKind,
    presence: PresenceMode,
    versions: bool,
    suggestions: SuggestionMode,
    root_set_manifest: bool,
    /// Document catchup pushes; off for a socket that negotiated only the root-set manifest
    /// and holds no writer lease.
    catchups: bool,
    asset_publication_v1: bool,
}
impl ConnectionState {
    fn validate(&self, room: &Room, principal: &str) -> Result<()> {
        room.reader(principal)?;
        if let Some(lease) = &self.lease {
            if self.observer {
                room.validate_observer_lease(principal, lease)?;
            } else {
                room.validate_lease(principal, lease)?;
            }
        }
        if let Some(lease) = &self.review_lease {
            if self.review_lease_kind == ReviewLeaseKind::Observer {
                room.validate_review_observer_lease(principal, lease)?;
            } else {
                room.validate_review_lease(principal, lease)?;
            }
        }
        Ok(())
    }
}

struct ConnectedSocket<'a> {
    inner: WebSocket,
    cli_connections: Option<&'a Connections>,
}

const SHUTDOWN_IO_GRACE: Duration = Duration::from_secs(1);

impl ConnectedSocket<'_> {
    fn shutdown_signaled(&self) -> bool {
        self.cli_connections.is_some_and(Connections::is_stopped)
    }

    async fn send(&mut self, message: Message) -> bool {
        send_with_shutdown_grace(self.inner.send(message), self.cli_connections).await
    }
}

async fn send_with_shutdown_grace<E>(
    work: impl Future<Output = std::result::Result<(), E>>,
    cli_connections: Option<&Connections>,
) -> bool {
    let send = tokio::time::timeout(Duration::from_secs(10), work);
    let Some(connections) = cli_connections else {
        return matches!(send.await, Ok(Ok(())));
    };
    tokio::pin!(send);
    // Continue the same write if shutdown wins. Cancelling and sending a replacement
    // could duplicate a frame already buffered by the WebSocket transport.
    let result = tokio::select! {
        result = &mut send => Some(result),
        () = connections.stopped() => tokio::time::timeout(SHUTDOWN_IO_GRACE, send).await.ok(),
    };
    matches!(result, Some(Ok(Ok(()))))
}

async fn send(socket: &mut ConnectedSocket<'_>, id: Option<&str>, value: Value) -> bool {
    let message = Message::Text(wire::reply(id, &value).into());
    // Do not retain the original large snapshot tree across socket backpressure.
    drop(value);
    socket.send(message).await
}
async fn snapshot(host: &Host, principal: &str, state: &ConnectionState) -> Result<Value> {
    let principal = principal.to_owned();
    let state = state.clone();
    host.transaction(move |room| {
        state.validate(room, &principal)?;
        Ok(json!({"kind":"catchup","frame":room.catchup(&principal)?}))
    })
    .await
}
/// [`dispatch`] behind the document server's tenant byte quota: every request that may append
/// to the room log is refused (`quota_exceeded`, `"bytes"`) once the room owner's tenant is at
/// its limit, and the log is re-measured after it ran.
async fn metered(
    host: &Host,
    principal: &str,
    state: &mut ConnectionState,
    request: Request,
) -> Result<Value> {
    // A tenant whose inputs keep crashing or hanging workers gets no mirror time.
    if host.edits.is_some()
        && request.rehearsed()
        && let Some(quota) = &host.quota
        && let Err(refused) = quota.admit_worker(principal)
    {
        return Ok(refused);
    }
    let quota = host.quota.as_ref().filter(|_| request.grows_storage());
    if let Some(quota) = quota
        && let Err(refused) = quota.admit_write()
    {
        return Ok(refused);
    }
    let result = dispatch(host, principal, state, request).await;
    if let Some(quota) = quota {
        quota.log_written();
    }
    result
}
/// Publish one presence frame, with its optional whiteboard sidecar, on the negotiated channel.
async fn presence(
    host: &Host,
    principal: String,
    state: &ConnectionState,
    mode: PresenceMode,
    sequence: String,
    frame: String,
    whiteboard: Option<String>,
) -> Result<Value> {
    if state.presence != mode || state.observer {
        return Err(Error::Contract(if mode == PresenceMode::DocumentV1 {
            "document presence capability required"
        } else {
            "presence capability required"
        }));
    }
    let current = state.lease.clone().ok_or(Error::Lease)?;
    let edits = host.edits.clone();
    let changed = host
        .transaction(move |room| {
            let whiteboard = whiteboard.as_deref();
            let publish = |room: &mut Room| {
                if mode == PresenceMode::DocumentV1 {
                    room.publish_document_presence_with_whiteboard(
                        &principal, &current, &sequence, &frame, whiteboard,
                    )
                } else {
                    room.publish_presence_with_whiteboard(
                        &principal, &current, &sequence, &frame, whiteboard,
                    )
                }
            };
            let Some(edits) = edits else {
                return publish(room);
            };
            // As for `submit`: only a writer with a valid lease spends mirror time.
            room.validate_lease(&principal, &current)?;
            let document = mode == PresenceMode::DocumentV1;
            edits.presence(room, &principal, &frame, whiteboard, document, publish)?
        })
        .await?;
    if changed {
        host.notify_presence();
    }
    Ok(json!({"kind":"presenceAccepted","changed":changed}))
}

async fn dispatch(
    host: &Host,
    principal: &str,
    state: &mut ConnectionState,
    request: Request,
) -> Result<Value> {
    let principal = principal.to_owned();
    match request {
        Request::Authenticate { .. } => Err(Error::Contract("already authenticated")),
        Request::Sync => snapshot(host, &principal, state).await,
        request if suggestions::handles(&request) => {
            suggestions::dispatch(host, &principal, state, request).await
        }
        request if root_set_manifest::handles(&request) => {
            root_set_manifest::dispatch(host, &principal, state, request).await
        }
        request @ (Request::RegisterObserver | Request::ResumeObserver { .. }) => {
            document_observer::dispatch(host, &principal, state, request).await
        }
        request @ (Request::ReviewRegister { .. }
        | Request::ReviewResume { .. }
        | Request::ReviewRegisterObserver { .. }
        | Request::ReviewResumeObserver { .. }
        | Request::ReviewSubmit { .. }
        | Request::ReviewSync { .. }
        | Request::ReviewClock { .. }
        | Request::ReviewCursorProof { .. }
        | Request::ReviewGrant { .. }) => review::dispatch(host, &principal, state, request).await,
        Request::Presence { sequence, frame, whiteboard } => {
            presence(host, principal, state, PresenceMode::Original, sequence, frame, whiteboard)
                .await
        }
        Request::DocumentPresence { sequence, frame, whiteboard } => {
            presence(host, principal, state, PresenceMode::DocumentV1, sequence, frame, whiteboard)
                .await
        }
        Request::Clock { writer } => {
            let state = state.clone();
            host.transaction(move |room| {
                state.validate(room, &principal)?;
                Ok(json!({"kind":"clock","clock":room.writer_clock(&principal, &writer)?}))
            })
            .await
        }
        Request::Grant { principal: target, role } => grant(host, principal, target, role).await,
        Request::Register => {
            let previous = state.lease.clone();
            let r = host
                .transaction(move |room| {
                    let r = room.register(&principal)?;
                    if let Some(old) = previous {
                        room.release(&old);
                    }
                    Ok(r)
                })
                .await?;
            state.lease = Some(r.lease.clone());
            state.observer = false;
            host.notify();
            Ok(json!({"kind":"registered","registration":r}))
        }
        Request::Resume { writer, credential } => {
            let previous = state.lease.clone();
            let next = host
                .transaction(move |room| {
                    let r = room.resume(&principal, &writer, &credential)?;
                    if let Some(old) = previous {
                        room.release(&old);
                    }
                    Ok(r)
                })
                .await?;
            state.lease = Some(next.clone());
            state.observer = false;
            host.notify();
            Ok(json!({"kind":"resumed","lease":next}))
        }
        Request::Submit { group, asset_publication_v1 } => {
            submit(host, principal, state, group, asset_publication_v1).await
        }
        _ => Err(Error::Contract("unsupported request")),
    }
}
enum SubmitRefusal {
    Relay(Error),
    MissingAssets(Value),
}
impl From<Error> for SubmitRefusal {
    fn from(error: Error) -> Self {
        Self::Relay(error)
    }
}

async fn submit(
    host: &Host,
    principal: String,
    state: &ConnectionState,
    group: String,
    asset_publication_v1: bool,
) -> Result<Value> {
    if state.observer {
        return Err(Error::Lease);
    }
    if asset_publication_v1 && !state.asset_publication_v1 {
        return Err(Error::Contract("asset publication was not advertised"));
    }
    let current = state.lease.clone().ok_or(Error::Lease)?;
    let store = HttpRasterStore::of(host);
    let edits = host.edits.clone();
    let (published, response) = host
        .transaction(move |room| {
            let Some(edits) = edits else {
                return admit_submitted(
                    room,
                    &principal,
                    &current,
                    &group,
                    store,
                    asset_publication_v1,
                );
            };
            // Only a writer with a valid lease spends mirror time; the mirror then rehearses the
            // group before the room decodes it.
            room.validate_lease(&principal, &current)?;
            edits.admit(room, &principal, &current.writer, &group, |room| {
                admit_submitted(room, &principal, &current, &group, store, asset_publication_v1)
            })?
        })
        .await?;
    if published {
        host.notify();
    }
    Ok(response)
}

fn admit_submitted(
    room: &mut crate::Room,
    principal: &str,
    current: &crate::Lease,
    group: &str,
    store: Option<HttpRasterStore>,
    asset_publication_v1: bool,
) -> Result<(bool, Value)> {
    let outcome = room.admit_checked(principal, current, group, |prepared| {
        let Some(store) = store else {
            return Ok(());
        };
        let assets = store.missing_publication_assets(prepared)?;
        if assets.is_empty() {
            return Ok(());
        }
        if !asset_publication_v1 {
            return Err(Error::Contract("publication requires raster bytes").into());
        }
        let receipt = prepared.receipt();
        Err(SubmitRefusal::MissingAssets(json!({
            "kind":"assetsRequired","assets":assets,"writer":receipt.writer,
            "from":receipt.from,"through":receipt.through,"groupDigest":receipt.group_digest
        })))
    });
    match outcome {
        Ok(admission) => Ok((
            matches!(&admission, Admission::Durable(ack) if !ack.duplicate),
            serde_json::to_value(admission)?,
        )),
        Err(SubmitRefusal::MissingAssets(response)) => Ok((false, response)),
        Err(SubmitRefusal::Relay(error)) => Err(error),
    }
}

async fn grant(
    host: &Host,
    principal: String,
    target: String,
    role: Option<crate::Role>,
) -> Result<Value> {
    host.transaction(move |room| room.grant(&principal, &target, role)).await?;
    host.notify();
    host.notify_document_suggestions();
    host.notify_root_set_manifest();
    Ok(json!({"kind":"granted"}))
}

async fn read_authentication_envelope(
    host: &Host,
    socket: &mut ConnectedSocket<'_>,
    connections: Option<&Connections>,
) -> Option<Envelope> {
    let incoming = tokio::select! {
        () = publication_connections::stopped(connections) => return None,
        incoming = tokio::time::timeout(Duration::from_secs(5), socket.inner.recv()) => incoming,
    };
    if socket.shutdown_signaled() {
        return None;
    }
    let Ok(Some(Ok(Message::Text(input)))) = incoming else {
        return None;
    };
    // An identity adapter's bearer token (up to MAX_CREDENTIAL_BYTES) needs more room than the
    // original 64-hex-digit account token.
    let limit = if host.identity.is_some() { 16 * 1024 } else { 2048 };
    if input.len() > limit {
        return None;
    }
    Envelope::decode(&input).ok()
}

/// Charge refused credentials (not an unavailable identity provider) to the document server's
/// per-address failed-authentication budget.
fn refused_credentials(host: &Host, unavailable: bool) {
    if !unavailable && let Some(quota) = &host.quota {
        quota.authentication_failed();
    }
}

/// An adapter session (if any) and the tenant connection slot it holds until the socket ends.
/// `run` shadows its binding with `principal.as_ref()`, which keeps the slot alive until `run`
/// returns.
struct Session {
    principal: Option<AuthenticatedPrincipal>,
    _tenant_slot: Option<Box<dyn Send + Sync>>,
}
type Handshake = (String, bool, ConnectionState, Session);
async fn handshake(
    host: &Host,
    socket: &mut ConnectedSocket<'_>,
    connections: Option<&Connections>,
) -> Option<Handshake> {
    let envelope = read_authentication_envelope(host, socket, connections).await?;
    let Request::Authenticate { mut principal, token, capabilities } = envelope.request else {
        return None;
    };
    if !capabilities::valid(&capabilities) {
        return None;
    }
    let assets_enabled = host.serves_assets() && capabilities.iter().any(|c| c == "assets");
    let review_mode = ReviewMode::from_capabilities(&capabilities);
    let review_enabled = review_mode.enabled();
    let versions = capabilities.iter().any(|c| c == "documentVersionsV1");
    let suggestions = SuggestionMode::from_capabilities(&capabilities);
    let root_set_manifest = capabilities.iter().any(|c| c == "rootSetManifestV1");
    let catchups = !root_set_manifest
        || capabilities.iter().any(|c| c != "rootSetManifestV1" && c != "writerTransportV2");
    let review_lineage = review_mode.lineage();
    let presence = PresenceMode::from_capabilities(&capabilities);
    let supported =
        capabilities.into_iter().filter(|c| c != "assets" || assets_enabled).collect::<Vec<_>>();
    let store = assets_enabled.then(|| HttpRasterStore::of(host)).flatten();
    let mut session = None;
    let authentication = match &host.identity {
        Some(gate) => {
            let claimed = (!principal.is_empty()).then(|| principal.clone());
            match gate.admit(Some(token), claimed).await {
                Ok(admitted) => {
                    admitted.subject().clone_into(&mut principal);
                    session = Some(admitted);
                    Ok(())
                }
                Err(refusal) => {
                    refused_credentials(host, refusal.error.is_unavailable());
                    let refused = json!({"kind":"error","code":refusal.error.code()});
                    send(socket, Some(&envelope.id), refused).await;
                    return None;
                }
            }
        }
        None => host
            .authentication
            .authenticate(&principal, &token)
            .inspect_err(|_| refused_credentials(host, false)),
    };
    let tenant_slot = match &authentication {
        Ok(()) => Some(tenant_slot(host, socket, &envelope.id, &principal).await?),
        Err(_) => None,
    };
    let accepted = match authentication {
        Ok(()) => {
            let p = principal.clone();
            host.transaction(move |room| {
                let frame=room.catchup(&p)?;
                if supported.iter().any(|c|c=="writerTransportV2") != (room.writer_transport_version()==2) {return Err(Error::Contract("explicit writer transport negotiation required"));}
                if presence==PresenceMode::DocumentV1&&room.writer_transport_version()!=2 {return Err(Error::Contract("document presence requires transport V2"));}
                let mut response=json!({"kind":"authenticated","frame":frame,"descriptor":room.descriptor(&p)?,"capabilities":supported});
                let asset_publication_v1 = store.as_ref().map(HttpRasterStore::records_admissions).transpose()?.unwrap_or(false);
                if asset_publication_v1 { response["assetPublicationV1"] = json!(true); }
                if review_enabled { response["reviewDescriptor"]=serde_json::to_value(room.review_descriptor(&p)?)?; }
                if review_lineage {response["reviewRole"]=serde_json::to_value(room.review_permissions(&p)?)?;}
                if versions {response["documentVersionsDescriptor"]=serde_json::to_value(room.document_versions_descriptor(&p)?)?;response["documentVersionsCanPublish"]=serde_json::to_value(room.document_versions_can_publish(&p)?)?;}
                if suggestions.enabled() {response["documentSuggestionsDescriptor"]=serde_json::to_value(room.document_suggestions_descriptor(&p)?)?;response["documentSuggestionsPermissions"]=serde_json::to_value(room.suggestion_permissions(&p)?)?;}
                if suggestions.revisions() {response["documentSuggestionRevisionsDescriptor"]=serde_json::to_value(room.document_suggestion_revisions_descriptor(&p)?)?;}
                if root_set_manifest {response["rootSetManifest"]=root_set_manifest::state(room,&p)?;}
                Ok((response, asset_publication_v1))
            }).await
        }
        Err(e) => Err(e),
    };
    let asset_publication_v1 = match accepted {
        Ok((value, asset_publication_v1)) => {
            if !send(socket, Some(&envelope.id), value).await {
                return None;
            }
            asset_publication_v1
        }
        Err(error) => {
            send(socket, Some(&envelope.id), wire::error(&error)).await;
            return None;
        }
    };
    Some((
        principal,
        assets_enabled,
        ConnectionState {
            lease: None,
            observer: false,
            review_lease: None,
            review_mode,
            review_lease_kind: ReviewLeaseKind::Author,
            presence,
            versions,
            suggestions,
            root_set_manifest,
            catchups,
            asset_publication_v1,
        },
        Session { principal: session, _tenant_slot: tenant_slot.flatten() },
    ))
}
/// Tenant quotas (document server only) once the principal is known: `None` after a refusal was
/// sent; the slot is held for the socket's lifetime.
async fn tenant_slot(
    host: &Host,
    socket: &mut ConnectedSocket<'_>,
    id: &str,
    principal: &str,
) -> Option<Option<Box<dyn Send + Sync>>> {
    let Some(quota) = &host.quota else { return Some(None) };
    match quota.open_socket(principal) {
        Ok(slot) => Some(Some(slot)),
        Err(refused) => {
            send(socket, Some(id), refused).await;
            None
        }
    }
}
/// Identity-adapter sessions only: recheck expiry and revocation. A refused session gets the same
/// non-detailed code as a refused handshake (answering `id` when it was a request) and closes.
async fn still_admitted(
    host: &Host,
    session: Option<&AuthenticatedPrincipal>,
    socket: &mut ConnectedSocket<'_>,
    id: Option<&str>,
) -> bool {
    let (Some(gate), Some(principal)) = (&host.identity, session) else {
        return true;
    };
    match gate.recheck(principal).await {
        Ok(()) => true,
        Err(error) => {
            send(socket, id, json!({"kind":"error","code":error.code()})).await;
            false
        }
    }
}
#[expect(clippy::too_many_lines, reason = "one select over every negotiated change stream")]
pub(super) async fn run(
    host: Host,
    socket: WebSocket,
    _permits: super::TrafficPermits,
    drain: Option<WebSocketDrain>,
) -> Result<()> {
    let cli_connections = drain.as_ref().map(|drain| drain.connections().as_ref());
    let connections = cli_connections.or(host.publication_connections.as_deref());
    let mut socket = ConnectedSocket { inner: socket, cli_connections };
    let mut changed = host.changed.subscribe();
    let mut assets_changed = host.assets_changed.subscribe();
    let mut presence_changed = host.presence_changed.subscribe();
    let mut review_changed = host.review_changed.subscribe();
    let mut versions_changed = host.versions_changed.subscribe();
    let mut suggestions_changed = host.suggestions_changed.subscribe();
    let mut root_set_manifest_changed = host.root_set_manifest_changed.subscribe();
    let mut heartbeat = tokio::time::interval(Duration::from_secs(5));
    heartbeat.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut signals = IdentitySignals::new(&host);
    let Some((principal, assets_enabled, mut state, session)) =
        handshake(&host, &mut socket, connections).await
    else {
        if socket.shutdown_signaled() {
            send_shutdown_close(&mut socket).await;
        }
        return Ok(());
    };
    let session = session.principal.as_ref();
    // Document server and guarded single-room sockets: this socket's inbound byte and ping buckets.
    let mut bytes = host.quota.as_ref().and_then(|quota| quota.byte_meter());
    loop {
        if connections.is_some_and(Connections::is_stopped) {
            break;
        }
        tokio::select! {
            () = publication_connections::stopped(connections) => break,
            message = socket.inner.recv() => {
                match message {
                    Some(Ok(Message::Text(input))) => {
                        let decoded = Envelope::decode(&input);
                        // The socket byte rate (payload plus frame overhead), then the document
                        // server's tenant message and byte rates: every text message, valid or not.
                        if let Some(quota) = &host.quota {
                            let admitted = match bytes.as_mut().map(|meter| meter.check(input.len())) {
                                Some(Err(refused)) => Err(refused),
                                _ => quota.admit_message(&principal, input.len()),
                            };
                            match admitted {
                                Ok(()) => if let Some(meter) = bytes.as_mut() { meter.spend(input.len()); },
                                Err(refused) => {
                                    let close = refused["quota"] == abuse::MESSAGE_BYTES
                                        && bytes.as_mut().is_some_and(abuse::SocketBytes::refused);
                                    let id = decoded.as_ref().ok().map(|e| e.id.as_str());
                                    if !send(&mut socket, id, refused).await || close { break; }
                                    continue;
                                }
                            }
                        }
                        let envelope = match decoded {
                            Ok(e) => e,
                            Err(error) => { if !send(&mut socket, None, wire::error(&error)).await { break; } continue; }
                        };
                        // Every message (and so every write) is refused once the identity is
                        // expired or revoked; the socket then closes.
                        if !still_admitted(&host, session, &mut socket, Some(&envelope.id)).await { break; }
                        // The stop check is the admission point. Once admitted, the native
                        // request runs to completion and may still send its reply.
                        if socket.shutdown_signaled() { break; }
                        let result = metered(&host, &principal, &mut state, envelope.request).await;
                        let failed_storage = matches!(result, Err(Error::NeedsRecovery | Error::Io(_)));
                        let value = result.unwrap_or_else(|e| wire::error(&e));
                        if !send(&mut socket, Some(&envelope.id), value).await || failed_storage { break; }
                    }
                    // Control frames count toward the socket's byte bucket, and pings toward its
                    // ping bucket. A refused one gets no relay pong (tungstenite keeps at most one
                    // automatic pong queued) and counts toward closing the socket.
                    Some(Ok(Message::Ping(payload))) => {
                        match bytes.as_mut().map(|meter| meter.control(true, payload.len())) {
                            Some(abuse::ControlFrame::Close) => break,
                            Some(abuse::ControlFrame::Refused) => {}
                            Some(abuse::ControlFrame::Admitted) | None => {
                                if !socket.send(Message::Pong(payload)).await { break; }
                            }
                        }
                    }
                    Some(Ok(Message::Pong(payload))) => {
                        if bytes.as_mut().map(|meter| meter.control(false, payload.len()))
                            == Some(abuse::ControlFrame::Close) { break; }
                    }
                    // Binary and close frames end the socket; their bytes are still counted.
                    Some(Ok(Message::Binary(payload))) => {
                        if let Some(meter) = bytes.as_mut() { meter.charge(payload.len()); }
                        break;
                    }
                    Some(Ok(Message::Close(frame))) => {
                        let payload = frame.map_or(0, |frame| frame.reason.len() + 2);
                        if let Some(meter) = bytes.as_mut() { meter.charge(payload); }
                        break;
                    }
                    _ => break,
                }
            }
            update = changed.changed() => {
                if update.is_err() { break; }
                changed.borrow_and_update();
                if !state.catchups && state.lease.is_none() { continue; }
                if !still_admitted(&host, session, &mut socket, None).await { break; }
                match snapshot(&host, &principal, &state).await {
                    Ok(value) => if !send(&mut socket, None, value).await { break; },
                    Err(error) => { send(&mut socket, None, wire::error(&error)).await; break; }
                }
            }
            update = assets_changed.changed(), if assets_enabled => {
                if update.is_err() { break; }
                assets_changed.borrow_and_update();
                let p = principal.clone();
                let s = state.clone();
                let permitted = host.transaction(move |room| {
                    s.validate(room,&p)?;
                    Ok(())
                }).await;
                match permitted {
                    Ok(()) => if !send(&mut socket,None,json!({"kind":"assetsChanged"})).await { break; },
                    Err(e) => { send(&mut socket,None,wire::error(&e)).await; break; }
                }
            }
            update=presence_changed.changed(), if state.presence!=PresenceMode::None => {
                if update.is_err() { break; }
                presence_changed.borrow_and_update();
                if !send_presence(&host,&principal,&state,&mut socket).await { break; }
            }
            _=heartbeat.tick(), if state.presence!=PresenceMode::None => {
                if !send_presence(&host,&principal,&state,&mut socket).await { break; }
            }
            update=review_changed.changed(), if state.review_mode.enabled() => {
                if update.is_err() { break; }
                review_changed.borrow_and_update();
                let p=principal.clone();
                let s=state.clone();
                let permitted=host.transaction(move |room| s.validate(room,&p)).await;
                match permitted {
                    Ok(()) => if !send(&mut socket,None,json!({"kind":"reviewChanged"})).await {break;},
                    Err(e) => {send(&mut socket,None,wire::error(&e)).await;break;}
                }
            }
            update=versions_changed.changed(), if state.versions => {
                if update.is_err(){break;}
                versions_changed.borrow_and_update();
                if !send_versions_changed(&host,&principal,&state,&mut socket).await {break;}
            }
            signal = signals.next(), if session.is_some() => {
                if signal.is_err() || !still_admitted(&host, session, &mut socket, None).await { break; }
            }
            update=suggestions_changed.changed(), if state.suggestions.enabled() => {
                if update.is_err(){break;}
                suggestions_changed.borrow_and_update();
                if !suggestions::send_changed(&host,&principal,&state,&mut socket).await {break;}
            }
            update=root_set_manifest_changed.changed(), if state.root_set_manifest => {
                if update.is_err(){break;}
                root_set_manifest_changed.borrow_and_update();
                if !root_set_manifest::send_changed(&host,&principal,&state,&mut socket).await {break;}
            }
        }
    }
    if socket.shutdown_signaled() {
        send_shutdown_close(&mut socket).await;
    }
    release_connection(&host, state).await
}

async fn send_shutdown_close(socket: &mut ConnectedSocket<'_>) {
    let frame = CloseFrame { code: close_code::AWAY, reason: "server shutting down".into() };
    if !socket.send(Message::Close(Some(frame))).await {
        return;
    }
    // Dropping a TCP socket with unread data can reset the connection and lose the
    // reply and close frames. Drain frames without dispatch until the peer acknowledges.
    let _ = tokio::time::timeout(SHUTDOWN_IO_GRACE, async {
        while let Some(Ok(message)) = socket.inner.recv().await {
            if matches!(message, Message::Close(_)) {
                break;
            }
            // Buffered messages should not starve the close deadline.
            tokio::task::yield_now().await;
        }
    })
    .await;
}
/// What wakes an identity-adapter socket for a recheck: the server's revocation signal or the
/// periodic recheck tick. Created before the handshake, so a revocation signalled while the
/// handshake runs is not missed.
struct IdentitySignals {
    revocations: Option<tokio::sync::watch::Receiver<u64>>,
    recheck: tokio::time::Interval,
}
impl IdentitySignals {
    fn new(host: &Host) -> Self {
        let (revocations, period) = match &host.identity {
            Some(gate) => (Some(gate.subscribe()), gate.recheck_interval()),
            None => (None, Duration::from_secs(3600)),
        };
        let mut recheck = tokio::time::interval_at(tokio::time::Instant::now() + period, period);
        recheck.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        Self { revocations, recheck }
    }
    /// Cancel-safe: both the watch receiver and the interval keep their state across `select!`.
    async fn next(&mut self) -> std::result::Result<(), tokio::sync::watch::error::RecvError> {
        let Self { revocations, recheck } = self;
        let revoked = async {
            match revocations.as_mut() {
                Some(receiver) => {
                    let changed = receiver.changed().await;
                    receiver.borrow_and_update();
                    changed
                }
                None => std::future::pending().await,
            }
        };
        tokio::select! {
            changed = revoked => changed,
            _ = recheck.tick() => Ok(()),
        }
    }
}
async fn release_connection(host: &Host, state: ConnectionState) -> Result<()> {
    if state.lease.is_some() || state.review_lease.is_some() {
        let cleanup = host
            .transaction(move |room| {
                if let Some(lease) = state.lease {
                    room.release(&lease);
                }
                if let Some(lease) = state.review_lease {
                    room.release_review(&lease);
                }
                Ok(())
            })
            .await;
        host.notify_presence();
        cleanup?;
    }
    Ok(())
}
async fn send_versions_changed(
    host: &Host,
    principal: &str,
    state: &ConnectionState,
    socket: &mut ConnectedSocket<'_>,
) -> bool {
    let principal = principal.to_owned();
    let state = state.clone();
    match host.transaction(move |room| state.validate(room, &principal)).await {
        Ok(()) => send(socket, None, json!({"kind":"documentVersionsChanged"})).await,
        Err(error) => {
            send(socket, None, wire::error(&error)).await;
            false
        }
    }
}
async fn send_presence(
    host: &Host,
    principal: &str,
    state: &ConnectionState,
    socket: &mut ConnectedSocket<'_>,
) -> bool {
    let principal = principal.to_owned();
    let state = state.clone();
    let presence = state.presence;
    match host.transaction(move |room| {
        state.validate(room,&principal)?;
        let lease=if state.observer {None}else{state.lease.as_ref()};
        if presence==PresenceMode::DocumentV1 {room.document_presence_snapshot(&principal,lease)}else{room.presence_snapshot(&principal, lease)}
    }).await {
        Ok(peers) => send(socket, None, json!({"kind":if presence==PresenceMode::DocumentV1{"documentPresence"}else{"presence"},"peers":peers})).await,
        Err(e) => {
            send(socket, None, wire::error(&e)).await;
            false
        }
    }
}

#[cfg(test)]
mod shutdown_write_tests {
    use super::{Connections, Duration, send_with_shutdown_grace};
    use std::future;
    use tokio::sync::oneshot;

    #[tokio::test]
    async fn shutdown_bounds_a_write_already_waiting_for_the_peer() -> crate::Result<()> {
        let drain = Connections::new();
        let owner = drain.clone();
        let (started, waiting) = oneshot::channel();
        let send = tokio::spawn(async move {
            send_with_shutdown_grace(
                async {
                    let _ = started.send(());
                    future::pending::<Result<(), ()>>().await
                },
                Some(&owner),
            )
            .await
        });
        waiting.await.expect("socket write was polled before shutdown");
        drain.stop()?;
        assert!(
            !tokio::time::timeout(Duration::from_secs(4), send)
                .await
                .expect("shutdown must shorten the normal write timeout")
                .expect("write task")
        );
        Ok(())
    }

    #[tokio::test]
    async fn shutdown_allows_an_admitted_reply_to_finish_within_the_grace() -> crate::Result<()> {
        let drain = Connections::new();
        drain.stop()?;
        let (reply, delivered) = oneshot::channel();
        let send = send_with_shutdown_grace(delivered, Some(&drain));
        tokio::pin!(send);
        tokio::select! {
            biased;
            result = &mut send => panic!("write ended before completion: {result}"),
            () = future::ready(()) => {},
        }
        reply.send(()).expect("admitted reply was not cancelled");
        assert!(send.await);
        Ok(())
    }
}
