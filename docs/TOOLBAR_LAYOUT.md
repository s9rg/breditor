# Standard toolbar layout: groups, separators, row breaks and overflow

Status: browser presentation for the rich (`RichDomEditor`) and shared
(`SharedDomEditor`) coordinators, including their document-selection variants
and the `@breditor/editor` factories that forward coordinator options. A host
`toolbarLayout` is opt-in; the [compact phone toolbar](#compact-phone-toolbar)
is on by default. Neither adds a document format, history family, command or
Rust capability.

## One control contract

A layout only *arranges* the controls the coordinator already admitted through
its `toolbar` option. Every item is the exact `mountToolbarControl` widget the
plain toolbar would show:

- the same Rust-derived `read()` (active / mixed / unset, `aria-pressed`),
  `enabled()` gate, read-only gate (`readOnlySafe`) and stale-draft stamp;
- the same command path (`command` → `execute` locally, `run` → guarded native
  dispatch for shared owners), so each activation is one command and one Undo
  step, local or shared;
- the same focus return to the editor after a command, and the same keyboard
  shortcuts (`control.view.activate()`), context menus and menu bar borrowing
  (`contextControlIds()` keeps admission order).

Admitted controls that the layout does not list follow the listed items in
admission order, after a separator, so no admitted control (or its keyboard
shortcut) disappears.

## API

```ts
mountRichEditor(host, {
  core, toolbar,
  toolbarLayout: {
    groupWhenFull: true, // opt-in overflow, see below
    items: [
      'undo', 'redo', '|',
      {kind: 'group', id: 'text', label: 'Text style', items: ['bold', 'italic', 'underline']},
      '|', 'bullet', 'numbered',
    ],
  },
});
editor.toolbarLayoutState(); // {open, overflow, groups}; null only for a flat toolbar
```

The same `toolbarLayout` option exists on `SharedDomOptions` and flows through
`openLocalEditor`/`openSharedEditor` options (and their document variants).
The flat SDK toolbar (`compactToolbar: false`) already provides roving focus
across its direct widgets and keeps native field keys. Set `toolbarLayout` when the host needs
rows, groups, separators or overflow.
[Installed keyboard checks](BROWSER_SUPPORT_AND_ACCESSIBILITY.md#installed-editor-surface-checks)

Entries:

| Entry | Meaning |
| --- | --- |
| `"<control id>"` | An admitted control. |
| `"\|"` or `{kind: "separator"}` | `role="separator"` between two items. |
| `"-"` or `{kind: "break"}` | Starts a new toolbar row (`.breditor-toolbar-row`). |
| `{kind: "group", id, label, items}` | Dropdown action group of admitted controls. |

Validation happens at mount, before the coordinator touches its host, and
rejects with `TypeError` (shape) or `Error` (admission): unknown fields; a
non-boolean `groupWhenFull`; 0 or more than 128 entries; unknown or repeated
control ids (a control appears at most once, top level or in one group); group
ids that are not `^[a-z][a-z0-9-]{0,63}$`, repeat, or collide with a control
id; empty or over-long labels; empty groups or more than 32 members; a
separator or break first, last, doubled, or a separator right before a break;
and `groupWhenFull` combined with any row break.

## Dropdown groups

- A disclosure button (`aria-expanded`, `aria-controls`) and a popup
  `role="group"` labelled by the button. The members are the admitted widgets.
- Aggregated state, read from the members' last Rust-derived readings, never
  recomputed: `data-breditor-group-state` is `active` if any member reads
  pressed, else `mixed` if any reads mixed, else `inactive` if any member is a
  pressed-state control, else `stateless`. For `active` and `mixed` the
  button also gets `aria-describedby` pointing at a hidden localized note
  ("Contains an active option" / "Contains a partly applied option", catalog
  keys `toolbarGroupActive` and `toolbarGroupMixed`), so assistive technology
  announces the combined state with the button; `inactive` and `stateless`
  have no description. The button is `aria-disabled="true"`
  (and will not open, and is skipped by roving) when every member is disabled;
  an open group closes when it becomes disabled.
- Mouse: pressing the button keeps the editor focus and native selection (like
  a plain toolbar button) and toggles the popup. A plain command closes its
  popups after it ran; field forms stay open until applied or dismissed.
  Pointer-down outside, or focus leaving the toolbar, closes popups.

## Group when full

`groupWhenFull: true` keeps one row (`flex-wrap: nowrap`). A `ResizeObserver`
on a zero-height sentinel (whose size changes only with the toolbar's width, so
re-arranging never retriggers it in the same frame) restores every item, then
moves trailing top-level items (controls, groups and dangling separators) into
a **Show more items** disclosure (`toolbarShowMoreItems` in the chrome catalog)
until the row fits. Widening restores the declared order. Without
`ResizeObserver` the arrangement runs at mount and on window `resize`. Under
right-to-left chrome the measurement uses the left edge. A widget that had focus
when it moved into the menu hands focus to the overflow button. An open
overflow menu (with any open nested group or field form) stays open across a
width change that leaves the same items in it; it closes when its contents
change.

## Compact phone toolbar

The compact layout is the **default** toolbar presentation of the rich and
shared coordinators and the `@breditor/editor` factories that forward
coordinator options (owner decision, 2026-12-23; before that it was opt-in
with `compactToolbar: true`). It is meant for large toolbars such as the full
V6 standard toolbar (116 controls), which otherwise wraps to several screens
on a phone. It switches to the compact arrangement only below the breakpoint
(600 CSS px of toolbar width by default) **and** only while the flat
toolbar's controls do not fit on one row (owner decision, 2026-12-23).
Otherwise it looks like the flat toolbar, so desktop layouts and small
toolbars that fit a phone do not change.

```ts
mountRichEditor(host, {core, toolbar}); // compact below 600 px, only when the controls do not fit one row
mountRichEditor(host, {core, toolbar, compactToolbar: {breakpoint: 480, primary: ['undo', 'redo', 'bold', 'link']}});
mountRichEditor(host, {core, toolbar, compactToolbar: {fit: false}}); // compact whenever narrower than 600 px
mountRichEditor(host, {core, toolbar, compactToolbar: false}); // opt out: the flat toolbar at every width
editor.toolbarLayoutState(); // {open, overflow, groups, compact}
```

- **Options.** An omitted `compactToolbar` means `true`. `false` opts out and
  keeps the flat toolbar, whose `toolbarLayoutState()` is `null`. An options
  object changes the breakpoint or the primary row. Its `fit` field (default
  `true`) applies the fit rule below; `fit: false` compacts whenever the
  toolbar is narrower than the breakpoint, even if its controls would fit.
- **With `toolbarLayout`.** A host that supplies its own `toolbarLayout` and
  leaves `compactToolbar` unset gets that layout, not the compact one: the
  explicit layout implicitly opts out. Setting both `toolbarLayout` and an
  explicit `compactToolbar` other than `false` throws `TypeError` at mount.
- **Wide toolbars.** At or above the breakpoint every control keeps the
  geometry it has in the flat toolbar. The controls do sit inside a
  `.breditor-toolbar-row` element (with a hidden zero-height measuring element
  and a hidden menu button), so host CSS or scripts that rely on the flat
  toolbar's direct children should use `compactToolbar: false`.
- **Small custom toolbars.** The default applies to any admitted `toolbar`,
  not only the standard one, but a toolbar stays flat at any width where its
  controls fit on one row. Whether a small toolbar fits depends on its labels
  and the platform's button font: in the rich phone spec's 375 px host (a
  333 px content box), Undo, Redo, Bold, Underline and Strike measure about
  306 px in Chromium and 312 px in Firefox on macOS and stay flat, but Linux
  Firefox's button font makes the same five controls compact. Bold, Underline
  and Strike stay flat at 375 px in every engine, and the full 116-control
  toolbar is compact there. A toolbar with one wide
  control can still turn compact: the code demo's Code language field
  (about 261 px) is wider than its toolbar's content box at 320 px, so that
  demo keeps `compactToolbar: false` and lets the field wrap onto its own row.

- **Activation.** A `ResizeObserver` on the toolbar's width (window `resize`
  without one) switches layouts. The compact layout applies while the toolbar
  is narrower than `breakpoint` CSS px (default 600, `RICH_COMPACT_TOOLBAR_BREAKPOINT`)
  and, with `fit` (the default), while the flat toolbar's one-row width does
  not fit the toolbar's content box. No user-agent or pointer detection is
  involved. Otherwise the toolbar shows every control in admission order and
  looks like the plain toolbar. `toolbarLayoutState().compact` reports the
  current layout.
- **Fit measurement.** The one-row width is the sum of the visible flat
  controls' border-box widths and inline margins, plus the row's column gaps.
  It is measured from the flat layout each time the width changes while the
  toolbar is flat, and cached while it is compact. A web font load
  (`document.fonts` `loadingdone`) or a coordinator re-arrange (for example
  attaching or detaching an external toolbar container) marks the cache
  stale. A compact toolbar then re-measures by switching to the flat layout
  and back within one task, so nothing paints in between and focus returns to
  the same element. Width changes alone never re-measure a compact toolbar.
- **Hysteresis.** A flat toolbar turns compact as soon as its one-row width
  exceeds the content box. A compact toolbar turns flat again only when the
  one-row width leaves at least 16 CSS px of spare room, so the layout does
  not flip back and forth at the boundary.
- **Stable switching.** While a compact popup or any toolbar form
  (`details[open]`) is open, the fit rule never switches layouts. The
  decision runs once it closes. Widening to the breakpoint or beyond still
  switches to the flat layout at once, as does `fit: false` below it. When a switch moves the focused control into a closed
  popup, focus moves to the button that now holds it. When it hides the
  focused menu button, focus moves to the toolbar's roving stop. Focus in
  the editor and the editor selection are never touched.
- **Primary row.** `primary` lists the controls that stay visible, in order
  (default `RICH_COMPACT_TOOLBAR_PRIMARY`: Undo, Redo, Bold, Italic, Link,
  Paragraph, Heading, bulleted and numbered lists, filtered to the admitted
  controls). They sit in one row that scrolls sideways inside the toolbar,
  followed by an **Insert** group. The page itself never scrolls sideways.
- **Show more items.** A menu button pinned after the row (an ellipsis whose
  accessible name is the `toolbarShowMoreItems` label) opens sections for
  **Edit**, **Format**, **Table** and **Tools** (catalog keys `menuEdit`,
  `menuFormat`, `menuTable`, `menuTools`). Sections follow the menu bar's
  `richMenuBarDefaults`, plus a fixed placement for the other standard V4 to V6
  controls (`planRichCompactToolbar`). Controls no category lists go to Tools,
  and a section whose controls are all disabled is skipped like a disabled
  group. `toolbarLayoutState().overflow` lists every control outside the
  primary row.
- **Semantics.** The toolbar keeps `role="toolbar"` and one roving tab stop.
  The Insert and menu buttons have `aria-haspopup="dialog"`, `aria-expanded`
  and `aria-controls`. Their popups are non-modal `role="dialog"` popups
  labelled by the button, because they also hold form fields, which a
  `role="menu"` may not contain. Sections inside the menu are disclosure
  buttons.
- **Keyboard.** Left/Right (mirrored in RTL), Home and End move along the row
  and the menu button. Down, Enter or Space opens a popup onto its first item.
  Up opens it onto its last item. Inside the menu, Up, Down, Home and End move
  between sections. Enter, Space or the forward arrow opens a section, and Up
  and Down then move within it. Escape closes the innermost section or popup
  and returns focus to its button. Escape on a closed menu button returns focus
  to the editor. While a compact popup is open, Tab also walks its items.
  Focus moves scroll the row or the popup, not the page.
- **Touch and pointer.** Every control, field and button in the compact
  toolbar is at least 44 by 44 CSS px. Pressing a button cancels the pointer
  default, as plain toolbar buttons do, so tapping never moves the editor focus
  or native selection. Tapping a different section never shifts the menu under
  the finger. Popups and an open primary-row form span the toolbar's width
  below it.
- **On-screen keyboard.** The compact toolbar is `position: sticky` and follows
  `visualViewport.offsetTop`. Open popups are capped to the visible viewport
  height (`visualViewport`) and scroll inside it.
  For a second after the keyboard opens, and after each typed change, a caret
  line that ends up behind the pinned toolbar is scrolled out below it. A caret
  the reader has scrolled out of view does not pull the page back.
  When a finger or pen tap in the editor opened the keyboard, a line left under
  the keyboard is scrolled out too, once the browser's own scroll has settled.

Covered by jsdom contracts for local and shared coordinators
(`packages/breditor-editor/tests/toolbar_compact_contract.test.ts`, including
the grouping logic and the fit rule: fits, overflows, hysteresis, deferral
while a popup is open, font re-measurement, `fit: false`, the opt-out and an
explicit `toolbarLayout`) and by `experiments/rich-browser/toolbar-compact-phone.spec.mjs`.
That spec mounts the real Rust/Wasm V6 owner with the full V6 toolbar at
375 × 812 CSS px in Chromium, Firefox and WebKit, with touch and with mobile
emulation in Chromium and WebKit. It checks the following:

- the page has no horizontal overflow;
- all 116 controls are reachable through the primary row or a popup, with
  44 px targets;
- the menu's keyboard behavior and focus return;
- taps keep the editor focus and selection, and a grouped command is one Undo
  step;
- the toolbar and menu under a shrunken viewport;
- axe WCAG 2.2 A/AA reports zero violations with the menu open;
- at desktop width, every control has the same geometry as in the plain
  toolbar;
- a three-control custom toolbar stays flat at 375 px, on one row, after
  checking that its flat row leaves 16 px of the content box free;
- resizing that toolbar across its fit boundary switches layouts, keeps
  keyboard focus in the toolbar, and leaves the editor focus and selection
  unchanged.

Emulation is not a physical phone or a real on-screen keyboard; those checks
remain on the [RC device checklist](RC_DEVICE_CHECKLIST.md).

## Shortcuts and hidden controls

A coordinator keyboard shortcut (for example Mod+K on `link`) or a surface
attachment that opens a panel control first *reveals* it: the layout opens every
popup that holds the control, outermost first, without moving focus, and the
widget then opens its form and focuses its first field. A plain (non-panel)
control runs directly from a shortcut without opening anything. Borrowed copies
in context menus or the menu bar never open toolbar popups.

## External toolbar container

A laid-out toolbar can be mounted outside the editor root (`toolbarContainer`,
`mountToolbar(container)`; [EDITOR_SHELL.md](EDITOR_SHELL.md)). Mounting and
disposing the external toolbar re-split the overflow immediately for the new
width, and Alt+F10 focuses the layout's current roving stop, which may be a
group or "Show more items" button.

## Keyboard (WAI-ARIA toolbar)

- One roving tab stop across all rows: the item the user last focused while
  it stays enabled, otherwise the first enabled item. Disabled items are
  skipped, as native disabled buttons are not focusable.
- **Left/Right** (mirrored under RTL chrome) move between top-level items,
  **Home/End** jump to the ends. When the stop is a single-field control's
  text field or select, Left/Right **and Home/End** keep their editing meaning
  (Tab leaves the field); Enter applies it. On a top-level text field, as in
  the flat toolbar, **Up/Down** move to the next or previous item.
- On a group or overflow button: **Down/Alt+Down/Enter/Space** open onto the first
  enabled item, **Up/Alt+Up** onto the last, **Escape** closes an open popup (focus
  stays on the button) or otherwise returns focus to the editor.
- Inside a popup: **Up/Down/Home/End** rove its items (groups nested in the
  overflow menu open the same way), except on a field: a select or number field
  keeps those keys (and Alt+Down) for its value and a text field for its caret; **Escape** closes that popup back to its
  button before the widget's own Escape; inside an open field form the widget
  keeps Escape (dismiss and return to the editor) and Tab keeps its native
  order.
- **Escape** on a top-level control returns focus to the editor (unchanged
  widget behavior). Running any item returns focus to the editor.

## Scope and limitations

- Applies to the rich and shared coordinators' standard toolbars. The
  manifest-driven `BreditorToolbar` in `@breditor/browser` has its own
  declarative equivalent, the manifest `layout` (groups with priorities, row
  breaks, overflow or wrap mode); see
  [TOOLBAR.md](TOOLBAR.md#manifest-layout-groups-row-breaks-and-overflow).
- Popups are absolutely positioned under their button; they are not clamped to
  the viewport.
- Verified with jsdom contracts for local and shared coordinators
  (`packages/breditor-editor/tests/toolbar_layout_contract.test.ts`) and the
  real Rust/Wasm V4 owner in `experiments/rich-browser/toolbar-layout.spec.mjs`
  (narrow-width overflow, keyboard navigation, Undo). Two real shared Rust/Wasm
  writers are covered by `experiments/shared-browser/toolbar-layout.spec.mjs`
  (row breaks, a dropdown group whose state follows remote edits, narrow-width
  overflow with a nested group, convergence and writer-local Undo) in Chromium,
  Firefox and WebKit. Screen-reader announcement
  of the aggregated group state is not qualified.

The installed editor matrix includes a dedicated three-engine batch for the
shared toolbar's two-row RTL layout in an external host container. It checks
host Tab order, directional movement across rows, native Link field editing,
focus return after Escape and a shared command, and writer-local Undo with
matching peer state. All three engines passed the focused batch using the
archived `f715175` SDK. [Installed shared RTL toolbar evidence](archive/qualification/2026-12-05-installed-shared-rtl-toolbar.json)

Run only this case against an existing installed editor consumer with the
focused configuration.

```sh
node node_modules/@playwright/test/cli.js test \
  -c experiments/editor-browser-shared-toolbar/playwright.config.mjs
```
