# Shared block drag handle

`mountSharedBlockDrag(editor, options)` from `@breditor/collaboration` adds an opt-in
block drag handle to a mounted `SharedDomEditor`. It sits on top of the existing
typed `move_block` shared command. It does not add a new mutation path.

```ts
import {mountSharedEditor, mountSharedBlockDrag} from "@breditor/collaboration";
const editor = mountSharedEditor(host, {core});
const drag = mountSharedBlockDrag(editor, {policy: "sibling-v1"});
// later
drag.dispose();
```

Editors that do not call it behave exactly as before: no handle, no extra listeners, and
no reserved shortcut.

## Mutation contract

- Every accepted pointer drop or keyboard move sends exactly one
  `{commands: [{kind: "move_block", data: {block, parent, before}}]}` dispatch through
  `SharedDomEditor.execute`. A selected range of sibling blocks sends one dispatch with one
  `move_block` per block instead (see [Multi-block moves](#multi-block-moves)). The moved block keeps its block ID. Nothing is copied,
  deleted or re-inserted, and the DOM is never edited directly.
- The dispatch is guarded by the revision of the publication the move was planned
  from. A stale plan gets `stale_observation` and nothing is published.
- Rust `MoveBlock` stays the final authority. It rejects a missing source, a
  destination inside the source subtree, a before-anchor in another parent, a move that
  would leave a list or task item without its lead line, and any result that breaks the
  rich grammar (see [Native admission](#native-admission)). It stages the whole group and
  adopts it only if every part succeeds, so a refusal is never a partial change. The
  handle reports the refusal as `onReject({reason: "native", native})`, where `native` is
  the typed reason when Rust gave one, and the editor's own `onError` and status line
  still receive the error.
- One accepted move is one native publication, so one Undo step reverses it. Under
  `typing-v1` history the handle closes the open typing group first, so a move never
  merges into typed text.

## Semantic drop targets

A drop target is `{anchor, side: "before" | "after"}` on a rendered block.
`resolveSharedBlockMove(model, block, target, policy)` turns it into the existing
command or a typed rejection:

| Result | Meaning |
| --- | --- |
| `move` | Ready-to-dispatch `move_block` with the final `parent`/`before`. |
| `unchanged` | The drop would keep the current position. Nothing is dispatched. |
| `rejected: cyclic` | The anchor is inside the moved block's subtree. |
| `rejected: cross_container` | `sibling-v1` only: the anchor is in a different container. |
| `rejected: grammar` | The destination container does not admit this block type. For example, a paragraph cannot go directly into a list, a list item cannot go into a flow container, and a table cannot go into a table cell. |
| `rejected: empties_source` | The move would leave its source container with no children (all containers require at least one). |
| `rejected: item_lead` | A list or task item would no longer start with a paragraph or heading. |
| `rejected: not_movable` / `invalid_target` | The block or anchor is a table row or cell (use the row and column axis moves), an image caption, or another block outside a known container. |
| `rejected: read_only` / `unknown_block` / `boundary` | Read-only view, a missing ID, or a keyboard step at the edge of its container. |

Policies:

- `sibling-v1` (default) reorders a block only inside its current container.
- `flow-v1` also offers grammar-legal moves between flow containers: the document,
  blockquotes, list and task item bodies, and table cells. A table cannot be moved into
  a table cell.

The planner mirrors the closed V1 and V2 child grammars. Any rule it does not model
is still enforced by Rust, as described above.

During a pointer drag, the resolver starts at the deepest rendered block under the
pointer and works outward. It uses the first ancestor that admits the drop. For
example, when you drag a top-level paragraph over a paragraph inside a blockquote,
under `sibling-v1` it resolves to "before/after the blockquote".

## UI

- **Handle.** One floating `button.breditor-block-drag-handle` follows the hovered
  block, or the caret's block when the editor or handle gets focus. On the lead line
  of a list or task item, the handle stands for the whole item. It is hidden while the
  editor is read-only.
- **Drop cursor.** `.breditor-block-drop-indicator` is a horizontal line on the
  before or after edge of the resolved anchor. It has
  `data-state="valid" | "invalid"`, and the layer gets
  `data-drop-rejected="<reason>"` over a refused target. You can theme it with
  `--breditor-drop-color` and `--breditor-drop-invalid-color`.
- **Pointer.** Press the handle and move the pointer. Release to drop. Escape or
  `pointercancel` cancels the drag. While the pointer is within 48 px of the top or bottom
  edge of the editor's scroll container (the nearest scrollable ancestor, or the page), the
  container scrolls and the drop target follows. `autoScroll: false` turns this off.
- **Touch and pen.** See [Touch and pen](#touch-and-pen).
- **Keyboard on the focused handle.** The handle comes after the surface in tab order.
  - Enter or Space picks the block up (`aria-pressed="true"`).
  - The arrow keys and Home/End cycle through every admitted destination in document
    order, as listed by `sharedBlockDropTargets`, and show the drop cursor.
  - Enter or Space drops the block. Escape or blur cancels.
  - Alt+Shift+ArrowUp/ArrowDown moves the block one sibling slot.
  - Escape outside move mode returns focus to the editor.
- **Keyboard in the editor surface.** Alt+Shift+ArrowUp/ArrowDown moves the caret's
  block one sibling slot. This shortcut is reserved only while the handle is mounted.
  No existing shared or rich keymap binds it (Alt+PageUp/PageDown is flow navigation).
  On macOS it does replace the native Option+Shift+Up/Down "extend selection to
  paragraph" shortcut, so `editorShortcut: false` leaves those keys to the browser; the
  same keys on the focused handle keep working.
- **Busy editors.** A move requested while the editor is busy or composing is refused
  (`onReject` with `native`), never queued: a queued plan would be stale by the time
  the current work publishes. Success is reported only after the revision advanced.
- **Announcements.** Results are announced through a polite `role="status"` live
  region inside the layer.

## Multi-block moves

When a text selection spans several blocks, the handle carries the contiguous sibling
range the selection stands for (`richSelectionBlocks` / `sharedSelectionBlocks`):

- The range is the children of the lowest common container that hold the anchor and the
  focus, plus every sibling between them, in document order. A selection from paragraph
  `a` into the second item of list `L` carries `a`, `b` and `L`. A selection across
  three list items' lead lines carries the three items.
- An item's lead line stands for the item, as with the caret, so a selection from an item's
  lead line into its nested list carries the item. Table rows and cells stand for their
  table.
- The handle shows the range (`aria-label` "Move 2 blocks") when the hovered or focused
  block, or one of its ancestors, is in it. Otherwise it carries just that block. Keyboard
  pick-up and Alt+Shift+Arrow, on the handle or in the surface, use the same range.

`resolveRichBlockRangeMove(model, blocks, target, policy)` (shared:
`resolveSharedBlockRangeMove`) applies every rule of the one-block planner to the range as a
whole: `cyclic` when the anchor is inside any moved block, `cross_container` under
`sibling-v1`, `grammar` when the destination refuses any block, `empties_source`,
`item_lead`, and `not_movable` when the blocks are not existing, contiguous, in-order
siblings. A drop onto any block of the range is `unchanged`. More than 64 blocks (the
native group and batch ceiling) is `rejected: too_many`. A one-block range resolves exactly
like `resolveRichBlockMove`.

The result is one retained-ID move per block, all with the same `parent` and `before`.
Rust admits each step on its own, so the planner orders the steps so that every
intermediate tree is legal too. Forward order keeps the destination item's lead line.
Reverse order (the last block first, then each block before the one after it) keeps the
source item's lead line.

The shared editor sends the range as one guarded batch at the planned revision:
`{commands: [{kind: "move_block", …}, {kind: "move_block", …}]}`. Rust stages the whole
batch and adopts it only if every command succeeds. It is one publication and one Undo
step. No new replicated command was added, and the shared format is unchanged. A batch is
already the shared grammar's unit of one atomic change. The local editor sends one native
`commandGroup` of `moveBlock` steps instead (see [BLOCK_DRAG.md](BLOCK_DRAG.md)).

`onMove` and `onReject` add `blocks` for a range of two or more. `activeBlocks()`,
`moveBlocks(blocks, target)` and `stepBlocks(blocks, direction)` are the programmatic
equivalents.

## Native admission

Rust `move_block` refuses with a typed `MoveBlockError` (`breditor_collaboration::Error::MoveBlock`).
Its stable `code()` uses the planner's reason names, and the display string carries it as
`move_block rejected (<code>): …`, which is what crosses the WebAssembly boundary:

| Code | Variant | Refused when |
| --- | --- | --- |
| `unknown_block` | `Source` | The moved block is not visible. |
| `cyclic` | `Cycle` | The destination parent is the moved block or one of its descendants. |
| `invalid_target` | `Anchor` | The before-anchor is missing or not a child of the destination parent. |
| `item_lead` | `ItemLead { item }` | A list or task item the move touches would no longer start with a paragraph or heading, including an item left with no children. `item` is that item's block ID. |
| `grammar` | `Grammar` | The destination does not admit the block (for example a paragraph directly in a list, a list item in flow, a task item in a bullet list, a table in a table cell), so the placement did not land as requested. Also a moved section summary, and a block placed before a section's summary (the summary stays the section's first child). |
| `empties_source` | `EmptiesSource { container }` | The move would leave the container it leaves (a blockquote, table cell, list, section or the document) with no children, or a collapsible section with only its summary. `container` is that container's block ID. List and task items report `item_lead` instead, and an image may still lose its caption. When the destination also refuses the block, `grammar` is reported first, in the planner's order. |

The handle maps a recognized code to `onReject({reason: "native", native: "<code>"})` and
announces that reason's message instead of the generic one.

**Source and section shape.** These are the local core rules as well
(`RichActionError::FlowWouldBeEmpty`, `MoveSource` and the section grammar), checked on the
same simulated projection. They used to be refused only by the TypeScript planner. A move
that empties its source container, or leaves a section with only its summary, is
`empties_source`. Moving a summary, or placing a block before a section's summary, is
`grammar`. Like the lead-line rule, they apply only when a writer authors the move, so
journals recorded before this rule replay unchanged.

**Lead line.** This is the local core rule (`RichActionError::MoveItemLead`). Before each
step, the move is simulated on the current projection. The source item (or, for a move
inside one item, the reordered item) and the destination item must each still start with
a `breditor/paragraph` or `breditor/heading`. A move that puts a nested list, blockquote,
table or image first in an item is refused, and so is a move that takes the item's last
lead block away.

**Per step, like the local group.** Each `move_block` in a batch is admitted against the
tree left by the previous steps, as the local `commandGroup` admits each `moveBlock`. A
batch whose final tree is legal but whose intermediate tree strands an item (the forward
order for moving `[lead, nested]` after `tail`) is refused as a whole. The planner already
emits the reverse order for that case.

**Authoring only.** The lead line is checked when a writer authors a move
(`RichReplica::apply`, `SharedDomEditor.execute`). It is not re-checked when:

- **A remote update is merged.** The replication engine merges remote placements and never
  re-admits them, so no replica can refuse another's admitted change and diverge.
- **A saved journal is replayed.** Replay re-executes entries that were admitted when they
  were authored. A journal written before this rule existed still restores.

Both cases are pinned by fixtures written by the code before this rule
(`crates/breditor-collaboration/tests/fixtures/shared-move-block-pre-lead-rule`). A journal
whose move stranded an item's nested list restores byte for byte to the same document.
An old peer's frame that emptied a task item merges to the same document. Later moves are
admitted against that projection with the current rule.

**Input rules are authored moves.** The shared lowering of Markdown backward list joining
(`list-join-*`, `task-join-*` in [RICH_INPUT_RULES.md](RICH_INPUT_RULES.md)) appends the
fresh one-item list to the end of the target list's last item with an authored `move_block`.
It goes through the same admission and passes, because it appends after that item's lead
line. A join that broke the rule would be refused like any other move, and the input rule
would then stay literal. The two-writer input-rule matrix covers every join row.

Each step is checked once: the shape checks (`unknown_block`, `cyclic`, `invalid_target`)
and, when authoring, the lead line read one projection before the step mutates anything.

**Concurrent moves.** Two moves can each be valid alone and together strip an item of
every lead block. For example, item `J` has `[heading, paragraph]`, writer A moves the
heading out and writer B moves the paragraph out. After the merge, `J`'s causal children
start with a nested list, or there are none. The projection then puts the item's
deterministic fallback paragraph first (the same projection rule that already exists for
list and task items), so every replica shows the same empty lead paragraph and converges.
Later local moves are admitted against that projection. A paragraph moved in front of the
nested list becomes the real lead line, and the fallback disappears. Each writer's Undo
still restores only its own move.

Emptying other containers (a blockquote or table cell) is unchanged by this rule. The
planner refuses it as `empties_source`, and the projection shows a fallback paragraph if a
host sends such a move directly.

**Planner and native codes for an emptied item differ.** The planner checks emptiness first
for every source container, so a drag that would leave a list or task item with no children
is rejected *before dispatch* as `empties_source`. Rust has no emptiness rule. It refuses
the same move as `item_lead` (an item with no children has no lead line), which a host only
sees when it sends the move directly. Both codes are kept on purpose:

- `empties_source` also covers containers Rust does not refuse (quotes, cells, details).
- `item_lead` is the code of the local core rule.

So a host that classifies refusals should treat `empties_source` from the planner and
`item_lead` from the native owner as the same outcome for items. Every other planner
`item_lead` (a non-text first child, or the forward order of a range) is also native
`item_lead`.

## Touch and pen

The handle uses Pointer Events for every pointer type. It never uses HTML5 drag events
(`draggable` stays false, and `dragstart` on the handle is prevented).

- **Long press on the handle only.** A touch or pen press on the handle starts a drag
  after `longPressMs` (default 400 ms). Lifting first is a tap. Moving more than 10 px
  first abandons the press. Touches on text are never intercepted. They only move the
  handle to the touched block (passively), so scrolling, the caret, text selection and
  the platform selection handles keep working.
- **Touch target.** After a touch or pen press, or on a coarse pointer
  (`@media (pointer: coarse)`), the handle is 44 × 44 CSS px. The handle keeps
  `touch-action: none`, so a press that starts on it never pans the page. Its long-press
  context menu and callout are suppressed.
- **Pointer capture.** The drag captures the pointer on the handle and releases it at the
  end. The same semantic drop resolver, drop cursor and edge auto-scroll as the mouse are
  used.
- **Cancellation.** Nothing is published when the drag ends through `pointercancel`,
  `lostpointercapture`, Escape, an orientation change, a page or container scroll that
  the edge auto-scroll did not cause, or the editor becoming read-only (from its
  publication notification or the next pointer move). A scroll during the long press also
  abandons the press.
- **Same mutation.** A touch drop sends exactly the same single retained-ID move (or range
  group) as a mouse drop, with one Undo step. `onMove` adds `pointerType: "touch"` or
  `"pen"`.

## Not covered

- Native drag-and-drop of blocks between editors, and from or to outside the editor.
  File drop keeps its existing `onFiles` path.
- Moving a non-contiguous selection, or a range that is not siblings in one container,
  other than through its lowest common container as described above.
- Touch drag is qualified with Playwright device emulation (owner decision 2026-12-08):
  `experiments/rich-browser/block-drag-touch.spec.mjs` runs Chromium as an Android phone
  (Pixel 7 profile, trusted CDP touch input) and WebKit as an iPhone (iPhone 15 profile,
  touch-pointer events), plus a desktop touch context in Firefox, with jsdom pointer-event
  tests beside them. Physical iOS and Android devices and a real stylus are not tested in CI;
  a real-device check is a release-candidate checklist item in
  [V1_RELEASE_PLAN.md](V1_RELEASE_PLAN.md#known-risks-and-manual-checks).

Native drag-and-drop of selected inline text (one guarded `replace_text_range` batch, a
general drop cursor, and foreign drops through the paste path) is always on and documented
in [INLINE_DRAG.md](INLINE_DRAG.md).

The single-user `@breditor/experimental-rich-content` owner has the same handle through
`mountRichBlockDrag`, backed by the local `moveBlock` action. See
[BLOCK_DRAG.md](BLOCK_DRAG.md). Both editors share one handle and planner
implementation behind `mountRichBlockDragPort`; this package's `Shared*` exports are
thin adapters that keep their existing names and the `move_block` command.
