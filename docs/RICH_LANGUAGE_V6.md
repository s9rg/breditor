# Rich language V6 (design)

Status: **design approved by the owner, implementation in progress, not
frozen.** V6 is **V5 plus the grammar slices that V1 feature parity needs**
and that frozen V4 and released V5 cannot hold. This document is the plan that
the implementation PRs follow, slice by slice. Each slice section says what it
stores, which commands and controls it adds, how shared editing owns it, and
how interchange carries it.

## Why a new language

V1–V4 are frozen, and V5 is released as "V4 plus the `safeLinkV2` link
policy". Every slice below adds a stored property, inline format or child kind,
or widens a sealed value law. A runtime that accepted those values under an
existing fingerprint would accept documents that every other runtime with the
same fingerprint refuses. So they form a new language with its own selector,
bootstrap and configuration formats, rule revision, fingerprint, causal model
and journal, following the [V5 precedent](RICH_LANGUAGE_V5.md).

## Selection and compatibility

V6 keeps every V5 rule, including `safeLinkV2`. V1–V5 stay byte-exact: their
compiled specifications, fingerprints, saved documents, descriptors, selectors
and defaults do not change. V6 never migrates or reinterprets an older
document. An omitted `richLanguage` still selects language 1, and unknown
values (7 and above) are rejected.

| Layer | V6 selector |
| --- | --- |
| Rust | `CompiledSchema::try_compile_rich_content_profile_v6`, `rich_content_revision() == Some(6)`, sealed rich rule revision 6. Every V4/V5 capability query is also true for V6, `rich_link_policy()` is `SafeLinkV2`, and one `supports_rich_*` query per V6 slice is true only for V6 |
| Wasm | profile bootstrap **format 11**: `BreditorRichProfile.fromBootstrapJsonV6` / `fromStandardBootstrapJsonV6`. The descriptor is V5's with `richLanguageVersion: 6` and one `…Version: 1` field per V6 slice |
| JavaScript | `compileRichProfileV6`, `compileStandardRichProfileV6`, `createRichToolbarV6` (`@breditor/experimental-rich-content`); `createLocalProfileV6`, `profileBootstrapJsonV6` (`@breditor/editor`, schema `breditor-editor/standard@6`) |
| SDK openings | `richLanguage: 6` in `openLocalEditor`, `openLocalDocumentEditor`, the shared openings and the React components |
| Persistence | `RichDocumentSessionStore` record V2 bound to the exact V6 fingerprint |
| Shared | configuration **format 6**, causal model **16**, journal **17**; `SharedRichProfile::from_*_v6`, `compileStandardRichSharedProfileV6`, `createRichSharedToolbarV6`; V5 and V6 replicas refuse each other's frames and journals |
| Relay | `Room::create_language_v6`, the durable `SeedLanguageV6` seed tag, atomic transport `LanguageV6`, document server `languageVersion: 6`, `init-v6` / `init-standard-v6` |

Each factory checks its exact descriptor tuple. A V5 factory refuses format 11,
and a V6 factory refuses formats 6–10. V5 profiles refuse V6 documents,
checkpoints and journals, and the reverse also holds, because the fingerprints
differ.

### Durable identity while slices land

V6 ships slice by slice. Until it is frozen, adding a slice changes the V6
fingerprint. Saved V6 records bind the exact fingerprint, so a record written
before a slice landed is refused rather than misread. V6 is frozen, with a
lock test like `rich_v4_frozen.rs`, when the last slice in the plan lands and
before the V1 release candidate. After the freeze, any further grammar change
is V7.

## Slices

Slices 13 and 14 were approved after the first draft; the ui-sdk session
builds their editing-aids and mentions-slash UI on this grammar. Slice 15
(custom block kinds) was approved on 2026-12-08. Slices 16–20 close the
remaining html-source-and-email and document-utilities grammar gaps under the
owner's 2026-12-07 decision that every grammar gap goes into V6. Slice 21
(whiteboards) was added on 2026-12-11 under the same decision.

Each slice gets its own capability query and descriptor field, so a host can
tell exactly what the owner admits. Unless a slice says otherwise, every
command is a guarded native patch with an exact inverse and makes one Undo
step. Each stored field is one owned shared register (last writer wins per
field, with selective Undo per writer), and V1–V5 owners refuse the slice's
commands and report its interchange values as losses, as they do today.

| # | Slice | Ledger group / catalog case | Delivery |
| --- | --- | --- | --- |
| 1 | List markers | list-properties / `bullet-marker-styles`, `advanced-numbering-and-item-overrides` | implemented (local, shared, interchange) |
| 2 | Stored legal numbering | list-structure-advanced / `stored-legal-multilevel-numbering` (and list-properties) | implemented (local, shared, interchange) |
| 3 | Skip-level list items | list-structure-advanced / `skip-level-list-items` | implemented (local, shared, interchange) |
| 4 | Table and cell presentation | advanced-tables / `table-and-cell-style-controls`, `table-caption-edit-and-placement` | implemented (local, shared, interchange, static rendering) |
| 5 | Layout and nested tables | advanced-tables / `layout-table-presentation` | implemented (local, shared, interchange, static rendering) |
| 6 | Image layout and hotlinked images | advanced-images / `image-inline-break-and-wrap-layouts`, reference images | Implemented: 6a image layout and 6b reference images (local, shared, interchange, static rendering) |
| 7 | Per-run text direction | localization-and-bidi / `text-part-language-and-direction` | |
| 8 | Inline bookmarks | document-utilities / `inline-bookmark-position` | implemented (local, shared, interchange) |
| 9 | Inline editable exceptions | restricted-editing / `restricted-inline-exceptions` | implemented (local, shared, interchange) |
| 10 | Running header, footer and page fields | pagination / `page-headers-footers-and-number-fields` | implemented (local, shared, print and static rendering, interchange) |
| 11 | Contents block | table-of-contents / `movable-persisted-table-of-contents` | |
| 12 | Embeds, media, math and diagrams | widgets-and-embeds / media, audio/video, math, diagram and Mermaid cases | 12a: the complete stored grammar (embed block and inline math), local, shared, interchange and inert rendering; 12b: host math and Mermaid renderer adapters and authoring previews; 12c inline math behaviour follows |
| 13 | Document title | editing-aids / `document-title-field` | implemented (local, shared, interchange, placeholder rendering); richer UI by the ui-sdk session |
| 14 | Mention kinds and prefixes | mentions-slash / `mention-identity-trigger-and-output` | implemented (local, shared, interchange, prefixed feeds); richer UI by the ui-sdk session |
| 15 | Custom block kinds | extension-sdk / custom block (node) kinds and extension options | stored grammar, registry with option overrides, local and shared commands, rendering, generated controls and interchange |
| 16 | HTML comments | html-source-and-email / HTML comments | implemented (local, shared, interchange, static rendering) |
| 17 | General HTML Support | html-source-and-email / general HTML support | implemented (local, shared, interchange, static rendering) |
| 18 | Rich footnotes and endnotes | document-utilities / rich notes, endnotes | |
| 19 | Merge fields and template slots | document-utilities / templates, merge fields, slots | |
| 20 | Cross-references | document-utilities / cross-reference fields | local opt-in heading text and ordinal, HTML round-trip |
| 21 | Whiteboards | widgets-and-embeds / `whiteboards` | 21A: value law, admission, export, static and read-only live rendering; 21B: commands, editing view, shared |

### 1. List markers

[LIST_STRUCTURE.md](LIST_STRUCTURE.md) Slice C, plus per-item ordinals.

- `breditor/list-style` on an ordered list admits code 6,
  `decimal-leading-zero`.
- An optional `breditor/bullet-style` on a bullet list: 1 disc, 2 circle,
  3 square. Absence keeps the derived depth cycle.
- An optional `breditor/list-item-value` on a list item, a positive native
  ordinal with HTML `<li value>` semantics. Inside a bullet list it is retained
  but never shown, so moving or converting an item never loses it or makes it
  invalid.
- The persisted type revision of both list kinds and the list item is 2.
- Commands: `setBulletStyle`, `setListItemValue` and
  `setListNumbering {style:"decimal-leading-zero"}`; shared `set_bullet_style`
  and `set_list_item_value`. Controls: **Bullet style**, **Item number**, and a
  `01, 02, 03` numbering choice.
- A split tail starts at the displayed ordinal of its first item, and a kind
  change never carries a marker across.
- Interchange: HTML `list-style-type` and `<li value>`; an explicit list-level
  marker is stored exactly and an unmarked list stays derived. Markdown writes `01.`, and item
  ordinals and stored bullets keep HTML with `markdown-feature`. DOCX maps
  `decimalZero`, the per-list glyph, and a restarted `w:num` instance per item
  ordinal (a restart at 1 imports as a new list).

### 2. Stored legal numbering

[LIST_STRUCTURE.md](LIST_STRUCTURE.md) Slice B.

- An optional `breditor/list-legal` (only `true`) on an ordered list. It
  applies to that list and to the ordered lists nested directly in its items.
- Rendering uses the existing legal presentation, driven by the document
  instead of the host option.
- Command: `setListNumbering {legal}` in the same group as style, reversal and
  start; a **Multi-level numbers** control targets the chain's outermost list.
  Split tails keep it, and converting to bullets drops it.
- Interchange: HTML `data-breditor-list-legal`. Markdown keeps HTML. DOCX uses
  one `w:num` per chain with `%1.%2.` levels and `w:isLgl`, and import maps
  that back.

### 3. Skip-level list items

[LIST_STRUCTURE.md](LIST_STRUCTURE.md) Slice A.

- A list item may hold exactly one nested list and no head (a *skip item*).
  `breditor/list-item` moves to persisted type revision 3; the shape is a
  sealed V6 rule (task items never skip). It consumes its ordinal like HTML's
  placeholder `<li>`, shows no marker of its own (legal or derived), and never
  holds a caret.
- Indenting the first item of a list wraps it into a fresh skip item, and an
  outdent that empties a skip item removes it. Each is one exact Undo step.
  Backspace at the start of the first item inside a skip item outdents it, and
  Backspace at the start of an item after a skip item moves to the end of the
  skip item's last text (a skip item has no head to join). WebKit fires no
  `beforeinput` for Backspace at the very start of a document, so there the
  outdent is Shift+Tab. A range delete or copy that keeps a skip item's one
  list keeps the skip item.
- Accessibility: ARIA has no skipped level, so, as in HTML, a skip item stays a
  list item, with no text, name or marker, around the deeper list. Authored
  items keep their text and order (`list-structure-a11y.spec.mjs`, with axe
  WCAG 2.2 A/AA).
- Rust `IndentListItems::capture_into_skip_item`; Wasm and JavaScript
  `indentListItems {…, skipItem}`, `skipItemVersion()` and
  `supportsSkipItems()`; descriptor `skipItemVersion: 1`. The editors' Indent
  control and Tab use it on a list's first item.
- Shared: `indent_list_items` gains `skip_item` (omitted from the wire form when
  absent). An item born as a skip item, seeded or indented, carries an
  immutable `skip-level` marker in place of an owned field. It projects with no
  derived head while it holds exactly one list. A concurrent edit that empties
  it or adds a block after its list normalizes it to an ordinary item with an
  empty derived head.
- Interchange: HTML `<li style="list-style-type:none"><ol>…` both ways (Rust
  and TypeScript byte-identical, `v6-skip-items` golden), including a list
  placed directly in a list before any item. A plain `<li>` holding only a list
  still draws its marker, so it keeps an empty head. Markdown reports
  `markdown-feature` and falls back to HTML. DOCX writes no paragraph for the
  skip item, so the deeper item's `w:ilvl` jumps; later items of an ordered
  list are renumbered by Word (`list-numbering`). DOCX import turns an `w:ilvl`
  jump into skip items; a later shallower paragraph of the same bullet list
  continues the skipped level's list.

### 4. Table and cell presentation

The two V5 candidates in [RICH_TABLES.md](RICH_TABLES.md), plus the table-level
styles that the catalog case names. All values are closed tokens: no free CSS,
RGB values or lengths are stored.

- **Cell:** `cell-vertical-align` (top, middle, bottom), `cell-fill` (eight
  palette tokens) and `cell-padding` (compact, normal, relaxed).
- **Table:** `caption-side` (top, bottom), `table-border` (none, light,
  normal, strong), `table-background` (the same palette tokens) and
  `table-width` (auto, full).
- Commands: `setTableCellPresentation` (keep, set or clear per field, over the
  native grid or caret coverage) and `setTablePresentation`.
- Merged regions write every base cell, so splitting a merge keeps the look,
  and inserted rows and columns copy their neighbour's values.
- Rendering uses data attributes and the constructed stylesheet with
  theme-aware custom properties, never inline styles, so it is CSP-safe.
  Static output matches the live editor.
- Interchange: the nearest-token import with `table-cell-style` notices that
  RICH_TABLES.md describes. HTML and DOCX export each value (`w:vAlign`,
  `w:shd`, `w:tcMar`, `w:tblBorders`, `w:tblW`). Markdown falls back to the
  HTML table.

Implemented:

- Stored codes (1-based, in token order): `cell-vertical-align` 1 top, 2
  middle, 3 bottom; `cell-fill` and `table-background` 1–8 gray, brown,
  orange, yellow, green, blue, purple, red; `cell-padding` 1 compact, 2
  normal, 3 relaxed; `caption-side` 1 top, 2 bottom; `table-border` 1 none,
  2 light, 3 normal, 4 strong; `table-width` 1 auto, 2 full. V6 moves
  `breditor/table` and `breditor/table-cell` to rule revision 2.
- Intents: `{kind:"setTableCellPresentation",data:{verticalAlign?,fill?,padding?}}`
  and `{kind:"setTablePresentation",data:{captionSide?,border?,background?,width?}}`.
  A token sets, `null` clears, an absent key keeps; unknown keys, the other
  target's keys and unknown tokens are refused before Rust and again by the
  native decoder (512-byte cap). Cell coverage is the native grid, or the one
  cell enclosing a text selection; table coverage is a grid, a text selection
  inside one table (its caption included) or a selected table node.
- `tablePresentationState()` (`tablePresentationStateJson` natively, shared
  `table_presentation_state_json`) returns each field as a token, `null` or
  `"mixed"` per covered group, with `null` for an uncovered group.
- Default tokens (top, normal padding, bottom caption, normal border, auto
  width) export nothing, so storing a default never changes exported HTML.
  Exported values: `vertical-align`, `background-color` with the token's
  light value, `padding:2px 4px` / `8px 12px`, `border:none` /
  `1px solid #c8ccd0` / `2px solid #24292f`, `width:100%` and
  `caption-side:top`. Email output adds `valign`/`bgcolor`.
- Import keeps exact exported values silently and maps other fills to the
  nearest token (CIEDE2000 against the light values; white, or a colour
  nearer white than every token, is no fill). Anything else reports
  `table-cell-style`, and other paddings and borders are approximated
  (`style-approximation`). DOCX preserves an explicit caption side in the
  caption's named Word paragraph style and places the caption on that side.
- With General HTML (slice 17): when the owner has table presentation, a
  cell's or table's presentation CSS that maps exactly to a token
  (`vertical-align`, an exported `padding` or `border`, `background-color`,
  `caption-side`) becomes the token and is not also kept in
  `html-attributes`; any other value (`padding:5px`, a dashed border) stays
  General HTML's, exactly, and presentation leaves it alone. Export writes the
  presentation declarations first and the stored attributes after them in one
  `style`; a stored declaration of a property the native style already sets
  is dropped and reported (`html-feature`), so the token always shows (goldens
  `v6-table-presentation-general-html`, `v6-table-presentation-stored-overlap`).
- Local and shared row or column insertion copy vertical alignment, fill and
  padding from the preceding row or column, or from the following one when
  inserting at the start. Shared writers use the base cells they observed
  before the command group. Intersections between two concurrent insertions
  start with default presentation. The journal preserves original defaults for
  insertions saved before inheritance was introduced.
- Capability: `supports_rich_table_presentation()`, descriptor
  `tablePresentationVersion: 1` (local and shared), JavaScript
  `supportsTablePresentation()`, interchange owners'
  `supportsTablePresentation()`.

### 5. Layout and nested tables

- `breditor/table-role` on a table: 1 data (the default) or 2 layout. A layout
  table renders `role="presentation"`, refuses header cells and is skipped by
  table navigation announcements. Interchange carries
  `role="presentation"` / `data-breditor-table-role`.
- Nested tables: table cells admit `breditor/table` as a flow child, with a
  nesting bound of 2. The `NestedTable` validation refusal becomes a depth law,
  and grid selection stays within one table.
- Shared: the cell body lowering already places flow blocks. Grid identities
  are per table, so a nested table is an ordinary block inside a cell.
- Interchange: nested HTML tables import for V6 owners instead of being
  flattened with `nested-table`. DOCX nests `w:tbl` in `w:tc`.

Implemented (local, shared, interchange, static rendering):

- Storage: `breditor/table-role` is an integer, 1 or 2; absent means data.
  `breditor/table-cell` admits `breditor/table` in its flow under V6 (both
  stay at the type revision 2 that slice 4 introduced). Validation refuses a
  table with two enclosing tables (`document.nested_table`), a role outside
  1–2 and a layout table with a header cell. Every table nests only through a
  cell, because a caption is one paragraph.
- Command: `{kind:"setTableRole",data:{role:"data"|"layout"}}` over the table
  presentation coverage (a grid's table, the table holding a text selection,
  or a selected table node; the innermost table for a selection inside a
  nested one). Data clears the stored role; layout stores 2 and turns every
  header cell into a data cell in the same rewrite, so it is one Undo step. The
  native decoder is strict (one `role` key, 512-byte cap).
  `tableRoleState()` (`tableRoleState` natively, shared `table_role_state`)
  returns `"data"`, `"layout"` or `null` (`""` natively) when no table is
  covered. The **Table role** toolbar control (V6 toolbars) reads and sets it.
- Insert table works inside a table cell when the owner supports layout
  tables, and is disabled where the new table would be a third level.
