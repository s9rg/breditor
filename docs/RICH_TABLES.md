# Rich tables: column resize handles and nested-table policy

This note covers two parts of the `advanced-tables` V1 parity entry: accessible
column resize handles, and the explicit nested-table policy. Table captions
exist in rich V4 only (one trailing caption paragraph per
table; see [RICH_LANGUAGE_V4.md](RICH_LANGUAGE_V4.md), Slice 6). Table/cell
presentation panels and broader rich paste are separate work.

## Horizontal table scrolling

Local and shared editor mounts accept `scrollableTables: true`. Wide tables
then stay inside the editor with a horizontal viewport. Use the Left and
Right controls, a scrollbar, or a touch gesture. The buttons also accept
Left and Right arrow keys. A render following an edit, resize or remote publication retains the
table's scroll offset when the table still exists. The setting is view-only
and has no effect on saved documents or copied table content. The viewport and
button names come from the editor's UI catalog (`tableScrollRegion`,
`tableScrollLeft` and `tableScrollRight`, each with a `{number}` placeholder),
so they follow the `ui` option like other editor chrome.

## Column resize handles

`mountRichTableColumnResize(overlay, host, {commit})` from
`@breditor/experimental-rich-content` (re-exported by `@breditor/collaboration`
as `mountSharedTableColumnResize`) adds one handle at the right edge of every
visible table column. You opt in to it. Editors that don't call it are
unchanged.

```ts
import {mountRichTableColumnResize, richTableColumnResizeCommit} from "@breditor/experimental-rich-content";
const resize = mountRichTableColumnResize(overlayHost, dom, {commit: richTableColumnResizeCommit(dom)});
// shared editor:
import {mountSharedTableColumnResize, sharedTableColumnResizeCommit} from "@breditor/collaboration";
const shared = mountSharedTableColumnResize(overlayHost, sharedDom, {commit: sharedTableColumnResizeCommit(sharedDom)});
// later, before disposing the editor:
resize.dispose();
```

### Host and ownership

- `host` is a structural port that `RichDomEditor` and the shared DOM editor
  already satisfy: `surface`, `writingState()`, `subscribeWriting()` and
  `view()`. Handles read column geometry from `view().tables`. They read
  rendered table rectangles only to place themselves.
- `overlay` must be an unused element in the same document, outside editable
  content (mounting inside the surface throws). Handles are placed in an
  absolutely positioned layer that is measured in viewport coordinates, so the
  overlay can sit anywhere, for example as a sibling of the editor root. The
  layer repositions on every publication notification, window resize,
  document scroll and surface `ResizeObserver` callback.
- Handles never change editor DOM. All width changes go through the
  existing action API:
  - local owner: one `{kind:"resizeTableColumn", data:{table, column, width}}`
    sent through `dom.execute(command, false, revision)`;
  - shared owner: one `{commands:[{kind:"resize_column", data:{block, column, width}}]}`
    sent through `dom.execute(dispatch, false, revision)`.

  `revision` is the publication current at commit time. The Rust
  `ResizeColumn` action also records the width it expected, so a stale target is
  rejected rather than overwritten.

### Pointer drag

- `pointerdown` (primary button) captures the pointer and focuses the handle.
- `pointermove` changes only an overlay guide line, a width badge and the
  handle's `aria-valuetext`. Nothing is published while dragging. The pixel
  delta is divided by the rendered-to-model scale, so the width stays correct
  when the table is shrunk by `max-width`.
- `pointerup` publishes **exactly one** width command, which makes one Undo step
  and, in shared rooms, one causal operation. Nothing is published if the width
  did not change.
- Widths are rounded and clamped to the admitted Rust domain
  `RICH_TABLE_COLUMN_WIDTH_MIN..RICH_TABLE_COLUMN_WIDTH_MAX` (32..4096 logical
  pixels, `ResizeColumn::capture`).
- A drag is cancelled without publishing on:
  - `Escape`, handled on the handle or in a capturing document listener;
  - handle blur or window blur;
  - `pointercancel` or `lostpointercapture`;
  - the editor becoming read-only, composing or closed;
  - any publication, local or remote, that changes the dragged table's rows,
    columns, widths or hidden state, or removes the table.

  `options.onCancel(reason)` reports the reason. Publications that don't touch
  the table (for example remote typing elsewhere) leave the drag running, and
  the commit then uses the newer revision.

### Keyboard and accessibility

