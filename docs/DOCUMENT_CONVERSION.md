# Document conversion (DOCX export and import, ODT and EPUB export)

Status: opt-in. `@breditor/interchange/docx` converts a native
rich document into a Word (`.docx`) package in the page or in Node,
`@breditor/interchange/docx-import` reads a `.docx` package back into a native
clipboard transfer (see [DOCX import](#docx-import)), and
`@breditor/interchange/epub` converts a document into an EPUB 3 publication (see
[EPUB 3 export](#epub-3-export)), and `@breditor/interchange/odt` writes an
OpenDocument Text package (see [ODT export](#odt-export)). `@breditor/interchange/xml` writes the
versioned XML export of the `xml-export` catalog case (see
[Versioned XML export](#versioned-xml-export)). They add no
document format, command, history family, saved setting or Rust capability, and
nothing loads unless a host imports the entry point.

This closes the first slice of the `document-conversion` audit gap: a
self-hostable adapter with explicit licensing and fidelity targets that keeps
document/asset bindings and reports unsupported content instead of silently
dropping it. These entries write no PDF; [PDF and .doc export](#pdf-and-doc-export)
is a separate server-side tool (owner decision 2026-12-10).

## Decisions

| Question | Decision |
| --- | --- |
| Adapter | An in-repo writer: no service, binary, WebAssembly converter or new npm dependency. It runs wherever the editor runs (browser, worker, Node ≥ 18) and is self-hosted by construction. |
| Packaging | A separate entry point of the existing private `@breditor/interchange` package: `@breditor/interchange/docx` (`dist/docx.js`). It reuses the package's bounded grammar copies (safe URLs, language tags, image-link targets, mention entities, loss accounting) but imports **none** of the HTML/Markdown parser graph (`parse5`, `markdown-it`, `css-tree`); a unit test pins its exact module graph. The main `@breditor/interchange` entry is unchanged. `@breditor/editor` is unchanged and gains no dependency. |
| Container | ECMA-376 transitional WordprocessingML in an OPC ZIP package. |
| ZIP / compression | A ~50-line STORE-method writer with CRC-32 (`src/docx/zip.ts`). There was no permissive ZIP/deflate library in the workspace, and `CompressionStream('deflate-raw')` is asynchronous and engine-specific (different deflaters produce different bytes), which would break byte-for-byte determinism across browsers and Node. STORE is valid for every OOXML consumer; media (PNG/JPEG/GIF) is already compressed, so the size cost is limited to XML parts. |
| Determinism | Identical document JSON and image bytes give identical archive bytes on every engine: fixed DOS timestamp (1980-01-01 00:00), fixed part order, no `dcterms:created`/author/revision metadata, and relationship ids, numbering ids, drawing ids and media names assigned in document order. Unit tests and the browser spec compare two exports byte-for-byte. |
| Asset bindings | Images are referenced by their native `(asset-id, asset-generation)` binding. The host supplies bytes (`image` sync callback, or `exportDocxWithImages` with an async `loadImage`, e.g. `RichAssetStore.blob`). The library never fetches. Each distinct binding becomes one `word/media/imageN.*` part and one relationship, shared by every use. Missing bytes → `image-reference` loss, the alt text is kept. |
| Validation | Input is structurally validated (node shapes, ill-formed UTF-16 rejected, table/merge references checked) and bounded before any output is produced; known properties with out-of-range values are reported, not trusted. |

### Licensing

- The writer is original code under the repository's `MIT OR Apache-2.0` dual
  licence, with no third-party runtime code. Generated documents are the user's
  content; the only library-authored content is fixed style/numbering
  boilerplate, which carries no licence obligation.
- OOXML (ECMA-376 / ISO/IEC 29500) is an open standard. The schemas and
  relationship URIs used are the published transitional ones; Microsoft's Open
  Specification Promise covers implementations of the format. The single
  Microsoft extension used (`adec:decorative`, inside an `a:extLst` that other
  consumers ignore) is likewise an openly documented extension.
- Hosts converting to PDF/ODT can do so with their own self-hosted tool (for
  example LibreOffice, MPL-2.0, run as a separate process) without linking it
  into Breditor.

## API

```ts
import {exportDocx,exportDocxWithImages,docxImageBindings,docxContentType} from "@breditor/interchange/docx";

// Async host assets (browser): every distinct binding is loaded once, in document order.
const result = await exportDocxWithImages(editor.view().documentJson, {
  title: "Quarterly report",              // optional dc:title
  language: "en-US",                      // optional canonical BCP 47 default language
  pageSize: "letter",                     // or "a4" (1-inch margins)
  loadImage: binding => assetStore.blob(binding.asset), // Uint8Array | ArrayBuffer | Blob | undefined
});
if (result.ok) {
  const blob = new Blob([result.value], {type: docxContentType});
  // offer the download; show result.losses to the user
}

// Synchronous, when bytes are already in hand:
exportDocx(documentJson, {image: ({asset, generation}) => bytesFor(asset, generation)});
```

`documentJson` may be an editor view's `documentJson`, a `breditor/document`
record, a clipboard `structuredJson` (`{document:{root}}`) or the root element.
Results are closed values:
`{ok:true, value:Uint8Array, losses}` or `{ok:false, error, losses}` with
`error` ∈ `invalid-source` (malformed/unknown envelope, ill-formed UTF-16,
dangling table references, bad options), `resource-limit` (any bound below) and
`asset-policy` (a host image callback threw or returned a non-byte value).

`docxImageBindings(documentJson)` lists the distinct bindings without converting,
for hosts that prefetch. `docxLimits` exposes the bounds; `docxContractV1`
versions this fidelity map independently of the HTML/Markdown grammar.
The two image callbacks receive their calling options object as `this`, so a
host can provide an options object with a method and its image registry. The
installed Node check runs both forms with a retained native document and only
the interchange archive installed.

The rich demo (`experiments/rich-browser`, **Export Word (.docx)**) uses
`exportDocxWithImages` with its canvas data URLs and local asset store, and
downloads through a `Blob` URL. No document data or bytes leave the page.

### Table of contents (opt-in)

`contents` prepends a real Word table of contents. It is off by default, and
omitting it (or passing `false`) keeps the previous output byte for byte.

```ts
exportDocx(documentJson, {
  contents: {
    title: "Contents",      // default "Table of contents"; 1–256 characters, no controls
    minLevel: 1,            // default 1
    maxLevel: 3,            // default 6 (the same headings as the static HTML contents)
    position: "start",      // the only placement: before the first body block
    updateFields: false,    // default; see the trade-off below
  },
});
// `contents: true` uses every default.
```

The option is validated before the document is read or any image is loaded.
A malformed value (an unknown key, a level outside 1–6, `minLevel > maxLevel`,
another `position`, a blank or over-long title, a non-Boolean `updateFields`)
fails with `invalid-source`, the DOCX code for every malformed input. The
Markdown `contents` option refuses the same values with `unsupported-content`,
the `RichInterchange` option code
([Markdown contents section](RICH_INTERCHANGE.md#markdown-contents-section)).

Output:

- A `TOC Heading` title paragraph (outline level 9, so Word never lists it),
  then one `TOC \o "min-max" \h \z \u` complex field. Its cached result is
  already filled with one `toc N` paragraph per listed heading, each a
  `w:hyperlink w:anchor` to that heading, so the list reads and navigates
  correctly in Word, LibreOffice and other consumers *before* fields update.
  The field end sits in its own trailing paragraph, as Word writes it.
- Every listed heading gets a hidden `_Toc` + 8-hex-digit bookmark derived
  from its block identity (FNV-1a), not from its label or position, so names
  stay stable across edits. Native bookmark names must start with a letter,
  so `_Toc…` names never clash with user bookmarks; a heading with a user
  bookmark carries both (user bookmark outside), and internal links keep
  targeting the user bookmark.
- Heading selection and labels follow the static HTML contents: every heading
  in document order, including headings inside lists, quotes, flattened
  sections and table cells (Word's `TOC` field lists those too); one entry
  per heading block identity; at most 512 entries; labels are the heading's
  direct text with leading/trailing whitespace trimmed, bounded to 512
  UTF-16 units (`…` marks a cut), tabs and breaks shown as spaces, and
  "Untitled heading" for an empty label. A document without listed headings
  gets no title and no field, like the HTML navigation.
- `toc 1`–`toc 6` use Word's built-in style names, so Word's own TOC
  formatting applies after an update. Entries use the heading's level
  (`toc 3` for a heading 3 even without a preceding heading 2), matching what
  Word regenerates rather than the HTML list's nesting.

The cached result has **no page numbers**: pagination is Word's. They appear
when the field is updated (F9, or *Update Table*). `updateFields: true` writes
`w:updateFields` in `settings.xml`, which makes Word offer to update fields when
the file opens, adding page numbers. The trade-off: Word then shows a prompt
("This document contains fields that may refer to other files…") on every open
until the user saves; the prompt is suppressed in Protected View, and
LibreOffice, Google Docs and most viewers ignore the setting and show the
cached list. Leave it off for files that are read more than edited.

`contents-entry` reports each cached entry that differs from what Word would
regenerate: an empty heading's placeholder label, a truncated label, a
repeated block identity listed once, or a heading past the 512-entry bound
(left out of the cached list). A heading with an invalid level is a plain
paragraph (`unsupported-attribute`) and is not listed by either.

### Bounds

| Bound | Value | Relation to interchange |
| --- | --- | --- |
| Document JSON | 8 Mi UTF-16 units | 8 × clipboard source (whole documents) |
| Visited nodes | 65,536 | 4 × `outputNodes` |
| Nesting depth | 48 | `depth` |
| Table rows / columns / cells | 256 / 128 / 4,096 per table | same |
| Distinct images | 256 | — |
| Bytes per image / all images | 10 MiB / 64 MiB | per-image = default rich asset-store file limit |
| Generated XML | 32 Mi UTF-16 units | — |

## Fidelity map

Semantic fidelity, not layout fidelity: the document opens as structured Word
content with built-in styles, so users can restyle it. Page layout, line breaks
and pagination are Word's.

| Native content | DOCX output | Loss code when not exact |
| --- | --- | --- |
| Paragraph | `w:p` (`Normal`) | — |
| Heading 1–6 | `w:p` with built-in `Heading1`…`Heading6` (outline levels 0–5) | invalid level → `unsupported-attribute`, paragraph |
| Bold, italic, underline, strike | `w:b`/`w:bCs`, `w:i`/`w:iCs`, `w:u single`, `w:strike` | — |
| Inline code | `Courier New` run font | — |
| Subscript / superscript | `w:vertAlign` | a run storing both → `superscript`, `style-approximation` |
| Text / background colour | `w:color`, `w:shd` fill | invalid value → `unsupported-style` |
| Text size (px) | `w:sz` half-points (px × 1.5) | invalid value → `unsupported-style` |
| Font family (system-ui / sans-serif / serif / monospace) | `Segoe UI` / `Arial` / `Times New Roman` / `Courier New` | — (generic → concrete font, documented approximation) |
| Text language (V4) | `w:lang w:val` | non-canonical tag → `unsupported-attribute` |
| Link | `w:hyperlink` + external relationship (deduplicated per URL); new window → `w:tgtFrame="_blank"`; runs use the `Hyperlink` style | unsafe/non-HTTP(S) URL → `unsafe-link`, text kept |
| Local V6 heading cross-reference | Word `REF \h` (text) or `REF \n \h` (number, cached result = the native heading ordinal) with a bookmark around the whole target heading, including emitted notes. Import restores both when the bookmark covers a unique retained heading; a number result must be a positive decimal | unsupported target → `removed-content`; cached text when the target is absent |
| V6 `targets-v1` caption number | When a document has a number reference to a table caption, every table caption starts with `Table `, a `SEQ Table \* ARABIC` field whose cached result is the caption's ordinal, and `: ` (images: `Figure`, `SEQ Figure`). The reference is `REF <bookmark> \h` of a private bookmark around exactly that `SEQ` field, as Word's own caption references are; the caption-text bookmark covers only the text after the prefix. A label without a number reference is written as before. The caption placement and styles of explicit sides are unchanged. In a root set, a later root's first caption of a label adds `\r 1`. Import strips `<Label> <SEQ result><separator>` (separator `: `, `. `, ` - `, ` – `, ` — `, a space, or nothing) from a `Caption`-styled paragraph that conversion attaches to a table (`SEQ Table`) or an image (`SEQ Figure`), and binds a `REF \h`, `REF \p \h` or `PAGEREF \h` of the bookmark around that field as the caption's number, direction or page, when the owner reports `supportsCrossReferenceTargets()` | Word would count the captions in a different order from Breditor (a caption inside a note, or a nested table whose caption is placed before its parent's): no `SEQ` fields for that label, cached text with `removed-content`. Import of another shape (another label or identifier, other switches, a number that is not first, a paragraph that is not attached to a matching table or image, or an owner without `targets-v1`) keeps the result as text with `field` |
| V6 `targets-v1` note text reference | Cached text | Word's note cross-references offer only the note number, its page and above or below; no Word field reproduces a note's body, so none is invented → `removed-content` |
| Hard break / tab | CR, LF, and CRLF each become one `w:br`. Tabs become `w:tab`. | XML-invalid controls → `removed-content` |
| Block align / direction / indent / line height | `w:jc` (start→left, end→right, justify→both), explicit `w:bidi` on for RTL and off for LTR, `w:ind` at the leading edge (0.5 in per level), `w:spacing w:line` | `auto` direction or physical left/right on RTL → `style-approximation` |
| Bullet list | numbering definition (•, ◦, ▪ by level), one `w:num` per list | — |
| Ordered list | numbering definition per marker style (decimal, lower/upper letter, lower/upper roman — V4 list styles), `w:startOverride` = start (restarts each list). Reversed decimal lists with a supported start and nonnegative ordinals use one restart per item to preserve their displayed numbers. | Reversed numbering, > 9 levels, or start > 2³¹−1 → `list-numbering` |
| Task list | ☐ / ☒ bullet markers per item state | `style-approximation` per item (static marker, not a content control) |
| List item continuation blocks | indented to the item's text, no marker | — |
| Blockquote | `Quote` style (left border) + 0.5 in indent per depth | — |
| Code block | one `BreditorCodeBlock` paragraph (monospace, shaded), lines as `w:br` | language → `unsupported-attribute`; inline formats inside → `unsupported-style` |
| Horizontal rule | `BreditorHorizontalRule` paragraph (bottom border) | — |
| Page break (`breditor/page-break`, if the schema has it) | `w:br w:type="page"` | — |
| Table | `w:tbl`, fixed layout, `w:tblGrid` from native column widths (px × 15 twips), single borders. Two adjacent tables get an empty `BreditorTableSeparator` paragraph between them (1 pt, no spacing; a caption written before the second table already separates them), because Word and LibreOffice join directly adjacent `w:tbl` elements into one table; import drops that empty paragraph again | invalid widths → `table-geometry` |
| Merged cells | `w:gridSpan` + `w:vMerge restart/continue` | non-empty covered source cells: content appended to the merged cell → `table-geometry` |
| Header cells | leading all-header rows → `w:tblHeader` (repeat on each page); header cells shaded | header cells outside leading rows → `style-approximation` |
| Table caption (V4) | `Caption`-style paragraph before the table | — |
| Table caption placement (V6) | An explicitly placed caption appears before or after the table. The export uses two named paragraph styles derived from Word's Caption style so import can identify the table even between adjacent tables. | `unsupported-attribute` for placement without an exported caption |
| Layout table (V6) | A named table style preserves the layout role on Breditor re-import. Word displays an ordinary table without header rows. | — |
| Image | inline `w:drawing` (`wp:inline`/`pic:pic`), `word/media/imageN.{png,jpeg,gif}`, native display size or intrinsic size, scaled to the text width; alt text → `wp:docPr/@descr`; decorative → `adec:decorative` | missing bytes → `image-reference`; other formats (WebP, SVG, …) → `image-format`; both keep the alt text |
| Image link (V4) | `w:hyperlink` around the drawing | invalid target → `unsafe-link` |
| Image caption | `Caption`-style paragraph after the image | — |
| Collapsible section (V4 details) | flattened: summary as bold `BreditorSectionSummary` paragraph, body as flow | `block-structure` (open/closed state lost) |
| Mention (V4) | plain `@label` text | `mention-entity` (entity kind/id lost) |
| Table of contents (opt-in `contents`) | `TOC Heading` title + `TOC` field with a pre-filled, hyperlinked cached result; `_Toc…` bookmarks on listed headings; optional `w:updateFields` | `contents-entry` |
| Unknown block element (future schema) | its inline text as a paragraph, or its children as flow | `unsupported-element` |
| Unknown inline format | text kept | `unsupported-style` |
| Element in inline content | its text | `block-structure` |

Loss codes reuse the interchange vocabulary (`unsupported-element`,
`unsupported-attribute`, `unsupported-style`, `style-approximation`,
`unsafe-link`, `image-reference`, `block-structure`, `table-geometry`,
`list-numbering`, `removed-content`) and add three DOCX-specific codes:

- `image-format` — host bytes were supplied but are not PNG, JPEG or GIF
  (identified by signature, never by declared MIME type).
- `mention-entity` — a mention entity became plain text.
- `contents-entry` — an opt-in table of contents entry's cached text or
  presence differs from what Word regenerates (see above).

Losses are aggregated `{code, count, effect:"loss"}` records sorted by code; no
source text, URL or asset identifier is echoed.

## Validation

- `packages/breditor-interchange/tests/docx.test.ts` builds a fixture with every
  node type and format above, unzips the result with a test-only reader that
  cross-checks central/local headers and CRC-32, parses every XML part with a
  strict well-formedness parser (balanced tags, unique attributes, declared
  namespace prefixes, entities), and asserts content types, relationships,
  styles, numbering, table grid/merges, drawings, media bytes and the exact loss
  report. It also covers determinism across input envelopes, empty documents,
  every bound, malformed input, XML escaping and the parser-free module graph,
  and exports documents produced by the HTML importer from Word, Google Docs and
  Excel markup.
- `packages/breditor-interchange/tests/docx_contents.test.ts` unzips contents
  exports and asserts the title, field characters and instruction, entry
  styles and labels, unique `_Toc` bookmarks wrapping exactly the listed
  headings, coexistence with user bookmarks and internal links, level
  filtering, `updateFields` placement in `settings.xml`, table-cell headings,
  determinism and label-independent bookmark names, the entry/label bounds
  and loss counts, unchanged output without the option, and option
  validation before the document or images are read.
- `packages/breditor-interchange/tests/docx_contents_xml.test.ts` re-checks the
  contents field with a conforming, namespace-aware XML parser (jsdom's
  `DOMParser`) instead of the test-only subset parser, for every `maxLevel`
  from 1 to 6. Every `.xml`/`.rels` part must be well-formed. Field characters
  must appear in document order as exactly begin, instruction, separate, end,
  each alone in its run. The single `w:instrText` must be exactly
  ` TOC \o "1-N" \h \z \u ` with `xml:space="preserve"` and one text node.
  Headings and the title contain quotes, backslashes, field switches, `<`,
  `&`, `]]>` and markup-like text, and none of it may leak into the
  instruction. Each cached entry must hold one `_Toc` hyperlink with the
  escaped label, and each entry style must exist. The field is deliberately
  not wrapped in a `w:sdt` `docPartObj` content control. Word adds one when it
  inserts a TOC from its gallery, but the field alone is a complete TOC that
  Word, LibreOffice and other consumers update, so the test asserts that there
  is none.
- `experiments/rich-browser/docx-export.spec.mjs` exports the live Wasm-owned
  demo document in Chromium, Firefox and WebKit, validates the downloaded
  package structure, parses every part with the engine's own `DOMParser`,
  checks the demo heading/table/image/caption mapping and that the only network
  requests are same-origin loads of the opt-in module, and compares two exports
  byte-for-byte.
- Microsoft Word for Mac opens the export: `scripts/capture-word-docx-fixtures.mjs`
  exports the office fixture document (`scripts/office-fixture-document.mjs`:
  heading, mixed inline formats, a link, a restarted lettered list with nested
  roman items, a table with a merged header row, a linked image and its
  caption), has Word open it, and records what Word loaded through its object
  model in `tests/fixtures/captured/word-open-macos.json`. Word opens it without
  a repair prompt and shows every paragraph with its style (`Heading 1`,
  `Caption`), the list markers `a.`, `i.`, `ii.`, `b.` and the restarted `a.`, a
  3×3 table with a repeating header row and the merged cell, the picture with
  its alternative text, and both links. `tests/captured_word_docx.test.ts`
  asserts that record and that it was made from the exact bytes this writer
  produces today, so a writer change for that document fails until Word is
  re-run.
- Manual: `BREDITOR_DOCX_DUMP=/path/out.docx` writes the unit fixture for
  inspection. macOS `textutil -convert txt` reads it (text, lists, table cells,
  breaks and tabs). LibreOffice Writer opens the DOCX export of the conversion
  fixture with every paragraph ([Conformance checks](#conformance-checks)).

## Non-goals (this slice)

- **Import is a separate entry.** The writer never reads DOCX; see
  [DOCX import](#docx-import) for `@breditor/interchange/docx-import`.
- **No PDF in this entry.** PDF and legacy `.doc` come from the server-side tool
  in [PDF and .doc export](#pdf-and-doc-export). ODT is its own entry
  ([ODT export](#odt-export)).
- **No tracked changes, comments or suggestions export.** Shared review state
  is not part of the document JSON this adapter reads.
- **No layout engine.** No pagination, headers/footers, footnotes, page
  numbers or section breaks beyond one default section. The only field is the
  opt-in contents `TOC` field, whose cached result carries no page numbers.
- **No compression.** STORE only (see above); a deterministic deflater could be
  added later without changing the API.

## DOCX import

`@breditor/interchange/docx-import` (`dist/docx_import.js`) is a third opt-in
entry point of the same package. It reads an ECMA-376 transitional
WordprocessingML package and builds the same neutral node records the HTML
importer builds. The owner's native `admitClipboardRoot("flow", …)` then admits
them, which is the same Rust admission boundary used by HTML and Markdown import. The
result is a `breditor/rich-clipboard-transfer` that the host pastes or uses to
replace the document. Nothing is published by the importer. Like the other
entries, it imports none of the HTML/Markdown parser graph. It also does not
import the DOCX writer. A unit test pins its module graph, and checks that no
other entry reaches it.

### Decisions

| Question | Decision |
| --- | --- |
| Adapter | In-repo reader, no new dependency. It reuses the CRC-32 (`src/docx/zip.ts`) and the PNG/JPEG/GIF signature sniffing (`src/docx/image.ts`) of the writer, and the shared safe-URL, bookmark, language-tag, image-link and ruby grammars. |
| ZIP | `src/docx_import/zip.ts` reads the central directory (authoritative) and cross-checks each local header: name, method, flags, CRC and sizes. Only STORE and DEFLATE are read. DEFLATE uses the platform `DecompressionStream("deflate-raw")` (current browsers and Node; tested on Node 22), and no inflater is bundled. Without it, a DEFLATE entry fails with `unsupported-content`. The reader refuses encrypted entries (traditional and strong), ZIP64 (markers, locator and extra field), multi-disk archives, unknown methods, overlapping or out-of-range entries, and directory entries with data. |
| Zip-bomb defence | Before anything is inflated, the reader checks the archive size, the entry count, each entry's declared size, the total declared size and the compression ratio (above 64 KiB). Inflation stops as soon as the output passes the declared size (`resource-limit`), and the inflated bytes must match the declared size and CRC-32. Only the parts that are needed are inflated. Comments, footnotes, headers and unused media are never decompressed. |
| Paths | Entry names must be relative `/`-separated names without `..`, `.` or empty segments, backslashes, drive letters or controls. Names that collide case-insensitively are refused (OPC part names are case-insensitive). Relationship targets are resolved against their source part and must stay inside the archive. External targets reach only the link policy. |
| XML | `src/docx_import/xml.ts` is non-validating and namespace-aware. `<!DOCTYPE` (and so every entity declaration) is refused with `unsupported-content` before any other parsing, so internal entity expansion ("billion laughs") and external entities (XXE) cannot happen. Only the five predefined entities and numeric character references are decoded. Well-formedness is enforced: one root, balanced tags, unique expanded attribute names, declared prefixes and XML characters only. UTF-8 (with or without a BOM) and UTF-16 with a BOM are decoded fatally. |
| Parts read | `[Content_Types].xml`, `_rels/.rels`, the main document part (document, template and macro-enabled types, whose macros are never run), its relationships, `styles.xml`, `numbering.xml` and embedded media used by the body. ISO strict packages (the `purl.oclc.org` namespaces) are refused with `unsupported-content`. |
| Images | Each distinct embedded media part used by the body is offered once, in document order, to the host's `image` callback. The callback gets a private copy of the bytes, the content type from the signature (PNG, JPEG or GIF, never the declared type) and the intrinsic size. The host returns the `{asset, generation}` binding it stored the bytes under, or `undefined`. The library never stores, fetches or embeds bytes itself. Without a callback, no image bytes are read. |
| Track changes | `trackedChanges: "accept"` (default) keeps insertions and drops deletions. `"reject"` does the reverse, including rejected run and paragraph property changes and inserted or deleted table rows. `"refuse"` fails with `unsupported-content` before admission. Both kept forms report one `tracked-change` per revision. |
| Comments, notes | Comments are reported (`comment`, one per comment id). Their ranges and references are removed, and `comments.xml` is not read. Footnote and endnote references are reported (`note`), and their text is not imported. Breditor has no comment or note import. |
| Determinism | Identical bytes, options and host bindings give identical output. Identifiers come from the shared conversion budget in document order (`external-N`), and STORE and DEFLATE archives of the same parts give the same result. |
| Nested tables | The native grammar has no nested tables ([nested-table policy](RICH_TABLES.md#nested-table-policy)). Nested tables are common in Word files, so DOCX import flattens them instead of rejecting the document. A table inside a table cell is replaced by its cells' blocks, in row-major order, inside the outer cell. This applies recursively, and each flattened table reports `nested-table` once. Covered cells of a merge (`vMerge`/`hMerge` continuations) add nothing unless they have content. Nesting deeper than the interchange depth bound (48) fails with `resource-limit`. |

### API

```ts
import {importDocx,docxImportLimits,docxImportContractV1} from "@breditor/interchange/docx-import";

const result = await importDocx(owner, bytes /* Uint8Array | ArrayBuffer | Blob */, {
  image: async ({bytes, contentType, width, height}) => host.storeImage(bytes, contentType), // → {asset, generation} | undefined
  trackedChanges: "accept",
});
if (result.ok) {
  // result.value: {format:"breditor/rich-clipboard-transfer", formatVersion:1, kind:"flow", structuredJson, plainText}
}
```

`owner` is the same `InterchangeOwner` that `createRichInterchange` takes, so its
`supportsClipboardInterchange`, `admitClipboardRoot` and capability probes are
used in the same way. V4-only mappings (list marker styles, text language, image links,
table captions, page breaks, bookmarks and ruby) are applied only when the owner
reports the matching capability. Otherwise the importer keeps the original conversion and
reports the loss. Results are `{ok:true, value, losses}` or
`{ok:false, error, losses}`, and `error` is one of `invalid-source` (not a ZIP or not a
WordprocessingML package, malformed ZIP or XML, bad options), `resource-limit`
(any bound, including table nesting deeper than 48), `unsupported-content` (DTD,
encryption, ZIP64, multi-disk, unknown method, strict OOXML, refused tracked
changes, missing `DecompressionStream`), `asset-policy` (`image` is not a function, or the
callback threw or returned something other than a binding or `undefined`), `empty` or `native-admission`
(no matching native interchange, or Rust refused the root).

### Bounds

| Bound | Value |
| --- | --- |
| Archive | 128 MiB, 4,096 entries, entry names ≤ 512 bytes |
| Inflated bytes | 32 MiB per entry, 160 MiB in total; ratio ≤ 200:1 for entries over 64 KiB |
| XML | 16 Mi UTF-16 units per part, 1,000,000 elements across parts, depth 256, 64 attributes per element |
| Images | 256 distinct, 10 MiB each, 64 MiB in total (the DOCX export bounds) |
| Native output | the interchange bounds: 16,384 nodes, 1 MiB of root JSON, 256 rows / 128 columns / 4,096 cells per table |

### Fidelity map

| DOCX source | Native result | Loss code when not exact |
| --- | --- | --- |
| Paragraph | `breditor/paragraph`. Text outside a run is ignored, as Word does. | — |
| `Heading 1`–`Heading 9` (built-in style name or `HeadingN` id, through `w:basedOn`), or a paragraph/style outline level 0–8 | heading 1–6 | levels 7–9 → heading 6, `style-approximation` |
| `Title` | heading 1 | `style-approximation` |
| `w:b`, `w:i`, `w:u`, `w:strike`, `w:vertAlign` (direct, character style or non-semantic paragraph style) | strong, italic, underline, strike, subscript/superscript | non-single underline or `w:dstrike` → `style-approximation` |
| Monospace font (Courier New exactly; Consolas, Menlo, Liberation Mono and others) or a code character style (`HTML Code`, `Source Text`, `Verbatim Char`) | inline code. The DOCX export writes both inline code and the native monospace font family as Courier New, so an exported `font-family: monospace` run comes back as inline code. | approximate fonts → `style-approximation` |
| `w:color`, `w:shd` fill, `w:highlight` | text colour, background colour | unknown highlight name → `unsupported-style` |
| `w:sz` (half-points) | text size, px = half-points ÷ 1.5 within 8–96 | a size the export would not write back exactly → `style-approximation`; out of range → `unsupported-style` |
| `w:rFonts` | font family: Segoe UI, Arial and Times New Roman exactly, other common sans/serif fonts approximately | approximation → `style-approximation`; unknown font → `unsupported-style` |
| `w:lang` (V4 text language) | `breditor/text-language` in canonical case | malformed tag → `unsupported-attribute` |
| `w:vanish` (hidden text) | removed | `removed-content` |
| Other run properties (character spacing, caps, effects, borders, …) | not kept | `unsupported-style` |
| Document defaults (`w:docDefaults`, default paragraph style) and values equal to them | no format: they are the document's baseline, like page size | — |
| `w:hyperlink r:id` (external relationship), complex or simple `HYPERLINK` field | link through the shared safe-URL policy; `w:tgtFrame="_blank"` / `\t "_blank"` → new window | unsafe or non-HTTP(S) target → `unsafe-link`, text kept |
| Link styling inside links (`Hyperlink` style, single underline, common link colours) | the link's own presentation | — |
| `w:bookmarkStart` + `w:hyperlink w:anchor` / `HYPERLINK \l` (V4) | `breditor/bookmark` on the paragraph, heading or code block, and `#name` internal links. A name outside the native grammar is sanitized consistently on both sides. A paragraph with several bookmarks keeps the linked or first visible one, and the other linked names point to it. | dangling link → `unsafe-link`; extra or renamed visible bookmark → `unsupported-attribute` / `style-approximation`. Hidden Word bookmarks (`_GoBack`, `_Toc…`) are ignored. |
| Bullet / numbered paragraphs (`w:numPr`, direct or from the paragraph style) | nested bullet/ordered lists from `ilvl`. Word's counters per abstract definition (continued numbering, `w:startOverride` restarts and deeper levels restarting) give each list's start. A start below 1 is raised to 1 (`list-numbering`). | — |
| Numbering formats `decimal`, `lowerLetter`, `upperLetter`, `lowerRoman`, `upperRoman` (V4 list styles) | `breditor/list-style` | other formats, multi-level or decorated level text (`%1.%2.`, `(%1)`) and non-V4 owners → `list-numbering` (once per list) |
| Bullet level text `☐` / `☒` `☑` (the export's task markers) | task list, unchecked / checked | — |
| Descending restarts at one level (the export's reversed lists, V4) | `breditor/list-reversed` | — |
| Unnumbered paragraph or table indented to an open list item's text | continuation block of that item | — |
| Style-numbered heading | heading, without the number | `list-numbering` |
| `Quote`, `Intense Quote`, `Quotations`, `Block Text` styles | consecutive paragraphs → one blockquote | — |
| `BreditorCodeBlock` (one block per paragraph, `w:br` → lines); `HTML Preformatted`, `Preformatted Text`, `Source Code`, `Plain Text` (consecutive paragraphs merge) | code block | run formatting inside → `unsupported-style` |
| `BreditorHorizontalRule`/`Horizontal Line` style, VML `o:hr` rule | horizontal rule | an empty paragraph with only a bottom border → `style-approximation` |
| `w:jc`, `w:bidi`, `w:ind`, `w:spacing w:line` (auto) | block align (left/start → start, right/end → end, both/distribute → justify), resolved RTL or LTR direction when present, leading indent (720 twips per level, after the list/quote base), line height 100–300 % | `distribute`, non-multiple indents, > 12 levels → `style-approximation`; first-line/hanging/trailing indents, exact line rules, paragraph borders/shading, frames → `unsupported-style` |
| Spacing before/after, keep-with-next, widow control, tab stops | not kept (layout is the editor's) | — |
| `w:br` / `w:cr`, `w:tab` / `w:ptab`, `w:noBreakHyphen`, `w:softHyphen`, `w:sym` | `\n`, `\t`, U+2011, U+00AD, the symbol character | private-use symbol-font characters → `unsupported-element` |
| `w:br w:type="page"`, `w:pageBreakBefore` (V4) | root-level `breditor/page-break`, splitting the paragraph. A break between list items or quote paragraphs ends that list or quote. | non-V4 owner → `removed-content`; inside a table cell → `block-structure` |
| Column break, section break in a paragraph, headers/footers, multiple columns | not imported | `page-layout` |
| Table (`w:tbl`) | `breditor/table`: `w:tblGrid` widths (twips ÷ 15, 32–4,096 px), `w:gridSpan`, `w:vMerge` restart/continue and legacy `w:hMerge` as merges, leading `w:tblHeader` rows as header cells | missing or clamped widths, `gridBefore`/`gridAfter`, ragged rows, unmatched or non-empty continued merges (content appended to the merged cell) → `table-geometry`; header rows after body rows → `style-approximation`; `w:tblCaption` → `unsupported-attribute` |
| Table inside a table cell, at any depth | its cells' blocks in row-major order inside the outer cell | `nested-table`, once per flattened table |
| `Caption` paragraph after an image / before a table, or (V4) directly after a table that has no caption when it ends its container or a paragraph with text follows | the image's caption / the table's caption (a caption between two tables, or before an image, page break or empty paragraph, is not taken by the previous table; V4 shows every table caption below the rows, see [RICH_TABLES.md](RICH_TABLES.md#caption-placement)) | — |
| Breditor table caption above/below or layout-table style | V6 restores the declared caption side or layout role. Older owners keep the table and preserve the caption text. | `style-approximation` when the owner lacks the capability or the caption cannot be attached |
| Inline or anchored DrawingML picture, VML `v:imagedata` | `breditor/image` with the host binding. The alt text comes from `descr`, then `title`. The size comes from `wp:extent` (EMU ÷ 9,525) or the VML style. Decorative pictures (`adec:decorative`) are kept, and an enclosing link or `a:hlinkClick` becomes the image link (V4). A paragraph with text and an image is split. | anchored → `style-approximation`; no alt text → "Image", `image-alt`; out-of-range size → `image-size`; split → `block-structure`; unsafe/internal image link or non-V4 owner → `unsafe-link` |
| Missing media part, external (`r:link`) image, host returned `undefined`, no `image` callback | the alt text as text | `image-reference` |
| Embedded EMF/WMF/SVG/TIFF/WebP and other formats | the alt text as text, no host call | `image-format` |
| Charts, SmartArt, shapes, text boxes, OLE objects, `w:altChunk`, `w:subDoc` | not imported | `unsupported-element` |
| Office Math | its linear text | `unsupported-element` |
| `w:ruby` (opt-in ruby) | base text with the annotation | non-ruby owner → `unsupported-element`; invalid annotation → `removed-content` |
| `TOC` field | removed (generated content), with its cached entries | `field` |
| Text `REF` with a unique, paired bookmark covering a whole heading | local opt-in V6 heading field with the original cached result | unsupported switch, incomplete range, ambiguous target or older owner → `field`, cached text kept |
| Other fields (`PAGE`, `DATE`, …) | the cached result text | `field` |
| Content controls, smart tags, custom XML, `mc:AlternateContent` | unwrapped (the `mc:Fallback` branch) | `unsupported-element` if there is no fallback |
| Tracked revisions | per `trackedChanges` | `tracked-change` |
| Comments / footnotes and endnotes | removed | `comment` / `note` |

With `importDocx(owner, bytes, {valuePolicy})` the run colors, highlights/shading, sizes and fonts
above are further admitted by the host's font/size/color policy: adjusted values report
`style-approximation`, rejected ones `unsupported-style`. See [`FONT_AND_COLOR_POLICY.md`](FONT_AND_COLOR_POLICY.md).

### Losses

The loss codes are the DOCX writer's vocabulary (`unsupported-element`,
`unsupported-attribute`, `unsupported-style`, `style-approximation`,
`unsafe-link`, `image-reference`, `image-format`, `block-structure`,
`table-geometry`, `list-numbering`, `removed-content`) plus the interchange
`image-alt` and `image-size`. Seven import-only codes cover content that exists
only in a Word source: `tracked-change`, `comment`, `note`, `field`,
`page-layout`, `nested-table` and `table-cell-style` (a cell `w:vAlign` other than
`top`, or a `w:shd` fill other than `auto` or, on a cell that imports as a header
cell, the export's own `F2F2F2` header shade: rich V4 cells have neither, see
[RICH_TABLES.md](RICH_TABLES.md#cell-alignment-and-fill)). `table-cell-style` is
also an HTML import code (cell `vertical-align`/`valign` and fills). As for export, losses are aggregated as
`{code, count, effect:"loss"}` records sorted by code, and no source text, URL,
part name or asset identifier is echoed.

### Validation

- `packages/breditor-interchange/tests/docx_import_reader.test.ts` covers the
  ZIP reader with STORE and DEFLATE entries, archive comments,
  traversal/absolute/backslash/drive-letter/case-colliding names, encrypted,
  ZIP64, multi-disk and unknown-method archives, truncation at every 7th byte,
  inconsistent offsets, overlapped entries, ratio, size and entry-count bombs, a
  lying declared size (inflation stops at the bound), CRC mismatches and
  invalid DEFLATE data. It covers the XML reader with namespaces, CDATA,
  references, XXE and billion-laughs DTDs, unknown entities, 14 malformed
  documents, depth, attribute, element and part-size bounds, and encodings. It
  also covers relationship target resolution.
- `packages/breditor-interchange/tests/docx_import.test.ts` exports a fixture
  covering every exactly-representable feature with the DOCX writer and imports
  it back: headings, every inline format, external, new-window and internal
  links, a bookmark, breaks and tabs, alignment, direction, indent and line
  height, nested bullet/ordered lists with V4 styles and starts, a continuation
  block, task lists, a quote, a code block, a rule, a page break, a table with
  merges, header row, widths and caption, captioned, linked and decorative
  images, and ruby. It asserts semantic equality without losses, with
  generated ids and table axes normalized. It also checks determinism (three
  input types and STORE/DEFLATE), non-V4 owners, reversed lists, the opt-in
  contents field, tracked-change policies (runs, properties, rows), host image
  handling (one call per part, formats, missing parts, refusals), the safe-URL
  policy, outline levels, symbols, hidden text, comments, notes, math, section
  layout, nested-table flattening (two and three levels, inside a merged outer
  cell and with merged inner cells, and the depth bound), refusals before native
  admission (not a ZIP, DTD, strict OOXML), native admission failures, option validation, table and output
  bounds, and the isolated module graph.
- `packages/breditor-interchange/tests/docx_import_producers.test.ts` builds
  three small packages from XML strings in the shape of Microsoft Word desktop,
  LibreOffice Writer and Google Docs output (theme fonts, rsids, `w14`
  attributes, Symbol/OpenSymbol/● bullets, named styles, TOC and
  `HYPERLINK` fields, a text box with a VML fallback, a VML image, Google's
  per-run link styling), and asserts the exact block structure, formats, lists,
  table geometry, images and loss report. These are hand-written imitations,
  not files saved by those applications.
- `packages/breditor-interchange/tests/captured_word_docx.test.ts` imports
  `tests/fixtures/captured/word-desktop-macos.docx`, a package **written by
  Microsoft Word for Mac**: `scripts/capture-word-docx-fixtures.mjs` has Word
  open this package's DOCX export of the office fixture document, make one
  insertion with revision tracking on and save, so every part (styles, theme,
  numbering, settings, font table, people, paragraph ids) is Word's own output.
  Word's record of who edited it (core and extended properties, the people part,
  revision authors and times) is replaced by fixed values, and the capture fails
  if the account's login or full name remains. The test checks that the tracked
  insertion imports as accepted text with one `tracked-change` loss, and that
  with `trackedChanges: "reject"` the Word file imports to exactly the same
  native document as the original export: structure, inline formats, link,
  lettered and roman list styles and starts, merged header table, image binding,
  alternative text and caption.
- `experiments/rich-browser/docx-import-wasm.spec.mjs` runs import through the
  **real native V4 Wasm `admitClipboardRoot`** in Chromium, Firefox and WebKit: a
  document the DOCX writer exported re-imports, pastes as one change and
  restores exactly, a Word-shaped package reports its unsupported feature,
  malformed packages are refused before any change, and the Word-written package
  is admitted, pasted as one revision and restored exactly with its outline,
  list styles, merged header row, image and loss report.
- `packages/breditor-interchange/tests/captured_libreoffice_docx.test.ts`
  imports `tests/fixtures/captured/libreoffice-writer.docx`, a package **written by
  LibreOffice Writer** 26.8: `scripts/check-document-conversion.mjs --capture` has
  headless LibreOffice (fresh profile, so no account identity) re-save this
  package's DOCX export of the conversion fixture. It imports with the same
  text, task states, image alt texts and loss report as the export itself, and
  the four tables stay four. The test lists LibreOffice's own normalizations:
  adjacent bullet lists are written as one list, the 999999999 list start
  becomes 1 (LibreOffice stores 16-bit starts), and a column that every row
  merges into its neighbour becomes one grid column.
- `packages/breditor-interchange/tests/captured_google_docs.test.ts` imports
  `tests/fixtures/captured/google-docs-web.docx`, a package **saved by Google
  Docs** (File > Download > Microsoft Word) from a hand-typed throwaway document
  in the owner's signed-in browser, deleted after capture. It imports with the
  outline written from what was typed. Docs saves its checklist as ordinary
  bullets with the checked item struck, so the checked state is not in the
  package and the items stay a bullet list; the loss report is one
  `list-numbering` and one `table-geometry` notice. The Google Docs-shaped
  package in `docx_import_producers.test.ts` remains a hand-written imitation.

### Non-goals (this slice)

- No footnote/endnote, comment, header/footer or text-box import (all reported).
- No ISO strict OOXML, `.doc`, `.rtf`, `.odt` or `w:altChunk` content.
- No WebP/SVG/EMF image handoff (reported as `image-format`).
- No document metadata (`docProps/core.xml`) or page geometry.

## EPUB 3 export

`@breditor/interchange/epub` (`dist/epub.js`) is a second opt-in entry point of
the same package. It writes a reflowable EPUB 3.3 publication from the same
document envelopes the DOCX exporter accepts. Its content documents come from
the **existing semantic HTML export** (`HtmlExport`, the code behind
`exportHtml`), so EPUB and HTML export have the same element mapping and loss
codes. The library-owned HTML is then serialized as XHTML. Like the DOCX entry,
it imports none of the HTML/Markdown parser graph (`parse5`, `markdown-it`,
`css-tree`); a unit test pins its module graph and the installed-consumer check
bundles it and asserts the same.

### Decisions

| Question | Decision |
| --- | --- |
| Adapter | In-repo writer, no new dependency. It reuses the DOCX entry's STORE-only ZIP writer (`src/docx/zip.ts`), raster signature sniffing (`src/docx/image.ts`) and document-envelope validation (`src/docx/convert.ts`) without changing them. |
| Container (OCF) | `mimetype` (`application/epub+zip`) is the first entry, stored, with no extra field. Next come `META-INF/container.xml` and `EPUB/package.opf`, then `EPUB/nav.xhtml`, `EPUB/style.css`, `EPUB/chapter-N.xhtml` and `EPUB/images/image-N.{png,jpg,gif}`, always in that order. Every entry is STORE with the fixed 1980-01-01 timestamp; OCF permits stored entries. |
| Metadata | Caller-supplied and validated before any image callback runs. `title` (1–1,024 characters), `language` (canonical BCP 47), `identifier` (1–256 characters, no edge whitespace) and `modified` (`YYYY-MM-DDThh:mm:ssZ`, a real proleptic Gregorian date from year 0001, checked arithmetically) are required; `author` (`dc:creator`, 1–1,024 characters) is optional. Text must not be blank or contain control characters or lone surrogates. The writer never reads a clock. The host keeps `identifier` stable across exports of the same publication. |
| Content documents | `split` decides where a new XHTML document starts. `heading-1` (the default) starts one before every top-level heading 1. `page-break` starts one at every top-level `breditor/page-break`, and the break itself is consumed. `heading-1-and-page-break` does both, and `none` writes one document. Empty documents are skipped, so content before the first heading becomes its own front-matter document. A document with no content still gets one empty content document. A page break that does not split stays a CSS `break-after:page` block. |
| XHTML | The HTML exporter output is rewritten through a closed tag/attribute allowlist. Void elements self-close, and boolean attributes get their XML form (`checked="checked"`, `reversed="reversed"`, `open="open"`, `disabled="disabled"`). The obsolete `<col width>` becomes `style="width:Npx"`. Each document is `<html xmlns=… lang xml:lang>`, with the bundled stylesheet linked. Anything outside the allowlist is an internal error, not output. |
| Navigation | `nav.xhtml` holds an `epub:type="toc"` `<nav>` built from **top-level** headings (levels 1–6). A deeper heading nests under the nearest shallower one. With the bookmark capability, a bookmarked heading keeps its `bm-<name>` id. Other headings get `heading-N` ids in document order. Headings with no text are left out. With no headings at all, the table of contents has one entry for the first content document, labelled with the title. Headings inside lists, quotes, tables or sections stay in the content but are not listed. |
| Internal links | Bookmarks follow the source capability, as `exportHtml` follows `supportsBookmarks()`: the host passes `bookmarks` (for example the owner's `supportsBookmarks()`), and when it is omitted only a `breditor/document` record declaring the `breditor-editor/standard` version 4 schema is bookmark-capable. Without the capability no bookmark ids are exported and `#name` links keep their text with `unsafe-link` (the original HTML export). With it, bookmark anchors (`id="bm-<name>"`) are indexed across content documents and `#bm-<name>` links are rewritten to `chapter-N.xhtml#bm-<name>` when the anchor is in another document. A link to an anchor in no document keeps its text and reports `unsafe-link`. |
| Images | Bytes come only from the host (`image` sync callback or `exportEpubWithImages` with an async `loadImage`), once per distinct `(asset-id, asset-generation)` binding in document order. Every result, including an `ArrayBuffer`, is copied before the next lookup and the size bounds are checked on the copy, so a host may reuse or resize one buffer. The type is decided by signature (PNG, JPEG, GIF), never by a declared MIME type. Admitted images are named `images/image-N.ext` in first-use order and shared by every use. Missing bytes report `image-reference` and other formats report `image-format`; both keep the alt text. |
| Determinism | Identical document JSON, options and image bytes give identical bytes: fixed entry order, timestamps, file names, ids and manifest order. Unit tests compare two runs and four input envelopes byte for byte. |
| Stylesheet | A small bundled CSS file (`style.css`, library-authored, no external resources or fonts) sets readable defaults for quotes, code, tables, figures and images (`max-width:100%`). |

### API

```ts
import {exportEpubWithImages,epubContentType} from "@breditor/interchange/epub";

const result = await exportEpubWithImages(editor.view().documentJson, {
  title: "Quarterly report",
  language: "en-US",
  identifier: "urn:uuid:4f0c…",          // host-owned, stable per publication
  author: "Finance team",                 // optional
  modified: "2026-11-27T12:00:00Z",       // caller-supplied, never read from a clock
  split: "heading-1",                     // or "page-break", "heading-1-and-page-break", "none"
  bookmarks: core.supportsBookmarks(),   // optional; defaults from the source record schema
  loadImage: binding => assetStore.blob(binding.asset),
});
if (result.ok) download(new Blob([result.value], {type: epubContentType}));
```

`exportEpub(documentJson, {…, image})` is the synchronous form and
`epubImageBindings(documentJson)` lists the distinct bindings in order.
Results are `{ok:true, value, losses}` or `{ok:false, error, losses}`, and
`error` is `invalid-source`, `resource-limit` or `asset-policy` (as for
DOCX). `epubContractV1` versions this mapping, and `epubLimits` exposes the
bounds. The image callbacks receive the options object as `this`.

### Bounds

| Bound | Value |
| --- | --- |
| Document JSON / visited nodes / depth | same as DOCX (8 Mi UTF-16 units / 65,536 / 48) |
| Native nodes per content document | 16,384 (the HTML exporter's `outputNodes` bound) |
| Content documents | 1,024 |
| Distinct images, bytes per image, all images | 256, 10 MiB, 64 MiB |
| Generated XHTML | 32 Mi UTF-16 units |
| Title / author / identifier | 1,024 / 1,024 / 256 characters |

### Losses

The losses are the HTML exporter's interchange codes (for example
`unsupported-element`, `unsupported-style`, `unsafe-link`, `image-reference`,
`block-structure`). They are aggregated with three EPUB-specific sources:
`image-format` (host bytes are not PNG, JPEG or GIF), `unsafe-link` for a
dangling internal link, and `removed-content` for each XML-invalid control
character removed from text, alt text or properties (nested values included). Mentions keep their
entity as `data-mention-*` attributes, and collapsible sections stay native
`<details>`, so neither is reported as a loss. Whether a reading system shows
`<details>` as collapsible is up to that reader.

### Validation

- `packages/breditor-interchange/tests/epub.test.ts` unzips every export with
  the test-only reader (central/local header and CRC-32 cross-checks). It
  checks the exact entry order, that `mimetype` comes first and is stored with
  no extra field (raw local-header bytes), the fixed timestamps, and that every
  XML/OPF/XHTML part is well-formed under the strict parser. It also checks
  that manifest and archive match exactly, the spine order, metadata values,
  nested navigation and that every nav and internal-link target exists. Other
  checks cover every split mode, XHTML forms, image naming and sharing, the
  exact loss report, byte-for-byte determinism across runs and envelopes,
  option validation before any host image call, bounds, malformed input,
  host-value failures, buffer copying, the Word/Google Docs/Excel importer
  fixtures and the parser-free module graph. `BREDITOR_EPUB_DUMP=/path/out.epub`
  writes the fixture for inspection. `xmllint --noout` also found every part
  of that dump well-formed.
- `scripts/check-interchange-package.mjs` bundles the installed
  `@breditor/interchange/epub` entry (no parser modules) and runs
  `epub-runtime.mjs`. That check exports a retained native V4 checkpoint with a
  real PNG through installed archives only, with both sync and async host
  receivers.
- [EPUBCheck](https://github.com/w3c/epubcheck) 5.4.0 (the W3C conformance
  checker) reports no fatal error, error or warning for the EPUB export of the
  conversion fixture ([Conformance checks](#conformance-checks)).
- `scripts/check-epub-reading-system.mjs` opens a three-chapter export with
  EPUB.js 0.3.93 in Chromium, Firefox and WebKit. At 900 and 360 pixels, it
  verifies a cross-chapter destination, follows the contents to a level-six
  heading, checks text reflow, and decodes the embedded chart. Chromium and
  Firefox activate the cross-chapter link by clicking it. In WebKit, the
  sandboxed EPUB.js frame does not deliver that click to the reader, so the
  check opens the link's destination through the reader navigation API. EPUBCheck 5.4.0 also validates this export with zero errors and
  warnings. The reader test serves the fixture and reader scripts from memory
  and aborts requests to other origins.

To repeat the reader test, build interchange and install the reader in a
separate audit directory. The reports and EPUB go under `target/`.

```sh
reader_dir="$(mktemp -d)"
npm install --prefix "$reader_dir" --ignore-scripts --save-exact epubjs@0.3.93 jszip@3.10.1
BREDITOR_EPUB_READER_DIR="$reader_dir" node scripts/check-epub-reading-system.mjs
"$BREDITOR_JAVA" -jar "$BREDITOR_EPUBCHECK" target/epub-reading-system.epub
```

### Non-goals (this slice)

- No EPUB import, fixed-layout EPUB, EPUB 2 NCX fallback, cover image,
  landmarks or page-list navigation, embedded fonts, media overlays, scripting
  or accessibility metadata (`schema:accessMode` and related properties).
  A host that needs accessibility metadata cannot add it yet.
- No compression (STORE only, as for DOCX).
- No WebP or SVG images. They are EPUB core media types, but this slice admits
  only the raster signatures the DOCX writer already sniffs.

## ODT export

`@breditor/interchange/odt` writes an OpenDocument Text 1.3 package
(`application/vnd.oasis.opendocument.text`) from the same native document JSON
the DOCX writer reads, and reuses that writer's validation, bounds
(`odtLimits` equals `docxLimits`), image sniffing and loss codes. It is a
separate entry point: no HTML or Markdown parser, no network or storage access,
and nothing loads unless a host imports it. The installed-package check bundles
the entry alone (zero foreign parser modules) and runs it from a clean install.

```ts
import {exportOdt, exportOdtWithImages, odtImageBindings, odtContentType} from "@breditor/interchange/odt";

const result = exportOdt(editor.view().documentJson, {title: "Report", language: "en-US", pageSize: "a4", image: binding => bytes.get(binding.asset)});
if (result.ok) download(new Blob([result.value], {type: odtContentType}), "report.odt");
```

The package is deterministic and STORE-only, like the DOCX and EPUB writers:
`mimetype` first and uncompressed, then `META-INF/manifest.xml`,
`content.xml`, `styles.xml`, `meta.xml` and one `Pictures/imageN.*` part per
distinct image binding (a repeated binding shares one picture). Identical input
and image bytes give identical bytes.

### Fidelity map

| Native | ODT |
| --- | --- |
| Heading 1–6, bookmark | `text:h` with `text:outline-level` and `Heading_20_N`; `text:bookmark` |
| Paragraph alignment, direction, indent, line height | automatic paragraph style (`fo:text-align`, explicit `style:writing-mode` for LTR and RTL, `fo:margin-left` or `fo:margin-right` at the leading edge, `fo:line-height`) |
| Bold, italic, underline, strike, code, sub/superscript, color, highlight, size, family, language | automatic text style (`fo:*`, `style:text-position`, `fo:language`/`fo:country` and the Asian and complex variants) |
| Link, new-window link, internal `#bookmark` link | `text:a` (`office:target-frame-name="_blank"`); refused targets keep their text and report `unsafe-link` |
| Local V6 heading cross-reference | `text:bookmark-ref` with a paired bookmark: `text:reference-format="text"` with the current heading text, or `"number"` with the native heading ordinal as its cached text; unsupported targets report `removed-content` and retain a linked number or plain label when available |
| V6 `targets-v1` caption number | With a number reference to a caption of that label, every table caption starts with `Table `, a `text:sequence text:name="Table" text:formula="ooow:Table+1"` whose cached value is the ordinal, and `: ` (images: `Figure`); `text:sequence-decls` declares the numbered labels. The reference is `text:sequence-ref text:reference-format="value"` to the sequence's `text:ref-name`. A caption order Writer would count differently keeps the cached text with `removed-content`. A note's body text has no ODF reference format (`text:note-ref` refers to the citation) and keeps its cached text with `removed-content` |
| Footnote | `text:note` (footnote class) with its text |
| Ruby | `text:ruby` |
| Bullet, ordered (start, letters, roman), task lists; item values | `text:list` with one list style per kind and start; `text:start-value`; tasks use ☐/☒ labels (`style-approximation`) |
| Quote, code block, rule, page break | `Quotations` margin, `Preformatted_20_Text` with `text:s`/`text:tab`/`text:line-break`, `Horizontal_20_Line`, `fo:break-before="page"` |
| Table, column widths, header rows, merges, caption | `table:table` with column styles, `table:table-header-rows`, spans with `table:covered-table-cell`, a `Table` caption paragraph after the grid |
| Image, size, alt text, image link, caption | `draw:frame`/`draw:image` (as-char, scaled to the text width), `svg:desc`, `draw:a`, a `Caption` paragraph |
| Mention | its text (`mention-entity`) |

Losses use the DOCX codes: `unsupported-element`, `unsupported-attribute`,
`unsupported-style`, `style-approximation`, `unsafe-link`, `image-reference`,
`image-format`, `block-structure` (sections flatten, inline page breaks),
`table-geometry` (covered-cell content joins its spanning cell),
`list-numbering` (reversed, legal and leading-zero numbering, levels past ten),
`mention-entity` and `removed-content`.

### Validation

`packages/breditor-interchange/tests/odt.test.ts` checks the package layout and
manifest, the mapping above through an independent ZIP reader and XML parser,
determinism and copied image bytes, image losses, option and source validation,
and `xmllint` well-formedness of every XML part. Microsoft Word for Mac opens
the ODT export of the office fixture document (`scripts/capture-word-docx-fixtures.mjs`,
recorded in `tests/fixtures/captured/word-open-macos.json` and asserted by
`tests/captured_word_docx.test.ts`): every paragraph, the heading and caption
styles, the lettered, roman and restarted list markers, the merged header table,
the picture with its alternative text and the text link load. Word does not
report the picture's link (`draw:a` around the frame) as a hyperlink. The ODT
export of the conversion fixture validates against the OASIS ODF 1.3 RELAX NG
schemas and opens in LibreOffice Writer with every paragraph
([Conformance checks](#conformance-checks)).

## PDF and .doc export

Owner decision 2026-12-10: PDF comes from headless Chromium printing the
existing static print HTML, and legacy Word 97-2003 `.doc` from LibreOffice
`--convert-to doc` run as a separate process. Both run server-side or as a
command-line tool and are not part of any browser bundle.
`scripts/convert-document.mjs` is the reference adapter:

```js
import {convertToPdf,convertToDoc} from "./scripts/convert-document.mjs";
const {pdf,report}=await convertToPdf(documentJson,{print:{size:"A4",margin:"normal"},image:binding=>bytes,title,language});
const {doc,losses}=await convertToDoc(documentJson,{image:binding=>bytes,title,language,soffice:"/path/to/soffice"});
```

```bash
node scripts/convert-document.mjs pdf document.json out.pdf --size Letter
node scripts/convert-document.mjs doc document.json out.doc --soffice /usr/bin/soffice
```

- **PDF.** `renderStaticDocument(root, {print})` renders the canonical document
  with the same print stylesheet as the live editor
  ([PAGINATION_AND_PRINT.md](PAGINATION_AND_PRINT.md)). Chromium (Playwright)
  loads it with JavaScript disabled and every network request refused, so only
  the inert markup and the `data:` image URLs built from the host's `image`
  bytes are rendered, then prints a tagged PDF with an outline at the
  document's `@page` size and margins. Pagination follows Chromium's printed
  output, whose tolerances the print qualification records. `report` is the
  static renderer's report of skipped, hidden and unresolved content.
- **.doc.** `exportDocx` writes the DOCX (its losses are returned), and
  LibreOffice converts it with filter `MS Word 97` in a fresh, throwaway user
  profile; the output must be an OLE2 compound file. LibreOffice's own
  approximations of the DOCX are not reported.
- **Licensing.** Chromium (BSD-style) and LibreOffice (MPL-2.0) run as separate
  programs; neither is linked into Breditor.

## Conformance checks

`scripts/check-document-conversion.mjs` checks every output against an
independent tool, using one canonical rich V4 fixture assembled from the Rust
export goldens (`scripts/conversion-fixture-document.mjs`: headings, inline
formats, scripts, links, bullet, ordered and task lists, quotes, code blocks,
merged and captioned tables, images, astral Unicode). The tools are named by
explicit paths: `BREDITOR_JAVA`, `BREDITOR_EPUBCHECK` (an unpacked EPUBCheck
release's `epubcheck.jar`; its `lib/` supplies jing), `BREDITOR_ODF_SCHEMAS` (the
OASIS ODF 1.3 RELAX NG schemas) and LibreOffice (`BREDITOR_SOFFICE`, or the
macOS app). It writes `target/document-conversion.json`.

| Output | Check | Result (2026-12-10, macOS 26.6.2) |
| --- | --- | --- |
| EPUB | EPUBCheck 5.4.0 | no fatal error, error or warning |
| ODT | jing (`-i`) against `OpenDocument-v1.3-schema.rng` for `content.xml`, `styles.xml`, `meta.xml`, and `OpenDocument-v1.3-manifest-schema.rng` for the manifest | valid |
| DOCX, ODT, `.doc` | LibreOffice 26.8.3 converts each to text | every paragraph present |
| PDF | Chromium print, read back with PDFKit | 4 A4 pages (595×842 pt), every word of every paragraph present, all images resolved |

Jing runs with `-i` because the OASIS schema itself fails jing's optional
DTD-compatibility ID checks; validation is otherwise strict. PDF text is
compared word by word: text read back from glyphs returns right-to-left runs in
visual order and a ZWJ emoji sequence as its one ligature glyph.
`--capture` also stores the LibreOffice-written DOCX used by the import tests
(see [DOCX import](#docx-import)). The tools are not part of CI; the receipt is
the record, and a run on another machine needs the same four tools.

## Versioned XML export

`@breditor/interchange/xml` closes the "versioned XML export" part of the
`document-conversion` acceptance and the `xml-export@1` catalog case. It is
specified in [XML_EXPORT.md](XML_EXPORT.md). In summary:

- A generic, namespaced node vocabulary (`urn:breditor:interchange:xml:1` for
  the clipboard projection, `urn:breditor:interchange:document-xml:1` for a
  source-bound Document V2 snapshot) with `version="1"` on the root. Native
  block, format, atom, table, list and extension names are attribute values,
  and every property is one canonical JSON value. The export is lossless for
  the model, and extension content is exported like built-in content.
- Published W3C XML Schemas in `packages/breditor-interchange/schema/`.
- XML 1.0 escaping for all five metacharacters and for tab, LF and CR. Text
  characters XML 1.0 cannot carry (most C0 controls, unpaired surrogates,
  U+FFFE, U+FFFF) become U+FFFD and are reported as `removed-content`.
  Property JSON escapes them, so properties lose nothing. No DTD, CDATA or
  comment is ever written.
- Byte-stable output: no insignificant whitespace, fixed attribute order,
  properties sorted by name, canonical JSON with object keys in native Unicode
  code-point order, and no timestamps. Checked-in
  golden fixtures pin the bytes, and the catalog test validates them against
  the XSDs with `xmllint`.
