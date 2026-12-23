# Editing aids: show blocks, invisible characters, focused block, minimap

Opt-in, presentation-only aids for local and shared rich editors. They answer
"what block am I in?" and "is that a space, a no-break space or a line break?"
without changing anything a document, a peer or a screen reader sees. An
optional content minimap gives a scaled overview of the whole editor with a
draggable viewport indicator.

Comparable features: CKEditor 5's
[Show blocks](https://ckeditor.com/docs/ckeditor5/latest/features/show-blocks.html)
(outline and name each block) and Tiptap's
[Invisible characters](https://tiptap.dev/docs/editor/extensions/functionality/invisiblecharacters)
(spaces, hard breaks and paragraph ends, toggle command, configurable
characters) and Focus extension (a class on the focused node), and CKEditor 5's
[Minimap](https://ckeditor.com/docs/ckeditor5/latest/features/minimap.html)
(a scaled preview of the document in a sidebar with a draggable viewport). Breditor's
version covers widgets that CKEditor's does not (tables, images, page breaks,
collapsible sections) and draws no decoration inside the document DOM.

## Use

```js
import {mountEditingAids, mountEditingAidsControls} from '@breditor/editor';
// or '@breditor/editor/collaboration', or mountRichEditingAids from
// '@breditor/experimental-rich-content'.

const aids = mountEditingAids(editor, {showBlocks: false, invisibles: false, focus: true});
const controls = mountEditingAidsControls(editor.toolbar, aids);

aids.toggleShowBlocks();      // or setShowBlocks(true)
aids.setInvisibles(true);     // or toggleInvisibles()
aids.state();                 // {showBlocks, invisibles, focus, minimap, disposed}
aids.subscribe(() => {/* state changed */});

// Optional minimap in a host sidebar outside the editor (give it a size).
const withMap = mountEditingAids(editor, {minimap: {container: sidebar}});
withMap.toggleMinimap();      // or setMinimap(true)

controls.dispose();           // removes only the two buttons
aids.dispose();               // removes the layer, stylesheet, listeners and focus attribute
```

The host is any object with an editor `surface` and optional `uiLocale()`: local
`RichDomEditor`, shared DOM editors, and the managed local and shared SDK
editors. A bare surface element also works. One mount per surface.

| Option | Default | Meaning |
| --- | --- | --- |
| `showBlocks`, `invisibles`, `focus` | `false` | Initial state of each aid. |
| `kinds` | all | Invisible-character kinds: `space`, `nbsp`, `tab`, `hardBreak`, `softBreak`, `zeroWidth`, `softHyphen`, `blockEnd`. |
| `glyphs` | `· ° → ↵ ↲ ¦ ¬ ¶` | Replacement glyph per kind; one to four printable characters. |
| `shortcuts` | `true` | Ctrl/Cmd+Alt+Shift+B toggles show blocks, Ctrl/Cmd+Alt+Shift+P invisible characters, while the surface has focus. |
| `ui` | host `uiLocale()` | Catalog for block labels. |
| `injectStyles`, `nonce` | `true`, none | Default stylesheet; hosts may style the classes below instead. |
| `maxMarkers` | 8192 (max 65536) | Elements painted per frame. |
| `onChange` | none | Called with the new state. |
| `minimap` | none | `{container, scroller?, maxBlocks?, visible?}`: mount the content minimap (below). |

Malformed options throw before anything is mounted.

`mountEditingAidsControls(host, aids)` appends a `role="group"` of two toggle
buttons (`aria-pressed`, `aria-keyshortcuts`, catalog labels and chrome
`dir`/`lang`) to a host outside the editable surface, for example the editor's
own toolbar. Buttons keep focus in the editor on pointer down.

The toggles are commands in the presentation sense only: `setShowBlocks`,
`toggleShowBlocks`, `setInvisibles` and `toggleInvisibles` on the returned
object, the two buttons and the two chords all change the same per-viewer state,
and none of them is an editor command. While `shortcuts` is on, the two chords
are registered with the shortcut help registry (`ui:aids-show-blocks` and
`ui:aids-invisibles` in the `interface` group, labelled `aidsShowBlocks` and
`aidsInvisibles`), so a mounted shortcut help dialog lists them in the editor's
language; `dispose()` removes them.

## What is painted

**Show blocks** draws a dashed box over every rendered block
(`[data-rich-block]`) and a small label at its top end corner (top start corner
for right-to-left blocks). The labels come from the UI catalog: Paragraph,
Heading *n*, Bulleted/Numbered/Task list, List item, Task, Quote, Code block,
Table, Caption (table and image captions), Image, Horizontal line, Collapsible
section, Section summary, Page break and a generic Block. Keys are `aid*`
(`aidBlockParagraph`, `aidBlockHeading` with `{level}`, …) plus `aidsLabel`,
`aidsShowBlocks` and `aidsInvisibles`, in a separate block
(`ui_locale_editing_aids.ts`) merged into `RichUiStrings`.

**Invisible characters** marks, inside text blocks (`[data-rich-text]`):

| Kind | Character | Glyph |
| --- | --- | --- |
| `space` | U+0020 | `·` centered on the space |
| `nbsp` | U+00A0, U+202F | `°` (distinct color) |
| `tab` | U+0009, where the document contains one | `→` |
| `hardBreak` | U+000A (Shift+Enter) | `↵` at the end of the broken line |
| `softBreak` | U+2028 line separator, U+2029 paragraph separator (pasted text keeps them; browsers break the line there) | `↲` at the end of the broken line |
| `zeroWidth` | U+200B zero-width space, U+200C ZWNJ, U+200D ZWJ, U+2060 word joiner, U+FEFF | `¦` (distinct color), a narrow glyph centered on the character's position |
| `softHyphen` | U+00AD | `¬` (distinct color), centered on the position, or over the hyphen where the line breaks there |
| `blockEnd` | end of each text block | `¶` after the last character; on the empty last line after a trailing hard break; at the start of an empty block |

A ZWJ inside an emoji sequence (after an emoji, a skin-tone modifier or VS16,
for example 👩‍💻) renders as one glyph and is not marked; a ZWJ or ZWNJ
between letters is. `richInvisibleKindAt(text, index)` exposes the same
classification for custom painters. Automatic line wraps are not characters
and are not marked. Text inside non-editable atoms (mention chips) is not
marked. Glyph painting is suspended during IME composition and resumes at
`compositionend`.

**Colors and contrast.** The default palette meets WCAG contrast against the
background behind the decorations: labels 4.5:1 (text), glyphs and outlines
3:1 (non-text graphics). Each paint reads the surface's own background (the
nearest mostly opaque `background-color` from the surface up, else a dark
root `color-scheme`) and sets `data-aid-scheme="light"` or `"dark"` on the
layer, which switches to a light-on-dark palette; a host dark theme that darkens
the surface therefore needs no extra configuration. Backgrounds are read in
every computed form browsers report: `rgb()`, `hsl()`, `hwb()`, `lab()`,
`lch()`, `oklab()`, `oklch()` (Tailwind v4 themes) and `color()` in each
predefined space; anything else (an unresolved `color-mix()`) is resolved
through a 2D canvas when one is available. The scheme is re-evaluated when an
ancestor of the surface changes an attribute (a theme class, `data-theme` or
inline style) and when `prefers-color-scheme` changes; a theme applied only by
swapping stylesheets needs `aids.refresh()`. Hosts can retune either
palette with custom properties (`--breditor-aid-ink`, `--breditor-aid-special-ink`,
`--breditor-aid-outline`, `--breditor-aid-label-ink`,
`--breditor-aid-label-background`, and the same names with `-dark-` after
`aid`, for example `--breditor-aid-dark-ink`). Under `forced-colors: active`
the layer uses system colors. A block with its own background that differs
from the surface's (a light code block on a dark surface) is not detected
separately.

**Minimap** (`minimap: {container}`) appends one `aria-hidden` root
(`[data-breditor-minimap]`, filling the container) to a host element outside
the editable surface; give the container a width and height, for example a
sticky sidebar. It paints one empty box per rendered block
(`.breditor-minimap-block` with `data-minimap-kind` = `text`, `heading`,
`container`, `table`, `image`, `rule` or `atom`) scaled to the container
width, plus a viewport indicator (`.breditor-minimap-viewport`, with
`data-view-top` and `data-view-bottom` in surface pixels) for the visible part
of the editor.

Scaling by width keeps a long document legible instead of shrinking it to fit
the container height. When the scaled document is taller than the container,
the overview scrolls with the editor: it is offset in proportion to the
editor's scroll position (`data-minimap-offset` on the root, in container
pixels), so its top meets the container top at the start of the document and
its bottom meets the container bottom at the end. The scale is capped so the
indicator is at most half the container height; a document shorter than two
editor viewports is therefore fitted whole.

