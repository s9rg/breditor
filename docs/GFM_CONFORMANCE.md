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
tagged with it. The 11 `autolink` examples use `{autolinks: true}`. Tables,
strikethrough and task markers are always on in Breditor's dialect. The importer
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

| Reason | Check | Examples | Why |
| --- | --- | --- | --- |
| `nested-strong` | HTML | 398, 426, 434, 435, 436, 473, 474, 475, 477 | markdown-it follows CommonMark 0.31 and nests `<strong>` for runs like `____foo____`; the 0.29-gfm reference collapses them. Bold is one format, so the document is equal. |
| `www-https` | HTML, document | 621–625 | Opt-in autolink literals follow the typed `autolink-v1` rule, which targets `https://www.` for a `www.` literal; the spec uses `http://www.`. |
| `autolink-v1-grammar` | HTML, document | 626, 627 | The literal grammar mirrors the Rust `autolink-v1` rule, so Markdown and typing link the same text. GFM ends a literal at `<` and excludes an entity-like `&name;` suffix. |
| `autolink-v1-schemes` | HTML | 628–631 | `autolink-v1` links only `http(s)://` and `www.` literals, and writes an empty path as `/`. GFM also links `ftp://` and email addresses. The document check passes only because the HTML rules drop the reference `ftp:`/`mailto:` links too. |
| `task-marker-markup` | HTML | 279, 280 | Breditor's own checkbox markup has no space before the item text. The examples are tagged `disabled` in the spec. The document is equal. |
| `table-align-style` | HTML | 199 | markdown-it writes `style="text-align:…"` where the spec writes `align`. Both import as the same alignment. |
| `strike-element` | HTML | 491 | `<s>` instead of `<del>`; both import as the same strikethrough format. |

Every round trip passes.

## Results

| | HTML | Document | Round trip |
| --- | --- | --- | --- |
| Before the tagfilter fix (origin/main) | 647 / 672 | 653 / 672 + 11 vacuous | 661 / 672 + 11 vacuous |
| Now | 648 / 672 | 654 / 672 + 11 vacuous | 661 / 672 + 11 vacuous |

In the document column, failures are the 7 autolink exclusions. The first
version of this harness counted vacuous examples as passes (664 before, 665
now).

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
  predates CommonMark 0.30/0.31 changes (markdown-it 15 follows 0.31), and it has
  no single-tilde strikethrough or footnote examples.
- An unclosed raw `<template>` in a paragraph still drops later blocks. It is
  not in the GFM tagfilter list, so no spec example covers it.
