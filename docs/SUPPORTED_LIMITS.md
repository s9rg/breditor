# Supported limits

These are the supported V1 limits for documents, tables, images, history and
peers. A document, paste or command within them is supported; one past them is
refused with the stable code listed here, and nothing is published. The
defaults are the supported values: hosts may only lower the limits that are
configurable, and V1 does not raise any default.

This page states limits and refusals only. It makes no performance claim at
the limits; measured latency and memory live in [SIZE_BUDGETS.md](SIZE_BUDGETS.md).

Pass criteria at a supported limit (owner decision, 2026-12-23): the editor
works correctly at the limit, refuses one past it with its named error,
changes nothing on refusal, and reopens intact. Timings at the limits are
evidence and are not judged; the approved budgets in
[SIZE_BUDGETS.md](SIZE_BUDGETS.md#approved-v1-performance-budgets) remain the
bar for ordinary documents.

"Where" uses these entry points:

- **load**: `createEditor` (local) and opening a shared owner from a document.
- **restore**: `restoreEditor`, `restoreTypingEditor`, `restoreDocumentEditor`
  and `restoreDocumentTypingEditor`.
- **paste**: `pasteDocumentClipboard` and the `pasteFlowClipboard`,
  `pasteGridClipboard`, `pasteInlineClipboard`, `pasteFlowAtText` and general
  paste commands.
- **insert**: commands that add content, such as `insertBlocks`, `insertTable`,
  `insertTableRow`, `insertTableColumn`, `mergeTableCells` and `insertImage`.
- **shared**: shared owner open, restore and join (`breditor-collaboration`).
- **relay**: the experimental relay (`experiments/relay`).

## Local typed limit refusals

The local Wasm editor reports a limit as one of three codes. They replace the
generic code (`document_rejected`, `checkpoint_rejected`,
`document_checkpoint_restore`, `document_typing_checkpoint_restore`,
`document_clipboard_admission`, `command_rejected`) only when a limit caused
the failure. Any other failure keeps its existing code. Core classifies the
cause with `RichLimitCause::limit_cause()`, which returns a `RichLimit`. No
diagnostic text is parsed.

| Code | Cause | Produced at |
| --- | --- | --- |
| `breditor_rich.document_limit` | A document resource limit (table below), or the 1 MiB rich clipboard byte budget | load, restore, paste (clipboard decode and post-paste admission), insert, and any local edit that would grow the encoded document past 16 MiB |
| `breditor_rich.table_limit` | A table row, column, base-cell or merge ceiling | load, restore, paste, insert |
| `breditor_rich.image_limit` | The edit would grow the document past 1024 images | paste, insert (growth only) |

All three are translated in every shipped locale (`ar`, `de`, `es`, `fr`, `uk`).

## Document

`DocumentLimits::default`. Hosts can lower these values but cannot raise them.

| Limit | Value | Where | Refusal |
| --- | --- | --- | --- |
| Encoded Document V2 JSON | 16 MiB | load; every local edit (growth only) | `breditor_rich.document_limit` (at restore, the 16 MiB checkpoint budget fires first: `checkpoint_rejected`) |
| Node depth | 64 | load, restore, paste, insert | `breditor_rich.document_limit` |
| Nodes (elements and text) | 100,000 | load, restore, paste, insert | `breditor_rich.document_limit` |
| Children of one element | 10,000 | load, restore, paste, insert | `breditor_rich.document_limit` |
| UTF-8 bytes in one text leaf | 1 MiB | load, restore, paste, insert | `breditor_rich.document_limit` |
| UTF-8 text bytes in the document | 8 MiB | load, restore, paste, insert | `breditor_rich.document_limit` |
| Formats on one text leaf | 32 | load, restore, paste, insert | `breditor_rich.document_limit` |
| Properties on one element or format | 128 | load, restore, paste, insert | `breditor_rich.document_limit` |
| Property value depth | 32 | load, restore, paste, insert | `breditor_rich.document_limit` |
| Property values in the document | 10,000 | load, restore, paste, insert | `breditor_rich.document_limit` |
| UTF-8 bytes in one property string | 64 KiB | load, restore, paste, insert | `breditor_rich.document_limit` |
| UTF-8 property string bytes in the document | 1 MiB | load, restore, paste, insert | `breditor_rich.document_limit` |

The encoded-size limit is also checked when each local edit is committed
(`RichLocalSession::commit_content`), so typing, paste, insert, replace and
command groups are all covered. An edit that would make the document's
compact Document V2 JSON longer than 16 MiB (and longer than it was) is
refused with `breditor_rich.document_limit`. Nothing is published: the
document, selection, Undo and Redo stay as they were, and the editor can
still be read, saved and edited. An edit that brings the document to exactly
16 MiB is admitted. Like the image count, the check is growth only: an edit
that keeps or shrinks a document already above the limit is admitted, and
Undo, Redo and checkpoint replay are never refused for it. Each check counts
only the branches that changed since the last check, not the whole document.

Document V2 JSON is not limited by JSON nesting on its own: text at node
depth 64, including formatted text, loads, and the editor's own
`documentJson` at that depth reopens exactly. The preflight's node-depth and
property-depth checks bound how deeply a load recurses. It admits at most
property depth 128, even if a host configures more.

The allocation preflight rejects input far past a limit before validation
runs. It reports the same `document_limit` code.

## Tables

`RichTableLimits::default`. These are fixed ceilings for each table.

| Limit | Value | Where | Refusal |
| --- | --- | --- | --- |
| Rows | 256 | load, restore, paste, insert | `breditor_rich.table_limit` |
| Columns | 128 | load, restore, paste, insert | `breditor_rich.table_limit` |
| Base cells (rows × columns) | 4,096 | load, restore, paste, insert | `breditor_rich.table_limit` |
| Merge records, and retracted merges | 256 each | load, restore, insert | `breditor_rich.table_limit` |

The 10,000-value document budget binds before the cell ceiling. Every base
cell carries at least four property values (cell identity, column, header flag,
and the identity of its required paragraph). Row identities, column records,
merges, and other document content also use this budget, so the effective cell
limit depends on table shape and content. Exceeding the document budget reports
`breditor_rich.document_limit`. The row and column ceilings are reachable on
their own.

In the installed SDK fixture, the measured 49 × 49 table uses 9,886 property
values. A separate 54 × 45 table with the same seed uses exactly 10,000. The
admission test covers typing and Undo at that boundary and an ordinary empty
paragraph that would add one value.
[Installed input workload](SIZE_BUDGETS.md#installed-local-input-latency)

## Images

| Limit | Value | Where | Refusal |
| --- | --- | --- | --- |
| Image nodes in one document | 1,024 (`RICH_MAX_DOCUMENT_IMAGES`) | paste, insert (growth only) | local: `breditor_rich.image_limit`, shared: `breditor_shared.image_limit` |
| Encoded raster file | 10 MiB | client ingest (`admitRaster`) | `RichImageIngestError` `size` |
| Decoded pixels | 32,000,000 | client ingest | `RichImageIngestError` `dimensions` |
| Width or height | 16,384 | client ingest | `RichImageIngestError` `dimensions` |
| GIF frames | 500 (`MAX_GIF_FRAMES`) | client ingest, relay | client: `RichImageIngestError` `dimensions`, relay: wire `invalid_request` |
| GIF composited decoded pixels (frames × logical screen area) | 4 × the decoded pixel limit: 128,000,000 by default (`GIF_DECODED_PIXEL_FACTOR`) | client ingest, relay | client: `RichImageIngestError` `dimensions`, relay: wire `invalid_request` |
| Stored asset bytes (client store) | 100 MiB | client asset store | `RichImageIngestError` `budget` |
| Image files in one insertion | 16 | file selection, paste, drop | `RichImageIngestError` `count` |
| Assets in one relay room | 1,024 (`MAX_ASSETS`) | relay | wire `invalid_request` (`asset store budget`) |
| Stored asset bytes in one relay room | 256 MiB | relay | wire `invalid_request` (`asset store budget`) |

The per-document image count is enforced on growth only. Frozen rich languages
V1–V4 promise that saved documents keep loading, and no image cap existed
before, so:

- load and restore never refuse a document because of its image count;
- a saved document with more than 1,024 images loads, restores and edits
  normally, but no paste or insert may add another image to it;
- undo, redo and checkpoint replay are never refused for image count, because
  they restore content that already existed;
- an edit that removes images, or adds only non-image content, is always
  admitted.

The local check runs when every new content edit is committed
(`RichLocalSession::commit_content`), so it covers all paste and insert paths.
In a command group it runs on each step. On a document already above 1,024
images, a group that removes one image and then inserts one is therefore
refused at the insert step, even though the net count would not change.
The shared owner checks the final image count of each atomic authoring group.
An edit that keeps or reduces an existing above-limit count remains possible.
Owners can still open checkpoints, apply saved version restores, exchange peer
updates and replay Undo/Redo. Concurrent offline edits can each fit their
writer's observed document and still bring the merged document above 1,024.
Later authoring cannot increase that count. The relay's `MAX_ASSETS` bounds
the number of distinct assets in a shared room.

A native timing workload stores 1,024 rasters of 256 KiB (exactly 256 MiB) in
one relay room's asset store, and separately 25 rasters of 10 MiB and one of
6 MiB. One more raster is refused with `asset store budget` in both cases, and
the reopened store keeps the same count and capacity.
[Relay limit timing](archive/qualification/2026-12-23-native-relay-limit-costs.json)

## History

| Limit | Value | Where | Refusal |
| --- | --- | --- | --- |
| Live local undo capacity | default 100, maximum 10,000 | load (`historyCapacity`) | `breditor_rich.capacity_rejected` |
| Local checkpoint history | 1,000 retained entries across Undo and Redo | export and restore | `breditor_rich.checkpoint_read` and `breditor_rich.checkpoint_rejected`, respectively (or the document-scope codes) |
| Local checkpoint JSON | 16 MiB | restore | `breditor_rich.checkpoint_rejected` (or the document-scope restore code) |
| Steps in one command group | 1–64 | insert | `breditor_rich.command_group` |
| Shared journal entries | 1,000 | shared | `breditor_shared.history_limit` (`feasibility budget exceeded: rich journal entries`) |
| Shared journal bytes | 16 MiB | shared | `breditor_shared.history_limit` (`feasibility budget exceeded: rich journal bytes`) |

The checkpoint entry limit counts retained steps, including steps grouped
into a single typing action. Export checks that limit before choosing a
compact encoding. Above the limit the live owner keeps its history and
continues accepting Undo and Redo. The opt-in installed browser case uses
`BREDITOR_TEST_MAX_LOCAL_HISTORY=1` with a packaged consumer and the
`local-typing-history.spec.mjs` case named
“installed local history respects the live and checkpoint entry limits.”
It verifies exact reopen at 1,000 entries and live traversal after reaching
10,000.
[Installed browser case](../experiments/editor-browser/local-typing-history.spec.mjs) [Qualification receipt](archive/qualification/2026-12-05-installed-local-history-limits.json)

The opt-in installed workload `undo-capacity`
([spec](../experiments/editor-browser-latency/undo-capacity.spec.mjs)) times
these limits at the limit and one past in Chromium, Firefox and WebKit: the
default 100 and maximum 10,000 entries with exact Undo walks and eviction of
the oldest entry, a refused capacity of 10,001, and the 1,000-entry checkpoint
with a refused export at 1,001
([record](archive/qualification/2026-12-23-installed-undo-capacity-latency.json),
[summary](SIZE_BUDGETS.md#local-undo-capacity-and-shared-undo-window)).

When full branch records would exceed the checkpoint byte budget, the local
writer can encode the exact history as compact V2 branch changes. The V2
reader checks a separate 128 MiB default replay budget for the base document
and reconstructed replacement branches. Checkpoint budget refusals use the
checkpoint error codes. A document inside a checkpoint still has its own
document and table limits.

Live local history does not keep whole documents per entry. Each entry keeps
its boundary selections and formats plus only the changed part of the edited
block: the changed children, and for a text edit inside one run only the
removed and inserted bytes. Undo and Redo rebuild each boundary exactly from
the live document. Typing into one paragraph therefore retains memory in
proportion to the typed and deleted text, not to the paragraph size times the
history capacity. Edits that change a block's kind or properties, split or
join blocks, or reformat part of a run still keep the changed blocks or runs.
Checkpoint export, reopen and retained asset reads replay one boundary at a
time. No entries are dropped for memory; the entry limits above are unchanged.
[Native measurement](../crates/breditor-core/src/rich_content/local_session/retained_history_bytes.rs)

## Peers

| Limit | Value | Where | Refusal |
| --- | --- | --- | --- |
| Writers in one relay room | 1,024 | relay | wire `invalid_request` (`room writer budget`) |
| Writers per principal | 32 | relay | wire `invalid_request` (`account writer budget`) |
| Principals in one room | 1,024 | relay | wire `invalid_request` (`room account budget`) |
| Live presence peers | 64 | relay | wire `invalid_request` (`presence peer budget`) |
| Presence sessions | 1,024 | relay | wire `invalid_request` (`presence session budget`) |
| Presence bytes (latest frames) | 2 MiB total, 256 KiB per frame | relay | wire `invalid_request` |
| Client presence peers (`maxPeers` ≤ 64) | 64 | shared client | `SharedEditorError` code `presence_full` |
| Live sockets in one relay room | 64 (document server: `limits.socketsPerRoom`, 1–64) | relay | `503` at WebSocket upgrade |

The document server also bounds connections per peer address, request-head
time, failed authentications per address, and each tenant's socket messages,
room creations and decode-worker failures. Their defaults, ranges and refusal
shapes are in
[Connection and address limits](DOCUMENT_SERVER_API.md#connection-and-address-limits)
and [Tenant quotas](DOCUMENT_SERVER_API.md#tenant-quotas).

The same native workload times every relay peer limit above at the limit and
checks the typed refusal one past it: 1,024 principals, 32 writers for one
principal, 1,024 writers, 64 live presence peers, 1,024 presence sessions,
2 MiB of presence frames and a 256 KiB frame, and 64 authenticated sockets
(the 65th upgrade gets `503`). Refusals append nothing to the room log.
[Relay limit timing](archive/qualification/2026-12-23-native-relay-limit-costs.json)

## Paste and clipboard

| Limit | Value | Where | Refusal |
| --- | --- | --- | --- |
| One `execute` command request (includes the `paste*Clipboard` commands) | 1 MiB | insert, paste | `breditor_rich.command_limit` |
| `pasteDocumentClipboard` and `replaceDocumentClipboard` request | 2 MiB | paste | `breditor_rich.document_clipboard_request_budget` |
| Rich clipboard JSON (`RichClipboardJsonCodec`) | 1 MiB | paste | `breditor_rich.document_limit` |
| General inline paste payload | 1,000 runs or 64 KiB | paste (`pasteGeneralInlineClipboard`) | `breditor_rich.command_json` (not yet a typed limit code) |
| Content after paste | every document, table and image limit above | paste | the matching typed code |

The whole-document request is bounded by the 1 MiB clipboard: a 1 MiB
clipboard of escaped text needs about 2 MiB of request, so a full 2 MiB
request can still get `document_limit` from the clipboard budget.

Through `execute`, the 1 MiB command request ceiling applies before the
clipboard's own 1 MiB budget, so oversized command pastes report
`command_limit`.

## Shared owner refusals

The shared Rust owner reports a limit as the payload-free message
`feasibility budget exceeded: <limit name>`. The shared facade turns each
message into a `SharedEditorError` with the same message and a typed `code`
chosen by the limit name (`sharedNativeErrorCode` in `@breditor/collaboration`):

| Code | Limits | Shipped text |
| --- | --- | --- |
| `breditor_shared.document_limit` | Every document limit in the tables above at shared open, restore, join or authoring (`rich document limit`), and the shared owner's own node, depth, run, annotation, text and inserted-block bounds | the local `document_limit` text |
| `breditor_shared.table_limit` | Table rows, columns, base cells and merges (`rich table limit`), and the shared column, cell and merge bounds | the local `table_limit` text |
| `breditor_shared.image_limit` | The 1,024-image growth limit (`rich document image count`) | the local `image_limit` text |
| `breditor_shared.history_limit` | Journal entries and bytes, Undo items, typing and review checkpoints (including the 8,192 comment events, `review resource limit: events`), segmented history and document versions | a history text |
| `breditor_shared.payload_limit` | One request, update, frame, presence message or command expansion that is too large | the local `command_limit` text |
| `breditor_shared.limit` | Any other internal work budget (causal clocks, contributions, witnesses) | the generic size text |

A document or table limit at shared open, restore, join or authoring used
to surface as `contract violation: rich replica schema admission`. It now
reports `feasibility budget exceeded: rich document limit` or
`… rich table limit`. Other schema admission failures keep the contract
message. A few action previews (Markdown input rules, inline property
patches, search, selection and pending formats) admit through errors that carry
no limit cause and still report their contract message. Owners opened directly by the host throw the plain message, so a host
can pass it to `sharedNativeErrorCode`.

The persistent sessions (`SharedPersistentSession`,
`SharedReviewPersistentSession` and `SharedSegmentedPersistentSession`) code
a native refusal while they open or restore, including one thrown by the
host's `create` or `restore` callback. For example, a document whose shared
causal view passes the 4 MiB bound (`rich causal view bytes`) is refused at
open with `breditor_shared.document_limit`. A backup import still reports
`backup_native_replay` for any native rejection.

Every limit name the shared Rust source can report is pinned with its code in
`crates/breditor-collaboration/tests/fixtures/shared-error-messages.json`.
The Rust test scans the source for that list and the JavaScript test checks
the classifier against it. A host catalog that only translates the earlier
single `breditor_shared.limit` code still describes every typed shared limit
code with that text.

## Client raster ingest refusals

Paste, drop, file selection and image replacement admit files through
`RichAssetStore.ingest`. Each refusal is a `RichImageIngestError` with a
`reason` and the code `breditor_rich.image_ingest.<reason>`. The status line
shows the catalog's `imageIngestRefused*` text, translated in every shipped
locale. The English `message` is unchanged.

| Reason | Cause |
| --- | --- |
| `size` | The encoded file is empty or larger than `maxFileBytes` |
| `type` | The bytes are not PNG, JPEG, GIF or WebP, or the declared type differs from the bytes |
| `dimensions` | Width, height, decoded pixels, GIF frames or GIF composited pixels exceed the limits |
| `raster` | The browser, or the GIF frame walk, could not decode the image |
| `budget` | Storing the bytes would exceed `maxStoredBytes` |
| `count` | One insertion selected no files or more than 16 |

An image URL insertion that fails at ingest keeps `size` and `type` as its
`RichImageUrlError` reason. Every other ingest failure is `raster`, as
before. A retained record that differs from the admitted bytes keeps its
existing `asset_raster_conflict` code.

## Behaviors that are intentionally not refusals

- **Local undo eviction.** When local history is full, a new edit evicts the
  oldest undo entry. The edit is never refused.
- **HTML and Markdown import truncation.** Truncating import limits
  (attributes, style attributes, stylesheets, CSS rules and declarations, link
  URLs) drop the excess item. Each dropped item is reported as a
  `resource-limit-*` loss notice. Refusing import limits return
  `{ok: false, error: "resource-limit", limit}`; see
  [the interchange README](../packages/breditor-interchange/README.md#html-import-resource-limits).
- **UI clamps.** Toolbar and panel inputs that clamp a value into range before
  sending a command never reach a limit refusal.

## Tests

`crates/breditor-wasm/tests/rich_supported_limits.rs` covers:

- text: one leaf and total document text at and one past the limit at load;
  one past at `restoreEditor` and `restoreDocumentEditor`; the 1 MiB leaf at
  and one byte past at `restoreTypingEditor` and `restoreDocumentTypingEditor`
  with both checkpoint envelopes below the 16 MiB restore budget; post-paste
  admission through `pasteFlowClipboard` and `pasteFlowAtText` at and one past;
  and the clipboard byte budget through `pasteDocumentClipboard`;
- tables: rows and columns one past at load, restore and paste, plus row insert.
  A two-cell table accepts the 256th merge record and the 256th retraction.
  One more merge is refused at edit and load, with exact checkpoint and
  Undo/Redo through restore;
- images: insert and paste at and past 1,024, including a saved 1,025-image
  document that loads, restores and edits;
- non-limit failures keep their codes, including a malformed document with
  more than 1,024 ordinary validation issues, whose synthetic issue-count
  marker is not a limit.

The focused installed raster test sends two valid PNGs through the file input.
It checks that the owner stores and reopens the image at 10 MiB with identical
bytes. An image one byte larger receives the file-budget error while the live
checkpoint and stored asset records stay unchanged. Run this case against the
same installed consumer used by the editor browser suite.

```sh
node node_modules/@playwright/test/cli.js test \
  -c experiments/editor-browser-raster-boundary/playwright.config.mjs
```

Limit tests still need cases for depth, node count, children, formats, and
properties, plus the `insertTable`, `insertTableColumn`, `insertBlocks`,
`replaceBlocks`, grid, inline and general paste commands. A checkpoint history
entry whose node exceeds a document limit also reports `document_limit` at
restore and still needs a test.
