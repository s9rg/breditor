# Private relay deployment

How to run the reference document server (`breditor-collab-relay
serve-documents`) as a private endpoint behind TLS with an external identity
provider. It ties together [Relay TLS](RELAY_TLS.md),
[Identity adapters](IDENTITY_ADAPTERS.md) and the
[Document server API](DOCUMENT_SERVER_API.md). The public-relay hardening gate
still applies before anyone exposes this to the open internet.

## Responsibilities

| Concern | Who | How |
| --- | --- | --- |
| Endpoint and TLS | Host | `--tls-cert`/`--tls-key` (reloaded on SIGHUP and on change) and `--public` for a non-loopback address. |
| User sign-in | Identity provider | OIDC/JWT access tokens (discovery or a fixed JWKS) or opaque tokens checked by RFC 7662 introspection. |
| Token delivery to browsers | Host application | The shared SDK's `getToken(signal)` callback returns a fresh bearer token before each socket and REST call; a refused token surfaces as `denied`. |
| Who may do what in a room | Relay | Room owner, Reader and Editor grants, checked in each room's serialized transaction; the identity only names the principal. |
| Tenant isolation | Relay | The `tenants` block of the document API file: listings and reads follow room grants, quotas follow the owner's tenant. |
| Revocation | Host | A `breditor/relay-revocations` file (SIGHUP or change reload) or a host `RevocationCheck` in an embedding. |
| Durable data | Host storage | The rooms directory (`NAME.log`, `NAME.log.assets/`, version audit, webhook outbox). Back it up as described in [Server room backups](SERVER_ROOM_BACKUPS.md). |

## Files

```text
/etc/breditor/
  auth.json          breditor/relay-auth V1: origins only, no accounts
  api.json           breditor/relay-document-api V1: creators, tenants, limits
  identity.json      breditor/relay-identity V1: provider, trustRoots, revocationFile
  idp-roots.pem      trust roots for the provider's HTTPS endpoints
  client-secret      introspection client secret (0600), introspection only
  revocations.json   breditor/relay-revocations V1
  operations.json    breditor/relay-operations V1: event log settings
  tls/chain.pem      relay certificate chain
  tls/key.pem        relay private key (not world-readable)
/var/lib/breditor/rooms/   rooms directory (owned by the relay user)
/var/log/breditor/         operations event log (outside the rooms directory)
```

`auth.json` in identity mode must list origins and no accounts; a file that
still lists static accounts is refused at start-up so no account silently
changes how it authenticates:

```json
{ "format": "breditor/relay-auth", "formatVersion": 1, "accounts": [],
  "origins": ["https://app.example.com"] }
```

For the command below, create `operations.json` and make the event log directory
writable by the relay user. Keep it outside the rooms directory.

```json
{ "format": "breditor/relay-operations", "formatVersion": 1,
  "eventLog": { "path": "/var/log/breditor/events.jsonl", "maxFileBytes": 16777216, "maxFiles": 8 } }
```

## Start

```sh
breditor-collab-relay serve-documents /var/lib/breditor/rooms \
  /etc/breditor/auth.json /etc/breditor/api.json 10.0.0.5:8443 \
  --identity /etc/breditor/identity.json \
  --tls-cert /etc/breditor/tls/chain.pem --tls-key /etc/breditor/tls/key.pem \
  --public --operations /etc/breditor/operations.json
```

Start-up reads every file, performs OIDC discovery and fails instead of
serving when any of it fails. The first standard-output line is the
`listening` event with the address, `tls`, `public`, `identity` (`jwt` or
`introspection`) and `issuer`. Run it under a service manager that restarts it;
the relay and the identity provider restart independently:

- **Relay restart.** Rooms, grants, tenants' rooms, catalogs and webhook
  outboxes are recovered from the rooms directory. Clients reconnect with
  their saved writer identity and a fresh token and resume from their last
  acknowledged group. On Unix, send SIGTERM to use the same graceful shutdown
  as Ctrl-C. The CLI fences new WebSocket upgrades, lets admitted requests
  finish, and sends WebSocket close code `1001` (going away). A socket write
  gets at most one additional second once shutdown begins. The relay waits
  up to one second for the peer's close reply, discarding queued requests
  during that wait. It then releases the sessions and waits for configured
  native workers. Wait for the process to exit before starting its replacement
  on the same rooms directory.
- **Provider outage.** Cached JWKS keep JWT verification working within
  `maxAgeSeconds + staleGraceSeconds`; introspected tokens within
  `cacheSeconds`. Past that, requests get `503 identity_unavailable`, never a
  false `401`, and nothing is written.

## Behind a reverse proxy

By default the relay limits every connection by its TCP peer, so behind a
reverse proxy all clients share the proxy's address and its per-address
limits. To give each client its own limits, list the proxy's addresses with
`--trusted-proxies` (on `serve` and `serve-documents`) or the
`BREDITOR_RELAY_TRUSTED_PROXIES` environment variable (not both): a
comma-separated list of at most 64 CIDRs or bare addresses, for example
`127.0.0.1/32,::1/128` or `10.0.0.0/24`. Empty or unset reads no header,
exactly as before. Choose the one header the relay reads with
`--trusted-proxy-header` or `BREDITOR_RELAY_TRUSTED_PROXY_HEADER` (not both):
`x-forwarded-for` (the default) or `forwarded`; any other value stops the
relay at start-up (owner decision, 2026-12-24). The PROXY protocol is not
supported.

- **Only trusted peers' headers are read, and only the selected one.** For a
  request whose TCP peer is inside a listed network, the client is taken from
  the selected header: `X-Forwarded-For`, or `Forwarded: for=` (RFC 7239).
  The other header is ignored entirely, whatever it says and whether or not
  the selected one is present; there is no fallback between them. Several
  instances of the selected header are one list, in order.
  The list is walked from the right, skipping hops that are themselves
  trusted proxies; the first other hop is the client (all hops trusted: the
  leftmost). Values a client prepends are never examined. Any other peer's
  headers are ignored.
- **Fallback to the proxy's address.** The proxy's own address is used when
  the header is absent, over 8 KiB (all instances together) or 32 hops, not
  visible ASCII, or (`Forwarded`) not a list of `name=value` pairs; and when
  the walk reaches `unknown`, an obfuscated `_name`, a `Forwarded` element
  without `for`, or a value that is not an address (zone identifiers such as
  `%eth0` included). Ports are accepted and ignored.
- **What the derived client gets.** Every per-address control: the
  `connectionsPerAddress` cap, the failed-authentication budget, and the
  grouping of IPv6 clients by `ipv6PrefixLength`, IPv4-mapped and NAT64
  `64:ff9b::/96` clients as their IPv4 address. Link-local clients forwarded
  in a header have no interface scope, so at the default /64 they share one
  group. Per-socket byte and ping rates are per socket either way.
- **Connections from a trusted proxy take no slot of their own** (nor a TLS
  handshake slot). Instead each request takes one of its client's
  `connectionsPerAddress` slots until its response body has been sent, and a
  WebSocket upgrade keeps it until the socket closes. A request over the
  client's cap gets `429 rate_limited` with `quota: "connectionsPerAddress"`
  and `Retry-After: 1` instead of a closed connection, so the proxy's other
  clients are unaffected. The proxy must bound its own upstream connections;
  the request-head deadline still applies to each of them.
