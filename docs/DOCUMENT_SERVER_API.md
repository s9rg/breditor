# Document server API, content injection and webhooks

Status: **opt-in reference relay capability** (`experiments/relay`, feature `server`).
Nothing here is reachable from the existing single-room routers or the `serve`
CLI command, except the per-address and per-socket
[connection and address limits](#connection-and-address-limits), which `serve`
also applies. The `serve` CLI stays on loopback unless it is given TLS and the explicit
`--public` flag ([Relay TLS](RELAY_TLS.md)); the public-relay hardening gate (public
deployment, host confinement and deployment qualification) still applies; the document
server's own decode paths can run in a supervised worker ([Isolated decode](#isolated-decode)).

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
worker executable and receive the same monitor. Hosts using an identity
adapter can use `DocumentServer::open_with_identity_and_isolated_assets` to
authenticate room requests through that adapter and supervise raster decoding
in the same server. After stopping ingress, wait on the returned monitor to
drain transfers. [Worker limits](../experiments/relay/README.md#authenticated-raster-assets)

The candidate's native shard and the focused `relay-tenant-staging` profile
run `node scripts/check-relay-tenant-staging.mjs`.
It uses OpenSSL to create a short-lived test CA and exercises two loopback
document servers through a local HTTPS and WSS terminator. Each server has its
own issuer, audience, room directory and transfer budget. The checks cover
certificate validation, tenant routing, isolated uploads, transfer-slot release
on disconnect, supervised document creation and text injection, and exact
document and asset recovery after restarting the servers. The fixture uses
rooms with explicit service-writer access and verifies that a refused batch
and a denied cross-tenant edit leave the document and revision intact. It
also checks each tenant's worker counters and proves that a new edit after
restart preserves the other tenant's document and revision. The retained
`target/relay-tenant-staging.json` records the candidate source, executable
hashes, outcomes and worker counters.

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
  "versions": { "restore": true, "publish": true,
                "automaticSnapshots": { "afterChanges": 50, "afterSeconds": 300 } },
  "limits": { "maxRooms": 64, "maxRequestBytes": 1048576, "maxCommands": 32,
              "concurrentOperations": 4, "deadlineMillis": 10000,
              "concurrentSockets": 64, "concurrentAssetTransfers": 4,
              "socketsPerRoom": 64, "connectionsPerAddress": 256,
              "requestHeadTimeoutMillis": 30000,
              "authFailuresPerMinute": 60, "authFailureBurst": 30 },
  "webhooks": {
    "debounceMillis": 2000, "maxAttempts": 300, "retryBaseMillis": 1000,
    "timeoutMillis": 5000, "queueCapacity": 256,
    "outbox": "durable", "outboxMaxBytes": 8388608, "maxAgeMillis": 86400000,
    "endpoints": [{ "id": "crm", "url": "http://127.0.0.1:9000/hooks/breditor",
                    "secret": "at least 32 bytes of host-private secret",
                    "events": ["document.changed", "comment.created",
                               "comment.resolved", "room.created", "room.deleted"] }]
  },
  "tenants": {
    "defaults": { "maxRooms": 8, "maxStoredBytes": 268435456 },
    "groups": [{ "id": "acme", "principals": ["alice", "bob"],
                 "limits": { "maxRooms": 32, "maxConnections": 64 } }]
  },
  "isolation": { "decode": true, "deadlineMillis": 10000 }
}
```

Configuration rejects values outside its explicit ranges (rooms ≤ 256, body ≤ 4 MiB,
commands ≤ 64, REST concurrency 1–16, deadline 0.1–60 s, sockets 1–256, sockets per room
1–64, asset transfers 1–16, connections per address 1–4096, request-head timeout 1–120 s,
failed authentications 1–100000 per minute and per burst,
≤ 16 webhook endpoints, 1–1000 attempts per round (default 300),
`queueCapacity` 1–4096 live deliveries per endpoint, `outboxMaxBytes`
64 KiB–256 MiB, `maxAgeMillis` 1 s–30 days; `outbox` is `"durable"` (default)
or `"memory"`; `isolation.deadlineMillis` 0.1–10 s, default 10 s). `isolation`
is off by default; see [Isolated decode](#isolated-decode) and
[Isolated edits](#isolated-edits).

## Authentication and authority

- Every `/documents/v1` call authenticates through one **identity adapter**
  ([Identity adapters](IDENTITY_ADAPTERS.md)). With `DocumentServer::open` it
  is the relay's existing account tokens (`Authorization: Bearer TOKEN` and
  `X-Breditor-Principal`), unchanged: any refusal is `403 permission_denied`.
  With `DocumentServer::open_with_identity` it is a host adapter such as the
  reference OIDC/JWT adapter (`Authorization: Bearer <JWT>`): refusals are
  `401 unauthenticated` (`WWW-Authenticate: Bearer`) or, when the adapter or
  revocation store cannot decide, `503 identity_unavailable`, never naming the
  failing check. A host revocation check runs on every request, and room
  sockets admitted through the adapter are closed when revoked or expired
  (promptly after `DocumentServer::revocations_changed()`, otherwise within the
  recheck interval). It is a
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
  `command_not_injectable`, `injection_disabled`, `quota_exceeded` (`403`, with
  `"quota": "rooms"|"bytes"|"connections"`) and `rate_limited` (`429`, with
  `"quota": "requests"`, `retryAfter` and a `Retry-After` header; see
  [Tenant quotas](#tenant-quotas)). No token, path or engine payload is echoed.

## REST endpoints

| Method | Path | Authority | Result |
|---|---|---|---|
| GET | `/documents/v1/rooms` | any account | rooms the caller can read, with `role` (`owner`/`editor`/`reader`) |
| POST | `/documents/v1/rooms` | `creators` | create a room from a document; `201` |
| GET | `/documents/v1/rooms/{room}` | Reader | canonical snapshot and `revision`; `?format=html` or `?format=markdown` exports it ([Export](#export)) |
| DELETE | `/documents/v1/rooms/{room}` | owner | archive (retained, never deleted) |
| GET | `/documents/v1/rooms/{room}/threads` | Reader | materialized comment threads |
| GET | `/documents/v1/rooms/{room}/review` | Reader | whether the room's review (comment) lane is enabled, with its descriptor ([Review lane](#review-lane)) |
| POST | `/documents/v1/rooms/{room}/review` | owner | enable the review (comment) lane; `201` when newly enabled, `200` when already enabled; metered like a role grant |
| PUT | `/documents/v1/rooms/{room}/service-access` | owner | `{ "editor": bool }` grants/revokes the service principal |
| GET | `/documents/v1/rooms/{room}/members` | Reader | the owner and current grants ([Members](#members)) |
| PUT | `/documents/v1/rooms/{room}/members/{principal}` | owner | `{ "role": "editor"\|"reader"\|null }` grants, changes or revokes a role |
| GET | `/documents/v1/rooms/{room}/members/{principal}/restriction` | owner or that member | the member's room-authority restricted-editing policy (`policy`: canonical `breditor/rich-restricted-policy` V1 or `null`) |
| PUT | `/documents/v1/rooms/{room}/members/{principal}/restriction` | owner | `{ "policy": {...}\|null }` restricts the member to editable regions or lifts it; fences its live leases ([Restricted editing](RESTRICTED_EDITING.md#room-authority-relay-enforcement)) |
| POST | `/documents/v1/rooms/{room}/suggestions` | owner | enable the room's suggestion lane; `201` when newly enabled, `200` when already enabled, `409 writer_transport_v2_required` for a room created without `writerTransport: "atomic-v2"`; metered like a role grant |
| GET | `/documents/v1/rooms/{room}/suggestions/permissions` | member | the caller's own `{role, canPropose, canAccept, canReject}`; `409 suggestions_not_enabled` before the lane exists |
| PUT | `/documents/v1/rooms/{room}/members/{principal}/review-role` | owner | `{ "role": "comment"\|"moderator"\|null }` grants, changes or revokes a member's review (comment) role ([Review roles](#review-roles)); a grant is metered like a role grant |
| PUT | `/documents/v1/rooms/{room}/members/{principal}/suggestion-role` | owner | `{ "role": "propose"\|"review"\|null }`; Accept also needs the member's current Editor role, Reject only `review`. Setting a role is metered like a role grant |
| GET | `/documents/v1/rooms/{room}/review-export` | Reader | opt-in (`review.export`) review-aware export: the accepted document and every proposal with its status (see [Review-aware export](#review-aware-export)) |
| POST | `/documents/v1/rooms/{room}/injections` | injector + Editor | server-side content injection |
| GET | `/documents/v1/usage` | any account | the caller's tenant limits, usage and refusal counters ([Tenant quotas](#tenant-quotas)) |
| GET | `/documents/v1/tenants/usage` | `administrators` | the same for every configured or active tenant |
| GET | `/documents/v1/workers` | `administrators` | supervised decode worker counters ([Isolated decode](#isolated-decode)) |
| GET | `/documents/v1/webhooks/deliveries` | `administrators` | bounded delivery log, outbox summary and dead letters |
| GET | `/documents/v1/webhooks/dead-letters` | `administrators` | paged dead letters (`limit`, `cursor`), oldest first |
| POST | `/documents/v1/webhooks/dead-letters` | `administrators` | retry or discard dead letters |
| GET | `/documents/v1/rooms/{room}/versions` | Reader | bounded, paginated version catalog ([Versions](#versions)) |
| GET | `/documents/v1/rooms/{room}/versions/{id}` | Reader | one version's document snapshot |
| POST | `/documents/v1/rooms/{room}/versions/{id}/restore` | Editor | restore as a new forward edit; audited |
| GET | `/documents/v1/rooms/{room}/versions/{id}/restore-preview` | Reader | read-only semantic diff of what restore would change |
| POST | `/documents/v1/rooms/{room}/versions` | Editor | publish the current content as a named version (`versions.publish`) |
| POST | `/documents/v1/rooms/{room}/versions/catalog` | owner | enable the room's version catalog (`versions.publish`) |

Per-room WebSockets and assets keep their original protocol under
`/rooms/{room}/ws` and `/rooms/{room}/assets/{sha256:…}`.

**Create** body: `{ "room", "languageVersion": 1|2|3|4|5|6, "standard": bool,
"configuration": <shared-rich-profile>, "document": <Document V2>,
"serviceAccess": bool, "writerTransport"?: "atomic-v2" }`. It calls the same explicit `Room::create*`
constructors as `init`/`init-v2`/`init-v3`/`init-v4`/`init-v5`/`init-v6` (no grammar inference, no
overwrite). `serviceAccess: true` records an ordinary owner-authored durable
grant of Editor to the service principal; nothing is granted implicitly.
`writerTransport: "atomic-v2"` creates an explicit writer-transport V2 room
using `Room::create_atomic_transport_v2` with the matching language profile,
including V6 whiteboards. The suggestion lane and tracked changes require
transport V2. The server rejects other values.

**Snapshot**: `{ "format": "breditor/relay-document-snapshot", "formatVersion": 1,
"room", "documentId", "revision", "writerTransportVersion", "document" }`.
`document` is the room's canonical admitted Document V2 JSON; `revision` is the
exact canonical causal version. `?format=json` is the default; `html` and
`markdown` export the same state ([Export](#export)); any other format is
`406 unsupported_format`.

### Export

`GET /documents/v1/rooms/{room}?format=html` (or `markdown`) needs the same
current Reader access as the snapshot and goes through the same
authentication, rate quota, operation slot and room transaction deadline. It
appends nothing. The answer is `{ "format": "breditor/relay-document-export",
"formatVersion": 1, "room", "documentId", "revision", "exportFormat":
"html"|"markdown", "contract", "content", "losses" }`. `content` is the exported
text of the accepted state at `revision`. `contract` is
`bounded-semantic-html-v1` or
`commonmark-tables-strike-tasks-and-sanitized-html-v1`. `losses` lists
`{ "code", "count", "effect" }` in code order.

The native Rust exporters (`breditor_core::rich_content::export_rich_html` and
`export_rich_markdown`) produce it with the room language's bookmark capability
(V4 rooms write bookmarks and internal links). The output is byte-identical to
running the TypeScript `@breditor/interchange` `exportHtml`/`exportMarkdown`
with default options over the snapshot's `document`
([Native Rust export](RICH_INTERCHANGE.md#native-rust-export)).

**Image URLs** (`"export": { "imageUrls": "<template>" }`, off by default).
Without it, images are written as their alternative text and reported as
`image-reference`. With it, every image's URL comes from the template, the
server's `exportImage` policy: `{asset}` (required), `{generation}` and `{room}`
expand to the image's asset id, asset generation and room name, each
percent-encoded (every byte outside `A-Za-z0-9-._~`), so a stored value can
never add a path segment, query, fragment or scheme. The template must be an
absolute `https://` URL (`http://` only for `localhost` or `127.0.0.1`;
no userinfo), at most 1 KiB of printable ASCII with no other `{`/`}`; its expansion
must be its own canonical safe link, checked when the configuration compiles
and again for each image (an image whose URL fails is written as alt text). It
can point at the relay's own authenticated asset route
(`https://docs.example/rooms/{room}/assets/{asset}`) or at a CDN. HTML then
writes `<figure><img src alt [width height]>…</figure>` and Markdown a plain
image as `![alt](<url>)` exactly as TypeScript `exportHtml`/`exportMarkdown`
with an `exportImage` callback returning the same URLs (differential goldens
include image-policy exports). The exporter's fixed
bounds (1 MiB source and output, 48 levels of nesting, 16,384 written nodes)
refuse with `422 { "kind": "error", "code": "export_refused", "reason":
"resource-limit", "losses": [...] }` rather than truncating.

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

