//! Connection-level abuse controls for the document server, keyed by the peer's address group:
//! an IPv4 address (an IPv4-mapped IPv6 peer counts as its IPv4 address), or an IPv6 address's
//! leading `ipv6PrefixLength` bits (default /64), so one host cannot evade the limits by rotating
//! through the addresses of its prefix.
//!
//! - [`GuardedListener`] wraps any axum listener: at most `connectionsPerAddress` open
//!   connections per address (extra ones are closed on accept), and every HTTP/1 request head
//!   must arrive within `requestHeadTimeoutMillis` of the connection opening or of the previous
//!   response, so idle and slowly trickled request heads cannot hold connections forever.
//!   Upgraded WebSocket connections are exempt; their count is bounded by the socket budgets and quotas.
//! - With TLS ([`super::DocumentServer::guarded_tls_listener`]) the address slot is taken before
//!   the handshake starts: a handshake counts toward `connectionsPerAddress`, at most
//!   `tlsHandshakesPerAddress` may be pending per address, and each must finish within
//!   `tlsHandshakeTimeoutMillis`.
//! - [`guard_requests`] refuses every request from an address that has spent its failed
//!   authentication budget (`authFailureBurst`, refilled at `authFailuresPerMinute`) with
//!   `429 rate_limited`, `"quota": "authFailures"` and `Retry-After`.
//!
//! - [`SocketBytes`] meters the text-message bytes of each authenticated document room socket
//!   (`socketBytesPerMinute`/`socketByteBurst`), whatever listener serves the router: a message
//!   past it gets `rate_limited`, `"quota": "messageBytes"`, and a socket that keeps sending
//!   through [`BYTE_REFUSALS_BEFORE_CLOSE`] such refusals in a row is closed.
//!
//! The address limits act only when the router is served through a [`GuardedListener`] with
//! `into_make_service_with_connect_info::<PeerAddress>()`, as `serve-documents` does; behind a
//! reverse proxy every client shares the proxy's address.
use axum::{
    extract::{ConnectInfo, Request, State, connect_info::Connected},
    http::{HeaderValue, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    serve::{IncomingStream, Listener},
};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    future::Future,
    io,
    net::{IpAddr, SocketAddr},
    pin::Pin,
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    task::{Context, Poll},
    time::Duration,
};
use tokio::{
    io::{AsyncRead, AsyncWrite, ReadBuf},
    time::{Instant, Sleep},
};

/// Failure buckets kept; beyond it, refilled buckets and then the oldest are forgotten.
const MAX_TRACKED_ADDRESSES: usize = 16_384;
const UNITS_PER_FAILURE: u64 = 60_000;

/// Compiled connection-level limits (`limits` of the document API configuration).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct AddressLimits {
    pub connections_per_address: usize,
    pub request_head_timeout: Duration,
    pub auth_failures_per_minute: u64,
    pub auth_failure_burst: u64,
    /// IPv6 peers sharing this many leading bits are one address (IPv4 peers are exact).
    pub ipv6_prefix_length: u8,
    /// TLS handshakes one address may have in progress (they also count as connections).
    pub tls_handshakes_per_address: usize,
    pub tls_handshake_timeout: Duration,
    /// Refill rate (bytes per minute) and capacity of each room socket's inbound byte bucket.
    pub socket_bytes_per_minute: u64,
    pub socket_byte_burst: u64,
}
impl AddressLimits {
    fn json(&self) -> Value {
        let millis = |duration: Duration| u64::try_from(duration.as_millis()).unwrap_or(u64::MAX);
        json!({"connectionsPerAddress":self.connections_per_address,
            "requestHeadTimeoutMillis":millis(self.request_head_timeout),
            "authFailuresPerMinute":self.auth_failures_per_minute,
            "authFailureBurst":self.auth_failure_burst,
            "ipv6PrefixLength":self.ipv6_prefix_length,
            "tlsHandshakesPerAddress":self.tls_handshakes_per_address,
            "tlsHandshakeTimeoutMillis":millis(self.tls_handshake_timeout),
            "socketBytesPerMinute":self.socket_bytes_per_minute,
            "socketByteBurst":self.socket_byte_burst})
    }
    /// The address group `ip` is limited as: IPv4 (and IPv4-mapped IPv6) exactly, IPv6 by its
    /// leading [`Self::ipv6_prefix_length`] bits.
    pub(super) fn group(&self, ip: IpAddr) -> IpAddr {
        match ip.to_canonical() {
            IpAddr::V4(v4) => IpAddr::V4(v4),
            IpAddr::V6(v6) => {
                let bits = u32::from(self.ipv6_prefix_length.min(128));
                let mask = u128::MAX.checked_shl(128 - bits).unwrap_or(0);
                IpAddr::V6((u128::from(v6) & mask).into())
            }
        }
    }
}

