# Runtime fault containment and WebKit recovery

This is a recovery improvement, not a claim that the original intermittent
clipboard/caret or Link Undo faults have been explained. The separate
[boundary investigation](WEBKIT_ACTION_STATE_REGRESSION.md) retains those
observations and the descriptor transport mitigations.

## December 18: engine fault narrowed, startup retry added

Record: [2026-12-18 WebKit idle Object.is fault](archive/qualification/2026-12-18-webkit-idle-object-is-fault.json).

### What the historical faults are

- **Initial-projection rejection.** Startup returned
  `engine_bootstrap.invalid_initial_projection` or
  `engine_bootstrap.invalid_profile_descriptor` before the editor was live.
  This happened in the selection stress fixture (November 23) and in two
  release-verifier fixtures (the Link and color fixtures).
- **Original editing faults.** A live editor faulted when a JavaScript
  validator rejected a value the Rust core had produced:
  - the warm Link fixture's first Undo (`toolbarDispatchFailed`, September 28);
  - clipboard continued typing (`queueUncertain` with "Wasm projection update is
    invalid", October 2);
  - selection-endpoint rejection during formatted clipboard Link Undo/Redo;
  - list projection updates (`projection.invalid_update` and
    `projection.invalid_shape`, October 5 and 12).

All of these follow one pattern. The JavaScript boundary validators read
numbers that the Rust core produced deterministically, and the validator
reached a wrong verdict.

### Cause: a JavaScriptCore defect, also present in Safari's engine

The reduced case has no browser, DOM, Wasm or imports. It is the
self-contained file `tests/browser/diagnostics/jsc_idle_object_is_repro.js`. It
compares a `DataView` double 2048 with the int32 literal 2048 using `Object.is`.
It also yields to a 4 ms timer every ten iterations.

- **Both engines fail.** It fails in Playwright's WebKit 2336 `jsc` shell. It
  also fails in the system JavaScriptCore of macOS 26.6.2, which is Safari
  26.6.2's engine. In both, `JSC::objectConstructorIs` uses the same
  `scvtf`/`fcsel` decode sequence. The earlier native captures showed this
  select taking the wrong operand.
- **Node.js 22 (V8) does not fail.** It passed all 200 cases of the same
  bundle.
- **The trigger is the first check after a real timer sleep.** 40 of 42
  failures were the first check after a yield. The loop must also be compiled:
  Baseline JIT alone is enough. With JIT disabled, all 40 cases passed. With
  microtask-only yields, all 60 passed. With 0 ms timers, all 30 passed.
- **The same instructions pass in plain C.** We ran the exact decode sequence
  in C after a 4 ms `nanosleep`, with and without `MAP_JIT` write toggles.
  We also kept callee-saved FP registers live across the sleep. All 240,000
  checks passed. The engine's execution context is required, and the
  instruction that first goes wrong is still not identified.
- **The failure rate depends on host load.** At load average about 15, 6–15%
  of 10,000-iteration cases failed. At load 30–50, about 1% failed.

Breditor's code is not the cause. The remaining fix belongs upstream. The
self-contained file could serve as a WebKit bug report, but the owner decided
on 2026-12-23 not to file one. The mitigation below stays in place as the
supported workaround.

### Mitigation

1. **Startup retry.** `@breditor/browser` bootstrap and profile preflight now
   retry once on those two rejection codes. The retry is a complete,
   independent attempt, because the rejected attempt has already released every
   generated handle. A correct engine rejects the same input strings again. In
   that case, the original rejection is returned unchanged. Core errors and
   other boundary codes are never retried. A recovered open reports the first
   rejection in `startupRecovery` (`kind: "engineBoundaryRetry"`), on the
   successful `BreditorBrowserEditor.open()` result. Record it as engine-fault
   evidence. A double failure needs two independent faults in a row.
2. **Negative-zero checks.** Boundary validators no longer call
   `Object.is(value, -0)`. That call reaches the same native SameValue path
   with an int32 operand. A misread there could turn a valid `0` into a
   rejection. The new private `isNegativeZero` helper uses strict equality and
   the IEEE sign byte instead.
3. **Live repair of rejected updates and selections (December 19).** When a
   live editor's validator rejects an incremental projection update from the
   core, the command adapter reads the complete projection once more at the
   exact successor observation. That read goes through the same validators as
   startup. If it validates at exactly the successor snapshot and in the same
   projection family (base, text blocks, flat lists or nested lists), the
   adapter fully re-renders it, restores the core selection and continues.
   When the core selection read after a command is rejected, the adapter reads
   the selection once more. Both repairs are bounded: one attempt per update or
   selection read. They never run after a core error (an `error` status from
   the command, the projection read or the selection read), after a shape or
   ownership violation, or when the rejected handle did not release normally.
   The repair is available only to engines minted by browser bootstrap; an
   advanced adapter built on another engine view keeps the original fault. A second rejection faults the editor exactly as before, and the
   fault backup below still applies. `BreditorBrowserEditor.getEngineBoundaryRepairs()`
   reports `{projectionUpdates, selections, actionStates}` counts. Any nonzero
   count is evidence of this engine fault. Covered failure modes: the rejected
   incremental update behind clipboard `queueUncertain` and list
   `projection.invalid_update`/`invalid_shape` during editing, the
   selection-endpoint rejection, and a rejected toolbar action-state read
   (mitigation 6). A misread that makes a wrong value *pass* a validator cannot be
   detected here.
4. **Rich runtime startup retry.** `@breditor/editor` opens rich editors
   through its own native profile, not through `@breditor/browser` bootstrap.
   Its startup validator is the inline-presentation check of the native
   catalog (the October 15 `invalid integer domain` startup rejection). The
   local, local document, shared and shared document openings now validate
   that catalog once more when the first validation rejects it with a
   `Rich inline presentation:` error or the standard revision check. If the
   retry passes, the opening continues and calls the optional
   `onStartupRecovery` option with
   `{kind: "engineBoundaryRetry", rejected: "rich_presentation.invalid_catalog"}`.
   Otherwise the original error is thrown. The rich runtime renders full views
   from JSON, so it has no incremental projection update to repair.
5. **Fewer `Object.is` calls.** The nested-list topology check compares list
   starts with `===`, the action-state value comparison uses strict equality
   plus the reciprocal for signed zero, and rich custom-block attribute admission
   uses the sign byte for negative zero. None of these call `Object.is` any
   longer. The remaining validators already used strict equality or
   `isNegativeZero`.
6. **Toolbar action-state re-read (December 19).** The toolbar computes each
   button's enabled and pressed state from a complete action-state read at
   the current observation. When a boundary validator rejects that read
   (`action_state.invalid_wasm_view`), the adapter reads the action states
   once more at the same observation and publishes the re-read if it
   validates; `actionStates` counts it. This covers the startup read and every
   read after a command. It never re-reads after a core `error` status, after
   an ownership fault (an aliased or protected handle, or a generated handle
   that did not release normally), or when the adapter's state changed during
   the read. A second rejection keeps the previous containment: the toolbar
   keeps its last good state, marked stale, and fails closed, while the editor
   stays live; at startup, `open()` still fails with
   `browser_editor.action_state_failed`. A later valid read makes the toolbar
   fresh again. The re-read needs no bootstrap reader, so it also applies to
   advanced adapters; an action-state rejection never used the fault backup.

Unit tests inject a one-shot misread into an update, a full re-read, a
selection, an action-state read and the rich catalog, and check both the
repair and that a second rejection still faults or stays contained. The
real-browser spec `tests/browser/action-state-boundary-repair.spec.ts` runs the
toolbar action-state re-read against the shipped Wasm engine in Chromium,
Firefox and WebKit. It injects the misread's effect (an entry count read as
2048) into real generated results, so it proves the repair path, not that
WebKit produces this misread there. With the re-read disabled, its WebKit
startup case fails with `browser_editor.action_state_failed`. No real-browser
test reproduces the engine fault itself: the reduced case is a 1–15% per-10,000-check
shell event, and no live repair has yet been observed in an uninjected WebKit run.

