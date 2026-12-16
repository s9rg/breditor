# Breditor experimental rich content owner

This opt-in package connects a single-user Rust owner to a browser. It supports
rich paragraphs/headings/lists, table and image commands, logical selections,
exact undo/redo, semantic clipboard interchange and replay-proved local recovery.
It includes a DOM editing surface, expandable toolbar and a combined local demo.
Optional durable asset and local-session stores are included; uploads require
an explicit host provider. Shared editing and the reference relay live in the
sibling collaboration package. The default Breditor editor and its bootstrap/ABI
contracts are unchanged.

Build and test the matching module from the repository root:

```sh
node scripts/check-rich-browser.mjs
```

This writes private target artifacts and the opt-in `dist`, and rebuilds the
paired `@breditor/browser` JavaScript presentation helpers. It does not rebuild
or replace the default Wasm package. `scripts/build-rich-runtime.mjs` also builds
the exact local rich Wasm before shared-package assembly; installed consumers
check the local factory and its catalog API rather than trusting a warm output
folder. A failed compilation or binding generation stops before copying a stale
runtime into the package.
The package is private; publishing is not authorized. Release packaging and size
qualification remain separate from functional checks.

## Retained image references

`core.supportsRetainedAssetReferences()` requires the complete optional native
read. `core.retainedAssetReferences(revision?)` returns immutable paired image
bindings from current and retained local history, including invisible Redo.
After asynchronous host work, `core.checkRetainedAssetReferences(read, revision?)`
requires the exact object from this live owner's current publication; copies,
foreign/stale reads and disposed owners reject. DOM controllers forward the same
methods outside composition/operations. Older modules do not fall back to the
visible AST. This is not complete-room closure, asset fetching or deletion
authority. See the [retained-reference contract](../../docs/RETAINED_ASSET_REFERENCES.md).

`inspectRichRaster(blob, {limits?, signal?})` performs pure ordinary PNG/JPEG/GIF/WebP
admission and returns frozen SHA identity, MIME, dimensions, length and immutable
Blob bytes. It performs no database or provider work. `checkRichAssetLimits`
accepts only known positive integer overrides that tighten the existing defaults.
The shared package uses this same admission for its optional
[selected-source byte files](../../docs/SELECTED_ASSET_BYTES.md).

## Counts and heading outline

`core.supportsWritingTools()` reports the complete optional native capability.
`core.writingTools(revision?)` returns deeply frozen native counts and heading
metadata without publication or history changes. Counts/revision are decimal
strings, and labels are literal text with explicit truncation.
`mountRichWritingTools(asideHost, domController, options?)` borrows an existing
DOM owner and queues exact-source heading selection through it. Remove the panel
before disposing that owner. An older module lacking this capability rejects the
explicit read/panel request without changing default editor startup.
See [the writing-tools contract](../../docs/RICH_WRITING_TOOLS.md) for traversal,
resource, stale-source and composition rules.

## Native fullscreen

