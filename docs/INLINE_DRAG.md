# Inline drag-and-drop

The local `RichDomEditor` (`@breditor/experimental-rich-content`) and the shared
`SharedDomEditor` (`@breditor/collaboration`) both handle native drag-and-drop of selected
inline content. It is always on; there is nothing to mount. Both editors use one
implementation, `mountRichTextDragPort(port)`, behind a small host port
(`RichTextDragPort`), exported from the package root and from
`@breditor/experimental-rich-content/rendering`.

The browser never edits the editable DOM on a drop: every drop over the surface is
prevented, and the result is published through the Rust owner.

## Dragging out

`dragstart` on a non-collapsed selection clears the browser's own serialization and writes
exactly the flavors Copy writes for that selection: `text/plain`,
`application/x-breditor-rich+json`, and `text/html`/`text/markdown` when a clipboard
interchange adapter is configured. A drag with nothing to copy is refused. A read-only
editor allows only `copy` (`effectAllowed="copy"`), so content can be dragged out of it but
never moved.

## Drop cursor

While content is dragged over the surface, `.breditor-text-drop-cursor` is a caret-like
vertical line at the resolved drop position. It is `aria-hidden="true"` and `inert`, and
it never takes focus or pointer events. Its position comes from
`document.caretPositionFromPoint` (or `caretRangeFromPoint`), mapped through the same DOM
projection as the selection (`richTextDropPoint`). A point over a mention chip snaps to the
chip's nearer edge. Other non-editable islands, such as images and task checkboxes, are not
targets. The nearest `contenteditable` ancestor decides, so editable text nested inside an
island (an image caption inside its non-editable figure) is a target like any other text.

The cursor has `data-state="valid" | "invalid"` and, over a refused target,
`data-drop-rejected="<reason>"`. Theme it with `--breditor-drop-color` and
`--breditor-drop-invalid-color` (shared with the block drag handle). Over a refused target
the editor claims the event and sets `dropEffect="none"`, so the browser shows its no-drop
cursor and no drop is delivered.

## Drops inside the same editor

A drag is recognised as this editor's own by a private DataTransfer type
(`application/x-breditor-drag-<nonce>`, one nonce per mounted editor) written at
`dragstart` and checked on every `dragover` and `drop`. No "dragging" flag is kept, so a
drag whose source node is re-rendered mid-drag, and whose `dragend` therefore never
reaches the document, cannot make a later foreign drop look internal.

Such a drop is planned by `resolveRichTextDrop(model, selection, target, effect)`. Mentions
are atomic here too: source endpoints inside a mention expand outward and a target inside
one moves to its nearest edge (`snapRichTextDropSource`, `snapRichTextDropTarget`),
exactly as the Rust selection admission snaps them.

