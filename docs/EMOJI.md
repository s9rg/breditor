# Emoji: `:` autocomplete, picker and `emoji-shortcode-v1`

Status: implemented opt-in contract for the unpublished `0.3.0-alpha.22` source
checkpoint (local and shared rich editors). Not qualified in real browsers yet;
see [Evidence and limits](#evidence-and-limits).

Emoji are plain Unicode text. Nothing here adds grammar, formats, commands,
profile descriptors or checkpoint fields: an inserted emoji is ordinary document
text that selection, copy, search, interchange and static rendering already
handle. Three opt-in tools insert it, compared against CKEditor 5's
[emoji](https://ckeditor.com/docs/ckeditor5/latest/features/emoji.html) and
TipTap's emoji extension:

| Tool | Mount | Edit |
| --- | --- | --- |
| `:` autocomplete | `mountEmojiSuggestions(editor, {catalog})` | one guarded text replacement of the typed `:query` (one Undo step) |
| `emoji-shortcode-v1` | `mountEmojiShortcodes(editor, {catalog})` | after the literal closing `:` is accepted, one guarded replacement of `:shortcode:` (one Undo step restores the literal) |
| picker (toolbar control `emoji`) | `createEmojiToolbar(core, {catalog})` | ordinary text input, like the special-character picker |

Local commands are the existing `replaceTextRange` (or
`replaceGeneralRangePlainText` when the view declares `general-v1` routing) and
`insertPlainText`. Shared publications are one guarded dispatch
`{commands:[delete_text, insert_text], selectionUpdate}` at the checked revision
(one writer-local Undo group, the same batch contract as shared slash commands),
or the shared `type` / `replace` text input for the picker. Rust admits every edit.

## Data: a separate, versioned, opt-in entry

```js
import {openLocalEditor,createEmojiCatalog,mountEmojiSuggestions,mountEmojiShortcodes,createEmojiToolbar} from "@breditor/editor";
import {emojiDatasetEn} from "@breditor/editor/emoji-data";

const catalog = createEmojiCatalog({dataset: emojiDatasetEn});
const recent = {read: () => myPrefs.recentEmoji ?? [], write: list => { myPrefs.recentEmoji = list; }};
const emoji = mountEmojiSuggestions(editor, {catalog, recent, skinTone: () => myPrefs.tone ?? "default"});
const shortcodes = mountEmojiShortcodes(editor, {catalog, recent});
// Toolbar: [...createRichToolbarV4(core, presentation), ...createEmojiToolbar(core, {catalog, recent, onSkinTone: tone => { myPrefs.tone = tone; }})]
// Shared sessions: the same names from "@breditor/editor/collaboration"; the picker is createSharedEmojiToolbar(sharedCore, options).
```

The code (catalog, menu, rule, picker) is in the ordinary module graph and
tree-shakes away when unused. The data is only in `@breditor/editor/emoji-data`:
no other SDK module imports it (a contract test enforces this), so hosts that
do not import it ship none of its bytes. It is 32,428 bytes of JavaScript
(14,256 bytes at gzip level 9) in this checkpoint.

`emojiDatasetEn` is a `breditor/emoji-dataset` version 1 record:

- **Subset.** 1,228 commonly used, fully qualified RGI emoji, all introduced in
  Emoji 12.1 or earlier (for font coverage on current platforms), grouped by the
  Unicode emoji groups (`smileys-emotion`, `people-body`, `animals-nature`,
  `food-drink`, `travel-places`, `activities`, `objects`, `symbols`, `flags`;
  component and most country flags are omitted). A test checks every entry and
  every skin-toned variant against `\p{RGI_Emoji}`.
- **Names.** The English CLDR short names of the Unicode emoji data files for
  Emoji 15.1 (`emoji-test.txt`), © Unicode, Inc., distributed under the
  [Unicode License v3](https://www.unicode.org/license.txt). No GPL or
  proprietary emoji dataset was used. `packages/breditor-editor/tests/emoji_names.test.ts`
  (PR CI editor units) checks every entry against an unmodified, SHA-256-pinned copy
  of `emoji-test.txt` 15.1 vendored in `packages/breditor-editor/tests/fixtures/unicode/`
  (test data only, never downloaded at test time): the exact name, fully-qualified
  status, Emoji version 12.1 or earlier, the Unicode group as the category, and every
  skin-toned variant as a fully-qualified sequence named with that tone. Dataset
  version 2 fixed what the check found: 🤗 is `smiling face with open hands` (the
  old `:hugging_face:` stays as an extra shortcode), 🅿️ is `P button` (the old
  `:p_button_blood_type:` stays), and 🧿 moved from `activities` to `objects`.
- **Shortcodes and keywords.** Every name yields a shortcode (`thumbs up` →
  `:thumbs_up:`; the first entry wins a name collision). A small set of common
  aliases (`+1`, `tada`, `heart`, `fire`, …) and English search keywords are
  original to Breditor (MIT OR Apache-2.0). Shortcodes match
  `[a-z0-9+][a-z0-9_+-]{0,47}` and are unique.
- **Versioning.** `id` is `breditor-en-<emojiDataVersion>` (currently `breditor-en-2`)
  and `emojiVersion` names the Unicode release the names follow (`15.1`). Any
  change to entries, names, shortcodes or keywords bumps `emojiDataVersion`.

Hosts may pass their own dataset with the same shape (at most 32 categories and
4,096 entries; each `emoji` exactly one grapheme by `Intl.Segmenter`, at most 32
UTF-16 units, no controls or white space). `createEmojiCatalog` validates it
once and throws `TypeError`/`RangeError` before any DOM exists.

### Localized names

The built-in data is English. Supply localized names (for example from CLDR
annotations for the chrome language) through the catalog:

```js
createEmojiCatalog({dataset: emojiDatasetEn, names: {"😀": {name: "grinsendes Gesicht", keywords: ["froh"]}}});
```

A localized `name` becomes the entry's `label` (menu text, picker `aria-label`
and tooltip) and is searched together with its keywords; the English name and
shortcodes stay searchable, so `:grinning` keeps working. Keys must be emoji of
the dataset. Category labels of the built-in ids come from the UI catalog
(below); a host dataset's own categories use their `label` or
`categoryLabels: {id: "…"}`.

## Skin tones, ZWJ sequences and grapheme safety

Entries marked `tone` accept one Fitzpatrick modifier (U+1F3FB–U+1F3FF) after
their first code point; an emoji presentation selector there is dropped
(`☝️` → `☝🏻`, `👩‍💻` → `👩🏽‍💻`). Multi-person sequences (`🤝`, `👫`, `💏`, …)
stay untoned. `skinTone` is `"default"`, `"light"`, `"medium-light"`,
`"medium"`, `"medium-dark"` or `"dark"`, or a function read at each insertion;
the picker also shows a tone choice and reports it through `onSkinTone` so the
host can remember it. The recently-used list stores unmodified emoji.

Every inserted text is one whole sequence (ZWJ, keycap, flag and toned
sequences included); trigger ranges are the UTF-16 offsets of the admitted Rust
view and the caret lands after the whole sequence.

## `:` autocomplete

The menu reuses the typed-trigger session of slash commands and mentions
([SLASH_COMMANDS.md](SLASH_COMMANDS.md)): an accessible listbox outside the
editing surface that never takes focus (`aria-controls`, `aria-expanded`,
`aria-activedescendant` on the surface), ArrowUp/ArrowDown, Enter or Tab to
choose (Home/End keep moving the caret), Escape to dismiss, a polite status line, catalog `dir`/`lang`, and
AbortSignal-cancelled providers with monotonic request tokens whose stale results
are discarded.

- `:` opens a session only at a block start or after white space, in a
  paragraph or heading: never mid-word (`12:30`), never in a code block, never
  over an inline code mark, never during composition (`compositionstart`
  cancels; composed input never arms), never on read-only views and never for
  remote or programmatic publications.
- The session is **dormant** until the query reaches `minQueryLength`
  (default 2, 1–8): the menu is hidden, the surface reports
  `aria-expanded="false"`, no provider runs and no key is consumed, so `:`
  followed by Enter or arrows behaves as before.
- A query is letters, digits, `_`, `+` and `-`; anything else (`:)`, a space,
  a second `:`) ends it. `_` searches as a word separator (`:thumbs_u`).
- Ranking (`catalog.search`): exact shortcode, shortcode prefix, a name that
  starts with the first term, then any entry where every term prefixes a word of
  the label, name, shortcodes or keywords; dataset order breaks ties. `items`
  may replace it with a host provider (sync or async) that returns emoji of the
  catalog; anything else is refused through `onError`.
- Options: `catalog`, `items`, `minQueryLength`, `maxQueryLength` (default 32),
  `maxItems` (default 8, max 50), `skinTone`, `recent`, `label`, `container`,
  `onOpen`, `onCancel`, `onExecute`, `onError`. `state()` adds `visible`.

## `emoji-shortcode-v1`

An opt-in browser rule with the same contract as the native rule sets in
[RICH_INPUT_RULES.md](RICH_INPUT_RULES.md): literal input is accepted first and
the conversion is a separate, isolated Undo group. Only a plain local
`beforeinput insertText ":"` arms it. After that publication, if the text before
the caret ends with a complete `:shortcode:` that starts at a block start or
after white space, lies outside code and is known to the catalog, the rule
publishes one guarded replacement at that exact revision (from a microtask, never
from inside a publication listener). One Undo restores `:shortcode:`; Undo does
not re-run recognition. Unknown codes, mid-word colons, paste, composition,
remote edits and programmatic commands stay literal. A refused conversion keeps
the literal text and is reported through `onError`, never retried.
Backspace right after a conversion deletes the emoji; it never restores the
literal shortcode (only Undo does). The exact composition, remote-edit and Undo
policy shared with every other rule, and its matrix tests, are in
[RICH_INPUT_RULES.md](RICH_INPUT_RULES.md#rule-matrix-composition-remote-edits-and-undo).

It is not a value of the native `inputRules` option: emoji data stays out of the
Rust core and the Wasm binary. Mount it next to any `inputRules` choice.

## Picker

The `emoji` toolbar control is a panel like the special-character picker: a
search field, a category select ("Recently used" first when the host store is
nonempty, then "All emoji" and the categories), a skin-tone select and an ARIA
grid (8 columns) with a roving tab stop: arrows (mirrored under right-to-left
chrome), Home/End, Ctrl/Cmd+Home/End and PageUp/PageDown; ArrowDown from search
enters the grid, ArrowUp from the first row returns, Enter in search inserts the
first match. A caret inserts with `insertPlainText` / shared `type`, a range is
replaced with `replaceTextRange` / shared `replace`. The control is enabled for
text selections of editable views. Choosing text outside the catalog is refused.

## Recently used

`recent: {read(): string[]; write(list: string[]): void}` is host storage
(preferences, IndexedDB, a server). Breditor never touches `localStorage`.
Every insertion (menu, rule or picker) moves the emoji to the front (at most 24,
unknown or duplicate values ignored). Store failures are reported through
`onError` and never block an insertion.

## Chrome strings

A separate block (`ui_locale_emoji.ts`, translated in all shipped catalogs):
`emojiLabel`, `emojiLoading`, `emojiCountOne`, `emojiCount` (`{count}`),
`emojiEmpty`, `emojiSearch`, `emojiCategory`, `emojiAll`, `emojiGrid`,
`emojiSkinTone`, the six `emojiTone*` names and the built-in category labels
`emojiCategoryRecent`, `emojiCategorySmileys`, `emojiCategoryPeople`,
`emojiCategoryAnimals`, `emojiCategoryFood`, `emojiCategoryTravel`,
`emojiCategoryActivities`, `emojiCategoryObjects`, `emojiCategorySymbols`,
`emojiCategoryFlags`. The control label is `controls.emoji.label`.

## Evidence and limits

- jsdom contracts: `packages/breditor-editor/tests/emoji.test.ts` (dataset,
  catalog, menu, rule, picker over a local coordinator) and
  `tests/shared_emoji.test.ts` (one guarded shared batch, peer invalidation, the
  shared rule and picker). The owners there are snapshot-history stand-ins; the
  real native history of `replaceTextRange` and shared batches is covered by the
  existing slash-command and mention contracts.
- Real browsers: `experiments/rich-browser/emoji.spec.mjs` runs over the actual
  Rust/Wasm rich V4 owner in Chromium, Firefox and WebKit: real typing of `:smi`
  opens the menu, Enter inserts 😃 and one Undo restores `Hi :smi`; typing
  `:smile:` converts to 😄 and one Undo restores the literal; `:smi` typed inside
  an inline code run opens no menu.
- IME composition (Chromium CDP `Input.imeSetComposition`): the input-rule
  matrix specs `experiments/{rich,shared}-browser/input-rules-ime.spec.mjs`
  check that a composed `:smile:` or a composed closing `:` stays literal,
  locally and on two shared writers. They also check that a peer's `:smile:`
  never converts at the receiver, and that one Undo restores the literal
  shortcode. Their menu rows check that a composed `:smi` never opens the menu,
  that Enter and Tab accept with one Undo back to `:smi`, that a peer's `:smi`
  never opens the receiver's menu, and the remote race: a peer edit in another
  block keeps the open menu, one before the trigger closes it.
- Not yet run: an OS input method or dead-key input, screen readers and native
  emoji panels. The OS emoji picker inserts through ordinary input and is
  unaffected.
- Rendering depends on the platform's emoji font; the subset avoids emoji newer
  than Emoji 12.1 for that reason.
