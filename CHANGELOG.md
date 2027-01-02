# Changelog

This file records user-visible Breditor changes. Breditor uses semantic
versions for the supported browser package surface and explicit versions for
its durable formats and Wasm transport.

## Unreleased

## 1.0.0 - 2027-01-02

The first V1 release, attached to a full GitHub release and not published to npm.
It is 1.0.0-rc.3 with only the version and release text changed: every package,
crate and version constant reports `1.0.0`. The JavaScript source API follows
docs/API_CHANGE_POLICY.md from here on.

- Known limits: on an iPhone, if the opening keyboard moves the page during a
  long press, the selection can grow, once to the whole document, and tapping
  other text may not clear it or may jump to the end of the document. On phones,
  after a tap in the empty space below the last line, the block drag handle stays
  beside the line you were on before.
- Not tested on real hardware or live accounts: macOS dictation and Windows IME
  input use simulated events, phones were checked in the iOS Simulator and the
  Android Emulator, and the CKBox, CKFinder 3 and Uploadcare image adapters use
  mocked services. The German, French, Spanish, Ukrainian and Arabic translations
  have not been reviewed by native speakers.

## 1.0.0-rc.3 - 2026-12-31

The third V1 release candidate, attached to a GitHub pre-release like
1.0.0-rc.2 and not published to npm. Every package, crate and version constant
reports `1.0.0-rc.3`. The 1.0.0-rc.2 known limits still apply. One more, also
present in 1.0.0-rc.2: on an iPhone, if the opening keyboard moves the page
during a long press, the selection can grow, once to the whole document, and
tapping other text may not clear it or may jump to the end of the document.
Typing then replaces everything selected. One more was found after the release,
in code unchanged since 1.0.0-rc.2: after a tap in the empty space below the last
line on a phone, the block drag handle stays beside the line you were on before.

- Server: the documented `BreditorRelayWorkerFailuresRising` alert rule now
  evaluates when raster and mirror workers are both enabled. Copy the new rule
  from docs/PRIVATE_RELAY_DEPLOYMENT.md if you use the old one.
- Touch and pen: a scroll or pinch that starts on an image, another selectable
  block or a table selection button no longer selects it and loses the caret.
  The selection now happens when the tap finishes. Mouse presses still select at
  once. This applies to the rich and shared editors.
- Phones: when the on-screen keyboard opens, or while typing, the caret's line no
  longer stays hidden behind the editor's pinned toolbar.
- Android: tapping a line low on the screen no longer leaves it hidden under the
  on-screen keyboard. Chrome could stop scrolling one address bar height short.

## 1.0.0-rc.2 - 2026-12-28

The second V1 release candidate, attached to a GitHub pre-release like
1.0.0-rc.1 and not published to npm. Every package, crate and version constant
reports `1.0.0-rc.2`. The 1.0.0-rc.1 known limits still apply, except the iOS
suggestion limit fixed below.

- iOS: the keyboard now sees the first letter typed over a selected image or
  divider, at a gap cursor or over a whole-document selection. The editor used
  to cancel that key press, so tapping a keyboard suggestion left the letter in
  front ("Hello" became "Hellipsis"). The keyboard also no longer joins that
  word to the text above the selected image or divider. This fixes the
  1.0.0-rc.1 known limit in the rich and shared editors.
- Security: update `parse5` to 8.1.1 for
  [GHSA-wp8c-jm64-5g84](https://github.com/advisories/GHSA-wp8c-jm64-5g84),
  which `npm audit` reported as high severity. In 1.0.0-rc.1, paste and import
  already returned an error for the affected input instead of crashing. The
  private tokenizer hook for tags with very many attributes is gone, because
  `parse5` now handles them in linear time.

## 1.0.0-rc.1 - 2026-12-28

The first V1 release candidate. It is tagged from `main`, and its packages are
attached to the GitHub pre-release rather than published to npm
(docs/V1_RELEASE_PLAN.md). The number skips from `0.3.0-alpha.22` to `1.0.0-rc.1`
because this is the candidate for V1; final V1 will be `1.0.0`. Every package,
crate and version constant uses it, so
`BREDITOR_BROWSER_PACKAGE_VERSION`, `breditorVersion()` and the SDK archive
names report `1.0.0-rc.1`.

- Known limits for 1.0.0-rc.1: the CKBox, CKFinder 3 and Uploadcare image
  adapters are tested only against mocked services, not live accounts; macOS
  dictation and Windows IME input are tested only with simulated events, not on
  real hardware. On iOS, the keyboard misses the first letter typed over a
  selected image or divider, so tapping a keyboard suggestion for that word can
  leave the letter in front ("Hello" became "Hellipsis"). Typing the word
  without tapping a suggestion is correct.
- Demos: the examples and developer demo pages share one light and dark look
  and fit phones. The showcase can be published on GitHub Pages.
- Safari (iOS autocorrect and macOS spelling corrections): accepting a
  correction now replaces the word instead of deleting it. WebKit sends the
  replacement in the input event's `dataTransfer` with `data` empty; the rich
  and shared editors read only `data`, so "teh" became nothing rather than
  "the". Both now read the replacement the way `@breditor/browser` already did.
- iOS Safari: the first tap on an unfocused rich editor now places the caret
  and opens the keyboard. The block drag handle used to appear while the touch
  started, and WebKit treats content that appears then as a hover, so it
  dropped that tap's click and focus. A hidden handle now waits for the tap's
  click or the focus it brings; an already visible one still moves at once.
- iOS Safari: the block drag handle and drop line now stay beside their block
  while the on-screen keyboard is open. The keyboard pans the visual viewport,
  often with no window scroll, and WebKit measures blocks against the visual
  viewport but places fixed boxes against the layout viewport, so the handle
  floated hundreds of pixels away. The handle now adds the visual viewport's
  offset on WebKit and moves again when that viewport scrolls or resizes.
- Block drag handle: a block scrolled under a sticky toolbar or fixed header no
  longer draws its handle on top of the toolbar (it covered Undo on phones). The
  handle moves down to the block's first visible line, and hides while less
  than half a handle of the block is uncovered.
- Block drag handle: after typing, an on-screen keyboard or content above the
  editor could move the block with no event the handle listened for, leaving
  the handle beside an old position until the next scroll. The handle now
  places itself again on the next frame and 250 ms after any layout change, and
  when the page body or the editor resizes.
- Block drag handle on phones: a scroll that started in the editor's padding,
  beside the text, cleared the handle, so it vanished as soon as the page moved.
  Hover tracking moved the handle for touch and pen too, and found no block
  under the finger. Only a hovering pointer moves it now; touch and pen choose
  the block with a tap.
- Block drag handle: the first tap after a page load could put the handle
  beside the first block instead of the tapped one, because focus arrived while
  the published selection was still the default caret. The block the touch
  landed on now wins.
- Chrome on Android: a long press on the block drag handle now lifts the block
  instead of selecting text. Once the drag started the handle stopped taking
  hits, so Chrome's own long press landed on the text under it, selected a
  word, showed the Cut/Copy/Paste menu and cancelled the pointer. The handle now
  consumes its touch, and a menu or selection is refused while a press or touch
  drag lasts.
- Block drag: a drop with the pointer in the gutter beside the text (where a
  finger dragging straight down from the handle runs) or in the margin between
  two blocks now lands at the nearest block at that height; it used to find no
  block and do nothing. Farther outside the editor the drag still cancels.
- RC device check: the default `https` port is now 4192, and the script refuses
  any port on the browsers' blocked-port list. On the old default, 4190, iOS
  Safari showed only a blank page.

### Added

- **A new showcase demo, and `npm run demo` now opens it.** `examples/showcase`
  is a vanilla TypeScript page built only on the public `@breditor/editor` API:
  a one-row icon toolbar that overflows into "Show more items", the selection
  bubble, the slash and mention menus, a block handle, swatch colour pickers,
  image upload, code highlighting, a sample document that says what to try,
  and a light/dark theme. It uses system fonts and its own small SVG icon set,
  with no new dependencies. No SDK package or default changes. The old React
  page is now `npm run demo:reference`, and `npm run build:showcase` builds
  the new one. The framework-example smoke suite
  (`npm run test:examples:frameworks`) now covers the showcase in Chromium,
  Firefox and WebKit.
- **Docker stand-in for the V1 storage restore rehearsal target.** Owner
  decision 2026-12-24: a Docker stand-in counts as the target.
  `node scripts/remote-rehearsal-docker/run.mjs --arch arm64|amd64 --commit SHA --out RECORD.json`
  runs the whole rehearsal from one command:
  - builds the relay for that architecture from SHA in the official `rust`
    container;
  - boots the reference systemd unit as PID 1 in a Debian container for that
    platform, with the rooms directory on an ext4 volume. amd64 runs under
    Rosetta and needs a recorded stand-in-only drop-in;
  - runs `storage-restore-rehearsal.mjs --remote` with backup and restore
    hooks that send a tar archive to MinIO through the AWS CLI and check its
    SHA-256 before the restore.

  Every Docker resource it creates is labelled `breditor-rehearsal=1` and
  removed afterwards. Pre-freeze, the arm64 run with the unit as shipped passed
  122 of 122 checks. The amd64 run stopped at the first room creation: the
  decode worker's seccomp filter does not survive Rosetta. Owner decision
  2026-12-27: the arm64 run is the evidence. See
  docs/STORAGE_RESTORE_REHEARSAL.md.

  Also fixed: in a privileged container, `systemd-binfmt.service` flushes the
  Docker VM's binfmt_misc handlers at boot, which removes Rosetta and QEMU for
  every container. `experiments/relay/deploy/test/systemd.Dockerfile` and the
  new stand-in host now mask it.

- **Opt-in Prometheus metrics for the relay.** `serve` and `serve-documents`
  take `--metrics-listen ADDRESS` to serve `GET /metrics` in the Prometheus
  text exposition format 0.0.4 on a separate listener. It is off by default;
  the address must be loopback unless `--metrics-public` is also given, and
  the listener is plain HTTP without authentication. The `breditor_relay_*`
  series aggregate counters the relay already keeps: rooms loaded and the room
  budget, room log bytes and record headroom, open and admitted WebSockets,
  open connections, per-address refusals by reason, tenant quota refusals by
  quota, charged worker failures, mirror, decode and raster worker outcomes,
  raster transfer slots, automatic snapshots, the process start time and a
  `build_info` version gauge. No label names a room, principal, tenant or
  address. The library exposes the same output as `server::RelayMetrics` and
  each room log's size through `Room::log_usage`. No new dependency. See
  [Monitoring](docs/PRIVATE_RELAY_DEPLOYMENT.md#monitoring) for the series list
  and example alert rules.

### Changed

- **Email HTML pages declare a light color scheme.** `exportEmailHtml` with
  `page` now writes `<meta name="color-scheme" content="light">` in the head.
  Apple Mail in dark mode lightened the text but kept highlight backgrounds, so
  highlighted text was unreadable; it now shows the whole message light, as
  authored. Clients that ignore the tag are unaffected. Fragments (no `page`)
  are unchanged: a host that builds its own page should add the tag. Re-import
  removes exactly this tag, so the round trip stays exact and notice-free. With
  it, Apple Mail on iOS shows all ten email corpus messages correctly in dark
  mode, which completes the required email client checks (Apple Mail on macOS
  and iOS, Gmail web and app). See
  [Email client qualification](docs/EMAIL_CLIENT_QUALIFICATION.md).
- **Email HTML indents carry a physical margin too.** `exportEmailHtml` now
  writes an indented block as `margin-left:2em;margin-inline-start:2em`
  (`margin-right` when the block's start side is right-to-left): Gmail on the
  web drops `margin-inline-start`, so an indented paragraph rendered flush
  with the others. The side follows the same direction as the alignment
  fallback, and a block whose direction is `auto` gets none. Re-import removes
  exactly this margin, so the round trip stays exact and notice-free. Ordinary
  HTML export is unchanged.
- **Email HTML images carry their width as CSS too.** `exportEmailHtml` now
  writes an image with a known size as
  `<img ... width="64" height="64" style="display:block;max-width:100%;height:auto;border:0;width:64px">`:
  Apple Mail 16 ignores the `width` attribute and drew a small image (the
  email client corpus's 4 x 4 px GIF) at its intrinsic size. `max-width:100%`
  and `height:auto` stay, so wide images still shrink to a phone column. An
  image without a known size is unchanged. Re-import removes exactly this
  `width` when it equals the attribute, so the round trip stays exact and
  notice-free; a CSS width that differs is read as before (CSS wins).

- **Email HTML layout tables draw no grid lines.** The cells of a layout table
  (`role="presentation"`, V6 slice 5) were written with the data-table cell
  decoration, including `border:1px solid #d0d7de`, so every client drew thin
  lines around them even though the table itself has `border="0"`. They now
  get the same padding and alignment without the border; data-table cells are
  unchanged. Re-import accepts the new form without notices.

- **Outlook is waived from the V1 email client qualification.** By owner
  decision on 2026-12-23, Outlook on the web, the new Outlook desktop app and
  classic Outlook for Windows are not required for V1. The email client kit's
  results sheet now lists them as `waived` (mark them `n/a` with a note), and
  its `qualified` verdict needs only Apple Mail (macOS and iOS) and Gmail (web
  and app), which remain owner-run checks. `exportEmailHtml` output is
  unchanged. See [Email client qualification](docs/EMAIL_CLIENT_QUALIFICATION.md).

- **Apple Mail on macOS passes the email client corpus.** Apple Mail 16.0 on
  macOS 26.6.2 shows all ten corpus messages correctly (opened as `.eml`
  files, nothing sent), after the image width and layout-table fixes above.
  The record is in `docs/archive/qualification/`. Gmail (web and app) and
  Apple Mail on iOS are still owner-run checks, so email rendering stays
  partial. See [Email client qualification](docs/EMAIL_CLIENT_QUALIFICATION.md).

- **A room mirror that fails to start is no longer charged to the caller.**
  With document-server edit isolation, a mirror that crashed or missed the
  deadline while being seeded with the room's replica (a fresh worker's first
  exchange, or a reseed of an out-of-step mirror) spent a token from the
  requesting principal's tenant `workerFailures` bucket. Seeding replays room
  state the relay already admitted, not the caller's request, so it is now
  only counted in the workers report (`edits.timedOut` / `edits.failed`); the
  request is still refused as before. A mirror that crashes, is killed at its
  heap cap or misses the deadline while rehearsing the caller's own request is
  still charged. See
  [Isolated decode](docs/DOCUMENT_SERVER_API.md#isolated-decode).

- **Comment and version limit refusals carry their typed codes.**
  - A comment refused at the 8,192-event or 16 MiB checkpoint limit
    (`review resource limit: events` / `checkpoint bytes`) was coded
    `breditor_shared.refused`. It is now `breditor_shared.history_limit`, as
    [Shared owner refusals](docs/SUPPORTED_LIMITS.md#shared-owner-refusals)
    states. Every other `review resource limit: …` name now gets a typed
    code too (history, payload or the generic limit), pinned by
    `reviewLimits` in `crates/breditor-collaboration/tests/fixtures/shared-error-messages.json`.
  - `SharedRichEditor.captureVersion`, `readVersion` and
    `verifyVersionSource` threw the native refusal string itself, without a
    code (for example a packet past 4 MiB, `feasibility budget exceeded:
    document version bytes`). They now throw a `SharedEditorError` with the
    same message and its `breditor_shared.*` code, like every other shared
    owner refusal. Messages are unchanged.

- **Shared owner refusals while a persistent session opens carry their typed
  codes.** `SharedPersistentSession`, `SharedReviewPersistentSession` and
  `SharedSegmentedPersistentSession` passed a native refusal string thrown
  while opening or restoring (by the owner, or by the host's `create` /
  `restore` callback) straight through, without a code. For example, a
  document whose shared causal view passes 4 MiB (`feasibility budget
  exceeded: rich causal view bytes`) was refused at
  `SharedReviewPersistentSession.open` with no `code`. These sessions now
  throw a `SharedEditorError` with the same message and its
  `breditor_shared.*` code (`breditor_shared.document_limit` for the causal
  view), as
  [Shared owner refusals](docs/SUPPORTED_LIMITS.md#shared-owner-refusals)
  describes. Errors that are not strings pass through unchanged, and backup
  imports still report `backup_native_replay`. Hosts that compared the
  thrown value to a string should read `error.message`.

- **Known risk: a Chromium renderer crash near 10,000 Undo entries.** Owner
  decision 2026-12-24: the one renderer crash seen at the 10,000-entry local
  Undo limit (one of the first seven Chromium runs; none in 23 later runs),
  traced to a V8 background-compiler check under host memory pressure, is
  listed as a known risk in
  [V1 release plan](docs/V1_RELEASE_PLAN.md#known-risks-and-manual-checks).
  The Undo limit is unchanged.

- **A captured Google Sheets (web) clipboard joins the office-paste corpus.**
  `packages/breditor-interchange/tests/fixtures/captured/google-sheets-web.json`
  is Sheets' own HTML and text clipboard for a throwaway spreadsheet (merged
  header, shaded header row, number formats, an empty cell, a two-line cell,
  a formula result, a link, mixed bold, red strikethrough and cell borders).
  Its import is compared with an outline written from the sheet, with exact
  loss notices for owners with and without table presentation, and it is
  pasted, restored and re-exported through the native Wasm owner in Chromium,
  Firefox and WebKit. It replaces the reconstructed Sheets fixture as the
  Sheets evidence; import behaviour is unchanged.
- **Relay worker sandbox on by default; public relay on Linux only.**
  Default behaviour change, approved by the owner on 2026-12-23.
  - On Linux every built-in decode and mirror worker (`raster-worker-v1`,
    `document-worker-v1`, `room-mirror-v1`) is confined by default with the
    seccomp filter. A worker that cannot establish its sandbox now refuses
    its job with a typed error and exit status 78 (`EX_CONFIG`) before
    reading its request; it never falls back to running unconfined.
  - `BREDITOR_RELAY_WORKER_SANDBOX=0` is a new development opt-out that
    leaves workers unconfined. `serve` and `serve-documents` print a warning
    when it is set and refuse to start when it is combined with `--public`.
    `0` was previously refused at startup.
  - Public serving is supported on Linux only. macOS is a development
    platform where the Seatbelt sandbox stays opt-in (`=1`); other platforms
    are unsupported for public serving. `--public` off Linux starts with a
    warning.
  - Values other than unset, `0` and `1` are still refused. See
    [Worker sandbox](docs/DOCUMENT_SERVER_API.md#worker-sandbox).

- **Email tables at phone width and `border="0"` re-import.**
  - Cells of a fluid email table (one wider than the content column) now
    also shrink their padding and text with a narrow viewport:
    `padding:clamp(2px,1vw,6px) clamp(2px,1vw,8px);font-size:clamp(12px,3.4vw,16px)`
    after the ordinary decoration. On a 360–400 px phone an 8-column table
    gets about 4 px padding and 12–14 px text, so day names and short values
    stay on one line and no cell overflows (Chromium, Firefox and WebKit). From
    a 600 px viewport up, and in clients without `clamp()`, cells look as
    before. Real-client rendering is unverified (corpus `10-wide-table`).
  - `importHtml` and `importHtmlPage` now remove the exported
    `border="0" cellpadding="6" cellspacing="0"` of an email layout table
    (`role="presentation"`) like a data table's `border="1"` ones, so
    exported layout tables re-import without an `unsupported-attribute`
    notice. A `border` on any imported `<table>` that parses as zero under
    HTML's rules (`0`, `00`, ` 0`, `0px`) draws no border, as if absent, and
    is accepted silently; a non-zero, empty or unparsable `border` is still
    reported. Corpus `08-layout-preset` gains a two-column layout table.

- **The compact phone toolbar is now the default** (owner decision,
  2026-12-23). The rich and shared coordinators, and the `@breditor/editor`
  local and shared factories, use the compact toolbar layout unless the host
  opts out. Before, it was opt-in with `compactToolbar: true`.
  - **Phones.** Below 600 CSS px of toolbar width, the most used controls sit
    in one scrolling row with an Insert group, and the rest move into a
    "Show more items" (⋯) menu.
  - **Fit rule** (owner decision, 2026-12-23). By default (`compactToolbar`
    omitted, `true`, or an options object) the toolbar turns compact below
    the breakpoint only while its flat controls do not fit on one row. A
    small toolbar stays flat at any width where it fits on one row. The full
    116-control toolbar is still compact at 375 px. The one-row width is measured from
    the flat layout on width changes, web font loads and coordinator
    re-arranges. Turning flat again needs 16 CSS px of spare room, so the
    layout does not flip at the boundary. While a compact popup or toolbar
    form is open the fit rule waits until it closes, and switching keeps
    keyboard focus in the toolbar and never touches the editor selection.
    The new `compactToolbar: {fit: false}` option keeps the previous rule:
    compact whenever the toolbar is narrower than the breakpoint. The
    optional `fit` field on `RichCompactToolbarOptions` is an additive API
    change.
  - **Desktop.** At 600 px or wider, every control keeps the geometry it had
    in the flat toolbar. The controls now sit inside a
    `.breditor-toolbar-row` element, and `toolbarLayoutState()` returns a
    state object instead of `null`.
  - **Opt-out.** Pass `compactToolbar: false` to keep the flat toolbar at
    every width. Host CSS or scripts that rely on the flat toolbar's direct
    children may want this. Small custom toolbars that fit one row no longer
    need it.
  - **`toolbarLayout`.** A host that supplies its own `toolbarLayout` and
    leaves `compactToolbar` unset gets its layout, not the compact one, and
    no longer needs to opt out. Only an explicit `compactToolbar` (other than
    `false`) together with `toolbarLayout` still throws `TypeError`.
  - **Keyboard fix.** In every laid-out toolbar, Up and Down on a top-level
    text field (such as the image alt field) now move to the next or
    previous item, as they do in the flat toolbar. Before, they did nothing.
  - **Docs.** See
    [TOOLBAR_LAYOUT.md](docs/TOOLBAR_LAYOUT.md#compact-phone-toolbar).

### Other changes

- **Cold reopen of a full relay segment re-measured after the replay
  changes.** A relay room at its 258,049-record retained bound now reopens
  in seconds. Before PR #867 and the 2026-12-24 replay changes it took 294 s.
  The same opt-in retained-log workload again reached the bound and was
  refused there, and the room reopened exactly in 1.90 s. Three cold reopens
  of one 258,049-record role-change room took 1.06, 1.06 and 1.40 s, with a
  peak RSS of about 15 MB. The host was shared and heavily loaded (load
  averages 52.9 to 210). No code, limit or format changed. See
  [2026-12-24-native-relay-full-segment-cold-reopen.json](docs/archive/qualification/2026-12-24-native-relay-full-segment-cold-reopen.json).
- **Native Safari qualification can run automated through safaridriver.**
  `scripts/qualify-native-safari-webdriver.mjs` drives the existing
  native-safari clipboard and two-tab autosave fixtures in installed Safari
  with the plain W3C WebDriver HTTP API and no new dependencies. It accepts
  the same installed candidate (`--candidate` and `--receipt-sha256`) or
  archived trial receipt as `scripts/qualify-native-safari.mjs` and uses the
  same validators. It starts `safaridriver` on a free loopback port, deletes
  every WebDriver session it creates and stops only the `safaridriver` pid it
  started. It changes no Safari or system settings. Each round is a new
  session with three tabs on fresh loopback origins:
  - a clipboard trial: native Command-C, Command-V and Command-X through
    Safari's responder chain, a Command-V of the cut text into a separate
    field, save and reload, then two Undos and two Redos;
  - an autosave trial: trusted typing, writer exclusion in a competing tab the
    writer opens, closing the writer, draft takeover, Undo/Redo and a second
    reload.

  The run replaces the macOS general pasteboard. After each clipboard trial it
  checks that the pasteboard holds the cut text, and at the end it restores
  only the plain text that was there before. A pre-qualification run on main
  on 2026-12-24 passed 10 of 10 trials in 5 sessions with Safari 26.6.2 on
  macOS 26.6.2
  ([record](docs/archive/qualification/2026-12-24-native-safari-webdriver-prequalification.json)).
  It used the clean main build a736c54c as the installed candidate, which is
  14 commits before main 1a911800; no fresh build was made because the host
  had less than 15 GB of free disk. This is not the frozen-commit run.
  Some steps stay manual or are not covered:
  - the owner enables "Allow remote automation";
  - cross-tab handoff in a person's own standard window with persistent
    website data (each automation session gets a fresh data store that is
    discarded when the session ends);
  - clipboard exchange with other applications;
  - Safari's Paste permission callout (the fixtures never trigger it);
  - mouse and context-menu Copy, Cut and Paste.

  Safari drops input sent to an automation window that another window has
  hidden. The runner therefore brings its own window back to the front before
  each click and key chord. It counts those reactivations and any repeated
  clicks in the report. Before that fix, 4 of 6 local runs lost a click. After
  it, 9 of 11 runs passed. One run failed the fixture's "Final reload used
  different Wasm" check, which now reports the Wasm it observed. In the other,
  Safari did not bring the window to the front within 20 s while another app
  was frontmost. Each fixture instruction now carries a step number, so the
  driver can tell repeated instructions apart. The browser-reliability and
  final-rc gates stay open, and the final run uses the frozen pre-tag commit.

- **The documented nginx configuration for the relay now accepts assets over
  1 MiB.** The nginx block in
  [Behind a reverse proxy](docs/PRIVATE_RELAY_DEPLOYMENT.md#behind-a-reverse-proxy)
  had no `client_max_body_size`, so nginx's 1 MiB default refused every
  larger asset upload (the relay accepts up to 10 MiB) with its own `413`.
  It now sets `client_max_body_size 10m`. A local Docker dry run with real
  nginx 1.30 and Caddy 2.11 found this. The same run also checked WebSocket
  sessions, document REST, per-client `connectionsPerAddress` attribution,
  spoofed headers and graceful drain through both proxies. A second dry run
  booted the reference Compose service and systemd unit. New scripts
  `scripts/relay-proxy-dry-run.mjs` and `scripts/relay-deploy-dry-run.mjs`
  repeat both runs. The deployment guide also notes what clients see at the
  limits behind a proxy, and that the relay sends no pings, so nginx's
  `proxy_read_timeout 1h` is needed for idle sockets.

- Release records (owner decisions 2026-12-23): the Windows IME composition
  check is waived for V1. V1 relies on the automated composition-event tests
  in Chromium, Firefox and WebKit, and Windows IME on real hardware is
  documented as unverified. `npm run rc:device-check:record` now marks the
  `os-input-windows-ime` item "waived" with that reason unless a Windows
  result is submitted, and `scripts/check-v1-readiness.mjs` requires the
  `final-rc` acceptance to state the waiver instead of naming Windows IME as a
  required manual check. The JavaScriptCore idle `Object.is` defect will not
  be filed upstream; the workarounds stay. The V1 relay deployment target
  (one Linux x64 VM with the reference systemd unit, rooms on local SSD,
  backups to S3-compatible object storage) is recorded in
  docs/V1_RELEASE_PLAN.md and docs/STORAGE_RESTORE_REHEARSAL.md.

- Repository tooling: two new opt-in installed workloads time history at its
  limits and one past. `BREDITOR_INPUT_LATENCY_WORKLOAD=undo-capacity` covers
  local Undo at 100 and 10,000 entries and the 1,000-entry checkpoint.
  `BREDITOR_EDITOR_ROLLOVER_UNDO_WINDOW=1` covers the shared one-predecessor
  Undo window.
  `node scripts/check-supported-limit-coverage.mjs [--list-gaps]` checks that
  the newest supported-limit coverage map covers every row in
  `docs/SUPPORTED_LIMITS.md` and `docs/SUPPORTED_HISTORY_LIMITS.md`. With
  `--list-gaps` it also lists the limits that have no record yet.
  In Chromium, the `undo-capacity` workload now records the JS heap, DOM
  nodes and Wasm memory left after garbage collection at each phase. It
  fails if they grow past the 10,000-entry limit, and it labels a renderer
  crash with the phase it happened in.

- Repository tooling: the experimental heading and flat-list demos open
  again. Since the reference demo stopped passing the Wasm view to
  `createDemoProfile` (late November), the heading and list profiles,
  which the demo builds swap in, threw on their semantic-profile
  preflight, and every test in `tests/headings/demo.spec.ts` and
  `tests/lists/demo.spec.ts` failed with `browser_editor.setup_failed`.
  The demo passes the view again, and all three profiles now share one
  `CreateDemoProfile` signature that `tsc` checks. Both suites, axe scans
  included, now run on every PR in Chromium, Firefox and WebKit, in the
  browser action-state job, each against a freshly built and qualified
  experimental candidate. The experimental heading, flat-list and
  nested-list builds now accept Rolldown's `[log] ` version prefix under
  `CI=true`, as `build-wasm-package.sh` already does.
  `npm run typecheck:demo:lists` passes again.
  The reference app's gzip JavaScript grows by 2 bytes (224,920 of
  225,000).

- **The document server can enable a room's review (comment) lane.** The
  relay's reference document server adds `POST /documents/v1/rooms/{room}/review`
  (owner only) and `GET /documents/v1/rooms/{room}/review` (Reader). Before,
  only a host `with_room` call could turn the lane on, so REST-only hosts
  could not use comment threads.
  - **Enable** appends the same durable `EnableReviewV1` record as
    `Room::enable_review`. It answers `201` the first time and `200` with the
    same descriptor after that, without appending again.
  - **Quota and usage.** Like a role grant, it is refused at the owner
    tenant's byte quota (`403 quota_exceeded`). The room is measured again
    inside the transaction, so `usage.storedBytes` is current when the reply
    arrives.
  - **Sockets.** Sockets that negotiated a review capability get
    `reviewChanged`. A `reviewV1` socket can authenticate from then on.
  - **Limits.** There is no disable route, because the relay has no way to
    turn the lane off. See [the review lane](docs/DOCUMENT_SERVER_API.md#review-lane).
- **The document server can grant comment roles.** The relay's reference
  document server adds `PUT /documents/v1/rooms/{room}/members/{principal}/review-role`
  (owner only) with `{ "role": "comment" | "moderator" | null }`. It appends
  the same durable `GrantReviewV1` record as `Room::grant_review` and the
  socket `reviewGrant`, fences the principal's review leases and sends
  `reviewChanged`. Before, only the host or a socket could grant comment
  roles.
  - **Typed refusals.** `403 permission_denied` for anyone but the owner,
    `409 owner_role`, `409 service_principal`, `409 review_not_enabled`,
    `404 unknown_principal` for a grant to a principal without document
    access, `409 review_account_budget` past the existing 1,024-principal
    review budget, and `403 quota_exceeded` at the owner tenant's byte quota.
  - **Metering.** Only a changed grant is metered; a revoke or no-op is never
    refused by the budget or quota, and a former member's role can still be
    revoked. See [Review roles](docs/DOCUMENT_SERVER_API.md#review-roles).
- **The storage restore rehearsal seeds and verifies comment threads.**
  `scripts/storage-restore-rehearsal.mjs` now enables the handbook room's
  review lane and grants the editor a comment role over REST, then two
  comment authors write two threads with five messages, one thread
  resolved. After restore it requires the threads, replies, authors and
  resolved state, the lane's whole accepted history and every author's review
  clock to be identical. A post-backup reopen and reply must be absent. Both
  authors resume with their pre-backup review credentials, an exact frame
  retry returns its original sequence, and new comments are admitted. The
  native rehearsal client gains review-session operations.
  It also seeds a thread anchored to a block and one anchored to a text range
  whose text is then edited before and inside the range. After restore, every
  anchor must resolve to the same block, range offsets, original quote and
  covered text on the relay (a replica joined from its catchup) and in both
  authors' replicas. A post-backup range-anchored thread must be absent, and
  a new range-anchored thread after resume must resolve the same everywhere.
  The native rehearsal client's `reviewAct` accepts a native review anchor
  target, and its new `anchorRead` op resolves anchors and reads their quotes.
  It also seeds six orphaned and table-cell threads before the backup: a
  range whose text is then deleted (orphaned, `range_collapsed`), a
  paragraph node that is then deleted, a row grid whose row is then deleted
  and a range in a cell whose column is then deleted (all orphaned,
  `target_deleted`), a range inside one cell edited before it, and a
  single-cell grid. Before the backup, after restore and after resume each
  must resolve exactly as recorded: orphans keep their reason and original
  quote and are never attached to another target, and the table anchors
  keep their cell, offsets and covered text. After restore each of the six
  takes a reply and a resolution.
- **Relay trusted reverse proxies (opt-in).** `serve` and `serve-documents`
  take `--trusted-proxies CIDR[,CIDR...]` or `BREDITOR_RELAY_TRUSTED_PROXIES`
  (owner decision, 2026-12-23), and `--trusted-proxy-header
  x-forwarded-for|forwarded` or `BREDITOR_RELAY_TRUSTED_PROXY_HEADER`
  (default `x-forwarded-for`; an invalid value stops start-up; owner
  decision, 2026-12-24). Unset or empty, nothing changes: forwarded headers
  are ignored and every limit keys on the TCP peer.
  - **Client address.** Only for a request whose TCP peer is in a listed
    network, the client is read from the selected header only:
    `X-Forwarded-For`, or `Forwarded: for=` (RFC 7239, quoted IPv6 and ports
    included). The other header is never read, with no fallback between
    them, so a client's copy passed through by the proxy does not count. The
    list is walked from the right past trusted hops. Absent, oversize (over
    8 KiB or 32 hops), malformed, `unknown` and obfuscated values fall back
    to the proxy's address. Other peers' headers are never read.
  - **Limits.** The connection cap, failed-authentication budget and IPv6
    /64, NAT64 and IPv4-mapped grouping key on that client. Connections from
    a trusted proxy take no slot on accept. Each request or upgraded socket
    holds one of its client's slots instead, and one past the cap gets
    `429 rate_limited`, `quota: "connectionsPerAddress"`.
  - **Reports.** The address report and the `listening` event gain a
    `trustedProxies` section (with the header read) only when proxies are
    configured. The PROXY protocol is not supported. Embedders use
    `TrustedProxies` (and `with_header(ForwardedHeader::Forwarded)`) with
    `DocumentServer::set_trusted_proxies` or
    `ConnectionGuard::set_trusted_proxies`. See
    [Behind a reverse proxy](docs/PRIVATE_RELAY_DEPLOYMENT.md#behind-a-reverse-proxy).
- **Relay address groups for special IPv6 ranges.** The per-address limits of
  `serve` and `serve-documents` (connection cap, TLS handshake caps,
  failed-authentication budget) no longer put every link-local peer into one
  `fe80::/64` group:
  - **Link-local** (`fe80::/10`) peers are grouped by their /64 and the
    interface they arrived on (the kernel's scope id). All link-local peers
    of one interface still share one group, because any host on the link
    chooses its own interface identifiers; peers on another interface have
    their own. `ipv6PrefixLength: 128` still makes every address its own
    group.
  - **NAT64** well-known-prefix peers (`64:ff9b::/96`) now count as their
    embedded IPv4 address, as IPv4-mapped peers already did. Before, every
    IPv4 client behind a stateless translator shared one /64.
  - Unique-local, loopback, 6to4 and Teredo peers keep grouping by prefix.
    Forwarded-address headers are still not read. See
    [DOCUMENT_SERVER_API.md](docs/DOCUMENT_SERVER_API.md#connection-and-address-limits).
- **Faster relay writer-group admission and cold room replay.** The relay
  admits every writer group through full native admission, both live and
  again when it replays a room at start-up. Each group used to fork the
  room's whole replica twice: once for the staged candidate, and once more
  inside that candidate to receive the group. It also hashed the author's
  whole history twice. Now the staged candidate receives the group directly.
  The next group's claimed previous digest is compared with the prefix
  digest that the last receipt computed fresh for the same boundary.
  - **Unchanged checks.** Every group still runs the full semantic
    admission and adoption validation. Its receipt is still compared with
    the durable log record, and one prefix digest is still computed fresh
    per group. Log, receipt and digest formats are unchanged.
  - **Measured.** On the restore-rehearsal rooms (a journal room with 950
    entries), relay start-up to `/health` fell from 14.1 s to 8.2 s in
    three interleaved runs each on a quiet host. On a loaded host it fell
    from 20.5–29.2 s to 11.0–16.5 s. All of that time was room replay
    before `listening`; the rehearsal's `/health` wait added 20–60 ms.
    The full local rehearsal now passes 87 of 87 checks with an 8.3 s
    loss-to-verified RTO, and its seed phase is faster too (24 s), because
    live admission uses the same path.
  - **Still open.** Replay still forks and re-materializes the document
    once per group, so start-up time still grows with the square of a
    room's history.
- **Relay cold start no longer re-checks every log file for every replayed
  record, and replays writer groups without a staging fork.** Cold start of a
  generation-log room (`Room::open_log_generations` and the recovery paths
  built on the same replay) used to run the log's full custody guard before
  every replayed role change, registration, restriction, review or
  suggestion record. That guard checks every sealed generation and manifest,
  so its cost grew with the room's history and start-up grew with its
  square.
  - **Custody.** Replay now runs that full guard when it opens the log and
    again, with the complete inventory check, before the room can be used.
    Between those two checks it reads only through the already checked
    handles, and the room is private: it appends and publishes nothing.
  - **Writer groups.** Each durable writer group is now admitted directly
    into the private replica that replay is rebuilding
    (`RichReplica::replay_durable_writer_group` and `_v2`). It is no longer
    staged on a full copy of that replica first. All checks of live admission
    still run: decode and authority, the claimed previous digest, the
    integrated boundary and dependencies, import, the semantic record, full
    adoption validation, complete integration, the group digest and a freshly
    hashed receipt compared with the durable record. A failed replay
    discards the room, as before.
  - **Prefix memo per author.** Each author's last fresh receipt digest is
    now kept separately, so interleaved authors no longer hash their whole
    history again to check a claimed previous digest. It is derived state
    that is never journaled, and cold replay rebuilds it.
  - **Unchanged.** No log, receipt, digest, wire or fingerprint format
    changed, and live admission still stages and fences every group.
  - **Measured.** See
    [2026-12-24-native-relay-restart-scaling.json](docs/archive/qualification/2026-12-24-native-relay-restart-scaling.json).
    The measurements were interleaved under the measurement lock on a shared,
    loaded Apple M1 Pro, and each figure is the minimum cold reopen. Rooms
    of role changes reopened in 0.14, 0.06, 0.11 and 0.27 s at 10,000,
    20,000, 40,000 and 80,000 records, where they took 0.86, 2.03, 7.82 and
    27.99 s before. That is 0.1–0.7 µs per record instead of 88–415 µs.
    Writer-group rooms of 900 groups reopened about 1.6 to 3 times faster:
    9.44 s → 4.39 s (original transport, one author), 9.46 s → 3.55 s
    (two authors), 17.5 s → 9.4 s and 17.6 s → 6.2 s (atomic V2).
  - **Still open.** A writer group's replay still costs time in proportion
    to the document and the author's history, so writer-group replay still
    grows faster than linearly. Every group re-materializes and validates the
    whole document, as live admission does. Its receipt also hashes the
    author's whole history, because the receipt digest format covers the
    whole prefix.
- `exportEmailHtml` fixes two layout bugs found while building the email
  client corpus:
  - **Phone width.** The preset content column is now fluid
    (`width="100%"` with `width:100%;max-width:<preset width>px`), so it
    shrinks to a 375 px phone screen instead of scrolling sideways at its
    fixed width. Outlook's Word engine ignores `max-width`, so a fixed-width
    table inside MSO conditional comments (`<!--[if mso]>`) keeps its
    column at the preset width. Images already scale into the column.
    `importHtmlPage` recognizes the new exact layout; the earlier
    fixed-width layout now converts as ordinary HTML.
  - **Own direction.** A block with its own `dir="ltr"` or `dir="rtl"` and
    no alignment now aligns to its own start (left or right) instead of
    inheriting the page's or a table cell's physical alignment. The export
    writes `text-align:left` or `right` right after `direction`, and the
    email import removes it there. An explicit alignment still wins.
- `exportEmailHtml` no longer lets a wide table make the whole message
  scroll sideways. A table whose authored columns add up to more than the
  content box (the preset width less the 24 px padding on each side, or
  552 px without a preset), and every table nested in one, is written fluid:
  `width:100%;max-width:<authored total>px;table-layout:fixed`, each `<col>`
  keeps its `width` attribute and repeats it as a CSS percentage of the
  total, and its cells add `word-break:break-word;overflow-wrap:anywhere`.
  An 8 x 200 px table now fills a 375 px phone's 303 px content box and a
  600 px column's 552 px one. Tables that fit are written exactly as before.
  Outlook's Word engine ignores `table-layout` and `max-width` and keeps the
  pixel column widths inside its fixed-width MSO column; real-client
  rendering is unverified and is the new corpus document `10-wide-table`.
  `importHtml` and `importHtmlPage` recognize the exact fluid form and
  re-import it with the same widths and no notices; an edited one converts
  as ordinary HTML with notices.
- **Compact phone toolbar (opt-in).** The rich and shared coordinators, and
  the `@breditor/editor` local and shared factories, accept
  `compactToolbar: true` or `{breakpoint, primary}`. It makes large toolbars,
  such as the full V6 standard toolbar (116 controls), usable at phone width.
  - **Narrow toolbars.** Below a toolbar width of 600 CSS px by default, the
    most used controls stay in one horizontally scrolling row with an Insert
    group. Every other control moves into a "Show more items" menu button,
    grouped as Edit, Format, Table and Tools.
  - **Wide toolbars.** These look exactly like the plain toolbar.
  - **Activation.** Measured on the toolbar's own width, without user-agent
    sniffing.
  - **Keyboard and screen readers.** The toolbar keeps `role="toolbar"` and
    one roving tab stop. The menu button has `aria-haspopup="dialog"` and
    `aria-expanded`. Arrow keys move through it, and Escape closes it and
    returns focus to the button.
  - **Touch.** Targets are at least 44 × 44 CSS px. Taps keep the editor
    focus and selection. Open popups fit the visual viewport when an
    on-screen keyboard is up.
  - **API.** Additive: a new option and `toolbarLayoutState().compact`. The
    experimental rich-content package also exports `planRichCompactToolbar`,
    `RICH_COMPACT_TOOLBAR_PRIMARY` and `RICH_COMPACT_TOOLBAR_BREAKPOINT`.
    Combining `compactToolbar` with `toolbarLayout` throws `TypeError`.
  - **Behavior fixes.** Clicking a group button nested in a toolbar overflow
    menu now opens that group instead of closing the menu. A pointer press
    on a disclosure button no longer closes the open popups before its own
    click runs.
  - **Docs.** See
    [TOOLBAR_LAYOUT.md](docs/TOOLBAR_LAYOUT.md#compact-phone-toolbar).
  - **Device check page.** Its full-toolbar mode now uses the compact
    layout.
- Editors now mount on pages served over plain HTTP from a LAN address (for
  example `http://192.168.1.20:5173`). Browsers only provide
  `crypto.randomUUID` and `crypto.subtle` in secure contexts (HTTPS,
  `localhost` and loopback addresses):
  - `@breditor/editor`, `@breditor/collaboration` and
    `@breditor/experimental-rich-content` no longer call `crypto.randomUUID`
    directly. Generated ids (empty document and block ids, command namespaces,
    footnote and note ids, image and whiteboard ids, dialog element ids) come
    from one helper. It uses `crypto.randomUUID` when the page has it and
    otherwise builds the same RFC 4122 version 4 UUID from
    `crypto.getRandomValues`. Id formats are unchanged.
  - The React reference app opens with autosave off ("Autosave is off.")
    when `crypto.subtle` is missing, instead of failing startup with
    `browser_editor.setup_failed`. The `@breditor/browser` persistence option
    still requires a `SubtleCrypto` digest.

  Features that hash bytes with `crypto.subtle` still need a secure context:
  rich image ingest, asset archives, backups, segmented shared-session
  journals and the collaboration recovery, inventory and relay asset
  requests. Markdown paste's explicit
  `navigator.clipboard.readText()` request is skipped when the API is absent.
  A new Playwright test loads the reference app from
  `http://breditor-lan.test:8080` in Chromium, Firefox and WebKit, checks
  that the page is not a secure context, and types into the editor.
- The document server's tenant usage (`usage.storedBytes` in
  `GET /documents/v1/usage` and `/documents/v1/tenants/usage`) is now
  current right after every storage change. Before, enabling a room's
  version catalog, publishing a version over REST, an automatic version
  snapshot, a host `with_room` transaction and an asset retention sweep
  left the figure at its old value until a later write re-measured the
  room, so the byte quota was also checked against that old value. These
  paths now re-measure the room as soon as the change is durable: one
  `stat` of the room log, or a walk of the raster store off the async
  workers for sweeps. Socket edits are unchanged.
- Rich paragraphs and headings with at least 65,536 UTF-16 units of text now
  render with `writingsuggestions="false"`, in local and shared editors. WebKit
  on macOS sends the whole paragraph around the selection to the system
  spelling service as a writing-suggestion request after each edit. Near the
  1 MiB text-leaf limit the service falls behind, and the browser UI process
  keeps a paragraph copy for each pending request; a Playwright WebKit probe
  recorded about 0.9 GiB of growth a minute. The attribute is only on those
  large blocks and comes off when the block shrinks below the limit. The
  surface, smaller blocks and ordinary documents keep the browser and host
  default. Hosts cannot turn suggestions back on for those blocks. This
  changes default behaviour for very large paragraphs (owner approved
  2026-12-23). An unlocked-session re-measurement at normal host load did
  not reproduce the memory growth on either side, but the change stops a
  steady ~17% AppleSpell CPU load on near-limit paragraphs (see
  [docs/SIZE_BUDGETS.md](docs/SIZE_BUDGETS.md)).

- Rich editing at the supported limits is faster in more cases:
  - **Top-level paragraphs.** When an edit changes only the text runs of
    one top-level paragraph, the native core validates only that
    paragraph, not the whole document. The encoded-size count compares a
    rebuilt run list by value.
  - **Documents with host-resolved images.** These now keep the run
    patch that other large documents use. An edit there no longer
    re-renders the surface or asks the host to resolve every image again;
    `refreshAssets()` is still how to retry them.
  - **Just-ingested assets.** `RichAssetStore.resolve()` serves an asset
    that the same store has just ingested from the admitted bytes,
    instead of reading the record back from IndexedDB. A record removed
    in the meantime still resolves to `undefined`.

  Output, errors and limits are unchanged, and every other shape takes the
  full path as before.

  Measured in the installed input harness against a same-session `main`
  baseline:

  | Limit | Chromium | Firefox | WebKit |
  |---|---|---|---|
  | 100,000-node limit, p95 | 17.2–76.8 ms (was 23.7–85.2) | 38–60 ms (was 93–133) | 17–38 ms (was 24–47) |
  | 1,024 images, p95 | 1.6–4.9 ms (was 54.8–70.3) | 4–6 ms (was 56–74) | 2–4 ms (was 40–58) |

  Chromium typing at the node limit (55.9–76.8 ms) is still above the
  50 ms paragraph reference. The cause is in the engine: Chromium updates
  the text input state synchronously when the caret moves during a key
  event. The media-limits harness now runs without Playwright tracing,
  which had made WebKit's 100 MiB insertion about four times slower.
  These are local Apple M1 Pro observations. No budget or supported size
  changed. See
  [SIZE_BUDGETS.md](docs/SIZE_BUDGETS.md#remaining-supported-limits-by-engine).

- Repository tooling: adding or removing a `scripts/*.test.mjs` file no
  longer changes `scripts/fixtures/candidate-plan-snapshot.json`, unless it
  changes the number of packed script-contract groups. The snapshot shows
  the fixtures that a packed group builds as one marker. The snapshot test
  checks that each group builds exactly the fixtures its own files need.
  The React demo, editor, list and heading browser suites now run axe
  through `experiments/axe-builder.mjs`, as the other browser suites
  already do, so Firefox scans no longer hit the Playwright result
  corruption fixed in #850. `docs/SIZE_BUDGETS.md` now gives the current
  near-limit memory measurements (12.75 MiB of Wasm in Chromium, not the
  114.69 MiB measured before #814) and cites merged commits for those
  records. No package or API changes.

- Release tooling: a release-candidate device check kit for the real-device
  checks on the RC checklist (touch, dictation, soft keyboards and IMEs).
  `npm run rc:device-check` serves a guided page with the real local document
  editor to phones and other computers on the local network. For each step the
  page records the tester's Pass, Fail, Note or Skip together with the editor's
  document, selection and an input-event log. `npm run rc:device-check:record`
  turns the results into a dated record under `docs/archive/qualification/`.
  See `docs/RC_DEVICE_CHECKLIST.md`. No package or API changes.

- Fix: cross-reference fields in DOCX and ODT exports now update to Breditor's
  values in Microsoft Word and LibreOffice Writer. A live check
  (`scripts/check-office-cross-references.mjs`, record
  `docs/archive/qualification/2026-12-23-office-cross-references.json`) found
  three exporter bugs, now fixed. DOCX endnotes are numbered 1, 2, 3 in the
  section properties as well, because Word ignored the settings-level format
  and showed and referenced them as i, ii, iii. A note's above/below reference
  is now `REF \p` of the bookmark around the note's mark, because Word updated
  `NOTEREF \p` to "1 above". DOCX import reads it back as the note reference.
  In ODT, a block bookmark that a field names is now a range, because Writer
  updated a text reference to a point bookmark to empty text. A note's
  above/below reference is now a `direction` bookmark reference to a point
  just before the citation, because Writer measured `text:note-ref` direction
  from the note body at the page foot. No format or schema fingerprint changes.
- Behaviour change: DOCX and ODT exports write heading and bookmark number
  references as Breditor's number in static text, linked to the target, with a
  `removed-content` loss notice (owner decision 2026-12-22). They are no longer
  `REF \n` or ODF `number` fields, which Word updated to `0` and Writer to
  empty text because exported headings carry no list number. Exported headings
  gain no list numbering. A re-imported DOCX keeps the number as plain text.
  Word-authored `REF \n` fields still import as number references. No format
  or schema fingerprint changes.
- Reference relay hardening (no behaviour change for existing hosts):
  `experiments/relay/deploy/` adds reference host confinement for operators, a
  hardened systemd unit and an unprivileged, read-only-root container image
  and Compose service, documented under "Host confinement" in
  `docs/PRIVATE_RELAY_DEPLOYMENT.md` and checked by
  `scripts/relay-deploy-examples.test.mjs`. A new native test checks the
  per-address limits' IPv6 /64 grouping from real IPv6 peers (skipped on hosts
  without IPv6). A nightly macOS CI workflow (also manually dispatchable, not a PR check) runs
  the opt-in worker sandbox tests. The
  `relay_segment_functional` fixture's room mirror now applies the relay's own
  worker limits and confinement, so the recovered-discussion qualification
  exercises a confined mirror. Stale relay docs no longer list import-worker
  isolation as missing or `serve-documents` as loopback-only. The proxy
  address trust, sandbox default and Linux-only platform decisions are still
  open.

- Behaviour change: the `pasteDocumentClipboard` and
  `replaceDocumentClipboard` request limit is now 2 MiB (2,097,152 bytes),
  down from 4 MiB, in the local editor and the shared owner. The 4 MiB limit
  could not be reached: the 1 MiB rich clipboard limit refused any request
  above about 2 MiB first with `breditor_rich.document_limit`. A request
  larger than 2 MiB and up to 4 MiB now gets
  `breditor_rich.document_clipboard_request_budget` in the local editor, and
  the request-bytes limit refusal in the shared owner, instead of the
  clipboard's `document_limit`. A request of exactly 2 MiB passes the
  request check; it pastes if its clipboard fits 1 MiB and otherwise still
  gets `document_limit`. The 1 MiB clipboard limit is unchanged. No format,
  schema fingerprint or wire code changes.

- Bug fix: Document V2 JSON now carries the supported node depth of 64.
  Before, a load accepted flow text only down to node depth 62 (serde_json's
  fixed 128-level nesting guard counts about two JSON levels per document
  node), so the editor's own `view().documentJson` at depth 64 was refused on
  reopen with `breditor_rich.document_rejected`, and a depth-65 document got
  `document_rejected` instead of the documented `breditor_rich.document_limit`.
  The document preflight now bounds recursion with its own node-depth and
  property-depth checks (the property depth it admits is capped at 128 even
  when a host configures more), and the owned decode after it relies on that
  bound. Depth 64 round-trips through Document V2 JSON and checkpoints; depth
  65 and deeper get `document_limit`. Document V1, rich checkpoint history
  nodes and clipboard roots use the same bounded decode. No format, schema fingerprint
  or wire code changes. serde_json's `unbounded_depth` feature is enabled; it
  adds no dependency.

- Bug fix: a local edit can no longer grow a rich document past the
  supported 16 MiB encoded Document V2 limit. Before, typing one character
  into a document of exactly 16,777,216 encoded bytes was committed, after
  which `view()` and keyboard Undo failed with `breditor_rich.document_read`
  and every later command with `breditor_rich.stale_observation`, so the host
  could no longer read or save the document. The local owner now measures the
  encoded size when each edit is committed and refuses growth past the limit
  with `breditor_rich.document_limit`; the document, selection and history
  are unchanged and the editor stays usable. An edit to exactly 16 MiB is
  admitted, and an edit that keeps or shrinks a larger document still is
  (growth only, like the image count). The check counts only changed branches.
  Rust: `RichLocalSessionError::EncodedSizeLimit` and
  `breditor_core::codec::DocumentV2SizeMemo` are new. No format, schema
  fingerprint or wire code changes.
- Inserting an image file, or an image from a URL, that is wider or taller
  than 4,096 pixels no longer fails. Ingest admits rasters up to 16,384
  pixels per side and 32,000,000 pixels, but the insertion set the display
  size to the decoded size, and the native display size admits only 1–4,096
  per side. The insertion was refused with `breditor_rich.command_rejected`
  after the bytes were already stored. The local and shared insert paths
  (`insertImageFiles`, Image from URL, `insertSharedImageFiles`, shared Image
  from URL) now scale the initial display size down with its aspect ratio
  into that range, for example 16,000 × 2,000 is shown at 4,096 × 512. The
  stored raster is unchanged.

- `scripts/record-long-session-memory.mjs --engine chromium|firefox|webkit`
  runs the long-session memory workload in a Playwright-managed engine with a
  fresh profile, and `--process-rss` adds the summed `ps` RSS of the
  attributed browser processes with a per-process breakdown. Firefox and
  WebKit expose no heap, DOM counter or renderer binding, so those fields are
  null and only Wasm linear memory is compared with the approved budgets;
  process RSS is reported beside the renderer RSS budget and is not judged
  against it. Records now keep the host load averages. WebKit runs set
  `writingsuggestions="false"` on the document element and record it, because
  otherwise WebKit's UI process keeps a paragraph copy for every pending
  text-candidate request. The default Chrome run and `--v1-reference` are
  unchanged.
- Rich editing in very large paragraphs and documents is much faster. An
  edit now costs roughly the size of the edit, not the size of the paragraph
  or document. In a table cell, or at the root of a document of at least
  64 KB, only the runs that changed are re-rendered; this now includes
  formatted runs, and a text-only change updates the text node in place.
  A native selection that already has the exact endpoints is not placed
  again, which avoids a forced layout. The native core reuses the JSON of
  unchanged top-level blocks, the view record is read without its document,
  and the presentation model reparses only the blocks that changed. Output
  and behaviour are unchanged, and every other shape still takes the full
  path. In the installed input harness at the 100,000-node limit (nine
  paragraphs of 10,000 runs), typing, paste and Undo p95 went from
  425–526 ms to 21.4–59 ms in Chromium, 569–661 ms to 91–119 ms in Firefox
  and 480–492 ms to 23–42 ms in WebKit, against a same-session baseline.
  At 8 MiB of text, Firefox went from 224–240 ms to 31–48 ms. These are
  local Apple M1 Pro observations. No budget or supported size changed.
  The additions are non-breaking: `DocumentJsonCodecV2::encode_cached` and
  `DocumentJsonCache` in `breditor-core`, and `viewMetadataJson()` and
  `documentViewMetadataJson()` on the experimental rich Wasm observation.
  An older Wasm runtime without them keeps the previous read path. See
  [SIZE_BUDGETS.md](docs/SIZE_BUDGETS.md#remaining-supported-limits-by-engine).

- `scripts/check-writable-relay-segment.mjs
  --participant-isolated-relay-discussion` adds the missing evidence for a
  successful recovered-discussion publication through an isolated room mirror.
  It runs the relay-discussion workflow from source without and then with
  edit isolation on the resumed recovered segment router, and requires equal
  answers, refusals, catalog entries and cold-restart read-backs, plus at
  least 13 mirror rehearsals with no mirror failure. Candidate qualification
  runs it as `portable-relay-isolated-discussion`. The existing
  `--participant-relay-discussion` run is unchanged.

- PR CI now runs the toolbar action-state boundary repair browser spec
  (`tests/browser/action-state-boundary-repair.spec.ts`) in Chromium,
  Firefox and WebKit on every pull request. The reviewed
  `@breditor/browser` tarball file list now includes
  `dist/wasm_repair_readers.{js,d.ts}`. The package already shipped these
  files, and the nightly package smoke check failed because the list did
  not include them.
- Relay worker sandbox opt-in. Starting the reference relay with
  `BREDITOR_RELAY_WORKER_SANDBOX=1` puts every built-in decode and edit-mirror
  worker (`raster-worker-v1`, `document-worker-v1`, `room-mirror-v1`) in the
  operating system's process sandbox before it reads untrusted bytes. (Since
  2026-12-23 confinement is the default on Linux; see "Relay worker sandbox
  on by default" under Changed.) On macOS the
  worker enters a deny-all Seatbelt profile through `sandbox_init` (new
  in-tree, dependency-free crate `experiments/relay/worker-sandbox`), so it
  cannot open, create or list files, use sockets or start processes. On Linux
  the existing seccomp filter is always on and already denies these, so the
  variable changes nothing there. The relay passes this one variable through
  to workers whose environment is otherwise cleared. Any other value (other
  than the later development opt-out `0`), or the
  variable on a platform other than Linux and macOS, makes the CLI refuse to
  start and a worker refuse its request. Seatbelt does not limit I/O on
  descriptors the worker already holds or which system calls it makes, and the
  relay parent is not sandboxed. See
  [Worker sandbox](docs/DOCUMENT_SERVER_API.md#worker-sandbox).
- `@breditor/interchange/docx` now packages identical image bytes as one
  media part. A picture placed twice (for example an imported DOCX image
  pasted into the editor, where each placement gets its own asset
  generation, or two assets that hold the same bytes) used to export as two
  identical `word/media` parts. Both drawings now reference one part. The
  exported bytes are unchanged and one image relationship is written per
  package part. The host image loader is still called once per distinct
  asset binding. A deduplicated image counts once toward the package image
  count and total-bytes bounds, including the pre-load bound of
  `exportDocxWithImages`.
- `@breditor/interchange/odt` and `@breditor/interchange/epub` now package
  identical image bytes once too, like DOCX export. An ODT package stores
  one `Pictures/` file with one `META-INF/manifest.xml` entry that every
  frame references. An EPUB stores one `images/` file with one OPF manifest
  item (unique `image-N` ids), and every chapter's `img` references it. The
  bytes are unchanged and the host loader is still called once per distinct
  binding. A deduplicated image counts once toward the image count and
  total-bytes bounds, in the synchronous and asynchronous exports.
- Relay single-room `serve` abuse controls and full WebSocket frame
  accounting. `serve` now runs through the same guarded plaintext and TLS
  listeners as `serve-documents`, with the same always-on per-address
  connection cap, request-head deadline, TLS handshake caps, IPv6 prefix
  grouping, failed-authentication budget (`429 rate_limited`,
  `quota: "authFailures"`) and per-socket byte rate (`rate_limited`,
  `quota: "messageBytes"`), with the same defaults, ranges and refusal
  shapes. A new `limits` object in its `breditor/relay-operations` file tunes
  them with the document API's key names; `serve-documents` refuses that
  object (its limits stay in the document API configuration). `serve` writes
  an `address-limits` event with the aggregate counters when it stops.
  Embedders use the new `server::ConnectionGuard` and `ConnectionLimits`.
  On both commands, the per-socket byte bucket now charges every inbound
  frame: text, binary, ping, pong and close payloads plus a fixed 14-byte
  frame overhead each (a message's charge is capped at the bucket, so a full
  bucket still admits any single 6 MiB message). Pings also take a token of
  a new per-socket ping bucket, `socketPingsPerMinute` (default 60, range
  1–60000) and `socketPingBurst` (default 16, range 1–10000; defaults
  owner-approved 2026-12-22). A ping or pong past either bucket gets no
  relay pong and counts toward the existing close after 16 refusals in a row
  (the WebSocket library still keeps at most one automatic pong queued).
  Behind the guarded listeners every inbound WebSocket byte, fragments of
  unfinished messages included, is throttled at the socket byte rate with one
  largest message of slack by pausing reads. The address report gains
  `limits.socketPingsPerMinute`/`socketPingBurst` and
  `refusals.socketPings`, `socketsClosedForPings` and `socketReadPauses`.
  Existing clients that stay under the message limits are unaffected, but a
  text message now costs 14 bytes more than its length.
- Relay document server WebSocket byte rate. Every authenticated
  `/rooms/{room}/ws` socket now has an inbound text-byte token bucket, set by
  the new `limits` `socketBytesPerMinute` (default 64 MiB, range 1 MiB–64 GiB)
  and `socketByteBurst` (default 16 MiB, range 6 MiB–4 GiB). It is on by
  default, whatever listener serves the router. With a `tenants` block, each
  tenant also gets a shared bucket across its sockets:
  `messageBytesPerMinute` (default 256 MiB, range 1 MiB–64 GiB) and
  `messageByteBurst` (default 64 MiB, range 6 MiB–4 GiB). A message past
  either bucket gets the socket's `rate_limited` reply with the new quota name
  `"messageBytes"` and `retryAfter` and is not run (only its id is read); the
  socket stays open. A socket that keeps sending through 16 byte refusals in a
  row is closed. Every burst holds at least one 6 MiB message, so any single
  message fits a full bucket. The `addresses` report section gains these
  limits and `refusals.socketBytes` and `socketsClosedForBytes`; tenant usage
  gains the two limits and `abuse.refusals.messageBytes`. Additive on the
  document-server wire (the `quota` field is not part of the frozen
  TypeScript API). Behaviour change: a socket that sent more than 16 MiB in a
  burst, or more than 64 MiB a minute, is now refused; raise the limits for
  such clients. Also adds the missing native test that a `reviewSubmit` whose
  room mirror crashes or misses the deadline is charged to the tenant's
  `workerFailures` bucket.
- Reference relay edit isolation now covers recovered segment rooms and a
  recovered discussion's comparison with its retained original archive.
  `RecoveredRelaySegmentRoom::with_isolated_edits(executable, deadline)` gives
  the served room the same persistent confined `room-mirror-v1` worker as
  `serve --isolated-edits`, for every router it is later served through
  (`into_serving_router*`, handover commit and resume, portable activation).
  The mirror starts from the restored room's replica at its first rehearsal.
  For `POST /recovered-discussions/v1/threads/…` the relay reads the retained
  original (selected by `X-Breditor-Archive`) outside the room lock and sends
  its exact bytes to the mirror as a second frame after the request. The mirror
  checks them against the pinned size and SHA-256, restores the original,
  checks the packet's transcript and compares it with the room's accepted
  replica and review session, all before the relay runs the same code. It opens
  no file. A crashing, hanging or heap-exhausted mirror refuses the publication
  with `400 invalid_request` and leaves the room and its log untouched. An
  original over 128 MiB (`server::MAX_MIRRORED_ARCHIVE_BYTES`) is refused with
  `400 invalid_request` before any mirror work; this is a behaviour change for
  opted-in hosts, because without isolation the relay compares any retained
  original. Answers and durable records are otherwise unchanged. `ServerBackupHandle::edit_worker_stats` reports the
  mirror's counters. These single-room routers have no tenants, so failures
  are counted, not charged. A successful publication through the mirror has
  no native test, because its participant archive comes from the TypeScript
  SDK; the qualification script covers it. Defaults are unchanged.

- `@breditor/browser` now repairs a rejected toolbar action-state read caused
  by the same WebKit (JavaScriptCore) misread. When a boundary validator
  rejects the action states the toolbar uses for enabled and pressed state,
  at startup or after a command, the editor reads them once more at the same
  observation and publishes the re-read if it validates. Core errors and
  ownership faults are never re-read. A second rejection is contained as
  before: the toolbar keeps its last good state marked stale while the editor
  stays live, and a startup read still fails `open()` with
  `browser_editor.action_state_failed`.
  `BreditorBrowserEditor.getEngineBoundaryRepairs()` gains an `actionStates`
  count. Additive only (new property on an output type).
- `@breditor/browser` now repairs a live editing fault caused by the WebKit
  (JavaScriptCore) numeric misread in docs/WEBKIT_FAULT_RECOVERY.md. When a
  validator rejects an incremental projection update from the core, the
  editor reads the complete projection once more at the same observation,
  validates it like startup, fully re-renders it and continues. A rejected
  core selection is read once more. Each repair is one attempt; core errors
  are never repaired, and a second rejection faults as before. New
  `BreditorBrowserEditor.getEngineBoundaryRepairs()` returns
  `{projectionUpdates, selections}` counts (type
  `BreditorBrowserEngineBoundaryRepairs`). Advanced adapters built on an
  engine view that did not come from browser bootstrap keep the original
  fault. Additive only.
- `@breditor/editor` local, local document, shared and shared document
  openings validate the native inline catalog once more when the first
  validation rejects it, and report a recovered start through the new
  optional `onStartupRecovery` option (`RichStartupRecovery`). A second
  rejection throws the original error.
- Action-state value comparison, nested-list topology comparison and rich
  custom-block attribute admission no longer call `Object.is`.
- Real-browser GIF runs (tests only, no API change): the clean-installed editor
  now stores an animated GIF chosen as a file, pasted and dropped byte-exact in
  Chromium, Firefox and WebKit, renders it, and keeps it through Undo, Redo and
  a checkpoint reopen. Frame-bomb, composited-pixel-bomb, oversized and
  truncated GIFs, and a GIF past the store budget, are refused with the typed
  `RichImageIngestError` (`dimensions`, `raster`, `budget`) and the localized
  status text, storing nothing. A shared relay room delivers an animated GIF to
  a peer with its original bytes, and the native relay refuses a directly
  uploaded frame bomb. Fixtures are generated in-repo by
  `scripts/generate-gif-fixtures.mjs` (`--check` verifies them).
- Real-browser GIF runs now cover the remaining raster paths (tests only, no
  API change): in Chromium, Firefox and WebKit the clean-installed editor
  inserts an animated GIF through Image from URL and the CKBox, CKFinder and
  Uploadcare pickers, and uploads it through the HTTP and Uploadcare upload
  adapters against a local mock service, including a failed attempt and its
  retry. The original bytes and all three frames are kept in storage, in the
  rendered image, through a checkpoint reopen and in static output; the HTTP
  adapter records no service rendition for a GIF. A DOCX picture that is an
  animated GIF imports with its exact bytes and survives DOCX export and
  re-import.
- Printed output qualification now covers stored rich V6 running content.
  `scripts/check-measured-print-output.mjs` prints a V6 document twice in
  Chromium, Firefox and WebKit: once with a stored header, a
  `{page}`/`{pages}` footer and a different first page, and once after Undo
  leaves nothing stored. In Chromium the stored content replaces the host
  `runningHeader` and `pageNumbers`, page by page. With nothing stored, those
  options print again. Firefox and WebKit print no page-margin boxes, which is
  the recorded engine limit. See docs/PAGINATION_AND_PRINT.md.
- Relay document server abuse-control follow-ups. With `isolation.edits`, a
  room mirror that crashes, is killed at its heap cap or misses the deadline
  while rehearsing a request is now charged to the requesting principal's
  tenant `workerFailures` bucket. Once it is empty, that tenant's rehearsed
  WebSocket requests (`submit`, `presence`, `documentPresence`,
  `suggestionPublish`, `suggestionRevisionPublish`) get a `rate_limited`
  socket reply with `"quota": "workerFailures"` (the socket stays open), and
  its version restores and restore previews get `429` with the same quota,
  before any mirror work. `serve-documents` with TLS now serves through the
  new `DocumentServer::guarded_tls_listener`, which applies
  `connectionsPerAddress` before each TLS handshake. New `limits`:
  `tlsHandshakesPerAddress` (default 16) caps pending handshakes per address,
  and `tlsHandshakeTimeoutMillis` (default 10 s, as before) bounds each one.
  `ipv6PrefixLength` (default 64, range 32–128) groups IPv6 peers by prefix
  for every per-address limit, including `authFailures`; IPv4 and
  IPv4-mapped peers stay exact. The `addresses` report section gains these
  limits, `usage.tlsHandshakes`, and `refusals.tlsHandshakesPerAddress` and
  `tlsHandshakesTimedOut`. Additive only. Behaviour change: IPv6 clients in
  one /64 now share one per-address budget; set `ipv6PrefixLength` to 128 for
  the previous exact grouping.
- Reference relay edit isolation covers more decodes. With `isolation.edits`
  (or the new `serve --isolated-edits [--edit-deadline-millis MILLIS]` for the
  single-room relay), the room mirror now replays every durable log record at
  load, of every kind, through the relay's own replay code on a room with no
  storage, instead of only the seed and writer groups. It also rehearses
  WebSocket `presence` and `documentPresence` frames (with whiteboard
  sidecars), `suggestionPublish` packets, `suggestionRevisionPublish`
  revisions and document-server restore previews before the relay decodes
  them. Answers and durable records are unchanged. A crashing or hanging
  mirror refuses the request (`invalid_request`, or `400 invalid_request` for
  a preview) and leaves the room untouched. Embedding hosts get
  `server::IsolatedEdits`, `router_with_isolated_edits` and
  `router_with_asset_retention_and_isolated_edits`; `serve` writes
  `edit-worker-stats` at shutdown. Defaults are unchanged.
- Reference relay edit isolation now also rehearses WebSocket `reviewSubmit`
  comment frames, single-room `POST /document-versions/v1/publish` version
  packets and new `POST /recovered-discussions/v1/threads/…` packets. The room
  mirror keeps the room's review session as well as its replica, follows it by
  history family and accepted batch count, and prepares each comment frame
  from an author with a valid review lease before the relay does. A crashing
  or hanging mirror refuses a comment frame with `invalid_request` and an HTTP
  publication with `400 invalid_request`, and leaves the room and its log
  untouched. On the document server a mirror failure while rehearsing a
  comment frame is charged to the requesting tenant's `workerFailures`
  bucket, and an empty bucket refuses `reviewSubmit` before any mirror work,
  as for the other rehearsed requests. Answers and durable records are
  unchanged. A recovered
  discussion's comparison with its retained original archive still runs
  in-process: only recovered segment routers hold that archive, and they have
  no edit isolation.
- Relay document server abuse controls. `serve-documents` now serves through
  `DocumentServer::guarded_listener`, with new `limits`, which are on by
  default. `connectionsPerAddress` (default 256) caps open connections per peer
  IP. `requestHeadTimeoutMillis` (default 30 s) closes idle or slowly trickled
  HTTP request heads; upgraded WebSockets are exempt. The
  `authFailuresPerMinute`/`authFailureBurst` budget (60/30) answers every
  request from an address that keeps presenting refused credentials with
  `429 rate_limited`, `"quota": "authFailures"`. `socketsPerRoom` (default 64,
  as before) sets the per-room socket budget. With a `tenants` block, three
  new token buckets apply per tenant. Socket text messages
  (`messagesPerMinute`/`messageBurst`) get a `rate_limited` socket reply with
  `"quota": "messages"`. Room creations (`roomCreationsPerHour`/
  `roomCreationBurst`; archival does not refund) get
  `429 "quota": "roomCreations"`. Decode-worker crashes and timeouts caused by
  the tenant's input (`workerFailuresPerHour`/`workerFailureBurst`) get
  `429 "quota": "workerFailures"`, sent before any worker is spawned. Tenant
  usage gains an `abuse` object, and the administrator tenant report gains an
  aggregate `addresses` section. Existing refusal objects keep their shape.

- Rich language V6 slice 10 (interchange): DOCX export writes the stored
  running header and footer as header/footer parts with `PAGE` and
  `NUMPAGES` fields (and `w:titlePg` for a different first page);
  `readDocxPageContent` (`@breditor/interchange/docx-import`) reads them back
  for `setPageRunningContent`. ODT export writes master-page headers and
  footers with `text:page-number` and `text:page-count`.
  `exportHtmlPage(..., {pageContent})` adds `@page` margin boxes, and
  `pageRunningContentOf(documentJson)` reads the stored content. HTML and
  Markdown fragments never carry it (clipboard records hold no root content).

- Rich language V6 slice 10 (shared): shared V6 rooms edit the stored running
  header and footer. `SharedRichEditor.setPageRunningContent` publishes all
  five root properties as one owned field in one Undo step (concurrent
  replacements converge on one writer's whole content), the descriptor
  carries `pageRunningVersion: 1`, and the shared V6 toolbar gains the Header
  and footer control. The causal document gains a `document-fields` root map.

- V6 `targets-v1` caption numbers are now editable fields in DOCX and ODT
  instead of cached text with `removed-content`. When a document refers to a
  table or image caption's number, every caption of that label is written as
  `Table 1: …` (or `Figure 1: …`) around a Word `SEQ Table \* ARABIC` field or
  an ODF `text:sequence`, whose cached result is the caption's ordinal. The
  number reference is a `REF <bookmark> \h` of a bookmark around that `SEQ`
  field, or a `text:sequence-ref`. Labels without a number reference are
  written as before, and explicit caption sides keep their styles and
  placement. DOCX import removes the `Table 1: ` prefix from a caption it
  attaches to a matching table or image and binds the reference back as the
  caption's number. Other `SEQ` shapes keep their text with `field`. A note's
  body text still keeps its cached text with `removed-content`, because Word
  and ODF have no field that reproduces a note's body.
- `@breditor/browser` startup retries once when engine bootstrap or profile
  preflight rejects with `engine_bootstrap.invalid_profile_descriptor` or
  `engine_bootstrap.invalid_initial_projection`. Both rejections come from
  JavaScript validators reading values the Rust core produced
  deterministically. A JavaScriptCore fault can make those validators misread
  a value (docs/WEBKIT_FAULT_RECOVERY.md). The retry is a complete, independent
  attempt from the same input strings. When the retry also fails, the original
  rejection is returned. A recovered open reports the first rejection in a new
  optional `startupRecovery` field on the successful
  `BreditorBrowserEditor.open()` result, and on the bootstrap and preflight
  results of the advanced route. This is an additive API change (minor).
  Boundary validators no longer use `Object.is(value, -0)`. In JavaScriptCore
  that call takes the same native path as the reproduced fault. A misread
  there could make a valid `0` look like negative zero. This has not been
  observed; the change is preventive.
- Breaking under docs/API_CHANGE_POLICY.md (a closed output union grows;
  owner-approved 2026-12-18): `SharedNativeErrorCode` and `sharedNativeErrorCodes` gain
  `breditor_shared.document_limit`, `table_limit`, `image_limit`,
  `history_limit` and `payload_limit`. Shared limit refusals now carry these
  typed codes, chosen by the payload-free limit name, instead of the single
  `breditor_shared.limit`. That code remains for internal work budgets. A host
  catalog that only translates `breditor_shared.limit` still describes the new
  codes with its text. A document or table limit at shared open, restore, join
  or authoring now reports `feasibility budget exceeded: rich document limit`
  or `… rich table limit` instead of
  `contract violation: rich replica schema admission`. Every shipped locale
  translates the new codes. See docs/SUPPORTED_LIMITS.md#shared-owner-refusals.

- Client raster ingest refusals are typed. Paste, drop, file selection and
  image replacement throw `RichImageIngestError` (exported from
  `@breditor/editor`) with a `reason` (`size`, `type`, `dimensions`, `raster`,
  `budget` or `count`) and the code `breditor_rich.image_ingest.<reason>`,
  instead of an untyped `Error`. English messages are unchanged, but
  `String(error)` now starts with `RichImageIngestError:`. Status lines show
  the new `imageIngestRefused*` catalog strings, translated in every shipped
  locale. An image URL insertion that fails at ingest now reports `size` or
  `type` when the ingest refusal was a size or type refusal, instead of always
  `raster`.
- Compatibility: shared input-rule journals written by the original hosted
  `f715175` SDK are now a frozen fixture. That SDK is the pinned combined
  shared input-rule reader. The current runtime reopens the explicit and
  `typing-v1` rule journals byte-for-byte and replays their history exactly.
  This is checked natively, in the installed consumer and in the browser. A new
  probe checks the shared upgrade and rollback routes against a current hosted
  archive: the pinned SDK reopens current rich language 3 and 4 rule journals,
  a mixed-version room converges, and the pinned SDK refuses rich language 5
  and 6 journals. No API or format changes.
- Rich language V6 slice 10 (local): a V6 document can store a running
  header and footer on its root, each at most 256 characters with the page
  fields `{page}` and `{pages}` (`{{` and `}}` escape braces), and optionally
  different texts for the first page. `setPageRunningContent` replaces them in
  one Undo step; the Header and footer toolbar control edits them (labels in
  de/fr/es/uk/ar). Print previews, `richPrintStyles({pageContent})` and the
  static renderer print the stored texts through `@page` margin boxes in place
  of `runningHeader` and `pageNumbers`, which remain the fallback. The V6
  schema fingerprint changes (V6 is unfrozen). New refusals
  `breditor_rich.page_running_intent` and `breditor_rich.page_running_runtime`.
  Shared editing and DOCX/ODT/HTML export follow.
- Local rich history no longer keeps a copy of the edited paragraph per
  entry. Each entry now keeps only the changed part of the edited block (for
  typing, just the typed or deleted bytes), and Undo and Redo rebuild each
  boundary exactly from the live document. In a native measurement of 400
  keystrokes into a 1,040,384-byte paragraph with the default 100-step
  history, history-only retained text fell from 104,063,450 bytes to 100
  bytes. Undo and Redo results, history capacity and grouping, and every
  checkpoint format are unchanged; checkpoint export and reopen now replay one
  boundary document at a time.

- Reference relay `serve-documents` can opt into `"isolation": {"decode": true,
  "edits": true}`. Each room then keeps one persistent confined `room-mirror-v1`
  worker, holding only its replica. The worker rehearses the room's journal
  replay at load, each WebSocket `submit` group and each version restore
  before the relay decodes them in-process. Answers and durable records are
  unchanged. A worker crash, heap-cap abort or deadline refuses the request
  (`invalid_request`, a `failed` restore, or a refused room load) and leaves
  the room untouched. An unavailable worker refuses with `storage_unavailable`.
  The administrator workers report gains `isolation.edits` and an `edits`
  counter object when the option is on. All relay decode workers now also
  cap their Rust heap at 768 MiB on every Unix. On macOS, which does not
  enforce `RLIMIT_AS`, this is their memory bound.
- `SHARED_WHITEBOARD_PRESENCE_OBJECTS` is now exported at runtime from
  `@breditor/collaboration` and `@breditor/editor/collaboration`. Its type was
  already published, but the value was missing.

- Breaking under docs/API_CHANGE_POLICY.md (closed output unions grow;
  owner-approved 2026-12-16): `RasterMime`, and the `mime` field of the relay and
  recovery asset info types in the editor API snapshot, gain `"image/gif"`. A
  host that switches exhaustively on an asset's `mime` needs a GIF case.
  GIF images are admitted on every raster path: URL insertion and the
  provider pickers, file selection, paste and drop, HTTP and Uploadcare
  uploads, DOCX import hosts and shared relay rooms. The original bytes are
  stored, so animation is kept. Every frame is decoded before storage, within
  500 frames and four times the decoded pixel limit across composited frames;
  larger, malformed or truncated GIFs are refused with the existing size and
  raster refusals. GIF is never re-encoded: `resizeRichRaster` and
  `prepareRichRasterRendition` keep the original, and the HTTP upload adapter
  records no service renditions for a GIF. The shipped `imageUrlRefusedType`
  strings name GIF.
- V6 `targets-v1` cross-references now round-trip through interchange. HTML
  writes `data-xref`/`data-xref-display` links for bookmark, note and caption
  targets and for page and above/below displays, and a linked captioned table or
  image carries `id="xref-<block-id>" data-breditor-xref-caption`; the Rust and
  TypeScript exporters stay byte-identical. DOCX writes `REF`, `PAGEREF \h` and
  `NOTEREF \h` (with `\p` for above/below) whose cached result is the stored
  value. ODT writes `text:bookmark-ref` and `text:note-ref` with the matching
  `text:reference-format`. HTML and DOCX import bind these fields back when the
  owner reports the new `supportsCrossReferenceTargets()`. Markdown stays a
  fragment link with `markdown-feature`. `removed-content` is now reported only
  where no field or link can be written: an absent target, a note's body text or
  a caption's number in DOCX and ODT, or a GFM footnote in Markdown. Toolbar
  target choices name catalog templates (`crossReferenceTargetHeading` and
  related keys, shown through the new `RichToolbarChoice.text`), so the shipped
  de, fr, es, uk and ar catalogs translate the kind names. This is an additive
  minor API change.
- V6 cross-references can target bookmarks, notes and captions and show page and
  above/below displays. Opt in with `crossReferences: "targets-v1"`, either
  locally through `crossReferenceProfileBootstrapJsonV6` or in shared editors
  through `crossReferenceSharedProfileConfigurationV6`. This profile has its own
  schema fingerprint and reports `crossReferenceVersion` 2. Commands accept
  `{selection, target, display}`, with displays `page` and `relative`; the
  shared commands take display codes 1–4. A page reference keeps its cached
  value (`?` when inserted), because Breditor does not measure pages. Renaming a
  bookmark retargets its references in the same group, and the stock toolbars
  add a `cross-reference-target` form with translations in every shipped
  locale. `headings-v1` is unchanged. This is an
  additive minor API change: `RichCrossReferenceIssue` gains `target`, and its
  `display` union widens.
- DOCX and ODT export write heading number references as editable fields.
  Word gets `REF <bookmark> \n \h` and ODT gets a `text:bookmark-ref` with
  `text:reference-format="number"`. The cached result is the native heading
  ordinal, so the linked number and its `removed-content` notice are gone. DOCX
  import restores a `REF \n` field over a unique retained heading as a number
  reference when its result is a positive decimal.
- Shared V6 editors support heading cross-references. Open a shared editor
  with `richLanguage: 6` and `configuration:
  headingCrossReferenceSharedProfileConfigurationV6` (shared configuration format 6
  with `crossReferences: "headings-v1"`). The profile keeps model 16 and
  journal 17 under the local opt-in profile's schema fingerprint, and stock V6
  rooms and journals refuse it. The stock toolbar inserts, retargets and
  refreshes fields through `insert_cross_reference`, `set_cross_reference` and
  `update_cross_references`. Each command is one writer-local Undo step, and
  the update rewrites only stale units. Shared sessions add
  `supportsCrossReferences()` and `crossReferenceIssues()`. This is an
  additive minor API change.
- Shared V6 whiteboards show peer object-selection presence. Other writers see
  a colored outline, in the holder's presence color, on the objects a writer
  holds, and the accessible presence roster names the board. Holding never
  locks an object. The selection travels as an optional
  `breditor/shared-whiteboard-presence` sidecar of at most 256 object ids
  beside the unchanged presence frame, and Rust drops unknown, deleted and
  out-of-bounds ids. Older peers and relays ignore or refuse only the new
  field, and caret presence keeps working. This is an additive minor API
  change (`SharedRichEditor.setWhiteboardSelection`,
  `whiteboardPresenceFrame`, `resolveWhiteboardPresence`, an optional fifth
  `SharedPresence.receive` argument and `SharedPeerView.whiteboard`).

- The editor root exports image pickers for host-provisioned CKBox, CKFinder 3
  and Uploadcare. An optional `imageUrl.picker` adds Choose image to the local
  and shared URL form. Apply fetches and admits the selected image through the
  configured policy. This is an additive minor API change.

- The editor root exports `createHttpAssetUploadAdapter` for a configured
  multipart upload endpoint. The adapter checks bounded receipts and revalidates
  approved renditions before use. This is an additive minor API change.

- The editor root exports an opt-in `createUploadcareAssetUploader` for the
  retained raster queue. Hosts supply authenticated, idempotent transport and
  keep their project credentials. This is an additive minor API change.

- Static rendering and semantic HTML publishing support host-approved image
  renditions through the optional `imageRenditions` policy. Each rendition is
  approved for the saved asset generation and the original image remains
  available as the fallback. This is an additive minor API change.

- The editor root exports `resizeRichRaster` to generate verified smaller PNG
  renditions of an admitted local image. Hosts can use the results with their
  existing live and publishing policies while retaining the original asset and
  checkpoint. This is an additive minor API change.

- Writing tools show native counts for the current selection alongside document
  totals in local and shared editors. Hosts can read the optional
  `selectionCounts` from `writingTools()`. Earlier runtimes still provide
  document counts and the heading outline.

- Local and shared editors accept an opt-in `starterTemplates` catalog. The
  Insert template control checks the clipboard record against the active
  profile and inserts it in one Undo step. This is an additive minor API change.

- Local editors can opt into heading cross-references with a separate V6
  profile. The managed editor reports stale and missing headings, and the
  update command refreshes cached text in one Undo step. The profile selector,
  commands and managed reads are additive minor API changes.

- The opt-in local V6 profile round-trips heading references in the main
  document and included footnotes and endnotes through the HTML source editor.
  Export uses the current heading text or number and keeps the cached label
  with a `removed-content` loss for omitted targets. Applying HTML preserves
  admitted notes and places the caret at the end of the main flow. The
  optional `InterchangeOwner.supportsCrossReferences()` method is an additive
  minor API change.

- Rich V6 whiteboards, first part (slice 21A): a `breditor/whiteboard` block of
  sticky notes, shapes, text, arrows and pen strokes is admitted in local V6
  editors under one value law (V5 refuses it), shown read-only as a selectable
  figure, and exported as a deterministic SVG figure in HTML, the same in
  TypeScript and Rust. Creating and editing boards, HTML import into native
  editors and shared editing come with slice 21B.
- Writing tools show native counts for the current selection alongside document
  totals in local and shared editors. Hosts can read the optional
  `selectionCounts` from `writingTools()`. Earlier runtimes still provide
  document counts and the heading outline.

- Local rich V6 editors can create and edit whiteboards with sticky notes,
  shapes, text, attached arrows and pen strokes. Each edit is one Undo step.
  HTML import and clipboard paste assign fresh identities and preserve arrow
  connections. Read-only editors show a selectable figure, and HTML export
  includes the same deterministic SVG in TypeScript and Rust. The
  `setWhiteboardObjectText` command is an additive minor API change.
  [Rich language V6](docs/RICH_LANGUAGE_V6.md)
- Shared rich V6 rooms support native whiteboard editing. Concurrent changes
  to different object properties combine, object text merges per character,
  and selective Undo can restore an arrow's attachment when it restores the
  target. The shared whiteboard commands and optional `whiteboardVersion`
  capability are an additive minor API change.
  [Rich language V6](docs/RICH_LANGUAGE_V6.md)
- Gap cursor (see `docs/RICH_GAP_CURSOR.md`): a new
  `gap` selection between an atom and a neighbouring atom or the edge of its
  flow (document, cell, quote, list item, section body, note body), where no caret
  exists. Arrow keys on a selected atom stop there, a click in that band
  selects it, and a thin blinking bar marks it. Typing or Enter there creates
  a paragraph (one Undo step; under typing-v1 history the typing that follows
  joins it). An IME composes in a provisional input at the gap, so a cancelled
  composition leaves nothing. Paste and drops there insert at the gap: inline
  text as one paragraph keeping its formats, rich blocks at the gap, plain
  text as one paragraph per line, images and files through `onFiles`; a drag
  over a gap shows the gap bar. Dragging selected text onto a gap in the same
  editor moves it (or, with the copy modifier, copies it) into new blocks
  there: one paragraph for a range in one block, its blocks otherwise, formats
  kept, one Undo step. Backspace and Delete select the atom on that side and
  never delete. Screen readers hear "Between image and table",
  "After table" and similar. Checkpoints and shared presence record a gap as
  its nearest atom's selection, so no saved format changes; after a reload,
  Undo restores that atom selection instead of the gap. New commands
  `navigateFlowWithGaps`, `insertTextAtGap`, `insertTypingTextAtGap`,
  `pasteTextClipboardAtGap`, `dropTextAtGap` and `selectGapNeighbour` (shared:
  `insertTypingTextAtGap`, `insertLinesAtGap`, `dropTextAtGap`, paste target
  `{kind: "gap"}`), the
  capability `supportsGapCursor()`. **Defaults:** on in `@breditor/editor` (opt out with
  `gapCursor: false`); opt-in (`gapCursor: true`) for the lower-level mounts.
- Breaking (owner-approved before 1.0 under docs/API_CHANGE_POLICY.md): the
  closed output union `RichSelection` gains `{kind: "gap", parent, before}`,
  and flow-position parents (input and output) gain `{kind: "note", block}`.
  A host that switches exhaustively on `selection.kind` needs a `gap` case
  (treat it like "no text selection"). The lower-level `mountRichEditor`,
  `mountDocumentRichEditor`, `mountSharedEditor` and
  `mountSharedDocumentEditor` never produce a gap unless the host passes
  `gapCursor: true`; `@breditor/editor` does by default.
- Insert-paragraph buttons on atoms (type-around): a selected or hovered image,
  table, rule, page break, table of contents, HTML comment, embed or custom
  block shows "Insert paragraph before" and "Insert paragraph after" buttons at
  its top and bottom edges. Tab reaches them while the atom is selected and
  Escape returns to the editor. Each inserts an empty paragraph with the caret
  in it, as one Undo step. They are hidden while read-only and, under
  restricted editing, for atoms outside an editable region. Labelled in all
  shipped locales. **Defaults:** on in `@breditor/editor` (opt out with
  `typeAround: false`); opt-in (`typeAround: true`) for the lower-level
  `mountRichEditor`, `mountDocumentRichEditor`, `mountSharedEditor` and
  `mountSharedDocumentEditor`.
- OS input on a selected image, table, rule or page break: the emoji panel,
  dictation, mobile soft keyboards and IME composition now replace the atom in
  Firefox and WebKit too, not only in Chromium. A selected atom carries a
  native selection range around it, with the native highlight hidden. A
  cancelled composition keeps the atom.
- More keyboard and clipboard behaviour around atoms:
  - In a block that mixes left-to-right and right-to-left text, Left/Right next
    to an image, rule, page break or table now let the browser's visual move run
    and reach the atom only when the caret stops or leaves the block.
  - In a general-range editor, Shift+arrows on a selected image, rule or page
    break extend a range holding it; plain Left/Right collapse that range to
    its edge text.
  - A document holding only hidden tables can be typed into again: a click on
    the placeholder, Enter or a typed character adds a paragraph at its end.
  - Pasting one OS image over a selected image replaces that image (alt text,
    size and caption kept, one Undo step) when the host passes the new
    `onImageFile` option, answered with the new `replaceImageFile` (local) or
    `replaceSharedImageFile` (shared). Copy is unchanged. Additive API change.
- Rich V6 tables can be layout tables and can nest. A new **Table role**
  control (and `setTableRole`) marks a table as a layout table in one Undo
  step: it renders `role="presentation"`, has no header cells and is not
  announced as a table region. Insert table now works inside a table cell, two
  tables deep, locally and in shared V6 rooms. HTML, Markdown (as HTML), the
  static renderer and DOCX (`w:tbl` inside `w:tc`) carry nested tables, and
  HTML and DOCX carry the layout role. Older languages refuse nested tables.
  [Rich language V6](docs/RICH_LANGUAGE_V6.md#5-layout-and-nested-tables)
- Rich V6 image layout (slice 6a): an image can sit on its own line (the
  default), wrap with text at the start or end edge, or show inline.
  - **Image layout** in `createRichToolbarV6` and the shared V6 toolbar sets it
    in one Undo step (`setImageLayout`), locally and in shared V6 rooms.
  - Floats follow the text direction, and below `imageLayoutBreakpoint` (CSS px,
    default 480) every image shows as a block, in the editors and the static
    renderer.
  - HTML, email HTML, Markdown (as HTML) and DOCX (a square-wrapped anchor)
    export it, and HTML and DOCX import read it back. Older languages are
    unchanged.
- Rich V6 reference images (slice 6b): an image can point at a public
  `https:` URL instead of an uploaded asset.
  - `insertImageReference` (local) and `insertSharedImageReference` /
    `SharedEditorSession.insertImageReference` (shared V6 rooms) add one in one
    Undo step; replacing it with an upload drops the URL, and Undo restores it.
  - The editors and the static renderer load it only from origins the host
    lists in `imageReferencePolicy`, without a referrer and lazily; any other
    origin shows a placeholder.
  - HTML and Markdown export write the URL; DOCX and ODT keep the alternative
    text and report `image-reference`. HTML import keeps an admitted remote
    image as a reference. Older languages refuse reference images.
- Keyboard navigation around atoms:
  - In a general-range editor, Shift+Up/Down now extends a selection across an
    adjacent image, horizontal rule or page break instead of stopping in a
    caption or on the atom.
  - F2 on a selected image moves the caret into its caption, and on a selected
    table into its first cell. Esc there selects the image or table again.
  - The move is announced, listed in the shortcut help, and also available as
    the new "Edit caption or cells" (`edit-inside`) control in the toolbar,
    Edit menu and context menu.
  - New catalog keys: `atomEditCaption`, `atomEditCell`, `shortcutEditInside`,
    `shortcutLeaveInside` and the `edit-inside` control label, translated in
    all bundled locales.
- DOCX, ODT and EPUB export of a rich V5 document now keep canonical `mailto:`,
  `tel:` and `sms:` links (written to open in the same window) instead of
  dropping them with `unsafe-link`, and `importDocx` keeps them for a V5 owner.
  V1–V4 output is unchanged. DOCX import re-escapes the decoded UTF-8 query that
  LibreOffice writes for a contact link, so these links survive a LibreOffice
  round trip. The shared link case tables now also run in Chromium, Firefox and
  WebKit, and `scripts/check-link-producers.mjs` checks every canonical target
  through LibreOffice (DOCX, ODT, HTML) and Cocoa (RTF) round trips.
- Subscript and superscript, strike, highlight, colour, size and font family now
  have a captured Microsoft Word (desktop, macOS) clipboard sample. Its import
  matches the source document exactly. This replaces the planned Word for the web
  sample.
- HTML import reads Google Docs smart chips and keeps the nearest representation:
  - a date chip keeps its displayed date;
  - a dropdown chip keeps its selected value;
  - a file chip keeps its title, linked to the file;
  - a person chip keeps its name, as a `mailto:` link when the link policy allows.
  Each chip reports a new `smart-chip` notice (minor API change: a new
  `InterchangeLossCode` member and `richUiNoticeCodes` entry, labelled in the
  editor's notice catalog and its five locales). Before, chips kept their text
  but reported only a generic `unsupported-attribute`.
  [Rich interchange](docs/RICH_INTERCHANGE.md)
- HTML export (TypeScript and Rust, including email, Markdown fallback and EPUB)
  now writes a highlight as `<mark>` around a `<span style="background-color">`
  instead of a styled `<mark>`. LibreOffice and other producers that ignore
  `<mark>` styles now keep the highlight colour. Import reads both forms back
  as one exact highlight. Hosts that match exported HTML byte for byte will
  see the new form.
  [Clear inline formatting](docs/CLEAR_INLINE_FORMATTING.md)
- HTML import reads the legacy `<font color face size>` element written by
  LibreOffice and mail clients such as Gmail, and recognizes the same producer
  font names as DOCX import (Helvetica Neue, Segoe UI, Aptos, Roboto, Liberation,
  DejaVu, Menlo, Consolas and more). Imports that used these fonts now keep their
  family instead of reporting `unsupported-style`. A new producer round-trip
  check covers LibreOffice and Cocoa.
  [Font and color policy](docs/FONT_AND_COLOR_POLICY.md#producer-interchange)
- Task lists passed a reliability qualification: 930 of 930 browser runs of the
  task specs across Chromium, Firefox and WebKit, with no failures or flakes.
  [Record](docs/archive/qualification/2026-12-12-task-list-reliability.json)
- Rich V6 tables and cells can be styled with closed tokens: cell vertical
  alignment, fill (eight palette colours with light and dark values) and
  padding, and table caption position (above or below), border, background
  and width. New **Cell** and **Table** toolbar controls set them over the
  selected cells or table in one Undo step; shared V6 rooms have the same
  commands (`SharedRichEditor.setTableCellPresentation` / `setTablePresentation`)
  and render the same styles. Inserted rows and columns copy their neighbour
  in local and shared editors. Rendering uses
  data attributes and one stylesheet, so it works under a strict CSP. HTML,
  email HTML and DOCX carry the values, including caption placement. Import
  maps colours to the nearest palette entry, and Markdown keeps such tables as HTML.
  [Rich language V6](docs/RICH_LANGUAGE_V6.md#4-table-and-cell-presentation)
- The font, size and color value policy now has browser tests against the real
  Wasm core in Chromium, Firefox and WebKit, for local editors, native paste,
  toolbars and installed shared editors.
  [Font and color policy](docs/FONT_AND_COLOR_POLICY.md#browser-tests-against-the-real-core)
- The default opening (no `richLanguage`) is now documented as the default
  distributed profile: rich language 1 with the standard profile and toolbar,
  including inline marks, Subscript/Superscript, Highlight, colors, text size and
  font family. **No default changes**: the default `richLanguage` stays 1,
  `@breditor/browser`'s bootstrap is unchanged and stored documents open with
  the same bytes. Task lists still need `richLanguage` 2 or higher.
  [Compatibility](docs/COMPATIBILITY.md#default-distributed-profile)
- The new inline-formatting cases (Highlight, Clear formatting, native formatRemove,
  Ctrl/Cmd+\\) pass in shared editors in Firefox and WebKit, not only Chromium.
  [Clear inline formatting](docs/CLEAR_INLINE_FORMATTING.md)
- Upgrading an original-range shared store to `rangeEditing: "general-v1"` is
  documented with its error codes and an exact rollback, and an installed
  regression covers an aborted first write in rich languages 1 to 6 and all three
  browsers. [Compatibility](docs/COMPATIBILITY.md#original-to-general-range-editing)
- Rich V6 equations gain a chemistry notation (`\ce{H2O}`, expanded by
  Breditor so host KaTeX needs no mhchem build), handwritten input through a
  host recognizer (`RichEmbedHost.handwriting`) with an ink-capture panel,
  a reference HTTP adapter and a test stub (no model ships), and equation
  numbering in the live editor, static rendering and HTML export (TypeScript
  and Rust byte-identical; Markdown reports an `equation-number` loss per
  equation).
  [Rich language V6](docs/RICH_LANGUAGE_V6.md)
- General selections pass a supported-environment reliability run: 690 of 690
  repeated Select All, cross-parent list, general range and selection formatting
  runs in Chromium, Firefox and WebKit, after fixing a Chromium test race and giving
  cold page startups an explicit budget. [Select All](docs/SELECT_ALL.md)
- Rich V6 embeds can be aligned (start, center, end, full width) and carry a
  host style token validated against the host's declared list
  (`RichEmbedHost.styles`; static `embedStyles`). Only declared styles reach
  the live or published view; another host's token falls back and is
  reported. A new **Placement** control applies both in one Undo step, HTML
  interchange carries them, and the native law refuses anything else.
  [Rich language V6](docs/RICH_LANGUAGE_V6.md)
- Typed extension options: a bootstrap V11 extension declares boolean,
  integer or enum options with defaults, the profile overrides them in
  `extensionOptions`, and `enabledBy` on an inline format controls whether it
  is advertised for authoring. The `diagnoseRichProfileExtensions` manifest
  now reports each extension's effective `options` and `authoringFormats`;
  an invalid declaration or override is refused before any profile exists.
  The schema fingerprint is the same for every configuration.
  [Extension SDK](docs/EXTENSION_SDK.md#extension-options)
- Rich V6 HTML snippet embeds can carry an inert `<button type="button">` and
  layout styles (`style` limited to an allowlist of layout and presentation
  properties: no `url()` or other resource functions, no `fixed`, `sticky` or
  `absolute` positioning, no `z-index` or `transform`, bounded length). The
  rule is identical in Rust and both TypeScript sanitizers, rendered snippets
  are clipped to their box, and HTML export re-checks the stored snippet.
  Styled snippets need `style-src-attr 'unsafe-inline'` to show their layout.
  [Rich language V6](docs/RICH_LANGUAGE_V6.md)
- HTML converters for extension marks: `createRichInterchange(owner,
  {extensionMarks})` maps an extension inline format to `<span class>` with
  one `data-*` attribute per typed property. Export writes the span instead of
  the `unsupported-style` loss, and import restores the mark only when every
  value fits the format's contract (otherwise the text stays plain with an
  `unsupported-attribute` loss). Converters are checked against the owner's
  inline catalog when the adapter is created; rich editors now report it
  through `inlineCatalogJson()`.
  [Extension SDK](docs/EXTENSION_SDK.md#html-converters-for-extension-marks)
- History is implemented. The four-peer relay-restart flake was the harness giving
  cold-launched peer browsers 5 s to start on a loaded runner; it now has an explicit
  startup budget, records each peer's time to Ready and names a stalled close (30 of
  30 in WebKit). A new case cancels SDK openings at every point in all three engines;
  the old WebKit cancelled-mount TypeError did not reproduce in 8,250 cancellations.
- Rich V6 custom block kinds: a host registers namespaced block kinds with a
  validated attribute schema and typed options
  (`setCustomBlockRegistry`, with per-kind option overrides that narrow what
  new edits may write). Each kind gets a generated toolbar control and an
  optional host renderer (`embeds.customBlocks`); editors without the
  extension show an opaque card with the block's fallback text and keep it
  byte for byte. Local `insertCustomBlock` / `setCustomBlock` /
  `deleteCustomBlock` and shared `insert_custom_block` / `set_custom_block` /
  `delete_custom_block` are one Undo step each, and HTML export and import
  carry the block as `div.breditor-custom-block`.
  [Rich language V6](docs/RICH_LANGUAGE_V6.md)
- Installed measurement after the joined-typing fix: the slowest shared typing
  call is now 369 ms in Firefox (was 1.1–1.6 s) and 58 ms in Chromium, so editor
  processing no longer splits a typing burst at the 750 ms boundary.
  [Rich typing history](docs/RICH_TYPING_HISTORY.md#shared-replay-projection-reuse)
- Restricted editing, including V6 inline editable ranges, passes its final
  qualification in Chromium, Firefox and WebKit, both locally and through the
  installed shared SDK. [Restricted editing](docs/RESTRICTED_EDITING.md)
- Rich V6 adds footnotes and endnotes with formatted, multi-paragraph bodies.
  A `breditor/note-reference` format marks the referenced character and a
  trailing notes container holds the bodies; `insertNote`, `removeNote` and
  `convertNote` are one Undo step locally and in shared editing
  (`insert_note`, `remove_note`, `convert_note`). Numbers are derived per
  kind, a reference without its note shows "?", and a note whose reference is
  deleted is kept, announced and listed under "Unreferenced notes". Copy
  carries the referenced notes and local paste renames colliding ids in the
  same Undo step. The editor shows markers and a notes area with back-links,
  print places footnotes on the page of their reference, and the static
  renderer writes both lists. HTML (Rust and TypeScript byte-identical),
  Markdown, DOCX, ODT and EPUB import and export them, reporting the new
  `note-dangling` and `note-unreferenced` losses. Capability:
  `supportsNotes()` and the descriptor field `noteVersion: 1`.
  [Rich language V6](docs/RICH_LANGUAGE_V6.md#18-rich-footnotes-and-endnotes)
- Rich V6 adds General HTML Support. A host allowlist
  (`setGeneralHtmlPolicy({elements, attributes})`, empty by default) admits
  names from sealed, safety-reviewed sets: block elements such as `section`,
  `aside` or `div` become an outlined HTML block around ordinary content,
  inline elements such as `abbr`, `kbd` or `span` become an inline element
  stack, and attributes such as `id`, `class`, `title`, `data-*`, non-ID
  `aria-*` and a filtered `style` are stored on paragraphs, headings, code
  blocks, lists, items, tables, cells and images. Each command
  (`setHtmlAttributes`, `wrapHtmlBlock`, `unwrapHtmlBlock`, `setHtmlInline`)
  is one Undo step, locally and in shared editing, and admission or paste of
  anything outside the allowlist is refused. A shared writer has its own
  allowlist (`SharedRichEditor.setGeneralHtmlPolicy`, also empty by default):
  its own changes that add unlisted markup fail with
  `breditor_shared.general_html_policy`, while peer changes are never
  filtered. A stored `id` cannot use the exporter's anchor prefixes (`bm-`,
  `toc-`, `fn-`, `fnref-`). The editor applies only `title`,
  `lang` and `translate` on the editing surface. HTML import keeps only what
  the allowlist admits; HTML export and the static renderer write the stored
  markup (Rust and TypeScript byte-identical); Markdown writes such blocks as
  HTML; DOCX, ODT and EPUB (for obsolete elements) drop it with a new
  `html-feature` loss, and email keeps it only with the new `generalHtml`
  option or email profile feature.
  [Rich language V6](docs/RICH_LANGUAGE_V6.md#17-general-html-support)
- Rich V6 keeps HTML comments. A comment between blocks becomes a block
  comment, admitted wherever a horizontal rule is, and a comment inside text
  becomes an inline comment on the character before it (or after it, at the
  start of a block). Comment data follows the HTML comment rules and is at
  most 4096 bytes. HTML and Markdown import and export keep them exactly,
  except that Markdown drops a comment holding a blank line inside an HTML
  fallback block, with an `html-comment` loss; DOCX, ODT and EPUB drop them with an `html-comment` loss. The editor shows a
  block comment as a non-editable `<!--…-->` marker that can be inserted,
  edited, moved and deleted, each one Undo step, locally and in shared editing
  (`insertHtmlComment`, `setHtmlCommentText`, `deleteHtmlComment`; shared
  `insert_html_comment`, `set_html_comment_text`, `delete_html_comment`).
  Typing never extends an inline comment, and deleting its character deletes
  it with a status message. Older rich languages keep dropping comments.
  [Rich language V6](docs/RICH_LANGUAGE_V6.md#16-html-comments)
- Shared typing no longer replays the whole edit journal on the second keystroke
  of a burst. An ordinary shared owner now reopens its open typing group on a
  live fork, as segmented owners already did. This removes the latency spike
  that let slow browsers split one typing burst into several Undo steps.
  [Rich typing history](docs/RICH_TYPING_HISTORY.md#shared-replay-projection-reuse)
- The intermittent WebKit pilot failure ("Open editor" stays disabled) is
  classified as a WebKit engine fault, not a product defect.
- Rich V6 inline bookmarks: a bookmark can now mark a stretch of text inside a
  paragraph (`breditor/bookmark-anchor`; local and shared `setBookmarkAnchor`, and
  `renameBookmark` rewrites every stretch and its `#name` links in one
  step). Internal links jump to it, copies drop it, HTML exports
  `<span id="bm-name">` and DOCX `w:bookmarkStart`/`w:bookmarkEnd` inside the
  paragraph, and V6 importers read both back.
  [Rich language V6](docs/RICH_LANGUAGE_V6.md#8-inline-bookmarks)
- Rich V6 inline math can be authored and rendered: the Inline math control
  inserts or edits a LaTeX formula inside text (local `insertInlineMath`,
  shared `insert_inline_math`, one Undo step), the host's renderer draws each
  formula as a non-editable island while the caret and offsets keep treating it
  as one unit, and HTML export and import carry it as
  `<span class="math-inline" data-breditor-math="…">`.
  [Rich language V6](docs/RICH_LANGUAGE_V6.md)
- Rich V6 embeds get host renderers and authoring previews:
  `createKatexMathRenderer` and `createMermaidDiagramRenderer` wrap the host's
  own KaTeX and Mermaid with locked-down options (KaTeX `trust: false`, Mermaid
  `securityLevel: "strict"`, diagrams shown only as `blob:` images). The Equation,
  Diagram, HTML snippet and Media embed controls preview their result, and
  double-click or Enter on an embed opens its control. `@breditor/editor`
  sessions pass their `embeds` host to the controls.
  [Rich language V6](docs/RICH_LANGUAGE_V6.md)
- A multi-root set now round-trips through one Markdown document
  (`exportRootSetMarkdown`, `importRootSetMarkdown`) and exports as one DOCX
  package (`exportRootSetDocx`), with roots in set order.
  [Whole-set interchange](docs/MULTIPLE_ROOTS.md#whole-set-interchange)
- The reference relay is proven to enforce V6 inline editable ranges as room
  authority: a restricted account may edit inside its granted spans and nothing
  around them, even from a client without a local policy.
  [Restricted editing](docs/RESTRICTED_EDITING.md)
- `SharedRootSetManifestClient` follows a shared multi-root set's relay
  manifest: it reports live and detached roots, labels, attributes and whether
  you may edit them, and adds, removes, moves and relabels roots. An older relay
  is reported as `unsupported`.
  [Root-set manifest](docs/ROOT_SET_MANIFEST.md#browser-client)
- The HTML snippet sanitizer takes its allowlist as a policy object (Rust
  `RichHtmlPolicy` / `rich_html_admitted`, `@breditor/experimental-rich-content`
  `RichHtmlPolicy` / `richEmbedHtmlPolicy`, interchange `HtmlPolicy`), so rich
  language V6 slice 17 (General HTML Support) reuses it. The embed policy is the
  default and admits and serializes exactly what it did.
- The reference relay replicates a shared multi-root set's membership through a
  root-set manifest record (capability `rootSetManifestV1`). The owner enables
  it, editors add, remove, move and relabel roots, and readers read it and get
  pushes. Membership is add-wins; order, labels and attributes are
  last-writer-wins. Older relays refuse to open a room that has one.
  [Root-set manifest](docs/ROOT_SET_MANIFEST.md)
- HTML paste now understands real Google Docs and Notion clipboards. Google
  Docs checklists copied from an account in any UI language keep their
  checkboxes as task state instead of pasting the box image's translated alt
  text ("checked", "установлен") as an extra paragraph. Notion to-dos, which
  Notion's clipboard writes as bullets starting `[ ]` or `[x]`, paste as task
  items with their checked state and nesting (other HTML keeps such text as
  typed). A numbered list whose items each
  carry the same lettered or roman `list-style-type` (as Google Docs writes a
  sublevel) keeps that style. Captured Google Docs and Notion clipboards and a
  DOCX saved by Google Docs are now part of the interchange fixtures.
- Rich language V6 embeds (slice 12a): an atomic `breditor/embed` block, wherever
  a horizontal rule is admitted, holds a YouTube, Vimeo or Twitch video (start
  time, YouTube privacy mode, size), a host asset video (poster, captions) or
  audio, a titled `https:` iframe, LaTeX, Mermaid, or an HTML snippet in a
  canonical inert subset, all checked by one native value law. Local
  `insertEmbed` / `setEmbed` / `deleteEmbed` and shared `insert_embed` /
  `set_embed` / `delete_embed` (one register per field set) are one Undo step
  each; descriptors carry `embedVersion: 1`. Rendering is inert until the host
  opts in per kind with `RenderOptions.embeds` (sandboxed provider and origin
  allow-listed iframes, media URLs, math and Mermaid renderers, HTML). New
  **Media embed**, **Equation**, **Diagram** and **HTML snippet** controls on
  the V6 toolbars. HTML export and import (byte-identical native exporter),
  Markdown math and Mermaid fences, DOCX/ODT text stand-ins, the static
  renderer, the interchange `resolveMedia` option and the `media-reference`
  notice.

- Restricted editing can open inline exceptions in rich V6 documents. The new
  `breditor/editable-range` format marks a span by `range-id`, and
  `setRestrictedEditing({editable, ranges})` names spans next to block regions.
  Inside a named span anything may change. The protected text around it stays
  exact, typing at the span's edge extends it inward, and edits that cross its
  edge are refused whole, locally, in shared rooms and on the relay. Copies and
  exports omit the mark. New: descriptor `editableRangeVersion: 1` and
  `supportsEditableRanges()`. V1–V5 refuse the format.
  [Restricted editing](docs/RESTRICTED_EDITING.md#inline-exceptions-v6-slice-9)
- PDF and legacy Word (.doc) conversion as a server-side tool
  (`scripts/convert-document.mjs`): PDF prints the static print HTML in headless
  Chromium, and .doc converts the DOCX export with LibreOffice. A conformance check
  (`scripts/check-document-conversion.mjs`) validates the EPUB with EPUBCheck and
  the ODT against the ODF 1.3 RELAX NG schemas, and opens the DOCX, ODT and .doc
  in LibreOffice. DOCX export now puts a separator paragraph between adjacent
  tables, which Word and LibreOffice otherwise join into one table.
  [PDF and .doc export](docs/DOCUMENT_CONVERSION.md#pdf-and-doc-export)
- Keep one Undo/Redo order across the rooms of a shared multi-root set:
  `SharedRootSetHistory` over the new shared history probe (`historyProbe()`).
  [Multiple roots](docs/MULTIPLE_ROOTS.md#shared-collaboration-specified-deferred)
- Advanced list structure is qualified for keyboard and assistive technology in
  Chromium, Firefox and WebKit. The documents tested contain a multi-block
  item, a skip item and legal numbering. axe finds no WCAG 2.2 A/AA violation,
  authored items keep their order in the accessibility tree, and Tab,
  Shift+Tab, Enter and Backspace restructure lists while focus stays in the
  editor.
  [Rich language V6](docs/RICH_LANGUAGE_V6.md#3-skip-level-list-items)
- Rich V6 lists can skip a level: a skip item is a list item whose only child
  is a nested list, so that list starts one level deeper with no item of its
  own. Tab or Indent on a list's first item creates one, and an outdent or
  Backspace that empties it removes it, each one Undo step. It shows no marker.
  New: `indentListItems` `skipItem`, `supportsSkipItems()`, descriptor
  `skipItemVersion: 1` and shared `indent_list_items` `skip_item`. HTML
  (`<li style="list-style-type:none">`) and DOCX (an `w:ilvl` jump) carry it
  both ways, and Markdown keeps HTML. V1–V5 refuse it. Breaking for Rust
  callers: the public `rich_replica::actions::IndentListItems` struct gains a
  `skip_item: Option<String>` field, so struct literals must add
  `skip_item: None`. The wire form is unchanged when it is absent.
  [Rich language V6](docs/RICH_LANGUAGE_V6.md#3-skip-level-list-items)
- Convert a text range across different parents to one list kind with Bullet
  list or Numbered list, as one Undo step locally and in shared editors. Real
  clipboard paste over Select All and full keyboard ranges is now browser-tested.
  [Select All](docs/SELECT_ALL.md)
- Rich language V6 contents block (slice 11): a root-level
  `breditor/table-of-contents` block with an optional `max-level` lists the
  current headings (entries are derived, never stored) and navigates to them.
  `insertTableOfContents` / shared `insert_table_of_contents` and the delete
  commands are one Undo step each, moves are ordinary block moves, the V6
  toolbars gain **Contents**, and `supportsTableOfContents()` / descriptor
  `tableOfContentsVersion: 1` report it. HTML exports a `nav` with heading ids
  and imports it back; DOCX writes a `TOC` field; Markdown drops it with a
  notice. `RichTriggerCompositeKind` gains `insertTableOfContents`.
  [Rich language V6](docs/RICH_LANGUAGE_V6.md)
- Word for Mac checklists paste as one nested task list: list paragraphs whose
  marker is a `☐`, `☑` or `☒` glyph (including Breditor's own DOCX task lists
  opened in Word) become task items with their checked state, even though Word
  splits open and checked items into separate lists. Captured GitHub, browser,
  Cocoa and Word output now backs the task-list and subscript/superscript
  interchange tests (`scripts/capture-script-task-fixtures.mjs`).
  [Task items](docs/RICH_INTERCHANGE.md#task-items-from-github-notion-and-google-docs)
- Printed output is now checked in Chromium, Firefox and WebKit
  (`scripts/check-measured-print-output.mjs`, macOS workflow
  `print-qualification.yml`): every engine prints the measured page count,
  forced break and table rows of the pinned fixture. The documented tolerances
  record that only Chromium prints the running header and page numbers, and
  that WebKit does not repeat table header rows.
  [Printed output tolerances](docs/PAGINATION_AND_PRINT.md#printed-output-tolerances)
- Touch block dragging is qualified under Playwright's Android Chromium (Pixel 7)
  and iOS WebKit (iPhone 15) device profiles in the regular rich-browser runs;
  a physical-device check is on the release-candidate checklist.
  [Shared block drag](docs/SHARED_BLOCK_DRAG.md#touch-and-pen)
- The V6 document title is announced as distinct from body headings
  (`aria-roledescription` from the new UI string `documentTitleRole`, in all
  five catalogs), and an empty title is named by its placeholder.
  [Editing aids](docs/EDITING_AIDS.md#document-title)
- The installed input-latency harness gains a `writing-panel` workload that
  enforces the approved V1 budget (typing, paste and Undo p95 at most 50 ms in
  a document up to 64 KB) with the writing panel off and on in Chromium,
  Firefox and WebKit. [Writing tools](docs/RICH_WRITING_TOOLS.md)
- Multi-root sets round-trip as one HTML fragment: `exportRootSetHtml` and
  `importRootSetHtml` in `@breditor/interchange` (minor, additive API). Moving
  or retagging the focused root now keeps its focus and caret.
  [Whole-set interchange](docs/MULTIPLE_ROOTS.md#whole-set-interchange)
- Report a relay refusal of a restricted account's change as the distinct error
  `restricted_edit_refused` (sync status `denied`) instead of a generic
  `group_rejected`, so hosts can reopen from the room.
  [Restricted editing](docs/RESTRICTED_EDITING.md#room-authority-relay-enforcement)
- Dragging text from one editor into another on the same page now moves it
  (Option on macOS / Ctrl elsewhere copies): the target pastes, then the source
  removes the dragged range, with one Undo step in each editor. When the source
  changed during the drag, it keeps its text and the drop is a copy. Custom
  `RichTextDragPort` hosts opt in with `removeDragSource`; `paste` may now
  return whether it changed the document. [Inline drag](docs/INLINE_DRAG.md)
- Rebase mixed text-and-format suggestions natively. A proposal with one text
  edit and formatting steps is carried onto the current document as one whole
  revision through the existing text rebase, and any conflict refuses the whole
  proposal. [Rich review](docs/RICH_REVIEW.md)
- Rich language V6 explicit per-run text direction (slice 7): the inline
  format `breditor/text-direction` (1 ltr, 2 rtl) overrides the direction
  derived from a run's language. `setTextDirection` / shared
  `set_text_direction` set or clear it over the selection in one Undo step,
  `supportsTextDirection()` and descriptor `textDirectionVersion: 1` report it,
  and the V6 toolbars gain **Run direction**. HTML export writes `dir`, HTML
  import reads an inline `dir`, DOCX writes and reads `w:rtl`. The browser
  render policy union gains `safeTextDirectionV1`.
  [Rich language V6](docs/RICH_LANGUAGE_V6.md)
- Rich V6 documents can carry a document title (`breditor/document-title`):
  one optional plain-text block (no formats or line breaks, at most 1024 bytes)
  that is always the root's first child. Enter in the title moves to the body
  and never splits it, Backspace and Delete never merge it with the body, a
  multi-line paste keeps the first line in the title, and selection formatting
  skips it. Commands `setDocumentTitle`, `enterDocumentBody` and
  `pasteDocumentTitle`, reads `supportsDocumentTitle()` and `documentTitle()`,
  shared `set_document_title`, descriptor `documentTitleVersion: 1`. HTML
  (`<h1 data-breditor-document-title>`), the page `<title>`, DOCX (`Title`
  style and `dc:title`) and Markdown (a leading `# ` line with a notice) carry
  it. V1–V5 refuse it.
  [Rich language V6](docs/RICH_LANGUAGE_V6.md#13-document-title)
- The German, French, Spanish, Ukrainian and Arabic UI catalogs now name all
  177 built-in special characters (`specialCharacters.characters`), so the
  picker's tooltips, accessible names and search are localized; English names
  still match in search. [UI localization](docs/UI_LOCALIZATION.md)
- Add AI chat, inline completion and formatted-scope requests to the opt-in AI
  tools, plus a provider registry with deterministic local reference providers.
  - Chat (`createAiConversation`, `mountAiChat`) only sees excerpts the user
    shares from an explicit group of editors. Answers stream outside the
    document, and a proposed edit is applied as one reviewed, undoable change.
  - Inline completion (`mountInlineCompletion`) sends only the text before the
    caret, shows a preview outside the content and accepts with Tab.
  - Language review now sends text-language metadata and supports a shared
    custom dictionary and opt-in autocorrect. It comes with a WProofreader-style
    reference provider.
  [AI and language tools](docs/AI_AND_LANGUAGE_TOOLS.md#chat)
- Mixed-direction editing is qualified in Chromium, Firefox and WebKit, locally
  and with two shared writers: arrows, Shift+arrows, typing, Copy, Delete,
  bold, Undo and the HTML round trip over an Arabic paragraph with a Latin
  link and numerals all act on the logical range.
  [UI localization](docs/UI_LOCALIZATION.md#mixed-direction-text)
- Let agents propose changes through the reference document server:
  `POST /documents/v1/rooms/{room}/suggestions/proposals` files allowlisted
  native commands as one reviewable proposal authored by the caller (an
  allowlisted agent account that also holds the room's propose right) without
  changing accepted content, and `createDocumentServerAgentTools` runs the
  agent tools against it. Proposals and injections are recorded in the server
  write audit log, injection now allows `set_format`, and an opt-in
  `export.imageUrls` template gives HTML and Markdown exports real image URLs
  (`export_rich_html_with_images` / `export_rich_markdown_with_images` in
  breditor-core, byte-identical to TypeScript `exportImage`).
  [Agent proposals](docs/DOCUMENT_SERVER_API.md#agent-proposals)
- Shared refusals are coded: a display string the shared Rust owner throws
  during a command or publication now reaches callers as a
  `SharedEditorError` with the same message and a stable `breditor_shared.*`
  code (`sharedNativeErrorCode`, `sharedNativeErrorCodes` in
  `@breditor/collaboration`). The five shipped UI catalogs translate every
  code, so localized status lines no longer show English shared refusals.
  Callers that compared the thrown value with a string should read
  `error.message`. [UI localization](docs/UI_LOCALIZATION.md)
- Review external change sets change by change
  (`createRichExternalChangeSetReview`): strict untrusted admission through the
  agent tool contract, per-change Accept as one guarded publication and Undo
  step, Reject with no effect, Stage as a tracked suggestion, and stale targets
  refused before publication. The reference document server adds suggestion
  lane and role administration, writer-transport V2 room creation
  (`writerTransport: "atomic-v2"`) and an opt-in review-aware export.
  [Rich review](docs/RICH_REVIEW.md#external-change-set-review)
- Define the owner-approved V1 supported history and document lifetime limits
  ([Supported history limits](docs/SUPPORTED_HISTORY_LIMITS.md)): automatic
  rollover at 12 MiB or 750 entries, Undo/Redo across the current and one
  predecessor generation, visible refusal at the 64 MiB client archive, and
  200,000 groups or 400 MiB of retained relay log per segment. An installed
  Chrome drill (`supported-history-limits.spec.mjs`) qualifies the client
  policy up to the archive bound.

- Microsoft Word for Mac now verifies document conversion
  (`scripts/capture-word-docx-fixtures.mjs`): Word opens the DOCX and ODT
  exports with their styles, list numbering, merged header table, image and
  links, and a DOCX that Word itself saved imports to the same native document
  and passes real Wasm admission and exact restore in Chromium, Firefox and
  WebKit. [DOCX import](docs/DOCUMENT_CONVERSION.md#docx-import)
- Add captured Microsoft Word and Excel for Mac clipboard fixtures
  (`scripts/capture-office-clipboard-fixtures.mjs`). HTML import now rebuilds
  Word for Mac `mso-list` list runs into nested native lists, reads `<thead>`
  rows as header rows, and treats Word's automatic text color as no color.
  [Producer clipboard corpus](docs/RICH_INTERCHANGE.md#producer-clipboard-corpus)
- Shared V6 mention kinds are browser-tested with two writers in Chromium,
  Firefox and WebKit (`experiments/shared-browser/v6-mention-kinds.spec.mjs`):
  a prefixed `#` feed, same-label candidates keeping distinct identities, a
  markup label shown as text, peer convergence and per-writer Undo. The
  mentions-slash readiness row is now implemented.
- Add the supported rich extension SDK surface ([Extension SDK](docs/EXTENSION_SDK.md)):
  `diagnoseRichProfileExtensions` returns the resolved extension manifest (identities,
  dependencies, conflicts and owned formats in resolution order) or a diagnostic naming
  the rejected declaration; editors refuse an unusable or duplicate control `shortcut`
  when they mount, before creating any DOM; `mountRichDecorations` paints per-block
  highlights and placeholders from the document on an inert overlay with failing
  callbacks isolated; and `attachRichInspector` gives a read-only view of the revision,
  selection, structure, rendered text and command state. Custom block kinds are not yet
  supported.
- Rich language V6 mention kinds and prefixes: a V6 mention stores an open
  kind token (`[a-z][a-z0-9-]{0,31}`) and its trigger prefix
  (`breditor/mention-prefix`, 1–4 characters without white space, letters or
  digits), so `#T-7` or `+Ann` are whole mentions next to `@Ann`.
  `insertMention` / shared `insert_mention` take the `prefix` on V6 owners
  (V4/V5 refuse one); `supportsMentionKinds()` and the descriptor field
  `mentionKindVersion: 1` report the slice. Mention feeds on a V6 owner are
  prefixed (open kinds; each feed stores its `prefix`, by default its
  trigger). Live and static chips, HTML export and HTML import carry
  `data-mention-prefix`. [Rich language V6](docs/RICH_LANGUAGE_V6.md)
- Breaking (owner-approved V6 grammar): `RichMention.kind` widens from
  `"user" | "page" | "tag"` to `RichMentionKind` (those tokens or any V6 kind
  string) and `RichMention` gains an optional `prefix`; the shared
  `insertMention` argument and `insert_mention` command data widen the same
  way. Code that switches
  exhaustively over a mention's kind must handle other strings;
  `RichMentionClosedKind` names the old union.

- Collaborate in rich language V6: shared configuration format 6, causal
  model 16 and journal 17 reuse the local V6 grammar and every V5 conflict
  policy, with owned shared fields for the V6 list markers and stored legal
  numbering (`set_bullet_style`, `set_list_item_value`,
  `set_list_numbering {legal}`); a concurrent kind change hides a marker
  without losing it, and per-writer Undo is selective. Select it with
  `richLanguage: 6` in the shared openings and React components,
  `compileStandardRichSharedProfileV6` / `createRichSharedProfileV6` and
  `createRichSharedToolbarV6` (Bullet style, Item number, Multi-level
  numbers); the reference relay has explicit V6 rooms (`init-v6`,
  `languageVersion: 6`). V5 and V6 rooms, journals and writers refuse each
  other. [Rich language V6](docs/RICH_LANGUAGE_V6.md)
- Breaking (owner-approved under docs/API_CHANGE_POLICY.md): the closed
  `richLanguage` option and `richLanguageVersion()` result unions now include
  `6`, since rich language V6 is selectable. Exhaustive switches over the
  language must handle 6; nothing changes for hosts that never select it.
- Add `@breditor/interchange/odt`: a dependency-free, deterministic
  OpenDocument Text (ODF 1.3) exporter with the DOCX writer's fidelity map,
  bounds and loss codes, host images and synchronous or asynchronous image
  loading. DOCX import is now also verified through real native Wasm
  admission in Chromium, Firefox and WebKit.
  [ODT export](docs/DOCUMENT_CONVERSION.md#odt-export)
- Dragging a text selection that crosses containers now moves it instead of
  only copying it, for example the tail of a quote together with the start of
  the paragraph after it. The source is deleted exactly as Delete deletes that
  selection: both boundary blocks are trimmed in place, wholly covered blocks
  are removed, and a retained cell, body or list item that would be left without
  its paragraph gets a fresh empty one. It is still one Undo step, locally (one
  native `dropGeneralText` command) and in shared editors (one guarded batch of
  existing commands that peers and journals already understand). Owners report
  the capability as drop version 2: local `generalTextDropVersion()`, shared
  `general_text_drop_version()` and `SharedRichEditor.supportsCrossContainerTextMove()`.
  [Inline drag](docs/INLINE_DRAG.md#multi-block-drops)
- Record the opt-in rich local autosave workflow as qualified on installed
  artifacts: the V1 ledger cites the installed native Chrome autosave records
  alongside the three-engine installed run; re-running them on the exact
  release-candidate artifacts belongs to the final RC gate.
- Enforce restricted editing as room authority on the reference relay. The
  owner assigns a per-account `breditor/rich-restricted-policy`
  (`Room::restrict_editing`, `PUT /documents/v1/rooms/{room}/members/{principal}/restriction`),
  recorded durably and ordered with accepted groups. Every writer group and
  accepted suggestion effect of that account that would change protected
  content is refused whole before it is stored (`group_rejected`, reason
  `restricted`), and a policy change fences the account's live leases.
  `PreparedWriterGroup::admitted_by_restricted_policy` exposes the same native
  rule to other authorities. [Restricted editing](docs/RESTRICTED_EDITING.md#room-authority-relay-enforcement)

- Add source-view editor aids: inert syntax highlighting and an accessible
  tag-completion list (`editorAids` on `mountSourceView` and the source
  toolbar controls), a modal source dialog (`openSourceDialog`) with focus
  return, and one-step Apply for lossless drafts (`oneStepApply`).
  [HTML source view](docs/HTML_SOURCE_VIEW.md#editor-aids)
- Add `createEmailProfile`, the email editor setup helper: it validates the
  layout preset and content features, publishes the effective capabilities,
  safe inline styles and standard toolbar control ids, binds an export that
  applies the profile as output policy, and returns specific diagnostics for
  unknown, invalid and email-unsupported options.
  [Email profile](docs/RICH_INTERCHANGE.md#email-profile)
- Add rich language V6 (docs/RICH_LANGUAGE_V6.md), explicitly selected with
  `richLanguage: 6` locally (`compileStandardRichProfileV6`,
  `createLocalProfileV6`, bootstrap format 11, `createRichToolbarV6`): V5 plus
  the V1 parity grammar slices, delivered slice by slice and not frozen until
  the last one lands (a later slice changes the V6 fingerprint, and saved V6
  records are then refused rather than misread). The first slices store list
  markers and legal numbering: a chosen bullet marker per bullet list (`disc`,
  `circle`, `square`; otherwise the depth cycle), the `decimal-leading-zero`
  numbering style (01, 02, … 10), an explicit ordinal on one list item (HTML
  `<li value>`), and legal multi-level numbering (1., 1.1., 1.1.1.) stored on a
  list chain. New **Bullet style**, **Item number** and **Multi-level numbers**
  controls and a `01, 02, 03` numbering option (`setBulletStyle`,
  `setListItemValue`, `setListNumbering {legal}`), each one Undo step. HTML,
  Markdown (`01.`) and DOCX interchange keep them and the native Rust exporter
  writes the same HTML. V1–V5, their fingerprints and the default are
  unchanged and keep refusing and reporting these values. Shared V6 rooms
  follow. [Rich language V6](docs/RICH_LANGUAGE_V6.md),
  [List structure](docs/LIST_STRUCTURE.md#rich-v6-list-markers-slice-c-and-item-ordinals)
- Pass every example of the GFM 0.29 spec. Markdown import now writes the
  0.29-gfm HTML spellings (table `align`, `<del>`, a space after task
  checkboxes, one `<strong>` for directly nested bold) without changing any
  imported document. A new opt-in `importMarkdown(source, {gfm: true})`
  (`interchangeContractV1.markdownGfm`) reads GitHub's own extensions:
  GFM-exact extended autolinks (`www.` → `http://www.`, `ftp://`, email,
  `<` and entity endings) and `~single~` strikethrough, with every target still
  under the HTML link policy. An unclosed raw `<template>` no longer swallows
  later Markdown blocks. [GFM conformance](docs/GFM_CONFORMANCE.md)
- Recognize Option+Shift+Command+V, Safari's and macOS's Paste and Match
  Style, as the one-shot plain-text paste escape for automatic Markdown
  detection; the Markdown paste spec now pastes through the real system
  clipboard in Chromium, Firefox and WebKit.
- Wire external identity providers into the reference document server:
  `serve-documents --identity identity.json` authenticates through OIDC/JWT
  (discovery with exact issuer binding or a fixed `jwks_uri`) or RFC 7662
  token introspection, over a bounded HTTPS client that verifies providers
  only against host trust roots. A `breditor/relay-revocations` file reloads
  on SIGHUP and closes newly revoked sockets at once, and `serve-documents`
  now serves TLS with `--public` like `serve`.
  [Identity adapters](docs/IDENTITY_ADAPTERS.md#external-identity-providers),
  [Private relay deployment](docs/PRIVATE_RELAY_DEPLOYMENT.md)
- Editor shell accessibility and right-to-left fixes found by a new automated
  WCAG 2.2 A/AA review. Menu bar and context menu toggle items now state their
  toggle only as `aria-checked`: borrowed widgets no longer leave a stray
  `aria-pressed` on `menuitemcheckbox` items. An open menu bar popup uses a
  roving `tabindex`, so a scrolled popup has focusable content. The empty-line
  block menu and the block toolbar button now follow the text direction at the
  caret instead of the chrome direction, so a right-to-left interface over
  left-to-right text opens them in the right place. In Firefox, an empty
  right-to-left paragraph no longer puts the block menu on the wrong edge.
  [Editor shell](docs/EDITOR_SHELL.md#limitations)
- Import arbitrary HTML and author CSS under one documented policy
  ([HTML and CSS import policy](docs/HTML_CSS_POLICY.md)). Every WHATWG and
  obsolete HTML element now has one disposition: block elements such as
  `aside`, `nav`, `dl`/`dt`/`dd`, `fieldset` and `details` no longer merge into
  neighbouring text; `menu`/`dir`, `listing`/`xmp`/`plaintext` convert as lists
  and code; `ins`, `cite`, `dfn`, `var`, `kbd`, `samp` and `tt` keep their
  rendered format; `<q>` keeps its quotation marks. Author stylesheets gain
  attribute selectors, sibling combinators, structural pseudo-classes,
  `:not()`/`:is()`/`:where()`, `@media` evaluated against a fixed desktop
  medium, custom properties with `var()`, and CSS `display` blocks. Browser
  converted spaces read back as spaces, and initial-value CSS that Chromium and
  WebKit serialize on every copied element no longer produces notices (Word for
  the web pastes report 67 style notices instead of 200). The import API is
  unchanged; some notice counts and a few conversions change as listed.
- Add captured producer fixtures: real Chromium, Firefox, WebKit and Cocoa HTML
  Writer clipboard payloads of one article, recorded by
  `scripts/capture-browser-clipboard-fixtures.mjs` and checked against an
  authored outline and through native V4 admission in three engines.
- Guard the parse5 tokenizer hook: a pinned parse5 version and tokenizer hash
  must be re-reviewed on every parse5 change.
  [parse5 upgrades](docs/HTML_CSS_POLICY.md#parse5-upgrades)

- Keep the reference document server's automatic version snapshot trigger
  across restarts. The baseline now comes from durable log order (the newest
  `Automatic snapshot`, or catalog enabling), so changes pending at shutdown
  are still counted and are snapshotted at most `afterSeconds` after start, or
  at once when they already reach `afterChanges`. Removing the policy stops new
  automatic entries and leaves retained ones unchanged.
  [Document server API](docs/DOCUMENT_SERVER_API.md)
- Search Replace All now refuses a mixed protected/editable request as a
  whole: when any result touches a footnote anchor or would inherit a mention or
  footnote format, local and shared Replace All fail with
  `breditor_rich.search_protected` and change nothing (previously they skipped
  those hits). Replace the editable hits through a separate eligible-only
  query. `RichSearchReplacePlan::protected_matches` is now always zero. The
  borrowed search panel adds a localized **Match equivalent characters**
  checkbox for canonical Unicode matching (disabled while Regular expression is
  checked), disables Replace All while results include protected matches and
  says why in its status line (new catalog keys `searchCanonical` and
  `searchProtected` in every shipped locale).
  [Search hidden-content policy](docs/RICH_SEARCH.md#hidden-and-non-editable-content)
- Add an opt-in block toolbar, the balloon-block layout's adjacent block
  command surface: `mountBlockToolbar` (`@breditor/editor`,
  `@breditor/editor/collaboration`), `mountSharedBlockToolbar`
  (`@breditor/collaboration`), and `blockToolbar` on the balloon-block preset
  (default off). A labelled **Block actions** button follows the caret's
  non-empty block and opens a toolbar of configured, admitted block controls
  with Alt+F10 or a press. Each item is the borrowed toolbar widget (same state,
  one command, one Undo step, focus back to the text). It defers to the
  selection toolbar on text ranges and to the empty-line block menu on empty
  paragraphs. Dropdown toolbar groups now expose their combined member state as
  a localized accessible description (`toolbarGroupActive`,
  `toolbarGroupMixed`). New catalog keys ship in every locale.
  [Block toolbar](docs/EDITOR_SHELL.md#block-toolbar)
- Open the opt-in HTML source view on ordinary (original-selection) editors,
  local and shared (`documentSource()`, `LocalEditor.source()`,
  `SharedEditorSession.source()`, `createSourceViewControl<"original">`,
  `createSharedSourceViewControl<"original">`). Opening it never selects the
  document, and Apply is a new native whole-document replacement: one Undo
  step that restores the previous text and caret (local
  `replaceDocumentClipboard` and `copyWholeDocument`, shared
  `replace_document_clipboard` and `copy_whole_document_clipboard`, flagged by
  `documentReplaceVersion` / `document_replace_version`). Shared, it is
  lowered to the original flow paste and block deletion commands, so no
  journal or checkpoint family changes; peers converge on ordinary writer
  groups. [HTML source view](docs/HTML_SOURCE_VIEW.md#ordinary-editors)
- Add rich language V5: exactly V4's grammar, slices and rules, with links
  (inline links and image links) admitted by the new `safeLinkV2` URL policy,
  which adds canonical `mailto:`, `tel:` and `sms:` targets to the http(s)
  subset, as Quill and Lexical allow by default. Select it explicitly with
  `richLanguage: 5` (local openings and React components),
  `compileStandardRichProfileV5` / `createLocalProfileV5` (bootstrap format 10,
  `profileBootstrapJsonV5`) and `createRichToolbarV5`; the Link and Image link
  controls of a V5 editor accept contact links, which always render in the
  same window. V5 records persist in `RichDocumentSessionStore` bound to the
  V5 fingerprint (record V2). V1–V4, their fingerprints and the default
  (language 1) are unchanged, and they keep refusing contact links.
  [Rich language V5](docs/RICH_LANGUAGE_V5.md),
  [Link URL policy](docs/LINK_URL_POLICY.md#safelinkv2-rich-v5)

- Collaborate in rich language V5: shared configuration format 5, causal
  model 15 and journal 16 reuse the local V5 grammar and every V4 conflict
  policy, so contact links replicate, persist and replay exactly. Select it
  with `richLanguage: 5` in the shared openings and React components,
  `compileStandardRichSharedProfileV5` / `createRichSharedProfileV5` and
  `createRichSharedToolbarV5`; the reference relay has explicit V5 rooms
  (`init-v5`, `init-standard-v5`, document server `languageVersion: 5`). V4
  rooms, journals and peers never accept V5 data.
  [Shared V5](docs/RICH_LANGUAGE_V5.md#shared-v5)

- Keep `mailto:`, `tel:` and `sms:` links when pasting, importing or exporting
  HTML and Markdown in a rich V5 editor (`@breditor/interchange` reads the
  owner's `linkPolicyVersion()`), in the native Rust exporter
  (`RichExportOptions::link_policy`, `RichExportOptions::for_schema`) and in
  the relay's export endpoint for V5 rooms. V1–V4 conversions are unchanged.
  [Rich V5 interchange](docs/RICH_LANGUAGE_V5.md#interchange)

- Export a room's current document as HTML or Markdown from the reference
  document server: `GET /documents/v1/rooms/{room}?format=html|markdown`
  (Reader access) answers the content with its exact `revision`, interchange
  contract and aggregated losses, without a JavaScript runtime. The new native
  exporters (`breditor_core::rich_content::export_rich_html` and
  `export_rich_markdown`) are a byte-for-byte port of the TypeScript
  `@breditor/interchange` `exportHtml`/`exportMarkdown` with default options,
  checked against TypeScript-generated goldens
  (`node scripts/update-rust-export-goldens.mjs`).
  [Document server API](docs/DOCUMENT_SERVER_API.md#rest-endpoints),
  [Native Rust export](docs/RICH_INTERCHANGE.md#native-rust-export)

- Move or copy text that spans several blocks by dragging it inside a local or
  shared editor, as one Undo step. The first and last dragged blocks merge into
  the text at the drop point, and whole blocks in between are inserted with
  fresh identities (local `dropGeneralText`, shared `drop_general_text`). A
  drop from another editor on the page is a rich paste, and the source editor
  keeps its text. [Inline drag-and-drop](docs/INLINE_DRAG.md#multi-block-drops)

- Page webhook dead letters on the reference document server:
  `GET /documents/v1/webhooks/dead-letters?limit&cursor` (administrators)
  lists them oldest first with an opaque durable cursor; a page can be retried
  or discarded with one `POST`. [Document server API](docs/DOCUMENT_SERVER_API.md#webhooks)
- Check the frozen public API snapshot (`npm run check:api`) in PR CI, so an
  API change without a regenerated `docs/api` snapshot fails the PR.
- Candidate qualification: one committed plan snapshot
  (`scripts/fixtures/candidate-plan-snapshot.json`, updated with
  `node scripts/check-candidate-plan-snapshot.mjs --update`) replaces 138
  plan-shape test files. Script-contract groups skip tests that a dedicated
  stage already runs and are packed by measured duration, so the full plan
  has 13 groups instead of 44.

- Extend the opt-in HTML source view to shared document editors
  (`documentSource()`, `SharedDocumentEditorSession.source()`): Apply is one
  guarded whole-document paste and one Undo step that peers converge on. Add an
  "HTML source" toolbar toggle (`createSourceViewControl`,
  `createSharedSourceViewControl`). [HTML source view](docs/HTML_SOURCE_VIEW.md)

- Add an internal typed client and versions panel for the document server's
  version endpoints: list, restore preview, restore at the previewed revision
  with a clear stale message, save a named version and enable the catalog.
  [Document server API](docs/DOCUMENT_SERVER_API.md#versions)

- Report protected search matches before replacing: `protectedCount()` on
  local and shared search results (optional on `RichSearchResults`) counts the
  footnote-anchor and entity-inheriting hits that Replace One refuses and
  Replace All skips. [Rich search](docs/RICH_SEARCH.md)

- Add version catalog enabling, server-side named-version publication, a
  read-only restore preview and opt-in automatic snapshots on change
  (`automatic-version-snapshots-on-change@1`) to the reference document
  server API, behind `versions.publish` and `versions.automaticSnapshots`.
  [Document server API](docs/DOCUMENT_SERVER_API.md#versions)
- Refuse invalid shared block moves natively, like the local `MoveBlock`. A
  shared `move_block` authored by a writer is now refused when it would empty
  its source container or leave a section with only its summary
  (`empties_source`), or when it moves a section summary or places a block
  before one (`grammar`). Journal replay and remote merges are unchanged.
  [Shared block drag](docs/SHARED_BLOCK_DRAG.md#native-admission)

- Add `valuePolicy` and `onValuePolicy` to `SharedDomEditor`. Its local paste
  and `execute` dispatches now follow the standard inline value policy, like
  `RichDomEditor`. Policy font stacks also accept non-ASCII family names such
  as `游ゴシック`, up to 64 UTF-8 bytes.
  [Font and color policy](docs/FONT_AND_COLOR_POLICY.md#shared-editors)
- Admit inline link targets natively under the `safeLinkV1` policy. Rust
  schema admission now requires each standard inline link `href` to be a
  canonical safe `http(s)` URL, or a `#` bookmark target in V4. This covers
  documents, clipboard fragments, commands, journal replay and shared peer
  frames, so none of them can store a `javascript:`, `data:`, relative or
  non-canonical target. Input holding such a target is refused rather than
  repaired. The SDK's own input paths already stored only canonical targets.
  [Link URL policy](docs/LINK_URL_POLICY.md#scope)
- Check the opt-in `@breditor/editor/emoji-data` names mechanically against a
  vendored, pinned Unicode `emoji-test.txt` 15.1. Dataset version 2
  (`emojiDataVersion` `"2"`, id `breditor-en-2`) names 🤗 `smiling face with open
  hands` and 🅿️ `P button` (the old `:hugging_face:` and `:p_button_blood_type:`
  shortcodes still resolve) and lists 🧿 under Objects. [Emoji](docs/EMOJI.md)
- Confine the mention display stylesheet of live editors and full static
  documents to its own editor root or static surface with a prelude-less
  `@scope`, so it no longer restyles other editors, static documents, fragments
  or host content on the page.

- Apply Heading and Paragraph to covered prose as one Undo step in opt-in
  general-range editors. Local toolbar callbacks can read the active mode
  through the optional `rangeEditing` context field.

- Add opt-in restricted editing to shared and shared-document SDK sessions,
  including search owners. Applications supply editable block IDs when opening
  a writer and can change them with `setRestrictedEditing`. The watchdog
  reapplies the current host policy when it restores a writer.
  [Restricted editing](docs/RESTRICTED_EDITING.md#shared-editors-and-authority)
- Let shared restricted editors navigate editable regions with Tab and
  Shift+Tab. The shared core exposes the guarded navigation capability.
  Keyboard navigation in the mounted editor scrolls the selected region into view.

- Add optional asynchronous checkpoint capture and typing-history restore hooks
  for the browser autosave and editor SDK APIs. Local editors expose
  `checkpointJsonAsync(signal)` for cancellable checkpoint capture.
- Enable opt-in crash recovery in the local React editors through
  `initialOptions.crashRecovery`. The editor handle and `onReady` keep their
  existing types. [Crash recovery](docs/CRASH_RECOVERY.md#react-editors)
- Expose shared document history usage through `documentHistoryCapacity()`
  and support optional `automaticRollover` thresholds on persistent sessions.
- Let a shared relay recover the image bytes required by an offline edit
  before publication. Hosts can supply an asset recovery adapter and read the
  required asset IDs from a relay error.
  [Asset recovery](docs/RELAY_LOG_ROTATION_AND_ASSET_RETENTION.md)
- Let the accessible shared presence roster accept an installed SDK session
  that supplies its surface, view and UI locale.

- Fix a lost Up/Down key in the shared (collaborative) editor next to an atom
  or table when a remote update arrived between the keydown and the check
  after the native move. The remote re-render restored the old caret and the
  routed move was dropped as stale. Remote frames are now held until the move
  settles and applied right after it. The docs now also state that Down into a
  table lands in its first cell (and Up in its last), whatever the caret's
  column. See
  [docs/RICH_FLOW_NAVIGATION.md](docs/RICH_FLOW_NAVIGATION.md).

- Tighten the reference document server's identity adapters
  (`experiments/relay`, feature `server`): the OIDC/JWT adapter refuses a token
  whose `jti` or `sid` is not a 1–256-byte string without control characters
  (it could never be revoked) and a header with any `crit` member, including
  `crit: null`. `CachedJwksPolicy::with_fetch_timeout` (default 60 s) stops a
  JWKS fetch that never returns from holding the single refresh slot forever.
  A revoked identity's restore attempts are audited at most once per actor per
  minute. The RSA identity test fixtures are documented as test-only. See
  [Identity adapters](docs/IDENTITY_ADAPTERS.md).

- Fix the standard inline value policy exempting `replaceGeneralRangeText` run
  literals against the editor's current selection and caret formats instead of
  the range the command replaces. Its literals are now carried unchanged only
  when every run of its own `data.selection` already has the value. See
  [Font and color policy](docs/FONT_AND_COLOR_POLICY.md).

- **Suggestion menus** (slash commands, mentions and emoji autocomplete) no
  longer flicker while an async provider loads: the previous query's options
  stay listed (busy, dimmed and not choosable) until the new results replace
  them, and the first new option becomes active. Home and End are no longer
  captured by an open menu; they always move the caret, instead of selecting
  the first/last option only once loading had finished. See
  [docs/SLASH_COMMANDS.md](docs/SLASH_COMMANDS.md#async-item-providers).

- Fix the Markdown contents section (`exportMarkdown(json, {contents})`) leaving
  a whitespace-only heading unlinked: it is kept as raw HTML, which GitHub slugs
  as one `-` per space (`<h2>   </h2>` → `#---`), so its "Untitled heading"
  entry now links that id and it counts for de-duplication. See
  [Markdown contents section](docs/RICH_INTERCHANGE.md#markdown-contents-section).

- Refine the rich V4 inline direction policy (`languageTagDirectionV1` in
  `@breditor/browser/presentation` and its `@breditor/interchange` copy):
  `tg-PK`, `tk-AF` and `tk-IR` now render `dir="rtl"` (Arabic script in those
  regions), and Rohingya (`rhg`) renders `auto` instead of `rtl`, since its
  Latin orthography is in common use (`rhg-Rohg` stays `rtl`). HTML import now
  matches `dir` as browsers do: ASCII case-insensitive but not trimmed, so a
  padded `dir=" rtl "` is an invalid value (reported, never a block direction
  or a language conflict). The shipped UI catalogs no longer map
  `breditor_rich.boundary` to the generic refusal: the status line shows
  `refusalUnknown` with the code, which bug reports need. See
  [Inline direction](docs/RICH_LANGUAGE_V4.md#inline-direction) and
  [UI localization](docs/UI_LOCALIZATION.md#native-refusal-messages).

- Fix gaps in the reference document server's version restore
  (`experiments/relay`, feature `server`): a restore that outlives the
  handler's deadline now keeps its `concurrentOperations` slot until its
  transaction ends; restoring content equal to the current document still
  requires the service principal's Editor grant (`403` instead of
  `unchanged`); and `uncertain` is now exact: only a transaction failure after
  the `started` record is `uncertain`, an earlier one is `failed` (or keeps the
  terminal record already written). New `DocumentServer::rotate_version_audit_log`
  rotates the restore audit log without losing or splitting records. See
  [Document server API](docs/DOCUMENT_SERVER_API.md).

- The input-rule matrix now probes receive time on two writers: receiving a
  peer's marker (literal or converted) must leave the sender's document and
  create no receiver edit, Undo step or pending format. The browser matrix adds
  autolink on Enter and `:` emoji menu rows (accept with Enter and Tab, a
  composed query, a peer's query, and a peer edit while the menu is open). See
  [Rich input rules](docs/RICH_INPUT_RULES.md#rule-matrix-composition-remote-edits-and-undo).

- Shared `move_block` now reads the projection once and runs its shape checks once per
  step. Before, an authored step ran them twice, in admission and again in apply. New
  fixtures written by the pre-rule code pin two compatibility cases: a journal with a move
  the lead-line rule now refuses still restores, and an old peer's invalid move still
  merges. `docs/SHARED_BLOCK_DRAG.md` now documents two more behaviors. The planner's
  `empties_source` and native `item_lead` both refuse emptying an item. Markdown list
  joining is an authored move that passes the rule.

- Fix editing aids picking the light palette on dark themes whose background
  is reported as `oklch()`, `oklab()`, `lab()`, `lch()`, `hwb()`, `color()` or
  `color-mix()` (Tailwind v4, for example): `richColorLuminance` now reads every
  computed CSS color form, with a canvas fallback for the rest. The light/dark
  scheme is also re-evaluated when a surface ancestor's attributes change (a
  theme class or inline style) and when `prefers-color-scheme` changes, instead
  of only on the next unrelated repaint. See [Editing aids](docs/EDITING_AIDS.md).

- Fix the reference document server's version restore recording `failed` when
  the room transaction failed *after* the restore began (a panic on the
  transaction thread, or a custody check after it), although the restore may
  already be durable. Such restores now answer `503 outcome_uncertain`, notify
  connected clients to resync, and write an `uncertain` terminal audit record
  (never a second one when the terminal record was already written). `failed`
  now always means nothing was applied.

- Add `RichInputRuleKind::markdown_catalog()` and `RICH_MARKDOWN_INLINE_DELIMITERS`
  to `breditor-core` (`experimental-rich-content`): one value of every Markdown and
  autolink kind, and the exact delimiter table the inline recognizer reads. The
  input-rule matrix now derives every expected label from these registries
  (new kind families are guarded in core; new payload values such as another
  list kind still need a hand-added sample), checks that every
  inline delimiter spelling has a sample, and checks in the labels so the
  browser IME matrix must cover each native kind as well. See
  [Rich input rules](docs/RICH_INPUT_RULES.md#rule-matrix-composition-remote-edits-and-undo).

- Tighten the opt-in font/size/color `valuePolicy` of `RichDomEditor`:
  positional commands (`insertBlocks`, `replaceBlocks`, `setImageCaption`,
  `insertTable`, `insertTableRow`, `insertTableColumn`, `insertImage`, and the
  block deletions that carry a replacement block) no longer inherit the
  exemption of values already at the caret or in the selection, since they
  write somewhere else; every literal they carry is admitted like a new value.
  A `__proto__` key in an admitted fragment or command is kept as data instead
  of being dropped. See
  [Font and color policy](docs/FONT_AND_COLOR_POLICY.md).

- Fix the reference document server's `CachedJwks` (`experiments/relay`, feature
  `server`) holding its lock across the host's JWKS fetch, so one slow or hung
  identity provider request stalled every authentication behind it. At most one
  refresh is in flight and it runs unlocked; meanwhile other lookups answer from
  the cached set (within `max_age + stale_grace`) or, with no usable set, fail
  fast as `Unavailable` instead of queueing on the blocking pool.

- Fix table-caption arrow keys in right-to-left text: ArrowLeft/ArrowRight at the
  caption boundaries are now read logically (ArrowLeft moves forward in an RTL
  block), like atom navigation. The shared editor (`SharedDomEditor`) now routes
  arrow keys at caption boundaries the same way as `RichDomEditor`; before, the
  native caret decided, which follows `<caption>`'s DOM position, not where it
  is laid out.

- Fix shared editing (`breditor-collaboration`) hiding blocks that a peer created
  inside a quote, list, task list or section while another writer unwrapped it
  (for example Enter in a quoted paragraph, a list or task split, or a rule
  inserted in the quote). Such blocks stayed in history but disappeared on every
  replica until the unwrap was undone. A shared unwrap now records an explicit
  unwrap marker next to its wrapper deletion, and the projection lifts children
  still inside a marked wrapper into the wrapper's former position, right after
  the sibling they followed, the same way on every replica and in every delivery
  order. A list or task list unwrap also lifts through a concurrently created item.
  Undo of the unwrap still restores the wrapper with every child. Unwraps in
  journals and peers that predate the marker keep their original meaning, and
  journal entries without an unwrap are byte-identical to before. A new journal
  entry that unwraps, or that was planned while a wrapper was read as unwrapped,
  records `"lowering": 1`; downgrade is not supported once these features are
  used. Blocks inserted or pasted next to a lifted block land in the requested
  slot, and nested wrappers unwrapped by different writers keep split-off
  blocks after their sources. A runtime that predates the marker keeps hiding such
  blocks until it is upgraded; the shared state is the same, so upgraded peers
  converge. See [Block contracts](docs/BLOCK_CONTRACTS.md#concurrent-unwrap-compatibility).

- Add **identity adapters** to the opt-in reference document server
  (`experiments/relay`, feature `server`): an `IdentityAdapter` trait turns a
  request's credentials into an `AuthenticatedPrincipal` (stable subject,
  issuer, optional display name) with typed `IdentityError`s that map to a
  non-detailed `401 unauthenticated` or `503 identity_unavailable`. The static
  `breditor/relay-auth` accounts now implement it with unchanged behavior.
  `DocumentServer::open_with_identity` serves REST, room sockets and assets
  through a host adapter such as the new reference `OidcJwtAdapter` (RS256 and
  ES256 only; `alg: none`, HMAC and algorithm/key confusion refused; `iss`,
  `aud`, `exp`/`nbf`/`iat` with bounded skew on an injected clock; keys by
  `kid` from a host JWKS via `StaticJwks` or `CachedJwks` with bounded
  refresh; never a network fetch by the relay). A host `RevocationCheck` (by
  subject, `jti` or `sid`; `RevocationList` reference) runs on every request
  and socket message; `DocumentServer::revocations_changed()` closes revoked
  live sockets at once, and otherwise they close within the recheck interval
  (default 5 s). Revoked restore attempts are audited. Adds the optional `ring`
  dependency (server feature only). See
  [Identity adapters](docs/IDENTITY_ADAPTERS.md).

- **Arrow keys around atom blocks** (`@breditor/experimental-rich-content` and
  the shared `@breditor/collaboration` DOM editor, structural rich languages
  with flow navigation): plain arrow keys now move out of a selected image,
  table, horizontal rule or page break. Before, every engine left the atom
  selected. From adjacent text they select an image, rule or page break
  instead of skipping it or entering an image caption, and the selected atom
  is announced in the status region (localized). They enter a table's first or
  last cell. From a table's edge cell they move to an adjacent table or atom,
  or select the table when nothing lies beyond it. Left/Right follow the text
  block's direction (mirrored in right-to-left blocks). Up/Down let the native
  move run first and route only when the caret leaves its block, so wrapped
  lines are never skipped. Table-caption Up/Down now use the same check. Native
  `navigateFlow` plans each move. There is still no gap cursor: Enter or
  Shift+Enter on a selected atom adds a paragraph after or before it. See
  `docs/RICH_FLOW_NAVIGATION.md`.

- Add **version endpoints** to the opt-in reference document server
  (`experiments/relay`, feature `server`): `GET /documents/v1/rooms/{room}/versions`
  (Reader; frozen, `limit`-bounded pages over the room's immutable named-version
  catalog), `GET …/versions/{id}` (Reader; that version's Document V2 snapshot)
  and `POST …/versions/{id}/restore` (Editor; off unless the host sets
  `"versions": { "restore": true }`). Restore is a new forward edit, never
  a history rewrite: the service writer authors the native guarded restore plan as
  one ordinary writer group admitted through `Room::admit`, so connected clients
  converge through normal catch-up. The room log attributes the content to the
  service principal. A `baseRevision` precondition refuses a restore over unseen
  edits with `409 stale_revision`. For every well-formed request, callers without
  the role get the same `403 permission_denied` whether or not a version exists.
  Every authenticated restore attempt, including denials, is appended to the
  append-only `ROOMS_DIR/version-audit.jsonl` with the real actor, room, version,
  bounded from/to revisions, outcome and a timestamp from the clock injected
  through the new `DocumentServer::open_with_clock`. See
  [Document server API](docs/DOCUMENT_SERVER_API.md#versions).

- Add an optional manifest **`layout`** (`withToolbarLayout(manifest, layout)`)
  to the framework-neutral
  `BreditorToolbar` (`@breditor/browser`): controls join labelled groups with a
  priority, groups can start a new row, and `mode: "overflow"` moves the
  lowest-priority groups into a keyboard-accessible **More** disclosure (a
  `role="group"` overflow list, not an ARIA menu) when a
  row does not fit (measured with `ResizeObserver`, chosen by the pure
  `computeToolbarOverflow` exported from `@breditor/browser/advanced`), while
  `mode: "wrap"` wraps at group boundaries. Roving focus keeps one tab stop
  across rows and the overflow boundary and mirrors Left/Right under RTL.
  Manifests without `layout` render exactly as before, and applications that
  never call `withToolbarLayout` do not bundle the layout runtime (the reference
  application stays within its gzip budget). `createToolbarManifest` now rejects
  a `layout` field instead of silently dropping it. New exports:
  `withToolbarLayout`, `MAX_TOOLBAR_LAYOUT_GROUPS`,
  `MAX_TOOLBAR_LAYOUT_PRIORITY`, `ToolbarLayoutDeclaration`,
  `ToolbarLayoutGroupDeclaration`, `ToolbarLayoutState`. See
  [docs/TOOLBAR.md](docs/TOOLBAR.md#manifest-layout-groups-row-breaks-and-overflow).

- **Select All** results are now a documented, tested contract
  (docs/SELECT_ALL.md). Select All followed by Delete leaves exactly one empty
  paragraph, typing or pasting leaves one paragraph with the new text, Bold
  formats every text run and keeps atoms (a document with code refuses rather
  than skipping it), and block layout reaches every text block. Full keyboard
  ranges (Shift+Ctrl+Home or Shift+Ctrl+End) give identical results in both
  directions. Each edit is one Undo step that restores the exact document and
  selection. Local and shared Rust matrices and a Chromium/Firefox/WebKit spec
  cover documents with nested lists, captioned tables, images, mentions,
  footnotes, rules, page breaks and code.

- **Table caption placement** (`advanced-tables`). The frozen rich V4 cannot
  store a caption side: the caption is always the table's last child and the
  table admits no presentation field, so every V4 caption stays below the rows
  and there is no placement control. The V5 design (`breditor/caption-side`, a
  command, a menu control and interchange) is in
  [docs/RICH_TABLES.md](docs/RICH_TABLES.md#caption-placement). Interchange
  changes for V4 owners:
  - HTML import no longer reports `unsupported-style` for `caption-side: bottom`
    on a `<table>` (it is inherited by the caption and matches Breditor's
    layout); any other side on the table now reports it, as on the caption.
  - DOCX import keeps a `Caption`-style paragraph directly after a table that has
    no caption as that table's caption, instead of a separate paragraph, when it
    ends its container or a paragraph with text follows it. A caption before a
    table, or between two tables, still belongs to the next table; one followed by
    an image, a page break or an empty paragraph stays a paragraph. Back-to-back
    tables captioned below still give each caption to the next table.
  - DOCX export keeps a captioned image's paragraph even when the image has no
    bytes and no alternative text, so its caption is not read as the caption of
    a table before it.

- Add an opt-in, validated **font, size and color policy**
  (`breditor/standard-inline-value-policy` version 1) for the standard inline
  formats. The record lists the allowed font families with their CSS stacks, a
  pixel size range and step, and per channel the accepted CSS color syntaxes
  plus free colors or a palette. It also sets the clamp/nearest/default or
  reject handling of values outside the policy. Rust validates the record
  strictly, with typed error codes, and exposes it over the rich Wasm build
  (`richStandardInlineValuePolicyJson`, `richStandardInlineValueAdmissionJson`).
  `createStandardInlineValuePolicyV1` is the TypeScript mirror; both run one
  shared fixture. Local, selection and shared toolbar controls then offer only
  configured values. Named presets and HTML, Markdown and DOCX imports clamp or
  reject values with `style-approximation` or `unsupported-style` loss notices.
  In `RichDomEditor` only, `valuePolicy` also admits values newly introduced by
  `execute` commands and every pasted or source-view fragment. `SharedDomEditor`
  local paste and `execute` are not filtered yet. Without a policy nothing
  changes. See
  [docs/FONT_AND_COLOR_POLICY.md](docs/FONT_AND_COLOR_POLICY.md).

- Shared `move_block` now enforces the list/task-item **lead-line rule** that the
  local `moveBlock` already enforces: a live move that would leave a list or task item
  without a leading paragraph or heading is refused with nothing published. Every
  `move_block` refusal is now a typed `MoveBlockError` (`unknown_block`, `cyclic`,
  `invalid_target`, `item_lead`, `grammar`) instead of an untyped contract violation, and
  the shared block drag handle reports it as `onReject({reason: "native", native})`. Each
  step of a batch is admitted on its own, as in the local command group. Remote merges
  and journal replay are not re-judged: concurrent valid moves that together strip an
  item converge on its projected fallback lead paragraph. No format change. See
  [docs/SHARED_BLOCK_DRAG.md](docs/SHARED_BLOCK_DRAG.md#native-admission).

- Rich **find and replace** gains opt-in Unicode-aware literal matching
  (`RichSearchEquivalence::Canonical`, query JSON `"unicode":"canonical"`, search
  panel `initialQuery.unicode`): canonical (NFD) equivalence, full Unicode case
  folding (`ß`/`SS`, `ﬁ`/`fi`) without Turkic tailoring, and match ranges that
  always cover whole grapheme clusters. The default stays exact. A documented
  hidden/non-editable content policy is now enforced: footnote anchors are found
  but never replaced (Replace One refuses with `breditor_rich.search_protected`,
  Replace All skips and counts them), and a hit whose insertion would extend a
  mention or footnote is protected the same way. Change Case and shared replay
  keep every format. Replace All stays one Undo step locally and in shared
  editors. `unicode-normalization` and `tinyvec` ship in the experimental
  rich-content and shared runtimes. See
  [docs/RICH_SEARCH.md](docs/RICH_SEARCH.md).

- **Table cell alignment and fill** (`advanced-tables`). Under the frozen rich V4
  only horizontal alignment can be stored: it is the existing `block-align` on a
  cell's text blocks. A grid selection with `changeSelectionLayout`, the Alignment
  field or Control/Command+Shift+L/E/R/J aligns every selected cell (merged source
  bodies included) in one Undo step, locally and in shared rooms. V4 cells admit no
  other field, so vertical alignment and a cell fill need a V5. The V5 design
  (closed fields and a named, dark-mode-aware palette) is in
  [docs/RICH_TABLES.md](docs/RICH_TABLES.md#cell-alignment-and-fill). Interchange
  changes:
  - HTML import reports cell `vertical-align`/`valign` other than `top` and cell,
    row or table `background-color`/`bgcolor` with a new `table-cell-style` notice.
    A CSS fill is still approximated as a text highlight and now reports
    `table-cell-style` instead of `style-approximation`. A legacy `bgcolor` is
    still dropped, now reported as `table-cell-style` instead of
    `unsupported-attribute`. `vertical-align:super`
    or `sub` on a cell no longer turns the whole cell into superscript or subscript
    text, and `vertical-align:top`/`valign="top"` is no longer reported, because
    Breditor lays cells out top-aligned.
  - HTML export repeats a cell's uniform center, justify, left or right alignment
    as `text-align` on the `<td>`/`<th>`.
  - DOCX import reports a non-top `w:vAlign` and a cell fill as `table-cell-style`.
  - The editor's notice catalog and its five locales gain the new code.

- Consolidate link URL handling into **one link URL policy** (`safeLinkV1`).
  The Rust core owns it (`rich_content/safe_link_href.rs`). A single TypeScript
  mirror (`@breditor/browser` `safe_link_href.ts`) is the only TS code that
  admits link URLs, with a byte-identical copy in `@breditor/interchange`. It
  serves live rendering, the link editor, Breditor clipboard HTML, static
  rendering, HTML/Markdown/DOCX import and export, and Markdown and typed
  autolink. A shared case table runs against every one of those paths. It
  covers obfuscated `javascript:`, `data:`, `vbscript:`, relative and
  protocol-relative links, `mailto:`/`tel:` and IDN hosts. Stored V4 document
  admission and shared replay are unchanged. Behavior changes for new input,
  rendering and export:
  - Inline links canonicalize into the native subset. Raw `|`, `^`, `[`, `]`,
    backticks and braces after the host are percent-encoded, so a link such as
    `?var-x=a|b` still works as `?var-x=a%7Cb`. IPv6 hosts render as inert
    anchors and are dropped on export.
  - The link editor stores the canonical target (`HTTPS://Example.COM` →
    `https://example.com/`), and its error message names what it rejects.
  - New `xn--` labels must be valid punycode for a real non-ASCII label.
    Stored ones that are not still load, but render as inert links and are
    dropped on export with an `unsafe-link` notice.
  - Markdown import no longer converts Unicode hosts to punycode, so Unicode
    hosts are rejected everywhere. CommonMark percent-encoding of destinations
    is kept.

  See [docs/LINK_URL_POLICY.md](docs/LINK_URL_POLICY.md).

- Add an **input-rule matrix** that covers every input rule: `markdown-v1`,
  `autolink-v1`, every `typography-v1` rule and `emoji-shortcode-v1`. It is
  driven from the rule registries, so a new rule cannot skip it. It proves three
  things. Rules stay off during IME composition, including the committed text,
  which never converts later. A peer's edits never trigger a local rule. One
  Undo restores the literal typed text. It runs as Rust local and two-writer
  contract tests and as Chromium Playwright specs with real CDP IME composition,
  locally and on two shared writers. The matrix found no violations, so rule
  behavior is unchanged. The policy is now documented in `docs/RICH_INPUT_RULES.md`:
  only a plainly typed local trigger converts, and Backspace right after a
  conversion is ordinary editing, not an undo of the rule.

- **Task items pasted from GitHub, Notion and Google Docs** (`@breditor/interchange`)
  now become native task items with their checked state, nesting, text and
  inline formatting. Recognized: GitHub's `task-list-item` checkbox inputs
  (with drag handles and hovercard data on issue and mention links ignored),
  Notion's `to-do-list` blocks (adjacent blocks join into one list, children
  nest through `div.indented`) and its rendered page DOM (`notion-to_do-block`
  with a checkbox; other Notion blocks convert as before, and a to-do keeps all
  of its non-chrome content), Google Docs' `role="checkbox"` checklist items
  with checkbox images or no list marker, and `☐`/`☑`/`☒` glyphs that stand in
  for the marker of a `list-style-type: none` item. A `☐` in an ordinary
  bulleted list, a form checkbox elsewhere in the text and ARIA checkboxes
  outside list items or on ordinary bulleted items stay as they were. A strike
  covering the whole leading paragraph of a checked Docs (box image), Notion or
  glyph item is treated as checked-state presentation and dropped. No new notice
  code: dates and mentions keep their text and report as they do elsewhere.
  Markdown export of a task item whose first block needs HTML (styled
  paragraphs, headings) now puts the checkbox inside that block, so it
  re-imports into Breditor as the same task instead of an empty one (GitHub may
  not render that HTML form as a task).
  See [Task items from GitHub, Notion and Google Docs](docs/RICH_INTERCHANGE.md#task-items-from-github-notion-and-google-docs).

- **HTML import resource limits** (`@breditor/interchange`): node count, depth,
  total text, attribute count and size, `style` attribute count and size,
  `<style>` element count, total stylesheet size, CSS rules and declarations,
  and link URL length are now named limits. They are checked while the tree is
  built, so hostile input (deep nesting, giant attributes, huge style blocks,
  entity floods) stops early. Hosts can lower them, or raise some up to a hard
  maximum, with `createRichInterchange(core, {htmlImportLimits})`; defaults and
  maxima are exported as `htmlImportLimitBounds`. Structure and text limits
  refuse the import with `{error: "resource-limit", limit}` (import failures
  only; `limit` is an open-ended string type). Presentation limits drop the item
  and report a `resource-limit-…` loss notice. Parser work is now linear for tags
  with very many attributes and for reopened formatting elements. Behavior
  change: an oversized `style` attribute, too many CSS rules or declarations, or
  more than 64 KiB of stylesheets used to refuse the whole import; they now drop
  the excess and import the content. `<style>` elements past the 32nd and
  attributes past the 64th per element are now dropped. Plain prose no longer
  counts toward the HTML repair budget (now reported as `treeMutations`, not
  `nodes`). A Markdown source that fits `sourceBytes` is no longer refused for
  the length of its rendered HTML; rendered HTML over 1 MiB reports
  `outputBytes`. The HTML source view names the exceeded limit. Removed: the
  unused `interchangeLimits.treeMutations` and `interchangeLimits.styleBytes`
  fields (the 8 KiB `style` attribute bound is now
  `htmlImportLimitBounds.styleAttributeBytes`). See
  [the package guide](packages/breditor-interchange/README.md#html-import-resource-limits).

- Clipboard paste with an interchange adapter now says when foreign content had
  **nothing to insert** (every element hidden or removed, such as
  `<style>body{display:none}</style>`) or **exceeded an import size limit**,
  instead of reporting every failure as "conversion was rejected".

- Nested bullet lists cycle **disc → circle → square** by depth everywhere: the
  live and static renderers and HTML export now make the cycle explicit from the
  fourth level (browsers stay on square there), matching DOCX export. Shallower
  output is unchanged. HTML and DOCX import keep a bullet marker that is its
  depth's default silently and now report any other marker (previously a
  `<ul style="list-style-type:square">` was dropped silently) with
  `list-numbering`; `decimal-leading-zero` (CSS, Markdown `01.`, DOCX
  `decimalZero`) imports as decimal with `list-numbering`. Choosing a bullet
  style or `decimal-leading-zero` needs a grammar change: frozen V1–V4 do not
  admit it, so there is no command yet; the V5 design is in
  docs/LIST_STRUCTURE.md.

- **Writing tools** read counts and the heading outline only from the admitted
  Rust document, and add a **paragraph count** (`breditor/rich-writing-tools`
  format version 2, `counts.paragraphs`; version 1 reads still parse). Local and
  shared owners keep a per-owner `RichWritingIndex` memo, so a read after each
  publication re-segments only the edited blocks and the panel, contents list and
  status displays share one read per publication. Remote edits update counts the
  same way as local ones. Characters are grapheme clusters, non-text atoms count
  nothing, and unspaced-script (CJK, Thai) word counting is documented. A shared
  fixture checks that the earlier DOM measurement and the native counts agree.
  **Fullscreen** now keeps focus and a collapsed or non-collapsed selection when
  entering and exiting (including after a peer edit during the transition),
  restores the page scroll on exit, and reveals the caret only when it is off
  screen, without disturbing composition. See
  [docs/RICH_WRITING_TOOLS.md](docs/RICH_WRITING_TOOLS.md).

- The standard **Subscript** and **Superscript** controls now read one combined
  native value instead of combining two per-kind reads. `inspect_standard_script_v1`
  is exposed over Wasm as `breditor/standard-script-state` version 1: local
  observations add `standardScriptStateJson()` (SDK `supportsStandardScriptState`
  and `standardScriptState`) and shared owners add guarded
  `standard_script_state_json`. Its `mixed` state now also says which scripts
  appear (`StandardScriptStateV1::Mixed` gains `subscript` and `superscript`), so
  a selection partly subscript and partly plain still reads unpressed on
  Superscript. Control states are unchanged; an older module keeps the two-read
  path. See the
  [standard profile](packages/breditor-experimental-rich-content/README.md#subscript-and-superscript).

- **Inline `dir` on rich V4 language runs.** Live and static rendering and HTML
  export now write `dir` next to `lang` on `breditor/text-language` spans,
  derived from the tag (`languageTagDirectionV1` in
  `@breditor/browser/presentation`): a right-to-left script, a region-settled
  or right-to-left language gives `rtl`; a left-to-right script or language
  gives `ltr`; `und`, unknown tags and languages written in scripts of both
  directions give `auto`. Each tagged run is therefore a bidi isolate. The
  frozen V4 grammar and fingerprints are unchanged. V4 HTML import re-derives
  `dir`, reports only an explicit `dir` on a language element that is opposite
  to the derived one, and reads `dir` values case-insensitively.
  See [docs/RICH_LANGUAGE_V4.md](docs/RICH_LANGUAGE_V4.md#inline-direction).

- **Translated native refusals.** The shipped `de`, `fr`, `es`, `uk` and `ar`
  catalogs map every native refusal code (`breditor_rich.*`, `breditor_wasm.*`
  from Rust/Wasm and the rich-content wrapper) in `refusals`. A catalog that supplies `refusals` shows a
  native code without an entry through the new `refusalUnknown` template, so the
  code stays visible. The shipped-locale contract reads the code list from the
  Rust and wrapper sources. Output with no catalog is unchanged. See
  [docs/UI_LOCALIZATION.md](docs/UI_LOCALIZATION.md#native-refusal-messages).

- Add an opt-in **Markdown contents section**:
  `exportMarkdown(json, {contents: true | {title, minLevel, maxLevel, position}})`
  in `@breditor/interchange`. It prepends a title paragraph and a nested list of
  links to the heading ids GitHub generates. The slug algorithm is GitHub's:
  lowercase, delete everything outside `[\p{Word}\- ]` (Alphabetic, marks,
  decimal digits, `_`, joiners), replace each space with `-`, and
  de-duplicate with `-1`, `-2`, … across every rendered heading, including
  raw HTML headings that export keeps for headings it cannot write as Markdown.
  Footnote numbers in heading ids follow GitHub's numbering. Headings and
  labels match the static HTML and DOCX contents (a parity test checks this)
  and the level range. Empty and emoji-only headings are listed unlinked
  (`markdown-feature`). Bookmarked V4 HTML headings link to `#bm-<name>`.
  Omitting the option leaves the output
  unchanged, byte for byte. `importMarkdown` deliberately reads the section
  back as an ordinary list and does not detect contents. See
  docs/RICH_INTERCHANGE.md ("Markdown contents section").

- Test the DOCX contents field with a conforming XML parser
  (`tests/docx_contents_xml.test.ts`). The test checks the well-formedness of
  every part, the balance and order of `w:fldChar`, the exact
  `TOC \o "1-N" \h \z \u` instruction for every depth, and that hostile
  heading text never leaks into `w:instrText`. It found no defect.

- Add **`mountLocalEditor`**, the stable lifecycle API for local editors in
  non-React hosts. One call creates the owner and mounts it into a host element
  with its toolbar and options. It returns a handle with `phase`, `editor`,
  `ready`, `update({readOnly, onChange, onError})` (`null` clears a callback) and
  a synchronous, idempotent `destroy()`. Destroying before Wasm is ready rejects
  `ready` with an `AbortError`. Callers must handle that rejection on every chain
  they derive from `ready` and filter it with `isLocalEditorMountAbort`. Startup
  failures arrive only through `ready`, never `onError`. A mount after
  `destroy()` on the same host waits for the cancelled opening, so React
  StrictMode, HMR and key flips end with exactly one owner. Two active mounts on
  one host are refused. `crashRecovery` is not a mount option: crash-recovery
  hosts keep using `openLocalEditor`, which is unchanged. The decision record is
  in the editor package README ("Lifecycle API decision"). The vanilla, Custom
  Element and Vue examples and the Vue/Svelte/Angular snippets in
  docs/STATIC_RENDERING.md now use it. The example `<breditor-editor>` factory
  now takes `{mount: mountLocalEditor}` instead of `{open: openLocalEditor}`.

- Add `npm run test:examples:frameworks:installed`
  (`scripts/check-framework-examples-installed.mjs`). It packs the SDK archives,
  installs them into temporary copies of the framework examples outside the
  repository, then type-checks and builds each copy with its own TypeScript and
  Vite. It asserts that no bundled module comes from outside the consumer and runs
  the framework smoke spec against those builds.

- Markdown import applies the **GFM tagfilter** to raw HTML: `<title>`,
  `<textarea>`, `<style>`, `<xmp>`, `<iframe>`, `<noembed>`, `<noframes>`,
  `<script>` and `<plaintext>` tags import as literal text. Before, an unclosed
  one in a paragraph silently dropped every later block, or turned later markup
  into literal `</p> <p>` text. Raw `<script>`/`<style>` inside other HTML blocks
  (a `<div>`, say) and inline now import as visible literal text, as on GitHub,
  instead of being dropped. CommonMark's own raw `<script>`/`<style>`/`<textarea>`
  blocks still drop their content; text after their close tag is filtered, and
  one the Markdown block leaves open is closed at the block's end.
  A new **GFM conformance harness** checks all 672 GFM spec examples (vendored
  test data under CC-BY-SA 4.0) three ways: Markdown-to-HTML against the spec's
  reference HTML (648/672, 647 before), imported document against the reference
  HTML's import (654/672 plus 11 vacuous empty-on-both-sides, 653 before), and
  Markdown round trip (661/672 plus 11 vacuous). A checked-in list classifies
  every failure and pins the vacuous sets, failing on any regression or stale
  exclusion. See [docs/GFM_CONFORMANCE.md](docs/GFM_CONFORMANCE.md).

- Specify and pin the **versioned XML export** (`@breditor/interchange/xml`) for
  the `xml-export` catalog case. Version 1 now ships W3C XML Schemas
  (`schema/xml-1.xsd`, `schema/document-xml-1.xsd`, shared `schema/nodes-1.xsd`)
  in the package. Property JSON is canonical: object keys are sorted at every
  depth by Unicode code point, the order of the native record. Alpha-period
  correction: v1 output changes only for property objects with integer-like keys
  (such as `"9"` and `"10"`). The previous `JSON.stringify` of the parsed object
  moved those keys first, out of native order. Unpaired surrogates in text become
  U+FFFD with a `removed-content` loss, like the other XML-incompatible
  characters. Golden fixtures pin the bytes, and `xmllint`
  validates them against the schemas. See [docs/XML_EXPORT.md](docs/XML_EXPORT.md).

- **Suggestion menus** (slash commands, mentions and emoji autocomplete) now
  pass a monotonic request `token` with each provider call's `AbortSignal`.
  Only the newest token's result is shown: a slow request that resolves after a
  newer one is dropped, and every result is re-checked against the newest Rust
  view (trigger range, caret and query) before display. While a new query loads
  the previous query's options are cleared instead of briefly shown. Home and
  End select the first and last option while options are shown. See
  [docs/SLASH_COMMANDS.md](docs/SLASH_COMMANDS.md#async-item-providers).

- **Editing aids** mark more invisible characters and prove they stay out of the
  document: new `softBreak` (U+2028/U+2029), `zeroWidth` (ZWSP, ZWNJ, ZWJ outside
  emoji sequences, word joiner, BOM) and `softHyphen` kinds with `↲ ¦ ¬` glyphs;
  a light or dark palette picked from the surface background, with WCAG contrast
  (labels 4.5:1, glyphs and outlines 3:1), custom properties and forced-colors
  styles; and the two toggle chords listed in the shortcut help dialog. Browser
  tests show that edits, IME composition, find, writing counts, Copy, static
  rendering, HTML/Markdown export and Undo are byte-identical with the aids on
  and off, and that axe-core reports no new violation and the accessibility tree
  is unchanged. See [docs/EDITING_AIDS.md](docs/EDITING_AIDS.md).

- Add opt-in **footnotes** as a first-party typed inline extension
  (`breditor-footnote/footnote`), with no grammar change: frozen V1–V4 grammars
  and fingerprints are unchanged, and a profile with the extension has its own
  fingerprint (`footnoteProfileBootstrapJsonV4`, `footnoteSchemaFingerprintV4`,
  `footnoteSharedProfileConfigurationV4`). A reference is a format on one anchor
  grapheme that carries a plain-text note (1–4096 bytes). Numbers are derived in
  document order, and deleting the anchor deletes the note. **Footnote** /
  **Remove footnote** controls (`footnoteToolbarControls`,
  `sharedFootnoteToolbarControls`) and a **Footnote** slash item make each insert,
  edit or remove one Undo step, locally and in shared editors. Live and static
  rendering show accessible linked markers and a notes list with back-links. HTML
  export writes `<sup><a>` plus a notes section, and HTML import reads Breditor,
  Pandoc, markdown-it-footnote and GitHub markup. Markdown uses GFM `[^N]`
  references and definitions, DOCX uses `w:footnoteReference` and
  `word/footnotes.xml`, and EPUB lists the notes of each content document. Rich
  note bodies and endnotes are recorded as future work. New chrome strings are
  translated in every shipped catalog. See [docs/FOOTNOTES.md](docs/FOOTNOTES.md).

- Add opt-in **emoji input** for local and shared rich editors: a `:` autocomplete
  menu (`mountEmojiSuggestions`; one guarded text replacement and one Undo step),
  the `emoji-shortcode-v1` rule (`mountEmojiShortcodes`; `:tada:` → 🎉, one Undo
  restores the literal) and an emoji picker toolbar control (`createEmojiToolbar`,
  shared `createSharedEmojiToolbar`) with categories, search, skin tones and a
  host-owned recently-used list. Emoji are plain text; no grammar changes. The
  English data (1,228 RGI emoji, CLDR short names, Unicode License v3) is the
  separate `@breditor/editor/emoji-data` entry, with a hook for localized names.
  New chrome strings are translated in every shipped catalog. See
  [docs/EMOJI.md](docs/EMOJI.md).

- Add an opt-in **crash watchdog for shared editors** (`crashRecovery` on
  `openSharedEditor`, `openSharedSearchEditor`, `openSharedDocumentEditor` and
  `openSharedDocumentSearchEditor`). The recommended `crashRecovery.relay`
  factory lets the watchdog own the relay: it is rebuilt with
  `persistLocal: () => editor.flush()` on open and after each restart, and
  disposed before a crashed writer retires. A shared `crashRecovery` without
  `relay` or `onRestarted` is refused. A crashed native writer is retired without
  reading it. Its staged journal writes settle and its lease is released
  without deleting the journal. The editor then reopens in the same host from
  the durable journal (`resume`), so the relay's reconnect delivers
  unacknowledged journaled edits once. Edits that never reached the journal are
  reported as `editsLost`. The default openings are unchanged, and the React
  components reject the option. `SharedPersistentSession.discardAndClose()` now
  releases the writer lease even when a trapped native owner fails to free. See
  [docs/CRASH_RECOVERY.md](docs/CRASH_RECOVERY.md#shared-editors).

- Task checkboxes in the live and static rich renderers now share one
  accessible name: the trimmed task text, truncated with `…` on a grapheme
  cluster boundary when it is longer than 120 code points
  (`RICH_TASK_LABEL_MAX_CODE_POINTS`, `richTaskCheckLabel`). A task with no
  text is named by the new UI catalog key `taskCheckFallbackLabel` ("Task
  completed", translated in every shipped catalog) and, in
  `renderStaticDocument`, by the new `taskCheckFallbackLabel` option. The
  fine-pointer checkbox is 18px again inside its 24px column; coarse pointers
  keep the 44px target. Hosts with a complete custom `UiStrings` catalog must
  add the new key.

- Scrollable table viewports (`scrollableTables`) now take their region and
  scroll-button names from the UI catalog (`tableScrollRegion`,
  `tableScrollLeft`, `tableScrollRight`) instead of fixed English text.

- Add opt-in **code syntax highlighting** for local and shared rich editors
  (`mountRichCodeHighlighting`; `mountCodeHighlighting` in `@breditor/editor` and
  its collaboration entry). JavaScript, TypeScript, JSON, Python and Rust labels
  are colored through the CSS Custom Highlight API without changing editor DOM,
  offsets, clipboard, saved documents or history; other languages and browsers
  without the API show plain code. Highlight names no longer use
  `crypto.randomUUID`, so mounting works on plain-HTTP pages instead of throwing.
  See [docs/RICH_STRUCTURAL_V2.md](docs/RICH_STRUCTURAL_V2.md#syntax-highlighting).
  The local and shared demos link to an editable code example.

- Add an opt-in **document server API** to the reference relay
  (`serve-documents`, `server::DocumentServer`, configuration
  `breditor/relay-document-api` V1, everything off by default): authenticated
  REST listing, canonical JSON snapshots with an exact causal revision, room
  creation and retained archival, comment-thread reads; **server-side content
  injection** of allowlisted native shared commands at an exact base revision
  (stale requests refused) by a service principal's ordinary writer, admitted
  through the same durable writer-group path and seen by connected editors as a
  remote change; and **HMAC-SHA256-signed webhooks** (timestamp + replay window,
  debounced `document.changed`, `comment.created`/`comment.resolved`,
  `room.created`/`room.deleted`) with bounded queues, retries with backoff and a
  delivery log. Existing relay routers, CLI commands and log formats are
  unchanged. See [docs/DOCUMENT_SERVER_API.md](docs/DOCUMENT_SERVER_API.md).

- Add opt-in **multiple editable roots** for local rich editors
  (`docs/MULTIPLE_ROOTS.md`): a root set of ordinary V1–V4 documents with stable
  root ids, labels, attributes and order, one active root (no cross-root
  selections) and ONE global Undo/Redo order across roots. Native
  `RichRootSet`/`RichMultiRootSession` (core), `BreditorRichRootSet` (Wasm),
  `createRichRootSet`, `mountRichMultiRootEditor` (one surface per root, one
  shared toolbar that follows focus) and `restoreRichRootSet`, with a versioned
  `breditor/rich-root-set` checkpoint that re-verifies every root's history. No
  grammar change; shared multi-root is specified and deferred.

- Add native **restricted editing** (opt-in; see `docs/RESTRICTED_EDITING.md`).
  A live host policy names editable regions by retained block ids, and the
  frozen V4 grammar is unchanged. Rust admits every local command, mixed request,
  pending style and Undo/Redo step by its complete effect: anything that would
  change protected content is refused whole with `breditor_rich.restricted`.
  Local Wasm adds `restrictedEditingVersion`, `setRestrictedEditing`,
  `navigateRestrictedRegion` and an additive `restricted` view field. DOM editors
  move between regions with Tab/Shift+Tab, mark regions for presentation only
  (`richRestrictedEditingStyles`), and disable authoring controls outside them.
  `openLocalEditor({restrictedEditing: {policy}})` applies the policy before
  mount. Shared owners enforce the same rule for local work and do not filter
  incoming peer changes; relay enforcement is specified but not implemented. The
  policy is never saved, so restored owners start unrestricted.

- Add an opt-in **editor shell** for local, shared and SDK rich editors
  (`mountRichMenuBar`, `mountRichShortcutHelp`, `mountRichFloatingMenu`,
  `mountRichBalloonBlockLayout`; `mountMenuBar` / `mountShortcutHelp` /
  `mountFloatingMenu` / `mountBalloonBlockLayout` in `@breditor/editor` and its
  collaboration entry, `mountShared*` in `@breditor/collaboration`, React
  `BreditorMenuBar` / `BreditorShortcutHelp` / `BreditorFloatingMenu`). A
  WAI-ARIA **menu bar** (Alt+F9, arrows, typeahead, Escape back to the text) and
  an **empty-line block menu** (Tiptap FloatingMenu equivalent, Alt+F10) borrow
  admitted toolbar controls, so every item is the same Rust-derived state and one
  command / one Undo step (one guarded dispatch when shared). An accessible
  **keyboard shortcut help** dialog (Alt+0, focus trap, ⌘ or Ctrl display) lists
  the new read-only shortcut registry: `contextShortcuts()` on the coordinators
  plus the chords mounted presentations install (`richActiveShortcuts`). The
  host state gains `emptyParagraph`; new UI catalog block `richShellUiStringsEn`.
  Editors that mount none of it are unchanged. See
  [docs/EDITOR_SHELL.md](docs/EDITOR_SHELL.md).

- Add an opt-in, provider-agnostic **AI agent tool contract** for local and
  shared rich editors (`createRichAgentTools`, `richAgentToolsHost`,
  `mountRichAgentReview`, `richAgentMcpAdapter`; SDK `createAgentTools` /
  `agentToolsHost`, collaboration `createSharedAgentTools` /
  `sharedAgentToolsHost`, shared sessions' `agentTools()`). Nine tools with
  closed JSON Schemas (`get_document`, `get_selection`, `find_text`,
  `replace_range`, `set_format`, `insert_blocks`, `delete_blocks`,
  `set_block_type`, `propose_changes`) validate every call as untrusted input,
  bind edits to the revision the agent read (re-based only when every target
  region is unchanged) and are reviewable by default: staged edits are accepted
  as ONE native publication and Undo step (or filed as shared suggestion
  proposals); direct application is opt-in. New native Wasm command
  `commandGroup` (`commandGroupVersion() === "1"`, `supportsCommandGroup()`)
  runs 1–64 allowlisted commands as one exact history unit. No model, client or
  network code is bundled. See [docs/AI_AGENT_TOOLS.md](docs/AI_AGENT_TOOLS.md).

- Add opt-in **ruby (furigana) annotations** as a first-party typed inline
  extension, `breditor-ruby/ruby` (one required 1–256-byte `annotation`
  property), not a grammar change: the frozen V1–V4 grammars and fingerprints
  are unchanged and a profile with the extension has its own fingerprint
  (`rubyProfileBootstrapJsonV4` / `rubySchemaFingerprintV4`,
  `rubySharedProfileConfigurationV4`; Rust `ruby_extension_v1()`). **Ruby** and
  **Remove ruby** toolbar controls (`rubyToolbarControls`,
  `sharedRubyToolbarControls`, localizable by control id) set, replace or remove
  a validated reading on a selection or on the whole group around a caret, each
  in one Undo step through the generic typed-format commands. Live and static
  output render `<ruby>base<rp>(</rp><rt>…</rt><rp>)</rp></ruby>` (in the live
  editor the reading is generated content, outside the editable text). Typing
  beside or inside a base never inherits a reading, locally and in shared rooms.
  HTML import/export maps `<ruby>` for owners that report
  `supportsRubyAnnotations()` (local and shared owners alike; shared owners read
  their schema catalog through a new additive `inline_catalog_json()` owner
  read), Markdown falls back to exact HTML and DOCX writes
  `w:ruby`. The SDK `toolbar` factories receive the inline presentation as a new
  third argument. See [docs/RUBY_ANNOTATIONS.md](docs/RUBY_ANNOTATIONS.md).

- Add **multi-block list item editing** and an opt-in **legal multi-level
  numbering** presentation, without changing any rich language (V4 stays
  frozen). Rich V1–V4 items already admit `paragraph block*`; new native edits
  create and dissolve such items: Rust `JoinListItems::capture_blocks` and
  `SplitListItem::capture_block` (exact inverses, one Undo step each), local
  commands `joinListItems` `blocks: true` and `splitListItemBlock`, shared
  `join_list_items` `blocks` and `split_list_item_block`. Keys, local and
  shared: Backspace in an empty item's leading block keeps it as a later block
  of the previous item, Enter in an empty later block splits it out into a new
  item, and Tab/Shift+Tab indent/outdent ordinary list items from any of their
  blocks (Tab on a first item and top-level Shift+Tab keep focus navigation).
  `legalListNumbering: true` (live, shared and `renderStaticDocument`) draws
  `1.`, `1.2.`, `1.2.3.` markers derived from each ordered list's start and
  reversal; nothing is stored and default output is unchanged. Skip-level items
  and stored legal numbering are specified as a V5 candidate. See
  [docs/LIST_STRUCTURE.md](docs/LIST_STRUCTURE.md).

- Add opt-in **editing aids** for local and shared rich editors:
  `mountRichEditingAids` / `mountRichEditingAidsControls` (`mountEditingAids` /
  `mountEditingAidsControls` in `@breditor/editor` and its collaboration entry).
  **Show blocks** outlines every block and labels its type from the UI catalog
  (new `aid*` keys); **invisible characters** marks spaces, no-break spaces,
  tabs, hard breaks and paragraph ends with configurable glyphs; an optional
  `data-breditor-focused` attribute follows the caret's block. Everything is
  painted in an `aria-hidden`, pointer-transparent layer outside the editable
  DOM: toggling (buttons or Ctrl/Cmd+Alt+Shift+B / +P) is never a command,
  publication, shared frame or Undo step, and caret, IME, Copy and static output
  are unchanged. See [docs/EDITING_AIDS.md](docs/EDITING_AIDS.md).

- **Rich language V4 is released.** V4 is no longer a "frozen candidate": it is a
  supported, explicitly selected rich language alongside V1–V3, locally and in
  shared rooms, with the same release scope as V1–V3. The freeze guarantees are
  unchanged (any grammar change is a new V5; the lock and golden checkpoint stay
  as they are). Defaults are unchanged: an omitted `richLanguage` still selects
  language 1 in every API. No public identifier was renamed (none carried a
  "candidate" name). Docs, READMEs and TSDoc drop the "candidate", "unreleased"
  and "local-only" wording; `docs/COMPATIBILITY.md` adds a "Rich language
  releases" policy and the V4 model 14 / journal 15 binding. Additive: the
  shared session `configuration` option type now also accepts
  `SharedProfileConfigurationV4` (it already worked at runtime), and
  `scripts/check-collaboration-runtime-surface.mjs` now also requires the shared
  V4 block-field and structure exports (`v4_block_fields_version`,
  `set_details_open`, `bookmark_index_json`, `structure_commands_v4_version`).

- **Shared V4 Enter at a collapsed section summary** now behaves like the local
  `enterDetailsBody`: one guarded dispatch inserts an empty first body paragraph,
  expands the section (`set_details_open`) in the same batch, moves the caret
  there and clears pending formats, as one writer-local Undo step (previously a
  collapsed summary ignored Enter). Owners without the V4 block-field commands
  keep the old no-op. Covered by a Rust contract, a vitest case and
  `experiments/shared-browser/v4-structure.spec.mjs` in Chromium, Firefox and
  WebKit.

- Add the opt-in **`typography-v1`** input-rule set (automatic text
  transformations): smart quotes with apostrophes, `...` → `…`, delimited
  ` -- `/` --- ` → en/em dash, `(c)`/`(r)`/`(tm)`, delimited fractions and
  arrows, `<=`/`>=`/`!=`, plus an opt-in `misc` group (`(sm)`, `+/-`, `<<`,
  `>>`, `^2`, `^3`). Rules are selected by CKEditor-style groups and names
  (`include`/`exclude`), quotes by preset (`english`, `german`, `french` with
  no-break spaces, `swiss`, `polish`) or a validated custom pair. Every
  replacement is one native Undo group that restores exactly what was typed,
  keeps the replaced characters' formats, never fires in code, paste,
  composition or remote updates, and behaves identically in local and shared
  editors. Select it with `inputRules: "typography-v1"` or
  `inputRules: {rule: "typography-v1", include, exclude, quotes}` (alone or in
  a list with `markdown-v1`/`autolink-v1`). Rust `RichInputRuleSet::TYPOGRAPHY_V1`,
  `typography_with`, `RichTypographyConfig`, `RichQuoteStyle`,
  `rich_typography_replacement`; Wasm `typographyInputRulesVersion()` /
  `typography_input_rules_version()` and an optional `typography` request
  field; TypeScript `supportsTypographyInputRules()`. See
  [docs/RICH_INPUT_RULES.md](docs/RICH_INPUT_RULES.md#optional-typography-typography-v1).

- Add opt-in **formatting-productivity tools** for local and shared rich editors
  (see `docs/FORMATTING_PRODUCTIVITY.md`): a searchable, keyboard-navigable
  **special-character picker** (five built-in categories, validated host
  categories and order, names through `RichUiOptions.specialCharacters`) that
  inserts through native text input; native **case change**
  (`RichLocalSession::change_selection_case`, Wasm command `changeSelectionCase`
  and `caseChangeVersion()`, shared `RichReplica::change_selection_case_json_guarded`)
  with UPPER/lower/Title Case, Shift+F3 cycling, full Unicode mapping (`ß`→`SS`,
  final sigma, titlecase digraphs), Turkic i only for an explicit `tr`/`az`
  locale and a configurable English minor-word list, preserving format runs,
  identities and mentions in one Undo step; and a **format painter** (single-use,
  double-click sticky, Escape cancels, Mod+Alt+C/V) applying copied inline
  formatting as one native selection-format change. Toolbar factories:
  `createFormattingProductivityToolbar` and `createSharedFormattingProductivityToolbar`;
  toolbar controls may now declare an optional custom `panel` and surface `attach`.
  Default toolbars, documents and descriptors are unchanged.

- **Shared V4 interchange.** A shared V4 `SharedRichEditor` now reports the same
  eight `@breditor/interchange` capabilities as a local V4 owner (new
  `supportsTableCaptions()` and `supportsPageBreaks()`, following the shared
  structure commands), so HTML, Markdown, DOCX export and rich, Office and Google
  Docs paste convert every V4 slice in shared editors exactly as locally: list
  numbering, `lang`, image links, `<details>`, mention spans, `<caption>`, page
  breaks, bookmark ids and `#` links. Imports publish as one ordinary guarded shared
  paste (one Undo step, fresh identities). Shared V1–V3 owners keep the original
  conversions byte for byte.

- Add the **shared rich V4 inline commands**: text language, mentions and image
  links, each one native shared command and one Undo step with the local V4
  semantics. Rust `RichReplica::set_text_language_json_guarded`,
  `insert_mention_json_guarded` and `set_image_link_json_guarded` (new shared
  commands `insert_mention` and `set_image_link`; the image link is one paired
  replicated field so peers never see half a change); Wasm owner
  `inline_commands_v4_version`, `set_text_language`, `insert_mention`,
  `set_image_link`; TypeScript `SharedRichEditor.setTextLanguage`,
  `insertMention`, `setImageLink` and `supportsInlineCommandsV4`/
  `supportsTextLanguage`/`supportsMentions`/`supportsImageLinks`; the shared `@`
  menu `mountSharedMentions` (and `mountMentions` in
  `@breditor/editor/collaboration`), whose choice replaces the typed trigger in
  one guarded dispatch; and **Language**, **Clear language**, **Image link** and
  **Remove image link** in `createRichSharedToolbarV4` (`sharedInlineControlsV4`).
  Linking a decorative image is refused with a clear error. See
  [docs/SHARED_RICH_V4.md](docs/SHARED_RICH_V4.md#shared-inline-commands-text-language-mentions-image-links).

- Add **shared V4 block-field commands** (list numbering, bookmarks with internal
  links, section open state) for shared rich language V4 rooms. New shared commands
  `set_list_numbering` (owned fields `list-style` and `list-reversed`; a start change
  rides along as `set_list_kind` in the same group), `set_bookmark`, `rename_bookmark`
  (moves the anchor and retargets every same-window `#name` link in one group) and
  `set_details_open`; a guarded `set_details_open` owner call that moves a selection
  out of a collapsed body; and the `bookmark_index_json` read (Wasm capability
  `v4_block_fields_version()` `"1"`). Each is one Undo step with the local V4
  semantics: duplicate bookmark names are refused locally with a clear error, and
  concurrent same-field edits resolve by the existing register order. TypeScript:
  `SharedRichEditor.supportsListNumbering()`, `supportsBookmarks()`,
  `supportsDetails()`, `setListNumbering()`, `setBookmark()`, `renameBookmark()`,
  `setDetailsOpen()` and `bookmarkIndex()`; `createRichSharedToolbarV4` adds **List
  numbering**, **Bookmark**, **Remove bookmark**, **Link to bookmark** and
  **Expand/Collapse section**. The shared surface now renders bookmarks and internal
  links for V4 owners and keeps sections and internal links inert while editing.
  A `set_list_kind` start change on a seeded ordered list now also rewrites the seeded
  start field, so it is no longer refused, and splitting a styled or reversed shared
  ordered list keeps the style and counting order on the new tail list (both were
  previously refused).

- Add the **shared V4 structure commands** for collapsible sections, page breaks
  and table captions (explicit model-14 owners only; V1–V3 owners refuse them).
  New shared commands `wrap_details` / `unwrap_details`, `insert_page_break` /
  `delete_page_break` and `add_table_caption` / `remove_table_caption` are each one
  guarded dispatch and one writer-local Undo step, converge across concurrent
  writers, replay exactly from checkpoints and never rely on a V4 merge repair.
  Wasm reports `structure_commands_v4_version()`; TypeScript adds
  `SharedRichEditor.supportsSharedStructureV4()`, `wrapDetails`, `unwrapDetails`,
  `insertPageBreak`, `deletePageBreak`, `addTableCaption`, `removeTableCaption` and
  `createSharedStructureControlsV4`. `createRichSharedToolbarV4` (and therefore the
  `@breditor/editor` shared V4 sessions) gains **Collapsible section**, **Remove
  collapsible section**, **Page break** and **Table caption**; the standard shared
  slash menu gains **Collapsible section** and **Page break** (V4 toolbars only, one
  Undo step with the trigger removal). Backspace at a summary start unwraps the
  section, Backspace in an empty caption removes it, Enter in a caption inserts a
  line break and Enter in an open summary opens a first body paragraph, as locally.
  Removing a caption also removes a concurrently added caption candidate that the
  projection hid, so no hidden caption surfaces in its place. Shared editors now
  render page breaks with the local page-break styles (`richPageBreakStyles`, also
  exported from `@breditor/experimental-rich-content/rendering`), so a shared page
  break is visible and node-selectable by click.

- Add explicit **shared rich language V4** (foundation). A shared room can now
  hold, replicate, persist and replay documents using any of the eight frozen V4
  slices with exact convergence. Selection follows the V2/V3 precedent: shared
  configuration **format 4**, causal **model 14** and **journal 15**
  (`SharedRichProfile::from_configuration_json_v4` /
  `from_standard_configuration_json_v4` / `from_schema_v4`; Wasm
  `from_configuration_json_v4`; TypeScript `compileRichSharedProfileV4`,
  `compileStandardRichSharedProfileV4`, `createRichSharedProfileV4`,
  `richSharedProfileConfigurationV4`, `createRichSharedToolbarV4`,
  `SharedRichEditor.supportsRichLanguageV4()`). The shared grammar is the frozen
  local V4 grammar (same compiler entry, rule revision and fingerprints, proved by
  tests). `openSharedEditor`, `openSharedSearchEditor`, `openSharedDocumentEditor`
  and `openSharedDocumentSearchEditor` now accept `richLanguage: 4` (they no longer
  reject it); values outside 1–4 are still refused. Shared durable records bind
  language 4 to model 14/journal 15. The reference relay adds
  `create_language_v4` / `create_standard_language_v4` (`init-v4`,
  `init-standard-v4`), a new `seedLanguageV4` record and
  `AtomicTransportProfile::LanguageV4`. Older runtimes and relays refuse V4 rooms,
  frames, journals and records, and V4 owners refuse V3 ones. Concurrent merges
  that would break a V4 invariant (duplicate bookmark names, a partially edited
  mention, a section without its summary or body, a non-root page break, a second
  table caption, a link on a decorative image) are repaired deterministically on
  every peer; local commands that would need such a repair are refused. Generic
  shared editing works on V4 content; per-slice shared commands and toolbar
  controls are the next step. See `docs/SHARED_RICH_V4.md`.

- `@breditor/interchange` Markdown export: a paragraph, heading or GFM table cell
  with a formatted run, code span or link next to a single space (`see **b** c`,
  `see [a](<url>) b`, `see <https://example.com/> now`) now exports as Markdown
  instead of a safe HTML block with a `markdown-feature` notice. Whitespace rules
  (no leading/trailing block spaces, no runs of two or more spaces, no spaces
  after a hard break, no tabs/CR) now apply to the block's whole text rather than
  to each run. Emphasis whose own text starts or ends with a space (`**b **`)
  still uses HTML. Every emitted block is still re-parsed and must reproduce the
  same text and formats, so content is unchanged on reimport; only more output is
  Markdown.

- Freeze candidate rich language V4 at its eight slices and allow saving it
  locally. V4's grammar, rule revision 4 and fingerprints no longer change; a
  later grammar change is a new language (V5). The stock profile
  `breditor-editor/standard@4` has the frozen fingerprint
  `sha256:7ac98189f850119abd83956f49b82fdbdcc91a77033781fbde090ba931fccc77`,
  exported as `standardSchemaFingerprintV4` from `@breditor/editor`. One
  canonical Rust lock and a golden saved V4 checkpoint enforce the freeze.
  `RichDocumentSessionStore` now accepts `{richLanguage: 4, schemaFingerprint}`
  and writes record V2 with the exact fingerprint, refusing checkpoints and
  records bound to another fingerprint, language or history; languages 1–3 keep
  record V1 unchanged, and older runtimes refuse V4 records. Native V4
  checkpoints already bind the fingerprint in their base document. V4 remains a
  local-only candidate and is not released; shared V4 is in progress.

- Test infrastructure: shared-editor browser qualification builds again. The
  research feasibility crate (`experiments/collaboration`, which compiles the
  canonical collaboration sources with `research`) failed for wasm32 and natively
  because the research-only `RichReplicaProbe.join_frame` constructor lacked the
  owner's newer `initial_read_only`, `review` and `search_reads` fields; it now uses
  the same `from_replica` initialization as every other constructor (open one-shot
  read-only initialization, no review session, a fresh search-read lease). Seven
  newer canonical conformance files (autolink/list input rules, shared slash
  batches, trigger composites, AI rewrite, native branch union, writer clocks)
  gained their research-manifest shims, as `scripts/collaboration-promotion.test.mjs`
  requires; they pass there too. The
  shared-browser Playwright config splits WebKit into `webkit-1`…`webkit-N`
  projects like the rich-browser suite (the per-file matrix selects them with
  `--project='webkit*'`; whole-run cap 45 minutes, per-test deadline unchanged).
  New two-writer shared specs cover slash commands, AI rewrite review and
  `markdown-v1` list/code-block input rules. The `/demo` spec now clicks the
  editor toolbar's Undo/Redo explicitly: since the demo mounted the selection
  toolbar and context menu, `#a [data-shared-action="undo"]` matched two buttons
  (a test selector defect, not an editor change). Build steps are in
  `experiments/collaboration/README.md`.

- Test infrastructure: the rich-browser Playwright suite now runs WebKit as
  `webkit-1`…`webkit-N` projects (one per five spec files, round-robin). Playwright's
  macOS WebKit stops opening pages after about 63 test contexts in one browser
  instance, so a single full run used to hang at the 64th and 128th tests. Each
  project gets a fresh browser; select all of WebKit with `--project='webkit*'`.
  The global timeout is now 20 minutes for the full three-engine run.

- Wire the opt-in AI rewrite and language-check tools to shared editors (audit
  gap `ai-and-language-tools`): `sharedAiToolsHost`, `mountSharedAiTools` and
  `mountSharedLanguageCheck` in `@breditor/collaboration`, `aiTools()` on the
  SDK's `SharedEditorSession` / `SharedDocumentEditorSession`, and React
  `BreditorSharedAiTools` / `BreditorSharedLanguageCheck`. Same provider
  contract, scopes, bounds and cancellation as local editors; text is read from
  the shared owner's admitted document JSON. Accept and each language suggestion
  are one new `SharedDomEditor.replacePlainTextRange(...)` call: one guarded native
  plain-text range replacement (`replace_plain_text`, or general range plain
  input for general-v1 owners) with the current revision, one writer-local
  history group never joined with typing; Undo leaves peers' edits intact. A
  rewrite review is bound to its target region only (new host option
  `aiStaleScope: "target"`; local editors keep whole-document binding), so peers
  editing elsewhere never stale it, while a peer edit, format or insertion inside
  the target does. Language issues in blocks a peer changed are dropped; others
  stay. Formatted (Markdown/HTML) rewrite output is not offered for shared
  editors. In shared rooms the provider may receive other participants' text;
  hosts must obtain their consent. No new command, history family, saved setting
  or Rust capability. See the "Shared editors" section of
  docs/AI_AND_LANGUAGE_TOOLS.md.

- `@breditor/interchange`: opt-in GFM autolink literals for Markdown import
  (audit gap `markdown`). `importMarkdown(source, {autolinks: true})` links bare
  `https://…`, `http://…` and `www.…` literals only when the editor's typed
  `autolink-v1` rule would: the same candidate grammar and trailing punctuation
  (mirrored from Rust `rich_autolink_candidate` and parity-tested against it)
  and the same canonical `safeLinkV1` target subset as image links. Never inside
  code, existing links, `<…>` autolinks, image labels or raw `<a>`/`<code>`, nor
  across a backslash escape or entity. The version-one dialect is unchanged when
  the option is omitted; `interchangeContractV1.markdownAutolinks` names the
  opt-in. Markdown export now writes a link whose text is its exact target as
  `<url>` (when that re-parses identically) and escapes `://` in plain text
  (`https\://…`), so round trips stay exact with or without the option.

- `@breditor/interchange`: Word desktop and Word for the web list numbering maps
  to candidate rich V4 list styles (audit gap `office-paste`). For owners that
  report `supportsListNumbering()`, Word desktop `a.`/`A.`/`i.`/`I.` markers and
  Word for the web lettered/roman `list-style-type` with `%N.` level text become
  native lower/upper alpha or roman ordered lists with their start and no
  `list-numbering` notice; parenthesized, compound or unprovable formats keep the
  closest style and are still reported. Other owners keep the original decimal
  conversion and notices exactly.

- Add opt-in slash commands to shared (collaborative) editors (audit gap
  `mentions-slash`, shared half). `mountSharedSlashCommands(dom, {items})` in
  `@breditor/collaboration` reuses the local typed-trigger session unchanged
  (trigger detection, cancellation, async providers, accessible listbox, UI
  catalog strings); remote publications re-check the trigger, so a peer edit
  before the slash, removal of the trigger block or a remote read-only policy
  cancels the menu. Choosing an item publishes one guarded shared dispatch,
  `{commands:[delete_text(trigger), command]}`, at the checked revision, which
  shared history undoes and redoes as one group; a refused batch publishes
  nothing. `createSharedSlashCommands(controls)` maps Text, Heading 1–3, Bullet
  and Numbered list, Table and, on V2/V3 toolbars, Task list, Quote, Code block
  and Divider onto the shared toolbar's own controls (only block-identity
  commands, `sharedSlashCommandKinds`, are admitted). Collapsible section, Page
  break and the `@` mention menu stay local-only: shared editors are rich V1–V3.
  The SDK adds `mountSlashCommands(session)` to `@breditor/editor/collaboration`
  (default items from the new `toolbarControls()` on shared sessions) and
  `BreditorSharedSlashCommands` to `@breditor/editor/collaboration/react`. See
  docs/SLASH_COMMANDS.md#shared-editors.

- Add named bookmarks and internal links to the unreleased local-only candidate
  rich V4 (audit gap `document-utilities`). `breditor/bookmark` is an optional,
  document-unique name (`[A-Za-z][A-Za-z0-9_-]{0,63}`) on a paragraph, heading or
  code block (their persisted type revisions move to 2 in V4); an internal link is
  the standard link with href `#name` (same window only), a separate bounded grammar
  next to the unchanged external link policy. Dangling links are allowed, reported
  by `RichBookmarkIndex` / `bookmarkIndex()` and rendered with
  `data-rich-link-broken`; `renameBookmark` renames and retargets every link in one
  history group, `setBookmark` sets or clears. Pasted blocks never carry a bookmark.
  Live and static renderers emit `id="bm-<name>"` / `data-rich-bookmark` and
  `href="#bm-<name>"`; links are inert while editing and scroll within their own
  surface when read-only. The V4 toolbar gains **Bookmark**, **Remove bookmark** and
  **Link to bookmark** (`RichToolbarReading.options` supplies document-dependent
  select choices). V4-only HTML interchange maps ids, `<a name>` anchors and
  `#fragment` links (`supportsBookmarks()`), Markdown falls back to HTML, and DOCX
  export writes `w:bookmarkStart`/`w:bookmarkEnd` and `w:hyperlink w:anchor`. Wasm
  descriptor `bookmarkVersion: 1`. The V4 fingerprint changes; V1–V3, their
  fingerprints and their conversion are unchanged. Footnotes and template fields are
  later work. See docs/RICH_LANGUAGE_V4.md.

- Fix typing after a line break at the very end of a text block in rich local
  and shared editors. In Chromium and WebKit, Shift+Enter at the end of a
  paragraph or heading (or Enter at the end of an image or table caption)
  followed by typing put the text before the new break, and Backspace removed
  the character before it; no engine showed the new empty line. A lone trailing
  LF in a `pre-wrap` block is not a native caret position, so the live renderer
  now appends a presentation-only `<br data-rich-trailing-break>` to text blocks
  ending in LF. It has no text: document content, model offsets, clipboard,
  search and static rendering are unchanged. See the hard-break section of
  docs/RICH_STRUCTURAL_V2.md.

- Add explicit page breaks to the unreleased local-only candidate rich V4 and an
  opt-in print presentation layer (audit gap `pagination`). Breditor stays a flow
  editor, not a pagination engine. `breditor/page-break` is an atomic,
  content-free block admitted only as a direct child of the document root;
  guarded `insertPageBreak` (root positions only, caret kept) and
  `deletePageBreak` commands are one history group each, and a page break is
  node-selectable, a flow-navigation stop, deleted whole, moved only within the
  root, skipped by search and kept by copy/paste (V1–V3 owners refuse the record).
  Live and static renderers emit `<div class="breditor-page-break" role="separator"
  aria-label="Page break" style="break-after:page;page-break-after:always">`; the
  V4 toolbar and slash menu gain **Page break**. New `richPrintStyles` (A4/Letter,
  portrait/landscape, three margin presets: forced breaks, rows, captions and
  figures kept whole, headings kept with the next block, `<thead>` repeated,
  chrome hidden), `mountRichPrintPreview` (approximate on-screen page guides) and
  the static renderer's `print` option (embedded print CSS, leading header rows in
  `<thead>`). V4-only HTML interchange maps Word and Google Docs page breaks and
  forced-break CSS (`supportsPageBreaks()`), exports
  `<div style="break-after:page;page-break-after:always"></div>`, and Markdown
  falls back to that HTML with `markdown-feature`. New UI catalog keys
  `pageBreakLabel` and `printPreviewLabel` (separate block). Wasm descriptor
  `pageBreakVersion: 1`. The V4 fingerprint changes; V1–V3, their fingerprints and
  their conversion are unchanged. See docs/PAGINATION_AND_PRINT.md.

- Finish the `markdown-v1` list and code shortcuts (opt-in; no new rule-set name,
  Wasm method, capability or saved format). Typing `[ ] `, `[x] ` or `[X] ` at the
  start of a top-level bullet item's first line converts that one item to a task,
  splitting the list around it (a converted first item joins a directly preceding
  task list). A bullet, numbered or task marker typed in a paragraph directly after
  a compatible list appends one item to that list instead of starting a second
  adjacent list (numbered markers join only as the list's next ordinal). A third
  Enter at the end of a code block whose text ends in two empty lines removes those
  line feeds and enters a fresh paragraph after the code. Each conversion is one
  isolated Undo step that restores the typed text, built only from existing
  retained-identity actions/causal commands (wrap, move, outdent, insert); paste,
  composition, remote updates and read-only owners never trigger them. Ordered,
  nested and multi-paragraph items, typed markers inside an item's first line,
  forward joins and Shift+Enter in code stay literal. See docs/RICH_INPUT_RULES.md.

- Add opt-in, provider-agnostic AI rewrite and language-check tools for local
  editors (`mountRichAiTools` / `mountAiTools` / `BreditorAiTools` and
  `mountRichLanguageCheck` / `mountLanguageCheck` / `BreditorLanguageCheck`). The
  host supplies the provider function; Breditor makes no network calls. Only the
  explicitly scoped plain text (selection, block or, for language checks, the
  whole document) is passed to the provider with an `AbortSignal`, deadline and
  size bounds. Provider output is untrusted: shapes and encodings are checked,
  Markdown/HTML goes only through an explicit `@breditor/interchange` adapter
  with loss notices, and nothing is inserted into the DOM as HTML. A rewrite is
  reviewed as a before/after diff and applied on Accept as one ordinary guarded
  range command (one Undo step), refused as stale when the document content
  changed. Language issues are painted outside the editing DOM, reviewed from a
  keyboard list and applied one guarded replacement at a time; issues in changed
  blocks are dropped. New `ai*`/`lang*` UI catalog keys live in a separate block;
  existing keys are unchanged. Shared editors: see the shared AI tools entry.
  See docs/AI_AND_LANGUAGE_TOOLS.md.

- Add table captions to the unreleased local-only candidate rich V4: a V4
  `breditor/table` admits, after its rows, at most one `breditor/paragraph`
  caption (rows keep their child indices; row/column/merge grammar is unchanged).
  The caption is an ordinary paragraph (formats, language, mentions, layout) that
  is never split, joined, converted or moved alone; Enter inserts a line break and
  Backspace in an empty caption removes it. Guarded `addTableCaption` (caret moves
  into the new empty caption) and `removeTableCaption` commands are one history
  group each; every row, column and cell action keeps the caption last, grid
  selections and grid copies never include it, flow navigation leaves it through
  its table, search covers it after the cells and node/document copies keep it.
  Live and static renderers emit `<table><caption data-rich-table-caption
  style="caption-side:bottom">…` (first in the DOM, laid out after the rows) and
  the V4 toolbar gains **Table caption**. V4-only HTML interchange maps
  `<caption>` (`supportsTableCaptions()`), Markdown falls back to HTML with
  `markdown-feature`. Wasm descriptor `tableCaptionVersion: 1`. The V4 fingerprint
  changes; V1–V3, their fingerprints and their `<caption>` conversion are
  unchanged.

- Add optional typed autolink (`inputRules: "autolink-v1"`, alone or as
  `["markdown-v1", "autolink-v1"]`) for local and shared owners, vanilla and
  React. A typed space, or Enter at a caret, after a lowercase `https://`,
  `http://` or `www.` run converts it to the standard link format
  (`www.` targets `https://www.…`); trailing `.`, `,`, `:`, `;`, `!`, `?`,
  quotes and unbalanced `)`/`]`/`}` stay plain. The target must already be a
  canonical value of the native `safeLinkV1` subset that image links use, so
  unsafe schemes (`javascript:`, `data:`…), credentials, Unicode/IDN and other
  non-canonical spellings stay literal. Code, existing links, paste,
  composition, remote and read-only input never convert. One Undo removes only
  the link and keeps the typed space or paragraph split. New additive native
  calls (`inputRuleSetsVersion`/`input_rule_sets_version` `1`, rule-set typing
  calls, `insertParagraphWithAutolink`/`split_with_autolink`) and SDK methods
  (`supportsInputRuleSets`, `insertPlainTextWithInputRules`,
  `insertTypingTextWithInputRules`, `insertParagraphWithAutolink`,
  `splitWithAutolink`); omitted `inputRules` and `markdown-v1` behave as before.
  No schema, fingerprint, saved format or recovery family changes.

- Add durable mention entities to the unreleased local-only candidate rich V4: a
  native `breditor/mention` inline format over the exact text `@` + label with a
  closed kind (`user`, `page`, `tag`), a bounded opaque id and a label snapshot.
  A sealed law admits only whole `@label` copies; every selection snaps out of
  mentions (Backspace deletes one whole), typing never inherits one and search
  never matches inside one. A guarded `insertMention` command replaces the typed
  `@query` trigger plus a trailing space in one history group (one Undo step).
  The slash-command session is generalised into a shared typed-trigger session
  (slash behaviour unchanged) and `mountRichMentions` / `mountMentions` add an
  opt-in `@` menu with AbortSignal-cancelled async providers and new
  `mention*` UI catalog keys. Live and static renderers show an inert
  `span.breditor-mention` chip (no link); V4-only HTML interchange maps that
  span, Markdown falls back to HTML with `markdown-feature`, native clipboard
  keeps the entity and plain text is `@label`. Mentions are allowed in section
  summaries. The V4 fingerprint changes; V1–V3, their fingerprints and their
  interchange are unchanged.

- Add collapsible sections to the unreleased local-only candidate rich V4: a
  `breditor/details` container (exactly one leading `breditor/details-summary`
  inline text block, then one or more flow blocks) admitted in every V4 flow
  container, nesting at most 8 sections deep, with persisted open state
  `breditor/details-open` (only `true`; absence is collapsed). New guarded
  `wrapDetails`, `unwrapDetails`, `setDetailsOpen` and `enterDetailsBody`
  commands are one history group each; summaries are never split, joined,
  converted or moved, collapsing moves a hidden selection to the summary end and
  flow navigation skips collapsed bodies. The live renderer uses native
  `<details>`/`<summary>` but never toggles natively while editing; the static
  renderer emits native `<details open>`. The V4 toolbar adds **Collapsible
  section**, **Remove collapsible section** and **Expand/Collapse section** (plus
  a slash item); V4-only HTML interchange maps `<details>`/`<summary>`/`open`,
  Markdown falls back to HTML with `markdown-feature`, and native clipboard keeps
  whole sections. The V4 grammar and fingerprint change; V1–V3, their
  fingerprints and their interchange are unchanged.

- Add image links to the unreleased local-only candidate rich V4: optional
  `breditor/image-href` (a canonical credential-free HTTP(S) URL under the inline
  `safeLinkV1` policy with canonical storage, at most 2,048 bytes) and
  `breditor/image-link-new-window` (only `true`) on `breditor/image`, never on a
  decorative image. A guarded `setImageLink` command sets, replaces or clears a
  link in one history group; live and static renderers wrap only the image in a
  `safeLinkV1` anchor that stays inert while editing (clicking selects the
  image); the V4 toolbar adds **Image link** / **Remove image link**; V4-only
  HTML and `[![alt](src)](href)` Markdown interchange and native clipboard keep
  the link. `breditor/image` is persisted type revision 2 in V4, so the V4
  fingerprint changes; V1–V3, their fingerprints and their interchange are
  unchanged.

- Add text-run language to the unreleased local-only candidate rich V4: a native
  `breditor/text-language` inline format holding one canonical, bounded BCP 47
  tag (no extlang, extensions, private use or grandfathered tags; at most 35
  bytes; strict canonical storage, case canonicalized at input boundaries), a
  `setTextLanguage` command over the native selection (one history group, caret
  pending formats), `<span lang>` live/static rendering through the new
  `safeLanguageTagV1` policy, V4 **Language** / **Clear language** toolbar
  controls and V4-only HTML `lang`/`xml:lang` interchange with Markdown HTML
  fallback. The V4 fingerprint changes; V1–V3, their fingerprints and their
  interchange behavior are unchanged.

- Add the explicit, unreleased, local-only candidate rich language V4 (bootstrap
  format 9, `richLanguage: 4`) with bounded ordered-list numbering: marker style
  (decimal, lower/upper alpha, lower/upper roman) and reversal per list, a guarded
  `setListNumbering` command, live/static rendering, a V4 toolbar control and
  profile-aware HTML/Markdown interchange. V1–V3, their fingerprints and defaults
  are unchanged; shared openings reject `richLanguage: 4`. V4's fingerprint will
  change as later candidate slices land; do not persist V4 data yet.

- Verify original review/metadata journals under actual cold target custody.
  Preserve retained packets, receipts and future Native histories across the
  canonical shutdown checkpoint. Real journal invalidation now revokes the
  inspection before new continuation input is read. Source and independently
  installed packages each pass seven cases; full joint publication remains open.

- Preserve exact selection affinity across repeated reads of an unchanged DOM
  range while keeping programmatic-echo suppression one-use. This fixes typing
  undo groups splitting at interior list carets. Real movement, changed render,
  DOM drift, clear and disposal still invalidate the selection sidecar.

- Cover scripted composition in the production list demo, including formatted
  heading replacement, deferred autosave, exact directional selection/history
  after V6 reload, cancellation and invalid-structure recovery. Construct native
  event classes explicitly; these tests do not claim physical IME qualification.

- Add a disposable headings-and-flat-lists clipboard qualification page using
  the real editor and a bounded, content-redacted recorder. Bind reports to the
  candidate Wasm hash; keep autosave and Clipboard API calls out of this fixture.
  Cover cross-item plain-text transfer, numbered-list history, empty-item exit,
  reset-on-reload and accessibility without treating automation as native input.

- Borrow each element's immutable schema definition once per validation visit,
  reusing its property, identity and child rules without caching validation
  results or skipping checks. Add an exact unknown-element diagnostic regression
  covering properties, duplicate IDs and descendants.

- Reserve the appended slot when constructing child paths, avoiding temporary
  vector growth during validation and editing. Cover every supported path depth,
  shared sources and extreme child indices without changing path limits or wire
  formats. Preserve engine-specific package failures and atomic measurement
  failure snapshots for investigating intermittent qualification timeouts.

- Add an isolated named-Wasm profiling build with unchanged ABI checks and
  explicitly labeled package/measurement reports. Collect a fresh source-named
  profile; never relabel stripped profiles using a different executable.

- Add a separate installed-Wasm `--core-only` performance diagnostic for fresh
  action-state preparation, exact cache hits, editing, projection-handle reads
  and recovery. Keep the full-browser fixture unchanged; record measurement
  scope explicitly and retain correctness checks and failed diagnostic runs.

- Avoid reparsing unchanged output items when deriving flat-list text-preservation
  metadata. Keep complete source-fragment checking and full result/document
  validation. Add malformed-untouched-content and formatting-versus-text-change
  regressions, including exact inverse recovery.

- Restrict flat-list paragraph/heading replacement payloads to touched blocks,
  while retaining complete list guards, layout and final-document validation.
  Regression checks cover narrow ranges, empty and Unicode items, excluded end
  boundaries, V6 round trips and exact selection/pending-format/history recovery.
  Nested lists remain deferred; shipping artifacts and wire versions are unchanged.

- Reuse a flat-list text replacement's validated derivation within one Rust
  application instead of reconstructing it twice. Keep full source/result and
  final-document checks; add a repeated-application budget regression. Add
  opt-in Chromium CPU profiles to the isolated measurement runner. Timing
  variance prevents claiming a reliable end-to-end speedup from this alone.

- Mitigate a reproduced large-list WebKit heading-export rejection by comparing
  exact semantic block labels after validation. Retain strict rank rejection and
  exact undo/backup/redo checks; no Rust/Wasm or shipping artifacts changed.
  Add installed-package performance/correctness measurements with retained
  failures. Large-list latency and broader/native browser qualification remain
  open; this is not a general WebKit fix.

- Add a non-publishing flat-list packed-consumer check: stage private tarballs,
  install offline outside the workspace, verify strict package-root imports and
  V6 toolbar/history recovery in three browsers, and run the existing base
  consumer against the same artifacts. Report size overruns explicitly without
  raising default ceilings or replacing shipping artifacts.

- Add a separate experimental flat-list React preview with headings, typed inline
  controls, V6 autosave/reload and independent backup recovery. Keep standard and
  heading demo slots and package artifacts unchanged. Bind each demo profile to
  its editor factory before inspecting backup bytes.

- Fix ordinary input rejecting equivalent child-boundary and text-run target
  positions in Chromium/WebKit. Compare spatial endpoints within the same block
  while preserving exact directional selections and affinities for Rust history.
  Four regressions failed before the fix; browser keyboard and list undo/reload
  scenarios now cover the case. This is distinct from the historical intermittent
  WebKit fault.

- Add explicit experimental `BreditorBrowserEditor.openFlatLists` startup through
  the shared high-level owner. Integrate the list renderer, controllers, toolbar,
  intent API, Session V6 autosave and backup restore with all-or-nothing teardown.
  Reject list profiles from ordinary startup at runtime and in TypeScript.
  Real-browser tests verify exact undo/redo after reopen and failed-startup cleanup
  that preserves application-owned content. Visible demo and physical input
  qualification remain pending; packaged artifacts are unchanged.

- Admit explicit Session V6 bindings in the existing IndexedDB checkpoint store
  for experimental flat lists. Keep the same record envelope, default slots,
  limits, digest and CAS rules. Verify real list autosave/reopen with exact undo
  and redo selection recovery in all three browser engines; stale writers pause
  without overwriting the winner.

- Connect the experimental flat-list controllers through the shared native event
  router. Preserve single-host ownership, composition/clipboard/ordinary routing
  priority, exact adapter-bound queues, deferred canonical repair, one-time
  lifecycle notification and inert callbacks after disposal/fault. Real-Wasm
  cross-browser tests now dispatch through installed listeners and verify exact
  history/reload behavior. Physical native-input qualification remains pending.

- Connect experimental flat-list copy/cut/paste to the shared leased clipboard
  controller and list-aware Rust commands. Serialize exact hierarchical text
  selections without changing the document model; preserve item-boundary slices,
  cut write-before-delete, authoritative plain-text paste, one-use input echoes,
  exact undo/redo and Session V6 recovery. Clipboard output intentionally omits
  list markers and heading ranks; structural rich paste and OS clipboard
  qualification remain outside this checkpoint.

- Connect experimental list composition events to the shared controller, queue
  lease, strict DOM reconciliation and Rust command path. Cover explicit/implicit
  starts, cancellation, recovery and one-time late-input echoes. Fix shared
  target refinement losing backward selection direction and affinities when
  the native ordered range covers exactly the captured semantic span. Genuine
  target changes still refine normally. OS IME qualification remains pending.

- Extend experimental list composition ownership through the shared renderer
  and production Wasm adapter. Reconcile provisional text by its exact list-item
  path; reject structural, numbering and neighboring-text drift. Restore or
  discard native DOM without mutating Rust, then commit the validated candidate
  through normal commands with exact undo/redo and checkpoint recovery. Native
  composition event routing and OS IME qualification remain pending.

- Connect the experimental flat-list toolbar to the production list queue and
  Wasm adapter. Add named-intent controls for paragraph, headings 1–6, bullet
  lists, numbered lists and Remove list alongside formatting and undo/redo.
  Preserve exact backward selections and history across toolbar focus changes;
  reject busy delivery without queueing and never retry uncertain outcomes.
  This is internal integration, not a shipping list editor or native-input
  qualification. Nested lists remain deferred.

- Connect experimental heading deletion to boundary joins and cross-block
  selected deletion. Add cross-block type-over with spatial format inheritance.
  Both retain the left/start kind; undo restores all original kinds and exact
  selections. Preserve directional grapheme snapping, limits, merged history
  and stale-preparation safety. Browser/default registration and durable formats
  are unchanged.

- Add an atomic experimental text-block replacement with complete kind/text
  guards and an inverse restoring each original paragraph/heading kind. Add a
  separately named Enter action for splitting headings, leaving empty headings,
  and replacing cross-block selections. Preserve pending formats and exact
  history without intermediate publication. Old durable formats remain closed;
  browser headings and boundary-deletion action wiring are still pending.

- Add three separately named experimental heading deletion actions: backward,
  forward and exact selected-range deletion. Preserve ranks, typed formats and
  exact undo/redo; reuse pinned grapheme segmentation across formatting seams
  and directional caret snapping. Cross-block joins, persistence and browser
  registration remain pending; shipping paragraph actions are unchanged.

- Add opt-in experimental paragraph/heading typing through its own named action,
  preserving rank, typed formats, canonical caret and exact merged undo/redo.
  Cross-block replacements reject explicitly. The shipping browser/base registry
  is unchanged; durable heading-text history is not enabled yet.

- Start the desktop feature-expansion goal: headings first, then flat lists.
  Add an experimental guarded text-block splice preserving heading rank and
  typed inline formats with exact in-memory undo/redo. Existing paragraph
  operations are unchanged; the new primitive has no browser exposure or durable
  encoding yet, and existing codecs reject it explicitly.

- Add experimental Session Checkpoint V4 for complete retained heading history,
  exact undo/redo cursor and editor values, revision, capacity and open merge
  group. Decode derives inverse recipes and proves both replay directions for
  every entry, including the redo branch; host aggregate history limits remain
  enforced. This does not enable browser headings or alter older session formats.

- Add feature-gated V4 transaction requests for sequential heading operations,
  exact snapshot binding, selection/pending-format updates and history metadata.
  A borrowed count pass rejects over-budget arrays before operation construction;
  indexed payload errors remain typed. Replay uses existing atomic application
  and history laws. Complete heading session persistence remains pending.

- Add a feature-gated V4 singular operation codec for guarded heading changes.
  Reuse strict document-tree admission for source fragments, check exact target
  kinds and ranks with bounded borrowed parsing, and preserve typed formatting
  through independent-context forward/inverse replay. V1–V3 stay closed; durable
  heading transaction/session history and browser exposure remain pending.

- Add an experimental Rust paragraph/heading-kind schema, guarded same-count
  operation and separately documented selection-driven action. Changes preserve
  typed inline formats, exact directional selection and pending formats through
  atomic transactions and undo/redo. Older durable codecs reject heading history;
  the default Wasm/browser editor remains paragraph-only.

- Replace the reproduced selection-adapter u32 upper-bound comparison with an
  equivalent high-word check. Production WebKit stress, native Safari selection
  stress and all 17 release gates passed at the shipping checkpoint. This is a
  targeted compatibility fix; native system-clipboard/iOS checks remain scoped
  separately. See `docs/archive/qualification/2026-10-03-selection-u32-production.json`.

- Transport optional projection-update indexes as explicit JavaScript numbers
  or `undefined`, removing generated floating-point absence-sentinel decoding.
  A WebKit Redo exposed that sentinel as a real index. Native Rust signatures,
  public TypeScript declarations and ABI version stay unchanged. Generated-glue
  checks guard zero/absence and metadata after child transfer. Separate WebKit
  selection-validator and Link-property faults remain under investigation;
  this does not qualify Safari/WebKit for production.

- Start the experimental Rust structural-block value contract: checked heading
  ranks, text-block/list kinds and overflow-checked positive list numbering.
  These values do not yet admit headings or lists into documents or expose new
  editor actions. Existing schema fingerprints, codecs and the Wasm ABI stay
  unchanged. See `docs/STRUCTURAL_BLOCKS.md` for integration decisions and gates.

- Gate the browser npm tarball against an exact reviewed file allowlist, keeping
  test fixtures and optional diagnostics outside published artifacts. Preserve
  the standalone numerical repro as a portable, hash-checked JavaScript fixture.
  Safari/WebKit remains experimental after a fresh normal-JIT counterexample;
  no engine repair or blanket platform certification is claimed.

- Keep a projection update's child reserved until parent cleanup and final
  generation admission finish. Reentrant callbacks can no longer consume/free
  that already-consumed child again through either projection entry point.
  Thirteen regression/control cases cover public and captured cleanup, invalid
  children, cleanup failures, active aliases and independent nested updates.

- Reserve profile descriptors across both consumption entry points, including
  protected metadata, generated accessors, cleanup and final generation checks.
  Nested same-view reads no longer duplicate consumption/cleanup, and protected
  views are rejected before reading `then`. Fifteen regression/control cases
  preserve independent nesting and captured-cleanup semantics.

- Reuse the existing exact UTF-8 scanner for plain-text export and command
  admission, preserving UTF-16/UTF-8 limits and malformed-surrogate rejection.
  This removes duplicate code while keeping the descriptor fix within the
  unchanged release size budgets.

- Prevent overlapping action-state reads from consuming or freeing active
  results, snapshots, nested strings or cloned errors twice. Reservations span
  metadata/accessor inspection and the whole cleanup pass, and are shared with
  document/checkpoint readers. Twenty regression/control cases cover reentry,
  cross-reader aliases and independent nested reads. Reuse the identical UTF-8
  scanner to retain the existing bundle-size limits.

- Apply ordinary entry discovery to the Link and clipboard diagnostic hosts
  too. Their own plugins are retained; unrelated virtual-module fixtures no
  longer break dependency pre-bundling.

- Limit ordinary browser-harness dependency discovery to its three supported
  entry pages. Recursive scanning previously included an opt-in diagnostic
  page whose virtual module requires a separate plugin, disabling Vite
  pre-bundling for the ordinary server. Diagnostic builds stay separate.

- Bind composition's queue to the executor already checked during adapter
  validation. A third accessor read could previously substitute another
  executor or reject a valid adapter. Four failing regressions reproduce both
  directions; a fifth preserves rejection of unstable validation reads.

- Route composition input and scheduled recovery through private controller
  state and implementation. Overridden public `active`/`recover` members can
  no longer bypass quarantine, interrupt recovery or fabricate recovery success
  while retaining the editing lease. Ten regressions cover activity shadows,
  malformed input, recovery overrides and successful lease release.

- Isolate autosave transitions and observer delivery from public `getStatus()`
  overrides. Private snapshots prevent overridden status code from interrupting
  dirty/flush/dispose operations, suppressing lifecycle notifications or falsely
  removing listeners. Nine regressions cover throwing methods/accessors,
  fabricated states and reentrant disposal.

- Keep checkpoint-store lifecycle decisions in private state rather than the
  overridable public `closed` getter. Shadowed status can no longer publish a
  load after closure, trigger digest work after closure, or reject a live
  operation. Twelve regressions cover false, true and throwing status getters;
  a native IndexedDB/Web Crypto probe covers closure during digest.

- Prevent duplicate consumption/cleanup during reentrant document JSON export,
  including shared result/error handles passed between document and checkpoint
  readers. Both readers now share active ownership reservations; seventeen
  regression/control tests cover accessors, metadata, cleanup and cross-reader
  aliases. No public format or generated Wasm contract changes.

- Prevent overlapping checkpoint reads from consuming or freeing the same Wasm
  result/error handle twice. Reservations cover getter inspection, capture and
  cleanup while allowing independent nested reads. Twelve regression/control
  cases cover ownership; a shared UTF-8 validator removes three duplicated
  implementations without changing durable formats or release size limits.

- Release pending database-open callers when a checkpoint store closes instead
  of leaving loads hung behind blocked IndexedDB requests. Late upgrades are
  aborted, late handles closed, and closed-owner progress callbacks suppressed.
  Four unit regressions and a real blocked-open browser test cover shutdown;
  already-dispatched write semantics remain unchanged.

- Capture the command-queue observer option exactly once. Accessor-backed
  configuration could previously validate one callback and store another, or
  defer an invalid callback failure until after a command committed. Five
  regressions cover changing, absent, invalid and throwing subsequent reads.

- Revalidate command-queue lifecycle after request inspection so disposal,
  failure or a newly acquired lease cannot admit stale work. Enforce capacity
  from private state and contain rejected executor/observer promises while
  preserving fail-stop and no-retry behavior. Nine regressions cover these
  paths, leased delivery and valid nested admission order.

- Fix deferred DOM repair accepting invalid async scheduler results while
  reporting a live editor. Failed scheduling now faults and revokes callbacks.
  Also block reentrant editing commands during repair, including task-driven
  recovery. Eleven regressions cover scheduling failures, callback revocation,
  nested commands and successful post-repair editing.

- Reject async/thenable IME scheduler results and revoke retained callbacks,
  preventing silent scheduling failure from leaving composition in `ending`.
  Contain asynchronous settlement/recovery observer rejections without changing
  the completed result. Nine new regressions cover these hooks and accepted
  timer handles; shared rejection handling also removes duplicated runtime code.

- Invalidate retained IME settlement/recovery callbacks when a custom scheduler
  throws. Previously, a rejected recovery callback could still restore the DOM
  and release the composition queue lease later. Regression tests prove the
  failure and preserve independently successful, one-shot recovery scheduling.

- Prevent reentrant selection-view consumption from transferring ownership
  twice. The old build accepts both consumers and invokes cleanup twice; the
  guarded public and captured-cleanup entries reject the nested consumer.
  Nine regressions cover getter/destructor reentry, independent views and
  guard release. This independently reproduced bug is not yet linked to the
  intermittent WebKit fault.

- Reject stale action-state, selection, projection, and projection-update
  reads when a getter or destructor invalidates their profile generation.
  Admission now rechecks liveness after cleanup while preserving exactly-once
  disposal and caller-owned generation handles. Seven regressions reproduce
  the old acceptance bug and cover the fix. Native diagnostic classification
  also rejects stopped captures from a missing or different experiment.

- Latest full release qualification remains blocked by an intermittent WebKit
  Link/Undo failure (152/153 browser cases pass). Ordered diagnostic runs also
  capture clipboard-history and selection-restore rejections. Preserved the
  first failures and added opt-in, payload-free exception/rejection-site
  recording; passing isolated runs do not reclassify these failures as fixed.

- Hardened boundary-number normalization so incoming zero is not compared
  before conversion, while preserving both zero signs and strict validation.
  All 17 release gates, an additional 153-case minified browser matrix, and
  50,000 restores each in automated WebKit and native Safari pass. Native
  diagnostics now bracket an incorrect FCSEL result; a child-only branch
  experiment passes bounded controls, but the installed engine is not fixed.

- Integrated the exact-value numeric-boundary mitigation into the browser
  runtime at the four qualified capture sites, preserving validation, signed
  zero, non-number identity, getter receiver/once-only reads and cleanup.
  All 17 release gates, rebuilt-runtime browser and native Safari checks pass;
  the underlying
  JavaScriptCore fault remains unresolved. Frozen comparison builds are
  protected against accidental rebuilding or double normalization.

- Measured isolated numeric-normalization cost, extended native Safari stress
  by 150,000 restores, and passed all 153 existing browser tests against the
  opt-in minified candidate. Added a full-matrix fixture with guarded compiled
  probe exports. Results support scoped runtime integration next, not a claim
  that the underlying WebKit fault is fixed; production remains unchanged.

- Extended the opt-in numeric boundary candidate to the real interactive and
  native clipboard fixtures. It passes 84 WebKit and 21 each Chromium/Firefox
  cases, plus a bounded native Safari Copy/Cut/Paste, caret, history and Link
  checklist. Original interactive controls also pass; this is added coverage,
  not proof of a complete WebKit fix or a production runtime change.

- Added paired full-editor boundary qualification, an opt-in run of all 1,188
  browser-runtime contracts against the normalization candidate, IEEE-754
  preservation coverage, and a bounded visible native Safari runner. Candidate
  passes are qualification evidence only; production remains unchanged and the
  intermittent WebKit/editor faults are not declared fixed.

- Added native-only conversion controls and effective-option-checked engine
  context experiments. The reduced fault still occurs with concurrent GC or
  Mach exception handling disabled; neither is a fix. Added an explicitly
  slower early-breakpoint diagnostic without relaxing normal test timeouts,
  plus host hashes to prevent mixed shell-run evidence. Production unchanged.

- Added hash-pinned native debugger diagnostics and verified controls. Native
  captures show equal encoded inputs but unequal comparison registers in
  JavaScriptCore, including through its JIT-disabled interpreter. Developer
  debugging was enabled with user approval; only diagnostic children were
  launched. Exact cause remains unresolved; production behavior is unchanged.

- Reproduced captured numeric comparison failures in baseline-only WebKit,
  including compilation-logged evidence with no DFG/FTL entries. Diagnostic
  runner now verifies effective standalone compiler options before and after
  execution; tier runs use separate ports and output directories. Native
  debugger launch was initially denied by macOS; later authorized captures
  are described above.

- Added hash-pinned comparison captures that reproduce a false Object.is
  result before mismatch reporting, including an independent browser rerun.
  Added strict/SameValue controls and a smaller boolean-only capture; all remain
  opt-in diagnostics, with no production comparison or validation changes.

- Reproduced the unchanged small numeric case in standalone JavaScriptCore
  with a paced host timer, removing browser/Playwright transport from the
  required path. Added isolated compiler-tier controls and a bounded shell
  runner that checks explicit outcomes rather than JSC's zero exit code.
  Browser JIT-disabled failures rule out treating earlier short passes as a
  reliable fix. Production behavior and validation are unchanged.

- Reduced the numeric comparison fault to a dependency-free 4,480-byte JS
  bundle by preserving a cold branch. Added a bounded visible native runner:
  installed Safari passes two ten-batch DataView runs, while Playwright WebKit
  fails the same click/reload workflow. This narrows execution and engine-build
  differences without claiming a production fix or relaxing validation.

- Independently audited the tiny Wasm fixture with WABT and reproduced the same
  inconsistent numeric comparison without Wasm, using JavaScript DataView,
  including with the property validator removed. Chromium/Firefox and a
  diagnostic all-JIT-off WebKit control pass. This broadens the investigation
  to JavaScript execution; it does not establish the exact engine bug or fix
  production startup/selection/clipboard reliability.

- Added isolated f64/i32/conversion controls and an opt-in full-consumer numeric
  normalization experiment. The unchanged f64 control still fails; a smaller
  comparison-only reduction masks the fault. Experimental conversions preserve
  existing validation and once-only reads, but are not production fixes.

- Expanded boundary diagnostics to selection lookup and action-state contracts,
  then isolated a numeric comparison failure in a 48-byte Rust-free Wasm module.
  Added independently expected inputs, exact floating-point evidence, repeated
  engine controls and explicitly non-qualifying JIT experiments. Normal WebKit
  still reproduces the fault; production code and validation remain unchanged.

- Added an opt-in startup rejection recorder with bounded, payload-free
  metadata, emitted-source mappings, Playwright failure attachments and unit
  coverage. It captured a profile-property value-type rejection; a refined
  diagnostic also reproduced selection failure despite the generic-getter
  workaround. Both WebKit issues remain open. Normal production JavaScript and
  Wasm stay byte-identical; this debugging addition is not a runtime fix.

- Capture Wasm selection snapshot fields through one ordered generic getter
  call site, retaining strict validation, once-only reads and cleanup. Two
  independent 20-run WebKit and two 20-batch native Safari runs pass. A third
  run still fails at bootstrap request admission, so this remains a provisional
  selection mitigation, not a complete WebKit fix. Added inherited-getter
  receiver coverage alongside malformed-value and Unicode boundary tests.
  All 17 ordinary release gates pass (1,278 TypeScript tests, 153 browser and
  39 demo cases); ABI and size ceilings are unchanged. A fresh unchanged
  baseline control still reproduces its selection rejection.

- Expanded selection boundary tests for malformed numeric/enumerated values,
  exact tree mapping, Unicode boundaries, and once-only ordered getter reads
  with guaranteed cleanup. Native Safari diagnostics narrowed a sustained
  failure to a tree lookup falling through on captured index 2 despite an
  existing target. Failed runtime candidates were removed; the WebKit issue
  remains open. Installed Chrome completed the native clipboard checklist.

- Renewed WebKit investigation reproduced a current production selection
  rejection after 27 passing stress runs, at restore 113/read 1 of run 28.
  The no-DOM probe failed with `selection.invalid_wasm_view`; the trace is
  preserved. A diagnostic variant passed 20 runs without locating the exact
  rejecting check. The issue remains open; bounded native smoke does not
  supersede this failure; that investigation pass did not change the runtime.

- Recorded a bounded native UI clipboard pass in installed Safari 26.6.2:
  Copy/Cut/Paste, immediate caret/typing, Undo/Redo and Link history, with a live
  owner and a redacted report. iOS 26.5 Simulator also completed the bounded
  checklist using native menus and hardware keys, including independent
  clipboard sentinels and a separate redacted report. Physical-device and
  soft-keyboard qualification remain pending. This is not a blanket WebKit fix.

- Fixed an oversized-paragraph paste fault reproduced in Chromium, Firefox and
  WebKit. Plain paste now preflights Rust's existing 10,000-paragraph source
  ceiling using the HTML path's shared CRLF/CR/LF counter, before queue dispatch.
  Invalid input cancels without faulting the owner or losing the redo branch.
  Added cross-paragraph, reversed-range, Unicode, empty-paragraph, HTML fallback,
  line-ending, and rejected-paste history regressions. Identical replacements
  retain the documented selection-only/no-content-history behavior.
  All 17 release gates pass (153 browser / 39 demo cases), followed by 160/160
  WebKit clipboard stress cases with no retries. Production budgets and ABI
  remain unchanged; that automated run alone did not qualify native Safari/iOS
  system clipboard behavior. Subsequent bounded native results are noted above.

- Added `demo:clipboard`, a disposable native clipboard qualification fixture
  with the real ReferenceFormatting editor and no synthetic input shim. Bounded
  reports retain redacted event ordering and sticky owner faults, distinguish
  synthetic events from operator evidence, and explicitly flag incomplete or
  truncated runs. Automated safety checks do not qualify real Safari/iOS
  clipboard support; the fixture never accesses the system clipboard on its own.
  All 17 release gates pass with the expanded 132-case browser and 39-case demo
  matrices; ABI and production size ceilings remain unchanged.

- Added a combined formatted clipboard/Link/caret/history regression, including
  canonical document restoration and a checkpoint with retained redo history.
  Added `test:demo:stress` and `test:clipboard:stress` with normal optimization,
  no retries, separate traces, and first-failure stopping. Direct follow-up
  passes 45 mixed React and 90 clipboard/Link WebKit cases, including at least
  1,600 cut/caret and 3,600 Link history cycles. Controlled clipboard events do
  not qualify real Safari/iOS system clipboard behavior; no runtime workaround
  or validation policy changed in this follow-up.
  The expanded ordinary three-engine browser matrix passes all 117 cases;
  browser/demo test and configuration typechecking pass.

- Mitigated a captured WebKit startup rejection of numeric schema version 1
  with a contract-equivalent positive-u32 check; coercion, fractions, zero, and
  overflow remain rejected. Added raw descriptor lifetime coverage and 44
  malformed-value admission cases. All 17 release gates pass, including 114
  browser and 39 demo cases. Twenty maintained, uninstrumented production
  stress runs pass 200,000 restores / 600,000 selection reads. Original native
  clipboard/caret and separate DOM-restoration faults remain unqualified;
  this is a targeted mitigation, not a blanket WebKit resolution.

- Narrowed a production WebKit startup rejection to an absent required format
  revision. The `formatRevision` Rust export now uses explicit JavaScript
  number/undefined transport, preserving native accessors and public types.
  Added retained-descriptor and maximum-u32 revision glue checks, plus
  `npm run test:selection:stress:production` for a normally minified consumer.
  The patched production stress run still rejected startup after six passes;
  this is not a complete WebKit fix. See the investigation notes for exact
  failing branches and preserved traces.
  The earlier full release verification passes through all 111 browser cases, then fails
  the demo gate (38/39): WebKit again rejects the profile descriptor at startup.
  ABI, package reproducibility, and size budgets pass; that run did not clear the release.

- Added `npm run test:selection:stress`: a fresh-build, ten-repetition WebKit
  reproduction using the maintained selection oracle at 10,000 restores per
  case, with standard timeouts and no retries. Its first run reproduced the
  remaining startup rejection after eight passing cases. A production-minified
  consumer reproduced it independently. Added 80 malformed-coordinate admission
  checks; all 11 selection-adapter unit tests pass. Optimizer/code-shape controls
  and the failed compression-disabled variant are documented without changing
  production validation or claiming the WebKit issue is resolved.

- Follow-up verification reproduced selection rejection in the patched WebKit
  build and a separate profile-descriptor bootstrap rejection. The previous
  transport mitigation is not a complete fix; earlier green release/stress
  runs remain historical results. Added a separate raw Rust/Wasm selection
  getter regression to distinguish transport reads from browser validation.
  Preserved failing traces and valid-field rejection diagnostics in
  `docs/WEBKIT_CLIPBOARD_INVESTIGATION.md`; no runtime validation was weakened.

- Mitigated a reproduced WebKit selection-coordinate transport failure: four
  Rust/Wasm numeric selection getters now return explicit number/undefined
  values while retaining native Rust accessors and public JavaScript types.
  The exact pre-fix build fails the no-DOM restore probe; the patched build
  passes 30,000 restores / 90,000 reads. Added three-engine restore coverage
  and generated-glue present/zero/absent snapshot checks. No validation,
  recovery policy, ABI version, or size ceiling was relaxed. The separately
  captured post-Link DOM restoration fault and original clipboard/caret
  observations are not yet proven resolved. See
  `docs/WEBKIT_CLIPBOARD_INVESTIGATION.md`.
  All 17 release gates pass: 1,560 native Rust tests, 25 Wasm-target tests,
  1,242 TypeScript tests, 108 browser cases, 39 demo cases, and nine verifier
  tests, with all 227 ABI signatures and size ceilings unchanged. Nothing
  published.

- Added a warm Link lifecycle regression covering raw form hydration, normalized
  rendering, bounded undo history, and byte-exact checkpoint restoration with a
  retained redo branch (300 cycles per engine). All three targeted cases pass.
  The complete uninstrumented browser matrix passes 105 cases; browser-test
  typechecking passes.
  Further WebKit stress captured a distinct `queueUncertain` runtime fault after
  formatted history replay and a caret move, before typing. Its trace and
  unresolved status are retained in the clipboard investigation; no production
  workaround or automatic command replay was added.

- Expanded clipboard regressions across five optional/delayed/stale input-event
  schedules, both selection directions, exactly-once Undo/Redo, and continued
  typing. Added structural failure diagnostics and 1,000 fresh alternating
  typed-profile owner lifetimes per engine with canonical export checks.
  This is investigation coverage, not a claimed fix for the intermittent WebKit
  clipboard, Undo, or startup faults. No production behavior or ABI changed.
  Final uninstrumented matrices passed 102 browser and 39 demo cases; browser
  typechecking passed. Earlier intermittent failures remain open.
  See `docs/WEBKIT_CLIPBOARD_INVESTIGATION.md`.

- Runtime faults now expose session-backup download in the React demo regardless
  of autosave state, without restarting the owner or retrying commands. Fixed a
  reproducible WebKit recovery blocker by clearing a toolbar form's wholly owned
  native selection before removal; foreign/cross-host selections remain intact.
  Added fault-injection recovery and teardown regressions. This contains an
  exportable session; it does not explain the original intermittent Undo or
  clipboard trigger or guarantee recovery when validated export is unavailable.
  See `docs/WEBKIT_FAULT_RECOVERY.md`.
  Native/Wasm/unit/type/package/ABI/size gates passed and the browser recheck
  passed 84 cases. The full verifier is not green: an earlier browser run and an
  independent demo run captured intermittent WebKit bootstrap rejection. The
  demo run passed 38/39 cases, including recovery in all three engines; failures
  and negative controls remain documented rather than waived by later passes.
  The final recovery-only matrix passed nine cases (three per browser).

- Extended explicit number/undefined transport to the three compiled-profile
  contract-version getters after an isolated WebKit descriptor-read regression
  exposed a missing present version. Native Rust accessors and public JavaScript
  signatures remain unchanged. Added a 1,000-read-per-engine descriptor test and
  warm present/absent generated-glue checks. This does not establish resolution
  of the separate Link Undo fault or the observed property-sentinel rejection.
  All 17 release gates pass: 1,560 native Rust tests, 25 Wasm-target tests,
  1,232 TypeScript tests, 84 browser cases, 36 demo cases, and 9 verifier tests;
  all 227 ABI signatures and size ceilings are unchanged. Nothing published.
  A subsequent uninstrumented WebKit stress run passed all 120 cases (ten demo
  repetitions), with normal optimization settings and zero retries.

- Mitigated the reproducible WebKit action-state version rejection by returning
  an explicit JavaScript number/undefined from Rust instead of an optional-u32
  f64 sentinel. The public getter and native Rust accessor retain their contracts;
  there are no retries, inferred versions, JIT overrides, or relaxed validation.
  Added a three-engine 1,000-restore / 3,000-read regression checking exact RGB24
  state and retained redo, plus generated-glue absent/present numeric checks.
  Action-value UTF-8 scans now use their actual remaining budget, avoiding a
  separately observed false rejection against a MAX_SAFE_INTEGER default;
  exact/over-limit Unicode and key-budget tests preserve the existing limits.
  Also reject terminal unpaired UTF-16 high surrogates at that boundary.
  The older clipboard/caret fault remains unproven as the same cause.
  See `docs/WEBKIT_ACTION_STATE_REGRESSION.md` for the before/after evidence.
  The runtime implementation passed all 17 release gates: 1,560 native Rust tests, 25 Wasm-target tests,
  1,232 TypeScript tests, 81 browser cases, 30 demo cases, and 9 verifier tests,
  with unchanged ABI signatures and size ceilings. Nothing was published.
  A subsequent stress run exposed a missed transient autosave-status assertion;
  demo tests now observe dirty-to-saved publication from before the action,
  with positive/negative observer tests and unchanged reload/history checks.
  All six observer checks and demo typechecking pass. On September 24, the
  complete updated 36-case demo matrix passed across all three engines under
  unchanged standard timeouts and zero retries after host load recovered;
  the investigation notes retain the earlier host-load failures and passing gates.
  Before the descriptor mitigation, longer WebKit stress failed: a runtime `toolbarDispatchFailed` after
  Link Undo followed 64 passing cases, and a separate diagnostic run rejected
  a profile descriptor at startup after 118 passing cases. Their causes remain
  under investigation; the ordinary matrix pass is not a claim of resolution.

- Added a 40-cycle cut/caret regression with subsequent Undo/Redo and explicit
  redacted demo-startup diagnostics. Both current and pre-optimization selection
  code passed 100 clipboard repetitions and 200 long-lived cut/caret cycles;
  the original WebKit fault was not reproduced or declared fixed. A concurrent
  demo run exposed a separate intermittent reload rejection:
  `browser_editor.action_state_failed` / `action_state.invalid_wasm_view`.
  Its trace is preserved; a common cause is unproven. See the browser-support
  notes. This is investigation/test coverage, not a production fix.
  Browser/demo typechecks, the expanded 78-case browser matrix, and a later
  30-case demo recheck pass. Thirty additional diagnostic WebKit demo-sequence
  cases also pass; these rechecks do not erase the observed reload failure.

- Reconciled the property-aware milestone evidence with the current code and
  release gates in `docs/V0_3_SCOPE.md`. Corrected stale browser/Wasm package
  notes that attributed alpha.22 to native local-log work and incorrectly
  denied its additive browser backup API. No runtime or version change.

- Repeated selection installation now preserves an already coherent native
  Range when both directional DOM endpoints match exactly. Seam aliases still
  require installation, and canonical-DOM checks and one-use affinity receipts
  remain intact. New unit and Chromium/Firefox/WebKit tests verify caret,
  forward, and backward Range identity and receipt consumption. This reduces
  unnecessary native writes; it is not a confirmed fix for the intermittent
  WebKit fault. Package versions and durable/ABI contracts are unchanged.
  All 17 release gates passed: 1,560 native Rust tests, 25 Wasm-target tests,
  1,222 TypeScript tests, 75 browser cases, 30 demo cases, and 9 gate-runner
  tests, plus lint/docs/typechecks, ABI, packed consumers, and fresh sizes.
  Demo JavaScript grows by 41 gzip bytes, retaining every existing ceiling.

- Added `npm run verify:release`, one sequential fail-fast local gate covering
  native Rust, target-specific Wasm tests, ABI regeneration, TypeScript,
  clean packed consumers, a fresh demo build, size budgets, and both browser
  matrices. Its explicit dry-run does not execute checks. No package publishing
  or dependency-setup step is added; the documented toolchain is required.
  All 17 gates passed end to end: 9 runner tests, 1,560 native Rust tests,
  25 real Wasm-target tests, 1,219 TypeScript tests, 72 browser cases and 30
  demo cases, plus strict type/lint/docs, ABI, consumer and size checks. The
  earlier intermittent WebKit failure did not recur and remains unresolved.

- Added a 96-case generated Rust history law for Unicode range formatting,
  directional selections, endpoint affinities, complete property replacement,
  optional-property removal, and exact V3 restoration at every retained cursor.
  Expected documents are constructed independently of action execution. Each
  restored cursor traverses both history branches with increasing revisions;
  pending typing properties also round-trip without consuming a redo branch.

- Browser-test selection timeouts now include expected/observed offsets and
  the public editor fault reason, without document or clipboard contents.

- Added a deterministic unavailable-observation regression that verifies the
  diagnostic shape, content redaction, and unchanged live editor.

- The alpha.22 WebKit clipboard fault did not recur in 40 additional targeted
  repetitions (partially overlapping a passing 30-case demo run). The cause
  remains unproven; no production selection checks were weakened or changed.

Verification: browser typechecking and the expanded 72-case browser matrix
passed in Chromium, Firefox, and WebKit. That diagnostic-only checkpoint did
not change package versions or production bundles.
The Rust history follow-up passed 65 tests across 11 typed-format, structural,
document, and V3 engine suites, plus formatting and strict lint checks for the
changed test target. Its generated law checks 480 explicit checkpoint restores
per default 96-case run; this is stronger evidence, not an exhaustive proof or
a fix for the separate intermittent WebKit fault.

## 0.3.0-alpha.22 - 2026-09-13

This unpublished checkpoint closes the explicit session-backup recovery loop.

- Browser startup accepts `initialSessionCheckpointJson` as an exclusive
  alternative to `initialDocument`. Imported sessions forbid persistence:
  no saved-slot read, token acquisition, fallback, or implicit overwrite.
- Restoration uses the existing profile/generation selection and Rust replay
  validation. The options interface becomes a union; wrapper types should use
  intersections instead of interface inheritance.
- The React demo opens matching Showcase files in a separate editor, with
  autosave disabled and a new-backup download action. Its close button requires
  confirmation; failed reads/imports leave the current editor and storage alone.
- File reads are bounded before allocation, reject invalid UTF-8, retain BOMs
  for strict decoding, redact failures, and discard results after unmount.
- Real-browser regressions cover typed redo recovery, re-export, cancelled
  close, corrupted replay history, and the unchanged winning storage slot.
- No durable-format or Wasm ABI change, automatic merge, schema migration,
  encryption, authentication, or package publication.
- See [Session backups](docs/SESSION_BACKUPS.md).

Verification: 1,559 Rust tests, 1,219 TypeScript tests, 30 demo tests, strict
lint/type/docs checks, clean package consumers, and unchanged production size
budgets passed. The full 69-case browser matrix passed on a separate rerun.
The first concurrent browser/demo run had one WebKit clipboard-selection
failure: after a cut, native selection did not become coherent and the editor
faulted. Ten isolated repetitions passed without code changes. This remains
an unresolved intermittent failure, not a diagnosed or fixed regression;
concurrent execution is an observation, not an established cause.

## 0.3.0-alpha.21 - 2026-09-13

This unpublished checkpoint adds explicit full-session recovery exports and
a paused-autosave backup download in the React demo.

- `exportContent("sessionCheckpointJson")` reads bounded V1/V2/V3 bytes through
  the existing private checkpoint lease, preserving typed state and exact
  Undo/Redo history. Existing document/plain-text exports remain unchanged.
- Export does not change persistence, tokens, or history. Busy, malformed, and
  reentrantly disposed captures fail without exposing provisional payloads.
- The demo discloses deleted-history contents, requests a local JSON download,
  cleans up temporary resources, and leaves the original persistence failure
  intact. A download request is not proof that a file was saved.
- Added real multi-tab conflict/download and typed checkpoint restoration
  regressions, alongside boundary and UI tests. No new import UI, automatic
  merge, storage replacement, durable format, or Wasm ABI.
- See [Session backups](docs/SESSION_BACKUPS.md).

Release checks: 1,559 Rust tests, 1,203 TypeScript tests, 69 browser and 27
React demo tests across Chromium/Firefox/WebKit, strict lint/type/docs checks,
clean package consumers, and fresh production size budgets passed.

## 0.3.0-alpha.20 - 2026-09-13

This unpublished browser checkpoint makes valid but single-line-unrepresentable
Link formatting removable through the native toolbar.

- Validate the entire state map before admitting a removal-only form. Never
  hydrate CR/LF-bearing values into sanitizing HTML inputs or retain them in
  the detached form seed. Malformed maps still disable the form entirely.
- Explain the state, keep Apply and submission blocked even after draft edits,
  and route Remove through the existing Rust-owned typed intent. Undo/Redo
  preserve the exact original scalar and unrelated formatting.
- Added malformed-map/unit coverage and Chromium/Firefox/WebKit real-Wasm
  regression coverage for blocked submission, removal, and exact undo/redo.
- No Rust operation, durable format, Wasm ABI, or rendering-policy change.

Release checks: 1,559 Rust tests, 1,198 TypeScript tests, 66 browser and 24
React demo tests across Chromium/Firefox/WebKit, strict lint/type/docs checks,
clean package consumers, and freshly rebuilt production size budgets passed.

## 0.3.0-alpha.19 - 2026-09-13

This unpublished Rust-only checkpoint adds exact-current V3 root readback.

- Uncertain and terminal publication owners can begin a one-shot observational
  probe while preserving the exact plan and original publication provenance.
- V3-specific host read evidence must match the issued probe, candidate head
  index, complete normalized binding, and canonical bytes. Rejections preserve
  both inputs. A match is historical observation, not a publication receipt.
- No absence/supersession inference, retry, writer grant, storage I/O, or new
  browser/Wasm API. See [Root readback V3](docs/ROOT_READBACK_V3.md).

Release checks: 1,559 Rust tests (including 136 compile-fail documentation
tests), 1,197 TypeScript tests, strict lint/type/docs checks, clean tarball-only
browser consumers, and unchanged size budgets passed.

## 0.3.0-alpha.18 - 2026-09-13

This unpublished Rust-only checkpoint adds the V3 root-publication dispatch
lifecycle without enabling actual storage writes.

- A closed plan enters a non-Clone uncertain owner before one-shot request
  issuance exposes its exact payload, full binding, and fresh request identity.
- V3-specific terminal claims require exact invocation/request correlation.
  Rejections return the unchanged owner and unapplied claim; accepted outcomes
  retain the plan and report the historical host-asserted category explicitly.
- Completion is not currentness or writer authority. Timeouts, cancellation,
  request success, and lost callbacks cannot clear uncertainty. Resolution,
  retries, rotation publication, and actual V3 I/O remain deferred.
- Added exact-egress, all terminal-category, pre/post-egress, crosswired-token,
  lossless rejection, redaction, and compile-fail ownership/isolation tests.
- No wire format, browser behavior, or Wasm ABI change. See
  [Root publication lifecycle V3](docs/ROOT_PUBLICATION_PLAN_V3.md).

Release checks: 1,551 Rust tests (including 131 compile-fail documentation
tests), 1,197 TypeScript tests, strict lint/type/docs checks, clean tarball-only
browser consumers, and unchanged size budgets passed.

## 0.3.0-alpha.17 - 2026-09-13

This unpublished Rust-only checkpoint closes a checked Storage Root V3 into
an owned prospective publication plan.

- Added `prepare_root_publication` and `LocalLogStorageRootPublicationPlanV3`.
  Preparation revalidates canonical candidate bytes, complete V3 binding,
  host-selected database/scope incarnations, and input/output/checkpoint limits.
- Plan identity compares exact bytes and complete bindings, not just JSON
  length or transaction identity. Debug output omits document payloads.
- The plan drops the temporary validation checkpoint and retains no session,
  writable tail, or writer capability. It has no Clone or dispatch API.
- Added incarnation/payload identity, policy, binding mismatch, typed-property,
  source-preservation, and compile-fail tests. No wire/ABI/UI change is included.
- Dispatch, uncertainty/terminal handling, retries, rotation publication, and
  actual storage writes remain deferred. See
  [Root publication preparation V3](docs/ROOT_PUBLICATION_PLAN_V3.md).

Release checks: 1,541 Rust tests, 1,197 TypeScript tests, strict lint/type/docs
checks, clean package-consumer browser smoke tests, and unchanged size budgets
passed.

## 0.3.0-alpha.16 - 2026-09-13

This unpublished Rust-only checkpoint adds explicit V3 structural schema
admission and a matching Storage Root V3 preparation bridge.

- Added `SchemaAdmissionRequest::try_prepare_v3`, the non-Clone
  `PreparedSchemaAdmissionV3` owner, and `SchemaAdmissionV3Error`. Existing V2
  methods, prepared values, and stable error-code strings remain unchanged.
- Admission preserves the unchanged document and typed properties while
  starting a distinct revision-zero target session with empty history,
  selection, pending formats, and replay frontier. The source remains intact.
- Root preparation revalidates the target context, binding, exact canonical
  checkpoint bytes and owned anchor, and independent resource policies.
- Added typed-property and incompatible-domain tests, source preservation,
  root-byte coupling, resource rejection, and compile-fail version isolation.
- No storage writes, publication or writer authority, Wasm/API change, or demo
  UI change is included. See [Schema admission V3](docs/SCHEMA_ADMISSION_V3.md).

Release checks: 1,535 Rust tests, 1,197 TypeScript tests, strict lint/type/docs
checks, clean package-consumer browser smoke tests, and unchanged size budgets
passed.

## 0.3.0-alpha.15 - 2026-09-13

This unpublished Rust-only checkpoint adds explicit Storage Root and Storage
Generation V3 codecs, preparation, selected-storage bindings, and normalized
selection wrappers. They require Frame V3 policies and canonical Local Log
Checkpoint V3 bytes, preserving typed formatting through recovery and history.

- Each codec/action remains in its own named file. V1/V2 codecs and wire bytes
  are unchanged; V3 opaque wrappers prevent legacy protocol projections.
- Strict schema/receipt binding, canonical bytes, resource limits, generation
  continuity, and known identity reuse checks apply to both ordinary and
  selected rotation paths. Ordinary V3 rotations also reject reuse of the
  previous manifest's activation-fence ID.
- Added typed-property recovery, cross-generation, malformed-frame-policy,
  exact-limit, canonical-shape, identity-reuse, and compile-fail API tests.
- No new Wasm method or ABI change, browser UI change, storage I/O,
  publication protocol, or V3 schema-admission adapter is included. See
  [Storage V3](docs/STORAGE_V3.md) for the exact contract and limitations.

Release checks: 1,524 Rust tests (including compile-fail documentation), 1,197
TypeScript tests, strict lint/type/documentation checks, clean package-consumer
browser smoke tests, and unchanged size budgets passed.

## 0.3.0-alpha.14 - 2026-09-13

This unpublished source checkpoint advances Breditor's experimental Rust-only
local-log semantic, framing, and active-tail graph to property-preserving V3.
It changes no Document generation, browser API, Profile Bootstrap shape, schema
fingerprint, generated Wasm member, or ABI 5 meaning.

- Added explicit `LocalLogEntryJsonCodecV3` and
  `LOCAL_LOG_ENTRY_V3_FORMAT_VERSION`. The canonical envelope retains the V2
  nine-field order and `breditor/local-log-entry` format name, but requires
  `formatVersion: 3`. Commit, undo, and redo events nest only exact Commit V3;
  `closeHistoryGroup` and `clearHistory` retain the outer V3 schema binding
  without inventing a commit payload.
- Added explicit `LocalLogCheckpointJsonCodecV3` and
  `LOCAL_LOG_CHECKPOINT_V3_FORMAT_VERSION`. Its canonical envelope retains the
  V2 ten-field order, requires `formatVersion: 3`, and nests only exact Session
  Checkpoint V3. Trusted session/log binding, chronological replay tombstones,
  covered-frontier topology, genesis-empty-history validation, and independent
  outer/nested resource limits retain the existing fail-closed laws.
- Added `LocalLogFrameCodecV3` and its allocation-free borrowed scan types.
  Frame V3 keeps the eight-byte magic, 28-byte big-endian header, zero flags,
  CRC-32C coverage, and scan precedence; binary version `3` carries only exact
  Local Log Entry V3 UTF-8 JSON.
- Added the version-branded `LocalLogTailCursorV3`, step, status, failure,
  error, and compaction-outcome family. It derives the V3 frame codec and
  schema/session/generation binding from the owned semantic log, advances the
  `u64` byte offset only with jointly successful frame and semantic admission,
  returns the complete unchanged cursor on typed failure, and retains the
  accepted-prefix length, old frame limits, exact durable binding, and fixed
  Frame V3 generation across compaction.
- Retained the wire-neutral local-log recovery, continuation, replay,
  deduplication, history-control, sequence, tombstone, and cumulative
  compaction semantics. Wire-generation mixing is rejected at the explicitly
  selected entry, checkpoint, frame, and tail boundary; already-decoded runtime
  values are not evidence of their source wire generation.
- Kept Document V2 nested through Editor State, Commit, and Session Checkpoint
  V3. Every V1 and V2 type, constant, error family, canonical byte sequence,
  and nesting rule remains frozen. No codec sniffs, upgrades, downgrades,
  converts, or falls back between generations.
- Deliberately left Storage Root and Storage Generation at V1/V2. V3 storage
  envelopes and matching selected-storage paths are planned for alpha.15;
  adapter I/O, publication, and browser/Wasm integration need separate work. The
  alpha.14 packages remain unpublished; registry examples apply only after a
  separate maintainer publication.

## 0.3.0-alpha.13 - 2026-09-10

This unpublished source checkpoint proves that Breditor's generic
property-aware architecture can drive a second, structurally different UI
feature without adding a feature-specific Rust action, operation, history
record, or replay protocol. Rust remains authoritative for the semantic
integer, selection, mutation, undo/redo, and persistence; the browser owns a
closed exhaustive selector and inert renderer token.

### Closed Text Size semantic profile

- Added the separate `example/size-showcase-editor@1` reference profile and
  Rust-compiled fingerprint
  `sha256:ec554b29919bd84ec013ea2af4d0248e1a3fabdcb1514bb642035871a49189d5`.
  It reuses the four Color Showcase extensions and appends
  `example/text-size-extension@1`.
- Declared `example/text-size@1` with the sole required integer property
  `example/text-size-step`, exhaustively bounded to `0..=2`. Values mean Small,
  Large, and Huge; Normal is absence of the format rather than a fourth stored
  value.
- Generated action `example/set-text-size`, intent
  `example/set-text-size-intent`, binding `example/set-text-size-binding`, and
  state `example/text-size-presence` through the existing typed-set compiler.
  The compiled profile has eight formats, nine intents, eleven action states,
  and three typed-set surfaces.
- Added frozen typed-input and fingerprint-bound Document V2 fixtures. The
  generic Rust path is exhaustively tested for all three values, invalid scalar
  rejection, same- and cross-paragraph mutation, exact selection restoration,
  Commit/Session V3 replay, and undo/redo.

### Exhaustive renderer, native select, and demo

- Added reusable callback-free `safeIntegerTokenV1`. A policy must declare one
  dense table of 1 through 32 contiguous safe integers, each mapped to a unique
  bounded lowercase ASCII token, and must exactly exhaust one required bounded
  integer property in the compiled descriptor. It emits only the fixed
  `data-breditor-integer-token` attribute on a one-class `<span>` recipe.
- Composition reconciliation, DOM drift checks, semantic copy, and clipboard
  admission share the same inverse token predicate. Missing or extra semantic
  properties, undeclared tokens, extra attributes, accessors, proxies, unsafe
  integers, and widened descriptors fail closed.
- Added an exhaustive integer `presentation: "select"` toolbar field. It
  renders a native `<select>` with exact option topology and canonical decimal
  values; declared options must cover the complete bounded integer range and
  the default must be one admitted option. Native focus and arrow-key behavior
  remain intact, while Apply/Reset use the existing preserved-selection queue
  and typed set/remove JSON.
- Expanded the reference toolbar to eleven controls and the renderer to eight
  recipes. The fixed outer-to-inner peer order is Link, Strong, Emphasis,
  Highlight, Strikethrough, Code, Text Size, then Text Color. Text Size adds no
  keyboard shortcut.
- Switched the React demo to lineage
  `breditor-react-reference-size-showcase` and persistence slot
  `breditor.react-reference-size-showcase.v1`. Browser coverage proves all
  presets, exact token/CSS mapping, state hydration, reset, undo/redo,
  persistence including restored redo, and composition with every peer format.
- Promoted the complete React demo gate to Chromium, Firefox, and WebKit. The
  selection bridge now tolerates WebKit's transient disagreement between
  anchor/focus and `getRangeAt(0)` after an owned subtree replacement only when
  one complete endpoint pair still maps inside the canonical projection; mixed,
  one-sided, cross-host, and null-selection cases remain fail-closed. The demo
  also surfaces the runtime's stable payload-redacted fault reason.

### Compatibility and limits

This checkpoint changes no Rust production contract, Profile Bootstrap V2
shape, schema-fingerprint algorithm, Document V2 or V3 durable record
generation, IndexedDB envelope, or Wasm method; ABI 5 remains current. Text
Size is a three-value reference preset scale, not arbitrary CSS, a sparse enum,
a general number input, a custom widget protocol, or a font-metric guarantee.
Copy can emit the exact canonical wrapper, while paste still deliberately
flattens source formatting to plain text. A collapsed pending-format change has
no standalone undo entry under the existing history law. The exact decision is
in [`docs/TEXT_SIZE_PRESETS.md`](docs/TEXT_SIZE_PRESETS.md). Alpha.13 packages
remain unpublished; registry install examples apply only after publication.

## 0.3.0-alpha.12 - 2026-09-10

This unpublished source checkpoint proves one closed RGB24 text-color feature
through the existing generic typed-format architecture. Rust still owns the
semantic value, mutation, selection, undo/redo, and replay; the browser owns a
strict presentation policy and native value-entry control.

### Closed RGB24 semantic profile

- Added the separate `example/color-showcase-editor@1` reference profile and
  fingerprint
  `sha256:b3d051b7a68a15ef8d47ce2a7c4f051a76d09c386f9545f7b955590d2cc7433d`.
  It reuses the existing Showcase's three extensions and adds
  `example/text-color-extension@1` as the fourth declaration.
- Declared `example/text-color@1` with the sole required integer property
  `example/rgb24`, bounded to `0..=16_777_215`. Its generated set surface uses
  action `example/set-text-color`, intent `example/set-text-color-intent`,
  binding `example/set-text-color-binding`, and state
  `example/text-color-presence`.
- Reused `InlineFormatSetSpecV1` and `SetInlineFormatAction` unchanged. Set and
  remove therefore retain the existing complete-map, collapsed pending-format,
  same- and cross-paragraph selection, exact no-op, undo/redo, and Session-V3
  replay semantics. No color-specific Rust action or operation was added.
- Added frozen typed-input and fingerprint-bound Document V2 helpers. Semantic
  documents contain only the RGB24 integer; CSS source text never crosses the
  profile boundary.

### Safe renderer, toolbar, and demo

- Added the zero-configuration `safeTextColorV1` render policy. It admits only
  literal `example/text-color@1`, exactly one required `example/rgb24` integer
  property with the fixed bounds, and exactly
  `<span class="breditor-text-color">`. It synthesizes the sole canonical
  dynamic attribute `style="color:#rrggbb"` with lowercase zero-padded digits;
  arbitrary CSS and extra attributes remain rejected.
- Extended the closed `inlineFormatForm` vocabulary with an exact required
  integer field presented as native `<input type="color">`. Integer/color
  conversion is exact, Apply still emits the canonical complete property map,
  Remove stays property-free, and pristine hydration uses the existing
  unset/uniform/mixed Rust state contract.
- The Color Showcase has seven renderer recipes and ten toolbar controls, with
  Text color innermost in the DOM order. Semantic `FormatSet` order remains
  lexical and independent from renderer nesting. Text color has no shortcut;
  the existing no-input Showcase shortcut manifest is reused unchanged.
- Semantic copy and HTML-only paste validate the same exact canonical style.
  Paste deliberately strips the source wrapper and RGB24 value to plain text,
  as it does for every other admitted source format.
- Switched the React demo to the new fingerprint, lineage
  `breditor-react-reference-color-showcase`, and persistence slot
  `breditor.react-reference-color-showcase.v1` rather than reinterpreting an
  earlier Showcase checkpoint.

### Compatibility and limits

This checkpoint changes no Rust contract, Profile Bootstrap V2 shape,
fingerprint algorithm, Document V2 or any V3 durable record generation,
IndexedDB envelope, or Wasm method; ABI 5 remains current. The value is opaque sRGB24
only: no alpha, arbitrary CSS, background/gradient, theme token, or contrast
guarantee is implied. CSP `style-src-attr`, forced-colors modes, user styling,
and browser settings can suppress or override presentation, and native color
picker UX varies across browsers and operating systems. A collapsed set/remove
has no standalone undo entry under the existing pending-format history law.
The exact decision is in [`docs/TEXT_COLOR.md`](docs/TEXT_COLOR.md). Alpha.12
packages remain unpublished; registry install examples apply only after a
maintainer publishes them.

## 0.3.0-alpha.11 - 2026-09-10

This unpublished source checkpoint adds bounded, callback-free keyboard
shortcut declarations for compiled profiles. It treats shortcuts as browser
presentation and input policy: Rust remains authoritative for semantic routes,
selection, mutation, history, and replay.

### Exact state-addressed shortcut compilation

- Added `createKeyboardShortcutManifest()` and the optional high-level
  `keyboardShortcuts` editor option. Each declaration names an existing
  Rust-owned action-state identity and one or more physical-code/Shift aliases; it
  contains no JavaScript callback, action ID, intent ID, DOM value, or mutable
  command object.
- Browser startup compiles each declared state against the exact owned profile
  descriptor. Only an exact stateless history direction or a routed no-input
  intent with the same state contract is executable. Missing states, direct
  actions, typed intents, or contract mismatches reject the complete explicit
  manifest before editor or toolbar DOM and listeners are installed.
- When the option is omitted, the base Bold/Undo/Redo declarations are filtered
  to compatible states actually available in the selected profile and then use
  the same exact compiler. Explicit manifests are never filtered, augmented,
  or repaired.
- Added immutable indexed chord and state lookups. Declaration order is not
  priority: states and chords are canonicalized, while duplicate state or chord
  ownership fails closed.

### Closed keyboard and accessibility policy

- Limited declarations to one exact `KeyA` through `KeyZ` code plus exact
  optional Shift, under the host-selected Ctrl or Meta primary modifier. A manifest
  admits at most 43 state declarations, four aliases per state, and 44 chords
  total—the exact non-reserved letter/Shift domain.
- Reserved A, C, V, and X under both Shift states for native Select All and
  clipboard ownership. Existing unshifted B, unshifted Z, unshifted Y, and
  shifted Z chords may be omitted but can target only Bold, Undo, Redo, and
  Redo respectively.
- Matching uses only exact physical `KeyboardEvent.code` values. Generated
  `KeyboardEvent.key` text and active layout do not select a binding; codes name
  US physical-key positions. A device without a conforming exact code may not
  invoke the shortcut, and browser/operating-system reservation conflicts remain
  possible.
- Derived toolbar `aria-keyshortcuts` from the same compiled table and explicit
  Ctrl/Meta policy used for execution. Unbound controls and editors with
  shortcuts disabled advertise no shortcut. No mutation observer faults or
  repairs later attribute drift immediately; a guarded toolbar interaction or
  explicit canonical-DOM validation detects it.

### Queue, history, and Showcase proof

- Routed every admitted chord through exact semantic selection capture, native
  cancellation, the one-use delivery authority, the bounded non-recursive
  command FIFO, and guarded Rust intent/history execution. Shortcuts never
  mutate contenteditable DOM directly or call extension JavaScript.
- No-input intents request the existing close-before history boundary and
  suppress held-key repeats. Undo and Redo retain repeat so each serialized
  request can traverse one stored history unit. Composition, Dead/Process/229,
  AltGraph, Alt, and a second primary modifier never activate a shortcut.
- Conventional native `beforeinput` echo receipts expire at the end of the
  current task when the browser emits no matching echo, so a later independent
  native command cannot be swallowed.
- Added a Showcase manifest for Bold, Italic, Strikethrough, Code, Highlight,
  Undo, and Redo, with both primary+Y and primary+Shift+Z aliases for Redo. The
  browser matrix executes all five format bindings, Undo, and both Redo aliases
  alongside generated accessibility metadata; typed Link and Clear Formatting
  remain intentionally unbound.
- Documented the complete grammar, collision rules, omitted-versus-explicit
  startup policy, exact physical-code-only behavior and its input-device/layout
  limitations, event/selection/history behavior, accessibility projection,
  compatibility boundary, and limitations in
  [`docs/KEYBOARD_SHORTCUTS.md`](docs/KEYBOARD_SHORTCUTS.md).

### Compatibility

This checkpoint changes no Rust action, intent, state, operation, transaction,
selection, history, or replay contract. Profile Bootstrap V2, schema
fingerprints, Document V1/V2, all V3 records, storage envelopes, exports, and
Wasm ABI 5 remain unchanged. Shortcut manifests and compiled indexes are
process-local browser data and are not persisted, replayed, synchronized, or
fingerprinted. Exact prerelease package matching remains required, and no
alpha.11 package is published by this checkpoint.

## 0.3.0-alpha.10 - 2026-09-10

This unpublished source checkpoint adds one Rust-owned command for clearing
all inline formatting. It uses the existing generic action, intent, state,
Wasm, browser queue, toolbar, history, and replay architecture; it does not add
a JavaScript mutation callback or adopt another editor's command protocol.

### Clear inline formatting

- Added the no-input `breditor/clear-inline-formats` action, semantic intent
  `breditor/clear-inline-formatting`, priority-zero blocking binding, and
  stateless `breditor/control-clear-inline-formatting` state source to every
  compiled base-text profile.
- A same-paragraph selection emits one property-aware `TextSplice`; a
  cross-paragraph selection emits one same-count `RootTextReplace`. Both clear
  the selected characters' complete `FormatSet`, preserve unselected typed
  properties, paragraph structure, selection direction and affinity, and form
  one exact undo unit.
- At a collapsed caret, the command installs an explicitly empty pending format
  set when contextual or pending formatting is effective. The operation-free
  state change follows the existing history-boundary contract: it closes merge
  continuity and preserves redo, but does not invent a standalone undo entry.
- Added exact no-selected-text and already-plain disabled outcomes, result and
  property-budget checking, payload-redacted diagnostics, exact undo/redo, V3
  checkpoint restoration, and replay coverage. Removed property values may
  remain in history and checkpoints for exact undo; this command is not secure
  erasure.

### Generic Wasm and browser delivery

- Kept Wasm ABI 5 and used its existing descriptor, action-state, no-input
  intent, command result, projection, and Session-V3 surfaces. A boundary test
  executes, undoes, redoes, and restores the command without a feature-specific
  JavaScript API.
- Routed native `beforeinput` `formatRemove` to the semantic intent and added a
  stateless Clear formatting button before Undo and Redo in the Showcase. The
  Showcase now has nine controls and retains the same generic preserved-
  selection command queue.
- Raised the complete engine state-catalog/descriptor/observer/snapshot-reader
  capacity from 512 to 514: four built-in states plus the already admitted 255
  toggle and 255 typed-set states. The change is monotonic; the separate toolbar
  manifest limit remains 64 presented controls.
- Consolidated shared same- and cross-paragraph format-rewrite planning used by
  toggle, typed set, and clear actions. The action-specific failure vocabulary
  and exact mutation semantics remain distinct.

### Compatibility

Profile Bootstrap V2, content-language fingerprints, Document V2,
Operation/Editor State/Transaction Request/Commit/Session Checkpoint V3,
storage wrappers, renderer recipes, and Wasm ABI 5 are unchanged. The base
schema fingerprint remains stable because command-catalog membership is not
content-language identity. Official prerelease packages still require an exact
version match, and no alpha.10 package is published by this checkpoint.

## 0.3.0-alpha.9 - 2026-09-10

This unpublished source checkpoint adds a separate Showcase reference profile
that turns three inert property-free extension declarations into visible
Italic, Strikethrough, and Inline Code features. It changes no Rust action,
operation, codec, browser protocol, or Wasm method; the point is to prove that
the generic architecture can gain useful controls without special-case editor
code.

### Additive Showcase profile

- Added the `example/showcase-editor@1` profile. It reuses the unchanged
  Highlight and typed Link extensions and adds one
  `example/text-styles-extension@1` owning Emphasis, Strikethrough, and Code
  format kinds with distinct action, intent, binding, and tracked state IDs.
- Profile compilation generates all three `ToggleInlineFormatAction` routes and
  state sources from the manifest. The reference package does not supply
  callbacks, mutation handlers, Wasm shims, or browser action tables.
- Added a complete deterministic render order: Link, Strong, Emphasis,
  Highlight, Strikethrough, then Code. The fixed safe wrappers are `<a>`,
  `<strong>`, `<em>`, `<mark>`, `<s>`, and `<code>`; Link remains the only
  property-driven renderer and still uses `safeLinkV1`.
- Added an eight-control toolbar in the order Bold, Italic, Strikethrough,
  Code, Highlight, Link, Undo, Redo. The new buttons use the existing APG
  roving-focus, active/mixed observation, preserved-selection queue, and exact
  undo/redo path.

### Demo and compatibility proof

- Switched the React demo to the Showcase profile and a new lineage and
  IndexedDB slot, leaving alpha.8 demo data untouched. The initial document
  retains the Highlight + safe Link example while the new styles begin
  inactive for immediate experimentation.
- Added reference fixtures and browser/package-consumer coverage for exact
  wrapper nesting, active/mixed state, cross-paragraph formatting, Link and
  Highlight preservation, undo/redo, checkpoint reload, responsive layout,
  and accessibility.
- Existing `REFERENCE_HIGHLIGHT_*` and `REFERENCE_FORMATTING_*` values remain
  unchanged. Alpha.9 stays on Profile Bootstrap V2, Document V2, Session/
  State/Commit/Checkpoint V3, and Wasm ABI 5. Exact prerelease package matching
  remains required, and no alpha.9 package is published by this checkpoint.
- The Showcase formats deliberately coexist: there are no exclusion rules,
  extension keyboard shortcuts, clear-format command, block code, headings,
  lists, rich paste, or runtime plugin loading in this checkpoint.

## 0.3.0-alpha.8 - 2026-09-10

This unpublished source checkpoint adds exact Rust-owned current-property
observation and pristine browser-form hydration to alpha.7's property-aware
inline-format control. It reuses Wasm ABI 5 and changes no bootstrap,
fingerprint, document, operation, state, commit, checkpoint, or storage format.

### Exact typed-set state

- Generated `SetInlineFormatAction` state now declares the independently typed
  output contract whose serialized pair is
  `breditor/set-inline-format-input@1`. The pair intentionally matches the
  input contract because every uniform output is its canonical round-trippable
  complete-map `set` branch; Rust input and output versions remain separate
  types.
- Added exact whole-map observation. Absence of the target format is `unset`; the same
  complete `PropertyMap` on every relevant run is `uniform`; and partial
  presence or differing complete maps is `mixed`. The fixed Remove query keeps
  activation input-relative, so differing all-present maps are active/mixed,
  partial presence is mixed/mixed, and absence is inactive/unset. A collapsed
  selection observes its effective pending/context formats.
- Added compile-time state representability proofs. Every schema-valid map for
  one generated setter must fit the fixed canonical `ActionValue` envelope.
  The generated setter catalog's collective worst case must also fit the Rust
  action-state batch value-count and text-byte budgets; compilation rejects the
  first canonical declaration that crosses a bound.

### Strict hydration and draft ownership

- The browser now requires the exact output contract and validates every
  uniform operation, lexical property order, complete schema coverage, scalar
  type/bounds, and activation/value pairing before replacing last-good state.
  Unset and mixed carry no fabricated field values.
- Opening a pristine form, or refreshing one while it remains pristine,
  hydrates an exact form-admissible uniform map. Unset and mixed use declared
  empty/default values. User input marks the draft dirty, after which ordinary
  state refresh and rejected dispatch preserve it.
- Completed dispatch discards the dirty draft, refreshes authoritative state,
  and hydrates the still-open form from the post-command observation. Close,
  Escape, opening another form, and disposal clear presentation state; reopening
  seeds from the latest fresh observation.
- Link URL strings remain exact inert scalar values in Rust and Wasm. The
  native field is `type="text"` with `inputmode="url"`, avoiding `type="url"`'s
  whitespace normalization. Because every single-line HTML input strips CR/LF,
  those two scalars are explicitly outside the form presentation contract: a
  stored value containing either makes the form (including UI Remove)
  unavailable, and submitted form values containing either are rejected rather
  than silently rewritten. The programmatic typed intent can still remove it.
  Only the separate `safeLinkV1` renderer may derive canonical `href`, `rel`,
  and `target` attributes.

### Compatibility and limits

- Alpha.8 adds no generated Wasm method and therefore keeps ABI 5. Exact
  browser/Wasm/reference prerelease pairing remains required even when ABI
  numbers match. No alpha.8 package is published by this checkpoint.
- Property observation is ephemeral action state, not an operation, durable
  cache, or executable capability. Observations, open/closed state, focus,
  drafts, and feedback are not undoable, replayed, persisted, or restored.
- Mixed is whole-map state with no per-field differences or merge base. Set
  remains complete-map replacement; optional/integer fields, partial patches,
  rich-paste property reconstruction, and arbitrary widgets remain outside the
  closed browser form.
- The complete decision and threat model are in
  [`docs/TYPED_TOOLBAR_CONTROLS.md`](docs/TYPED_TOOLBAR_CONTROLS.md).

## 0.3.0-alpha.7 - 2026-09-10

This unpublished source checkpoint adds the first native typed toolbar control
for a compiled property-aware inline-format set surface. It advances the
reviewed Wasm transport to ABI 5 while preserving Profile Bootstrap V2, schema
fingerprint bytes, Document V2, and every V3 durable record generation.

### Canonical set-surface identity

- Added the UI-neutral `CompiledProfileInlineFormatSetDescriptor`, derived from
  each admitted `InlineFormatSetSpecV1`. Canonical rows correlate exactly one
  target format, typed semantic intent, and routed presence-state identity;
  concrete action and binding identities remain private to Rust routing.
- Added the ABI-5 descriptor count and indexed format/intent/state getters.
  Browser consumption validates strict order, uniqueness, property-bearing
  format ownership, the exact `breditor/set-inline-format-input@1` contract,
  tracked/value-free state shape, routed cross-links, and the out-of-range
  sentinel before publishing frozen handle-free metadata.
- Kept the new descriptor process-local and presentation-neutral. No set
  surface, label, field, or property value enters Bootstrap V2 or a durable
  document/checkpoint/fingerprint contract.

### Callback-free Link form

- Added the browser-only `inlineFormatForm` toolbar declaration. Alpha.7 admits
  required URL-presented bounded string fields and required Boolean fields with
  default `false`; field declarations must exactly cover the target format's
  required property contract. Values remain per-toolbar draft state.
- Added canonical complete-map Set JSON and fixed Remove JSON construction with
  lexical property order, allocation-bounded Unicode/UTF-8 validation, exact
  plain-record keys and types, hostile-accessor containment, and payload-
  redacted failures. URL presentation does not grant navigation authority;
  `safeLinkV1` remains the only Link-to-DOM safety policy.
- Kept APG roving navigation on native buttons inside `role="toolbar"`. Each
  typed form is a nonmodal sibling of that root, so native field editing does
  not conflict with toolbar Arrow keys. Opening focuses the first field;
  Escape/Close restores the launcher; active IME composition suppresses
  Escape and submit; teardown clears drafts and listeners.
- Routed Apply and Remove through the existing synchronous typed intent queue
  with semantic selection preservation and a close-before history boundary.
  Rust still revalidates applicability and records/replays only the resulting
  typed operation. Form focus, draft values, and feedback are not persisted or
  restored.
- Updated the combined reference Highlight + Link toolbar to place the native
  Link launcher/form between Highlight and Undo. The Highlight-only toolbar and
  all public programmatic Link input helpers remain unchanged.
- Hardened browser DOM access around module-realm, brand-checked Document,
  input, Selection, Range, and EventTarget intrinsics. Standalone toolbars work
  in a Document or ShadowRoot and lock any pre-existing mount children as an
  exact non-owned baseline. Editor hosts remain deliberately light-DOM-only;
  startup, live event routing, selection access, and API/toolbar dispatch all
  fail closed if a connected host crosses into a ShadowRoot.

### Compatibility and limits

- ABI-4 and ABI-5 browser/Wasm packages cannot be mixed; startup rejects the
  mismatch. Existing button-only manifests keep their runtime meaning, while
  TypeScript consumers must now narrow the public control union by `kind`.
- There is no current-property hydration, optional or integer field, partial
  property patch, arbitrary widget/callback, rich-paste Link reconstruction,
  dynamic manifest replacement, or same-realm JavaScript sandbox. Set still
  replaces one complete property map.
- The complete decision and threat model are in
  [`docs/TYPED_TOOLBAR_CONTROLS.md`](docs/TYPED_TOOLBAR_CONTROLS.md).

## 0.3.0-alpha.6 - 2026-09-09

This unpublished source checkpoint completes property-aware inline formatting
across Breditor's sealed direct-root paragraph selection. It changes action
semantics only: Wasm ABI 4, Profile Bootstrap V2, the schema fingerprint,
Document V2, and the Operation, State, Transaction, Commit, and Session V3
record generations remain unchanged.

### Cross-paragraph typed set and remove

- `SetInlineFormatAction` now accepts a non-collapsed range spanning two or
  more direct-root paragraphs. `Set` replaces the target format's complete
  property map on every selected character; `Remove` strips that target kind
  regardless of its prior properties. Unselected prefix/suffix text, paragraph
  boundaries, empty middle paragraphs, and every non-target typed or
  property-free peer format remain exact.
- One cross-paragraph command emits one guarded, same-paragraph-count
  `RootTextReplace`. A selection that crosses structure but contains no text is
  disabled as `breditor/no-selected-text`; an already exact set or absent
  remove remains `breditor/inline-format-unchanged` with no operation.
- The action rebuilds the selected endpoints explicitly after canonical run
  folding, preserving anchor/focus direction and endpoint affinities. It clears
  pending formats, records one independent history entry, and restores the
  exact document, selection, and pending state through undo and redo. A new
  edit after undo still clears the linear redo branch.
- Cross-paragraph activation is global. A requested set is active only when
  all selected text already has the exact requested instance and mixed when
  only some does. The generated fixed remove query reports target-format
  presence: all present is active, partial presence is mixed, none is inactive,
  and a structural-only range is unavailable/inactive.

### Admission, replay, and compatibility

- Planning validates the requested instance and the complete derived result,
  including the one-operation ceiling, formats per leaf, leaf and aggregate
  text, child/node counts, aggregate property values, and aggregate property-
  string bytes. A plan is never published when canonical seam folding or
  property-owner duplication would exceed a host limit.
- Session Checkpoint V3 retains the resulting typed `RootTextReplace` recipe on
  both undo and redo branches and replay-proves it without rerunning the action.
  Alpha.6 restores conforming alpha.5 checkpoints. Alpha.5 can also restore and
  replay alpha.6 checkpoints containing this action because alpha.5 already
  defined the same property-preserving `RootTextReplace` V3 contract.
- No typed native toolbar control, rich paste, arbitrary block grammar,
  property patch operation, general property-to-DOM/CSS policy, or Local Log
  V3 is introduced. The application-owned Link form uses the existing strict
  typed-intent path, and paste continues to discard source formatting.

## 0.3.0-alpha.5 - 2026-09-09

This unpublished source checkpoint makes Breditor's sealed direct-root
paragraph operations preserve typed inline-format properties and lifts the
corresponding built-in editor paths. It changes no schema language, fingerprint
bytes, Profile Bootstrap generation, durable format number, or Wasm method:
typed profiles still use Wasm ABI 4, Bootstrap V2, Document V2, and the V3
operation/state/transaction/commit/session families.

### Property-preserving structural operations

- `ParagraphSplit`, `ParagraphJoin`, and `RootTextReplace` now admit complete
  schema-valid typed format instances in source guards, replacements, and
  derived results. Their exact guards, canonical seam merging, relocation,
  reciprocal split/join inverses, same-type root-replacement inverse, atomic
  failure behavior, undo/redo, and V3 replay retain those property values.
- Structural validation accounts for aggregate property-value and property-
  string-byte budgets across each complete source, replacement, and result
  slice. Splitting one typed run can create another property owner and may
  therefore be disabled at a configured property ceiling; joining equal runs
  may merge owners.
- Added a separate compiler-minted paragraph-structure capability for the
  fixed document/paragraph/text grammar with typed inline formats. The prior
  property-free base-text capability remains the explicit V1/V2 operation-codec
  sentinel, so older payload generations still fail closed for every typed
  schema rather than dropping properties.

### Lifted built-in actions and browser proof

- Typed profiles now support collapsed and extended Enter, multiline plain-
  text insertion, cross-paragraph type-over and selection deletion, backward/
  forward paragraph-boundary joins, and cross-paragraph Strong or extension
  property-free toggles while preserving typed peer formats.
- Multiline insertion applies one captured destination format set to every
  non-empty replacement line and checks the complete final property delta. An
  empty replacement fragment introduces no formatted run itself; retained
  prefix or suffix text can still make an edge result paragraph non-empty, and
  splitting formatted context can duplicate an existing property owner.
  Clipboard paste remains formatting-stripping: it discards source wrappers
  and properties, although the resulting text can inherit typed formats such
  as Link from the target context.
- Added a React-demo end-to-end gate for safe Link plus Highlight across Enter,
  multiline paste, boundary Backspace, undo, autosave/reload with both history
  branches, and redo. Exact safe `href`, `rel`, and `target` values must survive
  every step.

### Compatibility and remaining boundary

- Alpha.5 restores conforming alpha.4 V3 checkpoints. Downgrade is not
  generally safe: alpha.4 cannot restore an alpha.5 Session Checkpoint V3 whose
  retained undo or redo history contains a typed structural operation, even
  though the envelope version remains 3. No reader sniffs, converts, or drops
  that history.
- `SetInlineFormatAction` remains same-paragraph only. Cross-paragraph typed
  set/remove, rich paste, arbitrary blocks or node kinds, block properties and
  identities, general property-to-DOM/CSS policies, typed native toolbar
  controls, and Local Log V3 remain unsupported.

## 0.3.0-alpha.4 - 2026-09-09

This source checkpoint adds the first property-driven browser presentation and
typed application control without changing Wasm ABI 4 or any durable format.
It also corrects the Rust capability gate for property-free toggles inside a
property-aware schema. It has not been published to npm or crates.io.

### Property-aware toggle compatibility

- Built-in Bold and explicitly declared property-free extension toggle bundles
  now use the same paragraph-local `TextSplice` capability as typed
  insert/delete/set paths. A collapsed or same-paragraph toggle preserves
  neighboring property-bearing formats and accounts for properties duplicated
  by run splitting before it is enabled. This does not auto-register a toggle
  or make a property-bearing format eligible for the no-input toggle contract.
- Cross-paragraph toggling remains on `RootTextReplace` and still fails closed
  for a property-aware schema until the structural property-preservation
  checkpoint is complete.

### Closed safe-Link presentation

- Added the sole property-driven render policy, `safeLinkV1`. It is valid only
  on `<a class="breditor-link">` and must bind a format whose descriptor has
  exactly two required properties: a `1..=2048` UTF-8-byte string for `href`
  and a Boolean open-in-new-window flag.
- The browser admits navigation only for absolute, credential-free `http:` or
  `https:` URLs without control or Unicode-whitespace scalars and emits their
  canonical normalization. Both source and normalized URL fit the 2048-byte
  ceiling. Raw authority syntax must begin immediately after exactly two
  slashes and use visible ASCII without percent escapes, backslashes, or raw
  `@` credentials; internationalized hosts use explicit `xn--` spelling.
  Rejected authority spellings fail closed before URL parsing. A schema-valid
  but unsafe URL deliberately renders as an inert anchor rather than faulting
  the editor.
- Attribute output is closed: a safe same-window link receives only `href`; a
  safe new-window link additionally receives canonical
  `rel="noopener noreferrer"` and `target="_blank"`. Recipes cannot choose
  arbitrary attributes, schemes, styles, callbacks, raw HTML, `rel`, or target
  values.

### DOM, clipboard, and reference integration

- Rendering and retained-DOM drift checks use the exact resolved attributes.
  Composition reconciliation admits only the inert, href-only, or exact
  href/rel/target Link shapes, applies a 1 MiB aggregate UTF-8 work budget to
  transient dynamic attribute values before URL parsing, and still reduces the
  leased DOM to text before one Rust command.
- Semantic copy/cut HTML escapes and emits the same canonical Link attributes.
  HTML paste may admit those exact shapes, but every paste remains plain text;
  no source property or formatting is reconstructed.
- Added an additive Highlight + Link reference profile and browser-owned render
  manifest while preserving the existing Highlight-only exports. The React
  demo owns its URL and new-window form and calls the existing strict
  `executeIntentJson()` boundary; the built-in toolbar remains button-only.

### Remaining boundary

- Rust validates the declared scalar property types and bounds, not URL
  semantics. URL admission is an explicit browser presentation policy.
- Typed structural paragraph edits, rich paste, arbitrary property-to-DOM
  mapping, CSS/color policies, custom toolbar control kinds, and Local Log V3
  remain unsupported.

## 0.3.0-alpha.3 - 2026-09-09

This source checkpoint advances the typed-property integration through Wasm
ABI 4 and the browser runtime. It has not been published to npm or crates.io;
registry installation remains contingent on a separate maintainer publication.

### Wasm ABI 4

- Added the explicit, strict, bounded
  `BreditorCompiledProfile.fromBootstrapJsonV2()` path. Profile Bootstrap V2
  declares typed Boolean, bounded JavaScript-safe integer, and UTF-8-bounded
  string property contracts plus manifest-owned inline-format set bundles.
  Bootstrap V1 remains unchanged and separately selected.
- Added canonical property-contract getters to
  `BreditorCompiledProfileDescriptor` and scalar property getters to
  `BreditorProjection`, preserving property names, kinds, bounds, presence, and
  values without exposing executable callbacks.
- Added `executeTypedActionJson()` and `executeTypedIntentJson()`. The registered
  action or intent supplies the exact contract identity; strict bounded JSON
  decoding rejects duplicate keys, non-integral or unsafe numbers, malformed
  shape, and over-limit input without reflecting attacker payloads.
- Added a Rust-atomic `closeHistoryGroupBefore` option to action, intent, undo,
  and redo commands. Rust runs the requested boundary and command on one private
  checkpointed candidate, publishes both or neither, and reports an effective
  boundary through `historyGroupClosedBefore`. Typed JSON or contract rejection
  therefore leaves undo grouping unchanged with one action preparation.
- Added explicit `createEngineFromDocumentJsonV3()` and
  `createEngineFromSessionCheckpointJsonV3()` profile factories. These emit
  Session Checkpoint, Editor State, and Commit V3 while continuing to use
  Document V2. Existing exact-base V1 and compiled-profile V2 factories and
  egress remain explicit compatibility paths; there is no generation sniffing
  or automatic conversion.

### Browser typed and durable path

- Added the explicit `semanticProfile: { bootstrapJson, formatVersion: 2 }`
  selector for Bootstrap V2 plus Session Checkpoint V3. Startup deep-validates
  and freezes the full property descriptor, consumes property-bearing semantic
  projections, and correlates schema, fingerprint, profile generation, and
  property catalog before publishing DOM.
- Added high-level synchronous `executeIntentJson(intentId, inputJson)` for
  descriptor-declared typed intents. It preserves exact JSON bytes for the Wasm
  decoder, uses the same immediate queue lease and selection-preserving command
  path as `executeIntent()`, and returns the same redacted committed, blocked,
  unhandled, rejected, or failed result family. A deterministic Rust rejection
  of malformed or contract-invalid typed JSON maps to `rejected` with
  `reason: "invalidInput"` without faulting or disposing the editor.
- Extended canonical Document validation, defensive Session Checkpoint
  structural preflight, IndexedDB binding, restore, export correlation, and
  autosave capture to the explicitly selected V3 profile mode. Rust decode and
  replay remain authoritative for aggregate retained-state limits and complete
  checkpoint acceptance. Legacy unprofiled V1 and Bootstrap-V1 profile-aware
  V2 modes remain unchanged and never act as fallback paths.

### Remaining boundary

- Typed properties now reach the browser data and programmatic command layers,
  but callback-free rendering still uses fixed property-insensitive wrapper
  recipes, copy HTML emits no property-derived attributes, paste remains plain
  text, and the supported toolbar still exposes native no-input buttons. Safe
  property-to-DOM recipes, URL/CSS policy, and typed toolbar controls are next.
- Typed `ParagraphSplit`, `ParagraphJoin`, and `RootTextReplace` and a V3
  local-log/storage graph remain out of scope at this checkpoint.

## 0.3.0-alpha.2 - 2026-09-09

This source checkpoint advances the workspace and package manifests to
`0.3.0-alpha.2` while retaining Wasm ABI 3. The packages remain unpublished,
and browser-facing profiles remain property-free.

### Rust core

- Added registration-owned `SetInlineFormatAction` and the closed typed
  `breditor/set-inline-format-input@1` set/remove input. Set replaces the exact
  complete property map; collapsed selections update pending typing formats,
  and same-paragraph ranges use one guarded `TextSplice`.
- Added `InlineFormatSetSpecV1`, which compiles a same-manifest typed format
  into its action, typed intent, priority-0 blocking route, and routed presence
  state without embedding values, callbacks, or presentation metadata.
- Made `TextSplice`, paragraph-local insert/type-over, selection deletion, and
  backward/forward grapheme deletion preserve typed formats, exact resource
  accounting, relocation, inverses, and undo/redo values. Structural typed
  paragraph split/join/root replacement remains unsupported.
- Added explicitly selected Operation, Editor State, Transaction Request,
  Commit, and Session Checkpoint V3 codecs. They preserve operation and pending
  properties, retain selector/fingerprint binding, use Document V2, preflight
  hostile payloads, and publish only after complete validation/replay.
- Preserved V1/V2 bytes and made their property-free operation generation fail
  closed for typed schemas, including optional-only contracts with empty maps.
  No generation is detected or converted automatically.
- Local-log entry/checkpoint/frame/root/storage V3, typed Wasm/browser input,
  rendering, clipboard, and toolbar integration remain deferred.

### Browser demo and input correctness

- Reworked the React reference into an immediately usable Highlight demo with
  a canonical sample, responsive four-control toolbar, truthful autosave state,
  retryable startup/persistence failures, and explicit architecture guidance.
- Added a dedicated Chromium demo gate covering ordinary keyboard input,
  Highlight and Bold, undo/redo replay, IndexedDB reload, axe accessibility,
  and toolbar containment at a 320-pixel viewport.
- Admitted Chromium's narrowly proven collapsed `insertText` target-range alias
  after trailing U+0020 spaces in one terminal text run. Exact target/selection
  correlation remains mandatory for every other range and content shape.

### Wasm build integrity

- Canonically remapped Rust workspace, Cargo-home, and target paths out of
  generated Wasm and added byte-level checks for the exact logical/physical
  roots plus common user-home patterns.
- Upgraded reproducibility to compare a direct build with a build reached
  through workspace, Cargo-home, and target symlinks; both must produce the
  same complete package hashes.
- Repaired the generated-glue gate's current two-intent descriptor and native
  JSDOM target-range fixture so the high-level runtime path executes again.

## 0.3.0-alpha.1 - 2026-09-08

This checkpoint establishes typed inline-format properties as compiled Rust
document-language data. It intentionally ships no property-aware editing or
browser path and remains unpublished.

### Typed property language

- Added immutable manifest-owned `InlineFormatPropertyContractV1` declarations
  for exact qualified keys with required/optional presence and Boolean,
  JavaScript-safe integer, or UTF-8 byte-bounded string domains.
- Added the public checked `PropertyMap::try_from_sorted` constructor. It
  rejects duplicates and noncanonical input rather than sorting or overwriting
  caller values.
- Capped contracts at 32 properties and manifests at 255 contracts; contracts
  must be nonempty, target a format owned by the same manifest, and cannot claim
  `breditor/*` property names.

### Compilation, validation, and identity

- Compiled contracts into exact Document V2 key/type/range validation and the
  owned Rust profile descriptor. Added stable structured validation codes for
  unknown/missing/type/string-range/integer-range failures without retaining a
  rejected scalar payload.
- Added compiler-contract fingerprint version 2 for schemas containing typed
  properties. Property-free schemas preserve their exact version-1 bytes and
  the locked `breditor/base@1` digest. Locked the 356-byte Link fixture and
  `sha256:3903989dedf6015c4f81b16fdaaddafb4a7a100f1b7f61bfacef694b5141c9ef`.
- Added per-property-string and aggregate-document byte policies, cached
  document property-string accounting, a retained Session Checkpoint V2 byte
  budget, bounded JSON preflight, and a 1,024-entry validation-report ceiling
  including one truncation issue.

### Fail-closed alpha boundary

- A schema containing any property-bearing format rejects all four existing
  content operation variants at capture, validation, codec, and transaction
  boundaries. This prevents silent loss until a property-aware mutation and
  inverse protocol exists.
- Property-bearing formats cannot enter the existing V1 pending-format state or
  use generated no-input toggle declarations. Valid typed Document V2 values,
  ordinary selections without typed pending state, and empty-history Session
  Checkpoint V2 state remain representable.
- Wasm ABI 3, ABI-local profile bootstrap, browser descriptors/rendering,
  clipboard/HTML conversion, toolbar controls, and the reference Highlight
  package remain property-free. Matching package metadata is a source
  checkpoint only; no npm or crates.io publication occurs here.

## 0.2.1 - 2026-09-08

This checkpoint closes the guarded engine's process-local replay-classification
gap without changing the document model, durable V1/V2 formats, Wasm ABI 3,
browser API, compiled-profile fingerprint, or extension semantics.

### Core event-classification projection

- Added a non-lossy consuming projection from every sealed
  `EditorEngineEvent` to `EditorEngineLocalLogEvent`. It retains the source
  engine kind, corresponding `LocalLogEvent`, and exact successor
  `EditorEngineObservation`. Action and selection share the ordinary local
  commit classification but remain distinguishable by source kind; undo,
  redo, close-history-group, and clear-history remain distinct.
- Added `EditorIntentOutcome::into_event_outcome`. Committed intents retain
  their intent, selected binding, ordered fallthrough trace, action-classified
  engine event, and successor observation. Blocked and unhandled routes remain
  complete unchanged outcomes and claim no mutation.
- Kept `LocalLogEvent::try_undo` and `try_redo` mandatory for decoded or
  caller-supplied commits. The trusted constructors now require
  direction-specific, session-issued replay proofs rather than an arbitrary
  crate-internal commit.

### Scope

- Added exhaustive public-boundary coverage for all six engine event kinds,
  exact durable commit bytes across projection, codec round trips, successful
  V1 and profile-owned V2 log recovery (including a schema-bound control),
  state-only selection commits, successor-observation retention, redacted
  wrapper diagnostics, and non-lossy committed/blocked/unhandled intent
  projection with an ordered disabled fallthrough trace.
- This is process-local classification, not durable append coordination. It
  does not construct a `LocalLogEntry`; supply its schema, session, log,
  sequence, or replay bindings; establish ordering, uniqueness, or atomic
  append ownership; perform I/O; acknowledge an append; or attest durability.
  Package definitions remain unpublished.

## 0.2.0 - 2026-09-08

This release makes Breditor's first narrow semantic extension path shippable.
It promotes the audited RC.1 surface without changing Rust semantics, the
closed primitive replay language, V1/V2 durable formats, reference identities
or fingerprint, package-root exports other than the required final version
literal, or Wasm ABI 3.

### Supported extension foundation

- Added a supported, immutable compiled-profile path for property-free inline
  formats on Breditor's sealed paragraph/text AST. Rust remains authoritative
  for schema validation, selection, actions, transactions, history, replay,
  checkpoints, and semantic action state.
- Added exact Document/Session Checkpoint V2 profile binding, an opaque
  process-local profile generation, callback-free browser rendering, guarded
  no-input semantic intents, descriptor-validated toggle-button toolbars,
  canonical export/copy, plain-text paste, and profile-scoped IndexedDB restore.
- Shipped matching `@breditor/browser@0.2.0`, `@breditor/wasm@0.2.0`, and
  `@breditor/reference-highlight@0.2.0` package definitions. The reference
  package proves the full Highlight path from supported package roots with one
  exact shared browser peer. Publication remains a separate maintainer action;
  this release workflow does not publish to npm or crates.io.
- Retained the exact-base V1 browser path and documented `0.1.x` promises.
  Advanced browser exports, raw generated Wasm handles, Rust APIs, and the
  local-log/storage-generation research remain outside the supported
  package-root compatibility surface.

### Final shippability proof

- Repeated Rust formatting, all-target/all-feature workspace check, Clippy with
  warnings denied, the complete native workspace suite, and the Wasm target
  check, lint, and 24 browser-run boundary tests on final `0.2.0` metadata.
- Passed all TypeScript checks and 869 browser, 9 reference-package, and 14
  React unit tests. All 48 package-built browser tests passed in Chromium,
  Firefox, and WebKit, including Highlight, history, persistence reload,
  clipboard, teardown, and accessibility assertions.
- Rebuilt Wasm twice with byte-identical output, verified the reviewed
  202-signature ABI baseline, generated declarations, package file allowlists,
  locked dependency notices, and license bytes, then passed the isolated legacy
  and supported-root reference consumer flows through real Chromium.
- Measured 848,842 browser JavaScript bytes, 225,614 browser declaration bytes,
  8,088 reference JavaScript bytes, 7,880 reference declaration bytes,
  1,224,760 Wasm bytes, and 46,732 Wasm-glue bytes. The React reference build is
  734,680 JavaScript bytes (194,962 gzip) and 1,224,760 Wasm bytes (362,048
  gzip). Packed artifacts are 210,754 browser, 9,435 reference, and 428,471
  Wasm bytes. Every frozen ceiling passed.

### Explicit release limits

- Profiles are fixed for an engine lifetime. There is no dynamic extension
  install/unload, package discovery, independently compiled plugin ABI, or
  browser/Rust callback seam.
- Extensions cannot add arbitrary nodes, blocks, links/properties, operations,
  codecs, custom action inputs, keymaps, input rules, menus, selects, or custom
  toolbar controls. The supported contribution is a property-free inline format
  with the fixed generic toggle/intent/state path.
- Paste deliberately strips source formatting; generic HTML fidelity and rich
  fragment round trips are not promised. Browser evidence is desktop
  Playwright coverage, not mobile IME, screen-reader, or WCAG certification.
- History is bounded local linear undo/redo, and IndexedDB is a same-origin
  checkpoint slot with conflict detection rather than merge, collaboration,
  CRDT/OT, authenticated storage, rollback defense, or secure erasure.
- Resource ceilings can reject otherwise meaningful large inputs. Moving to a
  different schema fingerprint requires explicit admission/migration and starts
  a new history lineage; no general migration or downgrade engine ships here.

## 0.2.0-rc.1 - 2026-09-08

This unpublished release candidate freezes the complete Alpha.8 extension
surface and performs the `0.2.0` release audit without adding a feature. The
Rust implementation, schema compiler, action and intent semantics, V1/V2
durable formats, reference profile identities and fingerprint, and Wasm ABI 3
remain unchanged. The production delta is limited to exact release-candidate
version surfaces and documentation.

### Contract and package audit

- Confirmed that Cargo and npm manifests, lockfiles, package peers, the browser
  runtime version probe, examples, smoke fixtures, and tarball names all use
  exact `0.2.0-rc.1` pairing. The reference package still resolves one shared
  `@breditor/browser` peer and contains no bundled browser runtime.
- Rechecked the reviewed ABI 3 declaration against its 202-signature baseline,
  generated browser declarations, package-root exports, generated artifact
  allowlists, license parity, the locked dependency graph, and third-party
  notices. Apart from the required exported version literal, no unintended
  wire, ABI, package-root export, or semantic-profile drift was found.
- Completed independent scope, browser-runtime, and package/API audits with no
  P0, P1, or P2 implementation finding. Historical Alpha.8 measurements and
  exact consumer versions remain labeled as Alpha.8 evidence.

### Complete release gates

- Passed Rust formatting, all-target/all-feature workspace check, Clippy with
  warnings denied, the complete native workspace test suite, and the Wasm
  target check, lint, and 24 browser-run boundary tests.
- Passed TypeScript checks and 869 browser, 9 reference-package, and 14 React
  unit tests. All 48 real-browser tests passed in Chromium, Firefox, and WebKit,
  including the actual packaged Highlight profile and accessibility checks.
- Proved two byte-identical clean Wasm package builds, then packed all three
  packages with lifecycle hooks disabled. Isolated legacy and supported-root
  reference consumers imported, type-checked, production-bundled, initialized
  real Wasm, and opened successfully in Chromium without workspace resolution.

### Measured artifacts

- Browser output: 848,847 JavaScript bytes, 225,619 declaration bytes, and a
  210,732-byte tarball.
- Reference Highlight output: 8,088 JavaScript bytes, 7,880 declaration bytes,
  and a 9,436-byte tarball.
- Wasm output: 1,224,768 binary bytes, 46,732 JavaScript-glue bytes, and a
  428,417-byte tarball.
- React reference output: 734,685 JavaScript bytes (194,968 gzip) and
  1,224,768 Wasm bytes (362,021 gzip). Every existing ceiling passed and no
  release-candidate budget was widened.

`0.2.0-rc.1` is complete and remains unpublished. The final `0.2.0` checkpoint
will repeat the shippability gates without speculative feature work.

## 0.2.0-alpha.8 - 2026-09-08

This unpublished checkpoint proves the complete narrow extension path from
three installable package tarballs. It adds no new document, operation, or Wasm
transport generation: ABI 3 and the V1/V2 durable formats remain unchanged.

### Reference Highlight package

- Added `@breditor/reference-highlight`, a callback-free package assembled
  entirely from supported package-root APIs. It exports the exact profile
  bootstrap, fingerprint-bound Document V2 fixtures, a complete render
  manifest, and a Bold/Highlight/Undo/Redo toolbar manifest.
- Fixed its semantic identities as schema `example/editor@1`, extension
  `example/highlight-extension@1`, property-free format
  `example/highlight@7`, action `example/toggle-highlight`, no-input intent
  `example/toggle-highlight-intent`, binding
  `example/toggle-highlight-binding`, and tracked state
  `example/highlight-control`.
- Recorded the exact durable schema fingerprint as
  `sha256:374d5f058129ab8916d052866e37f3b3540dbb754ba560e55086415a3c58f741`.
  The package contains data and browser presentation declarations, not a
  JavaScript mutation callback or dynamically loaded Rust/Wasm plugin.

### External-consumer and browser proof

- Extended the packaging gate to build and pack matching
  `@breditor/browser`, `@breditor/wasm`, and
  `@breditor/reference-highlight` tarballs. A clean consumer outside the
  repository installs all three, proves that every import resolves inside its
  own `node_modules` and that the reference presentation uses the consumer's
  single browser peer, then type-checks, bundles with Vite, initializes real
  Wasm, renders Highlight, exports V2 content, and disposes in Chromium.
- Added high-level startup failures for missing and extra render recipes and
  missing or extra initial action-state catalog entries. Invalid presentation
  or catalog input is rejected before the editor host is mutated; an unknown
  toolbar intent/state contribution is rejected before either host is mutated.
- Ran the actual reference package through Chromium, Firefox, and WebKit. The
  matrix covers V2 startup, Highlight intent/state/toolbar delivery, canonical
  mixed Strong/Highlight nesting, undo/redo, canonical export and safe copy,
  formatting-stripping paste, persistence flush/reload, restored history, and
  teardown.

### Release boundaries and budgets

- Added reference-package ceilings of 12,000 emitted JavaScript bytes, 12,000
  declaration bytes, and a 20,000-byte packed tarball. The Alpha.8 artifacts
  measured 8,088 JavaScript bytes, 7,880 declaration bytes, and a 9,430-byte
  tarball.
- Recalibrated only the raw React reference-application ceiling from 725,000 to
  750,000 bytes after clean Alpha.8 and unchanged tagged Alpha.7 sources both
  rebuilt to 734,688 bytes with the current locked toolchain. The measured
  level-9 gzip size is 194,970 bytes and its 200,000-byte ceiling is unchanged;
  the reference extension is not imported by that application.
- Kept exact prerelease pairing: the reference package has an exact
  `@breditor/browser@0.2.0-alpha.8` peer, and supported use installs
  `@breditor/browser@0.2.0-alpha.8`, `@breditor/wasm@0.2.0-alpha.8`, and
  `@breditor/reference-highlight@0.2.0-alpha.8` together.
- Documented the package/application trust boundary and the deliberately
  deferred nodes, properties, callbacks, rich paste, typed intents, dynamic
  lifecycle, collaboration, and plugin-ABI capabilities.

Alpha.8 is complete. Its next checkpoint was the `0.2.0-rc.1` release audit
with no feature widening.

## 0.2.0-alpha.7 - 2026-09-08

This unpublished checkpoint completes the supported synchronous semantic-
intent path from the compiled Rust profile through native browser input, the
public editor API, and the default or extension-supplied toggle-button toolbar.
It retains Wasm ABI 3 and the durable V1/V2 formats unchanged.

### Built-in intent and routed state

- Added the core-owned tracked, no-input `breditor/format-strong` intent and
  the priority-zero blocking `breditor/format-strong-binding` route to
  `breditor/toggle-strong`. Both the exact base profile and compiled extension
  profiles include that declaration and binding.
- Changed `breditor/control-bold` from a direct action-state source to the
  built-in routed intent. Its inactive/active/mixed and blocked results now
  exercise the same frozen route used by supported Bold dispatch.
- Kept concrete actions, bindings, and routed-fallthrough provenance inside
  Rust and the advanced adapter result. The public browser result reports only
  the requested intent, committed/blocked/unhandled/rejected/failed status,
  stable blocked reason and activation when applicable, and the authoritative
  document snapshot.

### Supported browser intent path

- Added synchronous `BreditorBrowserEditor.executeIntent()` for declared
  no-input intents. Invalid, unknown, typed-input, busy, and unavailable calls
  reject without entering the queue; committed, blocked, and unhandled results
  remain discriminated and handle-free.
- Made public API delivery immediate-or-rejected through an exact idle queue
  lease. It never waits behind earlier work, never executes recursively, and
  reports busy while another delivery, authoritative read, or composition owns
  the adapter. An uncertain leased submission faults the high-level owner
  rather than retrying a possibly published intent.
- Routed native `beforeinput` `formatBold`, the configured primary-modifier+B
  shortcut, and the default Bold toolbar button through
  `breditor/format-strong`. Undo/Redo remain history commands; text and
  structural edits retain their existing concrete built-in actions.

### Descriptor-correlated presentation

- Added exact startup validation between every high-level toolbar control and
  the compiled profile descriptor. Supported controls must name a declared
  no-input intent and its routed state, or an exact history direction; their
  activation and absent value contracts must also agree. Direct concrete
  action controls remain available only through the advanced low-level toolbar
  assembly and are rejected by the supported editor startup path.
- Correlated every consumed action-state snapshot with the descriptor's fixed
  canonical catalog before publication. Missing, extra, substituted,
  reordered, or duplicate state IDs and activation/value contract drift fail
  closed; a failed refresh does not mutate the store's last-good snapshot.
- Kept the public contribution model deliberately narrow: one immutable
  native-button manifest, no callbacks, typed public intent input, custom
  control kinds, menus/selects, extension keymaps or `beforeinput` rules,
  dynamic replacement, or JavaScript action registration.

Alpha.7 is complete. Alpha.8 is the consumer-proof checkpoint: the reference
extension package, missing/extra contribution fixtures, complete cross-browser
and packaging gates, compatibility/limitation sweep, and final size evidence.

## 0.2.0-alpha.6 - 2026-09-08

This unpublished checkpoint completes the profile-aware base-text browser path.
It renders every property-free inline format admitted by a compiled Rust
profile, carries that meaning through selection, composition, clipboard,
export, and persistence boundaries, and retains the exact-base V1 path without
changing Wasm ABI 3.

### Profile-aware browser presentation

- Added an immutable callback-free inline-format render manifest with a closed
  safe-element vocabulary, checked class tokens, exact format coverage, unique
  DOM signatures, bounded ordering edges, deterministic topological order, and
  a process-local presentation identity distinct from schema identity.
- Extended semantic projections and updates with canonical lexical format sets
  bound to the exact compiled-profile descriptor and opaque generation. The
  legacy base projection remains unfingerprinted and compatible with the V1
  renderer and `<strong>`/`<b>` HTML admission path.
- Extended full and incremental DOM rendering, DOM-drift checks, AST/DOM point
  mapping, and composition reconciliation across nested format wrappers. Safe
  budgets cap projection nodes and wrappers, and hostile detached-DOM
  constructor reentry cannot overwrite intervening application content.

### Clipboard, export, and durable startup

- Copy and cut now serialize escaped semantic HTML from the authoritative AST
  using the exact compiled presentation. Paste keeps `text/plain` authoritative
  and otherwise accepts only an exact bounded presentation-shaped HTML tree,
  then deliberately strips source formatting before one Rust text action.
- Added explicit, non-sniffed Document and Session Checkpoint V1/V2 browser
  validators. Canonical JSON export is correlated with the current snapshot,
  schema, fingerprint, complete format catalog, and semantic projection.
- Added profile-aware IndexedDB slots and an outer-V2 record carrying the exact
  schema fingerprint and checkpoint format. A handle-free profile preflight
  selects the binding before stored payload validation or digest work; mismatch
  preserves evidence and returns no CAS token, fallback, repair, or write.
- Semantic profiles default to one slot per schema fingerprint; applications
  with multiple same-schema documents must supply distinct caller slots. V1
  bindings accept only the built-in base fingerprint.

### Boundary and release hardening

- Re-proved reserved editor and toolbar mounts after every synchronous generated
  boundary. Failed startup removes only exact Breditor-owned DOM nodes before
  hostile cleanup, preserves foreign siblings/replacements, and restores host
  attributes only when their installed values still match.
- Hardened the supported native-event path with brand-checked realm-prototype
  reads and calls for the `Event` family, `DataTransfer`, and
  `AbstractRange`/`Range`/`StaticRange`. Own and intermediate-prototype shadows
  cannot forge event facts, specialized interfaces, cancellation, clipboard
  methods, or range endpoints; advanced structural calls and mutation of the
  realm's actual platform globals/prototypes remain host-trusted.
- Copied generated-handle protection lists, target ranges, and clipboard MIME
  types only through bounded dense own data descriptors. Sparse, accessor,
  custom-iterator, over-limit, and failing-proxy inputs reject without executing
  indexed getters or transferring handle ownership.
- Split the browser TypeScript build into comment-free runtime emission and a
  declaration-only documentation pass, retaining public `.d.ts` docs within the
  existing package budgets. The reference application omits Vite's unused
  module-preload polyfill, and the size gate now totals every emitted JavaScript
  chunk rather than measuring only one named asset.
- Recalibrated only the raw JavaScript ceilings from 800,000 to 825,000 browser
  package bytes and from 700,000 to 725,000 reference-application bytes. The
  final gated artifacts measure 812,022 and 708,638 raw bytes respectively;
  declaration, gzip, Wasm, glue, and package ceilings were not raised.
- Added adversarial coverage for descriptor/generation correlation, manifests,
  projection updates, render drift/reentry, selection and composition wrappers,
  clipboard limits, V1/V2 export, persistence mismatch ordering, startup
  rollback, and scoped-slot coexistence.

Known limits remain intentional: the semantic tree is still document,
paragraph, and text only; formats are property-free; paste is plain-text;
links, lists, tables, embeds, collaboration, rich-fragment transfer, extension
keymaps, and supported intent toolbar dispatch are not included in this
checkpoint; the Alpha.7 entry above records their deliberately narrow
successor surface.

## 0.2.0-alpha.5 - 2026-09-07

This unpublished checkpoint carries one immutable compiled semantic profile
through the guarded Rust engine and the new Wasm ABI 3 boundary. It does not
yet render extension formats or expose extension toolbar controls in the
supported browser editor; those remain alpha.6 and alpha.7 work.

### Profile-correlated Rust engine

- Added the opaque compiled-profile generation to profile-created
  `EditorContext`, `EditorEngine`, engine observations and intent outcomes,
  and profile-owned action-state caches and observations. Guard checks reject
  another profile generation before engine instance, snapshot, or history
  mismatch and leave the authoritative owner unchanged.
- Added an owned, canonical `CompiledProfileDescriptor` containing the durable
  schema binding, every admitted inline-format kind and persisted revision,
  every intent input/state contract, and every action-state contract plus its
  complete direct, routed, or history source. Binary lookup APIs use the same
  lexical order as enumeration, and guarded command candidates share the
  immutable descriptor allocation instead of copying its bounded catalogs.
- Added guarded synchronous intent execution. Routing and the selected prepared
  action are consumed exactly once inside the engine; committed, blocked, and
  unhandled receipts retain route provenance, disabled fallthroughs, blocked
  reason and indicator data, and the authoritative successor observation.
- Made the checkpoint generation an explicit construction policy. The legacy
  constructor remains Session Checkpoint V1, while `try_new_v2` retains
  fingerprint-bearing Session Checkpoint V2 across every atomic candidate
  mutation—even for the exact built-in base profile.

### Wasm ABI 3

- Added strict, bounded `breditor/profile-bootstrap` version 1 JSON and a
  reusable `BreditorCompiledProfile` owner. It can create any number of fresh
  or restored engines from Document V2 and Session Checkpoint V2 without being
  consumed; equivalent recompilation preserves the schema fingerprint but
  mints a fresh opaque runtime generation.
- Added owned Wasm generation and descriptor handles plus generation checks on
  engines, observations, projections and updates, action-state reads, selection
  reads, command results, and semantic-intent results. The generation has no
  number, string, pointer, JSON, or persistence representation.
- Added `executeNoInputIntent`. The result distinguishes `committed`,
  `blocked`, `unhandled`, and `error`, retains binding and fallthrough
  provenance, exposes blocked reason/indicator data, emits Commit V2 and a
  profile-correlated projection update for commits, and returns the successor
  observation. Generic `ActionValue` JSON ingress remains intentionally absent.
- Retained the exact base-only Document V1 and Session Checkpoint V1 factories
  as an advanced compatibility path, but correlated their engines to the
  trusted built-in profile. All new profile factories are V2-only; neither path
  auto-detects or silently converts a wire generation.
- Added a dedicated size-oriented `wasm-release` Cargo profile and a pinned,
  deterministic generated-glue minification step. Native release optimization
  remains unchanged, and the larger ABI 3 surface stays within the existing
  Wasm binary, gzip, JavaScript glue, and npm-tarball ceilings.

### Browser boundary hardening

- The official browser bootstrap now requires an initialized module namespace,
  checks ABI exactly `"3"` and runtime package version exactly
  `"0.2.0-alpha.5"` before reading the engine factory, and rejects the former
  bare-factory shortcut.
- Bootstrap consumes and validates the opaque profile generation and complete
  descriptor, requires the exact built-in base profile at this checkpoint, and
  checks every initial and later observation, projection, selection,
  action-state, and command result against that generation. The standalone
  uncorrelated restore seam was removed in favor of the one guarded bootstrap.
- Extension rendering and extension toolbar execution are still deliberately
  unavailable. The supported browser continues to render the exact base
  profile while ABI 3 establishes the correlation needed by alpha.6 and
  alpha.7.

## 0.2.0-alpha.4 - 2026-09-07

This Rust-core checkpoint compiles the first complete semantic profile around
the property-free inline-format path introduced in alpha.3. It does not widen
the browser product, durable wire families, or Wasm ABI: the official npm pair
is version-aligned at `0.2.0-alpha.4` but remains unpublished and continues to
use Wasm ABI 2 and the exact-base V1 browser path.

### Manifest-owned toggle bundles

- Added immutable manifest-owned inline-format toggle declarations. Each bundle
  names exactly one format kind, action ID, intent ID, binding ID, and
  action-state ID; it carries no handler, callback, custom input, label, icon,
  shortcut, or toolbar placement.
- Limited toggle declarations to 255 per manifest and 255 across the compiled
  profile. Each toggle must target a property-free format declared by the same
  manifest, and one format can have at most one toggle.
- Reject duplicate action, intent, binding, and action-state identities within
  each typed namespace across the complete profile. Extension semantic
  identities cannot use the reserved `breditor/*` namespace.

### Immutable compiled editor profile

- Added an immutable `CompiledEditorProfile` that co-owns one resolved
  `ExtensionSet`, compiled schema, action registry, semantic intent router, and
  observable action-state catalog. Each successful compilation mints a fresh,
  opaque process-local profile generation for correlating those components.
- Each admitted toggle instantiates the existing generic Rust
  `ToggleInlineFormatAction`, a tracked no-input intent, one priority-0 blocking
  binding, and routed action state suitable for a future toolbar. All mutation
  planning and authoritative state evaluation remain in Rust. The existing base
  actions and Bold/Undo/Redo action-state entries remain present.
- Kept action, intent, binding, and action-state declarations out of the durable
  schema fingerprint. Adding or renaming only this semantic routing bundle does
  not change document meaning or any canonical V2 schema fingerprint.

### Deliberate alpha.4 limits

- Extensions cannot define custom actions, callbacks, action inputs, effect
  declarations, cross-extension format targets, shared toggle routes, or
  fallback routes. The only generated behavior is one no-input toggle per
  admitted declaration targeting a manifest-owned property-free format.
- Existing native Rust action-registry, intent-router, and engine APIs remain
  advanced bypasses; a host that uses them directly is outside the compiled
  profile's ownership and correlation guarantee.
- `CompiledProfileGeneration` is only a Rust-local container identity in this
  checkpoint. It is not yet carried by `EditorEngine`, observations, outcomes,
  or Wasm values; that transport work belongs to alpha.5.
- No browser rendering or toolbar UI is added. Profile-aware rendering remains
  alpha.6 work and the supported browser intent/toolbar path remains alpha.7.
  Every V1 codec remains exact-`breditor/base@1`-only.

## 0.2.0-alpha.3 - 2026-09-07

This unpublished prerelease completes the Rust-core sealed inline-format
checkpoint. Resolved extension manifests can now contribute property-free
inline formats to the existing base text structure, and the resulting schema
can use the already-versioned V2 persistence and replay graph. No browser or
Wasm extension surface is opened yet.

### Sealed schema contribution

- Added the public nonzero `PersistedTypeRevision` and
  `InlineFormatSpecV1` values. Each `ExtensionManifest` owns an immutable,
  canonically ordered format list; duplicate kinds and the fixed 255-format
  per-manifest ceiling fail before a manifest is published.
- Added `CompiledSchema::try_compile_base_text_profile`, which accepts one
  caller-owned non-`breditor/*` `SchemaId` and one resolved `ExtensionSet`.
  The compiler fixes the document/paragraph/text grammar, built-in strong
  format, property/entity prohibitions, and canonicality laws while admitting
  at most 255 extension formats in total.
- Compilation rejects reserved schema, extension, and format namespaces plus
  duplicate format ownership in deterministic phases. The declared format
  kind and persisted revision enter the canonical schema fingerprint; manifest
  owner identity, `ExtensionVersion`, and declaration order do not.

### Generic formatting and replay

- Added `ToggleInlineFormatAction`, an immutable Rust-owned action configured
  with one qualified format kind. It is enabled only when the active compiled
  schema admits that kind as property-free, reports inactive/active/mixed
  state, handles collapsed pending formats, and emits only existing
  `TextSplice` or `RootTextReplace` primitives for extended selections.
- Kept `ToggleStrongAction` as the compatibility wrapper for the existing
  built-in action identity and diagnostics. The generic action is public but
  is not automatically registered; compiled action ownership and semantic
  intent routing remain the next checkpoint.
- Extended `TextSplice`, `ParagraphSplit`, `ParagraphJoin`, and
  `RootTextReplace` admission to compiler-minted sealed base-text schemas.
  Extension formats survive canonicalization, exact inverse application,
  relocation, undo, redo, independent-proof Session Checkpoint V2 restore,
  and replay without rerunning the action handler.

### Compatibility and deliberate limits

- Every V1 codec remains byte-stable and exact-`breditor/base@1`-only. The
  sealed profile path uses explicit V2 selector-and-fingerprint binding; Wasm
  ABI 2, `@breditor/browser`, autosave, and IndexedDB remain V1-only.
- `breditor/base@1` remains the original strong-only schema. Extension
  profiles must use a caller-owned non-reserved schema selector and cannot add
  nodes, properties, entities, format parameters, exclusions, normalization,
  operation variants, codecs, or replay callbacks.
- This checkpoint does not yet build a complete `CompiledEditorProfile`,
  auto-register extension actions or states, bind semantic intents, or expose
  extension presentation through Wasm, the browser renderer, or the toolbar.

## 0.2.0-alpha.2 - 2026-09-06

This prerelease completes the Rust-core durable schema-binding checkpoint. It
adds an explicit fingerprint-bearing V2 generation for every durable record
family while preserving every V1 type, method, constant, and canonical byte.
It remains unpublished.

### Durable identity and record generations

- Added strict public `SchemaFingerprint` parsing and an owned
  `DurableSchemaBinding` containing both the human-readable schema selector and
  the exact compiled-content fingerprint. Syntax failure and a valid but
  mismatched fingerprint remain distinct payload-free errors.
- Added separate V2 codecs for Document, Operation, Transaction Request, Editor
  State, Commit, Session Checkpoint, Local Log Entry, Local Log Checkpoint,
  Local Log Frame, Storage Root, and Storage Generation. Each independent JSON
  envelope uses canonical `format`, `formatVersion`, `schema`, then
  `schemaFingerprint` order; every nested family is generation-locked.
- Propagated the durable binding through control-only log entries, recovery,
  continuation, Frame V2 tail admission, compaction, root/generation
  preparation, selected-root normalization, and selected-aware rotation.
  Matching fingerprints from independently compiled proofs are fully
  revalidated and rebound; mixed V1/V2 or cross-fingerprint graphs fail closed.

### Structural schema admission

- Added `SchemaAdmissionRequest`, which borrows a checked compact checkpoint,
  revalidates the source, validates the unchanged AST under a different target
  schema, and prepares a fresh revision-zero lineage, session, empty history,
  and exact Local Log Checkpoint V2 JSON.
- Added an explicit bridge that prepares an unpublished Storage Root V2 from
  the admission result. It rechecks the target binding and exact checkpoint
  bytes and performs no storage I/O or publication.
- Admission is deliberately structural only: it performs no content transform,
  never replays source history under the target language, and leaves the source
  owner and external persistence untouched on failure.

### Compatibility and deliberate limits

- V1 remains exact-base-only and byte-stable. Wasm ABI generation `2`, browser
  validation, autosave, IndexedDB, and all browser behavior remain V1-only;
  package versions move together solely for exact-pair repository testing.
- Storage V2 stops at checked prepare, encode, decode, and normalization. It
  does not enter the V1 `Prepared` -> `Uncertain` publication lifecycle and
  grants no compare-and-swap, durability, authenticity, freshness, writer-fence,
  or append authority.
- General non-base profile construction and generic property-free inline-format
  operations remain scheduled for `0.2.0-alpha.3`.

## 0.2.0-alpha.1 - 2026-09-06

This prerelease replaces the fixed base-schema implementation with a private,
parity-first declarative compiler and adds the proof identities required before
Breditor can safely admit extension-defined content. It intentionally exposes
no general schema compiler, extension format, new document wire generation,
browser command, or toolbar behavior yet.

### Declarative base compiler

- The public `CompiledSchema::breditor_base()` factory now compiles a canonical
  data-only declaration for `breditor/base@1`. The compiled tables express the
  document root, direct paragraphs, text leaves, property/entity prohibitions,
  property-free strong format, and existing canonicality laws.
- Added independent checked persisted type revisions, deterministic compiler
  phases, fixed schema-registration limits, duplicate/reference validation, and
  complete per-namespace reservation of `breditor/*` identities.
- Added a domain-separated, versioned canonical binary encoding and SHA-256
  `SchemaFingerprint`. Fingerprints include compiled content meaning and exclude
  extension package identity, actions, presentation, process data, and host-only
  memory/work budgets.

### Runtime proof safety

- Every independently created compiled-schema instance now owns a
  collision-free private allocation identity. Clones share that proof;
  separately created but semantically equal schemas share a fingerprint without
  sharing process-local proof authority.
- Documents carry both durable fingerprint and private proof identity. Exact
  proof and host-policy matches retain validated fast paths; explicit state
  construction can completely revalidate and rebind a same-fingerprint
  document, while different fingerprints fail without publishing state.
- Selection, operation, transaction, relocation, history, replay, and document
  encoding boundaries now reject or revalidate proof mismatches according to
  their ownership contract instead of treating a matching `SchemaId` as proof.

### Compatibility and limitations

- Existing Document V1 and every other durable V1 byte remain unchanged and
  bound to the built-in base definition. General schema construction remains
  private until fingerprint-bearing durable generations are implemented in
  `0.2.0-alpha.2`.
- Wasm transport ABI generation remains `2`; the exact npm pair is versioned
  together for clean prerelease consumer checks and remains unpublished.
- Added the locked RustCrypto SHA-256 dependency and updated the exact Wasm
  dependency/license inventory. Schema compilation is a cold-path operation;
  document editing does not hash on each transaction.
- Set the optimized release build to one code-generation unit so the
  fingerprint implementation and its dependencies remain inside the existing
  Wasm and npm-tarball size budgets without sacrificing clean-build byte
  reproducibility.

## 0.1.1 - 2026-09-06

This is the first additive foundation checkpoint toward `0.2.0`. It introduces
no new editor behavior, document/schema meaning, durable wire format, Wasm ABI,
browser command, or toolbar union. The npm packages remain un-published; their
versions are aligned only so repository builds and tarball smoke tests continue
to use an exact browser/Wasm pair.

### Extension-set foundation

- Added private-field, checked-constructor Rust values for extension semantic
  revisions, exact extension identities, behavior-free manifests, configurable
  resource limits under fixed ceilings, and immutable resolved extension sets.
- Added exact-version required dependencies, explicit exact-version conflicts,
  rejection of duplicate identities and multiple installed revisions of one
  qualified name, missing/wrong dependency diagnostics, and cycle rejection.
- Frozen canonical identity order as qualified-name ASCII bytes followed by a
  numeric semantic revision. Dependency-first topological resolution chooses
  the smallest currently-ready identity under that order, never caller or
  package installation order.
- Added 30 focused tests for canonicalization, registration permutations,
  deterministic diagnostics, numeric revision order, exact hard limits, and
  limit-plus-one failures. Public error enums are non-exhaustive so later
  compiler phases can add failures without forcing downstream exhaustive
  matches.

### Architecture decisions

- Defined the narrow `0.2.0` product goal: frozen declarative profiles and one
  end-to-end property-free inline-format extension path over the existing base
  text structure.
- Separated durable schema fingerprints, process-local compiled-profile
  generations, and browser presentation identities. Legacy V1 durable records
  remain bound to the exact built-in base schema; non-base profiles require new
  fingerprint-bearing record generations.
- Kept the primitive operation/replay language closed, rendering declarative
  and callback-free, portable extension actions Rust-owned, semantic intents
  distinct from toolbar presentation, and clipboard paste intentionally
  formatting-stripping until a complete semantic-fragment ingress exists.
- Recorded the deliberate exclusions: arbitrary nodes and properties, links,
  headings, hot semantic loading, JavaScript planners, custom operation codecs,
  dynamic Rust/Wasm linking, migrations, and collaboration.

### Deliberate checkpoint limitation

`ExtensionSet` proves only that bounded relationship metadata is internally
consistent. It does not register a schema, format, action, intent, renderer, or
toolbar item; execute code; mint a fingerprint; or prove that any document,
checkpoint, or replay log is compatible. Those capabilities remain gated by
the `0.2.0` prerelease sequence.

## 0.1.0 - 2026-09-06

The first shippable repository checkpoint is a deliberately small, local-first
rich-text editor. The npm package manifests and reproducible tarball gates are
prepared for `@breditor/browser` and `@breditor/wasm`; publishing those packages
is a separate operation and has not been performed. The Rust crates remain
repository implementation artifacts with `publish = false`.

### Product and architecture

- Added a framework-neutral browser editor whose canonical state is a validated
  immutable Rust AST. The editable DOM is a disposable projection and is never
  accepted as an independent document model.
- Added a synchronous Rust `EditorEngine` boundary with exact
  engine/state/history observations. Prepared work cannot be retained and
  applied to a later observation, and every effective mutation is admitted by a
  complete canonical session checkpoint before publication.
- Added the generated `@breditor/wasm` transport package and a high-level
  `@breditor/browser` owner. JavaScript owns browser event timing, DOM mapping,
  focus, native composition intervals, clipboard capabilities, scheduling, and
  IndexedDB I/O; Rust owns documents, selections, action evaluation,
  transactions, history, and checkpoint validation.
- Added a bounded non-recursive browser command FIFO. Reentrant work is ordered,
  exclusive composition and clipboard leases provide backpressure, and an
  uncertain executor or observer failure quarantines the queue instead of
  retrying a command that might already have committed.
- Kept Breditor's AST, points, actions, transaction records, history, extension
  surface, and persistence contracts original. ProseMirror, Lexical, Tiptap,
  and CKEditor are design references only; Breditor implements none of their
  protocols.

### Editing, selection, and history

- Added direct-root paragraphs, non-empty text leaves, and property-free strong
  formatting under the versioned `breditor/base@1` schema.
- Added typed and atomic multiline plain-text insertion, paragraph breaks,
  selection replacement, forward deletion, Unicode-grapheme-aware backward and
  forward deletion, and strong-format toggling.
- Added snapshot-bound UTF-16-safe caret and directional range selections,
  guarded DOM-to-AST and AST-to-DOM mapping, select-all boundaries, exact
  selection-echo suppression, and selection restoration through history.
- Hardened post-render collapsed-caret restoration against WebKit's transient
  `Selection`/`Range` disagreement while preserving exact backward direction
  for non-collapsed selections.
- Added paragraph-local native composition ownership. Intermediate IME DOM is
  treated as temporary evidence, reconciled to one guarded Rust operation, and
  replaced by the canonical projection on success, cancellation, or recovery.
- Added bounded deterministic linear undo and redo, explicit history-group
  boundaries, typing merge groups, exact inverse operations, and replay-proved
  checkpoint restoration.

### Actions and toolbar

- Added a namespaced immutable action registry, semantic intent routing, exact
  prepared capabilities, coherent action-state observations, and conservative
  invalidation.
- Added one public toolbar extension surface based on bounded immutable data,
  not callbacks or mutable plugin objects. The default manifest exposes Bold,
  Undo, and Redo; custom manifests can reorder, relabel, and group controls, or
  bind controls to matching state/command bindings already exposed by the
  injected engine. The official `0.1.0` engine exposes only the Bold, Undo, and
  Redo bindings.
- Added native-button semantics, accessible names, enabled state,
  pressed/mixed state, roving focus, and Home/End/arrow-key navigation. Toolbar
  commands preserve the semantic selection and use the same command FIFO as
  keyboard and browser input.

### Clipboard, persistence, and content egress

- Added semantic copy and cut plus atomic plain-text paste. Supported-subset HTML
  is escaped on copy; HTML-only paste is parsed without creating browser DOM,
  checked against a closed paragraph/strong allowlist, and flattened to plain
  text before it reaches Rust.
- Added the one-slot `breditor/indexeddb-session-checkpoint@1` profile with
  strict schema attestation, exact UTF-8 sizing, SHA-256 alteration detection,
  opaque compare-and-swap tokens, atomic replacement, explicit conflict and
  corruption outcomes, bounded autosave, flush, and paused-state retry.
- Added strict canonical `breditor/document@1` export and semantic plain-text
  export. Both are synchronously correlated to one live Rust snapshot and never
  read mutable DOM text, expose history, or leak Wasm handles.
- Added strict Session Checkpoint V1 encode/decode and replay validation for the
  current document, selection, pending formats, undo/redo position, history
  capacity, and merge continuity.

### Packaging, security, and verification

- Added reproducible generated Wasm checks, reviewed TypeScript declarations,
  transport ABI `2`, exact browser/Wasm version pairing, clean tarball install
  and provenance checks, external type-check and production bundle checks, and
  a real-browser consumer smoke test.
- Added MIT OR Apache-2.0 package licensing plus deterministic third-party
  notices and license payloads for the statically linked Wasm dependency graph.
- Added bounded decoding, projection, action-state, clipboard, queue, history,
  checkpoint, and export limits. Untrusted HTML uses a closed parse5-backed tree
  policy; untrusted documents and checkpoints are strictly decoded and fail
  without installing partial state.
- Hardened editing and toolbar host admission, generated-control dispatch,
  focus, and cleanup with native, brand-checked DOM reads and mutations, so
  shadowed tag, connectedness, child/parent topology, owner-document, role,
  tab-index, editable-ancestry properties, or own
  `setAttribute`/`append`/`remove`/`focus` methods cannot masquerade as, corrupt,
  dispatch through, or prevent cleanup of a supported mount or control.
- Added native Rust format, lint, test, property, security, compile-fail,
  rustdoc, Wasm-target, direct wasm-bindgen browser-runner, package, audit, and
  artifact-size gates.
- Added public-package Playwright coverage in lockfile-pinned Chromium, Firefox,
  and WebKit for editing, Unicode, directional selection, composition, toolbar,
  clipboard, IndexedDB reload, content export, undo, redo, and axe-detectable
  accessibility issues. A representative Safari/macOS accessibility-tree audit
  also checked native roles, names, values, and state changes.

### Deliberate limitations

- The base product supports paragraphs, text, and strong formatting only. It has
  no headings, lists, links, images, tables, nested blocks, arbitrary marks or
  properties, extension renderers, or dynamic action/plugin registration.
- Editing is single-user and local. There is no collaboration, CRDT/OT rebase,
  remote cursor, selective undo, cross-device synchronization, or multi-document
  registry.
- Selection is one light-DOM range. Composition is one range in one paragraph,
  and the automated composition scenarios are synthetic; real operating-system
  IMEs and mobile browsers are not certified.
- Clipboard support uses synchronous event `clipboardData`. There is no async
  Clipboard API, custom internal MIME type, file/image transfer, or rich
  mixed-format paste.
- Persistence is one best-effort same-origin checkpoint slot. Its digest is not
  authentication, and there is no rollback protection, cryptographic origin,
  executable append log, crash-tail recovery, or storage-generation publication
  adapter.
- The supported high-level browser content-egress API is Document V1 or plain
  text only. It exposes no HTML, editor-state, history, or session-checkpoint
  export operation.
- Commands are synchronous, and clipboard/DOM/core work is not one rollback
  transaction. Fail-stop behavior and canonical reconciliation contain an
  uncertain later stage but cannot undo an earlier external side effect.
- Browser automation, axe, and one Safari accessibility-tree inspection do not
  establish real-IME or mobile support, screen-reader behavior, or WCAG
  conformance. The supported and excluded compatibility surfaces are defined in
  [`docs/COMPATIBILITY.md`](docs/COMPATIBILITY.md).
