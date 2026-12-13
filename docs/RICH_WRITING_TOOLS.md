# Writing tools

Rust derives document counts and a heading outline from the same admitted AST
used for editing. `inspect_rich_writing_tools(&RichDocument)` returns a detached
`RichWritingTools` result. Shared owners expose the same result through
`writing_tools_guarded(&SharedObservation)`, rejecting stale and foreign
publications before reading. Read-only owners are supported.

Optional Wasm/SDK reads and borrowed vanilla/React controls expose these native
results without adding fields to old view, command, document, journal or operation
protocols. Reads do not publish, change selection or pending formats, consume
writer identities, upgrade history or clear Redo. An independent optional native
placeholder policy controls a prompt outside editable content. A separate borrowed
browser controller provides native fullscreen without a document operation or
editor remount.

The [native qualification checkpoint](archive/qualification/2026-10-18-native-writing-tools.json)
passes all 15 selected checks: 2,607 workspace and 596 shared Rust tests/doctests,
two repeated compatibility contracts, strict lint/docs and wasm32 compilation,
472 script tests and 376 existing editor regressions. Three existing script
checks remain skipped. These are native utility and existing regression checks,
not a rebuilt/installed browser utility feature or V1 approval. The subsequent
[browser and installed-package checkpoint](archive/qualification/2026-10-18-writing-tools-browser-installed.json)
passes a frozen 33-check run, including 30 native/SDK/control configurations,
30 managed reopen cases, eight React ownership cases and fresh independent
installed acceptance. Exact earlier readers restore 30 checkpoints and match
120 future history boundaries. These functional results do not close the V1
release gates.

## Count semantics

Counts cover accepted visible body text. Paragraphs, headings and code blocks
are independent text domains. Format runs within one domain are concatenated
before segmentation, so splitting a word, combining sequence, flag or joined
emoji across styles does not change its count. Block boundaries never invent a
separator, join a word or merge graphemes across blocks.

The result distinguishes Unicode word segments, extended graphemes, Unicode
scalars, UTF-16 units, UTF-8 bytes, text-domain count and paragraph count. Body
whitespace and hard breaks count as characters. Empty text domains count as
blocks but not words or characters. An atom-only document can have zero text
domains.

