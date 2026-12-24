//! TLS for the reference relay: rustls with the ring provider, a reloadable certificate, and an
//! axum listener whose handshakes run off the accept loop. See `docs/RELAY_TLS.md`.

use std::{
    fs, io,
    net::SocketAddr,
    path::{Path, PathBuf},
    pin::Pin,
    sync::{Arc, PoisonError, RwLock},
    task::{Context, Poll},
    time::{Duration, SystemTime},
};

use rustls::{
    ServerConfig,
    crypto::CryptoProvider,
    pki_types::{CertificateDer, PrivateKeyDer, pem::PemObject},
    server::{ClientHello, ResolvesServerCert},
    sign::CertifiedKey,
};
use tokio::{
    io::{AsyncRead, AsyncWrite, ReadBuf},
    net::TcpListener,
    sync::{OwnedSemaphorePermit, Semaphore, mpsc},
};
use tokio_rustls::{TlsAcceptor, server::TlsStream};

/// Largest certificate chain or private key file read from disk.
pub const MAX_TLS_PEM_BYTES: u64 = 256 * 1024;
/// A client must finish its TLS handshake within this time or the connection is dropped.
pub const TLS_HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
/// Default cap on open TLS connections, handshaking or established. At the cap the relay stops
/// accepting (the kernel backlog holds new clients) until a connection closes.
pub const MAX_TLS_CONNECTIONS: usize = 1024;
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
    /// The private key file is readable by every user (Unix mode `o+r`).
    #[error("TLS key file must not be world-readable: {0}")]
    KeyPermissions(String),
}

/// A certificate chain and key loaded from two PEM files, swappable while the server runs.
#[derive(Debug)]
pub struct TlsCertificates {
    certificate: PathBuf,
    key: PathBuf,
    current: RwLock<(Arc<CertifiedKey>, Stamp)>,
}

/// Each file's modification time and length, compared exactly (never just the newest time), so
/// a key whose time moves backwards while the certificate stays newest still counts as a change.
type Stamp = [Option<(SystemTime, u64)>; 2];

fn read_bounded(path: &Path, which: &'static str) -> Result<Vec<u8>, TlsError> {
    let error = || TlsError::File { which, path: path.display().to_string() };
    let metadata = fs::metadata(path).map_err(|_| error())?;
    if !metadata.is_file() || metadata.len() > MAX_TLS_PEM_BYTES {
        return Err(error());
    }
    fs::read(path).map_err(|_| error())
}

fn stamp(certificate: &Path, key: &Path) -> Stamp {
    let of =
        |path: &Path| fs::metadata(path).ok().and_then(|m| Some((m.modified().ok()?, m.len())));
    [of(certificate), of(key)]
}

#[cfg(unix)]
fn check_key_permissions(key: &Path) -> Result<(), TlsError> {
    use std::os::unix::fs::PermissionsExt;
    // Group-readable keys are normal (e.g. 0640 with a service group); world-readable ones are not.
    match fs::metadata(key) {
        Ok(metadata) if metadata.permissions().mode() & 0o004 != 0 => {
            Err(TlsError::KeyPermissions(key.display().to_string()))
        }
        _ => Ok(()),
    }
}
#[cfg(not(unix))]
fn check_key_permissions(_key: &Path) -> Result<(), TlsError> {
    Ok(())
}

fn provider() -> Arc<CryptoProvider> {
    Arc::new(rustls::crypto::ring::default_provider())
}

fn load(certificate: &Path, key: &Path) -> Result<Arc<CertifiedKey>, TlsError> {
    check_key_permissions(key)?;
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
        // Stamp before reading: a replacement during the read is then seen as a later change.
        let stamp = stamp(&certificate, &key);
        let loaded = load(&certificate, &key)?;
        Ok(Arc::new(Self { certificate, key, current: RwLock::new((loaded, stamp)) }))
    }

    /// Load the files again and use the new pair for new handshakes. Established connections keep
    /// their session. On failure the current pair stays in use and the error is returned.
    ///
    /// # Errors
    /// The same refusals as [`TlsCertificates::load`].
    pub fn reload(&self) -> Result<(), TlsError> {
        let stamp = stamp(&self.certificate, &self.key);
        let loaded = load(&self.certificate, &self.key)?;
        *self.current.write().unwrap_or_else(PoisonError::into_inner) = (loaded, stamp);
        Ok(())
    }

    /// Reload only when either file's modification time changed since the last load.
    /// Returns `Ok(true)` when a new pair was loaded.
    ///
    /// # Errors
    /// The same refusals as [`TlsCertificates::load`]; the current pair stays in use.
    pub fn reload_if_changed(&self) -> Result<bool, TlsError> {
        let stamp = stamp(&self.certificate, &self.key);
        let unchanged = self.current.read().unwrap_or_else(PoisonError::into_inner).1 == stamp;
        if unchanged {
            return Ok(false);
        }
        self.reload().map(|()| true)
    }

    /// The pair new handshakes currently use.
    #[must_use]
    pub fn current(&self) -> Arc<CertifiedKey> {
        self.current.read().unwrap_or_else(PoisonError::into_inner).0.clone()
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

/// A TLS connection that holds its connection-cap permit (and, behind a document server's
/// guarded TLS listener, its per-address slot) until it is dropped.
#[derive(Debug)]
pub struct TlsConnection {
    stream: TlsStream<tokio::net::TcpStream>,
    _permit: OwnedSemaphorePermit,
    _address: Option<super::abuse::AddressSlot>,
}
impl TlsConnection {
    /// The rustls server session, for tests and diagnostics.
    #[must_use]
    pub fn session(&self) -> &rustls::ServerConnection {
        self.stream.get_ref().1
    }
}
impl AsyncRead for TlsConnection {
    fn poll_read(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        Pin::new(&mut self.get_mut().stream).poll_read(cx, buf)
    }
}
impl AsyncWrite for TlsConnection {
    fn poll_write(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<io::Result<usize>> {
        Pin::new(&mut self.get_mut().stream).poll_write(cx, buf)
    }
    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.get_mut().stream).poll_flush(cx)
    }
    fn poll_shutdown(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.get_mut().stream).poll_shutdown(cx)
    }
    fn poll_write_vectored(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        bufs: &[io::IoSlice<'_>],
    ) -> Poll<io::Result<usize>> {
        Pin::new(&mut self.get_mut().stream).poll_write_vectored(cx, bufs)
    }
    fn is_write_vectored(&self) -> bool {
        self.stream.is_write_vectored()
    }
}

