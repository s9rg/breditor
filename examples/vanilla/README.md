# Breditor vanilla example

A dependency-free page that owns one local editor with `mountLocalEditor` from
`@breditor/editor`. It has no framework and no runtime dependency beyond the SDK.
It shows the lifecycle API decision from the editor package README:

- one mount handle per opening; `destroy()` aborts a pending opening or disposes the owner;
- a late owner that resolves after `close()` is disposed by the handle and never published;
- "Close and reopen" destroys and mounts in one task: the new mount waits for the
  cancelled opening to release the host, so there is no hand-written serial lane;
- `checkpointJson()` captured before `destroy()` and reopened with
  `{kind: 'checkpoint'}`, so content and future Undo/Redo survive;
- read-only as live policy through `mount.update({readOnly})`, also while starting;
- startup failures shown as `Failed` and reported, and cancellation
  (`isLocalEditorMountAbort`) never reported. Building the seed document loads the
  Wasm profile, so it is part of the opening: a failure there also shows `Failed`,
  and `Open` retries it.

The seed document is built from the compiled profile's `schema` and `schemaFingerprint`,
so Rust admits it unchanged.

## Run

`@breditor/editor` is a private candidate whose build is opt-in. Build it, the
packaged local Wasm runtime and the examples from the repository root, then serve
this example:

```sh
npm run build:examples:frameworks
npm run dev:example --workspace @breditor/example-vanilla
```

`npm run test:examples:frameworks` builds everything and runs the Playwright smoke
spec in `tests/framework-examples`. `npm run test:examples:frameworks:installed`
(`scripts/check-framework-examples-installed.mjs`) runs the same spec against
installed packages instead of workspace links: it packs `@breditor/browser`,
`@breditor/experimental-rich-content` and `@breditor/editor` with `npm pack`, copies
each example to a temporary consumer outside the repository, installs the archives
there with the workspace-locked TypeScript and Vite, then type-checks and builds each
copy and asserts that every bundled module comes from that consumer. Pass
`--skip-build` to reuse built packages, `--keep` to retain the consumers, and
Playwright arguments after `--`, for example `-- --project=chromium`. Type-check with
`npm run typecheck:examples:frameworks`. `npm run verify:release` (the release gate the
candidate qualification workflow runs) includes all three as the
`framework-examples-build`, `framework-examples-types` and `framework-examples-smoke`
checks. The examples define no default `build` or
`typecheck` script, so the root `npm run build` and `npm run typecheck` do not need
the candidate runtime.
