# External rich content interchange

The separate opt-in `@breditor/interchange` package converts bounded HTML and
Markdown through the existing Rust semantic clipboard. Native local/shared
admission, sanitized import/export and representative Office-style fixtures are
implemented and tested programmatically. Explicit local/shared clipboard routing,
visible post-commit notices and managed SDK/React integration now use that same
native boundary and pass clean-installed functional checks. Final integrated
release qualification remains separate.
Default Copy/Paste behavior and all stored document/history formats are unchanged.

## Native admission contract

The separate `supportsClipboardInterchange()` capability requires native version
`1` and both pure methods. Older owners remain usable, but the bridge refuses
without that exact capability; it never invents a fallback.

- `admitClipboardRoot(kind, rootJson)` admits an external adapter's source
  content and returns `RichClipboardTransfer`.
- `validateClipboard(clipboardJson)` revalidates content for an exporter under
  the owner's exact active schema, returning the same transfer shape.

The transfer is the existing `breditor/rich-clipboard-transfer` version 1:
`kind`, `structuredJson` and exact `plainText`. Its structured content remains
the existing fingerprint-bearing `breditor/rich-clipboard` envelope. There is
no new persisted interchange, history or synchronization protocol.

A source root uses the existing strict node record grammar. It must be a
`breditor/document` with the neutral document identity `breditor-clipboard`.
The adapter declares `text`, `flow` or `grid`; Rust does not guess or repair its
kind. Rust supplies the receiving schema binding and validates all formats,
properties, identities, content shape, table geometry and semantic merge state.
Unsupported schema features reject instead of being silently removed.

Schema admission is not foreign-content sanitization. For example, standard
inline V1 stores bounded link strings; the safe rendering policy filters their
emitted attributes. The foreign adapter and exporter must independently apply
the URL allowlist and report removed links. This bridge deliberately does not
reinterpret the existing link schema or claim that every admitted literal is
safe to emit as HTML.

The input root must fit both the independent 1 MiB clipboard budget and the
active document JSON budget. The allocation preflight runs before owned record
decoding; node, depth, text, properties and format ceilings stay active. The
complete encoded clipboard, including its schema envelope, must also fit the
clipboard budget before admission returns. Invalid drafts return no fragment.

Admission does not normalize a foreign document or make its identities fresh.
Destination IDs and merge priorities are still allocated by the existing paste
plan. The host must reserve a fresh paste prefix even after failure or Undo.
Admission and validation are pure in read-only mode too: document, selection,
pending formats, revision, checkpoint, peer frame and history are unchanged.

No image bytes are loaded, fetched, decoded or uploaded by either method.
Existing immutable asset references remain references. The foreign
adapter resolves image sources through an explicit host asset policy before
constructing an admitted image; copying an untrusted URL is not asset ownership.

## Paste and loss reporting

An admitted transfer is source content, not edit authority. The controller must
capture its target revision, prepare the import, then submit one existing
guarded native paste action. A changed target or failed rich insertion rejects
atomically. It must not be retried as plain text without an explicit policy.

For rich blocks pasted into a caption or code block, the approved policy is to
insert text and report formatting loss. The existing native
`projectClipboardText(selection, clipboardJson, revision)` read derives the
text and loss categories before the guarded text edit. The controller reports
losses only after that edit succeeds. Prose retains structured paste; inline
fragments retain their existing rich-paste contract rather than entering this
flow/grid conversion path. Empty or oversized projections still reject.

Foreign conversion losses and destination losses are separate. The
adapter reports discarded or approximated source content, including
unsupported CSS/layout, unsafe markup/URLs, unresolved images and table or
caption transformations. A successful clipboard admission does not establish
that the foreign conversion was lossless.

## Foreign conversion contract

The adapter parses inert bounded trees, never attaches input markup to the
editing DOM, and emits only allowlisted semantic content. Construction,
HTML repair, final traversal, CSS rules and Markdown tokens are bounded before
publication. Full-document parsing retains authored body styles as well as
ordinary clipboard fragments. Author stylesheets, selectors, `@media`, custom
properties, CSS `display` and the disposition of every HTML element follow the
[HTML and CSS import policy](HTML_CSS_POLICY.md). The importer caps total
selector matching work. Matching declarations and inline CSS
become closed native formats and layout fields. Unsupported CSS produces
explicit notices.
Font shorthand uses the same bounded family, size, weight, style and line-height
conversion as the longhand properties. Shorthand resets and `!important` apply
in the declaration cascade. System font keywords and unsupported components,
such as small caps and condensed faces, generate loss notices.

The named version-one Markdown dialect uses CommonMark parsing with tables,
strikethrough, parsed task markers and sanitized raw HTML. It disables automatic
URL linking and typography changes. Export uses safe HTML when basic Markdown
cannot preserve layout, captions, rich tables or exact code text. Compatibility
notices distinguish that requirement from actual conversion loss; this is not
full GFM conformance. Native schema admission still validates both directions.

