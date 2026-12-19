//! Connection-level abuse controls for the document server, keyed by the peer's IP address.
//!
//! - [`GuardedListener`] wraps any axum listener: at most `connectionsPerAddress` open
//!   connections per address (extra ones are closed on accept), and every HTTP/1 request head
//!   must arrive within `requestHeadTimeoutMillis` of the connection opening or of the previous
//!   response, so idle and slowly trickled request heads cannot hold connections forever.
//!   Upgraded WebSocket connections are exempt; their count is bounded by the socket budgets and quotas.
//! - [`guard_requests`] refuses every request from an address that has spent its failed
//!   authentication budget (`authFailureBurst`, refilled at `authFailuresPerMinute`) with
//!   `429 rate_limited`, `"quota": "authFailures"` and `Retry-After`.
//!
//! Both act only when the router is served through a [`GuardedListener`] with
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
}
impl AddressLimits {
    fn json(&self) -> Value {
        json!({"connectionsPerAddress":self.connections_per_address,
            "requestHeadTimeoutMillis":u64::try_from(self.request_head_timeout.as_millis())
                .unwrap_or(u64::MAX),
            "authFailuresPerMinute":self.auth_failures_per_minute,
            "authFailureBurst":self.auth_failure_burst})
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
}
#[derive(Default)]
struct AddressState {
    open: BTreeMap<IpAddr, usize>,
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
    /// Open one connection for `ip`, or count the refusal.
    fn enter(self: &Arc<Self>, ip: IpAddr) -> Option<AddressSlot> {
        let mut state = self.state();
        let open = state.open.entry(ip).or_default();
        if *open >= self.limits.connections_per_address {
            state.counters.connections_refused =
                state.counters.connections_refused.saturating_add(1);
            return None;
        }
        *open += 1;
        Some(AddressSlot { guard: self.clone(), ip })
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
                "connections":state.open.values().sum::<usize>(),"blockedAddresses":blocked},
            "refusals":{"connectionsPerAddress":c.connections_refused,
                "idleConnectionsClosed":c.idle_connections_closed,
                "slowRequestHeadsClosed":c.slow_request_heads_closed,
                "authenticationFailures":c.authentication_failures,
                "blockedRequests":c.blocked_requests,"socketsRefused":c.sockets_refused}})
    }
}

/// One open connection of an address; dropping it releases the slot.
struct AddressSlot {
    guard: Arc<AddressGuard>,
    ip: IpAddr,
}
impl Drop for AddressSlot {
    fn drop(&mut self) {
        let mut state = self.guard.state();
        if let Some(open) = state.open.get_mut(&self.ip) {
            *open = open.saturating_sub(1);
            if *open == 0 {
                state.open.remove(&self.ip);
            }
        }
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
}
impl<L> GuardedListener<L> {
    pub(super) fn new(inner: L, guard: Arc<AddressGuard>) -> Self {
        Self { inner, guard }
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
            let Some(slot) = self.guard.enter(PeerAddress(address).ip()) else {
                drop(io);
                continue;
            };
            let timeout = self.guard.limits.request_head_timeout;
            return (
                GuardedConnection {
                    io,
                    phase: Phase::Head { received: false },
                    deadline: Box::pin(tokio::time::sleep(timeout)),
                    timeout,
                    tail: [0; 3],
                    slot,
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
    slot: AddressSlot,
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
            this.slot.guard.closed(received);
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

    fn guard(per_address: usize, burst: u64) -> Arc<AddressGuard> {
        Arc::new(AddressGuard::new(AddressLimits {
            connections_per_address: per_address,
            request_head_timeout: Duration::from_secs(1),
            auth_failures_per_minute: 60,
            auth_failure_burst: burst,
        }))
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
            let Some(slot) = guard.enter([10, 0, 0, 1].into()) else { unreachable!() };
            let mut connection = GuardedConnection {
                io: (),
                phase: Phase::Head { received: false },
                deadline: Box::pin(tokio::time::sleep(Duration::from_secs(1))),
                timeout: Duration::from_secs(1),
                tail: [0; 3],
                slot,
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
}
