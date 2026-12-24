# Editor chrome localization and UI direction

Status: opt-in browser presentation. It adds no document format, history family,
command, saved setting or Rust capability. English stays the default, and an
editor mounted without a catalog produces the same DOM and strings as before.
German, French, Spanish, Ukrainian and Arabic catalogs ship as separate opt-in
imports ([Shipped translations](#shipped-translations)).

## Two separate directions

Breditor keeps **UI language/direction** and **content direction** apart:

| Concern | Set by | Applies to |
| --- | --- | --- |
| UI language and direction | `ui.lang`, `ui.direction` | Chrome only: the editor toolbar and status line, the selection toolbar and context menu, the slash-command menu, the column-resize badge, the block drag layer, and the opt-in panels (search, writing tools, fullscreen controls, review/comments, named versions, suggestions) |
| Content direction | Each text block's existing layout direction (`breditor/block-direction`: `ltr`, `rtl`, `auto`), else inherited from the host page | The editing surface and rendered blocks |

`ui.direction` and `ui.lang` are written as `dir`/`lang` on chrome elements only.
The editor root, the editing surface (`role="textbox"`) and rendered blocks never
receive them, so an Arabic UI does not turn English content right-to-left and an
English UI does not flatten an RTL block. Blocks with a layout direction keep
rendering `dir` exactly as before. Blocks without one inherit from the surface's
ancestors, that is from the host page, as before.

A host that sets `<html dir="rtl">` for its whole application changes the
inherited direction of blocks without an explicit layout direction. That is
the host page's choice; the catalog never does it.

## Catalog shape

```ts
import type {RichUiOptions} from "@breditor/experimental-rich-content";
const ui: RichUiOptions = {
  lang: "ar", direction: "rtl",
  strings: {richToolbarLabel: "تنسيق النص", controlApply: "تطبيق {label}", slashCount: "الأوامر المتاحة: {count}"},
  controls: {bold: {label: "عريض"}, link: {label: "رابط", fields: {href: {label: "عنوان الرابط"}}}},
  slashItems: {"heading-1": {label: "عنوان 1", keywords: ["h1"]}},
  notices: {"unsafe-link": "روابط غير آمنة"},
  refusals: {"breditor_rich.read_only": "المستند للقراءة فقط."},
};
```

- `strings` is a partial `RichUiStrings` override of `richUiStringsEn`. Every key
  is typed; unknown keys reject. Keys cover the editor and shared editor labels
  and status lines, toolbar widget text (`Apply {label}`, `{label} formatting`,
  `Choose…`, `Mixed`, the mixed-value hint), selection toolbar and context menu
  names, slash-command menu name/status/errors, column separator names and
  values, and block drag labels, help and announcements (including every move
  rejection reason).
- `controls` relabels admitted toolbar controls by their stable control id:
  `label`, `mixedHint`, and for controls with `fields`, each field's `label`,
  `placeholder` and select option labels keyed by the existing option value.
  The same localized widget is used by the toolbar, the selection toolbar and the
  context menu. Entries for ids the mounted toolbar does not admit are inert, so
  one catalog serves the original, structural and layout toolbars; a field or
  option an admitted control does not have rejects. Single-value controls
  (`type: "text" | "number"`) take only `label`. Hosts that build their own
  controls pass their own labels instead. The opt-in ruby controls are `ruby`
  (field `annotation`) and `remove-ruby` ([RUBY_ANNOTATIONS.md](RUBY_ANNOTATIONS.md)); the opt-in
  footnote controls are `footnote` (field `text`) and `remove-footnote`, with the
  `footnote` slash item ([FOOTNOTES.md](FOOTNOTES.md)).
- `slashItems` relabels the standard slash items (`standardRichSlashPicks` ids)
  with `label`, `description` and `keywords`. Filtering uses the localized label
  and keywords; the stable id still matches, so `"hea"` finds the heading items in
  any language.
- `notices` relabels interchange notice codes (`richUiNoticeCodes`: the foreign
  HTML/Markdown loss codes such as `unsafe-link` and `markdown-feature`, and the
  caption/code paste losses such as `inline-formatting`). Unknown codes reject.
  Without an entry a code displays as itself, exactly as before.
- `refusals` maps stable refusal codes (`breditor_rich.read_only`,
  `breditor_rich.search_query`, relay codes such as `permission_denied`, …) to
  end-user messages for status lines. Keys are lowercase dotted codes; see
  [Developer and end-user messages](#developer-and-end-user-messages).

### Validation

`resolveRichUi(options)` (the SDK re-exports it as `resolveUiLocale`) validates
once and returns a frozen `RichUiLocale`; mount and SDK open functions call it
before any DOM, runtime or host work, so a bad catalog leaves the host
untouched.

- Plain objects only; at most 256 entries per map (`strings` may hold every
  known key), 32 keywords per slash item.
- Every string is non-empty after trimming, at most 512 UTF-16 code units, with
  no C0/DEL control characters other than tab and line feed.
- `lang` is a BCP 47 shaped tag; `direction` is `ltr` or `rtl`.
- Templates are **plural-free and select-free**. A template may use only the
  `{name}` placeholders listed for its key (for example `{count}` in
  `slashCount`, `{index}`/`{count}` in `blockDragPosition`); any other brace
  rejects. Placeholders may be omitted or reordered. Values are inserted
  verbatim in one pass, so a value containing `{label}` is never re-expanded.
- The only count split is `slashCountOne` versus `slashCount`, which mirrors the
  existing English output. Languages with more plural categories should phrase
  counts without agreement (for example "Commands available: {count}").

Explicit per-tool `label` options (context UI `label`, slash `label`, block drag
`label`, column resize `label(index, count)`) still win over the catalog.

## Wiring

| Surface | Option | Tools pick it up from |
| --- | --- | --- |
| `mountRichEditor`, `mountDocumentRichEditor` | `ui` | `editor.uiLocale()` |
| `mountSharedEditor`, `mountSharedDocumentEditor` | `ui` | `editor.uiLocale()` |
| SDK `openLocalEditor`, `openLocalDocumentEditor`, `openSharedEditor`, `openSharedDocumentEditor` (and search variants) | `ui` | `editor.uiLocale()`; `mountSlashCommands(editor, …)` forwards it |
| React `BreditorEditor`, `BreditorDocumentEditor`, `BreditorSharedEditor`, `BreditorSharedDocumentEditor` | `initialOptions.ui` | same as above |

`RichContextUiHost`, `RichSlashCommandHost`, `RichTableColumnResizeHost`,
`RichSearchHost`, `RichWritingToolsHost` and `RichFullscreenHost` gain an optional
`uiLocale()`. Every DOM coordinator implements it (so `editor.search()`,
`editor.writing()` and `editor.fullscreen()` carry it); custom ports that omit it
keep the English defaults. `createRichSlashCommands(controls, picks, ui)` accepts
the locale so a custom provider can filter on localized labels.

### Panels

| Panel | Keys | Catalog comes from |
| --- | --- | --- |
| `mountRichSearchPanel` / `BreditorSearchPanel` | `search*`, `panel*` | the search host's `uiLocale()` (`label` option still wins for the accessible name) |
| `mountRichWritingTools` / `BreditorWritingTools` (counts, outline) | `writing*`, `panel*` | the writing host's `uiLocale()` (`label` option still wins) |
| `mountRichFullscreenControls` / `BreditorFullscreenControls` | `fullscreen*` | `controller.uiLocale()`, which `createRichFullscreen` forwards from its host (`enterLabel`/`exitLabel` still win) |
| `mountSharedReviewPanel` / `BreditorSharedReviewPanel` (comments, original quotes, named versions) | `review*`, `version*`, `sync*` | the `ui` option, normally `editor.uiLocale()`; nested suggestion controls inherit it |
| `mountSharedSuggestionPanel` / `BreditorSharedSuggestionPanel` | `suggest*`, `sync*` | the `ui` option, normally `editor.uiLocale()` |
| Status lines of both editors (clipboard interchange, caption/code paste) | `clipboard*`, `pasteTarget*`, `notices` | the editor's own catalog |

The review and suggestion panels borrow a native facade rather than an editor,
so they take the catalog explicitly:
`mountSharedReviewPanel(host, core, {policy, ui: editor.uiLocale()})`. React
components pass it in `initialOptions.ui`; their "could not start" alerts use
the same catalog. The standard suggestion actions
(`standardSharedSuggestionActions`) are relabelled, including their fields and
choices; host-supplied actions keep their own labels. Several English defaults
are bare state codes (`syncReady: "ready"`, `reviewStateOpen: "open"`) because
that is what those panels displayed before.

Composite status lines are built from small templates rather than string
concatenation: `panelStatusPart` (`{status} · {part}`) appends a qualifier,
`panelSentences` (`{first} {second}`) appends a sentence, and
`panelListSeparator` / `panelGroupSeparator` join lists, so a translation can
reorder or re-punctuate them.

The English defaults are pinned: `packages/breditor-editor/tests/__baseline__`
holds every panel's markup across its states as recorded before the catalog
existed, and `ui_locale_panels_baseline.test.ts` replays the same scenarios with no
catalog and with an explicit empty one and requires byte equality.

Document-derived values shown in chrome (outline headings, comment authors and
text, original quotes) are wrapped in `<bdi>` when the catalog names a direction,
so an English heading keeps its own direction inside RTL chrome. Without a
catalog direction the markup is unchanged.

Like `label`, `ui` is a startup option: it is read once when the editor mounts.
Changing languages means reopening the editor (the React components already
treat `initialOptions` as startup-only).

## Shipped translations

`@breditor/editor` ships five complete, opt-in catalogs as separate entry
points. Each one is a plain `UiOptions` object (named export and default
export) and can be passed straight to `ui`:

| Import | Export | `lang` | `direction` |
| --- | --- | --- | --- |
| `@breditor/editor/locales/de` | `uiDe` | `de` | `ltr` |
| `@breditor/editor/locales/fr` | `uiFr` | `fr` | `ltr` |
| `@breditor/editor/locales/es` | `uiEs` | `es` | `ltr` |
| `@breditor/editor/locales/uk` | `uiUk` | `uk` | `ltr` |
| `@breditor/editor/locales/ar` | `uiAr` | `ar` | `rtl` |

```ts
import {openLocalEditor} from "@breditor/editor";
import {uiDe} from "@breditor/editor/locales/de";
const editor = await openLocalEditor({host, ui: uiDe});
// Override single entries by spreading:
const ui = {...uiDe, strings: {...uiDe.strings, richToolbarLabel: "Format"}};
```

Each catalog contains:

- every `uiStringsEn` key, using exactly the English `{name}` placeholders;
- `controls` for every control of the standard toolbars: local V1–V4, the
  selection toolbar, the default shared toolbar, the formatting-productivity
  controls (special characters, case change, format painter) and ruby, including
  every field label and select option;
- all standard `slashItems`, with localized keywords plus the short English
  tokens (`h1`, `ul`, `todo`, …) so those keep matching;
- every interchange `notices` code, the built-in special-character
  `categories` and a Unicode-style name for every built-in special character
  (`specialCharacters.characters`, 177 entries; Latin letter names follow each
  language's usual "capital letter A with grave" pattern);
- `refusals` for every native refusal code (see
  [Native refusal messages](#native-refusal-messages)).

Counts are phrased without number agreement ("Verfügbare Befehle: {count}"), because templates have
no plural forms. Ukrainian and Arabic need this most.

The locale modules contain data only. Their sole import is type-only, so the
emitted JavaScript imports nothing. No other SDK module imports them, so an
English-only application bundles none of their bytes (each is about 15–17 KB gzip
when imported). `npm run check:size` measures the browser package and the React
reference application, and neither imports a locale.

`packages/breditor-editor/tests/ui_locale_shipped_contract.test.ts` is the
contract. It fails when English gains a string key, control, field, select
option, slash item, notice code, special-character category or built-in special
character that a shipped locale lacks (or names a character that is not built in), when the Rust/Wasm boundary gains (or drops) a native refusal code
that a shipped locale does not map exactly, when a translated template's
placeholders differ from English, or when a catalog fails `resolveUiLocale`. Because each module types `strings` as
the complete `UiStrings`, `npm run typecheck:candidate` also fails on a missing
key. A new English key therefore needs a translation in all five locales in the
same change.

The translations follow the terminology of common word processors in each
language. Native speakers have not reviewed them yet. Corrections are ordinary
string edits and stay within the contract.

**Owner decision 2026-12-08:** V1 ships these five catalogs as they are,
checked only by the contract tests above. Native-speaker review happens after
V1; until then it is a known risk (listed in
[V1_RELEASE_PLAN.md](V1_RELEASE_PLAN.md#known-risks-and-manual-checks)), not a
release blocker.

## Mirroring

Under `ui.direction: "rtl"`:

- Toolbars are flex rows inside a `dir="rtl"` element, so the first control sits
  at the right; menu items align to `start`.
- The context menu opens toward inline-start: its right edge meets the pointer
  or selection anchor. The slash menu extends left from the caret.
- In the floating selection toolbar, ArrowLeft moves to the next control and
  ArrowRight to the previous one.
- Panels are flex rows, grids and lists inside a `dir="rtl"` root, so the search
  fields, buttons and writing-tools counts lay out from the right, and outline
  entries align to the inline start. Tab order is the logical DOM order (Find,
  then the options, then Replace with, then the buttons) whatever the visual
  mirroring.
- Lists keep logical keyboard order: in the writing-tools outline ArrowDown/Up
  move to the next/previous heading in document order and Home/End to the
  first/last, under LTR and RTL alike; Left/Right are left to the browser. The
  search panel has no result list: Enter and Shift+Enter in Find (and the
  Next/Previous buttons) move through matches in document order.

Content-geometry tools follow the **content** direction instead:

- Column separators read the rendered table's computed direction. A
  right-to-left table lays column 1 out on the right, pointer drags toward the
  left widen a column, and ArrowLeft widens while ArrowRight narrows.
- The block drag handle sits in the inline-start gutter of the hovered block's
  computed direction (right of an RTL block).

The chrome placement checks read the nearest explicit `dir` attribute. A host
page that is itself `dir="rtl"` therefore gets the mirrored menu placement even
without a catalog; left-to-right pages are unchanged.

## Mixed-direction text

Text is retained as Unicode scalar sequences; Rust offsets stay logical. The
browser keeps native bidi caret movement (arrow keys move visually), and the
editor maps each native caret and range back to logical Rust offsets. The rich
browser suite (`experiments/rich-browser/localization.spec.mjs`) checks in
Chromium, Firefox and WebKit that after every arrow and Shift+arrow step in a
paragraph mixing Latin and Arabic runs the Rust selection equals the native
selection, and that a Rust selection over an Arabic run paints the exact native
range and is replaced by typing. `experiments/rich-browser/text-language-v4.spec.mjs`
repeats the arrow and Shift+arrow check across rich V4 language runs, which
render as isolated spans whose `dir` (base direction) is derived from their language
([Inline direction](RICH_LANGUAGE_V4.md#inline-direction)).

`experiments/rich-browser/mixed-direction.spec.mjs` (local) and
`experiments/shared-browser/mixed-direction.spec.mjs` (two shared writers)
qualify the V1 catalog case for a right-to-left Arabic paragraph that holds a
Latin link, numerals and Arabic punctuation, in Chromium, Firefox and WebKit:

- ArrowLeft walks from the logical start to the logical end in each engine's
  visual order, and after every step the owner's caret equals the native caret.
  Engines may treat a position at a direction boundary as the same visual place
  as its neighbour (Firefox skips the far edge of the link and the numerals), so
  the walk visits all but at most two logical positions. Typed text lands at the
  caret the owner holds, and the shared peer converges.
- Shift+arrows extend across the Arabic/link boundary. Chromium and WebKit extend
  in visual order; Firefox extends selections logically by default. Copy returns
  the logical substring (Arabic, then the Latin link, in storage order), and
  Delete removes exactly that range while the unselected part of the link keeps
  its link.
- Ctrl/Cmd+B over a range from Arabic through the link, numerals and punctuation
  bolds exactly that logical range; the link keeps its boundaries. Undo restores
  the runs (in shared editors only the writer's own change, keeping a concurrent
  peer edit). HTML export writes the block direction as `style="direction:rtl"`
  with the code points and run boundaries, and re-import restores block
  direction 2 and the same runs.

Native Shift+End is platform-specific (on macOS it extends to the end of the
document, not the line), so the specs set that range directly.

The same suite mounts the search panel and writing tools under an Arabic RTL
catalog and checks the mirrored layout, logical Tab order, catalog status lines
(including a mapped native refusal code), `<bdi>` isolation of an English
heading, and outline arrow keys driving the real Rust selection.

## Developer and end-user messages

Breditor keeps two audiences apart:

- **Thrown errors are for developers and stay English.** `Error.message` of API
  misuse, native refusals (`RichCommandError` and relay errors carry a stable
  `code`) and panel refusals is never translated, so logs, `onError` callbacks
  and bug reports stay greppable.
- **Status lines are for end users.** Every editor and panel status line goes
  through `RichUiLocale.describe(error, otherwise)`:
  1. a panel refusal created with `richUiError(key)` (for example "Search
     actions wait for the current editor operation or composition") shows the
     catalog text for its key; its thrown message is the English default;
  2. otherwise an error whose stable `code` (or whose message is itself a code)
     has a `refusals` entry shows that entry;
  3. otherwise, when the catalog supplies `refusals` (even `{}`), an error whose
     `code` (or message) is a native code (`breditor_rich.*`, `breditor_wasm.*`)
     shows `refusalUnknown` ("The editor refused this request ({code})."), so the
     code stays visible;
  4. otherwise the English `Error.message` is shown, as before.
- **Interchange notices** keep their stable codes in `onInterchange` reports;
  the status line labels them through `notices` (`RichUiLocale.notice(code)`).

With no catalog, steps 1 to 3 reproduce the English text byte for byte, so the
default output is unchanged.

### Native refusal messages

Native refusals carry a stable `code` and a fixed, payload-free English message
such as "the rich editor request was rejected". Two sources mint them: the
`BreditorError` codes of `crates/breditor-wasm` (`breditor_rich.*` from the rich
owner, `breditor_wasm.*` from the base engine) and the rich-content JavaScript
wrapper, which throws `RichCommandError` itself for runtime and capability
checks (`breditor_rich.boundary`, `breditor_rich.module`,
`breditor_rich.*_runtime`, `breditor_rich.*_unavailable`,
`breditor_rich.disposed`, …). Every shipped catalog maps every one of them but
`breditor_rich.boundary` in `refusals`, grouped by meaning (read-only, protected part, document changed,
request too large, clipboard, search text, stale search results, formatting,
invalid value, selection, saved state, document section, configuration,
feature unavailable, editor closed and a generic "could not apply this
change"), and translates `refusalUnknown` for codes it does not know, for
example a code from a newer runtime. `breditor_rich.boundary` is left to
`refusalUnknown` on purpose: it is the SDK's own invariant check (a missing or
malformed native result, so a bug), and the visible code is what a bug report
needs. The Arabic template isolates the code with
U+2068/U+2069 so a Latin code keeps its order in right-to-left text.

The contract test reads the code list from those sources (every two-part
`"breditor_rich.*"` / `"breditor_wasm.*"` string literal outside comments in
`crates/breditor-wasm/src` and in the packages' non-test JavaScript and
TypeScript) and requires each shipped `refusals` map to have exactly those
keys except `breditor_rich.boundary`, so the list cannot drift. A new native code therefore needs an entry in
all five locales in the same change. Three-part feature codes with their own
catalog strings (`breditor_rich.image_url.*`) are not in `refusals`.

### Image file refusals

Paste, drop, file selection and image replacement refuse a raster file with a
`RichImageIngestError` (`size`, `type`, `dimensions`, `raster`, `budget` or
`count`, code `breditor_rich.image_ingest.<reason>`). `describe` shows the
catalog's `imageIngestRefused*` string for the reason; every shipped catalog
translates them. See [SUPPORTED_LIMITS.md](SUPPORTED_LIMITS.md#client-raster-ingest-refusals).

### Shared owner refusals

The shared (collaboration) Rust owner throws payload-free English display
strings across its Wasm boundary. `SharedRichEditor` converts every string
thrown while it runs a command or publication into a `SharedEditorError` that
keeps the exact message and adds a stable code (`sharedNativeErrorCode`,
exported from `@breditor/collaboration` with `sharedNativeErrorCodes`):

| Code | Meaning |
| --- | --- |
| `breditor_shared.read_only` | the shared editor is read-only |
| `breditor_shared.restricted` | the change touches protected content |
| `breditor_shared.general_html_policy` | the change adds HTML this writer's host General HTML allowlist does not admit |
| `breditor_shared.stale` | a stale causal version or review observation |
| `breditor_shared.selection` | an invalid offset, anchor or unmappable selection |
| `breditor_shared.request` | a malformed request or other contract violation |
| `breditor_shared.document_limit` | a document limit (nodes, depth, text, properties, inserted blocks) |
| `breditor_shared.table_limit` | a table row, column, cell or merge limit |
| `breditor_shared.image_limit` | the 1,024-image growth limit |
| `breditor_shared.history_limit` | a shared history limit (journal, Undo, checkpoints, versions) |
| `breditor_shared.payload_limit` | one request, update or command expansion is too large |
| `breditor_shared.limit` | any other internal size budget was exceeded |
| `breditor_shared.move_block` | a refused block move (the typed reason stays in the message) |
| `breditor_shared.search_query`, `breditor_shared.search_replacement`, `breditor_shared.search_stale` | search refusals |
| `breditor_shared.replica` | a writer collision or journal replay mismatch |
| `breditor_shared.refused` | any other shared refusal, for example from a newer runtime |

Codes are chosen by exact message or fixed prefix, never from payload text. A
limit message (`feasibility budget exceeded: <limit name>`) gets its typed limit
code from the fixed limit name ([SUPPORTED_LIMITS.md](SUPPORTED_LIMITS.md#shared-owner-refusals)).
A comment limit message (`review resource limit: <limit name>`) is coded the same
way: the 8,192-event and 16 MiB checkpoint comment limits (and the segmented
comment history limits) are `breditor_shared.history_limit`, one comment,
anchor or frame that is too large is `breditor_shared.payload_limit`, and the
rest are `breditor_shared.limit`.
A catalog that only maps `breditor_shared.limit` also describes the typed
limit codes with that text, so catalogs written before they were typed keep working. The
messages are pinned by `crates/breditor-collaboration/tests/fixtures/shared-error-messages.json`,
which a Rust test checks against the owner's display strings and a vitest test
checks against the classifier, so a changed Rust message cannot silently lose
its code. Every shipped catalog maps every `breditor_shared.*` code in
`refusals` (the contract test discovers them like the other native codes), and
`refusalUnknown` covers a `breditor_shared.*` code it does not know. Errors the
SDK raises itself keep their existing `SharedEditorError` codes (`read_only`,
`stale_observation`, `disposed`, …), and non-string failures (a Wasm trap)
pass through unchanged. Native reads outside commands and publications still
throw the bare string.

Relay or host-adapter codes (`permission_denied`, …) are open-ended and are not
part of the shipped `refusals`. Hosts add their own entries by
spreading: `{...uiDe, refusals: {...uiDe.refusals, permission_denied: "Keine Berechtigung."}}`. Locales and panel refusals are recognized across
copies of the module (registered symbols), so a locale from one bundle works
with panels from another.

## Not covered

- Text-part language in rich V1–V3: those languages have no inline `lang`
  format. Rich V4 adds the native
  `breditor/text-language` format (`lang` and a derived inline `dir` on spans, a
  **Language** toolbar control and HTML `lang`/`dir` interchange), locally and in
  shared V4; see
  [RICH_LANGUAGE_V4.md](RICH_LANGUAGE_V4.md) and
  [SHARED_RICH_V4.md](SHARED_RICH_V4.md). Rich V6 adds an explicit per-run
  direction that overrides the derived one (**Run direction**, slice 7 of
  [RICH_LANGUAGE_V6.md](RICH_LANGUAGE_V6.md)).
- Translations beyond the five [shipped catalogs](#shipped-translations).
  Host-supplied controls, slash items, special characters and named presets, SDK-minted shared codes (`read_only`, …) and
  other non-native refusal codes stay English in them. The
  separate Arabic fixture in `packages/breditor-editor/tests/ui_locale_ar.ts`
  remains test-only; tests that pin exact Arabic text use it.
- Thrown `Error.message` text stays English by design (see above). Without a
  `refusals` map, native refusals still show their English message in status
  lines; host-adapter and relay errors without a `refusals` entry show their
  English message in every catalog.
- Raw host data shown verbatim stays as supplied: JSON comparison/preview blocks
  in the review and suggestion panels (only their `notice` sentence is
  localized), revision outbox status strings, and identifiers.
- The HTML source view's loss list (`mountRichSourceView`) keeps its own English
  descriptions and is not wired to the catalog.
- In Playwright's Firefox, non-layout characters arrive as IME composition, and a
  slash session ends on composition by design.

## AI and language tools

The opt-in rewrite review and language-check panels read their labels, buttons
and status messages from the editor catalog through separate `ai*` and `lang*` keys (a block kept in
`ui_locale_ai.ts`, merged into `RichUiStrings`), and take the catalog's chrome
`dir`/`lang`. Provider and document text are never translated; the "Editor
closed" notice and API-misuse errors stay English, as elsewhere. See
[AI_AND_LANGUAGE_TOOLS.md](AI_AND_LANGUAGE_TOOLS.md).

## Scrollable tables

The opt-in `scrollableTables` viewport labels each wide table region and its two
scroll buttons with `tableScrollRegion` ("Table {number}"), `tableScrollLeft` and
`tableScrollRight` ("Scroll table {number} left/right"). The direction words are
physical, matching the arrow glyphs, and stay the same under RTL chrome.

## Task checkboxes

A task checkbox is named by its task text, which is document content and is
never translated; a name longer than 120 code points is cut with `…` on a
grapheme cluster boundary (`RICH_TASK_LABEL_MAX_CODE_POINTS`), so an emoji
sequence, a flag or a letter with combining marks is never split. Only a task
with no text uses the catalog: `taskCheckFallbackLabel` ("Task completed"; the
shipped catalogs translate it, for example "Aufgabe erledigt" in `uiDe`). The
static renderer cannot read a
live catalog, so pass the same string as its `taskCheckFallbackLabel` option to
keep the two outputs identical (see [STATIC_RENDERING.md](STATIC_RENDERING.md)).

## Editing aids

The show-blocks labels and the two editing-aid toggle buttons read `aid*` keys
(`aidBlockHeading` takes `{level}`) plus `aidsLabel`, `aidsShowBlocks` and
`aidsInvisibles`, kept in `ui_locale_editing_aids.ts` and merged into
`RichUiStrings`. The aids default to the editor's `uiLocale()`. See
[EDITING_AIDS.md](EDITING_AIDS.md).

## Formatting-productivity tools

The opt-in special-character picker and format painter
([Formatting productivity](FORMATTING_PRODUCTIVITY.md)) add a separate string
block (`ui_locale_productivity.ts`): `specialCharactersSearch`,
`specialCharactersCategory`, `specialCharactersAll`, `specialCharactersGrid`,
`specialCharactersCountOne`, `specialCharactersCount` (`{count}`),
`specialCharactersEmpty`, `specialCharacterItem` (`{name}`, `{code}`) and the
painter announcements `formatPainterCopied`, `formatPainterSticky`,
`formatPainterApplied`, `formatPainterCancelled` and `formatPainterNothing`. Their
English defaults are new keys; existing keys and defaults are unchanged.

Character and category names use the optional `specialCharacters` entry:
`{categories:{currency:"Währung"},characters:{"€":"Eurozeichen"}}`. Category keys
are category ids (`[a-z][a-z0-9-]{0,31}`, at most 64 entries); character keys are
the characters themselves (1–16 UTF-16 units without control characters, at most
4,096 entries); values follow the ordinary string rules. Entries for characters a
picker does not show are inert. The picker searches localized and English names,
and shows the localized name as the cell's tooltip and accessible name
(`specialCharacterItem`). The five shipped catalogs name every built-in character;
`experiments/rich-browser/formatting-productivity.spec.mjs` mounts the shipped
Arabic catalog in Chromium, Firefox and WebKit and finds `€` by its Arabic name
and `→` by its English name.
Toolbar labels (`special-characters`, `case-upper`, `case-lower`, `case-title`,
`format-painter`) use the ordinary `controls` catalog. The named-preset dropdowns
(`named-styles`, `highlight-presets`) add no strings: their control label, the
`preset` field and its `remove` option are localized through `controls` (for
example `fields:{preset:{options:{remove:"Formatvorlage entfernen"}}}`), and the
host supplies preset labels already localized.

## Automatic Markdown paste

Opt-in `markdownPaste: "detect"`
([Automatic Markdown paste](RICH_INTERCHANGE.md#automatic-markdown-paste)) adds a
separate string block (`ui_locale_paste.ts`): the post-paste notice
`markdownPasteNotice`, its button `markdownPasteUndo` and the shortcut-help label
`shortcutPastePlain`. Their English defaults are new keys; existing keys and
defaults are unchanged.

## Accessible presence

The opt-in `SharedPresenceRoster` ([Accessible peer presence](PRESENCE_ACCESSIBILITY.md))
adds a separate string block (`ui_locale_presence.ts`): the region name
`presenceRosterLabel`, the empty state `presenceRosterEmpty`, the fallback name
`presencePeerUnnamed`, the list lines `presencePeerHere`, `presencePeerEditing`,
`presencePeerSelecting`, `presencePeerDocument` (`{name}`) and
`presencePeerEditingIn`, `presencePeerSelectingIn` (`{name}`, `{section}`), and
the announcements `presenceJoined`, `presenceLeft` (`{names}`) and
`presenceMore` (`{count}`). Name lists reuse `panelListSeparator`, and a join and
a leave in one announcement are joined with `panelSentences`. The roster
defaults to the editor's `uiLocale()`. `{name}` and `{section}` are isolated in
`<bdi>` under a catalog direction. Their English defaults are new keys; existing
keys and defaults are unchanged.

## Emoji

The opt-in emoji tools ([Emoji](EMOJI.md)) add a separate string block
(`ui_locale_emoji.ts`): the `:` menu's `emojiLabel`, `emojiLoading`,
`emojiCountOne`, `emojiCount` (`{count}`) and `emojiEmpty` (also the picker's
status line), the picker's `emojiSearch`, `emojiCategory`, `emojiAll`,
`emojiGrid` and `emojiSkinTone`, the tone names `emojiToneDefault`,
`emojiToneLight`, `emojiToneMediumLight`, `emojiToneMedium`,
`emojiToneMediumDark` and `emojiToneDark`, and the built-in category labels
`emojiCategoryRecent`, `emojiCategorySmileys`, `emojiCategoryPeople`,
`emojiCategoryAnimals`, `emojiCategoryFood`, `emojiCategoryTravel`,
`emojiCategoryActivities`, `emojiCategoryObjects`, `emojiCategorySymbols` and
`emojiCategoryFlags`. The picker control label is `controls.emoji.label`. Emoji
names are data, not chrome: localize them with
`createEmojiCatalog({dataset, names})`. Their English defaults are new keys;
existing keys and defaults are unchanged.