### Supported environment (owner-approved 2026-12-19, reworded after live repair)

> Breditor supports WebKit through Safari, and runs WebKit qualification in
> Playwright's WebKit build. Both ship a JavaScriptCore defect. After a page
> has been idle on a timer, the first `Object.is` of an int32 against a double
> can return the wrong result. Breditor guards its startup boundary against
> this with one independent retry, and reports a recovered start. In editors
> started through the browser bootstrap, an editing fault from this misread is
> repaired once by a full projection re-read. A second rejection, a core
> error, and advanced adapters on other engine views are still contained by
> the fault backup: the editor stops accepting edits and offers a session
> backup. A WebKit-only failure counts as this engine fault, not a product
> defect, only when all of these hold:
> - a boundary validator rejected a value the Rust core produced;
> - the failure does not reproduce on retry;
> - it does not reproduce in Chromium or Firefox.
>
> Any other failure stays a product defect.

The owner first approved this statement on 2026-12-18, when editing faults
were contained but not repaired, and approved this rewording on 2026-12-19. The
toolbar action-state re-read (mitigation 6) did not change the wording. A
rejected action-state read in a live editor does not fault it or offer the
fault backup; it leaves the toolbar stale. Before mitigation 6 that happened
after one rejection, and now it happens after two.

## Overlapping default Wasm startup

