# Joined server room recovery

The Rust reference relay can capture one serialized server log and raster-store
cut, then restore both through one inactive recovery directory and a durable
completion record. A private live-host handle takes the same room-then-assets
locks as ordinary transactions. This coordinates the two server components; it
does not capture client journals, offline queues or current account/provider
authority. The separate owner-authenticated
[participant inventory](ROOM_PARTICIPANT_INVENTORY.md) can be captured at the same
server cut without changing this archive's format.

## Capture through the actual host

```rust
use breditor_collab_relay::server::router_with_server_backups;

let (router, backups) = router_with_server_backups(room, authentication, assets)?;
// Serve router using the ordinary explicitly configured host.
let archive = backups.capture().await?;
let selected = archive.info().identity; // Retain independently in trusted host configuration.
let file = archive.to_bytes()?;
```

`ServerBackupHandle` is an explicit private host capability, not an account or
browser API. No backup or restore HTTP route is registered. Captures include
private accepted/deleted history, permission metadata, credential digests and all
complete raster files, including unreferenced retained images. Keep the handle
and files under the host's backup access and retention policy. Files are not
encrypted.

Capture runs blocking reads and native image admission off async I/O threads.
Both existing native owners remain locked through the synchronous capture; no
ordinary host transaction can publish between its log and raster snapshots.
Capture neither flushes clients nor acknowledges an operation or upload. A later
transaction does not rewrite the returned archive. Dropping the capture future
does not cancel already running blocking work. Drop the router, connections and
every cloned capture handle when stopping the original host: handles retain its
native owners.

Maintenance code that already exclusively owns both native values can instead
call `ServerRoomBackup::capture(&mut room, &mut assets)`. A mismatched room binding,
poisoned storage, unknown/pending files or invalid raster bytes refuses capture.
The underlying [log](SERVER_ROOM_BACKUPS.md) and
[raster](SERVER_ASSET_BACKUPS.md) archives keep their exact original files and
native formats; no new original log event, receipt or storage counter is added.

A document can reference raster bytes absent from this server store. The archive
preserves that server state; it does not prove complete history-wide asset closure.
Participant/provider recovery must resolve missing bytes and mappings before a
host claims whole-room completeness.

## Independently selected server cut

`ServerRoomBackupIdentity` contains the exact `RoomBackupIdentity`, exact
`AssetBackupIdentity` and SHA-256 of the complete joined file. Retain the identity
from a trusted live capture separately from the file. Never select the expected
identity from incoming archive metadata. The room's original seed namespace must
match the raster store's binding. Native log lineage, original profile/transport
and the complete raster inventory remain pinned together.

`ServerRoomBackup::from_bytes` performs bounded closed framing and complete
component admission without filesystem writes. It checks the log's original
record integrity and selected durable cut, plus the exact raster archive and its
full ordinary PNG/JPEG/WebP native decoding. It does not replace later native log
replay. A newly checksummed header naming a false original profile cannot publish
a recovered log or return ready components.

## Prepare and resume an inactive destination

```rust
use breditor_collab_relay::{
    RoomRecoveryPolicy, ServerRoomBackup, ServerRoomRecovery,
};

let archive = ServerRoomBackup::from_bytes(&file)?;
// Fence the original deployment and reacquire current host authority separately.
let attempt = ServerRoomRecovery::begin(
    destination, &archive, &selected, RoomRecoveryPolicy::HostReacquired,
)?;
let progress = attempt.progress(&archive)?;
// Retain destination and selected, then drop if interruption or explicit resumption is needed.
let recovered = attempt.finish(&archive)?;
let (room, assets) = recovered.into_parts();
// Reconcile client recovery/current access, then explicitly supply fresh Authentication to a router.
```

The destination must be an absent directory under an existing host-owned parent.
Existing files, empty or populated directories and live or dangling symlinks are
occupied and never replaced. Ambiguous final path components are refused. The
parent is resolved once, so retargeting its original alias cannot redirect a
retained recovery. Unix creation requests 0700 directories and 0600 files.

