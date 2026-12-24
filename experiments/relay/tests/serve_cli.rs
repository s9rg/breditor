//! Run the actual relay binary: original `serve` arguments, the optional operations file, flag
//! order, refusals, and the offline `asset-retention-report` dry run.
#![cfg(all(feature = "server", unix))]
mod metrics_exposition;
mod tls_fixtures;
use breditor_collab_feasibility::rich_replica::SharedRichProfile;
use breditor_collab_relay::server::Authentication;
use serde_json::{Value, json};
use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::TcpStream,
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
    time::Duration,
};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

struct Directory(PathBuf);
impl Drop for Directory {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn relay() -> Command {
    Command::new(env!("CARGO_BIN_EXE_breditor-collab-relay"))
}

fn output(args: &[&str]) -> Result<Output> {
    Ok(relay().args(args).stdin(Stdio::null()).output()?)
}

struct Fixture {
    directory: Directory,
    log: String,
    auth: String,
}

fn fixture() -> Result<Fixture> {
    let root = std::env::temp_dir().join(format!(
        "breditor-serve-cli-{}-{}",
        std::process::id(),
        Authentication::issue_token()?.0.chars().take(12).collect::<String>()
    ));
    fs::create_dir(&root)?;
    let directory = Directory(root.canonicalize()?);
    let path = |name: &str| directory.0.join(name).to_string_lossy().into_owned();
    let configuration = json!({"format":"breditor/shared-rich-profile","formatVersion":3,
        "schema":{"name":"example/serve-cli","version":1},"extensions":[]})
    .to_string();
    let profile = SharedRichProfile::from_standard_configuration_json_v3(&configuration)?;
    let mut tree: Value = serde_json::from_str(include_str!(
        "../../../crates/breditor-core/tests/fixtures/rich-local-root.json"
    ))?;
    let cell = &tree["children"][0]["children"][0]["children"][0];
    tree["children"] = json!([cell["children"][0].clone(), cell["children"][1].clone()]);
    fs::write(path("profile.json"), &configuration)?;
    fs::write(
        path("document.json"),
        json!({"format":"breditor/document","formatVersion":2,
            "schema":{"name":"example/serve-cli","version":1},
            "schemaFingerprint":profile.schema().fingerprint().to_string(),"root":tree})
        .to_string(),
    )?;
    let (log, auth) = (path("room.log"), path("auth.json"));
    let init = output(&[
        "init-standard-v3",
        &log,
        &path("profile.json"),
        &path("document.json"),
        "owner",
    ])?;
    assert!(init.status.success(), "{}", String::from_utf8_lossy(&init.stderr));
    let (_, hash) = Authentication::issue_token()?;
    fs::write(
        &auth,
        json!({"format":"breditor/relay-auth","formatVersion":1,"origins":["http://127.0.0.1:1"],
            "accounts":[{"principal":"owner","tokenHash":hash}]})
        .to_string(),
    )?;
    Ok(Fixture { directory, log, auth })
}

/// Start `serve`, read its `listening` line, check `/health`, stop it with SIGINT.
fn serve(fixture: &Fixture, flags: &[&str]) -> Result<Value> {
    start_and_stop(&["serve", &fixture.log, &fixture.auth, "127.0.0.1:0"], flags)
}

fn start_and_stop(args: &[&str], flags: &[&str]) -> Result<Value> {
    let mut child = relay()
        .args(args)
        .args(flags)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let mut line = String::new();
    // Keep stdout open until exit: the isolated host prints `raster-worker-stats` on shutdown.
    let mut stdout = BufReader::new(child.stdout.take().ok_or("stdout")?);
    stdout.read_line(&mut line)?;
    if line.is_empty() {
        let mut stderr = String::new();
        child.stderr.take().ok_or("stderr")?.read_to_string(&mut stderr)?;
        child.wait()?;
        return Err(format!("serve {flags:?} printed nothing: {stderr}").into());
    }
    let listening: Value = serde_json::from_str(&line)?;
    assert_eq!(listening["kind"], "listening");
    let address = listening["address"].as_str().ok_or("address")?;
    let mut stream = TcpStream::connect(address)?;
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;
    stream.write_all(b"GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")?;
    let mut response = String::new();
    stream.read_to_string(&mut response)?;
    assert!(response.starts_with("HTTP/1.1 200") && response.ends_with("breditor-relay-v1"));
    let interrupted = Command::new("kill").args(["-INT", &child.id().to_string()]).status()?;
    assert!(interrupted.success());
    let mut rest = String::new();
    stdout.read_to_string(&mut rest)?;
    let status = child.wait()?;
    if !status.success() {
        let mut stderr = String::new();
        child.stderr.take().ok_or("stderr")?.read_to_string(&mut stderr)?;
        panic!("serve {flags:?} must exit cleanly on SIGINT, got {status}: {stderr}");
    }
    let isolated = flags.contains(&"--isolated-raster");
    let with_log = flags.contains(&"--operations");
    // Without an event log, the shutdown stats stay on stdout; with one, they go to the log.
    assert_eq!(rest.contains("raster-worker-stats"), isolated && !with_log, "{flags:?}: {rest}");
    Ok(listening)
}

#[test]
fn sigint_right_after_listening_stops_both_servers_cleanly() -> Result {
    signal_right_after_listening_stops_both_servers_cleanly("-INT")
}

#[test]
fn sigterm_right_after_listening_stops_both_servers_cleanly() -> Result {
    signal_right_after_listening_stops_both_servers_cleanly("-TERM")
}

/// Each run reopens the same storage. Signal the process as soon as it advertises
/// readiness, before any request, and require the final worker statistics.
fn signal_right_after_listening_stops_both_servers_cleanly(signal: &str) -> Result {
    let fixture = fixture()?;
    let rooms = fixture.directory.0.join("rooms");
    fs::create_dir(&rooms)?;
    fs::copy(&fixture.log, rooms.join("room.log"))?;
    let api = fixture.directory.0.join("api.json");
    fs::write(&api, json!({"format":"breditor/relay-document-api","formatVersion":1}).to_string())?;
    let rooms = rooms.to_str().ok_or("rooms path")?;
    let api = api.to_str().ok_or("API path")?;
    for args in [
        ["serve", &fixture.log, &fixture.auth, "127.0.0.1:0"].as_slice(),
        ["serve-documents", rooms, &fixture.auth, api, "127.0.0.1:0"].as_slice(),
    ] {
        for _ in 0..20 {
            let mut child = relay()
                .args(args)
                .arg("--isolated-raster")
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()?;
            let mut stdout = BufReader::new(child.stdout.take().ok_or("stdout")?);
            let mut line = String::new();
            stdout.read_line(&mut line)?;
            assert!(line.contains("\"listening\""), "{args:?}: {line}");
            let interrupted =
                Command::new("kill").args([signal, &child.id().to_string()]).status()?;
            assert!(interrupted.success());
            // A lost signal leaves the relay serving: bound the wait instead of hanging.
            let drain = std::thread::spawn(move || {
                let mut output = String::new();
                stdout.read_to_string(&mut output)?;
                Ok::<_, std::io::Error>(output)
            });
            let deadline = std::time::Instant::now() + Duration::from_secs(30);
            let status = loop {
                if let Some(status) = child.try_wait()? {
                    break status;
                }
                if std::time::Instant::now() > deadline {
                    child.kill()?;
                    child.wait()?;
                    return Err(format!("{args:?} ignored an early {signal}").into());
                }
                std::thread::sleep(Duration::from_millis(10));
            };
            let output = drain.join().map_err(|_| "stdout drain panicked")??;
            assert!(status.success(), "{args:?} must exit cleanly on an early {signal}: {status}");
            let events: Vec<Value> =
                output.lines().map(serde_json::from_str).collect::<std::result::Result<_, _>>()?;
            // `serve` reports its per-address limits first, then both report raster stats.
            let kinds: Vec<&Value> = events.iter().map(|event| &event["kind"]).collect();
            let expected: &[&str] = if args[0] == "serve" {
                &["address-limits", "raster-worker-stats"]
            } else {
                &["raster-worker-stats"]
            };
            assert_eq!(kinds, expected, "{args:?} did not finish the shutdown path on {signal}");
            assert_eq!(
                events.last(),
                Some(&json!({"kind":"raster-worker-stats","stats":{
                    "admitted":0,"rejected":0,"timed_out":0,"failed":0
                }})),
                "{args:?} did not finish the shutdown path on {signal}"
            );
        }
    }
    Ok(())
}

#[test]
fn serve_documents_accepts_operations_and_excludes_room_storage_from_event_rotation() -> Result {
    let fixture = fixture()?;
    let rooms = fixture.directory.0.join("rooms");
    fs::create_dir(&rooms)?;
    fs::rename(&fixture.log, rooms.join("room.log"))?;
    let api = fixture.directory.0.join("api.json");
    fs::write(&api, json!({"format":"breditor/relay-document-api","formatVersion":1}).to_string())?;
    let args = [
        "serve-documents",
        rooms.to_str().ok_or("rooms path")?,
        &fixture.auth,
        api.to_str().ok_or("API path")?,
        "127.0.0.1:0",
    ];
    assert_eq!(start_and_stop(&args, &[])?["rooms"], json!(["room"]));
    assert_eq!(start_and_stop(&args, &["--isolated-raster"])?["rooms"], json!(["room"]));
    let events = fixture.directory.0.join("document-events.jsonl");
    let file = operations(
        &fixture,
        "document-operations.json",
        &json!({
            "format":"breditor/relay-operations","formatVersion":1,
            "eventLog":{"path":events}, "assetRetention":{}
        }),
    )?;
    let listening = start_and_stop(&args, &["--operations", &file, "--isolated-raster"])?;
    assert_eq!(listening["rooms"], json!(["room"]));
    let log = fs::read_to_string(events)?;
    let lines: Vec<Value> =
        log.lines().map(serde_json::from_str).collect::<std::result::Result<_, _>>()?;
    assert_eq!(
        lines,
        [
            listening,
            json!({"kind":"raster-worker-stats","stats":{
                "admitted":0, "rejected":0, "timed_out":0, "failed":0
            }})
        ]
    );
    let duplicate =
        output(&[args.as_slice(), &["--isolated-raster", "--isolated-raster"]].concat())?;
    assert!(!duplicate.status.success());

    let forbidden = rooms.join("future-room.log");
    let file = operations(
        &fixture,
        "document-unsafe-events.json",
        &json!({
            "format":"breditor/relay-operations","formatVersion":1,
            "eventLog":{"path":forbidden}, "assetRetention":{}
        }),
    )?;
    let denied = output(&[args.as_slice(), &["--operations", &file]].concat())?;
    assert!(!denied.status.success());
    assert!(String::from_utf8_lossy(&denied.stderr).contains("outside the rooms directory"));
    assert!(!forbidden.exists());
    Ok(())
}

fn operations(fixture: &Fixture, name: &str, value: &Value) -> Result<String> {
    let path = fixture.directory.0.join(name);
    fs::write(&path, value.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

#[test]
fn original_serve_arguments_operations_file_and_offline_report_work() -> Result {
    let fixture = fixture()?;
    // Original forms are unchanged.
    serve(&fixture, &[])?;
    serve(&fixture, &["--isolated-raster"])?;

    let events = fixture.directory.0.join("events.log");
    let ops = operations(
        &fixture,
        "operations.json",
        &json!({"format":"breditor/relay-operations","formatVersion":1,
            "eventLog":{"path":events,"maxFileBytes":4096,"maxFiles":2},
            "assetRetention":{"mode":"delete","graceSeconds":3600,"intervalSeconds":60}}),
    )?;
    serve(&fixture, &["--operations", &ops])?;
    let logged = fs::read_to_string(&events)?;
    let kinds: Vec<Value> = logged
        .lines()
        .map(|l| serde_json::from_str::<Value>(l).map(|v| v["kind"].clone()))
        .collect::<std::result::Result<_, _>>()?;
    // `serve` reports its per-address limits and refusals at shutdown.
    assert_eq!(kinds, [json!("listening"), json!("address-limits")]);
    // Flags are accepted in either order.
    serve(&fixture, &["--operations", &ops, "--isolated-raster"])?;
    serve(&fixture, &["--isolated-raster", "--operations", &ops])?;
    // Two more listening and address-limits lines plus each isolated run's shutdown stats.
    let logged = fs::read_to_string(&events)?;
    assert_eq!(logged.lines().count(), 8);
    assert_eq!(logged.matches("\"raster-worker-stats\"").count(), 2);
    assert_eq!(logged.matches("\"address-limits\"").count(), 3);

    for bad in [
        vec!["--bogus"],
        vec!["--operations"],
        vec!["--isolated-raster", "--isolated-raster"],
        vec!["--operations", &ops, "--operations", &ops],
    ] {
        let mut args = vec!["serve", &fixture.log, &fixture.auth, "127.0.0.1:0"];
        args.extend(bad.iter().copied());
        assert!(!output(&args)?.status.success(), "{bad:?} must refuse");
    }
    let inside = operations(
        &fixture,
        "inside.json",
        &json!({"format":"breditor/relay-operations","formatVersion":1,
            "eventLog":{"path":format!("{}.assets/events.log", fixture.log)}}),
    )?;
    let refused =
        output(&["serve", &fixture.log, &fixture.auth, "127.0.0.1:0", "--operations", &inside])?;
    assert!(!refused.status.success());
    assert!(!Path::new(&format!("{}.assets/events.log", fixture.log)).exists());

    for args in [vec![fixture.log.as_str()], vec![fixture.log.as_str(), ops.as_str()]] {
        let mut command = vec!["asset-retention-report"];
        command.extend(args);
        let report = output(&command)?;
        assert!(report.status.success(), "{}", String::from_utf8_lossy(&report.stderr));
        let report: Value = serde_json::from_slice(&report.stdout)?;
        assert_eq!(report["kind"], "asset-retention");
        // Offline reads are always dry runs, even when the file selects `delete`.
        assert_eq!(report["report"]["mode"], "report");
        // The fixture's base image ID is opaque, so the content-addressed CLI refuses.
        assert_eq!(report["report"]["refusal"], "unresolvedReference");
        assert_eq!(report["report"]["deleted"], json!([]));
    }
    Ok(())
}

/// `GET /health` on `stream`; the status line, or `None` when the connection was closed.
fn health_status(stream: &mut TcpStream) -> Option<String> {
    stream.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
    stream.write_all(b"GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").ok()?;
    let mut buffer = [0_u8; 512];
    let read = stream.read(&mut buffer).ok()?;
    (read > 0).then(|| String::from_utf8_lossy(&buffer[..read]).lines().next().unwrap_or("").into())
}

#[test]
fn serve_applies_operations_limits_through_the_guarded_listener() -> Result {
    let fixture = fixture()?;
    let ops = operations(
        &fixture,
        "limits.json",
        &json!({"format":"breditor/relay-operations","formatVersion":1,
            "limits":{"connectionsPerAddress":1}}),
    )?;
    let mut child = relay()
        .args(["serve", &fixture.log, &fixture.auth, "127.0.0.1:0", "--operations", &ops])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let mut stdout = BufReader::new(child.stdout.take().ok_or("stdout")?);
    let mut line = String::new();
    stdout.read_line(&mut line)?;
    let listening: Value = serde_json::from_str(&line)?;
    let address = listening["address"].as_str().ok_or("address")?.to_owned();
    // At the limit: the one connection the address may hold is served.
    let mut held = TcpStream::connect(&address)?;
    assert_eq!(health_status(&mut held).as_deref(), Some("HTTP/1.1 200 OK"));
    // One past it: closed on accept.
    let mut refused = TcpStream::connect(&address)?;
    assert_eq!(health_status(&mut refused), None);
    // Recovery: closing the held connection frees the slot.
    drop(held);
    let mut recovered = false;
    for _ in 0..100 {
        let mut stream = TcpStream::connect(&address)?;
        if health_status(&mut stream).is_some_and(|status| status.contains(" 200 ")) {
            recovered = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(recovered);
    assert!(Command::new("kill").args(["-INT", &child.id().to_string()]).status()?.success());
    let mut rest = String::new();
    stdout.read_to_string(&mut rest)?;
    assert!(child.wait()?.success());
    let report = rest
        .lines()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .find(|event| event["kind"] == "address-limits")
        .ok_or("address-limits event")?;
    assert_eq!(report["report"]["limits"]["connectionsPerAddress"], json!(1));
    assert_eq!(report["report"]["limits"]["socketByteBurst"], json!(16 * 1024 * 1024));
    assert!(report["report"]["refusals"]["connectionsPerAddress"].as_u64().is_some_and(|n| n >= 1));
    // Out-of-range limits refuse to start; `serve-documents` takes its limits from the document
    // API configuration and refuses them in the operations file.
    let bad = operations(
        &fixture,
        "bad-limits.json",
        &json!({"format":"breditor/relay-operations","formatVersion":1,
            "limits":{"socketByteBurst":1024}}),
    )?;
    let started =
        output(&["serve", &fixture.log, &fixture.auth, "127.0.0.1:0", "--operations", &bad])?;
    assert!(!started.status.success());
    let rooms = fixture.directory.0.join("rooms");
    fs::create_dir(&rooms)?;
    let api = fixture.directory.0.join("api.json");
    fs::write(&api, json!({"format":"breditor/relay-document-api","formatVersion":1}).to_string())?;
    let documents = output(&[
        "serve-documents",
        rooms.to_str().ok_or("rooms path")?,
        &fixture.auth,
        api.to_str().ok_or("API path")?,
        "127.0.0.1:0",
        "--operations",
        &ops,
    ])?;
    assert!(!documents.status.success());
    assert!(String::from_utf8_lossy(&documents.stderr).contains("document API configuration"));
    Ok(())
}

#[test]
fn serve_isolated_edits_opens_the_room_through_its_relay_mirror_and_reports_counters() -> Result {
    let fixture = fixture()?;
    let events = fixture.directory.0.join("edit-events.log");
    let ops = operations(
        &fixture,
        "edit-operations.json",
        &json!({"format":"breditor/relay-operations","formatVersion":1,
            "eventLog":{"path":events,"maxFileBytes":4096,"maxFiles":2}}),
    )?;
    // The relay re-executes itself as the room mirror, which replays the log before listening.
    serve(&fixture, &["--isolated-edits", "--operations", &ops])?;
    serve(&fixture, &["--operations", &ops, "--edit-deadline-millis", "5000", "--isolated-edits"])?;
    let logged = fs::read_to_string(&events)?;
    let stats: Vec<Value> = logged
        .lines()
        .map(serde_json::from_str::<Value>)
        .collect::<std::result::Result<Vec<_>, _>>()?
        .into_iter()
        .filter(|event| event["kind"] == "edit-worker-stats")
        .collect();
    assert_eq!(stats.len(), 2, "{logged}");
    for event in stats {
        assert!(event["stats"]["rehearsed"].as_u64().is_some_and(|n| n >= 1), "{event}");
        assert_eq!(
            (&event["stats"]["timedOut"], &event["stats"]["failed"]),
            (&json!(0), &json!(0))
        );
    }
    for bad in [
        vec!["--isolated-edits", "--isolated-edits"],
        vec!["--edit-deadline-millis", "5000"],
        vec!["--isolated-edits", "--edit-deadline-millis", "50"],
        vec!["--isolated-edits", "--edit-deadline-millis", "soon"],
    ] {
        let mut args = vec!["serve", &fixture.log, &fixture.auth, "127.0.0.1:0"];
        args.extend(bad.iter().copied());
        assert!(!output(&args)?.status.success(), "{bad:?} must refuse");
    }
    Ok(())
}

/// A synchronous TLS `/health` request trusting the test CA; returns the response.
fn tls_health(address: &str) -> Result<String> {
    use rustls::pki_types::{CertificateDer, ServerName, pem::PemObject};
    let fixtures = tls_fixtures::directory();
    let mut roots = rustls::RootCertStore::empty();
    roots.add(CertificateDer::from_pem_file(fixtures.join("ca.pem"))?)?;
    let config = rustls::ClientConfig::builder_with_provider(std::sync::Arc::new(
        rustls::crypto::ring::default_provider(),
    ))
    .with_safe_default_protocol_versions()?
    .with_root_certificates(roots)
    .with_no_client_auth();
    let connection = rustls::ClientConnection::new(
        std::sync::Arc::new(config),
        ServerName::try_from("localhost")?.to_owned(),
    )?;
    let socket = TcpStream::connect(address)?;
    socket.set_read_timeout(Some(Duration::from_secs(5)))?;
    let mut stream = rustls::StreamOwned::new(connection, socket);
    stream.write_all(b"GET /health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")?;
    let mut response = String::new();
    // A TLS peer may close without close_notify after `Connection: close`; keep what was read.
    let _ = stream.read_to_string(&mut response);
    Ok(response)
}

#[test]
fn tls_and_non_loopback_binding_are_explicit() -> Result {
    let fixture = fixture()?;
    let (certificate, key) = (tls_fixtures::fixture("a.pem"), tls_fixtures::fixture("a.key"));
    let (certificate, key) =
        (certificate.to_string_lossy().into_owned(), key.to_string_lossy().into_owned());
    // Refusals: plaintext beyond loopback, TLS beyond loopback without --public, half a TLS pair,
    // --public on loopback, and a key that does not match its certificate.
    let stray = tls_fixtures::fixture("stray.key").to_string_lossy().into_owned();
    for (bind, flags, message) in [
        ("0.0.0.0:0", vec![], "requires TLS"),
        ("0.0.0.0:0", vec!["--public"], "requires TLS"),
        ("[::ffff:127.0.0.1]:0", vec![], "requires TLS"),
        (
            "0.0.0.0:0",
            vec!["--tls-cert", certificate.as_str(), "--tls-key", key.as_str()],
            "explicit --public",
        ),
        ("127.0.0.1:0", vec!["--tls-cert", certificate.as_str()], "must be given together"),
        ("127.0.0.1:0", vec!["--public"], "only for non-loopback"),
        (
            "127.0.0.1:0",
            vec!["--tls-cert", certificate.as_str(), "--tls-key", stray.as_str()],
            "Mismatch",
        ),
    ] {
        let mut args = vec!["serve", fixture.log.as_str(), fixture.auth.as_str(), bind];
        args.extend(flags.iter().copied());
        let refused = output(&args)?;
        let stderr = String::from_utf8_lossy(&refused.stderr);
        assert!(!refused.status.success(), "{bind} {flags:?} must refuse");
        assert!(stderr.contains(message), "{bind} {flags:?}: expected {message:?} in {stderr}");
    }

    for (bind, public) in [("127.0.0.1:0", false), ("0.0.0.0:0", true)] {
        let mut args = vec![
            "serve",
            fixture.log.as_str(),
            fixture.auth.as_str(),
            bind,
            "--tls-cert",
            certificate.as_str(),
            "--tls-key",
            key.as_str(),
        ];
        if public {
            args.push("--public");
        }
        let mut child = relay()
            .args(&args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()?;
        let mut stdout = BufReader::new(child.stdout.take().ok_or("stdout")?);
        let mut line = String::new();
        stdout.read_line(&mut line)?;
        let listening: Value = serde_json::from_str(&line)?;
        assert_eq!(
            (listening["kind"].clone(), listening["tls"].clone(), listening["public"].clone()),
            (json!("listening"), json!(true), json!(public))
        );
        let port = listening["address"]
            .as_str()
            .ok_or("address")?
            .rsplit(':')
            .next()
            .ok_or("port")?
            .to_owned();
        let response = tls_health(&format!("127.0.0.1:{port}"))?;
        assert!(
            response.starts_with("HTTP/1.1 200") && response.ends_with("breditor-relay-v1"),
            "{response}"
        );
        // SIGHUP forces a reload of the same files and reports it.
        assert!(Command::new("kill").args(["-HUP", &child.id().to_string()]).status()?.success());
        line.clear();
        stdout.read_line(&mut line)?;
        let reloaded: Value = serde_json::from_str(&line)?;
        assert_eq!(
            (reloaded["kind"].clone(), reloaded["forced"].clone()),
            (json!("tls-certificate-reloaded"), json!(true))
        );
        assert!(Command::new("kill").args(["-INT", &child.id().to_string()]).status()?.success());
        let mut rest = String::new();
        stdout.read_to_string(&mut rest)?;
        assert!(child.wait()?.success(), "TLS serve on {bind} must exit cleanly on SIGINT");
    }
    Ok(())
}

/// `serve-documents` with `isolation.decode`: the binary re-executes itself as the supervised
/// worker, so an admitted creation succeeds and a refused one keeps its in-process error code.
#[test]
fn serve_documents_isolated_decode_reexecutes_the_relay_as_its_worker() -> Result {
    let fixture = fixture()?;
    let rooms = fixture.directory.0.join("rooms");
    fs::create_dir(&rooms)?;
    let (token, hash) = Authentication::issue_token()?;
    let auth = operations(
        &fixture,
        "document-auth.json",
        &json!({"format":"breditor/relay-auth","formatVersion":1,"origins":["http://127.0.0.1:1"],
            "accounts":[{"principal":"alice","tokenHash":hash}]}),
    )?;
    let api = operations(
        &fixture,
        "document-api.json",
        &json!({"format":"breditor/relay-document-api","formatVersion":1,"creators":["alice"],
            "isolation":{"decode":true,"deadlineMillis":10_000}}),
    )?;
    let mut child = relay()
        .args(["serve-documents", &rooms.to_string_lossy(), &auth, &api, "127.0.0.1:0"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let mut stdout = BufReader::new(child.stdout.take().ok_or("stdout")?);
    let mut line = String::new();
    stdout.read_line(&mut line)?;
    let listening: Value = serde_json::from_str(&line)?;
    let address = listening["address"].as_str().ok_or("address")?.to_owned();
    let configuration: Value =
        serde_json::from_str(&fs::read_to_string(fixture.directory.0.join("profile.json"))?)?;
    let document: Value =
        serde_json::from_str(&fs::read_to_string(fixture.directory.0.join("document.json"))?)?;
    let post = |body: &Value| -> Result<String> {
        let body = body.to_string();
        let mut stream = TcpStream::connect(&address)?;
        stream.set_read_timeout(Some(Duration::from_secs(15)))?;
        write!(
            stream,
            "POST /documents/v1/rooms HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\nauthorization: Bearer {token}\r\nx-breditor-principal: alice\r\ncontent-type: application/json\r\ncontent-length: {}\r\n\r\n{body}",
            body.len()
        )?;
        let mut response = String::new();
        stream.read_to_string(&mut response)?;
        Ok(response)
    };
    let created = post(&json!({"room":"notes","languageVersion":3,"standard":true,
        "configuration":configuration,"document":document}))?;
    let refused = post(&json!({"room":"other","languageVersion":3,"standard":false,
        "configuration":configuration,"document":document}));
    assert!(Command::new("kill").args(["-INT", &child.id().to_string()]).status()?.success());
    assert!(child.wait()?.success());
    let events = stdout.lines().collect::<std::io::Result<Vec<_>>>()?;
    assert_eq!(events.len(), 1, "{events:?}");
    assert_eq!(
        serde_json::from_str::<Value>(&events[0])?,
        json!({"kind":"document-worker-stats","stats":{
            "kind":"workers","isolation":{"decode":true,"deadlineMillis":10_000},
            "create":{"admitted":1,"refused":1,"timedOut":0,"failed":0},
            "inject":{"admitted":0,"refused":0,"timedOut":0,"failed":0},
            "raster":{"admitted":0,"refused":0,"timedOut":0,"failed":0}
        }})
    );
    assert!(created.starts_with("HTTP/1.1 201"), "{created}");
    let refused = refused?;
    assert!(
        refused.starts_with("HTTP/1.1 400") && refused.contains("\"group_rejected\""),
        "{refused}"
    );
    assert!(rooms.join("notes.log").exists() && !rooms.join("other.log").exists());
    Ok(())
}

/// The real `raster-worker-v1` worker admits an upload by default (the seccomp filter on Linux),
/// under the sandbox opt-in (Seatbelt on macOS) and under the development opt-out `0`. A worker
/// given any other value refuses its job with the sandbox exit status, and the CLI refuses such a
/// value at startup. `serve --public` refuses the opt-out.
#[test]
fn sandboxed_raster_worker_admits_uploads_and_bad_opt_ins_are_refused() -> Result {
    use breditor_collab_relay::{assets::asset_id, server::WORKER_SANDBOX_ENV};
    let mut png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(2, 3).write_to(&mut png, image::ImageFormat::Png)?;
    let png = png.into_inner();
    let asset = asset_id(&png);
    let worker = |value: Option<&str>| -> Result<Output> {
        let mut command = relay();
        command.args(["raster-worker-v1", &asset, "image/png"]).env_clear();
        if let Some(value) = value {
            command.env(WORKER_SANDBOX_ENV, value);
        }
        let mut child =
            command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()?;
        // A refusing worker exits before reading, so its closed pipe may refuse the write.
        let _ = child.stdin.take().ok_or("stdin")?.write_all(&png);
        Ok(child.wait_with_output()?)
    };
    for value in [None, Some("1"), Some("0")] {
        let admitted = worker(value)?;
        assert!(
            admitted.status.success(),
            "{value:?}: {}",
            String::from_utf8_lossy(&admitted.stderr)
        );
        let reply: Value = serde_json::from_slice(&admitted.stdout)?;
        assert_eq!(reply["status"], "admitted", "{value:?}: {reply}");
    }
    for value in ["on", ""] {
        let refused = worker(Some(value))?;
        assert!(refused.stdout.is_empty(), "{value:?}");
        // EX_CONFIG: the typed sandbox refusal, not a crash.
        assert_eq!(refused.status.code(), Some(78), "{value:?}");
        assert!(String::from_utf8_lossy(&refused.stderr).contains("refused its job"));
        let startup = relay().arg("token").env(WORKER_SANDBOX_ENV, value).output()?;
        assert!(!startup.status.success() && startup.stdout.is_empty(), "{value:?}");
        assert!(String::from_utf8_lossy(&startup.stderr).contains(WORKER_SANDBOX_ENV));
    }
    for value in ["1", "0"] {
        assert!(relay().arg("token").env(WORKER_SANDBOX_ENV, value).output()?.status.success());
    }
    let public = relay()
        .args(["serve", "unused.log", "unused.json", "0.0.0.0:0", "--public"])
        .env(WORKER_SANDBOX_ENV, "0")
        .output()?;
    let stderr = String::from_utf8_lossy(&public.stderr);
    assert!(!public.status.success() && public.stdout.is_empty(), "{stderr}");
    assert!(stderr.contains(WORKER_SANDBOX_ENV) && stderr.contains("--public"), "{stderr}");
    Ok(())
}

#[test]
fn trusted_proxies_and_their_header_are_explicit_host_settings() -> Result {
    let fixture = fixture()?;
    let base = ["serve", fixture.log.as_str(), fixture.auth.as_str(), "127.0.0.1:0"];
    // Startup refusals: an invalid header name, a malformed network, and a setting given both as
    // a flag and in the environment.
    for (flags, environment, message) in [
        (vec!["--trusted-proxy-header", "x-real-ip"], vec![], "forwarded or x-forwarded-for"),
        (vec!["--trusted-proxies", "10.0.0.0/33"], vec![], "prefix length is out of range"),
        (
            vec![],
            vec![("BREDITOR_RELAY_TRUSTED_PROXY_HEADER", "both")],
            "forwarded or x-forwarded-for",
        ),
        (
            vec!["--trusted-proxies", "127.0.0.1"],
            vec![("BREDITOR_RELAY_TRUSTED_PROXIES", "10.0.0.0/8")],
            "not both",
        ),
        (
            vec!["--trusted-proxy-header", "forwarded"],
            vec![("BREDITOR_RELAY_TRUSTED_PROXY_HEADER", "forwarded")],
            "not both",
        ),
    ] {
        let refused = relay()
            .args(base)
            .args(&flags)
            .envs(environment.iter().copied())
            .stdin(Stdio::null())
            .output()?;
        let stderr = String::from_utf8_lossy(&refused.stderr);
        assert!(!refused.status.success(), "{flags:?} {environment:?} must refuse");
        assert!(stderr.contains(message), "{flags:?}: expected {message:?} in {stderr}");
    }
    // Accepted: the listening event names the network count and the header read.
    let listening = serve(
        &fixture,
        &["--trusted-proxies", "127.0.0.1/32,::1/128", "--trusted-proxy-header", "Forwarded"],
    )?;
    assert_eq!(listening["trustedProxies"], json!(2), "{listening}");
    assert_eq!(listening["trustedProxyHeader"], json!("forwarded"), "{listening}");
    let listening = serve(&fixture, &["--trusted-proxies", "127.0.0.1"])?;
    assert_eq!(listening["trustedProxyHeader"], json!("x-forwarded-for"), "{listening}");
    // Without trusted proxies the listening event is unchanged.
    let listening = serve(&fixture, &[])?;
    assert!(listening.get("trustedProxies").is_none(), "{listening}");
    assert!(listening.get("trustedProxyHeader").is_none(), "{listening}");
    Ok(())
}

/// `GET path` over plain HTTP/1.1: `(head, body)`.
fn http_get(address: &str, path: &str) -> Result<(String, String)> {
    let mut stream = TcpStream::connect(address)?;
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;
    write!(stream, "GET {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")?;
    let mut response = String::new();
    stream.read_to_string(&mut response)?;
    let (head, body) = response.split_once("\r\n\r\n").ok_or("response head")?;
    Ok((head.to_owned(), body.to_owned()))
}

/// Start `args`, scrape `/metrics` from the reported metrics address, then stop it with SIGINT.
fn scrape(args: &[&str]) -> Result<(Value, String, String)> {
    let mut child = relay()
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let mut stdout = BufReader::new(child.stdout.take().ok_or("stdout")?);
    let mut line = String::new();
    stdout.read_line(&mut line)?;
    let listening: Value = serde_json::from_str(&line)?;
    let metrics = listening["metrics"].as_str().ok_or("metrics address")?.to_owned();
    let (head, body) = http_get(&metrics, "/metrics")?;
    let (missing, _) = http_get(&metrics, "/health")?;
    assert!(missing.starts_with("HTTP/1.1 404"), "{missing}");
    // The client listener does not serve metrics.
    let (client, _) = http_get(listening["address"].as_str().ok_or("address")?, "/metrics")?;
    assert!(client.starts_with("HTTP/1.1 404"), "{client}");
    assert!(Command::new("kill").args(["-INT", &child.id().to_string()]).status()?.success());
    let mut rest = String::new();
    stdout.read_to_string(&mut rest)?;
    assert!(child.wait()?.success());
    Ok((listening, head, body))
}

fn check_metrics_response(head: &str, body: &str) -> Result<metrics_exposition::Exposition> {
    assert!(head.starts_with("HTTP/1.1 200"), "{head}");
    let lower = head.to_ascii_lowercase();
    assert!(lower.contains("content-type: text/plain; version=0.0.4; charset=utf-8"), "{head}");
    assert!(lower.contains("cache-control: no-store"), "{head}");
    let parsed = metrics_exposition::parse(body)?;
    assert!(parsed.samples.iter().all(|s| s.name.starts_with("breditor_relay_")), "{body}");
    // Principals, room names and file paths never appear, as labels or anywhere else.
    for value in parsed.label_values() {
        assert!(!["owner", "room"].contains(&value.as_str()), "{value}: {body}");
        assert!(!value.contains('/') && !value.contains("127.0.0.1"), "{value}: {body}");
    }
    for line in body.lines().filter(|line| !line.starts_with('#')) {
        assert!(!line.contains("owner") && !line.contains("room.log"), "{line}");
    }
    Ok(parsed)
}

#[test]
fn metrics_are_off_by_default_and_opt_in_on_their_own_loopback_listener() -> Result {
    let fixture = fixture()?;
    // Off by default: no metrics address and no metrics listener.
    let listening = serve(&fixture, &[])?;
    assert!(listening.get("metrics").is_none(), "{listening}");

    let (listening, head, body) = scrape(&[
        "serve",
        &fixture.log,
        &fixture.auth,
        "127.0.0.1:0",
        "--metrics-listen",
        "127.0.0.1:0",
    ])?;
    assert_ne!(listening["metrics"], listening["address"]);
    let parsed = check_metrics_response(&head, &body)?;
    let version = env!("CARGO_PKG_VERSION");
    assert_eq!(parsed.value("breditor_relay_build_info", &[("version", version)]), Some(1.0));
    assert!(parsed.value("breditor_relay_process_start_time_seconds", &[]) > Some(1.6e9));
    assert_eq!(parsed.value("breditor_relay_rooms_loaded", &[]), Some(1.0));
    assert_eq!(parsed.value("breditor_relay_rooms_max", &[]), Some(1.0));
    // The fixture room is an original single-file log of at most 4,096 records.
    let remaining = parsed.value("breditor_relay_room_log_records_remaining_min", &[]);
    assert!(remaining.is_some_and(|left| left > 4000.0 && left < 4096.0), "{body}");
    let bytes = f64::from(u32::try_from(fs::metadata(&fixture.log)?.len())?);
    assert_eq!(parsed.value("breditor_relay_room_log_retained_bytes", &[]), Some(bytes));
    assert_eq!(parsed.value("breditor_relay_room_log_retained_bytes_max", &[]), Some(bytes));
    assert_eq!(parsed.value("breditor_relay_websockets_open", &[]), Some(0.0));
    assert!(parsed.value("breditor_relay_connections_open", &[]).is_some());
    for reason in ["connections_per_address", "authentication_failures", "socket_bytes"] {
        assert_eq!(
            parsed.value("breditor_relay_address_refusals_total", &[("reason", reason)]),
            Some(0.0),
            "{reason}: {body}"
        );
    }
    assert_eq!(parsed.types["breditor_relay_address_refusals_total"], "counter");
    assert!(parsed.value("breditor_relay_quota_refusals_total", &[("quota", "rooms")]).is_none());

    // The document server reports its rooms and tenant quota counters.
    let rooms = fixture.directory.0.join("rooms");
    fs::create_dir(&rooms)?;
    fs::copy(&fixture.log, rooms.join("room.log"))?;
    let api = fixture.directory.0.join("api.json");
    fs::write(&api, json!({"format":"breditor/relay-document-api","formatVersion":1}).to_string())?;
    let (_, head, body) = scrape(&[
        "serve-documents",
        rooms.to_str().ok_or("rooms path")?,
        &fixture.auth,
        api.to_str().ok_or("API path")?,
        "127.0.0.1:0",
        "--metrics-listen",
        "127.0.0.1:0",
    ])?;
    let parsed = check_metrics_response(&head, &body)?;
    assert_eq!(parsed.value("breditor_relay_rooms_loaded", &[]), Some(1.0));
    assert_eq!(parsed.value("breditor_relay_rooms_max", &[]), Some(64.0), "{body}");
    assert_eq!(
        parsed.value("breditor_relay_quota_refusals_total", &[("quota", "worker_failures")]),
        Some(0.0)
    );
    assert_eq!(parsed.value("breditor_relay_worker_failures_charged_total", &[]), Some(0.0));

    // A non-loopback metrics address needs its own explicit opt-in; the opt-in needs an address.
    for (flags, message) in [
        (vec!["--metrics-listen", "0.0.0.0:0"], "requires --metrics-public"),
        (vec!["--metrics-listen", "127.0.0.1:0", "--metrics-public"], "only for non-loopback"),
        (vec!["--metrics-public"], "requires --metrics-listen"),
    ] {
        let mut args = vec!["serve", fixture.log.as_str(), fixture.auth.as_str(), "127.0.0.1:0"];
        args.extend(flags.iter().copied());
        let refused = output(&args)?;
        let stderr = String::from_utf8_lossy(&refused.stderr);
        assert!(!refused.status.success(), "{flags:?} must refuse");
        assert!(stderr.contains(message), "{flags:?}: expected {message:?} in {stderr}");
    }
    Ok(())
}
