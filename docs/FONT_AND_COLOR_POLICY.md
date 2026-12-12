# Font, size and color policy

Status: opt-in host configuration for the standard inline V1 formats.

The standard inline V1 schema (`breditor-inline/standard@1`, see
[`FORMATTING_PRODUCTIVITY.md`](FORMATTING_PRODUCTIVITY.md)) admits:

| Format | Property | Schema domain |
| --- | --- | --- |
| `breditor-inline/font-family` | `breditor-inline/family` | integer 1–4: `system`, `sans`, `serif`, `mono` |
| `breditor-inline/text-size` | `breditor-inline/pixels` | integer CSS pixels 8–96 |
| `breditor-inline/text-color` | `breditor-inline/rgb24` | integer `0x000000`–`0xffffff` |
| `breditor-inline/background-color` (highlight) | `breditor-inline/rgb24` | integer `0x000000`–`0xffffff` |

These domains are fixed by the schema and its fingerprint. A host that wants
fewer values sets a **standard inline value policy**. It is a strict, versioned
host record. It is not a document, schema or history value: it never changes
the compiled schema, the fingerprint, stored documents, replay or collaboration.
Documents that already carry other values stay valid and render unchanged. The
policy decides only what the host's own entry points admit:

- toolbar controls (only configured values are offered);
- API commands sent through `RichDomEditor.execute` and `SharedDomEditor.execute`;
- named format presets;
- foreign imports: HTML, Markdown with inline HTML, and DOCX.

## Record (version 1)

```json
{
  "format": "breditor/standard-inline-value-policy",
  "formatVersion": 1,
  "fontFamily": {
    "families": [
      {"preset": "sans", "label": "Inter", "stack": ["Inter", "Helvetica Neue", "Arial", "sans-serif"]},
      {"preset": "serif", "label": "Source Serif", "stack": ["Source Serif 4", "Georgia", "serif"]},
      {"preset": "mono", "label": "Code", "stack": ["JetBrains Mono", "ui-monospace", "monospace"]}
    ],
    "unlisted": "default"
  },
  "textSize": {"unit": "px", "minimum": 10, "maximum": 40, "step": 2, "outOfRange": "clamp"},
  "textColor": {
    "syntaxes": ["hex", "rgb", "hsl", "named"],
    "values": {"kind": "palette", "entries": [{"label": "Ink", "color": "#1f2933"}, {"label": "Red", "color": "#d92d20"}], "offPalette": "nearest"}
  },
  "backgroundColor": {"syntaxes": ["hex", "rgb"], "values": {"kind": "free"}}
}
```

Every key is required and no other key is allowed.

- **`fontFamily.families`**: 1–4 entries with distinct `preset`s; the first is
  the default. `label` is 1–64 Unicode scalars, not blank, without control
  characters. `stack` lists 1–8 CSS family names. Each name is one or more
  words of Unicode letters and digits plus `_` and `-`, separated by single
  spaces, at most 64 UTF-8 bytes. Letters are the Unicode `Alphabetic`
  property and digits the `N` categories (Rust `char::is_alphabetic` and
  `is_numeric`). The first word may start with one `-` and must then start
  with a letter. Later words may start with a digit. So CJK, Cyrillic or
  accented names such as `游ゴシック` or `Минион Про` are allowed, while
  quotes, `;`, `(`, `var()`, `expression()`, no-break or zero-width spaces and
  other format characters cannot occur. Names are distinct within a stack,
  ignoring ASCII case only: non-ASCII letters compare exactly. The last name is one of the four canonical generics (`system-ui`,
  `sans-serif`, `serif`, `monospace`), and the stack contains its own preset's
  generic. Two families may not list the same non-generic name.
- **`fontFamily.unlisted`**: `default` replaces a valid preset that is not
  configured with the first family; `reject` drops it.
- **`textSize`**: `unit` is `px`. 8 ≤ `minimum` ≤ `maximum` ≤ 96. `step` is
  1–88 and divides `maximum - minimum`. Admitted sizes are `minimum + k·step`.
  An in-range size that is off the step always snaps to the nearest step (a
  half rounds up). `outOfRange` is `clamp` or `reject`.
