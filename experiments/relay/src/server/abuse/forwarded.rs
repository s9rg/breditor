//! Opt-in trusted reverse proxies: the client address of a request that arrived from a trusted
//! proxy, read from its `Forwarded` (RFC 7239) or `X-Forwarded-For` header.
//!
//! With no trusted networks (the default) nothing here reads a header. Otherwise, only when the
//! TCP peer itself is inside a trusted network:
//!
//! - Only the configured header ([`ForwardedHeader`]: `X-Forwarded-For` by default, or
//!   `Forwarded`) is read; the other is ignored entirely, with no fallback between them. Several
//!   instances of the header are one list, joined in order.
//! - The hops are walked from the **right** (the hop the trusted peer appended), skipping hops that
//!   are themselves trusted proxies. The first other hop is the client. When every hop is trusted,
//!   the leftmost is the client.
//! - The peer's own address is used instead (a *fallback*) when the header is absent, longer than
//!   [`MAX_FORWARDED_BYTES`], has more than [`MAX_FORWARDED_HOPS`] hops, is not visible ASCII, or
//!   (`Forwarded` only) does not parse as a list of `name=value` pairs or repeats `for` within one
//!   element; and when the walk reaches a hop that is obfuscated (`_hidden`), `unknown`, a
//!   `Forwarded` element without `for`, or not an address. Hops left of the client are never
//!   examined, so what a client prepends cannot move the result.
//!
//! Hop forms: `X-Forwarded-For` takes `192.0.2.1`, `192.0.2.1:443`, `2001:db8::1`,
//! `[2001:db8::1]` and `[2001:db8::1]:443`; `Forwarded` takes RFC 7239 node names (`192.0.2.1`,
//! `"[2001:db8::1]"`, either with a `:port` or obfuscated `:_port`, IPv6 quoted or not). Zone
//! identifiers are refused. The port, when given, is kept (0 otherwise); limits ignore it.
use axum::http::HeaderMap;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, SocketAddrV6};

/// Trusted networks a host may list.
pub const MAX_TRUSTED_PROXY_NETWORKS: usize = 64;
/// Bytes of one forwarded header (all its instances joined) read before falling back.
pub(crate) const MAX_FORWARDED_BYTES: usize = 8 * 1024;
/// Hops of one forwarded header read before falling back.
pub(crate) const MAX_FORWARDED_HOPS: usize = 32;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Network {
    V4(u32, u8),
    V6(u128, u8),
}
impl Network {
    fn contains(self, ip: IpAddr) -> bool {
        match (self, ip.to_canonical()) {
            (Self::V4(net, bits), IpAddr::V4(ip)) => {
                u32::from(ip) & u32::MAX.checked_shl(32 - u32::from(bits)).unwrap_or(0) == net
            }
            (Self::V6(net, bits), IpAddr::V6(ip)) => {
                u128::from(ip) & u128::MAX.checked_shl(128 - u32::from(bits)).unwrap_or(0) == net
            }
            _ => false,
        }
    }
}

/// The reverse proxies whose forwarded headers a relay reads (`serve --trusted-proxies` and
/// `serve-documents --trusted-proxies`, or `BREDITOR_RELAY_TRUSTED_PROXIES`). Empty (the default)
/// reads no header: every limit keys on the TCP peer.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct TrustedProxies {
    networks: Vec<Network>,
    header: ForwardedHeader,
}

/// The one header a relay reads from trusted proxies (`--trusted-proxy-header` or
/// `BREDITOR_RELAY_TRUSTED_PROXY_HEADER`; default `x-forwarded-for`). The other header is ignored
/// entirely, so a client-supplied copy of it that a proxy passes through never counts.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ForwardedHeader {
    /// `X-Forwarded-For` (the default).
    #[default]
    XForwardedFor,
    /// `Forwarded` (RFC 7239), its `for` parameters.
    Forwarded,
}
impl ForwardedHeader {
    /// `forwarded` or `x-forwarded-for` (ASCII case-insensitive).
    /// # Errors
    /// Any other value.
    pub fn parse(value: &str) -> crate::Result<Self> {
        match value.trim() {
            v if v.eq_ignore_ascii_case("x-forwarded-for") => Ok(Self::XForwardedFor),
            v if v.eq_ignore_ascii_case("forwarded") => Ok(Self::Forwarded),
            _ => Err(crate::Error::Contract(
                "trusted proxy header must be forwarded or x-forwarded-for",
            )),
        }
    }
    /// The header's lower-case name.
    #[must_use]
    pub fn name(self) -> &'static str {
        match self {
            Self::XForwardedFor => "x-forwarded-for",
            Self::Forwarded => "forwarded",
        }
    }
}