/// An axum listener that serves TLS. Handshakes run in their own tasks with a deadline, so a slow
/// or silent client never blocks other connections, and at most `max_connections` sockets
/// (handshaking or established) are open: at the cap the relay stops accepting until one closes.
#[derive(Debug)]
pub struct TlsListener {
    local: SocketAddr,
    accepted: mpsc::Receiver<(TlsConnection, SocketAddr)>,
    accept_loop: tokio::task::JoinHandle<()>,
}

impl TlsListener {
    /// Wrap a bound TCP listener with [`TLS_HANDSHAKE_TIMEOUT`] and [`MAX_TLS_CONNECTIONS`].
    ///
    /// # Errors
    /// Returns the listener's address error.
    pub fn new(listener: TcpListener, config: Arc<ServerConfig>) -> io::Result<Self> {
        Self::with_limits(listener, config, TLS_HANDSHAKE_TIMEOUT, MAX_TLS_CONNECTIONS)
    }

    /// Wrap a bound TCP listener with an explicit handshake deadline and connection cap.
    ///
    /// # Errors
    /// Returns the listener's address error.
    pub fn with_limits(
        listener: TcpListener,
        config: Arc<ServerConfig>,
        handshake_timeout: Duration,
        max_connections: usize,
    ) -> io::Result<Self> {
        Self::spawn(listener, config, handshake_timeout, max_connections, None)
    }

    /// [`MAX_TLS_CONNECTIONS`] with a document server's per-address limits applied before each
    /// handshake: a client whose address group is at `connectionsPerAddress` or
    /// `tlsHandshakesPerAddress` is closed on accept, and the handshake deadline is
    /// `tlsHandshakeTimeoutMillis`. The slot then stays with the connection.
    pub(super) fn with_address_guard(
        listener: TcpListener,
        config: Arc<ServerConfig>,
        guard: Arc<super::abuse::AddressGuard>,
    ) -> io::Result<Self> {
        let timeout = guard.tls_handshake_timeout();
        Self::spawn(listener, config, timeout, MAX_TLS_CONNECTIONS, Some(guard))
    }

    fn spawn(
        listener: TcpListener,
        config: Arc<ServerConfig>,
        handshake_timeout: Duration,
        max_connections: usize,
        guard: Option<Arc<super::abuse::AddressGuard>>,
    ) -> io::Result<Self> {
        let local = listener.local_addr()?;
        let acceptor = TlsAcceptor::from(config);
        let (sender, accepted) = mpsc::channel(ACCEPTED_BACKLOG);
        let slots = Arc::new(Semaphore::new(max_connections.max(1)));
        let accept_loop = tokio::spawn(async move {
            loop {
                // Wait for a free slot before accepting, so the cap bounds sockets and tasks.
                let Ok(permit) = slots.clone().acquire_owned().await else { return };
                let Ok((stream, peer)) = listener.accept().await else {
                    // Transient accept errors (descriptor limits) back off briefly, as axum does.
                    drop(permit);
                    tokio::time::sleep(Duration::from_millis(50)).await;
                    continue;
                };
                // Per-address limits before any handshake work: refused clients are closed now.
                let (address, handshake) = match &guard {
                    Some(guard) => match guard.enter_handshake(peer) {
                        // A trusted proxy takes neither slot (its requests take their clients').
                        Some((address, handshake)) => (address, handshake),
                        None => continue,
                    },
                    None => (None, None),
                };
                let (acceptor, sender, guard) = (acceptor.clone(), sender.clone(), guard.clone());
                tokio::spawn(async move {
                    let handshake_result =
                        tokio::time::timeout(handshake_timeout, acceptor.accept(stream)).await;
                    drop(handshake);
                    match handshake_result {
                        Ok(Ok(stream)) => {
                            let connection =
                                TlsConnection { stream, _permit: permit, _address: address };
                            let _ = sender.send((connection, peer)).await;
                        }
                        Ok(Err(_)) => {}
                        Err(_) => {
                            if let Some(guard) = guard {
                                guard.handshake_timed_out();
                            }
                        }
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
    type Io = TlsConnection;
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

/// Where the relay may listen. Plaintext is loopback only (127.0.0.0/8 and `::1`; an IPv4-mapped
/// IPv6 address such as `::ffff:127.0.0.1` counts as non-loopback); any other address needs TLS and
/// the explicit `--public` flag, so a mistyped address never exposes tokens in the clear.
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
        for other in ["[::]:0", "[::ffff:127.0.0.1]:0", "[::ffff:10.0.0.1]:0", "127.0.0.2:0"] {
            let address = other.parse().unwrap_or_else(|_| unreachable!());
            let loopback = other == "127.0.0.2:0";
            assert_eq!(check_bind(address, false, false).is_ok(), loopback, "{other}");
            assert_eq!(check_bind(address, true, true).is_ok(), !loopback, "{other}");
        }
    }
}
