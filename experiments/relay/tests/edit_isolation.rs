//! Single-room `serve` edit isolation (`--isolated-edits`): the confined room mirror replays every
//! durable record at load and rehearses WebSocket edits, presence, suggestion packets and review
//! comment frames, and the HTTP version publication and recovered-discussion packets. Answers match
//! the in-process relay, and a mirror that fails to start, crashes or hangs refuses the open or the
//! request without changing the room or its log.
#![cfg(feature = "server")]
mod metrics_exposition;
use breditor_collab_feasibility::{
    review::{
        ReviewAccess, ReviewActorId, ReviewActorPolicy, ReviewOutcome, ReviewPrincipalId,
        actions::{CreateReviewThread, ReviewAction},
    },
    rich_replica::{
        Command, DocumentSuggestionDraft, DocumentSuggestionEdit, DocumentSuggestionScope,
        ReviewAnchorTarget, SharedRichProfile, actions::InsertText, selection::Selection,
    },
};
use breditor_collab_relay::{
    AtomicTransportProfile, Room,
    assets::AssetStore,
    server::{
        Authentication, IsolatedEdits, RelayMetrics, router_with_assets, router_with_isolated_edits,
    },
};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use std::{
    fs,
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
};
use tokio_tungstenite::tungstenite::{Message, client::IntoClientRequest};

type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;
type Socket = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<TcpStream>>;

const ORIGIN: &str = "http://127.0.0.1:4188";
const DEADLINE: Duration = Duration::from_secs(10);

