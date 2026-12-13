# Gap cursor: contract and design

Status: design approved on 2026-12-12. Built and tested on 2026-12-13 (Rust
core, shared and relay suites; `gap-cursor.spec.mjs` and
`gap-cursor-shared.spec.mjs` in Chromium, Firefox and WebKit). Gaps also stand
inside footnote and endnote bodies (`{kind: "note", block}` parents). The
pieces:

- the type-around buttons (`src/type_around.ts`, local and shared controllers);
- the read-only gap helpers in `src/gap_cursor.ts` and the key/input routing in
  `src/gap_routing.ts` (unit tests in `tests/gap_cursor.test.ts` and
  `tests/gap_routing.test.ts`);
- Rust slice 1: `RichSelectionKind::Gap(RichGap)` (`rich_content/gap.rs`),
  `RichSelectionError::NotAGap`, the opt-in `navigate_flow_with_gaps` (plain
  `navigate_flow` is unchanged), `gap_neighbour_atom`, the session commands
  `insert_text_at_gap`, `navigate_flow_with_gaps` and `select_gap_neighbour`,
  gap mapping and the checkpoint downgrade (`tests/rich_gap_cursor.rs`);
- Rust slice 2: shared `Selection::Gap`, `AnchoredSelection::Gap` (never
  written: the journal and presence serialize it as its nearest atom), the
  three shared commands;
- Rust slice 3: the Wasm selection codec, the three commands and
  `gapCursorVersion()` / `gap_cursor_version()`;
- the `gapCursor` option (on in `@breditor/editor`, opt-in for the lower
  mounts), caret painting, the click hit test and announcements;
- typing at a gap under typing-v1 history (`insert_typing_text_at_gap`): the
  paragraph and the typed run are one Undo step with the typing that follows;
- composition at a gap in a provisional, presentation-only input
  (`selection.ts`): only the committed text reaches Rust, so a cancelled
  composition changes nothing;
- paste and drops at a gap: an inline clipboard becomes one fresh paragraph
  keeping its formats (local `paste_text_at_gap`, shared `PasteTarget::Gap`),
  a flow clipboard is pasted at the gap's position, plain text becomes one
  paragraph per line (local `insertBlocks`, shared `insert_lines_at_gap`), and
  OS image paste and file drops go to `onFiles` at the gap. A drag over a gap
  paints the gap bar as its drop indicator;
- a drag from inside the same editor onto a gap (`drop_text_at_gap`, local
  Wasm `dropTextAtGap`, shared `drop_text_at_gap`): the range moves (or, with
  the copy modifier, is copied) into fresh blocks at the gap in one Undo step.
  A one-block range becomes one paragraph keeping every run's formats; a
  multi-block range keeps its blocks. The blocks are inserted first and the
  source is then deleted as Delete would, so a gap inside the source range is
  refused.

Not yet compiled or run: the Rust (slices 1–3 and the additions above) and the
browser specs (slice 5), which wait for a build slot. The owner decided on
2026-12-12 that the editor gets a real gap cursor. It is a new selection kind, in the spirit of
Tiptap's Gapcursor and CKEditor's widget type-around. This note fixes the native
(Rust) contract first. TypeScript follows, and then one build slot for the Rust
change.

## The problem

Some places can hold a paragraph but have no text to put a caret in:

