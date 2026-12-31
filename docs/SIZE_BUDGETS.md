# Browser release size budgets

Both V1 candidate profiles record the raw and level-9 gzip download sizes of
the rich local and shared Wasm binaries and JavaScript glue. Each measurement
includes the exact file's SHA-256. Run `node scripts/measure-candidate-runtime-size.mjs`
after building both paired runtimes to produce `target/candidate-runtime-size.json`.
Use these measurements when selecting V1 download budgets. The existing
default-package ceilings below still apply.

Content limits (document size, tables, images, history and peers) and their
refusal codes are separate from these download and latency budgets. See
[SUPPORTED_LIMITS.md](SUPPORTED_LIMITS.md).

## Approved V1 performance budgets

Approved by the project owner on 2026-12-07. These budgets are set from the
measurements recorded below, with headroom. The supported content sizes are
the ones in [SUPPORTED_LIMITS.md](SUPPORTED_LIMITS.md), and the download
ceilings are the existing default-package ceilings. Neither is raised by this
approval. A V1 candidate must stay within every budget on the named reference
hardware. A regression past a budget blocks the release candidate unless a
later approval changes it.

On 2026-12-30 the owner approved separate hosted limits for the three
four-peer timings (image admission, offline replay and relay restart). The
original limits were set from Apple M1 Pro measurements and still apply there.
Hosted runners differ by CPU generation: in ten hosted runs of 2026-12-22 to
2026-12-30 the slowest samples took 427 ms, 4.20 s and 1.05 s.

At the supported limits themselves (owner decision, 2026-12-23), a run passes
when the editor works correctly at the limit, refuses one past it with its
named error, changes nothing on refusal and reopens intact. Timings recorded
at the limits are evidence and are not judged against these budgets, which
remain the bar for ordinary documents.

Reference hardware and browsers:

- **Desktop:** Apple M1 Pro, Chromium 151 / Chrome 158, Firefox 153 and
  WebKit 26.5.
- **Hosted:** a four-vCPU x86-64 Linux GitHub runner (AMD EPYC or Intel
  Xeon), with the same pinned Playwright engines.

| Workload | Budget | Measured (basis) |
|---|---|---|
| Typing, paste and Undo p95 in a paragraph document up to 64 KB, all engines | ≤ 50 ms | ≤ 17 ms (hosted run 46485188421) |
| Typing and Undo p95 in a 1,024-cell table document, Chromium | ≤ 120 ms | 86 ms hosted, 42–45 ms M1 Pro |
| Typing and Undo p95 in a 1,024-cell table document, Firefox and WebKit | ≤ 300 ms | 190 / 204 ms hosted; Firefox paste Undo 187 ms on M1 Pro |
| Local image admission through IndexedDB flush (≤ 10 MiB raster) | ≤ 300 ms desktop, ≤ 500 ms hosted | 48–188 ms M1 Pro; up to 427 ms hosted |
| Offline replay and exact rendering after reconnect (four-peer raster case) | ≤ 3 s desktop, ≤ 5 s hosted | 0.64–1.82 s M1 Pro; up to 4.20 s hosted |
| Relay restart through document convergence | ≤ 1 s desktop, ≤ 1.5 s hosted | 0.16–0.94 s M1 Pro (1.02 s once on a busy host); up to 1.05 s hosted |
| Native relay cold start with the saturated 129-file WAL fixture | ≤ 250 ms | 60.7 ms |
| 30-minute local session, ordinary multi-paragraph document: peak Wasm linear memory | ≤ 16 MiB | 5.19 MiB |
| 30-minute local session, ordinary document: peak used JavaScript heap | ≤ 16 MiB | 6.84 MiB |
| 30-minute local session, near-limit (1 MiB) single text leaf: Wasm linear memory | ≤ 160 MiB | 12.75 MiB Chromium (Dec 19 and 22), 10.75 MiB Firefox, 14.75 MiB WebKit; 114.69 MiB before #814 |
| 30-minute local session, near-limit single text leaf: peak renderer RSS | ≤ 512 MiB | 302.41–379.72 MiB Chromium (Dec 19 and 22); 404.31 MiB before #814 |
| Shared 160-cycle generation soak: peak sampled renderer RSS | ≤ 1,024 MiB | 632–839 MiB |
| Shared 160-cycle generation soak: Wasm linear memory after close | ≤ 256 MiB | 218–224.9 MiB |
| Shared 160-cycle generation soak with ten exact reopens, hosted runner | ≤ 480 s | 289.6–346.2 s |
| Editor errors during any long-session or soak run | 0 | 0 |

