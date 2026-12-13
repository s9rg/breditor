# Logical flow navigation and text beside atoms

Native local and shared owners support logical movement between flow stops and
explicit paragraph creation beside selected images, visible tables and horizontal
rules. These are separate commands: moving changes only selection; creating text
is one undoable insertion. Neither changes the original saved formats.

Explicit structural V2 toolbars provide Previous block, Next block, Paragraph
before and Paragraph after. Alt+PageUp / Alt+PageDown request logical movement at
a text edge or from a whole-node selection, including with an empty toolbar.
Enter creates a paragraph after a selected atom; Shift+Enter creates one before.
Ordinary text/code Enter behavior remains unchanged. These shortcuts do not
implement visual line navigation or bidirectional arrow layout. Plain arrow keys
around atoms are routed separately (next section).

## Arrow keys and atoms

The V2+ stock DOM controllers route plain, unmodified arrow keys around atom
blocks when the owner supports flow navigation. Both the local controller and
the shared (collaborative) `SharedDomEditor` use the same planner
(`atom_arrow_navigation.ts`). The atom kinds come from the schema's flow-atom
set (`selected_flow_atom` in Rust, `selectedFlowAtom` in TypeScript): images,
visible tables, horizontal rules and page breaks. There are no other atom block
kinds today; mentions and footnote references are inline.

Before this routing, every engine left a selected atom selected on every arrow
key. A node selection has no DOM range for the browser to move, and the
controllers ignore `selectionchange` while a logical selection is shown.
Native movement also skipped rules and page breaks and dropped the caret into
an image caption. It moved inconsistently into and out of tables: Firefox moved
ArrowRight from the end of a paragraph before a table to its start, and
Chromium moved it to offset one before a rule.

- **Direction.** Up/Down are logical: Up moves before and Down moves after.
  Left/Right follow the computed direction of the text block, so in a
  right-to-left block (block layout "Right to left" or an inherited `dir`)
  ArrowLeft moves after and ArrowRight moves before. A selected atom uses its
  own computed direction, which comes from the host.
- **A block mixing both directions.** When a text block holds strong
  left-to-right and right-to-left characters (`isMixedDirection`), its logical
  edge is not its visual edge, so a horizontal key is never decided from the
  offset. Like a vertical key it is deferred: the native visual move runs from
  any offset, and the plan (move to the logical edge, then `navigateFlow`) is
  applied only if the caret did not move or left the block. Walking such a block
  with one arrow key always reaches the adjacent atom before the text beyond it
  (`experiments/rich-browser/atom-mixed-direction.spec.mjs`, an LTR host with a
  Hebrew run and an RTL host with a Latin run).
- **A selected atom.** The backward key runs `navigateFlow` before and the
  forward key runs it after. The result is the adjacent text edge or atom. At a
  document, cell or caption edge Rust reports a boundary, the atom stays
  selected and the key's default is still prevented.
- **Text next to an image, rule or page break.** A horizontal key at the
  logical text edge selects the atom: offset 0 for the backward key, the end
  for the forward key. Rust plans the destination; the controller only decides
  which keys to route.
- **Vertical keys are checked after the native move.** A collapsed DOM range
  at a soft-wrap point reports the wrong line in every engine. Chromium and
  WebKit report the end of line one as the last line, and Firefox reports the
  start of line two as the first line. So the controller never measures lines.
  For Up/Down next to an atom or table (and at table-caption boundaries) it
  records the caret and lets the native move run. If the caret is still inside
  the same text block and has moved, the move was between wrapped lines, and
  the new caret is synchronized as usual. If the caret left the block or did
  not move, the controller instead applies the plan: move to the text edge,
  then `navigateFlow` (or enter the table). Until then `selectionchange` is not
  synchronized, and a later key settles the pending check first. An engine
  that first moves Down to the end of the last line (macOS) reaches the atom
  on the next Down. In the shared editor, remote frames that arrive while a
  vertical move is pending are held (`holdRemotes`) until it settles, then
  applied. Otherwise the remote re-render would restore the pre-move caret
  and the plan would be stale, so the key would be lost.