### Review lane

The review lane carries comment threads (the socket `reviewV1` family). It is
separate from the suggestion lane (`POST …/suggestions`). **Enable**
`POST …/review` (owner, no body) calls the same `Room::enable_review` a host
`with_room` call uses: it appends one durable `EnableReviewV1` record on the
first call and nothing afterwards. Both calls answer `{ "kind": "reviewLane",
"room", "enabled": true, "descriptor": { "format": "breditor/relay-review",
"formatVersion": 1, "binding" } }`, with `201` the first time and `200` after
that. The binding is the lane's public identity, not a credential. Enabling
needs no writer transport and changes no role. Before appending, the request
is admitted against the owner tenant's byte quota (`403 quota_exceeded`,
`"quota": "bytes"`), and the room is measured again inside the same
transaction, so `usage.storedBytes` is already current when the reply arrives.
Sockets that negotiated a review capability are sent `reviewChanged`. A socket
that asks for `reviewV1` before the lane exists is refused at authentication,
so connect after enabling it. **Status** `GET …/review` (Reader) answers the
same shape, with `"enabled": false, "descriptor": null` while the lane is off.
A non-owner gets `403 permission_denied` when enabling, a non-member gets the
same when reading, and an unknown room gets `404 not_found`. There is no
disable: the relay's review lane cannot be turned off once enabled. Comment
roles are granted with `PUT …/members/{principal}/review-role` below.

### Review roles

`PUT /documents/v1/rooms/{room}/members/{principal}/review-role` (owner only)
grants, changes or revokes a member's review role. It calls the same
`Room::grant_review` as a host `with_room` call or a socket `reviewGrant`, and
appends the same durable `GrantReviewV1` record. The body
`{ "role": "comment" | "moderator" | null }` is required: `null` revokes.
`comment` may create threads, reply, edit its own messages and resolve or
reopen threads. `moderator` may also edit or retract other authors' messages
and reanchor their threads. A review role is independent of the document
role: an Editor is not a comment author until granted, and a comment author
needs only Reader access. The owner is always a moderator. The answer is
`200 { "kind": "reviewRole", "room", "principal", "role" }`.

Setting the role a principal already holds appends nothing. A change fences
the principal's review leases, so its review sockets must resume, and review
sockets are sent `reviewChanged`. Refusals, in the order they are checked:

| Refusal | When |
|---|---|
| `400 invalid_request` | unknown fields, a missing `role`, another value, or an invalid principal |
| `409 service_principal` | the principal is the configured service principal |
| `404 not_found` | the room does not exist or is archived |
| `403 permission_denied` | the caller is not the room owner (Editors and non-members alike; they learn nothing about the lane, members or quota) |
| `409 owner_role` | the principal is the room owner |
| `409 review_not_enabled` | the review lane is not enabled (`POST …/review` first) |
| `404 unknown_principal` | a grant to a principal without current document access (Reader or above) |
| `409 review_account_budget` | a grant to a principal with no review role while 1,024 principals already hold one |
| `403 quota_exceeded` (`"quota": "bytes"`) | a grant or change at the owner tenant's byte quota |

A revoke needs no document access, so an owner can withdraw the role of a
former member. A revoke or a no-op is never refused by the budget or the byte
quota. A changed grant counts against the byte quota like a role grant, and
the room is measured again inside the same transaction, so
`usage.storedBytes` is current when the reply arrives. The 1,024-principal
review budget is the room's existing `review account budget`: revoking a
review role frees one place, and changing an existing holder's role does not
need one. Bodies above `maxRequestBytes` get `413`, as for every write.

### Members

**List** (any current member, Reader or above; others get `403
permission_denied`): `{ "format": "breditor/relay-room-members",
"formatVersion": 1, "room", "owner", "members": [{ "principal", "role":
"owner"|"editor"|"reader" }] }`, sorted by principal, from the room's current
durable grants. The owner is included, revoked principals are absent, and the
service principal appears while it holds a grant.

**Change** (owner only, `403 permission_denied` for anyone else): the body
`{ "role": "editor" | "reader" | null }` is required (`null` revokes; unknown
fields, a missing `role` or another value are `400 invalid_request`, as is an
invalid principal). Changing the owner's own role is `409 owner_role`; the
service principal is administered only through `service-access` (`409
service_principal`); a missing or archived room is `404 not_found`. Setting
the role a principal already holds appends nothing and returns `200`. Only a grant counts against the tenant byte quota (`403 quota_exceeded`, checked after ownership, so a non-owner always gets `permission_denied`); revoking access and no-op changes are never blocked by storage, so an owner at the limit can still remove a member. The
answer is the updated member list. A change is the same owner-authored durable
grant as a WebSocket `grant`: it counts against the byte quota, fences the
account's writer leases and presence, and wakes every socket in the room. A
revoked account's socket is then sent `{ "kind": "error", "code":
"permission_denied" }` and closed; its REST reads and reconnects are refused.
A downgraded Editor keeps a Reader socket but must resume (and is refused) to
write.

`mountRoomMembersPanel` (`packages/breditor-editor/src/room_members_panel.ts`,
internal, not yet on a public route) renders this list: role selects and a
remove button for the owner, read-only otherwise. The host supplies `list` and
`setRole` fetchers and optional `ui` strings.

## Tenant quotas

Quotas are **off unless the configuration has a `tenants` block.** Without one
the server enforces nothing beyond the global `limits` (so one backend
principal may still own every room up to `limits.maxRooms`, and requests,
bytes and sockets are not limited per tenant). Usage and counters are still
reported, with `"enforced": false` and the range maxima (and the global
`maxRooms`) as `limits`.

With a `tenants` block (even an empty `{}`), every authenticated principal
belongs to exactly one **tenant**: the configured group that lists it, or
otherwise its own single-member tenant named `principal:<subject>`, so quotas
apply to every caller, including ones the configuration never names. Unknown
fields reject, group ids are `[a-z0-9][a-z0-9-]{0,63}` and unique, at most 256
groups of at most 1024 principals, and a principal listed in two groups is a
configuration error. A group's `limits` override `tenants.defaults`, which
override the defaults below. Out-of-range values reject, like the other limits.

| Limit | Default (with `tenants`) | Range | Counts | Enforced at |
|---|---|---|---|---|
| `maxRooms` | global `limits.maxRooms` | 1–256 | live (non-archived) rooms owned by the tenant's principals | `POST /documents/v1/rooms` → `403 quota_exceeded`, `quota: "rooms"` |
| `maxStoredBytes` | 1 GiB | 4 KiB–1 TiB | room log + raster asset store bytes of the tenant's owned rooms | every write path (below) → `403` / socket error reply `quota_exceeded`, `quota: "bytes"` |
| `maxConnections` | 256 | 1–4096 | concurrent `/rooms/{room}/ws` sockets the tenant's principals hold, across rooms | socket authentication → socket error reply `quota_exceeded`, `quota: "connections"`, then close |
| `requestsPerMinute` | 1200 | 1–100000 | token-bucket refill rate | every authenticated `/documents/v1` call, socket authentication and asset upload → `429 rate_limited`, `quota: "requests"`, `Retry-After` seconds |
| `requestBurst` | 600 | 1–100000 | token-bucket capacity | (as above) |
| `messagesPerMinute` | 12000 | 1–1000000 | refill rate of the tenant's socket-message bucket | every text message on an authenticated `/rooms/{room}/ws` socket (valid or not; the authentication message is not counted) → socket error reply `rate_limited`, `quota: "messages"`, `retryAfter`; the socket stays open |
| `messageBurst` | 2000 | 1–100000 | socket-message bucket capacity | (as above) |
| `messageBytesPerMinute` | 256 MiB | 1 MiB–64 GiB | refill rate (bytes) of the tenant's socket-byte bucket, shared by all its sockets | every text message on an authenticated `/rooms/{room}/ws` socket, by its length, after the message bucket (a byte refusal spends no message token, a message refusal no bytes) → socket error reply `rate_limited`, `quota: "messageBytes"`, `retryAfter`; the socket stays open, but counts toward the per-socket close below |
| `messageByteBurst` | 64 MiB | 6 MiB–4 GiB | socket-byte bucket capacity; at least one 6 MiB message | (as above) |
| `roomCreationsPerHour` | 120 | 1–100000 | refill rate of the tenant's room-creation bucket | `POST /documents/v1/rooms`, after the room and byte quotas → `429 rate_limited`, `quota: "roomCreations"`, `Retry-After` |
| `roomCreationBurst` | 32 | 1–256 | room-creation bucket capacity; archival does not refund it | (as above) |
| `workerFailuresPerHour` | 60 | 1–100000 | refill rate of the tenant's worker-failure bucket | with `isolation.decode`: room creation and injection before any worker starts → `429 rate_limited`, `quota: "workerFailures"`, `Retry-After`. With `isolation.edits` also every request the room mirror rehearses: WebSocket `submit`, `presence`, `documentPresence`, `suggestionPublish`, `suggestionRevisionPublish` and `reviewSubmit` → socket error reply `rate_limited`, `quota: "workerFailures"`, `retryAfter` (the socket stays open), and version restore and restore preview → `429` as above (a refused restore is audited as `rejected`, code `rate_limited`) |
| `workerFailureBurst` | 8 | 1–1000 | supervised decode workers that may crash or hit the deadline on the tenant's input (`503 decode_unavailable`), and room mirrors that crash, are killed at their heap cap or miss the deadline while rehearsing the tenant's request, before its decode work pauses | (as above) |

The global `limits` (for example `maxRooms`, `concurrentOperations`) still
apply on top. The service principal is exempt from the request-rate,
connection and room-creation quotas of its own calls (in practice it never
authenticates: the identity gate refuses it on every route), and storage is
always charged to the **room owner's** tenant, whoever writes, so injections
and restores into a tenant's rooms stay bounded by its `maxStoredBytes`.

- **Order.** The rate check runs after authentication (the tenant must be
  known) and before the operation slot and before any body is read. Socket
  quotas run in the first-message authentication, after the identity check and
  before the catch-up snapshot; the refusal is the socket's ordinary error
  reply (`{"kind":"error","code":"quota_exceeded","quota":"connections"}` or
  `rate_limited`) and the socket closes. A connection slot is released when the
  socket ends. Asset uploads are rate-checked right after authentication.
- **Rooms.** Creation reserves the room under the quota lock (count and insert
  together) before any file is written, so concurrent creations by one tenant
  cannot exceed `maxRooms`. A name another creation already holds is
  `409 room_exists`. A failed creation releases only its own reservation.
  Archival frees the slot. Rooms found in `ROOMS_DIR` at start-up are charged
  to their owner (and may exceed the quota) but never refused.
- **Bytes — write paths.** Checked before the write runs (and before any REST
  or upload body is read): room creation, injection, version restore,
  service-access grants, raster asset upload (after the Editor check), and
  every room-socket request that can append to the room log: writer and
  observer registration/resume, edits (`submit`), grants, review registration,
  submissions and grants, suggestion publication, decisions, revisions and
  grants. Read-only socket requests (`sync`, clocks, review/suggestion sync and
  reads) and in-memory presence are not gated; any future request is gated by
  default. Releasing leases when a socket closes and host-side
  `DocumentServer::with_room` administration are never refused.
- **Bytes — measurement.** Sizes come from disk and are cached per room:
  measured at start-up and creation; the log is re-`stat`ed after every gated
  socket request, injection, restore and grant; the asset store is re-walked
  (regular files, no links followed, at most 4 levels) after each successful
  upload. A write is admitted while the tenant's cached total is below
  `maxStoredBytes`. The quota is therefore soft: the overshoot is bounded by the
  writes admitted before the cache catches up, at most one per concurrently
  admitted request, each bounded by its own limit (`maxRequestBytes`, the 6 MiB
  socket message, the 10 MiB asset). A write into a room the quotas do not
  track (one archived while the request was in flight) is refused.
- **Rate.** A bucket of `requestBurst` tokens per tenant refills at
  `requestsPerMinute`; each call takes one. `Retry-After` is the whole seconds
  until the next token (at least 1). Refused calls do not spend a token.
  Unauthenticated calls are refused before the bucket. Embedders can inject the
  bucket's monotonic millisecond clock with `DocumentServer::set_quota_clock`
  (it also drives the message, byte, creation, worker-failure and per-address
  failed-authentication buckets and the per-socket byte buckets).
- **Messages, bytes, creations, worker failures.** The same token-bucket
  arithmetic; a message's byte cost is its length, taken all at once.
  A room creation takes its token once the name is reserved, so a creation that
  later fails (for example an invalid document) still spends it, and archiving
  does not refund it: a create-and-archive loop is bounded even though archived
  files are kept. A worker failure token is taken only when a supervised create
  or injection worker crashes or misses its deadline (`503 decode_unavailable`);
  ordinary decode refusals (`400`) and admissions take none. While the bucket
  is empty, the tenant's create and injection requests are refused before a
  worker is spawned; other tenants are unaffected.

**Usage** (`GET /documents/v1/usage`, the caller's tenant):

```json
{ "format": "breditor/relay-tenant-usage", "formatVersion": 1, "tenant": "acme",
  "enforced": true,
  "limits": { "maxRooms": 32, "maxStoredBytes": 268435456, "maxConnections": 64,
              "requestsPerMinute": 1200, "requestBurst": 600,
              "messagesPerMinute": 12000, "messageBurst": 2000,
              "messageBytesPerMinute": 268435456, "messageByteBurst": 67108864,
              "roomCreationsPerHour": 120, "roomCreationBurst": 32,
              "workerFailuresPerHour": 60, "workerFailureBurst": 8 },
  "usage": { "rooms": 3, "storedBytes": 81234, "connections": 2, "requestsInWindow": 17 },
  "refusals": { "rooms": 0, "bytes": 0, "connections": 1, "requests": 4 },
  "abuse": { "refusals": { "messages": 0, "messageBytes": 0, "roomCreations": 1,
                           "workerFailures": 0 },
             "failedWorkers": 0 } }
