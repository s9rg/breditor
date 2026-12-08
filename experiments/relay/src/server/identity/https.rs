//! A deliberately small, blocking HTTPS/1.1 client for identity-provider metadata: OIDC discovery,
//! JWKS documents and token introspection. It exists so the relay CLI can wire an external
//! identity provider without a host-written fetcher; nothing else uses it.
//!
//! Bounds and refusals, all before any byte is trusted:
//! - `https` URLs only (no userinfo, fragment, whitespace or control characters; at most 2 KiB);
//!   redirects are never followed (any status other than `200` is an error).
//! - Server certificates are verified by rustls against the host's own trust roots (a PEM file);
//!   there is no fallback to an unverified connection and no built-in root store.
//! - One request per connection (`Connection: close`), an overall deadline covering connect,
//!   handshake, request and response, and a response cap ([`MAX_RESPONSE_BYTES`]).
//! - The body must be framed by `Content-Length` or `chunked` transfer encoding, so a truncated
//!   connection is an error rather than a short document.
//!
//! Callers run it on a blocking thread (the document server invokes adapters on Tokio's blocking
//! pool), never on an async worker.
use std::{
    io::{Read, Write},
    net::{TcpStream, ToSocketAddrs},
    path::Path,
    sync::Arc,
    time::{Duration, Instant},
};

use rustls::{
    ClientConfig, ClientConnection, RootCertStore, StreamOwned,
    pki_types::{CertificateDer, ServerName, pem::PemObject},
};

/// Largest accepted response (status line, headers and body).
pub const MAX_RESPONSE_BYTES: usize = 512 * 1024;
/// Largest accepted URL.
pub const MAX_URL_BYTES: usize = 2048;
/// Largest trust-root PEM file.
pub const MAX_TRUST_ROOT_BYTES: u64 = 1024 * 1024;
const MAX_HEADERS: usize = 64;

/// Why an identity-provider request failed. Never shown to a relay client: every variant becomes
/// [`super::IdentityError::Unavailable`] at the adapter boundary.
#[derive(Debug, thiserror::Error)]
pub enum HttpsError {
    /// The URL is not an acceptable `https` URL.
    #[error("identity provider URL must be a plain https URL")]
    Url,
    /// The trust-root file is unreadable, too large or holds no certificate.
    #[error("identity provider trust roots are unreadable or empty")]
    TrustRoots,
    /// The request deadline is outside 1–60 s.
    #[error("identity provider request deadline must be 1-60 seconds")]
    Deadline,
    /// Connecting, the TLS handshake, or reading/writing failed (including certificate refusal).
    #[error("identity provider connection failed: {0}")]
    Connection(String),
    /// The overall deadline passed.
    #[error("identity provider request timed out")]
    Timeout,
    /// The response was not a well-framed HTTP/1.1 `200` within the size bound.
    #[error("identity provider response refused: {0}")]
    Response(&'static str),
}
type Result<T> = std::result::Result<T, HttpsError>;

/// An absolute `https` URL split into the parts a request needs.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HttpsUrl {
    host: String,
    port: u16,
    path: String,
    text: String,
}
impl HttpsUrl {
    /// Parse a plain absolute `https` URL.
    /// # Errors
    /// [`HttpsError::Url`] for other schemes, userinfo, fragments, empty hosts, invalid ports,
    /// non-ASCII, whitespace or control characters, or more than [`MAX_URL_BYTES`].
    pub fn parse(text: &str) -> Result<Self> {
        if text.len() > MAX_URL_BYTES
            || !text.is_ascii()
            || text.bytes().any(|b| b.is_ascii_control() || b == b' ' || b == b'#' || b == b'\\')
        {
            return Err(HttpsError::Url);
        }
        let rest = text.strip_prefix("https://").ok_or(HttpsError::Url)?;
        let (authority, path) = rest.find(['/', '?']).map_or((rest, "/"), |at| rest.split_at(at));
        if authority.is_empty() || authority.contains('@') {
            return Err(HttpsError::Url);
        }
        let (host, port) = if let Some(bracketed) = authority.strip_prefix('[') {
            let (host, tail) = bracketed.split_once(']').ok_or(HttpsError::Url)?;
            if host.parse::<std::net::Ipv6Addr>().is_err() {
                return Err(HttpsError::Url);
            }
            match tail {
                "" => (host, None),
                tail => (host, Some(tail.strip_prefix(':').ok_or(HttpsError::Url)?)),
            }
        } else {
            let (host, port) = match authority.split_once(':') {
                Some((host, port)) => (host, Some(port)),
                None => (authority, None),
            };
            if !host.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.') {
                return Err(HttpsError::Url);
            }
            (host, port)
        };
        let port = match port {
            None => 443,
            Some(port)
                if !port.is_empty()
                    && port.len() <= 5
                    && port.bytes().all(|b| b.is_ascii_digit()) =>
            {
                port.parse::<u16>().ok().filter(|port| *port != 0).ok_or(HttpsError::Url)?
            }
            Some(_) => return Err(HttpsError::Url),
        };
        if host.is_empty() {
            return Err(HttpsError::Url);
        }
        let path = if path.starts_with('?') { format!("/{path}") } else { path.to_owned() };
        Ok(Self { host: host.to_ascii_lowercase(), port, path, text: text.to_owned() })
    }
    /// The URL as given.
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.text
    }
    fn host_header(&self) -> String {
        let host =
            if self.host.contains(':') { format!("[{}]", self.host) } else { self.host.clone() };
        if self.port == 443 { host } else { format!("{host}:{}", self.port) }
    }
}