- **Status announcement.** A routed key that selects an atom announces it in
  the editor's status region: "Image selected: <alt text>" (or "Image
  selected" for a decorative or unlabelled image), "Horizontal rule selected",
  "Page break selected" or "Table selected". The strings are localized
  (`atomSelected*` catalog keys).
- **Image captions.** Captions are reachable by pointer and with F2 (see
  [Editing inside an atom](#editing-inside-an-atom)). From a caption, native
  movement leaves the image.
- **Tables.** A table holds the caret, so arrow keys from adjacent text enter
  its first cell text (forward) or last cell text (backward). Up/Down keep
  the caret's column: before the native move the controller reads only the
  caret's horizontal position (a soft-wrap point misreports the line, not the
  x coordinate), and Down lands at the start of the first row's cell under it,
  Up at the end of the last row's. A cell merged across rows counts for every
  row it covers, and a position beyond the table snaps to the nearest column.
  Without layout or a caret rectangle, Down uses the first cell and Up the
  last. Native vertical entry is inconsistent across engines, so the
  controller does not keep it. Leaving the first
  or last cell text enters an adjacent table, or reaches the stop beyond the
  table through Rust (select the table, then `navigateFlow`). Leaving means
  backward from the first cell or row, forward from the last cell or row, with
  the same direction rules. With no stop beyond the table, the whole table is
  selected. Captioned tables keep their [caption boundaries](RICH_TABLES.md).
  Other movement inside a table stays native.
- **Between atoms and at document edges.** When the
  [gap cursor](RICH_GAP_CURSOR.md) is enabled, arrows reach valid gaps and
  typing at a gap inserts a paragraph there. A selected atom also supports
  Enter to add an empty paragraph after it and Shift+Enter to add one before
  it (`insertParagraphAdjacent`). Each insertion is one Undo step. Shift+Enter
  in text next to an atom inserts a soft break in that block. Typing on a
  selected atom replaces it ([atom editing](RICH_ATOM_EDIT.md)).
- **Empty documents.** Deleting the last atom installs an empty floor paragraph
  with a caret. Select All followed by Delete leaves one empty paragraph with a
  caret. Undo restores the atom or document selection, and Redo restores the
  caret. A published state always has a selection that resolves against its
  document.

On a selected image, table, rule or page break, Home and PageUp leave it to the
stop before (like Up) and End and PageDown to the stop after (like Down); a
node selection has no DOM caret, so these keys would otherwise do nothing. In
a general-range editor, Shift+Left/Right at the text edge next to an image,
rule or page break extends the focus past it (and past any atoms right after
it) to the edge of the next text block, so the atom is inside the range.
Shift+Up/Down from a text block next to such atoms first let the native
extension run, since a vertical move can't be measured. The editor steps in only
when the native focus stopped short: it didn't move, left every text block, or
landed inside the atom (an image caption). In that case the focus moves to the
near edge of the text block beyond the atoms: its start going down, its end
going up. When the native focus did reach that text, it is kept, with its
column (`atomShiftVerticalPlan`; browser spec
`experiments/rich-browser/atom-shift-vertical.spec.mjs`). On a selected image, rule or
page break, any Shift+arrow turns the node selection into a text range holding
it (and adjacent such atoms): anchored at the near edge of the text on one side
and focused at the near edge of the text on the key's side (Right/Down forward,
Left/Up backward; Left/Right follow the atom's direction). With no text block on
either side the node selection is kept. A plain Left/Right on such a range
collapses it to its start or end text, never onto the atom. Shift extension next
to a table (tables are entered cell by cell) and Home/End inside text stay
native. Native
contracts are in `rich_atom_caret_reachability.rs`; planner unit tests are in
`tests/atom_arrow_navigation.test.ts`. Browser specs use real keyboard input in
Chromium, Firefox and WebKit:
`experiments/rich-browser/atom-caret-<kind>.spec.mjs` has one file per atom
kind, with right-to-left and wrapped-line cases, and
`experiments/shared-browser/atom-caret-shared.spec.mjs` covers the shared
editor.

### Editing inside an atom

Arrow keys treat an image or a table as one stop. They select it rather than
entering its caption or cells, so F2 provides the keyboard route inside:

- **F2** on a selected image puts the caret at the end of its caption text. On
  a selected table it puts the caret at the start of its first cell's text (not
  the table caption). The status region announces "Editing the image caption"
  or "Editing the table cell" (`atomEditCaption`, `atomEditCell`). F2 does
  nothing for other selections, including an image with no caption block.
