# Shared unwrap journal from before the unwrap marker

`journal.json` is a writer-101 checkpoint (model 14, journal 15) emitted by
`a573f49ea1856a0bca7743859c1171e94d69ef20`, the last source before shared unwraps
recorded the explicit unwrap marker (see
[BLOCK_CONTRACTS.md](../../../../../docs/BLOCK_CONTRACTS.md#concurrent-unwrap-compatibility)).
Its SHA-256 is `2eafea7787e111f3a640e9d656f6b5bde35dcfdbaa4d990321dfc23f40f9b4c0`.

Writer 101 unwraps a quote while writer 202 splits a paragraph inside it (the
pre-marker race: the split-off paragraph `q3` is hidden). Writer 101 then unwraps a
bullet list, a task list and a section, undoes the section unwrap, redoes it and
undoes it again. `cursors.json` records the saved document and every document of a
full history traversal (three Undo steps, then four Redo steps), reopening the
journal before each step.

`a_pre_marker_journal_replays_to_the_same_documents` in
`concurrent_unwrap_contracts.rs` checks that the current reader reopens the bytes
unchanged, projects the same document at every cursor (old unwraps keep their old
semantics, so `q3` stays hidden until the quote unwrap is undone) and saves and
reopens a further edit.

Reproduce from a clean checkout of the producer commit:

```sh
cp crates/breditor-collaboration/tests/fixtures/shared-unwrap-pre-marker/capture.rs \
  crates/breditor-collaboration/tests/capture.rs
mkdir -p /tmp/unwrap-capture
BREDITOR_CAPTURE_DIR=/tmp/unwrap-capture CARGO_INCREMENTAL=0 \
  cargo test --offline --manifest-path crates/breditor-collaboration/Cargo.toml --test capture
cmp /tmp/unwrap-capture/journal.json \
  crates/breditor-collaboration/tests/fixtures/shared-unwrap-pre-marker/journal.json
```