A slow default `@breditor/wasm` initializer could publish a second WebAssembly
instance after another initializer had already created a live editor. Owner
handles still referenced the first instance's memory. The generated glue now
keeps the first published instance and returns its exports to the later call.

The installed package smoke creates a live owner while a second initializer is
pending. It checks both an async winner and a sync winner, and compares the
live owner's checkpoint bytes after the delayed initializer completes.

On November 23, 2026, a controlled loopback check reproduced both orders in
Chromium 151.0.7922.34, Firefox 153.0 and WebKit 26.5 on arm64 macOS 26.6.2.
Both orders preserved export identity and the live checkpoint in all three
engines with the glue repair. Both variants ran the same Wasm bytes
(`fe2a85b39cf4003d5767307d668fc897b7f9f514ecb45c20c7adbc2e0199c91a`).
The historical intermittent projection rejection and original spontaneous
editing fault still require separate qualification.

## Fresh document startup

The selection oracle now repeats the fresh document seed independently of its
checkpoint-restore workload. Each of 160 starts checks the original text,
zero revision, lineage and absence of formatting in the initial projection.

On November 30, 2026, WebKit passed 20 fresh-context batches in the production
bundle and another 20 in the diagnostic build. Installed Safari 26.6.2 passed
20 consecutive batches in a single tab with the same production bundle. Each
run completed 3,200 fresh starts. The production JavaScript SHA-256 was
`8a79a2bb783cb3c900287869fed26c051bfdefa804e7fdff688d784a26945929`.
The diagnostic JavaScript SHA-256 was
`ea52fc573b1d2338f0b5eb0236804b2c4500eadd2d182a0da700aa9e1f70208a`.
Both builds used Wasm SHA-256
`fe2a85b39cf4003d5767307d668fc897b7f9f514ecb45c20c7adbc2e0199c91a`.
The historical projection rejection remains unresolved.

## User-visible containment

A runtime fault still disables editing and tears down the command queue and
toolbar. The React reference integration now exposes **Download session backup**
for that fault even when autosave is idle, scheduled, or disabled. It instructs
the user to keep the owner open, download before reloading, and use **Recover a
session backup** to open an independent editor.

Export uses the existing Rust-owned Session Checkpoint path. It does not scrape
DOM, retry the failed command, restart the owner, grant storage write authority,
or resolve an uncertain command outcome by guessing. The checkpoint contains
the actual validated session frontier, including typed values, selection, and
retained undo/redo history. Backups include deleted text and must be kept private.
The recovered editor has autosave disabled and cannot overwrite the original
slot. Its changes need another explicit backup before closing or reloading.

If the engine/adapter cannot safely export a checkpoint, the button reports
unavailability and keeps the owner alive. This is not guaranteed recovery from
engine corruption, unavailable Wasm, browser crashes, or a closed tab. A
successful download request is not confirmation that the user saved the file.

## Reproduced recovery blocker

The new demo test deliberately adds uncommitted DOM text and dispatches Undo
in the same synchronous task. Canonical-DOM admission rejects it with
`toolbarDispatchFailed`; no semantic command is retried. This is deterministic
fault injection, not a reproduction of the original unexplained trigger.

Chromium and Firefox could export and reopen the resulting backup. WebKit
repeatedly rejected recovery with `browser_editor.initial_selection_failed`.
Temporary diagnostics narrowed this to `selection.dom_read_failed` while
capturing the previous native selection, before installing the recovered one.

Immediately before Link-form disposal, the focused input and all four native
selection endpoints belonged to that form; the recorded anchor/start were its
label. After removal, WebKit retained
anchor/focus at offset 1 in the empty toolbar mount while `getRangeAt(0)` pointed
at the document root at offset 0. The selection bridge correctly rejected that
incoherent, outside-target selection; weakening that check would be unsafe.

Clearing only the editor host's owned selection did not fix this. Clearing the
form's wholly owned range before removing the form did: three normal WebKit
repetitions passed. A negative-control transform disabling only that form
cleanup restored the same recovery failure. The preserved local traces are
`/tmp/breditor-fault-recovery-selection-failure.zip` and
`/tmp/breditor-form-cleanup-negative-control.zip`.

## Cleanup contract and regression coverage