/// The peer of one connection accepted by a [`GuardedListener`]; the router's connect info.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PeerAddress(pub SocketAddr);
impl PeerAddress {
    fn ip(self) -> IpAddr {
        self.0.ip().to_canonical()
    }
}
impl<L> Connected<IncomingStream<'_, GuardedListener<L>>> for PeerAddress
where
    L: Listener<Addr = SocketAddr>,
{
    fn connect_info(stream: IncomingStream<'_, GuardedListener<L>>) -> Self {
        Self(*stream.remote_addr())
    }
}

/// Marks a response that refused the caller's credentials (not an unavailable identity
/// provider); [`guard_requests`] charges it to the peer's failed-authentication budget.
#[derive(Clone, Copy, Debug)]
pub(super) struct AuthenticationRefused;
pub(super) fn mark_refused(mut response: Response) -> Response {
    response.extensions_mut().insert(AuthenticationRefused);
    response
}

#[derive(Default, Clone, Copy)]
struct Counters {
    connections_refused: u64,
    idle_connections_closed: u64,
    slow_request_heads_closed: u64,
    authentication_failures: u64,
    blocked_requests: u64,
    sockets_refused: u64,
    handshakes_refused: u64,
    handshakes_timed_out: u64,
    socket_bytes_refused: u64,
    sockets_closed_for_bytes: u64,
}
#[derive(Default)]
struct AddressState {
    /// Open connections (and TLS handshakes in progress) per address group.
    open: BTreeMap<IpAddr, usize>,
    /// TLS handshakes in progress per address group.
    handshaking: BTreeMap<IpAddr, usize>,
    /// Failure bucket units and the clock reading they were computed at.
    failures: BTreeMap<IpAddr, (u64, u64)>,
    counters: Counters,
}

/// Monotonic milliseconds (injectable under test, shared with the tenant quotas).
pub(super) type GuardClock = Arc<dyn Fn() -> u64 + Send + Sync>;

