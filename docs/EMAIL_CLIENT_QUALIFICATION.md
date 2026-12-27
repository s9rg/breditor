# Email client qualification

The `html-source-and-email` feature is qualified for generation and re-import
(see `docs/v1-readiness.json`). What remains is how real mail clients render
the output of `exportEmailHtml`: Gmail and Apple Mail. This page is the owner
kit for that check. It is built so that the owner only opens messages, looks,
and ticks boxes; the agent does the rest.

**Outlook is waived for V1 (owner decision, 2026-12-23).** Outlook on the web,
the new Outlook desktop app (Windows and Mac) and classic Outlook for Windows
are not required for the V1 release. The kit still lists them as `waived`
clients, so they can be checked if convenient; otherwise mark their rows `n/a`
with a note such as "Waived for V1". The required owner-run checks are Apple
Mail (macOS and iOS) and Gmail (web and app).

**All four required clients have passed (2026-12-27).** The records are in
`docs/archive/qualification/` (`2026-12-24-email-client-apple-mail-macos.json`,
`2026-12-27-email-client-gmail.json` and
`2026-12-27-email-client-apple-mail-ios-light-scheme.json`). Each record covers
the clients checked against its own corpus build, so its verdict reads
`incomplete` for the others. Use this kit again when the email markup changes.

Nothing in this kit sends mail or configures an account. The messages carry
only reserved example addresses (`corpus@example.com`, `inbox@example.org`).
Moving them into a mailbox, or sending one to yourself, is the owner's own
action in their own mail app.

## What is in the kit

| File | Purpose |
|---|---|
| `scripts/build-email-client-corpus.mjs` | Builds the corpus from the current build |
| `scripts/email-client-corpus.mjs` | Corpus documents, checklist items, `.eml` assembly, results parser |
| `scripts/record-email-client-results.mjs` | Turns the filled results sheet into a qualification record |
| `docs/email-client-results.template.md` | The results sheet (the build writes a copy bound to its corpus) |
| `scripts/email-client-corpus.test.mjs` | Unit tests for the kit (no Wasm, no mail) |

## 1. Build the corpus (agent, or owner, about 1 minute)

The corpus is generated from the locally built runtime, so it reflects the
commit you are qualifying. Build the runtime once per commit:

```sh
node scripts/build-rich-runtime.mjs
npx tsc -p packages/breditor-browser/tsconfig.json
npx tsc -p packages/breditor-experimental-rich-content/tsconfig.json
node scripts/build-email-client-corpus.mjs --screenshots
```

Each corpus document is admitted by the native rich V6 owner and exported with
`exportEmailHtml` as a complete page (with the layout preset, if the document
has one). The output in `target/email-corpus/` is:

| Path | Contents |
|---|---|
| `messages/<id>.eml` | One RFC 5322 message per document: a plain-text part and the HTML with its images as inline `cid:` parts |
| `pages/<id>.html` | The same HTML with the images as local files, to open in a browser |
| `exported/<id>.html` | The exporter's exact output, before the image addresses are swapped |
| `images/` | The two generated PNGs and the repository's three-frame GIF |
| `reference/<id>.desktop.png`, `.phone.png` | Chromium reference renderings at 800 and 375 px (with `--screenshots`) |
| `manifest.json` | Build commit, runtime SHA-256, losses per document, and the SHA-256 of every file |
| `RESULTS.md` | The results sheet, already bound to this manifest's SHA-256 |

Image URLs must be absolute `http(s)` for the exporter, so the corpus exports
images under the placeholder `https://images.example.com/breditor-email-corpus/`
and then rewrites only those `src` attributes: to `cid:` for the messages, and
to `../images/` for the pages. A mail host does the same when it embeds or hosts
images. All other markup is byte-identical to `exported/<id>.html`.

## 2. Open the messages in each client (owner)

Each client needs the ten messages from `target/email-corpus/messages/`. Use
whichever route below suits you, and record it in the sheet's `how opened`
column. None of these routes sends mail.

- **`eml-open`**: double-click the `.eml` file. This works for Apple Mail on
  macOS (`open target/email-corpus/messages/*.eml`), Outlook for Mac, new
  Outlook for Windows and classic Outlook for Windows, when that app opens
  `.eml` files.
- **`imap-copy`**: in Apple Mail on macOS (or another desktop client) with
  the target account already added, create a mailbox such as
  `Breditor corpus` in that account and drag the ten `.eml` files into it.
  The client uploads the messages over IMAP without sending them. They then
  appear in that account's other clients: Gmail on the web and in the Gmail
  app (as a label), Outlook on the web, and Apple Mail on iPhone or iPad. This
  is the only no-send route for Gmail and Outlook on the web.
