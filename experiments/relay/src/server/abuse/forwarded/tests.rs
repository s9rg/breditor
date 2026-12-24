use super::*;
use axum::http::{HeaderName, HeaderValue};

fn peer(text: &str) -> SocketAddr {
    SocketAddr::new(text.parse().unwrap(), 50_000)
}
fn at(text: &str, port: u16) -> SocketAddr {
    SocketAddr::new(text.parse().unwrap(), port)
}
fn headers(pairs: &[(&str, &str)]) -> HeaderMap {
    let mut map = HeaderMap::new();
    for (name, value) in pairs {
        map.append(
            HeaderName::from_bytes(name.as_bytes()).unwrap(),
            HeaderValue::from_str(value).unwrap(),
        );
    }
    map
}
fn trusted(list: &str) -> TrustedProxies {
    TrustedProxies::parse(list).unwrap()
}
/// [`trusted`], reading `Forwarded` instead of the default `X-Forwarded-For`.
fn trusted_forwarded(list: &str) -> TrustedProxies {
    trusted(list).with_header(ForwardedHeader::Forwarded)
}
fn forwarded(address: &str, port: u16) -> Client {
    Client::Forwarded(at(address, port))
}

#[test]
fn trusted_networks_parse_cidrs_and_bare_addresses_and_clear_host_bits() {
    assert!(trusted("").is_empty());
    assert!(trusted("  ").is_empty());
    let proxies = trusted("10.0.0.0/8, ::1/128,192.0.2.7,2001:db8::1/32,172.16.5.4/12");
    assert_eq!(proxies.len(), 5);
    assert!(proxies.contains("10.255.0.1".parse().unwrap()));
    assert!(proxies.contains("::1".parse().unwrap()));
    assert!(proxies.contains("192.0.2.7".parse().unwrap()));
    assert!(!proxies.contains("192.0.2.8".parse().unwrap()));
    assert!(proxies.contains("2001:db8:ffff::9".parse().unwrap()));
    // Host bits are cleared: 172.16.5.4/12 is 172.16.0.0/12.
    assert!(proxies.contains("172.31.0.1".parse().unwrap()));
    assert!(!proxies.contains("172.32.0.1".parse().unwrap()));
    // IPv4-mapped peers (dual-stack sockets) match IPv4 networks; NAT64 ones are IPv6.
    assert!(proxies.contains("::ffff:10.1.2.3".parse().unwrap()));
    assert!(!proxies.contains("64:ff9b::a01:203".parse().unwrap()));
    // /0 trusts every address of its family only.
    let all_v4 = trusted("0.0.0.0/0");
    assert!(all_v4.contains("203.0.113.1".parse().unwrap()));
    assert!(!all_v4.contains("2001:db8::1".parse().unwrap()));
    for refused in [
        "10.0.0.0/8,",
        ",10.0.0.0/8",
        "10.0.0.0/33",
        "::/129",
        "10.0.0.0/",
        "10.0.0.0/+8",
        "10.0.0.0/0008",
        "10.0.0/8",
        "fe80::1%1/64",
        "fe80::1%eth0",
        "example.com",
        "10.0.0.0/8/8",
    ] {
        assert!(TrustedProxies::parse(refused).is_err(), "{refused}");
    }
    let many = vec!["10.0.0.1"; MAX_TRUSTED_PROXY_NETWORKS].join(",");
    assert_eq!(trusted(&many).len(), MAX_TRUSTED_PROXY_NETWORKS);
    assert!(TrustedProxies::parse(&format!("{many},10.0.0.2")).is_err());
}

#[test]
fn no_trusted_proxies_and_untrusted_peers_never_read_headers() {
    let spoof = headers(&[("forwarded", "for=198.51.100.1"), ("x-forwarded-for", "198.51.100.2")]);
    assert_eq!(TrustedProxies::default().client(peer("10.0.0.1"), &spoof), Client::Direct);
    let proxies = trusted("10.0.0.0/8");
    // A client claiming to be behind a proxy, connecting directly.
    assert_eq!(proxies.client(peer("203.0.113.9"), &spoof), Client::Direct);
    assert_eq!(proxies.client(peer("::ffff:203.0.113.9"), &spoof), Client::Direct);
    // Even one claiming a trusted proxy as its own hop.
    let chain = headers(&[("x-forwarded-for", "198.51.100.2, 10.0.0.1")]);
    assert_eq!(proxies.client(peer("203.0.113.9"), &chain), Client::Direct);
    // Malformed and oversize headers from an untrusted peer are not even parsed.
    let junk = headers(&[("forwarded", "\"unterminated"), ("x-forwarded-for", &"x".repeat(9000))]);
    assert_eq!(proxies.client(peer("203.0.113.9"), &junk), Client::Direct);
}

