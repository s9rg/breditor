# Supported limits

These are the supported V1 limits for documents, tables, images, history and
peers. A document, paste or command within them is supported; one past them is
refused with the stable code listed here, and nothing is published. The
defaults are the supported values: hosts may only lower the limits that are
configurable, and V1 does not raise any default.

This page states limits and refusals only. It makes no performance claim at
the limits; measured latency and memory live in [SIZE_BUDGETS.md](SIZE_BUDGETS.md).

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
| `breditor_rich.document_limit` | A document resource limit (table below), or the 1 MiB rich clipboard byte budget | load, restore, paste (clipboard decode and post-paste admission), insert |
| `breditor_rich.table_limit` | A table row, column, base-cell or merge ceiling | load, restore, paste, insert |
| `breditor_rich.image_limit` | The edit would grow the document past 1024 images | paste, insert (growth only) |

All three are translated in every shipped locale (`ar`, `de`, `es`, `fr`, `uk`).

## Document

`DocumentLimits::default`. Hosts can lower these values but cannot raise them.

| Limit | Value | Where | Refusal |
| --- | --- | --- | --- |
| Encoded Document V2 JSON | 16 MiB | load | `breditor_rich.document_limit` (at restore, the 16 MiB checkpoint budget fires first: `checkpoint_rejected`) |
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
| Image nodes in one document | 1,024 (`RICH_MAX_DOCUMENT_IMAGES`) | paste, insert (growth only) | local: `breditor_rich.image_limit`, shared: `feasibility budget exceeded: rich document image count` |
| Encoded raster file | 10 MiB | client ingest (`admitRaster`) | untyped `Error` |
| Decoded pixels | 32,000,000 | client ingest | untyped `Error` |
| Width or height | 16,384 | client ingest | untyped `Error` |
| GIF frames | 500 (`MAX_GIF_FRAMES`) | client ingest, relay | client: untyped `Error`, relay: wire `invalid_request` |
| GIF composited decoded pixels (frames × logical screen area) | 4 × the decoded pixel limit: 128,000,000 by default (`GIF_DECODED_PIXEL_FACTOR`) | client ingest, relay | client: untyped `Error`, relay: wire `invalid_request` |
| Stored asset bytes (client store) | 100 MiB | client asset store | untyped `Error` |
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

## History

| Limit | Value | Where | Refusal |
| --- | --- | --- | --- |
| Live local undo capacity | default 100, maximum 10,000 | load (`historyCapacity`) | `breditor_rich.capacity_rejected` |
| Local checkpoint history | 1,000 retained entries across Undo and Redo | export and restore | `breditor_rich.checkpoint_read` and `breditor_rich.checkpoint_rejected`, respectively (or the document-scope codes) |
| Local checkpoint JSON | 16 MiB | restore | `breditor_rich.checkpoint_rejected` (or the document-scope restore code) |
| Steps in one command group | 1–64 | insert | `breditor_rich.command_group` |
| Shared journal entries | 1,000 | shared | `feasibility budget exceeded: rich journal entries` |
| Shared journal bytes | 16 MiB | shared | `feasibility budget exceeded: rich journal bytes` |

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

When full branch records would exceed the checkpoint byte budget, the local
writer can encode the exact history as compact V2 branch changes. The V2
reader checks a separate 128 MiB default replay budget for the base document
and reconstructed replacement branches. Checkpoint budget refusals use the
checkpoint error codes. A document inside a checkpoint still has its own
document and table limits.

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

## Paste and clipboard

| Limit | Value | Where | Refusal |
| --- | --- | --- | --- |
| One `execute` command request (includes the `paste*Clipboard` commands) | 1 MiB | insert, paste | `breditor_rich.command_limit` |
| `pasteDocumentClipboard` request | 4 MiB | paste | `breditor_rich.document_clipboard_request_budget` |
| Rich clipboard JSON (`RichClipboardJsonCodec`) | 1 MiB | paste | `breditor_rich.document_limit` |
| General inline paste payload | 1,000 runs or 64 KiB | paste (`pasteGeneralInlineClipboard`) | `breditor_rich.command_json` (not yet a typed limit code) |
| Content after paste | every document, table and image limit above | paste | the matching typed code |

Through `execute`, the 1 MiB command request ceiling applies before the
clipboard's own 1 MiB budget, so oversized command pastes report
`command_limit`.

## Shared owner refusals

Shared owners do not report typed limit codes yet. A document or table limit
at shared open, restore or join surfaces as
`contract violation: rich replica schema admission`. Journal limits surface as
the `feasibility budget exceeded: …` messages above. These are plain messages,
not `code` fields. Typed shared limit refusals (for example
`breditor_shared.document_limit` and `breditor_shared.journal_limit`) are
remaining work. They need a coded shared error class and locale entries
first.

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