struct Files(PathBuf);
impl Files {
    fn new() -> Result<Self> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_nanos();
        let directory = std::env::temp_dir().join(format!(
            "breditor-edit-isolation-{}-{now}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&directory)?;
        Ok(Self(directory))
    }
    fn log(&self) -> PathBuf {
        self.0.join("room.log")
    }
    fn assets(&self) -> PathBuf {
        self.0.join("room.log.assets")
    }
}
impl Drop for Files {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn relay_executable() -> PathBuf {
    PathBuf::from(env!("CARGO_BIN_EXE_breditor-collab-relay"))
}

/// Everything a client needs, captured before the room is served.
struct Prepared {
    token: String,
    authentication: String,
    writer: String,
    credential: String,
    suggestions: String,
    revisions: String,
    group: String,
    presence: String,
    proposal: String,
    revision: String,
    review_actor: String,
    review_credential: String,
    review_binding: String,
    comment: String,
    thread: Value,
    catalog: String,
    version: String,
}

fn draft(block: &str, text: &str) -> DocumentSuggestionDraft {
    DocumentSuggestionDraft {
        scope: DocumentSuggestionScope::Commands,
        edit: DocumentSuggestionEdit::Commands(vec![Command::InsertText(InsertText {
            block: block.into(),
            offset: 0,
            text: text.into(),
        })]),
    }
}

/// A transport-V2 room with suggestions and revisions enabled and the owner registered, and the
/// owner's first writer group, document presence frame, proposal and proposal revision.
fn prepare(files: &Files) -> Result<Prepared> {
    let configuration = json!({"format":"breditor/shared-rich-profile","formatVersion":3,"schema":{"name":"example/edit-isolation","version":1},"extensions":[]}).to_string();
    let profile = SharedRichProfile::from_standard_configuration_json_v3(&configuration)?;
    let tree: Value = serde_json::from_str(include_str!(
        "../../../crates/breditor-core/tests/fixtures/rich-local-root.json"
    ))?;
    let document = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/edit-isolation","version":1},"schemaFingerprint":profile.schema().fingerprint().to_string(),"root":tree}).to_string();
    let mut room = Room::create_atomic_transport_v2(
        &files.log(),
        &configuration,
        &document,
        "owner",
        AtomicTransportProfile::LayoutV3 { standard_inline_v1: true },
    )?;
    let suggestions = room.enable_document_suggestions("owner")?.binding;
    let revisions = room.enable_document_suggestion_revisions("owner")?.binding;
    let review_binding = room.enable_review("owner")?.binding;
    let catalog = room.enable_document_versions("owner")?.binding;
    let review = room.register_review("owner", ReviewActorId::try_new("owner.comments")?)?;
    let registration = room.register("owner")?;
    let mut replica = profile.join_frame(
        "room".into(),
        registration.lease.writer.clone(),
        &room.catchup("owner")?,
    )?;
    let observed = replica.observe()?;
    let author = ReviewPrincipalId::try_new("owner")?;
    let proposal = replica.capture_document_suggestion_guarded(
        &observed,
        "Proposal",
        author,
        "1792200000000",
        draft("caption", "Suggested "),
    )?;
    let revision = replica.capture_document_suggestion_revision_guarded(
        &observed,
        &proposal,
        "Replacement",
        "1792200000001",
        draft("caption", "Revised "),
    )?;
    let version = replica.capture_document_version_guarded(
        &replica.observe()?,
        "Saved",
        ReviewPrincipalId::try_new("owner")?,
        "1792200000002",
    )?;
    let (comment, thread) = comment(&replica, &review.lease.actor)?;
    replica.apply(vec![Command::InsertText(InsertText {
        block: "p".into(),
        offset: 0,
        text: "Edited ".into(),
    })])?;
    let groups: Value =
        serde_json::from_str(&replica.writer_groups_v2_guarded(&replica.observe()?, "0")?)?;
    let group = groups["groups"][0].as_str().ok_or("group")?.to_owned();
    replica.enable_document_selection_guarded(&replica.observe()?)?;
    replica.select_document_guarded(&replica.observe_document()?)?;
    let presence = replica.document_presence_frame_guarded(&replica.observe_document()?)?;
    let (token, hash) = Authentication::issue_token()?;
    let authentication = json!({
        "format":"breditor/relay-auth","formatVersion":1,"origins":[ORIGIN],
        "accounts":[{"principal":"owner","tokenHash":hash}]
    })
    .to_string();
    Ok(Prepared {
        token,
        authentication,
        writer: registration.lease.writer,
        credential: registration.credential,
        suggestions,
        revisions,
        group,
        presence,
        proposal,
        revision,
        review_actor: review.lease.actor.as_str().into(),
        review_credential: review.credential,
        review_binding,
        comment,
        thread,
        catalog,
        version,
    })
}

/// One comment thread on the image, as a frame from `actor`, and the thread's identity.
fn comment(
    replica: &breditor_collab_feasibility::rich_replica::RichReplica,
    actor: &ReviewActorId,
) -> Result<(String, Value)> {
    let mut review = replica.create_review_session(ReviewActorPolicy {
        actor: actor.clone(),
        principal: ReviewPrincipalId::try_new("owner")?,
        access: ReviewAccess::Moderate,
    })?;
    let observed = review.observe();
    let outcome = replica.dispatch_review_guarded(
        &replica.observe()?,
        &mut review,
        &observed,
        ReviewAction::CreateThread(CreateReviewThread {
            anchor_json: replica.capture_review_anchor_guarded(
                &replica.observe()?,
                &ReviewAnchorTarget::Selection(Selection::Node { block: "image-block".into() }),
            )?,
            body: "Isolated comment".into(),
        }),
    )?;
    assert!(matches!(outcome, ReviewOutcome::Committed(_)));
    let thread = serde_json::to_value(review.view()?.threads)?[0]["id"].clone();
    Ok((review.export_frame(0)?, thread))
}

/// A served router and the way to stop it and release the room.
struct Served {
    address: SocketAddr,
    stop: tokio::sync::oneshot::Sender<()>,
    task: tokio::task::JoinHandle<std::io::Result<()>>,
}
impl Served {
    async fn start(router: axum::Router) -> Result<Self> {
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let address = listener.local_addr()?;
        let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
        let task = tokio::spawn(async move {
            axum::serve(listener, router)
                .with_graceful_shutdown(async {
                    let _ = stopped.await;
                })
                .await
        });
        Ok(Self { address, stop, task })
    }
    async fn finish(self) -> Result {
        let _ = self.stop.send(());
        self.task.await??;
        Ok(())
    }
}

fn plain_router(files: &Files, prepared: &Prepared) -> Result<axum::Router> {
    let (room, _) = Room::open(&files.log())?;
    let assets = AssetStore::open(&files.assets(), room.asset_binding())?;
    Ok(router_with_assets(room, Authentication::from_json(&prepared.authentication)?, assets)?)
}

fn isolated_router(
    files: &Files,
    prepared: &Prepared,
    executable: PathBuf,
    deadline: Duration,
) -> Result<(axum::Router, IsolatedEdits)> {
    let (room, _, edits) = IsolatedEdits::open(&files.log(), executable, deadline)?;
    let assets = AssetStore::open(&files.assets(), room.asset_binding())?;
    let authentication = Authentication::from_json(&prepared.authentication)?;
    let (router, monitor) = router_with_isolated_edits(room, authentication, assets, None, &edits)?;
    assert!(monitor.is_none());
    Ok((router, edits))
}

async fn request(socket: &mut Socket, id: &str, request: Value) -> Result<Value> {
    socket
        .send(Message::Text(
            json!({"format":"breditor/relay","formatVersion":1,"id":id,"request":request})
                .to_string()
                .into(),
        ))
        .await?;
    loop {
        let message = tokio::time::timeout(Duration::from_secs(20), socket.next())
            .await?
            .ok_or("socket closed")??;
        if let Message::Text(text) = message {
            let reply: Value = serde_json::from_str(&text)?;
            if reply["id"] == json!(id) {
                return Ok(reply["result"].clone());
            }
        }
    }
}

/// An authenticated socket that resumed the prepared owner writer.
async fn connect(address: SocketAddr, prepared: &Prepared) -> Result<Socket> {
    let mut upgrade = format!("ws://{address}/ws").into_client_request()?;
    upgrade.headers_mut().insert("origin", ORIGIN.parse()?);
    let (mut socket, _) = tokio_tungstenite::connect_async(upgrade).await?;
    let authenticated = request(
        &mut socket,
        "auth",
        json!({"kind":"authenticate","principal":"owner","token":prepared.token,"capabilities":[
            "writerTransportV2","documentPresenceV1","documentSuggestionsV1",
            "documentSuggestionRevisionsV1","reviewV1"
        ]}),
    )
    .await?;
    assert_eq!(authenticated["kind"], "authenticated", "{authenticated}");
    let resumed = request(
        &mut socket,
        "resume",
        json!({"kind":"resume","writer":prepared.writer,"credential":prepared.credential}),
    )
    .await?;
    assert_eq!(resumed["kind"], "resumed", "{resumed}");
    let resumed = request(
        &mut socket,
        "review-resume",
        json!({"kind":"reviewResume","actor":prepared.review_actor,
            "credential":prepared.review_credential}),
    )
    .await?;
    assert_eq!(resumed["kind"], "reviewResumed", "{resumed}");
    Ok(socket)
}

/// One HTTP/1.1 request as the owner; returns the status and the JSON body (`null` if none).
async fn http(
    address: SocketAddr,
    path: &str,
    headers: &[(&str, &str)],
    body: &str,
    token: &str,
) -> Result<(u16, Value)> {
    let mut stream = TcpStream::connect(address).await?;
    let mut head = format!(
        "POST {path} HTTP/1.1\r\nhost: {address}\r\nconnection: close\r\norigin: {ORIGIN}\r\n\
         x-breditor-principal: owner\r\nauthorization: Bearer {token}\r\n\
         content-length: {}\r\n",
        body.len()
    );
    for (name, value) in headers {
        head.push_str(name);
        head.push_str(": ");
        head.push_str(value);
        head.push_str("\r\n");
    }
    head.push_str("\r\n");
    stream.write_all(head.as_bytes()).await?;
    stream.write_all(body.as_bytes()).await?;
    let mut response = Vec::new();
    tokio::time::timeout(Duration::from_secs(20), stream.read_to_end(&mut response)).await??;
    let response = String::from_utf8(response)?;
    let (head, mut rest) = response.split_once("\r\n\r\n").ok_or("response head")?;
    let status = head.split_whitespace().nth(1).ok_or("status")?.parse()?;
    let mut body = String::new();
    if head.to_ascii_lowercase().contains("transfer-encoding: chunked") {
        loop {
            let (size, tail) = rest.split_once("\r\n").ok_or("chunk size")?;
            let size = usize::from_str_radix(size.trim(), 16)?;
            if size == 0 {
                break;
            }
            body.push_str(tail.get(..size).ok_or("chunk")?);
            rest = tail.get(size + 2..).ok_or("chunk end")?;
        }
    } else {
        body.push_str(rest);
    }
    Ok((status, if body.is_empty() { Value::Null } else { serde_json::from_str(&body)? }))
}

/// Publish one version packet over the single-room HTTP catalog route.
async fn publish_version(
    address: SocketAddr,
    prepared: &Prepared,
    packet: &str,
) -> Result<(u16, Value)> {
    let headers =
        [("x-breditor-catalog", prepared.catalog.as_str()), ("content-type", "application/json")];
    http(address, "/document-versions/v1/publish", &headers, packet, &prepared.token).await
}

/// Publish one recovered-discussion packet for the prepared comment thread.
async fn publish_discussion(
    address: SocketAddr,
    prepared: &Prepared,
    packet: &str,
) -> Result<(u16, Value)> {
    let headers = [
        ("x-breditor-review", prepared.review_binding.as_str()),
        ("x-breditor-archive", ARCHIVE),
        ("content-type", "application/vnd.breditor.recovered-discussion+json"),
    ];
    let path = format!("/recovered-discussions/v1/threads/{}/1", prepared.review_actor);
    http(address, &path, &headers, packet, &prepared.token).await
}

const ARCHIVE: &str = "0000000000000000000000000000000000000000000000000000000000000000";

/// A recovered-discussion packet of the right shape, linked to the prepared comment thread.
fn discussion_packet(prepared: &Prepared) -> String {
    let digest = format!("sha256:{}", "1".repeat(64));
    json!({
        "format":"breditor/recovered-discussion","formatVersion":1,
        "room":{"endpoint":"wss://relay.invalid/ws","room":"room","binding":prepared.review_binding},
        "seed":{"writer":"1","through":"0","prefixDigest":digest},
        "original":{"archiveSha256":ARCHIVE,"birthDigest":digest},
        "link":{"id":prepared.thread,"principal":"owner","digest":digest},
        "thread":{"id":prepared.thread},
        "events":[{}]
    })
    .to_string()
}

/// The answer class of one HTTP reply.
fn http_outcome((status, body): &(u16, Value)) -> Value {
    json!([status, body["admission"]["kind"], body["admission"]["duplicate"], body["code"]])
}

/// The answer class of one reply: its kind, its admission kind and its error code.
fn outcome(reply: &Value) -> Value {
    json!([reply["kind"], reply["admission"]["kind"], reply["code"]])
}

fn proposal_request(prepared: &Prepared, packet: &str) -> Value {
    json!({"kind":"suggestionPublish","binding":prepared.suggestions,"packet":packet})
}

fn revision_request(prepared: &Prepared, previous: &Value, packet: &str) -> Value {
    json!({"kind":"suggestionRevisionPublish","revision":{
        "binding":prepared.revisions,"previousSuggestionId":previous,"revisionPacket":packet
    }})
}

/// Valid and malformed requests of each rehearsed kind; returns each answer's class.
async fn scenario(address: SocketAddr, prepared: &Prepared) -> Result<Vec<Value>> {
    let mut socket = connect(address, prepared).await?;
    let mut outcomes = Vec::new();
    for (id, value) in [
        ("submit", json!({"kind":"submit","group":prepared.group})),
        ("retry", json!({"kind":"submit","group":prepared.group})),
        ("garbage-group", json!({"kind":"submit","group":"not a group"})),
        ("presence", json!({"kind":"documentPresence","sequence":"1","frame":prepared.presence})),
        ("garbage-presence", json!({"kind":"documentPresence","sequence":"2","frame":"{}"})),
        ("garbage-proposal", proposal_request(prepared, "not a packet")),
    ] {
        outcomes.push(outcome(&request(&mut socket, id, value).await?));
    }
    let published =
        request(&mut socket, "proposal", proposal_request(prepared, &prepared.proposal)).await?;
    outcomes.push(outcome(&published));
    let previous = published["admission"]["publication"]["suggestion"]["id"].clone();
    assert!(previous.is_string(), "{published}");
    let duplicate =
        request(&mut socket, "repeat", proposal_request(prepared, &prepared.proposal)).await?;
    outcomes.push(json!([outcome(&duplicate), duplicate["admission"]["duplicate"]]));
    for (id, value) in [
        ("garbage-revision", revision_request(prepared, &previous, "not a revision")),
        ("revision", revision_request(prepared, &previous, &prepared.revision)),
    ] {
        outcomes.push(outcome(&request(&mut socket, id, value).await?));
    }
    for (id, frame) in [
        ("comment", prepared.comment.as_str()),
        ("repeat-comment", prepared.comment.as_str()),
        ("garbage-comment", "not a frame"),
    ] {
        let reply = request(&mut socket, id, json!({"kind":"reviewSubmit","frame":frame})).await?;
        outcomes.push(json!([outcome(&reply), reply["admission"]["duplicate"]]));
    }
    drop(socket);
    for packet in [prepared.version.as_str(), prepared.version.as_str(), "not a packet"] {
        outcomes.push(http_outcome(&publish_version(address, prepared, packet).await?));
    }
    for packet in [discussion_packet(prepared), "not a packet".into()] {
        outcomes.push(http_outcome(&publish_discussion(address, prepared, &packet).await?));
    }
    Ok(outcomes)
}

/// Every `id` string in `value`, in document order.
fn ids(value: &Value, found: &mut Vec<String>) {
    match value {
        Value::Object(fields) => {
            for (key, field) in fields {
                match field {
                    Value::String(id) if key == "id" => found.push(id.clone()),
                    _ => ids(field, found),
                }
            }
        }
        Value::Array(items) => items.iter().for_each(|item| ids(item, found)),
        _ => {}
    }
}

/// The room's accepted document, suggestion and revision identities and log, read through an
/// ordinary open. Lane bindings are random per room and are left out.
fn state(files: &Files) -> Result<(String, Vec<String>, Vec<u8>)> {
    let (room, _) = loop {
        match Room::open(&files.log()) {
            Err(error) if error.to_string().contains("locked") => {
                std::thread::sleep(Duration::from_millis(50));
            }
            opened => break opened?,
        }
    };
    let document = room.document_snapshot("owner")?.document;
    let mut suggestions = Vec::new();
    ids(&serde_json::to_value(room.document_suggestions_page("owner", None)?)?, &mut suggestions);
    ids(
        &serde_json::to_value(room.document_suggestion_revisions_page("owner", None)?)?,
        &mut suggestions,
    );
    drop(room);
    Ok((document, suggestions, fs::read(files.log())?))
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn single_room_isolated_edits_answer_like_the_in_process_relay_and_replay_every_record()
-> Result {
    let plain = Files::new()?;
    let prepared = prepare(&plain)?;
    let served = Served::start(plain_router(&plain, &prepared)?).await?;
    let expected = scenario(served.address, &prepared).await?;
    served.finish().await?;
    assert_eq!(
        expected,
        vec![
            json!(["durable", null, null]),
            json!(["durable", null, null]),
            json!(["error", null, "group_rejected"]),
            json!(["presenceAccepted", null, null]),
            json!(["error", null, "group_rejected"]),
            json!(["error", null, "group_rejected"]),
            json!(["suggestionAdmission", "durable", null]),
            json!([["suggestionAdmission", "durable", null], true]),
            json!(["error", null, "group_rejected"]),
            json!(["suggestionRevisionAdmission", "durable", null]),
            json!([["reviewAdmission", "durable", null], false]),
            json!([["reviewAdmission", "durable", null], true]),
            json!([["error", null, "group_rejected"], null]),
            json!([200, "durable", false, null]),
            json!([200, "durable", true, null]),
            json!([400, null, null, "group_rejected"]),
            json!([400, null, null, "invalid_request"]),
            json!([400, null, null, "invalid_request"]),
        ]
    );
    let (document, suggestions, _) = state(&plain)?;

    let files = Files::new()?;
    // The same room, prepared again: its accounts and writer differ only in their secrets.
    let prepared = prepare(&files)?;
    let (router, edits) = isolated_router(&files, &prepared, relay_executable(), DEADLINE)?;
    // The seed, four activations (suggestions, revisions, review, versions) and the review and
    // document registrations were replayed in the mirror.
    assert_eq!(edits.stats().rehearsed, 7, "{:?}", edits.stats());
    let served = Served::start(router).await?;
    assert_eq!(scenario(served.address, &prepared).await?, expected);
    // Three submissions, two presence frames, three proposals (one malformed, one repeated), both
    // revisions with a stored predecessor, three comment frames (one repeated, one malformed),
    // three version packets (one repeated, one malformed) and two recovered-discussion packets
    // were rehearsed. The mirror stayed in step, its review session included: the replayed
    // replica served every request without a reseed.
    let stats = edits.stats();
    assert_eq!((stats.rehearsed, stats.seeded, stats.timed_out, stats.failed), (7 + 18, 0, 0, 0));
    served.finish().await?;
    drop(edits);
    let (isolated_document, isolated_suggestions, log) = state(&files)?;
    assert_eq!((&isolated_document, &isolated_suggestions), (&document, &suggestions));

    // Restart: every durable record, including the suggestion and revision records, replays in
    // the mirror before the relay replays it, and the mirror ends in step with the room.
    let (router, edits) = loop {
        match isolated_router(&files, &prepared, relay_executable(), DEADLINE) {
            Err(error) if error.to_string().contains("locked") => {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            opened => break opened?,
        }
    };
    let replayed = edits.stats();
    assert!(replayed.rehearsed > 7 + 3, "{replayed:?}");
    assert_eq!((replayed.seeded, replayed.timed_out, replayed.failed), (0, 0, 0));
    let served = Served::start(router).await?;
    let mut socket = connect(served.address, &prepared).await?;
    let reply = request(
        &mut socket,
        "presence",
        json!({"kind":"documentPresence","sequence":"3","frame":prepared.presence}),
    )
    .await?;
    assert_eq!(reply["kind"], "presenceAccepted", "{reply}");
    let stats = edits.stats();
    assert_eq!((stats.rehearsed, stats.seeded), (replayed.rehearsed + 1, 0), "{stats:?}");
    drop(socket);
    served.finish().await?;
    drop(edits);
    assert_eq!(state(&files)?, (document, suggestions, log));
    Ok(())
}

#[cfg(unix)]
fn stub_worker(directory: &Path, name: &str, body: &str) -> Result<PathBuf> {
    use std::{io::Write, os::unix::fs::OpenOptionsExt};
    let path = directory.join(name);
    let mut file = fs::OpenOptions::new().write(true).create_new(true).mode(0o700).open(&path)?;
    file.write_all(format!("#!/bin/sh\n{body}\n").as_bytes())?;
    Ok(path)
}

#[cfg(unix)]
#[test]
fn a_failed_or_hanging_mirror_refuses_the_single_room_open_and_leaves_the_log_untouched() -> Result
{
    let stubs = Files::new()?;
    let files = Files::new()?;
    let prepared = prepare(&files)?;
    let history = fs::read(files.log())?;
    for (name, body, deadline) in [("exit", "exit 70", 5_000), ("hang", "exec /bin/sleep 30", 200)]
    {
        let worker = stub_worker(&stubs.0, name, body)?;
        let started = std::time::Instant::now();
        let refused =
            isolated_router(&files, &prepared, worker, Duration::from_millis(deadline)).err();
        assert!(refused.is_some(), "{name}: the room must not open without a surviving replay");
        assert!(started.elapsed() < Duration::from_secs(5), "{name}: {:?}", started.elapsed());
        assert_eq!(fs::read(files.log())?, history, "{name}");
    }
    // A worker path must be absolute.
    assert!(IsolatedEdits::open(&files.log(), "relay".into(), DEADLINE).is_err());
    assert_eq!(fs::read(files.log())?, history);
    // The same log opens normally without edit isolation.
    Room::open(&files.log())?;
    Ok(())
}

/// One rehearsed request: a WebSocket request, or an HTTP version or recovered-discussion packet.
enum Probe {
    Socket(Value),
    Version(String),
    Discussion(String),
}

impl Probe {
    /// Send the probe and return its answer class.
    async fn send(
        &self,
        socket: &mut Socket,
        address: SocketAddr,
        prepared: &Prepared,
        id: &str,
    ) -> Result<Value> {
        Ok(match self {
            Self::Socket(value) => outcome(&request(socket, id, value.clone()).await?),
            Self::Version(packet) => {
                http_outcome(&publish_version(address, prepared, packet).await?)
            }
            Self::Discussion(packet) => {
                http_outcome(&publish_discussion(address, prepared, packet).await?)
            }
        })
    }
}

/// Signal the live mirror whose wrapper recorded its process ID (the wrapper `exec`s the relay,
/// so the ID is the mirror's own).
#[cfg(unix)]
fn signal_mirror(pids: &Path, signal: &str) -> Result {
    let pid = fs::read_to_string(pids)?.lines().last().ok_or("mirror pid")?.trim().to_owned();
    let status = std::process::Command::new("kill").args([signal, &pid]).status()?;
    assert!(status.success(), "kill {signal} {pid}");
    Ok(())
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_crashed_or_stopped_mirror_refuses_each_rehearsed_request_without_changing_the_room()
-> Result {
    let stubs = Files::new()?;
    let wrapper = stub_worker(
        &stubs.0,
        "mirror",
        &format!("echo $$ >> \"$0.pids\"\nexec '{}' \"$@\"", relay_executable().display()),
    )?;
    let pids = stubs.0.join("mirror.pids");
    let files = Files::new()?;
    let prepared = prepare(&files)?;
    // Long enough for a fresh debug-build worker to start and replay; a stopped one is killed
    // at this deadline.
    let (router, edits) = isolated_router(&files, &prepared, wrapper, Duration::from_secs(4))?;
    let metrics = RelayMetrics::new(0).with_edits(&edits);
    let mirror = |outcome: &str| -> Result<Option<f64>> {
        let scraped = metrics_exposition::parse(&metrics.render())?;
        Ok(scraped.value("breditor_relay_edit_mirror_outcomes_total", &[("outcome", outcome)]))
    };
    assert_eq!((mirror("failed")?, mirror("timed_out")?), (Some(0.0), Some(0.0)));
    let served = Served::start(router).await?;
    let mut socket = connect(served.address, &prepared).await?;
    let published =
        request(&mut socket, "proposal", proposal_request(&prepared, &prepared.proposal)).await?;
    assert_eq!(outcome(&published), json!(["suggestionAdmission", "durable", null]));
    let previous = published["admission"]["publication"]["suggestion"]["id"].clone();
    let requests = [
        Probe::Socket(json!({"kind":"submit","group":prepared.group})),
        Probe::Socket(json!({"kind":"documentPresence","sequence":"1","frame":prepared.presence})),
        Probe::Socket(proposal_request(&prepared, "not a packet")),
        Probe::Socket(revision_request(&prepared, &previous, &prepared.revision)),
        Probe::Socket(json!({"kind":"reviewSubmit","frame":prepared.comment})),
        Probe::Version(prepared.version.clone()),
        Probe::Discussion(discussion_packet(&prepared)),
    ];
    let mut expected = (0, 0);
    for (signal, deadline_bound) in [("-KILL", 2), ("-STOP", 8)] {
        for (index, probe) in requests.iter().enumerate() {
            let before = fs::read(files.log())?;
            let sync = request(&mut socket, "sync", json!({"kind":"sync"})).await?;
            signal_mirror(&pids, signal)?;
            let started = std::time::Instant::now();
            let id = format!("{signal}-{index}");
            let refused = probe.send(&mut socket, served.address, &prepared, &id).await?;
            assert!(
                started.elapsed() < Duration::from_secs(deadline_bound),
                "{signal} {index}: {:?}",
                started.elapsed()
            );
            let expected_refusal = match probe {
                Probe::Socket(_) => json!(["error", null, "invalid_request"]),
                Probe::Version(_) | Probe::Discussion(_) => {
                    json!([400, null, null, "invalid_request"])
                }
            };
            assert_eq!(refused, expected_refusal, "{signal} {index}");
            assert_eq!(fs::read(files.log())?, before, "{signal} {index}");
            assert_eq!(request(&mut socket, "sync", json!({"kind":"sync"})).await?, sync);
            if signal == "-KILL" {
                expected.0 += 1;
            } else {
                expected.1 += 1;
            }
            let stats = edits.stats();
            assert_eq!((stats.failed, stats.timed_out), expected, "{signal} {index}: {stats:?}");
            // The next request starts a fresh mirror from the room's current replica.
            let reply = request(
                &mut socket,
                &format!("{signal}-{index}-presence"),
                json!({"kind":"documentPresence","sequence":"9","frame":prepared.presence}),
            )
            .await?;
            assert_eq!(reply["kind"], "presenceAccepted", "{reply}");
        }
    }
    // Every refused request still has its in-process answer once a mirror survives it.
    let reply = requests[0].send(&mut socket, served.address, &prepared, "submit").await?;
    assert_eq!(reply, json!(["durable", null, null]));
    let reply = requests[3].send(&mut socket, served.address, &prepared, "revision").await?;
    assert_eq!(reply, json!(["suggestionRevisionAdmission", "durable", null]));
    let reply = requests[4].send(&mut socket, served.address, &prepared, "comment").await?;
    assert_eq!(reply, json!(["reviewAdmission", "durable", null]));
    let reply = requests[5].send(&mut socket, served.address, &prepared, "version").await?;
    assert_eq!(reply, json!([200, "durable", false, null]));
    assert!(edits.stats().seeded >= 14, "{:?}", edits.stats());
    // The operator metrics moved with each crash and timeout.
    let stats = edits.stats();
    assert_eq!((mirror("failed")?, mirror("timed_out")?), (Some(7.0), Some(7.0)));
    assert_eq!(mirror("seeded")?, Some(f64::from(u32::try_from(stats.seeded)?)));
    drop(socket);
    served.finish().await?;
    Ok(())
}
