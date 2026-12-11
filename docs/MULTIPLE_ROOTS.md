# Multiple editable roots

Status: local editors implemented (opt-in, `experimental-rich-content`),
including undoable add/remove/move of roots and undoable root attributes; shared
collaboration specified below and deferred.

Comparison target: the CKEditor 5 multi-root editor — one editor with several
editable roots (for example header, content, sidebar), one configuration, one
toolbar, one Undo stack and one data model; per-root `getData({rootName})` and
`setData({root: ...})`; roots added and detached at run time; root attributes;
real-time collaboration across roots. The model selection is always inside one
root.

## Decision: a root set, not a new root node

The rich V4 grammar is frozen, so multiple roots are **not** a new node type.
A multi-root editor is a **root set**: an ordered list of independent rich
documents, each an ordinary V1–V4 document with its own `breditor/document-id`,
owned by its own native `RichLocalSession`, and composed by ONE native owner of
the global history order. Every existing command, read, checkpoint, interchange
and render path works per root unchanged, and default single-root output is
byte-identical (nothing new is reachable without `createRichRootSet`).

| Concern | Rule |
| --- | --- |
| Root identity | Stable, immutable `RichRootId` (`[A-Za-z][A-Za-z0-9_-]{0,63}`), unique within the set, chosen by the host (CKEditor's root name). The root document's own `breditor/document-id` is unchanged and independent. At most 64 roots. |
| Root metadata | Optional accessible `label` (≤ 256 bytes, no control characters) used as the surface's accessible name, and up to 32 string `attributes` (key like a root id, value ≤ 1024 bytes). Metadata is set data persisted in the set checkpoint, never part of a root document or its history. Changing attributes (`setAttributes`, `setAttribute`, `removeAttribute`) is one **global Undo step** of the set (below); initial attributes given with a root are composition, not a step. |
| Shared ordering | The root list order is the document order of the set (`addRoot` takes an optional index). `moveRoot(id, index)` reorders as one global Undo step. Hosts that need an explicit sort key store it as an attribute (e.g. `order`). |
| Data model | One document per root. `getData(id)` is that root's Document V2 JSON; `setData` is the root's existing whole-document commands (one Undo unit in that root). |
| Schema | All roots share one compiled profile (CKEditor: one configuration). The native owner refuses a root from another schema proof. |
| Selection | Exactly one **active root**. Each root keeps its own native selection; only the active root receives focus-routed commands and the shared toolbar. A **cross-root selection is not expressible**: every command addresses one root's document, so a range can never start in one root and end in another. This matches CKEditor (a model selection lives in one root) and keeps every existing selection/coverage/clipboard contract exact. Moving focus to another surface switches the active root; Copy in one root and Paste in another is ordinary clipboard interchange. |
| History | ONE global Undo/Redo order across roots (below). Each Undo unit belongs to exactly one root. |
| Add / remove root | Outside history by default (the previous behaviour: removal returns the final document/checkpoint and disposes the root, and may remove the last root). With `{undoable:true}` (CKEditor's `isUndoable`) each is an **undoable structure step** in the one global order (below): Undo of a removal re-attaches the **same** retained owner — same id, position, document and history. An added root must start with empty history. An undoable removal of the last root is refused (`root_last`); an undoable addition to an empty set is composed outside history, since there is nothing to undo back to. A change outside history is a barrier for positional steps (below). |
| Persistence | One versioned set checkpoint (below) holding every attached and retained detached root's unchanged session checkpoint plus the journal; restore replays every structure step and re-verifies every count. |
| Interchange | Per root: every existing HTML/Markdown/DOCX/clipboard path takes one root's document. The whole set also round-trips as one HTML fragment or one Markdown document, and exports as one DOCX package ([whole-set interchange](#whole-set-interchange)); the other formats stay per root. |
| Read-only / restricted editing | Per root, through each root owner's existing policy. |

## One history owner

Each root owner keeps its exact local history (exact inverse/forward records,
natural typing groups, capacity). The set owns only the **order** of those units:
a journal of root ids plus a cursor. For every root `R`, the number of `R`
entries before the cursor always equals `R.undo_depth()`, and the number after it
is at most `R.redo_depth()`.

- **Recording.** Every root owner exposes process-local monotonic counters
  (`RichHistoryProbe`: content commits, typing-group joins, undos, redos). After
  any dispatch on a root the set reconciles it: new units are appended (a commit
  that joined the current typing burst adds none), the global redo branch is
  cleared, capacity eviction drops that root's oldest entries, and undo/redo
  moves the cursor. The probe is never persisted or compared for equality; a
  restored owner starts at zero.
- **Global Undo/Redo.** `undoTarget` names the root owning the newest unit; the
  host runs `undo` in that root (its exact local Undo) and reconciles. The root
  then becomes active and takes focus, so the user sees what was undone. Redo is
  symmetric.
- **New edits clear the global redo branch** in every root, like a single
  document. A root that had redo units keeps them locally, but they are no longer
  reachable through global Redo and disappear at that root's next commit.
- **Typing groups** never span roots: blur closes a root's burst before another
  root is edited (existing boundary), and a group can only extend the global top.
- **Bypass is repaired, not trusted.** If a host undoes a root directly while
  another root owns the newest unit, reconciliation moves that unit to the redo
  side so the invariant still holds.

## Structure steps

The journal holds two kinds of entries: a root's content unit (the root id) and
a **structure step**, recorded in its forward form with exact set-order
positions:

| Step | Do / Redo | Undo |
| --- | --- | --- |
| `add {root, index}` | attach the root at `index` (it becomes active) | detach it; its owner is retained |
| `remove {root, index}` | detach the root; its owner, history and journal units are retained | re-attach the same owner at `index` (it becomes active) |
| `move {root, from, to}` | move the root from `from` to `to` | move it back |
| `attributes {root, before, after}` | replace `before` with `after` | replace `after` with `before` |

- Doing a step is a new edit: it clears the global redo branch. A step that
  changes nothing (same attributes, same position) records nothing.
- **Active root and focus.** Doing a step never changes the active root or moves
  focus (a host may add, move or retag an unfocused root), except that removing
  the active root activates its neighbour. Undo/Redo of a step activates the
  root it changed (when still attached), and the DOM editor focuses it.
- `undoStep`/`redoStep` name the next global step (`root` or a step kind) and
  `undoTarget`/`redoTarget` the root it belongs to. The host runs a `root` step in
  that root (as before) and a structure step with `undoStructure`/`redoStructure`.
  Global Undo/Redo applies the step only if its recorded position or attributes
  still match exactly; otherwise it is refused (`root_history_mismatch`) and
  nothing changes.
- **Retained detached roots.** A root detached by `remove` (or by undoing `add`)
  keeps its owner, metadata, history probe and journal units while a `remove`
  step before the cursor or an `add` step after it can bring it back
  (`state.detached` lists them). It accepts no commands and cannot take focus.
  **Id rule (both paths):** an id is taken while it is attached or held by a
  `remove` step before the cursor; adding it then — undoable or not — is refused
  (`root_duplicate`). A root detached only by an undone `add` does not hold its
  id: a new addition clears that redo branch (undoable) or drops it at the
  barrier (outside history), releasing it first. When no
  step can restore it any more — the redo branch holding its `add` was cleared,
  or its `remove` left history — it is **released**: its entries leave the
  journal and the host disposes its owner.
- **Bounded.** At most 64 attached roots — Undo/Redo and checkpoint replay refuse
  a step that would attach a 65th — 256 structure steps and 64 retained detached
  roots; the
  oldest structure step leaves history first (releasing a root only it retained).
  Every newer step keeps exact positions because it was recorded after it.
- **Barrier.** A root added or removed outside history shifts positions that
  older steps recorded, so it first drops every `add`/`remove`/`move` step from
  history (releasing roots only they retained). Content units and `attributes`
  steps stay.
- **Stale requests.** Every undoable set call takes an optional `revision` (from
  `state().revision`); a request prepared from another publication is refused
  with `root_set_stale` and changes nothing.

## Native surfaces

- Core (`crates/breditor-core/src/rich_content/root_set/`): `RichRootId`,
  `RichRootMeta`, `RichRootJournalEntry`, `RichRootStructureStep`, `RichRootSet`
  (the journal coordinator: `add_root`/`remove_root` outside history,
  `add_root_undoable`, `remove_root_undoable`, `move_root`, `set_attributes`,
  `set_attribute`, `remove_attribute`, `undo_structure`/`redo_structure`,
  `undo_step`/`redo_step`, `detached`, `check_revision`, `focus`, `reconcile`,
  `attach`, `encode_checkpoint`), `RichRootSetCheckpoint` (strict envelope
  decoder) and `RichMultiRootSession` (an owner holding the root sessions,
  retained detached ones included: `dispatch(id, command)`, global
  `undo`/`redo` across content units and structure steps, the same structure
  calls, `checkpoint`/`restore`). Typed errors: `UnknownRoot`, `DuplicateRoot`,
  `LastRoot`, `IndexOutOfRange`, `StaleRevision`, `NoStructureStep`,
  `HistoryMismatch` and the existing ones; a failed call changes nothing.
- Wasm: `BreditorRichRootSet` coordinates separately owned `BreditorRichEditor`
  roots (`rootSetVersion() === "1"`, `rootHistoryVersion() === "1"`, `addRoot`,
  `removeRoot`, `addRootUndoable`, `removeRootUndoable`, `moveRoot`,
  `setAttributes`, `setAttribute`, `removeAttribute`,
  `undoStructure`/`redoStructure`, `focus`, `reconcile`, `stateJson`,
  `checkpointJson`, `restore`, `attach`). It binds each attached or retained
  root id to its owner's identity and refuses calls with another editor; a
  binding is dropped when the root is released. Error codes:
  `breditor_rich.root_id`, `root_metadata`, `root_duplicate`, `root_unknown`,
  `root_limit`, `root_history`, `root_index`, `root_last`, `root_set_stale`,
  `root_structure_step`, `root_set_incomplete`, `root_history_mismatch`,
  `root_set_checkpoint`, `root_owner`.
- TypeScript (`@breditor/experimental-rich-content`): `createRichRootSet(wasm)`,
  `mountRichMultiRootEditor(container, {set, roots, toolbar, editor, onChange,
  onRootsChange})` and `restoreRichRootSet(set, profile, envelope)`.

`mountRichMultiRootEditor` mounts one ordinary rich DOM editor per root (each a
`section[data-breditor-root]` with its accessible label) and moves their toolbars
into one shared slot where only the active root's toolbar is visible, so the
shared toolbar always reflects the focused root. Each root's owner is wrapped so
that every dispatch is reconciled synchronously, its view reports the **global**
Undo/Redo depths (Undo is enabled in every toolbar while any root has a unit),
and Undo/Redo (toolbar or keyboard) is routed to the root owning the global unit.
The returned editor offers `getData(id)`, `undo()`, `redo()`,
`addRoot(definition, index?, {undoable?, revision?})`,
`removeRoot(id, {undoable?, revision?})` (both outside history unless
`undoable: true`),
`moveRoot`, `setAttributes`, `setAttribute`, `removeAttribute`,
`checkpointJson()` and `dispose()`.

Structure steps keep the DOM in step with the native set. An undoable removal
unmounts the root's surface and toolbar but keeps its owner; Undo (toolbar,
keyboard or `undo()`, from any root) re-mounts that owner at its position with
its label, makes it active and focuses it, so the shared toolbar follows. Undoing
an addition unmounts the added root the same way and Redo re-mounts it. When a
removed root (undoable or not) had focus, focus moves to the new active root;
other host-initiated changes keep the user's focus where it is: moving a root
re-inserts its surface, which browsers blur, so a moved focused root is focused
again with its exact DOM caret (Chromium, Firefox and WebKit cover moving and
retagging the focused root, typing at the kept caret, and Undo of both). Owners the set
releases are disposed; `dispose()` disposes retained ones too. `onRootsChange`
reports every membership, order or attribute change.

## Set checkpoint

Version 1 (content units only):

```json
{"format":"breditor/rich-root-set","formatVersion":1,
 "roots":[{"id":"header","label":"Header","attributes":{"order":"1"},
           "history":"explicit","selection":"original","checkpoint":"<root session checkpoint>"}],
 "journal":["header","content","header"],"cursor":2,"active":"header"}
```

Roots are listed in set order. `history` (`explicit` | `typing-v1`) and
`selection` (`original` | `document-v1`) name the existing codec family that
restores the root; the root checkpoint string is unchanged. Decoding is strict
(unknown fields, versions, invalid or duplicate ids, journal or active ids naming
no root, out-of-range cursor are refused). Each restored root is then attached
and must match the journal exactly (`count before cursor == undo depth`, `count
after ≤ redo depth`); the set stays incomplete and unusable until every root is
attached.

Version 2 adds structure steps and retained detached roots:

```json
{"format":"breditor/rich-root-set","formatVersion":2,
 "roots":[{"id":"header", ...},{"id":"sidebar", ...}],
 "detached":[{"id":"content","label":"Content","attributes":{},
              "history":"explicit","selection":"original","checkpoint":"<root session checkpoint>"}],
 "journal":["content",{"step":"attributes","root":"sidebar","before":{},"after":{"order":"3"}},
            {"step":"remove","root":"content","index":1}],
 "cursor":3,"active":"sidebar"}
```

A set without structure steps or detached roots is still written as version 1
byte-for-byte, and version 1 is always read (it may not carry either). Version 2
requires the `detached` list. Beyond the version 1 checks, decoding refuses ids
shared between attached and detached roots, a detached root no step can restore,
and any structure history that does not replay exactly: it walks every step back
to the start and forward to the end, requiring each step's recorded position or
attributes to match, each content unit to belong to a root attached at that
point, and the walk to return to the decoded set. Detached roots are restored
with their own codec family and attached like the others (`restore` flags them
`detached`; `restoreRichRootSet` returns them with `detached: true` and the
mounted editor keeps them unmounted).

## Whole-set interchange

`@breditor/interchange` exports and imports a whole root set as one HTML
fragment:

```html
<section data-breditor-root="header" aria-label="Header" data-breditor-root-attributes="{&quot;order&quot;:&quot;1&quot;}">…</section>
<section data-breditor-root="content" aria-label="Main content">…</section>
```

- `exportRootSetHtml(owner, roots, {exportImage?})` takes the roots in set order
  (`{id, label?, attributes?, clipboardJson}`, the clipboard JSON of each root's
  whole document, for example `selectDocument()` then `copyDocument()` on a copy
  of its owner) and writes one section per root with that root's ordinary
  semantic HTML export. Losses are summed across roots.
- `importRootSetHtml(owner, source, {resolveImage?, htmlImportLimits?})` reads
  the sections in document order and admits each one's content as one native
  flow transfer through `owner`. It returns `{roots: [{id, label, attributes,
  transfer, losses}]}` with per-root losses and the summed set losses. Page
  scaffolding around the sections (`html`, `head`, `body`, `main`, `article`,
  `div`) is transparent; other content outside a root section is not imported
  and is reported as `removed-content`. A source with no root section fails with
  `empty`.
- Root metadata follows the set rules: ids match `[A-Za-z][A-Za-z0-9_-]{0,63}`
  and are unique, at most 64 roots, labels are at most 256 bytes without control
  characters, and at most 32 attributes with root-id keys and values of at most
  1024 bytes (`rootSetInterchangeLimits`). Anything else fails with
  `invalid-source`.
- To open an imported set, create each root's owner from a new document whose
  children are the transfer's root children (`JSON.parse(transfer.structuredJson)
  .document.root.children`), so it starts with fresh history as `addRoot`
  requires, then mount the roots in the returned order with their labels and
  attributes. Pasting into an existing root instead is an ordinary document
  paste and one Undo unit in that root.

### Markdown

`exportRootSetMarkdown(owner, roots, {exportImage?, contents?})` writes each
root, in set order, as a marker line followed by that root's ordinary Markdown
export:

```markdown
<!-- breditor-root {"id":"header","label":"Header","attributes":{"order":"1"}} -->

# Annual report
```

- The marker is an HTML comment, so CommonMark renderers show nothing for it.
  Its JSON escapes `<`, `>`, `&` and `-`, so no label can end the comment.
- A root whose own Markdown has a line starting like a marker (literal text in
  a code block) fails with `unsupported-content`, so the set always reads back
  unambiguously. The same text in a paragraph is escaped and exports normally.
- `importRootSetMarkdown(owner, source, {autolinks?, gfm?, resolveImage?,
  htmlImportLimits?})` splits at marker lines and imports each root's Markdown
  as one flow transfer, returning the same `{roots}` shape as the HTML import.
  The marker JSON allows only `id`, `label` and `attributes`, with the root-set
  rules. Text before the first marker is reported as `removed-content`, and a
  source with no marker fails with `empty`.

### DOCX

`exportRootSetDocx(roots, {rootBreak?, ...exportDocx options})` (from
`@breditor/interchange/docx`) takes `{id, documentJson}` per root in set order
and writes one package:

- Each root's blocks sit inside a hidden bookmark `_BreditorRoot<n>` (1-based
  set position). `rootBreak: "page"` starts every root after the first on a new
  page; the default is `"none"`.
- Numbering, styles, images and footnotes are shared. Internal links resolve
  within their own root. A bookmark name an earlier root already wrote is
  dropped and reported as `unsupported-attribute`, so names never repeat.
- An opt-in or V6 contents block lists the headings of every root.
- Root ids follow the set rules, and the roots' document JSON together stays
  within one document's bound (`docxLimits.documentChars`). The first V6
  document title fills an absent `title`.
- `exportRootSetDocxWithImages(roots, {loadImage?, ...})` loads each distinct
  image binding once across the whole set, then exports.
- Labels and attributes have no place in a Word
  document and are not written. There is no whole-set DOCX import: a DOCX file
  imports as one document.

### Browser qualification

`experiments/rich-browser/multi-root-interchange.spec.mjs` exports a mounted
three-root V4 set after a move and opens the HTML import as a new set in
Chromium, Firefox and WebKit: same ids, order, labels, attributes and content,
no losses, and empty history. The same set round-trips through one Markdown
document with no losses, and exports as one DOCX package whose root bookmarks
and content follow the set order.

## Shared collaboration (specified, deferred)

Chosen design: **one shared V4 room per root plus a client-side journal**, not
one room carrying several roots. A shared room carries exactly one document with
its own replica history, presence and archive; putting several roots in one room
would need a new shared document shape (a root container), which the frozen
grammar and the existing shared crate do not have.

1. Each root is an ordinary shared V4 room (room id derived from the set id and
   root id). Real-time editing, selective writer-local Undo, presence and
   archives work per root unchanged.
2. Each client keeps the same `RichRootSet` journal over its own writer-local
   groups. Shared Undo in a root is selective (it removes only this writer's
   group), so the global order is the client's own chronological order across
   rooms, exactly like CKEditor's per-user Undo across roots.
3. Root membership (add/remove/order/attributes) is replicated through a small
   **set manifest** owned by the relay or a dedicated manifest room, with
   last-writer-wins attributes and add-wins membership; a removed root's room is
   retained (detached), as CKEditor keeps detached roots in the model.

**Implemented: the commit/join probe and the client journal (step 2).** The
shared owner reports `history_probe_json()` (`historyProbe()` on
`SharedRichEditor`, capability `history_probe_version() === "1"`): the
engine-owned keys of this writer's newest Undo and Redo groups and both depths.
A new key after a local publication is a new group; the same key is a joined
typing group; a key moving between the stacks is an Undo or Redo. Peers' groups
never appear. `SharedRootSetHistory` (`@breditor/collaboration`) tracks the
shared cores of a set's rooms with it and keeps one chronological journal of
this writer's groups across rooms: global `undo()`/`redo()` reverse or reapply
the newest group in the room that owns it, a new edit anywhere clears the global
Redo, an Undo done directly inside one room moves its entry, and groups a room
no longer holds (bounded history) are skipped. Joining a set does not adopt a
root's earlier history. The journal is client state: nothing is persisted or
replicated. `crates/breditor-collaboration/tests/rich_typing_history_contracts.rs`
proves the probe (new group, joined typing, peers ignored, Undo/Redo moves) and
`packages/breditor-editor/tests/shared_root_set_history.test.ts` the journal.

**Implemented on the relay: the set manifest (step 3).** Decided 2026-12-11:
the manifest is a relay-owned typed record, not a document convention in a
manifest room. One room of the set hosts it (`rootSetManifestV1`, see
[Root-set manifest](ROOT_SET_MANIFEST.md)). The owner enables it, editors
apply `add`, `remove`, `move` and `setAttributes`, and readers read it and
receive pushes. Membership is add-wins, and order and metadata are
last-writer-wins by relay order. Removed roots stay detached with their
metadata. Limits match the local root set, and the manifest is in the log,
checkpoints and archives.

**Implemented: the client.** `SharedRootSetManifestClient`
(`@breditor/collaboration`) follows the manifest, sends operations and reports
an older relay as unsupported ([Browser client](ROOT_SET_MANIFEST.md#browser-client)).
The host mounts each root's room from `state().manifest`, and
`SharedRootSetHistory` keeps one Undo order across them.

## Not done

- The shared set manifest (above); shared multi-root membership is host-kept.
- Cross-root Find/Replace (search runs per root).
- Whole-set DOCX import, ODT, EPUB and the other formats (they stay per root).
