//! Retention checks at the live version, proposal, revision and decision admission boundaries.
use super::*;
use axum::{
    ServiceExt,
    body::{Body, to_bytes},
    http::Request,
    response::Response,
};
use breditor_collab_feasibility::{
    review::ReviewPrincipalId,
    rich_replica::{DocumentSuggestionDraft, DocumentSuggestionEdit, DocumentSuggestionScope},
};

const TEST_ORIGIN: &str = "http://127.0.0.1:4187";

fn authentication() -> TestResult<(String, Authentication)> {
    let (token, hash) = Authentication::issue_token()?;
    let auth = Authentication::from_json(
        &json!({
            "format":"breditor/relay-auth","formatVersion":1,"origins":[TEST_ORIGIN],
            "accounts":[{"principal":"owner","tokenHash":hash}]
        })
        .to_string(),
    )?;
    Ok((token, auth))
}

fn required(asset: &str) -> Value {
    json!({"kind":"error","code":"group_rejected","reason":"asset_bytes_required","assets":[asset]})
}

fn raster_content(width: u32) -> TestResult<(String, Vec<u8>)> {
    let bytes = raster_bytes(width)?;
    Ok((stored::asset_id(&bytes), bytes))
}

async fn publish_version(
    router: &mut impl ServiceExt<Request<Body>, Response = Response, Error = std::convert::Infallible>,
    request: Request<Body>,
) -> TestResult<Response> {
    std::future::poll_fn(|context| router.poll_ready(context)).await?;
    Ok(router.call(request).await?)
}

#[tokio::test]
async fn version_publication_checks_a_legacy_missing_raster_before_appending() -> TestResult {
    let directory = Directory::new()?;
    let (profile, mut room) = room(&directory, false)?;
    let store = AssetStore::open(&directory.assets(), room.asset_binding())?;
    let binding = room.enable_document_versions("owner")?.binding;
    let writer = room.register("owner")?;
    let mut source =
        profile.join_frame("room".into(), writer.lease.writer.clone(), &room.catchup("owner")?)?;
    let (asset, bytes) = raster_content(7)?;
    // The original room can already contain a canonical binding with no retained bytes.
    source.apply(vec![image(&asset, "legacy-without-bytes")])?;
    flush(&mut room, &source, &writer.lease)?;
    let packet = source.capture_document_version_guarded(
        &source.observe()?,
        "Raster snapshot",
        ReviewPrincipalId::try_new("owner")?,
        "0",
    )?;
    let (token, auth) = authentication()?;
    let (router, _handle, _) = router_with_asset_retention(room, auth, store, None)?;
    let mut http = router.clone();
    let network = TestNetwork::start(router).await?;
    let request = || {
        Request::post("/document-versions/v1/publish")
            .header("origin", TEST_ORIGIN)
            .header("x-breditor-principal", "owner")
            .header("authorization", format!("Bearer {token}"))
            .header("x-breditor-catalog", &binding)
            .header("content-type", "application/json")
            .body(Body::from(packet.clone()))
    };
    let before = fs::read(directory.log())?;
    let reply = publish_version(&mut http, request()?).await?;
    assert_eq!(reply.status(), 409);
    assert_eq!(
        serde_json::from_slice::<Value>(&to_bytes(reply.into_body(), 8192).await?)?,
        required(&asset)
    );
    assert_eq!(fs::read(directory.log())?, before);

    let path = format!("/assets/{asset}");
    assert_eq!(network.http("PUT", &path, &token, &bytes).await?.0, 200);
    let reply = publish_version(&mut http, request()?).await?;
    assert_eq!(reply.status(), 200);
    let first: Value = serde_json::from_slice(&to_bytes(reply.into_body(), 8192).await?)?;
    assert_eq!(first["admission"]["kind"], "durable");
    assert_eq!(first["admission"]["duplicate"], false);
    let admitted = fs::read(directory.log())?;
    let reply = publish_version(&mut http, request()?).await?;
    let repeated: Value = serde_json::from_slice(&to_bytes(reply.into_body(), 8192).await?)?;
    assert_eq!(repeated["admission"]["duplicate"], true);
    assert_eq!(repeated["admission"]["entry"], first["admission"]["entry"]);
    assert_eq!(fs::read(directory.log())?, admitted);
    network.stop().await?;
    Ok(())
}

fn draft(asset: &str, generation: &str) -> DocumentSuggestionDraft {
    DocumentSuggestionDraft {
        scope: DocumentSuggestionScope::Commands,
        edit: DocumentSuggestionEdit::Commands(vec![image(asset, generation)]),
    }
}

async fn refused_without_appending(
    socket: &mut TestSocket,
    log: &Path,
    request: &Value,
    asset: &str,
) -> TestResult {
    let before = fs::read(log)?;
    assert_eq!(socket.request(request.clone()).await?, required(asset));
    assert_eq!(fs::read(log)?, before);
    Ok(())
}

async fn confirm_duplicate(
    socket: &mut TestSocket,
    request: Value,
    original: &Value,
    field: &str,
) -> TestResult {
    let repeated = socket.request(request).await?;
    assert_eq!(repeated["admission"]["duplicate"], true);
    assert_eq!(repeated["admission"][field], original["admission"][field]);
    Ok(())
}