The internal `clearOwnedNativeSelection` helper uses native DOM intrinsics.
It clears only a single range whose anchor, focus, start, and end all belong to
the retiring subtree. It preserves foreign/cross-host selections, does not trust
own-method shadows, and contains cleanup exceptions so disposal still completes.
It runs before a toolbar form is removed and before a faulted editor host becomes
inert. It does not change Rust selection, history, or selection admission rules.

Tests cover owned/caret/foreign/cross-host teardown, method shadows, fault backup
visibility independent of persistence state, and honest export unavailability
without restart or persistence retry. The real-browser recovery test checks
exact checkpoint re-encoding, typed Link undo and redo, a retained Bold redo
branch, continued faulted status of the original owner, exclusion of injected
DOM text, and a separate fresh reader observing the original saved slot.

Forty focused WebKit main-demo repetitions passed during this investigation,
without reproducing the original spontaneous Undo fault. That negative result
does not close the original issue. The new deterministic regression establishes
the narrower recovery guarantee above.

## Repeat the installed network lifecycle

After preparing the installed application browser inputs, run two to five
fresh rounds of the network demo and first-party pilot in the configured
Chromium, Firefox, and WebKit projects:

```sh
node scripts/check-application-network-browser.mjs --lifecycle-repetitions 2
```

Each round must execute every discovered case once. The runner keeps the
source and installed input hashes, per-round reports and failure traces in one
new `target/installed-network-lifecycle-*` directory. A failing round remains
visible and causes a nonzero result, including when another round passes.
This exercise covers automated lifecycle behavior. Native Safari, system
clipboard and physical input require their own evidence.

## Verification and remaining release blocker

The release verifier passed native Rust and real Wasm-target tests, 1,242
TypeScript tests, strict lint/docs/types, clean packed consumers, reproducibility,
all 227 unchanged ABI signatures, and production size budgets. It then stopped
in the browser matrix: 83 passed and one WebKit Link fixture rejected startup
with `browser_editor.engine_bootstrap_failed`, before its interaction began.
The trace is retained at
`/tmp/breditor-webkit-startup-failure-during-recovery-gate.zip`; the harness now
includes the public cause code in this failure message.

An independent 39-case demo run passed 38, including fault recovery in all three
engines, but the WebKit color test rejected startup with
`engine_bootstrap.invalid_profile_descriptor`. Its trace is retained at
`/tmp/breditor-profile-rejection-during-recovery-demo.zip`. Twenty focused Link
runs with diagnostics and three 10,000-read isolated descriptor runs passed
without reproducing the rejection. A subsequent uninstrumented complete browser
recheck passed all 84 cases. Those later passes do not erase either failure.
The final uninstrumented recovery-only matrix passed three repetitions per
engine (9 cases), including byte-exact checkpoint round-tripping and history
recovery. Its runtime was 55.4 seconds under the unchanged test limits.

The full release verifier therefore is **not recorded as passing** for this
checkpoint. The new recovery blocker has a reproducer and negative-control proof;
the intermittent startup and original editing triggers still require explanation.
Startup rejection has no live owner to export, so the runtime backup UI is not
a remedy for it. No validation was relaxed, retry added, or timeout raised.

## October 15 local structural SDK qualification

A later 84-case installed SDK attempt passed 83 cases but rejected WebKit
startup after the existing V1 inherited-style test reloaded its saved session.
All eighteen new structural V2 executions passed in that attempt. The failed
page had fetched its matching modules and Wasm successfully; the trace records
`TypeError: Rich inline presentation: invalid integer domain`, not merely an
expired readiness assertion. The failure is in the schema presentation boundary,
before the reopened editor becomes ready. The rejected value and failed numeric
predicate were not captured, so neither an engine cause nor a document/format
cause has been established.

The original trace, error context and installed-consumer manifest are retained at
`target/structural-v2-local-development/webkit-v1-typing-reload-startup/`.
The captured local Wasm is 4,217,856 bytes with SHA-256
`93fcccb3a48ccd2713174c8602db3d9d3a27ad80d19da974c691b19162de12fb`.

The same integer rejection now includes an immutable diagnostic cause containing
only type, numeric value/bits, schema bounds and predicate results. Supplied
strings, format literals and document text are excluded. The original admission
predicate still decides rejection; diagnostic rechecks do not admit the value,
retry construction or substitute another runtime. The installed test attaches
this metadata on failure without suppressing the unhandled rejection.

Forty fresh-context typing/history/reload follow-ups against that diagnostic
candidate passed without reproducing the rejection. This is a negative
investigation result, not repair proof. Integer-bound and diagnostic-redaction
regressions are in the local presentation browser suite. The historical fault
and this unexplained startup observation remain open regardless of subsequent
passing qualification runs.
