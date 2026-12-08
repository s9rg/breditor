//! The agent write API (`suggestions/proposals`), its audit records and the injection audit, plus
//! the export image URL policy (`export.imageUrls`).
use super::{DocumentServer, DocumentServerConfiguration};
use crate::server::Authentication;
use axum::{ServiceExt, body::Body, extract::Request, response::Response};
use breditor_collab_feasibility::rich_replica::{Command, SharedRichProfile, actions::InsertText};
use serde_json::{Value, json};
use std::{convert::Infallible, future::poll_fn};

type TestResult<T = ()> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
const ROOM: &str = "agent-api";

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
fn room_body(room: &str, extra: &[Value]) -> TestResult<Value> {
    let configuration = json!({"format":"breditor/shared-rich-profile","formatVersion":4,
        "schema":{"name":"example/restricted-api","version":4},"extensions":[]});
    let profile = SharedRichProfile::from_configuration_json_v4(&configuration.to_string())?;
    let tree = json!({"kind":"element","type":"breditor/document","entityId":null,
        "properties":{"breditor/document-id":room},
        "children":[{"kind":"element","type":"breditor/paragraph","entityId":null,
        "properties":{"breditor/block-id":"field"},
        "children":[{"kind":"text","text":"Name","formats":[]}]},
        {"kind":"element","type":"breditor/paragraph","entityId":null,
        "properties":{"breditor/block-id":"terms"},
        "children":[{"kind":"text","text":"Terms","formats":[]}]}]});
    let mut tree = tree;
    tree["children"].as_array_mut().ok_or("children")?.extend(extra.iter().cloned());
    Ok(json!({"room":room,"languageVersion":4,"configuration":configuration,
        "document":{"format":"breditor/document","formatVersion":2,
        "schema":{"name":"example/restricted-api","version":4},
        "schemaFingerprint":profile.schema().fingerprint().to_string(),"root":tree},
        "serviceAccess":true,"writerTransport":"atomic-v2"}))
}
impl Fixture {
    async fn new() -> TestResult<Self> {
        Self::with(json!({"export":true}), json!({}), &[]).await
    }
    async fn with(review: Value, export: Value, extra: &[Value]) -> TestResult<Self> {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let directory = std::env::temp_dir().join(format!(
            "breditor-agent-api-{}-{}-{}",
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
            "versions":{"restore":true,"publish":true},"review":review,"export":export});
        let server = DocumentServer::open(
            &directory,
            Authentication::from_json(&accounts.to_string())?,
            DocumentServerConfiguration::from_json(&config.to_string())?,
        )?;
        let fixture = Self { directory, server, tokens };
        let body = room_body(ROOM, extra)?;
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

impl Fixture {
    async fn revision(&self) -> TestResult<Value> {
        let path = format!("/documents/v1/rooms/{ROOM}");
        Ok(self.call("alice", "GET", &path, &Value::Null).await?.1["revision"].clone())
    }
    fn audit(&self) -> TestResult<Vec<(String, String, Option<String>)>> {
        let text = std::fs::read(self.directory.join(super::audit::FILE)).unwrap_or_default();
        Ok(super::audit::read(&text)?
            .into_iter()
            .map(|r| (r.event, format!("{}:{}", r.actor, r.outcome), r.code))
            .collect())
    }
}
fn insert(text: &str) -> TestResult<Value> {
    Ok(serde_json::to_value(vec![Command::InsertText(InsertText {
        block: "terms".into(),
        offset: 0,
        text: text.into(),
    })])?)
}
const PROPOSALS: &str = "/documents/v1/rooms/agent-api/suggestions/proposals";

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn agents_file_audited_proposals_without_changing_accepted_content() -> TestResult {
    let f = Fixture::new().await?;
    let room = format!("/documents/v1/rooms/{ROOM}");
    let base = f.revision().await?;
    let body =
        json!({"baseRevision":base,"title":"Agent: tighten terms","commands":insert("Agreed ")?});
    // The lane must exist first.
    let (status, reply) = f.call("bob", "POST", PROPOSALS, &body).await?;
    assert_eq!((status, &reply["code"]), (409, &json!("suggestions_not_enabled")), "{reply}");
    assert_eq!(f.call("alice", "POST", &format!("{room}/suggestions"), &Value::Null).await?.0, 201);
    // An allowlisted agent without a current propose right is refused.
    assert_eq!(f.call("bob", "POST", PROPOSALS, &body).await?.0, 403);
    let role = format!("{room}/members/bob/suggestion-role");
    assert_eq!(f.call("alice", "PUT", &role, &json!({"role":"propose"})).await?.0, 200);
    // A member with a propose right who is not an allowlisted agent is refused too.
    let (status, _) =
        f.call("alice", "PUT", &format!("{room}/members/carol"), &json!({"role":"reader"})).await?;
    assert_eq!(status, 200);
    let carol = format!("{room}/members/carol/suggestion-role");
    assert_eq!(f.call("alice", "PUT", &carol, &json!({"role":"propose"})).await?.0, 200);
    assert_eq!(f.call("carol", "POST", PROPOSALS, &body).await?.0, 403);
    // A repeated refusal is answered but not recorded again within the window.
    assert_eq!(f.call("carol", "POST", PROPOSALS, &body).await?.0, 403);
    // Published as bob, pending, and accepted content and its revision are unchanged.
    let (status, reply) = f.call("bob", "POST", PROPOSALS, &body).await?;
    assert_eq!(status, 201, "{reply}");
    assert_eq!(reply["duplicate"], json!(false));
    assert_eq!(reply["suggestion"]["suggestion"]["author"], json!("bob"));
    let id = reply["suggestion"]["suggestion"]["id"].clone();
    // A retry of the same undecided intent returns it as a duplicate and appends nothing.
    let (status, retry) = f.call("bob", "POST", PROPOSALS, &body).await?;
    assert_eq!((status, &retry["duplicate"]), (200, &json!(true)), "{retry}");
    assert_eq!(retry["suggestion"]["suggestion"]["id"], id);
    assert_eq!(f.revision().await?, base);
    let (_, export) =
        f.call("alice", "GET", &format!("{room}/review-export"), &Value::Null).await?;
    let proposal = &export["suggestions"][0];
    assert_eq!((&proposal["id"], &proposal["status"]), (&id, &json!("pending")), "{export}");
    assert_eq!(proposal["title"], json!("Agent: tighten terms"));
    assert!(!export["document"].to_string().contains("Agreed"));
    // Stale bases, commands outside the allowlist and malformed bodies are refused.
    let stale = json!({"baseRevision":"0","title":"x","commands":insert("y")?});
    let (status, reply) = f.call("bob", "POST", PROPOSALS, &stale).await?;
    assert_eq!((status, &reply["code"]), (409, &json!("stale_revision")), "{reply}");
    let disallowed = json!({"baseRevision":base,"title":"x",
        "commands":[{"kind":"set_selection","data":{}}]});
    assert_eq!(f.call("bob", "POST", PROPOSALS, &disallowed).await?.0, 400);
    let extra = json!({"baseRevision":base,"title":"x","commands":insert("y")?,"author":"alice"});
    assert_eq!(f.call("bob", "POST", PROPOSALS, &extra).await?.0, 400);
    let out_of_range = json!({"baseRevision":base,"title":"x","commands":
        serde_json::to_value(vec![Command::InsertText(InsertText {
            block: "terms".into(), offset: 999, text: "y".into() })])?});
    let (status, _) = f.call("bob", "POST", PROPOSALS, &out_of_range).await?;
    assert!((400..500).contains(&status), "{status}");
    assert_eq!(f.revision().await?, base);
    let audit = f.audit()?;
    let propose: Vec<_> =
        audit.iter().filter(|(event, _, _)| event == "suggestion.propose").cloned().collect();
    assert_eq!(
        propose.iter().map(|(_, who, code)| (who.as_str(), code.as_deref())).collect::<Vec<_>>(),
        vec![
            ("bob:rejected", Some("suggestions_not_enabled")),
            ("bob:denied", Some("permission_denied")),
            ("carol:denied", Some("permission_denied")),
            ("bob:started", None),
            ("bob:proposed", None),
            ("bob:duplicate", None),
            ("bob:stale", Some("stale_revision")),
            ("bob:rejected", Some("invalid_request")),
            ("bob:rejected", Some("invalid_request")),
            ("bob:rejected", propose[9].2.as_deref()),
        ]
    );
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn injection_is_audited_with_started_and_terminal_records() -> TestResult {
    let f = Fixture::new().await?;
    let path = format!("/documents/v1/rooms/{ROOM}/injections");
    let base = f.revision().await?;
    let (status, reply) = f
        .call("bob", "POST", &path, &json!({"baseRevision":base,"commands":insert("A ")?}))
        .await?;
    assert_eq!(status, 200, "{reply}");
    let (status, _) = f
        .call("bob", "POST", &path, &json!({"baseRevision":base,"commands":insert("B ")?}))
        .await?;
    assert_eq!(status, 409);
    let (status, _) = f
        .call(
            "alice",
            "PUT",
            &format!("/documents/v1/rooms/{ROOM}/members/carol"),
            &json!({"role":"editor"}),
        )
        .await?;
    assert_eq!(status, 200);
    assert_eq!(
        f.call("carol", "POST", &path, &json!({"baseRevision":base,"commands":insert("C")?}))
            .await?
            .0,
        403
    );
    let inject: Vec<_> = f
        .audit()?
        .into_iter()
        .filter(|(event, _, _)| event == "document.inject")
        .map(|(_, who, code)| (who, code))
        .collect();
    assert_eq!(
        inject,
        vec![
            ("bob:started".to_owned(), None),
            ("bob:injected".to_owned(), None),
            ("bob:stale".to_owned(), Some("stale_revision".to_owned())),
            ("carol:denied".to_owned(), Some("permission_denied".to_owned())),
        ]
    );
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn html_and_markdown_exports_use_the_configured_image_url_policy() -> TestResult {
    let asset = crate::assets::asset_id(b"agent-api image bytes");
    let image = json!({"kind":"element","type":"breditor/image","entityId":null,
        "properties":{"breditor/block-id":"pic","breditor/image-id":"img-1",
        "breditor/asset-id":asset,"breditor/asset-generation":"7",
        "breditor/alt-text":"Chart","breditor/decorative":false},"children":[]});
    let encoded: String = asset
        .bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
                char::from(b).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect();
    let url = format!("https://cdn.example/agent-api/{encoded}?g=7");
    let alt = "<p style=\"white-space:pre-wrap\">Chart</p>".to_owned();
    for (export, expected_html, expected_markdown) in [
        (json!({}), alt.clone(), alt),
        (
            json!({"imageUrls":"https://cdn.example/{room}/{asset}?g={generation}"}),
            format!("<figure><img src=\"{url}\" alt=\"Chart\"></figure>"),
            format!("![Chart](<{url}>)"),
        ),
    ] {
        let f = Fixture::with(json!({"export":true}), export, std::slice::from_ref(&image)).await?;
        let room = format!("/documents/v1/rooms/{ROOM}");
        let (_, html) =
            f.call("alice", "GET", &format!("{room}?format=html"), &Value::Null).await?;
        assert!(html["content"].as_str().ok_or("html")?.contains(&expected_html), "{html}");
        let (_, markdown) =
            f.call("alice", "GET", &format!("{room}?format=markdown"), &Value::Null).await?;
        assert!(
            markdown["content"].as_str().ok_or("md")?.contains(&expected_markdown),
            "{markdown}"
        );
    }
    Ok(())
}

#[test]
fn image_url_templates_are_validated_when_the_configuration_compiles() {
    let config = |export: Value| {
        DocumentServerConfiguration::from_json(
            &json!({"format":"breditor/relay-document-api","formatVersion":1,"export":export})
                .to_string(),
        )
    };
    assert!(config(json!({"imageUrls":"https://cdn.example/{asset}"})).is_ok());
    assert!(config(json!({"imageUrls":"http://cdn.example/{asset}"})).is_err());
    assert!(config(json!({"imageUrls":"https://cdn.example/{secret}/{asset}"})).is_err());
    assert!(config(json!({"other":1})).is_err());
}
