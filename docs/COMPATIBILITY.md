# Breditor compatibility policy

## V1 preparation and opt-in scope

The source is not a V1 release. The [V1 plan](V1_RELEASE_PLAN.md) and
[capability audit](v1-readiness.json) track the integration and qualification
work before any broader compatibility promise. The private rich-content and
collaboration packages implement additional functionality without widening
the default package promises below. Their matching shared factory still uses
an isolated generated module with private ABI 1. Rich language 1 uses model 11 /
journal 12, structural language 2 uses model 12 / journal 13, layout language
3 uses model 13 / journal 14, and the released, frozen rich language 4 uses
model 14 / journal 15 (local bootstrap format 9, shared configuration format 4).
Rich language 5 (V4 plus the `safeLinkV2` link policy, not frozen yet) uses
model 15 / journal 16 (local bootstrap format 10, shared configuration format 5).
These explicit bindings must not be confused with
the default ABI 5 or the older document/session wire families.

The supported V1 limits for documents, tables, images, history and peers, and
the typed refusal for each, are listed in [SUPPORTED_LIMITS.md](SUPPORTED_LIMITS.md).
The image count is enforced only when an edit adds images, so saved
documents in frozen languages 1–4 keep loading whatever their image count.

### Reader and package evidence

- **Source API and packaged modules.** Use the matching package entry points and
  peer versions documented in [Integrate Breditor](INTEGRATE_EDITOR.md). Installed
  consumer tests verify the corresponding JavaScript and TypeScript surfaces.
  The V1 routes, names and declaration shapes are frozen in committed
  snapshots; the [API change policy](API_CHANGE_POLICY.md) defines patch,
  minor and major changes to them.
- **Wasm ABI.** The default browser package pairs with the exact generated module
  and ABI specified by that release. The default ABI 5 module still exposes the
  explicit Session Checkpoint V1 factory for base documents. The [frozen
  checkpoint](../crates/breditor-wasm/tests/fixtures/v0.1.0/README.md) was emitted
  by an ABI 2 build of the released V0.1.0 source. Native and Wasm boundary
  tests restore it
  byte-for-byte, traverse its full Undo/Redo history and reject an unknown
  checkpoint version and a foreign schema. A separate [V0.2.1 Highlight
  checkpoint](../crates/breditor-wasm/tests/fixtures/v0.2.1/README.md) from the
  released ABI 3 source exercises the same guarantees through the matching
  fingerprint-bearing V2 profile factory and verifies refusal by the V1 reader.
  The [ABI 4 typed-range checkpoint](../crates/breditor-wasm/tests/fixtures/v0.3.0-alpha.6/README.md)
  from tagged alpha.6 source exercises the explicit V3 factory in the current
  ABI 5 reader. It retains an earlier insertion and a typed cross-paragraph
  Redo with exact properties and selection through every history cursor. Both
  older factories, an unknown version and a different profile refuse it.
- **Document schema.** The base Document V1 schema and the fingerprinted rich
  language profiles have distinct admission boundaries. Select the original
  language and fingerprint when reopening saved content.