#[tokio::test]
async fn proposals_revisions_and_legacy_accepts_require_their_rasters_before_commit() -> TestResult
{
    let directory = Directory::new()?;
    let (profile, mut room) = room(&directory, false)?;
    let mut store = AssetStore::open(&directory.assets(), room.asset_binding())?;
    let base = put(&mut store, 1)?;
    let provider = Arc::new(Mapped(BTreeMap::from([("asset".into(), base)])));
    let suggestions = room.enable_document_suggestions("owner")?;
    let revisions = room.enable_document_suggestion_revisions("owner")?;
    let writer = room.register("owner")?;
    let source =
        profile.join_frame("room".into(), writer.lease.writer.clone(), &room.catchup("owner")?)?;
    let observed = source.observe()?;
    let (legacy_asset, legacy_bytes) = raster_content(8)?;
    let (draft_asset, draft_bytes) = raster_content(9)?;
    let (revision_asset, revision_bytes) = raster_content(10)?;
    let capture = |title, asset, generation| -> TestResult<String> {
        Ok(source.capture_document_suggestion_guarded(
            &observed,
            title,
            ReviewPrincipalId::try_new("owner")?,
            "0",
            draft(asset, generation),
        )?)
    };
    let legacy = capture("Legacy proposal", &legacy_asset, "legacy")?;
    let crate::DocumentSuggestionAdmission::Durable(legacy) =
        room.publish_document_suggestion("owner", &legacy)?
    else {
        return Err("legacy proposal was not stored".into());
    };
    let proposal = capture("Proposal kept offline", &draft_asset, "draft")?;
    let revision = source.capture_document_suggestion_revision_guarded(
        &observed,
        &proposal,
        "Replacement",
        "1",
        draft(&revision_asset, "revision"),
    )?;

    let (token, auth) = authentication()?;
    let (router, handle, _) = router_with_asset_retention(room, auth, store, None)?;
    let network = TestNetwork::start(router).await?;
    let draft_path = format!("/assets/{draft_asset}");
    let revision_path = format!("/assets/{revision_asset}");
    let legacy_path = format!("/assets/{legacy_asset}");
    assert_eq!(network.http("PUT", &draft_path, &token, &draft_bytes).await?.0, 200);
    assert_eq!(network.http("PUT", &revision_path, &token, &revision_bytes).await?.0, 200);
    let cutoff = SystemTime::now() + 2 * DAY;
    let report = handle.sweep(provider.clone(), policy(true), cutoff).await?;
    assert!(report.deleted.contains(&draft_asset));
    assert!(report.deleted.contains(&revision_asset));

    let mut socket = TestSocket::connect(network.address).await?;
    let response = socket.request(json!({
        "kind":"authenticate","principal":"owner","token":token,
        "capabilities":["writerTransportV2","documentSuggestionsV1","documentSuggestionRevisionsV1"]
    })).await?;
    assert_eq!(response["kind"], "authenticated");
    assert_eq!(
        socket
            .request(json!({
                "kind":"resume","writer":writer.lease.writer,"credential":writer.credential
            }))
            .await?["kind"],
        "resumed"
    );
    let proposal =
        json!({"kind":"suggestionPublish","binding":suggestions.binding,"packet":proposal});
    refused_without_appending(&mut socket, &directory.log(), &proposal, &draft_asset).await?;
    assert_eq!(network.http("PUT", &draft_path, &token, &draft_bytes).await?.0, 200);
    let admitted = socket.request(proposal.clone()).await?;
    assert_eq!(admitted["admission"]["kind"], "durable");
    let id = &admitted["admission"]["publication"]["suggestion"]["id"];
    assert!(id.is_string(), "{admitted}");
    confirm_duplicate(&mut socket, proposal, &admitted, "publication").await?;

    let revision = json!({"kind":"suggestionRevisionPublish","revision":{
        "binding":revisions.binding,"previousSuggestionId":id,"revisionPacket":revision
    }});
    refused_without_appending(&mut socket, &directory.log(), &revision, &revision_asset).await?;
    assert_eq!(network.http("PUT", &revision_path, &token, &revision_bytes).await?.0, 200);
    let admitted = socket.request(revision.clone()).await?;
    assert_eq!(admitted["admission"]["kind"], "durable", "{admitted}");
    confirm_duplicate(&mut socket, revision, &admitted, "revision").await?;

    let accept = json!({"kind":"suggestionDecide","decision":{
        "binding":suggestions.binding,"suggestionId":legacy.publication.suggestion.id,
        "decision":"accept"
    }});
    let initial = socket.request(json!({"kind":"sync"})).await?;
    refused_without_appending(&mut socket, &directory.log(), &accept, &legacy_asset).await?;
    assert_eq!(socket.request(json!({"kind":"sync"})).await?, initial);
    assert_eq!(network.http("PUT", &legacy_path, &token, &legacy_bytes).await?.0, 200);
    let admitted = socket.request(accept.clone()).await?;
    assert_eq!(admitted["admission"]["kind"], "durable", "{admitted}");
    confirm_duplicate(&mut socket, accept, &admitted, "decision").await?;

    let report = handle.sweep(provider, policy(true), cutoff).await?;
    assert!(report.deleted.is_empty());
    assert_eq!(report.referenced, 4);
    drop(socket);
    network.stop().await?;
    Ok(())
}
