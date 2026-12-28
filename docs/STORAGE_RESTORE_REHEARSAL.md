# Coordinated storage restore rehearsal

This runbook rehearses losing and restoring a document server's rooms directory
(`breditor-collab-relay serve-documents`). One command seeds a realistic data
set, takes a fenced backup, writes into the recovery-point window, wipes the
rooms directory, restores it, proves the restored bytes before the relay serves
again, then verifies the restored service through its public API and through
clients that resume from state they held before the backup. It writes a dated
qualification record with timings and RPO/RTO figures.

The same driver runs against a disposable local relay and against the real
deployment target. The local run is the agent's evidence that the procedure
works. The run on the target is the owner's release evidence for the
`storage-lifecycle` gate.

Driver: [`scripts/storage-restore-rehearsal.mjs`](../scripts/storage-restore-rehearsal.mjs).
Native client: [`experiments/relay/examples/rehearsal_native_client.rs`](../experiments/relay/examples/rehearsal_native_client.rs).

## What the rehearsal does

1. **Preflight.** `/health` answers. Each of the four roles authenticates to
   the document API. The driver records both filesystems (device, type, free
   space) and checks the backup filesystem has room for a full copy.
2. **Seed.** Four rooms, named `<run>-…` so they never collide with real rooms:
   - `acme-handbook` (tenant A): a rich document with headings, bold text and
     two uploaded PNG rasters placed as image blocks. The owner grants an editor.
     Two writers author over WebSockets. Service injections, two named
     versions and an audited version restore are added. The relay-owned
     root-set manifest is enabled with two roots and attributes. The editor then
     authors one more edit **offline**; the relay never sees it before the loss.
     Then the owner enables the review (comment) lane (`POST …/review`) and
     grants the editor a `comment` role (`PUT …/members/{editor}/review-role`).
     Two comment authors (the owner as moderator and the editor) register
     review actors over `reviewV1` sockets and author two comment threads with
     five messages: the owner's thread gets the editor's reply and the owner's
     reply and is **resolved**; the editor's thread gets the owner's reply and
     stays open. Both are anchored to the whole document.
     Then come two **anchored** threads, captured with the native review
     anchor API (`ReviewAnchorTarget`, the same opaque anchor the editor
     stores). The owner adds a paragraph, "Leave policy: twenty days per
     year.", and comments on the text range "twenty days" inside it. The
     editor comments on the "Benefits overview" heading as a block (a node
     anchor). The owner then edits the commented paragraph before and inside
     the range ("Annual Leave policy: twenty working days per year."), so the
     range anchor has to track both edits, and the editor replies on the
     range thread.
     Then come six **orphaned and table-cell** threads. The owner adds two
     paragraphs and a three-column leave table (table entity `leave-grid`,
     rows `r-annual`, `r-sick` and `r-carer`, columns `c-type`, `c-days` and
     `c-notes`). The owner comments on the range "three months" in the
     probation paragraph, on the range "working days" inside the cell
     (`r-annual`, `c-days`), and on the `r-carer` row as a grid
     (`c-type` to `c-days`). The editor comments on the relocation paragraph
     as a block, on the single cell (`r-sick`, `c-days`) as a grid, and on
     the range "Pending" inside the cell (`r-sick`, `c-notes`). The editor
     replies on two of them. The owner replies on two, resolves the
     relocation thread and resolves the "Pending" thread. Then the owner
     deletes the text "three months", deletes the relocation paragraph,
     inserts "About " at the start of the commented cell, deletes the
     `r-carer` row and deletes the `c-notes` column. The product's orphan
     rules ([Rich review](RICH_REVIEW.md), `resolve_review_anchor`) then say:
     the probation range is orphaned as `range_collapsed`; the relocation
     node, the carer row grid and the "Pending" range are orphaned as
     `target_deleted`; the cell range tracks the cell edit; the single-cell
     grid still resolves to its cell. Orphaned threads are retained with
     their original anchor and quote and are never attached to a
     neighbouring target. The relay must materialize exactly the ten
     threads before the backup.
   - `acme-journal` (tenant A): writer sessions fill the room's original
     document history to 950 entries by default (`--journal-entries N`),
     against its 1,000-entry limit. That limit is the first one an editing
     room reaches, well before the room log's 4,096-record cap, and a
     single-file document-server room has no rollover past it
     ([compatibility limits](COMPATIBILITY.md)). A client replica also
     authors at most 1,000 entries, so each session stops at 900 groups and
     a new session joins from the current catchup.
   - `acme-review` (tenant A): a writer-transport V2 room with the suggestion
     lane enabled and two agent proposals.
   - `globex-plan` (tenant B): a second tenant's room with a raster, a
     WebSocket writer, a service injection and a named version.
