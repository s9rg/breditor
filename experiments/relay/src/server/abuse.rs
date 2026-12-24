//! Connection-level abuse controls for the document server (`serve-documents`) and the single-room
//! relay (`serve`), keyed by the peer's address group (see [`AddressLimits::group`]): an IPv4
//! address (an IPv4-mapped or NAT64 `64:ff9b::/96` peer counts as its IPv4 address), or an IPv6
//! address's leading `ipv6PrefixLength` bits (default /64), so one host cannot evade the limits by
//! rotating through the addresses of its prefix. Link-local peers are also keyed by the interface
//! they arrived on.
//!
//! - [`GuardedListener`] wraps any axum listener: at most `connectionsPerAddress` open
//!   connections per address (extra ones are closed on accept), and every HTTP/1 request head
//!   must arrive within `requestHeadTimeoutMillis` of the connection opening or of the previous
//!   response, so idle and slowly trickled request heads cannot hold connections forever.
//!   Upgraded WebSocket connections are exempt from the deadline; their count is bounded by the
//!   socket budgets and quotas. After the upgrade the listener throttles every inbound WebSocket
//!   byte (all frames, fragments, headers and masks) at `socketBytesPerMinute` with
//!   `socketByteBurst` plus one largest message of slack: past it, reading pauses (TCP
//!   backpressure) instead of refusing.
//! - With TLS ([`super::DocumentServer::guarded_tls_listener`],
//!   [`ConnectionGuard::guarded_tls_listener`]) the address slot is taken before the handshake
//!   starts: a handshake counts toward `connectionsPerAddress`, at most `tlsHandshakesPerAddress`
//!   may be pending per address, and each must finish within `tlsHandshakeTimeoutMillis`.
//! - [`guard_requests`] refuses every request from an address that has spent its failed
//!   authentication budget (`authFailureBurst`, refilled at `authFailuresPerMinute`) with
//!   `429 rate_limited`, `"quota": "authFailures"` and `Retry-After`.
//!
//! - [`SocketBytes`] meters every inbound frame of each authenticated room socket: text, binary,
//!   ping, pong and close frames each cost their payload plus [`FRAME_OVERHEAD`] bytes
//!   (`socketBytesPerMinute`/`socketByteBurst`), and pings also take a token of the socket's ping
//!   bucket (`socketPingsPerMinute`/`socketPingBurst`). A text message past the byte bucket gets
//!   `rate_limited`, `"quota": "messageBytes"`; a ping or pong past either bucket is refused
//!   without a reply of the relay's own (the WebSocket library still keeps at most one automatic
//!   pong queued, whatever the rate). A socket that keeps sending through
//!   [`BYTE_REFUSALS_BEFORE_CLOSE`] such refusals in a row is closed.
//!
//! The address limits act only when the router is served through a [`GuardedListener`] with
//! `into_make_service_with_connect_info::<PeerAddress>()`, as `serve-documents` and `serve` do;
//! behind a reverse proxy every client shares the proxy's address unless the host lists the proxy
//! in [`TrustedProxies`] (opt-in, empty by default).
//!
//! With trusted proxies, a connection whose TCP peer is inside a trusted network takes no address
//! slot on accept (nor TLS handshake slot). Instead [`guard_requests`] derives each request's
//! client from the proxy's configured `X-Forwarded-For` or `Forwarded` header (see [`TrustedProxies`];
//! unusable headers fall back to the proxy's own address) and holds one of the client's
//! `connectionsPerAddress` slots until the response body has been sent, or, for a WebSocket
//! upgrade, until the socket closes. A request over the client's cap is answered
//! `429 rate_limited`, `"quota": "connectionsPerAddress"` (closing the connection would drop the
//! proxy's other clients). The failed-authentication budget and the rooms' socket quotas charge
//! the derived client. An untrusted peer's headers are never read.
mod forwarded;
use axum::{
    extract::{ConnectInfo, Request, State, connect_info::Connected},
    http::{HeaderMap, HeaderValue, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    serve::{IncomingStream, Listener},
};
use forwarded::Client;
pub use forwarded::{ForwardedHeader, MAX_TRUSTED_PROXY_NETWORKS, TrustedProxies};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    future::Future,
    io,
    net::{IpAddr, Ipv4Addr, SocketAddr},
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
    /// Refill rate (pings per minute) and capacity of each room socket's ping bucket.
    pub socket_pings_per_minute: u64,
    pub socket_ping_burst: u64,
}

const MIB: u64 = 1024 * 1024;

/// The per-address and per-socket keys of a `limits` object: the document API's `limits` and the
/// single-room relay operations configuration's `limits` accept the same keys, defaults and ranges.
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct RawAddressLimits {
    pub connections_per_address: Option<usize>,
    pub request_head_timeout_millis: Option<u64>,
    pub auth_failures_per_minute: Option<u64>,
    pub auth_failure_burst: Option<u64>,
    pub ipv6_prefix_length: Option<u8>,
    pub tls_handshakes_per_address: Option<usize>,
    pub tls_handshake_timeout_millis: Option<u64>,
    pub socket_bytes_per_minute: Option<u64>,
    pub socket_byte_burst: Option<u64>,
    pub socket_pings_per_minute: Option<u64>,
    pub socket_ping_burst: Option<u64>,
}

fn bounded<T: PartialOrd + Copy>(value: Option<T>, default: T, min: T, max: T) -> crate::Result<T> {
    let value = value.unwrap_or(default);
    if value < min || value > max {
        return Err(crate::Error::Contract("address limit out of range"));
    }
    Ok(value)
}

