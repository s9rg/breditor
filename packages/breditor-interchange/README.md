# Breditor HTML and Markdown interchange

`@breditor/interchange` is a separate opt-in adapter for bounded HTML and Markdown
import/export through Breditor's Rust semantic clipboard. It supports standard
inline formatting, headings, nested and task lists, quotes, code, rules, tables
with merged cells, and host-resolved images/captions. Representative Word,
Google Docs and Excel markup is covered by the native functional probe; a
broader reconstructed producer corpus is covered by parser staging tests (see
[Producer clipboard shapes](#producer-clipboard-shapes)).

The adapter performs pure conversion, not editing. It never creates live DOM,
fetches images/stylesheets, uploads bytes, or supplies mutation authority.
Existing editor imports and clipboard defaults do not load this package.

## Use the native boundary

Pass a local or shared core facade with `supportsClipboardInterchange()` version
1 and both native admission methods. Older runtimes refuse this opt-in feature
without changing their ordinary editor behavior.

Conversion never installs missing formats or widens a receiving schema. Use a
profile declaring the desired rich grammar and inline preset; unsupported
features reject native admission. The full functional probe uses the explicit
standard rich-language V3 profiles.

```ts
import {createRichInterchange} from "@breditor/interchange";

const interchange = createRichInterchange(core);
const result = interchange.importHtml(sourceHtml);
if (result.ok) {
  // result.value is the native schema-bound clipboard transfer.
  // Submit structuredJson through an existing guarded native paste command.
  // Report result.losses only after that corresponding paste succeeds.
}
```

`importHtml` and `importMarkdown` return a native `ClipboardTransfer` on success.
`exportHtml` and `exportMarkdown` accept its `structuredJson`, revalidate it in
Rust, and return an escaped foreign string. All four return a closed
`InterchangeResult`; errors and notices never echo source content.

`exportMarkdown(json, {contents: true})` (or `{title, minLevel, maxLevel,
position: "start"}`) adds a contents section at the start. It is a title
paragraph and a nested `*` list of `[label](#id)` links to the heading ids that
GitHub generates. Ids are lowercase. Characters outside `[\p{Word}\- ]` are
removed, so Unicode letters stay and punctuation and emoji go. Each space
becomes `-`. Duplicates get `-1`, `-2`, …, counted across every rendered
heading, including the raw HTML headings export keeps. It
uses the static HTML contents' labels and 512-entry bound
(`markdownContentsLimits`). Entries that cannot be linked are plain text and
report `markdown-feature`. Invalid options fail with `unsupported-content`.
`importMarkdown` reads the section back as an ordinary paragraph and list.
See [Markdown contents section](../../docs/RICH_INTERCHANGE.md#markdown-contents-section).

HTML inline fragments retain native `text` scope. Explicit block markup produces
`flow`. Import options `{kind: "flow"}` or `{kind: "grid"}` let the host select
a target policy; Rust still rejects an incompatible shape. Grid conversion does
not crop or tile a table to fit a destination. The receiving paste command also
checks the captured revision, fresh-ID allocation and exact destination geometry.

Image import requires an explicit synchronous `resolveImage({src, alt})` host
registry lookup returning `{asset, generation}` for already-owned bytes. Export
requires `exportImage({asset, generation})` returning a portable safe HTTP(S)
URL. Missing mappings preserve available alt/caption text and report
`image-reference`; no network fallback occurs. Host policy exceptions reject
conversion without exposing their messages.

### Complete HTML page export

Call `exportHtmlPage(core, clipboardJson, metadata, options?)` to wrap the
same admitted body that `exportHtml` emits. Pass the host's title and
optional description, language and direction. The exporter validates the
language tag and permits `ltr`, `rtl` or `auto` for direction. Title and
description are limited to 1 KiB and 4 KiB of UTF-8 before escaping. The
complete page is limited to 1 MiB.

The head contains the UTF-8 declaration, escaped title and optional escaped
description. The body uses the ordinary HTML converter's allowed markup,
inline styles, and explicit `exportImage` publication policy. The host
supplies metadata separately from the native clipboard snapshot. The
exporter neither edits the source nor adopts source head directives.

### Complete HTML page import

Call `importHtmlPage(core, sourceHtml, options?)` for an admitted native flow
transfer in `value.body` and editable host metadata in `value.metadata`.
The metadata uses the same title, description, language and direction
contract as `exportHtmlPage`. The first title and description are admitted,
and an absent title becomes the empty string. The host can edit these
fields and store them alongside its native checkpoint.

The parsed page's root language and direction become host metadata. A body
element's authored language and direction can still enter the native body
where the ordinary converter represents them. Existing bounded stylesheet
support remains available for the admitted body. External stylesheets,
directives such as base and refresh, and other unsupported head content
are dropped with a conversion notice. Page import uses the same inert
parser and explicit host image lookup as fragment import.

### Email HTML with inline styles

Call `exportEmailHtml(core, clipboardJson, options?)` for markup that mail
clients can render without a stylesheet. It converts the same admitted
content and reports the same notices as `exportHtml`. Every presentation is an
inline `style` attribute, and the output has no `<style>`, `<link>`, script or
event handler. Class names never carry presentation. Only two classes appear,
as re-import hints: `language-*` on code blocks and `breditor-mention` on
mentions.

```ts
import {exportEmailHtml} from "@breditor/interchange";

const email = exportEmailHtml(core, clipboard.structuredJson, {
  exportImage: binding => hostImageUrls.get(binding.asset),
  page: {title: "November update", language: "en"},
  preset: {width: 600, background: "#f4f4f5", preheader: "This month's highlights"},
});
```

- Without `page`, the result is one content root fragment,
  `<div data-breditor-email="content" style="…">`. With `page`, the
  result is a complete page that uses the same head contract as
  `exportHtmlPage`, plus `<meta name="color-scheme" content="light">`. The
  exported colors assume a light page, so clients that honor the tag, such as
  Apple Mail, show the message light in dark mode too. A host that wraps a
  fragment in its own page should add the same tag.
- `preset` requires `page`. It adds the responsive viewport tag, a full-width
  background table and a centered fixed-width content table. It can also add a
  hidden preheader that inbox previews show. `width` is 320 to 1200 CSS
  pixels and defaults to 600. `background` and `contentBackground` are
  `#rrggbb` and default to `#f4f4f5` and `#ffffff`. `preheader` is limited to
  512 bytes of UTF-8 and is escaped. A longer preheader returns
  `resource-limit`. Any other field, or an out-of-range value, returns
  `unsupported-content`. Both checks run before the native owner is read.
- The exporter writes alignment, direction, indent, line height, colors,
  sizes and font presets as the same declarations that `exportHtml` uses.
  Font presets use stacks that start with the generic family. Logical
  `start`/`end` alignment is written after a physical `left`/`right` fallback.
  The fallback follows the block's own direction, or else `page.direction`:
  in an `rtl` page, `start` falls back to `right`. A block or page with
  `auto` direction gets no fallback, because only the client can resolve it.
  An explicit `ltr`/`rtl` block direction is also written as `dir`, and
  `page.direction` is repeated as `dir` on the content root, for clients that
  drop CSS `direction` or the `<html>` element.
  Headings, paragraphs, quotes, code, rules, lists, task lists, figures,
  captions, sections and data tables each get one fixed decoration: margins,
  borders, cell padding, a monospace code panel or muted caption color.
  Data tables keep `border="1" cellpadding="6" cellspacing="0"` (layout
  tables `border="0"`, which re-imports without a notice), their
  column widths and merged cells. A table wider than the content box
  (preset width less 48 px, or 552 px without a preset), and every table
  nested in one, is written fluid (`width:100%`, `table-layout:fixed`,
  `max-width` at its authored total, `<col>` widths repeated as percentages,
  wrapping cells whose padding and text shrink with a narrow viewport, down
  to 2 px and 12 px, through `clamp()` after the ordinary values) so it
  shrinks to a phone instead of scrolling the message sideways. Ordered lists repeat an admitted marker
  style as `list-style-type`. Images keep `width`/`height` attributes and
  scale down with `max-width:100%`. A link keeps an authored text color in
  place of the default link color.
- Clients differ in what they support. Task checkboxes are form controls that
  some clients remove, and some clients ignore `<details>`, logical indent
  and `white-space:pre-wrap`. The semantic markup is still kept, so the
  content re-imports exactly.

`importHtml` and `importHtmlPage` recognize this library's email output.
Inside an exact content root, they remove each element's fixed decoration
prefix and the fixed table attributes. The remaining markup converts like the
`exportHtml` output, without notices. `importHtmlPage` replaces an exact preset
wrapper with its content and returns `value.email` with `width`,
`background`, `contentBackground` and optional `preheader`. A preheader that
is not exact, for example one over 512 bytes, never fails the import. It stays
an ordinary hidden element, which reports `removed-content`, and `value.email`
has no `preheader`. Markup that does
not match exactly is not recognized. An edited root style, a reordered
decoration, or changes to the preset wrapper structure or its table, row or
cell attributes go through ordinary HTML conversion with the usual notices.
This keeps admitted layout and styling and leaves the preset unset when
the wrapper has been edited. A content root `dir` is exact
only when it is lowercase `ltr`, `rtl` or `auto`, equals the page's `<html dir>`, and
no element between `<html>` and the root has its own `dir`.

Import fails with `resource-limit` when any element or text node is more than
`interchangeLimits.depth` (48) levels deep, counting `<html>` as level 1 (a
fragment is parsed into `<html><body>`). The check is iterative, so hostile
nesting cannot overflow the stack. The content root adds one level and the
preset tables add eight more. `exportEmailHtml` checks its own output against
this depth bound and returns `resource-limit` instead of markup that would
exceed it on re-import (no other import bound is checked on export). For
example, a paragraph inside 44 nested quotes exports with
`exportHtml`, but the deepest that `exportEmailHtml` accepts is 43 quotes as a
fragment and 35 with a preset.

### Responsive images in published HTML

`createRichInterchange(...).exportHtml`, `exportHtmlPage` and `exportRootSetHtml`
accept an optional `imageRenditions` policy for images resolved by `exportImage`.
The same policy works with `imageRenditions` and `resolveAsset` in the editor's
static renderer, where the binding also includes the image id.

```ts
import type {ImageRenditionPolicy} from "@breditor/interchange";

const imageRenditions: ImageRenditionPolicy = {
  resolve: ({asset, generation}) => imageRegistry.renditions(asset, generation),
  allowUrl: (url, {asset, generation}) =>
    imageRegistry.canPublishRendition(asset, generation, url),
};
const interchange = createRichInterchange(core, {
  exportImage: binding => imageRegistry.originalUrl(binding),
  imageRenditions,
});
```

Return up to 16 `{url, width}` candidates with intrinsic widths from 1 to
16,384 pixels. The optional `displayWidth` sets the maximum slot width in CSS
pixels within the same range. Otherwise the slot uses the saved image width
when available, or the full viewport. Set the page's image styles to match
that slot. Complete HTML pages include a device-width viewport when this
option is enabled.

The publisher checks each HTTP(S) candidate and asks the host to approve its
canonical URL for that asset generation. It drops malformed, denied and
duplicate candidates. The original `src`, saved dimensions and alternative
text stay on the image. If no candidate qualifies, browsers request the
original URL. The publisher works with existing resources and preserves the
saved asset binding. Use this policy for host-owned images in ordinary HTML.

### Portable HTML with host-owned raster bytes

In a browser, `@breditor/interchange/portable-html` can embed raster images
from an admitted clipboard snapshot. Supply the same native owner and an
explicit `loadImage({asset, generation})` resolver for immutable `Blob` bytes
already held by the host. It validates the transfer before reading bytes and
calls the resolver once per exact binding.

```ts
import {exportPortableHtml} from "@breditor/interchange/portable-html";

const output = await exportPortableHtml(core, clipboard.structuredJson, {
  loadImage: binding => hostImageRegistry.getBlob(binding),
});
```

The separate exporter uses the browser raster admission checks for PNG, JPEG,
GIF and WebP, including declared MIME, actual decode, and content-addressed asset
identity. It allows 64 distinct bindings, 512 KiB of supplied bytes total, and
up to 4096 pixels per side and 8 Mi pixels per image. The HTML output is still
bounded to 1 MiB. A missing or rejected raster falls back to its alt and caption
with `image-reference`. The exporter does not fetch or upload bytes. The host
chooses which bindings to publish. Ordinary HTML export remains URL-based,
and installing this subpath leaves clipboard and image import unchanged.

## Formatting and notices

HTML conversion uses inert parse5 and css-tree data, not browser DOM parsing.
Author stylesheets support type, class, ID and attribute selectors, all four
combinators, the structural pseudo-classes, `:not()`/`:is()`/`:where()`, `@media`
evaluated against a fixed desktop reference medium, and custom properties with
`var()`. Every HTML element has one declared disposition (kept, dropped silently
or reported), and initial-value CSS that browsers serialize on every copied
element is not reported. The complete rules are in
[HTML_CSS_POLICY.md](../../docs/HTML_CSS_POLICY.md). Stylesheet and inline
declarations honor specificity, source order and `!important` within bounded matching. Winning CSS dimensions take
precedence over HTML size attributes on images, tables, columns and cells.
Dimensions outside the native subset produce a size or width notice. Recognized
values become closed native fields. Word list metadata is
converted into actual list structure, not retained as markup or pasted markers.

### Producer clipboard shapes

`tests/fixtures/producers/` holds a corpus for Word desktop, Word for the web,
Google Docs, Google Sheets, Excel desktop, LibreOffice Writer and Cocoa HTML
Writer (Apple Notes/TextEdit/Pages). Each file is **reconstructed** from that
producer's documented clipboard HTML shape and says so in its header; none is a
captured, certified clipboard dump. Tests assert the exact native outline, marks
and complete loss notices for each.

- Word desktop `mso-list:lN levelM lfoK` paragraphs nest by level. Decimal
  markers keep their start; alphabetic, roman, parenthesized and compound
  (`1.2.`) markers become ordered lists with a `list-numbering` notice; symbol
  and Wingdings/Symbol bullet glyphs become bullets. A skipped level nests one
  deeper with `block-structure` instead of rejecting the paste. Downlevel
  conditional markers (`<![if !supportLists]>`, `<!--[if …]-->`) and empty `<o:p>`
  paragraph marks leave no text and no repair notice.
- Word for the web runs of single-level `ul`/`ol` blocks carrying
  `data-aria-level` are rebuilt into one nested list per `data-listid`, numbered
  from `data-aria-posinset`. An ordered item reports `list-numbering` unless both
  its `list-style-type` is `decimal` and its `data-leveltext` is `%N.`/`%N)`, so
  lettered, roman and compound formats are never silently shown as decimal.
  Whitespace-only `EOP` paragraph-mark runs are dropped.
- For owners that report `supportsListNumbering()` (rich V4), both
  Word shapes map lettered and roman numbering to the native list style instead
  (see the V4 list numbering section below); other owners keep the conversion
  and notices above exactly.
- Google Docs' `<b style="font-weight:normal" id="docs-internal-guid-…">`
  wrapper bolds nothing; span `font-weight`, `font-style`, `text-decoration` and
  `vertical-align: super|sub` become marks. Subscript and superscript are
  exclusive: each `<sub>`/`<sup>` or `vertical-align` replaces the other script,
  nested scripts resolve innermost-wins, and a stored run carrying both exports
  as superscript (`style-approximation`); see `docs/RICH_INTERCHANGE.md`
  "Subscript and superscript". A `ul`/`ol` placed directly inside a
  list (Docs, Cocoa) nests into the preceding item. A lone `<br>` between blocks is
  one empty paragraph; a trailing `Apple-interchange-newline` is dropped.
- Spreadsheet tables keep displayed cell text, merges and column widths.
  `x:num`/`x:fmla`/`data-sheets-*` value, format and formula metadata and
  `mso-number-format` are reported, never imported. `<google-sheets-html-origin>`
  is a transparent wrapper.
- `file:` image sources (Office/LibreOffice temporary clip files) are reported as
  `image-reference` without being offered to `resolveImage`; alt text stays.
- Checklists become native task items with their checked state, nesting and
  inline formatting (all owners): GitHub `li.task-list-item` checkbox inputs,
  Notion `ul.to-do-list` blocks (adjacent ones join; `div.indented` children
  nest) and rendered `notion-to_do-block` page DOM with a checkbox (every other
  Notion block converts as ordinary markup, and nothing in a to-do beyond its
  editor chrome is dropped), Google Docs `li[role=checkbox][aria-checked]` items
  with checkbox images or no list marker, and leading `☐`/`☑`/`☒` glyphs in
  items whose `list-style-type` is `none`. A glyph in an item with a visible
  marker, `role="checkbox"` on an ordinary bulleted item and a checkbox anywhere
  but an item's start stay ordinary content. A checked Docs (box image), Notion
  or glyph item loses its strike-through only when it covers the whole leading
  paragraph (see the limits in the full rules). No notice is task-specific:
  Notion `<time>` mentions report `unsupported-element` as anywhere. GitHub issue
  and mention links stay links without notices. `tests/fixtures/task-lists/`
  holds the reconstructed fixtures. Full rules: [Task items from GitHub, Notion
  and Google Docs](../../docs/RICH_INTERCHANGE.md#task-items-from-github-notion-and-google-docs).
- Markdown export writes task items as `- [ ]` / `- [x]`. A task item whose
  leading paragraph or heading needs HTML is written as `- <p …><input
  type="checkbox" disabled checked>…</p>`, which re-imports into Breditor as
  the same task; other renderers may not show it as a task (GitHub's sanitizer
  may drop the `<input>`).

Syntax that carries no content reports nothing: namespace declarations
(`xmlns`, `xmlns:*`), `xml:lang`, structural `role` (`presentation`, `none`,
`list`, `listitem`) and `aria-level` on items, `meta`/`title`/`base` and
companion `link` elements (a stylesheet `link` reports `unsupported-style`), CSS
`<!--`/`-->` tokens, legacy HTML 4 doctypes, and no-op values (`font-variant:
normal`, `vertical-align: baseline`, `background-color: transparent`, native
`list-style-type` values, `mso-data-placement: same-cell` on `<br>`). Other
`list-style-type` values report `list-numbering`. Unrecognized `mso-*` producer
properties retain their notices. The `font` shorthand expands before the CSS
cascade and uses the same bounded conversion as the matching longhand properties.
The `inherit` and `unset` values use the parent font. System fonts,
`initial`, `revert` and unrepresented components report `unsupported-style`.
Valid `text-decoration` shorthands share the cascade with their longhand
properties. Underline and strike-through become native marks. Other winning
decoration lines, unrepresented resets and nondefault style, color and thickness
report `unsupported-style`.

### Ordered-list numbering (rich V4 owners)

The adapter reads the owner's optional `supportsListNumbering()` once. Only a
local rich V4 owner reports `true`; for every other owner the
original behavior and notices are unchanged. With a V4 owner:

- `<ol type>` tokens `1`, `a`, `A`, `i`, `I` and `list-style-type` values
  `decimal`, `lower-alpha`/`lower-latin`, `upper-alpha`/`upper-latin`,
  `lower-roman`, `upper-roman` (CSS wins over `type`) become the native list
  style; `reversed` becomes native reversal without a notice. A reversed list
  without `start` stores the HTML default (its item count) explicitly.
- Bullet markers on an `<ol>`, unknown `type` tokens and other counter styles
  report `list-numbering`.
- Word flat lists map to the same native styles, keeping each list's start:

  | Producer source | Native `breditor/list-style` | Notice |
  | --- | --- | --- |
  | Word desktop marker `1.` / `1)` | decimal (no property) | none |
  | Word desktop marker `a.` / `a)` (`aa.` = 27) | lower-alpha (2) | none |
  | Word desktop marker `A.` / `A)` | upper-alpha (3) | none |
  | Word desktop marker `i.` / `iv)` | lower-roman (4) | none |
  | Word desktop marker `I.` / `IV)` | upper-roman (5) | none |
  | Word desktop `(a)`, `(iv)` | lower-alpha / lower-roman | `list-numbering` |
  | Word desktop `(1)`, `1.2.` | decimal | `list-numbering` |
  | Word for the web `list-style-type` `decimal`, `lower-alpha`/`lower-latin`, `upper-alpha`/`upper-latin`, `lower-roman`, `upper-roman` with `data-leveltext` `%N.`/`%N)` | 1–5 as for HTML | none |
  | Word for the web known style, other or missing level text (`%1.%2.`, `(%1)`) | that style | `list-numbering` |
  | Word for the web other counter style (`georgian`, `disc` on an `ol`) | decimal | `list-numbering` |

  Word for the web's HTML `type` supplies the marker family when neither the
  item nor its list declares `list-style-type`. An explicit HTML `start` applies
  to the first item when it has no `data-aria-posinset`. Older owners preserve
  that start with decimal numbering and report unsupported marker families.

  An ambiguous Word desktop letter (`i`, `v`, `x`, `c`, `d`, `l`, `m`) continues
  the open list whose next ordinal and style it matches (`h.`, `i.` is
  lower-alpha 8–9; `i.`, `ii.` is lower-roman 1–2); a lone `i.` opens
  lower-roman, other letters open lower-alpha. A `)` suffix is shown as the
  native `.` marker, exactly as decimal `1)` always has been. A change of style
  within one level starts a new list. A Word for the web item's own
  `list-style-type` overrides its list's and is then consumed (no styling
  notice). Unrecognized marker text (`Step 1:`) stays a reported bullet item.
- HTML export writes `<ol start type reversed>`; V4 HTML round trips exactly.
- Markdown export keeps decimal lists as `N.` lists. Letter, roman and reversed
  lists are exported as safe HTML with a `markdown-feature` notice.

### Bullet markers and zero-padded numbers (all owners)

No rich language (V1–V4) stores a bullet marker style or `decimal-leading-zero`
(the V4 `list-style` property is closed to ordered lists and codes 1–5; see
[LIST_STRUCTURE.md](../../docs/LIST_STRUCTURE.md)). Bullet markers are derived
presentation: disc, circle, square by list depth (bullet, numbered and task
lists each count as a level; quotes, sections and cells do not), repeating.

- **HTML export** writes `list-style-type` on a bullet `<ul>` only from depth 3
  (`disc`, `circle`, `square`, …), where browsers stop cycling. Shallower lists
  are byte-identical to before.
- **HTML import** keeps a `<ul>` whose `list-style-type` (or, without CSS, its
  `type` hint, case-insensitive) is the default of its depth without a notice.
  Any other bullet marker, an unknown `type` and `reversed` report
  `list-numbering`; the list stays a plain bullet list.
  `list-style-type: decimal-leading-zero` on an `<ol>` reports `list-numbering`
  and keeps a default decimal list with its start.
- **Markdown** writes `-` at every level (no loss: the cycle is not stored);
  `*` and `+` import as the same lists. A list whose first marker is zero-padded
  (`01.`) imports as ordinary decimal numbering and reports `list-numbering`
  once. `01.` is never exported.
- **DOCX export** writes the cycle as `•`, `◦`, `▪`. A list inside a table cell
  keeps Word's cell-local `w:ilvl` and indentation. Its glyphs still count the
  native lists that contain the table. Decimal lists export as ordinary decimals.
- **DOCX import** accepts the default glyph of the list's depth (Unicode
  `•`/`●`/`·`, `◦`/`○`, `▪`/`■`, Word's Symbol `U+F0B7`, Courier New `o`,
  Wingdings `U+F0A7`) silently. For a cell list, the depth comes from the table's
  recovered placement. Any other bullet glyph reports `list-numbering`.
  Breditor exports a list item's paragraph-only quotes with a Word style based on
  Quote that identifies the item's list level. On import, the marked quote
  continues the item when each paragraph's indent after removing the quote inset
  resolves to that item. A following table can then continue the item at its own
  indent. An unresolved continuation reports `block-structure`. Ordinary Quote
  paragraphs keep their usual Word import behavior.
  `w:numFmt decimalZero` (like every unknown format) imports as decimal with
  `list-numbering`.

### Image links (rich V4 owners)

The adapter also reads the owner's optional `supportsImageLinks()` once. Only a
local rich V4 owner reports `true`; every other owner keeps the
original conversion (the link around an image is dropped silently, an unsafe
href reports `unsafe-link`, and `<figure><a><img></a></figure>` falls back with
`block-structure`). With a V4 owner:

- `<a href><img></a>` and `<figure><a href><img></a><figcaption>` give the
  image its own link (`target="_blank"` → new window); the caption is not
  linked. Unsafe or out-of-subset targets report `unsafe-link`; a decorative
  image (`alt=""`) keeps no link and reports `image-alt`.
- HTML export wraps only the `<img>` in `<a href [target rel]>`; V4 HTML round
  trips exactly.
- Markdown export writes `[![alt](src)](href)` for a same-window link when it
  re-parses exactly; captions, sizes and new-window links fall back to HTML with
  `markdown-feature`. That Markdown shape imports back as the image link.

### Collapsible sections (rich V4 owners)

The adapter also reads the owner's optional `supportsDetails()` once. Only a
local rich V4 owner reports `true`; every other owner keeps the
original conversion (`<details>`/`<summary>` unwrap into ordinary flow with
`unsupported-element`, and `open` reports `unsupported-attribute`). With a V4
owner:

- `<details [open]>` becomes a section; its first `<summary>` child is the
  summary line (block markup inside it is flattened or moved into the body with
  `block-structure`). A missing summary becomes an empty summary
  (`block-structure`); an empty body gets one empty paragraph; sections nested
  deeper than 8 are lifted (`block-structure`).
- HTML export writes `<details [open]><summary>…</summary>…</details>`; V4 HTML
  round trips exactly.
- Markdown has no section syntax: a section is exported as a safe HTML block with
  `markdown-feature` (blank lines inside it are escaped), which reimports exactly.

### Table captions (rich V4 owners)

The adapter reads the owner's optional `supportsTableCaptions()` once. Owners
without the capability convert `<caption>` content to flow before the table
and report `block-structure`. With a capable V4 owner:

- HTML import maps a table's first `<caption>` to its caption paragraph. One
  paragraph imports without a notice; a leading heading becomes the caption
  paragraph and further or unsupported blocks stay as flow before the table, each
  reported as `block-structure`. A second `<caption>` keeps the original conversion.
- A table followed by an inline or single-paragraph sibling `<figcaption>` in
  the same figure uses that caption when the table has no direct `<caption>`.
  An authored table caption retains precedence.
- HTML export writes `<table><caption><p …>…</p></caption><colgroup>…`; V4 HTML round
  trips exactly. A hidden (rowless) captioned table exports its caption as a
  paragraph with `table-geometry`.
- GFM tables have no caption: a captioned table falls back to a safe HTML block with
  `markdown-feature`, which reimports as the caption.

### Table cell alignment and fill

Rich V4 stores a cell's horizontal alignment on its text blocks (`block-align`)
and has no cell vertical alignment or fill
([docs/RICH_TABLES.md](../../docs/RICH_TABLES.md#cell-alignment-and-fill)).

- HTML import: `text-align`/`align` on cells, rows and row groups become the cell
  paragraphs' alignment without a notice. `vertical-align`/`valign` other than
  `top` are dropped with `table-cell-style` (never turned into sub/superscript
  text). A cell, row or table CSS `background-color` stays a text highlight on the
  cell's runs and reports `table-cell-style`; a legacy `bgcolor` is dropped with
  `table-cell-style`. An invalid `valign`/`bgcolor`
  reports `unsupported-attribute`.
- HTML export: when every text block of a cell shares a center, justify, left or
  right alignment, the `<td>`/`<th>` repeats it as `text-align`, so spreadsheets
  and mail clients see it. Re-import is exact.
- DOCX import: `w:vAlign` other than `top` and a non-`auto` `w:shd` fill (except
  the export's own header shade on a header cell) report `table-cell-style`.

### Page breaks (rich V4 owners)

The adapter also reads the owner's optional `supportsPageBreaks()` once. Only a local
rich V4 owner reports `true`; every other owner keeps the original
conversion (forced-break CSS reports `unsupported-style`, Word's `<br clear=all>`
stays a line break, Google Docs' hidden page-break `<hr>` is removed). With a V4 owner:

- HTML import maps Word's `<br clear=all style='page-break-before:always'>` (alone or
  inside a paragraph, which is split), Google Docs'
  `<hr style="page-break-before:always;display:none">` and an empty `<div>` with a
  forced break to one page break each without a notice. `page-break-before/after:
  always` or `break-before/after: page` on a content block becomes a page break
  before/after it, dropped at the content edges and next to another break as CSS
  would; side-specific values report `style-approximation`. Page breaks are
  root-only: one found inside a quote, list, section or cell is removed with
  `block-structure`.
- HTML export writes `<div style="break-after:page;page-break-after:always"></div>`,
  which round trips exactly.
- Markdown has no page break: it falls back to that HTML block with
  `markdown-feature`, which reimports as a page break.

### Bookmarks and internal links (rich V4 owners)

The adapter reads the owner's optional `supportsBookmarks()` once (local V4 owners).

- Import: an `id` on `<p>`, `<h1>`–`<h6>` or `<pre>`, or an `<a name>`/`<a id>` inside
  one, becomes the block's bookmark; `href="#name"` becomes an internal link. A `bm-`
  prefix is removed on both sides. Invalid, duplicate and extra anchors report
  `unsupported-attribute`.
- Export: `id="bm-<name>"` and `<a href="#bm-<name>">`, which round trip exactly;
  Markdown falls back to that HTML with `markdown-feature`.
- DOCX: `w:bookmarkStart`/`w:bookmarkEnd` and `w:hyperlink w:anchor`; a dangling link
  keeps its text (`unsafe-link`).
- Other owners keep the original conversion (ids dropped, `<a name>` reported,
  `href="#…"` reported as `unsafe-link`).

### Mentions (rich V4 owners)

The adapter also reads the owner's optional `supportsMentions()` once. Only a
local rich V4 owner reports `true`; every other owner imports a
mention span as its plain `@label` text. With a V4 owner:

- HTML export writes each mention as
  `<span class="breditor-mention" data-mention-kind="…" data-mention-id="…">@label</span>`
  around its styled pieces; V4 HTML round trips exactly.
- HTML import maps only that exact shape (valid kind and id, text `@` + a valid
  label without tab, newline or double space) to a mention; anything else stays
  text.
- Markdown has no mention syntax: a block with a mention falls back to a safe HTML
  block with `markdown-feature`, which reimports as the mention.

### Text language (rich V4 owners)

The adapter also reads the owner's optional `supportsTextLanguage()` once. Only a
local rich V4 owner reports `true`; every other owner keeps accepting
and silently dropping `lang` and `xml:lang`. With a V4 owner:

- `lang` (or the equivalent `xml:lang`) on any inline or block element becomes the
  native `breditor/text-language` format of every text run below it, in canonical
  case (`FR-ca` → `fr-CA`). `lang=""` clears an inherited language.
- Malformed, private-use (`x-none`), extension and over-long tags clear the
  inherited language and report `unsupported-attribute`; so does an `xml:lang`
  that disagrees with `lang` on the same element (`lang` wins).
- HTML export writes `<span lang="…">`; V4 HTML round trips exactly.
- Markdown has no language syntax: tagged runs are exported as safe HTML with a
  `markdown-feature` notice, which reimports exactly.

Markdown uses the explicit `interchangeContractV1` dialect: CommonMark parsing
with table/strikethrough extensions, parsed task markers and sanitized raw HTML.
Automatic URL linking and typography substitutions are disabled.
Single-tilde strikethrough and bare URL/`www.` autolink literals stay literal
text by default; `importMarkdown(source, {gfm: true})` reads GitHub's own GFM
extensions (GFM-exact extended autolinks and `~single~` strikethrough) and
passes every example of the GFM 0.29 spec. Raw HTML follows the GFM
tagfilter (`<style>`, `<title>`, `<script>` and the other filtered tags import
as literal text outside CommonMark's own raw script/style/textarea blocks).
[docs/GFM_CONFORMANCE.md](../../docs/GFM_CONFORMANCE.md) tracks conformance with
every GFM spec example. Export uses ordinary Markdown where it
preserves the model, and safe HTML for layouts, captions, merged/source-partitioned
tables or format combinations that basic Markdown cannot express. Ordinary
Markdown output covers paragraph hard breaks (`\` line ends), uniform
left/center/right table column alignment, empty fences and captionless unsized
images with a portable URL; each emitted inline or image must re-parse to the
same content before it is used. Adjacent separate lists alternate `-`/`*` or
`.`/`)` markers so reimport keeps them separate.

Markdown import reports what it cannot keep: fence info after the language word
(`unsupported-attribute`), raw HTML comments/declarations (`removed-content`)
and ordered list starts below 1, which become 1 (`list-numbering`; HTML
`start` values below 1 now get the same approximation instead of rejection).
An image that is the only content of an unstyled paragraph is a block image and
reports no `block-structure` loss.

### Opt-in GFM autolink literals

`importMarkdown(source, {autolinks: true})` links bare `https://…`, `http://…`
and `www.…` literals (`interchangeContractV1.markdownAutolinks`). It is off by
default, so the version-one dialect's parse results never change for existing
callers; `false` or omission is identical to the original import, any
non-boolean value rejects with `unsupported-content`, and `importHtml` ignores
it. Every owner profile behaves the same (it creates the standard inline link).

Recognition and targets are exactly the editor's typed `autolink-v1` rule
(`src/autolink.ts` mirrors Rust `rich_autolink_candidate`; a test compares its
punctuation sets and unit vectors with the Rust source): a whitespace-separated
run, after leading `(`, `[`, `{`, `<`, `"` or `'`, beginning with lowercase
`https://`, `http://` or `www.`; trailing `.`, `,`, `:`, `;`, `!`, `?`, `'`,
`"`, `*`, `_`, `~`, `>` and unbalanced `)`/`]`/`}` stay text after the link;
`www.` targets `https://www.…`; an empty path becomes `/` (the only repair); and
the target must be in the canonical `safeLinkV1` subset image links use
(`isImageLinkHrefV1`: credential-free ASCII HTTP(S), lowercase host, no default
port or dot segments, at most 2,048 bytes). Anything else (`javascript:`,
`data:`, `mailto:`, `ftp:`, uppercase, IDN text, user info) stays literal
without a notice. The link text keeps the source spelling (`www.example.org` →
`https://www.example.org/`) and opens in the same window.

Literals are never linked inside code spans or code blocks, Markdown links,
`<…>` autolinks, image labels or raw `<a>`/`<code>` HTML. A literal may start
after whitespace, a line start or an emphasis/strikethrough opener and end
before whitespace, a line end or a closer. A backslash escape or entity inside
or touching it (`https\://`, `example\.com`, `&amp;`) keeps the whole literal
text. Each link adds three Markdown tokens to the existing token budget.

Export keeps the round trip exact with or without the option: a same-window
link whose text equals its canonical target is written as `<url>` when that
re-parses to the same text and target (not for percent escapes or `xn--`
hosts, which CommonMark would display decoded), other links stay
`[text](<url>)`, and the `:` of `://` in plain text is escaped (`https\://…`;
`.` already was) so literal URL text stays literal when reimported with
`autolinks: true`.

Notices are aggregated `{code, count, effect}` records. `effect: "loss"` means
source content or presentation was removed/approximated.
`effect: "compatibility"` identifies repaired HTML or Markdown requiring the declared
HTML-capable dialect; it does not claim that native formatting was discarded.
Destination caption/code text conversion has its separate native loss report.

## Bounds and unsupported content

Source and final output budgets are each 1 MiB. Parsing bounds node construction,
repair mutations, open/final depth and Markdown token creation. CSS has separate
style/stylesheet/rule limits (below). Tables retain the native 256-row, 128-column,
4096-base-cell ceilings. Native schema and clipboard limits apply afterward too.

### HTML import resource limits

`importHtml`, `importMarkdown` (its rendered HTML) and `importHtmlPage` check
these limits while parse5 builds the tree, before CSS parsing, selector matching
or conversion. Hostile input stops at the first node, attribute or text run past
a bound, so time and memory stay proportional to the bound, not the input.
A 5 MB string of `<div>` refuses on its UTF-16 length alone; 200,000 nested
`<div>`s refuse at the 57th open element.

Parser work is linear in the source. Each attribute name is checked for
duplicates against a per-tag set, so one tag with 140,000 attributes (near the
1 MiB source ceiling) tokenizes in a fraction of a second. parse5 itself compares
each name against every earlier one. When parse5 reopens a formatting element
(`<b title=…>` reopened in every later `<p>`), its attributes are measured, and
any dropped attribute is reported, once.

For `importMarkdown`, `sourceBytes` applies to the Markdown source only; it does
not bound the rendered HTML. A host that lowers `sourceBytes` to 16 KiB can
still receive rendered HTML of up to 1 MiB (the fixed `outputBytes` bound,
reported as `outputBytes` when exceeded), because escaping and markup expand
the source. The other limits apply to that rendered HTML.

| Limit | Default | Max | Exceeded |
| --- | --- | --- | --- |
| `sourceBytes`: UTF-8 source | 1 MiB | 1 MiB | refuse |
| `nodes`: nodes the parser constructs (also bounds parse errors) | 32,768 | 131,072 | refuse |
| `depth`: element/text depth, `<html>` = 1 | 48 | 48 | refuse |
| `textBytes`: decoded character data outside `<style>`/`<script>` | 1 MiB | 1 MiB | refuse |
| `attributes`: attributes per element | 64 | 1,024 | drop the rest |
| `attributeBytes`: one attribute value | 256 KiB | 1 MiB | drop the attribute |
| `styleAttributes`: `style` attributes read | 8,192 | 131,072 | drop later ones |
| `styleAttributeBytes`: one `style` attribute | 8 KiB | 64 KiB | drop the attribute |
| `styleElements`: `<style>` elements read | 32 | 256 | drop later ones |
| `stylesheetBytes`: all `<style>` text together | 64 KiB | 256 KiB | drop the element that would exceed it |
| `cssRules`: selector rules from `<style>` | 256 | 1,024 | ignore later rules |
| `cssDeclarations`: declarations in `<style>` rules | 8,192 | 32,768 | ignore later ones |
| `urlBytes`: one link `href` | 2,048 | 2,048 | drop the link, keep its text |

A refused import (`importHtml`, `importMarkdown`, `importHtmlPage`) returns
`{ok: false, error: "resource-limit", limit}`, where `limit` names the exceeded
bound. Export failures never carry `limit`. Besides the refusing limits above,
`limit` can name a fixed bound: `treeMutations` (HTML repair work: appends,
moves and detaches, at most 4 × `nodes` + 128; appending text to the end of a
text node does not count, so ordinary prose never reaches it), `outputNodes`,
`outputBytes`, `selectorMatching` (CSS matching work), `classTokens` (64 per
element), `tableRows`, `tableColumns`, `tableCells` or `markdownTokens`. The
`InterchangeResourceLimit` type is open-ended: a newer adapter may name another
bound, so treat an unknown name as a generic size limit. A truncated import succeeds and reports one
loss notice per dropped item with the code `resource-limit-` plus the limit
name in kebab case: `resource-limit-attributes`, `resource-limit-attribute-bytes`,
`resource-limit-style-attributes`, `resource-limit-style-attribute-bytes`,
`resource-limit-style-elements`, `resource-limit-stylesheet-bytes`,
`resource-limit-css-rules`, `resource-limit-css-declarations` and
`resource-limit-url-bytes`.

Why some limits refuse and others truncate:

- **Structure and text refuse.** Cutting the tree at a node count or depth, or
  cutting text at a byte count, would drop an arbitrary tail or subtree of the
  user's content. A partial paste that looks complete is worse than a clear
  error. These limits are also reached only by very large or hostile input.
- **Presentation truncates.** Attributes, `style` attributes, stylesheets and CSS
  rules carry presentation, metadata or links, not the text itself. Dropping
  them loses formatting that the notice reports, and the content still imports.
  A dropped `style` or stylesheet can make content visible that the source hid
  with `display:none`; that is reported, never silent.
- **URL length truncates.** An over-long `href` drops the link and keeps its
  text, as an unsafe URL does. It is reported as `resource-limit-url-bytes`, not
  `unsafe-link`, because the URL may be valid. URL scheme policy is unchanged.
  Image `src` values are not URLs to this library (the host's `resolveImage`
  receives them), so only `attributeBytes` applies to them.

A host lowers a limit (or raises it up to its maximum) when it creates the
adapter. `htmlImportLimitBounds` lists every default and maximum:

```ts
import {createRichInterchange, htmlImportLimitBounds} from "@breditor/interchange";

const interchange = createRichInterchange(core, {
  htmlImportLimits: {sourceBytes: 256 * 1024, depth: 32, styleElements: 4},
});
```

An unknown name throws `TypeError`. A value that is not an integer from 1 to the
maximum throws `RangeError`. Both are thrown when the adapter is created, not
during a paste. `importHtmlPage` takes the same `htmlImportLimits` option. A
maximum equal to the default means the limit can only be lowered:
`sourceBytes` is the package-wide source ceiling (and `textBytes`, by default
the same, only matters for entity references that decode longer than they are
written, or when a host lowers it), `depth` is the bound that
`exportEmailHtml` output is checked against, and `urlBytes` is the safe-link URL
ceiling. Raising `nodes` raises the `treeMutations` bound with it, but not the
fixed `outputNodes` bound (16,384 output nodes) or the CSS matching work bound.

Active/foreign markup is removed with a notice. URLs are limited to absolute,
credential-free HTTP(S), matching the existing safe-link scheme set. CSS
selectors outside the simple subset, external stylesheets, arbitrary layout,
font substitutions, spreadsheet number/formula metadata, and cell background
painting have explicit losses or rejection results. Nested tables reject;
this package does not widen the Rust grammar. Hidden table axes/cells and list
entries reject rather than shift geometry or expose their content. NUL text cannot be exported as
lossless HTML/Markdown and rejects rather than silently replacing it.

HTML export preserves merged cells' distinct source bodies using bounded,
relative `data-breditor-cell-partition="1"` wrappers. Reimport requires the full
unique rectangle and known version. No internal source IDs or causal clocks
are encoded in these wrappers. Consumers stripping them may keep visible text
but cannot preserve Breditor's independent base-cell partitions.

## Browser integration and verification

Managed local/shared openings accept an explicit owner-bound factory:

```ts
clipboardInterchange: core => createRichInterchange(core),
onInterchange: report => showInterchangeNotice(report),
```

Use the factory in React `initialOptions`; `onInterchange` is also a live React
prop. Direct DOM mounts take the adapter object. Default editors do not load
this package or enable foreign paste merely because HTML is available. Opt-in
priority is private Breditor content, HTML, explicit Markdown MIME, then existing
file/plain handling. By default plain text is not guessed as Markdown, and
conversion failure does not retry as plain text.

Hosts can opt in to automatic detection on an ordinary text/plain-only paste
with `markdownPaste: "detect"` (it requires this adapter). The editor runs the
deterministic `markdown-paste-detect-v1` scorer and, when it accepts the text,
imports it through `importMarkdown` and one native paste, so it is one Undo
step. Prose, single lines, paths, code snippets, e-mails and `*` footnotes stay
literal; an adapter rejection, a thrown error or an invalid result from
`importMarkdown` also stays literal. Ctrl/Cmd+Shift+V pastes the
clipboard literally once. `markdownPasteNotice: true` shows an "Undo to plain
text" notice, and `onMarkdownPaste` receives a content-free report with an
`undoToPlainText()` function for a host affordance. See
[Automatic Markdown paste](../../docs/RICH_INTERCHANGE.md#automatic-markdown-paste)
for the weights, vetoes and corpus.

Copy/Cut adds HTML and Markdown to private/plain output. Cut requires every
requested format to be retained before native deletion. Reports follow retained
Copy or accepted Cut/Paste, not conversion preparation. Caption/code flow paste
uses native-projected text with a visible loss notice. See the
[full contract](../../docs/RICH_INTERCHANGE.md) for queue guards, image registry
policy and combined source/destination reports.

Run `npm run typecheck --workspace @breditor/interchange` and
`npm test --workspace @breditor/interchange` for parser staging tests. Those
tests use a staging stub and do not prove native admission. After building the
adapter and paired native runtimes, run `scripts/probe-foreign-interchange.mjs`
with their local/shared directories for actual native conversion, atomic
document/grid paste, exact recovery and offline peer history.

Run `scripts/probe-browser-interchange.mjs` with matching runtime directories for
compiled SDK/React integration with actual Wasm and synthetic clipboard events.
`scripts/check-interchange-package.mjs` packs and installs candidate archives
offline, repeats those checks, verifies consumer types and checks production
bundle parser separation. These functional checks do not qualify OS clipboard
applications, broad browser reliability or release readiness.

## XML export (`@breditor/interchange/xml`)

Pass the native editor owner and its clipboard JSON to `exportXml`. After
opening a saved checkpoint, select the whole document with `selectDocument()`
and read the transfer with `copyDocument()`. The local transfer exposes
`structuredJson`, and the shared transfer exposes `richJson`. The owner
validates the record before the exporter reads its content.

```ts
import {exportXml} from "@breditor/interchange/xml";

core.selectDocument();
const clipboard = core.copyDocument();
if (clipboard) {
  const output = exportXml(core, clipboard.structuredJson);
  if (output.ok) {
    const xml = new Blob([output.value], {type: "application/xml;charset=utf-8"});
    // Save or publish xml from the host application.
  }
}
```

Version 1 uses the XML namespace `urn:breditor:interchange:xml:1`. The schema
preserves node and text order, inline formats, and typed properties, including
admitted image asset and generation identifiers.

Whole-document copy produces Breditor's normalized clipboard projection. Its
root uses the neutral clipboard document ID and its tables represent the
current semantic geometry.

- `document` has `version="1"`, the clipboard `kind` of `text`, `flow`, or
  `grid`, and one root `element`.
- `element` has a native `type`, an optional `entity-id`, zero or more
  `property` children, and then its ordered `element` or `run` children.
- `run` contains its `format` children followed by one `value` element
  containing the Unicode text. Each `format` has a native `type` and its
  `property` children.
- `property` has a native `name` and contains one JSON value as XML text.
  Parse it as JSON to recover the original type.

The exporter writes UTF-8 XML 1.0 with escaped content. Repeated exports of the
same admitted record have identical bytes. The host resolves image asset bytes
and applies its publication policy. Text scalars unavailable in XML 1.0 become
replacement characters and are counted in `removed-content`. A source over
1 MiB or an export over 4 MiB returns `resource-limit`.

For a source-bound snapshot, call `exportDocumentXml(core)` on the local or
shared native owner. It reads one Document V2 view and leaves the selection and
history untouched. The `urn:breditor:interchange:document-xml:1` namespace
uses the same ordered element, property, format and run vocabulary and includes
the original document ID. Its outer element carries `version="1"`,
`document-format-version="2"`, `schema-name`, `schema-version`, and
`schema-fingerprint`. The same size limits and XML text-loss reporting apply.
Use the native checkpoint to restore history and the host asset store to
retrieve referenced image bytes.

The package ships the W3C XML Schemas in `schema/`: `xml-1.xsd` for
`exportXml`, `document-xml-1.xsd` for `exportDocumentXml` and the shared
`nodes-1.xsd`. Output has no insignificant whitespace, sorted properties and
canonical property JSON, so equal records give equal bytes. Checked-in golden
files pin those bytes. [docs/XML_EXPORT.md](../../docs/XML_EXPORT.md) specifies
the vocabulary, escaping policy, byte layout, losses and versioning rules.

## DOCX export (`@breditor/interchange/docx`)

A separate entry point exports a native rich document (an editor view's
`documentJson`) to a deterministic Word `.docx` package. It imports no HTML or
Markdown parser and never fetches: image bytes come from the host by native
asset binding.

```ts
import {exportDocxWithImages,docxContentType} from "@breditor/interchange/docx";

const result = await exportDocxWithImages(editor.view().documentJson, {
  loadImage: binding => assetStore.blob(binding.asset),
});
if (result.ok) download(new Blob([result.value], {type: docxContentType}));
// result.losses reports every feature Word cannot represent (for example reversed lists).
```

Pass `contents: true` (or `{title, minLevel, maxLevel, position: "start",
updateFields}`) to prepend a Word table of contents: a `TOC` field whose cached
result already lists hyperlinked headings through hidden `_Toc…` bookmarks, so
it reads correctly before Word updates fields. Labels and heading selection
match the static HTML contents. Invalid options fail with `invalid-source`
before the document is read; differing cached entries report `contents-entry`.

See [docs/DOCUMENT_CONVERSION.md](../../docs/DOCUMENT_CONVERSION.md) for the
fidelity map, loss codes, bounds, licensing and non-goals.

## DOCX import (`@breditor/interchange/docx-import`)

A separate entry point reads a `.docx` package and admits its body through the
owner's native `admitClipboardRoot`, like HTML import. It imports neither the
HTML/Markdown parser graph nor the DOCX writer. The ZIP reader accepts STORE and
DEFLATE (through the platform `DecompressionStream("deflate-raw")`) with strict
size, ratio, entry and path bounds. The XML reader refuses every DTD. Embedded
images go to a host callback, and the library never stores them itself.

```ts
import {importDocx} from "@breditor/interchange/docx-import";

const result = await importDocx(owner, await file.arrayBuffer(), {
  image: async ({bytes, contentType}) => assetStore.put(new Blob([bytes], {type: contentType})),
  trackedChanges: "accept", // or "reject", or "refuse"
});
if (result.ok) owner.pasteDocumentClipboard(result.value.structuredJson, prefix, revision);
// result.losses reports comments, notes, fields, page furniture and every other unrepresentable feature.
```

## EPUB 3 export (`@breditor/interchange/epub`)

A second separate entry point writes the same native document as a
deterministic EPUB 3 publication. The content documents use the semantic HTML
export above, serialized as XHTML. A table of contents is built from the
headings, and the content is split at heading 1 and/or page breaks. Metadata
(title, language, identifier, optional author and the `modified` timestamp)
comes from the caller and is validated first; the writer never reads a clock.
Images come from the host by native asset binding, as for DOCX.

```ts
import {exportEpubWithImages,epubContentType} from "@breditor/interchange/epub";

const result = await exportEpubWithImages(editor.view().documentJson, {
  title: "Quarterly report", language: "en-US", identifier: "urn:uuid:…",
  modified: "2026-11-27T12:00:00Z", split: "heading-1",
  loadImage: binding => assetStore.blob(binding.asset),
});
if (result.ok) download(new Blob([result.value], {type: epubContentType}));
// result.losses reports every feature the publication cannot represent.
```

EPUBCheck has not been run against the output yet; see
[docs/DOCUMENT_CONVERSION.md](../../docs/DOCUMENT_CONVERSION.md#epub-3-export).

### Prepare a portable Base64 HTML import

The browser subpath `@breditor/interchange/portable-html-import` prepares
portable HTML for an explicitly selected whole document on a local or shared
native Document V1 owner. The caller supplies the observed revision. Eligible
`img` sources use the literal `data:image/png;base64,…`,
`data:image/jpeg;base64,…`, `data:image/gif;base64,…` or
`data:image/webp;base64,…` shape. Their
Base64 payload is canonical, within the portable raster bounds, and checked
by the same MIME, dimension, decode and SHA-256 rules as stored rasters.
Ordinary external image references use the converter's alt/caption fallback.

```ts
import {preparePortableHtmlImport} from "@breditor/interchange/portable-html-import";

const prepared = await preparePortableHtmlImport(core, sourceHtml, observedRevision);
if (prepared.ok) {
  const retained = await hostImageRegistry.retainPortableBatch(prepared.value.rasters);
  const published = prepared.value.publish(retained, freshPastePrefix);
  if (!published.ok) {
    // Report the refusal and reconcile any unused host-owned retained bytes.
  }
}
```

The caller keeps storage custody. Preparation performs no storage or network
work and exposes rasters only after the whole input has been checked. The
binding array must identify every prepared SHA-256 asset once with its
host-provided generation. Publication is synchronous and uses the captured
revision through the existing whole-document native paste, with one Undo step
on success. Native paste allocates fresh document-local image generations.
A failed publication can leave caller-retained blobs unreferenced for the host
to reconcile. The ordinary HTML clipboard adapter continues to use its explicit
reference lookup policy.