```

`abuse.failedWorkers` counts supervised decode workers that crashed or hung on
the tenant's input; `abuse.refusals` counts the requests the four newer
buckets refused. The original `refusals` object keeps its four keys.

`requestsInWindow` counts admitted calls in the current fixed 60-second window.
Refusal counters are cumulative since the server started (not persisted).
`GET /documents/v1/tenants/usage` (administrators) returns
`{ "kind": "tenantUsage", "tenants": [<the object above>, …], "addresses": {…} }`
for every configured group and every tenant with tracked state, in id order;
`addresses` is the per-address report of
[Connection and address limits](#connection-and-address-limits). At most
16384 tenant records are kept: past that, the least recently used 2048 records
without a live socket or an owned room are forgotten (with their refusal
counters and request bucket; room and byte usage is derived from the rooms).

**Not covered.** The single-room `serve` CLI and the other single-room routers
have no tenants; `serve` applies the per-address and per-socket limits of
[Connection and address limits](#connection-and-address-limits) only. The
tenant byte rate counts text-message payload bytes after the socket's
first-message authentication (which is bounded by the 6 MiB message size and
its 5-second deadline); the per-socket byte bucket below also counts frame
overhead, binary, ping, pong and close frames. Asset downloads and preflights under
`/rooms/{room}/assets` are not rate-limited.
Socket messages after authentication spend the message bucket, not the request
bucket. Raster-upload worker failures are counted in the worker report but are
not charged to the tenant's worker-failure bucket. Quota state and counters are
in memory and reset on restart; there is no event or metric line.

## Connection and address limits

These `limits` act per **peer address group**: an IPv4 address (an
IPv4-mapped `::ffff:a.b.c.d` or NAT64 well-known-prefix `64:ff9b::a.b.c.d`
IPv6 peer counts as its IPv4 address, so IPv4 clients behind a stateless
NAT64 translator do not share one /64), or the leading `ipv6PrefixLength` bits
of an IPv6 address (default /64, the usual allocation for one host or site),
so a client cannot evade them by rotating through the addresses of its prefix.
A link-local peer (`fe80::/10`) is grouped by those bits **and** the interface
it arrived on (its scope id): every link-local address is in `fe80::/64`, so
without the scope all link-local peers on every interface would share one
group. The unit is the interface, not the full address, because any host on a
link picks its own interface identifiers and could otherwise mint new groups;
at the default /64 all link-local peers of one interface share one group, and
only `ipv6PrefixLength: 128` makes each link-local address its own. Unique-local
(`fc00::/7`), loopback, 6to4 (`2002::/16`) and Teredo (`2001::/32`) peers have
no special case and group by prefix like global addresses.

The limits are always on, with the defaults below, but only when the router is served through
`DocumentServer::guarded_listener` (plaintext) or
`DocumentServer::guarded_tls_listener` (TLS) with
`into_make_service_with_connect_info::<PeerAddress>()`. `serve-documents` does
this for both plaintext and TLS listeners. An embedder serving
`DocumentServer::router()` some other way gets none of them (except the
per-socket byte and ping buckets, which act whatever listener serves the
router). Behind a reverse proxy every client shares the proxy's address, and
forwarded-address headers are not read, unless the host lists the proxy with
`--trusted-proxies` or `BREDITOR_RELAY_TRUSTED_PROXIES` (embedders:
`DocumentServer::set_trusted_proxies` or `ConnectionGuard::set_trusted_proxies`
with a `TrustedProxies` list). Then, only for requests whose TCP peer is a
trusted proxy, every limit below keys on the client named by the rightmost
untrusted hop of the one selected header (`--trusted-proxy-header` or
`BREDITOR_RELAY_TRUSTED_PROXY_HEADER`: `x-forwarded-for` by default, or
`forwarded` for `Forwarded: for=`; the other header is never read);
connections from the proxy take no slot on accept, and each request (or
upgraded socket) holds one of its client's `connectionsPerAddress` slots
instead, refused with `429 rate_limited`, `quota: "connectionsPerAddress"`,
`retryAfter: 1`. Absent, oversize (8 KiB or 32 hops), malformed or
obfuscated values fall back to the proxy's address. The PROXY protocol is not
supported. See
[Behind a reverse proxy](PRIVATE_RELAY_DEPLOYMENT.md#behind-a-reverse-proxy).

The single-room `serve` CLI applies the same limits, with the same keys,
defaults, ranges and refusal shapes, from the `limits` object of its
`--operations` file (`breditor/relay-operations`; absent keys take the
defaults below, `socketsPerRoom` is not among them because `serve` keeps its
64-socket room budget); see the relay README. Embedders do the same with
`ConnectionGuard` (`attach`, `guarded_listener`, `guarded_tls_listener`,
`report`). `serve-documents` refuses a `limits` object in its operations file:
its limits come from the document API configuration.

| Limit | Default | Range | Enforced at |
|---|---|---|---|
| `connectionsPerAddress` | 256 | 1–4096 | accept: a connection beyond the address group's open connections (HTTP and upgraded WebSockets alike; with TLS, pending handshakes count too and the refusal comes before any handshake work) is closed without a response. For a client behind a trusted proxy, its requests in progress and open sockets count instead, and one past the cap gets `429 rate_limited`, `quota: "connectionsPerAddress"` |
| `ipv6PrefixLength` | 64 | 32–128 | IPv6 peers sharing this many leading bits are one address group for every limit in this table and for `authFailures`; `128` keeps exact addresses. IPv4 peers are always exact |
| `tlsHandshakesPerAddress` | 16 | 1–4096 | `guarded_tls_listener` accept: a connection beyond the address group's TLS handshakes in progress is closed before any handshake work |
| `tlsHandshakeTimeoutMillis` | 10000 | 1000–60000 | `guarded_tls_listener`: a handshake not finished within this time is closed, releasing its slots |
| `requestHeadTimeoutMillis` | 30000 | 1000–120000 | every HTTP/1 request head must be complete within this time of the connection opening or of the previous response (writes of a streaming response push it back). Idle keep-alive connections and slowly trickled heads are closed without a response. Upgraded WebSockets are exempt |
| `authFailuresPerMinute` | 60 | 1–100000 | refill rate of the address's failed-authentication bucket |
| `authFailureBurst` | 30 | 1–100000 | refused credentials the address may present before **every** request from it, including socket upgrades and valid credentials, is refused with `429 rate_limited`, `quota: "authFailures"`, `retryAfter` and `Retry-After` until a token refills |
| `socketsPerRoom` | 64 | 1–64 | live `/rooms/{room}/ws` sockets in one room (authenticated or still in their 5-second first-message authentication) → `503` at upgrade, as for the server-wide `concurrentSockets` |
| `socketBytesPerMinute` | 64 MiB | 1 MiB–64 GiB | refill rate (bytes) of each authenticated `/rooms/{room}/ws` socket's own inbound byte bucket. **Per socket, not per address, and applied whatever listener serves the router** |
| `socketByteBurst` | 16 MiB | 6 MiB–4 GiB | that bucket's capacity (at least one 6 MiB message). Every inbound frame after authentication spends its payload plus a fixed 14-byte frame overhead (the largest client frame header), capped at the capacity so a full bucket admits any single message. Text messages are checked before the tenant buckets (a refusal spends nothing) → socket error reply `rate_limited`, `quota: "messageBytes"`, `retryAfter`; the message is not run and the socket stays open. A ping or pong that does not fit is refused without a reply of the relay's own. Binary and close frames are charged and end the socket, as before. A socket whose refusals (this bucket's, the ping bucket's or the tenant byte bucket's) reach 16 in a row, with no admitted text message between them, is closed (a text refusal gets the sixteenth reply first) |
| `socketPingsPerMinute` | 60 | 1–60000 | refill rate of each authenticated socket's ping bucket (default owner-approved 2026-12-22) |
| `socketPingBurst` | 16 | 1–10000 | that bucket's capacity: every inbound ping takes one token, and its bytes from the byte bucket. A ping past either bucket is refused (counted toward the 16-in-a-row close) and gets no pong from the relay; the WebSocket library (tungstenite) still keeps at most one automatic pong queued, so a ping flood is bounded by the byte bucket, the wire throttle and the close, not by silence (default owner-approved 2026-12-22) |

Behind `guarded_listener` or `guarded_tls_listener` (as `serve-documents` and
`serve` run), each upgraded socket's connection also throttles **every**
inbound WebSocket byte (all frames, continuation fragments of unfinished
messages, headers and masks, as read from the connection; with TLS, the
decrypted bytes) at `socketBytesPerMinute`, with `socketByteBurst` plus one
largest message (6 MiB + 14 bytes) of slack. Past it, reading pauses (TCP
backpressure) until bytes refill; nothing is refused, so refused messages still
reach the byte bucket above and get their `rate_limited` reply, while frames the
message bucket never sees stay bounded. Bytes the HTTP server had already
buffered past the upgrade request head are not throttled.

A refused credential is a `/documents/v1` call or asset request whose identity
check refused it (`403 permission_denied` with static accounts, `401
unauthenticated` with an adapter), or a room socket whose first-message
authentication was refused. `503 identity_unavailable` is not charged. Socket
refusals are charged before the socket's error reply.

The `addresses` object in `GET /documents/v1/tenants/usage` (and
`DocumentServer::address_report()`) reports aggregates only and never lists an
address:

```json
{ "limits": { "connectionsPerAddress": 256, "requestHeadTimeoutMillis": 30000,
              "authFailuresPerMinute": 60, "authFailureBurst": 30,
              "ipv6PrefixLength": 64, "tlsHandshakesPerAddress": 16,
              "tlsHandshakeTimeoutMillis": 10000,
              "socketBytesPerMinute": 67108864, "socketByteBurst": 16777216,
              "socketPingsPerMinute": 60, "socketPingBurst": 16 },
  "usage": { "addresses": 3, "connections": 7, "blockedAddresses": 0,
             "tlsHandshakes": 1 },
  "refusals": { "connectionsPerAddress": 0, "idleConnectionsClosed": 12,
                "slowRequestHeadsClosed": 1, "authenticationFailures": 4,
                "blockedRequests": 0, "socketsRefused": 0,
                "tlsHandshakesPerAddress": 0, "tlsHandshakesTimedOut": 2,
                "socketBytes": 0, "socketsClosedForBytes": 0,
                "socketPings": 0, "socketsClosedForPings": 0,
                "socketReadPauses": 0 } }