`begin` creates and syncs an exclusive lock and immutable `.recovery.json` marker
binding this attempt to the independently selected archive. No component or
service starts. If initial reservation fails before a complete marker exists,
the known directory may remain. Preserve and inspect it; do not manufacture a
marker, delete it or reset it to force a retry. Initial-reservation ambiguity
still requires host recovery handling.

`ServerRoomRecovery::resume` rechecks the same trusted identity, canonical marker,
held lock and closed directory inventory. `progress` checks exact final files and
known staging prefixes without publishing or deleting anything. Its
`completion_record` flag reports an exact physical record, not live currentness,
native replay proof, account permission or activation authority. `finish` must
revalidate and acquire both native owners even when that flag is already true.

## Native completion barrier

The log is copied into an attempt-specific staging file. Exact interrupted byte
prefixes can be appended; divergent data is never truncated. The complete synced
file undergoes ordinary native profile, role, operation, receipt and review-state
replay. Its complete identity must equal the host selection before an absent-only
hard link publishes `room.log`. The locked inode remains owned across publication.
An already-published log must match the selected original bytes before ordinary
open is called, so torn-tail recovery cannot silently shorten a selected backup.

The `assets` child directory then uses the existing explicit resumable raster
restore. It preserves original manifest/record bytes, count and byte budgets.
If the asset phase fails, the exact published log and any raster work remain
retained, with no completion acknowledgement. Resume the same selected attempt;
never overwrite the partial directory or discard its log to retry.

Only after both native components are complete, matched and locked does `finish`
publish and sync `.ready.json`. It removes only its own fully checked staging
files, leaving the immutable selection marker and completion record. The returned
`RecoveredServerRoom` retains the coordinator lock; `into_parts` transfers both
still-locked native components and releases that extra lock. It starts no router,
uploader, client sync or garbage collector.

Drop or failure releases the current handles without deleting the directory or
retained component work. Exact log prefixes, published logs, partial assets,
completed assets, partial completion staging and uncertain completion publication
can all resume. Unknown files, changed selections, bad markers, symlinks,
divergent prefixes and false completion records refuse without cleanup. Concurrent
attempts cannot bypass the held lock. If a service has subsequently edited a
recovered log, the old selected cut refuses rather than overwriting that new work.

Use the explicit [operational storage handoff](OPERATIONAL_SERVER_RECOVERY.md)
before ordinary service mutation when this destination must later reopen as a
continuation of its original source. That separate path pins the original log
prefix and all original rasters while admitting later native operations and
complete assets. It does not change this exact recovery API or grant activation.

## Framing limits and operating scope

The independent `breditor/server-room-backup` version-one file starts with the
17 bytes `BREDITOR-SERVER1\n`, a four-byte big-endian header length and a 32-byte
SHA-256 of the canonical closed JSON header. Its fixed prefix is 53 bytes. The
header is at most 64 KiB and pins both component identities and their exact
body-relative byte ranges and SHA-256 values. The original log archive comes
first, followed by the original complete raster archive, with no gaps, omitted
components, overlaps or trailing data.

`MAX_SERVER_ROOM_BACKUP_BYTES` adds only this prefix/header to the existing
component archive ceilings. It does not increase original journal, log, raster,
record or asset-count limits. Capture/admission use bounded in-memory copies and
in-process native codecs; the refusal ceilings are not an approved server memory
or latency envelope. Recovery requires local filesystem locks, absent-only hard
links and file/directory sync semantics. Functional interrupted-copy tests do not
qualify power-loss durability or other platforms/filesystems.

## Remaining room coordination

The completion barrier covers these two server stores, not every participant's
native history, selected packet stores, pending upload state, relay registrations,
extension assets or current provider mappings. Those still need authenticated
participant inventory, a trusted host recovery catalog and resumable client/server
activation. A host must reconcile current accounts and roles before exposing
historical permissions. Old connection leases remain absent; authenticated clients
resume explicitly. Restoring server files does not grant an old account token or
reacquire cross-device writer authority.

