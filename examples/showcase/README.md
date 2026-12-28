# Breditor showcase

A one-page demo of the Breditor rich-text editor, built only on the public
`@breditor/editor` API, the way an app would use it.

```sh
npm install
npm run demo            # builds the SDK (incl. Wasm), then starts this page in Vite
npm run demo:reference  # the older React example page
```

`npm run build:showcase` type-checks and builds it. The smoke test lives in
`tests/framework-examples` (`npm run test:examples:frameworks`, tag
`@showcase`) and runs in Chromium, Firefox and WebKit.

## Publish it on GitHub Pages

The page is static: it needs no server, and edits stay in the visitor's
browser. The [Demo site workflow](../../.github/workflows/pages.yml) builds it
for `/<repository>/` and publishes it. It runs only by hand, from `main`, and
needs Pages turned on once with GitHub Actions as the source:

```sh
gh workflow run pages.yml --ref main
```

## What it shows

- A sticky, borderless one-row toolbar. Undo and Redo come first, then text
  style, marks, lists, link, image, table and insert menus. The SDK's
  `groupWhenFull` layout moves extra items into "Show more items" instead of
  wrapping. Tooltips show each shortcut (⌘ on Apple, Ctrl elsewhere).
- A selection bubble, a slash menu with descriptions, `@` mentions, a block
  handle, and a right-click menu. `Alt+0` opens the shortcut help.
- Swatch colour pickers for text colour and highlight, and image upload (also
  drag and drop or paste, stored in IndexedDB on this device). Code blocks get
  syntax highlighting.
- A sample document that tells visitors what to try. It only claims features
  that this page actually has.
- Light and dark themes. The page follows the system setting, and the header
  toggle overrides it; the choice is saved in `localStorage`.
- Edits are saved on this device, and **Restore** brings the sample back. It
  asks you to click twice.

## Why vanilla TypeScript

The SDK is imperative: `openLocalEditor` and the `mount*` helpers each own
their own DOM. The page around the editor is static, so React would add a
dependency and bundle size and do no real work here. `examples/react-sdk`
already shows the React bindings.

## Design rules

- Tokens are CSS custom properties in `src/styles.css`. Every colour is a
  `light-dark()` pair. One accent colour, a 4 px spacing scale, and one shadow
  shared by every floating surface.
- System font stacks only. Icons are an in-house 20 px stroke set
  (`src/icons.ts`, 1.5 px strokes) painted with CSS masks. No third-party
  icons, fonts or UI libraries.
- Visible focus rings, AA text contrast, `prefers-reduced-motion` and
  `forced-colors` support. Every icon button keeps its text label as its
  accessible name.

## SDK follow-ups (after rc.1)

This page works around these gaps from the outside. Each one should become an
SDK option or default after rc.1:

1. **Block drag for local editors.** `mountRichBlockDrag` needs a
   `RichDomEditor`, which `openLocalEditor` does not expose. The "handle" here
   is the block-toolbar button restyled as a grip, so it has no drag.
2. **Theme tokens and dark mode.** The injected styles use fixed hex colours.
   Overrides need extra specificity (`#editor …`). The slash and mention menus
   set inline styles, so restyling them needs `!important`.
3. **Icon slot.** Toolbar controls render text only. This page hides the label
   with `font-size: 0` and draws a mask icon by control id.
4. **Tooltips and `aria-keyshortcuts`.** Toolbar buttons expose neither, so
   the shortcut table in `src/tooltips.ts` repeats the SDK bindings.
5. **Popover forms.** Field forms such as Link are inline `<details>` panels.
   They open as popovers here through `::details-content` styling. Browsers
   without it show them inline.
6. **Hiding admitted controls.** An admitted control that the layout does not
   list is appended to the row, and so lands in "Show more items" with its raw
   inline form. This page therefore admits only the controls it lays out (the
   slash menu keeps the full list). A layout option to keep a control out of
   the toolbar while the bubble, block and context menus still use it would
   remove the workaround. For the same reason the context menu here has no
   "Delete selected node".
7. **Heading levels.** The only stock heading control sets H2. H1 and H3 are
   custom controls here.
8. **Comments, suggestions and presence** exist only in shared sessions, so
   this local page leaves them out and says so in the sample document.
9. **Styling traps found while building this page.**
   - The document JSON is canonical: property maps must list their keys in
     sorted order, or Rust rejects the whole document with a bare
     `breditor_rich.document_rejected`. A hint in the error (or in
     docs/RICH_LANGUAGE_V4.md) would have saved a long bisect.
   - The SDK styles an open `details.breditor-inline-control` with
     `flex: 1 1 100%` and popup buttons with `flex: 1`, so a host that restyles
     forms as popovers must reset both.
   - In Chromium a `backdrop-filter` on the toolbar paints an overflowing
     `::details-content` popover see-through, so the toolbar here is opaque.
   - The shortcut help dialog sits inside the editor root, so the base `th`
     table styles leak into it.