| Minimap option | Default | Meaning |
| --- | --- | --- |
| `container` | required | Host element outside the surface; malformed or inside the surface throws. |
| `scroller` | auto | Scroll container to follow and drive. It must contain the surface. By default, the minimap uses the surface, its nearest scrollable ancestor, or the page. Passing `document.body` or `document.documentElement` selects the browser's page scrolling element. |
| `maxBlocks` | 4096 (max 65536) | Block boxes painted per rebuild. |
| `visible` | `true` | Initial visibility; `setMinimap` / `toggleMinimap` change it. |

The overview is not a clone: it copies no text, element ids, attributes,
contenteditable regions, images or focusable elements from the document, so
nothing in it can clash with document ids, be selected, be found by search, or
be read twice by a screen reader. DOM changes (local typing, peer frames,
resizes) rebuild it at most once per 100 ms on an animation frame; scrolling
only moves the indicator (and the overview offset). A primary-button press
outside the indicator centers the viewport on the content under the pointer;
dragging (also from inside the indicator) scrolls continuously, with pointer
capture, and keeps the indicator at the same distance from the pointer while
the overview scrolls beneath it. The press is default-prevented, so focus,
the caret and the selection stay in the editor.

A drag ends on release, cancel, loss of pointer capture, hiding and disposal,
and when its pointer moves over the minimap with no button held. While the
dragging pointer holds capture, a press from another pointer is ignored. A
drag without capture (the browser refused it) can miss its release outside the
minimap; the next press, from any pointer, ends that stale drag and starts a
new one.

