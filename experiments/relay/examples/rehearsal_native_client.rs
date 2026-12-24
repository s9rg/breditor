//! Native replicas for the storage restore rehearsal driver
//! (`scripts/storage-restore-rehearsal.mjs`).
//!
//! The driver owns every network call. This process only holds each rehearsal client's native
//! replica between requests, so a client's unsent offline work and its Undo/Redo history survive
//! the relay's backup, loss and restore exactly as they would in a browser tab. It reads one JSON
//! request per standard-input line and answers each with one JSON line on standard output:
//! `{"ok":true,"result":...}` or `{"ok":false,"error":"..."}`. It never touches the filesystem.
//!
//! Review (comment) sessions ride on a joined replica: `reviewSession` creates one for a registered
//! review actor, `reviewAct` authors a thread, reply or resolution, `reviewFrame` exports the
//! actor's events after an acknowledged counter and `reviewReceive` imports catchup batches under
//! the relay-verified source each batch carries. A thread's `target` is a native
//! `ReviewAnchorTarget` (the whole document when absent), captured with the same guarded API the
//! editor uses. `anchorRead` resolves opaque anchors against a replica's current document and reads
//! each anchor's original quote.
use breditor_collab_feasibility::{
    review::{
        ReviewAccess, ReviewActorId, ReviewActorPolicy, ReviewImportOutcome, ReviewOutcome,
        ReviewPrincipalId, ReviewSession, ReviewThreadId,
        actions::{CreateReviewThread, ReplyToReviewThread, ReviewAction, SetReviewThreadState},
    },
    rich_replica::{Command, ReviewAnchorTarget, RichReplica, SharedRichProfile},
};
use breditor_collab_relay::ReviewSource;
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    io::{BufRead, Write},
};

type Failure = Box<dyn std::error::Error>;

/// Largest accepted request line; a catchup frame of the near-limit journal room fits well within.
const MAX_LINE: usize = 64 * 1024 * 1024;

fn text<'a>(request: &'a Value, key: &str) -> Result<&'a str, Failure> {
    request[key].as_str().ok_or_else(|| format!("missing string field {key}").into())
}

fn profile(request: &Value) -> Result<SharedRichProfile, Failure> {
    Ok(SharedRichProfile::from_configuration_json_v4(&request["configuration"].to_string())?)
}

fn client<'a>(
    clients: &'a mut BTreeMap<String, RichReplica>,
    request: &Value,
) -> Result<&'a mut RichReplica, Failure> {
    let id = text(request, "client")?;
    clients.get_mut(id).ok_or_else(|| format!("unknown client {id}").into())
}

/// The replica's full observable state.
fn state(replica: &RichReplica) -> Result<Value, Failure> {
    Ok(json!({
        "writer": replica.writer(),
        "document": serde_json::from_str::<Value>(replica.document_json())?,
        "causalVersion": replica.causal_version(),
        "undo": replica.undo_count(),
    }))
}

/// The cheap result of a local edit or history step: no document serialization.
fn step(replica: &RichReplica) -> Value {
    json!({"causalVersion": replica.causal_version(), "undo": replica.undo_count()})
}

/// A review session and the replica (by client name) it was created from.
type Reviews = BTreeMap<String, (String, ReviewSession)>;

fn review<'a>(
    clients: &'a BTreeMap<String, RichReplica>,
    reviews: &'a mut Reviews,
    request: &Value,
) -> Result<(&'a RichReplica, &'a mut ReviewSession), Failure> {
    let id = text(request, "session")?;
    let (client, session) =
        reviews.get_mut(id).ok_or_else(|| format!("unknown review session {id}"))?;
    let replica = clients.get(client.as_str()).ok_or_else(|| format!("unknown client {client}"))?;
    Ok((replica, session))
}

/// The thread's target: the whole document when absent, else a native `ReviewAnchorTarget`.
fn anchor_target(value: &Value) -> Result<ReviewAnchorTarget, Failure> {
    if value.is_null() {
        return Ok(ReviewAnchorTarget::Document);
    }
    Ok(serde_json::from_value(value.clone())?)
}