- between two adjacent atoms;
- before or after an atom at the edge of its flow parent (the document, a table
  cell, a quote, a list item's trailing flow, a section body).

Today the only way to reach such a place is indirect. You select the atom, then
Enter adds a paragraph after it and Shift+Enter adds one before it
(`insertParagraphAdjacent`; see [flow navigation](RICH_FLOW_NAVIGATION.md)).
Arrow keys jump from atom to atom, and a click between two atoms lands on
neither. Those Enter shortcuts stay exactly as they are.

## Terms

- **Atom**: a flow block with no caret of its own. These are the image, visible
  table, horizontal rule, page break, table of contents, HTML comment, embed
  and custom block: the `edge_stop` node kinds in `navigate_flow.rs`.
- **Text stop**: a paragraph, heading, code block, section summary or document
  title.
- **Flow parent**: `RichFlowParent` (`flow_position.rs`): Document, Cell,
  ListItem, Blockquote, TaskItem, Details, HtmlBlock. An image caption and a
  table caption are not flow parents and never hold a gap.

## The selection kind

```rust
RichSelectionKind::Gap(RichFlowPosition) // { parent: RichFlowParent, before: Option<BlockId> }
```

A gap is a position between two direct children of a flow parent. Here `before`
is the visible sibling after the gap, or `None` for the parent's end. It is the
same stable position `insert_blocks` already validates, so each gap has exactly
one form and needs no new identity.

The TypeScript selection is `{kind: "gap", parent: FlowParentJson, before:
string|null}`. Its `parent` uses the JSON form `insertBlocks` already uses
(`{kind: "document"}`, `{kind: "cell", cell}`, `{kind: "blockquote", block}`
and so on). The shared editor uses `{kind: "gap", parent: string|null, before:
string|null}`, the same shape as its `insert_blocks` positions.

### Where a gap is valid

`RichSelection::try_new` admits `Gap(position)` only when all of these hold:

1. `position` is a valid insertion position for a plain paragraph. This uses the
   existing `insert_blocks` grammar, so a gap is never before a section summary,
   before a list item's or task item's leading text, or inside a caption.
2. The visible sibling before the gap and the visible sibling after it are each
   an atom, a hidden table, or the parent's edge. A collapsed section's hidden
   body does not count as visible.
3. At least one of those two neighbours is an atom. A flow parent with no
   visible stop at all also qualifies (see "Hidden-only flows").

A gap next to a text stop is refused (`RichSelectionError::NotAGap`), because a
caret already exists there. This is Tiptap's rule. CKEditor instead shows a
"fake caret" on every side of every selected widget. We reject that, because it
would add an extra stop between an atom and its neighbouring text and change
every arrow route that already ships.

Examples, with `|` marking a valid gap:

```text
doc:   | [image] | [rule] |  paragraph           (three gaps; none after the rule)
cell:  | [image] |                               (a cell holding only an image)
quote: paragraph [image] |                        (the end of the quote)
```

## Movement

`navigate_flow` gains a `Gap` source and gap destinations. Each rule below is
checked in its own domain, so cells and captions still cannot be escaped this
way.

| From | Key (logical) | Result |
|---|---|---|
| Selected atom | after | The gap after it if valid, else the next stop as today |
| Selected atom | before | The gap before it if valid, else the previous stop as today |
| Text edge | toward an atom | Selects the atom, as today. The gap on the far side comes on the next key |
| Gap | after | Selects the atom after it, or reports `Boundary` at the parent's end |
| Gap | before | Selects the atom before it, or reports `Boundary` at the parent's start |

At a flow parent's edge, a container that is transparent today (quote, list,
section) still yields its gaps in reading order. Leaving the quote example
above forward from the image goes image → gap at the quote's end → the
paragraph after the quote.

The TS planner (`atom_arrow_navigation.ts`) keeps its jobs: key direction, RTL,
and deferring vertical keys and keys in mixed-direction blocks. Rust still
chooses every destination. On a selected atom or at a gap, Home and PageUp
follow Up, and End and PageDown follow Down. Shift+arrow from a gap does
nothing in V1 because a gap cannot be a range endpoint. In a general-range
editor, Shift+arrow on an atom keeps the #733 behaviour.

## Editing at a gap

Every edit at a gap inserts a plain paragraph at `position` and places the
caret in it. That is one Undo step, or the start of a typing group in typing-v1
history. After the edit there is no gap any more.