The approved cross-generation Undo/Redo and outstanding offline-edit bridge
remains required. This archive neither compacts accepted history nor resets it,
and it does not establish V1 readiness. Original router constructors, routes,
authentication format, native data families, ordinary startup and package versions
remain unchanged.

The [joined server checkpoint](archive/qualification/2026-10-19-server-room-recovery.json)
records the frozen native/script/SDK checks, seven interruption cuts, real private
host capture and public recovery with fresh account authentication and future
peer-preserving offline history.

## Hosted recovery qualification

Four authenticated Linux x64 runs on `f715175` cover joined room and raster
backup, resuming interrupted restore, retained client uploads, and disk-backed
browser storage. The portable relay fixture moved a selected backup to a
separate process after stopping the source. Both SDK modes restored queued
work and verified Undo/Redo. Native joined-restore checks also preserved peer
edits during selective Undo. The installed SDK reopened the restored sessions
and raster archives in Chromium, Firefox, and WebKit.
[Hosted storage evidence](archive/qualification/2026-12-05-hosted-storage-restore.json)

## Rehearse on selected filesystems

On Unix, run the joined restore fixture from the pinned candidate checkout under
the target service account. Pre-provision absolute, writable scratch parents on
the target data and backup mounts with the intended ownership and quota policy.
Use dedicated scratch parents whose contents are controlled by the account
running the fixture. Prepare the locked Cargo dependencies before the run.

```sh
BREDITOR_REHEARSAL_DATA_PARENT=/path/to/data-scratch \
BREDITOR_REHEARSAL_BACKUP_PARENT=/path/to/backup-scratch \
cargo test --manifest-path experiments/relay/Cargo.toml --locked --offline --release \
  --features server --test server_room_backups joined_restore_on_selected_filesystems \
  -- --ignored --exact --nocapture
```

The fixture creates and removes only its own private children under the two
parents. It stores the synced archive on the backup filesystem and the trusted
cut pin in a separate file on the data filesystem. It stops the fixture's
source owners, reopens the two files and reserves an inactive destination on the
data filesystem. The unprivileged fixture seeds and syncs a prefix of the second
raster record from its source bytes. It temporarily removes write permission
from that staging file only. Ordinary joined restore publishes the room log and
the first raster durably, then encounters a permission denial when appending to
the seeded prefix. The first raster and the prefix remain intact in the inactive
destination. The fixture restores the original file permissions and resumes the
same selection. It verifies that the published log and first raster retain their
bytes and inodes, and that the same staged inode completes the second raster.
It checks the original durable receipt on retry and three raster formats, replays
an offline edit and verifies selective Undo/Redo preserves a peer's edit.

Save the fixture's version-three JSON receipt with the candidate SHA, executable
hash, scratch mount configuration and service-account/quota settings. The receipt
binds the archive, independent cut pin, previously published room log, raster
records, staged prefix and native completion record by SHA-256. It records the
devices used. Two scratch directories on the same filesystem can validate the
workflow. Use the target mount layout for release evidence.

### Bind the scratch receipt to the selected environment

The local driver runs the same ignored test from a clean candidate checkout
as the intended service account. To prepare its inputs, pass the two scratch
directories, the installed relay and its independently retained SHA-256. The
command builds the locked native fixture offline, verifies the relay digest,
and saves the candidate, account and filesystem selection in a new private
file. Retain that file with the release records before running the test.

```sh
node scripts/check-target-storage-rehearsal.mjs --prepare \
  /path/to/data-scratch /path/to/backup-scratch /path/to/breditor-collab-relay \
  "$RELAY_SHA256" "$EXPECTATIONS_JSON"
```

Give the runner the retained settings and an existing private parent for evidence.

```sh
node scripts/check-target-storage-rehearsal.mjs EXPECTATIONS_JSON EVIDENCE_PARENT
```

Use these JSON keys for the independently retained selections.

- `sourceCommit` is the full commit SHA.
- `account` contains the service account's numeric effective `uid` and `gid`.
- `scratch.data` and `scratch.backup` each contain the canonical absolute `path`,
  `device` from Node's `statSync(path).dev` and `filesystemType` from
  `statfsSync(path).type`. Select two separate directories. They may share a
  device when the intended target uses that layout.
