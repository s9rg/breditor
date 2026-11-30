# GFM conformance harness

`packages/breditor-interchange/tests/gfm_conformance.test.ts` runs every example
of the GitHub Flavored Markdown spec through `@breditor/interchange` Markdown
import and Markdown export. It is an ordinary vitest file, so the package's
`npm test` (and the root `npm test`) runs it; nothing is downloaded at test time.

## Spec fixture

The spec is vendored unmodified as
`packages/breditor-interchange/tests/fixtures/gfm/spec.txt`: GFM 0.29-gfm
(2019-04-06) from cmark-gfm tag `0.29.0.gfm.13`, 672 examples. It is licensed
CC-BY-SA 4.0; source, checksum, attribution and the license notice are in
`tests/fixtures/gfm/NOTICE.md`. The fixture is test data only and is not
shipped in any package. The examples are parsed the way commonmark's
`spec_tests.py` does (`→` is a tab, `.` separates the Markdown from the HTML),
and numbered 1–672 in file order, as in the published spec.

## What is checked

**Import.** `importMarkdown(markdown)` must admit the same native document, with
the same clipboard kind, as `importHtml(reference HTML)` of the spec's expected
output. Generated block, row and column ids are renumbered in order of
appearance before comparing; a failed import compares as its error code.

Both sides pass through the same HTML importer, so the check measures how
Breditor *reads Markdown*, at the level of the documents Breditor can hold:

- Raw HTML the schema cannot model (HTML blocks, `<div>`, comments, processing
  instructions, `<script>`) is dropped the same way on both sides. Those
  examples pass when Markdown parsing put the same content in and around them.
- Examples that import to nothing on both sides (only a link reference
  definition, only a raw `<div>`) agree and pass.
- Differences the schema cannot see (nested `<strong>` versus one `<strong>`, a
  void tag written `<hr>` or `<hr />`) do not count. A separate raw comparison
  of markdown-it's HTML with the reference HTML, ignoring only those two, found
  no other differences for the core (non-extension) examples.

Like cmark-gfm's own spec runner, an extension is enabled only for the examples
tagged with it: the 11 `autolink` examples use `{autolinks: true}`. Tables,
strikethrough and task markers are always on in Breditor's dialect (the two task
list examples are tagged `disabled` in the spec, and pass anyway). The importer
uses the base owner: no opt-in capability such as footnotes.

**Round trip.** For each example whose import is a nonempty document, the
document is exported with `exportMarkdown`, the result is imported again with
autolink literals on, and the two document trees must be equal. The clipboard
kind is not compared: Markdown cannot say "inline fragment", so an inline
(`text`) import becomes a paragraph (`flow`) on reimport, which export already
reports as `block-structure`.

## Exclusions

`packages/breditor-interchange/tests/gfm_conformance.exclusions.json` lists every
example expected to fail, by example number, separately for `import` and
`roundTrip`. Each entry names a key in `reasons`, which explains the divergence.
The test fails when:

- an example that is not listed fails (a regression), or
- a listed example passes (the list is stale: remove it), or
- an entry names a reason that does not exist, or the placeholder
  `unclassified`.

To refresh the list after an intended change, run

```sh
cd packages/breditor-interchange
GFM_CONFORMANCE_UPDATE=1 npx vitest run tests/gfm_conformance.test.ts
```

It keeps the reasons of examples still failing, drops passing ones and marks new
failures `unclassified`, which keeps the test failing until each gets a real
reason. `GFM_CONFORMANCE_REPORT=<file>` writes a per-section Markdown report.

Current exclusions (import only; every round trip passes):

| Reason | Examples | Why |
| --- | --- | --- |
| `www-https` | 621–625 | Opt-in autolink literals follow the typed `autolink-v1` rule, which targets `https://www.` for a `www.` literal; the spec uses `http://www.`. |
| `autolink-v1-grammar` | 626, 627 | The literal grammar mirrors the Rust `autolink-v1` rule, so Markdown and typing link the same text. GFM ends a literal at `<` and excludes an entity-like `&name;` suffix. |

## Results

| | Import | Round trip |
| --- | --- | --- |
| Before the tagfilter fix | 664 / 672 | 661 / 661 |
| Now | 665 / 672 | 661 / 661 |

The one failure fixed was a real bug found by example 652 (Disallowed Raw HTML):
Markdown import did not apply the GFM tagfilter. An unclosed `<style>`, `<title>`,
`<script>`, `<textarea>` or `<iframe>` in a paragraph made the HTML parser read
past its Markdown block, silently dropping every later block. `<xmp>`, `<noembed>`,
`<noframes>` and `<plaintext>` turned the following markup into literal `</p> <p>`
text. Import now writes the `<` of those nine tags as `&lt;` in raw HTML (inline,
HTML blocks and footnote definitions), as GFM does, so they read as text. The
exception is CommonMark's own raw `<script>`, `<style>` and `<textarea>` blocks:
they end at their matching close tag, and their content is still dropped with a
notice. Focused tests: `tests/markdown_tagfilter.test.ts`.

## Known gaps

- The vendored spec is 0.29-gfm, the latest GFM spec cmark-gfm publishes. It
  predates CommonMark 0.30/0.31 changes (markdown-it 15 follows 0.31), and it has
  no single-tilde strikethrough or footnote examples.
- Email and `ftp:` autolink literals (examples 628–631) pass only because the
  reference HTML's `mailto:`/`ftp:` links are themselves dropped as unsafe by
  the HTML importer: Breditor has no link to compare.
- An unclosed raw `<template>` in a paragraph still drops later blocks; it is
  not in the GFM tagfilter list, so no spec example covers it.