- **`sent-to-self`**: open the `.eml` in Apple Mail, choose Message > Send
  Again, replace the recipient with your own address, and send. Only use this
  if `imap-copy` is not available. Some clients treat received mail
  differently from copied mail, so note the route.

Clients to check (the `client` ids in the results sheet):

| Client id | Client | Suggested route |
|---|---|---|
| `apple-mail-macos` | Apple Mail on macOS | `eml-open` |
| `apple-mail-ios` | Apple Mail on iPhone or iPad | `imap-copy` into an iCloud or Gmail mailbox |
| `gmail-web` | Gmail in a desktop browser | `imap-copy` into a Gmail label |
| `gmail-mobile` | Gmail app on iOS or Android | the same Gmail label |
| `outlook-web` | Outlook on the web (outlook.com or Microsoft 365), waived for V1 | `imap-copy` into an Outlook.com folder |
| `outlook-desktop` | New Outlook for Windows or Outlook for Mac, waived for V1 | `eml-open`, or the same folder |
| `outlook-classic-windows` | Classic Outlook for Windows (Word rendering engine), waived for V1 | `eml-open` |

The four Apple Mail and Gmail clients are required. The three Outlook clients
are waived for V1 (owner decision, 2026-12-23): mark them `n/a` with a note
unless you choose to check them. Classic Outlook for Windows renders HTML with
Word and is the client most likely to differ; the exporter still writes its
MSO conditional table, but no V1 gate depends on it.

For each client, also look at one message (for example `08-layout-preset`) in
dark mode if the client has one, and note what it does.

## 3. What to look for in each message

Compare with `reference/<id>.desktop.png` (and `.phone.png` on phones). Small
font and spacing differences between clients are expected and are not
failures. Mark `fail` only when an item below is wrong or the message becomes
hard to read. In every message, also check that no raw HTML, CSS or
placeholder text shows, and that the content stays within the screen width on
phones.

### `01-text-and-headings` Text and headings

Preset: 600 px column, preheader. Direction: ltr.

- [ ] Four heading sizes in decreasing order, all bold
- [ ] Bold, italic, underline, strike-through, subscript 2 and superscript 3
- [ ] Red text, yellow highlight behind text, visibly larger 24 px and smaller 12 px text
- [ ] Serif, monospace and sans-serif families differ
- [ ] Inbox preview line reads "Headings, emphasis, colors and sizes" and the preheader is not visible in the body

### `02-lists` Lists

Preset: 600 px column. Direction: ltr.

- [ ] Bullets nest three levels with increasing indent
- [ ] Ordered list 1, 2, 3 with a nested a, b
- [ ] A list that starts at 7 (7, 8)
- [ ] Roman numerals I, II
- [ ] Task list shows a checked and an unchecked box (or a clear text fallback)

### `03-tables` Tables

Preset: 640 px column. Direction: ltr.

- [ ] Every cell has a thin gray border and the borders are collapsed (no double lines)
- [ ] Header row is bold
- [ ] Numbers are right-aligned
- [ ] The merged cell spans two columns
- [ ] Caption "Quarterly totals" is shown
- [ ] Column widths roughly 200 / 120 / 120 px; the table does not overflow the 640 px column

### `04-images` Images

Preset: 600 px column, page #e8eef5. Direction: ltr.

- [ ] Banner image shows at 560 x 200 (or scaled down to the column on narrow screens) with its caption below
- [ ] Images are shown without having to click "show images" for embedded (cid) images; note it if the client asks
- [ ] The thumbnail is a link to https://www.example.com/
- [ ] The small animation (scaled to 64 px) cycles through three colors, or note that the client shows only the first frame
- [ ] No image overflows the content column

Each image with a known size repeats its `width` attribute as CSS pixels
(`style="...;max-width:100%;height:auto;border:0;width:64px"`): Apple Mail
16 ignores the attribute and drew the 4 x 4 px GIF at its intrinsic size.
`max-width:100%` still scales the 560 px banner down to a phone column.

### `05-links-code-quotes` Links, code and quotes

Preset: 600 px column. Direction: ltr.

- [ ] Links are blue and underlined and go to example.com / example.org; the mailto link opens a compose window to someone@example.com (do not send)
- [ ] Inline code is monospace
- [ ] The code block keeps its line breaks and two-space indentation in a monospace font
- [ ] Block quote has a left border and indent
- [ ] A horizontal rule is visible
- [ ] The details block shows its summary and body (clients may not collapse it)

### `06-alignment` Alignment and spacing

Preset: 600 px column. Direction: ltr.

- [ ] Left, centered and right paragraphs align accordingly
- [ ] Justified paragraph has straight left and right edges
- [ ] Start/end paragraphs align left/right (logical alignment falls back to physical)
- [ ] The double line-height paragraph has visibly larger line spacing
- [ ] The indented paragraph is indented
- [ ] The heading is centered