#[test]
fn x_forwarded_for_is_walked_from_the_right_past_trusted_proxies() {
    let proxies = trusted("10.0.0.0/8,2001:db8:aaaa::/48");
    let client =
        |value: &str| proxies.client(peer("10.0.0.1"), &headers(&[("x-forwarded-for", value)]));
    assert_eq!(client("203.0.113.7"), forwarded("203.0.113.7", 0));
    // What the client prepends never moves the result.
    assert_eq!(client("198.51.100.66, 203.0.113.7"), forwarded("203.0.113.7", 0));
    assert_eq!(client("garbage,unknown,_x, 203.0.113.7"), forwarded("203.0.113.7", 0));
    assert_eq!(client("10.9.9.9, 203.0.113.7"), forwarded("203.0.113.7", 0));
    // A chain of trusted proxies (edge, then internal load balancers).
    assert_eq!(
        client("198.51.100.66, 203.0.113.7, 10.1.1.1, 2001:db8:aaaa::5"),
        forwarded("203.0.113.7", 0)
    );
    // Every hop trusted: the leftmost (a health check from inside the network).
    assert_eq!(client("10.3.3.3, 10.2.2.2"), forwarded("10.3.3.3", 0));
    // Ports and IPv6 forms.
    assert_eq!(client("203.0.113.7:4711"), forwarded("203.0.113.7", 4711));
    assert_eq!(client("2001:db8:cafe::17"), forwarded("2001:db8:cafe::17", 0));
    assert_eq!(client("[2001:db8:cafe::17]"), forwarded("2001:db8:cafe::17", 0));
    assert_eq!(client("[2001:db8:cafe::17]:4711"), forwarded("2001:db8:cafe::17", 4711));
    assert_eq!(client(" \t203.0.113.7 \t"), forwarded("203.0.113.7", 0));
    // IPv4-mapped and NAT64 clients are reported as given; the limits group them as IPv4.
    assert_eq!(client("::ffff:192.0.2.33"), forwarded("::ffff:192.0.2.33", 0));
    assert_eq!(client("64:ff9b::c000:221"), forwarded("64:ff9b::c000:221", 0));
    // A trusted proxy reached through its IPv4-mapped form is still skipped.
    assert_eq!(client("203.0.113.7, ::ffff:10.0.0.3"), forwarded("203.0.113.7", 0));
    // Several header instances are one list, in order.
    let split = headers(&[
        ("x-forwarded-for", "198.51.100.66, 203.0.113.7"),
        ("x-forwarded-for", "10.0.0.2"),
    ]);
    assert_eq!(proxies.client(peer("10.0.0.1"), &split), forwarded("203.0.113.7", 0));
    // An IPv6 proxy peer is trusted by its network too.
    let v6 = headers(&[("x-forwarded-for", "203.0.113.7")]);
    assert_eq!(proxies.client(peer("2001:db8:aaaa::1"), &v6), forwarded("203.0.113.7", 0));
}

#[test]
fn forwarded_takes_rfc_7239_node_names_when_selected() {
    let proxies = trusted_forwarded("10.0.0.0/8");
    let client = |value: &str| proxies.client(peer("10.0.0.1"), &headers(&[("forwarded", value)]));
    assert_eq!(client("for=192.0.2.60;proto=http;by=203.0.113.43"), forwarded("192.0.2.60", 0));
    assert_eq!(client("For=\"[2001:db8:cafe::17]:4711\""), forwarded("2001:db8:cafe::17", 4711));
    assert_eq!(client("for=\"[2001:db8:cafe::17]\""), forwarded("2001:db8:cafe::17", 0));
    // Unquoted IPv6 (not RFC 7239, but common) and obfuscated ports.
    assert_eq!(client("for=[2001:db8:cafe::17]:4711"), forwarded("2001:db8:cafe::17", 4711));
    assert_eq!(client("for=\"192.0.2.60:_port1\""), forwarded("192.0.2.60", 0));
    assert_eq!(client("for=192.0.2.43, for=198.51.100.17"), forwarded("198.51.100.17", 0));
    assert_eq!(
        client("for=192.0.2.43, for=198.51.100.17;by=10.0.0.9, for=10.0.0.5"),
        forwarded("198.51.100.17", 0)
    );
    assert_eq!(
        client("for=192.0.2.43 , , for=\"198.51.100.17\" ; proto=https"),
        forwarded("198.51.100.17", 0)
    );
    assert_eq!(client("for=192.0.2.60;;"), forwarded("192.0.2.60", 0));
    assert_eq!(client(";for=192.0.2.60"), forwarded("192.0.2.60", 0));
    // Escapes in quoted strings, and other parameters' quoted commas, are honoured.
    assert_eq!(client("for=\"\\192.0.2.60\""), forwarded("192.0.2.60", 0));
    assert_eq!(client("ext=\"a,b;c\";for=192.0.2.60"), forwarded("192.0.2.60", 0));
    // Several instances are one list.
    let both = headers(&[
        ("forwarded", "for=192.0.2.43"),
        ("x-forwarded-for", "198.51.100.1"),
        ("forwarded", "for=198.51.100.17"),
    ]);
    assert_eq!(proxies.client(peer("10.0.0.1"), &both), forwarded("198.51.100.17", 0));
    // A prepended spoof cannot move the result.
    assert_eq!(client("for=6.6.6.6;by=10.0.0.1, for=192.0.2.60"), forwarded("192.0.2.60", 0));
}