/// A method and body for one request.
#[derive(Clone, Copy)]
pub enum HttpsRequest<'a> {
    /// `GET`, accepting JSON.
    Get,
    /// `POST application/x-www-form-urlencoded` with optional HTTP Basic client credentials.
    Form {
        /// `(name, value)` pairs, percent-encoded by the client.
        fields: &'a [(&'a str, &'a str)],
        /// RFC 6749 §2.3.1 client credentials (each form-encoded, then Basic).
        basic: Option<(&'a str, &'a str)>,
    },
}

/// Verified HTTPS against host trust roots, with a per-request deadline.
#[derive(Clone)]
pub struct HttpsClient {
    config: Arc<ClientConfig>,
    timeout: Duration,
}
impl std::fmt::Debug for HttpsClient {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("HttpsClient").field("timeout", &self.timeout).finish_non_exhaustive()
    }
}
impl HttpsClient {
    /// Trust exactly the certificates in a PEM file (for example the system bundle or a private
    /// CA), with a 10 s request deadline.
    /// # Errors
    /// [`HttpsError::TrustRoots`] when the file is unreadable, larger than
    /// [`MAX_TRUST_ROOT_BYTES`] or holds no usable certificate.
    pub fn from_trust_roots_file(path: &Path) -> Result<Self> {
        let metadata = std::fs::metadata(path).map_err(|_| HttpsError::TrustRoots)?;
        if !metadata.is_file() || metadata.len() > MAX_TRUST_ROOT_BYTES {
            return Err(HttpsError::TrustRoots);
        }
        Self::from_trust_roots_pem(&std::fs::read(path).map_err(|_| HttpsError::TrustRoots)?)
    }
    /// Trust exactly the certificates in PEM bytes.
    /// # Errors
    /// [`HttpsError::TrustRoots`] when a certificate does not parse or none is present.
    pub fn from_trust_roots_pem(pem: &[u8]) -> Result<Self> {
        let mut roots = RootCertStore::empty();
        for certificate in CertificateDer::pem_slice_iter(pem) {
            let certificate = certificate.map_err(|_| HttpsError::TrustRoots)?;
            roots.add(certificate).map_err(|_| HttpsError::TrustRoots)?;
        }
        if roots.is_empty() {
            return Err(HttpsError::TrustRoots);
        }
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        let config = ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .map_err(|_| HttpsError::TrustRoots)?
            .with_root_certificates(roots)
            .with_no_client_auth();
        Ok(Self { config: Arc::new(config), timeout: Duration::from_secs(10) })
    }
    /// Replace the per-request deadline (1–60 s).
    /// # Errors
    /// [`HttpsError::Deadline`] out of range.
    pub fn with_timeout(mut self, timeout: Duration) -> Result<Self> {
        if !(Duration::from_secs(1)..=Duration::from_secs(60)).contains(&timeout) {
            return Err(HttpsError::Deadline);
        }
        self.timeout = timeout;
        Ok(self)
    }
    /// Perform one request and return the `200` body.
    /// # Errors
    /// Any [`HttpsError`]; see the module documentation.
    pub fn send(&self, url: &HttpsUrl, request: HttpsRequest<'_>) -> Result<Vec<u8>> {
        let deadline = Instant::now() + self.timeout;
        let remaining = || {
            deadline
                .checked_duration_since(Instant::now())
                .filter(|left| !left.is_zero())
                .ok_or(HttpsError::Timeout)
        };
        let addresses: Vec<_> = (url.host.as_str(), url.port)
            .to_socket_addrs()
            .map_err(|error| HttpsError::Connection(error.kind().to_string()))?
            .collect();
        let mut tcp = None;
        for address in addresses {
            if let Ok(stream) = TcpStream::connect_timeout(&address, remaining()?) {
                tcp = Some(stream);
                break;
            }
        }
        let tcp = tcp.ok_or_else(|| HttpsError::Connection("connect".into()))?;
        let _ = tcp.set_nodelay(true);
        let name = ServerName::try_from(url.host.clone()).map_err(|_| HttpsError::Url)?;
        let connection = ClientConnection::new(self.config.clone(), name)
            .map_err(|error| HttpsError::Connection(error.to_string()))?;
        let mut stream = StreamOwned::new(connection, tcp);
        stream.sock.set_write_timeout(Some(remaining()?)).map_err(io)?;
        stream.sock.set_read_timeout(Some(remaining()?)).map_err(io)?;
        stream.write_all(request_head(url, request).as_bytes()).map_err(io)?;
        stream.flush().map_err(io)?;
        let mut response = Vec::new();
        let mut chunk = [0_u8; 16 * 1024];
        loop {
            if let Some(body) = complete(&response)? {
                return Ok(body);
            }
            stream.sock.set_read_timeout(Some(remaining()?)).map_err(io)?;
            let read = match stream.read(&mut chunk) {
                Ok(read) => read,
                Err(error)
                    if matches!(
                        error.kind(),
                        std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                    ) =>
                {
                    return Err(HttpsError::Timeout);
                }
                Err(error) => return Err(io(error)),
            };
            if read == 0 {
                return complete(&response)?.ok_or(HttpsError::Response("truncated"));
            }
            if response.len() + read > MAX_RESPONSE_BYTES {
                return Err(HttpsError::Response("too large"));
            }
            response.extend_from_slice(&chunk[..read]);
        }
    }
}
#[allow(clippy::needless_pass_by_value)]
fn io(error: std::io::Error) -> HttpsError {
    HttpsError::Connection(error.kind().to_string())
}