- Rendering: a layout table gets `role="presentation"` and
  `data-rich-table-role="layout"`; `richLayoutTableStyles` draws its grid as
  dashed guides while editing, and its scroll viewport is not a labelled
  `region`. The static renderer writes `role="presentation"` and applies the
  same nesting bound and header law.
- Shared: the role is the table block's owned `property:breditor/table-role`
  field; `set_table_role` also writes the header flag of each header cell it
  turns into a data cell (one history group). The projection shows a
  concurrent header flag on a layout table's cell as a data cell. Placement
  applies the depth law to concurrent moves: a move that would nest three
  tables deep is suspended like a nested-table move in older models.
- Export: HTML writes `<table role="presentation">` (Rust and TypeScript
  byte-identical, goldens `v6-layout-table`, `v6-nested-table`), and a nested
  table inside its cell. Markdown keeps layout tables (they have no header
  row) and tables with a nested table as HTML. DOCX writes the nested `w:tbl`
  inside its `w:tc` and preserves the layout role with a named Word table style.
- Import: `role="presentation"`, `role="none"` or
  `data-breditor-table-role="layout"` makes a layout table; with header cells
  the table stays a data table and reports `unsupported-attribute`. Nested
  HTML tables import one level deep inside a cell; a third level, or a table
  in a caption, refuses the import with `unsupported-content` as before. DOCX
  keeps one level of `w:tbl` in `w:tc` and flattens deeper ones
  (`nested-table`). Owners without the capability keep the V1–V5 policy.
- Capability: `supports_rich_layout_tables()`, descriptor
  `layoutTablesVersion: 1` (local and shared), JavaScript
  `supportsLayoutTables()`, interchange owners' `supportsLayoutTables()`.

### 6. Image layout and hotlinked images

- `breditor/image-layout` on an image: 1 block (the default), 2 wrap-start,
  3 wrap-end, 4 inline. Inline renders inline-block within the flow of the
  surrounding blocks; true in-text image atoms are not part of V6. Rendering
  is direction-aware (`float: inline-start` / `inline-end`), and narrow widths
  fall back to block below a host-configurable breakpoint.
- Reference images: an image may carry `breditor/image-src`, a canonical
  absolute https URL (the `safeLinkV2` http(s) subset; no data:, blob:,
  credentials or private hosts), instead of an asset binding. They render with
  `referrerpolicy="no-referrer"`, `crossorigin` unset and lazy loading. The
  host must opt in with `imageReferencePolicy` (an allow-list of origins), and
  without it the editor shows a placeholder. Export writes `<img src>`
  unchanged, and import keeps remote `src` for V6 owners whose policy admits
  the origin instead of requiring `resolveImage`.

Implemented (6a, image layout):

- Stored code `breditor/image-layout` 2–4 (block, code 1, is stored as absence; a
  stored 1 is admitted and means block). V6 moves `breditor/image` to rule
  revision 3. Only presentation changes: the image stays a block in the flow, so
  selection, navigation, captions and history are unchanged.
- Intent `{kind:"setImageLayout",data:{image,layout}}` with `layout` one of
  `block`, `wrap-start`, `wrap-end`, `inline`, one Undo step; the identical
  layout is an exact no-op. Unknown keys and tokens are refused before Rust and
  again by the native decoder (1 KiB cap); V1–V5 refuse it with
  `breditor_rich.image_layout_intent`.
- Shared rooms publish the layout as the image block's owned field
  `property:breditor/image-layout` (`set_image_layout`), independent from alt
  text, size, link and caption.
- Rendering marks the figure `data-rich-image-layout`; `richImageLayoutStylesFor(breakpoint)`
  floats by logical edge and falls back to block below `imageLayoutBreakpoint`
  (CSS px, default 480, 0 never) in the live editor, the shared editor and the
  static renderer (`<style data-breditor-image-layout>`, only when a laid-out
  image is present).
- The **Image layout** toolbar control (`createRichToolbarV6`, shared
  `sharedInlineControlsV4` on a V6 owner) acts on the selected image or a caret
  in its caption.
- Interchange: HTML writes the figure style `float:inline-start;margin-inline-end:16px`,
  `float:inline-end;margin-inline-start:16px` or `display:inline-block` (the
  native Rust exporter matches, `v6-image-layout` golden); email HTML uses
  physical `float:left`/`right` by the page direction; Markdown keeps a laid-out
  image as HTML. HTML import reads a float (`inline-start`/`inline-end`, or
  physical `left`/`right`, swapped inside `dir="rtl"`) on the image or its
  figure, or `display:inline-block` in its own `style` attribute (a stylesheet
  `display` is ignored). DOCX writes a wrapped image as a square-wrapped
  `wp:anchor` aligned left (start) or right (end), as for left-to-right text,
  and import maps a square, tight or through wrapped anchor back (aligned right
  or outside is wrap-end; an offset position also reports
  `style-approximation`); inline stays `wp:inline`. Owners
  without the capability import a block image as before.

Implemented (6b, reference images):

- `breditor/image-src` on an image replaces the asset pair: an image has exactly
  one source (both, or neither, is refused). `supports_rich_image_references()`
  (revision 6) admits it; V1–V5 refuse it. The URL law is the same in Rust and
  TypeScript (`RichImageReference::try_new`, `isRichImageReferenceUrl`): at most
  2048 bytes, canonical `https:`, no credentials or IP literals, and a public
  host (no single-label host, numeric top label, or `localhost`, `local`,
  `internal`, `intranet`, `lan`, `home`, `corp`, `test`, `invalid`, `example`,
  `onion` or `arpa` top label).
- A reference binds no host asset: asset-reference inventories, retained asset
  references and paste relocation skip it, and `resolveAsset` is never asked
  for it. `ImageBinding::source()` is `Asset` or `Reference`.
- `insertImageReference(editor, {url, alt, size?}, position)` inserts one image
  draft carrying `src` (`insertBlocks`, one Undo step); the native draft decoder
  refuses a `src` it cannot take with `breditor_rich.image_reference_intent`.
  Shared V6 editors use `insertSharedImageReference(core, request, position)` (or
  `SharedEditorSession.insertImageReference`): one guarded `insert_blocks` batch.
- Portable HTML keeps a reference image's URL and loads no raster for it.
  Replacing the image with an uploaded asset (`replaceImage`) drops the URL in
  the same step, and Undo restores it.
- Rendering: `imageReferencePolicy: {origins}` (at most 64 canonical https
  origins) on the live editor, the shared editor and the static renderer. An
  admitted origin loads with `referrerpolicy="no-referrer"`, `loading="lazy"`
  and no `crossorigin` (`data-rich-image-reference="loaded"`); any other origin,
  or no policy, is an unloaded placeholder (`blocked`).
- Shared rooms store `breditor/image-src` in the image's atomic `image-asset`
  register with the asset pair, so a replacement is one source change.
- Interchange: HTML and Markdown export write the stored URL (the native Rust
  exporter matches, `v6-image-reference` golden); DOCX and ODT keep the
  alternative text and report `image-reference` (no bytes are fetched). HTML
  import keeps a remote `src` as a reference image when the owner supports
  reference images and `imageReferencePolicy` admits its origin, and otherwise
  asks `resolveImage` as before. The slice 6 descriptor `imageLayoutVersion: 1`
  covers both 6a and 6b.

### 7. Per-run text direction

- A new inline format, `breditor/text-direction`, with one required integer:
  1 ltr, 2 rtl. It is independent of `breditor/text-language`. When present,
  the run's `dir` is this value instead of the direction derived from its
  language tag.
- Commands: `setTextDirection {direction:"ltr"|"rtl"|null}` over the selection
  (pending at a caret), shared as an ordinary inline-format change.
- Interchange: an inline `dir` on a span imports for V6 owners (V5 keeps
  reporting it), and export writes `dir`. DOCX uses `w:rtl`.

Implemented:

- Rust `RichTextDirection` (`try_from_code`, `try_from_token`, `format`,
  `from_format`), `RICH_TEXT_DIRECTION_FORMAT`, `RICH_TEXT_DIRECTION_PROPERTY`
  and `CompiledSchema::supports_rich_text_direction()`. The V6 schema declares
  the format with one required integer in 1..=2 (persisted type revision 1).
  A character carries at most one value; setting one replaces it.
- Local `RichLocalSession::set_text_direction` is one selection-format change:
  a range in one history group, a caret in pending formats only. V5 and older
  refuse it with `RichTextDirectionError::Profile`.
- Wasm `textDirectionVersion()`, descriptor `textDirectionVersion: 1`, and the
  command `setTextDirection {direction: "ltr" | "rtl" | null}` (exact lowercase
  tokens; anything else is `breditor_rich.text_direction_intent`). JavaScript
  `supportsTextDirection()`; a V6 descriptor without the slice is
  `breditor_rich.text_direction_runtime`.
- Shared `set_text_direction` (the same JSON), an ordinary selection-format
  change in one writer-local history group that merges like any valued inline
  format; Wasm `text_direction_version()`, shared descriptor
  `textDirectionVersion: 1`, `SharedRichEditor.supportsTextDirection()` and
  `setTextDirection(direction)`.
- Rendering: the browser policy `safeTextDirectionV1` emits only `dir`, and the
  recipe `<span class="breditor-text-direction">` declares itself inner to the
  language span, so an explicit value wins over the derived one. Static output
  renders it the same way.
- Toolbar: **Run direction** (Inherit / Left to right / Right to left) in
  `createRichToolbarV6` and the shared V6 toolbar; Inherit clears the value.
- HTML export: a run with a valid language writes the explicit value as that
  span's `dir`; otherwise `<span dir="ltr|rtl">`. The Rust and TypeScript
  exporters are byte-identical (`v6-text-direction` golden). HTML import on a
  V6 owner stores an inline `ltr`/`rtl` as the run direction, except when it
  only restates the direction derived from the element's own language (what a
  language-only export writes), which keeps the run language-only. An explicit
  direction equal to the derived one therefore does not survive HTML; it
  renders identically.
- DOCX writes `w:rtl` (explicit left to right as `w:rtl w:val="0"`) before
  `w:lang`; V6 import maps it back, older owners keep ignoring it. As in HTML,
  a `w:rtl` that only restates the direction its run's language derives (Word
  sets it on ordinary Arabic and Hebrew runs) is not stored. ODT has no
  run direction and reports `unsupported-style`; Markdown keeps the text.

### 8. Inline bookmarks

- A native inline format, `breditor/bookmark-anchor`, with one required
  `breditor/name` in the V4 bookmark grammar (`[A-Za-z][A-Za-z0-9_-]{0,63}`).
  With text direction, HTML comment anchors, inline math and editable ranges
  it is one of five native V6 inline formats, so V6's extension share of the
  inline-format ceiling is five lower than V4's.
- An anchor is each maximal stretch of runs carrying one name; other formats
  may split it into several runs. A name may mark several stretches, so
  splitting text (Enter, paste) never makes a document invalid; the **first**
  stretch in document order is the link target. A name is either a block
  bookmark or an inline anchor, never both (admission refuses either order; a
  shared projection drops the block bookmark when concurrent edits collide).
- Internal `#name` links target either kind. `RichBookmarkIndex` lists an
  anchor once (`RichBookmarkEntry::is_inline()`), and `bookmarkIndexJson` adds
  `"inline": [names]` only when a document has any, so V4 output stays
  byte-exact.
- `setBookmarkAnchor {name}` marks the selection (one selection-format change,
  one Undo step); `{name: null}` unmarks it. Shared V6 editors have the same
  command (`set_bookmark_anchor`, JavaScript `setBookmarkAnchor(name)`), and the
  shared bookmark index carries the same optional `inline` list. Marking with a block bookmark's
  name is refused. `renameBookmark` renames an anchor on every stretch and
  retargets every `#from` link in the same group, locally and in shared rooms;
  the block-scoped `setBookmark` refuses an inline name.
- Copies (every clipboard capture) drop the anchor, as they drop block
  bookmarks, so a paste never duplicates a target.
- Live and static rendering wrap anchored runs in
  `<span data-rich-bookmark-anchor="name">`; the first one also carries
  `id="bm-name" data-rich-bookmark="name"`, so read-only internal links scroll
  to it.
- Interchange: HTML writes `<span id="bm-name">` around the first stretch only
  (Rust and TypeScript byte-identical: `v6-inline-bookmark` goldens); Markdown
  keeps a block with an anchor as HTML; a V6 importer turns `<span id>` inside
  a block into an anchor (only the exporter's `bm-` ids; a name already taken
  stays text). DOCX writes
  `w:bookmarkStart` / `w:bookmarkEnd` around the first stretch, and a V6
  importer turns a range covering only part of a paragraph into an anchor
  (a whole-paragraph range stays a block bookmark, as before).
- Capability: `supports_rich_inline_bookmarks()`, descriptor
  `inlineBookmarkVersion: 1` (local and shared), JavaScript
  `supportsInlineBookmarks()`, interchange owners' `supportsInlineBookmarks()`.

### 9. Inline editable exceptions