The minimap is pointer-only and deliberately not focusable: everything it does
is available from the keyboard already, because moving the caret
(arrows, Page Up/Down, Ctrl/Cmd+Home/End) scrolls the same container, and a
scrollable container is itself keyboard-scrollable. Adding a focus stop would
duplicate that and add an unlabeled control to the tab order.

**Focus** (`focus: true`) sets `data-breditor-focused` on the innermost block
holding the selection focus, following the caret and re-applied after every
render. It is the only aid that touches the editable DOM, and only with an
attribute, never text. The default style is an inset left bar; hosts may
restyle `[data-breditor-focused]`.

Classes: `[data-breditor-minimap]` (minimap root, `data-dragging` while dragging),
`.breditor-minimap-content`, `.breditor-minimap-block`, `.breditor-minimap-viewport`;
`[data-breditor-editing-aids]` (layer, carries `data-aid-scheme`, `data-show-blocks` and
`data-invisibles`), `.breditor-aid-block` (`data-aid-block`),
`.breditor-aid-label` (`data-aid-label`, `data-aid-side`), `.breditor-aid-char`
(`data-aid-kind`).

## Presentation-only guarantees

- The layer is a `position:fixed`, `pointer-events:none`, `aria-hidden` element
  outside the editable surface (in the fullscreen element while the editor is
  fullscreen), measured from transient DOM ranges, as the search and
  language-check overlays are. Clicks pass through to the text below.
