//! TLS for the reference relay: rustls with the ring provider, a reloadable certificate, and an
//! axum listener whose handshakes run off the accept loop. See `docs/RELAY_TLS.md`.

use std::{
    fs, io,
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::{Arc, RwLock},
    time::{Duration, SystemTime},
};

use rustls::{
    ServerConfig,
    crypto::CryptoProvider,
    pki_types::{CertificateDer, PrivateKeyDer, pem::PemObject},
    server::{ClientHello, ResolvesServerCert},
    sign::CertifiedKey,
};
use tokio::{net::TcpListener, sync::mpsc};
use tokio_rustls::{TlsAcceptor, server::TlsStream};

/// Largest certificate chain or private key file read from disk.
pub const MAX_TLS_PEM_BYTES: u64 = 256 * 1024;
/// A client must finish its TLS handshake within this time or the connection is dropped.
pub const TLS_HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
/// Completed handshakes waiting for the server to take them.
const ACCEPTED_BACKLOG: usize = 64;

/// Why a certificate pair could not be loaded. The previously loaded pair, if any, stays in use.
#[derive(Debug, thiserror::Error)]
pub enum TlsError {
    /// A certificate or key file could not be read, or exceeds [`MAX_TLS_PEM_BYTES`].
    #[error("TLS {which} file is unreadable or too large: {path}")]
    File {
        /// `certificate` or `key`.
        which: &'static str,
        /// The configured path.
        path: String,
    },
    /// The certificate file holds no PEM certificate, or one does not parse.
    #[error("TLS certificate file has no valid PEM certificate chain")]
    Certificate,
    /// The key file holds no supported PEM private key.
    #[error("TLS key file has no supported PEM private key")]
    Key,
    /// The private key does not belong to the first certificate, or rustls refused the pair.
    #[error("TLS certificate and key do not match: {0}")]
    Mismatch(String),
}

/// A certificate chain and key loaded from two PEM files, swappable while the server runs.
#[derive(Debug)]
pub struct TlsCertificates {
    certificate: PathBuf,
    key: PathBuf,
    current: RwLock<(Arc<CertifiedKey>, Option<SystemTime>)>,
}

fn read_bounded(path: &Path, which: &'static str) -> Result<Vec<u8>, TlsError> {
    let error = || TlsError::File { which, path: path.display().to_string() };
    let metadata = fs::metadata(path).map_err(|_| error())?;
    if !metadata.is_file() || metadata.len() > MAX_TLS_PEM_BYTES {
        return Err(error());
    }
    fs::read(path).map_err(|_| error())
}

fn modified(certificate: &Path, key: &Path) -> Option<SystemTime> {
    let time = |path: &Path| fs::metadata(path).and_then(|metadata| metadata.modified()).ok();
    Some(time(certificate)?.max(time(key)?))
}

fn provider() -> Arc<CryptoProvider> {
    Arc::new(rustls::crypto::ring::default_provider())
}

fn load(certificate: &Path, key: &Path) -> Result<Arc<CertifiedKey>, TlsError> {
    let chain = CertificateDer::pem_slice_iter(&read_bounded(certificate, "certificate")?)
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| TlsError::Certificate)?;
    if chain.is_empty() {
        return Err(TlsError::Certificate);
    }
    let key =
        PrivateKeyDer::from_pem_slice(&read_bounded(key, "key")?).map_err(|_| TlsError::Key)?;
    let certified = CertifiedKey::from_der(chain, key, &provider())
        .map_err(|error| TlsError::Mismatch(error.to_string()))?;
    // `from_der` tolerates keys whose consistency it cannot check; the relay requires a match.
    certified.keys_match().map_err(|error| TlsError::Mismatch(error.to_string()))?;
    Ok(Arc::new(certified))
}

impl TlsCertificates {
    /// Load the PEM certificate chain (end-entity first) and its PEM private key.
    ///
    /// # Errors
    /// Refuses unreadable or oversized files, a missing chain or key, and a key that does not
    /// belong to the end-entity certificate.
    pub fn load(
        certificate: impl Into<PathBuf>,
        key: impl Into<PathBuf>,
    ) -> Result<Arc<Self>, TlsError> {
        let (certificate, key) = (certificate.into(), key.into());
        let loaded = load(&certificate, &key)?;
        let stamp = modified(&certificate, &key);
        Ok(Arc::new(Self { certificate, key, current: RwLock::new((loaded, stamp)) }))
    }

    /// Load the files again and use the new pair for new handshakes. Established connections keep
    /// their session. On failure the current pair stays in use and the error is returned.
    ///
    /// # Errors
    /// The same refusals as [`TlsCertificates::load`].
    pub fn reload(&self) -> Result<(), TlsError> {
        let loaded = load(&self.certificate, &self.key)?;
        let stamp = modified(&self.certificate, &self.key);
        if let Ok(mut current) = self.current.write() {
            *current = (loaded, stamp);
        }
        Ok(())
    }

    /// Reload only when either file's modification time changed since the last load.
    /// Returns `Ok(true)` when a new pair was loaded.
    ///
    /// # Errors
    /// The same refusals as [`TlsCertificates::load`]; the current pair stays in use.
    pub fn reload_if_changed(&self) -> Result<bool, TlsError> {
        let stamp = modified(&self.certificate, &self.key);
        let unchanged = self.current.read().is_ok_and(|current| current.1 == stamp);
        if unchanged {
            return Ok(false);
        }
        self.reload().map(|()| true)
    }