- **Esc** in an image caption, or in a table cell or table caption, selects
  that image or table again and announces it like an arrow key does. The whole
  text selection must be inside one image or table; the nearest one wins, so
  an image inside a cell is selected before its table. Other selections keep
  Esc native, and a widget that has already handled Esc keeps it. A visible
  selection toolbar or floating block menu closes on Esc first (it listens in
  the capture phase), and the next Esc leaves the caption or cell.
- **Without F2.** Mac laptops need Fn for F2, so the same move is also the
  `edit-inside` control ("Edit caption or cells"). It is in the flow navigation
  controls of every structural toolbar, the shell's Edit menu and the default
  context menu, and is enabled only while F2 would act. The shortcut help lists
  F2 and Esc under navigation (`shortcutEditInside`, `shortcutLeaveInside`).

Both editors use the same planner (`atomEditEntry`, `atomEditExit` in
`atom_arrow_navigation.ts`). Browser specs:
`experiments/rich-browser/atom-edit-inside.spec.mjs` (local) and
`experiments/shared-browser/atom-edit-inside-shared.spec.mjs` (two shared
writers). Shift+Up/Down is also run through the installed SDK, local and
shared, in `experiments/editor-browser/atom-shift-vertical.spec.mjs`
(`general-range.html?seed=atoms`).
## Native movement contract

`navigate_flow` checks a selection against its exact immutable document. A
collapsed text caret must be at the requested UTF-16 edge. A whole-node selection
moves outside that entire node; ranged text, grids and interior carets return
`NotApplicable` without discarding either endpoint.

Lists, tasks and quotes are transparent reading-order containers. Images,
visible tables and rules are single stops: movement from outside selects them
instead of entering their caption or cells. Text destinations use offset zero
when moving forward, or their final scalar-aligned UTF-16 boundary and before
affinity when moving backward. Zero-axis hidden tables are skipped, not made
selectable by relaxing native admission.

The nearest table cell, image caption or document is the editing domain. Movement
cannot escape a cell or caption; an explicit domain boundary leaves the source
selection intact. Existing grid and host focus-transfer contracts remain
separate. Traversal follows adjacent siblings and ancestors, then an iterative
destination-edge search. It does not construct a document-wide flattened index
or allocate a frontier containing every child of a wide list.

The guarded local/shared methods publish ordinary native selection state, clear
only context-dependent pending styles and preserve content, causal frames, Undo
and Redo. Read-only owners may navigate. A stale observation rejects before
planning; null, unsupported and boundary requests publish nothing. Existing
browser input-intent fences may separately close a natural typing continuation
before a navigation command.

## Explicit paragraph creation

`insert_paragraph_adjacent` requires a whole image, visible table or rule
selection, writable policy and a fresh valid paragraph ID. Rust derives the gap
immediately before or after the selected atom in its actual flow parent. The
atom, its immutable contents and surrounding sibling order remain intact; the
new plain paragraph receives the caret at zero with no pending style override.
This also supplies reachable text around documents containing only one supported
visible atom.

A document holding only hidden tables (a table whose last row or column was
deleted renders as a "Hidden table" placeholder) has no such atom: Rust refuses
to select a hidden table, and no navigation command reaches text. The stock
controllers recover it (`hiddenOnlyDocument`): a click on a placeholder, Enter,
or a typed character inserts a plain paragraph at the end of the document
(`insertBlocks` locally, `insert_blocks` shared, one Undo step) holding that
character, with the caret at its end. A quote or other container holding only
hidden tables inside a document that still has text is not recovered this way;
its outer text stays reachable. Browser spec:
`experiments/rich-browser/atom-hidden-only.spec.mjs`. The shared browser spec
`experiments/shared-browser/atom-edit-inside-shared.spec.mjs` hides the final
table through another writer and checks all three recovery inputs, caret
placement, convergence and the recovering writer's single Undo step.