/// RFC 3986 unreserved characters pass; everything else is percent-encoded (form values and
/// RFC 6749 client credentials).
fn form_encode(value: &str) -> String {
    use std::fmt::Write as _;
    let mut out = String::with_capacity(value.len());
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            out.push(char::from(byte));
        } else {
            let _ = write!(out, "%{byte:02X}");
        }
    }
    out
}

fn request_head(url: &HttpsUrl, request: HttpsRequest<'_>) -> String {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let host = url.host_header();
    let path = &url.path;
    match request {
        HttpsRequest::Get => format!(
            "GET {path} HTTP/1.1\r\nHost: {host}\r\nAccept: application/json\r\n\
             User-Agent: breditor-relay\r\nConnection: close\r\n\r\n"
        ),
        HttpsRequest::Form { fields, basic } => {
            let body = fields
                .iter()
                .map(|(name, value)| format!("{}={}", form_encode(name), form_encode(value)))
                .collect::<Vec<_>>()
                .join("&");
            let authorization = basic.map_or_else(String::new, |(id, secret)| {
                let pair = format!("{}:{}", form_encode(id), form_encode(secret));
                format!("Authorization: Basic {}\r\n", STANDARD.encode(pair))
            });
            format!(
                "POST {path} HTTP/1.1\r\nHost: {host}\r\nAccept: application/json\r\n\
                 User-Agent: breditor-relay\r\nContent-Type: application/x-www-form-urlencoded\r\n\
                 Content-Length: {}\r\n{authorization}Connection: close\r\n\r\n{body}",
                body.len()
            )
        }
    }
}