- **Observability.** The address report (`addresses` in
  `GET /documents/v1/tenants/usage`, `serve`'s `address-limits` event) gains
  a `trustedProxies` section with the network count and counters of
  `forwardedRequests` and `fallbackRequests` and the `header` read; the
  `listening` event gains `trustedProxies` (the network count) and
  `trustedProxyHeader`. Both appear only when proxies are configured. No
  address is logged.

Select the header your proxy sets. The edge proxy must replace (or append to)
the selected header, never pass a client's copy through unchanged: a
client-supplied value is only harmless left of the hop the proxy appends.
Because the unselected header is never read, stripping it is no longer
required; the examples below still remove `Forwarded` as defence in depth.
Never list a network that clients can connect from directly: any host inside
a trusted network can claim any client address.

nginx in front of a relay on the same host, which listens in plaintext on
loopback (no `--public` needed):

```nginx
map $http_upgrade $connection_upgrade { default upgrade; "" close; }
server {
  listen 443 ssl;
  server_name relay.example.com;
  ssl_certificate     /etc/breditor/tls/chain.pem;
  ssl_certificate_key /etc/breditor/tls/key.pem;
  # nginx refuses bodies over 1 MiB by default; the relay accepts assets up to
  # 10 MiB and checks every other body against maxRequestBytes itself.
  client_max_body_size 10m;
  location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    # nginx is the edge: overwrite whatever the client sent. The relay reads only
    # X-Forwarded-For (its default); dropping Forwarded is defence in depth.
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header Forwarded "";
    # The relay does not ping idle sockets: at nginx's 60 s default an idle
    # editor's socket is cut without a close frame.
    proxy_read_timeout 1h;
  }
}
```

The same with Caddy, which by default replaces an untrusted client's
`X-Forwarded-For` with the client's address but passes `Forwarded` through
(unread by the relay; removed here as defence in depth). Caddy sets no body
size limit or idle timeout by default, so the relay's own limits apply:

```caddyfile
relay.example.com {
  reverse_proxy 127.0.0.1:8080 {
    header_up -Forwarded
  }
}
```

```sh
breditor-collab-relay serve-documents /var/lib/breditor/rooms \
  /etc/breditor/auth.json /etc/breditor/api.json 127.0.0.1:8080 \
  --identity /etc/breditor/identity.json \
  --operations /etc/breditor/operations.json \
  --trusted-proxies 127.0.0.1/32,::1/128 --trusted-proxy-header x-forwarded-for
```

A proxy that sets RFC 7239 `Forwarded` instead needs
`--trusted-proxy-header forwarded`; the relay then ignores
`X-Forwarded-For`.

A proxy on another host reaches the relay over TLS (`--tls-cert`,
`--tls-key`, `--public` and a non-loopback address, with `proxy_pass https://`
or `reverse_proxy https://`), and `--trusted-proxies` lists only that proxy's
addresses, for example `10.0.0.4/32`. A chain of proxies works when each one
appends to `X-Forwarded-For` (`$proxy_add_x_forwarded_for` on inner nginx
proxies) and every one of them is listed.

What clients see at the limits behind a proxy:

- A client over its `connectionsPerAddress` cap behind a trusted proxy gets
  the relay's `429 rate_limited` (`quota: "connectionsPerAddress"`,
  `Retry-After: 1`) for REST calls and socket upgrades alike, passed through
  by the proxy. Behind an untrusted proxy the relay closes the proxy's
  connection at accept and the client gets the proxy's `502`.
- Bodies over `maxRequestBytes` (and assets over 10 MiB) get the relay's
  `413`; with the nginx block above an asset over 10 MiB gets nginx's own
  `413` first.
- During a graceful shutdown the proxied socket receives the relay's close
  code `1001`; while the relay is down the proxy answers `502` (or `504` once
  its connect timeout passes, if the relay host itself is unreachable).

`scripts/relay-proxy-dry-run.mjs` checks the nginx and Caddy blocks and the
command above as written (Caddy given a local certificate) with real nginx and
Caddy containers, and the cross-host TLS form with both headers, in a private
Docker network; see
[the 2026-12-24 record](archive/qualification/2026-12-24-relay-proxy-deploy-dry-run.json).

## Monitoring

