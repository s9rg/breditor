# GFM conformance harness

`packages/breditor-interchange/tests/gfm_conformance.test.ts` runs every example
of the GitHub Flavored Markdown spec through `@breditor/interchange` Markdown
import and Markdown export. It is an ordinary vitest file, so the package's
`npm test` (and the root `npm test`) runs it. Nothing is downloaded at test time.

## Spec fixture

The spec is vendored unmodified as
`packages/breditor-interchange/tests/fixtures/gfm/spec.txt`:

- version GFM 0.29-gfm (2019-04-06), from cmark-gfm tag `0.29.0.gfm.13`
- 672 examples
- licensed CC-BY-SA 4.0

`tests/fixtures/gfm/NOTICE.md` gives the source, checksum, attribution and
license notice. The fixture is test data only and is not shipped in any package;
the root README's license section names it as the one exception to
MIT/Apache-2.0.

The examples are parsed the way commonmark's `spec_tests.py` does: `→` is a tab,
and `.` separates the Markdown from the HTML. They are numbered 1–672 in file
order, as in the published spec.

## The three checks

Like cmark-gfm's own spec runner, an extension is enabled only for the examples
tagged with it. The 11 `autolink` examples use `{gfm: true}`, GitHub's own
extension behavior (see [GFM mode](#gfm-mode)). Tables, strikethrough and task
markers are always on in Breditor's dialect. The HTML check also reads every
untagged example with `{gfm: true}`, except the CommonMark "Autolinks" section,
whose bare URLs that extension links by design, so GFM mode cannot change any
other reading. The importer
uses the base owner, with no opt-in capability such as footnotes.

**1. HTML (strict).** `markdownHtml()`, the HTML that Markdown import hands to
Breditor's HTML rules, must equal the spec's reference HTML after normalization.
This check sees links, image URLs, raw HTML and element choice before any URL or
schema policy applies, so it is the real Markdown-reading oracle. Normalization
removes only differences in how equivalent HTML is spelled:

- Both sides are parsed by parse5 as a body fragment and serialized again. This
  makes `<hr />` equal `<hr>` and `disabled=""` equal `disabled`, and closes
  unclosed elements the same way on both sides.
- Attributes are sorted.
- Outside `<pre>`, whitespace runs become one space.
- Whitespace next to a block-level tag is dropped (the commonmark runner's
  normalization).

**2. Document.** `importMarkdown(markdown)` must admit the same native document,
with the same clipboard kind, as `importHtml(reference HTML)`. Generated ids are
renumbered before comparing.

This check is weaker than it looks. Both sides pass the same HTML rules, and
those rules drop raw HTML, relative and other unsafe URLs (`safeUrl`), and
anything else the schema cannot hold. Many link and image examples therefore
compare only text and formatting here, and the HTML check is what covers them.

An example is **vacuous** when both sides give an empty document or the same
error, for example a lone raw `<div>` or a link reference definition (11
examples). A vacuous example compared nothing, so it is reported separately and
not counted as a pass.

**3. Round trip.** For each example whose import is a nonempty document, the
document is exported with `exportMarkdown`, the result is imported again with
autolink literals on, and the two document trees must be equal. An example whose
import is empty or failed is vacuous for this check.

The clipboard kind is not compared: Markdown cannot say "inline fragment", so an
inline (`text`) import becomes a paragraph (`flow`) on reimport. Export already
reports that as `block-structure`.

## Exclusions and pinned vacuous sets

`packages/breditor-interchange/tests/gfm_conformance.exclusions.json` has two
parts:

- `failing`: for each check, every example expected to fail, by number, with a
  key into `reasons`.
- `vacuous`: for each check, the exact list of vacuous examples.

The test fails when:

- an example that is not listed fails (a regression);
- a listed example passes (the list is stale, so remove it);
- the vacuous set changes, for instance when an example whose import was
  nonempty now imports to nothing on both sides;
- an entry names a reason that does not exist, or the placeholder
  `unclassified`.

To refresh the lists after an intended change, run:

```sh
cd packages/breditor-interchange
GFM_CONFORMANCE_UPDATE=1 npx vitest run tests/gfm_conformance.test.ts
```

It keeps the reasons of examples that still fail, drops passing ones, rewrites
the vacuous sets and marks new failures `unclassified`. The test keeps failing
until each new failure gets a real reason. `GFM_CONFORMANCE_REPORT=<file>` writes
a per-section Markdown report.

### Current exclusions

None. Every example passes all three checks; only the 11 vacuous examples
(link reference definitions and lone raw HTML blocks) compare nothing.

## Results

| | HTML | Document | Round trip |
| --- | --- | --- | --- |
| Before the tagfilter fix | 647 / 672 | 653 / 672 + 11 vacuous | 661 / 672 + 11 vacuous |
| After the tagfilter fix | 648 / 672 | 654 / 672 + 11 vacuous | 661 / 672 + 11 vacuous |
| Now | 672 / 672 | 661 / 672 + 11 vacuous | 661 / 672 + 11 vacuous |

The earlier 24 HTML and 7 document failures were closed by:

- **0.29-gfm spellings**, which do not change any imported document: column
  alignment as `align="…"` instead of `style`, `<del>` instead of `<s>`, a space
  after a task item's checkbox, and one `<strong>` where markdown-it (following
  CommonMark 0.31) nests `<strong>` directly inside `<strong>`
  (`____foo____`). A `<strong>` inside `<em>` inside `<strong>` stays nested, as
  in 0.29.
- **GFM mode** for the autolink examples (below).

## GFM mode

`importMarkdown(source, {gfm: true})` (contract name
`interchangeContractV1.markdownGfm`, `"opt-in-gfm-0.29-extensions"`) reads
GitHub's own GFM extensions instead of Breditor's conservative versions:

- **Extended autolinks** exactly as spec section 6.9 and cmark-gfm define them
  (`src/gfm_autolink.ts`): `www.` literals target `http://www.…`; `http://`,
  `https://` and `ftp://` literals keep their text as the target with no path
  repair; email addresses target `mailto:…`. A link starts at the start of the
  text or after whitespace, `*`, `_`, `~` or `(`, needs a valid domain (at
  least one period, no `_` in the last two segments), ends at whitespace or `<`,
  and drops trailing `?!.,:*_~`, an unbalanced `)` and an entity-like `&name;`.
- **Single-tilde strikethrough** (`~text~`) beside `~~text~~`, as cmark-gfm and
  github.com accept it. A lone tilde opens when left-flanking and closes when
  right-flanking under CommonMark's flanking rules, and pairs with the nearest
  opener at the same nesting depth; an escaped `\~` is never a delimiter.

Every target still passes the one HTML link policy, so `ftp:` links, and
`mailto:` links for owners before rich language V5, are refused with
`unsafe-link`. `gfm` takes precedence over `autolinks`. Without the option the
version-one dialect is unchanged: `autolinks: true` keeps the typed
`autolink-v1` grammar (`https://www.`, empty-path repair), and single tildes
stay literal. `tests/markdown_gfm.test.ts` covers the grammar, policy and
option.

## The tagfilter fix

The one failure fixed was a real bug, found by example 652 (Disallowed Raw HTML):
Markdown import did not apply the GFM tagfilter.

- An unclosed `<style>`, `<title>`, `<script>`, `<textarea>` or `<iframe>` in a
  paragraph made the HTML parser read past its Markdown block. That silently
  dropped every later block.
- `<xmp>`, `<noembed>`, `<noframes>` and `<plaintext>` turned the following
  markup into literal `</p> <p>` text.

Import now writes the `<` of those nine tags as `&lt;` in raw HTML (inline, HTML
blocks and footnote definitions), as GFM does, so they read as literal text.
This includes `<script>`/`<style>` inside other HTML blocks such as a `<div>`,
which now show as text, as on GitHub.

CommonMark's own raw `<script>`, `<style>` and `<textarea>` HTML blocks
(start condition 1) are handled differently:

- They keep their opening element, so their content is still dropped with a
  notice.
- Anything after that element's own close tag (text after `</script>` on the
  closing line, say) is filtered.
- If the Markdown block ends before the element's own close tag, the element is
  closed at the end of that block. This happens when another raw close tag such
  as `</style>` ends the block, or when a list item ends.

Focused tests are in `tests/markdown_tagfilter.test.ts`.

## Known gaps

- The vendored spec is 0.29-gfm, the latest GFM spec cmark-gfm publishes. It
  predates CommonMark 0.30/0.31 changes (markdown-it 15 follows 0.31) and has no
  single-tilde strikethrough or footnote examples; `tests/markdown_gfm.test.ts`
  and `tests/footnote.test.ts` cover those.

## Raw `<template>`

An unclosed raw `<template>` (in an HTML block or inline in a paragraph) would
hold every later Markdown block as inert template content, which the HTML rules
drop. Like an open raw-text element, it is now closed where its Markdown block
ends, so later blocks import.