/// Live per-address state shared by a document server's listener, middleware and sockets.
pub(super) struct AddressGuard {
    limits: AddressLimits,
    clock: Mutex<GuardClock>,
    state: Mutex<AddressState>,
}
impl AddressGuard {
    pub(super) fn new(limits: AddressLimits) -> Self {
        let start = std::time::Instant::now();
        let clock: GuardClock =
            Arc::new(move || u64::try_from(start.elapsed().as_millis()).unwrap_or(u64::MAX));
        Self { limits, clock: Mutex::new(clock), state: Mutex::default() }
    }
    fn state(&self) -> MutexGuard<'_, AddressState> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
    fn now(&self) -> u64 {
        (self.clock.lock().unwrap_or_else(PoisonError::into_inner))()
    }
    pub(super) fn set_clock(&self, clock: GuardClock) {
        *self.clock.lock().unwrap_or_else(PoisonError::into_inner) = clock;
    }
    fn capacity(&self) -> u64 {
        self.limits.auth_failure_burst.saturating_mul(UNITS_PER_FAILURE)
    }
    /// Refilled units of `ip`'s failure bucket at `now`.
    fn units(&self, state: &AddressState, ip: IpAddr, now: u64) -> u64 {
        let capacity = self.capacity();
        state.failures.get(&ip).map_or(capacity, |&(units, at)| {
            units
                .saturating_add(
                    now.saturating_sub(at).saturating_mul(self.limits.auth_failures_per_minute),
                )
                .min(capacity)
        })
    }
    /// `Err(retry_after_seconds)` while `ip` has no failed-authentication token left.
    pub(super) fn admit(&self, ip: IpAddr) -> Result<(), u64> {
        let ip = self.limits.group(ip);
        let now = self.now();
        let mut state = self.state();
        let units = self.units(&state, ip, now);
        if units >= UNITS_PER_FAILURE {
            return Ok(());
        }
        state.counters.blocked_requests = state.counters.blocked_requests.saturating_add(1);
        let wait = (UNITS_PER_FAILURE - units).div_ceil(self.limits.auth_failures_per_minute);
        Err(wait.div_ceil(1000).max(1))
    }
    /// Spend one failed-authentication token of `ip`.
    pub(super) fn authentication_failed(&self, ip: IpAddr) {
        let ip = self.limits.group(ip);
        let now = self.now();
        let mut state = self.state();
        let units = self.units(&state, ip, now);
        if !state.failures.contains_key(&ip) && state.failures.len() >= MAX_TRACKED_ADDRESSES {
            self.evict(&mut state, now);
        }
        state.failures.insert(ip, (units.saturating_sub(UNITS_PER_FAILURE), now));
        state.counters.authentication_failures =
            state.counters.authentication_failures.saturating_add(1);
    }
    /// Forget refilled buckets, then (if none) the least recently charged eighth.
    fn evict(&self, state: &mut AddressState, now: u64) {
        let capacity = self.capacity();
        let full: Vec<IpAddr> = state
            .failures
            .keys()
            .copied()
            .filter(|ip| self.units(state, *ip, now) >= capacity)
            .collect();
        if full.is_empty() {
            let mut by_age: Vec<(u64, IpAddr)> =
                state.failures.iter().map(|(ip, (_, at))| (*at, *ip)).collect();
            by_age.sort_unstable();
            for (_, ip) in by_age.into_iter().take(MAX_TRACKED_ADDRESSES / 8) {
                state.failures.remove(&ip);
            }
        } else {
            for ip in full {
                state.failures.remove(&ip);
            }
        }
    }
    /// Open one connection for `ip`'s address group, or count the refusal.
    fn enter(self: &Arc<Self>, ip: IpAddr) -> Option<AddressSlot> {
        let ip = self.limits.group(ip);
        let mut state = self.state();
        if state.open.get(&ip).copied().unwrap_or(0) >= self.limits.connections_per_address {
            state.counters.connections_refused =
                state.counters.connections_refused.saturating_add(1);
            return None;
        }
        *state.open.entry(ip).or_default() += 1;
        Some(AddressSlot { guard: self.clone(), ip })
    }
    /// Before a TLS handshake: one connection slot and one handshake slot for `ip`'s address
    /// group, or the refusal counted (`connectionsPerAddress` or `tlsHandshakesPerAddress`).
    pub(super) fn enter_handshake(
        self: &Arc<Self>,
        ip: IpAddr,
    ) -> Option<(AddressSlot, HandshakeSlot)> {
        let group = self.limits.group(ip);
        {
            let mut state = self.state();
            if state.handshaking.get(&group).copied().unwrap_or(0)
                >= self.limits.tls_handshakes_per_address
            {
                state.counters.handshakes_refused =
                    state.counters.handshakes_refused.saturating_add(1);
                return None;
            }
        }
        let slot = self.enter(ip)?;
        let mut state = self.state();
        *state.handshaking.entry(group).or_default() += 1;
        Some((slot, HandshakeSlot { guard: self.clone(), ip: group }))
    }
    /// A TLS handshake missed `tlsHandshakeTimeoutMillis`.
    pub(super) fn handshake_timed_out(&self) {
        let mut state = self.state();
        state.counters.handshakes_timed_out = state.counters.handshakes_timed_out.saturating_add(1);
    }
    pub(super) fn tls_handshake_timeout(&self) -> Duration {
        self.limits.tls_handshake_timeout
    }
    fn closed(&self, slow: bool) {
        let mut state = self.state();
        let counter = if slow {
            &mut state.counters.slow_request_heads_closed
        } else {
            &mut state.counters.idle_connections_closed
        };
        *counter = counter.saturating_add(1);
    }
    /// A room socket refused at upgrade (room or server socket budget full).
    pub(super) fn socket_refused(&self) {
        let mut state = self.state();
        state.counters.sockets_refused = state.counters.sockets_refused.saturating_add(1);
    }
    /// The administrator report section (aggregate only; no addresses are listed).
    pub(super) fn report(&self) -> Value {
        let now = self.now();
        let state = self.state();
        let blocked = state
            .failures
            .keys()
            .filter(|ip| self.units(&state, **ip, now) < UNITS_PER_FAILURE)
            .count();
        let c = state.counters;
        json!({"limits":self.limits.json(),
            "usage":{"addresses":state.open.len(),
                "connections":state.open.values().sum::<usize>(),"blockedAddresses":blocked,
                "tlsHandshakes":state.handshaking.values().sum::<usize>()},
            "refusals":{"connectionsPerAddress":c.connections_refused,
                "idleConnectionsClosed":c.idle_connections_closed,
                "slowRequestHeadsClosed":c.slow_request_heads_closed,
                "authenticationFailures":c.authentication_failures,
                "blockedRequests":c.blocked_requests,"socketsRefused":c.sockets_refused,
                "tlsHandshakesPerAddress":c.handshakes_refused,
                "tlsHandshakesTimedOut":c.handshakes_timed_out,
                "socketBytes":c.socket_bytes_refused,
                "socketsClosedForBytes":c.sockets_closed_for_bytes}})
    }
    /// A fresh inbound byte meter for one room socket.
    pub(super) fn byte_meter(self: &Arc<Self>) -> SocketBytes {
        SocketBytes { guard: self.clone(), bucket: None, refused_in_row: 0 }
    }
}