3. **Capture.** Through the public API, as each room's owner: the snapshot,
   HTML and Markdown exports, comment threads, the review lane's status,
   members, the version list and every version body, review export, root-set
   manifest, catchup revision, every writer's clock, the review lane's whole
   accepted history (each batch's sequence, relay-verified source and frame
   bytes, and the final cursor), every comment author's review clock, every
   raster's bytes, room listings per principal, tenant
   room counts and stored bytes, and two cross-tenant denials.
   Every thread's anchors are also resolved against a replica joined from
   the relay's own catchup (`resolve_review_anchor` and `read_review_quote`):
   the current block, the range's offsets and affinities, the original quote
   and the text the anchor now covers. Before the backup the range must
   resolve to "twenty working days" at its shifted offsets, with the quote
   "twenty days"; the block to the heading; the two document threads to the
   document. The cell range must resolve to the cell paragraph at its
   shifted offsets, covering "working days" with that quote. The single-cell
   grid must resolve to (`r-sick`, `c-days`), covering "Ten days". The four
   orphaned anchors must be orphaned with the reasons above, cover no
   current text, and still read their original quotes ("three months", the
   whole relocation sentence, "Carer's leave" and "Five days" joined by a
   tab, and "Pending"). Both comment authors' own replicas must resolve every
   anchor exactly as the relay does.
4. **Backup.** Stop the relay, then prove the fence: the process has exited
   and `/health` is refused. This is the **backup cut**. Inventory the rooms
   directory (path, kind, mode, owner, size and SHA-256 of every file). Copy
   it to `BACKUP_DIR/<run>/rooms` with every file and directory synced. Check
   the copy against the inventory, and check the rooms directory did not change
   while fenced. Restart the relay.
5. **RPO window.** After the cut, one writer submits an acknowledged edit,
   the service injects into the other tenant's room and the owner publishes a
   version. A new comment author registers, reopens the resolved thread,
   replies and creates a thread anchored to the range "per year" in one
   acknowledged frame. The injection, the version, the comment
   registration and the comment frame (four server-side writes) are expected
   to be lost.
6. **Loss.** Stop and fence the relay, then delete everything inside the rooms
   directory.
7. **Restore.** Copy the backup back. Before starting the relay, require the
   restored tree to match the backup-time inventory exactly: bytes, modes,
   owners and links. This is the proof of exact state before serving.
8. **Restart and verify.** Start the relay. Repeat the capture and require
   every item from step 3 to be identical. The post-cut injection, version,
   reopen, reply and anchored thread must be absent. The comment threads must
   again be exactly the seeded ones: authors, message texts, the resolved
   thread resolved and the others open. Every anchor must resolve against the
   restored relay's catchup to exactly the pre-backup block, offsets, quote
   and covered text, so the orphaned anchors are still orphaned with the
   same reasons and quotes and the table anchors resolve to the same cells.
