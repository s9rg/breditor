# Breditor V1 release plan

This is the short, current plan. The dated journal of earlier rounds
(September to December 2026) is archived in
[archive/V1_RELEASE_PLAN-journal-2026.md](archive/V1_RELEASE_PLAN-journal-2026.md).
The [readiness ledger](v1-readiness.json) is the source of truth for status;
when this page and the ledger disagree, the ledger wins.

```sh
npm run audit:v1   # node scripts/check-v1-readiness.mjs: prints the open gaps and gates
npm run check:v1   # fails until every feature row and gate passes
```

## Current state

Source version `0.3.0-rc.1` is the first V1 release candidate; it is not tagged
yet. The target is feature parity with
Tiptap 3.35 and CKEditor 5 v49.1 (see [catalog baseline](V1_CATALOG_BASELINE.md)).
The [readiness ledger](v1-readiness.json) tracks 57 capability groups and 241
catalog acceptance cases. `npm run audit:v1` reports the current feature counts
and qualification gates. Every Tiptap (93) and CKEditor 5 (160) catalog entry
maps to at least one case.
- **Gates passed (5 of 12):** `catalog-coverage`, `distribution`,
  `dependency-and-license-review`, `integration-docs-and-support`,
  `release-ci`. The RC rechecks each of them against the final archives.
  `release-ci` passed on 2026-12-08: all 855 engineering stages of that
  plan had passing runs on candidate `f715175`. The full plan on `main` now
  has 756 stages; the release-candidate and qualify tiers run all of them
  except the separate reviewed-ledger stage.