As [RESTRICTED_EDITING.md](RESTRICTED_EDITING.md#inline-exceptions-v6-slice-9)
specifies:

- A native `breditor/editable-range` inline format with one required
  `breditor/range-id` (the content-identity grammar, up to 128 bytes). A span
  is each maximal stretch of runs carrying one id inside a text block; other
  formats may split it into several runs. An id may mark several spans, so
  splitting a block or a span (Enter, paste, block duplication) never makes a
  document invalid: every piece stays editable under a policy naming the id.
  It is the third native V6 inline format, so V6's extension share of the
  inline-format ceiling is two lower than V4's.
- The host policy names range ids next to block ids: `ranges` in
  `breditor/rich-restricted-policy` format 1, written only when present, so
  existing policies stay byte-exact. Rust `RichRestrictedPolicy::with_ranges`,
  `ranges()` and `range_at`. Admission is still the single complete-effect
  rule. A text block holding a named span is compared outside it: the protected
  runs before, between and after the spans stay identical, each span keeps its
  identity and order, and a span never becomes empty, which would lose its
  anchor. Inside the span anything may change, formats included.
- A caret or range inside one named span, boundaries included, is editable for
  action state and pending styles.
- Typing at a span boundary extends the span inward whatever the caret
  affinity: input there takes the span's mark. This covers typing, plain and
  range replacement, the typing history and inline rich paste, locally and in
  shared rooms (`RichRestrictedPolicy::join_range_at`). Deleting a whole span is
  refused (its anchor would be lost); typing over it replaces it.
- Copies (every clipboard capture) and exports (HTML, Markdown, page, email,
  DOCX, ODT, EPUB, static) omit the mark with no loss, because it is a
  permission anchor, not content: neighbouring runs whose formats become equal
  merge back into one. Rust and TypeScript exports stay
  byte-identical (`v6-editable-range` golden).
- Capability: `supports_rich_editable_ranges()`, descriptor
  `editableRangeVersion: 1` (local and shared), JavaScript
  `supportsEditableRanges()`, and `setRestrictedEditing({editable, ranges})`.
  The view's `restricted` field gains `ranges` when the policy names any. Live
  rendering wraps a span in `<span class="breditor-editable-range"
  data-rich-editable-range>`, and `richRestrictedEditingStyles` outlines it
  while restricted.
- Shared: the format replicates as ordinary inline data, and shared admission
  and the relay judge the same complete effect, so the relay needs no separate
  change.

### 10. Running header, footer and page fields

The current V6 schema has no running-content properties. Adding them changes
the schema fingerprint and needs a decision on reopening existing V6
documents, local checkpoints and shared journals. The print option still
provides host-supplied running text and page counters.

- Optional document-root properties `breditor/page-header`,
  `breditor/page-footer` and `breditor/page-first-different` (`true`), plus
  first-page variants.
- Each header or footer is bounded plain text (at most 256 characters) with
  closed field tokens `{page}` and `{pages}`; braces are escaped as `{{`.
- Command: `setPageRunningContent`, one Undo step. Print and paged view render
  the stored content in place of the host's `runningHeader` option, which
  stays a fallback.
- Interchange: DOCX `w:hdr` / `w:ftr` with `PAGE` / `NUMPAGES` fields, and HTML
  `@page` margin boxes in page export only.

The fingerprint change is accepted under "Durable identity while slices land":
V6 is unfrozen, so no reopening path is kept for earlier V6 fingerprints.
The owner accepted the resulting stock V6 fingerprint
(`sha256:85abecf89b92a6863e7018543bb2467fae9a5a30bd9e3d5fdc7397b86406e53f`,
from `breditor/document` revision 2) on 2026-12-22; the installed
cross-reference browser test pins it.

Implemented:

- Rust `RichRunningText` (1–256 Unicode scalar values, no control or line
  separator characters; braces only as `{page}`, `{pages}`, `{{`, `}}`),
  `RichRunningSegment`, `RichPageRunningContent` and
  `supports_rich_page_running()`. The V6 root (`breditor/document`, persisted
  type revision 2) admits `page-header`, `page-footer`, `page-first-different`
  (only `true`), `page-first-header` and `page-first-footer`; the first-page
  texts are refused without the flag. Earlier profiles refuse all five.
- Local `SetPageRunningContent` replaces all five root properties in one
  history group, refuses a stale capture and is an exact no-op when unchanged.
  Wasm `setPageRunningContent {header?, footer?, firstPageDifferent?,
  firstHeader?, firstFooter?}` (an empty or missing text clears it; refusal
  `breditor_rich.page_running_intent`), `pageRunningVersion()`, descriptor
  `pageRunningVersion: 1`. Restricted editing refuses it (root properties are
  protected). Rich clipboard records never carry page content.
- TS `encodePageRunningIntent`, `richRunningSegments`, `pageRunningContentOf`,
  `richPageRunningCss`, the Header and footer toolbar control, and
  `RichController.pageRunningContent()`.
- Print: the rendered surface carries `data-breditor-page-running`; mounted
  print previews and `RichPrintOptions.pageContent` turn it into `@page`
  margin boxes (`counter(page)`, `counter(pages)`, `@page :first`). A stored
  header replaces `runningHeader` and a stored footer replaces `pageNumbers`;
  the host options stay the fallback for the missing box. The static renderer
  validates the stored texts and merges them into its print styles. The
  content never renders in the flow.
- Shared V6 (model 16): `SetPageRunningContent` is one owned field
  (`page-running`) in the root `document-fields` map. Each contribution is a
  complete patch of the five properties, so the latest stamp wins as a whole;
  materialization overlays it on the seeded root header. Native
  `set_page_running_content_json_guarded`, probe `set_page_running_content` /
  `page_running_version`, descriptor `pageRunningVersion: 1`, TS
  `SharedRichEditor.supportsPageRunning()` / `setPageRunningContent()` and the
  shared Header and footer control. Suggestions read the whole document as
  the conflict witness (the root has no block identity).
- Interchange: see `docs/RICH_INTERCHANGE.md` "Running header, footer and page
  fields": DOCX header/footer parts both ways (`readDocxPageContent`), ODT
  master-page headers and footers, and `@page` boxes in `exportHtmlPage`.

### 11. Contents block

- A root-level atomic `breditor/table-of-contents` block with an optional
  `max-level` (1–6).
- Its entries are derived at render time from the current headings and are
  never stored, so editing a heading never edits the block.
- Insert, move and delete are ordinary block commands with one Undo step each.
- Static and DOCX export render the entries (DOCX as a `TOC` field).

Implemented:

- Rust `RICH_TABLE_OF_CONTENTS_KIND`, `RichTableOfContentsError`,
  `table_of_contents_entries(document, max_level)` (headings in reading order,
  the title excluded, at most 1024 entries, labels cut to 256 UTF-8 bytes),
  `RichBlockDraft::table_of_contents`, `supports_rich_table_of_contents()`.
  The V6 root flow admits the block (persisted type revision 1, no children);
  validation bounds `max-level` to 1–6. It is a node-selectable flow atom like a
  page break: whole-atom deletion, flow navigation and MoveBlock apply.
- Local `insert_table_of_contents(position, block, max_level)` (root positions
  only) and `delete_table_of_contents(block, paragraph)`, one history group
  each. Wasm `insertTableOfContents {position, block, maxLevel?}`,
  `deleteTableOfContents {block, paragraph}`, `tableOfContentsVersion()`,
  descriptor `tableOfContentsVersion: 1`; the insert is admitted after a slash
  trigger (`replaceTriggerThen`). JavaScript `supportsTableOfContents()`; a V6
  descriptor without the slice is `breditor_rich.table_of_contents_runtime`.
- Shared `insert_table_of_contents {block, before, max_level?}` and
  `delete_table_of_contents {block, paragraph}` (root-only like page breaks;
  moves use `move_block`), Wasm `table_of_contents_version()`, descriptor
  `tableOfContentsVersion: 1`, `SharedRichEditor.supportsTableOfContents()` and
  `insertTableOfContents(block, before, maxLevel?)`.
- Editors render a non-editable `nav.breditor-table-of-contents` listing the
  current headings up to `max-level` (or "No headings yet"); activating an entry
  scrolls to the heading and puts the caret there without a content commit; from
  the keyboard, Enter on the node-selected block makes its first entry active
  (the surface keeps focus and names it with `aria-activedescendant`), the
  arrow keys, Home and End move it, Enter follows it and Escape leaves. The
  **Contents** control (local and shared V6 toolbars) inserts one after the
  selection's root block with an optional deepest level. The status line names a
  selected block ("Contents selected").
- HTML: `<nav data-breditor-table-of-contents data-max-level="N"><ol><li
  data-level="L"><a href="#…">…</a></li>…</ol></nav>`; a document holding a
  contents block gives every heading without a bookmark the id
  `toc-<block-id>` (with a bookmark, its `bm-` anchor), and documents without
  one export exactly as before. Rust and TypeScript are byte-identical
  (`v6-table-of-contents` goldens). Import on a V6 owner turns a marked `nav`
  into one block (its listed entries are derived, so they are not imported); a
  block inside a container is removed with `block-structure`; older owners
  import the list as ordinary content.
- DOCX: a `TOC \o "1-N" \h \z \u` field at the block's position whose cached
  result lists the headings, which get `_Toc` bookmarks (shared with the opt-in
  `contents` export option). Markdown has no contents construct: the block is
  dropped with `markdown-feature`. The static renderer lists the headings with
  its contents ids at the block's position (`tableOfContentsLabel` and
  `tableOfContentsEmptyLabel` options localize its name and empty state).
  Microsoft Word for Mac opens the DOCX with one table of contents whose cached
  and updated entries match (`scripts/capture-word-contents-check.mjs`).
  LibreOffice Writer 26.8.3.1 opens the same fixture with one table of contents.
  Renaming the second-level source heading keeps the cached entry until Writer
  updates the index. The update uses the new heading, adds page numbers and
  continues to exclude the third-level heading. Run
  `node scripts/capture-libreoffice-contents-check.mjs` after building
  interchange. The headless check uses a fresh Writer profile and Java 17
  or newer. Set `BREDITOR_JAVA`, `BREDITOR_SOFFICE` or
  `BREDITOR_LIBREOFFICE_UNO_JAR` to select tool locations. The local receipt is
  `target/libreoffice-contents.json`.

### 12. Embeds, media, math and diagrams

- A root and container flow atom, `breditor/embed`, with a closed `kind`:
  video (YouTube, Vimeo, Twitch), audio, generic iframe, math, Mermaid
  diagram, or sanitized HTML snippet.
- It stores only canonical data: a provider id and options, a media asset id,
  LaTeX or Mermaid source (bounded), or HTML that passes the existing
  sanitizer.
- Rendering is host-opt-in per kind. Iframes use a fixed `sandbox`, provider
  allow-lists and `referrerpolicy`. Math and Mermaid render through
  host-supplied renderers, with the source as a fallback.
- Read-only local and shared editors expose provider and iframe fallback links
  to Tab and Enter. In editing mode, selecting an embed and pressing Enter
  opens its editing control.
- Export writes provider URLs, `<audio>` / `<video>`, MathML or LaTeX, and
  Mermaid code blocks, with losses where the target cannot hold them.

Implemented (12a, the block):

- Rust `RICH_EMBED_KIND` (`breditor/embed`, persisted type revision 1, no
  children), admitted in every V6 flow group that admits a horizontal rule
  (root, list and task items, quotes, sections, table cells). Its stored fields
  are `embed-kind` (`video`, `audio`, `iframe`, `math`, `mermaid`, `html`), an
  optional `title` (at most 256 UTF-8 bytes, no control characters) and, per
  kind, one closed field set, checked by one value law (`RichEmbedFields`,
  `RichEmbedError`):
  - provider video: `provider` (`youtube`, `vimeo`, `twitch`),
    `provider-media` (`video`; Twitch also `clip` and `channel`), a
    `provider-id` in the provider's id syntax, `start` (1–359999 seconds,
    videos only), `privacy` (`true`, YouTube only: youtube-nocookie.com) and
    an optional `width`/`height` pair (1–4096);
  - asset video: `asset-id`/`asset-generation`, an optional poster pair and an
    optional captions pair with a canonical `captions-language`, and a size;
  - audio: one asset pair;
  - iframe: a canonical `https:` `safeLinkV1` `url` (at most 2048 bytes), a
    required `title` and a size;
  - math (at most 8 KiB), Mermaid and HTML (at most 24 KiB): a nonblank
    `source` without NUL or CR. HTML must already be in the canonical snippet
    subset (`rich_embed_html_snippet`): allow-listed text elements only,
    attributes `title`, `lang`, `dir`, `href` (on `a`, `safeLinkV1`),
    `colspan`/`rowspan` (cells, 1–1000) and `start` (`ol`, 1–9999) sorted by
    name, fixed escaping and depth 64. Nothing in the subset can run script,
    load a resource or style the page.
  - Layout extension (owner decision 2026-12-11): the subset also admits an
    inert `<button type="button">` (the `type` is required and is its only own
    attribute: no `form`, `formaction`, `name`, `value` or event handler; any
    other button is unwrapped to its text) and a `style` attribute on every
    element whose canonical form is `name:value` declarations joined by `;`
    (at most 32 declarations and 1024 bytes, values at most 256 bytes,
    lowercase, single inner spaces). Only the layout and presentation
    properties in `EMBED_STYLE_PROPERTIES` are admitted; values use
    `[a-z0-9#%.,()+-/ ]` and only the functions `calc`, `clamp`, `min`, `max`,
    `minmax`, `repeat`, `rgb(a)` and `hsl(a)`, so `url()`, `image-set()`,
    `var()`, `env()`, `attr()`, `expression()`, `behavior`, `-moz-binding`,
    `!important`, comments, escapes, quotes and at-rules cannot be written.
    `position` is only `static` or `relative` (never `fixed`, `sticky` or
    `absolute`), and `z-index`, `transform`, `pointer-events` and `cursor` are
    not admitted. Renderers clip a snippet to its own box
    (`contain: paint`), keep its buttons out of the tab order, and HTML export
    re-checks the snippet (Rust and TypeScript) before writing it. The
    extension is part of the embed policy only; another policy (General HTML
    Support) lists its own elements and attributes.
- Math input aids (owner decision 2026-12-11; no grammar or version change):
  - Chemistry. The **Equation** control has a Notation field (LaTeX or
    Chemistry). Chemistry stores the formula as `\ce{…}` in the ordinary math
    `source`, and reopening reads it back in chemistry mode. Breditor expands
    an mhchem-style subset (`chemistry.ts`: element symbols, counts, leading
    coefficients, charges such as `Na+`, `Fe3+`, `SO4^2-`, states `(aq)`,
    `(s)`, `(l)`, `(g)`, `+`, arrows `->`, `<-`, `<->`, `<=>`, and a hydrate
    dot) into plain LaTeX before any host math renderer sees the source, so a
    KaTeX build without the mhchem extension still shows `H₂O`. A body outside
    the subset is left as written: the renderer fails and the source stays
    visible. The Equation control refuses it in chemistry mode.
  - Handwriting. `RichEmbedHost.handwriting` is a host recognizer
    `(ink, {signal}) => Promise<{latex, confidence?}[]>`. With one, the
    Equation form shows an ink-capture panel: a pointer-drawn area (pen, touch
    or mouse; at most 256 strokes and 8192 points), Undo stroke, Clear and
    Recognize, and candidate buttons. Choosing a candidate writes its LaTeX
    into the source field for review and correction. Nothing changes the
    document until Apply (one Undo step), and Escape keeps the document,
    revision and selection. Results are checked: at most 8 candidates, each
    nonblank LaTeX within 8 KiB without NUL or CR, confidence 0–1. A late
    answer after the panel closes is dropped. No recognition model ships in
    the bundle. `createHttpHandwritingRecognizer` is the reference adapter: it
    POSTs `breditor/ink` JSON to an `https:` (or localhost) endpoint without
    cookies or referrer, with a timeout and a 64 KiB answer cap.
    `createHandwritingTestStub` answers by stroke count for tests and demos.
    The panel's labels are in the shipped locales.
  - Equation numbering. Block equations (`embed-kind` math, chemistry
    included) are numbered (1), (2), … in document order when enabled: live
    with `RichEmbedHost.equationNumbers` (CSS counters; the label is
    presentational), in the static renderer with `equationNumbers`, and in
    HTML export with `InterchangeOptions.equationNumbers` (TypeScript) or
    `RichExportOptions::equation_numbers` (Rust; byte-identical, checked by
    the export goldens). The last two write `data-equation-number` and a
    visible `<span class="breditor-equation-number">(n)</span>` after the
    source. Markdown (CommonMark/GFM) has no equation numbers, so Markdown
    export with the option reports one `equation-number` loss per block
    equation, fenced or in an HTML fallback block. HTML import reads the
    source from the `code` child only, so a number label never enters the
    formula.
- Placement (owner decision 2026-12-11, additive: no version change). Every
  kind may also store `align`, a built-in alignment `start`, `center`, `end`
  or `full` (absent is the default flow placement), and `style`, a host style
  token (a lowercase letter, then lowercase letters, digits and single inner
  hyphens, at most 32 bytes). The document stores only the token. Which tokens
  exist, their labels and their look are the host's declared list
  (`RichEmbedHost.styles`, at most 32 unique tokens, checked at setup). The
  live and static renderers write `data-breditor-embed-align` always and
  `data-breditor-embed-style` only for a declared token; an undeclared stored
  token falls back to the default presentation and is reported as
  `data-embed-style-state="unavailable"`, so nothing a host did not declare
  reaches the view. Built-in alignment rules ship in `richEmbedStyles` (live)
  and `<style data-breditor-embeds>` / `staticEmbedAlignStyles` (static; the
  style element carries the nonce); host styles come from the host's own
  stylesheet keyed by `[data-breditor-embed-style="…"]`. The **Placement**
  control (local and shared V6 toolbars, enabled on a selected embed) offers
  the alignments and the declared styles and applies one `set_embed` (one Undo
  step). An undeclared stored token reads as None and is kept until a declared
  style is chosen. Equation, Diagram, HTML snippet and Media embed edits keep
  the placement. HTML export writes both as `data-breditor-embed-align` /
  `data-breditor-embed-style` after re-checking them (Rust and TypeScript);
  import keeps a built-in alignment and a lawful token and drops any other
  value with `unsupported-attribute`. Markdown keeps placement only where the embed is
  written as HTML (untitled math and Mermaid are fenced, with the existing
  `markdown-feature` notice); DOCX and ODT write the embed's text stand-in
  without placement.
- Local `insert_embed(position, block, fields)`, `set_embed(block, fields)`
  (replaces the whole field set) and `delete_embed(block, paragraph)`, one
  history group each; the embed is a node-selectable flow atom like a rule.
  Wasm `insertEmbed {position, block, fields}`, `setEmbed {block, fields}`,
  `deleteEmbed {block, paragraph}`, `embedVersion()`, descriptor
  `embedVersion: 1`; the insert is admitted after a slash trigger.
  JavaScript `supportsEmbeds()`; a V6 descriptor without the slice is
  `breditor_rich.embed_runtime`.
- Shared `insert_embed {block, parent, before, fields}`,
  `set_embed {block, fields}` and `delete_embed {block, paragraph}`. The field
  set is one owned register (`embed`): concurrent edits resolve to one
  writer's whole set, so no mixture of two kinds is ever materialized.
  Retained asset references include embed media, posters and captions. Wasm
  `embed_version()`, descriptor `embedVersion: 1`,
  `SharedRichEditor.supportsEmbeds()`, `insertEmbed` and `setEmbed`.
- Rendering is inert unless the host opts in per kind (`RenderOptions.embeds`,
  `RichEmbedHost`): provider videos and iframes render a link until
  `providers` / `iframeOrigins` allow-list them, then a sandboxed `iframe`
  (fixed `sandbox`, `referrerpolicy="strict-origin-when-cross-origin"`, lazy,
  Twitch `parent` from `twitchParents`); media resolve through `media`; math
  and Mermaid render through host `math` / `mermaid` functions with the source
  as fallback; HTML renders only with `html: true`. Links in an editing
  surface are inert. The **Media embed** (URL: a recognized YouTube, Vimeo or
  Twitch address, or any canonical `https:` page), **Equation**, **Diagram**
  and **HTML snippet** controls (local and shared V6 toolbars) insert one after
  the selection, or edit a selected embed of their kind; HTML is sanitized into
  the subset first. The status line names a selected embed.
- HTML: provider and iframe embeds are `<figure data-breditor-embed>` with
  their fields as `data-*` attributes and a link; media are
  `<video>`/`<audio controls>` with `src`, `poster` and a captions `<track>`
  from the host `exportImage` policy (`media-reference` when none resolves);
  math and Mermaid are `<pre><code class="language-latex|mermaid">`; HTML is
  the stored snippet in `<div data-breditor-embed="html">`. Rust and
  TypeScript are byte-identical (`v6-embed-*` goldens). Import on a V6 owner
  reads those forms back (re-checking every field and re-sanitizing snippets),
  and also provider and `https:` `<iframe>`s and `<video>`/`<audio>` whose
  sources the host `resolveMedia` maps to assets. Markdown fences untitled math
  and Mermaid (` ```math `, ` ```mermaid `, re-importing as code blocks);
  other embeds stay HTML. DOCX and ODT write the source, or the title and
  address, as text with `unsupported-element`. The static renderer writes the
  same inert forms (links, media through `resolveAsset`, source) and never a
  stored HTML snippet.
- Inline math (grammar, so 12b and 12c add behaviour only): the V6 inline
  catalog declares `breditor/inline-math` (revision 1) with one required
  `breditor/math-source` string (1–1024 bytes, nonblank, no control
  characters, so one line), over the exact text of that source. It is an
  atomic unit under the mention laws (`mention.rs` applies them to every
  atomic unit format): every stretch carrying one equal literal is whole
  copies of the source, selections snap to its edges, a caret never inherits
  it, search never matches inside it and case changes skip it. V1–V5 declare
  no such format. The static renderer shows the source in one
  `span.breditor-inline-math` per stretch (it has no host renderer); 12c adds
  authoring, live rendering and interchange.

Implemented (12b, host renderers and authoring):

- `createKatexMathRenderer(katex, options?)` and
  `createMermaidDiagramRenderer(mermaid, options?)` turn an engine the host
  already ships into a `RichEmbedHost.math` / `.mermaid` renderer. Breditor
  never bundles or loads either engine. Math always runs with `trust: false`
  (no `\href`, `\url`, `\includegraphics` or HTML extensions; real KaTeX then
  draws each such command as its name in the error colour, never as a link or
  image),
  `throwOnError: true`, `maxSize: 20` and `maxExpand: 500`, with a fresh copy of
  the host macros per formula (so `\gdef` cannot leak between formulas), and
  `output: "htmlAndMathml"` by default for assistive technology. Mermaid is
  initialized once with `securityLevel: "strict"`, `startOnLoad: false` and
  `htmlLabels: false` (global Mermaid configuration, so one adapter per
  Mermaid instance), and its SVG is shown only as an `<img>` with a `blob:`
  object URL (named by the embed's accessible label; allowed by the documented
  `img-src 'self' blob:`), so a renderer bug can never run script or load
  resources in the page. A failed render, or an image that cannot load, keeps
  the source.