fn handle_review(
    clients: &BTreeMap<String, RichReplica>,
    reviews: &mut Reviews,
    request: &Value,
) -> Result<Value, Failure> {
    match text(request, "op")? {
        "reviewSession" => {
            let id = text(request, "session")?.to_owned();
            let client = text(request, "client")?.to_owned();
            if reviews.contains_key(&id) {
                return Err(format!("review session {id} already exists").into());
            }
            let access = match text(request, "access")? {
                "comment" => ReviewAccess::Comment,
                "moderator" => ReviewAccess::Moderate,
                other => return Err(format!("unknown review access {other}").into()),
            };
            let replica = clients.get(&client).ok_or_else(|| format!("unknown client {client}"))?;
            let session = replica.create_review_session(ReviewActorPolicy {
                actor: ReviewActorId::try_new(text(request, "actor")?)?,
                principal: ReviewPrincipalId::try_new(text(request, "principal")?)?,
                access,
            })?;
            reviews.insert(id, (client, session));
            Ok(Value::Null)
        }
        "reviewAct" => {
            let (replica, session) = review(clients, reviews, request)?;
            let action = &request["action"];
            let thread = || -> Result<ReviewThreadId, Failure> {
                Ok(serde_json::from_value(action["thread"].clone())?)
            };
            let action = match text(action, "kind")? {
                "create" => ReviewAction::CreateThread(CreateReviewThread {
                    anchor_json: replica.capture_review_anchor_guarded(
                        &replica.observe()?,
                        &anchor_target(&action["target"])?,
                    )?,
                    body: text(action, "body")?.to_owned(),
                }),
                "reply" => ReviewAction::Reply(ReplyToReviewThread {
                    thread: thread()?,
                    body: text(action, "body")?.to_owned(),
                }),
                "resolve" | "reopen" => ReviewAction::SetThreadState(SetReviewThreadState {
                    thread: thread()?,
                    resolved: action["kind"] == "resolve",
                }),
                other => return Err(format!("unknown review action {other}").into()),
            };
            let observed = session.observe();
            let ReviewOutcome::Committed(event) =
                replica.dispatch_review_guarded(&replica.observe()?, session, &observed, action)?
            else {
                return Err("review action changed nothing".into());
            };
            Ok(json!({"event": event, "counter": event.counter().to_string()}))
        }
        "reviewFrame" => {
            let (_, session) = review(clients, reviews, request)?;
            let after = text(request, "after")?.parse::<u64>()?;
            Ok(json!(session.export_frame(after)?))
        }
        "reviewReceive" => {
            let (replica, session) = review(clients, reviews, request)?;
            let batches = request["batches"].as_array().ok_or("missing batches")?;
            let mut applied = 0;
            for batch in batches {
                let source: ReviewSource = serde_json::from_value(batch["source"].clone())?;
                let observed = session.observe();
                let outcome = replica.receive_review_guarded(
                    &replica.observe()?,
                    session,
                    &observed,
                    &source.policy(),
                    text(batch, "frame")?,
                )?;
                match outcome {
                    ReviewImportOutcome::Applied => applied += 1,
                    ReviewImportOutcome::Unchanged => {}
                    pending @ ReviewImportOutcome::Pending(_) => {
                        return Err(format!("review batch not applied: {pending:?}").into());
                    }
                }
            }
            Ok(json!({"applied": applied}))
        }
        "reviewView" => {
            let (_, session) = review(clients, reviews, request)?;
            Ok(serde_json::to_value(session.view()?.threads)?)
        }
        other => Err(format!("unknown op {other}").into()),
    }
}

fn handle(
    clients: &mut BTreeMap<String, RichReplica>,
    reviews: &mut Reviews,
    request: &Value,
) -> Result<Value, Failure> {
    match text(request, "op")? {
        "fingerprint" => Ok(json!(profile(request)?.schema().fingerprint().to_string())),
        "join" => {
            let id = text(request, "client")?.to_owned();
            if clients.contains_key(&id) {
                return Err(format!("client {id} already joined").into());
            }
            let replica = profile(request)?.join_frame(
                text(request, "room")?.to_owned(),
                text(request, "writer")?.to_owned(),
                text(request, "frame")?,
            )?;
            let joined = state(&replica)?;
            clients.insert(id, replica);
            Ok(joined)
        }
        "receive" => {
            let replica = client(clients, request)?;
            replica.receive_frame(text(request, "frame")?)?;
            state(replica)
        }
        "apply" => {
            let commands: Vec<Command> = serde_json::from_value(request["commands"].clone())?;
            let replica = client(clients, request)?;
            if !replica.apply(commands)? {
                return Err("commands changed nothing".into());
            }
            Ok(step(replica))
        }
        "undo" | "redo" => {
            let undo = request["op"] == "undo";
            let replica = client(clients, request)?;
            let changed = if undo { replica.undo()? } else { replica.redo()? };
            if !changed {
                return Err("history step changed nothing".into());
            }
            Ok(step(replica))
        }
        "groups" => {
            let replica = client(clients, request)?;
            let observation = replica.observe()?;
            let batch = replica.writer_groups_guarded(&observation, text(request, "after")?)?;
            Ok(serde_json::from_str(&batch)?)
        }
        "state" => state(client(clients, request)?),
        "anchorRead" => {
            let replica = client(clients, request)?;
            let anchors = request["anchors"].as_array().ok_or("missing anchors")?;
            let mut read = Vec::with_capacity(anchors.len());
            for anchor in anchors {
                let anchor = anchor.as_str().ok_or("anchor is not a string")?;
                read.push(json!({
                    "resolution": replica.resolve_review_anchor(anchor)?,
                    "quote": replica.read_review_quote(anchor)?,
                }));
            }
            Ok(Value::Array(read))
        }
        _ => handle_review(clients, reviews, request),
    }
}

fn main() -> Result<(), Failure> {
    let mut clients = BTreeMap::new();
    let mut reviews = Reviews::new();
    let mut output = std::io::stdout().lock();
    for line in std::io::stdin().lock().lines() {
        let line = line?;
        let reply = if line.len() > MAX_LINE {
            json!({"ok":false,"error":"request line budget"})
        } else {
            match serde_json::from_str::<Value>(&line)
                .map_err(Failure::from)
                .and_then(|request| handle(&mut clients, &mut reviews, &request))
            {
                Ok(result) => json!({"ok":true,"result":result}),
                Err(error) => json!({"ok":false,"error":error.to_string()}),
            }
        };
        writeln!(output, "{reply}")?;
        output.flush()?;
    }
    Ok(())
}