`createRichFullscreen(dom, {target?})` borrows the DOM coordinator's fullscreen
port. The default target is its owning container; a custom connected ancestor
can include adjacent controls. `mountRichFullscreenControls(host, controller)`
requires a separate host inside that target and outside editable content. UI
disposal never closes the controller/editor; await `controller.dispose()` before
replacing them and retain/retry the controller if native cleanup fails. Entry
calls the browser directly from a user gesture, checks the exact idle publication
and excludes composition. No document action, Wasm protocol change, remote hold,
DOM reparenting or CSS fallback is introduced. See [the contract](../../docs/RICH_WRITING_TOOLS.md#native-fullscreen).

## Slash commands

`mountRichSlashCommands(dom, {items})` borrows a DOM coordinator. It opens a
`role="listbox"` popup outside the editing surface when a typed `/` (at the
start of a block or after whitespace) is confirmed by the next Rust publication.
DOM focus stays in the editor. The surface gets `aria-controls`,
`aria-activedescendant` and `aria-autocomplete` while the popup is open.

- **Keyboard.** Up and Down move through the items, Enter and Tab choose one,
  and Escape dismisses the popup.
- **Items.** `createRichSlashCommands(controls, picks?)` adapts existing
  toolbar controls.
- **Running a command.** When the host reports `supportsTriggerComposite()`
  and the item's command is in `richTriggerCompositeKinds`, the session
  publishes one native `replaceTriggerThen`. It removes the trigger and runs
  the command as one Undo step, and publishes nothing if Rust refuses either
  part. Otherwise it first removes the trigger with `replaceTextRange` (or
  `replaceGeneralRangePlainText` under `general-v1`), then publishes the
  command, so Undo takes two steps.
- **Cancellation.** Async providers receive an `AbortSignal`, and superseded or
  late results are discarded. The trigger is identified by block id, slash
  offset and the exact text before it, and every publication re-checks it.
  Composition, blur, read-only, disposal, or caret and text changes cancel the
  session.

See [the contract](../../docs/SLASH_COMMANDS.md).

## Mentions (rich V4)

`mountRichMentions(dom, {items, core?})` mounts the same kind of session for a
typed `@` on a rich V4 owner (`supportsMentions()`; pass `core` to
refuse other owners). The slash and mention menus share one typed-trigger
session (`RichSuggestionSession`) and may both be mounted on one surface.
`items` is a static list of `{kind: "user"|"page"|"tag", id, label,
description?}` (filtered locally) or an async provider
`(query, {signal, revision, session, token})`; superseded requests are aborted,
and results of an aborted, superseded (older `token`) or invalidated request
are discarded.
Choosing a suggestion runs **one** native `insertMention` that replaces the
typed `@query` by the mention plus a space, so one Undo restores the trigger.
Mentions render as inert `span.breditor-mention` chips
(`data-mention-kind`/`data-mention-id`, `contenteditable="false"`). Catalog keys:
`mentionLabel`, `mentionLoading`, `mentionCountOne`, `mentionCount`,
`mentionEmpty`. `feeds` (instead of `items`) declares several triggers, each
`{trigger, kinds, items, label?}` with its own menu and cancellable source
(`requireRichMentionFeeds` validates them at mount); before V6 every feed
inserts the same stored `@label`. On a rich V6 owner (`supportsMentionKinds()`)
feeds are prefixed: kinds are open tokens and each mention stores the feed's
`prefix` (default: its trigger), so a `#` feed stores `#label` and the chip adds
`data-mention-prefix` (`docs/RICH_LANGUAGE_V6.md`, slice 14). The `mentionPresentation` render option
(`richMentionChipPresentation`, `richMentionDisplayStyles`) decorates chips
without changing their text. See `docs/RICH_LANGUAGE_V4.md` (Slice 5).

## Table captions (rich V4)

A rich V4 table may end with one caption paragraph after its rows
(`supportsTableCaptions()`, descriptor `tableCaptionVersion: 1`). It renders as the
table's first DOM child, `<caption data-rich-table-caption style="caption-side: bottom">`,
so it is laid out below the rows and edited like any paragraph.
`tableCaptionToolbarControls(core)` (included in `createRichToolbarV4`) provides the
**Table caption** toggle, which sends `addTableCaption {table, caption}` or
`removeTableCaption {table}`; `tableCaptionOf`, `isTableCaption` and
`selectedTableCaption` are read-only helpers. See `docs/RICH_LANGUAGE_V4.md` (Slice 6).

## Page breaks and print (rich V4)

Breditor stays a flow editor. A rich V4 document may hold explicit
`breditor/page-break` blocks, admitted only as direct children of the document root
(`supportsPageBreaks()`, descriptor `pageBreakVersion: 1`). They render as a
non-editable, node-selectable `<div class="breditor-page-break" role="separator"
aria-label="Page break" style="break-after:page;…">` (label from the catalog key
`pageBreakLabel`). `pageBreakToolbarControls(core)` (included in
`createRichToolbarV4`) provides **Page break**, which sends
`insertPageBreak {position, block}` after the root block holding the selection;
`deletePageBreak {block, paragraph}` and ordinary node deletion remove one. The
standard slash menu gains **Page break** with a V4 toolbar.

The opt-in print layer is CSS only: `richPrintStyles({size, orientation, margin})`
(A4/Letter, portrait/landscape, narrow/normal/wide) returns deterministic `@page`
and `@media print` rules (forced page breaks, rows/figures/captions kept whole,
headings kept with the next block, `<thead>` repeated, chrome hidden), and
`mountRichPrintPreview(editor.surface, options)` shows approximate page boundaries
on screen (catalog key `printPreviewLabel`). See `docs/PAGINATION_AND_PRINT.md`.

## Editing aids

`mountRichEditingAids(editor, {showBlocks, invisibles, focus})` outlines and labels
blocks and marks spaces, no-break spaces, tabs, hard breaks and paragraph ends in an
`aria-hidden` layer outside the editable surface; `mountRichEditingAidsControls(editor.toolbar, aids)`
adds two toggle buttons (Ctrl/Cmd+Alt+Shift+B and +P). Presentation only: never a
command, publication or Undo step, for local and shared editors. See `docs/EDITING_AIDS.md`.

## Bookmarks and internal links (rich V4)

A rich V4 paragraph, heading or code block may carry one document-unique
bookmark name (`breditor/bookmark`, `[A-Za-z][A-Za-z0-9_-]{0,63}`), and a standard
link whose href is `#name` is an internal link to it (`supportsBookmarks()`, descriptor
`bookmarkVersion: 1`). `setBookmark {block, name|null}` sets or clears one;
`renameBookmark {from, to}` renames it and retargets every link in one Undo step.
Dangling links are allowed: `core.bookmarkIndex()` reports `brokenLinks` and the
renderer marks them with `data-rich-link-broken` (`richBookmarkStyles`). Bookmarked
blocks render `id="bm-<name>" data-rich-bookmark`, internal links
`href="#bm-<name>"`; they are inert while editing and scroll within the surface when
read-only. `bookmarkToolbarControls(core)` (included in `createRichToolbarV4`)
provides **Bookmark**, **Remove bookmark** and **Link to bookmark**. See
`docs/RICH_LANGUAGE_V4.md` (Slice 8).

## Chrome localization

Pass an opt-in `ui` catalog to `mountRichEditor` / `mountDocumentRichEditor` to
localize the editor chrome and set its direction. It never changes the editing
surface or content direction, which stays with each block's layout direction:

```ts
const editor = mountRichEditor(root, {core, ui: {
  lang: "ar", direction: "rtl",
  strings: {richToolbarLabel: "تنسيق النص", controlApply: "تطبيق {label}"},
  controls: {bold: {label: "عريض"}},
  slashItems: {"heading-1": {label: "عنوان 1"}},
}});
mountRichContextMenu(editor);  // label, dir and lang come from editor.uiLocale()
```

The opt-in editor shell builds on the same port: `mountRichMenuBar` (Alt+F9),
`mountRichShortcutHelp` (Alt+0), `mountRichFloatingMenu` (empty-line block
menu) and the `mountRichBalloonBlockLayout` preset. See
[the editor shell contract](../../docs/EDITOR_SHELL.md).

`mountRichSearchPanel`, `mountRichWritingTools` and
`mountRichFullscreenControls` read the same catalog from their host's
`uiLocale()`. Status lines show end-user text through `ui.describe(error)`:
panel refusals and stable codes listed in `ui.refusals` are localized, while
thrown `Error.message` stays English; interchange loss codes are relabelled
through `ui.notices`. Catalogs are validated by `resolveRichUi` (typed keys,
unknown keys rejected, bounded non-empty strings, `{name}` placeholders only, no
plural syntax). With no catalog the output is unchanged English. See
[the localization contract](../../docs/UI_LOCALIZATION.md).

## Document placeholder

`placeholder: 'Start writing…'` on a DOM mount admits a literal document-level prompt
outside editable content. `profile.supportsPlaceholder()` can check policy before
creating an owner; `core.supportsPlaceholder()` and `placeholderEmpty(revision?)`
provide the guarded native read. Exactly one empty root paragraph/heading
qualifies; whitespace, extra blocks and structures do not. Read-only/composing
surfaces hide the prompt. Omission retains existing DOM and old-runtime behavior;
an unsupported explicit request rejects before host mutation. The label is not
history, clipboard or durable data. On an admitted DOM owner,
`setPlaceholderLabel(textOrNull)` updates/hides only its label without replacing
the editor or altering history; it cannot enable an omitted startup mode. See
[the writing-tools contract](../../docs/RICH_WRITING_TOOLS.md#document-placeholder).

## Create and use a local owner

Browser owners can explicitly select `inputRules: "markdown-v1"` in mount or
top-level startup options (React: `initialOptions`). It requires the complete
native `supportsMarkdownInputRouting()` capability and stays fixed for that
owner. Omission keeps literal typing; recovery does not persist the opt-in.
Shortcuts have a separate Undo group restoring their literal trigger. The
optional `onInputRuleRefused` callback means text was retained but conversion
was refused, so callers must not retry the input. Paste, composition and
replacement/range input never invoke automatic rules.

`inputRules: "autolink-v1"` (or `["markdown-v1", "autolink-v1"]`) additionally
links a typed `https://…`, `http://…` or `www.…` URL when a space or Enter
follows it, excluding trailing punctuation. The target must already be a
canonical safe link (the same native `safeLinkV1` subset as image links), so
`javascript:` and other unsafe or non-canonical spellings stay literal. One Undo
removes only the link and keeps the typed space or split. Selecting it requires
`supportsInputRuleSets()`; code, existing links, paste, composition, remote and
read-only input are never converted. See
[the input-rule contract](../../docs/RICH_INPUT_RULES.md#optional-autolink-autolink-v1).

`inputRules: "typography-v1"` (alone or in a list) replaces typed smart quotes,
`...`, delimited ` -- `/` --- `, `(c)`/`(r)`/`(tm)`, delimited fractions and
arrows and `<=`/`>=`/`!=`; `{rule: "typography-v1", include, exclude, quotes}`
selects CKEditor-style groups/rules and a quote preset (`english`, `german`,
`french`, `swiss`, `polish`) or a custom pair. One Undo restores exactly the
typed characters; code, paste, composition, remote and read-only input never
convert. Selecting it requires `supportsTypographyInputRules()`. See
[the typography contract](../../docs/RICH_INPUT_RULES.md#optional-typography-typography-v1).

Initialize the bundled opt-in Wasm module once, then pass that exact module to
the profile factory. Do not mix generated classes from different module heaps.
Profile-bootstrap V6 contains the same closed typed extension declarations as
V2–V5 but explicitly selects the rich grammar. Rich content uses fingerprint-bearing
Document V2. Local restart history uses `breditor/rich-local-session` V1 when
the exact history fits its checkpoint byte budget. Compact V2 stores branch
changes and requires a V2-capable reader.
Document and format property/object keys must be sorted and unique, and format
arrays sorted by kind. Use canonical Rust exports for imported content. Typed
command drafts construct these invariants rather than accepting unchecked HTML.
Public TypeScript requests use the closed `RichCommand` union and exported typed
flow, table, image and clipboard drafts. Raw JSON strings remain available for
integrators that need the exact boundary, with the same Rust validation.

```js
import init, * as wasm from '@breditor/experimental-rich-content/wasm';
import {compileRichProfile} from '@breditor/experimental-rich-content';

await init();
const profile = compileRichProfile(wasm, JSON.stringify({
  format: 'breditor/profile-bootstrap', formatVersion: 6,
  schema: {name: 'example/rich-editor', version: 1}, extensions: []
}));
const binding = profile.descriptor();
const document = JSON.stringify({
  format: 'breditor/document', formatVersion: 2,
  schema: binding.schema, schemaFingerprint: binding.schemaFingerprint,
  root: {kind: 'element', type: 'breditor/document', entityId: null,
    properties: {'breditor/document-id': 'document-one'}, children: [
      {kind: 'element', type: 'breditor/paragraph', entityId: null,
        properties: {'breditor/block-id': 'paragraph-one'}, children: []}
    ]}
});
const editor = profile.createEditor(document, '100');
editor.execute({kind: 'setSelection', selection: {kind: 'text',
  anchor: {block: 'paragraph-one', offset: '0', affinity: 'after'},
  focus: {block: 'paragraph-one', offset: '0', affinity: 'after'}
}});
editor.execute({kind: 'insertPlainText', text: 'Hello 🙂'});
const prepared = editor.view();
editor.execute({kind: 'undo'}, prepared.revision);
const restored = profile.restoreEditor(editor.checkpointJson());
restored.execute({kind: 'redo'});
restored.dispose();
editor.dispose();
profile.dispose();
```

`{kind: 'insertHardBreak'}` is a no-payload command that replaces the current
supported text selection with one LF in one Undo group. It retains logical-start
typing formats and does not split a block. Shift+Enter uses this contract; ordinary
Enter remains structural outside code. Explicit `compileStructuralRichProfileV2`
and `compileStandardStructuralRichProfileV2` accept bootstrap V7 for blockquotes,
plain code, rules and tasks; ordinary factories retain V6/V1. The standard V2
factory uses standard inline V1 and `createStructuralRichToolbarV2`. V2 descriptors
add `richLanguageVersion: 2` and `taskStructureVersion: 1`; older V2 runtimes
without the matching task commands reject before owner creation. No saved
document or checkpoint is migrated.

V2 typed commands include the separate wrap/unwrap, code/language, rule and task
operations. Task split creates an unchecked right item and retains the left state
and exact rich tail; join keeps left completion, with both original states in its
inverse. Checkboxes submit explicit native checked values. Task-specific indent
and outdent preserve completion and complete bodies; a fresh nested/suffix ID is
required only when a new container is necessary. Browser Enter selects a separate
empty-exit action only for a collapsed empty head with no rich tail. Nested exit
promotes one level; top-level exit retains the same prose block and keeps removed
completion metadata in Undo. The same Indent/Outdent controls and prose
Tab/Shift+Tab prepare these commands. Checkbox Tab navigation, code and composing
keys have no implicit task-indent meaning. Explicit split commands still split.
Code has no inline
formats and its conversion form requires a declared formatting-loss policy.
Partial code/prose joins reject. Shared V2, complete atomic navigation, code-exit
shortcuts and external rich interchange remain open.

`execute` returns `content`, `selection`, `typing`, `undo`, `redo` or `unchanged`.
Failures throw `RichCommandError` with a stable payload-redacting code and publish
no partial state. A supplied expected content revision must match the current
owner revision; the wrapper manages the raw Rust observation authority. Revision
strings do not freeze selection or pending formats, so asynchronous commands
should carry explicit stable targets rather than assume an earlier caret.
Read encoding is separate from successful mutation;
`documentJson`, `view`, `clipboard` and `checkpointJson` do not mutate content.
Dispose owners/profiles explicitly. Disposing a profile does not invalidate
editors already created from it.

## Schema bound inline presentation

`profile.inlineCatalogJson()` reads the original `breditor/inline-format-catalog`
V1 record from the compiled Rust schema. It includes exact schema identity,
format revisions and typed property domains, not document content or a schema
proof. A local and shared owner can use the same `createRichInlinePresentation`
compiler and `inlinePresentation` option:

```js
import {createRichInlinePresentation} from '@breditor/experimental-rich-content';

// Complete renderer for the earlier extensions: [] profile.
const inlinePresentation = createRichInlinePresentation(profile.inlineCatalogJson(), {
  recipes: [{formatKind: 'breditor/strong', element: 'strong'}]
});
```

Extension profiles need exactly one compatible recipe per admitted format. The
compiler reuses the default editor's checked tag/order and safe-Link, RGB24 color
and integer-token policies through `@breditor/browser/presentation`. Tags and
attributes are closed; arbitrary HTML, CSS and executable callbacks are not
presentation declarations. Integer tokens need host CSS. Schema mismatch rejects
before mounting changes the host; unsafe stored Link values become inert anchors
without changing their canonical Rust value. Declarations are detached and frozen.
The legacy `inlineTag` option remains separate and cannot be combined with this
compiled presentation. The opt-in standard toolbar below uses this same binding.

`editor.inlineFormatState(formatKind)` reads Rust-derived state without changing
the document, selection, pending typing formats, history or publication guard.
The read includes its exact schema binding and queried kind. Its `state` is
`unavailable`, `unset`, `uniform` with the complete semantic format, or `mixed`
with `presentEverywhere`. Different Link URLs can be mixed while every character
still has a Link. Partial presence is a different mixed state. A collapsed caret
uses focus affinity and an explicit pending override, including `[]` for plain
typing. Unknown kinds reject instead of appearing absent. Empty selected fragments
and node/grid selections are unavailable; this query does not broaden command
selection support. Raw local observations retain their frozen read after later
edits. The result is not action authority; mutations still need their normal guard.
The complete JSON read is limited to 64 KiB. An oversized uniform value fails
explicitly; it is never truncated or reported as an absent format.

## Standard inline profile version 1

`compileStandardRichProfileV1(wasm, bootstrapJson)` explicitly installs the
Rust-owned `breditor-inline/standard@1` extension before resolving the V6
application extension graph. The ordinary `compileRichProfile` constructor
still installs no preset. Application extensions can depend on the standard
extension; duplicate identities or format claims reject instead of overriding it.

```js
import {
  compileStandardRichProfileV1, createStandardRichInlinePresentationV1
} from '@breditor/experimental-rich-content';

const standard = compileStandardRichProfileV1(wasm, JSON.stringify({
  format: 'breditor/profile-bootstrap', formatVersion: 6,
  schema: {name: 'example/standard-editor', version: 1}, extensions: []
}));
const inlinePresentation = createStandardRichInlinePresentationV1(
  standard.inlineCatalogJson()
);
```

Create the document using `standard.descriptor()` and pass the presentation to
`mountRichEditor`. A plain-profile document or checkpoint has a different schema
fingerprint; changing constructors is not a migration and must not be implemented
by overwriting a saved fingerprint. Owners already created from a factory remain
valid after the factory is disposed.

The twelve V1 formats have fixed semantic identities and domains:

- Bold, italic, underline, strike, inline code, subscript and superscript are
  property-free. Bold retains the existing `breditor/strong` identity.
- Link requires `breditor-inline/href` (1–2048 UTF-8 bytes) and the Boolean
  `breditor-inline/new-window`. The existing closed HTTP(S) render policy keeps
  unsafe schema-valid strings as inert data.
- Text and background color require integer `breditor-inline/rgb24` in
  `0..=16777215`; renderers emit only canonical RGB styles.
- Text size requires integer `breditor-inline/pixels` in `8..=96`; rendering
  emits a canonical pixel size, not document-provided CSS text.
- Font family requires integer `breditor-inline/family`: 1 system, 2 sans-serif,
  3 serif, 4 monospace. These are font-stack presets, not embedded/downloaded fonts.

`standardInlineKindsV1` and `standardInlinePropertiesV1` expose the names for typed
commands. Native hosts can compose `standard_inline_extension_v1()` into their
own extension set. The manifest contains no action callbacks or DOM policy.
Subscript and superscript are independent admitted literals; admission never
silently removes one. Commands treat them as mutually exclusive (next section).

### Subscript and superscript

- **Commands.** Applying Subscript removes superscript over the same targets in
  the same intent, and the reverse: one `changeInlineFormats` batch, one Undo
  step, local and shared (the collaboration toolbar and native `formatSubscript`/
  `formatSuperscript` input reuse the same controls). An active script toggles
  off only when the other script is absent; otherwise activation applies the
  requested script exclusively, normalizing a stored conflict.
- **Caret.** The same intent replaces pending formats (`pendingStandardFormats`),
  so typing after switching carries exactly one script and creates no history.
- **State.** Both controls read one combined Rust value,
  `inspect_standard_script_v1` (`Baseline`, `Subscript`, `Superscript`, or
  `Mixed { conflicting, subscript, superscript }`), instead of combining the
  two per-kind reads. `Mixed` says whether any selected character carries each
  script and whether one carries both (`conflicting`, a stored conflict or a
  pending set with both literals). Each control maps it as follows: its own
  script exactly → pressed; present somewhere → `mixed`; absent → unpressed. So
  a selection partly subscript, partly superscript and partly neither reads
  `mixed` on both controls, while one partly subscript and partly plain reads
  `mixed` on Subscript and unpressed on Superscript. A collapsed caret reads its
  effective formats, pending override included. The read has selection-format
  applicability (text, nodes and grids, code unavailable); the original
  `standardInlineControls` family still reports `unavailable` wherever its own
  read does.
- **Wasm read.** Local frozen observations expose `standardScriptStateJson()`
  and the owner `supportsStandardScriptState()`/`standardScriptState()`; shared
  owners expose guarded `standard_script_state_json` and the same SDK methods
  (an owner bound to the document-selection family reads that selection). The
  payload is `breditor/standard-script-state` version 1:
  `{format, formatVersion, schema: {name, version, fingerprint}, state}` with
  `state.kind` `unavailable`, `baseline`, `subscript`, `superscript`, or
  `mixed` plus the three booleans. A profile without the standard preset
  rejects. An older module without the read keeps the previous two-read path,
  which gives the same control states.
- **Stored conflicts.** The stored grammar is unchanged: an older document or
  foreign producer may still store both literals on one run, and it loads
  unchanged. Rendering is deterministic by recipe order: `<sub>` outside, `<sup>`
  inside. Every single-valued export (HTML, Markdown's HTML, DOCX `w:vertAlign`)
  resolves such a run to superscript and reports `style-approximation`; the
  lossless XML export keeps both literals. See
  [rich interchange](../../docs/RICH_INTERCHANGE.md#subscript-and-superscript).

The standard renderer pins every standard format revision to 1. Additional
application recipes use its optional second argument, an ordinary complete
`{recipes: [...]}` declaration for those extra formats. Complete coverage and
all existing inert-manifest guards still apply. Both mounted controllers include
the fixed font CSS; standalone render hosts can apply `standardInlineStylesV1`.
An incompatible preset needs a new explicit version rather than changing V1.

## Standard inline toolbar

`createStandardRichToolbarV1(core, inlinePresentation)` returns the existing
structural controls plus the twelve standard inline formats, reset actions and
Clear standard formatting. Pass it as the `toolbar` option alongside the same
`core` and `inlinePresentation`. The returned declarations can be filtered or
reordered; ordinary profile constructors and the default toolbar are unchanged.
The factory checks the compiled presentation and matching Rust capabilities
before mounting. An older Wasm module rejects rather than silently losing state.
Standard controls are bound to that owner; mounting them with another owner
rejects before changing the host. Custom owner-neutral controls remain reusable.

The stock set includes a `highlight` control (one-click default highlight,
`Mod+Shift+H`). A host toolbar that already uses the id `highlight` or the
`Mod+Shift+H` chord must filter or rename one of them: duplicate control ids
reject at mount and name the clashing id. An optional third argument,
`{highlight:{color?,colors?}}`, sets the default colour and limits the
Background color field to a palette; see
[docs/CLEAR_INLINE_FORMATTING.md](../../docs/CLEAR_INLINE_FORMATTING.md).

Rust supplies active, mixed and unavailable state. Color, size, font and Link
fields show a blank mixed value rather than choosing one of the selected values.
Ordinary set-format commands replace the complete property map. A mixed Link form
also supports an explicit field-only patch: leave URL blank to keep each existing
URL, or target blank to keep each existing target. Every selected character must
already carry a Link for a partial patch. Supplying both fields creates/replaces
complete links; Unlink removes them. The separate `changeInlineFormats` command
accepts `{kind:'patch', formatsJson, properties}` with one complete admitted
template and a nonempty unique list of property names. Only named fields are
copied to existing per-run values, while other properties and formats survive.
`supportsInlinePropertyPatches()` reports the additive native capability; the
original standard-controls version stays 1. The original `setInlineFormat`
command remains set/remove-only. A missing format or invalid target rejects the
complete transaction. See `docs/RICH_INLINE_PROPERTY_PATCHES.md` in the repository.
Links accept only absolute credential-free HTTP(S) URLs without whitespace.
Stored schema-valid unsafe strings remain inert until explicitly replaced.

Cmd/Ctrl-B, I and U toggle marks; Cmd/Ctrl-Shift-X toggles strike and Cmd/Ctrl-K
opens Link. Alt-modified shortcuts are not intercepted. Enter submits a field;
Escape discards its draft and returns focus to the editor. A dirty form rejects
if content, selection, pending styles or history changed after editing began,
including selection-only changes with unchanged document bytes. Escape resets it to current state.
The draft stamp is only a UI comparison; Rust observations still authorize writes.

`core.caretFormats()` reads the exact effective caret format set, including custom
formats and focus affinity. It rejects a non-caret or output beyond 64 KiB without
truncation. Standard caret controls preserve those custom formats; Clear standard
formatting removes only the standard kinds. Range controls use one compound
history group. Subscript/Superscript explicitly remove the opposite kind in that
group (and in pending caret formats), without changing the underlying schema's
independent-literal contract.
Resetting absent formats is a true no-op that preserves history and pending state.
Existing command/document budgets apply; oversized selections reject rather than truncate.
Typing at a browser target matching the current caret uses ordinary typing and
retains pending styles; distinct replacement targets retain their range semantics.

Custom controls can add `fields`, `read` and `shortcut`. Field IDs map to strings
in the optional third `command(context, value, fields)` argument. Existing
single-field/two-argument controls remain supported; a widget admits at most
eight fields. Context/floating menus,
natural typing coalescing and foreign interchange remain separate work.

## Mount the browser editor

```js
import {mountRichEditor, defaultToolbar} from '@breditor/experimental-rich-content';

const surface = mountRichEditor(document.querySelector('#editor'), {
  core: editor,
  toolbar: defaultToolbar,
  resolveAsset: ({asset}) => ownedAssetUrls.get(asset),
  onChange: (view, outcome) => showRevision(view.revision, outcome),
  onError: error => showError(error)
});
// The surface now owns editor exclusively. Do not execute directly on editor.
surface.execute({kind: 'undo'});
surface.dispose(); // Unmounts and releases the transferred Rust owner.
```

The renderer uses the admitted Rust AST and Rust-derived table geometry. Merged
cells retain separate editable source bodies. Select cell, then Shift-select a
second cell to select a grid rectangle; Enter returns to cell text. Node/grid
selection does not become an incidental browser caret when the surface focuses.

Toolbar controls are declarative and replaceable; custom commands use the same
bounded serial coordinator. Reentrant host callbacks queue work instead of
publishing inside an existing publication. Asynchronous hosts can pass an exact
observed revision to `surface.execute(command, focus, revision)`.

Input uses UTF-16 stable block coordinates. Explicit replacement/deletion targets
preserve the actual pre-edit caret in history. Selected Enter and whole-flow
paste split/replace/insert as one atomic undo group, not several staged owner edits.
Composition temporarily keeps native DOM stable, then commits one text diff;
canceling drains queued work too. Each ordinary input event remains one undo
group; typing coalescing and physical IME qualification are not complete.

Copy/Cut supply structured content and plain text to the event's data store.
Cut checks that the supplied plain text was retained before deleting content.
This is not an OS durable clipboard acknowledgement. File paste/drop calls the
optional `onFiles(files, stablePosition)` host hook; no upload is silently started.
Asset resolution is host-owned and never persists DOM URLs into the document.

After building, `node experiments/rich-browser/serve.mjs` serves the interactive
demo at `http://127.0.0.1:49773/demo`. Session export/import restores the exact local
undo/redo branch; the sample's owned raster assets are separate from that JSON.
The demo does not send document data or asset bytes to a server. It now saves
the exact session in IndexedDB, scoped to the current tab, and restores that
session and retained image bytes on reload. A production offline app shell is
not included; the offline test supplies a cached shell through the test harness.

## Durable file images and optional uploads

```js
import {RichAssetStore, insertImageFiles, mountRichEditor}
  from '@breditor/experimental-rich-content';

const assets = await RichAssetStore.open('my-app/assets', {
  onChange: record => showUploadState(record)
});
const surface = mountRichEditor(root, {
  core: owner,
  resolveAsset: ({asset}) => assets.resolve(asset),
  onFiles: async (files, position) => {
    await insertImageFiles(surface, assets, files, position);
  }
});
// Run explicitly when the host has network access and upload authority.
await assets.flush(async (record, blob, signal) => {
  return uploadToYourAssetService(record.asset, blob, signal);
});
```

PNG, JPEG, GIF and WebP bytes, declared MIME, encoded size, header dimensions and
browser decoding are checked before storage. A GIF keeps its original
(possibly animated) bytes; every frame is decoded first, within 500 frames and
four times the pixel limit across composited frames (see
[GIF admission](../../docs/IMAGE_URL_INSERTION.md#gif)). Defaults are 10 MiB per file,
32 megapixels, 16,384 pixels per dimension and 100 MiB retained bytes; hosts can
tighten them. These are functional guardrails, not distribution/performance
qualification. Stored payloads are ArrayBuffers: the tested WebKit runtime rejects
Blob/File-backed IndexedDB records. Blobs and object URLs are reconstructed for
rendering/upload and never embedded in document JSON.

Asset IDs are SHA-256 hashes of immutable bytes. Deduplication and the total byte
budget update atomically; `ingest` resolves only after transaction completion.
`insertImageFiles` stores every admitted file before one Rust `insertBlocks` group
at a cloned stable position. A missing/deleted target fails without partial image
insertion; accepted bytes remain recoverable. One insertion accepts 1–16 files.

Queue states are pending, failed, cancelled and uploaded. `retry` and `cancel`
are explicit host actions and retain bytes. Late receipts are guarded by an
upload epoch; completion updates only asset storage, never image identity,
generation, metadata or document history. Deletion/replacement cannot be undone
by an upload completion. An uploader must be idempotent by asset ID: a crash can
occur after its remote write but before the local receipt is committed. Web Locks
serialize live tabs where available, but are not a durable exactly-once protocol.
The host is responsible for authorization, provider deadlines and remote asset
resolution for other peers. No uploader runs without an explicit `flush` call.

`blob`, `list` and `get` expose retained bytes/metadata for host recovery. `close`
aborts this owner's live work, revokes its object URLs and closes its connection;
it does not delete assets. No garbage collection is implemented because history,
offline peers and backups may still reference them. Session JSON is not a portable
asset-byte backup.

`assets.checkOpen()` synchronously throws if this genuine store is closed,
including closure caused by a database version change. It performs no storage
I/O, upload, mutation or notification. Composite recovery uses it immediately
before transferring an upload owner. It is not a flush, an idle barrier,
proof of a captured cut or provider authorization; hosts must still settle and
fence their own work. Closing a store does not delete its committed bytes or
invalidate an already exported archive.

`exportBackup({signal?})` returns a bounded binary Blob containing every retained
raster and its exact upload/cancellation state. Explicit
`RichAssetStore.restoreBackup(name, blob, {uploadState: 'preserve', signal?, limits?})`
re-decodes and rehashes the whole archive before one insert-only transaction into
an empty store. No provider runs, occupied data is never replaced and an aborted
transaction preserves its prior byte counter. The archive covers the entire
store, including history-only files and any other documents sharing that cache.
Original bytes and opaque receipt strings can be sensitive; SHA-256 is not
encryption or server authority. This is separate from document/session recovery,
not coordinated room backup or retention/rotation. See the
[raster archive contract](../../docs/RICH_ASSET_BACKUPS.md).

`RichAssetStore.restoreBackupHeld(name, blob, {uploadState: 'preserve', checkAuthority, signal?, limits?})`
additionally requires current synchronous authority and Web Locks. It guards
schema creation and insertion, then returns a readonly `{store, custody}` pair
with the actual exclusive custody still held. Cooperating handles cannot mutate
or upload until release. The lease grants exclusion, not permission: recheck host
policy before subsequent source/handoff steps. Failures never overwrite occupied
data; a post-commit refusal retains bytes for explicit retry. Await
`custody.close()` during cleanup, then close the store. This is a restore building
block, not coordinated document or room recovery. See
[held whole-upload restore](../../docs/HELD_ASSET_RESTORE.md).

`cacheRemote(asset, blob, storageRef)` admits a downloaded raster through the
same decode/dimension/digest checks, then verifies the expected content key
before any storage transaction. A newly cached remote record starts uploaded,
not pending; an existing local record keeps its status and cancellation epoch.
This prevents download/re-upload loops and late downloads overriding a cancel.
The transport still owns authorization, response bounds and durable receipt
validation. The optional collaboration package supplies `SharedRelayAssets`
for its reference Rust host. The read-only rendering subpath also exports
`refreshAssets(surface, options)` for image-only retries without rebuilding text.

## Optional exact local checkpoint persistence

`RichLocalSessionStore.open(name)` stores exact checkpoint strings with a 16 MiB
ceiling and a bounded serial write queue (64 writes, 32 MiB pending bytes).
`save` resolves after its IndexedDB transaction completes; `flush` waits for the
last scheduled write. `load()` waits for queued writes to settle and reads the
last committed checkpoint, including after a write failure. Replay-admit it through
the matching rich profile before mounting an owner. Await `flush` before closing
if the last write matters.
Use a distinct store name per exclusive local editor; this helper does not lease
writers, merge tabs, persist collaboration state or acknowledge a server save.

`RichDocumentSessionStore.open(name, {richLanguage, history})` stores the
document-scope families under a separate key. Languages 1–3 write record V1. The
released, frozen rich language 4 requires the exact profile fingerprint,
`{richLanguage: 4, schemaFingerprint: profile.descriptor().schemaFingerprint}`, and
writes record V2 with that fingerprint; it refuses checkpoints and records bound to
any other fingerprint, language or history, and older runtimes refuse V4 records.
See `docs/RICH_LANGUAGE_V4.md` in the repository.

## Command construction

Basic commands use exact fields: `setSelection` has `selection` (or null),
`insertPlainText` has `text`, `setHeading` has `block` and nullable `level`, and
`setPendingFormats` has `formats`. Undo, redo and deleteSelection have only kind.
Null pending formats means derivation; an empty array means explicit plain text.

Other commands have exactly `{kind, data}`. Each command has a separately named
Rust decoder under `crates/breditor-wasm/src/rich_editor/command`; the public
functional tests demonstrate every action's exact fields. Commands cover whole
table/image insertion/removal; row/column insertion/removal/moves; header intent,
merge/split and resize; alt/caption/asset replacement; flow insertion/replacement;
heading/list conversion, indent/outdent and text/item split/join; explicit inline
formatting; logical grid navigation; and inline/flow/grid clipboard paste.

Drafts contain typed host-owned IDs and bodies, not HTML or asset bytes. Cells
have a nonempty flow body; list items begin with text; image captions are one
paragraph; no table may occur beneath another table. Formatting literals use
the canonical `text.formats` JSON array encoded as `formatsJson`. Format sets
must match the compiled schema and active limits.

Text offsets, replica IDs, counters, priorities and revisions are canonical
decimal strings, never coerced browser numbers. Structural insertion addresses
stable parents and direct-child before anchors. Host IDs must be fresh across
historical deletions, not merely absent from the current document.

### Compound inline formatting

`changeInlineFormats` applies several explicit format changes across text
intervals in one guarded publication and one content Undo unit. It is separate
from `setInlineFormat`, which still accepts exactly one format change.
For an explicitly selected standard profile:

```js
editor.execute({kind: 'changeInlineFormats', data: {
  changes: [
    {kind: 'set', formatsJson: JSON.stringify([
      {type: 'breditor-inline/subscript', properties: {}}
    ])},
    {kind: 'remove', format: 'breditor-inline/superscript'}
  ],
  targets: [{block: 'paragraph-one', start: '0', end: '4'}]
}});
```

Each set contains exactly one schema-admitted literal. Changes must be nonempty
and use distinct declared kinds; a set and removal of the same kind is rejected.
Targets must be nonempty, contain each block once, and specify nonempty,
scalar-aligned UTF-16 intervals in paragraph/heading text blocks, including cell
bodies and captions.
Targets are explicit; this command does not infer them from the selection or
change collapsed-caret pending formats.

Changes are simultaneous within each selected run, so their array order does
not affect the result. Only the final format set is admitted: switching from
one format to another works even at a one-format-per-run limit. Unchanged kinds,
text, block identities and selection endpoints are retained. A late failure in
another target leaves the document, selection, pending state and history intact.

Each target consumes one action regardless of how many format kinds change.
Target count must fit the active operation ceiling (1,024 by default). Unique
declared kinds bound the change count by the compiled schema; existing
format/document limits and the 1 MiB command envelope still apply. Empty,
duplicate, unknown and oversized requests
reject rather than being truncated. Native hosts use
`SetInlineFormat::capture_changes` with their normal guarded apply/dispatch.
The existing local checkpoint representation remains unchanged, including exact
future Undo/Redo after restore. This is not a new replicated command or a general
cross-container replacement contract.

Raw rich Wasm execution now validates its exact observation before parsing the
request. Native `RichLocalSession::validate_observation` offers the same read-only
preflight. Dispatch still checks the guard again; preflight does not rotate it
or turn an observation into a reusable permit.

## Clipboard and recovery boundaries

`clipboard()` returns null for no selection/collapsed text, otherwise a transfer
with `kind`, `structuredJson` and `plainText`. Structured payloads use
`breditor/rich-clipboard` V1. Copying a merged rectangle retains every base body
and current active span, not inactive merge history. Plain table text is quoted
TSV; images contribute alt/caption text, not asset URLs.

Inline paste replaces supported text ranges. Flow paste inserts newly identified
blocks at an explicit stable position. Grid paste requires an exactly matching
merge-closed rectangle. Flow/grid paste supply one unique `allocation.prefix`
per authored paste plus exact `replica`, `counter` and `lamport` strings. Consumed
namespaces remain consumed even when publication fails. Assets retain immutable
references while copied image nodes receive fresh binding generations.

The additive `supportsClipboardTextPolicy()` / `projectClipboardText(selection,
clipboardJson, revision)` pair selects native text-with-losses conversion for
rich flow/grid paste into captions/code. Prose returns null and keeps structured
paste. Controllers submit one guarded text edit, show a formatting-loss status,
and call optional `onPasteLoss(report)` only after success. No failed rich edit
is retried as plain text. Empty projected text and text over 64 KiB reject; inline
fragments keep their existing rich-paste semantics. Projection is a pure native
read, not editing authority. See the [caption/code functional checkpoint](../../docs/archive/qualification/2026-10-16-caption-code-text-paste-functional.json).

The separate optional `supportsClipboardInterchange()` capability exposes pure
`admitClipboardRoot(kind, rootJson)` and `validateClipboard(clipboardJson)` reads.
Rust supplies the receiving schema binding and validates the existing neutral
clipboard tree, then returns `RichClipboardTransfer`; guarded paste still owns
fresh IDs and history. Neither method fetches assets or parses foreign markup.
See the [external interchange contract](../../docs/RICH_INTERCHANGE.md). HTML,
Markdown and Office adapters remain separate unfinished work.

Original range commands cover one text block, direct sibling flow or sibling
leading list heads. They still reject arbitrary cross-cell/container ranges. Grid
navigation stops at table boundaries without silently creating rows. Each content
command creates one local undo unit; typing coalescing and native IME handling
remain qualification work. The browser controller stages composition, but tests
using synthetic composition events do not establish physical IME support.

The separate source-level general-input bridge requires
`core.supportsGeneralRanges() === true`. Its closed commands are
`replaceGeneralRangeText`, `replaceGeneralRangePlainText` and
`replaceGeneralRangeTypingText`. Each `data` supplies an explicit text
`selection` and a durably fresh `prefix`. Plain/typing input supplies `text`;
rich input supplies canonical `runs` of `{text, formatsJson}`; typing also
requires native natural history and a canonical decimal `clockMs` string.
Rust derives coverage, styles and required paragraphs. Undo restores the actual
before-selection, not a temporary input target. Original commands are unchanged.

Partial tables/images retain their structure. Whole enclosed atoms can be
removed; inserted text starts at the logical beginning. A prefix is reserved
even after failure or Undo and cannot be reused. These commands are proved
through actual release Wasm/source facades, not yet through installed DOM or
clipboard routes. See the [native contract](../../docs/RICH_GENERAL_RANGES.md).

Checkpoint recovery validates all retained forward/inverse recipes and restores
the redo branch with fresh owner tokens. This is local history, not selective
collaborative undo. Encoding a checkpoint is not a durable-storage acknowledgement.
Host asset bytes and pending uploads are stored separately by the optional asset
store. Shared causal state, selective undo, presence and relay persistence remain
separate implementation gates.

## Table column resize handles

`mountRichTableColumnResize(overlayHost, dom, {commit: richTableColumnResizeCommit(dom)})`
adds focusable `role="separator"` handles on column boundaries in an overlay
outside editable content. You opt in to it. A pointer drag previews in the
overlay only and publishes exactly one existing `resizeTableColumn` command on
release (one Undo step). Widths are clamped to the admitted 32–4096 domain.
Escape, blur, pointer cancel or a publication that changes the dragged table
cancel the drag. Arrow keys, PageUp/PageDown and Home/End publish one command
per key. See [the table contract](../../docs/RICH_TABLES.md), which also states
the nested-table policy.

## Image resize handles

`mountRichImageResize(overlayHost, dom, {commit: richImageResizeCommit(dom)})`
adds corner and edge resize handles to every rendered image in an overlay
outside editable content (`mountSharedImageResize` with
`sharedImageResizeCommit` from `@breditor/collaboration` for the shared editor).
You opt in to it. Handles show on hover, on the node-selected image and while
the corner has focus. A pointer drag previews an outline and a size badge in the
overlay only and publishes exactly one existing `resizeImage` command on release
(one Undo step). The corner keeps the aspect ratio unless Shift is held; the
inline-end and bottom edges change one axis. Each dimension is clamped to the
admitted 1–4096 domain. Escape, blur, pointer cancel, read-only, composition or
a publication that changes the dragged image cancel the drag. The corner is a
focusable `role="slider"`: arrow keys, Shift+arrows, PageUp/PageDown and
Home/End publish one aspect-preserving command per key. See
[the image resize contract](../../docs/IMAGE_RESIZE.md).

## Host-directed text paste

A host using a borrowed local or shared DOM editor can send text with
`dom.pasteText(text)` or `dom.pasteText(text, "literal")` for a literal paste.
With an explicit clipboard interchange adapter, a host action can request
`dom.pasteText(text, "detect-markdown")`. It recognizes an ATX heading followed
by a blank line and at least two flat, consistently marked bullet items. Other
text remains literal, as do pastes without the adapter and pastes into a grid
selection. A recognized conversion that fails is reported through the editor's
error handler. A successful paste is one native Undo step.

These are explicit host actions on supplied text. Ordinary browser clipboard
events still choose from the supplied MIME types, and by default a `text/plain`
event stays literal. Hosts can wire their own literal and detect actions without
inferring the intent of an operating system shortcut.

The separate opt-in `markdownPaste: "detect"` (with the interchange adapter)
runs the deterministic `markdown-paste-detect-v1` scorer (`detectMarkdownPaste`)
on an ordinary text/plain-only paste event, converts accepted text as one Undo
step, arms Ctrl/Cmd+Shift+V as a one-shot literal paste, and offers
`onMarkdownPaste` / `markdownPasteNotice` for "Undo to plain text". See
[Automatic Markdown paste](../../docs/RICH_INTERCHANGE.md#automatic-markdown-paste).

## Prepare an HTTPS raster from an explicit host loader

`prepareRichRasterUrl(url, options)` checks a credential-free HTTPS URL without
a fragment against `allowUrl` before calling the host's `load`. Supply
`expectedAsset` from a trusted SHA-256 asset record. The loader receives the
canonical URL, a maximum byte count, the caller's optional abort signal, and
`redirect: "error"`. It owns network access, enforces the byte limit as it reads,
rejects redirects, and returns the actual final response URL and immutable
PNG, JPEG, GIF or WebP `Blob`. The SDK checks that final URL and the raster MIME,
encoded bytes, decoded dimensions and digest before returning the inspection.

The host can explicitly retain the prepared bytes and use its existing native
insertion workflow. Preparation performs no network or storage operation of
its own and does not mutate an editor. Cancellation stops waiting and
discards late host responses. The host is responsible for honouring the
signal in its loader.

## Prepare a host-pinned display rendition

`prepareRichRasterRendition(originalBlob, options)` verifies the native
image's `originalAsset` against its immutable original bytes. Supply the
needed `requestedWidth` in whole pixels, up to 16 pinned
`{width, url, expectedAsset}` candidates, and the explicit HTTPS loader
and policy used by `prepareRichRasterUrl`. It chooses the smallest candidate
that meets the request and is narrower than the original. The candidate
must keep the original's decoded aspect ratio at the chosen pixel width
and use fewer encoded bytes. Browser-decoded display geometry accounts
for orientation carried in the raster.

The result keeps `originalAsset` separate from the prepared `raster.asset`.
A denied, unavailable or incompatible candidate returns the verified original
with a fallback reason. The host can use the result in its live and static
asset resolvers while retaining the original native asset binding and stored
bytes. Cancelling ends preparation, and the host keeps storage and network
custody.