The relay can expose operator metrics in the Prometheus text format
(exposition format 0.0.4) on a separate listener (owner decision 2026-12-24).
It is **off by default**: without `--metrics-listen` no metrics listener is
opened and the `listening` event has no `metrics` field. There is no
OpenTelemetry exporter and no extra dependency; the relay writes the text
format itself.

```sh
breditor-collab-relay serve-documents ... --metrics-listen 127.0.0.1:9464
```

- `--metrics-listen ADDRESS` works on `serve` and `serve-documents`. It
  answers only `GET /metrics` (`Content-Type: text/plain; version=0.0.4;
  charset=utf-8`, `Cache-Control: no-store`); every other path is `404`. The
  client listener never serves `/metrics`.
- The metrics address must be loopback unless `--metrics-public` is also
  given, the same shape as `--public` for the client listener:
  `--metrics-public` on a loopback address, or without `--metrics-listen`,
  stops the relay at start-up. The metrics listener is plain HTTP with no
  authentication, so bind a non-loopback metrics address only to a private
  interface that your firewall limits to the Prometheus server. The
  `listening` event reports the bound address as `metrics`.
- The metrics listener has the client listeners' default per-address
  connection cap and request-head deadline. A scrape reads counters the relay
  already keeps, takes the same short locks as the JSON administrator reports
  and never takes a room's own lock.
- No label carries a room name, principal, tenant, address or document
  content. Rooms are aggregated (count, sum, largest, smallest), so the series
  set is fixed by which features are configured, never by how many rooms,
  tenants or clients there are.

Every series starts with `breditor_relay_`. Counters reset when the relay
restarts; use `rate()` or `increase()`.

| Series | Type | Labels | Commands |
| --- | --- | --- | --- |
| `build_info` | gauge (always 1) | `version` | both |
| `process_start_time_seconds` | gauge | | both |
| `rooms_loaded`, `rooms_max` | gauge | | both (`serve`: 1 and 1; `serve-documents`: `limits.maxRooms`) |
| `room_log_retained_bytes` | gauge | | both: bytes of every served room log and its retained generations |
| `room_log_retained_bytes_max` | gauge | | both: the largest single room |
| `room_log_records_retained_max` | gauge | | both: records held against the record bound by the fullest room |
| `room_log_records_remaining_min` | gauge | | both: records left before the bound, for the room closest to it |
| `room_log_record_budget_used_ratio_max` | gauge (0 to 1) | | both: the fullest room's share of its record bound |
| `websockets_open` | gauge | | both |
| `websockets_admitted_total` | counter | | both |
| `connections_open`, `tls_handshakes_in_progress`, `blocked_addresses` | gauge | | both |
| `address_refusals_total` | counter | `reason`: `connections_per_address`, `idle_connections_closed`, `slow_request_heads_closed`, `authentication_failures`, `blocked_requests`, `sockets_refused`, `tls_handshakes_per_address`, `tls_handshakes_timed_out`, `socket_bytes`, `sockets_closed_for_bytes`, `socket_pings`, `sockets_closed_for_pings`, `socket_read_pauses` | both |
| `quota_refusals_total` | counter | `quota`: `rooms`, `bytes`, `connections`, `requests`, `messages`, `message_bytes`, `room_creations`, `worker_failures` | `serve-documents` |
| `worker_failures_charged_total` | counter | | `serve-documents`: worker crashes and timeouts charged to a tenant |
| `tenant_stored_bytes`, `tenant_connections`, `tenants_tracked` | gauge | | `serve-documents` |
| `edit_mirror_outcomes_total` | counter | `outcome`: `rehearsed`, `seeded`, `timed_out`, `failed` | with edit isolation (`serve --isolated-edits`, `isolation.edits`; summed over loaded rooms) |
| `decode_worker_outcomes_total` | counter | `kind`: `create`, `inject`; `outcome`: `admitted`, `refused`, `timed_out`, `failed` | `serve-documents` with `isolation.decode` |
| `raster_worker_outcomes_total` | counter | `outcome`: `admitted`, `rejected`, `timed_out`, `failed` | with supervised raster workers (`--isolated-raster`, `isolation.decode`) |
| `raster_transfers_in_progress`, `raster_transfer_slots` | gauge | | `serve-documents` |
| `automatic_snapshots_total` | counter | `outcome`: `published`, `identical`, `refused` | `serve-documents` |