| Input | Result |
|---|---|
| Printable text, IME commit, dictation | Paragraph holding the text, caret at its end (`insert_text_at_gap`) |
| Enter | Empty paragraph, caret at 0 |
| Shift+Enter | Same as Enter (a soft break needs a text block) |
| Paste or a text drop | The flow fragment is inserted at `position`, as a paste at an insertion point does today. A text-only fragment becomes paragraphs |
| A drag of selected text in the same editor | Moved (or copied) into fresh blocks at `position`, formats kept, one Undo step (`drop_text_at_gap`) |
| An OS image paste or a file drop | Inserted at `position` through `onFiles` (the host's existing image admission) |
| Backspace | Selects the atom before, if any. Never deletes, matching ProseMirror's `selectNodeBackward` |
| Delete | Selects the atom after, if any |
| Tab | Unchanged: focus moves on |

`insert_text_at_gap` is one new owner command, local and shared. It takes the
position, a host-allocated paragraph ID and the text. Rust re-validates that
the gap still exists, so a stale gap fails with no partial edit.

Composition (IME) at a gap starts in a provisional paragraph. Like the existing
document-selection composition path, only the final committed text is sent to
Rust. A cancelled composition leaves the document unchanged and the gap in
place.

## Rendering and pointer

- **The caret.** A gap is a logical selection, like a node selection: the DOM
  has no range for it. The surface paints an `aria-hidden` horizontal caret bar
  at the gap. It uses the `breditor-rich-gap-cursor` class and blinks with the
  surface's text colour (`currentColor`), unless reduced motion is on. The bar
  sits between the neighbours' boxes, or at the parent's top or bottom edge.
- **Clicking.** A click in the vertical space between two atoms, or between a
  parent's edge and an atom, selects that gap. The hit test runs in TS over
  rendered block boxes and only proposes a position; Rust admits it or refuses
  it.
- **Type-around buttons (V1).** When an atom is selected or hovered, small
  "Insert paragraph before" and "Insert paragraph after" buttons appear at its
  top and bottom edges, as in CKEditor. They run the existing
  `insertParagraphAdjacent`. They are keyboard-accessible: real `<button>`
  elements, reachable by Tab while their atom is selected, with a visible focus
  ring. Two new locale keys label them in all five locales. They are not
  rendered in read-only editors, nor under restricted editing outside an
  editable region. Built: `typeAround` option, on by default in `@breditor/editor`
  and opt-in for the lower-level mounts (the same split as the gap cursor).
  A hovered atom's buttons are for the pointer only (`tabIndex=-1`). Tab on
  a selected atom jumps straight to its "before" button, because in DOM order
  the buttons follow every focusable control inside the surface (cell
  selectors, task checkboxes, an image's own button). Shift+Tab from it
  returns to the editor. Restricted editing keeps its own Tab route. Specs:
  `experiments/rich-browser/atom-type-around.spec.mjs`, the shared test in
  `atom-os-input-shared.spec.mjs` and the installed test in
  `experiments/editor-browser/flow-navigation.spec.mjs`.
- **Announcements.** Landing on a gap announces "Between image and rule",
  "After table" or "Before image" through the existing live region. That adds
  new `ui_locale` keys in all five locales.

## Mapping across edits

### Local edits

`rich_selection_mapping.rs` maps a gap through a structural edit.

1. If the `before` anchor and the parent survive and the position is still a
   valid gap, the gap is **Preserved**.
2. If an edit put a text stop next to the gap, the gap becomes a caret at that
   text's near edge (**Relocated**). This happens when content is pasted at the
   gap.
3. If the `before` anchor was deleted, the gap moves to the same parent before
   the next surviving sibling, or to the parent's end. If that is no longer a
   valid gap, rule 2 applies, and failing that the adjacent atom is selected
   (**Relocated**).
4. If the parent was deleted, the selection is **Cleared** with
   `TargetDeleted`.

### Shared edits

`AnchoredSelection::Gap` captures the parent and both neighbours: `prev` and
`next` block IDs, each optional. It resolves as follows:

- Both neighbours are still adjacent in the same parent: the same gap.
- A concurrent insertion landed between them: the gap directly after `prev`,
  if that is valid. Otherwise rule 2 applies, which puts the caret in the
  inserted text.
- A neighbour was deleted: rules 3 and 4 apply.

A peer's typing never moves a local gap that is still valid.

## Formats and compatibility

A gap is selection state only. It never changes document content, the schema,
operations or the journal.

- **Local checkpoints and session records.** `SelectionRecord` is closed and
  strict (`deny_unknown_fields`), so writing a new `gap` record would make the
  checkpoint unreadable by older Wasm. So **a gap is encoded as the node
  selection of its nearest atom** (the atom after it, else the atom before
  it). The exact gap is kept only in live in-memory history, and the
  checkpoint format and its version do not change. The one visible difference:
  after a reload, an Undo or Redo whose saved selection was a gap selects that
  atom instead of restoring the gap. Within one session, Undo and Redo restore
  the gap exactly.
- **Shared presence.** Presence packets are strict too, and older peers would
  reject a new variant. So a peer's gap is sent as the same nearest-atom node
  selection. Exact gap presence (a bar in the peer's colour) waits for a
  later presence packet version.
- **Capability.** Both owners expose `gap_cursor_version() === "1"`. The TS
  controllers enable gap handling only when it is present, so older Wasm keeps
  today's behaviour.
- **Opt-in.** On by default in `@breditor/editor` for structural rich
  languages (2 and up), with `gapCursor: false` to opt out. The lower-level
  `mountRichEditor` and `mountSharedEditor` are opt-in (`gapCursor: true`),
  because a gap changes atom-to-atom arrow routes that hosts may depend on.
  The CHANGELOG entry states both defaults.

## Hidden-only flows

A flow parent whose children are all hidden tables has no visible stop. Rule 3
makes a gap at its end valid, so clicking there or arriving by keyboard lands
on a gap, and typing works through `insert_text_at_gap`. The TypeScript
recovery added in #733 (a click on the placeholder, Enter or a typed character
adds a paragraph at the document end) then becomes this same gap path. It also
starts working inside cells and quotes, not only at the document root.

## Drops

Text and file drops between atoms (the earlier gap/drop item) use the same
positions. The drop indicator snaps to the nearest valid gap and draws the same
bar. The drop runs as a paste at that gap. This replaces the drop-only option
(a) that was weighed before the owner's decision.

## Implementation slices

1. **Rust core.**
   - Selection: the `Gap` kind, its validation and `NotAGap`.
   - Movement: `navigate_flow` sources and destinations.
   - Editing: `insert_text_at_gap` on the local session; paste, drop and
     Backspace/Delete at a gap.
   - Mapping and the record downgrade.
   - Contract tests in `tests/rich_gap_cursor.rs`.
2. **Rust collaboration.**
   - `Selection::Gap` and `AnchoredSelection::Gap`, with capture and resolve.
   - The shared `insert_text_at_gap` and the presence downgrade.
   - Contract tests.
3. **Wasm.** The selection codec, the commands and `gap_cursor_version`.
4. **TypeScript.**
   - Types and controller key, input and composition routing, local and
     shared.
   - Gap rendering and the click hit test.
   - Type-around buttons, announcements and locale keys.
   - The `gapCursor` option and the API snapshot.
5. **Browser specs (Chromium, Firefox, WebKit).**
   - Real-key walks through atom runs, including RTL and vertical keys.
   - Typing, Enter, IME and paste at a gap; Undo/Redo.
   - Two shared writers with concurrent insertion at a gap.
   - Hidden-only cells.
   - Read-only editors.

Slice 1 needs the build slot. Slices 4 and 5 can be written against the
contract first and switched on once the Wasm capability lands.

## Decisions (2026-12-12)

The four open questions were answered as proposed:

1. Checkpoints and presence downgrade a gap to the nearest atom's node
   selection, with no format bump. The reload Undo difference is documented
   under "Formats and compatibility".
2. On by default in `@breditor/editor`, opt-in for `mountRichEditor` and
   `mountSharedEditor`. The CHANGELOG states it.
3. The insert-paragraph-before/after buttons ship in V1. They are
   keyboard-accessible, labelled in all five locales, and hidden when the
   editor is read-only or the atom is outside a restricted editable region.
4. Backspace at a gap selects the previous atom, and Delete selects the next.