- Authoring: the Equation, Diagram, HTML snippet and Media embed controls show a
  live preview below their fields (a polite live region, refreshed 150 ms after
  an edit, never changing the document): the formula or diagram through the
  host renderer, the snippet after the embed sanitizer, or the recognized
  provider, kind and start time (or page host) of a URL. Double-clicking an
  embed, or Enter on a node-selected embed, opens the control of its kind
  (provider videos and iframes open Media embed); Enter on a node selection had
  no other effect. Local `createRichToolbarV6(core, presentation, {embeds})`,
  shared `createRichSharedToolbarV6(core, presentation, {embeds})` and the
  `@breditor/editor` local, document and shared sessions (their `embeds`
  option, the same `RichEmbedHost` they render with) pass the host to the
  controls. `RichControlPresentation.preview` is the generic hook.
- Tests: `packages/breditor-experimental-rich-content/tests/embed_renderers_v6.test.ts`
  (locked engine options, failure fallback, macro isolation, SVG only as an
  image, sanitized snippet preview, activation per kind) and
  `experiments/rich-browser/embed-renderers-v6.spec.mjs` (Chromium, Firefox and
  WebKit over the Wasm owner, under `img-src 'self' blob:`: rendered math and
  decoded diagram images, no SVG script, source kept for a failed formula,
  diagram or undecodable diagram image, previews before insertion, double-click
  and Enter opening the right control without editing the document).
  `experiments/rich-browser/embed-renderers-real-v6.spec.mjs` runs the adapters
  against the real KaTeX 0.19.1 and Mermaid 12.3.0 (pinned root
  devDependencies, never shipped; see
  [Development dependency review](DEV_DEPENDENCY_REVIEW.md)) under the same
  policy: MathML output, host macros, untrusted commands inert, `\gdef` not
  leaking between formulas, a strict diagram decoded as a `blob:` image whose
  `click` links never run, and a syntax error keeping the source.

Implemented (12c, inline math behaviour):

- Commands: local `insertInlineMath` (Rust
  `RichLocalSession::insert_inline_math`, Wasm `insertInlineMath`
  `{selection, source}`) and shared `insert_inline_math`
  `{anchor, focus, source}` (journaled additively; lowered to one
  `ReplaceTextRange` run, so restricted editing, suggestions and the relay see
  an ordinary text replacement) replace a text range in one paragraph, heading
  or details summary by one whole formula, in one Undo step (writer-local when
  shared). A range inside a formula is widened to the whole formula by the
  atomic-unit laws, so editing replaces it whole. The new text keeps the
  range's other inline formats, the caret lands after it and never inherits
  it. Bad sources, node targets and V5 owners are refused. Capabilities:
  local `supportsInlineMath()` (`inlineMathVersion() === "1"`), shared
  `supportsInlineMath()` (`inline_math_version() === "1"`). No profile
  descriptor key changes.
- Control: the Inline math toolbar control (`inlineMathControlDefinition`,
  label "Inline math", one LaTeX field of at most 1024 bytes) reads the formula
  the selection covers or the caret sits inside (`selectedInlineMath`),
  previews through `RichEmbedHost.inlineMath`, and opens on double-click of a
  rendered formula; local `createRichToolbarV6` and shared
  `createRichSharedToolbarV6` add it when the owner supports inline math.
