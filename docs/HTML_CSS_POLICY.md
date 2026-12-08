# HTML and CSS import policy

`@breditor/interchange` accepts arbitrary HTML and author CSS from clipboards,
files and hosts. It never renders that input. It parses it into an inert tree
(parse5, css-tree), decides what every element and declaration means for the
closed native document, and reports everything it could not keep. This page is
the complete policy. The resource bounds that run before this policy are in the
[package guide](../packages/breditor-interchange/README.md#html-import-limits).

Every outcome is one of three kinds:

- **kept**: the content becomes native structure, text or a closed native format;
- **dropped silently**: the markup draws nothing the native document could show
  (document metadata, producer bookkeeping, initial CSS values);
- **reported**: the content is removed or approximated, and the import result
  carries the loss code with an exact count. Notices never echo source text,
  attribute values or URLs.

## Elements

Every element in the WHATWG HTML element index, and every obsolete element
browsers still parse, has exactly one disposition in
[`html_element_policy.ts`](../packages/breditor-interchange/src/html_element_policy.ts).
`tests/html_element_policy.test.ts` checks the table against an independent
copy of the index and imports each element.

| Disposition | Elements | Result |
| --- | --- | --- |
| mapped | `p`, `h1`–`h6`, `ul`, `ol`, `li`, `pre`, `blockquote`, `hr`, `table` and its parts, `figure`, `details`, `img`, `br`, `wbr`, `a`, `b`, `strong`, `i`, `em`, `u`, `s`, `strike`, `del`, `code`, `sub`, `sup`, `mark`, `small`, `big`, `font`, `abbr`, `ruby`, `rt`, `rp`, `rb`, `rtc` | Dedicated conversion (see [RICH_INTERCHANGE.md](RICH_INTERCHANGE.md)) |
| container | `html`, `head`, `body`, `div`, `section`, `article`, `main`, `header`, `footer`, `hgroup`, `search`, `form`, `center`, `multicol` | A transparent block: its content converts, no notice |
| semantic container | `aside`, `nav`, `address`, `dl`, `fieldset`, `dialog` | Its content converts as blocks; `unsupported-element` |
| paragraph | `dt`, `dd`, `legend`, `summary` and `figcaption` outside their parents, `caption` outside a table | A text block of its own, no notice of its own |
| alias | `menu`, `dir` → `ul`; `listing`, `xmp`, `plaintext` → `pre`; `acronym` → `abbr` | Converted exactly as the named element |
| inline format | `ins` → underline; `cite`, `dfn`, `var` → italic; `kbd`, `samp`, `tt` → code | The browser's default rendering as a native format; the monospace ones report `style-approximation` |
| quotation | `q` | Its quotation marks become text: “…”, and ‘…’ when nested |
| inline text | `span`, `bdi`, `bdo`, `time`, `data`, `output`, `label`, `picture`, `slot`, `nobr`, `menuitem`, `spacer` | Text kept, no notice (attributes are still checked) |
| inline unsupported | `blink`, `marquee`, and every unknown or custom element | Text kept; `unsupported-element` |
| removed | `script`, `noscript`, `template`, `canvas`, `iframe`, `embed`, `object`, `param`, `video`, `audio`, `source`, `track`, `map`, `area`, `svg`, `math`, form controls, `applet`, `frame`, `frameset`, `noframes`, `noembed`, `bgsound`, `keygen`, `isindex` | Dropped with `removed-content` |
| metadata | `meta`, `title`, `base`, `link`, `style`, `basefont`, `nextid` | Dropped silently; a stylesheet `<link>` reports `unsupported-style` (it is never fetched) |

An element that starts a block never merges with neighbouring inline text:
`lead<aside>note</aside>tail` imports as three paragraphs. An unknown element
that holds blocks converts its blocks. Attributes follow the same rule
everywhere: those the conversion interprets are consumed, structural ARIA and
namespace declarations are free, and every other attribute reports
`unsupported-attribute` once.

### CSS `display`

An inline-level text element whose cascaded `display` is `block`, `flex`,
`grid`, `flow-root`, `list-item` or `table` starts a block of its own, as it
does in a browser (`<span style="display:block">` inside a paragraph becomes a
paragraph). Inside a heading, which must stay one block, it becomes its own
line. Replaced and void elements (`img`, `br`) are never promoted. `inline`,
`inline-block`, `inline-flex`, `inline-grid` and `contents` are honored
silently; other values report `unsupported-style`.

### Browser converted spaces

Browser copy code protects a collapsible space at an inline boundary as one
no-break space in its own span: WebKit writes
`<span class="Apple-converted-space">&nbsp;</span>` and Chromium an
attribute-less `<span>&nbsp;</span>` between two nodes. As in both engines' own
paste code, such a lone no-break space is read back as an ordinary space.
Longer runs, styled spans and authored `&nbsp;` stay no-break spaces.

## Author stylesheets

`<style>` elements (and inline `style` attributes) cascade by importance,
specificity and source order. A `<style>` whose `type` is not CSS reports
`unsupported-style`; its `media` attribute is evaluated as below.

### Selectors

Supported: type, universal, class, ID and attribute selectors (`[a]`, `=`,
`~=`, `|=`, `^=`, `$=`, `*=`, with the `i` and `s` flags); the descendant,
child (`>`), next-sibling (`+`) and subsequent-sibling (`~`) combinators, up to
eight compounds; the structural pseudo-classes `:root`, `:empty`,
`:first-child`, `:last-child`, `:only-child`, `:first-of-type`,
`:last-of-type`, `:only-of-type`, `:nth-child(An+B [of S])`,
`:nth-last-child()`, `:nth-of-type()` and `:nth-last-of-type()`; and the
logical `:not()`, `:is()` (`:matches()`, `-webkit-any()`) and `:where()`,
nested at most twice. Specificity follows Selectors Level 4, with `:where()`
contributing none.

Never matched, without a notice: user-action and element-state pseudo-classes
(`:hover`, `:focus`, `:visited`, `:checked`, `:disabled` …) and link states
(`:link`, `:any-link`). Imported content is static, and a native link is drawn
by the destination's own theme, so Word's and LibreOffice's `a:link` colors do
not become explicit text colors. Pseudo-elements that style browser UI
(`::selection`, `::placeholder`, `::-webkit-scrollbar` …) are skipped silently.

Reported (`unsupported-style`, rule dropped): generated content (`::before`,
`::after`), `::first-line`, `::first-letter`, `::marker`, namespace prefixes
and unknown pseudo-classes.

Matching stays bounded by the `selectorMatching` limit: the same total work
bound as before, now also counting sibling and nested-selector checks, refuses
hostile sheets instead of running long.

### At-rules

`@media` rules (and `<style media>`) apply when one query matches the fixed
**reference medium**, a desktop screen as a paste in a desktop browser would
render it:

| Feature | Value |
| --- | --- |
| media type | `screen` (`all` matches; `print`, `speech` and the other types do not) |
| `width` / `device-width` | 1280px |
| `height` / `device-height` | 800px |
| `orientation` | `landscape` |
| `resolution` | 1dppx |
| `color` | 8 bits |
| `hover` / `any-hover`, `pointer` / `any-pointer` | `hover`, `fine` |
| `prefers-color-scheme`, `prefers-reduced-motion`, `prefers-contrast` | `light`, `no-preference`, `no-preference` |

Range syntax (`(400px <= width <= 700px)`), `and`, `or`, `not`, `only` and
query lists work. A query using any other feature cannot be decided and
reports `unsupported-style`. So email and responsive pages import their desktop
layout, and `max-width: 600px` mobile overrides never apply.

`@font-face`, `@page`, `@keyframes`, `@charset`, `@namespace`,
`@font-feature-values`, `@property` and `@view-transition` are skipped
silently: they describe nothing the content keeps, and fonts are never
downloaded. `@import` (never fetched), `@supports`, `@layer`, `@container`,
`@counter-style` and other at-rules report `unsupported-style`.

### Custom properties

Custom properties (`--name`, case-sensitive) cascade and inherit like any
property, and `var(--name, fallback)` is substituted into every declaration,
including shorthands (`font: var(--f)` is expanded after substitution). A
reference to a missing property without a fallback, a reference cycle (even one
with fallbacks), a chain deeper than 16 references and a substituted value over
4 KiB are invalid: the declaration is dropped and reported as `unsupported-style`.

### Declarations

Each cascaded declaration is converted to a closed native format or layout
field, approximated (`style-approximation`), or reported (`unsupported-style`),
as listed in [RICH_INTERCHANGE.md](RICH_INTERCHANGE.md). `background` with
only a color, `none` or `transparent` is that background color. Without a host value
policy, absolute `font-size` keywords (`medium` is 16px) are sizes; under a
[font and color policy](FONT_AND_COLOR_POLICY.md) they stay reported, as that
policy specifies.

Declarations that draw nothing different from initial rendering are dropped
silently, because Chromium and WebKit serialize computed style on every copied
element: `letter-spacing`, `word-spacing` (`normal`/`0`), `text-indent: 0`,
`text-transform: none`, `font-variant-*: normal`, `font-kerning: auto`,
zero margins and paddings, `border: none`, `opacity: 1` and similar initial
values. Properties that only describe interaction, rendering hints or pagination
are also free: `orphans`, `widows`, `caret-color`, `cursor`, `user-select`,
`-webkit-tap-highlight-color`, font smoothing, `overflow-wrap`, `word-break`,
`hyphens`, `box-sizing` and `print-color-adjust`. Any other value of those
properties is ordinary presentation and is reported.

## Captured producer corpus

`packages/breditor-interchange/tests/fixtures/captured/` holds clipboard payloads
captured from real producers, not reconstructed ones.
[`scripts/capture-browser-clipboard-fixtures.mjs`](../scripts/capture-browser-clipboard-fixtures.mjs)
loads `article.html` (headings, a kicker line, nested and started lists, a
quote, a merged captioned table, a figure, a callout, a definition list, code,
Arabic and Japanese text) and records exactly what each producer writes:

- Chromium, Firefox and WebKit: the page is selected, copied with the platform
  shortcut and pasted, and the paste event's `text/html` and `text/plain`
  flavors are stored;
- Cocoa HTML Writer (macOS): AppKit reads the page, saves it as an RTF document
  and writes that document as HTML through `textutil`, the writer behind
  TextEdit's, Notes' and Pages' HTML pasteboard flavor.

Each JSON record names the producer, its version, the platform and the capture
date. `tests/captured_producer_fixtures.test.ts` compares every import with one
outline written from the article itself, listing each producer's own
differences (Firefox copies no author CSS; Chromium and WebKit inline computed
backgrounds; WebKit writes `text-transform` into the text; Cocoa HTML Writer
has no headings, quotes or code blocks). It also checks the exact notices and
that semantic HTML export re-imports unchanged.
`experiments/rich-browser/captured-producer-paste.spec.mjs` runs all four
payloads through real native V4 Wasm admission, a guarded paste, checkpoint
restore and export in Chromium, Firefox and WebKit.

Rerun the capture script after a browser or macOS upgrade, then review the
fixture diff against the expectation test. Captures from Word, Google Docs and
other office suites need those applications and accounts; see
[RICH_INTERCHANGE.md](RICH_INTERCHANGE.md#producer-clipboard-corpus).

## parse5 upgrades

`parseLinearAttributes` (`src/html_tree.ts`) replaces parse5's private
`Tokenizer#_leaveAttrName` to make duplicate-attribute checks linear. Two guards
cover parse5 changes:

1. `tests/parse5_hook_pin.test.ts` fails when the installed parse5 version or
   the SHA-256 of its tokenizer source differs from `tests/parse5_hook_pin.json`,
   or when `package.json` no longer pins that exact version.
2. `tests/parse5_attribute_parity.test.ts` compares the hooked parser with stock
   `parse5.parse` (tree, attribute order and locations, parse errors).

To upgrade parse5: bump the exact version, re-read `_leaveAttrName` and every
caller in the new tokenizer, update the hook if they changed, make the parity
suite pass, and only then record the new version and hash in the pin file.
At runtime the hook still refuses a tokenizer without the expected methods.