- No text node, wrapper, pseudo-element or style is added inside editable text,
  so model offsets, caret movement, selection painting, IME, `Range.toString`,
  Copy/Cut, search, the accessibility tree and the trailing-break anchor are the
  same with the aids on and off.
- Toggling never reaches the Rust owner: no command, publication, revision,
  frame or Undo step. The shortcuts are captured before the editor's key
  handler, so they do not close a typing group. In a shared room the aids are
  per viewer and never replicated.
- Static rendering (`renderStaticDocument`), interchange, print and export are
  untouched; the layer, the minimap and the focus style are hidden under
  `@media print`.
- Screen readers never read a label or glyph: the layer is `aria-hidden`, has no
  roles and no focusable element, and the page's accessibility tree is the same
  with the aids on and off apart from the two toggle buttons' pressed state.
  axe-core reports no violation with the aids on that it does not report with
  them off.
- The minimap only reads block boxes and writes the scroll container's
  `scrollTop`. It never reaches the owner, the selection or focus, and is per
  viewer in shared rooms. `dispose()` removes its root and listeners and leaves
  the host container as it was.
- Only blocks intersecting the visible surface are painted. Scrolling, resizing,
  DOM changes (including remote shared edits) and fullscreen changes repaint on
  the next animation frame. Each paint is bounded by `maxMarkers` and a fixed
  per-paint character scan budget. Ordinary characters in visible runs count
  toward the scan limit too. Paragraph-end-only painting skips the scan.

## Document title

The title field is document structure, so it lives in rich language V6
(`breditor/document-title`, [RICH_LANGUAGE_V6.md §13](RICH_LANGUAGE_V6.md)):
one optional plain-text title before the body, with its own Enter, Backspace,
Delete and paste rules, and HTML, DOCX and page-title output. This aid only
concerns how editors present it:

- The title renders as `h1[data-document-title]`. It carries
  `aria-roledescription` from the UI string `documentTitleRole` ("Document
  title"), so assistive technology tells it apart from a body level-1 heading.
  It stays a level-1 heading for heading navigation, but screen readers that
  honour role descriptions speak "Document title" in place of "heading", so the
  level may not be announced for the title; body headings are unchanged.
- An empty title shows the localized `documentTitlePlaceholder` as CSS
  generated content and also gets it as its `aria-label`, because generated
  content is not a reliable accessible name. Typing removes the label, so the
  title is named by its text again.
- Arrow keys move between the title and the body in reading order; Enter in the
  title moves to the body start without splitting, and Backspace at the body
  start returns to the title end without merging.
- Clearing the title is one Undo step, and a checkpoint reopens the empty title
  (with its placeholder) or the restored text exactly.

`experiments/rich-browser/document-title-field.spec.mjs` checks these in
Chromium, Firefox and WebKit over the real V6 owner. Shared editors render the
title with the same module, so they get the same attributes, but no shared
browser test asserts them; `experiments/shared-browser/v6-document-title.spec.mjs`
covers shared title editing.

## Not included

- **A faithful content preview in the minimap** (CKEditor renders a second,
  scaled copy of the editable DOM): Breditor's minimap draws block boxes only,
  so the overview shows the document's shape (headings, paragraphs, lists,
  tables, images, rules) rather than miniature text. Cloning would duplicate
  ids, text and media and would need a second render path to stay inert.
- Horizontal minimap scrolling; the indicator follows vertical scroll only.
- Custom character builders with arbitrary predicates (Tiptap); the kinds and
  glyphs here are a closed, validated set.
- Marks at automatic (wrap) line breaks, and other format or control
  characters (bidi controls, variation selectors) beyond the kinds above.

## Tests