/// Consecutive byte refusals (per-socket or tenant) after which a room socket is closed: a
/// client that honours `retryAfter` never reaches it.
pub(super) const BYTE_REFUSALS_BEFORE_CLOSE: u32 = 16;
const BYTE_UNITS: u64 = 60_000;
/// The `quota` of a socket byte-rate refusal (per-socket and tenant buckets alike).
pub(super) const MESSAGE_BYTES: &str = "messageBytes";
/// Every byte bucket holds at least one largest socket message, so any single message is
/// admitted once its bucket is full.
pub(super) const MIN_BYTE_BURST: u64 = super::wire::MAX_MESSAGE as u64;

/// One room socket's inbound text-byte bucket (`socketByteBurst` bytes, refilled at
/// `socketBytesPerMinute`), on the address guard's clock and counted in its report.
pub(crate) struct SocketBytes {
    guard: Arc<AddressGuard>,
    /// Units (a byte is [`BYTE_UNITS`]) and the clock reading they were computed at; `None`
    /// while full.
    bucket: Option<(u64, u64)>,
    refused_in_row: u32,
}
impl SocketBytes {
    fn units(&self, now: u64) -> u64 {
        let limits = &self.guard.limits;
        let capacity = limits.socket_byte_burst.saturating_mul(BYTE_UNITS);
        self.bucket.map_or(capacity, |(units, at)| {
            units
                .saturating_add(
                    now.saturating_sub(at).saturating_mul(limits.socket_bytes_per_minute),
                )
                .min(capacity)
        })
    }
    /// Whether `bytes` fit the bucket now, without spending them; `Err` is the socket's
    /// `rate_limited` reply, counted in the address report.
    pub(super) fn check(&mut self, bytes: usize) -> Result<(), Value> {
        let now = self.guard.now();
        let units = self.units(now);
        let cost = u64::try_from(bytes).unwrap_or(u64::MAX).saturating_mul(BYTE_UNITS);
        self.bucket = Some((units, now));
        if units >= cost {
            return Ok(());
        }
        let mut state = self.guard.state();
        state.counters.socket_bytes_refused = state.counters.socket_bytes_refused.saturating_add(1);
        let wait = (cost - units).div_ceil(self.guard.limits.socket_bytes_per_minute);
        Err(json!({"kind":"error","code":"rate_limited",
            "quota":MESSAGE_BYTES,"retryAfter":wait.div_ceil(1000).max(1)}))
    }
    /// Spend `bytes` of an admitted message (after [`Self::check`]) and reset the refusal run.
    pub(super) fn spend(&mut self, bytes: usize) {
        let now = self.guard.now();
        let units = self.units(now);
        let cost = u64::try_from(bytes).unwrap_or(u64::MAX).saturating_mul(BYTE_UNITS);
        self.bucket = Some((units.saturating_sub(cost), now));
        self.refused_in_row = 0;
    }
    /// Note one byte refusal (from this bucket or the tenant's); `true` once the socket has
    /// reached [`BYTE_REFUSALS_BEFORE_CLOSE`] in a row and must close (counted).
    pub(super) fn refused(&mut self) -> bool {
        self.refused_in_row = self.refused_in_row.saturating_add(1);
        if self.refused_in_row < BYTE_REFUSALS_BEFORE_CLOSE {
            return false;
        }
        let mut state = self.guard.state();
        state.counters.sockets_closed_for_bytes =
            state.counters.sockets_closed_for_bytes.saturating_add(1);
        true
    }
}

fn release(counts: &mut BTreeMap<IpAddr, usize>, ip: IpAddr) {
    if let Some(open) = counts.get_mut(&ip) {
        *open = open.saturating_sub(1);
        if *open == 0 {
            counts.remove(&ip);
        }
    }
}

/// One open connection of an address group; dropping it releases the slot.
pub(super) struct AddressSlot {
    guard: Arc<AddressGuard>,
    ip: IpAddr,
}
impl Drop for AddressSlot {
    fn drop(&mut self) {
        release(&mut self.guard.state().open, self.ip);
    }
}
impl std::fmt::Debug for AddressSlot {
    // No address in debug output.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("AddressSlot")
    }
}

/// One TLS handshake in progress for an address group; dropping it releases the slot.
pub(super) struct HandshakeSlot {
    guard: Arc<AddressGuard>,
    ip: IpAddr,
}
impl Drop for HandshakeSlot {
    fn drop(&mut self) {
        release(&mut self.guard.state().handshaking, self.ip);
    }
}