impl AddressLimits {
    /// Validate `raw` against the shared defaults and ranges.
    pub(super) fn compile(raw: &RawAddressLimits) -> crate::Result<Self> {
        let millis = |value, default, min, max| {
            bounded(value, default, min, max).map(std::time::Duration::from_millis)
        };
        Ok(Self {
            connections_per_address: bounded(raw.connections_per_address, 256, 1, 4096)?,
            request_head_timeout: millis(raw.request_head_timeout_millis, 30_000, 1_000, 120_000)?,
            auth_failures_per_minute: bounded(raw.auth_failures_per_minute, 60, 1, 100_000)?,
            auth_failure_burst: bounded(raw.auth_failure_burst, 30, 1, 100_000)?,
            ipv6_prefix_length: bounded(raw.ipv6_prefix_length, 64, 32, 128)?,
            tls_handshakes_per_address: bounded(raw.tls_handshakes_per_address, 16, 1, 4096)?,
            tls_handshake_timeout: millis(raw.tls_handshake_timeout_millis, 10_000, 1_000, 60_000)?,
            socket_bytes_per_minute: bounded(
                raw.socket_bytes_per_minute,
                64 * MIB,
                MIB,
                64 * 1024 * MIB,
            )?,
            socket_byte_burst: bounded(
                raw.socket_byte_burst,
                16 * MIB,
                MIN_BYTE_BURST,
                4 * 1024 * MIB,
            )?,
            socket_pings_per_minute: bounded(raw.socket_pings_per_minute, 60, 1, 60_000)?,
            socket_ping_burst: bounded(raw.socket_ping_burst, 16, 1, 10_000)?,
        })
    }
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
            "socketByteBurst":self.socket_byte_burst,
            "socketPingsPerMinute":self.socket_pings_per_minute,
            "socketPingBurst":self.socket_ping_burst})
    }
    /// The address group `peer` is limited as.
    ///
    /// - IPv4 peers are exact. So are IPv4-mapped (`::ffff:0:0/96`) and NAT64 well-known-prefix
    ///   (`64:ff9b::/96`, RFC 6052) peers, which count as the IPv4 address in their low 32 bits:
    ///   behind a stateless translator (SIIT) every IPv4 client would otherwise share one /64.
    /// - Other IPv6 peers are grouped by their leading [`Self::ipv6_prefix_length`] bits.
    /// - Link-local peers (`fe80::/10`) are grouped by those bits *and* the interface scope the
    ///   kernel received them on. Every link-local address is in `fe80::/64`, so without the scope
    ///   all link-local peers on every interface would share one group. Their interface
    ///   identifiers are chosen freely by any host on the link, so the scope (not the full
    ///   address) is the unit: at the default /64 all link-local peers of one interface share one
    ///   group, and an attacker on a link cannot mint new groups by rotating identifiers. Only
    ///   `ipv6PrefixLength: 128` makes each link-local address its own group, as for every range.
    ///
    /// Unique-local (`fc00::/7`), loopback (`::1`), 6to4 (`2002::/16`) and Teredo (`2001::/32`)
    /// peers have no special case: they group by prefix like global addresses.
    pub(super) fn group(&self, peer: SocketAddr) -> AddressGroup {
        let v6 = match peer {
            SocketAddr::V4(v4) => return AddressGroup { ip: IpAddr::V4(*v4.ip()), scope: 0 },
            SocketAddr::V6(v6) => v6,
        };
        let octets = v6.ip().octets();
        let embedded = Ipv4Addr::new(octets[12], octets[13], octets[14], octets[15]);
        if v6.ip().to_ipv4_mapped().is_some() || octets[..12] == NAT64_WELL_KNOWN_PREFIX {
            return AddressGroup { ip: IpAddr::V4(embedded), scope: 0 };
        }
        let bits = u32::from(self.ipv6_prefix_length.min(128));
        let mask = u128::MAX.checked_shl(128 - bits).unwrap_or(0);
        let scope = if v6.ip().is_unicast_link_local() { v6.scope_id() } else { 0 };
        AddressGroup { ip: IpAddr::V6((u128::from(*v6.ip()) & mask).into()), scope }
    }
}

/// The leading 96 bits of the NAT64 well-known prefix `64:ff9b::/96` (RFC 6052).
const NAT64_WELL_KNOWN_PREFIX: [u8; 12] = [0, 0x64, 0xff, 0x9b, 0, 0, 0, 0, 0, 0, 0, 0];

/// The key of one peer address group (see [`AddressLimits::group`]): the grouped address bits and,
/// for link-local IPv6 peers only, the interface scope they arrived on (otherwise 0). Never
/// reported or logged.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(super) struct AddressGroup {
    ip: IpAddr,
    scope: u32,
}

/// The peer of one connection accepted by a [`GuardedListener`]; the router's connect info.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PeerAddress(pub SocketAddr);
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
    socket_pings_refused: u64,
    sockets_closed_for_pings: u64,
    socket_read_pauses: u64,
    /// Requests from a trusted proxy limited as the client it forwarded.
    forwarded_requests: u64,
    /// Requests from a trusted proxy limited as the proxy (no usable forwarded client).
    proxy_fallbacks: u64,
}
#[derive(Default)]
struct AddressState {
    /// Open connections (and TLS handshakes in progress) per address group.
    open: BTreeMap<AddressGroup, usize>,
    /// TLS handshakes in progress per address group.
    handshaking: BTreeMap<AddressGroup, usize>,
    /// Failure bucket units and the clock reading they were computed at.
    failures: BTreeMap<AddressGroup, (u64, u64)>,
    counters: Counters,
}