- `relay` and `fixture` each contain the absolute executable `path` and its
  independently retained `sha256`. Use the installed relay and the test binary
  built from the pinned candidate using the Cargo command above with `--no-run`
  in place of the test name and its arguments.

The driver checks the source, both executable files, calling account and both
scratch directories before and after the test. It creates a fresh private
directory for the fixture log, exact V3 receipt and result with their digests.
Retain the expected settings and the printed result SHA-256 separately from the
evidence directory. The result records the installed executable's file identity
and the fixture's execution.

A reviewer can verify a transferred copy without mounting the target filesystems
or running either executable. Use the separately retained settings and result
digest from the original run.

```sh
node scripts/check-target-storage-rehearsal.mjs --verify EXPECTATIONS_JSON EVIDENCE_DIRECTORY RESULT_SHA256
```

Verification checks the selected candidate, account, scratch roots and executable
digests against the result. It checks the retained log and receipt digests and
requires the receipt to match the native test's successful transcript byte for
byte. This evidence covers the filesystem fixture with the selected settings.
The coordinated rehearsal of a running document server (fence, backup, loss,
exact restore before serving and verified client resume) is the
[storage restore rehearsal](STORAGE_RESTORE_REHEARSAL.md); its run on the
deployment target remains with the owner.
[Accepted handover barrier](SERVER_HANDOVER_BARRIER.md) and
[current recovery checks](CONTINUED_SERVER_RECOVERY_STATE.md)

The manual [Storage filesystem rehearsal workflow](../.github/workflows/storage-filesystem-rehearsal.yml)
runs the same ignored fixture on GitHub-hosted Ubuntu 24.04 x64. Once the workflow
is on the default branch, select a ref containing the workflow and fixture. It
checks that runner temp storage and `/dev/shm` have distinct device IDs and
verifies those IDs against the native receipt. The artifact retains the selected
source, locked build, test executable digest, exact native receipt and bounded
native test output. This standalone check earns zero aggregate candidate stages
and covers only the runner's mounted scratch filesystems.

Hosted run `47500991376` attempt 1 passed on `b5e54bf9` with the earlier version-one
receipt. It restored a 14,962-byte joined archive from `/dev/shm` (device `30`) to
runner temp storage (device `64512`) after dropping the reservation before
component copying. The checked-in receipt records the verified ZIP and member
hashes, including the exact native receipt and fixture log.
[Hosted two-device restore evidence](archive/qualification/2026-12-05-hosted-storage-filesystems.json)

Hosted run `47527803256` attempt 1 passed on `f84a3dc4` with the version-two
receipt. It restored a 14,973-byte archive from `/dev/shm` (device `27`) to
runner temp storage (device `66305`). The fixture hit a permission denial during
raster staging after publishing an 11,086-byte room log. The destination had zero
completed rasters and no completion record. Resumption reused the same log
through completion. [Hosted published-log restore evidence](archive/qualification/2026-12-05-hosted-published-log-restore.json)

Hosted run `47543557016` attempt 1 passed on `2804b75d` with the version-three
receipt across runner devices `27` and `2049`. Ordinary restore published the
11,073-byte room log and first 809-byte raster record before an append to the
second raster was denied. After permission was restored, public resume completed
the fixture-seeded 127-byte prefix to 255 bytes on its original inode.
[Hosted raster prefix restore evidence](archive/qualification/2026-12-05-hosted-raster-prefix-restore.json)

For the coordinated release rehearsal, exercise interruption during component
copy and verify the target service fence, routing and current provider authority.

The release storage gate still needs a coordinated rehearsal on the final RC
with the target deployment's data and backup filesystems, ownership, quotas,
and service routing. Retain the approved cut identity independently. Stop and
fence the old owner, resume an interrupted restore at a clean destination, and
verify current authority before serving. Record the exact accepted receipts,
raster bytes, outstanding client edits, and selective Undo/Redo after restore.
