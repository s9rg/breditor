# Breditor reference relay — durable room authority

This isolated Rust crate implements durable room authority and an optional
loopback WebSocket reference host. It does not change the default editor
dependency graph, private shared model 11, journal V12 or Wasm ABI 1. Do not
expose it as a public untrusted endpoint: public deployment and its
qualification (the `public-relay-hardening` gate in `docs/v1-readiness.json`)
and optional distribution promotion remain separate integration gates. Import,
raster and edit decoding can already run in opt-in, resource-limited and
confined worker processes ([Isolated decode](../../docs/DOCUMENT_SERVER_API.md#isolated-decode)).

Run the reproducible functional check from the repository root:

```sh
node scripts/check-relay.mjs
```

The check runs formatting, strict first-party Clippy and the complete native
room, asset and recovery suites with and without the optional server feature,
including real I/O failures, then builds the actual optional server binary and
functional examples. The native tests use the same rich owner
and single-writer admission used by the Wasm/browser checkpoint; no second CRDT
or simplified document model is substituted.

PR CI runs the server-feature tests with `--release`, which turns off overflow
checks and `debug_assert!`. The test-only `checked` profile in `Cargo.toml`
inherits `release` and turns both back on for the relay and every crate it
builds (including `breditor-collaboration`, `breditor-core` and the vendored
Loro). Nothing shipped is built with it.
[`nightly-relay-checked.yml`](../../.github/workflows/nightly-relay-checked.yml)
runs it daily at 06:55 UTC and never blocks a PR. To run it locally:

```sh
cargo test --manifest-path experiments/relay/Cargo.toml --features server --profile checked -- --skip capacity::
```

Numerical integration checkpoints below are historical evidence, not the current
suite totals. Current frozen checks and remaining release gates are recorded in
the [V1 release plan](../../docs/V1_RELEASE_PLAN.md).

## Native serving epochs

Explicit fenced router constructors can now select a separate host-owned
`RoomDeploymentAuthority`. Every native transaction and private capture retains
a genuine serving permit through actual publication; a new durable epoch fences
old hosts, including asset bodies admitted before takeover. The
[native serving epoch contract](../../docs/NATIVE_SERVING_EPOCHS.md) defines
provisioning, exact claims, retryable cleanup and the current Unix filesystem
backend. Ordinary router defaults are unchanged. This is not complete recovery
activation: the final accepted cut, all retained clients and providers still need
coordinated reconciliation before a recovered host can serve.

## Sealed operational restart

Use `reopen_sealed_native_restart_host` to start from existing host-selected
directories after a process exit. It checks the independently retained
checkpoint and current server and participant identities. A committed
checkpoint can carry forward a verified descendant with later accepted edits,
comments, or uploads. Use `inspect_sealed_native_restart` to capture the
surviving cut when only an older trusted cut is available. Reopening the
newly selected cut keeps the room inactive and returns the custody needed
for explicit activation and publication. The [sealed restart
contract](../../docs/JOINT_ACTIVATION_INTEGRATION.md#sealed-relay-restart)
describes these separate steps.

## Server room archives

The Rust host also supports `Room::export_backup()`, independent
`RoomBackup::from_bytes` admission and `Room::restore_backup` with an explicit
host-selected `RoomBackupIdentity` and `RoomRecoveryPolicy::HostReacquired`.
The trusted identity pins the exact original profile, genesis and durable log cut;
same-room but different history cannot silently substitute under fresh checksums.
Restore replays exact server history on a private staging inode before atomically
publishing an absent destination; existing files and symlinks never get replaced.
Original profile/transport, IDs, permission history, review/version/proposal state
and receipt order remain intact. Old connection leases do not survive; accounts
resume explicitly. No backup/restore network route is installed. The
[server-log backup contract](../../docs/SERVER_ROOM_BACKUPS.md) defines framing,
bounds, ambiguous post-publication failure and the separate raster/client/auth
components still required for complete-room recovery.

## Server raster archives

`assets::AssetStore::export_backup` captures all original immutable raster files,
including unreferenced retained assets. `AssetStoreBackup::from_bytes` admits the
complete native-decoded inventory, and `AssetRestore::begin`, `resume` and `finish`
perform an explicitly selected, resumable restore without overwriting existing
storage. Interrupted attempts remain retained; only an exact completed store
returns ready. No service or recovery endpoint is automatically activated. The
[server raster backup contract](../../docs/SERVER_ASSET_BACKUPS.md) defines the
trusted archive identity, manifest-last completion, uncertain results and the
host's separate room-wide activation barrier. Client upload-state, current
authentication and cross-generation history remain separate responsibilities.

## Loopback WebSocket host

The opt-in `server::router_with_server_backups` constructor also returns a private
host-only capture handle. It snapshots the actual log and raster owners under
their common transaction lock order; no backup endpoint is added. The resulting
`ServerRoomBackup` can be independently selected and restored through
`ServerRoomRecovery::begin`, `resume` and `finish`. Both components undergo native
admission and remain locked before a durable completion record is published.
The [joined server recovery contract](../../docs/SERVER_ROOM_RECOVERY.md) defines
interruption/resumption, fresh authentication and the separate client and host
activation responsibilities. Existing router constructors retain their defaults.

The same private handle can authenticate the current owner and capture the
complete native document/review registration inventory alongside the server
archive. A separate non-mutating check matches host-protected original resume
records, retaining revoked registrations and permanently non-authoring observers.
Missing records remain pending; matching them neither resumes a lease nor grants
access. The [participant inventory contract](../../docs/ROOM_PARTICIPANT_INVENTORY.md)
defines independent file selection, native verification and the remaining global
catalog, credential-storage and activation work. No network endpoint is added.

Build with the optional `server` feature. `scripts/check-relay.mjs` places its
binary in `target/relay-native/debug/breditor-collab-relay`; the separate cache
keeps this workspace's locked native identities out of the editor fixture cache.
The CLI supports:

```text
breditor-collab-relay token
breditor-collab-relay init LOG PROFILE_JSON DOCUMENT_JSON OWNER
breditor-collab-relay init-v2 LOG PROFILE_JSON DOCUMENT_JSON OWNER
breditor-collab-relay init-standard-v2 LOG PROFILE_JSON DOCUMENT_JSON OWNER
breditor-collab-relay serve LOG AUTH_JSON 127.0.0.1:PORT [--isolated-raster] [--operations OPERATIONS_JSON]
breditor-collab-relay asset-retention-report LOG [OPERATIONS_JSON]
breditor-collab-relay serve-documents ROOMS_DIR AUTH_JSON DOCUMENT_API_JSON ADDRESS [--tls-cert CHAIN_PEM --tls-key KEY_PEM] [--public] [--identity IDENTITY_JSON] [--isolated-raster] [--operations OPERATIONS_JSON]
```

`--identity` authenticates `serve-documents` through an external OIDC/JWT or
token-introspection provider; see
[Identity adapters](../../docs/IDENTITY_ADAPTERS.md#serve-documents---identity).

`token` issues a new account bearer token and its digest. Give only the secret to
that account. Host `breditor/relay-auth` V1 configuration contains `accounts`
(`principal`, `tokenHash`: the 32 digest bytes) and an exact `origins` allowlist.
The `formatVersion` is 1. Never put account tokens into URLs, portable editor
journals or source control. Authentication does not grant a room role: only its
initial owner can grant Reader/Editor access. The CLI listens on loopback unless it is
given TLS and the explicit `--public` flag ([Relay TLS](../../docs/RELAY_TLS.md)); there is no
automatic public deployment or identity-provider wiring.

`GET /health` reports only the live service version. `/ws` requires an allowed
browser Origin and a first-message account authentication within five seconds.
Requests use original `breditor/relay` V1 envelopes with a bounded string `id`
and a `request` tagged by `kind`. Supported kinds are `authenticate`, `register`,
`resume`, `submit`, `sync`, `clock` and owner-only `grant`. A submission contains
an opaque single-writer `group`, not caller-selected writer/account/lease fields.
The active authenticated socket owns the server-side lease capability.

Replies bind the same format/version and request ID. Unsolicited messages use
`id: null`. Successful writes return `kind: durable` with the canonical receipt,
original synced log sequence and duplicate flag. Missing dependencies return
`kind: pending` without durable acceptance. Catchup is a trusted full-state frame;
it must enter the existing browser coordinator's safe remote-publication queue.
Errors expose stable codes rather than credentials, raw engine data or paths.

The host caps 64 live sockets, 6 MiB messages, a bounded socket write buffer and
ten-second sends. A watch notification coalesces changes; it does not queue an
unbounded history of snapshots per slow peer. Blocking native admission and
fsync execute off async I/O threads under the same room lock. Each catchup reads
current permissions and validates an active writer fence. Register/resume also
notify existing sessions: takeover closes the old writer socket before it can
consume another session's same-author future into its local history. This has a
retained failing-before-fix browser reproduction, not just a write-denial test.

`node scripts/check-shared-browser.mjs` builds this actual Rust process and runs
real Wasm clients against it. The Node lifecycle fixture starts/stops Rust and
owns temporary files; it neither authenticates nor merges/acknowledges documents.
The browser socket fixture is test/admin support; the optional browser package
now has its own `SharedRelaySync` reconnect API and durable registration helper. The
interactive `/demo` still exchanges updates only within its own page.
The separate `/network-demo` uses actual native networking. After the full
functional build, run `npm run demo:shared:network`; it opens a private retained
developer room with Alice/Bob accounts, uploaded images and authenticated peer
overlays. The launcher and optional `network_demo` Rust example deliberately
provision these local accounts; they are not public login/provisioning APIs.
The frontend bootstrap includes both demo tokens and must stay loopback-only.

The final integrated check passes 231 shared browser cases and six installed-
archive mixed workflows, the native 229 editor/20 relay contracts and launcher
restart retention. The full regression run also passes all 309 existing
collaboration and 105 local rich browser cases, core suites and doctests.
No default shipping graph, shared model, journal or existing Wasm ABI changes.

## Authenticated raster assets

The CLI opens a separate `LOG.assets` directory beside its room log. Embedders
can instead open `assets::AssetStore` explicitly and pass it to
`server::router_with_assets`; the original `router` has no asset storage side
effect. A store binds the immutable initial configuration, room, owner and seed
journal. It cannot attach to a different authority merely because its document
name matches. Asset operations never append document actions or alter Undo.

`PUT /assets/{sha256:hex}` and `GET /assets/{sha256:hex}` require an exact allowed
Origin, `Authorization: Bearer TOKEN` and `X-Breditor-Principal`. Editor permission
is required to upload; Reader permission suffices to download. The host checks
permission before consuming an upload body and again under the room lock before
publishing bytes. Revocation prevents future transfers, not access to bytes
already cached offline. Digests and URLs are not access credentials. CORS
preflight allows only these methods/headers for configured Origins; no cookies
or public asset listing are supplied.

Native admission verifies the exact encoded digest, PNG/JPEG/GIF/WebP signature,
declared dimensions and full raster decode. A GIF must also pass a walk of every
block, at most 500 frames (`MAX_GIF_FRAMES`) and at most four times the pixel
limit across composited frames (`GIF_DECODED_PIXEL_FACTOR`), and every frame is
decoded. The exact original bytes are kept,
not a lossy re-encoding. `breditor/relay-asset-receipt` V1 binds asset, MIME, byte
length, width, height and duplicate status. Encoded files are capped at 10 MiB,
dimensions at 16,384, pixels at 32 million, and retained room assets at 1,024 and
256 MiB. Four authenticated HTTP asset operations per room may run concurrently.
Uploads reserve a slot before scheduling the room permission check and before
reading the request body. A running permission check, decode, or storage
operation keeps its slot through completion, including after an HTTP request is
cancelled. Download bytes retain their slot while the HTTP transport owns them.
Authenticated requests above this limit receive HTTP 503. These are correctness
budgets, not a public-host memory/CPU guarantee: the decoder's allocation limit
is [best effort](https://docs.rs/image/0.25.10/image/struct.Limits.html). The
resource-limited, confined worker below is opt-in; public deployment remains gated.

The loopback CLI can opt in to a one-shot subprocess for HTTP raster admission
with `serve LOG AUTH_JSON LOOPBACK_ADDRESS --isolated-raster`. The child receives
the bounded encoded upload and returns a small typed receipt. Worker failures
or timeouts refuse publication. The server retains the transfer slot until the
child exits, checks the receipt against its original bytes, and rechecks room
permission before it writes. The subprocess has a 15-second admission deadline.
On Unix, it lowers its inherited limits to at most 10 CPU seconds and 64 open
files, with zero core dump and regular file growth budgets. On every Unix it
caps its live Rust heap at 768 MiB through the binary's capped global allocator
(`worker-allocator/`, the crate's only unsafe code); on Linux it also caps its
virtual address space at 768 MiB. macOS accepts but does not enforce
`RLIMIT_AS`, so there the heap cap is the memory bound. Tighter inherited limits take
precedence. If the worker cannot apply the supported limits it refuses the
upload. On graceful shutdown the isolated CLI stops accepting requests and
waits for transfers and detached workers before writing `raster-worker-stats`.
An embedding host can take live snapshots through the monitor returned by
`router_with_observed_isolated_assets` and wait for idle after stopping ingress. The counters describe completed
admission checks, including duplicate uploads, and carry no request data. Room
publication follows a separate permission check. Public deployment still
requires host-wide quotas, filesystem and network containment, and isolation for
the other native import paths.

Worker confinement is on by default on Linux (owner decision 2026-12-23):
every built-in decode and mirror worker installs the seccomp filter before it
reads untrusted bytes, so it cannot open files, use the network or start
processes, and a worker that cannot install it refuses its job (exit status
78) instead of running unconfined. Public serving is supported on Linux only.
macOS is for development: start the relay with
`BREDITOR_RELAY_WORKER_SANDBOX=1` to put each worker in a deny-all Seatbelt
profile (`worker-sandbox/`, the crate's other unsafe code); without it macOS
workers are unconfined. Other platforms are unsupported for public serving
and refuse `1`. `BREDITOR_RELAY_WORKER_SANDBOX=0` is a development opt-out
that leaves workers unconfined on every platform; `serve` and
`serve-documents` warn when it is set and refuse to start with `--public`.
Any other value is refused at startup. Seatbelt does not restrict I/O on
descriptors the worker already holds or which system calls it makes. See
[Worker sandbox](../../docs/DOCUMENT_SERVER_API.md#worker-sandbox).
The `Relay worker sandbox (macOS)` workflow runs the sandbox, supervisor,
recovered-discussion mirror and opt-in raster worker tests on a macOS runner
with the opt-in set nightly and on manual dispatch; it is not a pull request
check.

`deploy/` holds reference host confinement for operators: a hardened systemd
unit (`breditor-relay.service`) and a container image and Compose service
(`Dockerfile`, `compose.yaml`) that run the relay unprivileged with a read-only
root filesystem and no capabilities. `scripts/relay-deploy-examples.test.mjs`
checks them statically and with `systemd-analyze` where it is installed. See
[Host confinement](../../docs/PRIVATE_RELAY_DEPLOYMENT.md#host-confinement).

`serve-documents` with `"isolation": {"decode": true, "edits": true}` also
gives each room one persistent confined `room-mirror-v1` worker; `serve
--isolated-edits` does the same for its one room. The worker replays every
durable record at load, then holds only the room's replica and review session.
It rehearses WebSocket `submit`, presence, suggestion, revision and
`reviewSubmit` comment decodes, single-room HTTP version and
recovered-discussion publications, version restore and restore previews before
the relay runs them in-process. The relay's own answers are unchanged. A
crashing or hanging mirror refuses the request and leaves the room untouched.
A restored recovered segment room opts in with
`RecoveredRelaySegmentRoom::with_isolated_edits`. Its mirror also rehearses a
recovered discussion's comparison with the retained original archive. The relay
reads the original, at most 128 MiB (a larger one is refused), and sends its
bytes over the worker pipe; the mirror opens no file.
`scripts/check-writable-relay-segment.mjs --participant-isolated-relay-discussion`
publishes an SDK-built recovered discussion with and without the mirror and
requires the same answers. Its fixture is its own mirror executable and applies
the relay binary's worker limits and confinement (`src/worker_limits.rs`) before
it reads a request, exactly as the relay's `room-mirror-v1` mode does.
[Isolated edits](../../docs/DOCUMENT_SERVER_API.md#isolated-edits)

`serve-documents --isolated-raster` uses the same worker contract in its loaded
and newly created rooms. One monitor reports the document server's aggregate
results after its transfer budget drains. [Document server API](../../docs/DOCUMENT_SERVER_API.md)

The private directory uses an exclusive lock, a room manifest and immutable
`BRASSET1` records. Creation requests Unix directory mode 0700 and file mode 0600.
A complete staging file is synced, atomically hard-linked without overwrite to
its content key, and the directory synced before acknowledgement. Exact retries
revalidate existing bytes without spending the budget twice. An uncertain write
fences the store until reopen. Recovery validates all complete records before
removing only recognized uncommitted staging files; unknown files, corrupt
records and incomplete initial manifests reject without a destructive reset.
Use local filesystem lock/link/sync semantics and back up the log and asset
directory together. By default, complete unreferenced bytes stay retained for
offline peers, history and backups.

An optional `breditor/relay-operations` file (`serve ... --operations FILE`)
can do two things. It can send operational events to a size- and
count-bounded rotating log. It can also enable an explicit asset retention
sweep. The sweep runs in report-only mode unless the file selects `delete`,
and it has a 30-day default grace. It removes only rasters that the room's
complete conservative reference inventory does not hold, and it refuses
whenever that inventory is Pending or an opaque ID is unmapped. The room log
itself is never rotated. `asset-retention-report` is an offline dry run. See
[Relay log rotation and asset retention](../../docs/RELAY_LOG_ROTATION_AND_ASSET_RETENTION.md).

`serve` applies the document server's per-address and per-socket abuse
controls, always on with the same defaults, ranges and refusal shapes: it
serves through the same guarded plaintext or TLS listener (connection cap per
address group, request-head deadline, TLS handshake caps before any handshake
work, failed-authentication budget with `429 rate_limited`, `quota:
"authFailures"`), and every authenticated socket has its own byte and ping
buckets plus the listener's wire throttle. The operations file's `limits`
object tunes them with the document API's key names (no `socketsPerRoom`; the
room keeps its 64-socket budget). `serve` reports the aggregate counters in an
`address-limits` event when it stops. See
[Connection and address limits](../../docs/DOCUMENT_SERVER_API.md#connection-and-address-limits).

Behind a reverse proxy, `serve` and `serve-documents` take
`--trusted-proxies CIDR[,CIDR...]` (or `BREDITOR_RELAY_TRUSTED_PROXIES`; at
most 64 networks; empty or unset reads no header) and
`--trusted-proxy-header x-forwarded-for|forwarded` (or
`BREDITOR_RELAY_TRUSTED_PROXY_HEADER`; default `x-forwarded-for`). Only for
requests whose TCP peer is in a listed network, the client is read from that
one header (the other is never read), walking from the right past trusted
hops, and every
per-address limit keys on it; unusable values fall back to the proxy's address.
See [Behind a reverse proxy](../../docs/PRIVATE_RELAY_DEPLOYMENT.md#behind-a-reverse-proxy)
for the rules and nginx and Caddy examples. The PROXY protocol is not
supported.

Clients may negotiate `capabilities: ["assets"]` during socket authentication.
Only opted-in sessions receive coalesced `assetsChanged` hints after durable
publication. The hint carries no document action or asset list. Current account
permission and writer lease are checked before sending it. A reconnect or a
later GET recovers missed hints; they are not durable upload acknowledgements.

The asset checkpoint passes all 210 combined browser cases (70 each in
Chromium, Firefox and WebKit), including 66 real-process relay/asset cases; 229
native editor contracts; 17 unique native relay tests; strict first-party
native/Wasm lints; generated/installed TypeScript; and the offline installed
package consumer. The earlier full regression check also passed all 309 legacy
browser cases, 703 default core tests, 1,217 opt-in core tests, 137 doctests and
rich integration suites. That is 519 browser cases across both matrices. The
takeover regression failed on the old binary in all three engines, then passed
on the rebuilt fixed service and in the final full matrix. No test retries or
relaxed assertions were introduced.

## Authenticated ephemeral presence

`capabilities: ["presence"]` opts a socket into latest peer snapshots and the
`presence` request (`sequence`, opaque `frame`). Publishing requires the current
authenticated writer lease. Native read-only resolution verifies room/schema/
engine and the frame's actual writer; a payload cannot impersonate another
account or writer. Missing document dependencies may stay pending without
importing content. Snapshots require current Reader permission and validate an
active writer fence when the connection has one.

Peer labels come from authenticated principal metadata. Each resume creates a
different public hash-derived session epoch, not a disclosed lease token.
Sequences are canonical unsigned decimal strings, including values above JS's
safe-integer range. Old/duplicate sequences do not renew expiry. Thirty-second
expiry releases frame/display bytes while retaining the high sequence for that
active session. Role changes, current disconnect and resume remove that epoch;
a stale disconnect cannot clear its successor. Restart clears all presence.
None of these operations append the log, change content or consume history.

The room retains at most 64 active peers, 256 KiB per frame and 2 MiB aggregate
frame bytes, plus at most 1,024 bounded live-session sequence records. Watch
notifications coalesce complete latest snapshots; a five-second tick also
prunes expiry. Presence is best-effort ephemeral state, not durable edit
acknowledgement or an unbounded event stream.

A `presence` or `documentPresence` request may also carry an optional
`whiteboard` string. It holds the writer's held board objects, as a
`breditor/shared-whiteboard-presence` sidecar of at most 16 KiB. Rust checks
its room binding and that its writer is the lease's writer, then stores it
with the frame under the same budgets and expiry. A request without it clears
the held objects. Snapshots include `whiteboard` only when present, so older
clients see the original peer shape. An older relay refuses the unknown field
with `invalid_request`, and the client then sends frames without it for the
rest of that connection.

The complete presence checkpoint passes 225 shared browser cases (75 per
engine), including 81 real-process relay/asset/presence cases; 229 native editor
and 20 unique native relay contracts; strict native/Wasm lints; generated and
installed TypeScript; and real-Wasm installed archive runtime checks. All WebKit
files run once in fresh processes, with no retries or altered assertions/deadlines.

## Opt-in document server API, injection and webhooks

`breditor-collab-relay serve-documents ROOMS_DIR AUTH_JSON DOCUMENT_API_JSON 127.0.0.1:PORT`
(or `server::DocumentServer`) serves a directory of rooms with their original
per-room WebSocket/asset protocol under `/rooms/{room}/…` plus an authenticated
`/documents/v1` REST API: list readable rooms, canonical JSON snapshots with an
exact causal `revision`, the same state as HTML or Markdown
(`?format=html|markdown`, written by the native Rust exporters that match the
TypeScript interchange output byte for byte), owner-only archival into `archive/` (no bytes deleted,
refused while sockets are live), materialized comment threads, and room
creation through the explicit `Room::create*` constructors. Server-side content
injection applies an allowlisted batch of native shared `Command`s at an exact
`baseRevision` (stale requests get `409`) as a configured service principal
that owns an ordinary registered writer: one native history group, admitted by
`Room::admit` and delivered to connected editors as a normal remote change.
An operations file can enable per-room raster sweeps under the same transaction
as edits and uploads. [Document server API](../../docs/DOCUMENT_SERVER_API.md)
HMAC-SHA256-signed webhooks (timestamped, replay window, debounced document
changes, comment created/resolved, room created/deleted) are delivered at least
once from a crash-safe, bounded on-disk outbox (`ROOMS_DIR/webhook-outbox/`,
synced before an event counts as enqueued, stable delivery ids across
restarts, per-endpoint order). Failed deliveries retry with jittered
exponential backoff, then become dead letters that an administrator can retry
or discard. An administrator-only delivery log covers all of it, off the hot
path.
Every capability is off unless the `breditor/relay-document-api` V1 file names
it; the existing `serve`, `router*` constructors and log formats are unchanged.
`serve-documents` serves through `DocumentServer::guarded_listener`, or
`guarded_tls_listener` with TLS. Both cap open connections per peer address
group (an IPv4 address, IPv4-mapped and NAT64 `64:ff9b::/96` peers
counting as their IPv4 address, or an IPv6 /64 by default, link-local
`fe80::/10` peers per /64 and interface), close connections whose
HTTP request head is idle or trickled past a deadline, and refuse every
request from an address group that has presented too many refused
credentials. The TLS listener applies the connection cap before each
handshake and also caps pending handshakes and their time. Rooms admit a
configurable number of sockets, and every authenticated room socket has its
own inbound byte bucket (`socketBytesPerMinute`/`socketByteBurst`) charged for
every frame (text, binary, ping, pong and close payloads plus a 14-byte frame
overhead) and its own ping bucket (`socketPingsPerMinute`/`socketPingBurst`);
a socket that keeps sending through 16 refusals in a row is closed. Behind the
guarded listeners every inbound WebSocket byte, fragments included, is also
throttled at the socket byte rate (reading pauses; nothing is refused). A
`tenants` block also rate-limits each tenant's socket messages, socket message
bytes, room creations and crashing or hanging decode-worker and edit-mirror
inputs. The administrator tenant report counts every refusal.
See [DOCUMENT_SERVER_API.md](../../docs/DOCUMENT_SERVER_API.md).

## Opt-in operator metrics

`--metrics-listen ADDRESS` (on `serve` and `serve-documents`) serves
`GET /metrics` in the Prometheus text exposition format 0.0.4 on its own
listener; without it no metrics listener exists. The address must be loopback
unless `--metrics-public` is also given. The listener is plain HTTP without
authentication, behind the default per-address connection cap and request-head
deadline. `server::RelayMetrics` renders the same output in an embedding.
Every `breditor_relay_*` series is an aggregate of counters the relay already
keeps: rooms loaded and the room budget, room log bytes and record headroom
(largest and closest-to-bound room, read from each log's lock-free
`Room::log_usage` handle), open and admitted WebSockets, open connections,
per-address refusals by reason, tenant quota refusals by quota, charged worker
failures, mirror, decode and raster worker outcomes, raster transfer slots,
automatic snapshots, the process start time and a `build_info` version gauge.
Label values come from closed sets only: no room name, principal, tenant,
address or content. The series list and example alert rules are in
[Private relay deployment](../../docs/PRIVATE_RELAY_DEPLOYMENT.md#monitoring).

## Room and account authority

`Room::create` admits the configured initial Document V2 and creates a new log
without overwriting an existing file. The host-owned seed reserves causal writer
`1`. The immutable initial account owner can durably grant Reader or Editor
roles, or revoke access. The caller must authenticate an account before supplying
its principal to this API; a causal writer string is never an account identity.

### Explicit structural V2 rooms

Original `create` and `init` remain configuration format 1/model 11/journal 12.
`Room::create_structural_v2` (`init-v2`) selects configuration format 2/model 12/
journal 13. `create_standard_structural_v2` (`init-standard-v2`) additionally
composes standard inline V1, matching the structural editor SDK preset.
Each creates a distinct `seedStructuralV2` log record that retains the exact
configuration and preset choice. Open replays that recorded policy; it never
infers an upgrade from document content, relabels an old seed or overwrites a log.
Older binaries reject the unfamiliar seed kind rather than treating it as V1.

### Explicit rich language V4 rooms

`Room::create_language_v4` (`init-v4`) selects configuration 4/model 14/journal
15, the frozen rich-language V4 grammar. `create_standard_language_v4`
(`init-standard-v4`) also composes standard inline V1, matching the SDK's
`breditor-editor/standard@4` preset. The new `seedLanguageV4` durable record (and
the `languageV4` atomic transport profile) retains the exact configuration and
preset choice; older relays cannot parse it and refuse the room. V1–V3 seeds keep
their compilers, wrong-version creation fails before a log exists, and V3 writer
groups are refused by V4 rooms (and V4 groups by V3 rooms) without touching the
log. See `docs/SHARED_RICH_V4.md`.

### Explicit rich language V5 rooms

`Room::create_language_v5` (`init-v5`) selects configuration 5/model 15/journal
16: rich V5, the V4 grammar with the `safeLinkV2` link policy (links may also be
canonical `mailto:`, `tel:` or `sms:`). `create_standard_language_v5`
(`init-standard-v5`) also composes standard inline V1, matching the SDK's
`breditor-editor/standard@5` preset. The `seedLanguageV5` durable record (and the
`languageV5` atomic transport profile) retains the exact configuration and preset
choice; older relays cannot parse it and refuse the room, and V4 and V5 writer
groups refuse each other's rooms. See `docs/RICH_LANGUAGE_V5.md`.

### Explicit rich language V6 rooms

`Room::create_language_v6` (`init-v6`) selects configuration 6/model 16/journal
17: rich V6, V5 plus the V1 parity grammar slices (`docs/RICH_LANGUAGE_V6.md`).
`create_standard_language_v6` (`init-standard-v6`) also composes standard inline
V1, matching the SDK's `breditor-editor/standard@6` preset. The
`seedLanguageV6` durable record (and the `languageV6` atomic transport profile)
retains the exact configuration and preset choice; older relays cannot parse it
and refuse the room, and V5 and V6 writer groups refuse each other's rooms.

### Explicit layout V3 rooms

`Room::create_layout_v3` (`init-v3`) selects configuration 3/model 13/journal 14.
`create_standard_layout_v3` (`init-standard-v3`) also composes standard inline
V1, matching the explicit V3 editor SDK preset. The new `seedLayoutV3` durable
record retains the exact configuration and preset choice. Original and
`seedStructuralV2` records keep their prior compilers and wire meanings; opening
a room never selects a new grammar by inspecting its content. Wrong-version
creation and incompatible writer groups reject before modifying the log.

V3 layout retains independently owned alignment, direction, indentation and
line-height fields. Offline edits to different fields merge, selective history
preserves peer text/fields, and restart retains the room's asset binding and
durable receipts. The same account, lease, frame, storage and asset limits apply;
this opt-in mode does not authorize public deployment.

Registration, authority, asset storage and ephemeral presence keep their original
service contracts. Structural writer groups still require matching native
language/model/history/schema admission before durable append. Clients verify
that exact tuple before catchup. A V1 writer group rejects without modifying a V2
room's log. These explicit capabilities remain a private candidate, not public
deployment qualification. The historical WebKit fault is handled by the editor's
approved supported-environment statement and repair path
([WebKit fault recovery](../../docs/WEBKIT_FAULT_RECOVERY.md#supported-environment-owner-approved-2026-12-19-reworded-after-live-repair)),
not by the relay.

Editors register distinct server-allocated writers. Registration persists the
account/writer binding and the SHA-256 digest of a 256-bit OS-random resume
credential before returning the secret. The browser must save this credential
separately from its portable editor journal before authoring. The log never
stores the clear credential or an active connection token. Losing an allocation
reply may leave an unused writer; identities are never recycled.

Resume requires both the same authenticated account and its writer credential.
It creates a new random connection fence and invalidates the previous one.
Restart invalidates every connection fence, but not writer ownership or offline
edits. A stale disconnect cannot release a newer connection. Any role change
fences that account's sessions; a later regrant still requires explicit resume.
Permission rejection does not delete or alter a client's local journal.

## Durable editing and recovery

`Room::admit` validates the active account-bound lease, then uses native
`prepare_writer_group` on an unpublished candidate. Missing causal dependencies
remain pending at the client, outside accepted engine state and the durable log.
Malformed, wrong-author, invalid and forked groups reject before append.

The room appends the exact group, authenticated ownership and canonical receipt,
then calls `sync_all` before committing the candidate or returning a durable
receipt. The caller must serialize the whole room transaction, including grants
and resumes. Socket transmission is not durability. A failed/uncertain write
fences all subsequent reads and transactions until recovery; it does not issue
an acknowledgement that memory alone cannot justify.

Exact retries return the original accepted log sequence and canonical receipt
without appending another record, including after a lost response and restart.
Receipt identity is canonical operations, not possibly different binary packing.
Full multi-author catchup frames are read-authorized server output, not accepted
client write input.

The private `breditor/relay-log` V1 file has bounded records, contiguous sequence
numbers, a previous-record digest, a payload digest and an independently checked
header digest. A damaged length cannot masquerade as an incomplete append. Open
replays every complete record through permission/ownership/native semantic
admission. Only after successful replay can it truncate an incomplete final
record. A corrupt complete record rejects without modifying the file. A complete
append whose reply was lost remains accepted and discoverable by exact retry.

The shared browser relay suite kills a disposable native server with `SIGKILL`
after two acknowledged writes. After cold restart, the browser reopens its exact
local journals and resumes with the original writer credential. Retrying an acknowledged
group returns the original receipt and sequence with the duplicate flag, and the
WAL digest remains unchanged. The two peers then converge through Undo and Redo.

The log is locked exclusively with the standard-library file lock for its open
lifetime. Unix creation requests mode 0600; initial creation syncs the file and
its containing directory. Use an existing host-owned directory and a local
filesystem with working lock/sync semantics. Do not unlink or replace an open
log. These functional tests are not a power-loss certification for every storage
device or network filesystem.

## Tested workflows and limits

Writer transport V2 is an explicit new-room choice:
`Room::create_atomic_transport_v2(path, configuration, document, owner, profile)`.
`AtomicTransportProfile` selects original, structural V2 or layout V3 grammar
and the appropriate inline preset; it does not infer grammar from document
content. A separate durable `seedAtomicTransportV2` record retains this selection.
Original room constructors/logs keep writer transport V1 and their existing
digests; no in-place migration occurs. `writer_transport_version()` reports the
room-bound contract. V2 rooms require the `writerTransportV2` socket capability;
V1 rooms refuse it. The standard relay envelope and existing update-frame
contracts are unchanged. Native author, payload, dependency, fork and budget
checks remain mandatory for every admitted group and every replayed record.

`transport_v2_functional` is a separate loopback-only example used by
`scripts/probe-writer-transport-v2.mjs`. It creates only explicitly selected
standard-layout V3 / transport V2 rooms, uses temporary host-owned fixtures and
does not restart the existing network demo. See the retained
[functional evidence](../../docs/archive/qualification/2026-10-16-writer-transport-v2-functional.json).

The contracts exercise simultaneous offline table width/text and image alt/
caption edits, original server-durable retry receipts, server restart, client
journal restore and selective Undo/Redo through later remote edits. They also
exercise own-stream gaps and foreign dependencies, Reader/Editor/revoked roles,
cross-account writer claims, credential rejection, lease replacement, stale
disconnects, competing log ownership, exact non-overwrite, incomplete header/
payload tails, checksum corruption and plausible corrupt lengths. A real
read-only file handle verifies write-error fencing.

Current correctness budgets are 20 MiB per serialized log record, 256 MiB per
room log, 4,096 total log records, 1,024 registered writers (at most 32 created
live by any one non-owner account, editor or observer) and 1,024 non-owner role entries. The stricter existing rich owner budgets also apply, including
1,000 journal entries and bounded causal state. These are explicit rejection
limits, not a rolling compaction implementation or throughput/SLA promise.

### Recovering exhausted rotation staging

When interrupted rotations fill the staging allowance and the room still admits
a complete joined backup, retain that backup and its independently recorded
identity. Open a working copy and call
`ServerLogGenerationRoomBackup::prepare_offline_stage_reclamation`. It
creates a new archive identity while preserving every selected WAL, control,
manifest and raster byte. The original backup still contains the unpublished
stage bytes and remains the evidence for previously selected cuts.

Use `verify_offline_stage_reclamation` against that retained original before
selecting the new identity. Restore into an absent inactive directory with
`ServerLogGenerationRoomRecovery`. The restored room can rotate if its active
WAL and continuation-file allowance permit it. The source directory is untouched.
Normal operational handoff, host fencing, client and provider reconciliation,
and publication checks still apply.

Remaining release work: TLS/deployment qualification (the
`public-relay-hardening` gate in the
[V1 readiness ledger](../../docs/v1-readiness.json)) and promotion of the
optional Rust/Wasm distribution. Import decoding can
already run in supervised, resource-limited workers (opt-in
[isolated decode](../../docs/DOCUMENT_SERVER_API.md#isolated-decode)), and the
real-application pilot was removed from V1 scope on 2026-11-27. The combined
network demo now integrates the functional editor, server, images and presence.
Exhaustive adversarial, physical IME and
accessibility qualification remain deferred as requested.

Implementation references: [standard file locking and sync](https://doc.rust-lang.org/std/fs/struct.File.html),
[OS-backed credential entropy](https://docs.rs/getrandom/0.4.3/getrandom/fn.fill.html),
[Axum WebSockets](https://docs.rs/axum/0.8.9/axum/extract/ws/),
[Tokio task and blocking-work contracts](https://docs.rs/tokio/1.53.3/tokio/).

## Native dependency evidence

Run `node scripts/build-relay-notices.mjs` with the locked Cargo sources and the
pinned Rust toolchain installed. Both V1 candidate profiles run this command.
It builds the native release binary with the `server` feature and records its
SHA-256, the host target, the locked Cargo graph, and the available third-party
and Rust library notices in `target/relay-native-notices/`.

The inventory includes native-target runtime and build dependencies, including
the vendored replication sources and the raster decoders. The report lists
missing upstream notice texts and gives recipients the source archive URL and
locked checksum for each MPL-covered registry dependency. Keep these source
instructions with the generated notices when distributing the relay. Audit the final platform's system libraries and
distribution obligations before approving the dependency and license gate.