The `address_refusals_total` and `quota_refusals_total` counters are the same
counters as the `addresses` and tenant `refusals` sections of
`GET /documents/v1/tenants/usage`, summed over the whole server; the worker
counters match `GET /documents/v1/workers`. `edit_mirror_outcomes_total` sums
the currently loaded rooms, so it drops when a room is archived. The room log
figures are those of each log's last operation (every append and read
refreshes them), read without the room lock.

The record bound of a generation-log room is 258,049 records (64 generation
files including the seed file) and the supported limit is 200,000 accepted
groups or 400 MiB per segment
([Supported history limits](SUPPORTED_HISTORY_LIMITS.md)); an original
single-file room log holds 4,096 records. `room_log_record_budget_used_ratio_max`
compares each room with its own bound.

Example alert rules (Prometheus rule file; tune thresholds and durations to
your traffic):

```yaml
groups:
  - name: breditor-relay
    rules:
      - alert: BreditorRelayWorkerFailuresRising
        expr: |
          sum by (instance) (
            label_replace(increase(breditor_relay_edit_mirror_outcomes_total{outcome=~"failed|timed_out"}[15m]), "worker", "mirror", "", "")
            or label_replace(increase(breditor_relay_decode_worker_outcomes_total{outcome=~"failed|timed_out"}[15m]), "worker", "decode", "", "")
            or label_replace(increase(breditor_relay_raster_worker_outcomes_total{outcome=~"failed|timed_out"}[15m]), "worker", "raster", "", "")
          ) > 5
        for: 5m
        annotations:
          summary: Supervised decode, raster or mirror workers keep crashing or timing out.
      - alert: BreditorRelayRefusalsSpike
        expr: |
          sum by (instance) (rate({__name__=~"breditor_relay_(address|quota)_refusals_total",
            reason!~"idle_connections_closed|socket_read_pauses"}[5m])) > 1
        for: 10m
        annotations:
          summary: Clients are being refused at more than one request per second.
      - alert: BreditorRelayRoomLogNearBound
        expr: breditor_relay_room_log_record_budget_used_ratio_max > 0.9 or breditor_relay_room_log_records_retained_max > 200000
        annotations:
          summary: >-
            A room log is within 10% of its record bound (258,049 records for a generation log)
            or past the supported 200,000 groups; run the segment handover before appends are refused.
      - alert: BreditorRelayRoomLogBytesNearLimit
        expr: breditor_relay_room_log_retained_bytes_max > 400 * 1024 * 1024
        annotations:
          summary: A room log is past the supported 400 MiB per segment.
      - alert: BreditorRelayRoomsNearCapacity
        expr: breditor_relay_rooms_loaded / breditor_relay_rooms_max > 0.9
        for: 15m
        annotations:
          summary: The relay serves more than 90% of its room budget (limits.maxRooms).
      - alert: BreditorRelayRestarted
        expr: changes(breditor_relay_process_start_time_seconds[15m]) > 0
        annotations:
          summary: The relay process restarted in the last 15 minutes.
      - alert: BreditorRelayDown
        expr: up{job="breditor-relay"} == 0
        for: 2m
        annotations:
          summary: Prometheus cannot scrape the relay's metrics listener.
```

`BreditorRelayDown` assumes the scrape job is named `breditor-relay`; the
other rules need no job name.

## Host confinement