impl TrustedProxies {
    /// Parse a comma-separated list of CIDRs (`10.0.0.0/8,::1/128`); a bare address is a /32 or
    /// /128 network, host bits are cleared, and IPv4-mapped peers match IPv4 networks. An empty
    /// or blank list trusts no proxy.
    /// # Errors
    /// An empty entry, a malformed address or prefix length, a zone identifier, or more than
    /// [`MAX_TRUSTED_PROXY_NETWORKS`] networks.
    pub fn parse(list: &str) -> crate::Result<Self> {
        let refuse = crate::Error::Contract;
        if list.trim().is_empty() {
            return Ok(Self::default());
        }
        let mut networks = Vec::new();
        for entry in list.split(',').map(str::trim) {
            if networks.len() == MAX_TRUSTED_PROXY_NETWORKS {
                return Err(refuse("too many trusted proxy networks"));
            }
            let (address, bits) = match entry.split_once('/') {
                Some((address, bits)) => (address, Some(bits)),
                None => (entry, None),
            };
            let address: IpAddr =
                address.parse().map_err(|_| refuse("trusted proxy address is malformed"))?;
            let bits = |max: u8| -> crate::Result<u8> {
                let Some(bits) = bits else { return Ok(max) };
                if bits.is_empty() || bits.len() > 3 || !bits.bytes().all(|b| b.is_ascii_digit()) {
                    return Err(refuse("trusted proxy prefix length is malformed"));
                }
                bits.parse::<u8>()
                    .ok()
                    .filter(|bits| *bits <= max)
                    .ok_or(refuse("trusted proxy prefix length is out of range"))
            };
            networks.push(match address {
                IpAddr::V4(ip) => {
                    let bits = bits(32)?;
                    let mask = u32::MAX.checked_shl(32 - u32::from(bits)).unwrap_or(0);
                    Network::V4(u32::from(ip) & mask, bits)
                }
                IpAddr::V6(ip) => {
                    let bits = bits(128)?;
                    let mask = u128::MAX.checked_shl(128 - u32::from(bits)).unwrap_or(0);
                    Network::V6(u128::from(ip) & mask, bits)
                }
            });
        }
        Ok(Self { networks, header: ForwardedHeader::default() })
    }
    /// Read `header` (and only it) from trusted proxies.
    #[must_use]
    pub fn with_header(mut self, header: ForwardedHeader) -> Self {
        self.header = header;
        self
    }
    /// The header read from trusted proxies.
    #[must_use]
    pub fn header(&self) -> ForwardedHeader {
        self.header
    }
    /// No proxy is trusted.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.networks.is_empty()
    }
    /// Trusted networks.
    #[must_use]
    pub fn len(&self) -> usize {
        self.networks.len()
    }
    /// `ip` is inside a trusted network (an IPv4-mapped address as its IPv4 address).
    #[must_use]
    pub fn contains(&self, ip: IpAddr) -> bool {
        self.networks.iter().any(|network| network.contains(ip))
    }
    /// The client a request from `peer` is limited as. Headers are read only when `peer` is
    /// trusted.
    pub(crate) fn client(&self, peer: SocketAddr, headers: &HeaderMap) -> Client {
        if !self.contains(peer.ip()) {
            return Client::Direct;
        }
        let forwarded = self.header == ForwardedHeader::Forwarded;
        if !headers.contains_key(self.header.name()) {
            return Client::Fallback(Fallback::Absent);
        }
        let hops = if forwarded {
            joined(headers, "forwarded").and_then(|value| forwarded_hops(&value))
        } else {
            joined(headers, "x-forwarded-for").map(|value| {
                value.split(',').map(|hop| Hop::Value(hop.to_owned())).collect::<Vec<_>>()
            })
        };
        let hops = match hops {
            Ok(hops) if hops.len() > MAX_FORWARDED_HOPS => {
                return Client::Fallback(Fallback::Oversize);
            }
            Ok(hops) => hops,
            Err(fallback) => return Client::Fallback(fallback),
        };
        let mut leftmost = None;
        for hop in hops.iter().rev() {
            let address = match hop {
                Hop::Value(text) if forwarded => forwarded_node(text),
                Hop::Value(text) => forwarded_for(text),
                Hop::Missing => Err(Fallback::Obfuscated),
            };
            match address {
                Ok(address) if self.contains(address.ip()) => leftmost = Some(address),
                Ok(address) => return Client::Forwarded(address),
                Err(fallback) => return Client::Fallback(fallback),
            }
        }
        leftmost.map_or(Client::Fallback(Fallback::Absent), Client::Forwarded)
    }
}