#[test]
fn only_the_selected_header_is_read_and_the_other_never_counts() {
    assert_eq!(ForwardedHeader::default(), ForwardedHeader::XForwardedFor);
    assert_eq!(ForwardedHeader::parse("X-Forwarded-For").unwrap(), ForwardedHeader::XForwardedFor);
    assert_eq!(ForwardedHeader::parse(" forwarded ").unwrap(), ForwardedHeader::Forwarded);
    for refused in ["", "x-real-ip", "forwarded-for", "xff", "forwarded,x-forwarded-for"] {
        assert!(ForwardedHeader::parse(refused).is_err(), "{refused}");
    }
    let xff = trusted("10.0.0.0/8");
    let fwd = trusted_forwarded("10.0.0.0/8");
    assert_eq!(xff.header(), ForwardedHeader::XForwardedFor);
    // A client-supplied Forwarded passed through by a proxy that sets X-Forwarded-For.
    let spoofed_forwarded =
        headers(&[("forwarded", "for=198.51.100.66"), ("x-forwarded-for", "203.0.113.7")]);
    assert_eq!(xff.client(peer("10.0.0.1"), &spoofed_forwarded), forwarded("203.0.113.7", 0));
    // And the reverse: a client-supplied X-Forwarded-For passed through with Forwarded set.
    let spoofed_xff =
        headers(&[("x-forwarded-for", "198.51.100.66"), ("forwarded", "for=203.0.113.7")]);
    assert_eq!(fwd.client(peer("10.0.0.1"), &spoofed_xff), forwarded("203.0.113.7", 0));
    // No fallback between them: the selected header absent is the peer, whatever the other says.
    let only_forwarded = headers(&[("forwarded", "for=198.51.100.66")]);
    assert_eq!(xff.client(peer("10.0.0.1"), &only_forwarded), Client::Fallback(Fallback::Absent));
    let only_xff = headers(&[("x-forwarded-for", "198.51.100.66")]);
    assert_eq!(fwd.client(peer("10.0.0.1"), &only_xff), Client::Fallback(Fallback::Absent));
    // A malformed other header does not disturb the selected one.
    let junk = headers(&[("forwarded", "\"unterminated"), ("x-forwarded-for", "203.0.113.7")]);
    assert_eq!(xff.client(peer("10.0.0.1"), &junk), forwarded("203.0.113.7", 0));
}

