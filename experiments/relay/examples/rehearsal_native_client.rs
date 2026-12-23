//! Native replicas for the storage restore rehearsal driver
//! (`scripts/storage-restore-rehearsal.mjs`).
//!
//! The driver owns every network call. This process only holds each rehearsal client's native
//! replica between requests, so a client's unsent offline work and its Undo/Redo history survive
//! the relay's backup, loss and restore exactly as they would in a browser tab. It reads one JSON
//! request per standard-input line and answers each with one JSON line on standard output:
//! `{"ok":true,"result":...}` or `{"ok":false,"error":"..."}`. It never touches the filesystem.
use breditor_collab_feasibility::rich_replica::{Command, RichReplica, SharedRichProfile};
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

fn handle(clients: &mut BTreeMap<String, RichReplica>, request: &Value) -> Result<Value, Failure> {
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
        other => Err(format!("unknown op {other}").into()),
    }
}

fn main() -> Result<(), Failure> {
    let mut clients = BTreeMap::new();
    let mut output = std::io::stdout().lock();
    for line in std::io::stdin().lock().lines() {
        let line = line?;
        let reply = if line.len() > MAX_LINE {
            json!({"ok":false,"error":"request line budget"})
        } else {
            match serde_json::from_str::<Value>(&line)
                .map_err(Failure::from)
                .and_then(|request| handle(&mut clients, &request))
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
