//! Suggestion administration and the review-aware export over the document API: lane enabling,
//! owner-only suggestion roles, member permission reads and the opt-in export.
use super::{DocumentServer, DocumentServerConfiguration};
use crate::server::Authentication;
use axum::{ServiceExt, body::Body, extract::Request, response::Response};
use breditor_collab_feasibility::rich_replica::SharedRichProfile;
use serde_json::{Value, json};
use std::{convert::Infallible, future::poll_fn};

type TestResult<T = ()> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
const ROOM: &str = "review-api";

struct Fixture {
    directory: std::path::PathBuf,
    server: DocumentServer,
    tokens: Vec<(&'static str, String)>,
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.directory);
    }
}
async fn route(
    router: &mut impl ServiceExt<Request, Response = Response, Error = Infallible>,
    request: Request,
) -> Response {
    poll_fn(|context| router.poll_ready(context)).await.expect("router ready");
    router.call(request).await.expect("router response")
}
impl Fixture {
    async fn new() -> TestResult<Self> {
        Self::with(json!({"export":true})).await
    }
    async fn with(review: Value) -> TestResult<Self> {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let directory = std::env::temp_dir().join(format!(
            "breditor-review-api-{}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_nanos(),
            NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ));
        std::fs::create_dir(&directory)?;
        let mut accounts = Vec::new();
        let mut tokens = Vec::new();
        for principal in ["alice", "bob", "carol"] {
            let (token, hash) = Authentication::issue_token()?;
            accounts.push(json!({"principal":principal,"tokenHash":hash}));
            tokens.push((principal, token));
        }
        let accounts = json!({"format":"breditor/relay-auth","formatVersion":1,
            "accounts":accounts,"origins":["http://127.0.0.1:1"]});
        let config = json!({"format":"breditor/relay-document-api","formatVersion":1,
            "servicePrincipal":"service:documents","creators":["alice"],
            "injection":{"enabled":true,"injectors":["alice","bob"]},
            "versions":{"restore":true,"publish":true},"review":review});
        let server = DocumentServer::open(
            &directory,
            Authentication::from_json(&accounts.to_string())?,
            DocumentServerConfiguration::from_json(&config.to_string())?,
        )?;
        let fixture = Self { directory, server, tokens };
        let configuration = json!({"format":"breditor/shared-rich-profile","formatVersion":4,
            "schema":{"name":"example/restricted-api","version":4},"extensions":[]});
        let profile = SharedRichProfile::from_configuration_json_v4(&configuration.to_string())?;
        let tree = json!({"kind":"element","type":"breditor/document","entityId":null,
            "properties":{"breditor/document-id":ROOM},
            "children":[{"kind":"element","type":"breditor/paragraph","entityId":null,
                "properties":{"breditor/block-id":"field"},
                "children":[{"kind":"text","text":"Name","formats":[]}]},
                {"kind":"element","type":"breditor/paragraph","entityId":null,
                "properties":{"breditor/block-id":"terms"},
                "children":[{"kind":"text","text":"Terms","formats":[]}]}]});
        let body = json!({"room":ROOM,"languageVersion":4,"configuration":configuration,
            "document":{"format":"breditor/document","formatVersion":2,
                "schema":{"name":"example/restricted-api","version":4},
                "schemaFingerprint":profile.schema().fingerprint().to_string(),"root":tree},
            "serviceAccess":true,"writerTransport":"atomic-v2"});
        let (status, reply) = fixture.call("alice", "POST", "/documents/v1/rooms", &body).await?;
        assert_eq!(status, 201, "{reply}");
        let (status, _) = fixture
            .call(
                "alice",
                "PUT",
                &format!("/documents/v1/rooms/{ROOM}/members/bob"),
                &json!({"role":"editor"}),
            )
            .await?;
        assert_eq!(status, 200);
        Ok(fixture)
    }
    async fn call(
        &self,
        principal: &str,
        method: &str,
        path: &str,
        body: &Value,
    ) -> TestResult<(u16, Value)> {
        let token = &self.tokens.iter().find(|(p, _)| *p == principal).ok_or("account")?.1;
        let request = axum::http::Request::builder()
            .method(method)
            .uri(path)
            .header("authorization", format!("Bearer {token}"))
            .header("x-breditor-principal", principal)
            .body(if body.is_null() { Body::empty() } else { Body::from(body.to_string()) })?;
        let response = route(&mut self.server.router(), request).await;
        let status = response.status().as_u16();
        let bytes = axum::body::to_bytes(response.into_body(), 1 << 20).await?;
        Ok((status, serde_json::from_slice(&bytes).unwrap_or(Value::Null)))
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn owners_enable_suggestions_and_assign_roles_that_members_read() -> TestResult {
    let f = Fixture::new().await?;
    let room = format!("/documents/v1/rooms/{ROOM}");
    let role = |who: &str| format!("{room}/members/{who}/suggestion-role");
    let permissions = format!("{room}/suggestions/permissions");
    // Before the lane exists: roles and permissions are refused, not invented.
    let (status, reply) = f.call("alice", "PUT", &role("bob"), &json!({"role":"propose"})).await?;
    assert_eq!((status, &reply["code"]), (409, &json!("suggestions_not_enabled")));
    assert_eq!(f.call("bob", "GET", &permissions, &Value::Null).await?.0, 409);
    // Enabling is owner-only and idempotent.
    assert_eq!(f.call("bob", "POST", &format!("{room}/suggestions"), &Value::Null).await?.0, 403);
    assert_eq!(f.call("alice", "POST", &format!("{room}/suggestions"), &Value::Null).await?.0, 201);
    assert_eq!(f.call("alice", "POST", &format!("{room}/suggestions"), &Value::Null).await?.0, 200);
    // Roles: owner-only, never the owner or the service principal, strict bodies.
    let (status, reply) = f.call("alice", "PUT", &role("bob"), &json!({"role":"propose"})).await?;
    assert_eq!((status, &reply["role"]), (200, &json!("propose")), "{reply}");
    assert_eq!(f.call("bob", "PUT", &role("bob"), &json!({"role":"review"})).await?.0, 403);
    assert_eq!(f.call("alice", "PUT", &role("alice"), &json!({"role":null})).await?.0, 409);
    assert_eq!(
        f.call("alice", "PUT", &role("service:documents"), &json!({"role":"review"})).await?.0,
        409
    );
    for body in [json!({}), json!({"role":"admin"}), json!({"role":null,"x":1})] {
        let (status, _) = f.call("alice", "PUT", &role("bob"), &body).await?;
        assert!(status == 400 || status == 422, "{body}: {status}");
    }
    // A proposer may propose but neither accept nor reject.
    let (status, reply) = f.call("bob", "GET", &permissions, &Value::Null).await?;
    assert_eq!(status, 200);
    assert_eq!(
        reply["permissions"],
        json!({"role":"propose","canPropose":true,"canAccept":false,"canReject":false})
    );
    // A reviewer who is also an Editor may accept.
    assert_eq!(f.call("alice", "PUT", &role("bob"), &json!({"role":"review"})).await?.0, 200);
    let (_, reply) = f.call("bob", "GET", &permissions, &Value::Null).await?;
    assert_eq!(reply["permissions"]["canAccept"], json!(true));
    // Revoking the suggestion role leaves no rights.
    let (status, reply) = f.call("alice", "PUT", &role("bob"), &json!({"role":null})).await?;
    assert_eq!((status, &reply["role"]), (200, &Value::Null));
    let (_, reply) = f.call("bob", "GET", &permissions, &Value::Null).await?;
    assert_eq!(reply["permissions"]["canPropose"], json!(false));

    // The review-aware export: accepted document plus the (empty) proposal list; readers only.
    let (status, reply) =
        f.call("bob", "GET", &format!("{room}/review-export"), &Value::Null).await?;
    assert_eq!(status, 200, "{reply}");
    assert_eq!(
        (&reply["format"], &reply["suggestions"]),
        (&json!("breditor/relay-review-export"), &json!([]))
    );
    let (_, snapshot) = f.call("bob", "GET", &room, &Value::Null).await?;
    assert_eq!(
        (&reply["document"], &reply["revision"]),
        (&snapshot["document"], &snapshot["revision"])
    );
    assert_eq!(
        f.call("carol", "GET", &format!("{room}/review-export"), &Value::Null).await?.0,
        403
    );
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_review_export_is_off_unless_configured() -> TestResult {
    let f = Fixture::with(json!({})).await?;
    let (status, _) = f
        .call("alice", "GET", &format!("/documents/v1/rooms/{ROOM}/review-export"), &Value::Null)
        .await?;
    assert_eq!(status, 404);
    Ok(())
}