```

`addresses` and `blockedAddresses` count address groups. `connections`
includes TLS handshakes in progress, which `tlsHandshakes` also counts.

`socketBytes` counts frames (text messages, pings and pongs) refused by a
socket's own byte bucket (tenant byte refusals are counted in tenant usage),
`socketPings` pings refused by the ping bucket, `socketsClosedForBytes` and
`socketsClosedForPings` the sockets closed after 16 refusals in a row (by the
kind of the last one), and `socketReadPauses` the times an upgraded socket's
wire throttle paused reading.

`socketsRefused` counts room socket upgrades refused with `503` for any reason
(room or server socket budget full, or shutdown). At most 16384 failure buckets
are kept: past that, refilled buckets are forgotten first, then the least
recently charged eighth. Counters are in memory and reset on restart.

With `guarded_tls_listener` the listener also keeps the server-wide cap of
1024 open TLS connections (`MAX_TLS_CONNECTIONS`): at that cap it stops
accepting until one closes. An embedder that wraps a plain `TlsListener` with
`guarded_listener` instead gets the per-address cap only after each handshake.

**Not covered.** An IPv6 client holding more than one prefix of the configured
length (or a wider allocation with `ipv6PrefixLength` set narrower) still gets
one budget per prefix; IPv4 clients with several addresses get one per
address. A 6to4 site (one IPv4 address, a /48) gets one budget per /64 like a
native /48; Teredo clients of one Teredo server share its /64. NAT64 prefixes
other than the well-known `64:ff9b::/96` (such as `64:ff9b:1::/48` or a
network-specific prefix) group by prefix: behind such a translator every
translated IPv4 client shares one group unless `ipv6PrefixLength` is `128`. Proxy client headers (`X-Forwarded-For`, `Forwarded`) are read only
from trusted proxies (see above), and the PROXY protocol is not read. An authenticated socket that stays idle holds its
slot until it closes; it is bounded by `connectionsPerAddress`,
`socketsPerRoom`, `concurrentSockets` and the tenant `maxConnections`. The
single-room `serve` command uses these limits (from its operations file's
`limits`) since the same listeners serve it; it has no `socketsPerRoom` or
tenant limits. WebSocket fragments are throttled as wire bytes only: the byte
bucket charges a whole message once, with one 14-byte overhead.

`tests/document_abuse_controls.rs`
`real_ipv6_peers_are_grouped_by_prefix_and_capped` checks the grouping from
real IPv6 peers: the server listens on `[::]` and each client binds one of the
host's own IPv6 addresses. `::1` is checked at the connection cap, one past it
and after recovery. With two host addresses in one group (one /64 and, for
link-local addresses, one interface: the two ULAs Linux PR CI adds to `lo`),
they share the connection cap and the failed-authentication budget while
another group keeps its own, and `ipv6PrefixLength: 128` separates them. The
test skips what the host cannot provide unless `BREDITOR_REQUIRE_IPV6_PEERS`
is `loopback` or `prefix`.
`real_ipv6_peers_on_two_link_local_interfaces_are_separate_groups` connects from
two link-local addresses on different interfaces (macOS has `fe80::1%lo0` and
one per up interface) and checks each keeps its own connection cap and
failed-authentication budget; it skips, with the reason, on hosts without two
usable link-local scopes, including Linux PR CI. The nightly macOS workflow's
`real_ipv6_peers` test filter selects both tests.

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
  `set_format`, `set_heading`, `set_block_layout`, `set_task_checked`,
  `set_code_language`, `set_image_alt`, `delete_block`. They address retained block IDs. Offsets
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
- **Audit** (`document.inject`, see [Server write audit log](#restore-audit-log)):
  every admitted request on an existing room writes `started` before the service
  writer can change the room (fail closed: `503 audit_unavailable` and nothing
  applied when it cannot be written) and one terminal `injected`, `unchanged`,
  `stale`, `failed` or `denied` record. An authenticated account that is not an
  injector is recorded as `denied` (without its base revision).

### Agent proposals

`POST /documents/v1/rooms/{room}/suggestions/proposals` files native commands
as **one reviewable proposal** in the room's suggestion lane, without changing
accepted content, history or any client's Undo stack:

```json
{ "baseRevision": "<revision read from the snapshot>",
  "title": "Agent: tighten the terms",
  "commands": [ { "kind": "insert_text",
    "data": { "block": "terms", "offset": 0, "text": "Agreed " } } ] }