- **`textColor`/`backgroundColor`**: `syntaxes` is a non-empty, ordered subset of
  `hex`, `rgb`, `hsl`, `named`. It applies only to foreign CSS. `values` is
  `{"kind":"free"}` or `{"kind":"palette","entries":[…],"offPalette":…}` with
  1–32 distinct `#rrggbb` entries. `offPalette: "nearest"` picks the entry with
  the smallest squared RGB distance (the first on a tie); `reject` drops the
  color.

The canonical form (`toJSON()` / Wasm output) uses this key order and lowercase
palette colors. `standardInlineValuePolicySchemaDefaultV1()` (Rust
`StandardInlineValuePolicyV1::schema_default`) is the permissive policy equal to
the schema domains, with the reference stacks.

### Errors

A malformed record throws `StandardInlineValuePolicyError` (a `TypeError`) with
a stable `code`. The code is the same in Rust
(`StandardInlineValuePolicyErrorV1::code`):

| Code | Meaning |
| --- | --- |
| `shape` | Not JSON or over 64 KiB, wrong type, missing or unknown key, unknown token, non-integer number |
| `format` | Wrong `format` or `formatVersion` |
| `font-families` | Empty, more than four, or repeated preset |
| `label` | Invalid family or palette label |
| `font-stack` | Empty or too long, unsafe or repeated name, no final generic, own generic missing |
| `font-name-conflict` | Two families list the same non-generic name |
| `text-size-range` | Unit not `px`, or range empty or outside 8–96 |
| `text-size-step` | Step outside 1–88 or not dividing the range |
| `color-syntaxes` | Empty, unordered or repeated syntax list |
| `color-palette` | Empty or over 32 entries, non-`#rrggbb` color, repeated color |

Checks run in a fixed order (root keys, `format`, `fontFamily`, `textSize`,
`textColor`, `backgroundColor`). Rust and TypeScript therefore report the same
first error.

## Ownership

Rust is authoritative:
`crates/breditor-core/src/rich_content/standard_inline_value_policy_v1.rs`.
The rich Wasm build (`experimental-rich-content`) exposes it as two stateless
string calls:

- `richStandardInlineValuePolicyJson(policyJson)` returns the canonical JSON, or
  the error `breditor_rich.value_policy_<code>` (with `-` as `_`).
- `richStandardInlineValueAdmissionJson(policyJson, requestJson)` admits
  `{"kind":"text-size"|"text-color"|"background-color"|"font-family","value":n}`.
  It returns `{"kind":"kept"|"adjusted","value":n}` or `{"kind":"rejected"}`.
  `{"kind":"font-stack","names":[…]}` returns
  `{"kind":"matched","preset":…,"first":bool}` or `{"kind":"unmatched"}`.

The default Wasm ABI and its checked-in declaration are unchanged.

`@breditor/experimental-rich-content` has a line-for-line TypeScript mirror:
`createStandardInlineValuePolicyV1(jsonTextOrPlainData)`. It needs no Wasm
round trip, as with the `autolink-v1` candidate mirror. Both implementations
run the same fixture file,
`crates/breditor-core/tests/fixtures/standard-inline-value-policy-v1.json`. It
holds valid policies and their canonical forms, about 50 malformed records with
their codes, admissions, and font matches. The record and its answers cannot
drift between the two.

## Admission

| Kind | Kept | Adjusted (`style-approximation`) | Rejected (`unsupported-style`) |
| --- | --- | --- | --- |
| text size | in range and on step | off step (snap); out of range with `clamp` | out of range with `reject`; non-integer |
| color | free, or in the palette | off palette with `nearest` | off palette with `reject`; outside RGB24 |
| font family | configured preset | unconfigured preset with `unlisted: default` | unconfigured with `reject`; not 1–4 |

Font matching (`matchFontFamily(names)`) walks the foreign names in source
order, comparing ASCII case-insensitively. The first name decides if a family
lists it as a non-generic stack name, or if it is the canonical generic of a
configured preset. `first` says whether that was the preferred (first) name.

## Entry points

### Toolbar

```ts
createStandardRichToolbarV1(core, presentation, {valuePolicy: policy});
```

`StandardInlineControlOptions.valuePolicy` narrows the controls of the local,
selection and shared standard toolbars alike. This is control narrowing only:
editor-level enforcement of `execute` and paste is the editor's own
`valuePolicy` option (below). With it:

- **Font family** lists only the configured families, by their labels.
- **Text size** is a select of exactly `minimum + k·step`.
- A palette channel is a select of its entries.
- Apply refuses any other value.
- A current value outside the policy reads as blank, never as a wrong entry.

The one-click **Highlight** colour must be kept by the background policy. An
explicit `highlight.color` or `highlight.colors` outside it is a `TypeError`. The
implicit yellow default falls back to the first palette entry. CSS for the
configured stacks comes from `standardInlineStylesForPolicyV1(policy)`, which
replaces `standardInlineStylesV1`. Non-generic names are double-quoted, and the
names are already restricted to safe identifiers.

### Editor: API commands and paste

> **Scope.** This section describes `RichDomEditor`
> (`mountRichEditor` / `mountDocumentRichEditor`). `SharedDomEditor` takes the
> same `valuePolicy` and `onValuePolicy` options; see
> [Shared editors](#shared-editors) for how its `execute` requests are read.

```ts
mountRichEditor(root, {core, valuePolicy: policy, onValuePolicy: notices => …});
```

One option name is used everywhere: `valuePolicy` on the editor, the standard
toolbars, named presets, `createRichInterchange` and `importDocx`.

**`execute`.** The guard runs at the public `execute` boundary, which also
carries toolbar and keyboard actions. Before a command is queued, every standard
literal it carries is admitted:
- `formatsJson` strings at any depth, and `setPendingFormats` arrays. This
  covers set, patch, typed insertion and command groups.
- `clipboardJson` payloads of paste commands (`pasteInlineClipboard`,
  `pasteFlowClipboard`, `pasteFlowAtText`, `pasteGridClipboard`,
  `pasteGeneral*Clipboard`). These are admitted like a paste: adjusted or
  dropped, never refused.

Admission always runs on the decoded content. Every `formatsJson` and
`clipboardJson` string is parsed before its format names are compared, so JSON
escapes such as `breditor-inline\/background-color` or `breditor-…` cannot
hide a value. A command with no standard literal passes unchanged, and nothing
else is read for it.

Only values the command *introduces* are admitted. The exemption is judged per
change, and lazily: only for a literal the policy would otherwise adjust or
refuse. A `kind:value` is carried unchanged when:

- **the change has `targets`** (its nearest enclosing ones: per command, and per
  step of a `commandGroup`): every target range already carries the value on
  every run it overlaps. One already-yellow target cannot launder yellow onto
  another target, and an earlier group step cannot cover a later one. A range
  that is only partly yellow is not exempt.
- **the command carries its own `data.selection`** (`replaceGeneralRangeText`):
  every run of *that* range carries the value (at a collapsed range, the runs
  touching it). The editor's current selection and caret formats do not count,
  so an already-yellow selection cannot launder yellow into a replacement
  elsewhere.
- **the change has no `targets`**: the value is in the caret formats, or every
  run of the current non-empty text selection carries it (the whole document
  under a document selection).

- **the command writes at an explicit position** (`insertBlocks`,
  `replaceBlocks`, `setImageCaption`, `insertTable`, `insertTableRow`,
  `insertTableColumn`, `insertImage`, and the `deleteHorizontalRule`,
  `deleteTable` and `deleteImage` replacements): never. What the caret or
  selection carries says nothing about the place these write to, so every
  literal they carry is admitted like a new value.

So Ctrl+B or a toolbar change at a caret inside older off-policy text keeps that
text's family or size. Copying a value from *elsewhere* is admitted like a new
value. Format-painting an off-policy yellow from one paragraph onto another,
through the API or the format painter, is refused under `offPalette: reject`.

Commands or clipboard payloads nested deeper than
`standardInlineValueCommandMaxDepth` (512) levels are refused (fail closed),
not passed unchecked.

- A new adjusted value is rewritten.
- A new rejected value throws `StandardInlineValueRejectedError` (with `kind`
  and `value`), and nothing is queued.
- Removals (`kind:"remove"`) carry placeholder literals and are never
  inspected.

**Paste and drop.** Every native rich fragment that reaches the editor is
admitted run by run before its paste command is queued. This includes the
`application/x-breditor-rich+json` type, which any page can write, and fragments
that `clipboardInterchange` converted from HTML or Markdown. It also includes
`pasteDocumentClipboard`, through which the HTML source view
(`documentSource().applyDocumentSource`) applies its reviewed source. Adjusted values are
rewritten and rejected formats are dropped; a paste is never refused. So the
editor's `valuePolicy` is the single source of truth for pasted content, even
when the host's interchange adapter was created without one.

Each `onValuePolicy` call carries aggregated notices of the form
`{code, count, effect:"loss", kind, value, admitted}`. `code` is
`style-approximation` for a value replaced by `admitted`, or `unsupported-style`
for a dropped value, where `admitted` is `null`. The callback fires after the
edit is applied (published), never for a refused or failed command.

`applyStandardInlineValuePolicyToCommand(policy, command, existingKeys)`,
`admitStandardInlineClipboard` and `admitStandardInlineFormats` are the same
guards for hosts with their own command path. All policy failures extend
`StandardInlineValueError` (a `TypeError`): `StandardInlineValuePolicyError`
(`code` is a record error code) and `StandardInlineValueRejectedError`
(`code: "rejected"`).

Named format presets accept `valuePolicy` too: a preset value the policy does
not keep is a `TypeError` when the registry is built.

### Foreign imports

```ts
createRichInterchange(owner, {valuePolicy: policy});           // HTML and Markdown
importDocx(owner, bytes, {valuePolicy: policy});               // DOCX
```

`@breditor/interchange` takes the policy structurally, with no runtime
dependency on the rich package. It checks the policy object once: a malformed
one is a `TypeError`, or `invalid-source` for DOCX. It re-checks every answer
before the answer enters a native literal. Pass the same policy to the
interchange and to the editor. If an editor with `valuePolicy` uses an adapter
without one, pasted results are still admitted by the editor (see above). The
CSS-level loss notices (malformed values, disallowed syntaxes) then do not
appear; only the editor's `onValuePolicy` notices do. Each value produces one loss
notice through the existing aggregated diagnostics:

- **Malformed** CSS, or a syntax the channel does not allow, reports
  `unsupported-style`. Examples: `color: expression(…)`, `var(--x)`,
  `currentcolor`, a named color outside the subset, a negative or relative
  `font-size`, `calc()`, an unquoted font name with punctuation. Non-opaque
  alpha also reports `unsupported-style`, because RGB24 has no alpha.
- A value the policy **adjusts** is stored adjusted and reports
  `style-approximation`.
- A value the policy **rejects** is dropped and reports `unsupported-style`.
- Rounding a fractional pixel size, or matching a font only through a fallback
  name, reports `style-approximation`, as before.

The CSS grammar recognized under a policy:

- **hex**: `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`.
- **rgb**: `rgb()`/`rgba()` with comma or space syntax, all-number or
  all-percentage channels, optional `/ alpha`.
- **hsl**: `hsl()`/`hsla()` with `deg`/`turn`/`rad`/`grad` or unitless hue.
  Saturation and lightness are percentages. Only the modern space syntax also
  accepts plain numbers meaning percent (CSS Color 4): `hsl(0 100 50)` is red,
  `hsl(0,100,50)` is malformed.
- **named**: `black white red green blue yellow gray grey silver maroon purple
  fuchsia magenta lime olive navy teal aqua cyan orange`.
- **font-size**: `px`/`pt` lengths with CSS number grammar, including exponents.
  `font-size: 1e9px` is a valid huge size, so it is clamped or rejected.
- **font-family**: a comma list of quoted strings or identifier sequences. A
  quoted name that itself contains a comma, quote or backslash is not supported,
  and the whole declaration reports `unsupported-style`.
  - A name the policy does not match falls back to the built-in table
    (`Arial`, `Times New Roman`, `Courier New`, …). The resulting preset is then
    admitted.
  - An unknown family (`Comic Sans MS` alone) is dropped (`unsupported-style`).
    It is not mapped to the default, so the text keeps the editor's base font.
- **background-color**: `transparent` is a no-op. On a `<mark>` it leaves the
  mark's default yellow, with or without a policy.
- **`<mark>`**: its default yellow is admitted through the background policy
  like any other color. Under a palette with `offPalette: reject` it is dropped
  with `unsupported-style`. A `background-color` declaration on the mark replaces
  the default and is admitted instead.

DOCX run properties (`w:color`, `w:highlight`, `w:shd`, `w:sz`, `w:rFonts`) are
admitted the same way. DOCX colors are always hexadecimal, so `syntaxes` does
not apply to them. Built-in monospace names still become inline code.

Without a policy, every path above keeps its original schema-wide behavior.

The CSS subset is pinned by
`packages/breditor-interchange/tests/fixtures/font-color-policy-css.json`
(in-range, out-of-range, malformed, named, `rgb()`/`hsl()`/hex short, long and
alpha, quoted font stacks). It runs in
`packages/breditor-interchange/tests/value_policy.test.ts` with HTML, Markdown
and DOCX cases.

## Shared editors

```ts
new SharedDomEditor(root, {core, toolbar, valuePolicy: policy, onValuePolicy: notices => …});
```

`SharedDomEditor` applies the policy at the same two boundaries as
`RichDomEditor`. Pass the same policy to its toolbar controls.

- **Paste.** Every local paste fragment, including native
  `application/x-breditor-rich+json` and converted Markdown, goes through
  `admitStandardInlineClipboard`. Adjusted values are rewritten and refused
  formats are dropped. Notices are reported after the paste is published.
- **`execute(request)`.** The request is a `SharedDispatch`. Before it is
  queued, `applyStandardInlineValuePolicyToSharedDispatch` admits every
  standard literal it carries. An adjusted value is rewritten and reported. A
  refused one throws `StandardInlineValueRejectedError`, and nothing is
  dispatched. Existing values are exempt only on the range a change acts on:
  - `set_format` acts on its own `{block, offset, length}` range;
  - `replace_text_range` runs act on their own `anchor`/`focus`;
  - `pendingFormatsUpdate` acts on the current caret or selection.

  Text runs inside `nodes`, captions, replacement blocks and pasted cells are
  written at an explicit position, so they have no exemption. Removals
  (`set_format` with `enabled:false`) are never inspected. The exemption
  reader, `standardInlineCarriedValues`, is shared with `RichDomEditor`.

Tests: `packages/breditor-editor/tests/shared_value_policy_dom.test.ts` (jsdom,
recording shared owner).

## Browser tests against the real core

The jsdom tests above use recording stub cores. Two browser specs run the same
policy (the shared fixture's `narrow` record) against the real generated
Rust/Wasm in Chromium, Firefox and WebKit:

- `experiments/rich-browser/value-policy.spec.mjs` (`RichDomEditor`):
  - the TypeScript mirror and the Wasm `richStandardInlineValuePolicyJson` /
    `richStandardInlineValueAdmissionJson` agree on every fixture policy and
    admission case;
  - in the real owner, an `execute` size is clamped and a rejected highlight
    is refused before dispatch;
  - an off-palette color moves to the nearest entry;
  - a value the range already carries is admitted;
  - stored off-policy values load unchanged;
  - Undo, Redo and checkpoint restore are exact;
  - a real copied fragment pasted through a native `paste` event is
    rewritten and loses its rejected value;
  - the policy-bound toolbar offers only configured families, sizes and
    palette colors;
  - a toolbar built without the policy still has its choice clamped.
- `experiments/editor-browser/shared-value-policy.spec.mjs` (installed
  `@breditor/editor`, `openSharedEditor` with `valuePolicy`):
  - the real collaboration core stores the clamped size, and a refused
    highlight dispatches nothing;
  - a peer without the policy applies that highlight and the policy-bound
    replica receives it unfiltered;
  - selective Undo, Redo and a durable reopen are exact.

`openLocalEditor` and `openSharedEditor` pass `valuePolicy` and
`onValuePolicy` to their DOM editors, but their stock toolbars are built
without the policy. Those toolbars can offer a value the policy excludes. The
editor still narrows it when the control runs, and reports it to
`onValuePolicy`. For language 1, a host that wants a toolbar offering only
configured values can return its own from the `toolbar` callback. It builds that
toolbar with `createStandardRichToolbarV1(core, presentation, {valuePolicy})` from
`@breditor/experimental-rich-content`, or with `createStandardSharedToolbarV1`
from `@breditor/collaboration`. The stock toolbars of languages 2 to 6 cannot be
narrowed this way yet.

## Producer interchange

`scripts/check-font-color-producers.mjs` exports one fixture (each family preset,
sizes from 8 to 96 px, text and background colours, and a combined run) and has
real producers open and re-save it. It then imports the result and compares every
property with the original:

| Trip | Result |
| --- | --- |
| Breditor DOCX → Breditor | exact, except monospace (see below) |
| Breditor HTML → Breditor | exact |
| LibreOffice Writer: DOCX → DOCX | exact, except monospace |
| LibreOffice Writer: ODT → DOCX | exact, except monospace and 16 px |
| LibreOffice Writer/Web: HTML → HTML | exact; one size rounds by 1 px |
| Cocoa (`textutil`): HTML → RTF → HTML | sizes and families kept; colours shifted; system font becomes sans |

The script fails on any other difference. The differences it accepts, each
checked:

- **Monospace in DOCX.** The DOCX export writes both the monospace family and
  inline code as Courier New, and DOCX import reads Courier New as inline code.
  The run comes back as inline code.
- **16 px through LibreOffice ODT.** LibreOffice writes 12 pt (16 px) as the
  document default, so the run comes back unformatted. It still renders at the
  editor's 16 px default.
- **Cocoa colours.** Cocoa keeps the exact sRGB colour in its RTF (`\cssrgb`),
  but its HTML writer converts it to device RGB. Each channel stays within 32 of
  the original.
- **Cocoa system font.** Cocoa writes `system-ui` as `'Helvetica Neue'`, which
  imports as the sans-serif preset.

Cocoa also makes its own defaults explicit (Times, 12 px) on every paragraph.
The script reports these as added values; they are not failures.

Run it with LibreOffice installed (`$BREDITOR_SOFFICE` or the macOS app) on
macOS, after building `@breditor/interchange`. The last run is recorded in
`docs/archive/qualification/2026-12-12-highlight-mark-span.json`.

The check led to three changes:

- **Highlight export.** HTML export writes a highlight as `<mark>` around a
  `<span>` with the exact background colour, in both the TypeScript and Rust
  exporters (byte-identical, pinned by the export goldens). LibreOffice's HTML
  import ignores a `<mark>`'s own background but keeps the span's, so
  highlights now survive its HTML round trip. Import reads the pair back as one
  highlight (docs/CLEAR_INLINE_FORMATTING.md, "Highlight").

- **Legacy `<font>`.** HTML import now reads `<font color face size>`, the element
  LibreOffice's HTML writer and mail clients such as Gmail use. The attributes are
  presentational hints, below the element's own `style`. `size` follows HTML's
  legacy rules: 1 to 7, `+n`/`-n` relative to 3, clamped, mapped to `x-small`
  through `xxx-large`.
- **Shared font names.** HTML import now uses the same table of producer font
  names as DOCX import (`src/font_names.ts`). That includes Helvetica Neue,
  Segoe UI, Aptos, Roboto, the Liberation and DejaVu families, Menlo and
  Consolas. In HTML, monospace names stay the monospace preset rather than
  becoming inline code.

## Limitations

- Non-ASCII font names compare exactly. Case folding is ASCII-only, and there
  is no Unicode normalization: an NFD spelling of a name does not match its NFC
  spelling.
- The policy narrows four fixed presets. It cannot add a fifth family or change
  the schema. Each family's `stack` is presentation and import matching only;
  the document still stores the preset integer.
- Stored documents, checkpoints, restored sessions and collaboration updates are
  not filtered. They are already schema-valid native content, and the editor
  keeps rendering their existing values.
- Editor-level enforcement covers `RichDomEditor` and `SharedDomEditor`
  `execute` and local paste. A host that calls the shared core's `dispatch` or
  paste methods directly bypasses it, like a host that calls native paste
  methods on the local core.
- Paste admission rewrites the fragment in TypeScript before the native paste
  command. An untouched fragment keeps its exact bytes (re-serializing would
  reorder integer-like keys, which the core's sorted-key decoder refuses). JSON
  that another parser could read differently from `JSON.parse` (duplicate keys)
  is refused by that same strict decoder, so it never applies unadmitted. A host that calls native paste methods on the core directly, rather
  than through `RichDomEditor`, must call `admitStandardInlineClipboard` itself.
- A grid (table cell) or node selection contributes no exempt values. There,
  only caret formats and explicit `targets` are carried over.
- The TypeScript mirror reads JSON *text* with serde_json's integer rules
  (`10.0`, `1e0` and values outside i64 are `shape`). A plain-object input cannot
  tell `10.0` from `10`, so it accepts both.
- Breditor does not check text/background contrast. Accessible palettes remain
  the host's responsibility.