### `07-rtl` Right-to-left

Preset: 600 px column, preheader. Direction: rtl.

- [ ] Hebrew text is right-aligned and reads right to left
- [ ] List bullets and numbers are on the right side
- [ ] The English paragraph reads left to right, with its full stop at the right end
- [ ] The Arabic paragraph renders joined Arabic letters, right-aligned
- [ ] Table column order is mirrored (column A on the right)

The English paragraph has its own `dir="ltr"` and no alignment, so the export
aligns it left (its own start) with an inline `text-align:left`. A client that
right-aligns it is a `fail` for the first item.

### `08-layout-preset` Narrow fixed-width layout

Preset: 420 px column, page #1f2937, column #fffbeb, preheader. Direction: ltr.

- [ ] A dark page background fills the whole message area
- [ ] The cream content column is centered and about 420 px wide on desktop
- [ ] On a phone the column shrinks to the screen width without horizontal scrolling
- [ ] Inbox preview line reads "Dark page, cream column, 420 px wide"
- [ ] The layout table shows "Left column" and "Right column" side by side with no grid lines
- [ ] Dark mode: note how the client inverts colors (record it; inversion alone is not a failure if text stays readable)

The two-column table is a layout table (`role="presentation"`). Its cells
carry no CSS border (data-table cells do), and the table is written with
`border="0"` so clients that ignore CSS borders draw no grid either; the
importer accepts both without a notice.

The preset column is fluid: `width:100%` up to `max-width:420px` (600 or
640 px in the other preset messages), so in the Chromium reference at 375 CSS
pixels it fills the screen less the 12 px page margins, with no sideways
scrolling. Outlook desktop (Word engine) ignores `max-width` and reads a
fixed-width table inside `<!--[if mso]>` conditional comments instead, so it
should show the column at the preset width. A sideways scroll on a phone is a
`fail` for this item.

### `09-no-preset` Page without a layout preset

No layout preset. Direction: ltr.

- [ ] Content starts at the client's default margin with no colored background or centered column
- [ ] Text, heading and list render as in the other messages

### `10-wide-table` Table wider than the column

Preset: 600 px column. Direction: ltr.

- [ ] On a phone the message does not scroll sideways: the table shrinks to the screen width (columns get narrow and words wrap)
- [ ] On desktop the table fills the 600 px column and does not overflow it
- [ ] All eight columns, the header row, the merged cell and the nested two-cell table are shown with thin gray borders
- [ ] Long words and the long address wrap inside their cells instead of widening the table
- [ ] Caption "Weekly schedule" is shown

The authored columns add up to 1,600 px, more than the 552 px content box, so
the export writes the table fluid: `width:100%;max-width:1600px;table-layout:fixed`,
each `<col>` keeps its `width="200"` attribute and repeats it as
`style="width:12.5%"`, and every cell adds
`word-break:break-word;overflow-wrap:anywhere` and a padding and text size
that shrink with a narrow viewport (`clamp()` of `vw`: about 4 px and 12–14 px
on a 360–400 px phone, the ordinary 6 px / 8 px and 16 px from 600 px up).
A client without `clamp()` keeps the ordinary padding and size, so its
columns are tighter; record which you see. Tables nested in a fluid table
are fluid too. Tables that fit the content box are written exactly as before.
Classic Outlook (Word engine) ignores `table-layout` and `max-width`; there the
table sits in the fixed 600 px MSO column, so note whether it stays inside it
or is cut off, and record what you see. Columns as narrow as about 38 px on a
360–400 px phone are expected; a sideways scroll of the whole message is a `fail`.

## 4. Record the results (owner, then agent)

1. Fill in `target/email-corpus/RESULTS.md`: one row per client and document,
   with `pass`, `fail` or `n/a`, and a note for every `fail` and `n/a`. Fill in
   each client's app and OS version and the route you used. Screenshots of
   failures can go in `target/email-corpus/results/`.
2. Run:

   ```sh
   node scripts/record-email-client-results.mjs
   ```

   This checks that the sheet belongs to the corpus in `target/email-corpus`
   (its manifest SHA-256), that every row is filled and valid, and writes
   `target/email-corpus/qualification.json` with a verdict:

   | Verdict | Exit code | Meaning |
   |---|---|---|
   | `qualified` | 0 | Every required client passed every document |
   | `failed` | 1 | At least one row failed (the rows are printed) |
   | `invalid` | 2 | The sheet does not match the corpus or has malformed rows |
   | `incomplete` | 3 | Some rows are still empty |

3. Hand `qualification.json` and `manifest.json` to the agent. The agent
   archives them under `docs/archive/qualification/`, fixes any failures in the
   exporter, and updates the `html-source-and-email` ledger row.
