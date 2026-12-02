# Relay TLS

The reference relay (`experiments/relay`, `breditor-collab-relay serve`) can serve
HTTPS and WSS itself. TLS is optional on loopback and required for any other
address.

## Flags

```sh
breditor-collab-relay serve <room.log> <auth.json> <address> \
  [--tls-cert <chain.pem> --tls-key <key.pem>] [--public] [--isolated-raster] [--operations <file>]
```

- `--tls-cert` and `--tls-key` must be given together. The certificate file
  is a PEM chain with the end-entity certificate first. The key file holds one
  PEM private key (PKCS#8, PKCS#1 or SEC1). Each file is limited to 256 KiB.
  The key must belong to the end-entity certificate. A mismatched pair is
  refused at startup and on every reload.
- `--public` is the explicit opt-in for a non-loopback address.

| Address | No TLS | TLS | TLS + `--public` |
| --- | --- | --- | --- |
| Loopback (`127.0.0.1`, `::1`) | serves | serves | refused (`--public` is only for non-loopback addresses) |
| Any other address | refused | refused (needs `--public`) | serves |

Plaintext never leaves loopback, because the bearer tokens in `auth.json`
would otherwise cross the network in the clear. Requiring `--public` as well
keeps a mistyped address or wildcard from exposing the relay.

The `listening` event reports `"tls"` and `"public"`.

## Protocol

- rustls with the ring provider: TLS 1.2 and 1.3 with the provider's safe
  default cipher suites, and no client certificates.
- ALPN offers `http/1.1`, the only protocol the server speaks.
- Each client must finish its handshake within 10 seconds. Handshakes run in
  their own tasks, so a silent or slow client never delays the others.

## Certificate reload

New handshakes use the certificate pair loaded most recently. Established
connections keep their session.

- **On change:** every 60 seconds the relay compares both files' modification
  times and reloads when either changed.
- **On SIGHUP (Unix):** the relay reloads immediately, whether or not the
  files changed.
- **On failure:** if the new files are unreadable, oversized or mismatched,
  the relay keeps serving the current pair and emits
  `{"kind":"tls-certificate-reload-failed","error":...}`. A successful reload
  emits `{"kind":"tls-certificate-reloaded","forced":<bool>}`.

Replace the certificate and the key together, or the change check may load a
new certificate with the old key in between. That half-written pair is
refused and the previous pair stays in use. Writing both files and then
sending SIGHUP avoids this.

## Scope

This is transport security for the reference relay. It does not add client
certificate authentication, OCSP stapling, ACME, HTTP/2 or rate limiting.
Rate limits are the per-tenant quota work. Authentication is unchanged: bearer
tokens from `auth.json`, plus the browser Origin allowlist.

## Dependencies

TLS is part of the `server` feature and adds these crates:

| Crate | Licence |
| --- | --- |
| `rustls` | Apache-2.0 OR ISC OR MIT |
| `tokio-rustls` | MIT OR Apache-2.0 |
| `rustls-pki-types` | MIT OR Apache-2.0 |
| `rustls-webpki` | ISC |
| `subtle` | BSD-3-Clause |
| `zeroize` | Apache-2.0 OR MIT |

It uses `ring`, which the relay already carries for JWS. No C build step is
added: the aws-lc provider is not used. `node scripts/build-relay-notices.mjs`
stages notice texts for all of them with no gaps. The dependency and licence
review gate records them for the RC review.

## Tests

- `experiments/relay/tests/tls.rs`:
  - refused pairs: mismatched, empty, oversized and missing files;
  - serving `/health` over TLS with the expected certificate, and plaintext
    getting no response;
  - reload on change, refused broken replacements keeping the current pair,
    and forced reload;
  - a silent client not blocking another handshake.
- `experiments/relay/tests/serve_cli.rs` runs the real binary:
  - every refusal in the table above, plus half a pair and a mismatched key;
  - TLS on loopback and `--public` on `0.0.0.0`, both reached with a TLS
    client;
  - a SIGHUP reload event.
- Test certificates are generated in each test process
  (`experiments/relay/tests/tls_fixtures`). They are a throwaway CA, two
  `localhost`/`127.0.0.1` leaves and a stray key, made with the dev-only
  `rcgen` crate. The repository ignores `*.pem` and `*.key`, so none are
  committed.
