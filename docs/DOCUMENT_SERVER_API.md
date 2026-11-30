# Document server API, content injection and webhooks

Status: **opt-in reference relay capability** (`experiments/relay`, feature `server`).
Nothing here is reachable from the existing single-room routers or the `serve`
CLI command. The relay remains loopback-only; the public-relay hardening gate
(import worker isolation, TLS/deployment qualification) still applies.

Comparison targets: Tiptap Document Server REST API (`/api/documents`, JSON/Yjs
reads, PATCH content injection with `append`/`node`/`attrs` modes and
checksum-based `409` conflicts) and webhooks (`X-Hocuspocus-Signature-256`,
2–10 s debounce, optional retries); CKEditor Cloud Services REST API
(documents, comments, server-side editor API) and HMAC-SHA256-signed webhooks.

## Enabling it

```text
breditor-collab-relay serve-documents ROOMS_DIR AUTH_JSON DOCUMENT_API_JSON 127.0.0.1:PORT [--isolated-raster] [--operations OPERATIONS_JSON]
```

Embedders use `server::DocumentServer::open(directory, Authentication,
DocumentServerConfiguration)` inside a Tokio runtime and serve
`DocumentServer::router()`. `ROOMS_DIR` holds one room per `NAME.log`
(`NAME`: `[a-z0-9][a-z0-9-]{0,63}`) with its raster store at
`NAME.log.assets`; existing logs are opened at start-up. When webhooks are
configured, the durable delivery outbox lives in `ROOMS_DIR/webhook-outbox/`
(see [Durable delivery](#durable-delivery)).

With `--isolated-raster`, HTTP raster uploads in all rooms use the relay's
supervised one-shot decoder, including in rooms created after startup. Workers
share the configured server transfer budget. A worker failure refuses the upload.
After HTTP ingress stops, the CLI drains those transfers and emits one
`raster-worker-stats` event for the server. Embedders can use
`DocumentServer::open_with_observed_isolated_assets` to provide the trusted
worker executable and receive the same monitor. [Worker limits](../experiments/relay/README.md#authenticated-raster-assets)

The operations file can enable periodic per-room raster retention. The server
records duplicate raster admissions before opening either existing or newly
created rooms to clients. Sweeps run sequentially over live rooms and share
the server's operation budget. Embedders can opt in with
`DocumentServer::open_with_asset_retention` and call `sweep_room_assets` with
their trusted asset mapping provider. [Relay operations configuration](RELAY_LOG_ROTATION_AND_ASSET_RETENTION.md)

`DOCUMENT_API_JSON` is `breditor/relay-document-api` V1. Unknown fields reject.
Every capability defaults to **off**:

```json
{
  "format": "breditor/relay-document-api", "formatVersion": 1,
  "servicePrincipal": "service:documents",
  "creators": ["alice"],
  "administrators": ["ops"],
  "injection": { "enabled": true, "injectors": ["alice"] },
  "limits": { "maxRooms": 64, "maxRequestBytes": 1048576, "maxCommands": 32,
              "concurrentOperations": 4, "deadlineMillis": 10000,
              "concurrentSockets": 64, "concurrentAssetTransfers": 4 },
  "webhooks": {
    "debounceMillis": 2000, "maxAttempts": 300, "retryBaseMillis": 1000,
    "timeoutMillis": 5000, "queueCapacity": 256,
    "outbox": "durable", "outboxMaxBytes": 8388608, "maxAgeMillis": 86400000,
    "endpoints": [{ "id": "crm", "url": "http://127.0.0.1:9000/hooks/breditor",
                    "secret": "at least 32 bytes of host-private secret",
                    "events": ["document.changed", "comment.created",
                               "comment.resolved", "room.created", "room.deleted"] }]
  }
}
```

Configuration rejects values outside its explicit ranges (rooms ≤ 256, body ≤ 4 MiB,
commands ≤ 64, REST concurrency 1–16, deadline 0.1–60 s, sockets 1–256, asset transfers 1–16,
≤ 16 webhook endpoints, 1–1000 attempts per round (default 300),
`queueCapacity` 1–4096 live deliveries per endpoint, `outboxMaxBytes`
64 KiB–256 MiB, `maxAgeMillis` 1 s–30 days; `outbox` is `"durable"` (default)
or `"memory"`).

## Authentication and authority

- Every `/documents/v1` call uses the relay's existing account tokens:
  `Authorization: Bearer TOKEN` and `X-Breditor-Principal`. It is a
  server-to-server API: no CORS is offered, and a request that *does* carry an
  `Origin` must match the configured allowlist.
- Authentication never grants a room role. Reads need current Reader access,
  archival and service-access changes need the immutable room owner, creation
  needs the account to be listed in `creators` (it becomes the owner), injection
  needs the account in `injectors` **and** current Editor access, the delivery
  log needs `administrators`.
- REST writes authenticate and acquire an operation slot before reading the
  body. Admitted bodies above `maxRequestBytes` get `413`. Reads that exceed
  `deadlineMillis` get `408 request_timeout` before starting a room mutation. At most
  `concurrentOperations` API calls hold slots (`503 busy` otherwise).
  Room transactions use a separate `deadlineMillis` budget
  (`503 deadline_exceeded`). The slot stays with admitted native work through
  completion, including after a client disconnect or an HTTP timeout. A
  timed-out write can finish durably, so read the current room state before
  retrying it.
- Room creation checks the name and host room capacity before writing files.
  After a successful native create, room registration and the configured
  webhook enqueue continue even if the requesting client disconnects.
- One server shares its socket and asset transfer budgets across all rooms.
  Each room also has a 64-socket limit and four asset transfer slots. Socket
  slots cover the handshake through native cleanup. Transfer slots cover
  upload body collection, decoding and storage, or a download until the
  transport releases its bytes. The server returns HTTP 503 when either
  applicable budget is full.
- Errors are `{ "kind": "error", "code": … }` with the relay's stable codes
  (`permission_denied`, `invalid_request`, `group_rejected`,
  `storage_unavailable`, …) plus `not_found`, `room_exists`, `room_in_use`,
  `stale_revision`, `asset_bytes_required`, `unsupported_format`, `command_budget`,
  `command_not_injectable`, `injection_disabled`. No token, path or engine
  payload is echoed.

## REST endpoints

| Method | Path | Authority | Result |
|---|---|---|---|
| GET | `/documents/v1/rooms` | any account | rooms the caller can read, with `role` (`owner`/`editor`/`reader`) |
| POST | `/documents/v1/rooms` | `creators` | create a room from a document; `201` |
| GET | `/documents/v1/rooms/{room}` | Reader | canonical snapshot and `revision` |
| DELETE | `/documents/v1/rooms/{room}` | owner | archive (retained, never deleted) |
| GET | `/documents/v1/rooms/{room}/threads` | Reader | materialized comment threads |
| PUT | `/documents/v1/rooms/{room}/service-access` | owner | `{ "editor": bool }` grants/revokes the service principal |
| POST | `/documents/v1/rooms/{room}/injections` | injector + Editor | server-side content injection |
| GET | `/documents/v1/webhooks/deliveries` | `administrators` | bounded delivery log, outbox summary and dead letters |
| POST | `/documents/v1/webhooks/dead-letters` | `administrators` | retry or discard dead letters |

Per-room WebSockets and assets keep their original protocol under
`/rooms/{room}/ws` and `/rooms/{room}/assets/{sha256:…}`.

**Create** body: `{ "room", "languageVersion": 1|2|3|4, "standard": bool,
"configuration": <shared-rich-profile>, "document": <Document V2>,
"serviceAccess": bool }`. It calls the same explicit `Room::create*`
constructors as `init`/`init-v2`/`init-v3`/`init-v4` (no grammar inference, no
overwrite). `serviceAccess: true` records an ordinary owner-authored durable
grant of Editor to the service principal; nothing is granted implicitly.

**Snapshot**: `{ "format": "breditor/relay-document-snapshot", "formatVersion": 1,
"room", "documentId", "revision", "writerTransportVersion", "document" }`.
`document` is the room's canonical admitted Document V2 JSON; `revision` is the
exact canonical causal version. Only `?format=json` (the default) exists:
HTML/Markdown/DOCX export lives in the TypeScript `@breditor/interchange`
package and is run by the caller over this JSON, so there is no second Rust
exporter that could drift from it (`406 unsupported_format` otherwise).

**Archive**: refused with `409 room_in_use` while any WebSocket is connected
(owners disconnect editors first rather than having them severed silently).
Archival waits for admitted room transactions, including any raster sweep.
The server retires the room before moving its log, asset store and
service-writer state to `ROOMS_DIR/archive/NAME.<nanos>.*`. A delayed upload
cannot publish after retirement. The server reserves the room name until the
move is synced and retains it for recovery if the move fails after retirement.
Creation also refuses old room files still at the serving path after an
interrupted move. Archived files remain available to the operator.

**Threads**: `{ "enabled", "threads": [ReviewThreadView] }` — the native review
lane's materialized view (author, state `open`/`resolved`/`conflicted`,
message versions with their authors, opaque anchors, `hidden`). Reading never
needs a review lease.

## Server-side content injection

```json
POST /documents/v1/rooms/notes/injections
{ "baseRevision": "<revision from a snapshot or webhook>",
  "commands": [
    { "kind": "insert_blocks", "data": { "parent": null, "before": null,
      "nodes": [ { "kind": "element", "type": "breditor/paragraph", "entityId": null,
                   "properties": { "breditor/block-id": "summary" },
                   "children": [ { "kind": "text", "text": "Summary", "formats": [] } ] } ] } },
    { "kind": "replace_text_range", "data": {
      "anchor": { "block": "title", "offset": "0", "affinity": "after" },
      "focus":  { "block": "title", "offset": "5", "affinity": "after" },
      "runs": [ { "text": "Final", "formats": [] } ] } },
    { "kind": "set_heading", "data": { "block": "summary", "level": 2 } } ] }
```

- Commands are the **native shared `Command` wire form** (the same serde
  encoding the Wasm bridge uses), restricted to a reviewed allowlist:
  `insert_blocks`, `replace_text_range`, `insert_text`, `delete_text`,
  `set_heading`, `set_block_layout`, `set_task_checked`, `set_code_language`,
  `set_image_alt`, `delete_block`. They address retained block IDs. Offsets
  count UTF-16 code units. `replace_text_range` uses decimal strings in its
  `anchor` and `focus`, and `insert_text` takes a JSON integer.
- **Stale refusal**: `baseRevision` must equal the room's current revision.
  Otherwise `409 { "code": "stale_revision", "revision": <current> }` and
  nothing changes. The native `apply_at` repeats the same check on the replica.
  This also makes retries safe: a replayed request whose first attempt landed
  is refused as stale, never applied twice.
- **Same native path as an editor**: the service principal owns an ordinary
  registered writer (allocated with `Room::register`, never a reserved or
  forged id). Its replica receives the current catch-up, applies the batch as
  **one** writer-local history group, exports exactly one writer group and the
  room admits it through `Room::admit` — the same permission, lease, native
  validation, budget, durable append + fsync and receipt path as a browser
  submission. Connected editors receive it through the ordinary catch-up
  notification as a remote change; it never enters their Undo history.
- **Raster availability** for retention-enabled rooms. Upload newly
  referenced content-addressed rasters through the room's existing asset
  route before injecting them. If a raster is missing, the server returns
  `409` with code `asset_bytes_required`, the current revision and the
  missing `assets` IDs. The batch leaves the document revision unchanged.
  Re-upload the listed bytes and retry the same revision. The relay checks
  availability under the room lock used for retention sweeps.
- **Attribution**: the durable `Commit` record and the receipt's writer belong
  to the configured `servicePrincipal`; the response is `{ "kind":
  "injected", "author", "revision", "receipt" }` (`"unchanged"` for a no-op).
  The service principal must not be a login account (start-up refuses), and it
  only writes while the owner keeps it at Editor; revocation stops injection.
- **Custody**: the service writer's resume credential and replica journal live
  in `NAME.service.json` (mode 0600, atomic replace + directory sync), exactly
  like a browser keeps its credential and journal. Restart resumes the same
  writer. An injection that fails after local application discards the
  in-memory replica and reloads the last durable journal. If the stored
  journal and the durable writer clock ever disagree (for example a crash after
  admission but before saving), the service rotates to a freshly registered
  writer; it also rotates every 256 injections to bound replay. Rotations use
  ordinary writer registrations, so the per-account writer budget (32 for a
  non-owner) bounds a room's lifetime injection count at roughly 8,000 —
  a documented reference budget, not a compaction scheme.
- A body-read timeout ends the request before command admission. A room
  transaction timeout can leave admission uncertain. Re-read the snapshot.
  A retry with the old revision is refused as stale if admission succeeded.

## Webhooks

- Events: `document.changed` (debounced: after a change the observer waits
  `debounceMillis`, coalesces everything that arrived meanwhile and sends the
  latest `revision` only if it differs from the last one sent),
  `comment.created` (per new message: `threadId`, `messageId`, `author`,
  `threadCreated`), `comment.resolved` (`threadId`), `room.created`
  (`createdBy`), `room.deleted` (`archived`).
- Body: `{ "format": "breditor/relay-webhook", "formatVersion": 1, "id",
  "event", "occurredAt", "room", "data" }`. Payloads carry identifiers and
  revisions only — never document or comment content; receivers fetch content
  through the authenticated REST API (which also supplies the `baseRevision`
  for a follow-up injection).
- Headers: `x-breditor-webhook-id`, `x-breditor-webhook-event`,
  `x-breditor-webhook-attempt` and `x-breditor-signature: t=<unix>,v1=<hex>`
  where `v1 = HMAC-SHA256(secret, "<t>.<raw body>")`, recomputed per attempt.
  Receivers verify with `server::verify_webhook_signature(secret, header, body,
  now, tolerance)` (constant-time; reject `|now − t| > tolerance`, e.g. 300 s)
  and drop repeated delivery ids within the window to defeat replay.
- Delivery never blocks the relay: observers run off the hot path on the same
  coalescing watch channels as sockets. Emitting durably enqueues into the
  outbox (below) and returns; one worker per endpoint posts sequentially with
  `timeoutMillis` per attempt. 2xx is success.
- Delivery log: the last 512 attempts (`delivery`, `endpoint`, `event`,
  `attempt`, `outcome`, `status`, `at`), administrator-only, in memory only
  (diagnostic, not the delivery state). Outcomes: `delivered`, `retrying`,
  `abandoned` (the attempt that dead-lettered the delivery), `refused` (the
  event was never enqueued for this endpoint, `attempt: 0`), `discarded` (an
  administrator discarded it while the attempt was in flight) and `unrecorded`
  (the outbox could not record the result; the delivery stays pending and is
  repeated). `dropped` is no longer produced. Secrets are never logged.
- Endpoints are host configuration, never caller input, and must be plain
  `http://host[:port]/path` (no credentials in URLs, no redirects followed).
  Use a local TLS-terminating forwarder for HTTPS receivers; outbound TLS is
  part of the deployment gate. Outbox state is keyed by endpoint `id`, so an
  endpoint's URL or secret can change across restarts. Each attempt is signed
  with the secret configured at that time.

### Durable delivery

Delivery is **at-least-once** across relay restarts and crashes.

- **Acknowledgement.** An event is enqueued once its outbox record is written
  and synced. Only then does `POST /rooms` (for `room.created`) or `DELETE`
  (for `room.deleted`) respond, and observers emit the next event only after
  the previous one is synced. A crash before the sync loses only an event that
  was never acknowledged. A crash after a receiver answered but before the
  result was synced repeats the delivery.
- **Stable identity.** The delivery id is chosen once at enqueue and stored
  with the exact body bytes, so `x-breditor-webhook-id`, the body's `id` and
  `occurredAt` are identical on every attempt and after any restart. Only the
  signature timestamp is recomputed per attempt. `x-breditor-webhook-attempt`
  counts attempts across rounds and restarts; a repeat after a crash can carry
  the same attempt number as the lost attempt. Receivers **must** dedupe on the
  delivery id. The wire format is unchanged.
- **Ordering.** Each endpoint receives its events strictly in enqueue order.
  While the oldest pending delivery backs off, later ones for that endpoint wait
  behind it (head-of-line, as with the previous sequential worker). Endpoints
  are independent. A dead letter steps aside, so later events overtake it, and
  an administrator retry slots it back in by its original position. Receivers
  that need total order should compare `occurredAt` or re-read the snapshot.
- **Backoff.** After the *n*-th failure of a round the next attempt waits
  `d/2 + U[0, d/2]` where `d = min(retryBaseMillis · 2^(n−1), 300 s)` (equal
  jitter). `n` counts within the current round. The schedule is persisted, but a
  restart resumes every pending delivery at once.
- **Dead letters.** A delivery is dead-lettered when a round reaches
  `maxAttempts` failures (`reason: "maxAttempts"`), or on the first failure
  after the round is `maxAgeMillis` old (`"maxAge"`). Deliveries for an
  endpoint id that is no longer configured are dead-lettered at start-up
  (`"endpointRemoved"`). Dead letters are kept until an administrator acts.
  By default age is the bound that applies. 300 attempts at the 300 s cap
  take about 25 h, longer than the 24 h `maxAgeMillis`, so a receiver outage
  of minutes or hours is retried rather than dead-lettered. A lower
  `maxAttempts` makes the attempt count the bound instead.
- **Bounds and overflow.** An endpoint holds at most `queueCapacity` live
  deliveries, pending or dead-lettered. The outbox holds at most
  `outboxMaxBytes` of live entries, measured by their encoded record size. A
  body is at most 64 KiB. When a new event does not fit, it is **refused**:
  for the full endpoints only (capacity), or for every endpoint (bytes). Each
  refusal increments `outbox.refused` and is logged as `refused`. Acknowledged
  deliveries are never evicted. If a smaller configuration finds more retained
  state at start-up, that state is kept and new events are refused until it
  drains.
- **On-disk format.** `ROOMS_DIR/webhook-outbox/` (0700) holds `lock`
  (exclusive advisory lock: a second relay on the same directory fails with
  `Locked`), `outbox.wal` (0600) and, only while compacting,
  `outbox.compacting`. The log is a sequence of frames: a 4-byte big-endian
  length, the SHA-256 of the payload, then one JSON record (`header`,
  `enqueued`, `updated` or `removed`). Each append is synced (`sync_data`)
  before it returns. In-memory state changes only after the append succeeds.
  After a failed write the next mutation first rewrites the file from the
  acknowledged state. Open truncates and syncs a torn final frame. That is an
  incomplete frame, a final frame with a bad checksum, or a zero-filled tail.
  A damaged frame followed by other bytes, or a record that does not replay,
  refuses to open. A log larger than 514 MiB also refuses.
- **Compaction.** The log is rewritten as one snapshot record per live entry.
  The snapshot is staged, synced, renamed over `outbox.wal` and the directory
  is synced. A crash leaves the old or the new complete log, and a stale stage
  is removed at open. This runs at start-up, whenever the log exceeds twice
  the live bytes plus 256 KiB, and before an append would exceed the file
  budget (`2 · outboxMaxBytes + 1 MiB`).
- **Administration.** `GET /documents/v1/webhooks/deliveries` returns, in
  addition to `deliveries`, an `outbox` summary and `deadLetters`:

  ```json
  { "kind": "deliveries", "deliveries": [ … ],
    "outbox": { "durable": true, "pending": 0, "deadLetters": 1, "events": 1,
                "bytes": 612, "maxBytes": 8388608, "capacityPerEndpoint": 256,
                "fileBytes": 700, "refused": 0, "recovered": 0, "compactions": 3 },
    "deadLetters": [ { "delivery": "…", "endpoint": "crm", "event": "room.created",
                       "room": "notes", "enqueuedAt": 1764460800000, "attempts": 5,
                       "lastStatus": 503, "deadAt": 1764460831000,
                       "reason": "maxAttempts" } ] }
  ```

  It lists the oldest 256 dead letters. `outbox.deadLetters` is the total.
  `POST /documents/v1/webhooks/dead-letters` takes `{ "action": "retry" |
  "discard", "deliveries": [ { "delivery", "endpoint" } ] }`, with 1–256
  items (otherwise `400 dead_letter_budget`; an unknown action is
  `400 invalid_request`). The whole batch is applied with one sync before the
  response `{ "kind": "deadLetters", "action", "results": [ { "delivery",
  "endpoint", "result" } ] }`. `result` is `retried` (a new round starts now),
  `discarded`, `not_found`, `not_dead_lettered`, or `unknown_endpoint` (the
  endpoint is not configured, so the delivery can only be discarded). Only
  `administrators` may call it, with the usual admission, body and deadline
  limits.
- **Default.** `outbox` defaults to `"durable"`. A host that configured
  endpoints had asked for deliveries, and the in-memory queue silently lost
  them on every restart. The durable outbox costs one fsync per event and per
  attempt result, plus a private directory. That directory is created only
  when an endpoint is configured; an existing one is always reopened, so
  removing every endpoint cannot hide retained dead letters. Hosts on
  ephemeral or read-only storage can choose `"outbox": "memory"`. It uses the
  same bounds, ordering, dead letters and administration, but a restart loses
  everything queued (receivers can reconcile from the REST snapshot).
  The `maxAttempts` default rose from 5 (about 15 s of retries, so a
  one-minute outage dead-lettered every delivery) to 300, with the allowed
  range widened from 1–10 to 1–1000. An explicit value from an earlier
  configuration keeps its meaning.

## Tests

`experiments/relay/tests/document_server_api.rs` (feature `server`):
authentication/authorization/limit refusals; canonical snapshots; injection
converging with a real WebSocket client replica (which also submits its own
concurrent edit), stale refusal and no double-apply on retry, Undo isolation;
service-writer resume across restart, revocation, invalid native intent;
signed, debounced, retried and logged webhooks to a local receiver, a dead
endpoint abandoned without blocking, comment created/resolved through the
native review lane, and archival. A restart test resumes a pending delivery
after the first process stops. The same id, body bytes and next attempt number
reach a receiver at a moved URL. The test also dead-letters an unreachable
endpoint and exercises administrator-only, bounded retry and discard. Unit
tests cover configuration parsing, URL validation, HMAC (RFC 4231 vectors) and
the outbox (`src/server/documents/outbox/tests.rs`). Those tests cover a crash
between append and send, a crash after send before the result is recorded
(repeat with the same id), restart resumption, the exact backoff schedule with
injected time and jitter, attempt- and age-bounded dead letters,
administrator retry and discard across reopen, removed endpoints, head-of-line
ordering, capacity and byte overflow, compaction bounds, torn-tail truncation,
corruption refusal, the single-owner lock and memory mode.

## Not done

No JWT/identity-provider integration, version endpoints over this API, bulk
import/export, HTML/Markdown export in Rust, injection of suggestions (routing
server edits into the review/suggestion lane), outbound TLS, or per-room injection idempotency keys beyond the stale-revision rule.
The client-side agent tool contract is a separate piece of work.
