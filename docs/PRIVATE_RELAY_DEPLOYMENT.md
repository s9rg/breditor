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
  published through Docker's userland proxy, or any reverse proxy, shows one
  address for every client; the relay does not read proxy headers or the PROXY
  protocol. Publish the port without the userland proxy (or use host
  networking) so the relay sees real peers.

`scripts/relay-deploy-examples.test.mjs` (run by the PR readiness check) checks
these files statically: the hardening directives, that the unit and the image
run the same `serve-documents` flags as the relay's usage line, the non-root
user and read-only root, and that the system-call filter keeps what the workers
need. Where `systemd-analyze` is installed it also runs `verify` and
`security --offline` on the unit and requires an exposure level below 3.0. No
CI job builds the image or boots the unit on a real host; that remains part of
the public deployment qualification.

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