```

- **Authority, checked independently:** the caller must be an allowlisted agent
  account (`injection.injectors`, with injection enabled) **and** currently hold
  the room's propose right (a `propose`/`review` suggestion role, or ownership).
  Either refusal is `403`. A room without a suggestion lane answers
  `409 suggestions_not_enabled`.
- **Same commands and bounds as injection** (allowlist, `maxCommands`, strict
  body with no unknown fields; titles at most 1 KiB, revisions at most 64 KiB).
- **Exact base:** `baseRevision` must equal the current revision
  (`409 stale_revision` with the current revision otherwise).
- **Native capture as the caller:** the server joins a transient replica from
  the caller's own Reader catch-up under a reserved writer identity that is
  never leased, registered or allowed to author, captures the commands as an
  ordinary source-proven proposal packet authored by the caller, drops the
  replica and publishes the packet through the same admission as a socket
  proposal (author equal to the authenticated caller, native source proof,
  proposal budgets, raster availability). Invalid commands, commands with no
  effect and out-of-range targets are refused before anything is appended.
- **Answer:** `201 { "kind": "proposed", "room", "revision", "duplicate":
  false, "suggestion": <publication> }`. A retry (the same caller, title and
  commands while that proposal is still undecided) answers `200` with the
  existing publication and `"duplicate": true` and appends nothing; the server
  stamps each capture with its own clock, so it compares the intent, not the
  packet. Connected clients receive the
  proposal through the ordinary suggestion notification; reviewers accept or
  reject it there, and the review-aware export lists it as `pending`.
- **Audit** (`suggestion.propose`): every attempt by an authenticated account
  on an existing room is recorded. A publication writes `started` first (fail
  closed) and then `proposed` or `duplicate` with the proposal id in
  `suggestion` (a retry writes one `duplicate` record and no `started`);
  refusals write one `denied`, `rejected`, `stale` or `failed` record. A
  proposal published after the handler's deadline still notifies connected
  clients from inside the room transaction.

The TypeScript agent tools drive this endpoint through
`createDocumentServerAgentTools` ([AI agent tools](AI_AGENT_TOOLS.md#document-server)).

## Versions

The version endpoints serve the room's existing immutable **named-version
catalog** (`breditor/relay-document-versions` V1, see
[Named versions](RICH_REVIEW.md#named-versions)). The catalog is opt-in per room:
the owner enables it (`Room::enable_document_versions`) and Editors publish
versions through the native version admission (the catalog socket/HTTP lane or
`Room::publish_document_version`), or, with `versions.publish`, through the
enable/publish endpoints below. These endpoints add no second version store; a
version's `id` is its content address (`sha256:<64 hex>`).

**List** `GET …/versions?limit=N&cursor=C` →
`{ "kind": "versions", "room", "enabled", "versions": [ { "id", "sequence",
"name", "author", "createdAtMs" } ], "nextCursor" }`.

- Entries are in original server acceptance order (`sequence` is the durable
  room-log sequence). `limit` is 1–64 (default 64); anything else is
  `400 invalid_request`.
- Pagination is a **frozen interval**: the first page fixes the last accepted
  version, and following `nextCursor` (opaque; pass it back verbatim) never
  shows a version published after that first page. `nextCursor` is `null` on
  the last page; a fresh listing starts a new interval. A malformed cursor, or
  one bound to another catalog, is `400 invalid_request`.
- If the owner has not enabled the catalog, a Reader gets `enabled: false` and
  an empty list.

**Get** `GET …/versions/{id}` → `{ "format": "breditor/relay-document-version",
"formatVersion": 1, "room", "id", "sequence", "name", "author", "createdAtMs",
"document" }`, where `document` is the version's admitted Document V2 JSON
(same shape as the snapshot's `document`). An unknown ID (or a disabled
catalog) is `404 not_found`; a malformed ID is `400 invalid_request`.

**Restore preview** `GET …/versions/{id}/restore-preview` →
`{ "kind": "restorePreview", "room", "version", "revision", "outcome",
"restoreEnabled", "identical", "changes", "versionAssets", "currentAssets" }`.

- Read-only: nothing is authored, appended or audited, no writer or identity
  namespace is allocated, and the room revision is unchanged. It needs only
  current Reader access, like reading the version and the document.
- `changes`, `identical` and the asset lists are the native semantic comparison
  of the version (`beforeKind`) against the current accepted tree (`afterKind`),
  the same comparison the native guarded restore plan presents: each entry has a
  `target` (`{ "kind": "document" }` or `{ "kind": "block", "id" }`), the
  changed `aspects` and `propertiesChanged`.
- `outcome` is `"unchanged"` when restore would author nothing (the exact
  current content, as restore itself decides it) and `"restore"` otherwise.
  `revision` is the revision the preview was computed at: pass it as
  `baseRevision` to restore, which refuses with `409 stale_revision` if the room
  moved on in between. `restoreEnabled` reports `versions.restore`.
- An unknown ID or a disabled catalog is `404 not_found`; a malformed ID is
  `400 invalid_request`.

**Enable** `POST …/versions/catalog` (no body) →
`{ "kind": "versionCatalog", "room", "enabled": true }`, `201` when this call
enabled the catalog and `200` when it was already enabled. Only the room owner
may enable it (`403 permission_denied` otherwise), exactly like
`Room::enable_document_versions`.

**Publish** `POST …/versions` with `{ "name", "baseRevision"? }` →
`201 { "kind": "published", "room", "id", "sequence", "name", "author",
"createdAtMs", "revision", "duplicate": false }`.

- The server captures the exact current accepted content itself (no client
  packet), authored by the caller, and admits it through the ordinary
  publication path: current Editor role, native source proof, the publication
  asset check and the catalog budgets (1,024 versions, 64 MiB). `createdAtMs` is
  the server clock.
- `baseRevision`, when given, must still be current (`409 stale_revision` with
  the current `revision` otherwise). An invalid `name` (the version label
  grammar) is `400 invalid_request`; a catalog not yet enabled is
  `409 versions_not_enabled`; an exhausted catalog is `409 version_catalog_full`.
  Nothing is appended on any refusal.
- **Off by default**, like the enable endpoint: without `"versions": {
  "publish": true }` both answer `404 version_publish_disabled`.

**Automatic snapshots** (`automatic-version-snapshots-on-change@1`, off by
default): `"versions": { "automaticSnapshots": { "afterChanges": N,
"afterSeconds": T } }` (at least one trigger; N 1–100,000, T 1–86,400; requires
a `servicePrincipal`). An off-hot-path observer per room counts durably accepted
document writer groups (presence, review and catalog traffic never count) and
publishes the current content as the service principal, named
`Automatic snapshot`, when N groups were accepted since the last snapshot
decision, or T seconds after the first group accepted since then (so continuous
editing yields at most one snapshot per T seconds and an idle room none).

- Debounced: no accepted group, no snapshot; a snapshot whose content equals
  the newest catalog version is skipped.
- It uses the ordinary publication path, so it needs an enabled catalog and the
  service principal's current Editor grant, and it respects the catalog budgets.
  A refusal appends nothing, is counted, and starts a new trigger window, so a
  full or disabled catalog is retried at most once per window.
- `DocumentServer::automatic_snapshot_counters()` reports `published`,
  `identical` (skipped) and `refused` across rooms.
- Restart: the trigger baseline comes from durable log order, not memory. It is
  the number of groups the newest automatic snapshot (the service principal's
  newest `Automatic snapshot` version) covers, or, before the first one, the
  groups accepted before the catalog was enabled. Changes accepted after that
  point and before a restart stay pending: the count trigger still counts them
  (and fires at start once they reach N), and the time window restarts at server
  start, so they are snapshotted at most T seconds after a restart without any
  new edit.
- Disabling: remove `automaticSnapshots` and restart. No new automatic entries
  are published; retained snapshots are immutable catalog entries and are never
  changed or removed.

**Versions panel.** `createDocumentVersionsClient`
(`packages/breditor-editor/src/document_versions_client.ts`) is a typed client
for these endpoints: the host passes the base URL, the room, a `headers()` hook
for authentication and optionally its own `fetch`; every refusal becomes a
`DocumentServerError` with the HTTP `status`, the stable `code` and, for
`409 stale_revision`, the current `revision`. `mountDocumentVersionsPanel`
(`document_versions_panel.ts`) renders it, like the members panel: a versions
table (name, author, time) with paging, a Preview per version that summarizes
the restore preview (changed items added/removed/changed, or identical/unchanged),
Restore at exactly the previewed `revision` (a stale preview is explained and
dropped so the next attempt previews again), a "Save version" form, and
"Enable versions" for an owner on a room without a catalog. `canPublish`,
`canRestore` and `canEnable` only choose which controls to show; the server
checks every request. Requests run one at a time with `aria-busy`, results and
refusals go to a polite status region, focus returns to the acting control, and
`ui` overrides every string (English defaults). Both modules are internal and
not yet on a public route, like `mountRoomMembersPanel`.

**Restore** `POST …/versions/{id}/restore` with `{ "baseRevision" }` →
`{ "kind": "restored", "room", "version", "author", "fromRevision",
"revision", "receipt" }`, or `{ "kind": "unchanged", "revision" }` when the
version's document is exactly the current document (nothing is authored or
appended).

- **Off by default.** The host enables it with `"versions": { "restore": true }`
  in `DOCUMENT_API_JSON`; that requires a `servicePrincipal`. While it is off,
  every restore call is `404 version_restore_disabled` and nothing is audited.
  This flag is separate from `injection.enabled`/`injectors`, which do not apply
  to restore: restore is a reviewed whole-document operation, not arbitrary
  command injection, so its authority is the caller's own current Editor role.
- **Never rewrites history.** The service writer (the same one injection uses)
  builds the native guarded restore plan
  (`prepare_document_version_restore_guarded`): the version's content is
  pasted under fresh block identities and the observed current root blocks are
  deleted, as **one** ordinary writer group. The room admits it through
  `Room::admit_checked` (permission, lease, native validation, asset checks, budgets, durable append
  + fsync, receipt). The log only grows; earlier revisions, versions and
  receipts are untouched, and the restore adds no catalog entry.
- **Attribution.** The room log attributes the restored content to the
  **service principal** (its writer authored the group), exactly like an
  injection. The real requesting account is recorded only in the
  [restore audit log](#restore-audit-log) (`actor`). Hosts that need per-user
  content attribution must read both.
- **All or nothing.** Restore inherits the native plan's limits: one paste plus
  one deletion per current root block within 64 commands and 64 flow blocks
  (so at most 63 current root blocks), plus staged admission and document
  budgets. Over a limit the plan fails before anything is authored: the
  response is `400`, nothing is appended and the service writer stays usable.
  With asset retention enabled, a restore that needs missing raster bytes
  returns `409 asset_bytes_required` with the missing asset IDs and current
  revision. Supply the exact bytes and retry at that revision.
- **Convergence.** Connected clients receive the restore through the ordinary
  catch-up notification as a remote change (it never enters their Undo) and
  keep editing on top of it; `document.changed` webhooks fire as for any edit.
- **Concurrent edits / lost updates.** `baseRevision` is a precondition: it
  must equal the room's current revision, checked inside the same serialized
  room transaction that admits the restore. If any edit (socket submission,
  injection or another restore) was admitted first, the restore is refused with
  `409 { "code": "stale_revision", "revision": <current> }` and nothing
  changes, so a restore can never silently discard work its caller did not
  see. Re-read and retry with the new revision. A retried request whose first
  attempt landed is refused as stale, so it never applies twice. Edits that
  clients make *after* the restore is admitted (or that they authored
  concurrently on the old state and submit afterwards) merge with it under the
  ordinary CRDT rules: in particular an edit inside a block that the restore
  deleted is not resurrected.
- **Timeouts.** The room transaction runs in its own task. If it has not
  finished within `deadlineMillis` (for example because another transaction
  holds the room), the caller gets `503 deadline_exceeded` and the restore may
  still be admitted afterwards. That task, not the handler, writes the terminal
  audit record and notifies connected clients, so both follow what actually
  happened. It also keeps the request's `concurrentOperations` slot until it
  ends, so timed-out restores cannot pile up beyond the operation budget.
  Re-read the snapshot or the audit log before retrying. If the first restore
  landed, a retry with the old base is refused as stale.
- **Uncertain outcomes.** If the room transaction fails after the `started`
  audit record was written (the transaction thread panicked, or a custody
  check after the restore refused), the restore may or may not be durable: the
  caller gets `503 outcome_uncertain`, connected clients are told to resync,
  and the terminal audit record is `uncertain` (never `failed`), unless a
  terminal record (for example `restored`) was already written, which then
  stands alone. A failure before `started` (including a post-check failing
  after a `denied`, `stale` or `not_found` record) cannot have applied
  anything: it answers as an ordinary error, and its terminal record is that
  outcome or `failed`. Re-read the snapshot before retrying, exactly as after
  a timeout.
- **Authority.** The caller needs current Editor access, and the service
  principal must currently hold Editor (the owner's `service-access` grant);
  otherwise the restore fails with `403 permission_denied` (after a `started`
  audit record when it would have authored an edit). This also holds when the
  version equals the current content: without the grant that request is a
  `403` (`failed`, no `started` record), not `unchanged`.
- Errors: unknown version or disabled catalog `404 not_found`, unknown room
  `404 not_found`, body that is not exactly `{ "baseRevision": string }` (at
  most 64 KiB) `400 invalid_request`, malformed version ID (Editor) or a
  version over the restore limits `400`.

**Authorization and existence.** Every version endpoint authenticates first
(unauthenticated: `403` with static accounts, `401` in identity-adapter mode;
nothing else is evaluated). Before the room
transaction, only checks that read **no room state** run: room-name syntax
(`404 not_found`, the same as a missing room), list `limit`/`cursor` syntax,
restore version-ID length (> 128 bytes: `400`) and restore body shape (`400`).
Their answers depend only on the request, so they reveal nothing about the
room. Inside the transaction the role check (Reader for list/get, Editor for
restore) runs before the catalog state, the version ID's spelling or
existence, or the revision is examined. A caller without the role therefore
gets the identical `403 { "kind": "error", "code": "permission_denied" }` for
every well-formed request, whether the version exists, is unknown or has a
malformed (≤ 128-byte) ID. As for every other `/rooms/{room}` endpoint, an
authenticated account can still distinguish a room that does not exist (`404`)
from one it cannot read (`403`).

### Restore audit log

The server write audit log `ROOMS_DIR/version-audit.jsonl` (mode 0600) records
version restores (`version.restore`), injections (`document.inject`) and agent
proposals (`suggestion.propose`), one JSON record per line; the file name
predates the other events. `version` is `null` outside restores, and a
`suggestion.propose` record adds `suggestion` (the published proposal id).
These additions stay within `formatVersion: 1`: readers select records by
`event` and must accept the optional `suggestion` field. An authenticated
account that is not an agent (`injection.injectors`) is recorded as `denied`
at most once per account per minute.
Every **authenticated** restore attempt on an enabled server is appended:

```json
{ "format": "breditor/relay-version-audit", "formatVersion": 1,
  "at": 1800000000000, "event": "version.restore", "actor": "alice",
  "room": "notes", "version": "sha256:…", "fromRevision": "<baseRevision>",
  "toRevision": "<revision after>", "outcome": "restored", "code": null }