/// The body once the buffered response is complete, `None` while more bytes are needed.
fn complete(buffer: &[u8]) -> Result<Option<Vec<u8>>> {
    let mut headers = [httparse::EMPTY_HEADER; MAX_HEADERS];
    let mut response = httparse::Response::new(&mut headers);
    let start = match response.parse(buffer) {
        Ok(httparse::Status::Complete(start)) => start,
        Ok(httparse::Status::Partial) => return Ok(None),
        Err(_) => return Err(HttpsError::Response("malformed head")),
    };
    if response.version != Some(1) {
        return Err(HttpsError::Response("not HTTP/1.1"));
    }
    if response.code != Some(200) {
        return Err(HttpsError::Response("status"));
    }
    let (mut length, mut chunked) = (None, false);
    for header in response.headers.iter() {
        if header.name.eq_ignore_ascii_case("content-length") {
            let value = std::str::from_utf8(header.value)
                .ok()
                .map(str::trim)
                .filter(|v| !v.is_empty() && v.bytes().all(|b| b.is_ascii_digit()))
                .and_then(|v| v.parse::<usize>().ok());
            match (length, value) {
                (None, Some(value)) => length = Some(value),
                _ => return Err(HttpsError::Response("content length")),
            }
        } else if header.name.eq_ignore_ascii_case("transfer-encoding") {
            if !header.value.eq_ignore_ascii_case(b"chunked") || chunked {
                return Err(HttpsError::Response("transfer encoding"));
            }
            chunked = true;
        }
    }
    let body = &buffer[start..];
    match (length, chunked) {
        (Some(length), false) => {
            if length > MAX_RESPONSE_BYTES {
                return Err(HttpsError::Response("too large"));
            }
            Ok((body.len() >= length).then(|| body[..length].to_vec()))
        }
        (None, true) => dechunk(body),
        _ => Err(HttpsError::Response("unframed body")),
    }
}

fn line(input: &[u8]) -> Option<usize> {
    input.windows(2).position(|pair| pair == b"\r\n")
}

/// Decode a complete chunked body, `None` while incomplete. Chunk extensions are ignored and
/// trailers are discarded.
fn dechunk(mut input: &[u8]) -> Result<Option<Vec<u8>>> {
    let malformed = || HttpsError::Response("chunk");
    let mut body = Vec::new();
    loop {
        let Some(end) = line(input) else { return Ok(None) };
        let size = std::str::from_utf8(&input[..end]).map_err(|_| malformed())?;
        let size = size.split(';').next().unwrap_or("").trim();
        if size.is_empty() || size.len() > 8 || !size.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(malformed());
        }
        let size = usize::from_str_radix(size, 16).map_err(|_| malformed())?;
        input = &input[end + 2..];
        if size == 0 {
            // Optional trailer lines, then an empty line.
            loop {
                let Some(end) = line(input) else { return Ok(None) };
                if end == 0 {
                    return Ok(Some(body));
                }
                input = &input[end + 2..];
            }
        }
        if body.len() + size > MAX_RESPONSE_BYTES {
            return Err(HttpsError::Response("too large"));
        }
        if input.len() < size + 2 {
            return Ok(None);
        }
        if &input[size..size + 2] != b"\r\n" {
            return Err(malformed());
        }
        body.extend_from_slice(&input[..size]);
        input = &input[size + 2..];
    }
}

#[cfg(test)]
mod tests {
    use super::{HttpsUrl, complete, dechunk, form_encode};

    type TestResult = Result<(), Box<dyn std::error::Error>>;

