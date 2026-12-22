# Relay log rotation and asset retention

The reference relay (`experiments/relay`) now has two opt-in operational
controls:

- a bounded, rotating operational event log;
- an explicit sweep that removes stored rasters no recoverable state still
  references.

Both are off unless a `breditor/relay-operations` configuration names them.
The sweep stays in report-only mode unless the configuration selects `delete`.

## What the relay writes today

| Path | Kind | Bound | Rotated or compacted? |
| --- | --- | --- | --- |
| `LOG` (original room) | Hash-chained write-ahead log. It is the authority for accepted history, accounts and receipts. | 4,096 records and 256 MiB per file, 20 MiB per record | Never. Cold open replays it from sequence zero. |
| Generation layout (opt-in API, [SERVER_LOG_GENERATIONS.md](SERVER_LOG_GENERATIONS.md)) | Sealed WALs, manifests, a head, intents | 64 WALs and 512 MiB in total | Rotated only at seal points (`rotate_log_generation` or a full active file). Sealed files are kept. |
| `LOG.assets/` | `.lock`, `store.json`, immutable `<hex>.asset` records, transient `.pending-*` stages | 1,024 assets and 256 MiB per room | Until now nothing was ever removed. The new sweep is the only remover. |
| Backups and handover archives | Data the host persists itself | Existing archive limits | They are self-contained: each holds its raster bytes, including unreferenced ones. |
| Standard output | JSON lines (`listening`, `raster-worker-stats`) | One line per event | The relay writes no diagnostic log files of its own. |

### Why the durability logs are not rotated

The WAL and the generation files are not diagnostic logs. Every complete record
is a replay input for cold recovery. Every sealed generation is referenced by
an immutable manifest digest, and backups, handovers and native history
boundaries pin it. Size-based rotation would delete accepted history that
recovery still needs. It would also break the hash chain and the global event
positions that clients' durable receipts name.

The existing bounded seal points remain the only retention points for these
files:

- a single-file room stops accepting writes at its record and byte limits;
- the generation layout rotates at seals within its 64-file and 512 MiB
  budget;
- moving to a fresh room goes through the existing sealed handover or
  generation migration. That captures a verified archive, and the host
  persists it before it retires the old files.