/// Which address a request is limited as.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Client {
    /// The peer is not a trusted proxy (or none is configured): the peer itself.
    Direct,
    /// The client a trusted proxy forwarded.
    Forwarded(SocketAddr),
    /// A trusted proxy forwarded no usable client: the peer itself.
    Fallback(Fallback),
}
/// Why a trusted proxy's request is limited as the proxy itself.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Fallback {
    /// No forwarded header, or no hop in it.
    Absent,
    /// Over [`MAX_FORWARDED_BYTES`] or [`MAX_FORWARDED_HOPS`].
    Oversize,
    /// Not visible ASCII, or (`Forwarded`) not a list of pairs, or a hop that is not an address.
    Malformed,
    /// The walk reached `unknown`, an obfuscated node or a `Forwarded` element without `for`.
    Obfuscated,
}

enum Hop {
    Value(String),
    /// A `Forwarded` element without `for`.
    Missing,
}

/// Every instance of `name`, joined with commas in order, within [`MAX_FORWARDED_BYTES`].
fn joined(headers: &HeaderMap, name: &str) -> Result<String, Fallback> {
    let mut value = String::new();
    for instance in headers.get_all(name) {
        let text = instance.to_str().map_err(|_| Fallback::Malformed)?;
        if value.len() + text.len() + 1 > MAX_FORWARDED_BYTES {
            return Err(Fallback::Oversize);
        }
        if !value.is_empty() {
            value.push(',');
        }
        value.push_str(text);
    }
    Ok(value)
}

fn is_tchar(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&byte)
}
fn is_ows(byte: u8) -> bool {
    byte == b' ' || byte == b'\t'
}

/// The `for` value of each element of a `Forwarded` list (RFC 7239 section 4): elements split at
/// commas, pairs at semicolons, each pair `token=token` or `token=quoted-string`. Empty list
/// elements are skipped, as the list syntax allows.
fn forwarded_hops(value: &str) -> Result<Vec<Hop>, Fallback> {
    let bytes = value.as_bytes();
    let mut hops = Vec::new();
    let mut at = 0;
    let mut element: Option<Option<String>> = None;
    loop {
        while bytes.get(at).copied().is_some_and(is_ows) {
            at += 1;
        }
        match bytes.get(at) {
            None => break,
            Some(b',') => {
                at += 1;
                if let Some(found) = element.take() {
                    hops.push(found.map_or(Hop::Missing, Hop::Value));
                }
                continue;
            }
            // `[ pair ] *( ";" [ pair ] )`: empty pairs are allowed.
            Some(b';') => {
                element.get_or_insert(None);
                at += 1;
                continue;
            }
            Some(_) => {}
        }
        let start = at;
        while bytes.get(at).copied().is_some_and(is_tchar) {
            at += 1;
        }
        if at == start || bytes.get(at) != Some(&b'=') {
            return Err(Fallback::Malformed);
        }
        let name = &value[start..at];
        at += 1;
        let parameter = if bytes.get(at) == Some(&b'"') {
            at += 1;
            let mut text = String::new();
            loop {
                match bytes.get(at) {
                    None => return Err(Fallback::Malformed),
                    Some(b'"') => {
                        at += 1;
                        break;
                    }
                    Some(b'\\') => {
                        let escaped = *bytes.get(at + 1).ok_or(Fallback::Malformed)?;
                        text.push(char::from(escaped));
                        at += 2;
                    }
                    Some(byte) => {
                        text.push(char::from(*byte));
                        at += 1;
                    }
                }
            }
            text
        } else {
            let start = at;
            // Unquoted IPv6 is not RFC 7239, but common: accept brackets and colons too.
            while bytes.get(at).copied().is_some_and(|b| is_tchar(b) || b"[]:".contains(&b)) {
                at += 1;
            }
            if at == start {
                return Err(Fallback::Malformed);
            }
            value[start..at].to_owned()
        };
        while bytes.get(at).copied().is_some_and(is_ows) {
            at += 1;
        }
        if !matches!(bytes.get(at), None | Some(b',' | b';')) {
            return Err(Fallback::Malformed);
        }
        let found = element.get_or_insert(None);
        if name.eq_ignore_ascii_case("for") {
            if found.is_some() {
                return Err(Fallback::Malformed);
            }
            *found = Some(parameter);
        }
        if hops.len() > MAX_FORWARDED_HOPS {
            return Err(Fallback::Oversize);
        }
    }
    if let Some(found) = element {
        hops.push(found.map_or(Hop::Missing, Hop::Value));
    }
    Ok(hops)
}

