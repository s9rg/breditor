# Identity adapters, OIDC/JWT and revocation

Status: **opt-in reference relay capability** (`experiments/relay`, feature
`server`), used by the [document server](DOCUMENT_SERVER_API.md). The `serve` CLI stays on
loopback unless it is given TLS and `--public` ([Relay TLS](RELAY_TLS.md)); the public-relay
hardening gate still applies.

An identity adapter answers one question: *who presented these credentials?*
It never grants a room role. Every room still checks the principal's current
Reader/Editor/owner role inside its own serialized transaction, exactly as
before.

## The interface

```rust
pub trait IdentityAdapter: Send + Sync {
    fn identify(&self, credentials: &Credentials<'_>)
        -> Result<AuthenticatedPrincipal, IdentityError>;
}
```

- `Credentials { bearer, claimed_principal }`: the `Authorization: Bearer`
  value and the `X-Breditor-Principal` header (REST), or the socket handshake's
  `token` and `principal`. Values over `MAX_CREDENTIAL_BYTES` (8 KiB) are
  refused as `Malformed` before any adapter runs.
- `AuthenticatedPrincipal`: a stable `subject` (the room principal: 1–128
  bytes, no control characters), the `issuer` that vouched for it, and
  optional `display_name` (informational only), `token_id` (`jti`),
  `session_id` (`sid`) and `expires_at_ms`.
- `IdentityError` classes: `Missing`, `Malformed`, `Expired`, `NotYetValid`,
  `BadSignature` (including `alg: none`, HMAC and algorithm/key confusion),
  `UnknownKey`, `WrongAudience`, `WrongIssuer`, `Rejected` (well-formed
  credentials that name no account, or a claimed principal that differs from
  the subject), `Revoked` and `Unavailable`.

Adapter contract: decide only from the credentials, host state and the injected
clock; return `Unavailable` (and only that) when the adapter cannot decide; it
may block briefly (the server calls non-static adapters on Tokio's blocking
pool, never on an async worker).

**HTTP mapping, without detail.** In adapter mode every class except
`Unavailable` answers `401 { "kind": "error", "code": "unauthenticated" }` with
a bare `WWW-Authenticate: Bearer`; `Unavailable` answers
`503 { "kind": "error", "code": "identity_unavailable" }`. Socket handshakes
and live-socket refusals use the same two codes. The class is never echoed or
logged, so a caller cannot tell an expired token from a revoked one or a bad
signature.

## Adapters in the relay

**Static accounts (unchanged).** `Authentication` (`breditor/relay-auth` V1)
implements `IdentityAdapter`: the claimed principal and its 64-hex-digit token
are both required (`Missing` / `Malformed` / `Rejected`); the issuer is
`breditor/relay-auth`. Every existing caller goes through this same check and
still maps every refusal to `403 permission_denied`. `DocumentServer::open`
and `open_with_clock` keep exactly that behavior (including `403` for
unauthenticated document API calls and the original socket handshake).

**OIDC/JWT reference adapter.** `OidcJwtAdapter::new(config, keys, clock)`
verifies compact JWS bearer tokens:

1. Size and structure: at most 8 KiB, ASCII, exactly three base64url
   (no padding, canonical) segments.
2. Header: `alg` must be `RS256` (2048–8192-bit RSA) or `ES256` (P-256) and in
   the configured set; anything else (`none`, `HS*`, `PS*`, `ES384`, …) is
   `BadSignature`. `kid` is required. Any `crit` member is refused, including
   `crit: null` (`Malformed`). `jku`, `x5u` and an
   embedded `jwk` are never followed or trusted.
3. Key: looked up by `kid` in the host's key provider (`UnknownKey` if absent).
   The key's type fixes its algorithm (RSA → RS256, EC P-256 → ES256), and a
   header `alg` that does not match is `BadSignature`, so a token cannot pick
   how a key is used.
4. Signature verified (ring) before any claim is parsed.
5. Claims: `iss` must equal the configured issuer byte-for-byte (`WrongIssuer`);
   `aud` must equal, or (as an array of ≤ 16) contain, the configured audience
   (`WrongAudience`); `exp` is required (`Expired` once `now ≥ exp + skew`);
   `nbf` and `iat` must not be later than `now + skew` (`NotYetValid`). The
   skew is configurable 0–300 s (default 60 s). Time comes only from the
   injected clock (Unix ms).
6. The configured subject claim (default `sub`; for example `email`) must be a
   string that is a valid principal (`Malformed` otherwise). `jti` and `sid`
   are carried to revocation; each, when present, must be a string of 1–256
   bytes without control characters (`Malformed` otherwise: a numeric, empty
   or longer value could never match a revocation entry, so such a token is
   refused rather than admitted unrevocably). `exp + skew` becomes
   `expires_at_ms`.