A copied portable recovery chain can omit verified predecessor WALs.
Its independently pinned ancestry proofs retain the original cut and packet
history, and the terminal checkpoint restores the room state. The portable
cut still carries the terminal WAL. An ordinary generation directory requires
its selected sealed WALs for cold reopen. Keep those files available, including
any packed or offloaded copies. [Portable predecessor compaction](SERVER_LOG_GENERATIONS.md#retire-redundant-predecessor-checkpoints)

The operational event log bounds diagnostic output, including periodic sweep
reports that would otherwise accumulate in standard-output captures.

## Operations configuration

```json
{
  "format": "breditor/relay-operations",
  "formatVersion": 1,
  "eventLog": { "path": "/var/lib/relay/events.log", "maxFileBytes": 16777216, "maxFiles": 8 },
  "assetRetention": {
    "mode": "report",
    "graceSeconds": 2592000,
    "intervalSeconds": 86400,
    "maxDeletionsPerSweep": 256,
    "pinnedAssets": []
  },
  "limits": { "connectionsPerAddress": 256, "socketByteBurst": 16777216 }
}
```

`limits` (single-room `serve` only) takes the per-address and per-socket keys
of the document API's `limits`, with the same defaults and ranges
(`connectionsPerAddress`, `requestHeadTimeoutMillis`, `authFailuresPerMinute`,
`authFailureBurst`, `ipv6PrefixLength`, `tlsHandshakesPerAddress`,
`tlsHandshakeTimeoutMillis`, `socketBytesPerMinute`, `socketByteBurst`,
`socketPingsPerMinute`, `socketPingBurst`); see
[Connection and address limits](DOCUMENT_SERVER_API.md#connection-and-address-limits).
The limits apply with their defaults when `limits` is absent. `serve` writes
an `address-limits` event with the aggregate report when it stops.
`serve-documents` refuses `limits` here: its limits come from the document API
configuration.

```text
breditor-collab-relay serve LOG AUTH_JSON 127.0.0.1:PORT [--isolated-raster] [--operations OPERATIONS_JSON]
breditor-collab-relay serve-documents ROOMS_DIR AUTH_JSON DOCUMENT_API_JSON 127.0.0.1:PORT [--operations OPERATIONS_JSON]
breditor-collab-relay asset-retention-report LOG [OPERATIONS_JSON]
```

Unknown fields, other formats or versions and out-of-range values are refused
before the room opens. The defaults are:

| Setting | Default | Accepted range | Reason |
| --- | --- | --- | --- |
| `eventLog` | absent: standard output only | | Keeps the existing behavior. |
| `maxFileBytes` | 16 MiB | 4 KiB to 1 GiB | |
| `maxFiles` | 8, so at most 128 MiB on disk | 1 to 64 | Includes the active file. |
| `assetRetention` | absent: no sweep, nothing is ever removed | | Removal is irreversible. It must be an explicit host decision. |
| `mode` | `report` | `report` or `delete` | Operators can read a sweep report before they enable removal. |
| `graceSeconds` | 30 days | at least 1 hour | Covers clients that hold uploaded but unpublished image references offline. The 1-hour floor is far above the 60-second upload body deadline plus the 15-second raster worker deadline. |
| `intervalSeconds` | 1 day | at least 60 seconds | Each sweep reads the whole room log (up to 256 MiB) under the room lock, so sweeps should be rare. The first sweep runs one interval after startup, never at boot. |
| `maxDeletionsPerSweep` | 256 | 1 to 1,024 | Limits the work and the blast radius of a single sweep. |
| `pinnedAssets` | none | at most 1,024 canonical `sha256:` keys | Lets the host keep rasters it knows an external holder still needs. |

## Event log rotation

`event_log::RotatingEventLog` writes one JSON object per line to `PATH`.
Rotation happens before a line that would push `PATH` past `maxFileBytes`. The
steps, in order:

1. Remove `PATH.(maxFiles-1)`.
2. Rename `PATH.(n)` to `PATH.(n+1)`, starting with the highest `n`.
3. Rename `PATH` to `PATH.1`.
4. Sync the directory.
5. Create a new `PATH` with mode 0600 and sync the directory again.

Every rename is atomic. A crash at any step leaves each line in exactly one
file, never more than `maxFiles` files, and no file over the size bound. Reopen
continues the existing active file, or creates it if a crash came between
steps 3 and 5. Reopen also removes higher-numbered siblings that a larger
earlier `maxFiles` left behind. It stops at the first gap, so unrelated names
are never touched.

Each appended line is synced (`sync_data`) before `append` returns, the same
policy the relay uses for durable data. Event volume is a few lines per day,
so the cost is negligible. A failed append writes `event-log-failed` to
standard error and falls back to standard output.

The CLI refuses an event log path that equals the room log or lies inside
`LOG.assets`. The `listening` line always goes to standard output as well,
because launchers parse it.
The document server requires its operational log outside `ROOMS_DIR`, where
rotation cannot collide with existing or future rooms, archives or delivery
state.

## Asset retention

### What counts as referenced

`server::sweep_unreferenced_room_assets` uses the complete native inventory for
the held storage family. It reads the original log, the physical generation
archive, or a linked segment's verified predecessors and current suffix. See
[RETAINED_ASSET_REFERENCES.md](RETAINED_ASSET_REFERENCES.md). The inventory covers:

- native causal history, including deleted images, losing contributions,
  undone births and Redo branches;
- server effect history;
- every complete retained packet in the log: versions, proposals, committed
  revisions and abandoned revision preparations.

An asset stays retained while any causal history, effect, or complete packet
holds a reference to it. A candidate might be a raster that was uploaded and
never inserted.

The sweep refuses (`refusal` is set, nothing is removed) when:

- the inventory is `Pending`, because a retained packet's dependencies are
  unresolved (`referencesPending`);
- an opaque native asset ID has no current canonical mapping from the host's
  `ServerRecoveryAssetProvider` (`unresolvedReference`). The CLI uses
  `ContentAddressedServerAssets`, so any opaque reference refuses. Canonical
  `sha256:` IDs are never remapped, as in the recovery readers.

An error is returned for a mismatched store binding, an uncertain log, an
incomplete or changed physical archive, or an invalid policy.

A stored asset is a candidate only when all of these hold:

- it is not in the retained set;
- it is neither pinned by policy nor required to reopen an approved restore;
- it is a complete `<hex>.asset` file, never a `.pending-*` stage;
- its last admission is at least `graceSeconds` before the sweep's `now`.

An unknown or future modification time counts as fresh. Candidates are
processed in canonical key order, so the same inputs always give the same
plan.

### In-flight uploads and duplicate re-uploads

A fresh upload's file time is the time its bytes were written. A
retention-enabled host refreshes and syncs that time before returning a
duplicate upload receipt. An old orphan re-uploaded through that host receives
a full grace period. Use `server::router_with_asset_retention` for the
ordinary router or `server::router_with_log_generation_backups_and_asset_retention`
for a generation room served under a deployment lease. The latter returns a
backup handle and a retention handle for the same room and raster owners.

For a linked room, call `RecoveredRelaySegmentRoom::with_asset_retention`
before activation or `resume_handover`. Get the sweep capability from
`ServerBackupHandle::asset_retention` after activation. A configuration that
already has a serving lease can obtain the same handle through
`RecoveredRelaySegmentRoom::into_serving_router_with_backups`, subject to the
ordinary authorization and handover requirements for that path.

The linked room protects every raster from its approved backup and every
client raster selected during restore. These files are required for exact
cold reopen. They count as pinned when they are outside the native reference
set. A sweep can reclaim later uploads that remain unreferenced and whose
admission grace has elapsed. Cold reopen restores the protection from the
same backup and client selection. Enable admission recording before serving
each reopened instance.

For a continued raster store, call `ContinuedAssetStore::with_asset_retention`
before building the fenced router, or use
`RecoveredContinuedRasterRoom::with_asset_retention` before activation.
`ContinuedRasterRoomBackupFiles::restart_activated_room_with_asset_retention`
enables recording when bringing an approved room back online. Obtain the
sweep capability from `ContinuedAssetServerHandle::asset_retention`.

For this storage family the report counts the active raster generation.
Immutable generations satisfy their references and remain available.
The active records and staged client rasters needed to reopen the approved
restore are pinned. If the restore rolled the previously active generation
into an immutable archive, its records are already protected there.

The document-server CLI uses the same policy for each live room and includes
`room` in its operational reports. The first pass starts after one interval.
Each pass visits live rooms in name order, and new rooms participate from the
next pass. Room archival drains admitted sweeps before retiring that room.

An upload received by a previous host without admission recording may have an
older file time. Before enabling deletion on such a store, serve and record
admissions for a full grace period or otherwise verify the last admission
time of each candidate.

Restoring a store from a backup writes every asset file anew, so a restore
resets the grace period for all restored rasters. This is deliberately
conservative: nothing restored becomes removable until a full grace period has
passed.

The grace period trusts file modification times. Copying a store with a tool
that preserves them, such as `rsync -a` or `cp -p`, carries old times across,
so freshly migrated orphans can be removable on the first sweep. After
migrating or copying a store, run a report-mode sweep (or
`asset-retention-report`) and check the candidates before you enable or keep
`delete`.

### Concurrency and lock order

A live sweep runs inside the room's serialized transaction. It takes the room
lock first, then the raster store lock, the same order as backup capture and
uploads. The reference read, the plan and every removal happen without
releasing either lock, so no upload, edit, version publication or capture can
interleave.

An upload decodes outside the lock and publishes under it. If a sweep removes
the same bytes in between, the upload simply recreates a fresh file. Another
process cannot sweep a live store, because the exclusive `.lock` refuses a
second owner.

### Crash safety

Each removal is one `unlink` of a file outside the retained set. The directory
is synced once after the batch. The owner is fenced (`NeedsRecovery`) from the
first removal until that sync succeeds. A crash or error after any prefix
leaves a valid store that cold reopen accepts, with every retained file intact.
Some unsynced unlinks may reappear after a power loss, and that is harmless.
Rerunning the sweep removes the rest in the same order. Immediately before each
unlink, the sweep checks the file's admission time again.

### Report and dry run

Each sweep returns a `breditor/relay-asset-retention` V1 report with these
fields:

- `mode` and `nowUnixSeconds`;
- `refusal`;
- counts of stored, referenced, missing, pinned and within-grace assets;
- `candidates`, each with `asset`, `bytes` and `ageSeconds`;
- `deleted` and `deletedBytes`;
- `deferred`, the candidates left for a later sweep by the deletion ceiling.

The live CLI writes it as an `asset-retention` event, or
`asset-retention-failed` with the error text.

`asset-retention-report LOG [OPERATIONS_JSON]` is an offline dry run for a
stopped relay. It always forces `delete` off. A duplicate re-upload made
before the last shutdown is visible only through file times, so a live,
retention-enabled host is the only remover. As with `serve`, opening the room
recovers an incomplete log tail, and opening the store removes recognized
uncommitted stages.

### Publishing offline image edits after the grace period

A retention-enabled host checks the content-addressed image bindings written
in each new WebSocket author group before appending it. Unpublished bytes can
expire while a client is offline. The host checks under the same room lock as
the sweep and leaves the group's history and receipt unchanged if bytes are
missing. Earlier history and dependencies are outside this per-group read.

Pass `assetRecovery: assets` to `SharedRelaySync`, using the same
`SharedRelayAssets` instance that borrows your `RichAssetStore`, and supply
`persistLocal`. The host advertises `assetPublicationV1` after authenticating
with the existing `assets` capability. The client verifies that each requested
hash belongs to the exact local group, uploads from its durable cache, and
retries the same group once. The prior local upload receipt remains intact.
When local bytes are missing, cancelled, or failed, the pending edit stays in
the local journal for a later connection. A client using the original submit
request can upload the required bytes before retrying.

Document API injection checks the same native author group before committing
the batch. It returns the missing content IDs and current revision so the
caller can re-upload those bytes and retry.
[Document API injection](DOCUMENT_SERVER_API.md#server-side-content-injection)

### Publishing versions and suggestions

A retention-enabled relay verifies the content-addressed dependencies of a
new version, suggestion or suggestion revision before appending the packet.
The revision check includes both original and replacement proposals. An
Accept also checks its staged document edit, including proposals stored
before retention was enabled. Missing rasters leave the packet, revision
pair or decision uncommitted. Exact retries of already accepted work return
the original receipt.

The metadata endpoints report `group_rejected` with reason
`asset_bytes_required` and the required `assets` IDs. Version HTTP publication
returns status `409`. The SDK surfaces `SharedRelayError` with code
`asset_bytes_required` and `requiredAssets`. Match those IDs to the packet
or edit the caller intends to publish, then use its room asset provider to
upload the retained bytes and retry the original request.
`RichAssetStore.uploadForPublication(asset, assets.uploader, signal)`
can re-upload a locally retained asset that already has an upload receipt.
Opaque host asset IDs use the surrounding host's mapping policy.

### Handover after capture

A backup taken before a sweep stays complete because it holds its own bytes.
A later `seal_for_handover` that expects the pre-sweep cut refuses as a changed
cut and must be captured again. The generation retention router and backup
handle use the same serving lease.

## Evidence

- `experiments/relay/src/event_log.rs`: rotation bounds and order, reopen and
  sibling trimming, interrupted rotation without loss or duplication, and
  single-file and invalid inputs.
- `experiments/relay/src/server/asset_retention/tests.rs`: real rooms, rasters
  and native histories:
  - deleted-image history, pins and fresh uploads are kept, and only old
    unreferenced rasters go;
  - the dry run changes nothing, the ceiling defers candidates, and cold reopen
    is idempotent;
  - unmapped opaque references refuse;
  - an injected crash mid-sweep keeps every reference after cold reopen,
    removes exactly the canonical prefix, and a rerun finishes the same plan;
  - a duplicate re-upload refreshes the admission time only when retention
    records it;
  - live sweeps racing concurrent uploads and duplicate re-uploads never
    remove an acknowledged or referenced raster;
  - after an actual sweep expires an upload, the live HTTP and WebSocket
    test verifies that only an exact re-upload lets the blocked group commit.
- `experiments/relay/src/server/asset_retention/tests/metadata_publication.rs`
  checks version, proposal, revision and Accept admission. It verifies
  unchanged WAL bytes on refusal and the original receipts on retry.
- `experiments/editor-browser/shared-structural-network.spec.mjs` reopens an
  installed SDK browser's saved edit against the corresponding on-disk
  expiry condition and checks one re-upload and rendering on a second peer.
- `experiments/relay/src/server/operations_configuration.rs`: defaults and
  bounds.
- `experiments/relay/tests/serve_cli.rs`: the built binary. It checks:
  - original `serve LOG AUTH ADDR` and `--isolated-raster` still start, answer
    `/health` and exit cleanly on SIGINT;
  - `--operations` works in either flag order and writes the event log;
  - bad and duplicate flags and an event log inside `LOG.assets` are refused;
  - `asset-retention-report` is always a dry run.
