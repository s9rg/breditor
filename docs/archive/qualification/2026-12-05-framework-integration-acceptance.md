# Framework integration acceptance

The framework integration feature group meets its four acceptance criteria.
The framework example PR landed
`63795ad9385529f3bc55556070ae487fea7375cf` in merge
`2290806bdcf3906e648f0a32c6d27d334571afa2`. The examples, workspace lock,
installed-example harness and browser spec match that source at the reviewed
main revision `bbf596d401c2999b79756bd5c2cdc7c908e66adf`. [PR #506](https://github.com/s9rg/breditor/pull/506)

## Installed React and vanilla examples

- The React SDK example imports `@breditor/editor/react`. Its browser cases
  verify live read-only policy, exact checkpoint and future Redo after reload,
  and preservation of the previous checkpoint and current text through
  storage read and save failures. [React SDK example](../../examples/react-sdk/)
- The vanilla example uses `mountLocalEditor`. Its smoke case checks edits,
  live read-only policy, exact reopen and repeated cancellation followed by a
  single active mount. [Vanilla example](../../examples/vanilla/)
- The installed checker packs the three SDK packages into independent
  consumers, checks their resolved registry artifacts against the workspace
  lock, type-checks, and verifies that bundled modules come from each
  consumer. The clean local run accepted all 15 cases across Chromium,
  Firefox and WebKit for React, vanilla, Custom Element and Vue. The hosted
  `installed-feature-browser` profile includes the installed checker and
  retains its receipt. [Browser cases](../../tests/framework-examples/examples.spec.ts)
  [Qualification profile](../V1_CANDIDATE_CHECKS.md#installed-feature-browser-checks)

## Lifecycle hooks

- The private SDK exposes local and durable shared imperative and React
  entry points. The local mount handle provides readiness, live updates and
  synchronous idempotent destruction. It cancels pending startup, disposes
  late owners, rejects a second active mount and serializes reuse of the
  same host after destruction. [SDK lifecycle API](../../packages/breditor-editor/README.md#lifecycle-api-decision)
- The hosted installed SDK matrix on
  `f715175d97f20d5fa1048f8303c7199215038d81` recorded 39 passing cases in
  `editor.spec.mjs` and 24 in `shared-lifecycle.spec.mjs` across the same
  three engines. The suites cover exact local reload, React rerenders and
  key changes, cancellation, duplicate writers, IndexedDB upgrade retention
  and recovery after a quota-failed shared close. [Hosted SDK matrix](https://github.com/s9rg/breditor/actions/runs/47455043427)

## Inert data rendering

- The `@breditor/editor/static` entry renders validated document data without
  a browser DOM or an editor owner. The installed SDK receipt from the same
  hosted matrix recorded 30 modules and zero Wasm assets in the static publishing
  bundle. The local installed SDK check on those bytes matched the React and
  vanilla static HTML exactly for a plain document and verified the separate
  live editor's SSR startup placeholder. [Static rendering contract](../STATIC_RENDERING.md)
  [Installed bundle check](../../scripts/check-installed-static-bundle.mjs)
  [React parity tests](../../packages/breditor-editor/tests/static_document_react.test.tsx)

## Other framework adapters

- The adapter docs assign the host responsibility for the mounted element,
  startup cancellation and teardown, initial and live configuration, outward
  change notifications, and a separate static SSR preview. They give Vue 3,
  Svelte and Angular examples. The Vue and Custom Element projects are
  runnable examples of the imperative adapter, with the stable contract at
  the SDK's vanilla and React entry points. [Adapter responsibility](../STATIC_RENDERING.md#adapter-responsibility-for-other-frameworks)

## Evidence and release scope

- The exact local example receipt has SHA-256
  `6a010c7b4e0530d352a082f77d7d02b5495e7879a8fe8130d2e8f0d14ce45077`.
  Its source is the clean example commit `63795ad9`. All three tested local
  SDK archive hashes match the hosted `f715175` SDK matrix. The hosted matrix's
  browser report has SHA-256
  `8c93d83ce1e1b396638be945971059ed3f0ac21ac91638389286773e19679169`,
  and its installed SDK receipt has SHA-256
  `3a9d7eebe058c5ae2b302bd9b3c74211fe501611a765bc101129928895391db5`. [Exact local receipt](2026-12-05-local-installed-framework-examples.json)
- The hosted installed-feature run on exact example commit `63795ad9` passed
  all 18 stages. Its authenticated archive reports 15 passing example cases
  across Chromium, Firefox and WebKit, with all three package hashes matching
  the clean local run. Final integrated candidate review remains open.
  [Authenticated hosted result](2026-12-05-hosted-installed-framework-acceptance.json)
  [Hosted run](https://github.com/s9rg/breditor/actions/runs/47481164229)