```

- `outcome` is `started` (an authorized, current-revision restore is about to
  mutate the room) or a terminal `restored`, `unchanged`, `denied`
  (`permission_denied`), `stale` (`toRevision` is the current revision),
  `not_found`, `rejected` (bad body; `code` says which), `failed` (`code` is
  the stable error code; nothing was applied) or `uncertain` (the transaction
  failed after the restore began; read the outcome from the room). Denied
  attempts are recorded.
- **Bounded records.** `version`, `fromRevision` and `toRevision` are kept
  verbatim only when they are at most 128 bytes of printable ASCII; anything
  else is recorded as `digest-sha256:<hex>` of its bytes. `denied` and
  `not_found` records omit `fromRevision`, so refused callers cannot store
  their input. Every line is a few hundred bytes; `append` refuses any line
  over 8 KiB as a defensive invariant.
- **Fail closed:** the `started` record is appended and synced inside the room
  transaction *before* the restore is applied; if it cannot be written the
  restore does not happen (`503 storage_unavailable`). The terminal record is
  written on the same blocking transaction thread (records before the room is
  reached use a blocking task), never on an async worker. If a terminal record
  for a non-mutating outcome cannot be written the response is
  `503 audit_unavailable`. A `started` record without a terminal record means
  the process crashed or the terminal write failed after a durable restore
  (which still answers `200`); read the outcome from the room.
- **Time** comes from the clock injected with
  `DocumentServer::open_with_clock(directory, authentication, config, clock)`
  (Unix milliseconds); `DocumentServer::open` uses the system clock. The log
  itself never reads time.
- **Append-only:** each record is one `write_all` of a complete line followed
  by `sync_data`. Complete lines are never modified. On (re)open, an
  unterminated final line left by a crash or failed write (never acknowledged)
  is cut back to the last complete line, however long it is, so the next record
  starts on its own line.
- **Rotation.** The log is unbounded until the host rotates it with
  `DocumentServer::rotate_version_audit_log(destination)` (blocking file I/O).
  Under the append lock it moves the current file to `destination` (same file
  system; an existing file is never replaced) and syncs the directories; the
  next record starts a new `version-audit.jsonl`. Every record is complete in
  exactly one file. Archive, ship or delete rotated files out of band. Do not
  move the live file by other means while the server runs.
- In identity-adapter mode a restore attempt by a valid but **revoked**
  identity is recorded as `denied` with code `revoked` and the verified subject
  as `actor` (no `fromRevision`), at most once per actor per minute (later
  attempts in that minute get the same `401` and are not recorded).
- Not recorded: unauthenticated requests (no verified actor), calls while
  restore is disabled, restore paths with an invalid room name or a version ID
  longer than 128 bytes (they cannot address a real room or version), and reads
  (`GET` list/get are not audited).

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
  To read past them, page with
  `GET /documents/v1/webhooks/dead-letters?limit=N&cursor=C` →
  `{ "kind": "deadLetters", "deadLetters": [ … ], "total", "nextCursor" }`.
  Items have the shape above, oldest first in durable sequence order (both
  endpoints of one event before the next event). `limit` is 1–256 (default
  64); pass `nextCursor` back verbatim (`null` on the last page). A malformed
  `limit` or cursor is `400 invalid_request`. The cursor is a durable position,
  so later pages never repeat or skip a letter that stays dead, while retried
  or discarded letters simply leave the listing. Because a page holds at most
  256 items, its `delivery`/`endpoint` pairs can be retried or discarded as one
  `POST` (below).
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

## Isolated decode

`"isolation": { "decode": true }` runs the document server's untrusted-input
native decode and admission paths first in a supervised one-shot worker.
A failed admission stops the request before native room creation, command
application, or raster publication. Document decode isolation is opt-in.
The raster-only flag is a separate option.

The worker is the relay binary re-executing itself (`serve-documents` passes
its own executable). Embedders call
`DocumentServerConfiguration::with_decode_worker(absolute_path)` (which also
enables isolation); `DocumentServer::open*` refuses `isolation.decode` without
an absolute worker executable. The executable must implement this release's
`document-worker-v1` and `raster-worker-v1` modes, which `main` dispatches
before the Tokio runtime starts.

| Path | Worker mode | What runs in the worker | Then, in the parent |
|---|---|---|---|
| `POST /documents/v1/rooms` | `document-worker-v1 create` | parse of the bounded body, profile compilation for the selected `languageVersion`/`standard`, Document V2 decode, seed checkpoint and asset binding (`Room::check_creation`); the code opens and writes no file | on admission, the real `Room::create*` as before |
| `POST …/injections` | `document-worker-v1 inject` | parse of the bounded body; command budget, injectable kinds and native command decode | on admission, decode again and apply in the room transaction as before |
| `PUT /rooms/{room}/assets/{id}` | `raster-worker-v1` | raster decode and admission, as `serve --isolated-raster` | rebinds the receipt to the original bytes and publishes |

The parent checks the bounded JSON envelope and streams over its nested values
using serde's JSON and recursion checks. It checks the room name, existence,
room budget, service access and tenant reservation before a creation worker
runs. The parent builds the nested JSON tree from the original bytes only after
a worker admits the request and the parent has acquired its single decode slot.
It rechecks the room and its destination before durable creation and registration.

The relay writes a JSON header (`{"owner":…}` for `create` or
`{"maxCommands":…}` for `inject`), a newline and the raw request body to the
document worker's stdin (at most 4 MiB plus 4 KiB). The relay accepts at most
256 bytes of reply,
`{"status":"admitted"}` or `{"status":"refused","code":…}` with a closed code
(`invalid_request`, `group_rejected`, `permission_denied`, `lease_rejected`,
`storage_unavailable`, `entropy_unavailable`, `command_budget`,
`command_not_injectable`). The supervisor clears the environment, pipes stdin
and stdout, and discards stderr. It starts the executable under the relay
user and working directory.

`isolation.deadlineMillis` bounds the request write, reply read and child exit
after spawn. It accepts 100–10,000 ms and defaults to 10,000 ms. On timeout or a
failed exchange the supervisor attempts to kill the child and waits to reap it
before releasing its slot. The worker counters distinguish an elapsed deadline
from a failed start, unsuccessful exit or unusable reply. Document-server
raster uploads supervised through `isolation.decode` use the same deadline.
Raster-only supervision uses the raster worker's fixed 15-second deadline.

The built-in workers lower their CPU limit to 10 seconds, open-file limit to
64, and core and file-size limits to zero, preserving tighter inherited
limits. On Linux they also lower the address-space limit to 768 MiB. On
little-endian x86-64 and AArch64 Linux they install seccomp before reading
stdin. The filter allows standard-stream I/O, anonymous memory and limited
process-local operations. It denies filesystem access, network and process
creation, and I/O or file-backed mappings through other inherited descriptors.
An unsupported Linux architecture or failure to install the limits or
filter stops the built-in worker before it reads the request; only the
development opt-out `BREDITOR_RELAY_WORKER_SANDBOX=0` skips the filter (see
[Worker sandbox](#worker-sandbox)).

On every Unix the built-in workers also enable the relay binary's capped
global allocator before reading the request: Rust heap growth past 768 MiB
fails and aborts the worker, which the supervisor counts as `failed`. Darwin
accepts `RLIMIT_AS` but does not enforce it, and its enforced per-process
memory limits (jetsam task limits) need privileges the relay does not hold, so
on macOS this heap cap is the memory bound. It counts Rust heap allocations
only, not thread stacks or the executable image; the decoders are pure Rust and
the workers are single-threaded. On Linux it is a second bound under
`RLIMIT_AS`.

On macOS the built-in workers use the same supervisor, CPU, descriptor,
core, file-size and heap limits. Without the opt-in below (see
[Worker sandbox](#worker-sandbox)), filesystem and network containment on
macOS are host responsibilities.

### Worker sandbox

Owner decision 2026-12-23: worker confinement is **on by default on Linux**,
the only platform supported for public serving. macOS is a development
platform, where the sandbox stays opt-in; other operating systems are
unsupported for public serving. The environment variable
`BREDITOR_RELAY_WORKER_SANDBOX`, read by `serve`, `serve-documents` and any
host process that embeds the library, selects the sandbox of every built-in
decode and mirror worker. The relay clears each worker's environment except
for this one variable, which it passes through unchanged.

| Platform | Unset (default) | `1` | `0` (development opt-out) |
|---|---|---|---|
| Linux | Confined: the seccomp filter above, on little-endian x86-64 and AArch64. | Same as unset. | Unconfined (limits and heap cap only). |
| macOS | Unconfined (limits and heap cap only). | Confined: before reading stdin the worker calls `sandbox_init` with a deny-all Seatbelt profile (`(version 1)(deny default)`, in the in-tree `worker-sandbox/` crate). | Unconfined. |
| Other Unix, Windows | Unconfined. | Refused: the CLI does not start. | Unconfined. |

On Linux the filter denies every file open, socket and process creation,
which is stricter than a Landlock filesystem rule set. The kernel accepts an
unprivileged seccomp filter only after `PR_SET_NO_NEW_PRIVS`, which
`seccompiler` sets first, so the worker also cannot gain privileges through
`exec`. On macOS with `1` the Seatbelt sandbox denies opening, creating,
listing or inspecting files, sockets and all other network use, `fork` and
`exec`, Mach and XPC service lookups, IPC and signals to other processes. It
cannot be lifted and is inherited by any child.

A worker that should be confined but cannot establish its sandbox (an
unsupported Linux architecture, a kernel or container that refuses the
filter, or a refused Seatbelt profile) refuses its job: it exits with status
78 (`EX_CONFIG`) and the message `worker refused its job: the worker sandbox
could not be established` before reading its request, so that request is
refused as a failed worker. There is no unconfined fallback. Any value other
than unset, `0` or `1` is refused the same way, and the CLI exits at startup.

`0` is for development only. `serve` and `serve-documents` print a warning
to stderr at startup when it is set, and refuse to start when it is combined
with `--public`. `--public` on a platform other than Linux starts with a
warning that public serving is supported on Linux only.

Limits: Seatbelt mediates opening and naming resources, not I/O on descriptors
a process already holds. A sandboxed macOS worker can therefore still read and
write its stdin, stdout and stderr pipes and the read-only `/dev/null` handle
the mirror opens before confinement, and could read any other descriptor it
inherited. The relay spawns workers with only those three pipes, and Rust opens
its own descriptors close-on-exec. Unlike the Linux filter, the profile does
not restrict which system calls run, so a kernel vulnerability reachable from a
sandboxed process is not covered. `sandbox_init` is deprecated by Apple but
still shipped and used by system services; if a future macOS release removes
it, the worker fails closed. The sandbox confines only the worker: the relay
parent, which runs the relay's own decode after a mirror's rehearsal, is not
sandboxed. Host-level confinement (a separate user, container or VM) remains
the operator's responsibility.

For a custom worker on any platform
the relay supervises the exchange, and the embedder supplies the executable's
resource limits and confinement. The relay parent and other host processes
remain outside the worker filter. Production host confinement and public
deployment qualification remain open.

The confinement evidence covers built-in worker process limits and
filesystem, descriptor and network denials in an AArch64 Linux container.
The hosted x86-64 and native ARM64 receipts cover supervised raster admission
and restart in the two-tenant loopback staging profile. [Linux worker confinement](archive/qualification/2026-12-04-linux-worker-confinement.json)
[Native ARM64 staging](archive/qualification/2026-12-04-native-arm64-relay-tenant-staging.json)

A server with `isolation.decode` shares `limits.concurrentOperations`
child slots across create, inject and raster. The detached worker task holds
its child slot until the supervisor reaps the child. It also keeps the
request's API operation slot for create and inject, or its transfer slot for
raster, if the HTTP caller disconnects.

After admission the parent runs its create or injection work in-process. One
shared permit serializes this second native decode through the room transaction.
The parent still processes the bounded JSON envelope before admission and
does the post-admission work under its own host limits.

On graceful `serve-documents` shutdown with `isolation.decode`, the relay
stops HTTP ingress and waits for detached create, inject and raster workers
to finish supervision, including child reaping and outcome accounting. It
prints one `{"kind":"document-worker-stats","stats":{...}}` event with the
final report in the same format as `GET /documents/v1/workers`.
Embedders can stop ingress and await `DocumentServer::wait_for_decode_workers()`
before dropping their runtime. This wait covers worker tasks. The raster-only
CLI flag and its observed embedding entry points also provide the raster
transfer drain described above. On abrupt runtime shutdown, unfinished
worker tasks use the supervisor's kill-on-drop guard.

A document worker refusal answers with the same status and body as the
in-process path for that input. A failed start, timeout, unsuccessful exit
or unusable reply returns `503 {"kind":"error","code":"decode_unavailable"}`.
The server releases the creation reservation or leaves the injection unapplied.
Raster worker failures use the raster upload's error handling and publish no
asset bytes. The parent keeps serving.

`GET /documents/v1/workers` (administrators) reports in-memory counters since
start-up:

```json
{ "kind": "workers", "isolation": { "decode": true, "deadlineMillis": 10000 },
  "create": { "admitted": 1, "refused": 0, "timedOut": 0, "failed": 0 },
  "inject": { "admitted": 0, "refused": 0, "timedOut": 0, "failed": 0 },
  "raster": { "admitted": 0, "refused": 0, "timedOut": 0, "failed": 0 } }