One original `InsertBlocks` recipe owns the insertion. Code/prose typing before
navigation, paragraph creation and later typing have separate natural history
groups. In collaboration, concurrent paragraphs remain independently owned.
Creator Undo hides its paragraph without erasing another writer's causal text
inside it; Redo restores that text, including after restart. Invalid selections,
duplicate identities and late resource-limit failures publish nothing.

Each guarded Rust command has its own named documented file. The pure planner
is shared by both owners; no browser-side destination or flow transaction
replaces native planning.

## Wasm and SDK capabilities

Local instances expose `flowNavigationVersion() === "1"` and closed commands:

```js
editor.execute({kind: "navigateFlow", data: {movement: "before"}});
editor.execute({
  kind: "insertParagraphAdjacent", data: {paragraph: "fresh-id", side: "after"}
});
```

Shared instances expose `flow_navigation_version() === "1"`, guarded
`navigate_flow` and `insert_paragraph_adjacent`. The SDK routes
`editor.core.navigateFlow("before", revision)` and
`editor.core.insertParagraphAdjacent("fresh-id", "after", revision)` to them.
Missing or nonexact capabilities reject requested commands; there is no
JavaScript placement fallback. Strict local payloads reject unknown, duplicate
and incorrectly typed fields. Shared Wasm checks the observation before parsing
direction and writable policy before planning an insertion.

Original V1 factories and stock keyboard/toolbars remain unchanged. V1 hosts can
explicitly compose `createFlowNavigationControls` from `@breditor/editor`, or
`createSharedFlowNavigationControls` from `@breditor/editor/collaboration`.
Selection-only controls remain available in read-only mode; paragraph controls
do not. Composition and focused native widgets own their own keys.

New histories still contain ordinary text/node selections and insertion actions.
Document, schema, model, journal, frame and checkpoint versions do not change.
Actual pre-capability runtimes restore the resulting histories and continue
editing and Undo/Redo; they cannot execute the new convenience commands.

## Reproduced shortcut repair

The first installed run reproduced six range-preservation failures, in both
owners across Chromium, Firefox and WebKit. Rust refused the reversed range as
specified, but the uncancelled Alt+PageDown default then moved or collapsed the
browser selection. The reserved logical shortcut now cancels its default even
when the native result is unsupported or at a boundary. Widget and composition
guards still precede that routing. The six-case regression checks the exact
reversed range and complete checkpoint before and after the key.

The failed traces and an explicitly stopped premature full run remain in
`target/flow-navigation-qualification`. This repair concerns the editor's event
routing, not the historical intermittent WebKit startup fault.

## Qualification and remaining navigation

Native contracts are in `rich_flow_navigation.rs` and
`flow_navigation_contracts.rs`; the retained research manifest compiles the same
shared tests. Installed consumer scenarios are in
`experiments/editor-browser/flow-navigation.spec.mjs`. Actual old/current Wasm
comparisons use `scripts/probe-flow-navigation-compatibility.mjs`. The
[qualification record](archive/qualification/2026-10-16-flow-navigation.json) binds the
completed 408-case SDK matrix and serial 78-case application matrix to the exact
candidate archives. Its earlier WebKit startup recurrence remains retained;
the completed rerun does not establish an engine repair.

Native deletion and plain/first-key replacement of whole selected images,
visible tables and rules now have a [separate editing contract](RICH_ATOM_EDIT.md),
including explicit floors for sole children and hidden-only parent remainders.
Plain arrow keys around atoms are now routed (see "Arrow keys and atoms").
Arrows in blocks that mix both directions and general ranges around atoms are
now routed too (see "Arrow keys and atoms"), and a document holding only hidden
tables is recovered (see "Explicit paragraph creation"). An explicit gap/drop
position (awaiting the owner's choice between drop handling and a gap cursor)
remains a separate unfinished contract. Bounded layout
properties and foreign interchange also remain in the first-two-workstream
goal. The older browser/replay observations and serious shared input latency
are still open; this is not V1 release qualification.
