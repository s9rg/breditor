//! Exercise graceful WebSocket shutdown through both real CLI entry points.
#![cfg(all(feature = "server", unix))]

use breditor_collab_relay as relay;
use serde_json::{Value, json};
use std::{fs, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    process::Command,
};

#[path = "support/websocket_shutdown.rs"]
mod support;
use support::{DEADLINE, Fixture, Socket, TestResult};

#[tokio::test]
async fn sigint_closes_authenticated_and_waiting_sockets_on_both_cli_routes() -> TestResult {
    verify_socket_shutdown("-INT").await
}

#[tokio::test]
async fn sigterm_closes_authenticated_and_waiting_sockets_on_both_cli_routes() -> TestResult {
    verify_socket_shutdown("-TERM").await
}

async fn verify_socket_shutdown(signal: &str) -> TestResult {
    let (fixture, room) = Fixture::new()?;
    drop(room);
    let log = fixture.directory.join("room.log");
    let auth = fixture.directory.join("auth.json");
    let api = fixture.directory.join("api.json");
    fs::write(&auth, &fixture.authentication)?;
    fs::write(&api, json!({"format":"breditor/relay-document-api","formatVersion":1}).to_string())?;
    let single = [
        "serve",
        log.to_str().ok_or("log path")?,
        auth.to_str().ok_or("auth path")?,
        "127.0.0.1:0",
    ];
    let multiple = [
        "serve-documents",
        fixture.directory.to_str().ok_or("rooms path")?,
        auth.to_str().ok_or("auth path")?,
        api.to_str().ok_or("API path")?,
        "127.0.0.1:0",
    ];
    for (args, route) in [(single.as_slice(), "/ws"), (multiple.as_slice(), "/rooms/room/ws")] {
        let mut relay = Command::new(env!("CARGO_BIN_EXE_breditor-collab-relay"))
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .kill_on_drop(true)
            .spawn()?;
        let mut lines = BufReader::new(relay.stdout.take().ok_or("stdout")?).lines();
        let line =
            tokio::time::timeout(DEADLINE, lines.next_line()).await??.ok_or("listening event")?;
        let listening: Value = serde_json::from_str(&line)?;
        assert_eq!(listening["kind"], "listening");
        let address = listening["address"].as_str().ok_or("listening address")?.parse()?;

        let mut writer = tokio::time::timeout(DEADLINE, Socket::connect(address, route)).await??;
        writer.authenticate(&fixture.token).await?;
        writer.send("register", json!({"kind":"register"})).await?;
        let registered = writer.reply("register").await?;
        assert_eq!(registered["kind"], "registered");
        let mut awaiting_auth =
            tokio::time::timeout(DEADLINE, Socket::connect(address, route)).await??;

        let pid = relay.id().ok_or("relay PID")?;
        assert!(Command::new("kill").args([signal, &pid.to_string()]).status().await?.success());
        tokio::try_join!(writer.going_away(false), awaiting_auth.going_away(false))?;
        // Retain the clients without flushing a close response. They cannot delay process exit.
        assert!(
            tokio::time::timeout(Duration::from_secs(5), relay.wait()).await??.success(),
            "{signal} on {route}"
        );

        let (mut reopened, _) = relay::Room::open(&log)?;
        let registration = &registered["registration"];
        let writer_id = registration["lease"]["writer"].as_str().ok_or("writer identity")?;
        let credential = registration["credential"].as_str().ok_or("resume credential")?;
        assert_eq!(reopened.resume("owner", writer_id, credential)?.writer, writer_id);
    }
    Ok(())
}