`OidcJwtConfiguration::new(issuer, audience)` with `with_subject_claim`,
`with_display_name_claim`, `with_algorithms`, `with_clock_skew`, or
`OidcJwtConfiguration::from_json` for a strict `breditor/relay-oidc` V1 file:

```json
{ "format": "breditor/relay-oidc", "formatVersion": 1,
  "issuer": "https://login.example.com/", "audience": "breditor-documents",
  "subjectClaim": "sub", "displayNameClaim": "name",
  "algorithms": ["RS256", "ES256"], "clockSkewSeconds": 60 }
```

One adapter trusts one issuer, and its subjects are the room principals. A host
that mixes issuers must make their subjects disjoint (for example with an
issuer-specific subject claim) before granting roles.

### Keys (JWKS)

The relay never fetches keys over the network. The host supplies them:

- `JsonWebKeySet::from_json` parses `{ "keys": [...] }` (≤ 256 KiB, ≤ 64 keys).
  Every key needs a unique `kid`. RSA (2048–8192 bit) and EC P-256 signature
  keys are kept; `use: "enc"`, `key_ops` without `verify`, other key types and
  unknown `alg`s are ignored. A set containing private (`d`) or symmetric (`k`)
  members is refused, so a secret can never become a verification key. An
  `alg` that contradicts the key type is refused.
- `StaticJwks` serves a fixed set (for example read from a JWKS file at
  start-up); `replace` rotates it atomically.
- `CachedJwks::new(source, policy, clock)` caches what a host `JwksSource`
  returns (a closure or type that performs the host's own HTTPS GET of the
  issuer's `jwks_uri`). `CachedJwksPolicy::new(max_age, min_refresh_interval,
  stale_grace)` (defaults 10 min, 30 s, 1 h): a set older than `max_age`
  (1 s–24 h) is refreshed before use; an unknown `kid` triggers a refresh only
  if the previous attempt was at least `min_refresh_interval` (1 s–1 h) ago, so
  a flood of tokens with invented `kid`s cannot drive fetches; while the source
  fails (or returns an invalid set), the last good set is served until it is
  `max_age + stale_grace` old, after which lookups are `Unavailable` (`503`).
  At most one fetch is in flight, and it runs without holding the cache lock:
  while it is pending, other lookups answer from the cached set (if still
  within `max_age + stale_grace`) or, with none, fail fast as `Unavailable`
  rather than wait (an unknown `kid` is also `Unavailable` then, since the
  pending fetch may bring it), so a hung `JwksSource` cannot stall every authentication
  or exhaust the blocking pool. A fetch still pending after the policy's
  `with_fetch_timeout` (1 s–1 h, default 60 s, by the injected clock) no longer
  holds the refresh slot: the next due lookup starts a fresh fetch and the
  abandoned one's late result is discarded. The abandoned call still occupies
  its blocking thread until it returns, so bound the fetch with the host's own
  HTTP timeout as well. A source that panics releases the slot too.
  `fetches()` exposes a counter.

**Rotation.** Publish the new key next to the old one: the first token naming
the new `kid` refreshes the cache (subject to the refresh interval). Remove
the old key: after the next refresh (at the latest `max_age`) tokens naming it
are `UnknownKey`. Removing a key does not end sockets already admitted with it;
revoke those sessions if that matters.

## Revocation

```rust
pub trait RevocationCheck: Send + Sync {
    fn check(&self, principal: &AuthenticatedPrincipal) -> Result<(), IdentityError>;
}
```

The check returns `Revoked` or `Unavailable`; anything else is treated as
`Unavailable` (fail closed). `RevocationList` is the in-memory reference
(revoke by subject, `jti` or `sid`; reinstate a subject). It is consulted:

- on **every** document API request, socket handshake and per-room asset
  request, after the adapter succeeds;
- before **every** message a connected socket sends, and before each
  document catch-up it is pushed;
- on each live-socket recheck (see below).

Keep it fast (an in-memory set or a host-refreshed cache); in adapter mode it
runs on the blocking pool.

### Live sockets: the bound

A socket admitted through an adapter is rechecked (token expiry against the
injected clock, then revocation):

1. **Immediately** when the host calls `DocumentServer::revocations_changed()`
   after updating its revocation store. Every live socket rechecks at once;
   revoked ones receive `{ "kind": "error", "code": "unauthenticated" }` and
   are closed, and their writer leases are released.
2. **Before every message** the client sends. Once the revocation store
   reports the identity revoked, its next request (any write: `submit`,
   `register`, presence, review, …) is answered with the same error and the
   socket closes. No write is processed after the check observes the
   revocation.
3. **Periodically**, every `recheck_interval` (default 5 s, configurable
   100 ms–60 s with `DocumentServerIdentity::with_recheck_interval`), so a
   revocation the host did not signal, or a token that reaches
   `exp + skew`, closes the socket within one interval.

So: writes are refused from the first message after the revocation is visible
to the `RevocationCheck`; the socket is dropped within one scheduler turn of
`revocations_changed()`, and otherwise within `recheck_interval`. Presence,
review and version *change notifications* (which carry no document content)
may still be delivered until that drop.

## Using it

```rust
let keys = Arc::new(CachedJwks::new(Box::new(fetch_jwks), CachedJwksPolicy::default(), clock.clone()));
let adapter = OidcJwtAdapter::new(OidcJwtConfiguration::from_json(&oidc_json)?, keys, clock.clone());
let revocations = Arc::new(RevocationList::new());
let identity = DocumentServerIdentity::new(Arc::new(adapter))
    .with_revocation(revocations.clone())
    .with_recheck_interval(Duration::from_secs(5))?;