- **Gates open (7 of 12):**
  - `compatibility`: the V1 source API surface was approved on 2026-12-07.
    The October 18 shared input-rule readers cannot be recovered. The original
    hosted f715175 SDK is now the pinned combined shared input-rule reader,
    and the owner accepted it in their place on 2026-12-18. Its shared upgrade
    and rollback routes for input-rule journals pass locally and hosted: the
    scheduled nightly run 51073141638 on `b045fca6` (2026-12-22) passed the
    pinned-reader stage and the three-engine browser cases. Final RC
    qualification remains. Historical fixtures for ABI 2 to 4 and earlier
    languages and journals already restore or refuse on purpose.
  - `browser-reliability`: the owner approved the WebKit supported-environment
    statement on 2026-12-18 and its rewording on 2026-12-19
    (section "Supported environment" of [WebKit fault recovery](WEBKIT_FAULT_RECOVERY.md)).
    Final RC browser qualification and repeated native Safari sessions on the
    RC build remain.
  - `accessibility-input-mobile`: the automated keyboard, accessibility-tree,
    composition and emulated-touch checks on the final integrated artifact.
  - `performance-and-size`: latency and memory budgets on named hardware were
    approved on 2026-12-07 ([approved budgets](SIZE_BUDGETS.md#approved-v1-performance-budgets)).
    Runs at the remaining supported limits and the final candidate
    measurements remain.
  - `public-relay-hardening`: TLS, identity and tenant integration, quotas,
    containment and deployment tests for a public relay. The deployment
    target is one Linux x64 VM running the reference systemd unit, rooms on
    local SSD (ext4 or xfs), backups to S3-compatible object storage (owner
    decision 2026-12-23).
  - `storage-lifecycle`: a supported document lifetime, log rotation, asset
    retention and coordinated restore drills.
  - `final-rc`: waits on every other gate and on the manual physical-device,
    OS-input and native Safari checks (Windows IME waived on 2026-12-23) listed under
    [Known risks and manual checks](#known-risks-and-manual-checks).

Each ledger row's `current` field says what holds now and its `acceptance`
field says what closes it. `npm run audit:v1` lists every partial feature.

### Approved scope reduction

On 2026-11-27 the owner removed these requirements from V1. No catalog
capability was excluded.

- The real-application pilot gate. The pilot workspace stays as a demo and its
  automated checks still run.
- Qualification by outside people: real screen readers, physical IMEs, device
  testers and independent collaborators. The accessibility gate requires
  automated keyboard, accessibility-tree, composition-event and emulated touch
  checks on the final artifact instead.
- Independent-writer credential recovery in the storage gate, and the
  independent-consumer wording in the distribution gate.

## Release process

Checks run in tiers. Each tier runs the cheaper checks before the expensive
ones, and only a release candidate pays for full qualification.

1. **Local, before every commit.** For Rust changes, run `cargo fmt`,
   `cargo clippy` and `cargo test` as listed in
   [CONTRIBUTING.md](../CONTRIBUTING.md#webassembly-api-declaration). Also run
   the focused `npm`/`node --test` checks for the files you changed.
2. **PR CI, on every pull request.** [pr-checks.yml](../.github/workflows/pr-checks.yml)
   runs the vitest suites, the size gate and locked Cargo resolution.
   [pr-readiness.yml](../.github/workflows/pr-readiness.yml) runs the ledger
   audit and the runner contract tests. `main` must stay green. See
   [Pull request CI](../CONTRIBUTING.md#pull-request-ci).
3. **Nightly tier, daily on `main` or on demand.** The
   [candidate workflow](../.github/workflows/candidate-qualification.yml) runs
   the `native` shard (Rust format, clippy and tests with the relay suite),
   the numbered script-contract groups, `default-matrix` (strict CSP
   included), `editor-browser-matrix`, `rich-browser-matrix` and
   `shared-browser-matrix` in one dispatch (`-f tier=nightly`). Dispatch a
   single focused profile or shard when a change touches that area. Tiers,
   profiles and shards are described in
   [V1 candidate checks](V1_CANDIDATE_CHECKS.md#nightly-release-candidate-and-qualify-tiers).
4. **Release-candidate and qualify tiers, only at a release candidate.** One
   manual dispatch with `-f tier=release-candidate`, or `-f tier=qualify` for
   the frozen pre-tag run, runs all 144 shards of the `full` profile, the
   browser and installed-performance profiles, and
   `portable-relay-recovery` with the Linux cold-start budget on the exact
   candidate commit:
   1. Freeze one candidate commit (a `freeze/` branch at that SHA; nothing
      merges to `main` until the tag is pushed).
   2. Dispatch the `qualify` tier (owner decision 2026-12-24) and the
      gate-specific workflows on the frozen commit. `qualify` runs exactly the
      release-candidate jobs, but its `plan` job runs the plain, non-failing
      readiness audit instead of `--require-pre-rc`, because the open gates
      close from this run's own results. `gh run rerun <id> --failed` on the
      same frozen commit is allowed for flaky jobs; cite the run ID and the
      attempt. Review the results together with the native browser, device,
      clean install, upgrade and rollback records.
   3. Record the results, the device and native Safari records and the ledger
      edits against the frozen commit on one open ledger PR. Do not merge it
      yet. With that PR's ledger, `node scripts/check-v1-readiness.mjs
      --require-pre-rc` must pass: every feature row implemented, and only
      `final-rc` open. The strict check and the `release-candidate` tier
      still guard the tag.
   4. Push the reviewed RC tag from the frozen commit first, then merge the
      ledger PR with the tag target, archive and binary hashes and the
      approval in the `final-rc` row (owner decision 2026-12-24). Then
      `npm run check:v1` must pass.
   5. Package publication and public deployment need separate approval.

   The dated supported-limit records (2026-12-19 to 2026-12-24,
   [coverage map](archive/qualification/2026-12-24-supported-limit-coverage.json))
   carry over to the RC; they are not rerun on the frozen commit (owner
   decision 2026-12-24). The hosted runs and the nightly installed-editor
   limit suites re-prove correctness at the frozen commit.

## Known risks and manual checks

Owner decisions 2026-12-08:

- **Real-device touch check (release checklist item).** Touch block dragging is
  qualified in CI with Playwright touch emulation (iOS WebKit and Android
  Chromium device profiles). On the frozen pre-tag commit, a person repeats
  the long-press block drag on one physical iOS device (the iOS Simulator is
  accepted by owner decision 2026-12-24) and one physical Android device. The
  result is recorded in the `final-rc` row on the open ledger PR, which merges
  after the tag is pushed. A failure is triaged like any other
  release-candidate finding.
- **Translations are not native-reviewed (known risk).** V1 ships the German,
  French, Spanish, Ukrainian and Arabic UI catalogs checked only by the
  contract tests ([UI_LOCALIZATION.md](UI_LOCALIZATION.md#shipped-translations)).
  Native-speaker review is planned after V1; wording problems are fixed as
  ordinary string edits.

Owner decision 2026-12-12:

- **Real-device OS input check (release checklist item).** OS input on a
  selected atom or at a gap is qualified in CI with simulated input in
  Chromium, Firefox and WebKit on macOS: synthetic composition events,
  `insertText` and `insertReplacementText`. On the frozen pre-tag commit, a
  person repeats three things on physical setups. The result is recorded in
  the `final-rc` row on the open ledger PR, which merges after the tag is
  pushed:
  - macOS dictation replacing a selected image and typing at a gap. **Waived
    for V1 (owner decision 2026-12-27)**, see below;
  - a mobile soft keyboard (one iOS and one Android device) doing the same;
    the iOS Simulator's software keyboard is accepted for iOS (owner decision
    2026-12-24), and Gboard in the Android Emulator for Android (owner decision
    2026-12-26);
  - Windows IME composition (Japanese or Chinese) doing the same. **Waived
    for V1 (owner decision 2026-12-23):** V1 relies on the automated
    composition-event tests in Chromium, Firefox and WebKit, and Windows IME
    composition on real hardware is documented as unverified. The RC device
    record marks this item "waived" unless a Windows result is submitted.

  A failure is triaged like any other release-candidate finding.

  Both real-device items use the [RC device checklist](RC_DEVICE_CHECKLIST.md).
  `npm run rc:device-check` serves a guided check page to the devices, and
  `npm run rc:device-check:record` writes the dated record that the `final-rc`
  row cites.

Native Safari (`browser-reliability`):

- **Native Safari check (release checklist item).** Trusted clipboard input
  needs installed Safari on a Mac, so hosted CI cannot run it. On the RC build
  the three native Safari clipboard trials and the two-tab autosave trial run
  on the Mac
  ([manual clipboard qualification](MANUAL_CLIPBOARD_QUALIFICATION.md#qualify-a-new-release-candidate-in-safari)).
  A person can run them, or `scripts/qualify-native-safari-webdriver.mjs`
  can drive them through `safaridriver` in repeated sessions
  ([automated run](MANUAL_CLIPBOARD_QUALIFICATION.md#run-the-safari-trials-automatically)),
  and the report is recorded in the `final-rc` row. The automated run is
  re-runnable on the frozen pre-tag commit. Some steps stay manual:
  enabling remote automation, handoff in a person's own standard window
  with persistent website data, clipboard exchange with other applications
  and mouse or context-menu clipboard commands.

The `final-rc` row's acceptance names all of these checks and states the
Windows IME waiver, and `scripts/check-v1-readiness.mjs` refuses a ledger
whose `final-rc` acceptance drops a required check or the waiver.

Owner decisions 2026-12-23:

- **Windows IME waived (known risk).** See the OS input item above.
- **WebKit `Object.is` defect not filed upstream.** The owner decided not to
  file the JavaScriptCore idle `Object.is` defect with WebKit. The startup
  retry and editing repair workarounds stay
  ([WebKit fault recovery](WEBKIT_FAULT_RECOVERY.md)).
- **Public relay deployment target.** One Linux x64 VM running the reference
  systemd unit (`experiments/relay/deploy/breditor-relay.service`), with the
  rooms directory on local SSD (ext4 or xfs) and room backups sent to
  S3-compatible object storage. It is the target of the final `--remote`
  restore rehearsal ([storage restore rehearsal](STORAGE_RESTORE_REHEARSAL.md)).
  Public serving is supported on Linux only, and relay worker confinement is
  on by default there; macOS is a development platform
  ([private relay deployment](PRIVATE_RELAY_DEPLOYMENT.md#host-confinement)).

Owner decisions 2026-12-24:

- **iOS Simulator as proof for the physical iOS checks.** The two iOS
  checklist items, `touch-block-drag-ios` (long-press block drag) and
  `os-input-ios-keyboard` (soft keyboard replacing a selected image and typing
  at a gap), may run in Safari in the iOS Simulator instead of on a physical
  iPhone or iPad ([RC device checklist](RC_DEVICE_CHECKLIST.md)). The Android
  items are covered by the 2026-12-26 decision below; macOS dictation still
  needs physical hardware.
- **Record order.** The frozen-run results, device records and ledger edits
  stay on an open PR. The tag is pushed from the frozen commit first, then
  that ledger PR merges (see the release-candidate steps above).
- **Supported-limit records carry over, and failed jobs may be rerun.** The
  dated supported-limit records are not rerun on the frozen commit.
  `gh run rerun --failed` on the same frozen commit is allowed for flaky jobs.
- **Chromium renderer crash near 10,000 Undo entries (known risk).** The
  installed `undo-capacity` workload crashed the Chromium renderer once, just
  after reaching the 10,000-entry local Undo limit. That was one of the first
  seven Chromium runs, and none of 23 later runs crashed. The crash report
  traces it to a failed V8 background-compiler check on a worker thread while
  the host was under memory pressure, with no out-of-memory handler, Wasm
  trap or Breditor code on its stack. This is treated as an engine fault, not
  a Breditor defect. Memory-after-GC checks show retained memory stays
  bounded past the limit: after garbage collection the JS heap grew by
  0.21–0.22 MiB, the DOM stayed at 4,271–4,272 nodes and Wasm memory stayed
  at 10.2 MiB once the Undo walks had finished. The 10,000-entry Undo limit
  is unchanged. See the `crashInvestigation` section of the
  [qualification record](archive/qualification/2026-12-23-installed-undo-capacity-latency.json)
  and [Local Undo capacity](SIZE_BUDGETS.md#local-undo-capacity-and-shared-undo-window).

Owner decision 2026-12-26:

- **Android Emulator as proof for the physical Android checks.** The two
  Android checklist items, `touch-block-drag-android` (long-press block drag)
  and `os-input-android-keyboard` (soft keyboard replacing a selected image
  and typing at a gap), may run in Chrome with Gboard in the Android Emulator
  instead of on a physical phone ([RC device checklist](RC_DEVICE_CHECKLIST.md)).
  With the iOS Simulator decision above, only macOS dictation still needs
  physical hardware.

Owner decisions 2026-12-27:

- **macOS dictation waived (known risk).** V1 relies on the automated
  `insertText` and `insertReplacementText` tests in Chromium, Firefox and
  WebKit. Dictation on a real Mac is documented as unverified, and the RC
  device record marks the item "waived" unless a Mac result is submitted. No
  remaining checklist item needs the owner's hardware.
- **Live image provider checks waived (known risk).** The CKBox, CKFinder 3
  and Uploadcare adapters ship tested only against mocked services and local
  fakes. The [live check](LIVE_IMAGE_PROVIDER_QUALIFICATION.md) stays available
  for anyone with accounts.
- **Demo site.** The showcase is published on GitHub Pages by the manual
  [Demo site workflow](../.github/workflows/pages.yml). This does not approve
  package publication or the RC tag.

## How evidence is recorded

During the alpha, a CI result is cited in the ledger as a GitHub Actions run
reference. Hosted artifacts are not downloaded, authenticated by digest or
committed. A row's `evidence` array mixes repository paths (code, tests and
docs that implement or describe the capability) with run references:

```json
{"run": 46741762618, "workflow": "Candidate qualification / default-matrix",
 "commit": "775619ca419e53a2f5071beb09756e88970051dc",
 "summary": "Strict CSP stages passed with 27 csp-matrix results in three engines."}
```

`scripts/check-v1-readiness.mjs` requires exactly these four fields, a
positive run ID, a full 40-character commit SHA and a summary of at most
400 characters. It rejects a run cited twice in one row. It does not contact
GitHub. A reviewer opens
`https://github.com/s9rg/breditor/actions/runs/<run>` to check the result.
Runs are retained for GitHub's log retention period.

To record a result:

1. Copy the run ID from the Actions page of a passing run on the commit you
   reviewed.
2. Add the run reference to the gate or feature row's `evidence`, and update
   the row's `current` text if the status changed.
3. Run `node scripts/check-v1-readiness.mjs` and
   `node --test scripts/check-v1-readiness.test.mjs`.

Do not commit result files. [docs/qualification/](qualification/README.md) is
frozen to six inputs that scripts still read, and earlier dated records are in
[docs/archive/qualification/](archive/qualification/). Local diagnostic
recorders write under `target/`.

Strict provenance returns at the 1.0 release candidate: exact-commit
coverage of every stage, archive and binary hashes, and retained artifacts.
`scripts/check-candidate-coverage.mjs --require-hosted` remains available for
that review.