**Supported platform (owner decision 2026-12-23).** Public serving is
supported on Linux only. macOS is a development platform, and other operating
systems are unsupported for public serving; `--public` on them starts with a
warning. The V1 deployment target is one Linux x64 VM running the reference
systemd unit below, with the rooms directory on local SSD (ext4 or xfs) and
backups sent to S3-compatible object storage
([Server room backups](SERVER_ROOM_BACKUPS.md)).

The relay confines its own decode and mirror workers (rlimits, a heap cap, the
Linux seccomp filter, on by default, and the opt-in macOS sandbox; see
[Worker sandbox](DOCUMENT_SERVER_API.md#worker-sandbox)). On Linux a
worker that cannot install its filter refuses its job rather than run
unconfined. `BREDITOR_RELAY_WORKER_SANDBOX=0` turns worker confinement off for
development only: the relay prints a warning at startup and refuses to start
with `--public`, so leave the variable unset in a deployment. The relay process
itself, which holds the TLS key, the rooms directory and the network listener,
should run under host confinement too. `experiments/relay/deploy/` has two
reference setups that run the command above with no privileges. They are
examples to adapt, not published packages or images:

- `breditor-relay.service`, a systemd unit: a dedicated `breditor` user,
  `NoNewPrivileges`, an empty capability bounding set, `ProtectSystem=strict`
  with only `/var/lib/breditor` (`StateDirectory`) and `/var/log/breditor`
  (`LogsDirectory`) writable, `ProtectHome`, `PrivateTmp`, `PrivateDevices`,
  the kernel, clock, hostname and `/proc` protections, `MemoryDenyWriteExecute`,
  `RestrictNamespaces`, IP and Unix sockets only, the `@system-service`
  system-call set minus `@privileged`, `@mount`, `@debug`, `@cpu-emulation` and
  `@obsolete`, no core dumps, and cgroup memory, CPU and task limits. The
  system-call filter keeps `setrlimit` and `seccomp`, which the relay's workers
  need to confine themselves. `ExecReload` sends SIGHUP (certificate and
  revocation reload) and stop uses the relay's graceful SIGTERM drain.
- `Dockerfile` and `compose.yaml`: a two-stage build of the relay binary and a
  distroless runtime image that runs as uid 65532, with a read-only root
  filesystem, all capabilities dropped, `no-new-privileges`, a small `noexec`
  `/tmp`, process, memory and CPU limits, the configuration mounted read-only
  and the rooms and log directories as volumes. The base images
  (`rust:1.98.0-slim-bookworm`, `gcr.io/distroless/cc-debian12:nonroot`) are
  only referenced; pin them by digest in a real build. Docker's default seccomp
  profile allows the system calls the workers use to confine themselves.

Notes for both:

- Bind port 1024 or above; a lower port needs `CAP_NET_BIND_SERVICE`.
- Keep `tls/key.pem` readable by the relay's group only (for example 0640
  `root:breditor`); the relay refuses a world-readable key.
- Per-address limits need the clients' real addresses. A container port
  published through Docker's userland proxy shows one address for every
  client and adds no header; the relay does not read the PROXY protocol.
  Publish the port without the userland proxy (or use host networking) so the
  relay sees real peers. Behind an HTTP reverse proxy, list it with
  `--trusted-proxies` (see [Behind a reverse proxy](#behind-a-reverse-proxy)).

`scripts/relay-deploy-examples.test.mjs` (run by the PR readiness check) checks
these files statically: the hardening directives, that the unit and the image
run the same `serve-documents` flags as the relay's usage line, the non-root
user and read-only root, and that the system-call filter keeps what the workers
need. Where `systemd-analyze` is installed it also runs `verify` and
`security --offline` on the unit and requires an exposure level below 3.0.

The `Relay Linux deployment` workflow tests both on a hosted x64 Linux virtual
machine, whenever a pull request changes the deployment files and on demand:

- it installs the unit on the machine itself as described above, and checks the
  confined service, its restart, reload and stop, every way a bad login token
  is refused, tenant isolation, each tenant and address limit, revocation,
  certificate renewal, and the metrics;
- it loads the alert rules above into a Prometheus server that scrapes the
  deployed relay, and checks that each rule evaluates and that a restart and a
  stop raise their alerts;
- it runs the Compose service, the relay behind nginx and Caddy, and the
  [storage restore rehearsal](STORAGE_RESTORE_REHEARSAL.md) with S3 backups.

The image it builds has a Debian runtime stage in place of distroless.

`scripts/relay-deploy-dry-run.mjs` is a local Docker dry run of both (see
`experiments/relay/deploy/test/README`): it runs the Compose service from the
image (with a Debian runtime stage in place of distroless) and boots the unit
under systemd in a privileged Debian container, then checks TLS, `--public`
and JWT identity, the confined decode workers, a two-writer session, restart
after SIGKILL, SIGHUP reload, graceful stop, directory ownership and modes,
and that a worker denied `seccomp` refuses with status 78. A container on
Docker Desktop is not the target VM:
[the 2026-12-24 record](archive/qualification/2026-12-24-relay-proxy-deploy-dry-run.json)
lists what it does not show. Two things it found:

- `ExecReload` runs `/bin/kill` (procps), present on standard Debian and
  Ubuntu server installs but not in minimal images.
- With `Restart=on-failure`, a start-up refusal (for example
  `BREDITOR_RELAY_WORKER_SANDBOX=0` with `--public`) is retried every 2
  seconds; read the reason with `journalctl -u breditor-relay`.

## Denials clients observe

| Situation | REST | Socket |
| --- | --- | --- |
| No, malformed, expired, wrong-issuer or wrong-audience token | `401 unauthenticated` (no detail) | `unauthenticated`, then close |
| Provider unreachable | `503 identity_unavailable` | `identity_unavailable` |
| Valid identity without a room grant | `403 permission_denied` | `permission_denied` |
| Revoked identity (file reload) | `401 unauthenticated` | live sockets close at once |
| Tenant over quota | `403 quota_exceeded` / `429 rate_limited` | `quota_exceeded` |

## Credential hygiene

- Bearer tokens, client secrets and writer resume credentials never appear in
  the event log, standard output or error, any response, or the rooms
  directory. Room logs store only principals and hashed writer credentials.
- The introspection client secret is read from its own owner-only file; the
  relay refuses one with group or other permission bits.
- Provider HTTPS is verified against `trustRoots` only; there is no option to
  disable verification and redirects are never followed.

## Verified by

`experiments/relay/tests/identity_providers.rs` runs this deployment shape end
to end: the relay binary over TLS with an external provider (discovery and
JWKS over HTTPS with a per-run CA), two tenants each creating a room,
tenant-scoped listings and reads, a relay restart that keeps both rooms and
their isolation, bare `401` denials, a SIGHUP-reloaded revocation file, and no
credential in the relay's output or the rooms directory.

## Restore rehearsal on the staging host

Run the [coordinated storage restore rehearsal](STORAGE_RESTORE_REHEARSAL.md)
on the relay host before serving real documents. One command seeds tenants,
rooms, rasters, versions, proposals and the root-set manifest, takes a fenced
backup of the rooms directory, wipes and restores it, proves the restored
bytes before restart and verifies the restored service and client resume. It
writes a dated record with RPO and RTO figures.

The native filesystem fixture below covers interrupted joined restores of the
generation-family rooms:

Provision dedicated scratch directories on the intended room-data and backup
filesystems with the staging service's ownership and quota policy. Use the
[target restore rehearsal](SERVER_ROOM_RECOVERY.md#rehearse-on-selected-filesystems)
to prepare the native fixture against the pinned relay, exercise an interrupted
restore, and retain the exact recovery evidence. Before opening a restored room
for writes, include the ownership, quota, source fence and current service
routing checks described in that procedure.
