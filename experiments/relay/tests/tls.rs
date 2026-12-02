//! Relay TLS: certificate loading refusals, serving through `TlsListener`, reload (forced, on
//! change, and failed reloads keeping the current pair), and a silent client not blocking others.
//! Certificates are generated per test process by `tls_fixtures` (test-only; nothing committed).
#![cfg(feature = "server")]
mod tls_fixtures;
use axum::{Router, routing::get};
use breditor_collab_relay::server::{TlsCertificates, TlsError, TlsListener};
use rustls::{
    ClientConfig, RootCertStore,
    pki_types::{CertificateDer, ServerName, pem::PemObject},
};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, SystemTime},
};
use tls_fixtures::fixture;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio_rustls::TlsConnector;

type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;
/// A refused certificate/key pair and the refusal it must produce.
type Refusal = (PathBuf, PathBuf, fn(&TlsError) -> bool);

struct Directory(PathBuf);
impl Drop for Directory {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn scratch(label: &str) -> Result<Directory> {
    let path =
        std::env::temp_dir().join(format!("breditor-relay-tls-{label}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&path);
    fs::create_dir_all(&path)?;
    Ok(Directory(path))
}
/// Copy a fixture pair into place and move both files' modification time forward, so a change
/// is seen even within the file system's timestamp resolution.
fn install(directory: &Path, pair: &str, key: &str, age: u64) -> Result<(PathBuf, PathBuf)> {
    let (certificate, private) = (directory.join("relay.pem"), directory.join("relay.key"));
    fs::copy(fixture(&format!("{pair}.pem")), &certificate)?;
    fs::copy(fixture(&format!("{key}.key")), &private)?;
    let time = SystemTime::UNIX_EPOCH + Duration::from_secs(1_700_000_000 + age);
    for path in [&certificate, &private] {
        fs::File::options().write(true).open(path)?.set_modified(time)?;
    }
    Ok((certificate, private))
}

fn connector() -> Result<TlsConnector> {
    let mut roots = RootCertStore::empty();
    roots.add(CertificateDer::from_pem_file(fixture("ca.pem"))?)?;
    let config =
        ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
            .with_safe_default_protocol_versions()?
            .with_root_certificates(roots)
            .with_no_client_auth();
    Ok(TlsConnector::from(Arc::new(config)))
}

async fn serve(
    certificates: &Arc<TlsCertificates>,
) -> Result<(std::net::SocketAddr, tokio::task::JoinHandle<()>)> {
    let tcp = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
    let listener = TlsListener::new(tcp, certificates.server_config()?)?;
    let address = axum::serve::Listener::local_addr(&listener)?;
    let router = Router::new().route("/health", get(|| async { "breditor-relay-v1" }));
    let task = tokio::spawn(async move {
        let _ = axum::serve(listener, router).await;
    });
    Ok((address, task))
}

/// Request `/health` over TLS and return the response body and the server's end-entity certificate.
async fn health(address: std::net::SocketAddr) -> Result<(String, Vec<u8>)> {
    let tcp = tokio::net::TcpStream::connect(address).await?;
    let mut tls = connector()?.connect(ServerName::try_from("localhost")?, tcp).await?;
    let presented = tls
        .get_ref()
        .1
        .peer_certificates()
        .and_then(|chain| chain.first())
        .ok_or("no certificate")?
        .to_vec();
    tls.write_all(b"GET /health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n").await?;
    let mut response = String::new();
    tls.read_to_string(&mut response).await?;
    Ok((response, presented))
}

fn der(name: &str) -> Result<Vec<u8>> {
    Ok(CertificateDer::from_pem_file(fixture(name))?.to_vec())
}

#[test]
fn certificate_files_are_refused_unless_a_matching_bounded_pair() -> Result {
    assert!(TlsCertificates::load(fixture("a.pem"), fixture("a.key")).is_ok());
    let directory = scratch("refusals")?;
    let empty = directory.0.join("empty.pem");
    fs::write(&empty, "")?;
    let oversized = directory.0.join("big.pem");
    fs::write(&oversized, vec![b'x'; 300 * 1024])?;
    let cases: [Refusal; 5] = [
        (fixture("a.pem"), fixture("stray.key"), |e| matches!(e, TlsError::Mismatch(_))),
        (fixture("a.pem"), fixture("b.key"), |e| matches!(e, TlsError::Mismatch(_))),
        (empty.clone(), fixture("a.key"), |e| matches!(e, TlsError::Certificate)),
        (fixture("a.pem"), empty, |e| matches!(e, TlsError::Key)),
        (oversized, fixture("a.key"), |e| matches!(e, TlsError::File { .. })),
    ];
    for (certificate, key, expected) in cases {
        let error =
            TlsCertificates::load(&certificate, &key).err().ok_or("loaded a refused pair")?;
        assert!(expected(&error), "{certificate:?} {key:?}: {error}");
    }
    assert!(matches!(
        TlsCertificates::load(directory.0.join("missing.pem"), fixture("a.key")),
        Err(TlsError::File { .. })
    ));
    Ok(())
}

#[tokio::test]
async fn serves_health_over_tls_with_the_loaded_certificate() -> Result {
    let certificates = TlsCertificates::load(fixture("a.pem"), fixture("a.key"))?;
    let (address, task) = serve(&certificates).await?;
    let (response, presented) = health(address).await?;
    assert!(
        response.starts_with("HTTP/1.1 200") && response.ends_with("breditor-relay-v1"),
        "{response}"
    );
    assert_eq!(presented, der("a.pem")?);
    // A plaintext request to the TLS port gets no HTTP response.
    let mut plain = tokio::net::TcpStream::connect(address).await?;
    plain.write_all(b"GET /health HTTP/1.1\r\nHost: localhost\r\n\r\n").await?;
    let mut buffer = Vec::new();
    let _ = tokio::time::timeout(Duration::from_secs(2), plain.read_to_end(&mut buffer)).await;
    assert!(!String::from_utf8_lossy(&buffer).contains("breditor-relay-v1"));
    task.abort();
    Ok(())
}

#[tokio::test]
async fn reload_switches_new_handshakes_and_a_failed_reload_keeps_the_current_pair() -> Result {
    let directory = scratch("reload")?;
    let (certificate, key) = install(&directory.0, "a", "a", 0)?;
    let certificates = TlsCertificates::load(&certificate, &key)?;
    let (address, task) = serve(&certificates).await?;
    assert_eq!(health(address).await?.1, der("a.pem")?);
    assert!(!certificates.reload_if_changed()?, "unchanged files must not reload");

    // A changed pair is picked up by the next handshake.
    install(&directory.0, "b", "b", 10)?;
    assert!(certificates.reload_if_changed()?);
    assert_eq!(health(address).await?.1, der("b.pem")?);

    // A broken replacement (key from another pair) is refused and B keeps serving.
    install(&directory.0, "a", "b", 20)?;
    assert!(matches!(certificates.reload_if_changed(), Err(TlsError::Mismatch(_))));
    assert!(matches!(certificates.reload(), Err(TlsError::Mismatch(_))));
    assert_eq!(health(address).await?.1, der("b.pem")?);

    // A forced reload (SIGHUP) of a good pair switches back.
    install(&directory.0, "a", "a", 30)?;
    certificates.reload()?;
    assert_eq!(health(address).await?.1, der("a.pem")?);
    task.abort();
    Ok(())
}

#[tokio::test]
async fn a_silent_client_does_not_block_other_handshakes() -> Result {
    let certificates = TlsCertificates::load(fixture("a.pem"), fixture("a.key"))?;
    let (address, task) = serve(&certificates).await?;
    // Connect and send nothing: its handshake waits in its own task.
    let _silent = tokio::net::TcpStream::connect(address).await?;
    let (response, _) = tokio::time::timeout(Duration::from_secs(3), health(address)).await??;
    assert!(response.ends_with("breditor-relay-v1"));
    task.abort();
    Ok(())
}