Within that dialect, paragraph hard breaks export as backslash line breaks,
uniform left/center/right table columns as GFM delimiter alignment, empty code
blocks as empty fences, and captionless unsized images with a portable URL as
Markdown images. Each emitted inline/image is re-parsed and must reproduce the
same text, formats, URL and alt text, otherwise that block uses HTML.
Whitespace is checked on a paragraph's, heading's or table cell's whole text,
not per formatted run: single spaces next to bold, italic, strikethrough, code
spans and links (`see **b** c`, `see [a](<url>) b`) stay Markdown, while
leading or trailing block spaces, two or more consecutive spaces (even across
runs), spaces at the start of a line after a hard break, tabs and CR use HTML.
An emphasis or strikethrough run whose own text starts or ends with a space
(`**b **`) also uses HTML: CommonMark delimiters next to that space are not
left/right-flanking, and moving the space outside would drop its formatting.
Adjacent
separate lists alternate their bullet or ordered delimiter so they stay
separate on reimport. Import reports fence info beyond the language word
(`unsupported-attribute`), raw comments/declarations (`removed-content`) and
ordered starts below 1, which become 1 (`list-numbering`). Single-tilde
strikethrough and bare URL/`www.` autolink literals remain literal text unless
the host opts into [GFM mode](GFM_CONFORMANCE.md#gfm-mode) (`gfm: true`). An
unclosed raw `<template>` is closed where its Markdown block ends.
Raw HTML follows the GFM tagfilter: the `<` of `<title>`, `<textarea>`,
`<style>`, `<xmp>`, `<iframe>`, `<noembed>`, `<noframes>`, `<script>` and
`<plaintext>` tags is read as `&lt;`, so those tags import as literal text and an
unclosed one can no longer swallow the Markdown blocks after it; inside other
HTML blocks and inline they now read as visible text, as on GitHub. CommonMark's
raw `<script>`, `<style>` and `<textarea>` HTML blocks keep their element, whose
content the HTML rules drop with a notice; text after its close tag is filtered,
and an element the Markdown block leaves open is closed at the block's end. The
[GFM conformance harness](GFM_CONFORMANCE.md) checks every GFM spec example
against this dialect, with a checked-in list of known divergences.

GFM autolink literals are a separate opt-in, `importMarkdown(source, {autolinks:
true})` (named by `interchangeContractV1.markdownAutolinks`). The version-one
dialect itself is unchanged: omitting the option (or `false`) parses exactly as
before, so no stored or exchanged Markdown changes meaning for existing hosts,
and no new dialect version is needed. With the option, a literal is linked only
when the editor's typed `autolink-v1` rule would link it: the same candidate
grammar and trailing punctuation, the same `www.` → `https://www.` and empty-path
repair, and the same canonical `safeLinkV1` target subset as native image links
(the one shared link URL policy, [`LINK_URL_POLICY.md`](LINK_URL_POLICY.md); HTML,
Markdown and DOCX import and export use it too).
Code spans and blocks, existing links, `<…>` autolinks, image labels, raw `<a>`
and `<code>` HTML, and literals touching a backslash escape or entity stay text;
rejected candidates are not notices. Markdown export writes a link whose text is
its exact target as `<url>` when that re-parses identically and escapes `://` in
plain text, so export and reimport, with or without the option, are exact. See
the [package guide](../packages/breditor-interchange/README.md#opt-in-gfm-autolink-literals).

### Markdown contents section

Breditor has no table-of-contents block in the document model. A contents
list is generated navigation, declared by an export option, as with the
static HTML `tableOfContents` option and the DOCX `contents` option
([Document conversion](DOCUMENT_CONVERSION.md#table-of-contents-opt-in)).
`exportMarkdown(json, {contents})` adds one to Markdown:

```js
const result = adapter.exportMarkdown(clipboardJson, {
  contents: {title: 'Contents', minLevel: 2, maxLevel: 3}, // or `true`
});
```

`title` defaults to "Table of contents" (1–256 characters, no controls,
trimmed). `minLevel`/`maxLevel` default to 1 and 6, and `position` may only be
`"start"`. A malformed value (an unknown key, a level outside 1–6,
`minLevel > maxLevel`, a blank or over-long title) fails with
`unsupported-content` before the source is read. This is the code that every
`RichInterchange` option uses. The DOCX exporter accepts and rejects the same
`contents` values, but reports `invalid-source` for them. The difference is
intended: each code follows its own API's closed error set. `RichInterchange`
reports every malformed option (HTML page and email presets too) as
`unsupported-content`. The DOCX and EPUB exporters (`DocxErrorCode`,
`EpubErrorCode`) have only `invalid-source`, `resource-limit` and
`asset-policy`, and report every malformed input, options included, as
`invalid-source`. Changing either code would break hosts that already branch
on it. Omitting the option or passing `false` leaves the output unchanged, byte
for byte.

The section comes before the content. It is the title as a plain paragraph,
then a `*` bullet list with one `[label](#id)` link per heading in the level
range. The title is not a heading, so it never shifts heading ids and is not
listed again after a reimport. The `*` marker keeps the list separate from a
leading `-` list in the body. A deeper heading nests one step under the
nearest shallower listed heading, however many levels it skips (the static
HTML and EPUB nesting). Heading selection and labels follow the static HTML
contents. Headings are taken in document order, including headings inside
quotes, lists, sections and table cells. Labels are the heading's direct text,
trimmed, bounded to 512 UTF-16 units (`…` marks a cut), and "Untitled
heading" when empty. Labels are escaped plain text, so inline formatting,
links and code spans are not repeated in the list. At most 512 entries are
listed. With no heading in range, nothing is added.

The Markdown has no heading ids of its own. Each link targets the id that
**GitHub** generates for the heading; GitHub is the reference renderer. The
slug algorithm (`GithubSlugger` in `src/markdown_contents.ts`) is:

1. Take every heading the page renders, in output order. That includes the
   Markdown headings (`## …`) and the raw `<h1>`–`<h6>` elements in HTML
   that export keeps for headings it cannot write as Markdown. GitHub slugs
   raw HTML headings too, even ones that already carry an `id`.
2. Take each heading's rendered text:
   - A Markdown heading's text is the text of all its runs, including
     emphasis, link text (not the URL) and code span content.
   - A Markdown footnote reference renders as GitHub's own footnote number.
     GitHub counts only Markdown references, in order of first use, so that
     number can differ from the `[^N]` label when an earlier reference sits
     in HTML.
   - A raw HTML heading's text is its text content as written, including a
     footnote marker's number and ruby annotation text.
3. Lowercase it.
4. Delete every character outside GitHub's `[\p{Word}\- ]`. Onigmo's
   Unicode `\p{Word}` covers Alphabetic characters (letters, plus letter
   numbers such as `Ⅻ` and Other_Alphabetic symbols such as `Ⓐ`), marks,
   decimal digits, connector punctuation (`_`) and the joiners ZWNJ/ZWJ.
   - Unicode letters stay: `Café déjà vu` → `café-déjà-vu`, `日本語` →
     `日本語`, `Ⅻ Chapter` → `ⅻ-chapter`.
   - Punctuation, symbols, emoji and non-decimal numbers go: `C++ & C#` →
     `c--c`, `🎉 Party!` → `-party`, `½` → ``.
5. Replace each space with `-`. Runs of spaces are not collapsed.
6. De-duplicate across all those headings, listed or not.
   - The second `Notes` is `notes-1` and the third is `notes-2`. An
     underlined `Notes` (raw `<h2><u>Notes</u></h2>`) followed by `## Notes`
     gives `notes` and `notes-1`.
   - A suffix that another heading already produced is skipped: `Intro`,
     `Intro`, `Intro-1` give `intro`, `intro-1`, `intro-1-1`.

Entries link the generated id, except one case. With a V4 bookmark owner, a
bookmarked heading's HTML is `<h2 id="bm-<name>">`, which GitHub keeps beside
the generated id, so its entry links the stable `#bm-<name>`. Its text slug
still counts for de-duplication: `<h2 id="bm-anchor">Marked</h2>` followed by
`## Marked` links `#bm-anchor` and `#marked-1`.

Link destinations hold the raw id. CommonMark renderers percent-encode
non-ASCII characters in `href`, and browsers match the decoded fragment.
GitHub prefixes generated ids with `user-content-` and resolves plain `#id`
links to them.

Empty and whitespace-only headings have no Markdown form, so export keeps
them as raw HTML, and GitHub slugs that HTML like any other:

- A whitespace-only heading (`<h2>   </h2>`) gets one `-` per space (`---`),
  and de-duplication counts it (a second one is `----1`). Its entry is
  "Untitled heading" linking that id. Tabs and line breaks are deleted in
  step 4, so `" \t "` gives `--`.
- An empty heading (`<h2></h2>`) gets the empty id. It still counts for
  de-duplication.

Some headings are listed as plain, unlinked text, and each reports
`markdown-feature`:

- A heading whose slug is empty: an empty heading, or one with only emoji or
  symbols. It has no usable fragment.
- A heading in an HTML fallback block whose rendered `<h1>`–`<h6>` elements
  cannot be matched one to one with the block's headings, so their text is
  not predictable. This is a safeguard; Breditor's own HTML export always
  matches. These headings are left out of de-duplication.

Other renderers may need their own ids. In that case, leave the option off
and let the renderer build its contents.

- `rehype-slug` and other `github-slugger` pipelines (remark/rehype, MDX,
  Docusaurus) de-duplicate the same way. However, `github-slugger` builds its
  character set from Unicode general categories rather than `\p{Word}`, so
  rare characters (letter numbers, Other_Alphabetic symbols, joiners) can
  differ.
- `rehype-slug` sees raw HTML headings only with `rehype-raw`, and it leaves
  a heading that already has an `id` unslugged. Either can shift duplicate
  suffixes after an HTML heading.
- GitLab's renderer collapses repeated hyphens.
- Sites with a custom slugify will differ.

**Import does not detect contents.** `importMarkdown` reads a generated
section back as what it is: a paragraph and a nested bullet list. Nothing
recognizes or rebuilds a contents block, so a hand-written list of links is
never mistaken for one, and a document never gains a contents block it did
not have. The `#id` links follow the ordinary rules. A V4 bookmark owner keeps
ids in the ASCII bookmark grammar (`#intro`) as internal links, which stay
unresolved because imported headings have no bookmarks. Every other fragment
link (all fragment links for other owners, and non-ASCII ids such as
`#café` for V4 owners) is dropped. Its text is kept and the link reports
`unsafe-link`. To regenerate the section after
editing, delete the imported list and export with `contents` again.

HTML inline fragments retain text scope; explicit blocks use flow. Hosts may
request flow or grid admission explicitly, but native kind/shape checks still
reject incompatible content. HTML merged cells use relative, complete,
version-one source-partition wrappers so covered cells' independent text,
headers and media survive reimport without exposing source identities/clocks.

The package guide lists its [supported values and limits](../packages/breditor-interchange/README.md).
The Word/Docs/Excel fixtures are representative markup snippets, not a claim of
application-native clipboard certification. They cover list metadata, stylesheet
classes, Unicode, formatting, nested lists, merges, captions and asset references.
Unsupported content has a loss, compatibility notice or closed rejection result.

### Subscript and superscript

The two scripts are exclusive in conversion, matching the editor commands
(see the [standard profile](../packages/breditor-experimental-rich-content/README.md#subscript-and-superscript)).

| Direction | Behavior |
| --- | --- |
| HTML import | `<sub>`/`<sup>` and `vertical-align: sub\|super` (inline style or a matched stylesheet rule, in cascade order) each set one script and remove the other. Nested scripts resolve innermost-wins: `<sup>a<sub>b</sub></sup>` is `a` superscript, `b` subscript. Browsers add a nested shift to its ancestor's, so a script that contradicts or resets an ancestor's script (`b` here, or a `baseline` span inside `<sup>`) reports `style-approximation`; same-script nesting and `inherit` do not. On one element the style beats the tag. `baseline`, `initial` and `unset` reset to no script; `inherit` restores the parent's script. Other values (`top`, `middle`, lengths) keep the inherited script and report `unsupported-style`. Word desktop `<sub>`/`<sup>` and `MsoFootnoteReference` class rules, Word Online `vertical-align` spans, and Google Docs `vertical-align:sub\|super\|baseline` spans use this same path. |
| HTML export | `<sub>`/`<sup>`. A stored run carrying both literals exports as `<sup>` only, reporting `style-approximation`. A round trip then stays fixed. |
| Markdown | CommonMark has no script syntax. Export keeps the block as sanitized raw HTML (`<sub>`/`<sup>`, `markdown-feature` compatibility notice). Import reads raw `<sub>`/`<sup>` through the HTML rules above. |
| DOCX | `w:vertAlign w:val="subscript"\|"superscript"`. A stored conflict writes `superscript` and reports `style-approximation`. |
| XML | Lossless: each stored literal, including both on one run, is a `breditor:format`. |

Captured producers: GitHub's Markdown renderer, Chromium, Firefox and WebKit
clipboard copies of its render, Cocoa HTML Writer and Word for Mac's clipboard all
keep every script run (`H<sub>2</sub>O`, `10<sup>-2</sup>`, adjacent `x<sub>i</sub><sup>2</sup>`)
through import, native admission, Markdown and HTML (see the captured fixtures under
"Task items" below).

Tests: `packages/breditor-interchange/tests/scripts.test.ts` (each direction,
producer markup, HTML, Markdown and paste-to-DOCX round trips, and a
`vertical-align`-only source that imports as script formats, exports as
`<sub>`/`<sup>` and re-imports to the same runs).

### Producer clipboard corpus

`packages/breditor-interchange/tests/fixtures/producers/` adds full clipboard
documents for Word desktop, Word for the web, Google Docs, Google Sheets, Excel
desktop, LibreOffice Writer and Cocoa HTML Writer (Notes/TextEdit/Pages). They
are **reconstructed from documented producer formats**, labeled as such in
each header: Office `mso-list` paragraphs with downlevel conditional markers and
`<o:p>`, VML image fallbacks with `file:` clip sources, Word for the web flat
`data-aria-level` list runs and `EOP` marks, the Docs non-bold GUID wrapper with
fully specified span styles and lists nested directly in lists, Sheets/Excel
cell value/format/formula metadata and merges, LibreOffice relative widths and
temporary images, and Cocoa class stylesheets. They are not captured,
certified application-native clipboard dumps.

`tests/fixtures/captured/` adds **captured** payloads from real producers:
Chromium, Firefox and WebKit clipboard serializers and AppKit's Cocoa HTML
Writer, recorded by `scripts/capture-browser-clipboard-fixtures.mjs` from one
article page and checked against one outline authored from that page (see
[captured producer corpus](HTML_CSS_POLICY.md#captured-producer-corpus)).
`scripts/capture-office-clipboard-fixtures.mjs` adds captured Microsoft Word
and Excel for Mac payloads (`word-desktop-macos.json`, `excel-desktop-macos.json`):
Word copies a document the script writes (a restarted lettered list with nested
roman items, mixed styles, a merged table with a header row and a linked
image), and Excel copies a workbook the script builds (a merged header, blank
cells, number formats, multiline text, formulas and a link). The account's home
directory in producer-local `file:` paths is the only edit. They showed three
import gaps, now closed: Word for Mac writes lists as `<ol>`/`<ul>` runs whose
`<li>` carry `mso-list:lN levelK lfoM`, with a deeper level as a list nested
directly in a list, which now rebuild one nested list (a level-1 item of another
list override restarts it); `<thead>` rows are header rows; and Word's automatic
text color (`color:black;mso-color-alt:windowtext`) is no color.
`tests/captured_office_fixtures.test.ts` compares both with outlines written from
their source content. A third desktop Word capture,
`word-desktop-inline-macos.json`, copies the inline-formatting fixture
(`wordInlineDocument()`): subscripts and superscripts, strike, highlights, text
colour, sizes and families. `tests/captured_word_inline.test.ts` compares its
import with that same source document, run by run. By owner decision
(2026-12-12) it replaces the planned Word for the web sample, which needs a
Microsoft online account. On 2026-12-22 the owner extended that decision to
Office paste as a whole: no Word for the web capture is required, and the
captured desktop Word payloads above (`word-desktop-macos.json` for lists,
tables and images, `word-desktop-inline-macos.json` for inline formatting) are
the Word evidence. The reconstructed Word for the web fixture stays as a
regression input.

Google Sheets (web) is captured too: `google-sheets-web.json` holds the HTML
and text pasteboard flavors Sheets in a signed-in Chrome wrote for range A1:C7
of a throwaway spreadsheet (trashed afterwards). Like the Google Docs capture,
it was copied by hand; there is no capture script. The sheet has a merged bold
centered 14pt header, a shaded bold header row, currency and percent values, an
empty cell, a wrapped two-line cell, a `SUM` result, an in-cell `HYPERLINK`, a
mixed-bold run, red strikethrough text and solid per-cell borders.
`tests/captured_office_fixtures.test.ts` compares its import with an outline
written from the sheet: the 7x3 table with its merged header, the blank cell,
displayed values (no formula reaches the payload), the same-cell `<br>` line
break, the link and the bold, italic, underline, strike and colour runs import
exactly. Sheets writes the header row as ordinary `<td>` cells, so it is not a
header row. Exact notices cover what is dropped: the per-cell borders and
Sheets' `overflow`, `wrap-strategy` and `word-wrap` CSS are `unsupported-style`;
on a V4 owner the stylesheet's bottom vertical alignment and the header fills
are `table-cell-style` (the fill stays as a text highlight); a
table-presentation (V6) owner keeps the fill as the nearest palette token, the
bottom alignment and compact padding, and the table's `border:none`. The
table's `cellspacing`, `cellpadding`, non-zero `border` and `data-sheets-root`/
`data-sheets-baot` attributes are `unsupported-attribute`.
`experiments/rich-browser/captured-producer-paste.spec.mjs` admits, pastes,
restores and re-exports it through the native V4 Wasm owner in Chromium,
Firefox and WebKit, as it does the other captured payloads. The real payload
differs from the reconstructed Sheets fixture: it has no per-cell
`data-sheets-value`/`-numberformat`/`-formula`/`-hyperlink` metadata, it never
closes `<google-sheets-html-origin>`, and padding and vertical alignment sit in
its `td` stylesheet rather than on each cell. None of these needed an importer
change. The reconstructed fixture stays as a regression input for the metadata
attributes.

`tests/producer_fixtures.test.ts` asserts each fixture's exact native outline,
marks, host image-registry calls and complete `{code, count, effect}` notices
through the same `importHtml` admission path. The package guide lists the
[producer conversions and notice policy](../packages/breditor-interchange/README.md#producer-clipboard-shapes).
In brief: Word alphabetic/roman/compound markers become ordered lists with
`list-numbering` (for V4 owners, exact letter/roman markers become styled lists
without it); skipped Word levels nest with `block-structure` rather than
rejecting; `file:` images report `image-reference` without consulting the host
registry; content-free syntax (namespace declarations, document metadata,
conditional markers, legacy doctypes, structural ARIA, no-op CSS values) no
longer produces notices. All resource bounds are unchanged.

Word for the web ordered items that are not provably decimal (CSS
`list-style-type: decimal` plus `%N.`/`%N)` level text) report `list-numbering` for owners without V4 list numbering.

### Task items from GitHub, Notion and Google Docs

Every rich language (V2 and later) has `breditor/task-list` > `breditor/task-item`
with a Boolean `breditor/checked`, a leading paragraph or heading and any flow
after it, including nested task lists. HTML import maps each producer's checklist
markup onto that shape for all owners (no capability is needed). The rules live in
`packages/breditor-interchange/src/task_items.ts`.

| Producer markup | Task item | Checked when |
| --- | --- | --- |
| A leading `<input type="checkbox">` in an `<li>`, directly or inside a leading `<p>`, `<span>` or heading (GitHub `li.task-list-item`, Markdown `- [ ]`, Breditor's own HTML) | yes | the input has `checked` |
| GitHub's editable-issue drag handle (`span.handle` holding only an SVG) before that input | skipped silently | — |
| Notion export and clipboard: `<ul class="to-do-list"><li><div class="checkbox checkbox-on\|checkbox-off"></div> <span class="to-do-children-…">` | yes; children in `div.indented` nest | `checkbox-on` |
| Notion rendered page DOM: `div.notion-to_do-block` with a `role="checkbox"` + `aria-checked="true\|false"` box (or an older `div.checkbox-on\|off`) and a `data-content-editable-leaf` text element | yes; the first leaf is the text, everything else that is not chrome follows as the body | `aria-checked="true"` / `checkbox-on` |
| Google Docs: `<li role="checkbox" aria-checked="true\|false">` with a leading `<img aria-roledescription>` (Docs translates the image's `alt` and role description into the account's UI language, for example `alt="установлен"`, so any value counts; the image is the box, not content), or with `list-style-type: none` | yes | `aria-checked="true"` |
| A leading `<img aria-roledescription="checkbox" alt="checked\|unchecked">` without the item role | yes | `alt="checked"` |
| Notion clipboard (captured), recognized by its trailing top-level `<!-- notionvc: <uuid> -->` comment: an `<li>` whose text starts `[ ]`, `[x]` or `[X]` followed by a space and more text, as in `<li>[x]  Finished task`. In any other HTML such an item is ordinary text | yes; the bracket and the spaces after it are dropped | `[x]`/`[X]` |
| A leading `☐` (unchecked), `☑` or `☒` (checked) glyph in an item whose `list-style-type` (its own, or inherited from its list, inline or from a stylesheet) is `none` | yes; the glyph and the spaces after it are dropped | `☑`/`☒` |
| Word desktop `mso-list` paragraphs whose list marker (the `mso-list:Ignore` span) is exactly `☐`, `☑` or `☒`, as Word writes for checkbox-glyph bullets and for Breditor's own DOCX task numbering | yes; consecutive ones form one task list nested by `levelN`, even across Word's separate open and checked lists (`lN`), and report no `list-numbering` | `☑`/`☒` |

Ordinary items in the same list stay ordinary: a run of task items and a run of
ordinary items become adjacent task and bullet lists, as before. Notion writes
every to-do block as its own `<ul class="to-do-list">`, so adjacent ones (with
only whitespace between) join into one task list.

Notion page DOM is handled only for `notion-to_do-block` blocks; every other
Notion block (text, headers, callouts, tables, images, toggles…) converts exactly
as the same markup without Notion's classes would. A to-do block converts as a
task only with checkbox evidence (`aria-checked` `true`/`false` or
`checkbox-on`/`off`) and a text leaf; otherwise it too converts as ordinary
markup, so it never silently becomes an unchecked task. Inside a to-do, only
chrome is dropped: layout wrappers that hold no text and no content element, the
checkbox and its SVG, and the first leaf's own styles (its checked-state
line-through). Everything else in the block follows the first leaf, in document
order, as the task's body: further leaves become paragraphs, child to-dos become a
nested task list, other child blocks, images, tables and stray text convert as
ordinary markup with that markup's usual notices. Consecutive to-do blocks are one
task list. `data-token-index` on a `<span>` (Notion's run index) reports nothing
anywhere.

Consumed checklist markup reports nothing: the checkbox inputs, images and boxes,
Docs' `role="checkbox"`/`aria-checked`, the suppressed marker
(`list-style-type: none` on the item, or on a list whose every item is a task),
the `display`/`vertical-align` that place a Docs checklist paragraph beside its
box, and GitHub's hovercard and analytics data on issue, pull request, commit and
mention links (`a.issue-link`, `a.user-mention`, `a.team-mention`,
`a.commit-link`). Those references stay ordinary links to the same URL.

**Strike-through heuristic.** Google Docs, Notion and glyph checklists draw a
checked item's text struck through as checked-state presentation, and Breditor
renders the checked state itself. A strike is therefore removed only when all of
these hold: the item is checked; its checkbox evidence comes from a producer that
strikes checked items (Docs' checkbox image, Notion's `div.checkbox` box, a
glyph); and every text run of the item's leading paragraph or heading is struck.
Limits: the heuristic cannot tell an author's deliberate whole-item strike on such
an item from the producer's, so that strike is lost too; a strike on later blocks
of the item is never touched. Partly struck items, unchecked items, GitHub and
Markdown items (`<input>`), Docs role items without the box image, and Notion page
DOM (whose strike is on the leaf's own style, which is not imported) keep strikes
exactly. Other inline formatting (bold, italic, code, links, colors and sizes,
with the usual Docs notices) is kept.

No notice is specific to task items: content a task item keeps only as text
converts and reports exactly as it does elsewhere. Notion date and reminder
mentions (`<time>@December 4, 2026</time>`) keep their text and report
`unsupported-element`; person mentions (`<span class="user">@Ada</span>`) keep
their text; page-DOM mention tokens keep their text and report their editor
attributes and styles.

**Google Docs smart chips.** Docs writes each smart chip as a `<span>` (or
`<a>`) whose `data-rich-links` attribute holds a JSON object with a `type`.
Breditor has no chip entities, so HTML import keeps the nearest representation
and reports one `smart-chip` notice per chip for what is lost. This applies in
task items and everywhere else (`src/smart_chips.ts`).

| Chip `type` | Imports as | Lost |
| --- | --- | --- |
| `date` | the date text as Docs displays it, in the account's UI language (`15 дек. 2026 г.`) | the date value and its display format |
| `dropdown` | the selected value's text (`Draft`) | the option list, the other values and their colours |
| `first-party-link` (a file chip) | its title, linked to the file URL of Docs' surrounding `<a>` | the file type |
| `person` | the name, as a `mailto:` link to its `per_e` email when that email is valid and the chip is not already inside a link; the owner's link policy decides as for any `<a href>`, so the default policy keeps only the name and reports `unsafe-link` | the person's account identity |
| any other type (`place`, `event`, …) | its text | the chip data |

A person chip does not become a Breditor mention: a mention needs the host's own
entity ID, which a Docs chip does not carry. `data-rich-links` that is not a JSON
object with a lowercase `type` token, or that is on any other element, stays an
`unsupported-attribute`. The date, dropdown and file chips, including a date chip
and a dropdown chip inside checklist items, are covered by a captured Docs
clipboard (`google-docs-smart-chips.json`, a throwaway document with its document
ID replaced by a placeholder). Docs offered no person chip for an address outside
the account's contacts, so the person cases are reconstructed
(`packages/breditor-interchange/tests/smart_chips.test.ts`).

Captured producer output (not reconstructions) backs these rules too:
`scripts/capture-script-task-fixtures.mjs` records GitHub's own Markdown renderer
(`gh api markdown`), Chromium, Firefox and WebKit's clipboard copies of that render,
AppKit's Cocoa HTML Writer and Microsoft Word for Mac's clipboard for one checklist
with subscripts and superscripts, in
`packages/breditor-interchange/tests/fixtures/captured/script-task/`. Each is compared
with one outline written from the source
(`packages/breditor-interchange/tests/captured_script_task.test.ts`) and admitted,
pasted, reopened and re-imported through the real Wasm owner in Chromium, Firefox and
WebKit (`experiments/rich-browser/task-list-paste.spec.mjs`). Cocoa HTML Writer writes
no checkboxes, so its items are plain list items; that is the producer's output, not an
import loss.

False positives are avoided by position and context:

- A `☐`/`☑`/`☒` in an item that draws its own bullet or number, later in an
  item's text, or outside lists is ordinary text.
- A checkbox that is not the item's first content (`<li>Pick <input
  type="checkbox"> one</li>`), inside a `<label>`, or outside a list item is a
  form control: it is removed with `removed-content`, as before.
- `role="checkbox"` outside a list item, with `aria-checked="mixed"`, or on an
  item that still draws its own bullet and has no Docs checkbox image (a settings
  list) is not a task; the attributes report `unsupported-attribute` and any
  strike is kept.
- A checkbox image with another `alt` stays an ordinary (unresolved) image.

Export and round trip: HTML export writes `<ul><li><input type="checkbox" disabled
checked>…</li></ul>` and Markdown export writes `- [ ]` / `- [x]`, nested by
indentation; both re-import to the same task tree. When a task item's leading
block needs HTML in Markdown (a styled paragraph, a block direction, Docs' font
runs, or any heading, since `- [x] ## Title` is a paragraph in CommonMark), the
item is written as `- <p …><input type="checkbox" disabled checked>…</p>` (or
`<h2 …>`), which import reads back as the same checked task. That form is for
Breditor round trips first: it is valid CommonMark raw HTML, but other renderers
need not show it as a task. GitHub's HTML sanitizer, for example, may drop the
`<input>`, leaving a plain bullet whose checked state is lost there (the
`markdown-feature` compatibility notice already marks the block as HTML).

The fixtures in `packages/breditor-interchange/tests/fixtures/task-lists/` are
**reconstructed** from each producer's documented markup and say so in their
headers; none is a captured clipboard dump. `tests/task_list_producers.test.ts`
asserts their exact outline, marks and notices, the false positives and the
round trips; `experiments/rich-browser/task-list-paste.spec.mjs` admits the same
fixtures through the real Rust/Wasm V4 owner, pastes, checkpoints, reopens and
round trips them.

Rich V4 owners, local and shared (`SharedRichEditor` over a V4 room reports the same
capabilities as a local V4 owner), report `supportsListNumbering()`.
For them, `<ol type>`, `list-style-type` and `reversed` map to native ordered-list
numbering, HTML export emits them and Markdown export falls back to HTML for
letter, roman or reversed lists. Word flat lists map too: Word desktop `a.`/`A.`/
`i.`/`I.` markers (with `.` or `)`) become lower/upper alpha or roman lists with
their start (ambiguous letters follow the open list's next ordinal and style),
and Word for the web items whose `list-style-type` is a native style and whose
`data-leveltext` is `%N.`/`%N)` keep that style. Those exact mappings report no
`list-numbering`; parenthesized, compound or unprovable formats keep the closest
style and are still reported. Other owners keep the original conversion and
notices exactly. See [RICH_LANGUAGE_V4.md](RICH_LANGUAGE_V4.md) and the
[package guide's mapping table](../packages/breditor-interchange/README.md#ordered-list-numbering-candidate-rich-v4-owners).

V4 owners also report `supportsTextLanguage()`. For them, `lang` and `xml:lang`
on inline or block elements become the native `breditor/text-language` format on
every text run below (canonical case; `lang=""` clears an inherited value;
malformed, private-use or extension tags report `unsupported-attribute`), HTML
export emits `<span lang>`, and Markdown export falls back to HTML for tagged
runs with a `markdown-feature` notice. Other owners keep accepting and dropping
`lang`/`xml:lang` silently.

V4 owners also report `supportsImageLinks()`. For them, an `<img>` inside a safe
`<a href>` (including `<figure><a href><img></a><figcaption>`) becomes the
image's own `breditor/image-href` (plus `image-link-new-window` for
`target="_blank"`); unsafe or out-of-subset targets report `unsafe-link` and a
decorative image keeps no link (`image-alt`). HTML export wraps only the image
in `<a>`, and Markdown export writes `[![alt](src)](href)` for same-window links
that round trip, else HTML with `markdown-feature`. Other owners keep dropping
the link around an image silently. See [RICH_LANGUAGE_V4.md](RICH_LANGUAGE_V4.md).

V4 owners also report `supportsDetails()`. For them, `<details>` becomes a
collapsible section: the first `<summary>` child is its summary (one inline line;
block markup inside it is flattened or moved into the body with
`block-structure`), `open` becomes persisted open state, a missing summary becomes
an empty one (`block-structure`) and an empty body gets one empty paragraph.
Sections nested deeper than 8 are lifted (`block-structure`). HTML export writes
`<details [open]><summary>…</summary>…</details>`; Markdown has no syntax, so a
section falls back to a safe HTML block with `markdown-feature`, which reimports
exactly. Other owners keep the original conversion: `<details>`/`<summary>` are
unwrapped into ordinary flow (the summary becomes a paragraph) with
`unsupported-element`, and `open` reports `unsupported-attribute`.

V4 owners also report `supportsMentions()`. For them, the exact span
`<span class="breditor-mention" data-mention-kind data-mention-id>@label</span>`
becomes a mention (kind, id and the label snapshot); anything else stays text.
HTML export writes that span around each mention's styled pieces; Markdown has no
mention syntax, so a block with a mention falls back to safe HTML with
`markdown-feature`, which reimports exactly. Other owners import the span as
plain `@label` text.

V4 owners also report `supportsTableCaptions()`. For them, a table's first
`<caption>` becomes the table's trailing caption paragraph (one paragraph imports
without a notice; a leading heading is converted and further or unsupported blocks
stay as flow before the table, each with `block-structure`). HTML export writes
`<caption style="caption-side:bottom">` as the table's first child so browsers
render it below the grid. Explicit unsupported placements report
`unsupported-style` on import. GFM tables have no caption, so a captioned table
falls back to the same safe HTML with `markdown-feature`.
Other owners keep the original conversion: `<caption>` content becomes flow before
the table with `block-structure`.

V4 owners also report `supportsPageBreaks()`. For them, Word's
`<br clear=all style='page-break-before:always'>`, Google Docs'
`<hr style="page-break-before:always;display:none">` and an empty `<div>` with a
forced break each become one root-level page break; forced breaks declared on content
blocks become page breaks around them (collapsed at the content edges and next to
another break); breaks below the root are removed with `block-structure`. HTML export
writes `<div style="break-after:page;page-break-after:always"></div>` (exact round
trip); Markdown falls back to it with `markdown-feature`. Other owners keep the
original conversion (`unsupported-style`, a line break, `removed-content`). See
[PAGINATION_AND_PRINT.md](PAGINATION_AND_PRINT.md).

V4 owners also report `supportsBookmarks()`. For them an `id` on `<p>`, `<h1>`–`<h6>`
or `<pre>`, or an `<a name>`/`<a id>` inside one, becomes the block's bookmark and
`href="#name"` an internal link (a `bm-` prefix is removed on both sides); invalid,
duplicate and extra anchors report `unsupported-attribute`. Export writes
`id="bm-<name>"` and `<a href="#bm-<name>">` (exact round trip); Markdown falls back
to that HTML with `markdown-feature`; DOCX writes `w:bookmarkStart`/`w:bookmarkEnd` and
`w:hyperlink w:anchor`. Other owners keep the original conversion (ids dropped,
`<a name>` → `unsupported-attribute`, `href="#…"` → `unsafe-link`). See
[RICH_LANGUAGE_V4.md](RICH_LANGUAGE_V4.md#slice-8-bookmarks-and-internal-links-audit-gap-document-utilities).

### Rich notes (V6 slice 18)

Rich footnotes and endnotes ([RICH_LANGUAGE_V6.md](RICH_LANGUAGE_V6.md),
slice 18) are a `breditor/note-reference` format on one anchor grapheme and
note bodies in the trailing `breditor/notes` container. Numbers are derived on
export: each kind counts its referenced notes in first-reference order.

- **HTML export** (byte-identical with Rust, `v6-notes` goldens). After the
  anchor, `<sup id="fnref-note-N"><a href="#fn-note-N"
  role="doc-noteref">N</a></sup>` (`endnote` for endnotes; the k-th reference
  to one note gets `fnref-note-N-k`). After the content come `<section
  role="doc-footnotes">` and `<section role="doc-endnotes">`. Each holds one
  `<li id="fn-note-N">` per note with its rich body and a paragraph of
  `role="doc-backlink"` links, one per reference. Email writes the same
  markup as styled `<div role="doc-footnotes">`/`<div role="doc-endnotes">`.
- **Markdown export.** Footnotes are GFM `[^note-N]` markers and
  `[^note-N]: …` definitions when every referenced footnote body is one
  paragraph Markdown can hold exactly. Otherwise footnotes, and always
  endnotes and dangling references, keep the HTML marker and the HTML
  sections with `markdown-feature`.
- **DOCX export.** The first reference to a note is a `w:footnoteReference` or
  `w:endnoteReference`. The body goes to `word/footnotes.xml` or
  `word/endnotes.xml`, written by the ordinary block writer, with its own
  relationships part for links and images. Word notes have exactly one
  reference and cannot nest. So a repeated reference, or one inside a note
  body, is its number as superscript text (`style-approximation`). A note
  only referenced from inside note bodies is dropped (`removed-content`).
  Endnotes number in decimal (`w:endnotePr`).
- **ODT export.** The first reference is a `text:note` with
  `text:note-class="footnote"|"endnote"`, its `text:note-citation` and the
  body blocks in `text:note-body`. A repeated reference is a `text:note-ref`
  to that note.
- **EPUB export.** Markers are `<a epub:type="noteref">`. A footnote is an
  `<aside epub:type="footnote">` at the end of the content document of its
  first reference. Endnotes are `<aside epub:type="endnote">` in a `<section
  epub:type="endnotes">` at the end of the last content document.
- **Losses.** A dangling reference (no stored note) is written as "?" with
  `note-dangling`, once per reference. A stored note with no reference is
  dropped with `note-unreferenced`.
- **Import** (owners reporting `supportsNotes()`; other owners keep the
  plain-text footnote extension or drop the notes, as before). HTML import
  reads:
  - `<sup><a href="#id">` and `<a role="doc-noteref">` markers;
  - `<section role="doc-footnotes">` and `<section role="doc-endnotes">`
    lists, and the plain extension's `class="footnotes"` list as footnotes;
  - Word HTML (`mso-element:footnote-list`/`endnote-list`, `_ftnN`/`_ednN`);
  - Google Docs (`#ftntN` with its trailing `<div>`).

  Back-links are dropped, and so is a paragraph they leave empty. A
  Breditor "?" marker stays a dangling reference. Markdown footnotes import
  the same way. DOCX import reads `word/footnotes.xml` and
  `word/endnotes.xml` (other owners report `note`). The reference format goes
  on the last grapheme before the marker, or the first one after it when
  nothing precedes. A marker in a block with no text, and a note no marker
  names, are dropped with `removed-content`. Imported notes get fresh ids `n1`,
  `n2`, … in first-reference order.

Remaining gaps: real captured clipboard dumps per producer/platform/version,
Word for the web non-decimal formats (reported, rendered as decimal),
Excel/Sheets hidden rows and columns (still rejected), cell
vertical alignment, and Word VML-only images without an `<img>` fallback.

### Merge fields and template slots (V6 slice 19)

A merge field ([RICH_LANGUAGE_V6.md](RICH_LANGUAGE_V6.md), slice 19) is a
`breditor/merge-field` format whose text is whole copies of its label. A
template slot is a `breditor/template-slot` container with a unique name, a
label and an optional required flag. Import recognizes both only for an owner
reporting `supportsTemplates()`. Older owners import the label and content as
ordinary text.

- **HTML** (both ways, byte-identical with Rust, `v6-templates` goldens).
  `<span data-merge-field="name" data-default="…">` around the label's styled
  pieces, and `<div data-template-slot="name" data-label="…" data-required>`
  around the slot's flow.
- **Markdown export.** Each label and each slot's content is ordinary text,
  with one `markdown-feature` notice per field run and slot.
- **DOCX** (both ways). A field is a complex `MERGEFIELD name \* MERGEFORMAT`
  field whose cached result is the label. Word has no default value, so a
  default reports `removed-content`. A slot is a block content control: the
  `w:alias` is the label, and the `w:tag` is the name, with ` required`
  appended for a required slot.

  On import, a `MERGEFIELD` (complex or `w:fldSimple`) whose name obeys the
  name law becomes a field labelled by its cached result. A result outside
  the label law stays plain text (`field`). A content control whose tag and
  alias obey the slot law becomes a slot. A control inside a slot converts as
  its content. So does a control that reuses an earlier slot's name
  (`block-structure`).
- **ODT export.** A field is a `text:database-display` of the column `name`
  showing the label, styled as its first piece. Differing piece styles report
  `style-approximation`, and a default reports `removed-content`. A slot is a
  `text:section` named by the slot. ODF keeps no label or required flag, so a
  slot reports `unsupported-attribute`. Inside a list item, where ODF has no
  section, the slot writes its flow (`block-structure`).

### Running header, footer and page fields (V6 slice 10)

The running content lives on the document root (`breditor/page-header`,
`page-footer`, `page-first-different`, `page-first-header`,
`page-first-footer`). Clipboard records never carry root properties, so only
whole-document exports write it, and the HTML and Markdown fragment exports
(`exportHtml`, `exportMarkdown`, paste and copy) neither write nor report it.

- **DOCX export.** Each present text becomes a `word/headerN.xml` or
  `word/footerN.xml` part with one centred paragraph; `{page}` and `{pages}`
  are `PAGE` and `NUMPAGES` simple fields. The section references them as
  `default`, and `firstPageDifferent` adds `w:titlePg` and `first` references
  for the present first-page texts (an absent one prints blank). A stored value
  outside the running-text law is dropped (`unsupported-attribute`). Whole-set
  exports write none.
- **DOCX import.** `readDocxPageContent(bytes)` (`@breditor/interchange/docx-import`)
  reads the last section's default and first-page headers and footers back as
  page content (`null` without any); the host applies it with
  `setPageRunningContent` after `importDocx`, which keeps reporting the
  references as `page-layout`. Paragraphs join with a space
  (`block-structure`); `PAGE` and `NUMPAGES`/`SECTIONPAGES` fields become
  `{page}`/`{pages}` and other fields keep their cached text (`field`); tabs,
  breaks, even-page headers and earlier sections report `page-layout`;
  drawings, tables and text past 256 characters report `removed-content`.
- **ODT export.** The `Standard` master page gets `style:header` /
  `style:footer`, and with `firstPageDifferent` also `style:header-first` /
  `style:footer-first`, with `text:page-number` and `text:page-count` fields.
  ODT import does not exist.
- **HTML page export.** `exportHtmlPage(owner, clipboard, metadata,
  {pageContent})` adds a `<style>` with the same `@page` margin boxes as rich
  print; `pageRunningContentOf(documentJson)` reads the content from a native
  document. Only Chromium prints margin boxes.

### Email HTML export

`exportEmailHtml` writes admitted content as email HTML. Every presentation is
an inline `style`, and there is no stylesheet, script, event handler or
class-based styling. An optional preset adds a centered wrapper table with
backgrounds, plus a title and hidden preheader. Its content column is fluid up
to the bounded preset width (`width:100%;max-width:<width>px`), so it shrinks
on phones; a fixed-width table inside MSO conditional comments gives Outlook's
Word engine, which ignores `max-width`, the preset width.
Every email page (`page` option) declares `<meta name="color-scheme" content="light">`,
because the exported colors assume a light page: without it, Apple Mail in dark
mode lightens the text but keeps highlight backgrounds, and highlighted text
becomes unreadable. Import removes exactly this tag without a notice when the
page has an exact content root. A fragment has no head, so its host adds the tag.
Its notices are the ordinary HTML exporter's notices. An inline-only (`text`)
transfer is written as one paragraph and reports `block-structure`.

The design keeps decoration separate from meaning. Each element carries one
fixed decoration prefix from a closed library table (`html_email.ts`),
followed by the same semantic declarations that `exportHtml` writes. Margins,
borders, code panels and caption colors are decoration. Alignment, colors,
sizes, fonts, indent and list markers are semantic. On import, an exact
`data-breditor-email="content"` root has its fixed prefixes and table
attributes (`border="1"`, or `border="0"` on a `role="presentation"` layout
table, with `cellpadding="6" cellspacing="0"`) removed before ordinary conversion, so the output re-imports through
`importHtml` or `importHtmlPage` with the same semantics and no notices.
`importHtmlPage` also returns the preset geometry and preheader as
`value.email`. Inexact markup is left to ordinary conversion and its notices.

Logical `start`/`end` alignment gets a physical `left`/`right` fallback that
follows the block's own direction, or the page direction when the block has
none. An `auto` direction gets no fallback, because only the client can
resolve it. Explicit block directions and the page direction are repeated as
`dir` attributes for clients that drop CSS `direction` or the `<html>` element. A block with its own
`ltr` or `rtl` direction and no alignment would otherwise inherit the physical
alignment of the layout cell or a table cell, so it also gets `text-align:left`
or `right` (its own start) right after its `direction`; only this fallback is
written there, and the email import removes it.

A table whose authored column widths add up to more than the content box (the
preset width less the content cell's 24 px padding on each side; 552 px
without a preset), and every table nested in one, is written fluid so it
shrinks with the column instead of making the message scroll sideways:
`width:100%;table-layout:fixed;max-width:<authored total>px` after the fixed
table decoration, each `<col>` keeps its pixel `width` attribute and adds
`style="width:<share>%"` (its share of the total, at most four decimals), and
its cells use a decoration variant that adds
`word-break:break-word;overflow-wrap:anywhere;padding:clamp(2px,1vw,6px) clamp(2px,1vw,8px);font-size:clamp(12px,3.4vw,16px)`.
On a 360–400 px phone that shrinks cell padding to about 4 px and text to
12–14 px, so an 8-column table keeps short words on one line; from a 600 px
viewport up, and in clients that drop `clamp()` or `vw` (the earlier
`padding:6px 8px` and the inherited 16 px then apply), cells look as before.
No `<style>`, media query or scroll container is used. Tables that fit are unchanged.
The importer removes the fluid form only when it is exact: one attribute-free
`<colgroup>` of `<col>` elements with only `width` and `style`, a `max-width`
equal to their sum, and each share recomputed from its width. Otherwise the
table's style is left to ordinary conversion and its notices. Outlook's Word
engine ignores `table-layout` and `max-width` and reads the pixel column
widths inside its fixed-width MSO column.
The export also checks the import depth bound (`interchangeLimits.depth`,
counted from `<html>`), so content that the content root and preset tables
would push past the bound fails with `resource-limit` instead of producing
markup that would exceed that depth bound on re-import; no other import bound
is checked on export. Deeper email markup fails import with the same
code; the depth walk is iterative.
The [package README](../packages/breditor-interchange/README.md#email-html-with-inline-styles)
lists the API, bounds and client limits.

#### Email profile

`createEmailProfile(options?)` is the setup helper for an email editor. It is
pure: it validates the options, reads no document and changes nothing. A valid
setup returns `{ok: true, profile}`:

- `layout`: the resolved preset (width, backgrounds, preheader);
- `features`: every email content feature with its effective value
  (`emailProfileFeatures` lists the defaults; `fontFamily` and `generalHtml`
  are off by default);
- `safeStyles`: the CSS properties the export may write inline;
- `controls`: the standard toolbar control ids to keep, so a host filters its
  toolbar with `profile.controls.includes(control.id)`;
- `exports`: `["fragment", "page"]`;
- `exportHtml(owner, clipboardJson, page?)`: `exportEmailHtml` with the
  profile's layout and image policy. Disabled features are output policy too:
  their formats (and alignment) are removed before export and reported as
  `unsupported-style`. Rich V6 General HTML (stored elements and attributes)
  is written only with `generalHtml: true` (`exportEmailHtml`'s
  `generalHtml` option); otherwise it is removed with `html-feature`.

Invalid options return `{ok: false, diagnostics}`. Each diagnostic has a
`code`, a dotted `path` and a message:

- `unknown-option` for a name that is not an option or feature;
- `unsupported-feature` for enabling content that mail clients cannot render
  (`emailUnsupportedFeatures`: video, audio, iframes, embeds, scripts, forms,
  math, diagrams, stylesheets, web fonts, animations, comments, page breaks);
  disabling one is accepted;
- `invalid-value` for a wrong type or an out-of-range preset value.

## Native Rust export

A server can export a document without a JavaScript runtime.
`breditor_core::rich_content::export_rich_html` and `export_rich_markdown`
(feature `experimental-rich-content`) take Document V2 JSON and return the
same result as the TypeScript `exportHtml` and `exportMarkdown` with default
options over that document's root as `flow` content: the same bytes, the same
aggregated losses, or the same failure code. `RichExportOptions::bookmarks` is
the source language's bookmark capability
(`CompiledSchema::supports_rich_bookmarks`, rich V4), as the TypeScript owner's
`supportsBookmarks()`. `RichExportOptions::link_policy` is its link URL
policy (`CompiledSchema::rich_link_policy`): `SafeLinkV2` for rich V5 keeps
canonical `mailto:`, `tel:` and `sms:` links, as the TypeScript owner's
`linkPolicyVersion()` of `2` does. `RichExportOptions::for_schema` derives both
from a compiled language. The reference relay serves it as
`GET /documents/v1/rooms/{room}?format=html|markdown`
([Document server API](DOCUMENT_SERVER_API.md#rest-endpoints)).

The port covers the whole V4 profile and the opt-in footnote and ruby
extensions: blocks, layout, lists and task lists, tables with merges,
captions, widths and alignment, images, sections, page breaks, mentions,
text language, bookmarks and internal links. The Markdown exporter only uses a
Markdown spelling that re-parses to the same text and formats. That check runs
a Rust port of the `markdown-it` 15 inline parser it uses, with markdown-it's
Unicode punctuation table and its `mdurl`/punycode link normalization.

Not ported: importers, email HTML, complete pages, DOCX, EPUB and the
Markdown contents section. `export_rich_html`/`export_rich_markdown` have no
image URL policy, so every image is written as its alternative text with an
`image-reference` loss, as TypeScript does without `exportImage`.
`export_rich_html_with_images`/`export_rich_markdown_with_images` take the
host policy (asset id and generation to URL) and match TypeScript with an
`exportImage` callback returning the same URL, including Markdown's
`![alt](<url>)` round-trip check (the image rule, its label children and
`join_alt` are ported). Two documented narrowings keep the port exact for the
URLs it accepts: a URL is used only when it is already its own canonical
`safeLinkV1` form (TypeScript would canonicalize another one; Rust writes alt
text), and a Markdown link destination holding a character reference (`&name;`,
`&#…;`) never counts as round-tripping (named references are not ported), so
such an image stays HTML. The goldens export every document that has images a
second time under a fixed URL policy. Link targets use the native `safeLinkV1`
check (`safeLinkV2` for a V5 source, where a contact link is always written
without `target`/`rel`). For an admitted document this matches the TypeScript canonicalizer, with
one exception: an `xn--` host label that is real punycode under the native
check but that a WHATWG URL parser's UTS #46 validation rejects. TypeScript
drops that link with `unsafe-link`; Rust keeps it.

The differential test `crates/breditor-core/tests/rich_export_goldens.rs`
checks that every document is admitted natively and that both exporters match
the goldens in `tests/fixtures/rich_export_goldens.json`. The goldens hold
more than 900 cases: hand-built V4, footnote/ruby and V3 documents, the frozen
V4 checkpoint, imported producer fixtures, every GFM spec example imported as
Markdown, and 250 seeded random documents built to stress emphasis, escaping
and link spellings. They are generated from the TypeScript exporters by
`packages/breditor-interchange/tests/rust_export_goldens.test.ts`. That test
runs with the interchange units in PR CI and fails when the committed goldens
or the ported punctuation table are stale. Regenerate with
`node scripts/update-rust-export-goldens.mjs` (`--check` only compares), then
run `cargo test -p breditor-core --features experimental-rich-content --test
rich_export_goldens`.

## Enable browser clipboard conversion

Direct local/shared DOM mounts accept `clipboardInterchange: adapter`. Managed
`openLocalEditor`, `openLocalDocumentEditor`, `openSharedEditor` and
`openSharedDocumentEditor` accept a factory for their actual native owner:

```ts
import {openLocalDocumentEditor} from "@breditor/editor";
import {createRichInterchange} from "@breditor/interchange";

const editor = await openLocalDocumentEditor({
  host,
  selectionEditing: "document-v1",
  rangeEditing: "general-v1",
  richLanguage: 3,
  clipboardInterchange: core => createRichInterchange(core),
  onInterchange: report => showInterchangeNotice(report),
});
```

The port imports no foreign parser. Omitting it preserves the existing
private/plain clipboard path and file handling. Enabling it requires the complete
adapter and matching native admission. The factory runs before host DOM mutation
and must not publish edits. Startup failure uses the existing cleanup and host
rollback contracts.

Opted-in paste prefers private Breditor content, then advertised HTML, then
advertised `text/markdown`. By default ordinary plain text is never guessed as
Markdown; the separate `markdownPaste: "detect"` opt-in below changes that only
for a text/plain-only clipboard. Advertised empty rich/foreign content, conversion failure and native refusal do
not fall through to another representation. Rich/foreign content wins over an
accompanying image file; file-only insertion retains the explicit asset host.
Grid selections request native grid admission, rejecting incompatible shapes
atomically rather than converting them to prose.

A failed conversion leaves the document unchanged and reports one error to the
status line and `onError`. Two adapter codes get their own wording, and no other
error detail is shown:

- `empty`: "Clipboard html had nothing to insert: all of its content is hidden
  or removed". Every element was hidden or removed, for example by
  `<style>body{display:none}</style>` or `<p hidden>`. The content is not
  rejected; there is just nothing visible to paste. A stylesheet that hides only
  some elements (`<style>p{display:none}</style><p>Hi</p><h1>X</h1>`) imports
  the rest and reports `removed-content`.
- `resource-limit`: "Clipboard html exceeded an import size limit" (see the
  package guide's
  [HTML import resource limits](../packages/breditor-interchange/README.md#html-import-resource-limits)).

Every other failure is "Clipboard html conversion was rejected" (or `markdown`).

Copy/Cut prepares HTML and Markdown before touching the clipboard. It writes
plain text, the private fragment and both foreign formats, verifying retention
of all four byte for byte. Failure may leave a partially written clipboard,
but Cut does not delete editor content. Read-only Cut behaves as Copy. Without
the opt-in, the existing retention requirements apply.

The controller captures the native revision before conversion callbacks. Cut
and Paste retain that guard through the bounded queue. A stale operation has no
success report. Each accepted paste uses one existing native history group,
not a sequence of TypeScript document edits.

`onInterchange` receives a frozen version-one report with the operation,
`sourceRevision`, per-format notices and optional native `destination` projection.
Copy reports follow verified retention; Cut/Paste reports follow accepted native
publication, including queued work. Visible status combines source notices with
caption/code losses. Callback failure cannot rewind an accepted edit. Existing
`onPasteLoss` still receives the destination once. That projection includes
inserted text; the full callback payload is not a content-free diagnostic record.

All four React wrappers take the factory in immutable `initialOptions` and expose
`onInterchange` as a live prop. Callback changes do not reset the owner or history.
Images use the programmatic adapter's explicit `resolveImage` and `exportImage`
registry policies. Import does not acquire bytes from source URLs or clipboard
companion files.

## Automatic Markdown paste

`markdownPaste: "detect"` is an immutable, off-by-default option on the local
and shared DOM coordinators (and therefore the managed SDK openers and React
`initialOptions`). It requires `clipboardInterchange`; mounting it without the
port throws before any DOM mutation. `"literal"` or omission keeps today's
behavior byte for byte.

```ts
openLocalEditor({
  host,
  clipboardInterchange: core => createRichInterchange(core),
  markdownPaste: "detect",
  markdownPasteNotice: true, // optional built-in "Undo to plain text" notice
  onMarkdownPaste: event => showUndoToPlain(event), // optional host affordance
});
```

Scope. Detection runs only for an ordinary paste event whose clipboard has
text/plain and none of the private Breditor flavor, `text/html` or
`text/markdown` (those keep their existing priority and never reach the
detector). Grid selections never detect. When the text selection is in a code
block, or the native caption/code projection would flatten the converted
content, the coordinator pastes the original text literally instead.
`dom.pasteText(text, "detect-markdown")` keeps its narrow heading-plus-bullets
contract; it does not use this detector.

Detector. `markdown-paste-detect-v1` (`detectMarkdownPaste`, exported from
`@breditor/experimental-rich-content`) is a pure, deterministic line scanner
over the version-one dialect's block and inline syntax. Closed fences are found
first and their lines are masked from every other signal. Weights:

| Signal | Weight | Notes |
| --- | --- | --- |
| `table` | 4 | GFM header row plus a delimiter row with the same 2+ columns |
| `task-list` | 4 | 2+ consecutive `- [ ]` / `- [x]` items |
| `fence` | 3 | at least one closed ```` ``` ```` or `~~~` fence |
| `heading` | 2 each, 2 counted | ATX `#`..`######` + space, at the start or after a blank line, not followed by a code-like line |
| `bullet-list` / `ordered-list` | 2 per run, 2 runs counted | 2+ consecutive items; a lone `* note` is no list |
| `link` / `image` | 2 once | `[text](target)` with a scheme, `mailto:`, `/`, `./`, `../` or `#` target; no brackets in text or target, balanced unnested `( )` allowed in the target |
| `strong`, `emphasis`, `strike`, `inline-code` | 1 each, 3 together | delimiters flanked by whitespace or punctuation |
| `blockquote` | 1 once | `>` lines; e-mail replies quote this way |

The paste converts when the score is at least 4 **and** at least two distinct
kinds are present, or the only kind is `table` or `task-list`. Inline
formatting alone (strong, emphasis, strike and inline code, at most 3) never
converts; a link or image (2) plus two other inline kinds reaches the threshold
without any block syntax. Vetoes keep the text literal: fewer than two
non-blank lines, more than 256 KiB, a unified diff, or a code-like body (two or
more lines that are at least a fifth of the non-blank lines outside fences and
look like source: statement keywords, trailing `;`/`{`/`}`, `=>`/`::`/`->`, a
`$ ` prompt or a bare lowercase `key:` line). The checked-in corpus
(`packages/breditor-editor/tests/fixtures/markdown-paste-corpus.json`) pins the
positive samples and the negatives: prose, single lines, URLs, Unix/Windows
paths and globs, `snake_case`, arithmetic, `*` footnotes, plain dash and
numbered lists, e-mail replies and signatures, shell/Python/JavaScript/Rust
snippets, YAML, unified diffs, psql/MySQL tables, CSV, hashtags, unclosed
fences and log output. A changed rule is a new detector version.

Cost. The detector runs synchronously inside the paste handler, so it is
bounded: every line is cut to its first 4096 UTF-16 units before any test. The
patterns found to backtrack quadratically were rewritten: the table delimiter
row is tested trimmed with an unambiguous pattern, the emphasis letter
requirement is a lookahead, a fence marker run must end where the run ends, and
link text and targets exclude brackets. This is verified by measurement, not
proven: the unit tests' "detector cost" block runs a 43-input review harness
plus targeted cases (~256 KiB each, lines at the scan cap built from every
delimiter and marker) through `detectMarkdownPaste`, and each must finish in
under 250 ms.

Conversion. A detected paste goes through the host's `importMarkdown` (the
version-one dialect, its losses reported through `onInterchange` exactly like a
`text/markdown` paste) and then one guarded native paste, so it is one Undo
step and native schema validation still decides admission. If the adapter
rejects the import, throws, or returns a missing or invalid result, the paste
stays literal (the user never asked for Markdown); a native refusal is reported
like any other refused paste.

Plain-text escape. With the option on, Ctrl+Shift+V (Command+Shift+V on Apple
platforms) arms a one-shot literal paste that reads only text/plain, ignoring
the private, HTML and Markdown flavors too, and never routes clipboard files
when text/plain is present. The chord matches `key` "v" or the physical
`KeyV` code, so it also works on non-Latin layouts. Where the browser delivers
a paste event for the chord (Chrome/Edge/Firefox on Windows and Linux) that
event consumes the escape. Where it does not (Chrome and Safari on macOS), a
task queued from the key press finds the escape unconsumed and starts
`navigator.clipboard.readText()`, which the browser may refuse, in which case
nothing is pasted. The escape stays armed for the next paste event for at most
500 ms after the chord: a paste event that still arrives in that window is
pasted literally and the pending read's result is dropped, so the text is never
pasted twice. Before the read starts, any other key, releasing a modifier or
leaving the surface disarms the escape; once the window ends, a menu paste
detects normally. Any paste event, even after the window, cancels an
outstanding read, so the text is never pasted twice; a read that resolves after
the window with no paste event in between still pastes (a newer chord also
drops it). A toolbar or borrowed control bound to
`shift+v` keeps the chord. The shortcut registry lists the chord as
`paste-plain` when enabled.

Undo to plain text. After an accepted conversion the coordinator calls
`onMarkdownPaste` once (after `onInterchange`) with a frozen
`breditor/markdown-paste-report` version 1 (`detector`, `sourceRevision`, the
published `revision`, `score`, `signals`; no content) and an
`undoToPlainText()` function. It performs one native Undo of the conversion and
then one literal paste at the restored selection, returning `true`; it returns
`false` and changes nothing once used, when called inside `onMarkdownPaste`
itself, after any later publication (local, remote or policy), or while busy,
composing, read-only or disposed. With `markdownPasteNotice: true` the
coordinator creates an empty `role="status"` live region after its status line
at mount and fills it after a conversion with a localized message and an "Undo
to plain text" button (catalog keys `markdownPasteNotice`, `markdownPasteUndo`,
`shortcutPastePlain`); any later publication empties it again. In shared editors a remote publication therefore
retires the offer; ordinary Undo remains the user's own native history.

Evidence. `packages/breditor-editor/tests/markdown_paste_detection.test.ts`
runs the corpus and the routing contract. `scripts/probe-browser-interchange.mjs`
covers local and shared document coordinators over real paired Wasm (one Undo
step, report, notice, `undoToPlainText`, staleness, the escape and code-block
literal paste). `experiments/rich-browser/markdown-paste.spec.mjs` performs a
real system-clipboard Ctrl/Cmd+V and Ctrl/Cmd+Shift+V in Chromium and the
dispatched-event contract in every engine. This is not release qualification.

## Functional checkpoint

The [native interchange checkpoint](archive/qualification/2026-10-16-clipboard-interchange.json)
covers the Rust construction/validation bridge through actual paired local and
shared application Wasm and compiled SDK facades. Its six content shapes are
mixed inline text, a merged table, an image/caption, a grid fragment, a nested
list and the complete rich root. Both explicit and natural history modes are
tested. Complete checkpoints are compared after recovery and future Undo/Redo,
including previous runtimes; no checkpoint fields are excluded.

The local/shared AST comparison excludes only newly authored merge priority
words, whose owners differ. That earlier native bridge checkpoint does not
qualify foreign parsing, system clipboard or release readiness.

The [foreign interchange checkpoint](archive/qualification/2026-10-16-foreign-interchange.json)
adds both converter directions through paired application Wasm: 20 scenarios,
80 foreign content round trips, 48 exact restores and 192 future checkpoint
comparisons, including both offline authors. Covered merge cells retain their
distinct content and media. Four grid pastes and four wrong-shape refusals use
the existing native actions. Conversion-owned IDs are excluded only from foreign
round-trip comparisons; no checkpoint fields are excluded.

The [browser clipboard checkpoint](archive/qualification/2026-10-16-browser-interchange.json)
adds compiled managed local/shared SDKs and all four actual React wrappers,
tested with paired application Wasm and synthetic DOM/clipboard/storage/locks.
It covers both owner and history families, 44 pastes, 44 exact restores,
176 future checkpoint comparisons, 22 durable shared resumes and 32 refused
Cuts with dropped formats. Priority, stale guards, queued reports, host-owned
images and live React callbacks are included.

The subsequent [combined installed checkpoint](archive/qualification/2026-10-16-mixed-workflow-functional.json)
also passes both history policies with two independent authors: representative
Word/Docs/Excel paste, code/caption text-with-losses, whole-document rich Copy/Paste,
offline edits, selective history, exact local/server reopen and actual asset
transfer work together. It reproduced and repaired cumulative peer-update journal
growth without changing existing stored formats or resource ceilings. Retained
timing/lint failures and deferred release gates are recorded separately.

Run `scripts/probe-browser-interchange.mjs` with the paired runtime directories.
`scripts/check-interchange-package.mjs` repeats it using packed archives and bare
package imports, checks consumer types, and verifies parser separation in
production bundles. OS clipboard applications, broader browser reliability and
final release acceptance remain separate qualifications.
`scripts/check-editor-mixed-workflows.mjs` adds the combined workflow using an
explicitly built isolated native host; its full build/reproduction commands and
artifact hashes are in the combined checkpoint.