A measurement that only exists in one engine does not establish the budget in
the others. The release-candidate tier must measure each budget on the exact
candidate artifacts. Workloads at the remaining supported limits (for example
8 MiB of text and the 10,000 property-value table in every engine) need
recorded runs before the `performance-and-size` gate passes. The
[coverage map](archive/qualification/2026-12-25-supported-limit-coverage.json)
lists each supported limit with its records per engine and the limits that
still have none (since 2026-12-25, none); `node scripts/check-supported-limit-coverage.mjs` checks it
against the limit tables in SUPPORTED_LIMITS.md and
SUPPORTED_HISTORY_LIMITS.md. It supersedes the
[2026-12-24 map](archive/qualification/2026-12-24-supported-limit-coverage.json). See [Remaining supported limits by engine](#remaining-supported-limits-by-engine).

The reference application had grown to 228,193 gzip bytes, over its 225,000
budget. Language direction tables (#420) added 2,394 bytes and the shared
link policy (#421) added 1,183. The fixed showcase build now recovers the
excess without raising any ceiling:
`examples/react/build-showcase-browser-profile.ts` folds
`import.meta.breditorTextLanguage` to `false`, dropping text-language
rendering and its direction tables, and a React example test fails if the
showcase render manifest gains a `safeLanguageTagV1` recipe. The same plugin
also strips thrown messages from the toolbar, render-manifest,
keyboard-shortcut and compiled-presentation validators, which only check the
fixed showcase constants. The SDK packages are unchanged.

The browser clean-consumer tarball ceiling rises from 270,000 to 276,000 bytes.
The native HTML/Markdown exporter, the ordinary-editor source view and rich
language V5 (contact links) took the tarball to 270,351 bytes; the new ceiling
keeps about 2% headroom. Every other ceiling is unchanged.

Unreleased WebKit boundary and fault-recovery fixes retain all ceilings. Fresh browser JavaScript
measures 1,080,821 bytes; fresh React JavaScript measures 862,002 raw / 224,717
gzip bytes, retaining 283 gzip bytes of application headroom. Wasm measures
1,607,696 raw / 450,626 gzip bytes; generated glue is 52,536 bytes. Browser
declarations measure 271,854 bytes. Clean-consumer tarballs measure 266,529,
32,084, and 521,821 bytes for browser, reference, and Wasm respectively.

The preceding exact-selection write elision retained all ceilings. Browser
JavaScript measured 1,079,528 bytes; fresh React JavaScript measured 861,510
raw / 224,536 gzip bytes (41 gzip bytes above alpha.22). Application gzip
headroom was 464 bytes. Declarations and Wasm measurements were unchanged.

Status: required release gate, verified for the unpublished
`1.0.0-rc.3` session-recovery checkpoint.

Alpha.22 retains every ceiling. Browser JavaScript measures 1,079,033 bytes
and declarations 271,374 bytes. Fresh React JavaScript measures 861,364 raw /
224,495 gzip bytes; its Wasm measures 1,607,552 raw / 450,505 gzip bytes.
Final tarball dry-runs measure 265,875, 32,084, and 521,595 bytes for browser,
reference, and Wasm respectively. Clean package consumers and all size gates
pass. The application gzip budget has 505 bytes of headroom; future features
need an explicit size review, not an automatic ceiling increase.

Alpha.21 retains every ceiling. Browser JavaScript measures 1,078,641 bytes
and declarations 270,904 bytes. Fresh React JavaScript measures 859,186 raw /
223,836 gzip bytes; its Wasm measures 1,607,552 raw / 450,505 gzip bytes.
Final tarball dry-runs after documentation updates measure 265,365, 32,085,
and 521,594 bytes for browser, reference, and Wasm respectively. Clean package
consumers and all size gates pass.

Alpha.20 retains every ceiling. Browser JavaScript measures 1,077,469 bytes
and declarations 270,367 bytes. Freshly rebuilt React JavaScript measures
857,442 raw / 223,364 gzip bytes; its Wasm measures 1,607,692 raw / 450,484
gzip bytes. Clean-consumer tarballs measure 264,764, 32,084, and 521,589 bytes
for browser, reference, and Wasm respectively. All gates pass.

Alpha.19 retains every ceiling. Clean-consumer tarballs measure 264,565,
32,083, and 521,580 bytes for browser, reference, and Wasm respectively.
Rebuilt Wasm remains 1,607,692 raw / 450,471 gzip bytes; the reference
application remains 857,056 raw / 223,233 gzip JavaScript bytes. All gates pass.

Alpha.18 retains every ceiling. Clean-consumer tarballs measure 264,566,
32,083, and 521,603 bytes for browser, reference, and Wasm respectively,
unchanged from alpha.17. The rebuilt Wasm remains 1,607,692 raw / 450,471 gzip
bytes; the reference application remains 857,056 raw / 223,233 gzip JavaScript
bytes. All size gates pass.

Alpha.17 retains every ceiling and the same raw Wasm/application sizes below.
The size gate passed after the clean package-consumer rebuild. Browser,
reference, and Wasm tarballs measure 264,566, 32,083, and 521,603 bytes.

Alpha.16 retains every ceiling and the alpha.15 raw Wasm/application sizes
below. The size gate passed against the artifacts rebuilt by the clean package
consumer gate. Browser/reference/Wasm tarballs measure 264,565, 32,083, and
521,603 bytes respectively.

Alpha.15 retains every ceiling. Its generated Wasm is 1,607,692 bytes and
450,471 gzip bytes; the reference application is 857,056 raw and 223,233 gzip
JavaScript bytes. Clean consumer tarballs measure 264,565 bytes for browser,
32,083 for reference, and 521,580 for Wasm. All release budgets pass.

Alpha.14 retains every alpha.13 ceiling. Its generated Wasm is 1,607,732
bytes; the reference application is 857,056 raw and 223,235 gzip JavaScript
bytes. The clean consumer gate also passes with browser, reference, and Wasm
tarballs of 264,564, 32,083, and 521,617 bytes respectively. The new Rust-only
local-log APIs do not require a larger browser payload budget.

Run `npm run check:size`. The command first builds every workspace, then
measures the actual generated package artifacts and the production React
reference build. It fails when an expected emitted set is empty, a required
singleton is absent or duplicated, or a budget is exceeded. Browser package
sets are enumerated recursively so nested emitted modules cannot escape the
total.

`npm run smoke:packages` rebuilds the packages, not the React production app.
Before using the size-check helper directly after that gate, also rebuild
`@breditor/example-react`; otherwise app measurements may describe stale output.

The current release ceilings are deliberately explicit:

- all emitted `@breditor/browser` JavaScript: 1,085,000 bytes;
- all emitted browser declarations: 276,000 bytes;
- all emitted `@breditor/reference-highlight` JavaScript: 82,000 bytes;
- all emitted reference-package declarations: 72,000 bytes;
- generated Wasm binary: 1,610,000 bytes;
- generated Wasm JavaScript glue: 100,000 bytes;
- packed `@breditor/browser` tarball: 270,000 bytes;
- packed `@breditor/reference-highlight` tarball: 35,000 bytes;
- packed `@breditor/wasm` tarball: 525,000 bytes;
- reference-application JavaScript: 865,000 raw and 225,000 gzip bytes; and
- reference-application Wasm: 1,610,000 raw and 452,000 gzip bytes.

Alpha.6 recalibrated only the two raw JavaScript ceilings from 800,000 to
825,000 browser-package bytes and from 700,000 to 725,000 reference-application
bytes. The final Alpha.6 gate measured:

- browser-package JavaScript: 812,022 bytes;
- browser declarations: 218,408 bytes;
- reference-application JavaScript: 708,638 raw and 186,131 gzip bytes;
- generated Wasm: 1,224,221 bytes; and
- generated Wasm JavaScript glue: 46,732 bytes.

Alpha.7 recalibrates only the browser-package JavaScript and declaration
ceilings, from 825,000 to 860,000 bytes and from 225,000 to 235,000 bytes. Its
measured artifacts are:

- browser-package JavaScript: 848,850 bytes;
- browser declarations: 225,622 bytes;
- reference-application JavaScript: 722,537 raw and 189,216 gzip bytes;
- generated Wasm: 1,224,768 bytes; and
- generated Wasm JavaScript glue: 46,732 bytes.

The measured growth is the reviewed strict semantic-intent result adapter,
immediate-only public and toolbar delivery, descriptor-correlated action-state
catalog, and toolbar/profile admission code. The application, Wasm, glue,
gzip, and package-tarball ceilings are unchanged; the gate still counts every
emitted module recursively.

The historical `0.2.0-alpha.8` checkpoint added separate ceilings for the
callback-free reference package rather than hiding it inside the browser
allowance. Its clean package artifacts measured:

- reference Highlight JavaScript: 8,088 bytes;
- reference Highlight declarations: 7,880 bytes; and
- packed `@breditor/reference-highlight` tarball: 9,430 bytes.

The first two values recursively total every emitted `.js` or `.d.ts` file.
The tarball value comes from the same lifecycle-disabled pack used by the clean
three-package consumer gate. The 12,000/12,000/20,000-byte ceilings leave
reviewable headroom without allowing a reference example to become an
unbounded runtime or silently bundle another browser copy.

A clean `0.2.0-alpha.8` rebuild of both that release candidate and the
unchanged `0.2.0-alpha.7` tag with the lockfile-selected Node/Vite/Rolldown
toolchain produced 734,688 raw and 194,970 level-9-gzip application JavaScript
bytes. The raw application ceiling therefore moves from 725,000 to 750,000
bytes; the gzip ceiling remains 200,000. The same-source tagged comparison
produced the same 734,688-byte output, so this recalibration is build-output
headroom rather than reference-extension code being added to the React
application.

The final `0.2.0` gate measured:

- browser-package JavaScript: 848,842 bytes;
- browser declarations: 225,614 bytes;
- reference Highlight JavaScript: 8,088 bytes;
- reference Highlight declarations: 7,880 bytes;
- generated Wasm: 1,224,760 bytes;
- generated Wasm JavaScript glue: 46,732 bytes;
- reference-application JavaScript: 734,680 raw and 194,962 gzip bytes;
- reference-application Wasm: 1,224,760 raw and 362,048 gzip bytes;
- packed browser package: 210,754 bytes;
- packed reference Highlight package: 9,435 bytes; and
- packed Wasm package: 428,471 bytes.

No final-release ceiling was widened.

The `0.3.0-alpha.2` typed-formatting checkpoint recalibrates only the packed
Wasm tarball ceiling from 450,000 to 455,000 bytes. Its clean deterministic
build measured:

- generated Wasm: 1,310,315 bytes;
- reference-application Wasm gzip: 384,753 bytes; and
- packed Wasm package: 451,381 bytes.

The raw and gzip Wasm ceilings remain unchanged. The 1,381-byte overflow over
the prior packed ceiling is attributable to the reviewed property-aware action,
validation, and exact replay paths now linked into the browser engine; package
contents and deterministic two-build checks remain unchanged.

The `0.3.0-alpha.3` checkpoint recalibrates the browser, declaration, Wasm,
demo, and Wasm-tarball ceilings for the reviewed ABI 4 bridge: Profile Bootstrap
V2, typed descriptor/projection getters, strict typed action/intent JSON,
explicit V3 profile factories, browser property validation,
`executeIntentJson()`, and Session V3 IndexedDB/autosave. Its passing actual /
ceiling measurements are:

- browser-package JavaScript: 905,441 / 910,000 bytes;
- browser declarations: 235,040 / 245,000 bytes;
- reference Highlight JavaScript: 8,088 / 12,000 bytes;
- reference Highlight declarations: 7,880 / 12,000 bytes;
- generated Wasm: 1,559,138 / 1,600,000 bytes;
- generated Wasm JavaScript glue: 51,502 / 100,000 bytes;
- reference-application JavaScript: 766,787 / 775,000 raw bytes and
  202,015 / 210,000 gzip bytes;
- reference-application Wasm: 1,559,138 / 1,600,000 raw bytes and
  433,691 / 450,000 gzip bytes;
- packed browser package: 221,799 / 225,000 bytes;
- packed reference Highlight package: 9,529 / 20,000 bytes; and
- packed Wasm package: 502,756 / 520,000 bytes.

The packages remain unpublished. These are local deterministic-build and
isolated-tarball gates, not registry size claims. Historical `0.2.0` and
alpha.2 measurements above remain the results for those checkpoints.

This includes the profile-aware projection path, descriptor-only bounded array
admission, and brand-checked native Event-family, Selection,
`AbstractRange`/`Range`/`StaticRange`, ClipboardEvent, and DataTransfer
boundaries. The gzip application, declaration, Wasm, glue, and package ceilings
were not raised. The new raw ceilings are explicit headroom for reviewed
semantic and browser-security code, not a code-splitting or file-enumeration
escape.

The `0.3.0-alpha.4` checkpoint recalibrates only the artifacts that now carry
the reviewed closed `safeLinkV1` policy, the additive Highlight + Link reference
profile, and the React-owned typed Link form. Its final clean-build actual /
ceiling measurements are:

- browser-package JavaScript: 931,778 / 950,000 bytes;
- browser declarations: 240,208 / 245,000 bytes;
- Highlight + Link reference JavaScript: 25,391 / 28,000 bytes;
- Highlight + Link reference declarations: 21,764 / 24,000 bytes;
- generated Wasm: 1,558,739 / 1,600,000 bytes;
- generated Wasm JavaScript glue: 51,502 / 100,000 bytes;
- reference-application JavaScript: 783,144 / 800,000 raw bytes and
  206,251 / 210,000 gzip bytes;
- reference-application Wasm: 1,558,739 / 1,600,000 raw bytes and
  433,449 / 450,000 gzip bytes;
- packed browser package: 228,658 / 235,000 bytes;
- packed Highlight + Link reference package: 14,624 / 20,000 bytes; and
- packed Wasm package: 502,604 / 520,000 bytes.

The browser JavaScript, reference JavaScript/declaration, application raw
JavaScript, and browser-tarball ceilings move from their alpha.3 values. The
browser declaration, gzip, Wasm, glue, reference-tarball, and Wasm-tarball
ceilings remain unchanged. Alpha.4 changes neither Wasm ABI 4 nor a durable
format; the small Wasm-size movement is deterministic release-string and
link-layout variation rather than a new transport surface.

The `0.3.0-alpha.5` checkpoint keeps every alpha.4 ceiling. Its final clean,
reproducible build and lifecycle-disabled package gate measured:

- browser-package JavaScript: 931,778 / 950,000 bytes;
- browser declarations: 240,208 / 245,000 bytes;
- Highlight + Link reference JavaScript: 25,391 / 28,000 bytes;
- Highlight + Link reference declarations: 21,764 / 24,000 bytes;
- generated Wasm: 1,568,465 / 1,600,000 bytes;
- generated Wasm JavaScript glue: 51,502 / 100,000 bytes;
- reference-application JavaScript: 783,144 / 800,000 raw bytes and
  206,251 / 210,000 gzip bytes;
- reference-application Wasm: 1,568,465 / 1,600,000 raw bytes and
  436,851 / 450,000 gzip bytes;
- packed browser package: 228,964 / 235,000 bytes;
- packed Highlight + Link reference package: 14,747 / 20,000 bytes; and
- packed Wasm package: 506,509 / 520,000 bytes.

Executable-code growth is confined to the reviewed Rust property-preserving
structural operation and action paths; package tarball deltas also include the
alpha.5 version and documentation updates. Alpha.5 adds no browser module, Wasm
ABI signature, durable-format generation, or package file class; all three
package tarballs still pass isolated import, type-check, production-bundle, and
real-Chromium initialization from local artifacts.

The `0.3.0-alpha.6` checkpoint also keeps every alpha.5 ceiling. Its final
clean, reproducible build and lifecycle-disabled package gate measured:

- browser-package JavaScript: 931,778 / 950,000 bytes;
- browser declarations: 240,208 / 245,000 bytes;
- Highlight + Link reference JavaScript: 25,391 / 28,000 bytes;
- Highlight + Link reference declarations: 21,764 / 24,000 bytes;
- generated Wasm: 1,574,285 / 1,600,000 bytes;
- generated Wasm JavaScript glue: 51,502 / 100,000 bytes;
- reference-application JavaScript: 783,144 / 800,000 raw bytes and
  206,253 / 210,000 gzip bytes;
- reference-application Wasm: 1,574,285 / 1,600,000 raw bytes and
  438,793 / 450,000 gzip bytes;
- packed browser package: 229,147 / 235,000 bytes;
- packed Highlight + Link reference package: 14,839 / 20,000 bytes; and
- packed Wasm package: 508,441 / 520,000 bytes.

The measured executable growth is confined to the reviewed Rust
cross-paragraph property replacement and its exact history path. Documentation
and release-version changes account for the remaining tarball movement.
Alpha.6 adds no browser module, Wasm ABI signature, schema-fingerprint input,
durable-format generation, or package file class. The clean reference consumer
still initializes both the legacy Highlight profile and the combined typed
Highlight + Link profile from local tarballs in Chromium.

The `0.3.0-alpha.7` checkpoint recalibrates only artifacts that carry the new
ABI-5 descriptor correlation and browser-owned native form runtime. Its final
clean-build and isolated-package measurements are:

- browser-package JavaScript: 996,053 / 1,011,000 bytes;
- browser declarations: 249,799 / 254,000 bytes;
- Highlight + Link reference JavaScript: 26,543 / 28,000 bytes;
- Highlight + Link reference declarations: 21,792 / 24,000 bytes;
- generated Wasm: 1,586,629 / 1,600,000 bytes;
- generated Wasm JavaScript glue: 52,572 / 100,000 bytes;
- reference-application JavaScript: 807,402 / 822,000 raw bytes and
  211,828 / 216,000 level-9-gzip bytes;
- reference-application Wasm: 1,586,629 / 1,600,000 raw bytes and
  442,976 / 450,000 level-9-gzip bytes;
- packed browser package: 242,668 / 248,000 bytes;
- packed Highlight + Link reference package: 15,259 / 20,000 bytes; and
- packed Wasm package: 513,256 / 520,000 bytes.

The widened browser JavaScript/declaration and browser-tarball ceilings account
for strict typed-form admission, canonical DOM/focus ownership, bounded JSON
construction, and ABI-5 descriptor validation. The application ceilings move
only enough to carry that framework-neutral runtime in the eager demo bundle.
Reference-package, Wasm, glue, and Wasm-tarball ceilings remain unchanged; no
file class, code-splitting exemption, or package-content escape was added.

The `0.3.0-alpha.8` checkpoint keeps every alpha.7 ceiling. Its final clean,
reproducible build and lifecycle-disabled package gate measured:

- browser-package JavaScript: 1,009,591 / 1,011,000 bytes;
- browser declarations: 251,131 / 254,000 bytes;
- Highlight + Link reference JavaScript: 26,543 / 28,000 bytes;
- Highlight + Link reference declarations: 21,792 / 24,000 bytes;
- generated Wasm: 1,598,400 / 1,600,000 bytes;
- generated Wasm JavaScript glue: 52,572 / 100,000 bytes;
- reference-application JavaScript: 812,611 / 822,000 raw bytes and
  213,143 / 216,000 level-9-gzip bytes;
- reference-application Wasm: 1,598,400 / 1,600,000 raw bytes and
  447,834 / 450,000 level-9-gzip bytes;
- packed browser package: 246,169 / 248,000 bytes;
- packed Highlight + Link reference package: 15,549 / 20,000 bytes; and
- packed Wasm package: 517,938 / 520,000 bytes.

The measured growth is the reviewed exact property-state encoder, compile-time
per-set and collective state-batch admission proofs, Wasm state-value transport
coverage, and strict browser hydration/draft lifecycle. Alpha.8 adds no Wasm
method or ABI signature, durable record field, replay operation, package file
class, or size-budget increase. The narrow remaining Wasm, browser, and packed
package headroom is intentional evidence that the next executable feature must
include an explicit size review rather than silently widening a ceiling.

The `0.3.0-alpha.9` checkpoint recalibrates only the emitted reference-package
JavaScript and declaration ceilings. The package now carries the additive
Showcase bootstrap, identities, Document-V2 helpers, six-format renderer, and
eight-control toolbar while preserving its Highlight and Formatting surfaces.
Its clean-build measurements are:

- browser-package JavaScript: 1,009,591 / 1,011,000 bytes;
- browser declarations: 251,131 / 254,000 bytes;
- reference Showcase JavaScript: 42,368 / 45,000 bytes;
- reference Showcase declarations: 35,149 / 39,000 bytes;
- generated Wasm: 1,598,400 / 1,600,000 bytes;
- generated Wasm JavaScript glue: 52,572 / 100,000 bytes;
- reference-application JavaScript: 819,688 / 822,000 raw bytes and
  214,255 / 216,000 level-9-gzip bytes;
- reference-application Wasm: 1,598,400 / 1,600,000 raw bytes and
  447,831 / 450,000 level-9-gzip bytes;
- packed browser package: 246,370 / 248,000 bytes;
- packed reference Showcase package: 19,537 / 20,000 bytes; and
- packed Wasm package: 518,294 / 520,000 bytes.

The reference growth is declarative profile, fixture, and presentation code,
not a new editor runtime or copied browser module. Browser, application, Wasm,
glue, and every tarball ceiling remain unchanged. The narrow packed-reference
headroom is intentional and makes another reference feature require a fresh
artifact review.

The `0.3.0-alpha.10` checkpoint recalibrates only the raw Wasm and level-9-gzip
Wasm ceilings for the reviewed clear-inline-formatting core and browser path.
Its clean-build measurements are:

- generated Wasm: 1,607,767 / 1,610,000 bytes; and
- reference-application Wasm: 1,607,767 / 1,610,000 raw bytes and
  450,614 / 452,000 level-9-gzip bytes;
- packed browser package: 246,959 / 248,000 bytes;
- packed reference Showcase package: 19,763 / 20,000 bytes; and
- packed Wasm package: 521,224 / 522,000 bytes.

The generated and reference-application raw Wasm ceilings move from 1,600,000
to 1,610,000 bytes, and the reference-application gzip ceiling moves from
450,000 to 452,000 bytes. The Wasm tarball ceiling moves narrowly from 520,000
to 522,000 bytes after the reproducible clean package measured 521,224 bytes;
the remaining 776 bytes are reviewable headroom rather than a package-content
escape. Every JavaScript, declaration, glue, browser-tarball, and
reference-tarball ceiling remains unchanged.

The `0.3.0-alpha.11` checkpoint recalibrates only the browser JavaScript and
declaration ceilings and the eager reference application's JavaScript ceilings
for the reviewed declarative keyboard-shortcut compiler and routing path. Its
clean-build measurements are:

- browser-package JavaScript: 1,035,492 / 1,040,000 bytes;
- browser declarations: 259,950 / 264,000 bytes;
- reference Showcase JavaScript: 43,987 / 45,000 bytes;
- reference Showcase declarations: 35,556 / 39,000 bytes;
- generated Wasm: 1,607,767 / 1,610,000 bytes;
- generated Wasm JavaScript glue: 52,572 / 100,000 bytes;
- reference-application JavaScript: 830,606 / 835,000 raw bytes and
  217,848 / 220,000 level-9-gzip bytes;
- reference-application Wasm: 1,607,767 / 1,610,000 raw bytes and
  450,655 / 452,000 level-9-gzip bytes;
- packed browser package: 255,252 / 260,000 bytes;
- packed reference Showcase package: 20,724 / 22,000 bytes; and
- packed Wasm package: 521,386 / 522,000 bytes.

The emitted browser growth is the bounded manifest copier, exact
profile-to-command compiler, chord indexes, keyboard routing, and
toolbar-derived `aria-keyshortcuts` presentation. The application carries the
same runtime plus the Showcase declarations. The browser tarball ceiling moves
from 248,000 to 260,000 bytes for the two reviewed browser modules and expanded
contract documentation. The reference tarball ceiling moves from 20,000 to
22,000 bytes for its declarative Showcase manifest and documentation. Rust,
generated Wasm, Wasm glue, reference emitted-code, and Wasm-tarball ceilings
remain unchanged. No code-splitting exemption, package-content escape,
callback registry, or browser-owned semantic command was added.

The `0.3.0-alpha.12` checkpoint recalibrates only the artifacts that carry the
closed RGB24 renderer/native-field presentation and the separate Color
Showcase profile. Its final clean-build and lifecycle-disabled package
measurements are:

- browser-package JavaScript: 1,051,010 / 1,060,000 bytes;
- browser declarations: 263,925 / 264,000 bytes;
- reference Color Showcase JavaScript: 61,211 / 65,000 bytes;
- reference Color Showcase declarations: 51,144 / 55,000 bytes;
- generated Wasm: 1,607,767 / 1,610,000 bytes;
- generated Wasm JavaScript glue: 52,572 / 100,000 bytes;
- reference-application JavaScript: 841,764 / 850,000 raw bytes and
  220,305 / 225,000 level-9-gzip bytes;
- reference-application Wasm: 1,607,767 / 1,610,000 raw bytes and
  450,651 / 452,000 level-9-gzip bytes;
- packed browser package: 259,230 / 270,000 bytes;
- packed reference Color Showcase package: 26,263 / 28,000 bytes; and
- packed Wasm package: 521,510 / 522,000 bytes.

The browser JavaScript and application ceilings move only for the reviewed
`safeTextColorV1` canonical-attribute path, exact RGB24 form conversion and
hydration, and composition/clipboard admission. Reference code, declarations,
and tarball ceilings move for the additive frozen Color Showcase profile,
fixtures, typed-input helpers, and presentation manifests. The browser tarball
ceiling includes the expanded contract documentation. Wasm, glue, Wasm gzip,
Wasm tarball, and browser-declaration ceilings remain unchanged; no Rust or
Wasm executable feature, file-class exemption, code-splitting escape, or
arbitrary CSS surface was added.

The `0.3.0-alpha.13` checkpoint recalibrates only the artifacts that carry the
reviewed exhaustive integer-token renderer, native integer-select form, frozen
Size Showcase profile/fixtures, and eleven-control/eight-recipe demo. Its
clean-build actual / ceiling measurements are:

- browser-package JavaScript: 1,076,764 / 1,085,000 bytes;
- browser declarations: 270,320 / 276,000 bytes;
- reference Size Showcase JavaScript: 77,808 / 82,000 bytes;
- reference Size Showcase declarations: 67,167 / 72,000 bytes;
- generated Wasm: 1,607,767 / 1,610,000 bytes;
- generated Wasm JavaScript glue: 52,572 / 100,000 bytes;
- reference-application JavaScript: 857,056 / 865,000 raw bytes and
  223,236 / 225,000 level-9-gzip bytes;
- reference-application Wasm: 1,607,767 / 1,610,000 raw bytes and
  450,656 / 452,000 level-9-gzip bytes;
- packed browser package: 264,496 / 270,000 bytes;
- packed reference Size Showcase package: 32,042 / 35,000 bytes; and
- packed Wasm package: 521,662 / 525,000 bytes.

Browser JavaScript/declaration ceilings move for the closed renderer-policy,
DOM inverse-admission, form-validation, and native-select modules. Reference
JavaScript/declaration and tarball ceilings move for the additive profile,
documents, typed input helpers, and presentation manifests. The eager demo raw
JavaScript ceiling moves only enough to carry those reviewed features. The
browser tarball ceiling remains unchanged; its existing headroom covers the
expanded documentation. Raw/gzip Wasm and glue ceilings remain unchanged
because alpha.13 adds no Rust production or generated Wasm feature. The Wasm
tarball ceiling moves narrowly for release metadata/documentation headroom,
not executable growth. No file-class exemption, code-splitting escape,
arbitrary attribute/CSS mapping, custom select, or callback registry was added.

These are regression ceilings, not claims that every consumer downloads every
unbundled browser module. They include measured headroom for the supported
content-egress boundary without hiding growth by raising the bundler warning.
Gzip measurements use Node's level-9 gzip implementation and are reproducible
comparisons, not exact transfer-size promises for every CDN.

The browser build minifies each emitted ESM module with the pinned Rolldown
toolchain and keeps function and class names. Shipped declarations retain their
signatures. The package entry points and core editor, clipboard, HTML host,
autosave, and command interfaces retain their editor hover documentation.
Supporting declarations ship without comments. The source retains the complete
API documentation.

The three packed-tarball ceilings run inside `npm run smoke:packages`, after
explicit browser/reference builds and the two-build Wasm package check and
before isolated installation. Packing disables lifecycle hooks so ambient npm
configuration cannot turn those prerequisites into a stale-artifact pass.

Native release builds keep optimization level 3 and one code-generation unit
without LTO. Shipped Wasm instead uses the dedicated `wasm-release` profile:
maximum size optimization (`opt-level = "z"`), fat LTO, one code-generation unit, aborting panics, and
stripped symbols. The pinned package pipeline also removes Wasm name and
producer sections and uses exact `rolldown 1.2.7` to deterministically minify
generated JavaScript glue while retaining its declaration link. The build
shares the generated string-result and handle lifecycle implementations before
minification. Wasm export signatures and the checked-in declarations stay
identical. Package checks rebuild twice and compare complete hashes. On supported POSIX build hosts,
canonical source-path remapping plus exact logical/physical build-root checks
and common user-home pattern checks prevent host-specific workspace,
Cargo-home, or target prefixes from entering the module. Canonical relative
paths such as `cargo/registry/...` remain intentionally available for useful
panic locations. This reviewed recipe preserves the native throughput policy.
It kept ABI 3 within the historical `0.2.0` ceilings, ABI 4 within the alpha.6
ceilings, and ABI 5 within the current alpha.13 ceilings listed above.

The production React example opens the fixed Text Size Showcase profile. Its
build folds away experimental heading and list paths and compacts static
internal exception messages. The SDK and the separate experimental demos
retain those paths and diagnostics. The bundled HTML entity lookup table is
compressed as data and restored losslessly before the editor initializes.

The current React example deliberately initializes the editor eagerly and
disables Vite's module-preload polyfill because its production build emits one
JavaScript chunk and no preload links. The gate totals every emitted JavaScript
chunk, so future code splitting cannot evade either the raw or gzip ceiling.
The eager chunk can exceed Vite's generic 500 kB warning while still passing
the explicit product budgets; the gate does not suppress or relabel that
warning as an error.

## Integrated candidate workloads and headroom

The December 4 candidate `f715175d97f20d5fa1048f8303c7199215038d81`
passed all ten existing default build size ceilings. The reference application's
JavaScript was 223,636 gzip bytes against a 225,000-byte ceiling, leaving
1,364 bytes of headroom. The installed local and shared SDK runtime downloads
measured 2,032,479 and 3,887,498 gzip bytes respectively for each Wasm binary
and its JavaScript glue at gzip level 9.

The hosted installed-input run measured typing, paste and Undo with Chromium,
Firefox and WebKit. The largest paragraph fixture had 131 top-level blocks,
and the largest table fixture had 2,401 cells. The highest measured p95 paste
times across the three engines were 10 ms for the paragraph fixture and 67 ms
for the table fixture.

Desktop Chrome completed 9,604 editing cycles in 30 minutes on the installed
local editor. The 31 samples recorded peaks of 4.50 MiB of Wasm linear memory
and 6.61 MiB of used JavaScript heap after explicit garbage collection. The
report retains the closing sample and the late-session renderer RSS
observations.

The macOS portable restore rehearsal replayed 129 retained WAL files. The
relay reached its listening state in 60.7 ms, and the writer reattached
5.59 seconds after capture began. The saturated fixture had zero active
record and continuation-file headroom before recovery. The room recovery
measurements use four peers and the same 9,441,668-byte raster across
Chromium, Firefox and WebKit. The report preserves the Linux samples and
the macOS rerun with corrected fixture response framing.

The workload sizes describe the fixtures. Supported production workloads
and approval of V1 performance budgets remain open.
[Measured workloads, source hashes and budget results](qualification/2026-12-04-integrated-performance-workloads.json)

## Rich editor demo latency sample

With the paired rich runtime built, run
`npx playwright test -c experiments/rich-browser/playwright.config.mjs demo-latency.spec.mjs`.
The browser report records cold page readiness, 25 warm calls each for text
insertion, Undo and Redo, and 25 synthetic plain-text pastes on the same demo
document. The retained matrix names the browser engines, host CPU and OS,
document digest, byte length and top-level block count. It records the source
digest and checks the Wasm binary and glue loaded by all three browsers
against the generated runtime. The command samples measure dispatch and
synchronous rendering. Use these measurements as a scoped baseline when
selecting broader V1 latency budgets. The [November 23 matrix](archive/qualification/2026-11-23-rich-demo-latency-provenance.json)
retains a clean-source sample on Apple M1 Pro across Chromium, Firefox and
WebKit.

The installed editor browser matrix also records two wall-clock samples for
its two-peer task, table, code, and raster fixture. Offline replay starts when
the paused peer reconnects and ends when both documents agree and the other
peer renders the uploaded image. Relay restart starts when the stopped relay
is relaunched and ends when both peers are ready and agree. Each sample names
the browser version and host architecture. Both include test-runner polling.

The four-peer case uses separate browser contexts and IndexedDB databases.
Initial convergence starts before navigation. Offline reopen covers navigation
through exact IndexedDB checkpoint and writer-identity verification, with the
saved checkpoint size recorded separately from the image size. Offline replay starts when the
reopened writer connects and ends when all four native documents agree and
render the offline raster. The restart measurement includes bringing the
local relay back online and waiting for all four peers to reconnect and agree.
The test verifies exact offline recovery and selective Undo and Redo after
restart, with the other three writers’ edits preserved.
The installed editor qualification verifies the timing attachments for both
same-engine and mixed-engine recovery in all three browser projects.
The raster commit total includes asset admission and insertion, the durable
journal flush, and the subsequent checkpoint and Undo depth reads. The replay
total includes reconnect and upload through Ready, document convergence,
rendered raster dimensions and hash verification, and caption checks. The
report records each phase from the same clock as its total.
The release coverage review applies the raster commit, offline replay and relay
restart budgets to each of those six samples on the reference hardware, with
the desktop limits on Apple M1 Pro and the hosted limits on the Linux runner.
`--require-hosted` requires the approved Linux runner. The functional browser
matrix retains the full report for review, including samples over budget.

For engineering measurements on the hosted reference runner, dispatch the
`editor-four-peer-performance` profile. It installs the exact candidate SDK,
uses the inventoried release relay, and runs just the two timed cases in each
of the three pinned browser projects. Review the downloaded receipt with
`node scripts/check-candidate-coverage.mjs --require-hosted <result.json>`.
The focused report retains all six samples, including any that exceed a
budget. Release qualification requires the full `editor-browser-matrix`.

On an Apple M1 Pro, a focused run and the complete network matrix each
exercised four peers in Chromium 151.0.7922.34, Firefox 153.0 and WebKit 26.5.
Across the six samples, initial convergence took 0.67–2.54 seconds, offline
replay took 0.21–1.22 seconds, and relay restart took 0.18–0.62 seconds. The
figures include browser and test-runner waits and describe this one room and
workload.

The four-peer workload now uses a deterministic 2,048 × 1,536 PNG encoded in
9,441,668 bytes. The offline writer inserts the image and flushes IndexedDB,
then reopens the exact checkpoint and verifies the rendered image hash. All
four peers verify dimensions and encoded bytes after replay and selective Redo.
After the relay process restarts, an authenticated read checks the same hash
directly against the persisted relay copy.

A focused Apple M1 Pro run in Chromium 151.0.7922.34, Firefox 153.0 and WebKit
26.5 measured 62–170 ms from local image admission through the IndexedDB flush.
Offline replay with four peers took 0.74–1.69 seconds, including native document
convergence, browser rendering and the image hash checks. Relay restart through
document convergence took 0.19–0.48 seconds. These are observed times for one
four-peer room and one encoded PNG.

### Exact local raster file boundary

The opt-in raster file timing uses the existing 2,048 × 1,705 PNG encoded in
exactly 10,485,760 bytes. It measures the file input's change event through the
committed image figure appearing in the editor. The asset store completes its
IndexedDB transaction before the editor publishes the image reference. A second
timer measures browser navigation through the image load event after saving
and reopening the same session. Digest, checkpoint and refusal checks run
outside both timings. The one-byte-larger valid PNG still has to be refused
with identical asset records and checkpoint bytes.

```sh
BREDITOR_EDITOR_CONSUMER=/path/to/verified-installed-consumer \
BREDITOR_RASTER_FILE_TIMING=1 \
  PLAYWRIGHT_JSON_OUTPUT_FILE=target/installed-raster-file-timing.json \
  node node_modules/@playwright/test/cli.js test \
    -c experiments/editor-browser-raster-boundary/playwright.config.mjs \
    --workers=1 --repeat-each=3 --reporter=line,json
```

Each trial uses a fresh browser context. The timing attachment records the
installed resources, Wasm digest, browser version, host and exact raster
dimensions. On Apple M1 Pro with the exact `9439d340` SDK, the three trials per
browser measured change-to-commit times of 90.4–92.4 ms in Chromium,
108–167 ms in Firefox and 88–142 ms in WebKit. The same respective
navigation-to-image-load ranges were 160–164.2, 321–362 and 137–165 ms. Each
trial verified byte-exact reopen and the one-byte refusal.
[Exact raster file timing and provenance](archive/qualification/2026-12-05-installed-exact-raster-file-timing.json)

## Native relay cold-start reference check

On macOS with an Apple M1 Pro, build the exact candidate SDK distribution and
the native relay fixture in release mode. Run the check from the clean candidate
checkout.

```sh
CARGO_TARGET_DIR="$PWD/target/relay-cold-start" \
  cargo build --manifest-path experiments/relay/Cargo.toml --locked --offline \
    --release --features server --example relay_segment_functional
node scripts/check-writable-relay-segment.mjs \
  "$PWD/target/relay-cold-start/release/examples/relay_segment_functional" \
  --measure-portable-cold-start
```

The release-candidate tier runs the Linux check in `portable-relay-recovery`.
To run it on its own, dispatch **Candidate qualification** with that profile,
architecture `x64`, and no shard. The final
`portable-relay-cold-start` stage runs the same check on the named four-vCPU
GitHub-hosted reference runner. It uses the release relay fixture and paired
SDK built by earlier stages. Authenticate the downloaded `result.json` with
`node scripts/check-candidate-coverage.mjs --require-hosted <result.json>`.

The check launches a fresh native relay process for each of the source and
clean-installed SDK runs. Both must have exactly 129 WAL files and announce
listening within 250 ms of the timing wrapper's launch. The meter reads and
hashes each WAL before launch, so filesystem caches may be warm. A separate
authenticated reconnect verifies exact native histories and receipts without
document or comment submissions. Linux uses GNU time to record peak RSS in
KiB and converts it to bytes for the report. macOS records peak RSS in bytes.

`target/qualified-portable-cold-start.json` records the reference hardware,
both raw samples, and the budget result. The command exits unsuccessfully if
either sample fails. Use `--observe-portable-cold-start` for diagnostics on
different macOS or Linux hardware or with a debug build. That mode writes
`target/observed-portable-cold-start.json`.

## Installed relay presence at 64 live peers

The opt-in presence recorder exercises the documented
[64 live presence peers per relay room](SUPPORTED_LIMITS.md#peers).
It starts one disposable loopback relay and uses 64 separate authenticated
writer identities with the installed headless SDK. The clients open in batches
of eight. Each client must resolve the other 63 exact carets before four
representative writers move their selections one at a time. The recorder
checks every delivery against the new selection and the previous sequence of
the same peer session.

With the independent SDK receipt from `node scripts/check-editor-package.mjs`
and a trusted local native relay executable, run this on Node 22.

```sh
node scripts/record-installed-presence-capacity.mjs \
  --relay target/relay-native/release/breditor-collab-relay
```

The report defaults to `target/installed-presence-capacity.json` and records
the relay executable, installed archives, shared Wasm and host identity. It
separately measures writer registration, authenticated connection readiness,
full roster convergence, local selection, recipient delivery and disconnect
cleanup. The final observer stays connected and checks that remote presence
frames have been cleared. The presence traffic leaves the native document and
Undo/Redo depths intact. These timings describe the headless SDK on loopback
with one fixed room and set no product or performance budget.

The Apple M1 Pro run opened all 64 owners. The complete roster converged in
1.46 seconds, and all 252 measured selection deliveries reached their exact
recipients. Delivery p95 was 140.70 ms. The surviving observer released every
remote presence entry. The document and Undo/Redo state stayed exact.
[Presence at capacity measurement](archive/qualification/2026-12-05-installed-presence-at-capacity.json)

With `--reconnect`, the same fixture deliberately disconnects one writer
while the other 63 stay connected. The writer makes two offline edits and
undoes the second, then reconnects using the same authenticated identity.
All surviving observers must keep their presence sessions and receive the
returning writer's new presence session and caret. The relay must acknowledge
the offline edit, and all 64 editors must converge on the exact document.
The writer exercises its preexisting Redo and Undo after reconnect, with
native document bytes checked at every peer.

On the Apple M1 Pro, the Node 22 headless SDK from `9439d340` ran against the
local macOS relay built at `73d5e59e`. The previous presence session cleared
from all 63 observers in 43.8 ms. From the reconnect call, the authenticated
connection returned in 76.5 ms, the edit received its durable relay receipt
in 1.42 seconds, and all 63 peers observed the exact document and replacement
presence within 2.67 seconds. All observers retained their sessions and
their empty local Undo/Redo histories. This single loopback observation
carries zero hosted qualification stage credit and sets no new budget.
[Reconnect at presence capacity measurement](archive/qualification/2026-12-05-installed-presence-capacity-reconnect.json)

Add `--reconnect` to the command above to run the additional case. It records
`target/installed-presence-capacity-reconnect.json` by default.

## Installed local input latency

Build the independent installed consumer with
`node scripts/check-editor-package.mjs`, then run
`node scripts/record-installed-input-latency.mjs`. The Chrome sample records
20 repetitions each of a trusted typed key, a 1,000-byte plain-text paste
event, and keyboard Undo for each. The timer starts at the browser input event
and ends when the matching text mutation is observable. The probe verifies the
native edit and exact canonical document JSON after each Undo outside the
timed interval. It hashes the browser's HTML, JavaScript and Wasm responses
and checks them against the installed production bundle. The paste uses
fixture clipboard data and the display refresh is outside the measurement.

On the Apple M1 Pro with Chrome 158.0.8127.37, the 19-block, 9,487-byte
document reached 2.5 ms p95 for typing and 2.7 ms for paste. The 131-block,
56,219-byte document reached 5.8 ms for typing and 6.1 ms for paste. The
initial installed fixture reached ready in 383 ms. This is one workstation
sample under its ordinary workload. It supplies an installed fixture baseline
for the supported size and latency review.
[Source, archive hashes and measured results](archive/qualification/2026-11-24-installed-chrome-local-input-latency.json)

Run `node scripts/record-installed-input-latency.mjs --tables` to measure
typing, paste, and Undo in 64-, 256-, 1,024- and 2,401-cell tables. The command needs
desktop Chrome and Playwright Firefox and WebKit. Each engine records 12
samples per action at each size and verifies exact native Undo and matching
document bytes across engines. It saves the browser and host details, canonical
document hashes, and installed bundle provenance to
`target/installed-table-input-latency.json`. The measured sizes are workload
points for comparison across candidates and machines. In the seeded fixture,
49 × 49 cells used 9,886 of the default document budget of 10,000 property
values. After timing, the workload checks that the editor rejects a column that
would exceed the budget and keeps the original table and checkpoint. It also
checks that opening a 50 × 50 table leaves the host intact and that the last
valid checkpoint reopens there with its Redo and Undo history.

The table workload also checks admission with a separate 54 × 45 fixture
that uses all 10,000 property values. After the timing samples it verifies
typing and exact Undo/Redo at the boundary. Adding one ordinary paragraph
must fail atomically, both as an edit and when opening the resulting document.
Run only this admission check against the same installed consumer with

```sh
BREDITOR_INPUT_LATENCY_WORKLOAD=tables BREDITOR_INPUT_LATENCY_CANDIDATE=1 \
  node node_modules/@playwright/test/cli.js test \
    -c experiments/editor-browser-latency/playwright.config.mjs table-budget.spec.mjs
```

To time the exact 54 × 45 fixture, select the `table-boundary` workload in the
same harness. It verifies all 10,000 property values in the admitted document
before recording one warmup and 12 samples for typing, paste, and each Undo.
The exact document is verified after every Undo. The opt-in run records only
this fixture and keeps its own Playwright report.

```sh
BREDITOR_INPUT_LATENCY_WORKLOAD=table-boundary BREDITOR_INPUT_LATENCY_CANDIDATE=1 \
  PLAYWRIGHT_JSON_OUTPUT_FILE=target/installed-table-boundary-input-playwright.json \
  node node_modules/@playwright/test/cli.js test \
    -c experiments/editor-browser-latency/playwright.config.mjs input.spec.mjs \
    --workers=1 --reporter=line,json
```

The exact table measured 929,113 canonical document bytes on the installed
`f715175` SDK. On the Apple M1 Pro, typing and typing Undo measured 24.2 ms
and 22.8 ms p95 in Chromium 151, 61 ms and 68 ms in Firefox 153, and 22 ms and
29 ms in WebKit 26.5. Paste and paste Undo samples are retained with the
archive and resource hashes. The timings describe this host and workload.
[Exact table input observation](archive/qualification/2026-12-05-installed-exact-table-input-latency.json)

Run `node scripts/verify-candidate.mjs --installed-input-performance` to
measure four workloads with locked Playwright Chromium, Firefox and WebKit
from fresh SDK archives. They cover paragraph documents, tables up to 2,401
cells, the 54 × 45 table at exactly 10,000 property values, and the
2,048-paragraph document at exactly 8 MiB of UTF-8 text. The qualification
retains `target/installed-input-performance.json` and a Playwright report
for each workload. The verifier checks fixture dimensions and document hashes
across engines and ties browser-loaded bytes to the installed SDK receipts.
On reference hardware, the installed input and generation profiles enforce
their approved ceilings during collection and retained evidence review. Other
hosts can collect diagnostic measurements. Hosted evidence review requires
the named four-vCPU runner class for these profiles.

On `269609cd`, all four workloads passed in Chromium 151.0.7922.34,
Firefox 153.0 and WebKit 26.5 on a four-vCPU Intel Xeon 6975P-C Linux runner.
Across the three engines, the highest p95 for typing, paste and their Undo
actions was 11 ms for the paragraph workloads, 58 ms at the exact table
boundary and 195 ms at the 8 MiB text boundary. At 1,024 cells, typing and
typing Undo p95 reached at most 18.7 ms in Chromium, 28 ms in Firefox and
23 ms in WebKit. Final candidate qualification against the approved V1
budgets remains open.
[Authenticated hosted run 49331406214](https://github.com/s9rg/breditor/actions/runs/49331406214)

At `538869cf`, an installed Chromium edit and Undo in the 1,024-cell table
skipped 8,252 calls to update selection and editing markers and restored the
same canonical document. On the Apple M1 Pro, the paired typing p95 went from
45.4 to 42.4 ms in Chromium and from 77 to 70 ms in WebKit. A Firefox repeat
in reverse build order measured 122 to 121 ms for typing and 187 to 147 ms for
paste Undo. Firefox timings at smaller table sizes were mixed. Both builds
used the same browser versions, Wasm and canonical input documents.

### Aggregate document text boundary

The `document-envelope` workload opens 2,048 wrapped paragraphs with 4,096
text bytes each, totaling the 8 MiB document text limit. Typing replaces one
ASCII byte and the fixture paste replaces 1,000 ASCII bytes. Each edit keeps
the text size fixed and each Undo must restore the exact full document. The
run records one warmup and three samples per action on each pinned browser.

```sh
BREDITOR_INPUT_LATENCY_WORKLOAD=document-envelope BREDITOR_INPUT_LATENCY_CANDIDATE=1 \
  PLAYWRIGHT_JSON_OUTPUT_FILE=target/installed-document-envelope-input-playwright.json \
  node node_modules/@playwright/test/cli.js test \
    -c experiments/editor-browser-latency/playwright.config.mjs input.spec.mjs \
    --workers=1 --reporter=line,json
```

On the authenticated `f715175` SDK and Apple M1 Pro, opening the 8,727,792-byte
canonical document took 118.7 ms in Chromium 151, 450 ms in Firefox 153, and
117 ms in WebKit 26.5. The highest observed typing and typing Undo samples
were 51.1 ms and 58.4 ms in Chromium, 232 ms and 258 ms in Firefox, and 57 ms
and 73 ms in WebKit. All three recorded the same document hash and retained
one Redo entry at the end. These are observations for one host and fixture.
[Aggregate text boundary observation](archive/qualification/2026-12-05-installed-document-envelope-input-latency.json)

On the same Firefox host and 8 MiB fixture, the local view-cache diagnostic
reduced full-view JSON parses from 16 to 8 across eight Undo events, including
warmups. Median typing Undo moved from 250 to 239 ms across three timed samples.
The comparison used authenticated `f715175` SDK bytes and a local variant with
one changed JavaScript chunk. It carries zero hosted qualification stage credit.
[Firefox view-cache diagnostic](archive/qualification/2026-12-05-firefox-rich-view-cache-diagnostic.json)

The exact `b52cc4bc` installed SDK passed the 8 MiB fixture in Chromium,
Firefox and WebKit. Firefox paste peaked at 400 ms in that replay and at
226 ms and 225 ms in two follow-up trials with the same package. Each run
restored the canonical document bytes with Undo. These local runs carry zero
hosted qualification stage credit.
[Exact installed replay and Firefox comparison](archive/qualification/2026-12-05-exact-installed-rich-view-cache-replay.json)

The exact `9439d340` installed SDK also passed the 8 MiB workload in all three
engines. The first Firefox run reached 408 ms for typing and 391 ms for typing
Undo. In the matched four-run Firefox comparison of `b52cc4bc` and `9439d340`,
the two `9439d340` runs peaked at 274 and 250 ms for typing and 291 and 248 ms
for typing Undo. Each run restored the canonical document and retained Redo.
[Main SDK replay and matched Firefox observations](archive/qualification/2026-12-05-installed-main-document-envelope-input.json)

### Remaining supported limits by engine

Three opt-in workloads in the same harness open a document at a remaining
[supported limit](SUPPORTED_LIMITS.md). They time typing, paste and each
keyboard Undo, and check that every Undo restores the exact document. After
timing, each workload opens the one-past documents and expects the typed
refusal, with the host left unchanged. None of them is part of the candidate
input profile.

- `text-leaf-boundary` opens one paragraph whose text leaf is exactly
  1,048,576 bytes. Typing replaces 1 byte and paste replaces 1,000 bytes, so
  the leaf stays at the limit. A leaf one byte longer is refused with
  `document_limit`.
- `node-boundary` opens exactly 100,000 nodes, counting the root and text
  nodes. Nine paragraphs each hold exactly 10,000 alternating plain and
  strong runs. Typing and paste go to the start of a 10,000-run paragraph.
  Two documents are refused with `document_limit`: one with an extra node,
  and one with an extra child at the same node count.
- `table-shape-boundary` opens 256 rows × 9 columns and 18 rows × 128
  columns. These are the row and column ceilings that still fit the
  10,000-value property budget in this fixture, at 9,792 and 9,673 values.
  A 257-row table and a 129-column table, both under the property budget,
  are refused with `table_limit`.

```sh
BREDITOR_INPUT_LATENCY_WORKLOAD=node-boundary BREDITOR_INPUT_LATENCY_CANDIDATE=1 \
  PLAYWRIGHT_JSON_OUTPUT_FILE=target/installed-node-boundary-input-playwright.json \
  node node_modules/@playwright/test/cli.js test \
    -c experiments/editor-browser-latency/playwright.config.mjs input.spec.mjs \
    --workers=1 --reporter=line,json
```

On 2026-12-21, an installed SDK built locally from `60e16fcb` ran all three
workloads on an Apple M1 Pro with macOS 26.6.2. The harness reruns of the
exact table and the 8 MiB text document were in the same batch. The engines
were the pinned Playwright Chromium 151.0.7922.34, Firefox 153.0 and
WebKit 26.5, in fresh contexts. The batch held one of the two shared build
slots, but other agents' builds still loaded the host. Each record keeps the
load averages.

Every workload passed in every engine, and every one-past document got its
typed refusal. The approved latency budgets cover paragraph documents up to
64 KB and a 1,024-cell table, so none applies at these limits. The table
below compares each result with the nearest budget for information only:
50 ms for paragraph documents, and the 1,024-cell table budget of 120 ms in
Chromium and 300 ms in Firefox and WebKit.

| Limit workload | Chromium p95 | Firefox p95 | WebKit p95 | Against the nearest budget |
|---|---|---|---|---|
| 1 MiB text leaf | 89.5–92.9 ms | 38–47 ms | 35 ms | over 50 ms in Chromium only |
| 100,000 nodes, 10,000 children | 453–515 ms | 588–623 ms | 495–523 ms | over 50 ms in every engine |
| 256 × 9 and 18 × 128 table | 18.9–24.1 ms | 59–68 ms | 21–23 ms | within the table budget |
| 54 × 45 table, 10,000 values (rerun) | 19.5–24.4 ms | 63–67 ms | 21–24 ms | within the table budget |
| 8 MiB text, 2,048 paragraphs (rerun) | 31.9–43.9 ms | 233–252 ms | 46–48 ms | over 50 ms in Firefox only |

Opening the documents took 400, 1,203 and 409 ms at the node limit, and 22,
52 and 24 ms for the 1 MiB leaf, in Chromium, Firefox and WebKit
respectively. The reruns are close to the `f715175` observations above.
Firefox measured 66 and 67 ms for table typing and typing Undo, and 233 and
250 ms at 8 MiB of text.

At the node limit every edit cost about half a second in every engine. A
diagnostic Chromium CPU profile of three typed characters spent over 40%
of the edit time in `Selection.setBaseAndExtent`, which forces layout of
the 10,000-span paragraph. It spent a quarter re-rendering that paragraph
and about 34 ms per edit encoding the full view JSON.

On 2026-12-22 the rich editor stopped paying for the whole paragraph and
document on each edit:

- In a table cell, or at the root of a document of at least 64 KB, only the
  changed runs of a paragraph are re-rendered. Before, this applied only to
  paragraphs of one plain run. Formatted runs are now included, and a
  text-only change updates the text node in place. Paragraphs with grouped
  inline literals (mentions, merge fields, cross-references, inline math,
  ruby, footnotes, note references and bookmark anchors) still re-render
  whole.
- A native selection that already has the exact endpoints is not placed
  again.
- The native core reuses the JSON of unchanged top-level blocks
  (`DocumentJsonCodecV2::encode_cached`, byte-identical to `encode`).
- The view record is read without its document, so the document string is
  not escaped and parsed again.
- The presentation model reparses only the top-level blocks whose JSON
  changed. Any other shape falls back to a full parse.

The same three workloads were rerun on an installed SDK built locally from
`bbc4617d` (this change on `79776bdc`, before it was rebased onto later
`main` commits that do not touch rich editing), on the same host and pinned
engines. The batch held the shared
measurement lock but no build slot. In the same lock session, a baseline
installed consumer ran the same three workloads as an A/B comparison. It
serves the rich JavaScript of `main` before this change and Wasm built from
`main` at `79776bdc`, the base of this change. Every workload passed in
every engine, every Undo restored the exact document, and every one-past
document was still refused.

| Limit workload | Chromium p95 | Firefox p95 | WebKit p95 | Same-session baseline (Chromium / Firefox / WebKit) |
|---|---|---|---|---|
| 100,000 nodes, 10,000 children | 21.4–59 ms | 91–119 ms | 23–42 ms | 425.3–525.7 / 569–661 / 480–492 ms |
| 1 MiB text leaf | 87.7–96.5 ms | 21–57 ms | 28–31 ms | 88–91.4 / 37–71 / 35–38 ms |
| 8 MiB text, 2,048 paragraphs | 12.4–24.5 ms | 31–48 ms | 10–12 ms | 32.2–42.7 / 224–240 / 47–48 ms |

Per-edit cost at the node limit now follows the edit rather than the
10,000-run paragraph: a tenth of the baseline or less in Chromium and
WebKit, and about a sixth in Firefox. Chromium typing (59 ms) and every
Firefox action (91–119 ms) are still above the 50 ms paragraph reference.
In a diagnostic profile, most of the remaining Chromium cost is paragraph
layout when the caret is placed. The 1 MiB leaf is about unchanged in
Chromium and faster in Firefox and WebKit; Firefox typing and paste there
(53 and 57 ms) are still above 50 ms, as in the baseline. At 8 MiB of text,
Firefox now measures 31–48 ms instead of 224–240 ms, within the 50 ms
reference.
These are local observations on a shared host. No approved budget covers
these sizes, and no budget or supported size was changed.
[Node and children limits, 2026-12-22](archive/qualification/2026-12-22-installed-node-boundary-input-latency.json)
[1 MiB text leaf, 2026-12-22](archive/qualification/2026-12-22-installed-text-leaf-boundary-input-latency.json)
[8 MiB text, 2026-12-22](archive/qualification/2026-12-22-installed-document-envelope-input-latency.json)

On 2026-12-23 four remaining costs were profiled and three were reduced:

- **Firefox at the node limit.** A Gecko profile put about 99% of each
  edit in the native `execute` call, which revalidated the whole document
  on every edit. Firefox runs this Wasm about 10 to 20 times slower than
  Chromium. The native core now validates only the edited top-level
  paragraph when only its text runs change, and shifts the document
  totals by the difference. Anything else still takes the full
  validation. The encoded-size count compares the rebuilt run list by
  value instead of serializing it again. These changes are exact: tests
  compare each proof and count with a full validation and a full encode.
- **1,024 images.** The one-paragraph run patch was turned off whenever
  the host resolved image assets. Every edit re-rendered the whole surface
  and resolved every image again. The patch now ignores the only DOM
  changes that asset resolution makes after a render (an image's `src` and
  its figure's `data-asset-state`).
- **Chromium typing at the node limit.** This cost is in the engine and is
  not fixed. When script moves the caret while Chromium handles a key
  event, `Editor::SyncSelection` updates the text input state
  synchronously (`WidgetBase::UpdateTextInputStateInternal`, 34–42 ms
  here). That update grows with the amount of editable text. Chromium
  repeats it at the next frame after every edit, including paste and Undo,
  which do not move the caret during a key event. `Range.setStart`,
  `setBaseAndExtent` and `collapse` each paid it inside the key event and
  took under 1 ms outside it. Layout of the paragraph took 4–6 ms.
  Placing the caret after the key event would only move the cost to the
  next frame, and would leave a stale native selection for the next
  keystroke, so it was not done.
- **WebKit storing 100 MiB.** Most of this was the harness. The latency
  config records a Playwright trace for every test (`retain-on-failure`).
  With tracing on, WebKit took 2,144 ms to insert the ten files; with it
  off, 476 ms on the same SDK in the same lock hold. Chromium (358 and
  337 ms) and Firefox (973 and 888 ms) changed little. The media spec now
  runs without tracing. Separately, `RichAssetStore.resolve()` no longer
  reads a just-ingested 10 MiB record back from IndexedDB. It uses the
  admitted bytes after a key-only existence check.

The three workloads were rerun from an installed SDK built locally from
`4f1c1e7e`, three runs per engine, under the shared measurement lock with
no build slot held. Load averages were 5.4–13.6. In each lock hold a
baseline installed SDK built from `main` at `6103c650` ran next. Its
editing runtime is identical to `main` at `8ed3942d`, which differs only
in `breditor-interchange`. Every run passed with exact Undo and the
expected refusals.

| Workload (p95 or time to decoded) | Chromium | Firefox | WebKit | Same-session baseline (Chromium / Firefox / WebKit) |
|---|---|---|---|---|
| 100,000 nodes, typing | 55.9–76.8 ms | 43–60 ms | 35–38 ms | 66.3–85.2 / 122–127 / 43–47 ms |
| 100,000 nodes, Undo, paste and paste Undo | 17.2–26.9 ms | 38–50 ms | 17–38 ms | 23.7–36.8 / 93–133 / 24–46 ms |
| 1,024 images, typing, paste and Undo | 1.6–4.9 ms | 4–6 ms | 2–4 ms | 54.8–70.3 / 56–74 / 40–58 ms |
| Ten files totalling 100 MiB, to decoded | 410–440 ms | 1,001–1,172 ms | 464–664 ms | 463–496 / 1,274–1,492 / 469–521 ms |

At the node limit, Firefox edits now take less than half the baseline.
Only Firefox typing (43–60 ms) and Chromium typing (55.9–76.8 ms) are
still above the 50 ms paragraph reference. In Firefox, the remaining time
is mostly validating the old and new 10,000-run paragraph in Wasm. In
Chromium it is the text input state update above. Edits at 1,024 images
are now well under the reference in every engine. The 100 MiB insertion,
without tracing, takes about 41–117 ms per 10 MiB file, under the 300 ms
image admission reference in every engine. In WebKit it is no faster than
the baseline: removing the read-back saves little there. These are local
Apple M1 Pro observations on a shared host. No budget or supported size
changed.
[Node and children limits, 2026-12-23](archive/qualification/2026-12-23-installed-node-boundary-input-latency.json)
[1,024 images, 2026-12-23](archive/qualification/2026-12-23-installed-image-count-boundary-input-latency.json)
[Image decode, store and request limits, 2026-12-23](archive/qualification/2026-12-23-installed-media-request-limits.json)

The supported shared history drill (automatic rollover through the 64 MiB
archive bound) also passed in all three pinned engines. Its timings are in
[SUPPORTED_HISTORY_LIMITS.md](SUPPORTED_HISTORY_LIMITS.md#evidence).
[1 MiB text leaf](archive/qualification/2026-12-21-installed-text-leaf-boundary-input-latency.json)
[Node and children limits](archive/qualification/2026-12-21-installed-node-boundary-input-latency.json)
[Table row and column ceilings](archive/qualification/2026-12-21-installed-table-shape-boundary-input-latency.json)
[Exact table rerun](archive/qualification/2026-12-21-installed-table-boundary-input-latency.json)
[8 MiB text rerun](archive/qualification/2026-12-21-installed-document-envelope-input-latency.json)
[Coverage of every supported limit by engine](archive/qualification/2026-12-21-supported-limit-coverage.json)

On 2026-12-22, five more opt-in workloads in the same harness covered the
document, property and history limits that had no browser record. They ran
on the same Apple M1 Pro (macOS 26.6.2) in the same pinned engines, with an
installed SDK built locally from `32091edc`. The batch held the shared
measurement lock but no build slot; each record keeps the load averages.
Each action has one warm-up and three timed samples.

- `encoded-document-boundary` opens a document whose compact Document V2
  JSON is exactly 16,777,216 bytes: 512 paragraphs of 88 runs that alternate
  plain text and six property-free formats. Typing replaces 1 byte and paste
  replaces 1,000 bytes, so the size stays at the limit. A document one byte
  larger is refused with `document_limit`.
- `node-depth-boundary` (rich language 2) loads 60 nested blockquotes, with
  text at node depth 62. Two `wrapBlockquote` commands then move the measured
  text to depth 64. A third wrap is refused with `document_limit` and
  changes nothing.
- `property-boundary` opens a document whose property strings total exactly
  1,048,576 bytes: 8,737 paragraphs with 120-byte block identities. The
  measured leaf carries all twelve standard inline formats. Five one-past
  documents are refused with `document_limit`: 1,048,577 string bytes,
  33 formats, 129 properties, value depth 33 and a 65,537-byte string.
- `checkpoint-boundary` restores a typing checkpoint of exactly
  16,777,216 bytes with eight history entries. Undo walks it back to the
  exact base document and Redo returns. A checkpoint one byte longer is
  refused with `checkpoint_rejected`.
- `command-group-boundary` runs one `commandGroup` of 64 `replaceTextRange`
  steps over 64 paragraphs of a 56,219-byte document, then a keyboard Undo
  restores all of them in one step. A 65-step group is refused with
  `command_group`, and the checkpoint, surface and Undo depth are unchanged.

| Limit workload | Chromium p95 | Firefox p95 | WebKit p95 | Against the nearest budget |
|---|---|---|---|---|
| 16 MiB encoded document | 1,021–1,137 ms | 1,140–1,265 ms | 1,875–2,001 ms | over 50 ms in every engine |
| Text at node depth 64 | 1.9–2.9 ms | 5–6 ms | 2–3 ms | within 50 ms |
| 1 MiB property strings, 12-format leaf | 108–124 ms | 255–271 ms | 154–162 ms | over 50 ms in every engine |
| 16 MiB typing checkpoint, after restore | 1,087–1,354 ms | 1,113–1,149 ms | 2,894–2,948 ms | over 50 ms in every engine |
| 64-step command group: group / Undo | 15.3 / 6.4 ms | 86 / 7 ms | 15 / 4 ms | Undo within 50 ms; the group is over 50 ms in Firefox |

The 16 MiB document opened in 620, 1,785 and 665 ms in Chromium, Firefox
and WebKit. The 16 MiB checkpoint restored in 764, 5,173 and 825 ms. No
approved budget covers these sizes; the 50 ms paragraph budget is the
reference. The command-group document is a paragraph document under 64 KB,
so the 50 ms budget does cover its keyboard Undo. No budget covers running a
group. The property-string cost follows the 8,741 top-level blocks needed to
hold 1 MiB of identities, not the property bytes.

Two limits fail functionally. Both are recorded as findings, and nothing
was changed:

- **16 MiB encoded document.** In every engine, typing one character into
  the exactly 16 MiB document is not refused with a typed limit. The
  character never appears, `onError` and `view()` report
  `breditor_rich.document_read`, keyboard Undo reports the same error, and
  every later command fails with `breditor_rich.stale_observation`. The host
  can no longer read or save the document from that editor.
- **Node depth 64.** Document V2 JSON loads flow text only down to node
  depth 62. In a separate Chromium probe, depth 63 was refused, and so was
  formatted text at depth 62. This matches serde_json's default 128-level
  recursion limit, though the cause is inferred, not traced. Editing
  reaches depth 64, but the editor's own `view().documentJson` at depth 64
  is refused on reopen with `document_rejected` in every engine; its typing
  checkpoint reopens exactly. A depth-65 document is refused with
  `document_rejected`, not the documented `document_limit`.

Both were fixed afterwards (PR #840): local commits refuse growth past the
encoded limit with `document_limit`, and Document V2 loads no longer stop at
serde_json's 128-level nesting guard. The two workloads now assert the fixed
behaviour. A rerun on 2026-12-22 with an installed SDK built locally from
`606d13b1` passed in Chromium, Firefox and WebKit: the typed character is
refused with `document_limit`, the view still reads 16,777,216 bytes and a
later command is admitted; the depth-64 `documentJson` reopens exactly and a
depth-65 document gets `document_limit`. That rerun ran beside other agents'
builds and is a functional check, not a new latency record.
On 2026-12-23 both workloads were recorded three times per engine from an
installed SDK built locally from `05032a16`, which also re-renders only
changed runs. Both fixes held in every run. At the encoded limit, typing,
paste and their Undo measured 19–64 ms p95 in Chromium, 20–31 ms in Firefox
and 21–33 ms in WebKit, against 1–2 s on 2026-12-22. At depth 64 they
measured 2–11 ms.
[Encoded limit record](archive/qualification/2026-12-23-installed-encoded-document-boundary-input-latency.json)
[Depth record](archive/qualification/2026-12-23-installed-node-depth-boundary-input-latency.json)

Four limits cannot be reached by any admitted document, because the closed
rich schema admits only its own formats and properties: 32 formats on one
leaf (at most the twelve standard kinds, once each), 128 properties on one
owner, property value depth 32 and a 64 KiB property string. Documents at
exactly those values, built from unknown kinds and properties, are refused
with `document_rejected` (a schema error), and every one-past document gets
`document_limit`.
[16 MiB encoded document](archive/qualification/2026-12-22-installed-encoded-document-boundary-input-latency.json)
[Node depth 64](archive/qualification/2026-12-22-installed-node-depth-boundary-input-latency.json)
[Property and format limits](archive/qualification/2026-12-22-installed-property-boundary-input-latency.json)
[16 MiB checkpoint](archive/qualification/2026-12-22-installed-checkpoint-boundary-input-latency.json)
[64-step command group](archive/qualification/2026-12-22-installed-command-group-boundary-latency.json)

Three more opt-in workloads cover the table merge, image and paste limits.
All three ran three times in each engine on 2026-12-22, on an Apple M1 Pro
with macOS 26.6.2. The engines were the pinned Playwright Chromium
151.0.7922.34, Firefox 153.0 and WebKit 26.5, in fresh contexts. The
installed SDK was built locally from `028286ce`, and the image fixtures are
generated in the harness. The runs held the shared measurement lock, but
other agents' builds still loaded the host (load averages 10.6–16.4). Each
record keeps the load averages.

- `table-merge-boundary` opens an 8 × 8 table with 256 merge records. In
  the first document 255 are retracted and one 1 × 2 merge is active; in
  the second all 256 are retracted. Documents with 257 records are refused
  on open with `table_limit`. After timing, `mergeTableCells` on the
  256-record table is refused with `table_limit`, and the checkpoint and
  surface are unchanged.
- `image-count-boundary` grows the seeded fixture to exactly 1,024 image
  nodes. Every figure renders and every host-resolved image decodes before
  timing. After timing, `insertImage` and a one-image paste are each
  refused with `image_limit`, and a saved 1,025-image document still opens,
  because the limit applies only when a document grows.
- `media-limits` (`media-limits.spec.mjs`) inserts rasters at each decode
  limit through `insertImageFiles`: 32,000,000 pixels, a width or height of
  16,384, 500 GIF frames and 128,000,000 composited GIF pixels. One past
  each limit is refused with `image_ingest.dimensions`, and the document,
  checkpoint and stored assets are unchanged. One insertion admits 16
  files, and 17 are refused with `count`. The store admits exactly
  104,857,600 bytes, and one more file is refused with `budget`. The paste
  and request limits are covered too. An execute request of 1,048,576
  bytes is admitted and one more byte gets `command_limit`. General inline
  paste admits 1,000 runs and 65,536 bytes, and one more of either gets
  `command_json`. Rich clipboard JSON of 1 MiB is admitted and one more
  byte gets `document_limit`. A `pasteDocumentClipboard` request of
  4 MiB + 1 gets `document_clipboard_request_budget`.

| Limit workload | Chromium | Firefox | WebKit | Against the nearest budget |
|---|---|---|---|---|
| 256 merge records, typing, paste and Undo p95 | 2.8–5.2 ms | 14–39 ms | 4–8 ms | within the table budget |
| 1,024 images, typing, paste and Undo p95 | 57–72.5 ms | 67–146 ms | 42–61 ms | over 50 ms in every engine |
| Raster at each decode limit, insertion to decoded | 4.1–63.4 ms | 12–53 ms | 11–139 ms | within 300 ms |
| 16 files in one insertion | 30.4–50.7 ms | 32–39 ms | 66–104 ms | within 300 ms |
| Ten files totalling 100 MiB in one insertion | 478–539 ms | 1,320–1,488 ms | 2,012–5,293 ms | per file about 54, 149 and 529 ms |
| 1 MiB execute request, to render | 30–31.2 ms | 54–58 ms | 24–25 ms | no budget |
| 1,000-run, 64 KiB inline paste, to render | 12–12.3 ms | 26–28 ms | 12 ms | no budget |
| 1 MiB rich clipboard JSON | 4.6–4.9 ms | 22–25 ms | 4–5 ms | no budget |
| Largest admissible document-clipboard request (2,096,698 bytes) | 36–37.1 ms | 142–145 ms | 22–23 ms | no budget |

The approved latency budgets cover paragraph documents up to 64 KB and a
1,024-cell table, so none applies at these limits. The 50 ms paragraph
budget and the table budget are references only. The image admission
budget, 300 ms per raster up to 10 MiB, ends at the IndexedDB flush. These
timings end when `insertImageFiles` resolves and the images decode, so
they are also only a reference. In WebKit the 100 MiB insertion averaged
about 529 ms per 10 MiB file, with a wide spread across runs. *Later
finding (2026-12-23):* most of that was the harness's Playwright trace
recording. Without it, the same insertion took 464–664 ms in WebKit, about
46–66 ms per file (see the 2026-12-23 rerun above).

Two things here are not plain passes:

- **Images wider or taller than 4,096 pixels.** Ingest admits up to 16,384
  pixels per side. On the main branch, inserting such a raster stored its
  bytes and then failed with `command_rejected`, because the display size
  was set to the decoded size and the native display size admits only
  1–4,096. This change fits the initial display size into that range and
  keeps the aspect ratio, so 16,000 × 2,000 is shown at 4,096 × 512. The
  local and shared file and URL insertion paths are fixed (see the
  changelog). The decode-limit records were measured with this fix.
- **An exactly 4 MiB `pasteDocumentClipboard` request cannot be admitted.**
  Its clipboard JSON would be about 2 MiB, over the 1 MiB clipboard limit,
  so `document_limit` refuses it first. The largest admissible request is
  about 2 MiB. One byte past 4 MiB still gets
  `document_clipboard_request_budget`. *Resolved after these records:* the
  request limit is now 2 MiB (2,097,152 bytes) for `pasteDocumentClipboard`
  and `replaceDocumentClipboard`, which the 1 MiB clipboard bounds. The
  timings above were measured against the earlier 4 MiB limit and are kept
  as recorded.

[256 merge records](archive/qualification/2026-12-22-installed-table-merge-boundary-input-latency.json)
[1,024 images](archive/qualification/2026-12-22-installed-image-count-boundary-input-latency.json)
[Image decode, store and request limits](archive/qualification/2026-12-22-installed-media-request-limits.json)

The long-session memory harness now also runs in Firefox and WebKit.
`scripts/record-long-session-memory.mjs --engine chromium|firefox|webkit
--process-rss` uses a Playwright-managed engine with a fresh profile. Each
engine exposes different metrics:

| Metric | Chromium | Firefox | WebKit |
|---|---|---|---|
| Wasm linear memory (`memory.buffer.byteLength`) | yes | yes | yes |
| Used JavaScript heap, DOM counters, forced garbage collection | DevTools | no | no |
| Renderer RSS bound to the editor frame | yes | no | no |
| `performance.measureUserAgentSpecificMemory` | not available | not available | not available |
| Process RSS from `ps` (browser tree, with per-process roles) | yes | yes | yes |

`measureUserAgentSpecificMemory` needs a cross-origin-isolated page, which
the fixture is not, so no engine provided it. Only Wasm linear memory is the
same quantity in every engine. Process RSS sums every attributed browser
process: the Firefox parent and its content, socket, RDD and utility
processes, or the WebKit UI process and its WebContent, GPU and networking
services. Shared pages count once per process. This sum is not Chromium's
frame-bound renderer RSS and is not judged against that budget. The
largest content process (Firefox `tab` or WebKit `WebContent`) is the
closest analogue, but it is still not the same measurement. Firefox
delivers Playwright's `insertText` as an IME composition and leaves the
caret before the trailing space. The harness counts these and restores the
caret outside the timed operations.

These runs used the same installed SDK as the limit workloads above, with
the load averages in each record. Except for the 30-minute WebKit run, the
records name source commit `282ea912`. That is the head of PR #841 before
it was rebased onto PR #840, and it is not on `main`. Its long-session
harness files are byte-identical to merged commit `4b893e175`. The SDK
sources differ from that commit by PR #840 (the encoded-size and depth
limit fixes). Each record carries the exact source digest. The 30-minute
WebKit record names `6b4dd524`, the head of PR #849 before its rebase.
Its harness files are byte-identical to merged commit `6401c47eb`.

| 30-minute session | Chromium | Firefox | WebKit | Budget (information only) |
|---|---|---|---|---|
| Near-limit 1 MiB leaf: peak Wasm memory | 12.75 MiB | 10.75 MiB | 14.75 MiB (12.75 MiB in the 10-minute record) | ≤ 160 MiB |
| Near-limit leaf: renderer RSS / largest content process | 379.7 / 380 MiB | — / 1,784 MiB | — / 511 MiB (584 MiB in 10 minutes) | renderer ≤ 512 MiB |
| Near-limit leaf: process-tree RSS peak | 1,075 MiB | 2,548 MiB | 727 MiB (2,321 MiB in 10 minutes) | not comparable |
| Ordinary document: peak Wasm memory | not rerun | 2.56 MiB | 3.75 MiB | ≤ 16 MiB |
| Ordinary document: process-tree RSS peak / largest content | not rerun | 1,358 / 612 MiB | 1,557 / 1,053 MiB | not comparable |
| Edit cycles, editor errors | 9,454, 0 | 5,757 and 5,419, 0 | 6,930 (3,603 in 10 minutes) and 10,618, 0 | errors 0 |

The Chromium run is a reference on the same SDK. It is not the locked
`--v1-reference` run, so it does not replace the approved measurement. Its
peak Wasm memory of 12.75 MiB matches the
[December 19 Chrome record](archive/qualification/2026-12-19-installed-chrome-near-limit-paragraph-rss-soak.json)
for the same workload. That record traces the drop from the 114.69 MiB that
Chrome recorded on `f715175d` to PR #814, which made local history entries
keep only the changed part of the edited block. Firefox's largest content process swung
between about 870 and 1,784 MiB from minute 2 to minute 20. It peaked at
about 17 minutes and ended at 380 MiB. No collection was forced.

The first 30-minute near-limit run in WebKit did not finish. It hit the
40-minute test timeout, and the recorder's 45-minute limit stopped it with
no record, so a 10-minute record was kept. In every WebKit near-limit run
the Playwright UI process (`Playwright.app`, outside the page) grew to
1.5–2 GB of RSS within minutes.

The cause is WebKit's writing suggestions, not the editor or Playwright's
Node process. After editor state changes, WebKit on macOS sends the whole
paragraph around the selection to the system spelling service (AppleSpell)
as a text-candidate request. AppleSpell answers these one at a time, far
more slowly than a 1 MiB paragraph produces them. The UI process keeps
every pending request together with its copy of the paragraph:

- A 3-minute probe on the current SDK held 2,554 `NSTextCandidateOperation`
  objects and 8,336 strings totalling 2.49 GiB.
- The UI process footprint grew by about 0.9 GiB a minute.
- Most of it was compressed, so ps RSS showed only 100–200 MiB. ps RSS
  therefore understates this process.
- The same probe on the SDK of the earlier records grew in the same way.
- AppleSpell was still at 100% CPU in candidate generation after the runs
  ended.
- Over 30 minutes this exhausts the host's memory, which explains the
  timeout. The Node test process stayed near 100 MiB.

The harness now sets `writingsuggestions="false"` on the document element
in WebKit runs. It checks that the editing surface inherits the setting
and records `workload.writingSuggestions: "off"`. The recorder requires
this field for WebKit and its absence for Chromium and Firefox, whose runs
are unchanged. With suggestions off, the same 3-minute probe held no
candidate operations and a 25 MiB UI process footprint.

The full 30-minute WebKit near-limit run then finished on its first try,
in about 31 minutes. A side monitor using `top`, not part of the record,
read a 21–30 MiB UI process footprint throughout. The host was heavily
shared, with load averages of 93 before and 382 after the run. That load
explains the lower cycle count of 6,930. Peak Wasm memory was 14.75 MiB.
The 10-minute record, on the earlier SDK, peaked at 12.75 MiB. Both are
far within the 160 MiB budget. WebContent, the largest content process,
peaked at 511 MiB of RSS. That is a different quantity from Chromium's
renderer RSS and is not judged against the 512 MiB budget.

The WebKit ordinary-document record was made before this change, with
writing suggestions on. Its paragraphs stay below 8 KiB. A 5-minute
sanity run with suggestions off, which was not archived, peaked at
2.00 MiB of Wasm memory, against 2.25 MiB over the same five minutes of
the archived run. It completed fewer cycles (719, against 1,824 by that
point) because the host load averages were 442–648.

Native Safari cannot be driven on this host, so whether Safari users hit the
same queue was not measured. Safari is expected to use the same WebKit
and AppKit text-candidate path for a focused editable element, so the rich renderer
now protects every paragraph and heading with at least 65,536 UTF-16 units
of text. Those blocks get `writingsuggestions="false"`, and the attribute
is removed again when the block shrinks. The surface and smaller blocks
keep the browser default (owner approved 2026-12-23). The harness attribute
stays in place, so archived and new WebKit records remain comparable.

A before/after probe was attempted on 2026-12-23 without the harness
attribute: 3-minute near-limit WebKit 26.5 runs, under the measurement
lock. The two runs on the unfixed SDK completed 882 and 867 cycles. The UI
process footprint stayed at 23–30 MiB, with 0 `NSTextCandidateOperation`
objects in `heap`, and AppleSpell stayed idle. The console session was
locked during those runs (display off since 04:39, screen locked at
04:44). The earlier probes that reproduced the growth ran in an unlocked
session. So the request queue probably needs an active, unlocked session,
and the locked-session runs cannot tell the unfixed SDK from the fixed
one. The same probe on the fixed SDK, also in the locked session, completed
919 cycles. Its UI process footprint was 23–24 MiB, with no candidate
operations. Peak Wasm memory was 14.75 MiB in all three runs. In a WebKit
page with the fixed SDK, a 66,000-unit paragraph reports
`writingSuggestions === "false"`, while the surface and a short paragraph
report `"true"`. This is the per-element state that the attribute
controls. On 2026-12-23 the probe was repeated in an unlocked, awake session (no
`CGSSessionScreenIsLocked` key in any sample, `caffeinate -d -i` held) under
the measurement lock: four interleaved 8-minute near-limit WebKit 26.5 runs
(main 5a5e8f77, fixed 9f6be639), harness attribute off, load averages 3.5–45.
Main completed 3,156 and 2,807 cycles with a 23–29 MiB UI footprint and at most
one pending `NSTextCandidateOperation`; AppleSpell ran at about 17% CPU
throughout. The fixed SDK completed 2,873 and 2,749 cycles with a 22–25 MiB
UI footprint, no candidate operations, and AppleSpell idle apart from one
spike. Peak Wasm memory was 14.75 MiB in every run. So at normal host load
the memory queue does not form on either side; the earlier growth was
recorded at load averages of 93–648, and whether a starved spelling service
is required was not tested. The fix removes the steady spelling-service CPU
load, and the owner approved it on that basis.
No budget or supported size was changed.

[Firefox near-limit leaf](archive/qualification/2026-12-22-installed-firefox-long-session-memory-large-paragraph-process-rss.json)
[Firefox ordinary document](archive/qualification/2026-12-22-installed-firefox-long-session-memory-process-rss.json)
[WebKit near-limit leaf, 30 minutes](archive/qualification/2026-12-23-installed-webkit-long-session-memory-large-paragraph-process-rss.json)
[WebKit near-limit leaf, 10 minutes](archive/qualification/2026-12-22-installed-webkit-long-session-memory-large-paragraph-10-minute-process-rss.json)
[WebKit ordinary document](archive/qualification/2026-12-22-installed-webkit-long-session-memory-process-rss.json)
[Chromium near-limit reference](archive/qualification/2026-12-22-installed-chromium-long-session-memory-large-paragraph-renderer-rss-process-rss.json)

### Local Undo capacity and shared Undo window

Two opt-in workloads time the history limits at the limit and one past, in
an installed SDK consumer. The runs used Playwright 1.62.1 with Chromium
151.0.7922.34, Firefox 153.0 and WebKit 26.5, on an Apple M1 Pro running macOS
26.6.2. Each workload ran three times per engine under the measurement lock,
and other agents' builds shared the host. No budget applies to either one.

- **Local Undo capacity** (`BREDITOR_INPUT_LATENCY_WORKLOAD=undo-capacity`,
  [spec](../experiments/editor-browser-latency/undo-capacity.spec.mjs)).
  At 100 and 10,000 entries, Undo walked back to the exact original
  document, and one more Undo left it unchanged. One past each limit, the
  oldest entry was evicted and the walk landed exactly on edit 1. A
  capacity of 10,001 was refused with `capacity_rejected`.
  - Keyboard Undo and Redo at full depth measured at most 4.8 ms p95 in
    Chromium and WebKit and 23 ms in Firefox.
  - Edits at 10,000 entries cost no more than the first 1,000.
  - Wasm memory grew from 2 MiB to 8.3 MiB at 10,000 entries.
  - The 1,000-entry checkpoint (1.37 MB) exported in 27.6–28 / 194–212 / 27–28 ms
    and restored exactly in 28.8–30 / 144–152 / 29–30 ms (Chromium / Firefox
    / WebKit). Export at 1,001 entries was refused with `checkpoint_read`.
  - In Firefox, Undo after typing at 10,000 entries measured 89 ms p95 in
    one of three runs.
  - One additional Chromium run crashed the renderer as the one-past phase
    at 10,000 began; six other Chromium runs passed. The macOS crash report
    puts the fault on a V8 background compiler thread, not on the thread
    running the editor and its Wasm. It stopped at a failed check in V8
    code that builds a number type. An earlier branch in the same function
    rules that failure out for every input. No out-of-memory handler, Wasm
    trap or editor code is on that stack. The host was under memory
    pressure ("warning") at the time.
  - On 2026-12-24, 23 more Chromium runs passed, with no crash, on an
    installed SDK built from 67a5736c. Eighteen sampled the renderer every
    2 seconds. Renderer RSS peaked at 364–446 MiB per run and ended at
    330–394 MiB, no higher than when the 10,000-step walks began. Five
    runs of the updated spec measured memory after garbage collection.
    From 10,000 entries through both walks, the evicting edit and typing,
    the JS heap grew by 0.21–0.22 MiB and the DOM stayed at 4,271–4,272
    nodes. Wasm memory stayed at 10.2 MiB once the walks had finished. The
    spec now fails on growth past the limit and labels a crash with its
    phase.
- **Shared Undo window** (`BREDITOR_EDITOR_ROLLOVER_UNDO_WINDOW=1`,
  [spec](../experiments/editor-browser-rollover/undo-window-limits.spec.mjs)).
  A peer's edit was undone and redone exactly in the current generation and
  one seal back, and also after a cold reopen of both writers.
  - Undo p95 in the current generation was 12.8–16.9 / 71–89 / 16–17 ms.
  - One seal back it was 57–68 / 203–230 / 58–61 ms.
  - The cold reopen took 1.2–1.3 / 7.3–7.8 / 1.2–1.3 s.
  - Two seals back, outside the supported window, Undo was still exact
    (86–95 / 314–870 / 85–93 ms), also after a reopen.

[Undo capacity record](archive/qualification/2026-12-23-installed-undo-capacity-latency.json)
[Shared Undo window record](archive/qualification/2026-12-23-installed-shared-undo-window.json)

### Comment, version catalog and original journal limits

Opt-in workloads time the remaining history limits at the limit and one
past. Each run passes when it works at the limit, refuses one past it with
the named error, changes nothing on refusal and reopens intact; timings are
evidence only. The browser runs used an installed SDK built locally from
this branch, Playwright Chromium 151.0.7922.34, Firefox 153.0 and WebKit
26.5, on an Apple M1 Pro with macOS 26.6.2. Every run held the measurement
lock; other agents' processes shared the host. Times are Chromium / Firefox /
WebKit ranges over three runs.

- **Comments and the local version catalog**
  (`BREDITOR_EDITOR_ROLLOVER_REVIEW_LIMITS=1`,
  [spec](../experiments/editor-browser-rollover/review-catalog-limits.spec.mjs)),
  in a `SharedReviewPersistentSession`.
  - 983 comments filled the review checkpoint to exactly 16,777,216 bytes.
    One more comment was refused with `review resource limit: checkpoint
    bytes` (`breditor_shared.history_limit`). A comment took p95
    195–222 / 1,265–1,267 / 181 ms; reopen took 0.29–0.36 / 1.57–1.58 /
    0.26 s.
  - In Chromium and WebKit, one run each, 8,192 comments were admitted.
    The next comment and an Undo of a comment were refused with `review
    resource limit: events` (`breditor_shared.history_limit`). Each
    comment's cost grows with the retained events: about 5 ms for the first
    256 and 0.93–0.94 s p50 for the last 256, so each run took about
    50 minutes. A first Firefox run was stopped after 4 h 37 min with 5,632
    events admitted and no error. On 2026-12-25 a second Firefox run, from
    an installed SDK built from a736c54c1 without the measurement lock and
    at nice 10 on a host loaded by other agents' builds, admitted all 8,192
    comments in 13 h 47 min and refused the next comment and an Undo with
    the same error. The live session was unchanged, it reopened exactly in
    1.93 s with the same record digest as Chromium, and it refused both
    again after reopen. A comment took p50 46 ms over the first 256 and
    11.6 s over the last 256; host contention inflated those timings, so
    they are not comparable with the locked runs.
  - 32 named versions saved (p95 7–15 / 6 / 4–5 ms). The 33rd was refused
    with `review_record_budget`.
  - 30 versions of 1,059,303-byte packets filled the paired record to
    32,927,645 bytes; the 31st was refused with `review_record_budget`
    (save p95 454–501 / 403–411 / 280–286 ms; reopen 0.76–1.48 / 3.41–3.46 /
    0.78–0.83 s). On that full record, comments saved until the 37th, whose
    autosave was refused with `review_record_budget` and status `failed`;
    the session reopened at its last saved record exactly.
  - A shared owner's causal view is bounded at 4 MiB (`rich causal view
    bytes`), so the largest packet a session can capture was 4,112,032
    bytes, 82,272 below the 4 MiB packet bound. A packet padded to
    4 MiB + 1 byte was refused with `feasibility budget exceeded: document
    version bytes` (`breditor_shared.history_limit`).
  - Every refusal left the live session unchanged, flushed as saved,
    reopened exactly and refused again after reopen.
- **Original single shared journal**
  (`BREDITOR_EDITOR_JOURNAL_BOUNDARY_ENGINE=chromium`, `firefox` or `webkit`,
  [spec](../experiments/editor-browser-memory/shared-journal-boundary.spec.mjs)).
  The two-peer edit/Undo workload was refused at round 109 in every run with
  `rich journal bytes` (`breditor_shared.history_limit`), as in the
  2026-11-23 desktop Chrome record. Both owners stayed unchanged and
  reopened exactly at their saved cuts; the workload took 88 / 380–383 /
  90–91 s. One owner reached exactly 1,000 entries by Undo and Redo; the
  next Redo was refused with `rich journal entries`, and the reopen took
  2.9–3.0 / 20.5–20.6 / 2.4–2.5 s.
- **Relay version catalog** (`limit_costs_version` in
  [versions.rs](../experiments/relay/src/room/limit_costs_tests/versions.rs),
  native release build, three runs). 1,024 publications took p50 7.1–7.8 ms
  and p95 9.0–12.3 ms; the 1,025th was refused with `version catalog
  budget`. 69 packets of 962,544 bytes reached 66,415,536 bytes (p95
  20.1–21.0 ms); the 70th was refused with `version catalog budget`, and a
  packet padded past 4 MiB with `version packet byte budget`. Nothing was
  appended, and the room reopened at its last durable cut in 0.73–0.99 s.
  A relay room document cannot produce a real packet near 4 MiB: each reader
  joins through one catch-up frame whose engine payload is bounded at 1 MiB.

[Comment and version catalog record](archive/qualification/2026-12-24-installed-review-catalog-limits.json)
[Firefox review events record](archive/qualification/2026-12-25-installed-review-events-firefox.json)
[Original journal record](archive/qualification/2026-12-24-installed-shared-journal-limits-engines.json)
[Relay version catalog record](archive/qualification/2026-12-24-native-relay-version-catalog-limits.json)

### Cold Chrome process reopen from IndexedDB

The installed `9439d340` SDK saved an 8 MiB text document with 2,048 paragraphs
through `mountLocalAutosave` and `RichLocalSessionStore`. Two one-byte
replacements and one Undo left one Undo and one Redo entry in an
8,746,368-byte checkpoint. After the writer closed, three fresh Chrome
processes reopened the same disposable profile. All three matched the
checkpoint bytes, the 8,727,810-byte native document and every rendered
paragraph. They exercised Redo and Undo and matched the expected full
document fingerprints and history depths.

On an Apple M1 Pro with macOS 26.6.2 and headless Google Chrome
158.0.8127.108, launch through SDK mount took 689–851 ms across the three
samples. Navigation through mount took 205–215 ms. Inside the page,
opening and reading IndexedDB took 6.6–7.9 ms and restoring the checkpoint
and mounting the editor took 160.7–164.5 ms. The mount boundary is when
`openLocalEditor` resolves with the surface attached. The subsequent
document and DOM checks occur outside the timed interval. The OS caches
were left in their ordinary state. These are local observations for this
host and fixture, with zero hosted stage credit and no new timing budget.
[Cold local reopen measurements](archive/qualification/2026-12-05-installed-local-document-cold-reopen.json)

To repeat, use the exact installed package receipt beside its four archives
and the matching installed consumer's `parse5` directory. The recorder
verifies the archive bytes before extracting them and hashes every served
HTML, JavaScript and Wasm resource during each browser run. It uses a
disposable profile and requires a new report filename in an existing directory.

```sh
mkdir -p target
node experiments/editor-browser-local-reopen/record.mjs \
  "$EXACT_PACKAGE_RECEIPT" "$INSTALLED_CONSUMER/node_modules/parse5" \
  target/installed-local-document-cold-reopen.json
```

## Long-session local editor memory

`scripts/record-long-session-memory.mjs` drives the installed local editor in
Google Chrome through a scripted loop for a fixed wall-clock time (30 minutes
by default). It types a sentence, pastes a block and undoes the paste, and
every fourth cycle also undoes the sentence. It samples Chrome's counters
after explicit garbage collection every minute: used JS heap, backing storage,
DOM nodes and event listeners. It also samples the editor's Wasm linear
memory, read from every exported `WebAssembly.Memory`, because Chrome's
backing-storage counter does not include it. The script checks that Chrome
loaded exactly the installed archive bytes, and writes a dated record under
`target/qualification/`. The system Chrome diagnostic sets no budget.

```sh
node scripts/check-editor-package.mjs
node scripts/record-long-session-memory.mjs
```

For V1 desktop memory qualification, run the two workloads on an Apple M1
Pro with the full Chromium build pinned by the workspace Playwright lock.
Use a clean installed SDK receipt for the candidate. The report records both
the recorder revision and the SDK producer revision, and verifies the served
bundle and native runtime against that receipt.

```sh
node scripts/record-long-session-memory.mjs --v1-reference /path/to/installed-sdk-receipt.json
node scripts/record-long-session-memory.mjs --v1-reference --workload large-paragraph /path/to/installed-sdk-receipt.json
```

This mode requires 30 minutes per workload, samples every 60 seconds and
checks the approved memory peaks. The ordinary document must stay within
16 MiB each for Wasm linear memory and JavaScript heap. The near-limit leaf
must stay within 160 MiB of Wasm linear memory and 512 MiB of renderer RSS,
with an identity-bound RSS reading at every in-session sample. A failed
budget produces a diagnostic report and a failing exit status. Shorter
diagnostics remain available through the ordinary recorder.

On macOS, add `--renderer-rss` to record resident bytes for the editor's main
frame renderer. Two short Chrome traces outside the timed workload bind the
frame and OS process at the start and end. Samples use macOS `ps` for that
PID alongside the existing browser counters. The renderer process can include
other activity in that process. The sample after editor disposal measures the
renderer while its page is still open.

Each reading carries a byte count or an explicit unavailable reason. If the
frame, process identity or final trace fails verification, the report leaves
all renderer readings unavailable. The report counts available readings and
uses a separate `-renderer-rss.json` suffix. The flag adds process observations
to the existing workload and sets no memory budget. [Chrome tracing protocol](https://chromedevtools.github.io/devtools-protocol/tot/Tracing/)
[Chrome process inventory](https://chromedevtools.github.io/devtools-protocol/tot/SystemInfo/#method-getProcessInfo)

On December 2, 2026 the run used Google Chrome 158.0.8127.91 on an Apple M1 Pro
running macOS 26.6. It completed 4,044 cycles in 30 minutes (173,892 typed
characters, 4,044 pastes, 5,055 Undos) with no editor errors. Each cycle types
at the start of the next of 64 paragraphs, so growth spreads across blocks as
in ordinary writing. Typing is net growth, so the document grew from 24 KB to
155 KB. All memory figures are in MiB or KiB.

- **Wasm linear memory:** grew from 1.88 MiB to 4.00 MiB in steps, about
  31 KiB per minute after the 5-minute warm-up, while the document grew 6.4
  times. Wasm memory never shrinks, so 4.00 MiB is the session peak.
- **JS heap:** went from 3.39 MiB to 4.88 MiB, about 18 KiB per minute after
  warm-up, and was still rising slowly at the end.
- **DOM nodes and backing storage:** stayed flat at about 1,136 nodes and
  0.77 MiB.
- **Close:** after the editor closed and the page dropped its reference, the
  heap fell to 3.70 MiB and the DOM to 518 nodes.
- **Throughput:** halved as the document grew, from 730 cycles in the first
  3 minutes to 359 in the last 3.

A first run of the same date typed into one paragraph every cycle, so all
131 KB of net typing landed in a single text node. Document nodes are shared
between history states. Retained history still keeps a copy of that one
growing paragraph for each entry, and Wasm memory reached 19 MiB. That record
is kept as the
[single-paragraph observation](archive/qualification/2026-12-02-installed-chrome-long-session-memory-single-paragraph.json).
It shows that memory scales with the size of a repeatedly edited block times
local history capacity (default 100 entries). A very large single paragraph
is the case to bound before any memory budget is set.
[Samples, archives and served bytes](archive/qualification/2026-12-02-installed-chrome-long-session-memory.json)

### Near-limit single paragraph

Select `--workload large-paragraph` to exercise one ASCII text leaf starting at
1,040,384 bytes, 8 KiB below the [1 MiB per-leaf limit](SUPPORTED_LIMITS.md).
Each cycle selects a fixed-width prefix and replaces it with one browser text
input, then pastes a block of text and undoes the paste. Every fourth cycle
also undoes the prefix replacement. The replacements keep the paragraph size
fixed and still retain native history. The 928-byte paste brings the default
leaf to 1,041,312 bytes, leaving 7,264 bytes of headroom. Use
`--paragraph-bytes` to choose an initial size that leaves space for the paste.

```sh
node scripts/record-long-session-memory.mjs --workload large-paragraph
```

This additional workload uses the existing installed SDK receipt, Chrome
sampling cadence, and archive and Wasm checks. The report records observed
document and leaf sizes, native history, and exact text digests at sampled
states and representative edit steps. Foreground timings measure browser
automation round trips around text input, paste, and Undo. The report has its
own `-large-paragraph.json` suffix and sets no memory, throughput, or product
budget.

On candidate `f715175d`, Chrome 158.0.8127.108 completed 288 cycles in
60 seconds with zero editor errors. The sampled native history reached all 100
steps by 30 seconds. Wasm linear memory rose from 8.69 MiB to 114.69 MiB
by that sample and stayed there through the final observation. Every sampled
document retained the expected single leaf. The foreground probes verified
exact text through the 1,041,312-byte paste and both Undo paths.
[Near-limit Chrome smoke and exact installed archive hashes](archive/qualification/2026-12-05-integrated-chrome-near-limit-paragraph-smoke.json)

The 30-minute run used the same archived SDK bytes on an Apple M1 Pro.
Chrome completed 9,113 cycles with zero editor errors and 31 verified
observations. The largest interval was 60.278 seconds. The native history
held all 100 steps by the first one-minute sample, and Wasm linear memory
measured 114.69 MiB at every later sample. Peak used JavaScript heap was
9.83 MiB, and the sampled document size stayed fixed. Process-level memory
budgets remain open.
[30-minute observation and raw browser measurements](archive/qualification/2026-12-05-integrated-chrome-near-limit-paragraph-soak.json)

A second 30-minute run with the same SDK, Wasm, browser and workload added
resident memory measurements for the main-frame renderer. Chrome completed
9,943 cycles with zero editor errors and all 31 RSS observations bound to
one renderer identity. With 100 history steps, observed RSS ranged from
383.16 to 404.31 MiB. The renderer measured 360.67 MiB after editor disposal
with the page still open. Wasm linear memory held at 114.69 MiB after the
history filled. The observation supplies measured process memory for this
host and workload. Process budgets and final RC performance remain open.
[Renderer RSS observation and raw measurements](archive/qualification/2026-12-05-integrated-chrome-near-limit-paragraph-rss-soak.json)

These December 5 numbers predate PR #814, which made local history entries
keep only the changed part of the edited block. The same 30-minute workload
on Chrome 159 reached 12.75 MiB of Wasm linear memory at the first sample
and stayed there. The record names source `3d370f5f`, which is not on
`main`. Its SDK and harness files are byte-identical to merged commit
`001a6d1e8`, and the record itself was merged in PR #820. Peak renderer RSS
fell from 404.31 to 302.41 MiB, and from 360.67 to 262.78 MiB after editor
disposal. The host was shared with parallel builds, so the cycle counts
(8,825 against 9,943) are not a like-for-like comparison.
[Near-limit soak after PR #814](archive/qualification/2026-12-19-installed-chrome-near-limit-paragraph-rss-soak.json)

The matching native history test counted 101 unique text buffers across the
current document and saved boundaries at 100 retained steps. They held
105,079,712 text bytes, of which 104,039,328 bytes were outside the current
document. This census excludes metadata, recipe-only references, temporary
copies and allocator overhead. The test verifies exact text, selection and
pending formats through edits, Undo and Redo.

## Installed shared editor memory sample

The experiment requires the installed consumer produced by
`node scripts/check-editor-package.mjs` and a local Google Chrome installation.

```sh
node node_modules/@playwright/test/cli.js test -c experiments/editor-browser-memory/playwright.config.mjs
```

The experiment edits, synchronizes, and undoes each change across two shared
owners for 100 rounds. It checks peer convergence on each change and compares
the exact saved checkpoints after closing both owners and reloading. It reports
Chrome's heap, backing storage, and DOM counters after explicit garbage
collection at each checkpoint. The counters apply to this fixture. A total
process memory budget and a supported document limit require further measurements.

On November 22, 2026, Google Chrome 157.0.8103.80 on an Apple Silicon
MacBookPro18,1 with macOS 26.6.2 completed the 100 rounds with both exact
checkpoints recovered. After garbage collection, the backing storage counter
rose from 0.83 MB at startup to 30.80 MB after 100 rounds, and was 30.82 MB
after reload. The used JS heap was 3.89 MB at startup and 3.95 MB after
reload.

The follow-up isolated the growth with 25 rounds on the same installed
browser fixture. Frame reads alone held the backing-storage counter at
0.82 MB. With local edits and Undo it reached 0.96 MB. With full-frame sync
between peers it reached 7.66 MB. The original journals kept 50 remote
records each. Heap snapshots identified two serialized checkpoint strings
whose lengths matched the journals still held by the persistence owners.

Clearing the terminal owners' cached checkpoint strings reduced the
counter from 7.66 MB to 0.75 MB at close. Both journals reopened with the
same checkpoint bytes, and the active owners again held their checkpoint
copies. The test checks that close releases backing storage on the scale
of those journals. Live full-frame history and Wasm memory still need
qualification against the supported operating envelope.

The November 23 repeat on the same Chrome version completed 100 edit/Undo
rounds on newly packed SDK archives. Backing storage rose from 0.83 MB to
30.80 MB during the active session and fell to 0.76 MB after both owners
closed. Reopening restored both saved checkpoints byte-for-byte and brought
backing storage to 30.82 MB. [Exact archives and measured samples](archive/qualification/2026-11-23-installed-chrome-shared-memory.json)

The November 24 run on Google Chrome 158.0.8127.37 and Apple M1 Pro measured
the same two-peer, 2,825-byte document through 100 edit/Undo rounds. Navigation
to the fixture's ready state took 330 ms. Across rounds 1–10 and 51–100, p95
typing rose from 39.7 to 219.3 ms, Undo from 40.5 to 228.6 ms, and direct peer
frame exchange from 62.1 to 398.4 ms. The document stayed the same size after
each Undo, while both histories grew and reopened byte-for-byte. The typing and
Undo samples time synchronous shared-core calls. The frame exchange takes place
within the page. This workload establishes observed history cost. The supported
operating envelope still needs separate measurement and review.
[Archive hashes, browser Wasm, and measurements](archive/qualification/2026-11-24-installed-chrome-shared-history-latency.json)

The shared memory benchmark runs the same two-peer sequence with both the
original range policy and the SDK's opt-in `general-v1` policy. Each project
uses fresh browser storage and checks the declared policy before editing and
after exact recovery. Run the two policy samples by adding
`shared-memory.spec.mjs` to the command above.

The original policy retains exact incoming frames in its journal, including
cumulative frames that add no new operations. Live staging reimports retained
inputs and validates checkpoint budgets. The explicit `general-v1` policy
retains newly admitted deltas when all dependencies are available and skips
fully known frames. Persistence still exports and validates a complete
checkpoint when a native publication is saved. Each project reopens the
checkpoint format for its selected range policy.

In the [installed Chrome comparison](archive/qualification/2026-11-24-installed-chrome-shared-range-policy-latency.json),
both policies completed 100 rounds and reopened both checkpoints byte-for-byte.
Across rounds 51–100, the original policy measured 223.6 ms p95 typing,
228.1 ms p95 Undo, and 399.5 ms p95 direct frame exchange. The `general-v1`
policy measured 32.2, 32.2, and 19.7 ms respectively. The combined checkpoints
contained 30,040,753 and 703,624 code units respectively. These measurements
cover the two-peer, 2,825-byte document and direct frame exchange on one host.

An installed Chrome sample measured the write path separately after 38 peer
edit/Undo rounds. For checkpoints from 383,425 to 426,954 bytes, the general
range session encoded and parsed each captured journal twice. The second
validation had a median cost of 1.5 ms. Reusing the synchronously admitted
checkpoint reduced this to one encode and parse per publication. Median
synchronous publication went from 33.1 ms to 31.2 ms across 15 samples, and
both peers reopened with identical checkpoint bytes in each build.
[Measurement and archive hashes](archive/qualification/2026-11-24-installed-chrome-shared-save-validation.json)

A separate [installed paired-save measurement](archive/qualification/2026-11-24-installed-chrome-paired-save-validation.json)
used 1.43–1.46 MB records with document and comment histories and ten named
versions. Each measured comment publication went from four to two whole-record
serializations, two to one whole-record UTF-8 checks, and four to two native
journal parses. The document publications followed the same halving across two
save captures. Median synchronous publication went from 123.0 to 118.4 ms for
documents and 23.2 to 16.3 ms for comments in eight samples per lane. The same
durable record reopened byte-for-byte in both builds, and both Undo and Redo
still worked for the document and comments. A pending save retains one encoded
JSON string through commit or retry. These observations cover one installed
Chrome workload and establish no retained-memory or end-to-end performance bound.

After compiling the browser and collaboration packages, run the opt-in
measurement with Google Chrome installed.

```sh
node scripts/measure-paired-session-save.mjs
```

The [paired-session close regression](archive/qualification/2026-11-24-installed-chrome-closed-paired-memory.json)
measures a live document, one discussion, and fourteen named versions. It also
discards a second owner after starting a write for a fifteenth version. The
old SDK retained 10.30 MB after ordinary close and 10.99 MB after discard.
After clearing the retired checkpoint and version cache, the same Chrome
isolate measurements retained 0.23 MB in each case. Both cases reopen the
exact native record and version catalog, including the late write that
completed before the writer leases released.

With Google Chrome installed, build the opt-in page and run the paired cases.

```sh
BREDITOR_EDITOR_PAIRED_MEMORY=1 node scripts/check-editor-package.mjs
BREDITOR_EDITOR_PAIRED_MEMORY=1 node node_modules/@playwright/test/cli.js test \
  -c experiments/editor-browser-memory/playwright.config.mjs paired-memory.spec.mjs
```

## Installed raster metadata enumeration

In Google Chrome 158.0.8127.37 on an Apple M1 Pro, listing metadata for 28
retained PNGs totaling 49,966,325 bytes reduced the observed peak increase in
Chrome backing storage from 50.0 MB to 32.1 MB. The largest IndexedDB result
fell from 50.0 MB to one 1.78 MB raster. Median list time rose from 31.7 ms to
34.8 ms across six observations per SDK. The cursor reads in primary-key order
and retains only each row's metadata for return. The installed archive fixture
checks ordered metadata, upload states and exact archive recovery on reload.
[Measurement and archive hashes](archive/qualification/2026-11-24-installed-chrome-asset-metadata-memory.json)

## Installed retained asset open

For twelve browser-encoded PNGs with queued, failed, cancelled and uploaded
states, every earlier `openRetained()` call constructed and discarded one
17,998,472-byte archive Blob. Every fixed call constructed zero whole-archive
Blobs. Reopening still validates each raster and the canonical archive header.
Explicit export produced identical bytes in both builds. Each test restored
its own exact native checkpoint and verified that Undo and Redo retained both
raster references. Both builds refused a changed retained raster.

Median open time was 165.2 ms before and 157.5 ms after across three calls per
build in one installed Chrome 158 fixture. The constructor census counts
whole-archive Blobs and their logical byte lengths for those calls.
[Measurement and archive hashes](archive/qualification/2026-11-24-installed-chrome-retained-asset-open.json)

Use the installed archive build and installed Google Chrome to repeat the
measurement.

```sh
node scripts/check-asset-backups-installed.mjs --reuse-runtime
node scripts/measure-retained-asset-open.mjs
```

## Retained raster validation payload reads

An installed Chrome 158 workload opened twelve retained PNGs and exported
the same store. Each candidate pass constructed twelve raster Blobs and
performed zero raster `arrayBuffer()` reads. The earlier build constructed 24
raster Blobs and performed twelve reads. Each avoided group accounted for
17,995,358 logical payload bytes per pass. The decoder still receives the
raster Blob and every asset is checked against its content hash.

Both builds produced the same complete archive and native checkpoint digests.
Cold restore preserved the upload queue and exact native Undo/Redo. Retained
open and explicit export both refused a modified raster. The counts describe
logical Blob constructor payload and read bytes for one workload.
[Measurement and archive hashes](archive/qualification/2026-11-24-installed-chrome-retained-raster-payload-reads.json)

## Installed retained asset reconciliation writes

The installed Chrome 158 fixture reconciled 12 local PNGs with an incoming
archive containing one new PNG and one explicit upload queue conflict. The
previous build submitted 13 raster rows carrying 19,494,940 bytes to IndexedDB.
The fixed build submitted two rows carrying 2,999,138 bytes, saving 16,495,802
logical raster payload bytes on the first apply. Both builds issued zero raster
writes when retrying after a cold reopen.

The transaction still compares the full retained target and keeps both
input archives. Both builds produced identical union, queue and native
checkpoint digests. Cold restore validated all 13 raster identities and
replayed native Undo and Redo. The count covers raster payloads passed to
IndexedDB and excludes metadata, browser implementation overhead and physical
disk I/O.
[Measurement and archive hashes](archive/qualification/2026-11-24-installed-chrome-asset-reconciliation-writes.json)

```sh
node scripts/check-asset-backups-installed.mjs --reuse-runtime
node scripts/measure-retained-asset-open.mjs --reconciliation-writes
```

## Installed stale asset reconciliation

Two extra valid PNGs entered the target after an exact reconciliation plan
had been retained in Chrome. The old compare fetched all 14 raster records
and delivered 20,994,520 payload bytes before refusing. The candidate refused
after reading the exact asset count and bounded metadata in the same write
transaction, with zero raster payload reads. Both refused runs issued zero
raster writes and left the changed target and the two retained inputs exact.

The fixture removed only its extra rows before a cold retry of the same
recorded decision. Both builds produced byte-identical queue and archive
results, exact cold restore and native image Undo and Redo. The counts cover
logical raster bytes delivered by IndexedDB in this workload.
[Measurement and archive hashes](archive/qualification/2026-11-24-installed-chrome-stale-asset-reconciliation.json)

```sh
node scripts/check-asset-backups-installed.mjs --reuse-runtime
node scripts/measure-retained-asset-open.mjs --reconciliation-stale-reads
```

## Installed upload queue writes

Cancel and retry calls on six uploaded rasters and retry calls on six pending
rasters left the queue unchanged. The earlier build submitted 18 asset rows
carrying 26,993,090 logical payload bytes to IndexedDB. The candidate
submitted zero asset rows for those calls. Both builds emitted all 18
existing status notifications.

A real cancel and retry on one pending raster still submitted two rows
carrying 2,999,284 bytes in both builds. The two complete backup snapshots
and native checkpoints had identical digests across the builds. Cold
restore kept the exact queue, receipts and native Undo and Redo. These
counts cover the raster payload on IndexedDB write requests.
[Measurement and archive hashes](archive/qualification/2026-11-24-installed-chrome-upload-queue-writes.json)

```sh
node scripts/check-asset-backups-installed.mjs --reuse-runtime
node scripts/measure-retained-asset-open.mjs --upload-queue-writes
```

## Installed continued generation reads

The V2 history and V1 predecessor in the Chrome workload shared five immutable
rows. The earlier build read 12 file records carrying 149,113 logical bytes
per snapshot. The candidate read the same seven unique records once, carrying
82,352 bytes. Cold open, backup export and reopening a separate restored store
agreed across all five IndexedDB snapshots.

The exact current and predecessor recovery hashes matched in both builds.
An intentionally mismatched predecessor digest still refused. Cold restored
native Undo and Redo preserved the original offline edit. The measurement
covers UTF-8 record bytes delivered by observed IndexedDB requests. Physical
I/O, memory and latency were outside its scope.
[Measurement and archive hashes](archive/qualification/2026-11-24-installed-chrome-continued-prefix-reads.json)

Build an installed editor using
`BREDITOR_EDITOR_ROLLOVER=1 node scripts/check-editor-package.mjs`, then run
the `reads shared immutable prefix` test with
`experiments/editor-browser-rollover/playwright.config.mjs`.

## Installed local checkpoint writes

The installed Chrome workload submitted six identical saves for each of
the original, document V1 and fingerprinted document V2 records. The earlier
build submitted 18 IndexedDB rows carrying 2,833,974 UTF-8 payload bytes.
The candidate acknowledged all 18 saves using the current durable row and
submitted zero writes. Each stored native checkpoint was about 154 KiB.

Two handles also alternated between different checkpoints for each family.
Both builds submitted the same six changed rows and exact payload sizes.
Cold reopen recovered the original bytes and replayed native Undo and Redo.
The counts cover logical UTF-8 payload bytes on checkpoint writes.
[Measurement and archive hashes](archive/qualification/2026-11-24-installed-chrome-local-checkpoint-writes.json)

Build the vanilla installed SDK with `node scripts/check-editor-package.mjs`
and run the `installed repeated local checkpoint saves` case in
`experiments/editor-browser/playwright.config.mjs` to repeat the verification.

## Installed pure raster archive reads

The pure archive reader verified 12 PNGs and admitted the same 17,998,473-byte
archive in both builds. Chrome observed 24 raster Blob constructions carrying
35,990,716 payload bytes in the earlier build and 12 constructions carrying
17,995,358 bytes in the candidate. Each build still read and verified all 12
payloads. The pure reader reuses the owned Blob created by image decode and
retains no decoded byte buffers across records.

All raster, archive and queue metadata digests matched, including the four
upload states. A cold restore recovered exact native image Undo and Redo.
The fixture also refused changed raster bytes and access after disposal.
The admitted raster stayed readable after removing the original selected
file and after rewriting a selected file wrapped in another Blob. These are
logical constructor payload counts for this workload. Physical
memory use and general latency were outside the measurement.
[Measurement and archive hashes](archive/qualification/2026-11-24-installed-chrome-raster-archive-reader.json)

```sh
node scripts/check-asset-backups-installed.mjs --reuse-runtime
node scripts/measure-retained-asset-open.mjs --archive-read-payloads
```
