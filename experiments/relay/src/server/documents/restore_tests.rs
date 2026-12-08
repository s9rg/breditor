//! End-to-end restore outcome selection: real HTTP routing, room transactions and audit log, with
//! the transaction failing (as a post-check would) at a chosen stage through `versions::faults`.
use super::{DocumentServer, DocumentServerConfiguration, versions::faults};
use crate::{DocumentVersionAdmission, server::Authentication};
use axum::{ServiceExt, body::Body, extract::Request, response::Response};
use breditor_collab_feasibility::{
    review::ReviewPrincipalId,
    rich_replica::{Command, SharedRichProfile, actions::InsertBlocks},
};
use serde_json::{Value, json};
use std::{convert::Infallible, future::poll_fn};

type TestResult<T = ()> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
const ROOM: &str = "fault-branches";

struct Fixture {
    directory: std::path::PathBuf,
    server: DocumentServer,
    token: String,
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.directory);
    }
}
fn configuration() -> String {
    json!({"format":"breditor/shared-rich-profile","formatVersion":4,
        "schema":{"name":"example/document-api","version":4},"extensions":[]})
    .to_string()
}
fn paragraph(id: &str, text: &str) -> Value {
    json!({"kind":"element","type":"breditor/paragraph","entityId":null,
        "properties":{"breditor/block-id":id},"children":[{"kind":"text","text":text,"formats":[]}]})
}
fn create_body() -> TestResult<Value> {
    let profile = SharedRichProfile::from_configuration_json_v4(&configuration())?;
    let mut heading = paragraph("title", "Draft");
    heading["type"] = json!("breditor/heading");
    heading["properties"]["breditor/level"] = json!(1);
    let root = json!({"kind":"element","type":"breditor/document","entityId":null,
        "properties":{"breditor/document-id":ROOM},
        "children":[heading, paragraph("body", "Hello")]});
    Ok(json!({"room":ROOM,"languageVersion":4,
        "configuration":serde_json::from_str::<Value>(&configuration())?,
        "document":{"format":"breditor/document","formatVersion":2,
            "schema":{"name":"example/document-api","version":4},
            "schemaFingerprint":profile.schema().fingerprint().to_string(),"root":root},
        "serviceAccess":true}))
}
impl Fixture {
    fn new() -> TestResult<Self> {
        let directory = std::env::temp_dir().join(format!(
            "breditor-restore-faults-{}-{}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_nanos()
        ));
        std::fs::create_dir(&directory)?;
        let (token, hash) = Authentication::issue_token()?;
        let accounts = json!({"format":"breditor/relay-auth","formatVersion":1,
            "accounts":[{"principal":"alice","tokenHash":hash}],"origins":["http://127.0.0.1:1"]});
        let config = json!({"format":"breditor/relay-document-api","formatVersion":1,
            "servicePrincipal":"service:documents","creators":["alice"],
            "injection":{"enabled":true,"injectors":["alice"]},"versions":{"restore":true}});
        let server = DocumentServer::open(
            &directory,
            Authentication::from_json(&accounts.to_string())?,
            DocumentServerConfiguration::from_json(&config.to_string())?,
        )?;
        Ok(Self { directory, server, token })
    }
    async fn call(&self, method: &str, path: &str, body: &Value) -> TestResult<(u16, Value)> {
        let request = axum::http::Request::builder()
            .method(method)
            .uri(path)
            .header("authorization", format!("Bearer {}", self.token))
            .header("x-breditor-principal", "alice")
            .body(if body.is_null() { Body::empty() } else { Body::from(body.to_string()) })?;
        let response = route(&mut self.server.router(), request).await;
        let status = response.status().as_u16();
        let bytes = axum::body::to_bytes(response.into_body(), 1 << 20).await?;
        Ok((status, serde_json::from_slice(&bytes).unwrap_or(Value::Null)))
    }
    async fn revision(&self) -> TestResult<Value> {
        Ok(self.call("GET", &format!("/documents/v1/rooms/{ROOM}"), &Value::Null).await?.1
            ["revision"]
            .clone())
    }
    /// One ordinary edit, so the saved version differs from the current content.
    async fn edit(&self, id: &str) -> TestResult {
        let body = json!({"baseRevision":self.revision().await?,
            "commands":serde_json::to_value(vec![Command::InsertBlocks(InsertBlocks {
                parent: None,
                before: None,
                nodes: vec![paragraph(id, "Added")],
            })])?});
        let (status, reply) =
            self.call("POST", &format!("/documents/v1/rooms/{ROOM}/injections"), &body).await?;
        assert_eq!(status, 200, "{reply}");
        Ok(())
    }
    fn outcomes(&self) -> TestResult<Vec<(String, Option<String>)>> {
        let text = std::fs::read(self.directory.join(super::audit::FILE)).unwrap_or_default();
        Ok(super::audit::read(&text)?
            .into_iter()
            .filter(|r| r.event == "version.restore")
            .map(|r| (r.outcome, r.code))
            .collect())
    }
}
async fn route(
    router: &mut impl ServiceExt<Request, Response = Response, Error = Infallible>,
    request: Request,
) -> Response {
    poll_fn(|context| router.poll_ready(context)).await.expect("router ready");
    router.call(request).await.expect("router response")
}
async fn publish_version(server: &DocumentServer) -> TestResult<String> {
    let (writer, frame) = server
        .with_room(ROOM, |room| {
            room.enable_document_versions("alice")?;
            let registration = room.register("alice")?;
            Ok((registration.lease.writer.clone(), room.catchup("alice")?))
        })
        .await?;
    let profile = SharedRichProfile::from_configuration_json_v4(&configuration())?;
    let replica = profile.join_frame(ROOM.into(), writer, &frame)?;
    let packet = replica.capture_document_version_guarded(
        &replica.observe()?,
        "Initial",
        ReviewPrincipalId::try_new("alice")?,
        "1792200000000",
    )?;
    let admission =
        server.with_room(ROOM, move |room| room.publish_document_version("alice", &packet)).await?;
    let DocumentVersionAdmission::Durable(ack) = admission else {
        return Err("version publication pending".into());
    };
    Ok(ack.entry.version.id)
}
fn owned(expected: &[(&str, Option<&str>)]) -> Vec<(String, Option<String>)> {
    expected.iter().map(|(o, c)| ((*o).to_owned(), c.map(str::to_owned))).collect()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn transaction_failures_select_failed_or_uncertain_by_whether_started_was_written()
-> TestResult {
    use faults::Fault;
    let f = Fixture::new()?;
    assert_eq!(f.call("POST", "/documents/v1/rooms", &create_body()?).await?.0, 201);
    let version = publish_version(&f.server).await?;
    let restore = format!("/documents/v1/rooms/{ROOM}/versions/{version}/restore");
    let mut log: Vec<(&str, Option<&str>)> = Vec::new();

    // 0. Restoring the exact current content authors nothing, but still requires the service
    //    principal's current Editor grant (and writes no `started` record either way).
    let unchanged = f.revision().await?;
    let access = format!("/documents/v1/rooms/{ROOM}/service-access");
    assert_eq!(f.call("PUT", &access, &json!({"editor":false})).await?.0, 200);
    let (status, reply) = f.call("POST", &restore, &json!({"baseRevision":unchanged})).await?;
    assert_eq!((status, &reply["code"]), (403, &json!("permission_denied")), "{reply}");
    log.push(("failed", Some("permission_denied")));
    assert_eq!(f.call("PUT", &access, &json!({"editor":true})).await?.0, 200);
    let (status, reply) = f.call("POST", &restore, &json!({"baseRevision":unchanged})).await?;
    assert_eq!((status, &reply["kind"]), (200, &json!("unchanged")), "{reply}");
    log.push(("unchanged", None));
    assert_eq!(f.outcomes()?, owned(&log));
    assert_eq!(f.revision().await?, unchanged);

    f.edit("added-1").await?;

    // 1. The closure fails before anything else: nothing applied, `failed`.
    let current = f.revision().await?;
    faults::arm(ROOM, Fault::Entered);
    let (status, reply) = f.call("POST", &restore, &json!({"baseRevision":current})).await?;
    assert_eq!((status, &reply["code"]), (503, &json!("storage_unavailable")), "{reply}");
    log.push(("failed", Some("storage_unavailable")));
    assert_eq!(f.outcomes()?, owned(&log));
    assert_eq!(f.revision().await?, current);

    // 2. A stale request fails before its terminal record: `failed`, never `uncertain`.
    faults::arm(ROOM, Fault::BeforeTerminal);
    let (status, _) = f.call("POST", &restore, &json!({"baseRevision":"stale"})).await?;
    assert_eq!(status, 503);
    log.push(("failed", Some("storage_unavailable")));
    assert_eq!(f.outcomes()?, owned(&log));

    // 3. A post-check fails after a stale terminal record: that record stands, the response is
    //    an ordinary failure (nothing was applied), and no second record is written.
    faults::arm(ROOM, Fault::AfterTerminal);
    let (status, reply) = f.call("POST", &restore, &json!({"baseRevision":"stale"})).await?;
    assert_eq!((status, &reply["code"]), (503, &json!("storage_unavailable")), "{reply}");
    log.push(("stale", Some("stale_revision")));
    assert_eq!(f.outcomes()?, owned(&log));
    assert_eq!(f.revision().await?, current);

    // 4. After `started` (here: the restore was applied), a failure before the terminal record
    //    is `uncertain`, and the room really did change.
    faults::arm(ROOM, Fault::BeforeTerminal);
    let (status, reply) = f.call("POST", &restore, &json!({"baseRevision":current})).await?;
    assert_eq!((status, &reply["code"]), (503, &json!("outcome_uncertain")), "{reply}");
    log.extend([("started", None), ("uncertain", Some("storage_unavailable"))]);
    assert_eq!(f.outcomes()?, owned(&log));
    assert_ne!(f.revision().await?, current);

    // 5. A post-check failing after a `restored` record: uncertain to the caller, but the
    //    written terminal record stands alone.
    f.edit("added-2").await?;
    let current = f.revision().await?;
    faults::arm(ROOM, Fault::AfterTerminal);
    let (status, reply) = f.call("POST", &restore, &json!({"baseRevision":current})).await?;
    assert_eq!((status, &reply["code"]), (503, &json!("outcome_uncertain")), "{reply}");
    log.extend([("started", None), ("restored", None)]);
    assert_eq!(f.outcomes()?, owned(&log));
    assert_ne!(f.revision().await?, current);
    Ok(())
}