    #[test]
    fn urls_are_plain_https_only() -> TestResult {
        let url = HttpsUrl::parse("https://Login.Example.com/.well-known/jwks.json?x=1")?;
        assert_eq!(
            (url.host.as_str(), url.port, url.path.as_str()),
            ("login.example.com", 443, "/.well-known/jwks.json?x=1")
        );
        let url = HttpsUrl::parse("https://127.0.0.1:8443")?;
        assert_eq!((url.host.as_str(), url.port, url.path.as_str()), ("127.0.0.1", 8443, "/"));
        assert_eq!(url.host_header(), "127.0.0.1:8443");
        let url = HttpsUrl::parse("https://[::1]:9/k")?;
        assert_eq!(
            (url.host.as_str(), url.port, url.host_header().as_str()),
            ("::1", 9, "[::1]:9")
        );
        for bad in [
            "http://example.com/",
            "https://",
            "https://user@example.com/",
            "https://example.com/#x",
            "https://example.com:0/",
            "https://example.com:99999/",
            "https://example.com:x/",
            "https://exa mple.com/",
            "https://example.com/\r\nX: y",
            "ftp://example.com",
            "https://example.com:/",
            "https://[::1/",
            "https://[nothost]/",
            "https://[::1]x/",
            "https://é.com/",
            "https://a_b.com/",
            "https://a.com\\@evil/",
            "https://a.com:1:2/",
        ] {
            assert!(HttpsUrl::parse(bad).is_err(), "{bad}");
        }
        assert!(HttpsUrl::parse(&format!("https://e.com/{}", "a".repeat(2048))).is_err());
        Ok(())
    }

    #[test]
    fn responses_must_be_framed_200s() -> TestResult {
        let ok = b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}";
        assert_eq!(complete(ok)?.ok_or("complete")?, b"{}");
        assert!(complete(b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\n{}")?.is_none());
        assert!(complete(b"HTTP/1.1 200 OK\r\nContent-Le")?.is_none());
        for bad in [
            &b"HTTP/1.1 302 Found\r\nLocation: https://evil/\r\nContent-Length: 0\r\n\r\n"[..],
            b"HTTP/1.0 200 OK\r\nContent-Length: 2\r\n\r\n{}",
            b"HTTP/1.1 200 OK\r\n\r\n{}",
            b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nContent-Length: 2\r\n\r\n{}",
            b"HTTP/1.1 200 OK\r\nContent-Length: +2\r\n\r\n{}",
            b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nTransfer-Encoding: chunked\r\n\r\n{}",
            b"HTTP/1.1 200 OK\r\nTransfer-Encoding: gzip\r\n\r\n{}",
            b"HTTP/1.1 200 OK\r\nContent-Length: 99999999\r\n\r\n{}",
            b"garbage\r\n\r\n",
        ] {
            assert!(complete(bad).is_err(), "{}", String::from_utf8_lossy(bad));
        }
        Ok(())
    }

    #[test]
    fn chunked_bodies_decode_only_when_complete() -> TestResult {
        let body = b"2;ext=1\r\n{\"\r\n3\r\na\":\r\n1\r\n1\r\n1\r\n}\r\n0\r\n\r\n";
        assert_eq!(dechunk(body)?.ok_or("complete")?, b"{\"a\":1}");
        assert_eq!(dechunk(b"1\r\nx\r\n0\r\nTrailer: y\r\n\r\n")?.ok_or("complete")?, b"x");
        assert!(dechunk(b"1\r\nx\r\n0\r\n")?.is_none());
        assert!(dechunk(b"1\r\nx\r\n0\r\nTrailer: y\r\n")?.is_none());
        assert!(dechunk(b"5\r\nab")?.is_none());
        assert!(dechunk(b"zz\r\nab\r\n").is_err());
        assert!(dechunk(b"1\r\nxy\r\n").is_err());
        assert!(dechunk(b"FFFFFFFFF\r\n").is_err());
        assert!(dechunk(b"FFFFFFF\r\n").is_err(), "beyond the response bound");
        let full = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\n{}\r\n0\r\n\r\n";
        assert_eq!(complete(full)?.ok_or("complete")?, b"{}");
        Ok(())
    }

    #[test]
    fn form_values_are_percent_encoded() {
        assert_eq!(form_encode("a b&c=d/é~._-"), "a%20b%26c%3Dd%2F%C3%A9~._-");
    }
}