Each handle is a focusable `role="separator"` with `aria-orientation="vertical"`,
`aria-valuenow` (the committed width), `aria-valuemin="32"`, `aria-valuemax="4096"`,
`aria-valuetext` (for example "160 pixels") and an `aria-label` of the form
"Resize column 2 of 3" (`options.label` overrides it).

| Key | Effect |
| --- | --- |
| ArrowLeft / ArrowRight | −/+ `step` (default 8 px) |
| Shift+Arrow, PageDown / PageUp | −/+ `largeStep` (default 64 px) |
| Home / End | minimum 32 / maximum 4096 |
| Escape | cancels an active pointer drag |

Each accepted key publishes one command, so it is one Undo step, as with any
value control. Keys that would not change the width publish nothing.
Publishing with `focus=false` keeps keyboard focus on the handle, and handles
are reused across renders by `(table, column)` identity, so focus survives
the commit.

While the editor is busy or composing, handles show `aria-disabled="true"` and
publish nothing. Read-only editors and hidden tables get no handles.

### Lifetime

`dispose()` cancels any drag, unsubscribes, disconnects observers and removes
the layer. It never disposes the editor. Call it before disposing or replacing
the editor. `cancel()` cancels an active drag. `preview()` returns the
in-progress `{table, column, start, width}` or `null`.

### HTML column groups

HTML import reads span hints on a `<colgroup>` with no `<col>` children.
The group's supported width supplies each column's default width. An explicit
child `<col>` width takes precedence. A widthless group without child columns
keeps the existing cell width fallback. Groups with child columns use their
child spans and report a `table-geometry` notice for a conflicting group span.
Column and cell limits include any padded empty cells.

## Cell alignment and fill

Audit row `advanced-tables`, cell presentation: horizontal alignment
(left/center/right/justify), vertical alignment (top/middle/bottom) and a cell
background from a bounded palette.

### Finding: only horizontal alignment fits the frozen V4

V4 is frozen ([RICH_LANGUAGE_V4.md](RICH_LANGUAGE_V4.md)): its grammar, sealed
rule revision and fingerprints must not change, because hosts persist V4 data.

- **A table cell has no presentation field.** The sealed rich rules admit
  exactly `breditor/block-id`, `breditor/column-id` and `breditor/header` on a
  `breditor/table-cell`, and only `block-id`/`row-id` on a row
  (`required_properties` and `allows_property` in
  `crates/breditor-core/src/rich_content/ast_properties.rs`). Block layout is
  admitted only on paragraphs, headings and code blocks, and is refused on cells,
  rows and tables ([RICH_BLOCK_LAYOUT.md](RICH_BLOCK_LAYOUT.md)). So a vertical
  alignment or fill, however it is encoded, makes V4 admission fail. Admitting one
  would make this runtime accept documents that other runtimes with the same V4
  fingerprint refuse. **Vertical alignment and cell fill therefore need a V5**
  (design below). The inline `breditor-inline/background-color` format is a text
  highlight on runs, not a cell fill: it does not paint the cell box, and it
  splits and merges with the text.
- **Horizontal alignment is already V4 data.** Every text block in a cell, a
  merged cell's source bodies and an image caption in a cell included, admits the
  bounded `breditor/block-align` field (codes 1–6: start, center, end, justify,
  physical left, physical right). The cell's alignment is the alignment of its
  text blocks.

`crates/breditor-core/tests/rich_table_cell_presentation_v4.rs` pins this: the V4
fingerprint is unchanged, a cell paragraph admits all six codes, and a cell, row
or table with `block-align`, `vertical-align`, `cell-vertical-align`,
`background-color`, `cell-fill`, `cell-background` or `style` is refused.

### Horizontal alignment in V4

- **Command.** The existing `changeSelectionLayout` intent with a grid
  selection: `{kind:"changeSelectionLayout",data:{alignment:"right"}}` locally,
  `changeSelectionLayout({alignment:"right"})` on a shared editor. Native coverage
  picks the targets: every text block of every selected cell, including all source
  bodies of a merged cell and image captions inside cells. The stock V3/V4
  toolbar's **Alignment** field and Control/Command+Shift+L, E, R and J do the same.
  The request is all-or-nothing and makes one Undo step. In a shared room it is one
  causal step: peers converge, and the author's selective Undo removes only the
  author's values. `alignment:null` (Inherit) clears it. Reading the field for a
  grid selection reports a uniform value or `mixed`.
- **Rendering.** The existing block-layout presentation sets `text-align` through
  CSSOM (`element.style.textAlign`), never an inline `style` attribute, so it works
  under a strict `style-src` CSP. Logical `start`/`end` follow the cell's text
  direction.