fn obfuscated(text: &str) -> bool {
    text.eq_ignore_ascii_case("unknown") || text.starts_with('_')
}
fn port(text: &str) -> Option<u16> {
    (!text.is_empty() && text.len() <= 5 && text.bytes().all(|b| b.is_ascii_digit()))
        .then(|| text.parse().ok())
        .flatten()
}
fn v6(ip: Ipv6Addr, port: u16) -> SocketAddr {
    SocketAddr::V6(SocketAddrV6::new(ip, port, 0, 0))
}

/// One RFC 7239 node: `IPv4[:port]` or `[IPv6][:port]`, the port digits or obfuscated (`_x`).
fn forwarded_node(text: &str) -> Result<SocketAddr, Fallback> {
    let (name, node_port) = if let Some(rest) = text.strip_prefix('[') {
        let (ip, rest) = rest.split_once(']').ok_or(Fallback::Malformed)?;
        let node_port = match rest {
            "" => None,
            _ => Some(rest.strip_prefix(':').ok_or(Fallback::Malformed)?),
        };
        let ip: Ipv6Addr = ip.parse().map_err(|_| Fallback::Malformed)?;
        (IpAddr::V6(ip), node_port)
    } else {
        let (name, node_port) = match text.split_once(':') {
            Some((name, node_port)) => (name, Some(node_port)),
            None => (text, None),
        };
        if obfuscated(name) {
            return Err(Fallback::Obfuscated);
        }
        (IpAddr::V4(name.parse::<Ipv4Addr>().map_err(|_| Fallback::Malformed)?), node_port)
    };
    let port = match node_port {
        None => 0,
        Some(obfuscated_port)
            if obfuscated_port.len() > 1
                && obfuscated_port.starts_with('_')
                && obfuscated_port
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b)) =>
        {
            0
        }
        Some(text) => port(text).ok_or(Fallback::Malformed)?,
    };
    Ok(match name {
        IpAddr::V4(ip) => SocketAddr::new(IpAddr::V4(ip), port),
        IpAddr::V6(ip) => v6(ip, port),
    })
}

/// One `X-Forwarded-For` hop: `IPv4`, `IPv4:port`, `IPv6`, `[IPv6]` or `[IPv6]:port`.
fn forwarded_for(text: &str) -> Result<SocketAddr, Fallback> {
    let text = text.trim_matches(|c| c == ' ' || c == '\t');
    if obfuscated(text) {
        return Err(Fallback::Obfuscated);
    }
    if let Some(rest) = text.strip_prefix('[') {
        let (ip, rest) = rest.split_once(']').ok_or(Fallback::Malformed)?;
        let ip: Ipv6Addr = ip.parse().map_err(|_| Fallback::Malformed)?;
        let port = match rest {
            "" => 0,
            _ => rest.strip_prefix(':').and_then(port).ok_or(Fallback::Malformed)?,
        };
        return Ok(v6(ip, port));
    }
    if let Ok(ip) = text.parse::<Ipv6Addr>() {
        return Ok(v6(ip, 0));
    }
    let (ip, port) = match text.split_once(':') {
        Some((ip, text)) => (ip, port(text).ok_or(Fallback::Malformed)?),
        None => (text, 0),
    };
    Ok(SocketAddr::new(IpAddr::V4(ip.parse().map_err(|_| Fallback::Malformed)?), port))
}

#[cfg(test)]
mod tests;
