# Pagination and print

Audit gap `pagination` (MISSING before this change): "The editor is a continuous
flow surface, not a paginated document layout engine." Acceptance: "Keep page
layout separate from canonical rich flow where possible; define deterministic
print/export expectations for tables, captions and images."

## Scope decision

**Breditor stays a flow editor.** The document, history and Rust owner store
canonical flow. Browser presentation can measure that flow without making
canonical content depend on fonts, viewport, printer or browser.

Instead Breditor gains two separate, small pieces:

1. **An explicit page-break block** in rich V4
   (`breditor/page-break`). It is the only page-related fact stored in a
   document: "start a new page after this point when printing". It is ordinary
   canonical content with history, clipboard, interchange and static output.
2. **An opt-in print presentation layer** (`richPrintStyles`,
   `mountRichPrintPreview`, and the static renderer's `print` option). It passes
   bounded `@page` choices and `break-*` hints to the browser's paged-media
   layout. In screen media, a mounted preview can also measure the rendered
   flow for a host to present. Both behaviors leave canonical content intact.

Everything else about pages (where automatic breaks fall, widows/orphans, header
repetition) is the browser's paged-media layout under those rules.

## The page-break block (rich V4)

| Item | Value |
| --- | --- |
| Node | `breditor/page-break`: required `block-id`, no other property, no children |
| Placement | **direct child of the document root only** |
| Profiles | V4 only (`supports_rich_page_breaks()`, descriptor `pageBreakVersion: 1`, owner `pageBreakVersion()` `"1"`, facade `supportsPageBreaks()`); V1–V3 reject the kind |

**Why root only.** A forced break between two top-level blocks has one meaning in
every print engine. A break inside a list item, quote, task item, collapsible
section (which may itself sit in a list or cell) or table cell either has no
reliable CSS meaning (cells, collapsed sections) or would require splitting the
container. Because child grammar is per element kind, admitting it in section
bodies would also have admitted it inside sections nested in cells and list
items. Root-only keeps the grammar context-free and the meaning exact. Content
that needs a break inside a structure ends the structure first.

Consequences of the grammar (all refused atomically by native admission): moving
or wrapping a page break into a container, pasting a record containing a page
break into a nested position, wrapping a range that contains one into a quote,
list or section.

### Actions

| Rust | Wasm/TS command | Semantics |
| --- | --- | --- |
| `RichLocalSession::insert_page_break(snapshot, position, block)` | `{kind:"insertPageBreak",data:{position,block}}` | Inserts one page break with the fresh identity `block` at a **document-root** flow position (one `InsertBlocks` history group). The selection is mapped (the caret stays). A non-root position is refused (`RichPageBreakError::Placement`). |
| `RichLocalSession::delete_page_break(snapshot, block, paragraph)` | `{kind:"deletePageBreak",data:{block,paragraph}}` | Removes one page break (one `ReplaceBlocks` group). A node-selected page break recovers exactly like `deleteAtom`; otherwise the selection maps. `paragraph` is a fresh floor used only when nothing else would remain. A non-page-break target is refused (`RichPageBreakError::Target`). |
| `RichBlockDraft::page_break(id)` | flow draft `{kind:"pageBreak",block}` | Generic `insertBlocks` and clipboard drafts; root-only placement is proved by the grammar. |

Both commands are strict records (unknown or missing fields rejected), refuse
read-only owners, stale observations and non-V4 contexts
(`RichPageBreakError::Profile`), and have exact Undo/Redo and checkpoint restore.

Existing generic behavior covers the rest: a page break is a **whole atom** like
an image, table or horizontal rule — node-selectable (click the marker), a
logical flow-navigation stop (`navigateFlow`, Alt+PageUp/PageDown),
deletable with Backspace/Delete as a node selection (`deleteAtom`), replaceable
by typing over its node selection, and adjacent paragraphs can be inserted with
`insertParagraphAdjacent`. Delete at the end of the block before it (or Backspace
at the start of the block after it) selects it first. Block moves keep it inside
the root (`MoveBlock`, drag handle, keyboard move). Search, replace and writing
tools skip it (it has no text). A general range across it removes it with the
covered text. Node, range and whole-document copies keep it (paste rekeys its
identity); its plain-text flavour is an empty line; a V1–V3 owner refuses a
record containing it.

### Rendering

- **Live:** `<div data-rich-block data-rich-page-break class="breditor-page-break" role="separator" aria-label="Page break" style="break-after:page;page-break-after:always" contenteditable="false" data-select-node>`.
  The accessible label is the UI catalog string `pageBreakLabel` (new key, English
  default "Page break"); `richPageBreakStyles` (installed by the rich controller)
  draws a dashed line with the label centred on it (`content:attr(aria-label)`).
- **Static:** the same element and attributes without the editing affordances
  (`contenteditable`, `data-select-node`); label option `pageBreakLabel` (default
  English). A live/static parity test compares the two.

### Toolbar and slash menu

`createRichToolbarV4` adds **Page break** (`page-break`): it inserts after the
document-root block that holds the selection (a caret in a list, quote, section
or table cell inserts after that whole root block) and keeps the caret. The
standard slash menu gains **Page break** (`page-break`), present only with a V4
toolbar. Both are localizable through the existing control and slash-item maps.

## Print presentation layer

### `richPrintStyles(options?)`

Pure, deterministic CSS (`@breditor/experimental-rich-content` and its
DOM-free `/rendering` entry). Options are closed sets; anything else throws
`TypeError`:

| Option | Values | Default |
| --- | --- | --- |
| `size` | `A4` (210 × 297 mm), `Letter` (215.9 × 279.4 mm) | `A4` |
| `orientation` | `portrait`, `landscape` | `portrait` |
| `margin` | `narrow` 12.7 mm, `normal` 25.4 mm, `wide` 38.1 mm (every side) | `normal` |
| `runningHeader` | One line of host text, up to 240 UTF-16 code units | Off |
| `pageNumbers` | `true` for a `current / total` footer | Off |
| `pageContent` | Stored running content (rich V6 slice 10): `{header?, footer?, firstPageDifferent?, firstHeader?, firstFooter?}`, each text at most 256 characters with the fields `{page}` and `{pages}` (`{{` / `}}` escape braces) | Off |

`resolveRichPrintLayout(options)` returns the frozen layout with exact
millimetre lengths (page, margin, printable width and height).
The optional header and footer use browser page-margin boxes. They apply to
the printed document and leave the screen flow available for measurement.
Only Chromium prints page-margin boxes today; Firefox and WebKit (Safari) print
the document without them (see [printed output tolerances](#printed-output-tolerances)).

A V6 document can store its own running header and footer on the root
(`setPageRunningContent`, see `docs/RICH_LANGUAGE_V6.md` slice 10). The editor
marks its surface with `data-breditor-page-running`; mounted print previews and
the static renderer read it as `pageContent`. A stored header replaces
`runningHeader` and a stored footer replaces `pageNumbers`, box by box, so the
host options stay the fallback. `firstPageDifferent` adds an `@page :first`
rule that prints the first-page texts there (or nothing when they are absent).

The stylesheet contains `@page{size:<size> <orientation>;margin:<n>mm}` and,
under `@media print`, rules for local and shared editor roots
(`[data-breditor-rich]` and `[data-breditor-shared]`) and the static wrapper:

| Content | Rule |
| --- | --- |
| Page break | `break-after:page` (+ legacy `page-break-after:always`), zero height, marker and label hidden |
| Table rows, `<caption>`, figures (image + caption) | `break-inside:avoid` |
| `<thead>` / `<tfoot>` | `table-header-group` / `table-footer-group` (repeated on each page) |
| Headings | `break-after:avoid` (kept with the next block) and `break-inside:avoid` |
| Paragraphs, list items, summaries | `orphans:2; widows:2` |
| Images | `max-width:100%; height:auto` |
| Code blocks | wrap (`pre-wrap`, `overflow-wrap:anywhere`) instead of clipping |
| Editor chrome | toolbar, status line, selection buttons, drag handles, paged view controls and insertion caret hidden; surface border/padding and selection outlines removed; preview zoom resets to 100% |

### Header row repetition

Header cells are a per-cell flag (`header: true`, rendered as `<th>`). A
table's **header group** is the longest run of leading rows in which every
slot is covered by a header cell and no such cell spans past the run, keeping
at least one body row. Paged media repeats a `<thead>` on every page, so:

- the live local and shared editors always render the header group in
  `<thead>` (the rest in `<tbody>`), so printing the live editor repeats it;
  keyboard and caption navigation follow the table's own row order;
- the static renderer's print mode
  (`renderStaticDocument(doc, {print: true | options})`) emits the same
  `<thead>`. Without `print` the static output is byte-for-byte unchanged, and
  the live DOM matches the static print output.

### Paged editing view: `mountRichPagedView(surface, options?)`

An opt-in editing view on a live local or shared editor surface: it mounts the
print preview on the surface (printable page width, margin padding and page
guides) and adds a labelled control group (`role="group"`, "Page view"),
inserted before the surface or into `controlsContainer`:

- **Zoom** out/in in fixed steps (`richPagedViewZoomSteps`: 50–200 %, starting
  at `zoom`, default 100) and a reset button that shows the current percentage.
  Zoom uses CSS `zoom` on the surface; page measurement is scale-independent.
- **Page navigation**: previous/next page buttons and a page-number field
  ("of N"). Navigating scrolls the page's paper top (page 1 at the surface
  edge, every later page one measured page height further) into view in the
  nearest scrolling ancestor or the window, and announces "Page X of N" in a
  polite status. It never moves focus, the caret or the selection, and never
  changes the document.
- The current page follows scrolling and surface resizes; `refresh()` re-reads
  after changes the view cannot observe. `state()` returns
  `{page, pageCount, zoom}`, and `dispose()` removes the controls, the preview
  and the zoom.

Page starts are the print preview's: forced page breaks are exact, automatic
breaks are approximate in the same way. Strings are in the chrome catalog
(`pagedViewLabel`, `pagedZoom*`, `paged*Page*`) with shipped translations.

### Print preview: `mountRichPrintPreview(surface, options?)`

The opt-in preview marks the surface (`data-breditor-print-preview`,
`aria-description` from the new catalog key `printPreviewLabel`) and installs
a stylesheet in the surface's document or shadow root. The surface becomes the
printable width with the page margin as padding, and a thin guide is drawn every
printable page height. Each mounted
screen preview uses its own layout. By default the print styles for the same
layout are installed too (`print: false` to skip). For a shadow-root surface,
the preview adds the `@page` rule to the owner document. The browser applies
page size and margins to the whole printed document. `update(options)` changes
the layout and moves the preview styles to the surface's current tree. Call it
after moving a mounted surface between the document and a shadow root.
`dispose()` restores the element's prior attributes and removes the preview
styles. Editing continues normally during preview.

Call `preview.measure()` in screen media to read the current content height,
printable page height, and numbered page starts in CSS pixels. It measures the
connected surface's vertical scrollable flow and starts a fresh page after V4
page-break markers that occupy layout. A marker with `visibility: hidden` still
occupies layout. A marker with `display: none` is ignored. Read the measurements
again after editing, resizing, or changing the preview layout. Hosts can use
them to draw guides on vertically aligned surfaces.
Printed pagination still follows the browser's paged-media layout, including
table header repetition and keep-together rules.

### Static export

`renderStaticDocument(doc, {print})` starts the wrapper with
`<style data-breditor-print>` holding `richPrintStyles` for the layout. A fragment
(`fragment: true`) carries no stylesheet; hosts add `richPrintStyles()` to their
page and wrap the fragment in an element with `data-breditor-rich`.

## Deterministic expectations

Deterministic (tested): the stored page breaks; the emitted CSS text for each
option set; the static markup (`<thead>` grouping, page-break element); the
computed styles under print media in Chromium, Firefox and WebKit (page-break
`break-after: page`, rows `break-inside: avoid`, headings `break-after: avoid`,
hidden chrome, `<thead>` as `table-header-group`).

The shared V6 print fixture checks that a footnote cited only in an endnote
stays visible while a body footnote moves to its print page. Its Chromium PDF
contains both footnotes and the endnote once each, with the explicit break
between the two body pages and no intervening blank page.

Not deterministic and not promised: where automatic page breaks fall, how many
pages result, and whether `break-inside: avoid` can be honored (an element taller
than a page is split anyway). These depend on fonts, printer, the print dialog
and the engine.

## Limitations

- **The preview guides are approximate.** They are drawn every printable page
  height from the top of the content; they ignore forced page breaks (the marker
  shows those), `break-*` avoidance moving content to the next page, repeated
  header rows, print scaling/"fit to page" and engine-specific print fonts.
- **`@page size`** is honored by Chromium and Firefox; WebKit (Safari) uses the
  print dialog's paper and orientation. Margins are honored by all three.
- **Running header and page numbers print only in Chromium.** Firefox 151 and
  WebKit (Safari 26) do not implement CSS page-margin boxes, so they print
  without them; use the browser's own print header/footer there.
- **WebKit does not repeat table header rows** on later printed pages; Chromium
  and Firefox do.
- **Collapsed sections print collapsed** (native `<details>` rendering); expand
  them before printing to include their bodies.
- The document stores manual breaks at the root. Running headers and page
  counters are host print settings, except that a rich V6 document can store
  its own (slice 10). Columns, per-block keep-with-next, and
  section-specific page settings require a fuller layout contract.
- A mounted preview copies footnotes cited in the main flow to their
  approximate printed pages. Footnotes cited only from the notes area stay
  there with endnotes. An explicit page-break marker supplies the break after
  its preceding footnotes. The preview restores the original notes area
  after printing.
- Shared V4 has page breaks too (`insert_page_break`/`delete_page_break`, see
  [SHARED_RICH_V4.md](SHARED_RICH_V4.md)); shared interchange does not report them yet.

## Interchange

`@breditor/interchange` reads `supportsPageBreaks()` once (local V4 owners only).

- **HTML import, V4 owner.** Recognized page-break *carriers* each become exactly
  one page break with no notice: Word's `<br clear=all style='mso-special-character:line-break;page-break-before:always'>`
  (also with `mso-break-type:section-break`, alone or inside a paragraph, which is
  split around it), Google Docs' `<hr style="page-break-before:always;display:none">`,
  and an empty `<div>` with a forced break (our export). A forced break declared
  on a content block (`page-break-before/after: always`, `break-before/after:
  page`) becomes a page break before/after that block; like CSS fragmentation,
  such a break is dropped at the very start or end of the content and next to
  another page break. `left`/`right`/`recto`/`verso` force a page and report
  `style-approximation`; `auto` is ignored; `avoid` keeps reporting
  `unsupported-style`. A page break that would land below the document root (in a
  quote, list, section, table cell) is removed with `block-structure`.
- **HTML import, V1–V3 and shared owners:** unchanged. The break declarations
  report `unsupported-style`, Word's `<br clear=all>` stays a line break (with
  `unsupported-attribute`), and the hidden Docs `<hr>` is removed
  (`removed-content`).
- **HTML export:** `<div style="break-after:page;page-break-after:always"></div>`,
  which round trips exactly.
- **Markdown:** no syntax; the page break falls back to that HTML block with
  `markdown-feature`, which reimports as a page break into a V4 owner.

## Tests

- Rust core `tests/rich_page_break_v4.rs`, Wasm `tests/rich_page_break_v4.rs`.
- TypeScript: rich-content `tests/page_break.test.ts` (render, catalog label,
  targeting, toolbar/slash, atom deletion, block moves, print layout/CSS/preview,
  factory boundary), editor `tests/static_page_break.test.ts` (static output,
  rejection, live parity, print mode and `<thead>`), interchange
  `tests/page_break.test.ts` (Word/Docs/export shapes, collapsing, nested
  removal, exact V1–V3 behavior, export, Markdown fallback and round trip).
- Playwright `experiments/rich-browser/page-break-v4.spec.mjs` in Chromium,
  Firefox and WebKit, including `page.emulateMedia({media:"print"})` checks of
  computed break styles for the live editor and the static print export.
- `experiments/shared-browser/v6-print.spec.mjs` checks a live shared V6 editor
  in Chromium, Firefox and WebKit. Print media hides the toolbar, status,
  page-break label, insertion caret and page navigation controls, including
  controls mounted outside the editor. The preview's 125% zoom resets to 100%
  in print and returns on screen. The native selection and writer checkpoint
  survive the media changes. The Chromium PDF check reads two A4 pages with
  the forced break, a running header and the `1 / 2` and `2 / 2` counters.
- On macOS, run `node scripts/check-interchange-package.mjs` after preparing
  the SDK builds, then `node scripts/check-measured-print-output.mjs` (it needs
  Firefox.app and the Xcode command line tools). It renders a native V4 document
  from the installed archives with fixed Menlo typography, an explicit break, a
  decoded raster and a 16-row table, in five states: initial, after a text edit,
  after Undo, after an image resize, and after a native cold reopen. Each state
  is measured by the screen preview and printed to PDF by three real engines:
  Chromium (`page.pdf`), Firefox (Firefox.app headless over its built-in WebDriver
  BiDi endpoint, `browsingContext.print`) and WebKit (the system WebKit framework
  through `NSPrintOperation`, the path behind Safari's File > Print;
  `scripts/fixtures/print/webkit-print.swift`). PDFKit reads every page, and the
  check enforces the tolerances below. The text edit changes the output from
  three pages to five; Undo and the cold reopen return it to three; the raster
  resize moves the measured forced boundary. Two more states print the same
  content from a rich V6 owner (slice 10): `stored`, after one native
  `setPageRunningContent` stores the header `StoredHeader {{draft}}`, the footer
  `StoredFooter {page} of {pages}` and a different first page with the header
  `StoredFirstHeader of {pages}` and a blank footer; and `fallback`, after its
  Undo leaves nothing stored. Both are rendered with the same host
  `runningHeader` and `pageNumbers` options, so `stored` shows that stored
  content replaces them and `fallback` shows that they still print when nothing
  is stored. It writes
  `target/measured-print-output.json` (engine versions, package and Wasm digests,
  measurements, per-page results and PDF digests) and keeps the PDFs under
  `target/`.

## Printed output tolerances

For the pinned fixture above (Menlo 14px/20px, A4 portrait, 25.4 mm margins, 80
px table rows), measured on macOS 26.6.2 with Chromium (Playwright), Firefox
151.0.1 and the system WebKit of Safari 26.6.2:

| Property | Chromium | Firefox | WebKit |
| --- | --- | --- | --- |
| Printed page count vs. measured preview | exact | exact | exact |
| Forced break page vs. measured preview | exact | exact | exact |
| Every table row printed once, in order, none before the forced break | exact | exact | exact |
| Rows on each page vs. Chromium | — | ±1 row | ±1 row |
| Running header (page-margin box) | every page | none | none |
| `current / total` page counter (page-margin box) | every page | none | none |
| Stored V6 header, with `{{`/`}}` resolved (replaces the host header) | every page after the first | none | none |
| Stored V6 footer, `{page}` and `{pages}` resolved (replaces the host counter) | every page after the first | none | none |
| Stored different first page: its header with `{pages}`, a blank footer | first page | none | none |
| Host header and counter while V6 content is stored | none | none | none |
| Header row repeated after a page boundary | every page | every page | first page only |

The ±1 row allowance covers row-height rounding moving one row across an
automatic boundary; the recorded run had no difference. The check fails when an
engine starts printing page-margin boxes or repeating header rows, so this table
is updated with the engine. The stored states measure exactly like the V4
document on screen, and storing content does not change the measured flow. Automatic break positions in other documents, fonts
or paper sizes are not covered: they depend on fonts, the print dialog and the
engine (see [Deterministic expectations](#deterministic-expectations)).