- **Limits.** The value belongs to text blocks, not to the cell. Enter copies the
  left block's alignment to the new block, but a block pasted or inserted into an
  aligned cell keeps its own (often absent) alignment. A new row or column starts
  without alignment.

### Interchange in V4

| Source | V4 result | Notice |
| --- | --- | --- |
| HTML `text-align` / `align` on `td`, `th`, `tr`, `thead`, `tbody`, `tfoot` (inherited like CSS) | `block-align` on the cell's text blocks; a block's own value wins | none |
| HTML `vertical-align: top` / `valign="top"` on table structure | nothing to store: Breditor lays cells out top-aligned | none |
| HTML any other `vertical-align` (`middle`, `bottom`, `baseline`, `super`, …) or `valign` on table structure | dropped. Before this change, `super`/`sub` on a cell made the whole cell superscript or subscript text | `table-cell-style` |
| HTML CSS `background-color` on table structure | kept as the established approximation: an RGB text highlight on the cell's runs | `table-cell-style` (was `style-approximation`) |
| HTML `bgcolor` on table structure | dropped: email and newsletter layout tables set it everywhere, and a highlight on every run would paint boxes (white ones in dark mode) | `table-cell-style` (was `unsupported-attribute`) |
| Invalid `valign` or `bgcolor`; either attribute outside table structure | dropped | `unsupported-attribute` |
| DOCX `w:vAlign` other than `top`; `w:shd` fill other than `auto` (or, on a cell that imports as a header cell, the export's own header shade `F2F2F2`) | dropped | `table-cell-style` |
| Markdown GFM column alignment `:--`, `:-:`, `--:` | `block-align` on the column's cells (unchanged) | none |

Presentational `valign`/`bgcolor` lose to CSS for the same property, as in
browsers. `table-cell-style` is a new interchange notice code (also in the DOCX
import vocabulary, the editor's notice catalog and its five shipped locales).

Export writes what V4 stores:

- HTML: each paragraph keeps its own `text-align`. When every text block of a cell
  (all source bodies for a merged cell) has the same center, justify, left or
  right alignment, the `<td>`/`<th>` also gets `text-align`. Spreadsheets and email
  clients read the cell value. Logical start/end, mixed and absent values add
  nothing, so re-import is exact and silent.
- Markdown: GFM column alignment when a column is uniformly left, center or right
  (unchanged).
- DOCX: `w:jc` per paragraph (unchanged).
- Nothing exports a vertical alignment or fill, because V4 stores none. Exported
  HTML has no `vertical-align`, so other HTML renderers show the browser default
  (middle) where Breditor shows top.

### V5 candidate (not started; a decision for the owner)

V5 = V4 + this slice (plus any other V5 slices, for example in
[LIST_STRUCTURE.md](LIST_STRUCTURE.md)), with its own bootstrap format,
fingerprint, rule revision, shared configuration, causal model and journal. V1–V4
stay exact. A V4 document opens unchanged in a V5 owner, and V4 owners refuse V5
data by fingerprint.

- **Property delta (table cell only).** Two optional integer fields on
  `breditor/table-cell`; absence means the default:
  - `breditor/cell-vertical-align`: 1 top, 2 middle, 3 bottom. Absence renders top
    (today's layout), so no V4 document changes appearance. No `baseline`.
  - `breditor/cell-fill`: a closed palette token, 1–8: gray, brown, orange,
    yellow, green, blue, purple, red. No RGB value, CSS string or opacity is stored.
  Horizontal alignment stays on text blocks (`block-align`). A second cell-level
  field would create two sources of truth.
- **Merged cells.** A merge renders the top-left base cell's values. Commands
  write every base cell in the region, so splitting the merge keeps the look.
  Admission does not require the region to be uniform, because concurrent edits
  can make it non-uniform.
- **Commands.** One action, `SetTableCellPresentation(table, cells, patch)`, with
  keep/set/clear per field (the block-layout patch shape). Local
  `{kind:"setTableCellPresentation",data:{verticalAlign?,fill?}}` and the shared
  equivalent take their targets from native grid/caret coverage (a caret means its
  cell), refuse when nothing is covered, are atomic and make one Undo step. Each
  field is independently owned per cell in shared V5 (fields `cell-vertical-align`
  and `cell-fill`), with the layout fields' register ordering, so disjoint
  concurrent edits merge and selective Undo removes only the author's value. Row
  and column insertion copies the neighbouring cell's values, like Word. Cell
  clipboard copy carries them.
- **Rendering.** `data-cell-valign` and `data-cell-fill="green"` attributes on
  the rendered cell. The editor's constructed stylesheet maps them to
  `vertical-align` and
  `background-color: var(--breditor-cell-fill-green)`. No inline styles, so it is
  CSP-safe. Each token has a light and a dark value, switched by
  `prefers-color-scheme` and the host's theme attribute, chosen so the default
  text colour keeps at least 4.5:1 contrast. Hosts can override the custom
  properties. Static rendering emits the same attributes plus the stylesheet.
  Selection and header styling stay on top of the fill.
- **Controls.** A **Cell** toolbar group (vertical alignment select, fill swatch
  menu with named, localized labels and "None"), and the same in the table
  context menu. Both read native mixed state.
- **Import.** `vertical-align`/`valign` `top`/`middle`/`bottom` map exactly;
  `baseline` and others map to top with `table-cell-style`. A fill maps to the
  nearest token by CIEDE2000 distance, computed against the token's light value.
  Exact token colours, and near-white or transparent (none), are silent. Any other
  fill is approximated with `table-cell-style`, and a fill too far from every
  token (ΔE > 25) is dropped with the same notice. The V4 highlight approximation
  is not used for V5 owners. DOCX `w:vAlign` (`center` → middle) and `w:shd w:fill`
  map the same way.
- **Export.** HTML `vertical-align` and `background-color` with the token's light
  value, plus `valign`/`bgcolor` in email output. DOCX `w:vAlign` and
  `w:shd w:val="clear" w:fill`. GFM cannot hold either, so Markdown falls back to
  the HTML table, as for captions (`markdown-feature`).
- **Tests to add.** Admission bounds per field and per kind, the V1–V4 fingerprint
  locks, a V5 lock, commands over single, multi and merged cells with exact Undo,
  shared concurrency and selective Undo, live/static rendering parity in light and
  dark, palette contrast, and import/export round trips per format.

## Nested-table policy

Nested tables are **intentionally unsupported** in the admitted rich grammar.
This is a deliberate product boundary, not an accidental omission. The rules
below describe what happens today, and they are tested.

1. **Grammar.** A `breditor/table` may not contain another `breditor/table` at
   any depth. Intermediate cell content such as quotes, list items or task
   bodies does not change this. Native schema validation
   reports `document.nested_table` ("tables cannot contain tables",
   `crates/breditor-core/src/schema/rich_content_validation.rs`).
2. **Local actions.** `insert_table`, table cell paste and flow paste check
   for nested tables before publishing. An action that would nest a table is
   rejected as a whole, and the document and history are unchanged.
3. **HTML import** (`@breditor/interchange`). A `<table>` anywhere in the flow
   of an outer table's cell or caption rejects the **whole** import with `unsupported-content`
   before native admission. The nested table is not flattened to text, the
   inner table is not lifted out, and the outer table is not imported partially.
   See `packages/breditor-interchange/src/html_import.ts` (`insideTable`) and
   `tests/nested_table_policy.test.ts`.
   **DOCX import** (`@breditor/interchange/docx-import`) is the exception: it
   flattens a nested table into its cells' blocks inside the outer cell
   (row-major, recursively up to depth 48) and reports `nested-table`, because
   nested tables are common in Word files. See
   [DOCUMENT_CONVERSION.md](DOCUMENT_CONVERSION.md#docx-import).
4. **Markdown import.** GFM pipe tables cannot nest. Markdown is rendered to
   sanitized HTML and goes through the same importer, so raw HTML nested
   tables inside Markdown are rejected the same way.
5. **Browser paste.** When a DOM editor has a `clipboardInterchange` adapter,
   pasting foreign HTML or Markdown that contains a nested table is rejected
   ("Clipboard html conversion was rejected"). The error goes to the status
   line and `onError`, and the document is unchanged. Nothing falls back to
   plain text silently. Without an adapter, only `text/plain` is read, so
   no structure is imported. Breditor's own clipboard format cannot carry a
   nested table, because it is built from admitted documents.
6. **Collaboration.** Concurrent moves can combine into a placement that would
   nest one table inside another. The shared placement resolver keeps both
   subtrees: it either suspends the ancestor move or shows the inner table at
   a reserved root occurrence. No content is dropped (see
   `RICH_CONTENT_AND_COLLABORATION.md`).
7. **Export.** HTML and Markdown export never produce nested tables, because the
   model cannot hold them.

Supporting nested tables later would mean changing the grammar, the native
geometry, merge and selection model, the clipboard format, interchange, and
shared placement, together under a new versioned rich language. It cannot be
added in the importer alone.