9. **Clients resume.**
   - The writer with the lost acknowledged edit resumes with its pre-backup
     credential. Its clock equals the pre-backup clock. Resending its last
     pre-backup group returns the original durable sequence as a duplicate,
     and it redelivers the lost group from its own state.
   - The offline editor resumes, delivers its offline edit, then Undoes and
     Redoes it.
   - Both clients and the relay converge on one document and revision.
   - A brand-new writer registers and edits.
   - The near-limit journal accepts exactly its next sequence, fills to
     exactly 1,000 history entries and refuses the entry after that, so the
     restored room counts its history exactly as before.
   - Both comment authors resume with their pre-backup review credentials.
     Resending the editor's last pre-backup comment frame returns its original
     durable sequence as a duplicate. The editor replies on the open thread
     (its `comment` role survived), and the owner reopens the resolved
     thread. After both authors sync the restored document, including every
     post-restore edit (none touches the commented paragraph or heading),
     their replicas resolve every pre-backup anchor exactly as before the
     backup. The editor creates a new thread anchored to the range "per
     year". It resolves to that range and quote on the relay (a replica
     joined from its catchup) and in both authors' replicas, and the older
     anchors are unchanged. On the six orphaned and table-cell threads the
     owner reopens the two resolved ones, the editor replies on all six and
     the owner resolves all six: each keeps its seeded messages, gains the
     editor's reply and ends resolved, and every anchor still resolves
     exactly as before the backup (orphans stay orphaned, never reattached).
     Both authors' native review sessions and the relay then materialize
     identical threads.
   - The other tenant's writer resumes and matches its room.

**RPO** is the wall time from the backup cut to the loss, with the number of
lost server-side writes and the client groups redelivered from client state.
**RTO** is the wall time from the loss to the restored relay serving, and to
the end of server-state verification.

## What it does not cover

- **Orphaning or reattachment after restore.** Every orphaned anchor was
  orphaned before the backup, and nothing deletes or restores a commented
  target after the restore. Explicit reanchoring, a hidden table
  (`hidden_table`), a changed target kind (`target_kind_changed`), merged
  cells and multi-row rectangles are not exercised; the review-anchor
  contract tests cover them without a restore.
- **Anchor resolution on the relay itself.** The relay stores anchors as
  opaque packets and never resolves them. "On the relay" means a native
  replica joined from the relay's catchup resolves the relay's stored
  anchors.
- **Hot backup.** The relay offers no backup endpoint, so the supported
  backup of a document server is a cold copy of a fenced rooms directory.
  Writes are unavailable from the cut until the relay restarts: the
  `backup-stop-and-fence`, `backup-copy` and `backup-restart` phases.
- **Webhook delivery.** The local configuration has no webhooks. On a target
  with webhooks, the durable outbox in `webhook-outbox/` is part of the
  byte-for-byte inventory, but delivery after restore is not exercised.