/// [`AddressGuard::metrics`]: open connections and refusal counters, never an address.
#[derive(Clone, Copy, Debug)]
pub(super) struct AddressMetrics {
    pub connections: u64,
    pub tls_handshakes: u64,
    pub blocked_addresses: u64,
    /// Cumulative counters under a closed set of reason names, in a fixed order.
    pub refusals: [(&'static str, u64); 13],
}

/// Monotonic milliseconds (injectable under test, shared with the tenant quotas).
pub(super) type GuardClock = Arc<dyn Fn() -> u64 + Send + Sync>;

/// Live per-address state shared by a document server's listener, middleware and sockets.
pub(super) struct AddressGuard {
    limits: AddressLimits,
    clock: Mutex<GuardClock>,
    state: Mutex<AddressState>,
    /// Reverse proxies whose forwarded headers name the client (empty: none read).
    trusted: Mutex<Arc<TrustedProxies>>,
}
impl AddressGuard {
    pub(super) fn new(limits: AddressLimits) -> Self {
        let start = std::time::Instant::now();
        let clock: GuardClock =
            Arc::new(move || u64::try_from(start.elapsed().as_millis()).unwrap_or(u64::MAX));
        Self {
            limits,
            clock: Mutex::new(clock),
            state: Mutex::default(),
            trusted: Mutex::default(),
        }
    }
    pub(super) fn set_trusted_proxies(&self, proxies: TrustedProxies) {
        *self.trusted.lock().unwrap_or_else(PoisonError::into_inner) = Arc::new(proxies);
    }
    fn trusted(&self) -> Arc<TrustedProxies> {
        self.trusted.lock().unwrap_or_else(PoisonError::into_inner).clone()
    }
    /// `peer` is a trusted proxy: its connections take no address slot on accept, and its
    /// requests take their client's slot in [`guard_requests`].
    fn trusted_peer(&self, peer: SocketAddr) -> bool {
        self.trusted().contains(peer.ip())
    }
    /// The address one request from `peer` is limited as, with the client's connection slot when
    /// `peer` is a trusted proxy; `None` (the refusal counted) when that client is at its cap.
    fn client(self: &Arc<Self>, peer: SocketAddr, headers: &HeaderMap) -> Option<ClientAddress> {
        let address = match self.trusted().client(peer, headers) {
            Client::Direct => return Some(ClientAddress { address: peer, slot: None }),
            Client::Forwarded(client) => {
                let mut state = self.state();
                state.counters.forwarded_requests =
                    state.counters.forwarded_requests.saturating_add(1);
                client
            }
            Client::Fallback(_) => {
                let mut state = self.state();
                state.counters.proxy_fallbacks = state.counters.proxy_fallbacks.saturating_add(1);
                peer
            }
        };
        let slot = self.enter(address)?;
        Some(ClientAddress { address, slot: Some(Arc::new(slot)) })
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
    fn units(&self, state: &AddressState, ip: AddressGroup, now: u64) -> u64 {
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
    pub(super) fn admit(&self, peer: SocketAddr) -> Result<(), u64> {
        let ip = self.limits.group(peer);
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
    /// Spend one failed-authentication token of `peer`'s address group.
    pub(super) fn authentication_failed(&self, peer: SocketAddr) {
        let ip = self.limits.group(peer);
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
        let full: Vec<AddressGroup> = state
            .failures
            .keys()
            .copied()
            .filter(|ip| self.units(state, *ip, now) >= capacity)
            .collect();
        if full.is_empty() {
            let mut by_age: Vec<(u64, AddressGroup)> =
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
    /// Open one connection for `peer`'s address group, or count the refusal.
    fn enter(self: &Arc<Self>, peer: SocketAddr) -> Option<AddressSlot> {
        let ip = self.limits.group(peer);
        let mut state = self.state();
        if state.open.get(&ip).copied().unwrap_or(0) >= self.limits.connections_per_address {
            state.counters.connections_refused =
                state.counters.connections_refused.saturating_add(1);
            return None;
        }
        *state.open.entry(ip).or_default() += 1;
        Some(AddressSlot { guard: self.clone(), ip })
    }
    /// Before a TLS handshake: one connection slot and one handshake slot for `peer`'s address
    /// group, or the refusal counted (`connectionsPerAddress` or `tlsHandshakesPerAddress`). A
    /// trusted proxy takes neither: its requests take their clients' slots.
    pub(super) fn enter_handshake(
        self: &Arc<Self>,
        peer: SocketAddr,
    ) -> Option<(Option<AddressSlot>, Option<HandshakeSlot>)> {
        if self.trusted_peer(peer) {
            return Some((None, None));
        }
        let group = self.limits.group(peer);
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
        let slot = self.enter(peer)?;
        let mut state = self.state();
        *state.handshaking.entry(group).or_default() += 1;
        Some((Some(slot), Some(HandshakeSlot { guard: self.clone(), ip: group })))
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
        let trusted = self.trusted();
        let mut report = json!({"limits":self.limits.json(),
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
                "socketsClosedForBytes":c.sockets_closed_for_bytes,
                "socketPings":c.socket_pings_refused,
                "socketsClosedForPings":c.sockets_closed_for_pings,
                "socketReadPauses":c.socket_read_pauses}});
        // Only when configured, so a relay without trusted proxies reports exactly as before.
        if !trusted.is_empty() {
            report["trustedProxies"] = json!({"networks":trusted.len(),
                "header":trusted.header().name(),
                "forwardedRequests":c.forwarded_requests,"fallbackRequests":c.proxy_fallbacks});
        }
        report
    }
    /// The operator metrics view of [`Self::report`]: the same aggregates (no address), with the
    /// refusal counters under fixed `snake_case` names.
    pub(super) fn metrics(&self) -> AddressMetrics {
        let now = self.now();
        let state = self.state();
        let blocked = state
            .failures
            .keys()
            .filter(|ip| self.units(&state, **ip, now) < UNITS_PER_FAILURE)
            .count();
        let c = state.counters;
        let count = |value: usize| u64::try_from(value).unwrap_or(u64::MAX);
        AddressMetrics {
            connections: count(state.open.values().sum::<usize>()),
            tls_handshakes: count(state.handshaking.values().sum::<usize>()),
            blocked_addresses: count(blocked),
            refusals: [
                ("connections_per_address", c.connections_refused),
                ("idle_connections_closed", c.idle_connections_closed),
                ("slow_request_heads_closed", c.slow_request_heads_closed),
                ("authentication_failures", c.authentication_failures),
                ("blocked_requests", c.blocked_requests),
                ("sockets_refused", c.sockets_refused),
                ("tls_handshakes_per_address", c.handshakes_refused),
                ("tls_handshakes_timed_out", c.handshakes_timed_out),
                ("socket_bytes", c.socket_bytes_refused),
                ("sockets_closed_for_bytes", c.sockets_closed_for_bytes),
                ("socket_pings", c.socket_pings_refused),
                ("sockets_closed_for_pings", c.sockets_closed_for_pings),
                ("socket_read_pauses", c.socket_read_pauses),
            ],
        }
    }
    /// A fresh inbound byte meter for one room socket.
    pub(super) fn byte_meter(self: &Arc<Self>) -> SocketBytes {
        SocketBytes { guard: self.clone(), bucket: None, pings: None, refused_in_row: 0 }
    }
}

/// Consecutive refusals (per-socket bytes or pings, or tenant bytes) after which a room socket is
/// closed: a client that honours `retryAfter` never reaches it.
pub(super) const BYTE_REFUSALS_BEFORE_CLOSE: u32 = 16;
const BYTE_UNITS: u64 = 60_000;
const PING_UNITS: u64 = 60_000;
/// The `quota` of a socket byte-rate refusal (per-socket and tenant buckets alike).
pub(super) const MESSAGE_BYTES: &str = "messageBytes";
/// Every byte bucket holds at least one largest socket message, so any single message is
/// admitted once its bucket is full.
pub(super) const MIN_BYTE_BURST: u64 = super::wire::MAX_MESSAGE as u64;
/// Bytes charged per inbound WebSocket frame on top of its payload: the largest client frame
/// header (2 bytes, an 8-byte extended length and a 4-byte mask). A message's charge is capped at
/// the bucket's capacity, so a full bucket still admits any single largest message.
pub(super) const FRAME_OVERHEAD: u64 = 14;

/// What became of one inbound control frame (ping or pong) on a metered socket.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ControlFrame {
    /// Charged; a ping is answered.
    Admitted,
    /// Past the byte or ping bucket: counted, and not answered by the relay (tungstenite keeps
    /// one automatic pong queued regardless, so a flood is bounded by closing, not by silence).
    Refused,
    /// Refused, and the socket has reached [`BYTE_REFUSALS_BEFORE_CLOSE`] in a row: close it.
    Close,
}

/// One room socket's inbound byte bucket (`socketByteBurst` bytes, refilled at
/// `socketBytesPerMinute`) and ping bucket (`socketPingBurst`, refilled at
/// `socketPingsPerMinute`), on the address guard's clock and counted in its report.
pub(crate) struct SocketBytes {
    guard: Arc<AddressGuard>,
    /// Units (a byte is [`BYTE_UNITS`]) and the clock reading they were computed at; `None`
    /// while full.
    bucket: Option<(u64, u64)>,
    /// Ping units (a ping is [`PING_UNITS`]) and their clock reading; `None` while full.
    pings: Option<(u64, u64)>,
    refused_in_row: u32,
}
impl SocketBytes {
    fn capacity(&self) -> u64 {
        self.guard.limits.socket_byte_burst.saturating_mul(BYTE_UNITS)
    }
    fn units(&self, now: u64) -> u64 {
        let limits = &self.guard.limits;
        self.bucket.map_or(self.capacity(), |(units, at)| {
            units
                .saturating_add(
                    now.saturating_sub(at).saturating_mul(limits.socket_bytes_per_minute),
                )
                .min(self.capacity())
        })
    }
    fn ping_units(&self, now: u64) -> u64 {
        let limits = &self.guard.limits;
        let capacity = limits.socket_ping_burst.saturating_mul(PING_UNITS);
        self.pings.map_or(capacity, |(units, at)| {
            units
                .saturating_add(
                    now.saturating_sub(at).saturating_mul(limits.socket_pings_per_minute),
                )
                .min(capacity)
        })
    }
    /// The charge of one frame with `payload` bytes: payload plus [`FRAME_OVERHEAD`], at most the
    /// bucket's capacity.
    fn cost(&self, payload: usize) -> u64 {
        u64::try_from(payload)
            .unwrap_or(u64::MAX)
            .saturating_add(FRAME_OVERHEAD)
            .saturating_mul(BYTE_UNITS)
            .min(self.capacity())
    }
    /// Whether a text message of `bytes` fits the bucket now, without spending it; `Err` is the
    /// socket's `rate_limited` reply, counted in the address report.
    pub(super) fn check(&mut self, bytes: usize) -> Result<(), Value> {
        let now = self.guard.now();
        let units = self.units(now);
        let cost = self.cost(bytes);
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
    /// Spend an admitted text message of `bytes` (after [`Self::check`]) and reset the refusal run.
    pub(super) fn spend(&mut self, bytes: usize) {
        self.charge(bytes);
        self.refused_in_row = 0;
    }
    /// Spend a frame's bytes unconditionally (binary and close frames, which end the socket).
    pub(super) fn charge(&mut self, payload: usize) {
        let now = self.guard.now();
        let units = self.units(now);
        self.bucket = Some((units.saturating_sub(self.cost(payload)), now));
    }
    /// Meter one inbound ping (`ping`) or pong of `payload` bytes: a ping takes one token of the
    /// ping bucket, and both take their bytes. A refused frame is not charged; an admitted one
    /// does not reset the refusal run (only an admitted text message does).
    pub(super) fn control(&mut self, ping: bool, payload: usize) -> ControlFrame {
        let now = self.guard.now();
        let pings = self.ping_units(now);
        let units = self.units(now);
        let cost = self.cost(payload);
        let ping_refused = ping && pings < PING_UNITS;
        if !ping_refused && units >= cost {
            self.bucket = Some((units - cost, now));
            if ping {
                self.pings = Some((pings - PING_UNITS, now));
            }
            return ControlFrame::Admitted;
        }
        self.bucket = Some((units, now));
        self.pings = Some((pings, now));
        {
            let mut state = self.guard.state();
            let counter = if ping_refused {
                &mut state.counters.socket_pings_refused
            } else {
                &mut state.counters.socket_bytes_refused
            };
            *counter = counter.saturating_add(1);
        }
        if self.refusal_closes(ping_refused) { ControlFrame::Close } else { ControlFrame::Refused }
    }
    /// Note one byte refusal (from this bucket or the tenant's); `true` once the socket has
    /// reached [`BYTE_REFUSALS_BEFORE_CLOSE`] in a row and must close (counted).
    pub(super) fn refused(&mut self) -> bool {
        self.refusal_closes(false)
    }
    fn refusal_closes(&mut self, ping: bool) -> bool {
        self.refused_in_row = self.refused_in_row.saturating_add(1);
        if self.refused_in_row < BYTE_REFUSALS_BEFORE_CLOSE {
            return false;
        }
        let mut state = self.guard.state();
        let counter = if ping {
            &mut state.counters.sockets_closed_for_pings
        } else {
            &mut state.counters.sockets_closed_for_bytes
        };
        *counter = counter.saturating_add(1);
        true
    }
}

fn release(counts: &mut BTreeMap<AddressGroup, usize>, ip: AddressGroup) {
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
    ip: AddressGroup,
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
    ip: AddressGroup,
}
impl Drop for HandshakeSlot {
    fn drop(&mut self) {
        release(&mut self.guard.state().handshaking, self.ip);
    }
}

/// The address a request is limited as (see [`guard_requests`]): the TCP peer, or the client a
/// trusted proxy forwarded, which then holds one of that client's connection slots for as long as
/// any clone lives (the response body, or the upgraded socket's quota). Never reported or logged.
#[derive(Clone)]
pub(super) struct ClientAddress {
    pub(super) address: SocketAddr,
    slot: Option<Arc<AddressSlot>>,
}
impl std::fmt::Debug for ClientAddress {
    // No address in debug output.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("ClientAddress")
    }
}

fn rate_limited(quota: &str, retry_after: u64) -> Response {
    let body = json!({"kind":"error","code":"rate_limited","quota":quota,"retryAfter":retry_after});
    let mut response = (
        StatusCode::TOO_MANY_REQUESTS,
        [("content-type", "application/json"), ("cache-control", "no-store")],
        body.to_string(),
    )
        .into_response();
    response.headers_mut().insert("retry-after", HeaderValue::from(retry_after));
    response
}

/// Derive the request's client (the peer, or what a trusted proxy forwarded, taking its
/// connection slot) and record it as a [`ClientAddress`] extension; refuse requests from an
/// address that spent its failed-authentication budget, and charge responses marked
/// [`AuthenticationRefused`]. Without [`PeerAddress`] connect info, a no-op.
pub(super) async fn guard_requests(
    State(guard): State<Arc<AddressGuard>>,
    mut request: Request,
    next: Next,
) -> Response {
    let Some(peer) = request.extensions().get::<ConnectInfo<PeerAddress>>().map(|info| info.0.0)
    else {
        return next.run(request).await;
    };
    let Some(client) = guard.client(peer, request.headers()) else {
        return rate_limited("connectionsPerAddress", 1);
    };
    let address = client.address;
    if let Err(retry_after) = guard.admit(address) {
        return rate_limited("authFailures", retry_after);
    }
    let slot = client.slot.clone();
    request.extensions_mut().insert(client);
    let response = next.run(request).await;
    if response.extensions().get::<AuthenticationRefused>().is_some() {
        guard.authentication_failed(address);
    }
    match slot {
        // The proxied client's slot stays taken until its response body is sent.
        Some(slot) => response.map(|body| axum::body::Body::new(SlotBody { body, _slot: slot })),
        None => response,
    }
}

/// A response body holding a proxied client's connection slot until it is dropped.
struct SlotBody {
    body: axum::body::Body,
    _slot: Arc<AddressSlot>,
}
impl http_body::Body for SlotBody {
    type Data = axum::body::Bytes;
    type Error = axum::Error;
    fn poll_frame(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
    ) -> Poll<Option<Result<http_body::Frame<Self::Data>, Self::Error>>> {
        Pin::new(&mut self.body).poll_frame(cx)
    }
    fn is_end_stream(&self) -> bool {
        self.body.is_end_stream()
    }
    fn size_hint(&self) -> http_body::SizeHint {
        self.body.size_hint()
    }
}

/// Validated per-address and per-socket limits for the single-room relay (`serve`): the `limits`
/// object of its `breditor/relay-operations` configuration, with the same keys, defaults and
/// ranges as the document API's `limits` (`connectionsPerAddress`, `requestHeadTimeoutMillis`,
/// `authFailuresPerMinute`, `authFailureBurst`, `ipv6PrefixLength`, `tlsHandshakesPerAddress`,
/// `tlsHandshakeTimeoutMillis`, `socketBytesPerMinute`, `socketByteBurst`,
/// `socketPingsPerMinute`, `socketPingBurst`). The default is every key's default.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ConnectionLimits(pub(super) AddressLimits);
impl Default for ConnectionLimits {
    fn default() -> Self {
        Self(
            AddressLimits::compile(&RawAddressLimits::default())
                .unwrap_or_else(|_| unreachable!("the defaults are in range")),
        )
    }
}
impl ConnectionLimits {
    pub(super) fn from_raw(raw: &RawAddressLimits) -> crate::Result<Self> {
        AddressLimits::compile(raw).map(Self)
    }
    /// The limits as reported (`limits` of [`ConnectionGuard::report`]).
    #[must_use]
    pub fn json(&self) -> Value {
        self.0.json()
    }
}

/// The per-address and per-socket controls of a router other than the document server's (the
/// single-room `serve` router), enforced exactly as `serve-documents` enforces its own: serve the
/// router returned by [`Self::attach`] through [`Self::guarded_listener`] or
/// [`Self::guarded_tls_listener`] with `into_make_service_with_connect_info::<PeerAddress>()`.
#[derive(Clone)]
pub struct ConnectionGuard {
    guard: Arc<AddressGuard>,
}
impl ConnectionGuard {
    /// Fresh per-address state for `limits`.
    #[must_use]
    pub fn new(limits: ConnectionLimits) -> Self {
        Self { guard: Arc::new(AddressGuard::new(limits.0)) }
    }
    /// Enforce the failed-authentication budget on every route (`429 rate_limited`,
    /// `"quota": "authFailures"`) and meter the router's room sockets (refused credentials are
    /// charged to the peer's address; every inbound frame to the socket's byte and ping buckets).
    pub fn attach(&self, router: axum::Router) -> axum::Router {
        router
            .layer(axum::Extension(self.clone()))
            .layer(axum::middleware::from_fn_with_state(self.guard.clone(), guard_requests))
    }
    /// Wrap `listener` with the per-address connection cap and request-head deadline, and the
    /// upgraded sockets' wire throttle.
    pub fn guarded_listener<L>(&self, listener: L) -> GuardedListener<L> {
        GuardedListener::new(listener, self.guard.clone())
    }
    /// [`Self::guarded_listener`] over TLS, the per-address limits applied before each handshake
    /// (as [`super::DocumentServer::guarded_tls_listener`]).
    /// # Errors
    /// The TCP listener's address error.
    pub fn guarded_tls_listener(
        &self,
        listener: tokio::net::TcpListener,
        config: Arc<rustls::ServerConfig>,
    ) -> io::Result<GuardedListener<super::TlsListener>> {
        let tls = super::TlsListener::with_address_guard(listener, config, self.guard.clone())?;
        Ok(GuardedListener::admitted(tls, self.guard.clone()))
    }
    /// Limits, open connections, blocked addresses and refusal counters (aggregates only; no
    /// address is listed), shaped like the document server's address report.
    #[must_use]
    pub fn report(&self) -> Value {
        self.guard.report()
    }
    /// Replace the monotonic millisecond clock behind the buckets (tests).
    pub fn set_clock(&self, clock: Arc<dyn Fn() -> u64 + Send + Sync>) {
        self.guard.set_clock(clock);
    }
    /// Read the client address from requests whose TCP peer is one of `proxies` (see
    /// [`TrustedProxies`]); the default, empty, reads no header.
    pub fn set_trusted_proxies(&self, proxies: TrustedProxies) {
        self.guard.set_trusted_proxies(proxies);
    }
    pub(super) fn quota(&self, client: Option<ClientAddress>) -> Arc<dyn super::RoomQuota> {
        Arc::new(AddressQuota { guard: self.guard.clone(), client })
    }
    pub(super) fn socket_refused(&self) {
        self.guard.socket_refused();
    }
    pub(super) fn metrics(&self) -> AddressMetrics {
        self.guard.metrics()
    }
}

/// A single-room socket's view of a [`ConnectionGuard`]: no tenant quotas, only the per-socket
/// meter and the client's failed-authentication budget (and, for a proxied client, its
/// connection slot, held while the socket lives).
struct AddressQuota {
    guard: Arc<AddressGuard>,
    client: Option<ClientAddress>,
}
impl super::RoomQuota for AddressQuota {
    fn open_socket(&self, _principal: &str) -> Result<Box<dyn Send + Sync>, Value> {
        Ok(Box::new(()))
    }
    fn admit_write(&self) -> Result<(), Value> {
        Ok(())
    }
    fn admit_request(&self, _principal: &str) -> Result<(), Response> {
        Ok(())
    }
    fn admit_upload(&self) -> Result<(), Response> {
        Ok(())
    }
    fn log_written(&self) {}
    fn byte_meter(&self) -> Option<SocketBytes> {
        Some(self.guard.byte_meter())
    }
    fn authentication_failed(&self) {
        if let Some(client) = &self.client {
            self.guard.authentication_failed(client.address);
        }
    }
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
            let slot = if self.admitted || self.guard.trusted_peer(address) {
                None
            } else {
                let Some(slot) = self.guard.enter(address) else {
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
                    wire: None,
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
    /// After the upgrade: the throttle on every inbound WebSocket byte.
    wire: Option<WireBucket>,
    /// `None` when the inner connection holds its own slot (TLS admitted before the handshake).
    _slot: Option<AddressSlot>,
}

/// Largest single read while the wire throttle limits it.
const THROTTLED_READ: usize = 16 * 1024;
/// A paused read rechecks the bucket at least this often (the clock may be injected).
const MAX_READ_PAUSE: Duration = Duration::from_millis(250);

/// An upgraded connection's inbound wire bytes: every byte read (all frames, fragments, headers
/// and masks), refilled at `socketBytesPerMinute` up to `socketByteBurst` plus one largest message
/// of slack, so refused messages still reach the message meter and get their `rate_limited` reply
/// while frames it never sees (fragments of an unfinished message) stay bounded.
struct WireBucket {
    /// Units (a byte is [`BYTE_UNITS`]) and the guard clock reading they were computed at.
    units: u64,
    at: u64,
    paused: bool,
}
impl WireBucket {
    fn capacity(limits: &AddressLimits) -> u64 {
        limits
            .socket_byte_burst
            .saturating_add(MIN_BYTE_BURST + FRAME_OVERHEAD)
            .saturating_mul(BYTE_UNITS)
    }
    fn full(guard: &AddressGuard) -> Self {
        Self { units: Self::capacity(&guard.limits), at: guard.now(), paused: false }
    }
    /// Bytes that may be read at `now`.
    fn available(&mut self, limits: &AddressLimits, now: u64) -> u64 {
        self.units = self
            .units
            .saturating_add(
                now.saturating_sub(self.at).saturating_mul(limits.socket_bytes_per_minute),
            )
            .min(Self::capacity(limits));
        self.at = self.at.max(now);
        self.units / BYTE_UNITS
    }
    /// Milliseconds until `bytes` more can be read.
    fn wait(&self, limits: &AddressLimits, bytes: u64) -> u64 {
        bytes
            .saturating_mul(BYTE_UNITS)
            .saturating_sub(self.units)
            .div_ceil(limits.socket_bytes_per_minute)
            .max(1)
    }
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
                    Some(b"101") => {
                        self.phase = Phase::Upgraded;
                        self.wire = Some(WireBucket::full(&self.guard));
                    }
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
        if this.wire.is_some() {
            return this.poll_throttled(cx, buf);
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
impl<Io: AsyncRead + Unpin> GuardedConnection<Io> {
    /// An upgraded read within the wire throttle: pause (counted once per pause) while the bucket
    /// is empty, and never read more than it holds.
    fn poll_throttled(
        &mut self,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        let limits = self.guard.limits;
        let Some(wire) = self.wire.as_mut() else { return Poll::Ready(Ok(())) };
        let mut available = wire.available(&limits, self.guard.now());
        while available == 0 {
            if !wire.paused {
                wire.paused = true;
                let mut state = self.guard.state();
                state.counters.socket_read_pauses =
                    state.counters.socket_read_pauses.saturating_add(1);
            }
            // Wait for a useful read, not a single byte.
            let wanted = (THROTTLED_READ as u64).min(limits.socket_byte_burst);
            let wait = Duration::from_millis(wire.wait(&limits, wanted)).min(MAX_READ_PAUSE);
            self.deadline.as_mut().reset(Instant::now() + wait);
            if self.deadline.as_mut().poll(cx).is_pending() {
                return Poll::Pending;
            }
            available = wire.available(&limits, self.guard.now());
        }
        wire.paused = false;
        let limit = usize::try_from(available).unwrap_or(usize::MAX);
        let read = if limit >= buf.remaining() {
            let before = buf.filled().len();
            let result = Pin::new(&mut self.io).poll_read(cx, buf);
            if let Poll::Ready(Ok(())) = result {
                buf.filled().len() - before
            } else {
                return result;
            }
        } else {
            let mut chunk = [0_u8; THROTTLED_READ];
            let size = limit.min(THROTTLED_READ);
            let mut small = ReadBuf::new(&mut chunk[..size]);
            match Pin::new(&mut self.io).poll_read(cx, &mut small) {
                Poll::Ready(Ok(())) => {}
                other => return other,
            }
            buf.put_slice(small.filled());
            small.filled().len()
        };
        let spent = u64::try_from(read).unwrap_or(u64::MAX).saturating_mul(BYTE_UNITS);
        wire.units = wire.units.saturating_sub(spent);
        Poll::Ready(Ok(()))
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
            socket_pings_per_minute: 60,
            socket_ping_burst: 4,
        }
    }
    fn guard(per_address: usize, burst: u64) -> Arc<AddressGuard> {
        Arc::new(AddressGuard::new(limits(per_address, burst)))
    }
    /// A peer at `text` (an IP address), with no interface scope.
    fn ip(text: &str) -> SocketAddr {
        SocketAddr::new(text.parse().unwrap_or_else(|_| unreachable!()), 1)
    }
    /// A link-local (or other) IPv6 peer at `text` received on interface `scope`.
    fn scoped(text: &str, scope: u32) -> SocketAddr {
        let ip = text.parse().unwrap_or_else(|_| unreachable!());
        SocketAddr::V6(std::net::SocketAddrV6::new(ip, 1, 0, scope))
    }
    /// The group key of the grouped bits `text` and interface `scope`.
    fn key(text: &str, scope: u32) -> AddressGroup {
        AddressGroup { ip: text.parse().unwrap_or_else(|_| unreachable!()), scope }
    }

    #[test]
    fn failed_authentication_blocks_an_address_at_the_burst_and_refills() {
        let guard = guard(4, 3);
        let now = Arc::new(AtomicU64::new(0));
        let clock = now.clone();
        guard.set_clock(Arc::new(move || clock.load(Ordering::Relaxed)));
        let (a, b) = (ip("10.0.0.1"), ip("10.0.0.2"));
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
        let peer = ip("10.0.0.1");
        let first = guard.enter(peer);
        let second = guard.enter(peer);
        assert!(first.is_some() && second.is_some());
        assert!(guard.enter(peer).is_none());
        assert!(guard.enter(ip("10.0.0.2")).is_some(), "other addresses are separate");
        // IPv4-mapped IPv6 peers count as the same address.
        assert!(guard.enter(ip("::ffff:10.0.0.1")).is_none());
        drop(first);
        assert!(guard.enter(peer).is_some());
        assert_eq!(guard.report()["refusals"]["connectionsPerAddress"], json!(2));
    }

    #[test]
    fn failure_buckets_stay_bounded() {
        let guard = guard(1, 1);
        guard.set_clock(Arc::new(|| 0));
        for n in 0..u32::try_from(MAX_TRACKED_ADDRESSES + 10).unwrap_or(u32::MAX) {
            guard.authentication_failed(SocketAddr::new(IpAddr::from(n.to_be_bytes()), 1));
        }
        assert!(guard.state().failures.len() <= MAX_TRACKED_ADDRESSES);
    }

    #[test]
    fn response_heads_rearm_the_deadline_and_upgrades_end_it() {
        let runtime = tokio::runtime::Builder::new_current_thread().enable_time().build();
        let Ok(runtime) = runtime else { return };
        runtime.block_on(async {
            let guard = guard(1, 1);
            let slot = guard.enter(ip("10.0.0.1"));
            assert!(slot.is_some());
            let mut connection = GuardedConnection {
                io: (),
                phase: Phase::Head { received: false },
                deadline: Box::pin(tokio::time::sleep(Duration::from_secs(1))),
                timeout: Duration::from_secs(1),
                tail: [0; 3],
                guard: guard.clone(),
                wire: None,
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
        let overhead = usize::try_from(FRAME_OVERHEAD).unwrap_or(usize::MAX);
        // 8 MiB burst, refilled at 60 MiB per minute (1 MiB per second).
        let guard = guard(1, 1);
        let now = Arc::new(AtomicU64::new(0));
        let clock = now.clone();
        guard.set_clock(Arc::new(move || clock.load(Ordering::Relaxed)));
        let mut meter = guard.byte_meter();
        // Under the limit; checking alone spends nothing. A message's charge (payload plus frame
        // overhead) is capped at the capacity, so a full bucket admits any single message.
        assert!(meter.check(8 * mib).is_ok());
        assert!(meter.check(8 * mib).is_ok());
        meter.spend(6 * mib - overhead);
        assert!(meter.check(2 * mib - overhead).is_ok());
        assert!(meter.check(2 * mib - overhead + 1).is_err(), "the overhead is charged");
        meter.spend(2 * mib - overhead);
        // Over it: the socket's reply names the whole seconds until the message fits.
        assert_eq!(
            meter.check(3 * mib - overhead),
            Err(json!({"kind":"error","code":"rate_limited","quota":"messageBytes",
                "retryAfter":3}))
        );
        // Each socket has its own bucket.
        assert!(guard.byte_meter().check(8 * mib).is_ok());
        // Recovery on the injected clock.
        now.store(2_999, Ordering::Relaxed);
        assert!(meter.check(3 * mib - overhead).is_err());
        now.store(3_000, Ordering::Relaxed);
        assert!(meter.check(3 * mib - overhead).is_ok());
        meter.spend(3 * mib - overhead);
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
        assert_eq!(report["refusals"]["socketBytes"], json!(3));
        assert_eq!(report["refusals"]["socketsClosedForBytes"], json!(1));
        assert_eq!(report["limits"]["socketByteBurst"], json!(8 * mib));
    }

    #[test]
    fn control_frames_cost_bytes_and_pings_have_their_own_rate() {
        let mib = 1024 * 1024;
        let overhead = usize::try_from(FRAME_OVERHEAD).unwrap_or(usize::MAX);
        // 8 MiB, 1 MiB per second; 4 pings, one per second.
        let guard = guard(1, 1);
        let now = Arc::new(AtomicU64::new(0));
        let clock = now.clone();
        guard.set_clock(Arc::new(move || clock.load(Ordering::Relaxed)));
        let mut meter = guard.byte_meter();
        // At the ping limit: four pings; one past it is dropped, pongs still pass.
        for _ in 0..4 {
            assert_eq!(meter.control(true, 125), ControlFrame::Admitted);
        }
        assert_eq!(meter.control(true, 0), ControlFrame::Refused);
        assert_eq!(meter.control(false, 125), ControlFrame::Admitted);
        // Recovery: one ping per second.
        now.store(999, Ordering::Relaxed);
        assert_eq!(meter.control(true, 0), ControlFrame::Refused);
        now.store(1_000, Ordering::Relaxed);
        assert_eq!(meter.control(true, 0), ControlFrame::Admitted);
        // Control frames spend the byte bucket: once it is empty, pings and pongs are refused
        // too, and text needs their bytes back.
        meter.spend(8 * mib);
        assert_eq!(meter.control(false, 0), ControlFrame::Refused);
        now.store(1_001, Ordering::Relaxed);
        // One millisecond refills 1048 bytes: room for a 50-byte pong, not a 1040-byte one
        // (1054 bytes with its frame overhead).
        assert_eq!(meter.control(false, 1040), ControlFrame::Refused);
        assert_eq!(meter.control(false, 50), ControlFrame::Admitted);
        assert!(meter.check(1048 - overhead).is_err());
        let report = guard.report();
        assert_eq!(report["refusals"]["socketPings"], json!(2));
        assert_eq!(report["refusals"]["socketBytes"], json!(3));
        // A ping flood is closed at the sixteenth refusal in a row, counted as a ping close;
        // admitted control frames do not reset the run (only admitted text does).
        let mut flood = guard.byte_meter();
        for _ in 0..4 {
            assert_eq!(flood.control(true, 0), ControlFrame::Admitted);
        }
        for _ in 1..BYTE_REFUSALS_BEFORE_CLOSE {
            assert_eq!(flood.control(true, 0), ControlFrame::Refused);
        }
        now.store(2_001, Ordering::Relaxed);
        assert_eq!(flood.control(true, 0), ControlFrame::Admitted);
        assert_eq!(flood.control(true, 0), ControlFrame::Close);
        let report = guard.report();
        assert_eq!(report["refusals"]["socketsClosedForPings"], json!(1));
        assert_eq!(report["refusals"]["socketsClosedForBytes"], json!(0));
        assert_eq!(report["limits"]["socketPingBurst"], json!(4));
    }

    #[test]
    fn upgraded_reads_pause_at_the_wire_budget_and_resume_on_refill() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let runtime = tokio::runtime::Builder::new_current_thread().enable_time().build();
        let Ok(runtime) = runtime else { return };
        runtime.block_on(async {
            // 1000-byte burst refilled at 1000 bytes per second (one byte per millisecond).
            let guard = Arc::new(AddressGuard::new(AddressLimits {
                socket_byte_burst: 1000,
                socket_bytes_per_minute: 60_000,
                ..limits(1, 1)
            }));
            let now = Arc::new(AtomicU64::new(0));
            let clock = now.clone();
            guard.set_clock(Arc::new(move || clock.load(Ordering::Relaxed)));
            let (mut client, server) = tokio::io::duplex(64 * 1024);
            let mut connection = GuardedConnection {
                io: server,
                phase: Phase::Upgraded,
                deadline: Box::pin(tokio::time::sleep(Duration::from_secs(1))),
                timeout: Duration::from_secs(1),
                tail: [0; 3],
                guard: guard.clone(),
                wire: Some(WireBucket::full(&guard)),
                _slot: None,
            };
            // The wire budget: the burst plus one largest message and its frame overhead.
            let capacity = usize::try_from(1000 + MIN_BYTE_BURST + FRAME_OVERHEAD).unwrap_or(0);
            let writer = tokio::spawn(async move {
                client.write_all(&vec![0_u8; capacity + 500]).await.map(|()| client)
            });
            let mut buffer = vec![0_u8; 64 * 1024];
            let mut total = 0;
            while total < capacity {
                let read =
                    tokio::time::timeout(Duration::from_secs(5), connection.read(&mut buffer))
                        .await;
                total += read.ok().and_then(Result::ok).unwrap_or(0);
            }
            // At the limit: everything up to the budget was read; one byte past it waits.
            assert_eq!(total, capacity);
            let paused =
                tokio::time::timeout(Duration::from_millis(600), connection.read(&mut buffer))
                    .await;
            assert!(paused.is_err(), "reading pauses at the wire budget");
            assert_eq!(guard.report()["refusals"]["socketReadPauses"], json!(1));
            // Recovery: 500 ms of refill reads the rest.
            now.store(500, Ordering::Relaxed);
            let mut rest = 0;
            while rest < 500 {
                let read =
                    tokio::time::timeout(Duration::from_secs(5), connection.read(&mut buffer))
                        .await;
                let Ok(Ok(read)) = read else { unreachable!("the refill resumes reading") };
                rest += read;
            }
            assert_eq!(rest, 500);
            assert!(writer.await.is_ok());
        });
    }

    #[test]
    fn connection_limits_share_the_document_api_defaults_and_ranges() {
        let parse = |value: Value| -> crate::Result<ConnectionLimits> {
            let raw: RawAddressLimits = serde_json::from_value(value)?;
            ConnectionLimits::from_raw(&raw)
        };
        let defaults = ConnectionLimits::default().json();
        assert_eq!(
            defaults,
            json!({"connectionsPerAddress":256,"requestHeadTimeoutMillis":30_000,
                "authFailuresPerMinute":60,"authFailureBurst":30,"ipv6PrefixLength":64,
                "tlsHandshakesPerAddress":16,"tlsHandshakeTimeoutMillis":10_000,
                "socketBytesPerMinute":64 * MIB,"socketByteBurst":16 * MIB,
                "socketPingsPerMinute":60,"socketPingBurst":16})
        );
        assert!(parse(json!({"socketByteBurst":MIN_BYTE_BURST})).is_ok());
        for bad in [
            json!({"connectionsPerAddress":0}),
            json!({"connectionsPerAddress":4097}),
            json!({"requestHeadTimeoutMillis":999}),
            json!({"ipv6PrefixLength":31}),
            json!({"socketBytesPerMinute":MIB - 1}),
            json!({"socketByteBurst":MIN_BYTE_BURST - 1}),
            json!({"socketByteBurst":4 * 1024 * MIB + 1}),
            json!({"socketPingsPerMinute":0}),
            json!({"socketPingsPerMinute":60_001}),
            json!({"socketPingBurst":0}),
            json!({"socketPingBurst":10_001}),
            json!({"maxRooms":1}),
        ] {
            assert!(parse(bad.clone()).is_err(), "{bad}");
        }
    }

    #[test]
    fn ipv6_peers_are_grouped_by_the_configured_prefix() {
        let groups = limits(1, 1);
        // IPv4 is exact, and an IPv4-mapped IPv6 peer is its IPv4 address.
        assert_eq!(groups.group(ip("10.0.0.1")), key("10.0.0.1", 0));
        assert_ne!(groups.group(ip("10.0.0.1")), groups.group(ip("10.0.0.2")));
        assert_eq!(groups.group(ip("::ffff:10.0.0.1")), key("10.0.0.1", 0));
        // IPv6 keeps the leading 64 bits by default.
        assert_eq!(groups.group(ip("2001:db8:1:2:aaaa:bbbb:cccc:dddd")), key("2001:db8:1:2::", 0));
        assert_ne!(groups.group(ip("2001:db8:1:2::1")), groups.group(ip("2001:db8:1:3::1")));
        let wide = AddressLimits { ipv6_prefix_length: 48, ..groups };
        assert_eq!(wide.group(ip("2001:db8:1:ffff::1")), key("2001:db8:1::", 0));
        let exact = AddressLimits { ipv6_prefix_length: 128, ..groups };
        assert_eq!(exact.group(ip("2001:db8::1")), key("2001:db8::1", 0));
        assert_ne!(exact.group(ip("2001:db8::1")), exact.group(ip("2001:db8::2")));
        // Mapped peers are never masked as IPv6, whatever the prefix.
        let narrow = AddressLimits { ipv6_prefix_length: 32, ..groups };
        assert_eq!(narrow.group(ip("::ffff:192.0.2.7")), key("192.0.2.7", 0));
    }

    #[test]
    fn special_ipv6_ranges_group_by_what_identifies_the_peer() {
        let groups = limits(1, 1);
        // IPv4 peers never carry a scope.
        assert_eq!(groups.group(ip("192.0.2.1")), key("192.0.2.1", 0));
        // Link-local: the /64 and the interface the peer arrived on. Rotating the interface
        // identifier stays in one group; another interface is another group.
        assert_eq!(groups.group(scoped("fe80::1", 7)), key("fe80::", 7));
        assert_eq!(groups.group(scoped("fe80::1", 7)), groups.group(scoped("fe80::abcd:1", 7)));
        assert_ne!(groups.group(scoped("fe80::1", 7)), groups.group(scoped("fe80::1", 8)));
        // The whole fe80::/10 range is link-local (bits past /10 are never routed).
        assert_eq!(groups.group(scoped("febf::1", 7)), key("febf::", 7));
        // A link-local peer with no scope (a platform that reports none) still groups.
        assert_eq!(groups.group(scoped("fe80::1", 0)), key("fe80::", 0));
        // At /128 each link-local address on each interface is its own group.
        let exact = AddressLimits { ipv6_prefix_length: 128, ..groups };
        assert_eq!(exact.group(scoped("fe80::1", 7)), key("fe80::1", 7));
        assert_ne!(exact.group(scoped("fe80::1", 7)), exact.group(scoped("fe80::2", 7)));
        // Scope ids on non-link-local peers are ignored, so they cannot split a group.
        assert_eq!(groups.group(scoped("2001:db8:1:2::1", 7)), key("2001:db8:1:2::", 0));
        assert_eq!(groups.group(scoped("fd00:1:2:3::1", 9)), key("fd00:1:2:3::", 0));
        // IPv4-mapped and NAT64 well-known-prefix peers are their embedded IPv4 address, at any
        // prefix length, and share that address's group with a direct IPv4 peer.
        assert_eq!(groups.group(ip("::ffff:198.51.100.9")), key("198.51.100.9", 0));
        assert_eq!(groups.group(ip("64:ff9b::198.51.100.9")), key("198.51.100.9", 0));
        assert_ne!(
            groups.group(ip("64:ff9b::198.51.100.9")),
            groups.group(ip("64:ff9b::c000:201"))
        );
        assert_eq!(exact.group(ip("64:ff9b::198.51.100.9")), key("198.51.100.9", 0));
        // Only the /96 is NAT64's well-known prefix: its neighbours are ordinary IPv6.
        assert_eq!(groups.group(ip("64:ff9b:0:0:1::1")), key("64:ff9b::", 0));
        assert_eq!(groups.group(ip("64:ff9b:1::1")), key("64:ff9b:1::", 0));
        // Unique-local, loopback, 6to4 and Teredo have no special case: by prefix.
        assert_eq!(groups.group(ip("fd12:3456:789a:1::5")), key("fd12:3456:789a:1::", 0));
        assert_ne!(
            groups.group(ip("fd12:3456:789a:1::5")),
            groups.group(ip("fd12:3456:789a:2::5"))
        );
        assert_eq!(groups.group(ip("::1")), key("::", 0));
        assert_eq!(groups.group(ip("2002:c000:201:1::1")), key("2002:c000:201:1::", 0));
        assert_eq!(groups.group(ip("2001:0:4136:e378::1")), key("2001:0:4136:e378::", 0));
    }

    #[test]
    fn link_local_peers_share_limits_per_interface() {
        let guard = guard(1, 1);
        guard.set_clock(Arc::new(|| 0));
        let held = guard.enter(scoped("fe80::1", 3));
        assert!(held.is_some());
        assert!(guard.enter(scoped("fe80::2", 3)).is_none(), "one interface's peers share a cap");
        assert!(guard.enter(scoped("fe80::1", 4)).is_some(), "another interface has its own");
        guard.authentication_failed(scoped("fe80::9", 3));
        assert!(guard.admit(scoped("fe80::a", 3)).is_err());
        assert_eq!(guard.admit(scoped("fe80::9", 4)), Ok(()));
        assert_eq!(guard.report()["refusals"]["connectionsPerAddress"], json!(1));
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

    fn forwarded_for(value: &str) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(
            "x-forwarded-for",
            HeaderValue::from_str(value).unwrap_or_else(|_| unreachable!()),
        );
        headers
    }

    #[test]
    fn trusted_proxies_key_every_limit_on_the_forwarded_client_group() {
        let guard = guard(2, 1);
        let proxy = ip("10.0.0.1");
        let none = HeaderMap::new();
        // Without trusted proxies the header is ignored: the proxy is the client.
        let direct = guard.client(proxy, &forwarded_for("203.0.113.1"));
        assert_eq!(direct.as_ref().map(|c| (c.address, c.slot.is_some())), Some((proxy, false)));
        assert!(guard.report().get("trustedProxies").is_none(), "unchanged report when unset");
        guard.set_trusted_proxies(TrustedProxies::parse("10.0.0.0/8").unwrap_or_default());
        // Connections and TLS handshakes from the proxy take no slot of their own.
        assert!(guard.trusted_peer(proxy));
        assert!(!guard.trusted_peer(ip("203.0.113.1")));
        assert!(matches!(guard.enter_handshake(proxy), Some((None, None))));
        assert_eq!(guard.report()["usage"]["connections"], json!(0));
        // Two clients behind the proxy have separate caps (2 each).
        let a: Vec<_> =
            (0..2).filter_map(|_| guard.client(proxy, &forwarded_for("203.0.113.1"))).collect();
        let b: Vec<_> =
            (0..2).filter_map(|_| guard.client(proxy, &forwarded_for("203.0.113.2"))).collect();
        assert_eq!((a.len(), b.len()), (2, 2));
        assert!(guard.client(proxy, &forwarded_for("203.0.113.1")).is_none(), "one past the cap");
        // The forwarded client's group: NAT64 and IPv4-mapped forms are its IPv4 address, and
        // IPv6 clients share their /64.
        assert!(guard.client(proxy, &forwarded_for("64:ff9b::cb00:7101")).is_none());
        assert!(guard.client(proxy, &forwarded_for("::ffff:203.0.113.2")).is_none());
        let v6: Vec<_> = ["2001:db8:1:2::a", "2001:db8:1:2::b"]
            .iter()
            .filter_map(|client| guard.client(proxy, &forwarded_for(client)))
            .collect();
        assert_eq!(v6.len(), 2);
        assert!(guard.client(proxy, &forwarded_for("2001:db8:1:2::c")).is_none());
        assert!(guard.client(proxy, &forwarded_for("2001:db8:1:3::c")).is_some());
        // Unusable headers fall back to the proxy's own group.
        let fallback: Vec<_> = (0..2).filter_map(|_| guard.client(proxy, &none)).collect();
        assert_eq!(fallback.len(), 2);
        assert!(guard.client(proxy, &forwarded_for("unknown")).is_none());
        // Recovery: dropping every clone of a client releases its slot.
        drop(a);
        assert!(guard.client(proxy, &forwarded_for("203.0.113.1")).is_some());
        // The failed-authentication budget follows the forwarded client.
        let Some(client) = guard.client(proxy, &forwarded_for("198.51.100.9")) else {
            unreachable!()
        };
        guard.authentication_failed(client.address);
        assert!(guard.admit(client.address).is_err());
        assert!(guard.admit(ip("198.51.100.10")).is_ok());
        assert!(guard.admit(proxy).is_ok());
        let report = guard.report();
        assert_eq!(report["trustedProxies"]["networks"], json!(1), "{report}");
        assert_eq!(report["trustedProxies"]["header"], json!("x-forwarded-for"), "{report}");
        assert_eq!(report["trustedProxies"]["fallbackRequests"], json!(3), "{report}");
        assert_eq!(report["trustedProxies"]["forwardedRequests"], json!(13), "{report}");
        assert_eq!(report["refusals"]["connectionsPerAddress"], json!(5), "{report}");
        drop((b, v6, fallback, client));
        assert_eq!(guard.report()["usage"]["connections"], json!(0));
    }
}