| Result | Meaning |
| --- | --- |
| `drop` | A move or copy of the source range to the target. |
| `unchanged` | A move to either edge of its own source. Nothing is published. |
| `rejected: inside_source` | The target lies strictly inside the dragged range, in reading order for a multi-block range. |
| `rejected: source` | The selection is not a nonempty text range, or, on an owner older than drop version 2, a move of a multi-block range that crosses containers (see [Multi-block drops](#multi-block-drops)). Node, grid and document selections can be dragged out, but not dropped inside the editor. |
| `rejected: not_editable` | The pointer is not over editable text. |
| `rejected: incompatible` | Formatted text into a code block, or a multi-block range into a code block, caption or section summary. |
| `rejected: read_only` | The editor is read-only. |

**Move or copy.** A drop is a move by default. Holding Alt/Option on Apple platforms, or
Ctrl elsewhere, makes it a copy (`richTextDropEffect`).

**Typing groups.** Under `typing-v1` history the open typing group is closed first, and the
drop is planned against that fresh publication, so a drop never merges into typed text.

**Local editor.** The drop is one guarded native command, at the planned revision:

```ts
{kind: "dropText", data: {source: <text selection>, target: <point>, effect: "move" | "copy"}}
```

The Rust session method `RichLocalSession::drop_text`
(`crates/breditor-core/src/rich_content/local_session/drop_text.rs`) plans two existing
`ReplaceTextRange` actions: delete the source, then insert the source's exact `TextFragment`
at the target. The second is captured against the staged post-deletion snapshot. Both are
dispatched as one group, so a move is one Undo step, never a copy and delete in two
history entries. Every run keeps its formats. A mention moves whole, with its entity
reference, and is never re-read from a clipboard or re-allocated. The dropped text is
selected afterwards. The command refuses a collapsed or multi-block source (multi-block drops
use `dropGeneralText`), or a target inside the source, with `breditor_rich.text_drop`.
Grammar, mention, restricted-editing and read-only rules are enforced by the ordinary
admission, and every refusal publishes nothing.

**Shared editor.** The drop is lowered by `sharedTextDrop` to one guarded shared batch at
the planned revision:

```ts
{commands: [
  {kind: "replace_text_range", data: {anchor: start, focus: end, runs: []}},       // move only
  {kind: "replace_text_range", data: {anchor: target, focus: target, runs: [...]}}, // exact source runs
 ], selectionUpdate: {kind: "set", value: <the dropped range>}}
```

`sharedTextDrop` applies the same mention snapping to its source and target, refuses a
target inside the source, and maps the target offset through the deletion exactly as the
local command maps it.
Rust stages the commands in order and adopts the group only if every part is admitted. It
is one writer-local Undo step. A concurrent remote edit either arrives before the drop
(and the source selection and model are mapped through it) or after it (and the existing
range semantics converge). A stale plan gets `stale_observation`, and nothing is
published. No new replicated command or merge rule is added.

## Multi-block drops

A text selection that spans several text blocks can be moved or copied inside the editor too,
as one Undo step. The planner and the native owner apply these rules:

- **Inside the source.** A target strictly between the range's start and end, in reading order,
  is `inside_source`. A move to either end of its own range is `unchanged`.
- **What can move.** Any multi-block text range. The source is deleted exactly as Delete deletes
  the same selection. Blocks of one flow (sibling paragraphs and headings, with any images or
  tables between them) and the leading blocks of sibling list or task items use the joined
  deletion: the first block keeps its prefix plus the last block's suffix. A range that crosses
  containers, such as the tail of a quote and the start of the paragraph after it, uses the
  covered deletion: both boundary blocks are trimmed in place (never joined), wholly covered
  blocks are removed, and a retained table cell, container body or list item whose required
  paragraph would be left empty gets a fresh empty paragraph (a floor). Floor identities come
  from the drop's allocation, after the capture's. A selection across containers is a general
  range, so it can be dragged at all only where general range editing is on (local
  `rangeEditing: "general-v1"`, shared `enableGeneralRanges()`), as for Copy and Delete.
  Cross-container moves need drop version 2
  (local `generalTextDropVersion()`, shared `general_text_drop_version()`); older owners refuse
  them as `source`, and any range can still be copied.
- **Where it can land.** The target block is split around the drop, so it must be a paragraph or
  a heading outside a caption. A code block, a caption or a section summary is `incompatible`.
- **Result.** The dropped content is the same capture Copy makes, re-keyed with fresh block
  identities. If its first block is a paragraph or heading, its text joins the target block
  before the drop point. If its last block is a paragraph or heading, its text starts the
  target's suffix, which gets a fresh identity. Whole blocks in between are inserted between the
  two. Dropping `bc` / `de` at `X|Y` gives `Xbc` / `deY`, the inverse of the deletion that
  removed them. Every run keeps its formats, and the dropped content is selected afterwards.

**Local editor.** One guarded native command at the planned revision, with the host's fresh
clipboard allocation and suffix identity:

```ts
{kind: "dropGeneralText", data: {source, target, effect: "move" | "copy",
  allocation: {prefix, replica, counter, lamport}, right: "<fresh block id>"}}
```

`RichLocalSession::drop_general_text`
(`crates/breditor-core/src/rich_content/local_session/drop_general_text.rs`) plans, against
staged snapshots: the joined `ReplaceTextRange` deletion of the source (move only), then at the
target mapped through it a `ReplaceTextRange` insertion of the leading text, a `SplitTextBlock`,
an `InsertBlocks` of the middle blocks and a `ReplaceTextRange` insertion of the trailing text.
They are dispatched as one group. A cross-container move plans a `ReplaceCoveredRange` deletion
(with its floors) in place of the joined one. A target inside the source and a single-block
source are refused with `breditor_rich.text_drop`. Identities are allocated only after the source
and target are admitted, and every refusal publishes nothing.

**Shared editor.** One guarded call, `SharedRichEditor.dropGeneralText(source, target, effect,
prefix, right)`, on owners with `general_text_drop_version()` `"1"` or `"2"`
(`supportsCrossContainerTextMove()` is true for `"2"`). Rust plans the same native drop and lowers
it to one batch of existing commands: `paste_flow_at_text` at the original caret (or
`split_text_block` when no whole block sits in between), `replace_text_range` insertions of the
two merged ends, then the source deletion mapped through them. A joined deletion is one
`replace_text_range`. A cross-container deletion is the core's covered plan, re-planned against
the tree the insertions leave: floor `paste_blocks` with the same floor identities, one
`replace_text_range` trim per boundary block and `delete_block` for wholly covered blocks. Core
checks that inserting first and deleting last reaches the same tree as deleting first, and
otherwise refuses the move (it can still be copied). The final tree is the one the local owner
publishes. It is one writer-local Undo step, and
no new replicated command or merge rule is added. A peer's concurrent edit converges like any
other edit against these commands and survives the writer's Undo. Journal replay and checkpoints
restore the batch exactly.

## Drops from outside

A drop that did not start in this editor goes through the ordinary paste path. This
includes other applications and other Breditor editors on the same page.

**Between two editors on one page** a plain drop moves the text; the copy modifier (Option on
macOS, Ctrl elsewhere) copies. The target pastes the private rich clipboard flavor, so formats and
structure arrive as they would from Copy and Paste, with fresh identities. Then, only if that
paste changed the target's document, the source editor removes exactly the dragged range, as
Delete would. The move is two publications in two owners (one may be local and the other shared),
so it is not atomic: each editor gets its own Undo step, and undoing the source restores its text
without touching the target. The source removes its range only when its document is still the one
the drag started from; if anything changed it in the meantime (typing, a remote peer edit), the
source keeps its text and the drop is a copy. A read-only source, a drop the target refuses, a
paste that changes nothing and a paste that does not complete during the drop (an opt-in Markdown
paste prompt, say) also leave the source unchanged, as does a whole-document (select-all)
selection, which drags as a copy. Focus stays in the target.

Each mounted editor records its open drag under its private drag type in a page-level registry;
the target looks up the source there, so this works only between editors in the same JavaScript
realm. The record is cleared on `dragend`, on the next drag from that editor and when the editor
is disposed, so a source detached mid-drag never leaves a stale move behind. Hosts that implement
their own `RichTextDragPort` opt in with `removeDragSource`; without it a drag out of that editor
is always a copy. The caret is
placed at the drop position, then the same code that handles `paste` reads the
`DataTransfer` (private rich JSON, the configured HTML/Markdown interchange, or plain
text). A read-only editor refuses foreign drops. Files keep the existing file-drop
behaviour (`onFiles` / `onDocumentFiles`).

## Browsers

The rich browser spec `experiments/rich-browser/text-drag.spec.mjs` drives real mouse drags
against the release Wasm owner in Chromium, Firefox and WebKit (Playwright's builds): a
move with one Undo step, a modifier copy, and a refused drop into the source. Chromium on
macOS starts a text-selection drag only after the press is held briefly, so the spec waits
before moving. No engine needed a fallback. The installed-editor spec
`experiments/editor-browser/text-drag.spec.mjs` drives real mouse drags of multi-block
selections in the three engines: a local move with one Undo step, a shared move that converges
on the peer and keeps an unsynchronized peer edit through Undo, and drags between two editors
on one page: a local→local move (one Undo step in each editor), the copy modifier, a source edited
mid-drag that stays a copy, and a shared→local move. The shared browser spec
`experiments/shared-browser/text-drag.spec.mjs` drives the same real drags against two
shared Rust/Wasm writers in the same three engines: a move into an image caption converges on
both peers and one writer-local Undo reverts it, a drag in the second writer keeps the
peer's concurrent edit through its Undo, and a drop into the source publishes nothing.
Cross-container moves (the tail of a quote and the start of the next paragraph) are driven with
real mouse drags by `experiments/rich-browser/text-drag-cross-container.spec.mjs` (one native
command and one Undo step) and `experiments/shared-browser/text-drag-cross-container.spec.mjs`
(one shared batch, convergence, and an Undo that keeps the peer's concurrent edits to both
trimmed blocks). The native contracts are `crates/breditor-wasm/tests/rich_drop_general_text.rs`
and `crates/breditor-collaboration/tests/shared_general_text_drop_contracts.rs`, which pin the
same trees, floors included, for local and shared owners. Native Safari, touch-initiated drag (iPadOS
and Android) and assistive-technology drag were not tested.

## Not covered

- Moving node, grid or document selections. They can be dragged out as a copy. Use the block drag handle
  ([BLOCK_DRAG.md](BLOCK_DRAG.md), [SHARED_BLOCK_DRAG.md](SHARED_BLOCK_DRAG.md)) to move
  whole blocks. The handle moves a selected range of sibling blocks as one Undo step, and
  it supports touch and pen with a long press.
- Touch-initiated inline text drag. It is left to the platform and is not tested. Touch
  block moves use the block drag handle.
- An atomic move between two editors. A move is two separate publications with one Undo step in
  each editor, and falls back to a copy when the source changed during the drag (see
  [Drops from outside](#drops-from-outside)). Editors in different windows or frames copy.
- Auto-scrolling while dragging is left to the browser.
- Keyboard equivalent: Cut and Paste.