```

Without isolation it answers `{ "kind": "workers", "isolation": { "decode": false } }`.

### Isolated edits

`"isolation": { "decode": true, "edits": true }` also rehearses the decodes
that need a room's live state. `edits` requires `decode` and uses its
executable and deadline. Each served room keeps one persistent
`room-mirror-v1` worker, started on first use. At a room load the worker
replays the room's durable records on a room with no storage; after that it
keeps only the room's replica and, once review is enabled, its review session:
no log, accounts, roles, leases or files. It gets the same open-file,
core, file-size, heap and Linux address-space limits and the same Linux
seccomp filter as the one-shot workers. It has no lifetime CPU limit, because
it serves many requests; `isolation.deadlineMillis` bounds each request.

| Path | What the mirror rehearses first |
|---|---|
| Room load in `DocumentServer::open` | every durable record of the log in order, of every kind, through the relay's own replay code, before the room replays its log |
| WebSocket `submit` | the writer group, after the lease check, before room admission |
| WebSocket `presence` and `documentPresence` | the presence frame and its optional whiteboard sidecar, after the lease check |
| WebSocket `suggestionPublish` | the packet's read and source proof, for an account that may propose |
| WebSocket `suggestionRevisionPublish` | the revision's read, expansion and proof against its stored predecessor, then the replacement packet's, for the predecessor's author |
| WebSocket `reviewSubmit` | the comment frame's preparation against the room's review session and replica, with the author's server-derived source, after the review lease check; a prepared batch is adopted |
| Single-room `POST /document-versions/v1/publish` | the version packet's read and source proof, for an editor of an enabled catalog, within the packet budget |
| Single-room `POST /recovered-discussions/v1/threads/{actor}/{counter}` | a new packet's record read and its thread's native birth lookup, after the owner, catalog and duplicate checks |
| The same publication on a recovered segment router (`RecoveredRelaySegmentRoom::with_isolated_edits`) | also the comparison with the retained original archive: the original's restore from its exact bytes, the packet's transcript check against it and the comparison with the room's accepted replica and review session, after the packet rehearsal and before the relay restores the original |
| `POST …/versions/{id}/restore` | the stored version's restore plan and application, after the `started` audit record |
| `GET …/versions/{id}/restore-preview` | the stored version's comparison with the current content |

The relay's own code still produces every answer and durable record, so
responses are the same as without the mirror. The mirror only has to survive.
A worker that crashes, exceeds its heap cap or misses the deadline is killed
and reaped, and the request is refused before the relay decodes it:

- an edit, presence frame, proposal, revision or comment frame answers `invalid_request`;
- a single-room version or recovered-discussion publication answers `400 invalid_request`, including a failed archive comparison rehearsal;
- a restore is answered and audited as `failed`;
- a restore preview answers `400 invalid_request`;
- a room load fails, so `DocumentServer::open` refuses and leaves the log untouched.

The next request starts a fresh worker. A worker that cannot start or cannot
restore the room's own state refuses with `storage_unavailable`, and that
closes the socket.

The mirror follows the room by causal version. After each rehearsed operation
the relay keeps the mirror only if it reports the room's version. Once review
is enabled, the version also names the review session's history family and
its accepted comment batch count. Any other
change to the room (an injection, a document-server version publication, a
review activation or sealed review generation, a group or comment batch the
mirror adopted and the room refused) makes the next rehearsal reseed the
mirror from the room's exact replica checkpoint and review session
checkpoint. Requests use a 4-byte big-endian length
and one JSON value each way. Requests are at most 256 MiB, because a seed
carries the whole checkpoint. Replies are at most 1 MiB and hold the mirror's
causal version.

The mirror cannot open the retained original archive, so for an archive
comparison the relay reads it. The relay finds the original by the
`X-Breditor-Archive` digest among the room's retained originals, reads its
exact bytes outside the room lock, and checks them against the retained file's
pin. The bytes then follow the JSON request as a second frame. The mirror
checks them against the pinned size and SHA-256 again and opens no file. An
original over 128 MiB (`MAX_MIRRORED_ARCHIVE_BYTES`) is refused with
`400 invalid_request` before any mirror work, even when the relay would have
accepted it in-process. The mirror holds the original and its restored
histories next to the room's replica, under the same 768 MiB heap cap.

Cost: one extra process per active room, and the room's replica held twice.
Each rehearsed edit adds a second native preparation and one pipe round trip.
Each reseed restores the room's replica in the worker. Each isolated room load
replays its log twice. Each presence frame adds one pipe round trip. Each
comment frame adds a second native review preparation, and each reseed of a
reviewed room also restores its review session. Each recovered-discussion
publication on an isolated recovered segment router reads the original into
relay memory (at most 128 MiB, and at most two publications at once), sends it
over the pipe, and restores it a second time in the mirror. The room lock is
held while the mirror restores and compares, bounded by the deadline; the
relay's own restore of the original still runs outside that lock. Edit
isolation is opt-in, so the default latency and
cold-start budgets are unchanged.

With `edits` the workers report adds `"edits": true` to `isolation` and an
`edits` object summed over the loaded rooms:
`{ "rehearsed": N, "seeded": N, "timedOut": N, "failed": N }`. A mirror that
crashes, is killed at its heap cap or misses the deadline while rehearsing a
request is also charged to the requesting principal's tenant `workerFailures`
bucket, like the one-shot creation and injection workers. Once the bucket is
empty, every rehearsed request of that tenant is refused before any mirror
work (see [Tenant quotas](#tenant-quotas)); other requests, and other tenants,
are unaffected. A mirror that cannot start, a mirror that crashes or misses
the deadline while it is seeded with the room's replica (a fresh worker's
first exchange, or a reseed of an out-of-step one), and a failed load replay
at `DocumentServer::open` are counted only, and the request is refused as
before: the first two are the host's or engine's failure on room state the
relay already admitted, not on the caller's request, and the third has no
requesting principal. The tenant
message rate still applies to every rehearsed WebSocket request, because it
is checked before dispatch.

The single-room `serve` command has the same option as `--isolated-edits`
(optionally `--edit-deadline-millis 100…10000`, default 10 s). It opens the
room only after its mirror replays the whole log, rehearses the same WebSocket
requests and its HTTP version and recovered-discussion publications, and
reports `edit-worker-stats` at shutdown. Embedding hosts use
`IsolatedEdits::open` with `router_with_isolated_edits` or
`router_with_asset_retention_and_isolated_edits`. A restored recovered segment
room opts in with `RecoveredRelaySegmentRoom::with_isolated_edits(executable,
deadline)` before it is served or its handover is committed or resumed. Its
mirror starts from the restored room's replica at the first rehearsal, because
the restore itself runs before isolation attaches. It rehearses the same requests
and the archive comparison above; `ServerBackupHandle::edit_worker_stats`
reports its counters. These single-room routers have no tenants, so a failed
rehearsal is counted but not charged to a `workerFailures` bucket.

These WebSocket requests are not rehearsed, because none of them passes
untrusted bytes to a native decoder:

- `authenticate`, `register`, `resume`, `registerObserver`, `resumeObserver`, `reviewRegister`, `reviewResume`, `reviewRegisterObserver` and `reviewResumeObserver`: credentials are compared by hash and leases are allocated by the relay;
- `sync`, `clock`, `reviewSync`, `reviewClock`, `reviewCursorProof` and the suggestion and revision reads, pages, packets and successors: they encode the room's own state, and their cursors and identifiers are typed JSON fields with bounds;
- `grant`, `reviewGrant` and `suggestionGrant`: a principal and a closed role;
- `rootSetManifestEnable`, `rootSetManifestRead` and `rootSetManifestApply`: closed typed operations checked against the manifest, with no native document decode;
- `suggestionDecide`: a reject has no document effect, and an accept applies a packet the relay already admitted, which the mirror rehearsed at publication or at load.

**Not isolated**: the relay's own native decode after a rehearsal survives.
The mirror bounds crashes, hangs and memory exhaustion in the decoders. It
does not bound a memory-corruption exploit that behaves the same in the
parent. Also not isolated:

- applying an accepted suggestion's effect and an admitted injection to the room replica and the service writer's state;
- a recovered-discussion packet's comparison with the retained original archive on a recovered segment router that did not opt in with `with_isolated_edits`. Routers opened with `IsolatedEdits` hold no retained custody, so after the packet rehearsal they refuse the publication with `400 invalid_request`, as in-process routers without custody do;
- restoring a recovered segment room from its backup, which runs before its mirror exists;
- the single-room version catalog descriptor, list and packet download and the recovered-discussion discover and file reads, which return the room's own stored bytes;
- version list and get, service-access and dead-letter bodies (tiny closed schemas) and webhook delivery;
- the parent's envelope parse, which is plain serde over a bounded body.

Without `edits`, journal replay, WebSocket admission, single-room version and recovered-discussion publication, restore previews and version restore run in-process only.

## Tests

`experiments/relay/tests/document_server_api.rs` (feature `server`):
authentication/authorization/limit refusals; canonical snapshots; HTML and
Markdown export of a standard V4 room (exact content, contract, losses and
revision, equal to the library result; stranger, missing room, unknown format,
unauthenticated and revoked-reader refusals); injection
converging with a real WebSocket client replica (which also submits its own
concurrent edit), stale refusal and no double-apply on retry, Undo isolation;
service-writer resume across restart, revocation, invalid native intent;
member listing and owner-only role changes, with denial for readers, editors
and non-members, owner-role and validation refusals, and a revoked account's
open socket refused and closed;
signed, debounced, retried and logged webhooks to a local receiver, a dead
endpoint abandoned without blocking, comment created/resolved through the
native review lane, and archival. A restart test resumes a pending delivery
after the first process stops. The same id, body bytes and next attempt number
reach a receiver at a moved URL. The test also dead-letters an unreachable
endpoint and exercises administrator-only, bounded paging, retry and discard. Unit
tests cover configuration parsing, URL validation, HMAC (RFC 4231 vectors), the
version catalog API (`src/server/documents/version_api_tests.rs`: owner-only
catalog enabling, server-side publication with stale/label/disabled refusals,
a restore preview that leaves the revision, document, catalog and audit log
unchanged and predicts the restore, and automatic snapshots by change count and
by time, debounced, refused without a catalog), and
the outbox (`src/server/documents/outbox/tests.rs`). Those tests cover a crash
between append and send, a crash after send before the result is recorded
(repeat with the same id), restart resumption, the exact backoff schedule with
injected time and jitter, attempt- and age-bounded dead letters,
administrator retry and discard across reopen, dead-letter paging without
repeats or skips across a discard, removed endpoints, head-of-line
ordering, capacity and byte overflow, compaction bounds, torn-tail truncation,
corruption refusal, the single-owner lock and memory mode.

Versions (same file): list/get over real catalog publications (disabled
catalog, frozen `limit`-bounded pages with a mid-pagination publication,
`limit`/cursor bounds, exact version document, unknown and malformed IDs,
identical denials for strangers and unauthenticated callers, Reader access);
restore against a real WebSocket client (its concurrent edit makes the
restore's base stale → `409`, then a restore at the current revision appends
to the log without changing earlier bytes, the client converges, keeps
editing on the fresh identities and has no restore in its Undo; retry is
stale), Reader/stranger/unknown-version denials, unknown version and room,
invalid body, revoked service access, and the exact audit record sequence with
injected timestamps. Further tests cover restore disabled by default, the
no-op `unchanged` path (nothing appended), over-long IDs and invalid room
names (not audited), denied records without the caller's base, digest-bounded
revisions, a 70-block version refused all-or-nothing with the service writer
still usable, and a restore held past the handler deadline by another room
transaction (`503`, then admitted later, notified to a connected client and
audited as `started`/`restored`), and a timed-out restore keeping the only
operation slot (`503 busy` for other calls) until its transaction ends.
`src/server/documents/restore_tests.rs` drives restores through the router
with the transaction failing at a chosen stage (test-only fault injection
standing in for a post-check): before the closure's work and before or after
the terminal record, for stale and applied restores, asserting `failed` versus
`uncertain` responses and the exact audit sequence, plus the unchanged path
refused without the service principal's Editor grant.
`src/server/documents/audit.rs` unit-tests line framing, 0600 mode, torn-tail
sealing on reopen (including tails longer than the scan chunk), value
bounding, corruption detection and rotation (no overwrite, no lost record).

Tenant quotas (same file, `tenant_*` tests and
`without_tenants_nothing_is_enforced_beyond_the_global_limits`): group-shared
room quota with an unlisted principal as its own tenant, archival freeing a
slot, usage and administrator listings and refusal counters; the byte quota
refusing injection, creation, asset upload, restore, service-access grants and
socket registration, submission, review submission and suggestion publication
once the measured size reaches it (socket reads still served); the connection
quota refusing a group's third socket and releasing a slot on close; the
request rate returning `429` with `Retry-After` for REST, socket opens and asset
uploads, and recovering on an injected clock; no `tenants` block allowing 70
rooms for one principal and 700 calls on a frozen clock; configuration
validation. `src/server/documents/quotas.rs` unit-tests configuration merging
and rejection, bucket refill, service-principal exemption, unenforced mode,
reservation release ordering (a failed or stale reservation never removes
another caller's record; unknown rooms fail closed) and bounded LRU eviction.

Isolated decode (same file, `isolat*`, `a_hanging_worker_*`, `crashing_*`):
the same creation, refusal, injection, snapshot and asset-upload sequence
against an in-process server and an isolated one using the real relay binary,
with identical status, `no-store` header and body for every response and the
expected worker counters; strict `isolation` configuration and the absolute
executable requirement; a hanging stub worker killed at the deadline (`503`,
no room file, no applied injection, both children reaped); crashing,
non-zero-exit, garbage, oversized and unknown-code stub workers (`503` while the
parent keeps serving, counted as `failed`); with `concurrentOperations: 1` two
concurrent uploads against a hanging raster stub never have more than one live
child; a create answered `503` by a crashing worker leaves the name free, so
the retry through the real worker is `201`. A missing configured document
worker also leaves the tenant reservation and operation slot free, and a
retry on the same server succeeds once its trusted worker is available.
`tests/serve_cli.rs` runs
`serve-documents` with `isolation.decode`, so the binary re-executes itself as
the worker for an admitted and a refused creation. The separate built-in
worker limit test checks the heap cap on every Unix, and the Linux
address-space cap and process confinement. A worker-limit test runs a
child per setting (unset, `1`, `0`, and two invalid values) and checks on macOS
and Linux that a confined worker (Linux unset or `1`, macOS `1`) cannot open,
create or list files, connect to or bind sockets, or start a process, that `0`
(and macOS unset) leaves the worker unconfined, and that any other value is
refused. Unit tests check the default per platform, that an injected sandbox
failure is refused with exit status 78 and never falls back to running
unconfined, and the `--public` policy. A `tests/serve_cli.rs` test runs the
real `raster-worker-v1` unset, with `1` and with `0`, checks the 78 refusal for
invalid values and that `serve --public` refuses `0`, and a supervisor unit
test checks that the variable is the only one a worker inherits. The relay's worker, isolation, upload and abuse suites also pass on
macOS with the opt-in set. Linux PR CI runs them with the seccomp filter,
which is on by default (the variable unset); the `relay-macos-sandbox.yml` workflow runs the worker-limit,
supervisor, recovered-discussion mirror, sandboxed raster-worker and real-IPv6
tests on a macOS runner with `BREDITOR_RELAY_WORKER_SANDBOX=1` nightly and on
manual dispatch. It is not a pull request check, because hosted macOS runner
capacity is unreliable (owner decision 2026-12-23).

Isolated edits (same file, `isolated_edits_*`, `a_failed_or_hanging_mirror_*`,
`an_unavailable_mirror_*`, `edit_isolation_requires_*`):

- The same edit, duplicate, garbage-group, injection, version-publication, second-edit, restore-preview, restore and third-edit sequence runs against an in-process server and an edit-isolated one using the real relay binary, with identical outcomes and final text.
- The counters show seven rehearsals and the reseeds.
- After a restart the mirror replays every durable record, not only the seed and the five writer groups, and the room's snapshot is unchanged.
- The next edit needs no reseed.
- An exiting or hanging mirror stub refuses the room load within the deadline without changing the log. The same directory then opens without edit isolation.
- On a fresh server the same stubs refuse a WebSocket edit and a restore preview with `storage_unavailable` and leave the room unchanged.

Single-room isolated edits
([`tests/edit_isolation.rs`](../experiments/relay/tests/edit_isolation.rs)):

- Valid and malformed submissions, document presence frames, proposals, a repeated proposal, revisions, comment frames (new, repeated and malformed), HTTP version packets (new, repeated and malformed) and recovered-discussion packets get the same answers from an in-process `serve` router and an edit-isolated one. The documents, suggestion and revision identities match.
- The mirror replays the seed, the suggestion, revision, review and version activations and both registrations at load, then rehearses all 18 requests without a reseed: the admitted comment batch keeps its review session in step.
- After a restart it replays every record, including the suggestion, revision, comment and version records, and the log is unchanged.
- An exiting or hanging mirror stub refuses the open within the deadline and leaves the log untouched. A relative worker path is refused.
- With the real worker, a mirror killed with `SIGKILL` or stopped with `SIGSTOP` refuses the next submission, presence frame, proposal, revision or comment frame with `invalid_request`, and the next HTTP version or recovered-discussion publication with `400 invalid_request`. The log and the snapshot stay unchanged, and the failure or timeout counter grows. The next request reseeds a fresh mirror.
- `edits` without `decode` is refused.

Recovered-discussion archive comparison
([`src/server/edit_isolation/tests.rs`](../experiments/relay/src/server/edit_isolation/tests.rs),
with the real worker; the HTTP fixtures need client-built participant archives,
so these call the rehearsal entry point the publication handler uses, on a
log-generation room):

- The real mirror reads the original's bytes as the second frame, refuses a non-archive original, a digest mismatch and an empty original itself, and stays in frame and in step: the next ordinary rehearsal uses the same mirror with no reseed. The relay's own operation runs after each rehearsal.
- A mirror killed with `SIGKILL` or stopped with `SIGSTOP` refuses the comparison before the relay compares anything. The room version is unchanged, the failure or timeout counter grows, and each failure is charged to the requesting principal. The next comparison starts a fresh mirror.
- An original one byte over 128 MiB is refused before any worker starts. One at the budget goes to the worker as usual.

A successful publication through an isolated mirror needs a participant archive
written by the TypeScript SDK, so it has no native test. `node
scripts/check-writable-relay-segment.mjs <relay_segment_functional>
--participant-isolated-relay-discussion` covers it: it runs the
`--participant-relay-discussion` workflow from source twice, first in-process
and then with the resumed router opted into isolated edits, with the fixture
executable as its own `room-mirror-v1` worker. The isolated run requires at
least 13 mirror rehearsals for the eight refused publications and the accepted
one, with no failed or timed-out mirror. The two reports must be equal except
for the isolation flag and the mirror counter, including every refusal, the
catalog entry's thread, author and log sequence, the cold-restart read-back and
the carried backups. The fixture's mirror runs the relay's mirror code without
the relay executable's process limits and system-call filter, so this checks
answers, not confinement. Candidate qualification runs it as
`portable-relay-isolated-discussion`.
[Built-in worker tests](../experiments/relay/src/worker_limits.rs)

Identity adapters (`experiments/relay/tests/identity_adapters.rs`): the same
server behind the OIDC/JWT adapter, with every identity error class, role
denial on every endpoint above, mid-session revocation and key rotation; see
[Identity adapters](IDENTITY_ADAPTERS.md#tests).

## Review-aware export

`GET /documents/v1/rooms/{room}/review-export` (off unless the configuration
sets `"review": { "export": true }`; Reader access) answers

```json
{ "format": "breditor/relay-review-export", "formatVersion": 1, "room": "...",
  "revision": "...", "document": <accepted Document V2>,
  "suggestions": [ { "id": "sha256:...", "title": "...", "author": "alice",
    "createdAtMs": "...", "publishedSequence": "...",
    "status": "pending" | "accepted" | "rejected",
    "decision": { "principal": "bob", "sequence": "..." } | null,
    "proposed": <the proposal's immutable native intent> } ] }
```

The accepted-only export remains `GET /documents/v1/rooms/{room}` (and
`?format=html|markdown`): it contains accepted content only. The review export
adds each proposal in publication order with its authenticated author, title,
host time, state and deciding account; `proposed` is the intent exactly as
published. It contains no writer credentials, leases, tokens, client outboxes
or queued mutation packets, none of which exist in the room's suggestion state.
A room without a suggestion lane exports an empty list.

## Not done

Identity-provider integration is limited to the reference OIDC/JWT adapter
with a host-supplied JWKS ([Identity adapters](IDENTITY_ADAPTERS.md#not-done)
lists its gaps). No public SDK route or browser run for the internal versions
panel, no automatic
catalog pruning, an audit-log read or rotation
endpoint (rotation is the host-side `rotate_version_audit_log` call), bulk import/export, DOCX/EPUB/email export, HTML/Markdown import over this API, outbound TLS, or per-room injection idempotency keys beyond the stale-revision rule.
The agent tool contract itself is client-side ([AI agent tools](AI_AGENT_TOOLS.md)); the server adds agent proposals and audited injection.