#[test]
fn obfuscated_malformed_absent_and_oversize_values_fall_back_to_the_peer() {
    use Fallback::{Absent, Malformed, Obfuscated, Oversize};
    let proxies = trusted("10.0.0.0/8");
    let forwarded_proxies = trusted_forwarded("10.0.0.0/8");
    let with = |pairs: &[(&str, &str)]| proxies.client(peer("10.0.0.1"), &headers(pairs));
    let xff = |value: &str| with(&[("x-forwarded-for", value)]);
    let fwd =
        |value: &str| forwarded_proxies.client(peer("10.0.0.1"), &headers(&[("forwarded", value)]));
    assert_eq!(with(&[]), Client::Fallback(Absent));
    assert_eq!(xff("unknown"), Client::Fallback(Obfuscated));
    assert_eq!(xff("UNKNOWN, 10.0.0.2"), Client::Fallback(Obfuscated));
    assert_eq!(xff("_hidden"), Client::Fallback(Obfuscated));
    assert_eq!(fwd("for=unknown"), Client::Fallback(Obfuscated));
    assert_eq!(fwd("for=_hidden"), Client::Fallback(Obfuscated));
    assert_eq!(fwd("for=\"_gazonk:80\""), Client::Fallback(Obfuscated));
    assert_eq!(fwd("proto=https"), Client::Fallback(Obfuscated));
    assert_eq!(fwd(";"), Client::Fallback(Obfuscated));
    assert_eq!(fwd("for=192.0.2.1, proto=https"), Client::Fallback(Obfuscated));
    assert_eq!(fwd(""), Client::Fallback(Absent));
    assert_eq!(xff(""), Client::Fallback(Malformed));
    for value in [
        "203.0.113.7,",
        ", 203.0.113.7,",
        "203.0.113.7:",
        "203.0.113.7:65536",
        "203.0.113.7:-1",
        "203.0.113",
        "[2001:db8::1",
        "[2001:db8::1]x",
        "[203.0.113.7]",
        "fe80::1%eth0",
        "[fe80::1%25eth0]:80",
        "example.com",
        "203.0.113.7 198.51.100.1",
    ] {
        assert_eq!(xff(value), Client::Fallback(Malformed), "{value}");
    }
    for value in [
        "for=\"unterminated",
        "for=\"[2001:db8::1]:80\\",
        "for=",
        "=192.0.2.1",
        "for 192.0.2.1",
        "for=192.0.2.1 by=10.0.0.1",
        "for=192.0.2.1;for=192.0.2.2",
        "for=\"2001:db8::1\"",
        "for=\"[2001:db8::1]:x\"",
        "for=192.0.2.1:_",
        "for=\"[fe80::1%25eth0]\"",
        "for=\"192.0.2.1\"x",
    ] {
        assert_eq!(fwd(value), Client::Fallback(Malformed), "{value}");
    }
    // Header values that are not visible ASCII.
    let mut opaque = HeaderMap::new();
    opaque.insert("x-forwarded-for", HeaderValue::from_bytes(b"203.0.113.7\xff").unwrap());
    assert_eq!(proxies.client(peer("10.0.0.1"), &opaque), Client::Fallback(Malformed));
    // Oversize: bytes over all instances, and hops.
    let long = format!("{}, 203.0.113.7", "1".repeat(MAX_FORWARDED_BYTES));
    assert_eq!(xff(&long), Client::Fallback(Oversize));
    let half = "1".repeat(MAX_FORWARDED_BYTES / 2);
    assert_eq!(
        with(&[("x-forwarded-for", &half), ("x-forwarded-for", &half)]),
        Client::Fallback(Oversize)
    );
    let hops = |n: usize, item: &str| vec![item; n].join(",");
    assert_eq!(xff(&hops(MAX_FORWARDED_HOPS, "203.0.113.7")), forwarded("203.0.113.7", 0));
    assert_eq!(xff(&hops(MAX_FORWARDED_HOPS + 1, "203.0.113.7")), Client::Fallback(Oversize));
    assert_eq!(fwd(&hops(MAX_FORWARDED_HOPS, "for=203.0.113.7")), forwarded("203.0.113.7", 0));
    assert_eq!(fwd(&hops(MAX_FORWARDED_HOPS + 1, "for=203.0.113.7")), Client::Fallback(Oversize));
    assert_eq!(fwd(&hops(4 * MAX_FORWARDED_HOPS, "for=1.1.1.1")), Client::Fallback(Oversize));
}

/// A small deterministic generator (no extra dependency).
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn below(&mut self, n: usize) -> usize {
        usize::try_from(self.next() % n as u64).unwrap()
    }
}

#[test]
fn random_prefixes_never_panic_and_never_move_the_client_a_trusted_proxy_appended() {
    let xff_proxies = trusted("10.0.0.0/8,::1/128");
    let forwarded_proxies = trusted_forwarded("10.0.0.0/8,::1/128");
    let alphabet: &[u8] = b"0123456789abcdef:.[]_,;=\" \t\\forFORunknwx%-ff9b";
    let mut rng = Rng(0x9e37_79b9_7f4a_7c15);
    for round in 0..20_000 {
        let length = rng.below(80);
        let prefix: String =
            (0..length).map(|_| char::from(alphabet[rng.below(alphabet.len())])).collect();
        let forwarded_header = round % 2 == 0;
        let (name, appended) = if forwarded_header {
            ("forwarded", format!("{prefix}, for=\"[2001:db8::7]:443\", for=10.0.0.2"))
        } else {
            ("x-forwarded-for", format!("{prefix}, 2001:db8::7, 10.0.0.2"))
        };
        let proxies = if forwarded_header { &forwarded_proxies } else { &xff_proxies };
        let map = headers(&[(name, &appended)]);
        // Untrusted peers: never read.
        assert_eq!(proxies.client(peer("203.0.113.1"), &map), Client::Direct);
        let result = proxies.client(peer("10.0.0.1"), &map);
        if forwarded_header {
            // A prefix may break the list's structure (an open quote swallows the rest), which
            // falls back; it never yields an address other than the appended client.
            assert!(
                matches!(result, Client::Fallback(_)) || result == forwarded("2001:db8::7", 443),
                "{appended:?} -> {result:?}"
            );
        } else {
            assert_eq!(result, forwarded("2001:db8::7", 0), "{appended:?}");
        }
        // The bare prefix, as the only hop list, never panics.
        let _ = proxies.client(peer("10.0.0.1"), &headers(&[(name, &prefix)]));
    }
}
