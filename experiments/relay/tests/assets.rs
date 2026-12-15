//! Functional immutable raster storage, room authority and restart contracts.
use breditor_collab_feasibility::rich_replica::SharedRichProfile;
use breditor_collab_relay::{
    Error, Role, Room,
    assets::{AssetStore, asset_id, prepare_asset},
};
use image::{DynamicImage, ImageFormat};
use serde_json::{Value, json};
use std::{
    fs,
    io::Cursor,
    path::PathBuf,
    sync::atomic::{AtomicU64, Ordering},
};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;
struct Files(PathBuf);
impl Files {
    fn new() -> Result<Self> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_nanos();
        let path = std::env::temp_dir().join(format!(
            "breditor-assets-{}-{nonce}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&path)?;
        Ok(Self(path))
    }
}
impl Drop for Files {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn raster(format: ImageFormat) -> Result<Vec<u8>> {
    let mut out = Cursor::new(Vec::new());
    DynamicImage::new_rgb8(2, 3).write_to(&mut out, format)?;
    Ok(out.into_inner())
}
fn room(files: &Files, name: &str, owner: &str) -> Result<Room> {
    let config = json!({"format":"breditor/shared-rich-profile","formatVersion":1,"schema":{"name":"example/assets","version":1},"extensions":[]}).to_string();
    let profile = SharedRichProfile::from_configuration_json(&config)?;
    let root: Value = serde_json::from_str(include_str!(
        "../../../crates/breditor-core/tests/fixtures/rich-local-root.json"
    ))?;
    let document = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/assets","version":1},"schemaFingerprint":profile.schema().fingerprint().to_string(),"root":root}).to_string();
    Ok(Room::create(&files.0.join(name), &config, &document, owner)?)
}
#[test]
fn exact_raster_bytes_and_receipts_survive_restart_without_duplicate_budget() -> Result {
    let files = Files::new()?;
    let binding = asset_id(b"test-room");
    let path = files.0.join("assets");
    let mut store = AssetStore::open(&path, &binding)?;
    let mut expected = Vec::new();
    for (format, mime) in [
        (ImageFormat::Png, "image/png"),
        (ImageFormat::Jpeg, "image/jpeg"),
        (ImageFormat::WebP, "image/webp"),
    ] {
        let bytes = raster(format)?;
        let asset = asset_id(&bytes);
        let prepared = prepare_asset(&asset, mime, bytes.clone())?;
        assert_eq!((prepared.info().width, prepared.info().height), (2, 3));
        let receipt = store.put(prepared)?;
        assert!(!receipt.duplicate);
        assert_eq!(receipt.info.asset, asset);
        assert_eq!(serde_json::to_value(&receipt)?["format"], "breditor/relay-asset-receipt");
        assert_eq!(store.get(&asset)?.ok_or("missing asset")?.bytes, bytes);
        expected.push((asset, mime, bytes));
    }
    let budget = store.stored_bytes();
    assert_eq!(store.count(), 3);
    assert!(matches!(AssetStore::open(&path, &binding), Err(Error::Locked)));
    drop(store);
    let mut store = AssetStore::open(&path, &binding)?;
    for (asset, mime, bytes) in expected {
        assert_eq!(store.get(&asset)?.ok_or("missing recovered asset")?.bytes, bytes);
        assert!(store.put(prepare_asset(&asset, mime, bytes)?)?.duplicate);
    }
    assert_eq!(store.stored_bytes(), budget);
    assert_eq!(store.count(), 3);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(fs::metadata(&path)?.permissions().mode() & 0o777, 0o700);
        for entry in fs::read_dir(&path)? {
            assert_eq!(entry?.metadata()?.permissions().mode() & 0o777, 0o600);
        }
    }
    Ok(())
}
#[test]
fn admission_checks_hash_mime_geometry_and_real_decode_before_storage() -> Result {
    let bytes = raster(ImageFormat::Png)?;
    let asset = asset_id(&bytes);
    assert!(prepare_asset(&asset, "image/jpeg", bytes.clone()).is_err());
    assert!(prepare_asset(&asset_id(b"other"), "image/png", bytes.clone()).is_err());
    assert!(prepare_asset(&asset.to_uppercase(), "image/png", bytes.clone()).is_err());
    assert!(prepare_asset(&asset, "image/svg+xml", bytes).is_err());
    for invalid in [Vec::new(), b"not an image".to_vec(), raster(ImageFormat::Png)?[..32].to_vec()]
    {
        assert!(prepare_asset(&asset_id(&invalid), "image/png", invalid).is_err());
    }
    Ok(())
}

#[cfg(feature = "server")]
#[tokio::test]
async fn isolated_http_raster_round_trips_the_original_bytes() -> Result {
    use axum::{
        ServiceExt,
        body::{Body, to_bytes},
        http::{Request, StatusCode},
        response::Response,
    };
    use breditor_collab_relay::server::{Authentication, router_with_observed_isolated_assets};
    use std::{convert::Infallible, future::poll_fn};

    async fn send(
        service: &mut impl ServiceExt<Request<Body>, Response = Response, Error = Infallible>,
        request: Request<Body>,
    ) -> Result<Response> {
        poll_fn(|ctx| service.poll_ready(ctx)).await?;
        Ok(service.call(request).await?)
    }

    const ORIGIN: &str = "http://127.0.0.1:49809";
    let files = Files::new()?;
    let room = room(&files, "room.log", "owner")?;
    let store = AssetStore::open(&files.0.join("assets"), room.asset_binding())?;
    let (token, hash) = Authentication::issue_token()?;
    let authentication = Authentication::from_json(
        &json!({
            "format":"breditor/relay-auth", "formatVersion":1, "origins":[ORIGIN],
            "accounts":[{"principal":"owner", "tokenHash":hash}],
        })
        .to_string(),
    )?;
    let executable = PathBuf::from(env!("CARGO_BIN_EXE_breditor-collab-relay"));
    let (mut router, monitor) =
        router_with_observed_isolated_assets(room, authentication, store, executable)?;
    let bytes = raster(ImageFormat::Png)?;
    let uri = format!("/assets/{}", asset_id(&bytes));
    let request = |method, mime, body| {
        Request::builder()
            .method(method)
            .uri(uri.as_str())
            .header("origin", ORIGIN)
            .header("authorization", format!("Bearer {token}"))
            .header("x-breditor-principal", "owner")
            .header("content-type", mime)
            .body(body)
    };
    let unauthorized = Request::builder()
        .method("PUT")
        .uri(uri.as_str())
        .header("origin", ORIGIN)
        .header("content-type", "image/png")
        .body(Body::from(bytes.clone()))?;
    assert_eq!(send(&mut router, unauthorized).await?.status(), StatusCode::FORBIDDEN);
    let refused =
        send(&mut router, request("PUT", "image/jpeg", Body::from(bytes.clone()))?).await?;
    assert_eq!(refused.status(), StatusCode::BAD_REQUEST);
    let absent = send(&mut router, request("GET", "image/png", Body::empty())?).await?;
    assert_eq!(absent.status(), StatusCode::NOT_FOUND);
    for duplicate in [false, true] {
        let upload =
            send(&mut router, request("PUT", "image/png", Body::from(bytes.clone()))?).await?;
        assert_eq!(upload.status(), StatusCode::OK);
        let response = to_bytes(upload.into_body(), 1024).await?;
        let receipt: Value = serde_json::from_slice(&response)?;
        assert_eq!(receipt["duplicate"], duplicate);
        assert_eq!((receipt["width"].as_u64(), receipt["height"].as_u64()), (Some(2), Some(3)));
    }
    let download = send(&mut router, request("GET", "image/png", Body::empty())?).await?;
    assert_eq!(download.status(), StatusCode::OK);
    assert_eq!(to_bytes(download.into_body(), bytes.len()).await?.as_ref(), bytes);
    let stats = monitor.snapshot();
    assert_eq!((stats.admitted, stats.rejected, stats.timed_out, stats.failed), (2, 1, 0, 0));
    let public = Request::builder().uri("/raster-worker-stats").body(Body::empty())?;
    assert_eq!(send(&mut router, public).await?.status(), StatusCode::NOT_FOUND);
    Ok(())
}

#[test]
fn room_permission_binding_and_blob_storage_do_not_mutate_document_history() -> Result {
    let files = Files::new()?;
    let mut room = room(&files, "room.log", "owner")?;
    room.grant("owner", "reader", Some(Role::Reader))?;
    room.grant("owner", "editor", Some(Role::Editor))?;
    let binding = room.asset_binding().to_owned();
    let mut store = AssetStore::open(&files.0.join("assets"), &binding)?;
    let bytes = raster(ImageFormat::Png)?;
    let asset = asset_id(&bytes);
    let before = room.catchup("owner")?;
    let log = fs::read(files.0.join("room.log"))?;
    for principal in ["reader", "unknown"] {
        assert!(matches!(
            room.put_asset(
                principal,
                &mut store,
                prepare_asset(&asset, "image/png", bytes.clone())?
            ),
            Err(Error::Permission)
        ));
    }
    room.put_asset("editor", &mut store, prepare_asset(&asset, "image/png", bytes.clone())?)?;
    assert_eq!(room.read_asset("reader", &store, &asset)?.ok_or("reader asset")?.bytes, bytes);
    assert!(matches!(room.read_asset("unknown", &store, &asset), Err(Error::Permission)));
    assert_eq!(room.catchup("owner")?, before);
    assert_eq!(fs::read(files.0.join("room.log"))?, log);
    let other = self::room(&files, "other.log", "different-owner")?;
    assert_ne!(other.asset_binding(), binding);
    assert!(other.read_asset("different-owner", &store, &asset).is_err());
    room.grant("owner", "reader", None)?;
    assert!(matches!(room.read_asset("reader", &store, &asset), Err(Error::Permission)));
    drop(room);
    let (room, _) = Room::open(&files.0.join("room.log"))?;
    assert_eq!(room.asset_binding(), binding);
    assert_eq!(room.read_asset("owner", &store, &asset)?.ok_or("recovered asset")?.bytes, bytes);
    Ok(())
}
#[test]
fn only_recognized_staging_is_recovered_after_all_complete_files_validate() -> Result {
    let files = Files::new()?;
    let path = files.0.join("assets");
    let binding = asset_id(b"room");
    let mut store = AssetStore::open(&path, &binding)?;
    let bytes = raster(ImageFormat::Png)?;
    let asset = asset_id(&bytes);
    store.put(prepare_asset(&asset, "image/png", bytes.clone())?)?;
    drop(store);
    let staging = path.join(format!(".pending-{}", "a".repeat(64)));
    fs::write(&staging, b"partial unsynced work")?;
    let unknown = path.join("host-notes.txt");
    fs::write(&unknown, b"preserve")?;
    assert!(AssetStore::open(&path, &binding).is_err());
    assert!(staging.exists());
    assert_eq!(fs::read(&unknown)?, b"preserve");
    fs::remove_file(&unknown)?;
    let store = AssetStore::open(&path, &binding)?;
    assert!(!staging.exists());
    assert_eq!(store.get(&asset)?.ok_or("complete asset")?.bytes, bytes);
    drop(store);
    assert!(AssetStore::open(&path, &asset_id(b"wrong room")).is_err());
    Ok(())
}
#[test]
fn complete_corrupt_payload_never_gets_repaired_or_acknowledged() -> Result {
    let files = Files::new()?;
    let path = files.0.join("assets");
    let binding = asset_id(b"room");
    let mut store = AssetStore::open(&path, &binding)?;
    let bytes = raster(ImageFormat::Png)?;
    let asset = asset_id(&bytes);
    store.put(prepare_asset(&asset, "image/png", bytes.clone())?)?;
    let file = path.join(format!("{}.asset", &asset[7..]));
    let mut corrupted = fs::read(&file)?;
    *corrupted.last_mut().ok_or("payload")? ^= 1;
    fs::write(&file, &corrupted)?;
    assert!(store.get(&asset).is_err());
    assert!(store.put(prepare_asset(&asset, "image/png", bytes)?).is_err());
    drop(store);
    assert!(AssetStore::open(&path, &binding).is_err());
    assert_eq!(fs::read(&file)?, corrupted);
    Ok(())
}

/// Two 2×2 frames, the second a 1×1 sub-rectangle, as a looping animated GIF.
fn animated_gif(frames: usize) -> Result<Vec<u8>> {
    use image::{Delay, Frame, RgbaImage, codecs::gif::GifEncoder};
    let mut out = Vec::new();
    {
        let mut encoder = GifEncoder::new(&mut out);
        let frames = (0..frames).map(|index| {
            let shade = u8::try_from(index % 2).unwrap_or(0) * 255;
            Frame::from_parts(
                RgbaImage::from_pixel(2, 2, image::Rgba([shade, 0, 0, 255])),
                0,
                0,
                Delay::from_numer_denom_ms(100, 1),
            )
        });
        encoder.encode_frames(frames)?;
    }
    Ok(out)
}
fn contract(
    result: &std::result::Result<breditor_collab_relay::assets::PreparedAsset, Error>,
) -> &'static str {
    match result {
        Err(Error::Contract(reason)) => reason,
        Err(_) => "other error",
        Ok(_) => "admitted",
    }
}
#[test]
fn gif_original_bytes_are_admitted_with_every_frame_checked() -> Result {
    let files = Files::new()?;
    let binding = asset_id(b"gif-room");
    let mut store = AssetStore::open(&files.0.join("assets"), &binding)?;
    let bytes = animated_gif(3)?;
    let asset = asset_id(&bytes);
    let prepared = prepare_asset(&asset, "image/gif", bytes.clone())?;
    assert_eq!(prepared.info().mime.as_str(), "image/gif");
    assert_eq!((prepared.info().width, prepared.info().height), (2, 2));
    let receipt = store.put(prepared)?;
    assert_eq!(serde_json::to_value(&receipt)?["mime"], "image/gif");
    assert_eq!(store.get(&asset)?.ok_or("missing gif")?.bytes, bytes);
    // A still GIF written by the codec is admitted too.
    let still = raster(ImageFormat::Gif)?;
    assert_eq!((prepare_asset(&asset_id(&still), "image/gif", still)?.info().width), 2);

    // MIME mismatches in both directions.
    assert_eq!(
        contract(&prepare_asset(&asset, "image/png", bytes.clone())),
        "asset MIME does not match bytes"
    );
    let png = raster(ImageFormat::Png)?;
    assert_eq!(
        contract(&prepare_asset(&asset_id(&png), "image/gif", png)),
        "asset MIME does not match bytes"
    );
    // Every truncation is refused.
    for cut in 6..bytes.len() {
        let part = bytes[..cut].to_vec();
        assert_ne!(
            contract(&prepare_asset(&asset_id(&part), "image/gif", part)),
            "admitted",
            "cut {cut}"
        );
    }
    // Malformed: a frame outside the logical screen.
    let mut outside = bytes.clone();
    let descriptor = outside.iter().position(|&byte| byte == 0x2c).ok_or("no frame")?;
    outside[descriptor + 1] = 1;
    assert_eq!(
        contract(&prepare_asset(&asset_id(&outside), "image/gif", outside)),
        "asset raster decode"
    );
    // Oversized: encoded bytes and logical screen.
    let mut padded = bytes.clone();
    padded.resize(usize::try_from(breditor_collab_relay::assets::MAX_ASSET_BYTES)? + 1, 0);
    assert_eq!(
        contract(&prepare_asset(&asset_id(&padded), "image/gif", padded)),
        "asset encoded byte budget"
    );
    let mut wide = bytes.clone();
    wide[6..8].copy_from_slice(&20_000_u16.to_le_bytes());
    assert_ne!(contract(&prepare_asset(&asset_id(&wide), "image/gif", wide)), "admitted");
    // Frame bomb: one frame over the frame-count bound.
    let max = usize::try_from(breditor_collab_relay::assets::MAX_GIF_FRAMES)?;
    let bomb = animated_gif(max + 1)?;
    assert_eq!(
        contract(&prepare_asset(&asset_id(&bomb), "image/gif", bomb)),
        "asset raster frame budget"
    );
    let full = animated_gif(max)?;
    assert!(prepare_asset(&asset_id(&full), "image/gif", full).is_ok());
    Ok(())
}
