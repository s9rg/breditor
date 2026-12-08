//! Room-authority restricted editing over the document API: owner-only assignment, member and
//! owner reads, refusals for the owner, the service principal, non-owners and invalid policies.
use super::{DocumentServer, DocumentServerConfiguration};
use crate::server::Authentication;
use axum::{ServiceExt, body::Body, extract::Request, response::Response};
use breditor_collab_feasibility::rich_replica::{Command, SharedRichProfile, actions::InsertText};
use serde_json::{Value, json};
use std::{convert::Infallible, future::poll_fn};

type TestResult<T = ()> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
const ROOM: &str = "restricted-api";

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
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let directory = std::env::temp_dir().join(format!(
            "breditor-restriction-api-{}-{}-{}",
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
            "versions":{"restore":true,"publish":true}});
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
            "serviceAccess":true});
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
    async fn revision(&self) -> TestResult<Value> {
        let path = format!("/documents/v1/rooms/{ROOM}");
        Ok(self.call("alice", "GET", &path, &Value::Null).await?.1["revision"].clone())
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
async fn owners_assign_member_restrictions_that_members_can_read() -> TestResult {
    let f = Fixture::new().await?;
    let path = |who: &str| format!("/documents/v1/rooms/{ROOM}/members/{who}/restriction");
    let policy = json!({"format":"breditor/rich-restricted-policy","formatVersion":1,
        "editable":["field","field"]});
    let canonical = json!({"format":"breditor/rich-restricted-policy","formatVersion":1,
        "editable":["field"]});
    let (status, reply) = f.call("alice", "PUT", &path("bob"), &json!({"policy":policy})).await?;
    assert_eq!((status, &reply["policy"]), (200, &canonical), "{reply}");
    // The member reads its own policy; the owner reads any; others are refused.
    let (status, reply) = f.call("bob", "GET", &path("bob"), &Value::Null).await?;
    assert_eq!((status, &reply["policy"], &reply["principal"]), (200, &canonical, &json!("bob")));
    assert_eq!(f.call("alice", "GET", &path("bob"), &Value::Null).await?.0, 200);
    assert_eq!(f.call("carol", "GET", &path("bob"), &Value::Null).await?.0, 403);
    // Only the owner assigns; the owner and service principal cannot be restricted.
    let (status, _) = f.call("bob", "PUT", &path("bob"), &json!({"policy":null})).await?;
    assert_eq!(status, 403);
    let (status, reply) =
        f.call("alice", "PUT", &path("alice"), &json!({"policy":canonical})).await?;
    assert_eq!((status, &reply["code"]), (409, &json!("owner_role")));
    let (status, reply) =
        f.call("alice", "PUT", &path("service:documents"), &json!({"policy":canonical})).await?;
    assert_eq!((status, &reply["code"]), (409, &json!("service_principal")));
    // Invalid policies and bodies are refused before anything is appended.
    for body in [
        json!({"policy":{"format":"breditor/rich-restricted-policy","formatVersion":2,"editable":[]}}),
        json!({"policy":{"format":"x","formatVersion":1,"editable":[]}}),
        json!({"policy":{"format":"breditor/rich-restricted-policy","formatVersion":1,"editable":[""]}}),
        json!({}),
        json!({"policy":null,"extra":1}),
    ] {
        let (status, _) = f.call("alice", "PUT", &path("bob"), &body).await?;
        assert!(status == 400 || status == 422, "{body}: {status}");
    }
    let (_, reply) = f.call("alice", "GET", &path("bob"), &Value::Null).await?;
    assert_eq!(reply["policy"], canonical, "refusals leave the policy unchanged");
    // Lifting it.
    let (status, reply) = f.call("alice", "PUT", &path("bob"), &json!({"policy":null})).await?;
    assert_eq!((status, &reply["policy"]), (200, &Value::Null));
    Ok(())
}

/// Service-writer paths act for the requesting account: a restricted Editor can neither inject
/// nor restore a version that changes protected content.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn injection_and_version_restore_follow_the_requesters_restriction() -> TestResult {
    let f = Fixture::new().await?;
    let room = format!("/documents/v1/rooms/{ROOM}");
    let insert = |block: &str| -> TestResult<Value> {
        Ok(serde_json::to_value(vec![Command::InsertText(InsertText {
            block: block.into(),
            offset: 0,
            text: "X".into(),
        })])?)
    };
    let inject = format!("{room}/injections");
    // A version of the original content, then an owner edit to protected text.
    assert_eq!(
        f.call("alice", "POST", &format!("{room}/versions/catalog"), &Value::Null).await?.0,
        201
    );
    let (status, version) =
        f.call("alice", "POST", &format!("{room}/versions"), &json!({"name":"Original"})).await?;
    assert_eq!(status, 201, "{version}");
    let body = json!({"baseRevision":f.revision().await?,"commands":insert("terms")?});
    let (status, reply) = f.call("alice", "POST", &inject, &body).await?;
    assert_eq!(status, 200, "{reply}");

    let policy =
        json!({"format":"breditor/rich-restricted-policy","formatVersion":1,"editable":["field"]});
    let path = format!("{room}/members/bob/restriction");
    assert_eq!(f.call("alice", "PUT", &path, &json!({"policy":policy})).await?.0, 200);
    // Bob injects into his region, not into protected text.
    let body = json!({"baseRevision":f.revision().await?,"commands":insert("field")?});
    let (status, reply) = f.call("bob", "POST", &inject, &body).await?;
    assert_eq!(status, 200, "{reply}");
    let before = f.call("alice", "GET", &room, &Value::Null).await?.1;
    let body = json!({"baseRevision":before["revision"],"commands":insert("terms")?});
    let (status, reply) = f.call("bob", "POST", &inject, &body).await?;
    assert_eq!((status, &reply["reason"]), (403, &json!("restricted")), "{reply}");
    // Restoring the original would rewrite the protected paragraph: refused for Bob.
    let id = version["id"].as_str().ok_or("version id")?;
    let restore = format!("{room}/versions/{id}/restore");
    let (status, reply) =
        f.call("bob", "POST", &restore, &json!({"baseRevision":before["revision"]})).await?;
    assert!(status == 403 || reply["code"] == json!("group_rejected"), "{status} {reply}");
    let after = f.call("alice", "GET", &room, &Value::Null).await?.1;
    assert_eq!(after["document"], before["document"], "nothing protected changed");
    // The owner is never restricted.
    let (status, reply) =
        f.call("alice", "POST", &restore, &json!({"baseRevision":after["revision"]})).await?;
    assert_eq!(status, 200, "{reply}");
    Ok(())
}
