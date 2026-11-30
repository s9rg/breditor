//! Run the actual relay binary: original `serve` arguments, the optional operations file, flag
//! order, refusals, and the offline `asset-retention-report` dry run.
#![cfg(all(feature = "server", unix))]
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
    assert!(child.wait()?.success(), "serve {flags:?} must exit cleanly on SIGINT");
    let isolated = flags.contains(&"--isolated-raster");
    let with_log = flags.contains(&"--operations");
    // Without an event log, the shutdown stats stay on stdout; with one, they go to the log.
    assert_eq!(rest.contains("raster-worker-stats"), isolated && !with_log, "{flags:?}: {rest}");
    Ok(listening)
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
    assert_eq!(kinds, [json!("listening")]);
    // Flags are accepted in either order.
    serve(&fixture, &["--operations", &ops, "--isolated-raster"])?;
    serve(&fixture, &["--isolated-raster", "--operations", &ops])?;
    // Two more listening lines plus each isolated run's shutdown stats.
    let logged = fs::read_to_string(&events)?;
    assert_eq!(logged.lines().count(), 5);
    assert_eq!(logged.matches("\"raster-worker-stats\"").count(), 2);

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