- Rendering: with `RichEmbedHost.inlineMath` (for example
  `createKatexMathRenderer(katex, {displayMode: false})`, whose `stylesheet`
  option is adopted into the formula's shadow root), each formula is a
  non-editable island: the source text stays in the light DOM (visually hidden
  once rendered) so offsets and the caret map exactly as for a mention, and
  the rendering lives in an `aria-hidden` shadow root that text walkers skip.
  `data-inline-math-state` is `source`, `ready` or `error`; a failing,
  throwing or empty render keeps the source. Renders are cached per source (up
  to 256).
- Interchange: HTML export writes each whole formula as
  `<span class="math-inline" data-breditor-math="source">…</span>` around its
  styled pieces, byte-identical in Rust and TypeScript, with no loss
  (`v6-inline-math` golden); Markdown keeps it in the HTML fallback paragraph.
  HTML import on a V6 owner reads that span back when its text equals the
  attribute, and Pandoc's `span.math.inline` or a bare `span.math-inline`
  holding exactly one `\(source\)`. Anything else (a mismatch, two formulas
  in one span, no delimiters, `\(…\)` in ordinary text, an inadmissible
  source) stays plain text. Import only parses the markup; it never renders or
  runs it. DOCX and ODT keep the source text.
- Tests: `crates/breditor-core/tests/rich_inline_math_v6.rs`,
  `crates/breditor-collaboration/tests/shared_v6_inline_math.rs`,
  `packages/breditor-experimental-rich-content/tests/inline_math_v6.test.ts`,
  `packages/breditor-interchange/tests/inline_math_v6.test.ts` and
  `experiments/rich-browser/inline-math-v6.spec.mjs`.

Security (12a):

- One allowlist checker serves every feature that stores author HTML: Rust
  `html_policy.rs` (`RichHtmlPolicy`, `rich_html_admitted`), the rich-content
  `serializeEmbedHtml` / `sanitizeEmbedHtml` and the interchange copy each take
  a policy (elements, void elements, attribute law, nesting and byte bounds)
  over one canonical form, and drop `script`, `style` and the other resource
  containers under every policy. Embeds use `RICH_EMBED_HTML_POLICY` /
  `richEmbedHtmlPolicy` / `embedHtmlPolicy`; slice 17 (General HTML Support)
  passes its own policy (`rich_html_policy.rs`, `html_policy.test.ts`).
- HTML snippets pass the embed allowlist on admission (Rust
  `rich_embed_html_snippet`, the only gate for stored data), on authoring and
  import (`sanitizeEmbedHtml` / the interchange serializer) and again on render.
  No script, event handler, `style`, `class`, `id`, resource-loading element or
  non-`safeLinkV1` URL (so no `javascript:` or `data:`) survives.
- Generic iframes need a canonical `https:` URL; they render only for origins
  the host lists in `iframeOrigins` (never the page's own origin) and providers
  only when listed in `providers`. Every frame has the fixed `sandbox`
  (`allow-scripts allow-same-origin allow-presentation allow-popups`),
  `referrerpolicy="strict-origin-when-cross-origin"` and lazy loading.
- Admission, recognition and sanitizing never fetch: URLs are parsed, never
  requested, and HTML is parsed into an inert `template` (or parse5).
- Core never runs a math engine or Mermaid. Host renderers do; a host Mermaid
  renderer must use `securityLevel: "strict"`. The 12b adapters enforce it (and
  KaTeX `trust: false`) and show diagrams only as images.
- Negative tests: `rich_embeds_v6.rs` (admission) and
  `packages/breditor-experimental-rich-content/tests/embed_v6.test.ts`
  (sanitizer, render re-sanitizing, frame allowlists, host option validation,
  no network).

### 13. Document title

Owner-approved addition.

- A text block `breditor/document-title` (persisted type revision 1). The root
  admits at most one, and only as its first child: the root grammar gains a
  leading optional group, so the title is never flow anywhere else. Absence is
  valid, so a host that wants a title field creates one; there is no
  per-profile switch, which would make fingerprints host-specific. A document
  with a title still needs at least one body block.
- Plain text only. No inline formats, no line breaks (LF or CR), at most 1024
  UTF-8 bytes, and empty is allowed (the editor shows a localized placeholder,
  `documentTitlePlaceholder`).
- Native editing rules:
  - Enter anywhere in the title never splits it. Selected title text is
    deleted, then the caret moves to the start of the first body block when
    that is a root paragraph, heading or code block; otherwise an empty
    paragraph is inserted at the body start and the caret goes there. A caret
    move alone is not a history step.
  - Backspace at the start of the first body block moves to the title end and
    never merges. Delete at the title end and Backspace at the title start do
    nothing.
  - A paste into the title is plain text: the first line stays in the title and
    each further line (split at CR LF, LF or CR) becomes a paragraph at the
    body start, in one history step. The editors cut the first line on a
    character boundary to the title's remaining 1024-byte budget, and a native
    clipboard without `text/plain` pastes its text blocks as lines.
  - Removing the title while a text selection touches it leaves a caret at the
    first body text position (inside a list, quote, table cell or caption when
    the body starts with one).
  - In shared editors, block-kind, list and Bold controls are unavailable in the
    title, and pasted flow carries a copied title as a level-1 heading.
  - Block-kind changes never convert to or from a title, and a title is never
    split, joined or moved; no other block moves before it.
  - Selection formatting skips the title's text (a select-all Bold formats the
    body), and pending formats are refused at a title caret. Markdown and
    autolink input rules never apply inside it.
  - A range that crosses the title boundary keeps both blocks distinct. A
    whole-document selection covers the title, so a whole-document replacement
    (select-all typing, Delete or paste) replaces it too.
  - A title copied out of its place, or pasted anywhere but a whole-document
    replacement, becomes an ordinary level-1 heading.
- Reads and commands:
  - Rust `RichDocumentTitle::read` (`Option<String>`), `RichDocumentTitle::block`
    and `RichDocumentTitle::admits`. The action is
    `SetDocumentTitle::capture(document, block, text)`: `Some(text)` replaces
    the title text (keeping its identity) or inserts a title with the fresh
    `block` identity; `None` removes it. This deviates from the planned
    `SetDocumentTitle(Option<text>)` only by the identity an insertion needs,
    as every other block birth names one. The local owner adds
    `set_document_title`, `enter_document_body` and `paste_document_title_text`,
    each one history group.
  - Wasm `documentTitleVersion()`, `documentTitleJson()` and the commands
    `setDocumentTitle {text, block?}` (`text: null` removes),
    `enterDocumentBody {paragraph}` and `pasteDocumentTitle {text, paragraphs}`.
    JavaScript `supportsDocumentTitle()` and `documentTitle(): string | null`;
    `RichDomEditor.execute` allocates `block` when a host omits it.
  - Typing inside the title uses the ordinary text commands on its block id.
  - Shared: `set_document_title {block?, text}` (`text` is required and may be
    `null`) and ordinary `insert_text` / `delete_text` replication. The
    projection keeps the first title first; any other title, and a title that
    would project inside a container, shows as a level-1 heading; title text
    projects without formats or line breaks and cut at 1024 bytes, so
    concurrent typing past the bound stays causal but is not shown.
- Capability: `supports_rich_document_title()`, descriptor
  `documentTitleVersion: 1` (local and shared), JavaScript
  `supportsDocumentTitle()`.
- Interchange: HTML `<h1 data-breditor-document-title>` both ways (Rust and
  TypeScript exporters byte-identical, `v6-document-title` goldens). Only a
  marked heading that is the first imported block becomes the title; formats or
  line breaks in it report `block-structure`. `exportHtmlPage` fills an empty
  host `title` from the document title. DOCX writes a `Title`-style first
  paragraph (the style is added only then, so other output is unchanged) and
  fills an absent host `dc:title`; import maps a leading `Title` paragraph back
  (a later one stays a level-1 heading with `style-approximation`, and
  `dc:title` alone does not create a title). Markdown has no title construct, so
  the title exports as a leading `# ` line with a `markdown-feature` notice and
  re-imports as a heading. ODT writes it as a level-1 heading
  (`style-approximation`).

### 14. Mention kinds and prefixes

Owner-approved addition. The `breditor/mention` format gets persisted type
revision 2 in V6 (V4 and V5 are unchanged):

- `breditor/mention-kind` becomes an open token, `[a-z][a-z0-9-]{0,31}`,
  instead of the closed `user`, `page`, `tag` set.
- A new required `breditor/mention-prefix` holds 1–4 Unicode scalars (at most
  16 bytes). It may not contain white space, C0/DEL/C1 controls,
  U+2028/U+2029, bidi controls, letters or digits. Examples: `@`, `#`, `+`,
  `/`, `$`.
- The immutability law becomes "each unit's text is exactly prefix + label".
  Selection snapping, no inheritance, and Backspace removing the whole unit
  stay as in V4.
- The grammar does not tie a kind to a prefix and has no per-profile kind
  list; either would make fingerprints host-specific. Which kinds and prefixes
  a host offers is configured on the mention feed or slash UI (host policy,
  enforced before the command). V4/V5 documents never open in a V6 owner, so
  there is no implied prefix: every V6 mention stores its prefix.
- Commands: `insertMention` (Wasm/JavaScript) and `insert_mention` (shared)
  take a required `prefix` in V6; V4/V5 refuse one.
- Capability: `supports_rich_mention_kinds()`, JavaScript
  `supportsMentionKinds()` (shared `mention_kind_version()`), and a new
  descriptor field `mentionKindVersion: 1` on V6 owners only. The descriptor
  keeps `mentionVersion: 1`: the V4 slice versions are frozen and every V4–V6
  consumer requires all of them to be exactly 1, so the revision is a new
  field rather than a bump. The renderer adds `data-mention-prefix`.
- Feeds: on a V6 owner (`core` passed to `mountRichMentions` /
  `mountSharedMentions`) every mention feed is prefixed. Its kinds are open
  tokens and each inserted mention stores the feed's `prefix`, which defaults
  to the trigger (the implicit `items` feed stores `@`). Before V6 a feed
  `prefix` is refused.
- Interchange: HTML `data-mention-kind`, `data-mention-id` and
  `data-mention-prefix` on the chip span, both ways (Rust and TypeScript
  exporters stay byte-identical). A V6 target imports a V4/V5 span (no
  `data-mention-prefix`) with the `@` its text shows; a V4/V5 target keeps a
  prefixed V6 span as plain text. Markdown and DOCX keep
  the visible text with a `markdown-feature` / `field` notice, as V4 does.

### 15. Custom block kinds

Approved by the owner on 2026-12-08: a namespaced registered block kind, a
validated attribute schema, an opaque round trip for editors without the
extension, and an option-override model. The design keeps the V6 grammar
sealed: one generic node carries every custom kind, so the grammar and its
fingerprint never depend on which extensions a host installs.

Stored grammar:

- `breditor/custom-block` (persisted type revision 1) is an atomic,
  content-free block admitted wherever an embed is. It stores:
  - `breditor/custom-kind` (required): a qualified kind `namespace/name`,
    each part `[a-z][a-z0-9-]{0,63}`, never in the reserved `breditor`
    namespace;
  - `breditor/custom-revision` (required): the kind's attribute revision,
    1–65535;
  - `breditor/custom-attributes` (required): a canonical JSON object of at
    most 16 KiB. Canonical means the exact bytes of re-serializing it with
    keys in ascending order and no whitespace. Keys are ASCII
    `[A-Za-z][A-Za-z0-9_-]{0,63}`; values are `null`, booleans, safe integers,
    strings without control characters other than tab and line feed, arrays
    of at most 64 items and objects of at most 64 keys, nested at most 4
    deep. No floats, so Rust and TypeScript produce the same bytes;
  - `breditor/custom-fallback` (optional): plain text of at most 1024 bytes
    without control characters other than line feed. Editors without the
    extension show it, and plain text, Markdown, DOCX and ODT use it.
- This opaque law is all an owner checks when it admits a document,
  checkpoint, journal or peer operation. An unregistered kind is preserved
  byte for byte through editing, Undo, shared merging and interchange.

Registry (authoring policy, outside the grammar):

- A host compiles a registry (`breditor/custom-block-registry`,
  `formatVersion` 1) and gives it to an owner. It is never stored in a
  document, journal or checkpoint, and it does not change the fingerprint,
  exactly like a restricted-editing policy.
- Each registered kind declares its `kind`, `revision`, a `label`, a flat
  attribute schema and typed options. Attribute types are `string`
  (`maxBytes`, `multiline`), `integer` (`minimum`, `maximum`), `boolean` and
  `enum` (`values`), each optionally `required`. A registered kind admits no
  attribute outside its schema.
- Option-override model: an option is `boolean`, `integer` (bounds), `enum`
  or `enum-set` (a subset of declared values), with a declared default. The
  registry's `overrides` replace defaults per kind; an unknown option or a
  value outside its type refuses the whole registry. Resolved options are
  exposed to the host's renderer and controls. An `enum` attribute may name
  an `enum-set` option in `allowedBy`, which then narrows the values new
  commands may write. Options only narrow authoring: a stored value they no
  longer allow stays valid, renders and round-trips.
- Authoring commands need a registered kind at its registered revision, and
  attributes that match its schema and resolved options. A block stored at
  another revision is preserved but cannot be edited (no migration in V6).

Commands (each one Undo step; V1–V5 refuse them):

- Local `insertCustomBlock {position, block, kind, attributes, fallback?}`,
  `setCustomBlock {block, attributes, fallback?}` and
  `deleteCustomBlock {block, paragraph}`; shared `insert_custom_block`,
  `set_custom_block` (one register for the whole field set) and
  `delete_custom_block`.
- Capability: `customBlockVersion() === "1"` (local), the profile
  descriptor's `customBlockVersion: 1`, and `custom_block_version() === "1"`
  plus the shared descriptor's `customBlockVersion: 1` (shared).
- Registry: `setCustomBlockRegistry(json | null)` on the local core editor
  and the shared owner installs or clears it and returns the resolved
  manifest (`[{kind, revision, label, attributes, options}]`). A refused
  registry keeps the previous one. On a shared owner the registry checks only
  that owner's own submissions: replay, Undo and remote changes never consult
  it, so a peer without the registry keeps, merges and may delete every
  block. Shared `insert_custom_block` carries the kind's `revision` from the
  manifest, so replay needs no registry.

Rendering and controls:

- `RichEmbedHost.customBlocks` maps a kind to a host renderer
  `(value, target)` that receives `{kind, revision, attributes, fallback?}`.
  Without one, or when it returns `false`, throws or rejects, the block shows
  its kind and fallback text as an inert, non-editable card. Renderers run
  only in host code; the document never carries script.
- Each registered kind gets a toolbar control whose fields come from its
  attribute schema: strings are text or multi-line fields, integers number
  fields, booleans and enums selects (the blank choice leaves an optional one
  unset; `allowedBy` applied), plus a **Fallback text** field. The toolbar
  form holds 8 fields, so a kind with more than 7 attributes gets no
  generated control; the host builds its own from the manifest. Toolbars read the
  manifest when they are made, so make them again after changing the
  registry. Double-click or Enter on the block opens its control.
- Plain-text copy writes the fallback text.

Interchange:

- HTML: `<div class="breditor-custom-block" data-custom-kind="…"
  data-custom-revision="…" data-custom-attributes="…"
  style="white-space:pre-wrap">fallback</div>`, byte-identical in Rust and
  TypeScript. Import on a V6 owner reads back
  exactly that shape under the opaque law; anything else is ordinary HTML.
- Markdown keeps the same HTML block (`markdown-feature`). DOCX and ODT
  write the fallback text as a paragraph and report `unsupported-element`,
  as embeds do.

Tests: Rust `crates/breditor-core/tests/rich_custom_blocks_v6.rs` and
`crates/breditor-collaboration/tests/shared_v6_custom_blocks.rs` (with its
research mirror); vitest `custom_block_v6.test.ts` (rich-content,
interchange); Playwright `experiments/rich-browser/custom-blocks-v6.spec.mjs`
and `experiments/shared-browser/v6-custom-blocks.spec.mjs` (Chromium,
Firefox, WebKit).

### 16. HTML comments

Owner-approved under the 2026-12-07 V6 decision (no scope cutting). It closes
the comments gap in html-source-and-email (CKEditor `HtmlComment`).
**Implemented** (local, Wasm, shared, interchange, static rendering).

- **Block comments.** A flow atom, `breditor/html-comment` (persisted type
  revision 1, no children), with one required string,
  `breditor/comment-text`. It is admitted wherever a horizontal rule is: the
  document root, quotes, list and task items, sections and table cells. It
  holds a comment that stood between blocks.
- **Inline comments.** A new inline format, `breditor/html-comment-anchor`, on
  one anchor grapheme, as [footnotes](FOOTNOTES.md) do. It has three required
  properties:
  - `breditor/comment-id`: an opaque token of 1–64 bytes
    (`[A-Za-z0-9][A-Za-z0-9._:-]*`), so two equal neighbouring comments never
    merge;
  - `breditor/comment-placement`: 1 means after the grapheme, 2 means before
    it. Before is only used for a comment at the start of a text block;
  - `breditor/comment-text`.
- **Text law.** The text is a sealed V6 rule, checked by validation. It is
  0–4096 UTF-8 bytes of valid HTML comment data:
  - it does not start with `>` or `->`;
  - it contains no `<!--`, `-->` or `--!>`;
  - it does not end with `<!-`;
  - it has no C0 controls other than TAB and LF, and no DEL.
- **Several comments at one spot.** Two or more comments at the same inline
  position are stored as one comment whose text joins them with `--><!--`.
  The law applies to each part. Export writes them back as separate comments,
  so the round trip is exact.
- **Editing.**
  - A block comment renders as a compact, non-editable `<!--text-->` marker
    (`role="note"`) whose accessible name is the localized "HTML comment"; its
    data is shown as text, never parsed. It is node-selectable like the
    contents block: whole-atom deletion, flow navigation, `MoveBlock` and the
    selected-atom announcement apply.
  - An inline comment renders as an inert span on its anchor with a dotted
    underline and a small generated `<!---->` marker that is not document text.
    It travels with its anchor through copy, paste, move and Undo. Deleting
    the anchor deletes the comment, and the editor's status says so ("HTML
    comment deleted").
  - Typing never inherits the format, and search replacement treats an
    anchor as protected.
  - Controls: **HTML comment** inserts a block comment after the selection's
    block in its own flow; **Edit HTML comment** replaces a node-selected
    comment's data. Both refuse data outside the law before dispatch.
- **Commands.**
  - Local: `insert_html_comment(position, block, text)`,
    `set_html_comment_text(block, text)` and `delete_html_comment(block,
    paragraph)`, each one history group. An inline comment is the ordinary
    inline format change (`change_selection_formats` / `SetInlineFormat`).
  - Wasm: `insertHtmlComment {position, block, text}`, `setHtmlCommentText
    {block, text}`, `deleteHtmlComment {block, paragraph}`, and
    `htmlCommentVersion()`. Inline comments use the generic format commands.
  - Shared: `insert_html_comment {block, parent, before, text}`,
    `set_html_comment_text {block, text}` (one owned register) and
    `delete_html_comment {block, paragraph}`. The inline format replicates
    through ordinary `set_format`.
- **Capability.** `supports_rich_html_comments()`, the descriptor field
  `htmlCommentVersion: 1` (local and shared), and JavaScript
  `supportsHtmlComments()`.
- **Interchange.**
  - HTML: `<!--text-->` both ways. Rust and TypeScript exporters stay
    byte-identical (`v6-html-comments` goldens). A V6 importer keeps comments
    between blocks and inside text; clipboard fragment markers
    (`StartFragment`/`EndFragment`) and Office conditional comments are not
    kept, and a comment outside the law is reported as removed content. Older
    owners keep today's behaviour: they drop comments with no notice.
  - Markdown: a block comment exports as raw HTML `<!--text-->`, which
    CommonMark keeps, and re-imports as a comment. A text block with inline
    comments falls back to HTML. An HTML block ends at a blank line, and a
    comment decodes no character references, so a comment inside fallback
    HTML whose data holds a blank line is dropped with an `html-comment`
    loss (its text stays). A block comment written as its own Markdown block
    keeps blank lines.
  - The source view shows them.
  - The static renderer writes block comments back as real comments and an
    inline anchor as the same inert span.
  - DOCX, ODT and EPUB: these exports drop comments with a new `html-comment`
    loss. DOCX and ODT have no comment construct (Word comments are review
    annotations). EPUB drops them too: XHTML is XML, where a comment may not
    contain `--`, which the HTML law allows.

### 17. General HTML Support

Owner-approved under the 2026-12-07 V6 decision. It covers html-source-and-email
"general HTML support": elements and attributes outside the schema are
allowlisted, sanitized and round-tripped (CKEditor GHS).

- **Sealed sets.** The grammar admits only names from closed, safety-reviewed
  sets, sealed in the V6 rules:
  - **Block elements:** `div`, `section`, `article`, `aside`, `header`,
    `footer`, `main`, `address`, `hgroup`, `details`, `summary`, `dl`, `dt`,
    `dd`, `figure` (without a picture), `center`.
  - **Inline elements:** `span`, `abbr`, `cite`, `dfn`, `kbd`, `samp`, `var`,
    `q`, `small`, `time`, `data`, `bdi`, `ins`, `del`, `s`, `u`, `big`,
    `acronym`, `font`.
  - **Attributes:**
    - `id`, `class`, `title`, `lang`, `translate`, `role`, `aria-*` (non-ID
      ARIA only), `data-*` (the editor's own `data-breditor-*` and
      `data-rich-*` names are never admitted);
    - `datetime`, `value`, `cite`, `open`, `colspan`, `rowspan`;
    - `style`, filtered through the [CSS policy](HTML_CSS_POLICY.md) so only
      its allowed declarations stay.
  - **Never admitted:** event handlers, `src`, `href`, `action`, `srcdoc`,
    `formaction`, `xmlns`, `is`, `slot`, `contenteditable`, `tabindex`,
    `autofocus`, script-capable elements, form controls, embedded content
    (slice 12 owns embeds), and any name outside the sets. URL-valued
    attributes (`cite`) must pass `safeLinkV2`.
- **Stored forms.**
  - `breditor/html-attributes`: an optional string property on every V6 text
    block, list, table, table cell and image. It holds the canonical form
    (sorted names, NFC values, `name="value"` pairs joined by one space): at
    most 32 attributes and 4096 bytes.
  - `breditor/html-block`: a root and container flow container with one
    required `breditor/html-name` (a block name) and optional
    `breditor/html-attributes`. Its children are the container flow. The
    nesting depth stays inside the existing container bound.
  - `breditor/html-inline`: an inline format with a required
    `breditor/html-stack`, 1–4 entries outer to inner, each an inline name
    plus its canonical attributes, at most 2048 bytes. Adjacent runs with
    equal stacks are one element.
- **Host policy.** Admitting a name is host policy, not grammar, so the
  fingerprint stays host-independent.
  - A profile option `generalHtml: {elements, attributes}` must be a subset of
    the sealed sets. Its default is empty, which means no GHS.
  - Admission refuses names outside the host allowlist with
    `breditor_rich.general_html_policy`.
  - Import keeps only allowlisted names and reports the rest as
    `unsupported-element` / `unsupported-attribute`, as it does today.
  - The source view previews these losses before Apply.
- **Editing.**
  - An `html-block` renders as its element, with a subtle outline and an
    accessible name naming it. Enter and Backspace at its edges follow the
    quote rules.
  - `html-inline` behaves like a link run: typing at its end does not extend
    it, and clearing formatting removes it.
  - Commands: `setHtmlAttributes(block, attributes | null)`,
    `wrapHtmlBlock(range, name, attributes)`, `unwrapHtmlBlock(block)`,
    `setHtmlInline(range, stack | null)`. Each is one Undo step. Shared mirrors
    each command with one owned register per stored field.
- **Capability.** `supports_rich_general_html()`, the descriptor field
  `generalHtmlVersion: 1`, and JavaScript `supportsGeneralHtml()`.
- **Interchange.**
  - HTML exports the stored elements and attributes as written (Rust and
    TypeScript byte-identical, `v6-general-html` goldens). Email export keeps
    them only when the email profile allows them.
  - Markdown exports a block that holds GHS content as HTML (the existing
    `markdown-feature` notice).
  - DOCX, ODT and EPUB keep the content and drop the extra markup with a new
    `html-feature` loss. EPUB keeps elements that XHTML allows.
- **Implementation decisions.**
  - The live editor applies only `title`, `lang` and `translate` from stored
    lists; `id`, `class`, `style`, `role`, `aria-*` and `data-*` never reach
    the editing surface, so they cannot change editor behaviour. A `details`
    or `summary` block renders as an outlined `div` there. The static renderer
    and HTML export write every stored attribute.
  - Export merges a carrier's list into its own start tag: the native
    attributes come first, a stored attribute with a native name is skipped
    (`html-feature`), and a stored `style` follows a native one after `;`.
    A merged table cell takes its anchor cell's list; a covered cell's list is
    lost (`html-feature`).
  - Import keeps only what the host allowlist admits, and native meaning wins:
    `u`/`s`/`del` stay underline and strike, `lang` stays the text language,
    `colspan`/`rowspan` stay the merge, `<li value>` stays the item ordinal,
    a native-shaped `<details>` (inline summary) stays a native section, and
    `line-height` and image or table sizes stay native. Other elements that
    import already gives a format (`cite`, `kbd`, `ins`) keep both. A `span`
    is kept only when it carries an admitted attribute. An inline element past
    the depth or byte bound is dropped (`unsupported-element`), and kept
    attributes that no stored form holds are reported once per element
    (`unsupported-attribute`).
  - A shared writer has its own host allowlist
    (`SharedRichEditor.setGeneralHtmlPolicy`, empty by default, never
    replicated or journaled). Each local adoption is refused whole
    (`breditor_shared.general_html_policy`) when it adds an HTML block name,
    attribute list or inline stack the allowlist refuses that the document did
    not already hold; markup from peers may stay, move or be removed, and a
    block whose element is no longer listed may lose its list but not change
    it (the local core applies the same rule). Peer changes are never filtered:
    the allowlist is a host input of that owner, not room authority. The
    shared toolbar offers only listed names.
  - A stored `id` follows the token law and cannot start with the exporter's
    own anchor prefixes (`bm-`, `toc-`, `fn-`, `fnref-`), so it never
    retargets a bookmark, contents entry or footnote link. Equal stored ids
    on different blocks are kept as written.
  - Email export removes General HTML unless the email profile enables its
    `generalHtml` feature (default off), with `html-feature`. EPUB drops
    `center`, `big`, `acronym` and `font`.

### 18. Rich footnotes and endnotes

Owner-approved under the 2026-12-07 V6 decision. It covers the
document-utilities gap for rich footnote bodies and endnotes. The plain-text
footnote extension stays as it is for V4/V5 profiles.

- **Note references.** A new inline format, `breditor/note-reference`, on one
  anchor grapheme, as [footnotes](FOOTNOTES.md) do. It has two required
  properties:
  - `breditor/note-id`: a token `[a-z0-9][a-z0-9-]{0,63}`;
  - `breditor/note-kind`: 1 is a footnote, 2 is an endnote.
- **Note bodies.**
  - A trailing optional root group holds one `breditor/notes` container
    (persisted type revision 1). Its children are `breditor/note` blocks,
    each with a required `breditor/note-id` and `breditor/note-kind`.
  - A note's children are the container flow without tables, contents,
    titles or notes. That means paragraphs, headings, lists, quotes, code and
    images, with every inline format.
  - Note ids are unique.
- **Linking laws.** Numbering is derived, never stored: footnotes and
  endnotes each count in reference order.
  - A reference whose note is missing is valid but dangling. It renders as
    "?" and every export reports it, like a dangling bookmark link.
  - A note with no reference is valid but unreferenced. It is kept, so
    concurrent edits and selective Undo never lose its body. Editors hide it
    and list it under "Unreferenced notes", and export drops it with
    `note-unreferenced`.
  - A note referenced twice renders the same number at both places.
- **Commands.** Each is one Undo step.
  - `insertNote(anchor, kind, id, body)` creates the reference and the note.
  - `removeNote(id)` removes both.
  - `convertNote(id, kind)` switches between footnote and endnote.
  - The note body is edited with the ordinary commands inside the note.
  - Deleting the anchor text leaves an unreferenced note, which the editor
    announces. Undo restores the reference.
  - Copy carries the notes its references name, and paste re-identifies
    colliding note ids.
- **Shared.** `insert_note {anchor, kind, id, body}`, `remove_note`,
  `convert_note`, and `note-kind` as an owned register. Note bodies replicate
  like any container.
- **Rendering.**
  - Editors show the reference marker, then a notes area below the content:
    footnotes, then endnotes, each with back-links. Its keyboard behaviour
    matches the plain-text footnote extension.
  - Print places footnotes at the end of the page that holds their reference
    and endnotes at the document end.
- **Capability.** `supports_rich_notes()`, the descriptor field
  `noteVersion: 1`, and JavaScript `supportsNotes()`.
- **Interchange.**
  - HTML writes `<sup><a role="doc-noteref">`, with a `<section
    role="doc-footnotes">` and a `<section role="doc-endnotes">` that hold the
    rich bodies (`v6-notes` goldens). It imports those sections, the plain-text
    extension's markup, and Word and Google Docs footnote markup.
  - DOCX: `footnotes.xml` and `endnotes.xml` with rich bodies, both ways.
  - ODT: `text:note` with `text:note-class`.
  - EPUB: `epub:type="footnote"` / `"endnote"` asides.
  - Markdown: GFM `[^N]` for footnotes. An endnote or a body that GFM cannot
    hold falls back to HTML with `markdown-feature`.
- **Implementation decisions.**
  - Shared owners store notes at the root and project them into the one
    trailing container, so two writers' concurrent first notes converge on
    one container. A note's block identity is free: clipboard re-keying
    assigns fresh ones.
  - Shared V6 creation accepts a matching Document V2 with existing notes and
    ordinary note and body block IDs. The seed preserves those IDs and all
    references, including dangling references and references inside another
    note. Shared documents derive the trailing container ID from the document
    ID and omit an empty container. When the source already uses the derived
    ID, seeding preserves the canonical notes tree. An emptied note body can
    be reseeded with its sole, exact empty fallback paragraph. Projection
    regenerates that paragraph from the note's block ID. Other reserved IDs
    inside note bodies are refused. Seeding starts with empty Undo history. Reopen
    journals seeded with populated notes using a runtime that supports this path.
  - Copy appends the referenced notes (and the notes their bodies reference)
    in a trailing container of the clipboard record. Local paste renames a
    carried id the target already uses to `<id>-<n>` (the first free `n` from
    2) in the note and every pasted reference, gives the bodies fresh
    identities, and adds them in the paste's own Undo step. Shared paste gives
    each carried note a fresh writer-specific identity and updates its copied
    references. Concurrent pastes of the same clipboard keep separate bodies.
    Inline, grid, flow, gap and whole-document paste publish the referenced
    bodies in the same Undo step as the content. Whole-document replacement
    keeps the destination's existing notes. Restricted editing protects note
    bodies, so pasted references whose bodies cannot be added stay dangling.
    Earlier profiles reject the V6 structured payload without changing the
    destination.
  - The static renderer writes the export's anchors (`fn-note-N`,
    `fn-endnote-N`, `fnref-…-N[-k]`) and lists unreferenced notes apart, as
    the live editor does; its chrome is relabelled with `noteLabels`.
  - Print keeps endnotes and footnotes cited only from the notes area at the
    document end. Footnotes cited in the main flow use the print preview's
    approximate page measurements (`placeRichPrintFootnotes`). The preview
    restores the original notes area after printing.

### 19. Merge fields and template slots

Owner-approved under the 2026-12-07 V6 decision. It covers the
document-utilities gap for templates, merge fields and template slots and
variables. Hosts can supply predefined content through the existing paste path.

- **Merge fields.** A new inline format, `breditor/merge-field`, on an
  immutable unit whose text is exactly the field's display label, as mentions
  are. It has these properties:
  - `breditor/field-name` (required): `[A-Za-z_][A-Za-z0-9_.-]{0,63}`;
  - `breditor/field-label` (required): 1–256 bytes, plain;
  - `breditor/field-default` (optional): 0–1024 bytes, plain.

  Selection snapping, no inheritance and whole-unit Backspace behave as for
  mentions.
