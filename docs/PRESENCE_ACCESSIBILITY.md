# Accessible peer presence

Status: opt-in browser presentation for shared editors. It adds no document
format, history entry, relay message, saved setting or Rust capability. Hosts
that do not mount it get exactly the same DOM as before.

`SharedPresenceOverlay` paints peer carets and selections in a separate
`aria-hidden` layer. That layer is visual only and stays `aria-hidden`.
`SharedPresenceRoster` is its accessible equivalent: a list of who is here,
what they are doing and where, plus a polite live region that announces joins
and leaves.

The overlay follows the browser's visual text fragments, including selections
that run across left-to-right and right-to-left text. It clips each marker to
the visible scroll containers around that part of the document and updates
when those containers scroll or resize. A live peer remains in the roster when
their caret or selection scrolls out of view.

```ts
import {SharedPresenceOverlay, SharedPresenceRoster} from "@breditor/editor/collaboration";

const overlay = new SharedPresenceOverlay({editor, presence});
const roster = new SharedPresenceRoster({editor, presence, host: sidebar});
// Document-scope editors pass selectionEditing: "document-v1" to both, as for the overlay.

// On close, before disposing the registry and the editor:
roster.dispose();
overlay.dispose();
```

## What it shows

Each peer with a live lease gets one list item:

| Peer state | English text |
| --- | --- |
| Collapsed text caret | `Ada is editing in Introduction` |
| Text range, selected node or table cells | `Grace is selecting in Methods` |
| Whole-document scope (`document-v1`) | `Linus selected the whole document` |
| Holding objects on a whiteboard (V6) | `Barbara is selecting in Release board` |
| Live lease, but position pending, cleared or absent | `Ken is here` |

The place is the text of the nearest heading (`h1`–`h6` with `data-rich-text`)
at or before the peer's focus block, table or node in the rendered surface,
cut to 80 Unicode scalars with whitespace collapsed. Before the first heading,
or when the block is not rendered, the place is left out (`Ada is editing`).
A peer holding objects on a whiteboard is described by the board instead: the
place is the board's title, its caption. The overlay outlines the held objects
in the peer's color (docs/RICH_LANGUAGE_V6.md, 21B presence).
The roster reads only the rendered surface and the peer's resolved selection.
It never plans, dispatches, selects or reads the native selection.

List items carry `data-peer-writer` and `data-peer-activity`
(`editing`, `selecting`, `document`, `here`). `roster.entries()` returns the
same data for hosts that build their own view.

## Markup and focus

```html
<section data-shared-presence-roster aria-label="People in this document">
  <ul data-shared-presence-list>
    <li data-peer-writer="202" data-peer-activity="editing">Ada is editing in Introduction</li>
  </ul>
  <p data-shared-presence-empty hidden>No one else is here.</p>
  <p data-shared-presence-live role="status" aria-live="polite" aria-atomic="true"></p>
</section>
```

- The roster goes into the `host` element. A host inside the editing surface,
  or the surface itself, is refused, so the roster can never become editable
  content or reach the document model.
- By default the section is visually hidden with the usual clip pattern. It is
  still a labelled region that screen-reader users can find through landmark
  navigation. Pass `visible: true` to show the list and style it yourself. The
  live region stays visually hidden in both modes.
- Hosts that find the extra region landmark noisy can remove the section's
  `aria-label` after mounting (`roster.element.removeAttribute("aria-label")`),
  which makes it a plain unnamed section, or place `host` inside an existing
  labelled region such as a sidebar `<aside>`.
- Nothing in the roster is focusable, and it never calls `focus()`. The editor
  keeps focus and native selection while peers come and go.

## Announcements

Only membership changes are announced. Position changes, including a peer
typing, update the list silently.

- The live region is `role="status"` with `aria-live="polite"`, so it never
  interrupts speech.
- Registry changes are coalesced into one paint per task. Surface mutations
  (local typing, which can only change heading text) use a trailing 250 ms
  throttle, so a burst of keystrokes costs a few paints, not one per key.
  Each paint collects the heading list once and finds peer blocks with escaped
  attribute selectors.
- After an announcement, further ones wait for `announceIntervalMs`
  (default 2000, range 500–60000). The next announcement says the **net**
  difference since the last one. A peer who leaves and returns inside the
  window is not announced at all, and neither is a session replacement whose
  first frame arrives in the same task or window.
- Several names are joined with `panelListSeparator`. After five names the
  rest are counted through `presenceMore` (`P0, P1, P2, P3, P4, 3 more joined.`). Joins and leaves in the same
  window form one message through `panelSentences`
  (`Linus joined. Ada left.`).
- After each interval the region is cleared silently, so a later identical
  sentence is announced again.
- Peers present when the roster mounts are listed but not announced.
- `announce: false` keeps the list and never writes the live region.

## Lease, expiry and fencing

Membership is exactly the overlay's rule: a peer is present while
`SharedPresence.view()` returns a non-null `resolution` for it.

- Lease expiry (the registry's `sweep`, automatic unless `autoExpire: false`)
  removes the peer and announces the leave.
- `remove(writer, session)` removes only the current session.
- A newer `announce` for the same writer fences the old session. The peer
  disappears until the new session sends its first frame, and old-session
  frames are refused by the registry as before.
- Old sequences cannot bring an expired caret back.

Like the overlay, the roster repaints when the registry notifies or the surface
mutates. It does not own the editor or the registry. If the registry is
disposed first, the roster stays as it was instead of announcing everyone as
gone.

## Localization

All strings come from the UI catalog (see [UI_LOCALIZATION.md](UI_LOCALIZATION.md#accessible-presence)).
By default this is `editor.uiLocale()`, and the `ui` option overrides it.
Under a catalog direction the section gets `dir`/`lang`, and peer labels and
heading text are isolated in `<bdi>`. Peer labels are host-authenticated
metadata, shown as given. An empty label shows `presencePeerUnnamed`.

## Not covered

- Peers are announced by label only. Announcing their movements or edits was
  left out on purpose, to avoid noise.
- The roster has no navigation: activating a peer does not move the caret.
- No manual screen-reader pass (VoiceOver, NVDA, JAWS, TalkBack) has been done.
  The jsdom contract checks markup, ARIA attributes, focus and timing, not what
  a screen reader says.

The installed-browser suite checks the Arabic roster at a phone-width viewport
in Chromium, Firefox and WebKit. It verifies peer and heading labels, polite
join and leave announcements, silent selection updates, and preservation of
editor focus and native selection. The same suite compares mixed-direction
selection fragments and a peer caret with the browser's text geometry while
scrolling, resizing, and clipping the read-only editor.
[Installed accessibility spec](../experiments/editor-browser/task-accessibility.spec.mjs)

## Placement in right-to-left text, scroll containers and touch

The shared-browser suite checks right-to-left (Hebrew) and left-to-right
text in Chromium, Firefox and WebKit. It compares range and caret markers
with the browser's rectangles, checks the peer label stays on screen, and
verifies that markers follow page scrolling on an emulated touch viewport.
The scroll-container case verifies that markers appear when selected text
scrolls into view and stay within the visible editor viewport.
[Shared-browser placement spec](../experiments/shared-browser/presence-placement.spec.mjs)