    /// The pair new handshakes currently use.
    #[must_use]
    pub fn current(&self) -> Arc<CertifiedKey> {
        match self.current.read() {
            Ok(current) => current.0.clone(),
            Err(poisoned) => poisoned.into_inner().0.clone(),
        }
    }

    /// A rustls server configuration (TLS 1.2 and 1.3, HTTP/1.1 ALPN) resolving to this pair.
    ///
    /// # Errors
    /// Only if the ring provider rejects its own default protocol versions.
    pub fn server_config(self: &Arc<Self>) -> Result<Arc<ServerConfig>, rustls::Error> {
        let mut config = ServerConfig::builder_with_provider(provider())
            .with_safe_default_protocol_versions()?
            .with_no_client_auth()
            .with_cert_resolver(Arc::new(Resolver(self.clone())));
        config.alpn_protocols = vec![b"http/1.1".to_vec()];
        Ok(Arc::new(config))
    }
}

#[derive(Debug)]
struct Resolver(Arc<TlsCertificates>);
impl ResolvesServerCert for Resolver {
    fn resolve(&self, _hello: ClientHello<'_>) -> Option<Arc<CertifiedKey>> {
        Some(self.0.current())
    }
}

/// An axum listener that serves TLS. Handshakes run in their own tasks with
/// [`TLS_HANDSHAKE_TIMEOUT`], so a slow or silent client never blocks other connections.
#[derive(Debug)]
pub struct TlsListener {
    local: SocketAddr,
    accepted: mpsc::Receiver<(TlsStream<tokio::net::TcpStream>, SocketAddr)>,
    accept_loop: tokio::task::JoinHandle<()>,
}

impl TlsListener {
    /// Wrap a bound TCP listener.
    ///
    /// # Errors
    /// Returns the listener's address error.
    pub fn new(listener: TcpListener, config: Arc<ServerConfig>) -> io::Result<Self> {
        let local = listener.local_addr()?;
        let acceptor = TlsAcceptor::from(config);
        let (sender, accepted) = mpsc::channel(ACCEPTED_BACKLOG);
        let accept_loop = tokio::spawn(async move {
            loop {
                let Ok((stream, peer)) = listener.accept().await else {
                    // Transient accept errors (descriptor limits) back off briefly, as axum does.
                    tokio::time::sleep(Duration::from_millis(50)).await;
                    continue;
                };
                let (acceptor, sender) = (acceptor.clone(), sender.clone());
                tokio::spawn(async move {
                    if let Ok(Ok(stream)) =
                        tokio::time::timeout(TLS_HANDSHAKE_TIMEOUT, acceptor.accept(stream)).await
                    {
                        let _ = sender.send((stream, peer)).await;
                    }
                });
            }
        });
        Ok(Self { local, accepted, accept_loop })
    }
}

impl Drop for TlsListener {
    fn drop(&mut self) {
        self.accept_loop.abort();
    }
}

impl axum::serve::Listener for TlsListener {
    type Io = TlsStream<tokio::net::TcpStream>;
    type Addr = SocketAddr;

    async fn accept(&mut self) -> (Self::Io, Self::Addr) {
        match self.accepted.recv().await {
            Some(accepted) => accepted,
            // The accept loop only ends when the listener is dropped; never resolve after that.
            None => std::future::pending().await,
        }
    }

    fn local_addr(&self) -> io::Result<Self::Addr> {
        Ok(self.local)
    }
}

/// Where the relay may listen. Plaintext is loopback only; any other address needs TLS and the
/// explicit `--public` flag, so a mistyped address never exposes tokens in the clear.
///
/// # Errors
/// Names the missing requirement.
pub fn check_bind(address: SocketAddr, tls: bool, public: bool) -> Result<(), &'static str> {
    match (address.ip().is_loopback(), tls, public) {
        (true, _, false) | (false, true, true) => Ok(()),
        (true, _, true) => Err("--public is only for non-loopback addresses"),
        (false, false, _) => Err("a non-loopback address requires TLS (--tls-cert and --tls-key)"),
        (false, true, false) => Err("a non-loopback address requires the explicit --public flag"),
    }
}

#[cfg(test)]
mod tests {
    use super::check_bind;

    #[test]
    fn plaintext_stays_on_loopback_and_public_binds_need_tls_and_the_flag() {
        let loopback = "127.0.0.1:0".parse().unwrap_or_else(|_| unreachable!());
        let v6 = "[::1]:0".parse().unwrap_or_else(|_| unreachable!());
        let any = "0.0.0.0:8443".parse().unwrap_or_else(|_| unreachable!());
        assert_eq!(check_bind(loopback, false, false), Ok(()));
        assert_eq!(check_bind(loopback, true, false), Ok(()));
        assert_eq!(check_bind(v6, false, false), Ok(()));
        assert!(check_bind(loopback, true, true).is_err());
        assert!(check_bind(any, false, false).is_err());
        assert!(check_bind(any, false, true).is_err());
        assert!(check_bind(any, true, false).is_err());
        assert_eq!(check_bind(any, true, true), Ok(()));
    }
}