- **History and journals.** A local checkpoint and a shared replay journal carry
  different contracts. Verify the retained history against the original profile,
  history policy and writer transport. See
  [Opt-in rich and shared recovery](#opt-in-rich-and-shared-recovery).
- **Raster assets.** [Raster archive V1](RICH_ASSET_BACKUPS.md) carries its own
  framing, byte hashes, upload state and epoch data. Its restore policy is
  separate from loading a document or journal with asset references.

The fixtures qualify the default V1, Highlight V2 and typed V3 checkpoint paths.
V1 SDK surface review, shared upgrade and rollback routes, and the historical
input-rule reader qualification have separate evidence requirements.

### Rich language releases

Rich languages 1–4 are all supported, explicitly selected languages. Each is
frozen once released: its grammar, sealed rule revision and schema fingerprints
never change, so its saved documents, checkpoints and journals keep restoring
exactly; any grammar change is a new language with its own selector,
bootstrap/configuration format, causal model and fingerprint (V5, which widens
the link policy, is the first such language: [RICH_LANGUAGE_V5.md](RICH_LANGUAGE_V5.md);
V6, which adds the V1 parity grammar slices, is designed in
[RICH_LANGUAGE_V6.md](RICH_LANGUAGE_V6.md) and is not frozen until its last slice lands).
No language migrates another's data, and an unknown language number is refused,
never mapped to an older one. Releasing a language does not change defaults: an
omitted `richLanguage` selects language 1 in every local and shared API. V4's
freeze is enforced by `crates/breditor-core/tests/support/rich_v4_frozen.rs` and
its golden checkpoint ([RICH_LANGUAGE_V4.md](RICH_LANGUAGE_V4.md#freeze-and-durable-persistence)).
The [pre-V4 checkpoint fixtures](../crates/breditor-core/tests/fixtures/pre-v4/README.md)
exercise exact local history replay and cross-language refusal for languages 1–3.
The installed interchange consumer check uses the same untouched captures with
the packaged local Wasm and original profile compilers. It verifies the stored
selection and pending-format state, traverses each history through the native
SDK, and checks refusal by all other language profiles through V4.
No automatic migration or stable arbitrary-node plugin contract is implied.

The [November 22 archive and reader qualification](archive/qualification/2026-11-22-v1-archive-and-support.json)
records separate checks for pre-V4 native checkpoints, frozen V4 inputs,
default chronological history, and the installed shared V4 journal. The
reader tests exercise byte-exact restore and explicit mismatched-language
refusal. The V1 API boundary was approved on 2026-12-07
([V1 source API](V1_SOURCE_API_CANDIDATE.md)). Full compatibility approval
still requires final RC qualification. On 2026-12-18 the owner accepted the
pinned f715175 shared reader in place of the October 18 shared readers named in
the candidate plan, which cannot be recovered.
The [pinned local checkpoint probe](RICH_INPUT_RULES.md#pinned-local-checkpoint-recovery)
exercises the original local pre-feature and programmatic-only readers against
current native checkpoints. The installed browser matrix also opens the frozen
first shared layout journal, applies an opt-in rule through trusted keyboard
input, and keeps selective Undo/Redo through IndexedDB reopen and explicit
rollback. The October 18 shared reader pairs cannot be recovered. The
[pinned f715175 reader](#pinned-f715175-shared-input-rule-reader) is now the
qualified combined shared reader.
[Archived journal browser case](../experiments/editor-browser/historical-input-rules.spec.mjs).

Candidate `f715175` also passed SDK and DOM/React replay using the two original
local reader closures and two source-rebuilt shared readers. The shared Wasm
and declaration hashes differ from the original pins. Twelve two-writer
trials exercised rich languages 1–3 with explicit and grouped typing history.
The installed candidate SDK drove both Wasm modules. The writers exchanged
frames, reopened their own saved journals byte-for-byte, and replayed selective
Undo and Redo. The exact original October 18 shared reader closures cannot be
recovered (see below), so on 2026-12-18 the owner accepted the original hosted
f715175 reader in their place; its input-rule history qualification is under
[Pinned f715175 shared input-rule reader](#pinned-f715175-shared-input-rule-reader).
[Input-rule reader evidence](archive/qualification/2026-12-04-integrated-input-rule-reader-evidence.json)

The original shared readers came from two October 18 local builds. The
recovery search found exact JavaScript glue for both readers. The pinned Wasm
binaries and declarations are still missing, and no original upload was
identified. The combined qualification needs all four files for each reader.
[Pinned shared reader recovery audit](archive/qualification/2026-12-05-pinned-shared-reader-recovery-audit.json)
A new search on 2026-12-18 found no copy of the missing files on disk and no
GitHub release. It also found no workflow run from October 17 to 22 and no
artifact older than December 14. These closures cannot be recovered.

#### Pinned f715175 shared input-rule reader

The earliest combined shared input-rule and layout-journal reader whose exact
bytes survive is the original hosted SDK of the approved V1 API candidate
`f715175`. Its editor matrix archive (run `47455043427`) was kept before its
hosted retention ended. The pin checks the ZIP SHA-256 and the shared Wasm
SHA-256 (`aee9a068…`). On 2026-12-18 the owner accepted this reader in place
of the unrecoverable October 18 readers.
[Pinned input-rule journals](../crates/breditor-collaboration/tests/fixtures/shared-input-rules-f715175/README.md)
froze two rich language 3 journals that this SDK wrote through its facade. One
uses explicit history, starting from the first shared layout journal. The other
uses `typing-v1` history in a new room. Both contain `markdown-v1` and
`autolink-v1` conversions and keep both history branches. The checks below
cover the upgrade and rollback routes for input-rule journals:

- **Upgrade.** The current runtime reopens both journals byte-for-byte. At each
  of five history steps it writes the same checkpoint bytes as the producer.
  Three checks verify this: the native test, the installed consumer check and
  the Chromium, Firefox and WebKit browser cases. In the browser, the editor
  redoes and undoes the producer's conversion from the keyboard. It applies a
  new rule from trusted typing and keeps a peer's literal marker through
  selective Undo. It then resumes both writers from IndexedDB byte-for-byte.
- **Rollback.** The pinned SDK reopens rich language 3 journals that the
  current runtime extended with new rule conversions. Explicit and typing
  journals both reopen byte-for-byte, and both runtimes write identical bytes
  through five history steps. In a mixed room, a pinned writer and a current
  writer both apply rules, exchange frames and converge. Selective Undo keeps
  the other writer's conversion and layout, and each journal reopens exactly in
  both runtimes. The pinned SDK also reopens a current rich language 4 rule
  journal with identical history bytes. It refuses rich language 5 and 6
  journals with `rich replica journal version` and has no profile factory for
  them. A refusal leaves its profiles usable.
- **Browser rollback.** The browser cases also reopen the pinned cut in a new
  offline database with the literal input policy.

The probe needs the original pinned ZIP and a current hosted editor matrix
archive. It first reproduces the fixture byte-for-byte from the pinned bytes:

```sh
node scripts/probe-pinned-shared-input-rules.mjs /path/to/f715175-artifact.zip /path/to/current-artifact.zip
```

The candidate stage `pinned-input-rule-historical-readers` runs this probe
with the SHA-pinned f715175 and d7349e41 archives from the `pinned-sdk-archives`
prerelease, in the full profile and nightly
(see [Pinned hosted SDK readers](V1_CANDIDATE_CHECKS.md#pinned-hosted-sdk-readers)).
Its first scheduled nightly run, `51073141638` on `b045fca6` (2026-12-22),
passed this stage and the installed editor browser matrix, which runs the
Chromium, Firefox and WebKit browser cases above.

[Pinned input-rule reader evidence](archive/qualification/2026-12-18-pinned-shared-input-rule-reader.json)

### Default distributed profile

The default opening (no `richLanguage`) is rich language 1 with the standard
profile and toolbar. That profile already includes every standard inline mark,
Subscript and Superscript, Highlight, text and background color, text size and
font family. On 2026-12-11 the owner made it the default distributed profile
without changing it. Nothing migrates: stored language 1 checkpoints and
journals, and the `@breditor/browser` bootstrap binding, keep their bytes and
open unchanged.

The default `richLanguage` stays 1. Task lists need `richLanguage` 2 or higher,
an exception the owner approved, because a language 1 store cannot be opened
under another language.

The [installed regression](../experiments/editor-browser/editor.spec.mjs)
("installed default opening is rich language 1") checks:

- the default toolbar has those controls and no task control;
- a default checkpoint is refused under languages 2 and 3;
- the same checkpoint reopens exactly under the default.

### Opt-in rich and shared recovery

Local checkpoints use V1 whenever the exact history fits the
checkpoint byte budget. When it would exceed that budget, the writer can use
V2, which records bounded changes to the existing branches. The reader checks
each branch hash and replays the same native history, including the saved
cursor, selection, and typing groups. Use a V2-capable reader for a V2 checkpoint
and keep any existing V1 backup when upgrading.

The [historical shared structural V2 journal](../crates/breditor-collaboration/tests/fixtures/shared-v2-first-sdk/README.md)
comes from a build of the first shared structural V2 SDK source. Native and
installed Wasm readers recover its original model 12/journal 13 bytes and
both history branches, then save and reopen an additional edit. Other rooms,
schema fingerprints and journal families refuse that capture.

The [first shared layout SDK journal](../crates/breditor-collaboration/tests/fixtures/shared-v3-first-sdk/README.md)
adds historical model 13/journal 14 coverage. The installed shared reader
reopens the original journal byte-for-byte and matches five original future
Undo/Redo checkpoints. The other writer's layout survives throughout. Foreign
room/schema, another history policy and the adjacent language readers refuse it.

The [pre-marker unwrap journal](../crates/breditor-collaboration/tests/fixtures/shared-unwrap-pre-marker/README.md)
(model 14/journal 15) pins shared unwraps recorded before the explicit unwrap
marker: they replay byte-for-byte and keep their original projection. New
journal entries that unwrap, or that were planned against lifted blocks, add a
`lowering` field. Downgrade is not supported once these features are used: older
readers refuse such journals.
See [concurrent unwrap compatibility](BLOCK_CONTRACTS.md#concurrent-unwrap-compatibility).

Shared V6 row and column insertion records `lowering: 2` when a new axis
inherits cell presentation. The
[historical table axis journal](../crates/breditor-collaboration/tests/fixtures/shared-v6-axis-before-inheritance/README.md)
reopens byte-for-byte and retains its original presentation through Undo and
Redo. Earlier readers on the same V6 schema apply the existing presentation
registers from remote frames. Provision an updated reader to reopen a local
journal containing lowering revision 2.

Shared V6 whiteboards add the optional `whiteboardVersion: 1` capability.
The shared model and journal numbers stay at 16 and 17. For rooms containing
boards, provision a reader with the whiteboard capability before enabling
board authoring. Keep the earlier checkpoint if an older runtime must reopen
the room.

Shared V6 clipboard paste with carried notes records the note births in the
same local history group as the pasted text or blocks. Earlier readers refuse
the new carried-note command or entry field. Existing entries without carried
notes retain their original representation. In the mixed-runtime check with
`a4d5a4213`, both V6 writers exchanged frames, retained selective Undo and Redo,
and reopened their own journals byte-for-byte. Save the writer's checkpoint
from before the upgrade if that writer may need to reopen in the earlier
runtime.

[Shared journal upgrade and rollback](../crates/breditor-collaboration/tests/shared_journal_upgrade_rollback.rs)
pins behavior across the V3 to V4 boundary. It is the native counterpart of the
installed historical layout reader:

- **Runtime upgrade.** The current runtime reopens the first V3 SDK journal
  byte-for-byte. Each of the producer's five history steps reproduces the
  checkpoint hash that the original SDK recorded. A new edit keeps the room in
  journal 14 with its earlier history.
- **Language change.** No reader migrates another language's journal: V4
  refuses the V3 journal, V3 refuses V4, and V2 refuses V3, each with
  `rich replica journal version`. There is no migration route. A host may seed
  a new room from the visible document under the other profile. That room
  starts with no history. Because V4 is a superset of V3, V3 content is
  admitted (shown for the fixture document). A target refuses a node it lacks:
  V3 refuses a document with a V4 page break as a whole, with
  `rich replica schema admission`, and does not drop the node.
- **Runtime rollback.** Reopening with an older runtime is not supported. The
  reader refuses a newer journal version with `rich replica journal version`.
  It refuses an unknown field, an unknown entry kind or a missing field as an
  `invalid JSON envelope`, which is how pre-marker readers refuse `lowering`
  entries. A refusal never poisons the profile.

Two original hosted SDK archive sets, the retained `f715175d` reader and the
retained `d7349e41` writer, pass a bounded replay of ordinary text edits in
the same explicit V3 room. Their runtimes differ (`9439d340`, also retained,
ships the same Wasm as `f715175d`, so it is not a runtime change). The older
SDK reopens a checkpoint written by the newer SDK with exact Undo and Redo.
The two writers exchange frames directly, converge, retain the peer's edit
through selective Undo, and reopen their own journals byte-for-byte. The
older V3 reader refuses a current V4 journal, and the valid V3 checkpoints
still reopen after refusal. The same probe ran on 2026-12-05 with an
`e7957392` older side, whose archive was not retained; the `d7349e41` writer
needed no change to any assertion.

The same pair also passes an offline writer handoff in both version
directions. The writer closes with an unsent edit and both history branches.
The other SDK reopens its journal byte-for-byte, redoes and undoes a second
edit before delivery, and converges when exchanging frames with the peer.
Selective Undo preserves the peer's concurrent text and layout. Both
writers' saved journals reopen exactly. The case uses direct frame exchange
in the original V3 room. A third mode re-seeds compatible visible content
into new V3 and V4 rooms with fresh history.

The probe fixes its clock, so each mode's report is a deterministic function
of the archive bytes. The `pinned-input-rule-historical-readers` candidate
stage and the pull-request job `pinned-historical-readers` rerun all three
modes from the SHA-pinned archives on the `pinned-sdk-archives` prerelease
and require each report to equal the retained record byte-for-byte, as the
generation qualification checks its retained browser report. They write
`target/pinned-shared-journal-historical-readers.json`.
[Retained ordinary-journal record](archive/qualification/2026-12-23-pinned-shared-ordinary-journal-readers.json)
[Earlier e7957392 evidence](archive/qualification/2026-12-05-pinned-shared-sdk-compatibility.json)
[Earlier offline V3 handoff evidence](archive/qualification/2026-12-05-pinned-shared-v3-offline-handoff.json)

To replay one mode by hand, pass the two archive ZIPs (fetched and verified
by `node scripts/pinned-hosted-archives.mjs`) to the Node probe. It checks
both archive and Wasm hashes before extracting the packages into disposable
directories. The runtime rollback and profile restrictions above govern the
supported routes. Input-rule journals have their own
[pinned reader qualification](#pinned-f715175-shared-input-rule-reader).

```sh
node scripts/probe-pinned-shared-sdk-compatibility.mjs /path/to/f715175d-editor-matrix-15906807072.zip /path/to/d7349e41-editor-matrix-17230365184.zip [--profile-reseed | --offline-v3-handoff]
node scripts/check-pinned-historical-readers.mjs
```

```sh
node scripts/probe-pinned-shared-sdk-compatibility.mjs /path/to/older-artifact.zip /path/to/current-artifact.zip --offline-v3-handoff
```

The same original archives also qualify explicit host re-seeding of compatible
visible content into a new room. The newer V4 profile refuses the original
V3-bound document. With an explicitly selected destination profile and new room
and writer identifiers, it preserves every visible node and layout field and
reopens the new journal with empty history. The older SDK can seed that common
content into a fresh V3 room as well. Once the V4 writer adds a V4-only page
break, the older V3 SDK refuses the entire document at schema admission. The
original V3 journal remains byte-exact with both history branches. The V4 writer
can still Undo and Redo the page break and reopen the resulting journal.
[Packaged new-room evidence](archive/qualification/2026-12-05-pinned-shared-profile-reseed.json)

```sh
node scripts/probe-pinned-shared-sdk-compatibility.mjs /path/to/older-artifact.zip /path/to/current-artifact.zip --profile-reseed
```

The three replays also pass with the original hosted SDK packages from
`9439d340` as the newer side. The probe accepts this authenticated editor
archive as a second current pin. The mixed V3 room converged, the unsent edit
and both history branches survived the writer handoff in both directions, and
the older SDK refused the V4 journal. Explicit new-room seeding retained
compatible visible content and layout. The
[pinned f715175 reader](#pinned-f715175-shared-input-rule-reader) covers
input-rule journals.
[Hosted archive replay evidence](archive/qualification/2026-12-05-hosted-9439d340-shared-sdk-compatibility.json)

Grammar, schema/profile configuration, selection scope, history policy and writer
transport are separate choices. Choosing layout language 3 does not enable general
ranges, whole-document selection, natural typing history or review metadata.
The matching factories and immutable opening options must select those features
explicitly. A remote descriptor, document shape or optional method's presence
cannot silently select a different saved-data contract.

Original, general and document-selection histories keep distinct recovery paths.
Natural typing history and reviewed accepting-user history add separate envelopes;
they do not reinterpret an existing ordinary journal. Supported explicit upgrade
paths restore the original native history, including its Redo branch, before
writing the selected new storage record. They do not approximate a migration by
loading only the visible AST. A failed durable write retains the prior record;
keep the same language/profile and history options when reopening.

For the shared `explicit` to `typing-v1` upgrade, save the exact legacy
checkpoint before changing the opening options. If the first grouped write
aborts, reopen the original store with `history: "explicit"`. Once the grouped
record commits, an explicit open refuses it with `session_history`. To rehearse
rollback, close the grouped editor and restore the saved checkpoint into a
fresh offline database with `history: "explicit"` and the original room,
writer and profile. That recovery starts at the saved cut.

The [installed browser regression](../experiments/editor-browser/shared-typing-history.spec.mjs)
aborts the IndexedDB transaction after its write request succeeds. It checks
the exact legacy record, a peer's retained edit, selective Redo, successful
retry and recovery into a fresh database across all four rich languages.

### Original to general range editing

General range editing (`rangeEditing: "general-v1"`) is part of the frozen V1
API in every rich language (1 to 6). It is an explicit, one-way opt-in per
store. Opening an existing original-range store with `rangeEditing:
"general-v1"` replays its exact native history, including the Redo branch and
peers' edits, then writes a `breditor/shared-general-checkpoint-record` in one
transaction.

- Before changing the opening options, save the exact original checkpoint
  (`checkpointJson()`).
- If the first general write aborts, the opening fails with `session_write`.
  The original record and the host's children are unchanged, and the store
  still opens without the option.
- Once the general record commits, an opening without the option is refused
  with `session_range`. Keep `rangeEditing: "general-v1"` and the same
  language, room, writer and `history` from then on.
- To roll back, restore the saved original checkpoint into a fresh database
  without the option (`initial: {kind: "checkpoint", checkpointJson}`), with
  the original room, writer and profile. Recovery starts at the saved cut,
  with its Undo and Redo intact.
- Rooms are not migrated. Each writer's store upgrades when that writer opts
  in, and the writer transport is chosen separately.

The [installed regression](../experiments/editor-browser/general-range.spec.mjs)
("aborting the general range upgrade") runs this sequence with explicit history
for languages 1 to 6 in Chromium, Firefox and WebKit; the natural-history
combinations are covered by `packages/breditor-editor/tests/general_session_contract.test.ts`. It aborts the first general write, then checks
the retained original record, the retry with exact Undo/Redo and the peer's
edit, the refusal of an original opening, and the exact rollback.

Comments/review transport, suggestion queues and revisions, shared version
catalogs, and asset caches retain their own identities and storage contracts.
Enabling one does not silently enable the others. Pending suggestions leave the
accepted document unchanged; accepting them requires authenticated server
finalization. A named-version restore is an explicitly guarded new edit with fresh
identities, not writer-credential recovery or a rewrite of the room's history.
Document export does not stand in for a complete review/outbox/asset backup.

A failed shared close retains its native owner and writer lease for retry or an
explicit discard. Never clone a live writer checkpoint to create a second author,
infer credentials from content hashes or drop a failed owner's recovery handle.
Writer transport V2 requires an explicitly created matching room; existing V1
rooms/logs are not upgraded in place. See the
[editor recovery APIs](../packages/breditor-editor/README.md),
[review contract](RICH_REVIEW.md), [shared history archives](SHARED_SESSION_BACKUPS.md)
and [default-package backup contract](SESSION_BACKUPS.md).

The [V1 API change policy](API_CHANGE_POLICY.md) governs the frozen JavaScript
source API. Each opt-in storage family has its own capacity and recovery limits.
The [candidate checks](V1_CANDIDATE_CHECKS.md) exercise current recovery and
installed consumers. Migration and support policy and qualification of the
exact release candidate remain release gates.

### Current bounded lifetime

The writable lifetime of a collaborative document is the capacity of its
selected native histories, client store, relay log and raster store. The first
applicable bound can refuse a write. An edit can spend capacity in more than
one store. Local edits, peer input, Undo/Redo and reviewed effects all consume
native journal entries. Size depends on the encoded content and the selected
formats, so these limits cannot be converted to a fixed number of editing hours
or keystrokes. V1 rollover must preserve Undo/Redo and queued offline edits.

- **Document history.** Original journals allow 1,000 entries and 16 MiB.
  Segmented history keeps that per-file limit and retains up to 64 files,
  64 MiB of encoded archive and 1,000 Undo items. Explicit continued document
  history keeps the per-file limit and raises the retained limits to 256 files,
  256 MiB and 16,000 Undo items. Root and active files count in both cases.
  A new edit that would evict retained Undo refuses in segmented or continued
  mode. The relay's private suggestion-effect author has its own document lane.
  [Native document history](SEGMENTED_NATIVE_HISTORY.md),
  [continued relay history](SERVER_NATIVE_HISTORY_GENERATIONS.md#continue-the-rooms-document-receiver-and-suggestion-writer).
- **Comment history.** The original checkpoint and each generation allow
  8,192 events and 16 MiB. Frames allow 128 events and 1 MiB. Segmented
  history allows 65,536 retained events, 64 files and 64 MiB of archive.
  Continued history allows 262,144 retained events, 256 files and 256 MiB
  of archive. Root and active count toward those file limits. The host can
  select the document and comment families independently.
  [Native comment history](SEGMENTED_REVIEW_HISTORY.md),
  [review limits](../crates/breditor-core/src/rich_content/review/generation/record.rs).
- **Installed client storage.** The independent history store has a separate
  128 MiB encoded head limit. The version catalog inside that head allows 32
  packets of up to 4 MiB each, within the combined head limit. Delivery and
  recovery stores have their own limits, and an IndexedDB transaction still
  needs enough quota on its browser profile. The stored head, queued writes
  and upload data are part of recovery.
  [Independent history storage](INDEPENDENT_HISTORY_STORAGE.md#retain-bounded-history-without-claiming-unlimited-lifetime).
- **Relay WAL.** The single-file log allows 4,096 durable records and 256 MiB.
  The generation layout keeps those limits per WAL and adds a 512 MiB
  aggregate and a 64-file limit, including the root and active files on the
  initial layout. The 20 MiB per-record limit applies before framing. Every
  write still needs capacity for its complete durable operation, including
  both records in a two-record operation. Automatic file rotation spends a
  remaining continuation slot. A verified successor gets a fresh physical
  budget from the checkpoint's absolute cut.
  [Relay log generations](SERVER_LOG_GENERATIONS.md#explicit-selection-and-bounds).
- **Relay writer registrations.** The room allows 1,024 writer identities
  overall and 32 per non-owner principal over its lifetime. Reconnecting with
  the existing writer identity keeps its original registration and history.
  [Room writer registration](../experiments/relay/src/room.rs).
- **Relay rasters.** The bound store admits 1,024 unique assets, 256 MiB in
  encoded payloads and 10 MiB for a single raster. Reference-aware retention
  reclaims capacity only after the asset is safe to remove. Include explicit
  pins and pending client uploads when selecting a portable recovery cut.
  [Raster limits](../experiments/relay/src/assets/mod.rs),
  [retention operations](RELAY_LOG_ROTATION_AND_ASSET_RETENTION.md).

Read the installed writer's `documentHistoryCapacity()` and the relay owner's
`native_history_capacity` and `storage_capacity` reports before choosing a
boundary. Use the remaining active and retained counts and bytes, the available
rotation slots and staging status, and the bound raster headroom. Allow room
for queued deliveries, the records needed to complete them and any boundary
record. Capacity reports are snapshots. Current usage can change before the
next operation, and reported headroom excludes filesystem free space and
IndexedDB quota. [Native capacity and reserve planning](SERVER_NATIVE_HISTORY_GENERATIONS.md#observe-native-history-capacity-on-a-serving-relay).

Seal an active native file while the selected history family has retained
headroom. Plan an explicit continued history boundary before the selected
native family runs out of room. For a nearly exhausted relay WAL lineage,
retain and verify the exact recovery inputs before selecting its successor.
When the selected stores cannot admit the next operation, preserve the last
durable cut and any queued inputs for recovery. A tested successor preserves
history and continues from an absolute sequence. A fresh document created
from a visible export starts a separate history.
[Server-log checkpoints and successors](SERVER_LOG_GENERATIONS.md),
[portable shared backups](SHARED_SESSION_BACKUPS.md).

The installed long-session evidence covers two writers, 160 edit/Undo cycles,
five seals per writer, ten exact IndexedDB reopens and an offline edit through
the last seal. The separate native drill reaches the physical WAL file limit
with real relay processes, exact reconnect and retained Undo/Redo. These
workloads provide measured recovery coverage at the stated cuts. Production
performance and coordinated restore still require evidence on the final
candidate. [Installed long-session evidence](archive/qualification/2026-11-30-installed-shared-generation-memory.json),
[full WAL handoff drill](archive/qualification/2026-11-16-full-wal-handoff.json).

The separately named [read-only archival lifecycle](READ_ONLY_HISTORY_ARCHIVAL.md)
allows former authors to retain further peer input without resetting their
authored prefixes or temporarily restoring write permission. Original author
and strict zero-authored observer APIs remain unchanged. Native document/comment
lifecycles, the explicit SDK comment lifecycle and both managed storage families
are qualified. A current host must still select the families separately; none
negotiates a new server history profile or authenticates room activation.

V1 still needs participant/room catalog integration, coordinated room rotation and
activation around that native bridge. The explicit
[operational generation participant](GENERATION_PARTICIPANT_OPERATION.md) now
continues a recovered source and cold-reopens its native descendants, pending
work and uploads with fresh host policy. It does not activate a room or compact
history. Shared session and raster archives offer separate insert-only
recovery components. The separate [server-log archive](SERVER_ROOM_BACKUPS.md)
adds exact insert-only server recovery after native replay and host-selected
identity checks; it excludes the server asset directory and account-authentication
configuration. The independent [server raster archive](SERVER_ASSET_BACKUPS.md)
adds complete original raster files and explicit resumable restoration without
overwriting existing storage. The [joined server archive](SERVER_ROOM_RECOVERY.md)
now selects those two components together and completes their resumable recovery
behind one durable native barrier. Complete-room client asset closure,
coordinated activation and generation rollover remain separate. The [native reference reads](RETAINED_ASSET_REFERENCES.md)
add a conservative owner-only image-history inventory; unsupported metadata or
incomplete histories refuse that read. The explicit
[generation source and asset backup](GENERATION_ASSET_RECOVERY.md) adds selected
local versions, retained review/version packets and the complete upload store,
with restartable exact recovery. Uncached dependencies stay pending. Extension
assets outside the closed raster contract and remaining participant/room
coordination still require explicit closure.
Rotation must preserve pending updates, writer ownership,
authenticated receipts and final review decisions, existing reader contracts,
and retained version/asset references. Raising old counters, copying a live writer
or exporting only the visible AST does not solve those requirements.

Before this gate can close, tests must exercise Undo and Redo across multiple
generation boundaries without undoing other authors' work; reconnect an offline
writer whose base precedes those boundaries without dropping or duplicating
accepted edits; and retain reachable assets, comments, versions and pending review
work. Interrupted preparation, publication or recovery must retain a usable prior
state and retry path. Exact migration semantics, capacity bounds and deletion
eligibility remain implementation and qualification work. Existing hard-limit
admission continues to fail closed rather than silently reset or discard history.

## Current default package policy

Current alpha.22 addition: explicit session-backup startup and a recovery picker
open an independent editor with autosave disabled. Rust validates the matching
schema and replay history; the current editor and saved slot remain untouched.
Recovered sessions can download another backup, including sensitive deleted history.
See [Session backups](SESSION_BACKUPS.md).

Status: active for the supported `0.1.x` base and `0.2.x` extension surfaces;
the unpublished `0.3.0-alpha.22` source checkpoint retains the explicitly
selected typed-profile, browser command, Session-V3, and closed safe-Link paths,
uses process-local ABI 5, retains exact current-property observation and
pristine hydration and the multi-extension Showcase profile, and adds the
core-owned Clear Formatting route plus descriptor-compiled declarative
shortcuts and the closed RGB24 text-color presentation, then adds one
exhaustive integer-token/native-select Text Size presentation described below.

This policy defines the deliberately narrow compatibility promise made by
supported Breditor releases. It is a source and runtime contract, not a claim
that a package has been published to npm or crates.io.

## Supported `0.1.x` surface

The supported application API is the `@breditor/browser` package root. It
includes:

- `openBreditorBrowserEditor`, `BreditorBrowserEditor.open`, and their
  documented option and all-or-nothing result records;
- the returned `BreditorBrowserEditor` methods and property: `element`,
  `getStatus`, `getSnapshot`, `exportContent`, `subscribe`,
  `flushPersistence`, `retryPersistence`, `focus`, and idempotent `dispose`;
- the root-exported keyboard policy, initialized official Wasm module shape,
  ABI and bootstrap constants, read-only editor/action/persistence snapshots,
  content-export records, and documented limits;
- `createToolbarManifest`, the root-exported toolbar declaration types and
  constants, and the Bold/Undo/Redo default manifest; and
- the documented high-level styling hooks `data-breditor-editor-root`,
  `data-breditor-toolbar-root`, `data-breditor-state-id`, and
  `data-breditor-group`, including their described meaning but not the complete
  internal DOM topology.

Those four styling hooks have the following exact `0.1.x` meaning:

- the application-provided editing host carries
  `data-breditor-editor-root=""` for the successful owner lifetime, including
  a faulted phase, until disposal;
- the runtime appends one owned toolbar `<div>` carrying
  `data-breditor-toolbar-root=""` inside the application-provided toolbar host;
- each generated toolbar `<button>` carries `data-breditor-state-id` whose
  value is that control declaration's exact `stateId`; and
- a generated button carries `data-breditor-group` only when its declaration
  has `group`, with the exact declared string as its value.

Disposal removes the owned toolbar root and restores or removes attributes it
installed on the editing host. No ancestor relationship, sibling order beyond
manifest control order, generated class name, or other DOM topology is stable.

The root manifest boundary is also fixed. `controls` is a dense array of 1
through 64 own data elements. Toolbar and control labels contain valid Unicode,
at least one non-whitespace character, no ASCII control or DEL character, at
most 128 UTF-16 code units, and at most 512 UTF-8 bytes. `stateId` and
`actionId` are at most 128 ASCII characters and match
`[a-z][a-z0-9._-]*/[a-z][a-z0-9._-]*`; state IDs are unique. An optional
`group` is valid Unicode, already trimmed, nonempty, free of ASCII control and
DEL characters, at most 64 UTF-16 code units, and at most 256 UTF-8 bytes. A
string action input is nonempty valid Unicode and is at most 65,536 UTF-16 code
units and 65,536 UTF-8 bytes. The corresponding bounds are root-exported
constants.

High-level `persistence.autosave.delayMs` and `maxLatencyMs` are integer
milliseconds from 0 through 60,000 inclusive, with `maxLatencyMs >= delayMs`.
They default to 250 and 2,000 respectively; all three values are root-exported
constants. A supplied scheduler follows the synchronous, non-reentrant contract
documented by `SessionCheckpointAutosaveScheduler`.

One editor retains at most 1,024 concurrent `flushPersistence()` and
`retryPersistence()` waiters. The package-root
`MAX_SESSION_CHECKPOINT_AUTOSAVE_FLUSH_WAITERS` constant exposes that ceiling;
an additional call returns the stable rejected/capacity result.

Cross-tab local checkpoint handoff requires the participating tabs to share
an IndexedDB store and Web Lock namespace. Use a standard Safari window for
this workflow. In Safari 26.6.2 Private Browsing, the installed autosave
fixture opened independent drafts in two tabs on the same loopback origin.
Reloading one private tab preserved its own draft and Undo/Redo.
[Native Safari storage qualification](archive/qualification/2026-11-30-installed-native-safari-repeated.md)

The editor's accessible `label` is retained verbatim and must be well-formed
UTF-16 containing at least one non-whitespace character and 1 through 256
UTF-16 code units. One editor retains at most 64 distinct subscriber functions;
both limits are exposed by root constants.

The editing host is a connected, empty HTML `article`, `aside`, `div`,
`footer`, `header`, `main`, `nav`, or `section`. This closed flow-container
allowlist prevents a successful owner from being installed on void, phrasing,
or form-control elements that cannot provide the required paragraph editing
surface.

The optional toolbar host is a distinct, connected, empty HTML `article`,
`aside`, `div`, `footer`, `header`, `main`, `nav`, or `section`. It has no
`tabindex` attribute, is outside an effective editable region, and either has
no `role` or uses only case-insensitive whitespace-separated tokens from:
`banner`, `complementary`, `contentinfo`, `form`, `generic`, `group`, `main`,
`navigation`, `none`, `presentation`, `region`, or `search`. An empty role is
also accepted.

Within `0.1.x`, a patch release will not intentionally remove or rename those
exports, add a required caller-supplied field, change an existing method's
meaning, or turn a documented successful use into an unsupported one. Fixing
acceptance of malformed, stale, foreign, oversized, or otherwise invalid input
is not a compatibility break.

The documented literal discriminants are part of this promise. That includes
`ok`, `phase`, `status`, `kind`, `format`, availability and activation values,
and the closed payload-redacted `code` and `reason` literal unions explicitly
enumerated in root declarations. Open string fields such as nested `causeCode`
and action `reasonCode` are not closed enumerations. Existing variants will not
be removed, renamed, reclassified, or assigned a different meaning in `0.1.x`;
a patch will not add a required branch that makes an exhaustive consumer switch
incomplete. Human-readable `message` text is diagnostic prose: callers must
branch on `kind`, `code`, `reason`, or another documented discriminant instead.
Object identity, property enumeration order, stack traces, and timing below a
documented scheduling boundary are also not compatibility identifiers.

For `0.1.x` only (V1 uses [the API change policy](API_CHANGE_POLICY.md), where
any snapshot change is at least minor), additive optional fields or exports may be introduced in a patch only when an
existing conforming consumer can safely ignore them. New editor capabilities
that require a new mandatory option, union branch, wire meaning, or lifecycle
obligation wait for `0.2.0`.

## Stable versioned data

Three data contracts are supported across the `0.1.x` line:

- **Document V1:** `format: "breditor/document"`, `formatVersion: 1`, using the
  documented `breditor/base@1` paragraph/text/strong subset. A conforming
  Document V1 value emitted by one `0.1.x` release remains readable by later
  `0.1.x` releases.
- **Session Checkpoint V1:** `format: "breditor/session-checkpoint"`,
  `formatVersion: 1`. A conforming checkpoint emitted by one `0.1.x` release
  remains restorable by later `0.1.x` releases. It restores document,
  selection, pending formats, linear history, history position/capacity, and
  merge continuity; it is not a portable collaboration or trust proof.
- **IndexedDB Session Checkpoint Profile V1:** profile
  `breditor/indexeddb-session-checkpoint`, version `1`, stored in the exact
  `breditor-session-checkpoint-v1` database shape documented in
  [`SESSION_CHECKPOINT_STORAGE.md`](SESSION_CHECKPOINT_STORAGE.md). Later
  `0.1.x` releases continue to read an earlier conforming record rather than
  silently replacing, repairing, or deleting incompatible evidence. The
  profile's decimal generation is its one-slot compare-and-swap counter, not a
  promise for the separate local-log storage-generation design.

The official `0.1.0` module establishes a no-shrink checkpoint acceptance floor
for every later official `0.1.x` module. The complete compact UTF-8 JSON
envelope is 16 MiB. Each retained state admits root-relative node/path depth
64, 100,000 total nodes, 10,000 children per element, 1 MiB in one text leaf,
8 MiB total text, 32 formats per text leaf, 128 top-level properties per
element or format owner, nested property depth 32, and 10,000 total property
values. One transaction admits 1,024 operations. The checkpoint admits history
capacity 100, 16,384 aggregate forward operations, 1,000,000 retained logical
nodes, 64 MiB retained logical text, and 100,000 retained property values.
Later `0.1.x` releases may raise these ceilings but must not use a lower
resource policy to reject an unmodified checkpoint successfully emitted by an
earlier supported official `0.1.x` path. Host-tightened Rust codec policies and
experimental custom Wasm factories remain host-authoritative and outside this
promise.

Canonical encodings remain strict: an unknown format name or version, extra or
missing required fields, noncanonical numbers, invalid schema content,
corruption, or a resource-limit violation can fail closed. A compatible reader
need not accept bytes that were never conforming to the relevant V1 contract.

An incompatible application API change requires a new incompatible application
version. An incompatible wire change requires a new format name or
`formatVersion`. An incompatible generated Wasm transport requires a new ABI
number. A change crossing more than one of these boundaries must carry every
applicable signal; silently changing meaning under the same application
version, wire version, or ABI is not allowed.

## `0.2.0` profile boundary

The supported `0.2.0` package-root addition is the complete, immutable,
callback-free property-free inline-format path documented below: exact official
browser/Wasm pairing, compiled-profile bootstrap, V2 document or session input,
complete declarative rendering, no-input semantic intents, checked toggle-button
toolbar contributions, profile-bound persistence, and the reference Highlight
package. Removing or changing the meaning of that documented path requires a
later incompatible application version. The lower-level Rust and advanced
browser surfaces remain outside that package-root promise as stated below.

The Rust core now has separate fingerprint-bearing V2 codecs for Document,
Operation, Transaction Request, Editor State, Commit, Session Checkpoint, Local
Log Entry, Local Log Checkpoint, Local Log Frame, Storage Root, and Storage
Generation, plus binding-aware recovery, tail, compaction, selected-storage, and
prepared schema-admission paths. These contracts are additive research surfaces
outside the stable `0.1.x` promise. Existing V1 codecs remain exact-base-only;
neither generation auto-detects, upgrades, or silently nests the other.

Alpha.3 additionally exposes manifest-owned `InlineFormatSpecV1` declarations,
independent persisted type revisions, and a sealed base-text compiler under a
caller-owned non-`breditor/*` schema selector. Its compiler-minted schemas keep
the exact built-in document/paragraph/text shape and may add only property-free
inline formats. Existing primitive operations, exact inverses, history, and V2
checkpoint replay preserve those formats; `ToggleInlineFormatAction` is the
public Rust-owned generic planner.

Alpha.4 adds a manifest-owned immutable toggle declaration for one
same-manifest format kind and its action, no-input intent, binding, and
action-state IDs. Compilation admits at most 255 per manifest and profile,
rejects duplicate identities within each typed namespace and all extension
semantic IDs under `breditor/*`, and creates the existing generic toggle action, a tracked intent,
one priority-0 blocking binding, and routed state. `CompiledEditorProfile`
co-owns the extension set, schema, generated registry, router, and catalog under
a fresh opaque Rust-local generation. These semantic declarations do not change
the schema fingerprint. Custom actions, inputs, callbacks, cross-extension
targets, shared/fallback routes, rendering, and toolbar UI are not included;
native component APIs remain advanced bypasses.

Alpha.5 carries the opaque process-local profile generation through
profile-created Rust contexts, engines, observations, intent outcomes, and
action-state caches. `CompiledProfileDescriptor` owns the durable schema
binding, admitted format revisions, intent input/state contracts, and complete
direct/routed/history action-state sources. Guarded intent execution consumes
one routed preparation synchronously and returns committed, blocked, or
unhandled provenance without rerunning the handler. The legacy checkpointed
engine constructor explicitly retains Session Checkpoint V1; the separate V2
constructor retains fingerprint-bearing V2 through every atomic candidate.

Wasm ABI 3 adds strict bounded ABI-local profile bootstrap, reusable fresh and
restore factories over Document V2 and Session Checkpoint V2, no-input intent
execution, and opaque generation checks throughout the owned handle graph. The
generation has no numeric, string, pointer, JSON, or persistent form. Legacy
exact-base V1 Wasm factories remain available as an advanced compatibility
path, but now also create internally profile-correlated engines.

Alpha.6 extends the supported browser owner to compiled semantic profiles. It
accepts explicit Document and Session Checkpoint V2 only when a semantic
profile is supplied, consumes the exact descriptor/generation, requires a
callback-free safe render manifest with complete format coverage, and carries
property-free formats through DOM rendering, point mapping, composition, copy,
plain-text paste, and canonical export. Profile-aware IndexedDB selects an
exact fingerprint or caller slot before payload validation and never replaces
mismatched evidence. Omitted profile and scope retain the unprofiled base V1
projection, export, legacy `"current"` record, and `<strong>`/`<b>` HTML paste
compatibility. That Alpha.6 checkpoint did not yet expose intent toolbar
execution.

Alpha.7 completes that narrow browser intent path without changing ABI 3 or a
durable format. Every compiled base profile now declares the tracked no-input
`breditor/format-strong` intent and blocking route to
`breditor/toggle-strong`; Bold state observes the route. Native Bold input,
keyboard Bold, the default toolbar, and synchronous public `executeIntent()`
share it. High-level toolbar startup admits only descriptor-matched no-input
intent/routed-state or exact history controls, and every action-state snapshot
must repeat the descriptor's fixed ordered catalog and activation/value
contracts. Direct action controls and full binding/action route provenance
remain advanced; public results are provenance-redacted and immediate-only.
There is no typed public intent input, custom control kind, extension keymap, or
custom `beforeinput` registration.

Alpha.8 added `@breditor/reference-highlight` as the package proof for that
narrow boundary. Its supported surface is the package root only. It
exports frozen IDs, ABI-local profile bootstrap data, the exact durable schema
fingerprint, bounded fingerprint-bearing Document V2 helpers/fixtures, and
browser-created render and toolbar manifests. Internal `dist/*` files are not
separate compatibility entry points.

The fixed reference contract uses schema `example/editor@1`, extension
`example/highlight-extension@1`, property-free format
`example/highlight@7`, action `example/toggle-highlight`, no-input intent
`example/toggle-highlight-intent`, binding
`example/toggle-highlight-binding`, state `example/highlight-control`, and
fingerprint
`sha256:374d5f058129ab8916d052866e37f3b3540dbb754ba560e55086415a3c58f741`.
The bootstrap value is configuration for ABI 3, not a stable general extension
manifest wire protocol. The package's callback-free data prevents a browser
callback from becoming Rust mutation authority; importing the package still
executes trusted same-realm JavaScript and is not a sandbox or provenance proof.

## Historical `0.3.0-alpha.1` and `alpha.2` Rust boundary

Those prereleases added an experimental Rust-only typed inline-format property
contract. It was not yet part of the supported browser package-root surface.
One manifest-owned format may have one closed contract of 1 through 32 unique
qualified keys. Each key is required or optional and accepts Boolean, a
JavaScript-safe integer with optional inclusive bounds, or a string with
inclusive UTF-8 byte bounds. Null, floats, arrays, objects, unions, enums,
patterns, defaults, coercion, normalization, and cross-property rules are not
contract types.

The contract is compiled into document validation and durable schema identity.
Property-free schemas retain exact compiler-contract version-1 fingerprint
bytes. Any property-bearing format selects compiler-contract version 2 and
encodes its sorted property names, presence, types, and bounds. Document V2 can
admit valid typed instances against the exact Rust schema and fingerprint.
Document and checkpoint limits now separately bound property-string bytes, and
validation reports have a fixed 1,024-issue ceiling including a truncation
marker.

The alpha.2 Rust-core checkpoint adds the first property-preserving
mutation boundary. `SetInlineFormatAction` accepts a closed typed set/remove
input and replaces one complete format property map at a caret or across a
same-paragraph selection. `InlineFormatSetSpecV1` can compile one same-manifest
typed format into that action, a typed intent, a priority-0 blocking route, and
an observable presence state. Paragraph-local insert/type-over, selection
deletion, and backward/forward grapheme deletion now use a property-aware
`TextSplice`; exact relocation and undo/redo preserve typed document, selection,
and pending-format values.

Operation, Editor State, Transaction Request, Commit, and Session Checkpoint V3
are separate public Rust codec families selected explicitly by callers. They
retain the selector/fingerprint binding, preserve operation and pending-format
properties, and embed Document V2 rather than introducing Document V3. V1/V2
golden bytes remain unchanged. Their frozen primitive-operation payloads fail
closed for every operation under a typed-contract schema—even an optional-only
contract with an empty property instance—rather than silently projecting it as
property-free. V1 pending-format shapes similarly cannot carry typed instances.
A V2 state or empty-history checkpoint can still carry a property-aware
Document V2 when it contains no typed pending value or operation recipe.

At the alpha.2 checkpoint, preservation remained deliberately incomplete.
`ParagraphSplit`, `ParagraphJoin`, and `RootTextReplace` were not enabled for
typed schemas, so typed paragraph breaks, paragraph-boundary deletion, cross-
paragraph replacement, and structural plain-text insertion failed closed.
Alpha.5 supersedes that operation restriction for the sealed paragraph shape.
Alpha.14 adds V3 local-log entry, checkpoint, frame, and tail families.
Alpha.15 adds Storage Root and Storage Generation V3. There is no automatic
codec generation detection, upgrade, downgrade, or mixed nesting.

At alpha.2, Wasm ABI 3 was unchanged. Its bootstrap and browser descriptor could
not declare or expose typed contracts, and the package-root profile path
remained property-free. Typed validation proved only scalar shape and ranges;
URL schemes, CSS safety, and renderer sanitization remained separate contracts.

## `0.3.0-alpha.3` ABI 4 and browser boundary

Alpha.3 adds, without replacing the older paths:

- explicit `BreditorCompiledProfile.fromBootstrapJsonV2()` compilation of
  typed format-property contracts and same-manifest set declarations;
- canonical property contract getters on the profile descriptor and canonical
  scalar property-value getters on semantic projections;
- strict bounded `executeTypedActionJson()` and `executeTypedIntentJson()` Wasm
  commands whose registered contract identity cannot be supplied by JavaScript;
- Rust-atomic `closeHistoryGroupBefore` action, intent, undo, and redo execution,
  with `historyGroupClosedBefore` reporting the effective boundary and any
  command/checkpoint error publishing neither logical result;
- explicit `createEngineFromDocumentJsonV3()` and
  `createEngineFromSessionCheckpointJsonV3()` factories selecting Session,
  Editor State, and Commit V3 around Document V2; and
- browser `{ bootstrapJson, formatVersion: 2 }` startup, complete typed
  descriptor/projection validation, high-level `executeIntentJson()`, and
  defensive Session Checkpoint V3 structural preflight plus IndexedDB
  restore/autosave. Rust decode, aggregate retained-state limits, canonicality,
  and replay remain authoritative for checkpoint acceptance.

Bootstrap V1 retains its compiled-profile Session V2 behavior, and an omitted
profile retains exact-base Session V1. No selector sniffs or retries another
generation. The browser data and programmatic command paths now preserve typed
properties; current DOM recipes, copy HTML, plain-text paste, and native-button
toolbar remain property-insensitive. Safe property-driven DOM recipes and typed
toolbar controls are the next compatibility boundary. See
[`V0_3_SCOPE.md`](V0_3_SCOPE.md).

## `0.3.0-alpha.4` safe-Link boundary

Alpha.4 retains every explicit alpha.3 generation and adds only the
browser-owned `safeLinkV1` attribute policy. It is admitted for an exact two-property
Link descriptor and emits only an inert anchor, canonical HTTP(S) `href`, or
that href plus fixed protected-new-window attributes. Malformed authority,
credentials, non-visible-ASCII or percent-escaped raw authority, unsafe schemes,
controls, whitespace, and over-limit values stay inert. Internationalized host
names use explicit `xn--` ASCII spelling. Composition and copy enforce the same
closed shapes; paste remains plain text. React-owned typed controls use
`executeIntentJson()`, while the supported toolbar remains a no-input button
protocol.

Alpha.4 also corrects property-free toggle capability routing: collapsed and
same-paragraph Bold/extension toggles preserve property-bearing peer formats
through `TextSplice`, including exact property-budget checks. Typed structural
paragraph and cross-paragraph operations remain closed.

## `0.3.0-alpha.5` typed paragraph-structure boundary

Alpha.5 admits complete schema-valid typed format instances through the
existing `ParagraphSplit`, `ParagraphJoin`, and `RootTextReplace` operations.
It preserves their canonical properties in guards, replacements, derived
results, inverses, relocation, undo/redo, and V3 replay. Each complete fragment
slice is checked against aggregate property-value and property-string-byte
limits; a split may duplicate one typed owner and fail a property ceiling,
while an exactly equal join seam may merge owners.

The new paragraph-structure capability still proves only the fixed compiler-
minted document/paragraph/text grammar. The older property-free base-text
capability remains the sentinel for frozen Operation V1/V2 codecs and older
property-free local proofs. A typed operation never enters those payload
generations, even when the particular format instance has an empty map.

The lifted behavior includes typed Enter, multiline plain-text insertion,
cross-paragraph type-over and deletion, paragraph-boundary backward/forward
joins, and cross-paragraph no-input toggles whose target remains property-free.
All preserve unaffected typed peers. `SetInlineFormatAction` remains same-
paragraph only with
`breditor/cross-paragraph-inline-format-unsupported`. Paste continues to
discard source formatting and properties; its plain text may inherit one
complete typed format set from the destination and applies it uniformly to
non-empty inserted lines.

Alpha.5 does not change Wasm ABI 4, Profile Bootstrap V2, schema fingerprint
bytes, Document V2, or the Operation/State/Transaction/Commit/Session V3 format
numbers. Alpha.5 restores conforming alpha.4 Session Checkpoint V3 values.
Downgrade is not generally safe: alpha.4 rejects an alpha.5 V3 checkpoint when
its retained undo or redo history contains a typed structural operation. The
shared envelope number does not authorize an older prerelease to discard or
reinterpret that history.

## `0.3.0-alpha.6` cross-paragraph typed setter

Alpha.6 extends the existing registration-owned `SetInlineFormatAction` across
selected text in multiple direct-root paragraphs. Set replaces the target
format's complete property map on every selected character; remove strips only
that target kind. One guarded, same-paragraph-count `RootTextReplace` preserves
unselected edges, empty middle paragraphs, paragraph boundaries, and all peer
formats. Structural-only ranges are disabled as `breditor/no-selected-text`;
exact set and absent-remove no-ops remain operation-free.

The action globally derives inactive/active/mixed state, while the generated
fixed-remove presence query reports none/all/partial target presence as
inactive/active/mixed. Planning checks operation, format, text leaf and total,
child/node, property-value, and property-string budgets before publication.
Successful plans explicitly rebuild the directional selection and affinities,
clear pending formats, and record one exact history entry. Session Checkpoint
V3 retains the typed root replacement on both history branches and replay-
proves undo/redo without rerunning the action.

Alpha.6 changes no Wasm ABI 4 method, Profile Bootstrap V2 shape, descriptor or
projection shape, schema fingerprint, Document V2 byte contract, or V3 record
number. Alpha.6 restores conforming alpha.5 checkpoints. Alpha.5 also restores
and replays conforming alpha.6 cross-set history because it already implements
the identical property-aware `RootTextReplace` V3 contract.

## `0.3.0-alpha.7` ABI-5 typed-control boundary

Alpha.7 adds one canonical set-surface triple to the compiled-profile
descriptor and exposes its count plus format-kind, intent-ID, and
action-state-ID indexed getters through Wasm ABI 5. The triple is process-local
observation data. It does not change Profile Bootstrap V2, fingerprint bytes,
Document V2, or any Session/State/Commit V3 byte.

The browser manifest union additively gains callback-free
`inlineFormatForm`. A form is admitted only against an exact set-surface triple
and exact required property contract. Its closed fields are URL-presented
bounded strings and Boolean-default-false. Apply remains complete-map
replacement; Remove remains the existing canonical remove request. Existing
button-only manifests retain their meaning, but exhaustive TypeScript switches
over the prerelease declaration union must handle the new discriminant.

The launcher remains a native APG-toolbar button and its interactive nonmodal
form is a sibling. Drafts are not hydrated or persisted. URL presentation does
not grant navigation safety; `safeLinkV1` owns that policy. Same-realm
JavaScript is trusted rather than sandboxed. The normative contract is
[`TYPED_TOOLBAR_CONTROLS.md`](TYPED_TOOLBAR_CONTROLS.md).

## `0.3.0-alpha.8` exact typed-state boundary

Alpha.8 changes each generated property-aware set state from value-free to the
exact independently typed `breditor/set-inline-format-input@1` output contract.
The serialized name and version intentionally match the input contract because
a uniform output is its canonical round-trippable `set` branch. Rust still
models input and output versions with distinct types.

Activation remains input-relative to the fixed Remove query. Value `unset`
means absence; `uniform` means all relevant runs carry the same complete map;
and `mixed` means partial presence or differing complete maps. Therefore active
may pair with uniform or mixed, while activation mixed necessarily has value
mixed. A collapsed selection observes effective pending/context formatting.
This is exact whole-map comparison, not a fieldwise merge protocol.

The browser admits only the descriptor-correlated contract and exact canonical
map. It hydrates pristine fields from uniform state, uses defaults for unset or
mixed, preserves dirty drafts across refresh and rejection, and discards them
on completion or close before hydrating again from authoritative state. Rust
and Wasm preserve URL strings exactly and inertly. The browser form does so for
CR/LF-free single-line strings; a current value containing CR or LF makes the
form removal-only in alpha.20 because native text controls cannot round-trip it
exactly. Apply and submission remain disabled until an authoritative
representable/unset/mixed state is observed. Malformed maps remain unavailable.
Only `safeLinkV1` owns parsing, normalization, and navigation policy.

This process-local observation is not serialized, undoable, replayed, or
persisted, and form drafts remain equally ephemeral. Profile compilation proves
per generated setter that every schema-valid map fits the action-value envelope
and proves the canonical generated-setter catalog's collective worst case fits
the state-batch value-count and text-byte budgets. The first canonical
declaration that crosses a bound is rejected. Alpha.8 adds no Wasm member or
durable field, so ABI 5, Bootstrap V2, fingerprints, Document V2, and Session/
State/Commit V3 remain unchanged.

## `0.3.0-alpha.9` additive Showcase profile

Alpha.9 adds a second, additive package-root reference profile under schema
`example/showcase-editor@1`. It composes the existing Highlight and Link
extensions without changing their identities or existing exported values, then
adds `example/text-styles-extension@1` with independent property-free Emphasis,
Strikethrough, and Code formats. The three new features use the already
compiled generic toggle action, no-input intent, route, state observation,
renderer recipe, and button declaration paths. They add no Rust action kind,
browser command protocol, Wasm member, bootstrap field, or durable record.

The Showcase renderer has complete coverage and fixes total outer-to-inner
format nesting as Link, Strong, Emphasis, Highlight, Strikethrough, then Code.
Its manifest-owned toolbar order is Bold, Italic, Strikethrough, Code,
Highlight, Link, Undo, and Redo. This proves that one compiled profile can
compose several declarative extensions and controls; it is not a runtime plugin
or callback protocol. The schema has its own fingerprint, while Document V2,
Session/State/Commit V3, Profile Bootstrap V2, and Wasm ABI 5 remain unchanged.

The new styles coexist independently: there are no mutual exclusions or
priority rules beyond deterministic renderer nesting. Alpha.9 does not add
extension keyboard shortcuts, clear-format, block code, headings, lists, rich
HTML paste, runtime extension loading, or extension callbacks.

## `0.3.0-alpha.10` clear inline formatting

Alpha.10 adds one base-profile action, no-input intent, priority-zero blocking
binding, and stateless action-state source for clearing the complete inline
`FormatSet`. A same-paragraph range uses one `TextSplice`; a cross-paragraph
range uses one `RootTextReplace`; a formatted collapsed caret installs an
explicitly empty pending set without a content operation. Rust preserves exact
text, paragraph structure, unselected typed properties, selection direction,
endpoint affinities, undo/redo, and Session-V3 replay.

The command is delivered through existing ABI-5 descriptor, action-state, and
intent methods. Browser `formatRemove` and the Showcase button use that same
semantic route. The complete engine state catalog now admits 514 entries; the
toolbar manifest still admits at most 64 presented controls. This is a
monotonic reader-limit increase, not a durable schema or wire change.

Profile Bootstrap V2, schema fingerprints, Document V2, every V3 record, and
Wasm ABI 5 remain unchanged. Clear Formatting is deliberately all-inline: it
has no allowlist, ownership filter, or block-format meaning. Exact undo means
removed property values can remain in retained history/checkpoints, so this is
not a secure-erasure primitive.

## `0.3.0-alpha.11` declarative keyboard shortcuts

Alpha.11 adds the root-exported `createKeyboardShortcutManifest`, its copied and
deeply frozen data types and limits, `DEFAULT_KEYBOARD_SHORTCUT_MANIFEST`, and
the optional high-level `keyboardShortcuts` startup option. This is a browser
presentation contract: it is not added to the Rust extension manifest, Profile
Bootstrap V2, compiled descriptor ABI, schema fingerprint, or any durable
record.

One manifest contains at most 43 unique qualified state IDs, at most four chords
per state, and at most 44 unique chords total. A chord is exactly one physical
`KeyA` through `KeyZ` code with a Boolean Shift value; the host's existing keyboard policy
selects `control` or `meta`. A/C/V/X are reserved with or without Shift. The
core primary+B, primary+Y, primary+Z, and primary+Shift+Z chords can be omitted
but cannot be rebound to a different state. The complete manifest fails on
duplicate state/chord identities, malformed or extra data, accessors, sparse
arrays, or limit overflow.

At startup, each declared state must resolve through the owned compiled-profile
descriptor to either an exact routed no-input intent with the same observable
state contract or a stateless/value-free Undo/Redo direction. Unknown or direct
states, typed intents, mismatched routed-state contracts, and nonstateless or
valued history states fail before editor listeners or toolbar DOM become live.
Omitting the option filters the default
Bold/Undo/Redo declarations to states compatible with the selected profile;
an explicit manifest is exact and receives no implicit merge.

The one compiled table drives both native keyboard lookup and
`aria-keyshortcuts` on matching generated toolbar controls. A disabled shortcut
policy emits no ARIA metadata. Intent auto-repeat is suppressed and uses a
`closeBefore` history boundary; history repeat is supported. Alt/AltGraph, a
secondary primary modifier, punctuation, function keys, sequences, callbacks,
typed-input launchers, and runtime replacement are outside the contract.
Chords are declared as `KeyA`..`KeyZ`. When `KeyboardEvent.key` is a Latin
letter, that labelled letter selects the binding, so Ctrl+Z is undo on QWERTZ,
AZERTY and Dvorak alike; the clipboard and Select All reservations follow the
same rule. Only layouts that produce no Latin letter (Cyrillic, Greek, ...) fall
back to the US physical position in `KeyboardEvent.code`. Browser and
operating-system reservation conflicts remain possible.

The reference package adds
`REFERENCE_SHOWCASE_KEYBOARD_SHORTCUT_MANIFEST` without changing its schema or
fingerprint. It binds Bold, Italic, Strikethrough, Code, Highlight, Undo, and
Redo; Link and Clear formatting remain unbound. This presentation addition
changes no Rust action, intent, operation, transaction, selection, history,
replay, Wasm ABI 5 member, or persistence format.

## `0.3.0-alpha.12` closed RGB24 text color

Alpha.12 adds one new reference content profile,
`example/color-showcase-editor@1`, with fingerprint
`sha256:b3d051b7a68a15ef8d47ce2a7c4f051a76d09c386f9545f7b955590d2cc7433d`.
It retains the existing Showcase declarations and adds
`example/text-color-extension@1`, typed format `example/text-color@1`, and
sole required integer property `example/rgb24` in `0..=16_777_215`. Generated
action, intent, binding, and state IDs are respectively
`example/set-text-color`, `example/set-text-color-intent`,
`example/set-text-color-binding`, and `example/text-color-presence`.

This semantic feature uses the existing `InlineFormatSetSpecV1`, typed input,
generic Rust action, state-value contract, selection mapping, history, replay,
Wasm, and Session-V3 paths. The browser adds only the exact
`safeTextColorV1` policy and an exact integer/`rgb24` native toolbar field. The
policy is inseparable from literal `example/text-color@1`, one required RGB24
property, and `<span class="breditor-text-color">`; it synthesizes only
lowercase zero-padded `style="color:#rrggbb"`. The toolbar uses native
`<input type="color">` and strict integer/simple-color conversion.

Alpha.12 does not reinterpret any earlier reference fingerprint or durable
record. Profile Bootstrap V2, the fingerprint algorithm, Document V2, every V3
record shape, storage envelopes, and Wasm ABI 5 are unchanged. Exact official
prerelease pairing remains required. Text color is opaque sRGB24 only and is
not arbitrary CSS, alpha/background/gradient support, a theme system, a
contrast guarantee, or rich-paste preservation. CSP, forced-colors, user
styles, and native picker variability remain host/browser concerns. See
[`TEXT_COLOR.md`](TEXT_COLOR.md).

## `0.3.0-alpha.13` exhaustive Text Size presets

Alpha.13 adds another new reference content profile,
`example/size-showcase-editor@1`, with compiler-emitted fingerprint
`sha256:ec554b29919bd84ec013ea2af4d0248e1a3fabdcb1514bb642035871a49189d5`.
It retains every Color Showcase declaration and adds
`example/text-size-extension@1`, typed format `example/text-size@1`, and sole
required integer property `example/text-size-step` in `0..=2`. Generated
action, intent, binding, and state IDs are `example/set-text-size`,
`example/set-text-size-intent`, `example/set-text-size-binding`, and
`example/text-size-presence`.

The semantic behavior again uses the existing generic typed-set, state,
selection, operation, history, replay, Wasm, and Session-V3 paths. The browser
adds `safeIntegerTokenV1`, whose dense contiguous table must exhaust the exact
required integer domain and can emit only one fixed
`data-breditor-integer-token` attribute. Its matching toolbar field is one
native single-select with the exhaustive Small (`0`), Large (`1`), and Huge
(`2`) options; Normal is format removal. The complete profile exposes eight
formats, nine intents, eleven action states, three typed-set surfaces, eight
render recipes, and eleven toolbar controls. Wrapper order is Link, Strong,
Emphasis, Highlight, Strikethrough, Code, Text Size, Text Color.

Alpha.13 does not reinterpret an earlier fingerprint or durable record. It
changes no Rust production contract, Profile Bootstrap V2, fingerprint
algorithm, Document V2, V3 record, storage envelope, generated Wasm member, or
ABI 5 meaning. It does not add arbitrary numeric input, sparse enums, custom
selects, CSS lengths, callbacks, or rich-paste preservation. Host CSS owns the
visible ratios, and Text Size has no shortcut. See
[`TEXT_SIZE_PRESETS.md`](TEXT_SIZE_PRESETS.md).

## Official package pairing

The supported official configuration uses exactly matching versions of
`@breditor/browser` and `@breditor/wasm`. The stable `0.1.0` pair reports Wasm
ABI `2`; every `0.2.x` pair reports ABI `3`; the alpha.4 through alpha.6 source
pairs report ABI `4`; the current alpha.22 pair retains ABI `5`, introduced in
alpha.7. Startup checks both the exact ABI string and exact embedded package version
before reading the generated engine factory. ABI compatibility alone never
makes mismatched official package versions a supported pair.

The alpha.22 source configuration is tested as an exactly matching browser,
Wasm, and reference-package set. It has not been published; this is not a
registry-availability claim. The clean consumer gate first packs local
workspace tarballs, then installs those artifacts in an isolated consumer. The
reference package declares
the exact browser version as a peer dependency. Its render, toolbar, and
shortcut manifests are branded by the `@breditor/browser` module instance that
created them, so a duplicate, nested, or mismatched browser copy is not a
compatible replacement. The clean consumer gate proves one peer instance and
imports only the three package roots.

The minimal supported browser bootstrap surface of `@breditor/wasm` is the
package-root default asynchronous initializer called once with no argument in
an HTTP(S) browser or browser bundler that resolves the adjacent generated Wasm
asset, followed by the initialized namespace import containing `BreditorEngine`,
`breditorWasmAbiVersion`, and `breditorVersion`. In other words, this documented
form remains supported throughout `0.1.x`, `0.2.x`, and alpha.7 through
alpha.17:

```ts
import initializeWasm, * as breditorWasm from "@breditor/wasm";

await initializeWasm();
```

Only the no-argument call, asynchronous success/failure settlement, and the
usable post-initialization namespace are frozen. Callers ignore the resolved
initializer value; generated `InitOutput` members are part of the excluded raw
glue rather than a public application contract.

Initializer arguments, `initSync`, the `@breditor/wasm/wasm` binary export, and
direct Node/file-URL initialization remain advanced escape hatches and are not
part of the supported high-level compatibility promise.

`@breditor/wasm` is an optional peer dependency because an application may
initialize and inject the official module namespace itself. Optional does not
mean that Wasm is unnecessary, nor that arbitrary generated modules are
compatible.

Through `0.1.x`, the root option type also accepted a bare structural factory
for tests and advanced hosts. `0.2.0-alpha.5` removed that option arm: the supported
root configuration is now only the initialized, exactly version-matched
official module namespace. `BreditorBrowserWasmFactory` remains an advanced
descriptive type for that namespace's nested generated class; it is not a
standalone bootstrap ingress or a custom-runtime conformance promise.

## Browser support evidence

The supported automated baseline is the repository's lockfile-pinned desktop
Playwright matrix: Chromium, Firefox, and WebKit. Support applies to the latest
available `0.1.x` patch and the documented `0.2.0` product subset. The project
does not promise long-term-support branches, backports, or continuing fixes for
an older release after a newer compatible release is available.

The matrix exercises real package-built pages. ASCII typing plus Backspace and
Delete use Playwright's real keyboard input path; non-BMP Unicode insertion and
scalar deletion use programmatically dispatched `beforeinput` events.
Composition events are synthetic. Clipboard coverage constructs and dispatches
the browser's real `ClipboardEvent` with a real synchronous `DataTransfer`
capability. These tests do not prove operating-system IME behavior, mobile
virtual keyboards, browser-chrome clipboard permissions, or the async Clipboard
API. One representative Safari/macOS accessibility-tree audit provides
evidence for roles, names, values, and state transitions in that environment
only. VoiceOver
was not enabled. Neither that audit nor the axe checks are a screen-reader,
assistive-technology, mobile-browser, or WCAG conformance claim.

The `0.2.0` matrix additionally runs the actual
`@breditor/reference-highlight` package
in Chromium, Firefox, and WebKit. That path covers Document V2 startup,
Highlight intent/state/toolbar delivery, mixed Strong/Highlight nesting,
undo/redo, export/copy, formatting-stripping paste, persistence flush/reload,
restored history, and disposal. It does not broaden the desktop, synthetic-IME,
clipboard-permission, mobile, or assistive-technology claims above.

The alpha.3 source gates additionally cover strict Bootstrap V2 admission,
descriptor and projection property values, typed JSON action/intent rejection
and success, explicit V3 fresh/restore factories, browser V3 structural
preflight, Rust-owned restore/replay, IndexedDB/autosave correlation, and high-
level `executeIntentJson()`. They do not yet claim a property-driven Link
renderer or typed toolbar control, and no alpha.3 registry package has been
published.

The alpha.4 gates additionally cover exact safe-Link descriptor correlation,
safe/inert rendering, DOM drift, bounded composition attributes, copy HTML,
typed set/remove/undo/redo, Session-V3 reload, and a tarball-only combined
Highlight + Link consumer in Chromium. These are still source-checkpoint tests,
not a registry-publication claim.

The alpha.5 Rust gates additionally cover typed-property split/join/root-
replacement validation, source/result aggregate property budgets, exact
inverses, every lifted built-in action route, and V3 replay in both history
directions. The React demo gate exercises one existing safe Link plus Highlight
through Enter, multiline plain-text paste, boundary Backspace, undo, autosave
reload with the redo branch intact, and restored redo. It remains desktop
Chromium automation and does not widen the OS-clipboard, IME, mobile, or
assistive-technology claims.

The alpha.6 Rust gates additionally cover forward/backward multi-paragraph set
and remove, exact peer and edge preservation, structural-only and no-op cases,
operation/format/text/tree/property limits, directional selection rebuilding,
linear undo/redo branching, V3 restoration at both history cursors, and the
generated all/partial/absent presence state. The existing browser typed-intent
and demo route exercises the behavior without a new ABI or control protocol.

The alpha.11 browser gates additionally exercise the package-owned Showcase
shortcut manifest in Chromium, Firefox, and WebKit. They correlate exact
`aria-keyshortcuts` with the active Control policy and execute Bold, Italic,
Strikethrough, Code, Highlight, Undo, and both Redo aliases through genuine
Playwright keyboard events. Unit and owner tests cover manifest bounds and
canonicalization, descriptor mismatch, modifier/repeat policy, exact physical-
code matching independent of generated `key` text, disabled-policy ARIA
omission, forged-value rejection, and ARIA drift detection at guarded toolbar
interactions and explicit canonical-DOM validation. No mutation observer faults
or repairs that drift immediately. This remains desktop-browser evidence, not a
mobile, arbitrary-layout, OS-IME, screen-reader, or WCAG claim.

The alpha.12 gates additionally exercise the separate Color Showcase profile,
exact RGB24 descriptor and fingerprint, policy-derived canonical style, native
color field hydration and dispatch, ten-control toolbar, seven-wrapper order,
copy/paste policy, undo/redo, and Session-V3 reload. Hostile descriptors,
values, manifests, and noncanonical CSS spelling fail closed. These checks do
not guarantee native picker UX, contrast, CSP visibility, forced-colors
behavior, mobile, or assistive-technology conformance.

The alpha.13 gates additionally exercise the separate Size Showcase profile,
its exact integer descriptor and fingerprint, exhaustive token renderer,
native select hydration and dispatch, eleven-control toolbar, eight-wrapper
order, shared DOM/composition/clipboard inverse admission, one-step undo/redo,
and Session-V3 reload. Hostile descriptors, option/token graphs, values,
manifests, and noncanonical DOM fail closed. These checks do not guarantee
screen-reader announcements, custom-select UX, identical host typography,
mobile behavior, or assistive-technology conformance.

## Dependency boundary

HTML-only paste is parsed through direct dependency `parse5` `8.0.1`, then
validated against Breditor's own closed repaired-tree allowlist and flattened
to plain text. `parse5` in turn declares its `entities` dependency using a
semver range. The repository lockfile pins the exact graph used by release
tests, but a consumer package manager may select another graph permitted by
those manifests.

The compatibility promise covers Breditor's documented accepted/rejected
content behavior and resource limits, not byte identity of third-party parser
code, internal parse-tree identity, or a particular dependency layout. If a
future requirement needs byte-stable third-party implementation code, Breditor
must bundle or vendor that code and audit the resulting artifact rather than
pretending a consumer lockfile is controlled here.

## Explicitly excluded surfaces

The pre-V1 package-root compatibility promise excludes `@breditor/browser/advanced`
and its renderer, projection, DOM-selection, command-queue, event, composition,
clipboard, action-state adapter, and persistence assembly contracts. The
[V1 source API policy](API_CHANGE_POLICY.md) freezes that route's exported
names and declaration shapes, including the descriptive
`BreditorBrowserWasmFactory` type.

The following are useful implementation and research surfaces, but they carry
no supported package-root compatibility promise:

- custom or bare-factory runtime implementations. Alpha.5 removed bare-factory
  values from the root editor options. The documented module pairing defines
  the supported bootstrap boundary.
- raw generated `@breditor/wasm` classes, methods, handles, TypeScript glue,
  synchronous initialization, binary import, and ownership details, apart from
  the no-argument default initializer and module namespace/probes needed by the
  supported high-level pairing;
- the unpublished `breditor-core` and `breditor-wasm` Rust APIs, module layout,
  trait implementations, error types, and in-memory representations;
- operation, transaction-request, editor-state, commit, local-log entry,
  local-log checkpoint, Local Log Frame, local-log recovery/tail/compaction,
  storage-root, local-log storage-generation, selected-storage normalization,
  and schema-admission formats and state machines, including their experimental
  V2 generations and the property-preserving Rust-only V3 operation/state/
  transaction/commit/session generations, plus the feature-gated heading-operation,
  transaction and session-checkpoint V4 codecs (not enabled in browser storage);
- internal renderer generations, AST/DOM map identity, engine observations,
  history stamps, delivery tokens, queue receipts, storage attempt IDs, writer
  epochs, replay tombstones, and other process-local identities; and
- the repository's React example, benchmarks, test fixtures, build scripts,
  internal size layout, undocumented import paths, and any direct
  `@breditor/reference-highlight/dist/*` import.

In particular, the advanced local-log and storage-generation work is not the
supported IndexedDB Session Checkpoint Profile V1. Exported Rust proof types or
documented experimental bytes do not make those designs a browser durability
contract. Promoting any excluded surface requires an explicit public contract
in a later release; incompatible promotion or redesign uses a new incompatible
application version, a new format version, or a new Wasm ABI as appropriate.
