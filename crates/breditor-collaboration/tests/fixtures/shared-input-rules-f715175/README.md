# Pinned f715175 shared input-rule journals

`journal.json` holds two rich language 3 shared journals written by the original
hosted SDK of candidate `f715175d97f20d5fa1048f8303c7199215038d81`. That SDK is
the earliest combined shared input-rule and layout-journal reader whose exact
bytes survive. It comes from hosted editor matrix run `47455043427`, artifact
`15906807072`. The artifact ZIP SHA-256 is
`6302563ff0192e6ff985f68ee86bbe9fd6c34348e335d0e03195904a70ee0f9b` and the
shared Wasm SHA-256 is
`aee9a068fe332d65344af97f40461902619261cd5d205e9841fdb043f6920ead`. The file's
SHA-256 is `a2abc0824f5fc931f569367a01e3df36e40138f85398ac5e914dcf84089a0ca8`.

The October 18 shared reader closures that the integrated input-rule evidence
names cannot be recovered. The
[recovery audit](../../../../../docs/archive/qualification/2026-12-05-pinned-shared-reader-recovery-audit.json)
records the search.

- **Explicit history.** The capture starts from the frozen
  [first shared layout journal](../shared-v3-first-sdk/README.md), with writer
  101 in room `historical-shared-layout`. Through the SDK facade, it types `- `
  with `markdown-v1` and `autolink-v1` enabled, so the summary paragraph becomes
  a bullet list. Writer 303 inserts a literal `# ` in the peer paragraph.
  Writer 101 then types ` https://example.com ` and autolinks the URL. The
  capture saves after it undoes that conversion.
- **Typing history.** A new room, `historical-shared-input-rules-typing`, uses
  `typing-v1` history. It types `# ` into the title, which becomes a heading.
  It then types ` https://example.com ok` after `see`, which autolinks the URL,
  and undoes the last typing group.

Both captures keep both history branches. For each journal, the capture
records the producer's next five checkpoint hashes. It reopens before each step
of the traversal redo, undo, undo, redo, redo. The clock is fixed.

To reproduce, pass the original artifact ZIP to the capture. It checks the ZIP
and Wasm hashes before it installs the four packaged archives into a temporary
directory:

```sh
fixture=crates/breditor-collaboration/tests/fixtures/shared-input-rules-f715175
node "$fixture/capture.mjs" /path/to/f715175-editor-matrix.zip | cmp - "$fixture/journal.json"
```

The following checks use this fixture:

- `scripts/probe-pinned-shared-input-rules.mjs` reproduces the fixture from the
  pinned ZIP. It then checks upgrade and rollback against a current hosted
  archive.
- `scripts/fixtures/editor-consumer/historical-shared-input-rule-reader.mjs`
  runs in the installed SDK consumer.
- `experiments/editor-browser/historical-input-rules.spec.mjs` runs in
  Chromium, Firefox and WebKit.
- `tests/shared_journal_upgrade_rollback.rs` is the native check.