- `packages/breditor-editor/tests/editing_aids.test.ts` (vitest, 14): toggling
  never calls the owner, closes no typing group and leaves the editable DOM,
  view, undo depth and Copy unchanged; labels for every block kind and an
  Arabic catalog; marker kinds, configurable kinds/glyphs, composition and
  limits; zero-width characters, soft hyphens and line/paragraph separators
  (with emoji ZWJ sequences left alone and zero-advance glyphs centered);
  light/dark palette selection from the surface background and the palette's
  custom properties; the two chords in the shortcut help registry (localized,
  released on disposal, absent with `shortcuts: false`);
  option validation; captured shortcuts; toolbar buttons; the focus
  attribute; the minimap's option validation, block boxes and scaling,
  width scaling with the scrolling overview of a long document and a drag that
  keeps the indicator under the pointer, stale-drag recovery (a new press or a
  buttonless move ends it; a captured drag ignores other pointers),
  `aria-hidden` root without text, ids or focus stops, press and drag
  scrolling (including grabbing the indicator), throttled rebuild after DOM
  changes, hiding, `maxBlocks` and disposal, with no owner call, editable DOM,
  view or Copy change.
- `experiments/rich-browser/editing-aids.spec.mjs` (Chromium, Firefox, WebKit;
  17 each) over the real Wasm V4 owner. Byte-for-byte proof: one session of
  real typing (plus, in Chromium, a real IME composition through the DevTools
  protocol), a pasted run of every invisible kind, Shift+Enter, Enter,
  Backspace and a selection replacement, run once with the aids off and once
  with all three on, yields identical document JSON, selection, undo depth,
  surface HTML and text, `Range.toString` and native selection text, native
  find results for spaces, NBSP, ZWSP, soft hyphen, line separator, tab, the IME
  text and an emoji sequence, writing counts, Copy flavors,
  `renderStaticDocument`, interchange HTML and Markdown export of the whole
  document, and Undo/Redo results. Zero-width, soft-hyphen and separator glyphs
  sit on their characters without changing the document, surface or history.
  Accessibility: axe-core (`experiments/axe-builder.mjs`) reports the same violations
  with show blocks, invisible characters and focus on as with them off, the
  page's ARIA snapshot is identical apart from the buttons' pressed state, and
  the layer has no roles or focusable elements. Contrast: in an emulated light
  and dark color scheme (a host dark theme on the surface) every painted label
  measures at least 4.5:1 against its own background and every glyph and
  outline at least 3:1 against the background behind it, the layer picks the
  matching palette, and axe reports no new violation. Also: box and label
  geometry for every block
  kind, glyph placement on spaces, no-break spaces and paragraph ends, clicks
  through labels, identical caret/selection traces, documents, undo depth and
  Undo results for one scripted keyboard session with the aids off and fully
  on, identical Copy flavors, shortcuts and toggles not being edits, the focus
  attribute, and visible-only painting with repaint on scroll. Minimap: the
  scripted keyboard session, Copy flavors, editable DOM, undo depth and
  `renderStaticDocument` output are identical with and without it; an empty
  accessibility snapshot; the indicator follows page scrolling; click and drag
  scroll the page while focus, selection, document and history stay the same;
  Enter adds a box; a scrolling surface is detected and driven; a drag ends on
  capture loss and hiding; a stale uncaptured drag yields to the next pen press
  and ends on a buttonless move while a captured drag ignores another pointer;
  a 12000px document is scaled to the minimap width, its overview scrolls so
  its ends meet the minimap's, and a drag keeps the indicator under the
  pointer.
- `experiments/shared-browser/editing-aids.spec.mjs` (Chromium, Firefox,
  WebKit; 4 each) over two real shared V4 writers: toggling on one writer
  produces no frame, revision or history change and leaves the peer's DOM
  byte-identical; typing with the aids on converges; the aided overlay repaints
  for peer edits; shortcuts and Undo in the shared surface; a minimap on one
  writer scrolls that page without any frame, revision, history or peer DOM
  change, is not rendered into either surface, and gains a box when a peer
  splits a paragraph; zero-width, soft-hyphen and separator characters typed by
  a peer are marked on the aided writer with no frame, revision, history or
  peer DOM change, axe-core reports no new violation and the ARIA snapshot is
  unchanged apart from the toggles' pressed state.