"Characters" in the UI are extended grapheme clusters (UAX #29), so `é` written
as `e` plus a combining accent, a ZWJ family, a flag or a skin-toned emoji is
one character. Scalars and code units stay available for hosts that need them.

The paragraph count (format version 2) counts `breditor/paragraph` blocks with at
least one non-whitespace character (Unicode `White_Space`, so NBSP and the
ideographic space are blank, and U+200B is not). Paragraphs nested in lists,
tasks, quotes, captions and visible table cells count once each. Headings, code
blocks and empty or whitespace-only paragraphs are not paragraphs.

Word segmentation uses the pinned native `unicode-segmentation` dependency (UAX
#29 word boundaries, counting segments that contain a letter or digit). It is not
a language dictionary or morphological analysis. For unspaced scripts this has
a fixed, documented result: each Han ideograph, hiragana character and Thai
cluster is its own word segment (`日本語` yields three), while a run of katakana
is one segment. A browser `Intl.Segmenter` uses an ICU dictionary for those
scripts and returns fewer, longer words; Breditor does not substitute that
result, so the count is identical in every browser, in Node and on the server.
Spaced scripts (Latin, Greek, Cyrillic, Hangul, Arabic, Devanagari and others)
match `Intl.Segmenter` word-like segments exactly. No case folding or Unicode
normalization is performed. UTF-16 totals are text metrics, not a document-wide
position space.

Lists, tasks and quotes are transparent. Tables use derived presentation order
and count each visible merged source partition once, not once per rendered
alias. Captions and code contribute their accepted body text. Hidden tables,
image alt/asset metadata, IDs, generated list markers, comments and pending
suggestions do not contribute body text. No DOM or JavaScript text projection
supplies the count.

Non-text atoms contribute nothing: images (other than their caption body),
horizontal rules, page breaks and other atom nodes add no words,
characters or blocks, and neither does any accessible label the DOM renders for
them. Inline atoms inside a paragraph (for example a mention or footnote marker)
add only the body text the Rust model stores in that paragraph.

Counts read the admitted Rust document, never the editable DOM. A shared editor
reads its replica after each local or remote publication, so a peer's edit
updates counts and the outline exactly as a local edit does. The shared
`scripts/writing-counts-parity.test.mjs` test renders the
[parity fixture](../crates/breditor-core/tests/fixtures/writing-counts-parity.json)
as editor DOM (text split across format elements, atoms as non-text elements)
and checks that the earlier DOM measurement (`[data-rich-text]` text with
`Intl.Segmenter`) produces the same numbers that
`crates/breditor-core/tests/rich_writing_tools.rs` asserts natively. The only
divergence, unspaced-script word counts, is recorded per case as `domWords`.

## Heading outline

The flat outline retains each heading's stable block identity, original level
and body label in semantic presentation order, including headings within list,
quote and table bodies. Levels may skip ranks; no parent headings are invented.
Labels are literal strings, not HTML or normalized text.

Each label retains complete extended graphemes within 1,024 UTF-8 bytes and
exposes `label_truncated()` when any source text was omitted. A first grapheme
larger than that budget produces an explicitly truncated empty label. Counts
still cover the complete admitted source, not the shortened label.

The detached result can outlive later edits, but is display data, not a fresh
selection command or mutation authority. Hosts must use current guarded editing
APIs when acting on a heading identity.

## Selection counts

The writing tools panel shows a separate Selection section while the selection
covers visible body text. It uses the same native Unicode segmentation as the
document count. A backwards range counts the same text as a forward range.
Styles inside a selected block do not split words or graphemes, and authored
hard breaks count as characters. Structural boundaries add no separators.
Grid selections include each selected base cell once, including the cells
covered by an active merge. A caret, a gap or a selection with no visible text
clears the section. Selecting text and reading its counts do not change the
document or its Undo stack.

`writingTools(revision?)` adds an optional `selectionCounts` property to the
detached read when the paired runtime supplies selected text metrics. The
native companion read checks the same current owner observation as the
document read. The original writing JSON format, checkpoints and journals
retain their existing versions. Earlier native runtimes still return the
document counts and outline.

## Optional SDK reads

Local and shared SDK owners expose `supportsWritingTools()` and
`writingTools(revision?)`. The optional native marker must equal `1` and the
matching method must exist. An older runtime remains usable for its original
editor features, but an explicit writing read or panel mount rejects rather than
calculating a JavaScript substitute.

The separate `breditor/rich-writing-tools` JSON read carries its schema binding,
document identity and exact publication. Format version 2 adds
`counts.paragraphs`; the SDK parser still admits version 1 reads (without that
field) from an earlier paired runtime, and `counts.paragraphs` is then absent. Revision and count fields are canonical
decimal strings, including revisions beyond JavaScript's safe integer range.
The SDK validates and deeply freezes this detached metadata. Read-only owners
can read counts and navigate headings; read-only policy still forbids authoring.

## Borrowed controls

Managed local and shared editors expose `editor.writing()`. Mount controls in an
unused host outside the editable surface and editor host:

```js
import {openLocalEditor, mountWritingTools} from '@breditor/editor';

const editor = await openLocalEditor({host: editorHost, richLanguage: 3});
const tools = mountWritingTools(asideHost, editor.writing(), {
  label: 'Document statistics', pageSize: 50, debounceMs: 120,
  onError: error => reportError(error)
});
// Remove borrowed controls before retiring their owner.
tools.dispose();
editor.dispose();
```

Low-level local and shared DOM controllers implement the same port. Their package
exports are `mountRichWritingTools` and `mountSharedWritingTools`, respectively.
The panel displays every metric the read carries (seven for format version 2)
and a paginated outline. Pagination limits
rendered rows, not the native result. Labels use literal text, including an
explicit indication when the native label is truncated. Panel chrome (metric
names, page and status text, the outline's accessible name) follows the host's
`uiLocale()` catalog; ArrowUp/ArrowDown/Home/End move between outline entries in
document order. See [UI localization](UI_LOCALIZATION.md#panels).

`readWritingTools(revision?)` retains an immutable read belonging to that DOM
host. `selectWritingHeading(read, index, revision?)` accepts only that retained
read at its exact current revision, and queues the existing native selection
command to the heading's start. A JSON clone, a read from another host, stale
publication or composition rejects. Parsed metadata is not selection authority.
The operation returns a promise; there is no retry against a different heading.

Publication invalidates the panel's actionable read immediately. Previously
displayed rows remain disabled until the deferred refresh completes; a late click
cannot refresh and silently act on a replacement row. Busy/composing/closed
owners are explicit states. Reads and notifications never grant reentrant
publication authority. `refresh()`, `selectHeading(index, revision?)`,
`setPage(page)` and `state()` remain available on the panel.

Both editor React entry points export `BreditorWritingTools`. Pass
`editor={editor.writing()}` and optional `initialOptions`; options remain fixed
for that host/`sessionKey`. The component owns only its controls. StrictMode,
ordinary rerenders and panel retirement do not create, close or replace a writer.
`onError` may change independently. Keep the editor host stable and remove the
borrowed component before closing the editor session.

### Table of contents

Use the contents presentation in a host next to the local or collaborative
editing surface. It displays a navigation landmark with nested heading links
to the current editor positions. The live controls use buttons to move the
native caret to the selected heading and scroll it into view.

```js
const contents = mountWritingTools(contentsHost, editor.writing(), {
  presentation: 'contents',
  label: 'Table of contents',
});
```

The same option works with `BreditorWritingTools` through `initialOptions`.
The list uses native heading identities, refreshes after local and shared
publications, and keeps the read and revision checks used by the outline.
Headings in collapsed editor sections appear when their section opens.
Pages stay bounded by `pageSize`; a skipped rank nests under its nearest
preceding shallower heading on the current page.

Entries mark the current section with `aria-current="location"` as the
reader scrolls. Set `scrollContainer` to an element containing the editing
surface when it scrolls independently of the browser window. The reading
marker follows the visible headings near the top of that scrollport.

For published HTML, request anchor links from the static renderer.

```js
import {renderStaticDocument} from '@breditor/editor/static';

const html = renderStaticDocument(editor.view().documentJson, {
  tableOfContents: {label: 'Table of contents', idPrefix: 'reader'},
});
```

`tableOfContents: true` uses the default title and document identity as the
namespace. Choose distinct `idPrefix` values if the same document appears
more than once on a page. Links preserve block identities when labels change
and coexist with V4 bookmarks. The static renderer lists the first 512
rendered headings, bounds each label to 512 UTF-16 units, and omits the
navigation when there are no headings. Fragment output and
`BreditorStaticDocument` accept the same option.

For Word output, pass `contents` to the DOCX exporter. It writes a Word `TOC`
field whose cached result already lists hyperlinked headings, using the same
trimmed labels, block-identity deduplication and 512-entry bound as the
static HTML contents.

```js
import {exportDocx} from '@breditor/interchange/docx';

const result = exportDocx(editor.view().documentJson, {
  contents: {title: 'Contents', maxLevel: 3},
});
```

Page numbers appear when Word updates the field. `updateFields: true` asks
Word to do that on open, at the cost of a prompt. See
[Document conversion](DOCUMENT_CONVERSION.md#table-of-contents-opt-in).

For Markdown, pass `contents` to `exportMarkdown`. It prepends a nested list
of links to the heading ids that GitHub generates, using
the same labels and bound. See
[Markdown contents section](RICH_INTERCHANGE.md#markdown-contents-section).

Placement is part of host presentation. A movable contents block in saved
documents is separate parity work. Importing a generated Markdown list leaves
an ordinary list, not a contents block.

## Document placeholder

Pass `placeholder: 'Start writing…'` to a local/shared DOM mount or managed editor
opening. React uses the same immutable `initialOptions` field. The label must be
nonempty, well-formed Unicode within 1,024 UTF-8 bytes. Admission and the initial
configuration stay fixed per owner; mutating original options does not update it.
Omit the option to retain the original DOM shape and startup behavior.

For an admitted prompt, `editor.setPlaceholderLabel('Translated hint')` changes
only its UI label; `setPlaceholderLabel(null)` hides it and removes the ARIA hint.
Pass a string to show it again when native eligibility permits. These operations
preserve the owner, focus, selection, checkpoint and history, including while
read-only or composing. React callers can use their existing editor handle's
`getEditor()` or `onReady` owner without changing `sessionKey`. Invalid labels fail
before any presentation change. This setter cannot enable a prompt when startup
omitted admission; it does not silently wrap or replace an active editing surface.

Rust's `is_rich_placeholder_empty(&RichDocument)` permits the prompt only for one
top-level paragraph or heading without text leaves. Heading rank and prose layout
do not suppress it. Whitespace, zero-width characters, additional blocks and
structural content—including empty code, lists, quotes, tables, hidden tables and
images—do suppress it. This constant-work read is a presentation policy, never a
reason to discard saved data or treat an atom-only document as absent.

Profiles advertise native prompt policy V1 before managed startup creates an
owner or opens durable storage. Owners separately expose the complete guarded
read through `supportsPlaceholder()` and `placeholderEmpty(revision?)`; shared
Rust uses `placeholder_empty_guarded(&SharedObservation)`. Read-only owners can
read eligibility. The DOM displays the hint only when editable and not composing
or closed. Older runtimes reject an explicit unsupported option without a JS
empty-text substitute; omitted options keep ordinary startup available.

The literal hint is an `aria-hidden` sibling of the editable surface, inside an
opt-in positioning wrapper. It does not enter editor Copy/export, the AST,
checkpoints, history or shared frames. Placement follows the actual prose block
and its font/direction; long hints clip to the available editor area. Hidden
prompts release obsolete prose nodes, and observers stop on disposal. `aria-placeholder`
supplements the existing textbox label; it does not replace that label or supply
editing behavior. See [MDN's attribute reference](https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Reference/Attributes/aria-placeholder).

`probe-placeholder.mjs` exercises actual paired Wasm, all 30 managed grammar/
scope/history configurations and React ownership with DOM/storage/input fixtures.
Optional explicit pinned earlier readers additionally check exact recovery and
future history. `check-placeholder-installed.mjs` rebuilds and independently
installs the four packages before repeating the complete current-runtime probe
and public type/bundle checks. Both candidate profiles require current-runtime
and fresh installed acceptance; earlier-reader proof is separate.

The [placeholder qualification](archive/qualification/2026-10-18-placeholder-browser-installed.json)
passes all 38 selected checks, including the complete workspace/shared native
suites and exact pinned-reader recovery. A fresh installed production page also
checks real prose/heading geometry, automated typing/history and live labels in
one headless Chromium engine. This is not physical input, cross-browser or V1
release qualification. Native fullscreen has a separate controller and lifetime.

## Native fullscreen

`createFullscreen(editor.fullscreen(), options)` from `@breditor/editor` or its
collaboration entry creates a native browser controller. Low-level local/shared
DOM coordinators implement the same `RichFullscreenHost` port directly. There is
no Rust fullscreen action, persisted flag, recovery family, schema revision or
new Wasm dependency. Ordinary editor startup remains unchanged.

The default target is the owning editor container. An explicit `target` must be
a connected ancestor containing that container and its editable surface in the
same document. Entry never wraps, reparents or recreates them. Borrowed controls
must have a separate host inside the fullscreen target and outside editable
content. This keeps controls reachable while preserving native editor ownership.

`controller.enter(revision?)` requires the exact idle publication outside
composition and calls `requestFullscreen()` synchronously before callbacks or
microtasks. Call it directly in a user-gesture handler; do not await unrelated
work first. The native API requires transient activation and may be unavailable
or denied by permissions, platform or user policy. There is no CSS-only fallback,
prefixed API substitute or keyboard lock. See the
[Fullscreen API standard](https://fullscreen.spec.whatwg.org/#api).

One controller claims each target, and one pending/active controller holds each
document lease. It never adopts external fullscreen, even on the same element,
and never exits a foreign session. `fullscreenchange` reconciles browser-initiated
exits. If a foreign fullscreen target is above this controller's target, cleanup
retains its lease and reports a retryable error instead of exiting that session.
Native ownership checks account for shadow-root retargeting; physical platform
qualification remains separate.

Entry/exit does not hold remote updates or authoring. Focus restoration uses the
same live owner and restores its current native selection, collapsed or not and
in either direction, so the caret does not jump. A publication during the
transition (typically a peer edit) does not cancel restoration: the owner's
selection is already mapped through it, so the restored caret is the remapped
one, never an old document position. Restoration is skipped after composition,
user interaction, detached nodes or focus moving elsewhere. Host input
values/carets are never rewound.

The controller records the page scroll (the window offset and each scrolled
ancestor of the target) on entry and restores it once when the session ends,
whether through `exit()` or a browser-initiated exit such as Escape. After each
transition, the caret is scrolled into view only when it lies outside the
viewport; a visible caret never moves the page, and the selection is never
rewritten. During composition, exit remains available, and neither focus nor
caret reveal touches the input method.

`mountFullscreenControls(host, controller, options)` and React's
`BreditorFullscreenControls` borrow the controller. UI disposal, StrictMode cleanup,
option-preserving rerenders and explicit `sessionKey` rekeys never close the
controller or editor. Keep a stable controller yourself and await
`controller.dispose()` before replacing its target/editor. Disposal waits for a
pending entry, exits only an owned target and releases listeners/style/claims.
A failed native exit leaves the retiring controller readable; retain it, surface
`onError` and retry `dispose()`. Closing the borrowed editor also initiates cleanup,
but does not make an asynchronous browser exit part of document durability.

The portable actual-Wasm probe covers all grammar/scope/history combinations,
logical selections, exact recovery, peer updates and React ownership with explicit
fullscreen/DOM/input/storage fixtures. Fresh installed acceptance repeats that
unchanged probe and public type/bundle checks. The full candidate profile also
requires a production-page test with the actual browser API. In the isolated
headless Chromium preflight, an automated Escape key did not exit fullscreen;
native external-exit events are tested separately, not called physical Escape
qualification.

The [fullscreen checkpoint](archive/qualification/2026-10-18-fullscreen-browser-installed.json)
passes 25 selected checks, 19 focused controller contracts, 509 script tests and
381 editor regressions, with three existing script checks skipped. Its complete
30-case actual-Wasm probe and fresh installed acceptance retain exact logical
selections and recovery. A separate native Chromium production page qualifies
activation/viewport/events, typing/history and browser storage in 12 configurations,
not physical Escape or the final V1 platform/release requirements.

The installed Chromium check also moves both the page and a scrolling ancestor
while the editor is fullscreen. A toolbar exit in a local editor and a native
external exit in a shared editor restore both offsets and keep the exact
checkpoint, backward text selection and focus.
[Fullscreen scroll and selection evidence](archive/qualification/2026-12-05-installed-fullscreen-scroll.json)

## Editing aids

Show blocks, invisible characters and a focused-block attribute are separate
opt-in presentation aids for local and shared editors (`mountEditingAids`,
`mountEditingAidsControls`). They paint outside the editable DOM and never
reach the Rust owner. See [EDITING_AIDS.md](EDITING_AIDS.md).

## Resource policy and qualification

The first implementation shares native Find's bounded presentation traversal:
4 MiB aggregate UTF-8 text, 8,192 text domains and 65,536 visited or queued nodes.
Public `RICH_WRITING_MAX_*` constants expose those limits. Exceeding a limit
rejects the whole read with a payload-free error; no prefix counts or partial
outline is returned. The independent JSON encoding additionally admits at most
8 MiB, including escaped labels and metadata; its size is checked before final
encoding. Existing document admission limits are not enlarged.

Reads stay cheap per publication. Each local DOM host, shared DOM host and
shared Rust replica keeps a private `RichWritingIndex` memo keyed by stable block
identity. A read still walks the admitted block structure, but it runs Unicode
segmentation only for text domains whose exact text changed since the previous
read, so typing in one paragraph re-segments that paragraph alone. Kind-derived
facts (paragraph/heading, level, label) are never memoized, a failed read keeps
the previous memo, and the result always equals the uncached
`inspect_rich_writing_tools` read. DOM hosts also keep one read per publication,
so a panel, a contents list and a status display share it instead of reading
again. The count reads the admitted Rust document.

`probe-writing-tools.mjs` checks actual paired Wasm, SDK and DOM fixtures;
its optional two pinned earlier references additionally check exact restoration
and future history. The default current-only mode does not claim that earlier
reader proof. `probe-writing-tools-root-sdk.mjs` covers managed persistence and
React ownership. `check-writing-tools-installed.mjs` rebuilds, packs and installs
the four packages into an isolated offline consumer, checks public types and runs
both current-runtime probes without workspace links. Both candidate profiles
require the current-runtime and fresh installed checks.

DOM events, IDB, locks and composition in these probes are test fixtures, not
physical browser/IME or screen-reader qualification.
Zero words or text domains does not prove that an atom-only document is empty.
Performance and native-platform qualification stay
separate V1 requirements; the historical intermittent WebKit fault is not repaired
by writing reads.


### Approved input budget with the writing panel

The owner approved the V1 performance budgets on 2026-12-07
([SIZE_BUDGETS.md](SIZE_BUDGETS.md#approved-v1-performance-budgets)). The one
that applies to the writing panel is typing, paste and Undo p95 at most 50 ms in
a paragraph document up to 64 KB, in all engines. The installed input-latency
harness has a `writing-panel` workload for it
(`BREDITOR_INPUT_LATENCY_WORKLOAD=writing-panel npx playwright test` in
`experiments/editor-browser-latency`). It opens a 128-paragraph document of
56,219 bytes, measures 20 samples each of trusted typing, a paste and Undo of
each, with the vanilla panel off and then mounted on the same owner, and fails
when any p95 exceeds 50 ms or the document exceeds 64 KB. The panel must stay
current (`aria-busy="false"`, counts shown) through the measured edits.

On the Apple M1 Pro reference host the worst p95 was 5.2 ms in Chromium 151,
7 ms in Firefox 153 and 5 ms in WebKit 26.5, with no difference in
input-to-editor latency between panel off and on. The panel's own refresh is
debounced (120 ms by default) and falls outside this measurement; the run checks
afterwards that the panel settles on the owner's current revision and counts. [Writing-panel budget evidence](archive/qualification/2026-12-08-installed-writing-panel-input-budget.json)

### Installed typing and Undo at the count limit

The local comparison used the exact installed `9439d340` SDK and 1,024
wrapped ASCII paragraphs of 4,096 bytes each. Trusted typing replaced one
inter-word space with a letter, keeping the document at the writing reader's
4 MiB text limit. The mounted panel displayed 706,659 words before typing,
706,658 after typing and 706,659 after Undo. Every trial compared the exact
native document, selection and Undo/Redo depths. The mounted panel also had
to display counts for the current native revision after each measured edit.

On the Apple M1 Pro with macOS 26.6.2 and headless Playwright Chromium
151.0.7922.34, eight measured samples per condition gave these median times
from the trusted input event to the expected editable DOM mutation.
Typing took 22.60 ms with the panel off and 22.40 ms with it on. Undo took
22.45 ms off and 22.65 ms on. With the panel mounted, the panel settled at
147.25 ms for typing and 147.90 ms for Undo, including its default 120 ms
debounce. This one-host comparison covers the vanilla statistics panel and
carries zero hosted qualification stage credit. It establishes no latency
budget.
[Installed writing-panel measurements](archive/qualification/2026-12-05-installed-writing-panel-typing.json)

The same archived SDK, served assets and 4 MiB document were measured on
the same Mac in headless Firefox 153 and Playwright WebKit 26.5. Firefox
median typing and Undo reached the editable DOM in 109.5 and 116.5 ms with
the panel off, and 110 and 117 ms with it on. The mounted panel settled at
265 and 276.5 ms. WebKit median typing and Undo took 26 and 25.5 ms off,
and 26 and 26 ms on. Its panel settled at 150 ms for both actions. Both
engines retained the same exact document fingerprints, native selections,
Undo/Redo depths and visible count changes as Chromium.

The follow-ups use the recorder based on `5cb85e18` and SDK archives from
`9439d340`. Each engine has eight timed pairs per condition. The archived
SDK results describe these headless workloads on one host and carry zero
hosted qualification stage credit.
[Firefox and WebKit writing-panel measurements](archive/qualification/2026-12-05-installed-writing-panel-typing-cross-engine.json)

To repeat, use the exact installed package receipt beside its four archives
and the matching installed consumer's `parse5` directory.

```sh
mkdir -p target
node experiments/editor-browser-writing-panel/record.mjs \
  "$EXACT_PACKAGE_RECEIPT" "$INSTALLED_CONSUMER/node_modules/parse5" \
  target/installed-writing-panel-typing.json
```

The recorder defaults to Chromium. Pass `--engine firefox` or `--engine webkit`
and choose a new report filename for each run.
