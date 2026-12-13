# Rich tables: column resize handles and nested-table policy

This note covers two parts of the `advanced-tables` V1 parity entry: accessible
column resize handles, and the explicit nested-table policy. Table captions
exist in rich V4 only (one trailing caption paragraph per
table, always shown below the rows; see [RICH_LANGUAGE_V4.md](RICH_LANGUAGE_V4.md),
Slice 6, and [Caption placement](#caption-placement) below). Table/cell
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

### V5 candidate (built as rich language V6 slice 4)

This design shipped in rich language V6 instead of a separate V5 slice, with
padding and table-level presentation added; see
[RICH_LANGUAGE_V6.md §4](RICH_LANGUAGE_V6.md#4-table-and-cell-presentation)
for what was implemented and where it differs. The original design follows.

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
  field is independently owned per cell in shared V6 (fields `cell-vertical-align`
  and `cell-fill`), with the layout fields' register ordering, so disjoint
  concurrent edits merge and selective Undo removes only the author's value. Row
  and column insertion copy the neighbouring cell's presentation. Shared writers
  use the base cells visible at the start of the command group. Cell clipboard
  copy carries the presentation.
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

## Caption placement

Audit row `advanced-tables`, captions: let the author put a table's caption
above or below the table, with a toolbar control, rendering and interchange.

### Finding: the frozen V4 has no field for it

V4 is frozen, so a placement can only ship if V4 already stores it. It does not:

- **Position is fixed by the grammar.** A V4 caption is the table's **last**
  child, a `breditor/paragraph` after every row
  ([RICH_LANGUAGE_V4.md](RICH_LANGUAGE_V4.md), Slice 6). A paragraph before or
  between the rows is rejected, so child order cannot encode "above".
- **The table admits no presentation field.** The sealed rules admit exactly
  `block-id`, `table-id`, `columns`, `merges` and `retracted-merges` on a
  `breditor/table` (`required_properties` and `allows_property` in
  `crates/breditor-core/src/rich_content/ast_properties.rs`).
- **The caption paragraph's fields mean something else.** It admits the ordinary
  paragraph fields (block layout, formats, language). Reusing one, for example
  `block-direction` or `block-indent`, as a side flag would change how the caption
  text renders in every other V4 runtime.

`v4_has_no_caption_placement_field` in
`crates/breditor-core/tests/rich_table_caption_v4.rs` pins this: the V4
fingerprint is unchanged and a table or caption with `caption-side`,
`caption-placement`, `caption-position` or `style` (string or integer) is refused.
**A top/bottom choice therefore needs a V5** (design below). There is no V4
command or toolbar control, because there is nothing to toggle.

### What V4 does

Every V4 caption is laid out **below** the rows, the order in which it is stored,
read, searched and copied.

- **Rendering.** The live renderer sets `caption.style.captionSide = "bottom"`
  through CSSOM, so it works under a strict `style-src` CSP
  ([CONTENT_SECURITY_POLICY.md](CONTENT_SECURITY_POLICY.md)). The static renderer
  writes the same value as `style="caption-side:bottom"` in its escaped output.

| Source | V4 result | Notice |
| --- | --- | --- |
| HTML `<caption>` with no `caption-side` (browsers show it above) | the table's caption, shown below | none (unchanged: the plain caption is the common case, and its text, formats and table are kept) |
| HTML `caption-side: bottom` on the `<caption>` or, inherited, on the `<table>` | the table's caption, exact | none. Before this change the `<table>` declaration reported `unsupported-style`. |
| HTML any other `caption-side` (`top`, …) on the `<caption>` or `<table>` | the table's caption, shown below | `unsupported-style` (unchanged for the caption; now also on the table) |
| HTML `<figure><table>…</table><figcaption>` | the table's caption, exact | none (unchanged) |
| DOCX `Caption`-style paragraph directly before a table (Word's default, "above") | the table's caption, shown below | none (unchanged; the DOCX export's own form) |
| DOCX `Caption`-style paragraph directly after a table without one (Word's "below"), when it ends its container or a paragraph with text follows it | the table's caption, exact | none. Before this change it stayed a paragraph after the table. |
| DOCX `Caption` paragraph after a table and followed by an image, a page break, an empty spacer paragraph or any non-paragraph block | a paragraph, as before (it may be the caption "above" what follows) | none |
| DOCX `Caption` paragraph between two tables | the **next** table's caption, as before | none |

DOCX has no caption side: a `Caption` paragraph is matched to a table by
position only, so the "below" rule is deliberately narrow. Its known limit is a
document that captions **every** table below and puts tables back to back
(table A, "Table 1", table B, "Table 2"): "Table 1" goes to B, the next table,
and "Table 2" stays a paragraph, because the same sequence is also a document
that captions tables above. The DOCX export keeps an image's paragraph (empty
when the image has no bytes and no alternative text) whenever the image has a
caption, so that caption never directly follows a preceding table.
| Markdown | GFM has no caption: a captioned table is the safe HTML table (`markdown-feature`), which re-imports as above | — |

V1–V3 owners keep the original conversions (HTML caption text becomes flow before
the table with `block-structure`; a DOCX `Caption` paragraph stays a paragraph).

Export writes what V4 shows, except where a format has its own convention:

- HTML: `<caption style="caption-side:bottom">` as the table's first child, so
  browsers, email clients and re-import all place it below.
- DOCX: a `Caption`-style paragraph **before** the table, Word's default caption
  position. A DOCX reader therefore shows the caption above the table, while
  Breditor shows it below. Import maps it back, so a DOCX round trip keeps the
  caption on its table.
- Markdown: the HTML table fallback above.

### V5 candidate (not started; a decision for the owner)

Part of the same V5 as the cell fields above, with its own bootstrap format,
fingerprint, rule revision, shared configuration, causal model and journal. V1–V4
stay exact. A V4 document opens unchanged in a V5 owner, and V4 owners refuse V5
data by fingerprint.

- **Property delta (table only).** One optional integer field on
  `breditor/table`: `breditor/caption-side`, 1 top, 2 bottom. Absence means
  bottom, so no V4 document changes appearance. The field is admitted with or
  without a caption, so removing and re-adding a caption keeps the choice. The
  caption stays the table's last child in every case: storage, reading, search,
  clipboard, Undo and every row index keep today's order, and only the
  presentation moves. No logical `block-start`/`inline-start` values.
- **Command.** One action, `SetTableCaptionSide(table, Option<side>)` (set or
  clear), refused for a missing table and non-V5 contexts, an admitted no-op
  when unchanged. Local
  `{kind:"setTableCaptionSide",data:{table,side:"top"|"bottom"|null}}` and the
  shared equivalent are atomic, one Undo step, and keep the selection. In a shared
  room the field is one register owned per table (`caption-side`), with the
  layout fields' ordering: concurrent edits converge, and the author's selective
  Undo removes only the author's value.
- **Rendering.** A `data-caption-side="top"` attribute on the `<table>` (bottom
  writes none). The live renderer sets `caption.style.captionSide` through CSSOM
  and the editor's constructed stylesheet also maps the attribute, so a strict
  CSP needs no inline style. Static rendering emits the same attribute and
  `caption-side`. A top caption changes the keyboard boundaries: the caption
  navigation in `table_caption_navigation.ts` must follow the visual side (Up
  from the first row enters a top caption, Down from it returns to the first row,
  and so on), and logical flow navigation still treats the table as one stop.
- **Control.** The V4 **Table caption** toggle becomes a menu: *No caption*,
  *Caption above*, *Caption below*, with localized labels through the existing
  per-control locale map (new strings in all five shipped locales). It is enabled
  where the toggle is today and reads the field.
- **Import.** HTML `caption-side: top`/`bottom` on the caption or table maps
  exactly; the default (no declaration) maps to top for V5 owners, because that is
  where browsers draw it, which also makes the current V4 silent default exact.
  `<figure>` with a `<figcaption>` before or after the table maps to top or
  bottom. DOCX `Caption` paragraph before → top, after → bottom.
- **Export.** HTML `caption-side` with the stored side; DOCX writes the `Caption`
  paragraph before or after the table to match; Markdown keeps the HTML fallback.
- **Tests to add.** Admission bounds, the V1–V4 fingerprint locks and a V5 lock,
  command and exact Undo with and without a caption, shared concurrency and
  selective Undo, live/static rendering parity under a strict CSP, caption
  keyboard navigation for both sides, and import/export round trips per format.

## Nested-table policy

Rich language V6 admits nested tables (slice 5,
[RICH_LANGUAGE_V6.md §5](RICH_LANGUAGE_V6.md#5-layout-and-nested-tables)): a
table cell may hold a table, two tables deep, and a V6 owner with
`supportsLayoutTables()` imports nested HTML tables and nests DOCX `w:tbl` in
`w:tc` (a third level is refused in HTML and flattened in DOCX). The rules
below are the policy for V1–V5 owners, which is unchanged, and for anything
deeper than the V6 bound.

In V1–V5 nested tables are **intentionally unsupported** in the admitted rich
grammar. This is a deliberate product boundary, not an accidental omission. The
rules below describe what happens, and they are tested.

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