- **Template slots.** A root and container flow container,
  `breditor/template-slot`. It has these properties:
  - `breditor/slot-name` (required): a field-name token, unique per document;
  - `breditor/slot-label` (required);
  - `breditor/slot-required` (optional): `true`.

  Its children are the container flow. Slots never nest.
- **Commands.** Each is one Undo step. `insertMergeField(range, name, label,
  default?)`, `setMergeField`, `wrapTemplateSlot(range, name, label,
  required?)`, `setTemplateSlot`, `unwrapTemplateSlot`.
- **Merging is a read, not an edit.**
  - `mergeDocument(values)` returns a new canonical document. Each field
    becomes its value as plain text, or its default. A missing value with no
    default is reported.
  - Each slot becomes its content. An empty required slot is reported.
  - It never changes the editor's document.
  - Field names and values come from the host. Values are plain text and are
    never parsed as markup.
- **Shared.** The commands above, each property an owned register. A merge
  field is one immutable format unit, so concurrent edits cannot split it.
- **Restricted editing.** A host can combine slots with slice 9's editable
  exceptions to lock everything outside the slots.
- **Capability.** `supports_rich_templates()`, the descriptor field
  `templateVersion: 1`, and JavaScript `supportsTemplates()`.
- **Interchange.**
  - HTML: `<span data-merge-field="name" data-default="…">label</span>` and
    `<div data-template-slot="name" data-label="…" data-required>` both ways
    (`v6-templates` goldens).
  - DOCX: `MERGEFIELD name` fields whose cached result is the label, and
    content controls (`w:sdt` with `w:tag`) for slots, both ways.
  - ODT: `text:database-display` / sections with a loss.
  - Markdown: the label with `markdown-feature`.

Implementation decisions:

- **TypeScript first.** `@breditor/experimental-rich-content` `templates.ts` mirrors the field and slot laws (name
  token, label as the mention label law, plain value of at most 1024 bytes), groups whole field units (consecutive
  runs of one literal that are whole copies of its label, as mentions), and carries `mergeRichTemplate`, the read
  behind `mergeDocument`. Merging keeps a unit's first-piece styles on its value, reports each missing field once by
  name and each empty required slot, unwraps every slot, and never changes its input. Host values are checked
  against the value law and never parsed as markup.
- **Interchange.** `@breditor/interchange` `templates.ts` is an identical copy of the laws (a parity test compares
  them). HTML export writes `<span data-merge-field="name" data-default="…">` around the label's styled pieces and
  `<div data-template-slot="name" data-label="…" data-required>` around the slot's flow. Import recognizes exactly
  that span (its text must be a label that HTML white space processing cannot change) and that `div` for an owner
  reporting `supportsTemplates()`; an inner slot `div` converts as ordinary markup, since slots never nest. Older
  owners import the label and content as ordinary text. Markdown writes each label and each slot's content as
  ordinary text with one `markdown-feature` notice.
- **Rust.** `rich_content/templates.rs` holds the laws (`RichMergeField`, the name, label
  and value laws, the slot value law). The field joins the atomic units of `mention.rs` (snapping, no inheritance,
  whole-unit deletion, the complete-tree whole-copy law, search protection). The profile admits the slot wherever a
  quote is (so a note body too); validation checks the slot value law, unique names (domain `template-slot`) and no
  slot ancestor. Commands: `insert_merge_field` and `set_merge_field` replace a snapped range (set needs the range to
  cover only field text), `wrap_template_slot` refuses a used name, a range inside a slot or holding one,
  `set_template_slot` keeps the slot's own name, `unwrap_template_slot`; each is one history group.
  `supports_rich_templates()`, the descriptor `templateVersion: 1`, Wasm `templateVersion()`, the flow parent
  `templateSlot`, and JavaScript `supportsTemplates()` (local and shared). The Rust HTML exporter writes the span and
  `div`; Rust Markdown strips them with one notice per field run and slot (`v6-templates` goldens).
- **Shared.** The five commands are snake-case batch commands. Fields are planned by the local owner and lowered to
  `ReplaceTextRange`, as inline math is. A slot is born around retained placements and unwrapped one layer at a time;
  its name, label and required flag are three owned registers. The projection repairs concurrency: a field stretch
  that is not whole copies shows as plain text (with mentions), and a slot inside another slot or reusing an earlier
  slot's name (document pre-order) shows as its content.