let server = DocumentServer::open_with_identity(
    &rooms_dir,
    Authentication::origins_only(["https://app.example.com".into()])?,
    identity,
    DocumentServerConfiguration::from_json(&document_api_json)?,
    clock,
)?;
// Later: revocations.revoke_subject("bob"); server.revocations_changed();
```

In adapter mode `X-Breditor-Principal` is optional; when present (or when a
socket handshake names a non-empty `principal`) it must equal the
authenticated subject. The configured `servicePrincipal` can never
authenticate. Per-room sockets accept handshakes up to 16 KiB in this mode
(2 KiB for static accounts). The `serve-documents` CLI still uses static
accounts; adapter mode is an embedding API.

**Audit.** The restore audit log records role denials of adapter identities
with the verified subject as `actor` (`denied`, `permission_denied`), and a
restore attempt by a valid but revoked identity as `denied` with code
`revoked` (without its base revision), at most once per actor per minute:
further attempts in that minute are refused identically but not recorded again,
and while more than 1024 distinct revoked actors are inside their minute, new
ones are not recorded either, so revoked credentials cannot grow the log
without bound. Other identity refusals have no verified actor and are not
recorded.

## Dependency

The adapter verifies signatures with `ring` 0.17.14 (licence
`Apache-2.0 AND ISC`; it adds `untrusted` (ISC) and, on Windows only, the
`windows-sys` 0.52 family (MIT OR Apache-2.0)). It is optional and enabled only
by the relay's `server` feature. No crate already in the relay's lockfile
implements RSA or ECDSA verification. `ring` is widely deployed (rustls,
webpki) and offers exactly the needed primitives (PKCS#1 v1.5 SHA-256 from
`n`/`e`, fixed-length P-256 ECDSA) with no key-generation or JOSE policy of its
own, so all JOSE validation stays in this crate under the injected clock.
`jsonwebtoken` was not used: it reads the system clock and would add a second
JOSE policy layer.

## Tests

`src/server/identity/tests.rs`: valid RS256/ES256 tokens and claim mapping
(subject claim, display name, `jti`, `sid`, expiry), every error class with
exact skew edges, padding/structure/size refusals, `alg: none` variants, HS256
signed with the RSA public key, other algorithms, RS/ES key-type confusion, an
impostor key under a trusted `kid`, JWKS refusals (private/symmetric members,
duplicate or missing `kid`, contradicting `alg`, short RSA keys), cached-JWKS
rotation with bounded refreshes, stale grace and fail-closed unavailability,
a panicking JWKS source releasing the refresh slot, a never-returning fetch
abandoned after the fetch timeout (its late result discarded), `crit: null`
and invalid `jti`/`sid` values refused,
the static-account classes, and the gate (claimed principal, reserved service
principal, revocation by `jti`/`sid`/subject, mid-session expiry, a misbehaving
revocation check failing closed).

`tests/identity_adapters.rs` (a real server over TCP and WebSockets): every
error class as an exact non-detailed `401`/`503`; role denial on every
`/documents/v1` endpoint including list/get/restore versions, the per-room
asset route and the socket; revocation of an Editor mid-session (signalled
socket drop within seconds, other sockets untouched, later REST writes and
handshakes refused, the revoked restore audited); an unsignalled `jti`
revocation refusing the very next socket message; unsignalled revocation and
token expiry closing sockets within the recheck interval; key rotation through
`CachedJwks` (new `kid` accepted, removed `kid` rejected, refresh-bounded
unknown-`kid` floods). RSA test keys are test-only fixtures in
`tests/identity_fixtures/` (see its README: never use them outside tests); P-256 keys are generated per run. No test uses the
network.

## Not done

No discovery-document (`.well-known/openid-configuration`) handling, no
built-in HTTPS JWKS fetcher, no opaque-token introspection adapter, no
CLI flag for adapter mode, no per-issuer principal namespacing, no `PS256`/
`ES384`/`EdDSA`, and no cookie/browser login flow.
