use super::{Authentication, RoomQuota, WebSocketDrain, create_host, routes};
use crate as relay;
use axum::{http::StatusCode, response::Response};
use breditor_collab_feasibility::rich_replica::{Command, actions::InsertText};
use serde_json::{Value, json};
use std::sync::{Arc, Mutex, mpsc};
use tokio::sync::oneshot;
use tokio_tungstenite::tungstenite::Error as SocketError;

#[path = "../../tests/support/websocket_shutdown.rs"]
mod support;
use support::{DEADLINE, Fixture, Socket, TestResult};

struct PausedWrite {
    admitted: Mutex<Option<oneshot::Sender<()>>>,
    release: Mutex<mpsc::Receiver<()>>,
}

impl RoomQuota for PausedWrite {
    fn open_socket(&self, _: &str) -> Result<Box<dyn Send + Sync>, Value> {
        Ok(Box::new(()))
    }

    fn admit_write(&self) -> Result<(), Value> {
        if let Some(admitted) = self.admitted.lock().expect("write gate").take() {
            // Keep the reactor available for the real second upgrade while the first
            // connection is deliberately held in this synchronous quota method.
            tokio::task::block_in_place(|| {
                let _ = admitted.send(());
                self.release
                    .lock()
                    .expect("write release")
                    .recv_timeout(DEADLINE)
                    .map_err(|_| json!({"kind":"test_write_gate_timeout"}))
            })?;
        }
        Ok(())
    }

    fn admit_request(&self, _: &str) -> Result<(), Response> {
        Ok(())
    }

    fn admit_upload(&self) -> Result<(), Response> {
        Ok(())
    }

    fn log_written(&self) {}
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn shutdown_finishes_an_admitted_native_write_and_releases_its_lease() -> TestResult {
    let (fixture, room) = Fixture::new()?;
    let authentication = Authentication::from_json(&fixture.authentication)?;
    let mut host = create_host(room, authentication, None);
    let native_room = host.room.clone();
    let (admitted, at_write) = oneshot::channel();
    let (release, release_receiver) = mpsc::channel();
    let quota =
        Arc::new(PausedWrite { admitted: Mutex::new(None), release: Mutex::new(release_receiver) });
    host.quota = Some(quota.clone());
    let drain = WebSocketDrain::default();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
    let address = listener.local_addr()?;
    let router = drain.attach(routes(host));
    let (stop_http, http_shutdown) = oneshot::channel();
    let server = tokio::spawn(async move {
        axum::serve(listener, router)
            .with_graceful_shutdown(async {
                let _ = http_shutdown.await;
            })
            .await
    });

    let mut socket = tokio::time::timeout(DEADLINE, Socket::connect(address, "/ws")).await??;
    let authentication = socket.authenticate(&fixture.token).await?;
    socket.send("register", json!({"kind":"register"})).await?;
    let registered = socket.reply("register").await?;
    assert_eq!(registered["kind"], "registered");
    let lease = &registered["registration"]["lease"];
    let lease = relay::Lease {
        writer: lease["writer"].as_str().ok_or("writer")?.into(),
        token: lease["token"].as_str().ok_or("lease token")?.into(),
    };
    let frame = authentication["frame"].as_str().ok_or("catchup frame")?;
    let mut writer = fixture.profile.join_frame("room".into(), lease.writer.clone(), frame)?;
    assert!(writer.apply(vec![Command::InsertText(InsertText {
        block: "p".into(),
        offset: 0,
        text: "durable before close".into(),
    })])?);
    assert!(writer.apply(vec![Command::InsertText(InsertText {
        block: "p".into(),
        offset: 0,
        text: "queued after shutdown".into(),
    })])?);
    let groups: Value =
        serde_json::from_str(&writer.writer_groups_guarded(&writer.observe()?, "0")?)?;
    let Some([first, second]) = groups["groups"].as_array().map(Vec::as_slice) else {
        return Err("expected one admitted and one late writer group".into());
    };
    let group = first.as_str().ok_or("writer group")?;
    let late_group = second.as_str().ok_or("late writer group")?;
    *quota.admitted.lock().map_err(|_| "test write gate")? = Some(admitted);
    socket.send("write", json!({"kind":"submit","group":group})).await?;
    tokio::time::timeout(DEADLINE, at_write).await??;

    drain.stop()?;
    let close = drain.close();
    tokio::pin!(close);
    tokio::select! {
        biased;
        result = &mut close => panic!("shutdown finished with a native request pending: {result:?}"),
        () = std::future::ready(()) => {},
    }
    let late = tokio::time::timeout(DEADLINE, Socket::connect(address, "/ws")).await?;
    assert!(
        matches!(late, Err(SocketError::Http(response)) if response.status() == StatusCode::SERVICE_UNAVAILABLE)
    );
    socket.send("late-write", json!({"kind":"submit","group":late_group})).await.map_err(
        |error| format!("queueing the late Submit while the admitted write is held: {error}"),
    )?;
    release.send(())?;

    let accepted = socket.reply("write").await.map_err(|error| {
        format!("waiting for the durable ACK with a late Submit queued: {error}")
    })?;
    assert_eq!(accepted["kind"], "durable");
    assert_eq!(accepted["duplicate"], false);
    socket
        .going_away(true)
        .await
        .map_err(|error| format!("waiting for close code 1001 after the durable ACK: {error}"))?;
    tokio::time::timeout(DEADLINE, close).await??;
    assert!(matches!(
        native_room.lock().map_err(|_| "room lock")?.validate_lease("owner", &lease),
        Err(relay::Error::Lease)
    ));

    stop_http.send(()).map_err(|()| "HTTP listener ended before shutdown")?;
    tokio::time::timeout(DEADLINE, server).await???;
    drop(native_room);
    let (room, _) = relay::Room::open(&fixture.directory.join("room.log"))?;
    let replay =
        fixture.profile.join_frame("room".into(), "999999".into(), &room.catchup("owner")?)?;
    assert!(replay.document_json().contains("durable before close"));
    assert!(!replay.document_json().contains("queued after shutdown"));
    Ok(())
}