/// Refuse requests from an address that spent its failed-authentication budget, and charge
/// responses marked [`AuthenticationRefused`]. Without [`PeerAddress`] connect info, a no-op.
pub(super) async fn guard_requests(
    State(guard): State<Arc<AddressGuard>>,
    request: Request,
    next: Next,
) -> Response {
    let Some(ip) = request.extensions().get::<ConnectInfo<PeerAddress>>().map(|info| info.0.ip())
    else {
        return next.run(request).await;
    };
    if let Err(retry_after) = guard.admit(ip) {
        let body = json!({"kind":"error","code":"rate_limited","quota":"authFailures",
            "retryAfter":retry_after});
        let mut response = (
            StatusCode::TOO_MANY_REQUESTS,
            [("content-type", "application/json"), ("cache-control", "no-store")],
            body.to_string(),
        )
            .into_response();
        response.headers_mut().insert("retry-after", HeaderValue::from(retry_after));
        return response;
    }
    let response = next.run(request).await;
    if response.extensions().get::<AuthenticationRefused>().is_some() {
        guard.authentication_failed(ip);
    }
    response
}

/// An axum listener with a per-address connection cap and a request-head deadline.
/// Build it with [`super::DocumentServer::guarded_listener`].
pub struct GuardedListener<L> {
    inner: L,
    guard: Arc<AddressGuard>,
    /// The inner listener already took each connection's address slot (before its TLS
    /// handshake) and holds it in the connection.
    admitted: bool,
}
impl<L> GuardedListener<L> {
    pub(super) fn new(inner: L, guard: Arc<AddressGuard>) -> Self {
        Self { inner, guard, admitted: false }
    }
    /// Wrap a listener whose connections already hold their address slot.
    pub(super) fn admitted(inner: L, guard: Arc<AddressGuard>) -> Self {
        Self { inner, guard, admitted: true }
    }
}
impl<L> Listener for GuardedListener<L>
where
    L: Listener<Addr = SocketAddr>,
{
    type Io = GuardedConnection<L::Io>;
    type Addr = SocketAddr;

    async fn accept(&mut self) -> (Self::Io, Self::Addr) {
        loop {
            let (io, address) = self.inner.accept().await;
            let slot = if self.admitted {
                None
            } else {
                let Some(slot) = self.guard.enter(PeerAddress(address).ip()) else {
                    drop(io);
                    continue;
                };
                Some(slot)
            };
            let timeout = self.guard.limits.request_head_timeout;
            return (
                GuardedConnection {
                    io,
                    phase: Phase::Head { received: false },
                    deadline: Box::pin(tokio::time::sleep(timeout)),
                    timeout,
                    tail: [0; 3],
                    guard: self.guard.clone(),
                    _slot: slot,
                },
                address,
            );
        }
    }

    fn local_addr(&self) -> io::Result<Self::Addr> {
        self.inner.local_addr()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Phase {
    /// Waiting for a complete request head; `received` once any byte of it arrived.
    Head { received: bool },
    /// A request head arrived; its response has not started.
    Request,
    /// Switched protocols (WebSocket): no deadline.
    Upgraded,
}

/// One accepted connection: the address slot, and the request-head deadline enforced on reads.
pub struct GuardedConnection<Io> {
    io: Io,
    phase: Phase,
    deadline: Pin<Box<Sleep>>,
    timeout: Duration,
    /// The last three bytes read, to find a `\r\n\r\n` split across reads.
    tail: [u8; 3],
    guard: Arc<AddressGuard>,
    /// `None` when the inner connection holds its own slot (TLS admitted before the handshake).
    _slot: Option<AddressSlot>,
}
impl<Io> GuardedConnection<Io> {
    fn rearm(&mut self) {
        self.deadline.as_mut().reset(Instant::now() + self.timeout);
    }
    /// Track request heads in newly read bytes.
    fn observe_read(&mut self, bytes: &[u8]) {
        if bytes.is_empty() {
            return;
        }
        if let Phase::Head { .. } = self.phase {
            let mut window = self.tail.to_vec();
            window.extend_from_slice(bytes);
            self.phase = if window.windows(4).any(|w| w == b"\r\n\r\n") {
                Phase::Request
            } else {
                Phase::Head { received: true }
            };
        }
        let keep = bytes.len().min(3);
        self.tail.rotate_left(keep);
        self.tail[3 - keep..].copy_from_slice(&bytes[bytes.len() - keep..]);
    }
    /// Track response heads in a write: a final status re-arms the head deadline for the next
    /// request, `101` ends it, and writes of a streaming response push it back.
    fn observe_write(&mut self, bytes: &[u8]) {
        match self.phase {
            Phase::Request => {
                let status = bytes
                    .strip_prefix(b"HTTP/1.1 ")
                    .or_else(|| bytes.strip_prefix(b"HTTP/1.0 "))
                    .and_then(|rest| rest.get(..3));
                match status {
                    Some(b"101") => self.phase = Phase::Upgraded,
                    Some([b'1', _, _]) | None => {}
                    Some(_) => {
                        self.phase = Phase::Head { received: false };
                        self.tail = [0; 3];
                        self.rearm();
                    }
                }
            }
            Phase::Head { received: false } => self.rearm(),
            Phase::Head { received: true } | Phase::Upgraded => {}
        }
    }
}
impl<Io: AsyncRead + Unpin> AsyncRead for GuardedConnection<Io> {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        let this = &mut *self;
        if let Phase::Head { received } = this.phase
            && this.deadline.as_mut().poll(cx).is_ready()
        {
            this.guard.closed(received);
            return Poll::Ready(Err(io::Error::new(io::ErrorKind::TimedOut, "request head")));
        }
        let before = buf.filled().len();
        let result = Pin::new(&mut this.io).poll_read(cx, buf);
        if let Poll::Ready(Ok(())) = result {
            let read = buf.filled()[before..].to_vec();
            this.observe_read(&read);
        }
        result
    }
}
impl<Io: AsyncWrite + Unpin> AsyncWrite for GuardedConnection<Io> {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<io::Result<usize>> {
        let this = &mut *self;
        let result = Pin::new(&mut this.io).poll_write(cx, buf);
        if let Poll::Ready(Ok(written)) = result
            && written > 0
        {
            this.observe_write(buf);
        }
        result
    }
    fn poll_write_vectored(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        bufs: &[io::IoSlice<'_>],
    ) -> Poll<io::Result<usize>> {
        let this = &mut *self;
        let result = Pin::new(&mut this.io).poll_write_vectored(cx, bufs);
        if let Poll::Ready(Ok(written)) = result
            && written > 0
            && let Some(first) = bufs.iter().find(|slice| !slice.is_empty())
        {
            let first = first.to_vec();
            this.observe_write(&first);
        }
        result
    }
    fn is_write_vectored(&self) -> bool {
        self.io.is_write_vectored()
    }
    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.io).poll_flush(cx)
    }
    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.io).poll_shutdown(cx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    fn limits(per_address: usize, burst: u64) -> AddressLimits {
        AddressLimits {
            connections_per_address: per_address,
            request_head_timeout: Duration::from_secs(1),
            auth_failures_per_minute: 60,
            auth_failure_burst: burst,
            ipv6_prefix_length: 64,
            tls_handshakes_per_address: per_address,
            tls_handshake_timeout: Duration::from_secs(1),
            socket_bytes_per_minute: 60 * 1024 * 1024,
            socket_byte_burst: 8 * 1024 * 1024,
        }
    }
    fn guard(per_address: usize, burst: u64) -> Arc<AddressGuard> {
        Arc::new(AddressGuard::new(limits(per_address, burst)))
    }
    fn ip(text: &str) -> IpAddr {
        text.parse().unwrap_or_else(|_| unreachable!())
    }

    #[test]
    fn failed_authentication_blocks_an_address_at_the_burst_and_refills() {
        let guard = guard(4, 3);
        let now = Arc::new(AtomicU64::new(0));
        let clock = now.clone();
        guard.set_clock(Arc::new(move || clock.load(Ordering::Relaxed)));
        let (a, b): (IpAddr, IpAddr) = ([10, 0, 0, 1].into(), [10, 0, 0, 2].into());
        for _ in 0..2 {
            guard.authentication_failed(a);
            assert_eq!(guard.admit(a), Ok(()));
        }
        // The third failure spends the last token: the address is blocked, another is not.
        guard.authentication_failed(a);
        assert_eq!(guard.admit(a), Err(1));
        assert_eq!(guard.admit(b), Ok(()));
        now.store(999, Ordering::Relaxed);
        assert_eq!(guard.admit(a), Err(1));
        now.store(1_000, Ordering::Relaxed);
        assert_eq!(guard.admit(a), Ok(()));
        let report = guard.report();
        assert_eq!(report["refusals"]["authenticationFailures"], json!(3));
        assert_eq!(report["refusals"]["blockedRequests"], json!(2));
        assert_eq!(report["usage"]["blockedAddresses"], json!(0));
    }

    #[test]
    fn the_per_address_cap_refuses_one_past_the_limit_and_releases_on_close() {
        let guard = guard(2, 1);
        let ip: IpAddr = [10, 0, 0, 1].into();
        let first = guard.enter(ip);
        let second = guard.enter(ip);
        assert!(first.is_some() && second.is_some());
        assert!(guard.enter(ip).is_none());
        assert!(guard.enter([10, 0, 0, 2].into()).is_some(), "other addresses are separate");
        // IPv4-mapped IPv6 peers count as the same address.
        let mapped = PeerAddress("[::ffff:10.0.0.1]:1".parse().unwrap_or_else(|_| unreachable!()));
        assert!(guard.enter(mapped.ip()).is_none());
        drop(first);
        assert!(guard.enter(ip).is_some());
        assert_eq!(guard.report()["refusals"]["connectionsPerAddress"], json!(2));
    }

    #[test]
    fn failure_buckets_stay_bounded() {
        let guard = guard(1, 1);
        guard.set_clock(Arc::new(|| 0));
        for n in 0..u32::try_from(MAX_TRACKED_ADDRESSES + 10).unwrap_or(u32::MAX) {
            guard.authentication_failed(IpAddr::from(n.to_be_bytes()));
        }
        assert!(guard.state().failures.len() <= MAX_TRACKED_ADDRESSES);
    }

    #[test]
    fn response_heads_rearm_the_deadline_and_upgrades_end_it() {
        let runtime = tokio::runtime::Builder::new_current_thread().enable_time().build();
        let Ok(runtime) = runtime else { return };
        runtime.block_on(async {
            let guard = guard(1, 1);
            let slot = guard.enter([10, 0, 0, 1].into());
            assert!(slot.is_some());
            let mut connection = GuardedConnection {
                io: (),
                phase: Phase::Head { received: false },
                deadline: Box::pin(tokio::time::sleep(Duration::from_secs(1))),
                timeout: Duration::from_secs(1),
                tail: [0; 3],
                guard: guard.clone(),
                _slot: slot,
            };
            connection.observe_read(b"GET / HTTP/1.1\r\nhost: x\r");
            assert_eq!(connection.phase, Phase::Head { received: true });
            connection.observe_read(b"\n\r");
            assert_eq!(connection.phase, Phase::Head { received: true });
            connection.observe_read(b"\n");
            assert_eq!(connection.phase, Phase::Request);
            connection.observe_write(b"HTTP/1.1 100 Continue\r\n\r\n");
            assert_eq!(connection.phase, Phase::Request);
            connection.observe_write(b"HTTP/1.1 200 OK\r\n\r\n");
            assert_eq!(connection.phase, Phase::Head { received: false });
            connection.observe_read(b"GET /ws HTTP/1.1\r\n\r\n");
            connection.observe_write(b"HTTP/1.1 101 Switching Protocols\r\n\r\n");
            assert_eq!(connection.phase, Phase::Upgraded);
            connection.observe_write(b"HTTP/1.1 200 OK\r\n\r\n");
            assert_eq!(connection.phase, Phase::Upgraded);
        });
    }

    #[test]
    fn socket_byte_meters_refuse_past_the_burst_refill_and_close_a_socket_that_keeps_sending() {
        let mib = 1024 * 1024;
        // 8 MiB burst, refilled at 60 MiB per minute (1 MiB per second).
        let guard = guard(1, 1);
        let now = Arc::new(AtomicU64::new(0));
        let clock = now.clone();
        guard.set_clock(Arc::new(move || clock.load(Ordering::Relaxed)));
        let mut meter = guard.byte_meter();
        // Under the limit; checking alone spends nothing.
        assert!(meter.check(8 * mib).is_ok());
        assert!(meter.check(8 * mib).is_ok());
        meter.spend(6 * mib);
        assert!(meter.check(2 * mib).is_ok());
        meter.spend(2 * mib);
        // Over it: the socket's reply names the whole seconds until the message fits.
        assert_eq!(
            meter.check(3 * mib),
            Err(json!({"kind":"error","code":"rate_limited","quota":"messageBytes",
                "retryAfter":3}))
        );
        // Each socket has its own bucket.
        assert!(guard.byte_meter().check(8 * mib).is_ok());
        // Recovery on the injected clock.
        now.store(2_999, Ordering::Relaxed);
        assert!(meter.check(3 * mib).is_err());
        now.store(3_000, Ordering::Relaxed);
        assert!(meter.check(3 * mib).is_ok());
        meter.spend(3 * mib);
        // A socket that keeps sending through its refusals is closed at the threshold; an
        // admitted message resets the run.
        for _ in 1..BYTE_REFUSALS_BEFORE_CLOSE {
            assert!(!meter.refused());
        }
        meter.spend(0);
        for _ in 1..BYTE_REFUSALS_BEFORE_CLOSE {
            assert!(!meter.refused());
        }
        assert!(meter.refused());
        let report = guard.report();
        assert_eq!(report["refusals"]["socketBytes"], json!(2));
        assert_eq!(report["refusals"]["socketsClosedForBytes"], json!(1));
        assert_eq!(report["limits"]["socketByteBurst"], json!(8 * mib));
    }

    #[test]
    fn ipv6_peers_are_grouped_by_the_configured_prefix() {
        let groups = limits(1, 1);
        // IPv4 is exact, and an IPv4-mapped IPv6 peer is its IPv4 address.
        assert_eq!(groups.group(ip("10.0.0.1")), ip("10.0.0.1"));
        assert_ne!(groups.group(ip("10.0.0.1")), groups.group(ip("10.0.0.2")));
        assert_eq!(groups.group(ip("::ffff:10.0.0.1")), ip("10.0.0.1"));
        // IPv6 keeps the leading 64 bits by default.
        assert_eq!(groups.group(ip("2001:db8:1:2:aaaa:bbbb:cccc:dddd")), ip("2001:db8:1:2::"));
        assert_ne!(groups.group(ip("2001:db8:1:2::1")), groups.group(ip("2001:db8:1:3::1")));
        let wide = AddressLimits { ipv6_prefix_length: 48, ..groups };
        assert_eq!(wide.group(ip("2001:db8:1:ffff::1")), ip("2001:db8:1::"));
        let exact = AddressLimits { ipv6_prefix_length: 128, ..groups };
        assert_eq!(exact.group(ip("2001:db8::1")), ip("2001:db8::1"));
        assert_ne!(exact.group(ip("2001:db8::1")), exact.group(ip("2001:db8::2")));
        // Mapped peers are never masked as IPv6, whatever the prefix.
        let narrow = AddressLimits { ipv6_prefix_length: 32, ..groups };
        assert_eq!(narrow.group(ip("::ffff:192.0.2.7")), ip("192.0.2.7"));
    }

    #[test]
    fn rotating_ipv6_addresses_in_one_prefix_share_the_connection_and_failure_limits() {
        let guard = guard(2, 2);
        guard.set_clock(Arc::new(|| 0));
        let first = guard.enter(ip("2001:db8:7:7::1"));
        let second = guard.enter(ip("2001:db8:7:7::2"));
        assert!(first.is_some() && second.is_some());
        // A third address of the same /64 is one past the limit; another /64 is not.
        assert!(guard.enter(ip("2001:db8:7:7:ffff::3")).is_none());
        assert!(guard.enter(ip("2001:db8:7:8::1")).is_some());
        // IPv4 and IPv4-mapped peers keep sharing one exact address.
        let v4 = guard.enter(ip("192.0.2.1"));
        let mapped = guard.enter(ip("::ffff:192.0.2.1"));
        assert!(v4.is_some() && mapped.is_some());
        assert!(guard.enter(ip("192.0.2.1")).is_none());
        assert!(guard.enter(ip("192.0.2.2")).is_some());
        drop(first);
        assert!(guard.enter(ip("2001:db8:7:7::99")).is_some(), "release frees the group's slot");
        // Failed authentication is charged to the group too.
        guard.authentication_failed(ip("2001:db8:9:9::1"));
        guard.authentication_failed(ip("2001:db8:9:9::2"));
        assert!(guard.admit(ip("2001:db8:9:9::3")).is_err());
        assert_eq!(guard.admit(ip("2001:db8:9:a::1")), Ok(()));
        guard.authentication_failed(ip("::ffff:198.51.100.1"));
        guard.authentication_failed(ip("198.51.100.1"));
        assert!(guard.admit(ip("198.51.100.1")).is_err());
        assert_eq!(guard.admit(ip("198.51.100.2")), Ok(()));
        assert_eq!(guard.report()["refusals"]["connectionsPerAddress"], json!(2));
        assert_eq!(guard.report()["limits"]["ipv6PrefixLength"], json!(64));
    }

    #[test]
    fn pending_tls_handshakes_hold_connection_slots_and_have_their_own_cap() {
        let guard = Arc::new(AddressGuard::new(AddressLimits {
            tls_handshakes_per_address: 1,
            ..limits(2, 1)
        }));
        // At the handshake limit: one pending handshake; a second from the group is refused.
        let pending = guard.enter_handshake(ip("10.0.0.1"));
        assert!(pending.is_some());
        assert!(guard.enter_handshake(ip("10.0.0.1")).is_none());
        assert_eq!(guard.report()["usage"]["tlsHandshakes"], json!(1));
        assert_eq!(guard.report()["usage"]["connections"], json!(1));
        // The handshake finished: its connection slot stays, the handshake slot is released.
        let Some((established, handshake)) = pending else { unreachable!() };
        drop(handshake);
        let Some((slot, handshake)) = guard.enter_handshake(ip("10.0.0.1")) else { unreachable!() };
        drop(handshake);
        // Two connections open: one past the connection cap, with or without a handshake.
        assert!(guard.enter_handshake(ip("10.0.0.1")).is_none());
        assert!(guard.enter(ip("10.0.0.1")).is_none());
        let report = guard.report();
        assert_eq!(report["refusals"]["tlsHandshakesPerAddress"], json!(1));
        assert_eq!(report["refusals"]["connectionsPerAddress"], json!(2));
        drop((established, slot));
        assert_eq!(guard.report()["usage"]["connections"], json!(0));
        assert_eq!(guard.report()["usage"]["tlsHandshakes"], json!(0));
    }
}