- **Generation-family rooms.** Rotated and sealed WAL generations (served by
  the single-room routers) have their own joined-restore fixtures in
  [Server room recovery](SERVER_ROOM_RECOVERY.md#rehearse-on-selected-filesystems).

## Local run

Prerequisites: a Rust toolchain, Node.js 22 and about 1 GB of free disk.
Build the relay and the native client once, then run the driver:

```sh
CARGO_TARGET_DIR=target/storage-restore-rehearsal-native cargo build \
  --manifest-path experiments/relay/Cargo.toml --locked --release --features server \
  --bin breditor-collab-relay --example rehearsal_native_client
node scripts/storage-restore-rehearsal.mjs --local \
  --out docs/archive/qualification/$(date +%F)-local-storage-restore-rehearsal.json
```

The local mode creates its own tokens, configuration, rooms directory and
backup directory under `target/storage-restore-rehearsal/`. It starts the
relay on a loopback port and deletes the scratch directory at the end unless
`--keep` is given. The local rooms and backup directories normally share one
device; the record notes this.

## Run on the deployment target (owner)

Run the driver **on the relay host** as the relay's service account, from a
checkout of the release candidate. It reads and writes the rooms directory
directly and controls the relay through your service manager.

### The V1 target (owner decision 2026-12-23)

The final `--remote` rehearsal runs on the V1 deployment target: one Linux
x64 VM running the reference systemd unit
(`experiments/relay/deploy/breditor-relay.service`, stop and start through
`systemctl`), with the rooms directory (`/var/lib/breditor/rooms`) on local
SSD formatted ext4 or xfs, and backups in S3-compatible object storage.
Object storage is not a mounted directory, so rehearse the real backup path
with `BREDITOR_REHEARSAL_BACKUP_COMMAND` and
`BREDITOR_REHEARSAL_RESTORE_COMMAND` (below), for example a restic repository
on the S3-compatible bucket. `BREDITOR_REHEARSAL_BACKUP_DIR` still holds
each run's backup-time manifest and the per-run
`BREDITOR_REHEARSAL_BACKUP_TARGET` directory the commands receive; keep it off
the rooms filesystem. Name the filesystem and the object store in
`BREDITOR_REHEARSAL_TARGET_LABEL`.

### Docker stand-in for the V1 target (owner decision 2026-12-24)

The owner accepted a Docker stand-in as that target, recorded as a container
stand-in. [`scripts/remote-rehearsal-docker/run.mjs`](../scripts/remote-rehearsal-docker/run.mjs)
builds it and runs this driver against it, all from one commit:

```sh
node scripts/remote-rehearsal-docker/run.mjs --commit <SHA> \
  --out docs/archive/qualification/<date>-docker-standin-remote-storage-restore-rehearsal.json
```

It needs Docker Desktop, Node.js 22 and git on the host, and the commit in the
local repository. It writes the driver's record and, next to it,
`<record>.environment.json`.

`--arch amd64` (the default) builds and runs everything for x86-64, which
needs Docker Desktop's x86-64 emulation (Rosetta on Apple Silicon).
`--arch arm64` runs natively on Apple Silicon with the reference unit exactly
as shipped. The owner decided on 2026-12-27 to run both; the arm64 run is the
rehearsal's evidence (see "Results" below).

Rosetta conflicts with the reference unit in two places, so an amd64 run
records two stand-in-only deviations:
- Rosetta reads `/proc/sys/vm/mmap_min_addr` and translates code at run time,
  which `ProcSubset=pid`, `ProtectKernelTunables=yes` and
  `MemoryDenyWriteExecute=yes` forbid. Without them the relay dies at start
  with `Unable to open /proc/sys/vm/mmap_min_addr`. The amd64 run installs the
  drop-in `rosetta-standin.conf`, which lifts exactly those three settings,
  and the environment record keeps its text.
- The relay's sandboxed decode workers install their own seccomp filter for
  the binary's architecture. Under Rosetta the worker does not survive it, and
  every room creation gets `503 decode_unavailable`.

A real x86-64 server has no Rosetta and keeps the unit and the worker sandbox
as shipped.

- **Build.** The relay and the native client are built for the run's
  architecture (`x86_64-unknown-linux-gnu` or `aarch64-unknown-linux-gnu`) from
  the commit's shallow checkout. The build runs in the official
  `rust:1.98.0-slim-bookworm` container for that platform. The build tree
  lives in a Docker volume and is deleted after the build.
  `--build-lock DIR` takes a lock directory around the build.
- **Host.** A `debian:bookworm-slim` container for the run's platform
  boots systemd as PID 1 (privileged, as in the
  [deployment dry run](PRIVATE_RELAY_DEPLOYMENT.md)).
  - `provision-host.sh` installs systemd, procps, ca-certificates, openssl,
    git, awscli and libstdc++6 from the Debian archive, and copies Node.js from
    the official `node:22-bookworm-slim` image.
  - The runner commits that container as a local image instead of running
    `docker build`, so no BuildKit cache is left behind.
  - `setup-target.sh` installs the relay and the configuration as the unit's
    header describes. It installs `breditor-relay.service` from the commit with
    only the documented address change (plus the Rosetta drop-in on amd64),
    and starts it with `systemctl`.
  - The relay runs the reference command: TLS from a private CA made for the
    run, `--public`, JWT identity from a local JWKS file and decode isolation.
    The four principals hold six-hour ES256 tokens.
- **Rooms.** `/var/lib/breditor` is a named Docker volume. On Docker Desktop
  that is ext4 on the VM's disk. The environment record keeps `df -T`,
  `stat -f` and the mount line. The backup directory (manifests and the
  per-run spool) is a second volume on the same disk.
- **Backups.** A MinIO container (`minio/minio`, the owner-approved
  exception, pinned by digest) is the S3-compatible store.
  - `backup-to-s3.sh` streams a tar archive of the fenced rooms directory
    (numeric owners and modes) to `s3://breditor-rooms-backup/<run>/rooms.tar`
    with the AWS CLI. It then reads the object back and checks its size and
    SHA-256.
  - `restore-from-s3.sh` downloads the object, refuses it unless the size and
    SHA-256 match the backup, and extracts it into the empty rooms directory.
  - The driver still requires the restored tree to match the backup-time
    inventory before the relay starts.
- **Driver.** The commit's own `storage-restore-rehearsal.mjs --remote` runs
  inside the host as root. Stop and start use `systemctl`.
- **Labels and cleanup.** Every container, volume and network is named
  `breditor-rehearsal-<run>-*` and labelled `breditor-rehearsal=1`. All of
  them, and the committed host image, are removed at the end (`--keep` and
  `--keep-host-image` retain them). The runner never prunes. The pinned base
  images stay for the next run: `debian`, `rust` and `node` for the run's
  platform (each pinned digest is a multi-platform index), and `minio/minio`.
  Docker Hub stopped serving `minio/minio` (2026-12-28); where it is not already present, the harness
  builds the same release from source with the official `golang` image (`minio.Dockerfile`).

**What it does not show.**
- A real VM's kernel. The kernel is Docker Desktop's arm64 LinuxKit kernel.
- The V1 x86-64 binary, when it runs on Apple Silicon (see the arm64 run below). The `Relay Linux
  deployment` workflow runs the same rehearsal natively on an x86-64 Linux machine, with the exact
  reference unit.
- Local SSD. The rooms volume is a file-backed virtual disk.
- A remote object store. MinIO runs on the same Docker VM.
- An unprivileged host. The systemd host is privileged, so Docker's own
  seccomp profile and capability drop do not apply (the unit's sandbox does).

**Never let a privileged systemd container run `systemd-binfmt`.** In a
privileged container `/proc/sys/fs/binfmt_misc` is the Docker VM's own table.
At boot `systemd-binfmt.service` flushes it, which removes Docker Desktop's
Rosetta and QEMU handlers for every container. After that, any new x86-64
process fails with `exec format error` until Docker Desktop restarts. Both
systemd fixtures mask the service. The runner also checks that a fresh amd64
container still runs, before the run and after the host boots.

**Results.** Pre-freeze runs on main `df3108bb` (2026-12-27):
- arm64, reference unit as shipped (relay process: no capabilities,
  `NoNewPrivs`, seccomp filter on):
  [passed 122 of 122 checks](archive/qualification/2026-12-27-docker-standin-remote-storage-restore-rehearsal-prefreeze-arm64.json).
  The backup cut lost 4 server writes in a 7.2 s window, and the one client
  group sent after the cut was redelivered. The relay was serving 6.1 s after
  the loss and verified 6.4 s after it.
- amd64 under Rosetta with the drop-in: the relay built for x86-64, started and
  served, then
  [stopped at the first room creation](archive/qualification/2026-12-27-docker-standin-remote-storage-restore-rehearsal-prefreeze-amd64.json)
  with `503 decode_unavailable` (6 of 7 checks), because of the worker seccomp
  conflict above. The relay process itself also showed no seccomp filter
  (`Seccomp: 0`) under Rosetta. The owner decided on 2026-12-27 that the arm64 run is the
  evidence.

The first attempt, on 2026-12-24, hit the `systemd-binfmt` problem above
during the relay build. The final run goes on the frozen RC commit with
`--arch arm64`.

### Prerequisites

1. **A target you can wipe.** The rehearsal deletes every file in the rooms
   directory and restores it from its own backup. Use the release target
   before it holds real documents, or accept that live rooms are offline for
   the rehearsal and restored to the backup cut.
2. **The relay running under its service manager**, with the configuration
   you will ship. The document API file must:
   - list the two owners in `creators` and `injection.injectors`;
   - list the administrator in `administrators`;
   - put the two acme principals in one tenant group and the globex owner in
     another;
   - enable `versions.publish`, `versions.restore` and `review.export`;
   - run a relay build that serves `POST …/review` and
     `PUT …/members/{principal}/review-role` (this commit or later);
   - allow at least 4 more rooms per tenant.
3. **Backup storage** mounted at the directory you name below. It should be
   the real backup filesystem or mount, not a directory on the rooms
   filesystem.
4. **A tokens file** readable only by you (`chmod 600`), outside both
   directories, with four distinct principals:

   ```json
   { "authentication": "accounts",
     "roles": {
       "acmeOwner":     { "principal": "alice", "token": "…" },
       "acmeEditor":    { "principal": "bob",   "token": "…" },
       "globexOwner":   { "principal": "carol", "token": "…" },
       "administrator": { "principal": "ops",   "token": "…" } } }
   ```

   Use `"accounts"` for `breditor/relay-auth` account tokens (the driver
   sends `X-Breditor-Principal`). Use `"identity"` for an OIDC/JWT or
   introspection deployment, with access tokens valid for at least 30
   minutes. The driver never prints or records the tokens.
5. **Built binaries** from the candidate checkout: the `cargo build` command
   above. Set `BREDITOR_REHEARSAL_RELAY_BINARY` to the installed relay so
   the record binds its SHA-256.
6. For a private CA, export `NODE_EXTRA_CA_CERTS=/path/to/ca.pem`.

### The command

```sh
BREDITOR_REHEARSAL_ENDPOINT=https://relay.example.com:8443 \
BREDITOR_REHEARSAL_ORIGIN=https://app.example.com \
BREDITOR_REHEARSAL_ROOMS_DIR=/var/lib/breditor/rooms \
BREDITOR_REHEARSAL_BACKUP_DIR=/srv/backup/breditor \
BREDITOR_REHEARSAL_TOKENS=$HOME/rehearsal-tokens.json \
BREDITOR_REHEARSAL_STOP_COMMAND='sudo systemctl stop breditor-relay' \
BREDITOR_REHEARSAL_START_COMMAND='sudo systemctl start breditor-relay' \
BREDITOR_REHEARSAL_RELAY_BINARY=/usr/local/bin/breditor-collab-relay \
BREDITOR_REHEARSAL_TARGET_LABEL='prod-eu-1 (ext4 rooms, nfs backup)' \
BREDITOR_REHEARSAL_CONFIRM_WIPE=/var/lib/breditor/rooms \
node scripts/storage-restore-rehearsal.mjs --remote \
  --out ~/$(date +%F)-target-storage-restore-rehearsal.json
```

- `BREDITOR_REHEARSAL_CONFIRM_WIPE` must equal the rooms directory's real path.
- The stop command must return only after the process has exited. The driver
  then requires `/health` to be refused before it copies anything. The start
  command may return immediately; the driver waits up to three minutes for
  `/health`.
- To rehearse your own backup tooling instead of the built-in synced copy, set
  both `BREDITOR_REHEARSAL_BACKUP_COMMAND` and
  `BREDITOR_REHEARSAL_RESTORE_COMMAND`. They run under `/bin/sh` with
  `BREDITOR_REHEARSAL_ROOMS_DIR` and `BREDITOR_REHEARSAL_BACKUP_TARGET` (a fresh
  directory for this run) in the environment. For example, a snapshot tool or
  `restic backup "$BREDITOR_REHEARSAL_ROOMS_DIR"` with a matching
  `restic restore`. The restored tree must still match the backup-time inventory
  exactly, including file owners and modes.

### What pass looks like

The driver exits 0 and prints:

```text
Storage restore rehearsal (remote) PASSED: N/N checks
RPO window … ms; lost server writes 4; client groups redelivered 1
RTO loss-to-serving … ms; loss-to-verified … ms
Record: /home/ops/2026-…-target-storage-restore-rehearsal.json
Record SHA-256: …
```

In the record, `passed` is `true` and `checks.failed` is `0`. `manifests.source`
and `manifests.restored` have the same `sha256`. `relay.sha256` is the
installed binary's digest and `source.commit` is the candidate.

Keep the record and its SHA-256 separately from the backup directory. Hand both
to the agent to archive under `docs/archive/qualification/` and cite in the
ledger. `BACKUP_DIR/<run>/` keeps the backup and its `manifest.json`; delete it
when you no longer need it. After a pass, the target's rooms directory holds
the restored data plus the rehearsal's post-restore edits in the `<run>-…`
rooms. Archive those rooms with the owner's `DELETE` if you do not want them
listed.

### On failure

- **Read the first `FAILED:` line.** The record lists every check with its
  details. A failure before the loss leaves the rooms directory untouched apart
  from the rehearsal rooms.
- **Fence failures** (`source relay is fenced…`, `relay is fenced before the
  loss`): the stop command returned while the relay still answered. Fix the
  service unit so stop waits for exit, and do not copy the directory of a
  running relay.
- **Inventory mismatch** (`backup copy matches…` or `restored rooms directory
  matches…`): the details list paths and fields. A `uid`/`gid` difference
  means the driver or the restore tool ran as the wrong account. A `sha256`
  difference means the backup storage altered data. Do not start the relay on
  that tree. Restore again from `BACKUP_DIR/<run>/rooms` and investigate the
  storage.
- **The driver stopped after the wipe**: the rooms directory may be empty or
  partly restored. Restore by hand before starting the relay:

  ```sh
  sudo systemctl stop breditor-relay
  cp -a /srv/backup/breditor/<run>/rooms/. /var/lib/breditor/rooms/
  node scripts/storage-restore-rehearsal.mjs --check-restore \
    /srv/backup/breditor/<run>/manifest.json /var/lib/breditor/rooms
  sudo systemctl start breditor-relay
  ```

  Start the relay only when the check prints that the directory matches the
  backup manifest exactly (exit status 0).
- **State differences after restart** (`…is identical after restore`): keep
  the relay running read-only for investigation, save the record, and report
  the failing check and the relay's event log. This is a restore defect, not
  an operator error.
- **Client resume failures**: report the record. Clients that cannot resume
  keep their local journals; nothing on the relay needs to be rolled back.

## Evidence

- [Local rehearsal record](archive/qualification/2026-12-23-local-storage-restore-rehearsal.json)
- [Local rehearsal record with comment threads](archive/qualification/2026-12-24-local-storage-restore-rehearsal-comment-threads.json)
- [Local rehearsal record with block- and range-anchored comment threads](archive/qualification/2026-12-24-local-storage-restore-rehearsal-anchored-comments.json)
- [Local rehearsal record with orphaned and table-cell comment threads](archive/qualification/2026-12-24-local-storage-restore-rehearsal-orphaned-table-comments.json)
  (123/123 checks on e31a31a7, clean tree; 18.0 s loss-to-verified RTO at a
  host load average of about 90 to 98)
- Unit tests for the driver logic: `node --test scripts/storage-restore-rehearsal.test.mjs`