- **DOCX and ODT.** DOCX writes a `MERGEFIELD name` complex field over the label (a default is lost) and a block
  content control per slot (alias = label, tag = name with ` required` for a required slot), and imports both back
  (Word's `w:fldSimple` too). ODT exports a `text:database-display` per field and a named `text:section` per slot
  (label and required flag lost); ODT has no import. Details: [RICH_INTERCHANGE.md](RICH_INTERCHANGE.md).
- **Static rendering.** `renderStaticDocument` and `BreditorStaticDocument` accept V6 templates. Each merge field
  displays its escaped label with the original inline styling. A template slot renders its body in a labelled
  group and exposes its required flag as a data attribute. The preview omits stored default values. Use the HTML
  interchange exporter when the exported content needs to retain the template metadata.
- **Stock authoring.** Local and shared V6 toolbars offer Merge field, Template
  slot and Remove template slot with the shipped locale catalogs. Use Merge
  field at a caret or over a text range to insert a field. Select one field
  chip to edit its name, label and missing-value behavior. Shift and the arrow
  toward a field select it from either side. A field can explicitly use an
  empty default. Use Template slot over sibling blocks
  to wrap them, or inside a slot to change its name, label or required flag.
  Remove template slot unwraps it and retains its content. The native owner
  applies each operation as one history step. Shared edits and Undo are
  visible to the other writer. Chromium, Firefox and WebKit cover both stock
  toolbar paths.
- **Starter templates.** Local and shared mounted editors accept an opt-in
  `starterTemplates` catalog of labelled native flow clipboard records. The
  Insert template form admits the receiving schema, then uses ordinary paste
  at the current selection with fresh identities and one Undo step. The
  durable document contains the copied content. The catalog stays host-owned.
  See [Starter templates](../packages/breditor-editor/README.md#starter-templates).

### 20. Cross-references

Owner-approved under the 2026-12-07 V6 decision. It covers the
document-utilities gap for cross-reference fields, and its acceptance item
"behaviour when referenced content is moved or removed".

- **Stored form.** A new inline format, `breditor/cross-reference`, on an
  immutable unit. It has three required properties:
  - `breditor/xref-target`: one of `bookmark:<name>`, `heading:<block-id>`,
    `note:<note-id>` (slice 18), `caption:<table-or-image-id>`;
  - `breditor/xref-display`: 1 is the target text, 2 its number (heading,
    note or caption ordinal), 3 its page, 4 "above" or "below";
  - `breditor/xref-cached`: the last computed display text, plain, at most
    1024 bytes.

  The unit's text is exactly the cached value.
- **Moved or removed targets.**
  - Targets are identities, so a moved target stays linked and only its
    displayed value changes.
  - Editors render the live value, and a stale cached value is marked.
  - `updateCrossReferences()` rewrites every stale cached value in one Undo
    step. Export runs the same update first.
  - A removed target leaves a dangling reference. It renders "Reference
    missing", is reported by a document read, `crossReferenceIssues()`, and
    exports its cached text with `cross-reference-dangling`.
  - Renaming a bookmark retargets references in the same group, as links
    already are.
- **Commands.** `insertCrossReference(range, target, display)`,
  `setCrossReference`, `updateCrossReferences`. Shared mirrors them, with the
  update as one writer group that touches only stale units.
- **Capability.** `supports_rich_cross_references()`, the descriptor field
  `crossReferenceVersion: 1`, and JavaScript `supportsCrossReferences()`.
- **Interchange.**
  - HTML: `<a href="#…" data-xref="…" data-xref-display="…">cached</a>` both
    ways (`v6-cross-references` goldens).
  - DOCX: `REF`, `NOTEREF` and `PAGEREF` fields with `\h`, whose cached result
    is the value, both ways.
  - ODT: `text:bookmark-ref` / `text:note-ref`.
  - Markdown: a `#` link with `markdown-feature`.

#### Local heading references

Open `@breditor/editor` with `richLanguage: 6` and
`profileBootstrapJson: headingCrossReferenceProfileBootstrapJsonV6`. The bootstrap
sets `crossReferences: "headings-v1"` in the existing local bootstrap format 11.
The profile descriptor reports `crossReferenceVersion: 1`, and the mounted editor
reports `supportsCrossReferences()`. Use the same profile to reopen checkpoints.
Stock V6 retains its fingerprint, including the shared V6 model-16/journal-17
reader, and each profile refuses the other's checkpoints.

The **Cross-reference** control inserts a whole field for a heading. Select an
existing field to change its target or display. Heading numbers count headings
in document order starting at one. Heading text takes up to 1024 UTF-8 bytes of
plain text, excluding reference fields in the heading itself. Empty headings use
“Untitled heading”. A field tracks the stable heading identity when the heading
moves or its text changes. The editor highlights a stale cached value and shows
“Reference missing” when the identity is absent. `crossReferenceIssues()` returns
stale or missing fields from the current mounted document. **Update cross-references**
refreshes all live stale caches in one Undo step and retains missing fields' caches.

HTML export links fields and headings in the main document and in emitted
footnotes and endnotes. It writes the heading identity in `data-xref` and the
display mode in `data-xref-display`. It uses current heading text or the heading's
number in native document order, which includes headings in omitted notes.
References to absent or omitted headings keep their cached text and report
`removed-content`. The `cross-reference-dangling` code in the design would
require a separately versioned result.

Opt-in HTML import binds a field when the anchor resolves to a unique marked
heading that survives conversion. Ambiguous or missing targets keep their text.
Pasting the converted document gives each heading a fresh identity and retargets
its references in the same Undo step. An imported number can become stale when
the HTML omits earlier headings. **Update cross-references** refreshes that cache.

Markdown export uses ordinary fragment links and heading IDs in the Markdown
HTML fallback. It writes the current heading text or native ordinal in the main
flow and in emitted notes. An absent or omitted target keeps its cached label
and reports `removed-content`. A `markdown-feature` notice records the downgrade
from a saved field. Markdown import handles the output as ordinary markup.

DOCX export writes a Word text `REF` field with the current heading label and
a bookmark around the heading. It supports references across the body and
emitted notes. A number reference exports as the native heading ordinal in
static text, a `w:hyperlink w:anchor` to the heading's bookmark, with a
`removed-content` notice (owner decision 2026-12-22). A `REF \n` field would
show the heading paragraph's list number when Word updates fields, and exported
headings are not list-numbered: Word 16.118 updated it to `0`. A missing or
omitted target keeps its cached label. An opted-in DOCX import restores a text
field, or a Word-authored `\n` number field, when its
bookmark is unique, covers a whole heading and survives conversion. A number
result must be a positive decimal without leading zeros. Word's other REF
switches keep their cached results with a `field` notice.

After building `@breditor/interchange`, run
`node scripts/check-libreoffice-heading-references.mjs docx` with LibreOffice and
Java available. The probe edits a bookmarked heading inside a private Writer
profile, refreshes its field, and verifies it after reopening and re-import.

ODT export writes a text `text:bookmark-ref` field and a paired bookmark around
the target heading, including targets in emitted notes. The field cache shows
the current heading text. A number reference is the native heading ordinal as
static text linked to the heading's bookmark, with a `removed-content` notice
(owner decision 2026-12-22): a `text:reference-format="number"` field shows the
outline number, and exported headings have none, so Writer refreshed it to
empty text. Breditor has
no ODT importer, so ODT fields do not import back. Absent or omitted
targets keep their cached labels. Pass `odt` to the Writer probe to verify that
the field refreshes after a heading edit and survives reopening the saved ODT.
For either format, `note` as the second argument uses a heading inside an
emitted footnote.
[ODF 1.3 schema, section 7.7.6](https://docs.oasis-open.org/office/OpenDocument/v1.3/os/part3-schema/OpenDocument-v1.3-os-part3-schema.html).

Office number fields derive their values from paragraph numbering. Breditor
ordinals use native heading order, which can include omitted note headings, so
DOCX and ODT write heading and bookmark numbers as static text rather than
number fields, and exported headings gain no list numbering.

#### Shared heading references

Shared configuration format 6 accepts the same opt-in,
`crossReferences: "headings-v1"`, and `@breditor/editor` exports it as
`headingCrossReferenceSharedProfileConfigurationV6`. The profile keeps causal model 16
and journal 17. Its schema fingerprint is the local opt-in profile's, so a
stock V6 room, frame or journal never admits it, and the reverse. The profile
and owner descriptors report `crossReferenceVersion: 1`, and the owner reports
`cross_reference_version() === "1"`.

- `insert_cross_reference {anchor, focus, target, display}` and
  `set_cross_reference` (same record) take the stored target
  (`heading:<block-id>`) and display code (1 text, 2 number). The local
  session plans each one over the current projection, with the same laws,
  refusals and inherited styles. The result is lowered to the
  source-preserving range replacement that merge fields use.
- `update_cross_references {}` reads the local refresh plan
  (`stale_cross_references`) and rewrites only the stale units, later units
  first, in one writer group. With nothing stale it authors no history step.
  Missing targets keep their caches.
- Each command is one writer-local Undo step and replays exactly from the
  journal. Suggestion read sets treat all three as document-wide reads,
  because they read their targets.
- A concurrent edit that splits a unit projects that stretch as plain text,
  as merge fields do. Two writers refreshing the same unit at once can leave
  two whole adjacent units with the same live value. Both stay valid
  references, and the projection never keeps a partial unit.
- The stock shared toolbar runs the same Cross-reference and
  Update cross-references forms as the local toolbar. Shift+Arrow selects a
  whole unit, and the editor renders live values, stale marks and
  "Reference missing" as the local editor does. Shared sessions add
  `supportsCrossReferences()` and `crossReferenceIssues()`.

#### Every target and display (`targets-v1`)

Open a local editor with `profileBootstrapJson: crossReferenceProfileBootstrapJsonV6`,
or a shared editor with `configuration: crossReferenceSharedProfileConfigurationV6`.
Both set `crossReferences: "targets-v1"`. The grammar admits display codes 1–4 and
has its own schema fingerprint, so stock V6, `headings-v1` and `targets-v1`
documents, rooms and journals never admit one another. Descriptors report
`crossReferenceVersion: 2`, and local and shared owners report
`crossReferenceVersion() === 2`. `headings-v1` is unchanged: its validator still
refuses any target other than `heading:`.

Targets resolve over one reading order: a pre-order walk of every element,
including the trailing notes container.

| Target | Text | Number |
| --- | --- | --- |
| `heading:<block-id>` | The heading's own text (as before) | The heading ordinal |
| `bookmark:<name>` | A block bookmark: the text of its block and descendants, one space between blocks. An inline anchor: the text of its first stretch | The ordinal of the bookmarked heading, or of the nearest heading before it; no number before the first heading |
| `note:<note-id>` | The note body's text | The derived footnote or endnote number; no number when unreferenced |
| `caption:<block-id>` | The caption paragraph's text, for a table's or image's block identity | The ordinal among captioned tables, or among captioned images |

Labels follow the heading-label rules: up to 1024 UTF-8 bytes of plain text,
excluding reference fields, with "Untitled bookmark", "Untitled note" or
"Untitled caption" when empty.

- **Page (3).** Breditor does not measure pages, so the live value is always the
  cached value, and a page reference is never stale. A new page reference
  stores `?`. This is a documented limitation; exporters keep the cached text.
- **Above or below (4).** The value is "above" when the target's position is at
  or before the reference's block in reading order, otherwise "below". A
  block-level target uses its block's position. An inline anchor uses its
  block's position. A note uses the block of its first reference, or the note
  itself when unreferenced. A caption uses its table or image block.

The commands are unchanged. Locally, `insertCrossReference` and
`setCrossReference` take `{selection, target, display}`, where `target` is the
stored `kind:identity` and `display` is `text`, `ordinal`, `page` or
`relative`. The older `{selection, heading, display}` form still works. The
shared commands take the same stored target and display codes 1–4. Inserting
refuses an absent target, a display the target has no value for, and the
narrower grammar's other targets and displays. Pasting a copy that carries a
heading, table or image retargets that copy's heading and caption references
in the same Undo step, as headings already were.

With version 2, the stock local and shared toolbars show a
**Cross-reference** form (`cross-reference-target`). Its Target field lists
headings, bookmarks, notes and captions in reading order, and its Show field
offers Text, Number, Page and Above or below. Each target choice keeps its
English `label` ("Heading 2: Method") and names a catalog template
(`crossReferenceTargetHeading`, `…Bookmark`, `…BookmarkUnnumbered`, `…Note`,
`…NoteUnnumbered`, `…Caption`, with `{number}` and `{label}`). The toolbar shows
the template text, so the shipped de, fr, es, uk and ar catalogs translate the
kind names; a host catalog without the keys shows English. A reading option
with `text` (`RichToolbarChoice`) is the general mechanism.
`crossReferenceIssues()` adds the stored `target` to each issue.

##### Interchange for every target

A heading's text and number are refreshed on export, as before. Every other
target, and the page and relative displays of any target, write the stored
cached value. A target that the export does not write keeps its cached text and
reports `removed-content`.

| Format | Heading | Bookmark | Note | Caption |
| --- | --- | --- | --- | --- |
| HTML link | `#xref-…`, `#toc-…` or `#bm-…` | `#bm-<name>` (block or inline anchor, with bookmarks) | `#fn-note-N` / `#fn-endnote-N` | `#xref-<block-id>` on the `<table>`, `<figure>` or the alt-text `<p>` |
| DOCX field | text `REF \h`; number as static text linked by `w:anchor` | `REF <name>` with the same switches; number as static text linked to the bookmark | number `NOTEREF \h`, relative `REF \p \h` of the bookmark around its mark | text `REF \h`, number `REF \h` of the bookmark around its `SEQ` field |
| ODT field | `text:bookmark-ref`; number as static text in a `text:a` link | `text:bookmark-ref`, `text:ref-name` = the name; number as static text in a `text:a` link | number `text:note-ref`, format `text` = the citation; relative `text:bookmark-ref` of a bookmark before the citation | `text:bookmark-ref`, number `text:sequence-ref` (format `value`) |

- **HTML.** Every field is `<a href="#…" data-xref="kind:identity"
  data-xref-display="1–4">`. A captioned table or image a field links carries
  `id="xref-<block-id>" data-breditor-xref-caption="<block-id>"`. The goldens
  `v6-cross-reference-targets` (`v6-xref-targets` profile) keep the Rust and
  TypeScript exporters byte-identical. Import binds a field when the owner
  reports `supportsCrossReferenceTargets()` and its fragment still names the
  target after conversion: a heading or caption by its marked block, a bookmark
  by the imported bookmark of the same name, and a note by the section item its
  fragment names (the imported note id). A `headings-v1` owner keeps importing
  heading text and numbers only.
- **Markdown** stays a `#` fragment link inside the HTML fallback, with a
  `markdown-feature` notice. Bookmarked and captioned target blocks are written
  as HTML so their ids exist. A footnote written as a GFM definition has no
  stable fragment, so a reference to it keeps its cached text.
- **DOCX.** Page displays are `PAGEREF <bookmark> \h` and relative displays are
  `REF … \p \h`, for notes too (Word updates a `NOTEREF \p` to the number and
  the direction, "1 above"). The cached result is the stored value. Headings and captions get a private `_BreditorXref` bookmark around the
  heading or caption paragraph; a note gets one around its Word reference mark;
  a bookmark target names the written bookmark when Word can name it (letters,
  digits and `_`, at most 40). Import binds `REF`,
  `PAGEREF` and `NOTEREF` (and a `REF \p` of a note's mark) back with
  `supportsCrossReferenceTargets()`: a kept
  visible bookmark is a bookmark target, a whole-paragraph range a heading or a
  caption that conversion attaches to a table or image, and a range around one
  note reference a note. Other fields keep their result text with `field`.
- **Caption numbers** are Word `SEQ` and ODF `text:sequence` fields. Breditor
  shows no caption number, so a label is numbered only when the document has a
  number reference to one of its captions: then every caption of that label
  starts with `Table ` (images: `Figure `), the sequence field with the ordinal
  as its cached result, and `: `. DOCX writes `SEQ Table \* ARABIC` and a number
  reference `REF <bookmark> \h` of a private bookmark around exactly that field,
  as Word's caption references do; the caption-text bookmark covers only the
  text after the prefix. ODT writes `text:sequence` and `text:sequence-ref`
  (format `value`). When Word or Writer would count the label's captions in
  another order than Breditor (a caption in a note, or a nested table whose
  caption is placed before its parent's), the label is not numbered and the
  reference keeps its cached text (`removed-content`). DOCX import removes
  `<Label> <number><separator>` from a caption paragraph that conversion
  attaches to a matching table or image, and binds a `REF`, `REF \p` or
  `PAGEREF` of the bookmark around that `SEQ` field as the caption's number,
  direction or page. Any other shape keeps the result as text with `field`.
- **A note's body text** has no Office field. Word's note cross-references
  offer the number, the page and above or below, and ODF `text:note-ref` refers
  to the citation, so the reference keeps its cached text
  (`removed-content`) rather than an invented field.
- **ODT** (export only) uses `text:reference-format` `text`, `number`, `page` or
  `direction`. A note's number uses `text:note-ref` to its written `text:note`;
  its above or below is a `direction` `text:bookmark-ref` of a point bookmark
  just before the citation, because Writer measures a `text:note-ref` direction
  from the note body at the page foot. A block bookmark that a field names is a
  `text:bookmark-start`/`text:bookmark-end` range around the paragraph, so
  Writer can refresh its text (a point bookmark refreshed to empty text). Inline
  anchors have no ODT bookmark, so they are not ODT targets.
- **Live Office checks** (`scripts/check-office-cross-references.mjs`) export
  one fixture of every target kind and display, let LibreOffice Writer (DOCX
  and ODT) and Microsoft Word for Mac (DOCX) update every field, and compare
  the results and caption numbers with Breditor's values. Heading and bookmark
  numbers are static linked text, so both applications keep Breditor's number.

A caption's identity is the table's or image's block identity, not a caption
key; the owner accepted this for V1 on 2026-12-22. Moving a caption to another
table therefore retargets its references.

### 21. Whiteboards

Approved by the coordinator on 2026-12-11 under the owner's V6 decision (no
scope cutting). It covers widgets-and-embeds / `whiteboards`: a board with
sticky notes, shapes, text, arrows and pen strokes that are moved and
edited, panned and zoomed, undone and redone, reopened, and exported.
Implementation:

- **21A** — the value law in Rust and TypeScript, local V6 grammar
  admission, the capability, the SVG/HTML/Markdown
  exporters with `v6-whiteboard` goldens, static rendering, and a read-only
  board figure (node-selectable, deletable as a block).
- **21B local** — the V6 Wasm owner reports `supportsWhiteboards()` when
  native editing is available. The Whiteboard toolbar control and drawing
  surface dispatch guarded Rust commands. Pan, zoom and object selection
  stay in the browser. Native HTML import and clipboard paste refresh block
  and object identities and remap arrow attachments. Browser cases cover
  creating and editing boards, exact Undo/Redo and reopen, read-only
  rendering, attachment repair, paste and the drawing surface's accessible
  controls.
- **21B shared** — the shared V6 Wasm owner reports `whiteboardVersion: 1`
  and the stock toolbar and drawing surface dispatch guarded shared commands.
  A peer can edit its board while offline and merge changes later. Read-only
  peers render the merged board, and rooms reopen with their exact local
  journal and selective history. The installed SDK browser check covers two
  writers in Chromium, Firefox and WebKit. The installed interchange check
  reopens a peer's journal, confirms DOCX and ODT captions, object lists
  and the host image hook, and verifies identical inline SVG in EPUB.
- **21B presence** — peer object-selection presence. A writer's board
  selection travels as a separate optional sidecar,
  `breditor/shared-whiteboard-presence` version 1, beside its unchanged
  presence frame. The sidecar carries the room binding, the writer, the board
  block id and at most 256 object ids. A capture keeps the most recently
  selected ids, and the packet is at most 16 KiB.
  - **Validation.** Rust checks the binding and the writer, as for other
    presence. Malformed, unknown, deleted and duplicate ids, and ids past the
    256th, are dropped. The receiver resolves the sidecar again after each
    content change. Objects that have not arrived yet appear later, and a
    deleted object or board clears.
  - **Wire.** Original and document presence frames keep their exact bytes,
    so no presence version changes. `SharedPresence.receive` takes the
    sidecar as an optional fifth argument. The relay carries it as an
    optional `whiteboard` field of `presence` and `documentPresence`
    requests and peer snapshots. It omits the field when absent, and older
    clients ignore it. An older relay refuses the unknown request field, so
    the client drops the sidecar for that connection and keeps its caret
    presence.
  - **Rendering.** `SharedPresenceOverlay` draws a 2px outline in the peer's
    presence color around each held object. The outline sits in the
    pointer-transparent, `aria-hidden` layer, so it never blocks editing.
    Holding is not a lock: every writer's commands stay admitted. Outlines
    clear when the writer deselects, leaves or expires, or when the objects
    are deleted. As with text presence, they show on live and read-only
    boards, but never in static rendering.
  - **Accessibility.** `SharedPresenceRoster` lists a writer holding objects
    as selecting in the board's title, for example
    `Ada is selecting in Release board`.

- **Stored form.** A new block, `breditor/whiteboard`, at root and in
  container flows (not in table cells, list items or other boards). Its
  children are only `breditor/whiteboard-object` elements. Child order is
  creation order and carries no meaning: stacking is a property.
  - Board properties: `breditor/block-id`; `breditor/title` (required, 1–256
    bytes, plain), the board's accessible name and figure caption; and
    `breditor/board-height` (required, 120–4096), the height in CSS pixels of
    its frame in the flow. Width follows the flow.
  - Object properties shared by every kind:
    - `breditor/block-id` (required): the object's block identity, as for
      every other block. History, selective Undo and the shared replica key
      objects by it. Import gives each object a fresh one;
    - `breditor/object-id` (required): `[a-z0-9][a-z0-9-]{0,31}`, unique in
      the board. The editor uses 32 lowercase hexadecimal characters from
      a fresh UUID when adding an object. Arrows attach to this name;
    - `breditor/object-kind` (required): `sticky`, `shape`, `text`, `arrow`
      or `stroke`;
    - `breditor/z` (required): a fractional stacking key,
      `[0-9a-z]{1,32}`. Higher draws later; equal keys draw in object-id
      order;
    - `breditor/color` (optional): a palette token (`yellow`, `orange`,
      `red`, `pink`, `purple`, `blue`, `teal`, `green`, `gray`, `black`).
      Never a CSS value: each token maps to theme variables with a contrast
      floor (3:1 for strokes and borders, 4.5:1 for text on its fill).
  - Boxed kinds (`sticky`, `shape`, `text`):
    - `breditor/geometry` (required): `[x, y, width, height, rotation]`,
      integers. x and y are in −1 000 000…1 000 000 board units; width and
      height in 8…20 000; rotation in degrees, 0…359;
    - `breditor/shape` (shape only, required): `rectangle`, `rounded`,
      `ellipse`, `diamond`, `triangle`;
    - text: the object's children are plain text runs (no formats, line
      breaks allowed), at most 4096 bytes. A shape's text is its label.
  - Arrows:
    - `breditor/arrow-start` and `breditor/arrow-end` (required): each
      `{x, y}` or `{x, y, object, anchor}`. `object` is an object id in the
      same board that is not an arrow; `anchor` is `center`, `top`, `right`,
      `bottom` or `left`. x and y are always present: the free point, or the
      last computed attached point (the fallback when the target is gone);
    - `breditor/arrow-head` (optional): `end` (default), `both` or `none`;
    - `breditor/line` (optional): `solid` (default) or `dashed`;
    - text children are its label, as for boxed kinds, at most 256 bytes.
  - Pen strokes:
    - `breditor/geometry`: `[x, y]`, the stroke's origin;
    - `breditor/path` (required): `[dx0, dy0, dx1, dy1, …]`, integer points
      relative to the origin, each in −20 000…20 000, 2–4096 points. Moving
      a stroke changes only its origin. Strokes are not resized or edited
      point by point; erasing deletes the whole stroke;
    - `breditor/stroke-width` (optional): 1–32, default 3;
    - `breditor/label` (optional): 1–256 bytes, plain, its text
      alternative.
  - Pan and zoom are view state of each editor, never stored. Saved object
    positions never change because of them.
- **Limits.** A board holds at most 2000 objects and 100 000 stroke points
  in all. A document holds at most 64 boards. Every bound is checked at
  admission (local, shared and import), so a refused board never reaches
  the document. A patch that would exceed a bound is refused whole.
- **Commands.** Each is a guarded native patch with an exact inverse and
  makes one Undo step, so Undo and Redo rebuild the exact earlier board.
  - `insertWhiteboard(position, title, height)`, `setWhiteboard(block,
    {title?, height?})`, `deleteWhiteboard(block)`.
  - The **Whiteboard** toolbar control inserts a board after the selected
    block (title, height defaulting to 480) or, on a node-selected board,
    edits its title and height; drawing happens on the board itself.
  - `addWhiteboardObjects(block, objects)`: one or more new objects, ids
    chosen by the caller; a duplicate id is refused.
  - Paste and duplicate refresh both identities of every copied object (a
    new `block-id` and a new `object-id`). Arrow endpoints attached to an
    object in the copied set are remapped to its new `object-id`; endpoints
    attached outside the set keep their target if it is in the destination
    board, and otherwise become free at their cached point.
  - `updateWhiteboardObjects(block, patches)`: a list of
    `{object, geometry?, z?, color?, shape?, arrowStart?, arrowEnd?,
    arrowHead?, line?, strokeWidth?, label?}`. One drag of a multi-object
    selection is one command, committed on pointer release (the frames in
    between are view-only previews). When an attached target moves, the
    same command refreshes the cached points of arrows attached to it.
  - `deleteWhiteboardObjects(block, ids)`: arrows attached to a deleted
    object stay. Their endpoint keeps its cached point and drops `object`
    and `anchor` in the same command, so Undo restores the attachment.
  - The local board's text editor commits `setWhiteboardObjectText` as one
    plain-text edit. Shared object text uses the same per-character
    convergence as captions.
  - Stacking: `bringForward`, `sendBackward`, `bringToFront` and
    `sendToBack` are `updateWhiteboardObjects` with new `z` keys chosen
    between neighbours. When the key needed would pass 32 characters, the
    same command rewrites every key of the board to evenly spaced short
    keys, keeping the order (still one Undo step).
- **Shared.**
  - Every object property above is its own owned register (last writer
    wins per field, with selective Undo per writer). Two writers can move
    and recolor one sticky at once and both changes stay. Geometry is one
    register, so a concurrent move and resize never tears into an
    impossible box.
  - Object text merges per character, as any text does.
  - Adding objects inserts elements into the board's children; concurrent
    adds both survive.
  - A delete beats a concurrent update of the same object. A concurrent
    arrow attachment to a deleted object projects as the free cached point
    (never a dangling reference), and the attachment returns if the delete
    is undone.
  - Equal `z` keys from concurrent writers draw in object-id order, the
    same in every replica. When concurrent edits exceed the board, object or
    stroke-point limits, the projection retains admissible placements in
    replica order. It also resolves duplicate object names in that order.
    Hidden entries remain in history. Deleting a visible entry or undoing an
    edit can make space for them to return. An explicit text replacement edits
    the full known character sequence, including any hidden suffix.
    Merged text that exceeds the byte limit projects through the last full
    Unicode scalar within that limit.
  - The commands mirror the local ones as `insert_whiteboard`,
    `set_whiteboard`, `delete_whiteboard`, `add_whiteboard_objects`,
    `update_whiteboard_objects`, `delete_whiteboard_objects` and
    `set_whiteboard_object_text`. Owned fields are `property:breditor/<name>`
    of each object. The relay needs no change beyond its V6 rooms.
  - Each writer's selection inside a board is presence: other writers see a
    colored outline on the objects it holds, never a lock (21B presence
    above).
- **Rendering and editing.**
  - The board is an SVG built with `createElementNS`. Only a fixed set of
    elements and attributes is written; text goes in through
    `textContent`; colors come from tokens through CSS variables. There is
    no `href`, no `url()` except a same-SVG `#` clip path, and no
    `foreignObject`, script or event attribute. The static renderer writes
    the same SVG.
  - Tools: select, sticky, shape, text, arrow, pen and eraser. Pointer, pen
    and touch use pointer events with `touch-action: none` inside the board
    frame only; pinch zoom and two-finger pan are view-only. Zoom is
    10%–400%. Snap to an 8-unit grid is optional; Alt suspends it.
- **Accessibility.**
  - The board is a `figure` with the title as its caption. Its drawing
    area is the focusable `role="group"` with
    `aria-roledescription="whiteboard"`, labelled by the caption, and
    points at the selected object with `aria-activedescendant`.
  - Every object is reachable without a pointer. Tab enters the board and
    leaves it. With nothing selected, an arrow key selects the first object
    in reading order (top to bottom, then left to right); N and Shift+N (or
    Page Down and Page Up) move the selection through that order.
  - Each object is announced by kind, text or label, color, position and
    attachments ("Arrow from Idea to Plan").
  - Keyboard commands are one Undo step each:
    - an arrow key moves the selection 8 units, Shift+arrow 64 units;
    - Alt+arrow resizes;
    - Enter edits text (Ctrl+Enter or leaving the field commits it, Escape
      cancels it), Escape clears the selection;
    - Delete deletes;
    - `[` and `]` move one step back or forward, Shift+`[` and Shift+`]` to
      the back or front;
    - `+`, `-` and `0` zoom and reset;
    - the tools have toolbar buttons that place a new object at the view
      center.
  - A form connects an arrow between two objects chosen from a list, so
    attachments never need dragging.
  - A stroke without a label is announced as "Drawing" with its bounds.
  - Remote changes to the selected object are announced politely.
  - Motion respects `prefers-reduced-motion`, and outlines meet the
    focus-appearance rules of the editor.
- **SVG export.**
  - `exportWhiteboardSvg(block)` (JavaScript and Rust) writes a standalone,
    deterministic SVG 1.1 document:
    - `viewBox` is the objects' bounds plus a 32-unit margin;
    - a `title` is the board title, and a `desc` lists the objects in
      reading order;
    - one `g` per object in stacking order, with fixed attributes and
      `data-breditor-object` attributes that round trip;
    - text as `text`/`tspan` at the stored line breaks (no automatic wrap:
      long lines are clipped to the box with `clip-path`, reported as
      `whiteboard-text-wrap`);
    - resolved palette colors (light theme), generic font families;
    - no scripts, external references or embedded fonts.
  - Byte-identical in TypeScript and Rust (`v6-whiteboard` goldens).
- **Capability.** `supports_rich_whiteboards()`, the descriptor field
  `whiteboardVersion: 1`, and JavaScript `supportsWhiteboards()`. V1–V5
  owners refuse the commands and report boards as losses.
- **Interchange.**
  - HTML: `<figure data-breditor-whiteboard data-board-height="…">` holding
    the inline SVG and a `figcaption` with the title, both ways; import
    reads only this form back into a board, with its objects in stacking
    order (child order carries no meaning). Any other SVG stays foreign
    markup under today's rules.
  - Markdown: the same HTML block with `markdown-feature`.
  - EPUB: the inline SVG, with no loss.
  - DOCX and ODT: the title as a caption, then the object texts as a list
    in reading order, with `whiteboard-drawing`. A host can pass an
    `exportWhiteboardImage(svg)` hook that returns PNG, JPEG or GIF bytes
    (or, in the `…WithImages` exports, a promise of them), which is then
    placed as a picture above the list (Office SVG needs a PNG fallback,
    and Breditor ships no rasterizer).
  - The board never imports from DOCX or ODT.
- **Recovery and persistence.** A board is ordinary document content: the
  journal, the offline recovery limits and the session store need no new
  rule. Reopening restores geometry, stacking, text and attachments
  exactly.
- **Tests (in the build PR).**
  - Rust admission and command tests, including every bound and refusal.
  - Shared convergence tests: concurrent move and recolor, move and delete,
    attach and delete, equal `z` keys, selective Undo.
  - `v6-whiteboard` goldens for HTML and SVG.
  - Static parity.
  - Playwright in Chromium, Firefox and WebKit, local and shared: the
    catalog scenario (create, move, edit, pan and zoom, Undo/Redo, reopen,
    export), the keyboard-only path, and axe on the board.

## Delivery

One PR per slice, or per small coherent pair. Each PR includes:

- the Rust core rules and actions with tests;
- the Wasm transport;
- the shared commands and fields, and the relay where touched;
- the TypeScript controls and rendering, with static parity;
- interchange in TypeScript, with the native Rust exporter and a golden;
- Playwright specs for local editing (Chromium, Firefox and WebKit) and shared
  editing;
- documentation and a CHANGELOG entry;
- the ledger row.

The first implementation PR adds the local V6 language (Rust, Wasm bootstrap
format 11, the JavaScript factories, `richLanguage: 6` local openings and
persistence) with slices 1 and 2 locally and in interchange. The second adds
shared V6 (configuration format 6, model 16, journal 17, relay rooms) with the
shared commands and fields of slices 1 and 2.

### Implemented layers

| Layer | Selector |
| --- | --- |
| Rust | `CompiledSchema::try_compile_rich_content_profile_v6`, `supports_rich_list_markers()` (slices 1–2); `RichBulletStyle`, `RichListNumberStyle::DecimalLeadingZero` (`ALL_V6`, `admit`), `RichListNumbering::legal`, `RichListNumberingPatch::try_with_legal`, `read_bullet_style`, `read_item_value`, `displayed_ordinals`; actions `SetBulletStyle`, `SetListItemValue` |
| Wasm | `fromBootstrapJsonV6` / `fromStandardBootstrapJsonV6` (format 11); descriptor `richLanguageVersion: 6`, `linkPolicyVersion: 2`, `listMarkerVersion: 1`; owner `listMarkerVersion()`; commands `setBulletStyle`, `setListItemValue`, `setListNumbering {style:"decimal-leading-zero", legal}`. V1–V5 refuse them with `breditor_rich.list_numbering_intent` |
| JavaScript | `compileRichProfileV6`, `compileStandardRichProfileV6`, `createRichToolbarV6` (adds **Bullet style**, **Item number**, **Multi-level numbers**), `supportsListMarkers()`; `@breditor/editor`: `richLanguage: 6`, `createLocalProfileV6`, `profileBootstrapJsonV6`; `RichDocumentSessionStore.open(name,{richLanguage:6,schemaFingerprint})` |
| Interchange | owners reporting `supportsListMarkers()` keep the slice 1–2 values in HTML, Markdown and DOCX; the native Rust exporter writes the same HTML (`v6-list-markers` golden) |
| Tests | Rust `crates/breditor-core/tests/rich_list_markers_v6.rs`, the V6 profile unit test, `crates/breditor-wasm/tests/rich_language_v6.rs`; vitest `list_markers_v6.test.ts` (rich-content, interchange); Playwright `experiments/rich-browser/list-markers-v6.spec.mjs` (Chromium, Firefox, WebKit) |
| Shared | `SharedRichProfile::from_schema_v6` / `from_configuration_json_v6` / `from_standard_configuration_json_v6` (configuration format 6, causal model 16, journal 17; descriptor `listMarkerVersion: 1`); commands `set_bullet_style`, `set_list_item_value` and `set_list_numbering {set:"decimal-leading-zero", legal}` (the `legal` field is omitted from the wire form when absent, so V4/V5 journals stay byte-exact); owned fields `property:breditor/bullet-style`, `property:breditor/list-item-value`, `property:breditor/list-legal`, hidden (never lost) by projection after a concurrent kind change; Wasm `list_marker_version()`; JavaScript `compileRichSharedProfileV6`, `compileStandardRichSharedProfileV6`, `createRichSharedToolbarV6`, `SharedRichEditor.supportsListMarkers()`, `setBulletStyle`, `setListItemValue`, `setListNumbering {legal}`; `@breditor/editor/collaboration` `richLanguage: 6`, `createRichSharedProfileV6`, `richSharedProfileConfigurationV6` |
| Relay | `Room::create_language_v6` / `create_standard_language_v6`, the durable `SeedLanguageV6` tag, atomic transport `LanguageV6`, document server `languageVersion: 6`, `init-v6` / `init-standard-v6` |
| Shared tests | Rust `crates/breditor-collaboration/tests/shared_v6_list_markers.rs`, `experiments/relay/tests/language_v6_room.rs`; vitest `shared_v6_list_markers.test.ts`, `shared_language_v6_contract.test.ts` (editor); Playwright `experiments/shared-browser/v6-list-markers.spec.mjs` (Chromium, Firefox, WebKit) |
| Slice 7 | Rust `RichTextDirection`, `supports_rich_text_direction()`, `RichLocalSession::set_text_direction`, codec `decode_rich_text_direction_command`; Wasm `textDirectionVersion()`, descriptor `textDirectionVersion: 1`, `setTextDirection`; shared `set_text_direction`, `text_direction_version()`; JavaScript `supportsTextDirection()`, `richTextDirectionRecipeV6`, `textDirectionControl`; browser policy `safeTextDirectionV1`; interchange `dir` (HTML) and `w:rtl` (DOCX) |
| Slice 7 tests | Rust `crates/breditor-core/tests/rich_text_direction_v6.rs`, `crates/breditor-collaboration/tests/shared_v6_text_direction.rs` (and its research mirror); vitest `text_direction_v6.test.ts` (rich-content, interchange); the `v6-text-direction` export golden; Playwright `experiments/rich-browser/text-direction-v6.spec.mjs` and `experiments/shared-browser/v6-text-direction.spec.mjs` (Chromium, Firefox, WebKit) |
| Slice 9 tests | Rust `crates/breditor-core/tests/rich_editable_ranges_v6.rs`, `crates/breditor-collaboration/tests/shared_v6_editable_ranges.rs` (and its research mirror); vitest `editable_range_v6.test.ts` (interchange); the `v6-editable-range` and `v6-editable-range-merged` export goldens; vitest `static_editable_range.test.ts`; Playwright `experiments/rich-browser/editable-ranges-v6.spec.mjs` (Chromium, Firefox, WebKit) |
| Slice 4 | Rust `RichPresentationField`, `RichPresentationPatch`, `table_presentation_state`, `presentation_css`, `supports_rich_table_presentation()`, action `SetTablePresentation` (`covered_cells`, `covered_table`, `capture_cells`, `capture_table`), codec `decode_rich_table_presentation_command`; Wasm `tablePresentationVersion()`, descriptor `tablePresentationVersion: 1`, `setTableCellPresentation`, `setTablePresentation`, `tablePresentationStateJson`; shared `set_table_cell_presentation`, `set_table_presentation`, `table_presentation_state_json`, `table_presentation_version()`; JavaScript `supportsTablePresentation()`, `tablePresentationState()`, `tablePresentationToolbarControls` (**Cell**, **Table** in `createRichToolbarV6`), `richTablePresentationStyles`; static `<style data-breditor-table-presentation>` |
| Slice 6a | Rust `RichImageLayout`, `RICH_IMAGE_LAYOUT_PROPERTY`, `supports_rich_image_layout()`, action `SetImageLayout`, codec `decode_rich_image_layout_command`; Wasm `imageLayoutVersion()`, descriptor `imageLayoutVersion: 1`, `setImageLayout`; shared `set_image_layout`, `image_layout_version()`; JavaScript `supportsImageLayout()`, `imageLayoutToolbarControls`, `richImageLayoutStylesFor`, `imageLayoutBreakpoint`; static `<style data-breditor-image-layout>` |
| Slice 6a tests | Rust `crates/breditor-core/tests/rich_image_layout_v6.rs`, `crates/breditor-collaboration/tests/shared_v6_image_layout.rs` (and its research mirror); vitest `image_layout_v6.test.ts` (rich-content, interchange), `static_image_layout.test.ts`, `shared_image_layout_toolbar.test.ts` (editor); the `v6-image-layout` export golden; Playwright `experiments/rich-browser/image-layout-v6.spec.mjs` |
| Slice 4 tests | Rust `crates/breditor-core/tests/rich_table_presentation_v6.rs`, `crates/breditor-collaboration/tests/shared_v6_table_presentation.rs` (and its research mirror); vitest `table_presentation_v6.test.ts` (rich-content, interchange), `static_table_presentation.test.ts` (editor); the `v6-table-presentation` export goldens; Playwright `experiments/rich-browser/table-presentation-v6.spec.mjs` |
| Slice 8 | Rust `RICH_BOOKMARK_ANCHOR_FORMAT`, `RICH_BOOKMARK_ANCHOR_NAME_PROPERTY`, `supports_rich_inline_bookmarks()`, `RichBookmarkEntry::is_inline`, `RichBookmarkIndex::entry`, `RichLocalSession::set_bookmark_anchor`, codec `decode_rich_bookmark_anchor_command`; Wasm `inlineBookmarkVersion()`, descriptor `inlineBookmarkVersion: 1`, `setBookmarkAnchor`; shared `inline_bookmark_version()`, `rename_bookmark` over anchors; JavaScript `supportsInlineBookmarks()`, `encodeBookmarkAnchorIntent`, `anchorOf`, `richBookmarkAnchorFormat` |
| Slice 8 | Rust `RICH_BOOKMARK_ANCHOR_FORMAT`, `RICH_BOOKMARK_ANCHOR_NAME_PROPERTY`, `supports_rich_inline_bookmarks()`, `RichBookmarkEntry::is_inline`, `RichBookmarkIndex::entry`, `RichLocalSession::set_bookmark_anchor`, codec `decode_rich_bookmark_anchor_command`; Wasm `inlineBookmarkVersion()`, descriptor `inlineBookmarkVersion: 1`, `setBookmarkAnchor`; shared `inline_bookmark_version()`, `set_bookmark_anchor`, `rename_bookmark` over anchors, `inline` in `bookmark_index_json`; JavaScript `supportsInlineBookmarks()`, `encodeBookmarkAnchorIntent`, `anchorOf`, `richBookmarkAnchorFormat` |
| Slice 8 tests | Rust `crates/breditor-core/tests/rich_bookmark_anchors_v6.rs`, `crates/breditor-collaboration/tests/shared_v6_bookmark_anchors.rs` (and its research mirror); vitest `inline_bookmark_v6.test.ts` (interchange), `static_inline_bookmark.test.ts` (editor); the `v6-inline-bookmark` export goldens; Playwright `experiments/rich-browser/inline-bookmarks-v6.spec.mjs` (Chromium, Firefox, WebKit) |
| Slice 3 tests | Rust `crates/breditor-core/tests/rich_skip_items_v6.rs`, `crates/breditor-collaboration/tests/shared_v6_skip_items.rs` (and its research mirror); vitest `skip_items_v6.test.ts` (interchange); the `v6-skip-items` export golden; Playwright `experiments/rich-browser/skip-items-v6.spec.mjs` (Chromium, Firefox, WebKit) |
| Slice 11 | Rust `RICH_TABLE_OF_CONTENTS_KIND`, `table_of_contents_entries`, `supports_rich_table_of_contents()`, `RichLocalSession::insert_table_of_contents` / `delete_table_of_contents`; Wasm `insertTableOfContents`, `deleteTableOfContents`, `tableOfContentsVersion()`; shared `insert_table_of_contents`, `delete_table_of_contents`, `table_of_contents_version()`; JavaScript `supportsTableOfContents()`, `tableOfContentsToolbarControls`, `tableOfContentsEntries`, `createTableOfContentsElement`; interchange `nav` (HTML), `TOC` field (DOCX) |
| Slice 11 tests | Rust `crates/breditor-core/tests/rich_table_of_contents_v6.rs`, `crates/breditor-collaboration/tests/shared_v6_table_of_contents.rs` (and its research mirror); vitest `table_of_contents_v6.test.ts` (interchange); the `v6-table-of-contents` export goldens; Playwright `experiments/rich-browser/table-of-contents-v6.spec.mjs` and `experiments/shared-browser/v6-table-of-contents.spec.mjs` (Chromium, Firefox, WebKit) |
| Slice 12 | Rust `RICH_INLINE_MATH_FORMAT`, `rich_inline_math_source_admitted`, `RICH_EMBED_KIND`, `RichEmbedFields`, `RichEmbedError`, `rich_embed_provider_url`, `rich_embed_html_snippet`, `supports_rich_embeds()`, `RichLocalSession::insert_embed` / `set_embed` / `delete_embed`; Wasm `insertEmbed`, `setEmbed`, `deleteEmbed`, `embedVersion()`; shared `insert_embed`, `set_embed`, `delete_embed`, `embed_version()`; JavaScript `supportsEmbeds()`, `embedToolbarControls`, `embedControlDefinitions`, `createEmbedElement`, `recognizeProviderUrl`, `sanitizeEmbedHtml`, `RichEmbedHost`; interchange `resolveMedia`, `media-reference` |
| Slice 12 tests | Rust `crates/breditor-core/tests/rich_embeds_v6.rs`, `crates/breditor-core/tests/rich_inline_math_v6.rs`, `crates/breditor-collaboration/tests/shared_v6_embeds.rs` (and its research mirror); vitest `embed_v6.test.ts` (rich-content, interchange), `static_embed.test.ts` (editor); the `v6-embed-*` export goldens; Playwright `experiments/rich-browser/embeds-v6.spec.mjs` and `experiments/shared-browser/v6-embeds.spec.mjs` (Chromium, Firefox, WebKit) |
| Slice 13 tests | Rust `crates/breditor-core/tests/rich_document_title_v6.rs`, `crates/breditor-collaboration/tests/shared_v6_document_title.rs` (and its research mirror); vitest `document_title_v6.test.ts` (rich-content, interchange); the `v6-document-title` export goldens; Playwright `experiments/rich-browser/document-title-v6.spec.mjs` (Chromium, Firefox, WebKit) |
| Slice 16 | Rust `RICH_HTML_COMMENT_KIND`, `RICH_HTML_COMMENT_ANCHOR_FORMAT`, `is_valid_html_comment_text`, `supports_rich_html_comments()`, `RichLocalSession::insert_html_comment` / `set_html_comment_text` / `delete_html_comment`; Wasm `insertHtmlComment`, `setHtmlCommentText`, `deleteHtmlComment`, `htmlCommentVersion()`, descriptor `htmlCommentVersion: 1`; shared `insert_html_comment`, `set_html_comment_text`, `delete_html_comment`, `html_comment_version()`; JavaScript `supportsHtmlComments()`, `createHtmlCommentElement`, `htmlCommentToolbarControls`; interchange HTML/Markdown `<!--…-->` both ways, DOCX/ODT/EPUB `html-comment` loss |
| Slice 17 | Rust `RICH_HTML_BLOCK_KIND`, `RICH_HTML_INLINE_FORMAT`, `RICH_GENERAL_HTML_POLICY`, `RichGeneralHtmlPolicy`, `RichGeneralHtmlError`, `general_attribute_admitted`, `is_valid_html_attributes`, `is_valid_html_stack`, `supports_rich_general_html()`, `RichLocalSession::set_html_attributes` / `wrap_html_block` / `unwrap_html_block` / `set_html_inline` and the session policy; Wasm `setHtmlAttributes`, `wrapHtmlBlock`, `unwrapHtmlBlock`, `setHtmlInline`, `setGeneralHtmlPolicy`, `generalHtmlVersion()`, descriptor `generalHtmlVersion: 1`; shared `wrap_html_block`, `unwrap_html_block`, `set_html_attributes`, `general_html_version()`, `set_general_html_policy` / `general_html_policy_json` (`RichReplica::set_general_html_policy_guarded`, `RichGeneralHtmlPolicy::admits_change`), JavaScript `SharedRichEditor.setGeneralHtmlPolicy` / `generalHtmlPolicy`, refusal `breditor_shared.general_html_policy`; JavaScript `supportsGeneralHtml()`, `generalHtmlPolicy()`, `setGeneralHtmlPolicy()`, `generalHtmlToolbarControls`, `richGeneralAttributeAdmitted`, `isRichGeneralHtmlAttributes`, `isRichHtmlStack`, `mergeHtmlStartTag`; interchange HTML import and export, Markdown HTML fallback, DOCX/ODT/EPUB/email `html-feature` loss, email `generalHtml` option and profile feature; static renderer |
| Slice 17 tests | Rust `crates/breditor-core/tests/rich_general_html_v6.rs`, `crates/breditor-collaboration/tests/shared_v6_general_html.rs` (and its research mirror); vitest `general_html_v6.test.ts` (rich-content, interchange); the `v6-general-html` export goldens; Playwright `experiments/rich-browser/general-html-v6.spec.mjs`, `experiments/shared-browser/v6-general-html.spec.mjs` |
| Slice 16 tests | Rust `crates/breditor-core/tests/rich_html_comments_v6.rs`, `crates/breditor-collaboration/tests/shared_v6_html_comments.rs` (and its research mirror); vitest `html_comment_v6.test.ts` (rich-content), `html_comments_v6.test.ts` (interchange); the `v6-html-comments` export golden; Playwright `experiments/rich-browser/html-comments-v6.spec.mjs`, `experiments/shared-browser/v6-html-comments.spec.mjs` |
