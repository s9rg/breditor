//! Version catalog API over real HTTP routing and room transactions: catalog enabling, server-side
//! publication, the read-only restore preview, and `automatic-version-snapshots-on-change@1`.
use super::{DocumentServer, DocumentServerConfiguration, audit};
use crate::server::Authentication;
use axum::{ServiceExt, body::Body, extract::Request, response::Response};
use breditor_collab_feasibility::rich_replica::{
    Command, SharedRichProfile, actions::InsertBlocks,
};
use serde_json::{Value, json};
use std::{convert::Infallible, future::poll_fn, time::Duration};

type TestResult<T = ()> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
const ROOM: &str = "versions-api";

struct Fixture {
    directory: std::path::PathBuf,
    server: DocumentServer,
    token: String,
    hash: [u8; 32],
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.directory);
    }
}
/// A unique temporary directory name: the clock alone can repeat across parallel tests.
fn unique(prefix: &str) -> TestResult<std::path::PathBuf> {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    Ok(std::env::temp_dir().join(format!(
        "{prefix}-{}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_nanos(),
        NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    )))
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
    let root = json!({"kind":"element","type":"breditor/document","entityId":null,
        "properties":{"breditor/document-id":ROOM},"children":[paragraph("body", "Hello")]});
    Ok(json!({"room":ROOM,"languageVersion":4,
        "configuration":serde_json::from_str::<Value>(&configuration())?,
        "document":{"format":"breditor/document","formatVersion":2,
            "schema":{"name":"example/document-api","version":4},
            "schemaFingerprint":profile.schema().fingerprint().to_string(),"root":root},
        "serviceAccess":true}))
}
async fn route(
    router: &mut impl ServiceExt<Request, Response = Response, Error = Infallible>,
    request: Request,
) -> Response {
    poll_fn(|context| router.poll_ready(context)).await.expect("router ready");
    router.call(request).await.expect("router response")
}
impl Fixture {
    async fn new(versions: Value) -> TestResult<Self> {
        let directory = unique("breditor-version-api")?;
        std::fs::create_dir(&directory)?;
        let (token, hash) = Authentication::issue_token()?;
        let accounts = json!({"format":"breditor/relay-auth","formatVersion":1,
            "accounts":[{"principal":"alice","tokenHash":hash}],"origins":["http://127.0.0.1:1"]});
        let config = json!({"format":"breditor/relay-document-api","formatVersion":1,
            "servicePrincipal":"service:documents","creators":["alice"],
            "injection":{"enabled":true,"injectors":["alice"]},"versions":versions});
        let server = DocumentServer::open(
            &directory,
            Authentication::from_json(&accounts.to_string())?,
            DocumentServerConfiguration::from_json(&config.to_string())?,
        )?;
        let fixture = Self { directory, server, token, hash };
        let (status, reply) = fixture.call("POST", "/documents/v1/rooms", &create_body()?).await?;
        assert_eq!(status, 201, "{reply}");
        Ok(fixture)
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
    async fn get(&self, path: &str) -> TestResult<Value> {
        let (status, reply) = self.call("GET", path, &Value::Null).await?;
        assert_eq!(status, 200, "{path}: {reply}");
        Ok(reply)
    }
    async fn revision(&self) -> TestResult<Value> {
        Ok(self.get(&format!("/documents/v1/rooms/{ROOM}")).await?["revision"].clone())
    }
    async fn document(&self) -> TestResult<Value> {
        Ok(self.get(&format!("/documents/v1/rooms/{ROOM}")).await?["document"].clone())
    }
    async fn versions(&self) -> TestResult<Vec<Value>> {
        let page = self.get(&format!("/documents/v1/rooms/{ROOM}/versions")).await?;
        Ok(page["versions"].as_array().cloned().unwrap_or_default())
    }
    /// One ordinary edit through the service writer: one accepted document writer group.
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
    async fn enable(&self) -> TestResult<u16> {
        let path = format!("/documents/v1/rooms/{ROOM}/versions/catalog");
        let (status, reply) = self.call("POST", &path, &Value::Null).await?;
        assert_eq!(reply["enabled"], json!(true), "{reply}");
        Ok(status)
    }
    /// Wait (bounded) until the catalog holds `count` versions.
    async fn versions_eventually(&self, count: usize) -> TestResult<Vec<Value>> {
        for _ in 0..100 {
            let versions = self.versions().await?;
            if versions.len() >= count {
                return Ok(versions);
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        Err(format!("catalog never reached {count} versions").into())
    }
    /// Stop this "process" and reopen the same directory with a new `versions` policy, as a
    /// restarted host would. Room locks release once the old observers see their stop signal.
    async fn reopen(&mut self, versions: Value) -> TestResult {
        let accounts = json!({"format":"breditor/relay-auth","formatVersion":1,
            "accounts":[{"principal":"alice","tokenHash":self.hash}],
            "origins":["http://127.0.0.1:1"]});
        let config = json!({"format":"breditor/relay-document-api","formatVersion":1,
            "servicePrincipal":"service:documents","creators":["alice"],
            "injection":{"enabled":true,"injectors":["alice"]},"versions":versions});
        let placeholder = unique("breditor-version-api-placeholder")?;
        std::fs::create_dir(&placeholder)?;
        struct Remove(std::path::PathBuf);
        impl Drop for Remove {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }
        let _placeholder = Remove(placeholder.clone());
        let old = std::mem::replace(
            &mut self.server,
            DocumentServer::open(
                &placeholder,
                Authentication::from_json(&accounts.to_string())?,
                DocumentServerConfiguration::from_json(&config.to_string())?,
            )?,
        );
        drop(old);
        for _ in 0..100 {
            match DocumentServer::open(
                &self.directory,
                Authentication::from_json(&accounts.to_string())?,
                DocumentServerConfiguration::from_json(&config.to_string())?,
            ) {
                Err(crate::Error::Locked) => tokio::time::sleep(Duration::from_millis(50)).await,
                opened => {
                    self.server = opened?;
                    return Ok(());
                }
            }
        }
        Err("room still locked".into())
    }
    fn audit_bytes(&self) -> Vec<u8> {
        std::fs::read(self.directory.join(audit::FILE)).unwrap_or_default()
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn publication_enabling_and_restore_preview_never_mutate_on_read() -> TestResult {
    let f = Fixture::new(json!({"restore":true,"publish":true})).await?;
    let versions = format!("/documents/v1/rooms/{ROOM}/versions");
    // Publishing needs an enabled catalog; enabling is owner-only and idempotent.
    let (status, reply) = f.call("POST", &versions, &json!({"name":"Draft"})).await?;
    assert_eq!((status, &reply["code"]), (409, &json!("versions_not_enabled")), "{reply}");
    assert_eq!(f.enable().await?, 201);
    assert_eq!(f.enable().await?, 200);

    // Server-side publication of the exact current content, authored by the caller.
    let at = f.revision().await?;
    let (status, reply) =
        f.call("POST", &versions, &json!({"name":"Draft","baseRevision":at})).await?;
    assert_eq!(status, 201, "{reply}");
    assert_eq!(
        (&reply["kind"], &reply["author"], &reply["name"]),
        (&json!("published"), &json!("alice"), &json!("Draft"))
    );
    assert_eq!((&reply["revision"], &reply["duplicate"]), (&at, &json!(false)));
    let id = reply["id"].as_str().ok_or("version id")?.to_owned();
    let saved = f.get(&format!("{versions}/{id}")).await?;
    assert_eq!(saved["document"], f.document().await?);
    let (status, reply) =
        f.call("POST", &versions, &json!({"name":"Late","baseRevision":"stale"})).await?;
    assert_eq!((status, &reply["code"], &reply["revision"]), (409, &json!("stale_revision"), &at));
    let (status, _) = f.call("POST", &versions, &json!({"name":""})).await?;
    assert_eq!(status, 400, "an invalid label is refused before anything is appended");
    let (status, _) = f.call("POST", &versions, &json!({"title":"x"})).await?;
    assert_eq!(status, 400);
    assert_eq!(f.versions().await?.len(), 1);

    // Preview at the saved content: restore would author nothing.
    let preview = format!("{versions}/{id}/restore-preview");
    let reply = f.get(&preview).await?;
    assert_eq!(
        (&reply["kind"], &reply["outcome"], &reply["identical"]),
        (&json!("restorePreview"), &json!("unchanged"), &json!(true))
    );
    assert_eq!(
        (&reply["version"], &reply["revision"], &reply["restoreEnabled"]),
        (&json!(id), &at, &json!(true))
    );
    assert_eq!(reply["changes"], json!([]));

    // After an edit, the preview reports the semantic difference without changing anything.
    f.edit("added").await?;
    let (current, document, audit) = (f.revision().await?, f.document().await?, f.audit_bytes());
    let reply = f.get(&preview).await?;
    assert_eq!(
        (&reply["outcome"], &reply["identical"], &reply["revision"]),
        (&json!("restore"), &json!(false), &current)
    );
    let changes = reply["changes"].as_array().ok_or("changes")?;
    assert!(
        changes
            .iter()
            .any(|c| c["target"] == json!({"kind":"block","id":"added"})
                && c["beforeKind"].is_null()),
        "{reply}"
    );
    assert_eq!(f.get(&preview).await?, reply, "a preview is deterministic");
    assert_eq!((f.revision().await?, f.document().await?), (current.clone(), document));
    assert_eq!(f.audit_bytes(), audit, "a preview is never audited");
    assert_eq!(f.versions().await?.len(), 1);

    // The preview predicts restore: it restores at the previewed revision.
    let restore = format!("{versions}/{id}/restore");
    let (status, reply) = f.call("POST", &restore, &json!({"baseRevision":current})).await?;
    assert_eq!((status, &reply["kind"]), (200, &json!("restored")), "{reply}");
    let restored = f.document().await?;
    assert_eq!(restored["root"]["children"].as_array().map(Vec::len), Some(1));
    assert_eq!(restored["root"]["children"][0]["children"][0]["text"], json!("Hello"));

    // Unknown and malformed IDs, and a disabled catalog, are not found.
    let missing = format!("{versions}/sha256:{}/restore-preview", "0".repeat(64));
    assert_eq!(f.call("GET", &missing, &Value::Null).await?.0, 404);
    assert_eq!(
        f.call("GET", &format!("{versions}/nope/restore-preview"), &Value::Null).await?.0,
        400
    );
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn publication_and_enabling_are_off_by_default() -> TestResult {
    let f = Fixture::new(json!({})).await?;
    let versions = format!("/documents/v1/rooms/{ROOM}/versions");
    let (status, reply) = f.call("POST", &format!("{versions}/catalog"), &Value::Null).await?;
    assert_eq!((status, &reply["code"]), (404, &json!("version_publish_disabled")));
    let (status, reply) = f.call("POST", &versions, &json!({"name":"Draft"})).await?;
    assert_eq!((status, &reply["code"]), (404, &json!("version_publish_disabled")));
    // The preview is a read and needs no switch, but a room without a catalog has no versions.
    let preview = format!("{versions}/sha256:{}/restore-preview", "0".repeat(64));
    assert_eq!(f.call("GET", &preview, &Value::Null).await?.0, 404);
    f.edit("added").await?;
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(f.server.automatic_snapshot_counters(), super::AutomaticSnapshotCounters::default());
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn automatic_snapshots_follow_accepted_changes_and_skip_without_a_catalog() -> TestResult {
    let f = Fixture::new(json!({"publish":true,"automaticSnapshots":{"afterChanges":2}})).await?;
    // No catalog yet: a due snapshot is refused and nothing is appended.
    f.edit("a").await?;
    f.edit("b").await?;
    for _ in 0..100 {
        if f.server.automatic_snapshot_counters().refused == 1 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!(f.server.automatic_snapshot_counters().refused, 1);
    assert_eq!(
        f.get(&format!("/documents/v1/rooms/{ROOM}/versions")).await?["enabled"],
        json!(false)
    );

    f.enable().await?;
    // One accepted change is not enough; catalog enabling itself is not a document change.
    f.edit("c").await?;
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(f.versions().await?.is_empty());
    f.edit("d").await?;
    let versions = f.versions_eventually(1).await?;
    assert_eq!(
        (&versions[0]["name"], &versions[0]["author"]),
        (&json!("Automatic snapshot"), &json!("service:documents"))
    );
    // The snapshot holds the exact content after both changes.
    let id = versions[0]["id"].as_str().ok_or("id")?;
    let saved = f.get(&format!("/documents/v1/rooms/{ROOM}/versions/{id}")).await?;
    assert_eq!(saved["document"], f.document().await?);
    // Debounced: no further change, no further snapshot.
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(f.versions().await?.len(), 1);
    f.edit("e").await?;
    f.edit("f").await?;
    assert_eq!(f.versions_eventually(2).await?.len(), 2);
    let counters = f.server.automatic_snapshot_counters();
    assert_eq!((counters.published, counters.refused), (2, 1));

    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn automatic_snapshots_after_seconds_batch_continuous_editing() -> TestResult {
    let f = Fixture::new(json!({"publish":true,"automaticSnapshots":{"afterSeconds":1}})).await?;
    f.enable().await?;
    f.edit("a").await?;
    f.edit("b").await?;
    tokio::time::sleep(Duration::from_millis(400)).await;
    assert!(f.versions().await?.is_empty(), "not before the window ends");
    let versions = f.versions_eventually(1).await?;
    assert_eq!(versions.len(), 1, "both changes in one snapshot");
    let id = versions[0]["id"].as_str().ok_or("id")?;
    let saved = f.get(&format!("/documents/v1/rooms/{ROOM}/versions/{id}")).await?;
    assert_eq!(saved["document"], f.document().await?);
    // An idle room publishes nothing more.
    tokio::time::sleep(Duration::from_millis(1_500)).await;
    assert_eq!(f.versions().await?.len(), 1);
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn automatic_snapshot_window_survives_restart() -> TestResult {
    let policy = json!({"publish":true,"automaticSnapshots":{"afterChanges":3}});
    let mut f = Fixture::new(policy.clone()).await?;
    f.enable().await?;
    for id in ["a", "b", "c"] {
        f.edit(id).await?;
    }
    assert_eq!(f.versions_eventually(1).await?.len(), 1);
    // Two changes after the snapshot, then a restart: they are not forgotten. One more change
    // reaches the count threshold, exactly as without the restart.
    f.edit("d").await?;
    f.edit("e").await?;
    tokio::time::sleep(Duration::from_millis(200)).await;
    f.reopen(policy.clone()).await?;
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(f.versions().await?.len(), 1, "two pending changes are below the threshold");
    f.edit("f").await?;
    let versions = f.versions_eventually(2).await?;
    assert_eq!(versions.len(), 2);
    let id = versions[1]["id"].as_str().ok_or("id")?;
    let saved = f.get(&format!("/documents/v1/rooms/{ROOM}/versions/{id}")).await?;
    assert_eq!(saved["document"], f.document().await?);

    // Pending changes that already reach the threshold before a restart are snapshotted on
    // start, with no new edit.
    f.reopen(json!({"publish":true})).await?;
    for id in ["g", "h", "i"] {
        f.edit(id).await?;
    }
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(f.versions().await?.len(), 2, "automatic capture is off");
    f.reopen(policy).await?;
    let versions = f.versions_eventually(3).await?;
    assert_eq!(versions.len(), 3);
    assert_eq!(versions[2]["name"], json!("Automatic snapshot"));
    let id = versions[2]["id"].as_str().ok_or("id")?;
    let saved = f.get(&format!("/documents/v1/rooms/{ROOM}/versions/{id}")).await?;
    assert_eq!(saved["document"], f.document().await?);
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn automatic_snapshot_time_window_resumes_after_restart_and_disabling_keeps_entries()
-> TestResult {
    let policy = json!({"publish":true,"automaticSnapshots":{"afterSeconds":1}});
    let mut f = Fixture::new(policy.clone()).await?;
    f.enable().await?;
    f.edit("a").await?;
    // Restart inside the window: the pending change is snapshotted within one window of start,
    // without any new edit.
    f.reopen(policy).await?;
    let versions = f.versions_eventually(1).await?;
    let id = versions[0]["id"].as_str().ok_or("id")?.to_owned();
    let before = f.get(&format!("/documents/v1/rooms/{ROOM}/versions/{id}")).await?;
    // A quiescent window adds nothing.
    tokio::time::sleep(Duration::from_millis(1_500)).await;
    assert_eq!(f.versions().await?.len(), 1);
    // Disabling automatic capture stops new automatic entries and keeps the retained one exactly.
    f.reopen(json!({"publish":true})).await?;
    f.edit("b").await?;
    tokio::time::sleep(Duration::from_millis(1_500)).await;
    let versions = f.versions().await?;
    assert_eq!(versions.len(), 1);
    assert_eq!(f.get(&format!("/documents/v1/rooms/{ROOM}/versions/{id}")).await?, before);
    Ok(())
}
