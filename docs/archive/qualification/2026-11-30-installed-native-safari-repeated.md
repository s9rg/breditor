# Installed Safari clipboard and storage qualification

Native Safari 26.6.2 on arm64 macOS 26.6.2 (25G83) ran the installed
`0.3.0-alpha.22` SDK from clean source
`dc3f5012e80c2e9019cecc4824e4e42152a06a29`. Node 22.14.0 and
`node scripts/check-editor-package.mjs` built the production fixtures from
independently installed archives. The fixtures ran on disposable loopback
origins.

## Native keyboard, clipboard and history

Three fresh Safari tabs in a private window began with `SDK heading` and both
history controls disabled. Option-Tab reached Save, the file input, Insert
table and the named Rich text editor. Native Copy and Paste duplicated the
selected `SDK ` prefix once. Native Cut removed one prefix. The first and
third trials used forward selections and the second used a backward selection.

After undoing the cut, the tab saved the exact session with both history
directions available. Command-R restored the duplicate heading. Redo
removed one prefix, Undo restored it, a second Undo reversed the paste, and
Redo reapplied it. In all three tabs the accessibility tree continued to
expose the heading, table cell `a🙂b`, and nested list item `Nested idea`.

## IndexedDB autosave across tabs

In a standard window, the first tab edited an autosaved draft. A second tab
reported “Another tab is writing” and exposed no editable surface. Closing the
first tab and reloading the second opened the saved draft. Command-Z removed
the last character and Command-Shift-Z restored it.

Safari Private Browsing behaved differently with the same installed fixture.
The second private tab opened its own empty editor while the first tab still
held its edited draft. A separate same-tab private reload recovered its own
autosaved text and retained Undo and Redo. Coordinate cross-tab local draft
takeover only where the tabs share the same origin storage and Web Lock.
Use a standard Safari window for this workflow.

## Installed accessibility and input tests

The same independently installed production fixture passed 120 Playwright
cases, 40 each in Chromium, Firefox and WebKit, with zero failures, skips or
retries. The selected files were `task-accessibility.spec.mjs`,
`footnotes.spec.mjs`, `read-only.spec.mjs`, `local-typing-history.spec.mjs`
and `shared-typing-boundaries.spec.mjs`. The suite exercised keyboard
activation, accessibility names and state, phone-width touch targets,
Arabic peer presence and focus, read-only recovery, and local and shared
composition events. The native Safari observations use the macOS
accessibility tree and keyboard. The full integrated RC run and resolution
of the historical intermittent WebKit projection fault remain open.

## Installed byte identities

- `@breditor/browser` · `1199d14fe5b3d5b2e0318642a9bbf9f5b84773e97265597f72e190be43869ae0`
- `@breditor/experimental-rich-content` · `fab2356dc3c2804c2dc1af6f9b7c3b4b93d8201df98e0b8b8692c22398c2ea76`
- `@breditor/collaboration` · `658966f4972c2e58c2fd05db467eca1b1a4b3aaf57278e820f446b03183a0237`
- `@breditor/editor` · `d89d1abbe0e0f46179afda33198183a959e9d06664e18525c8ba484e0e78c1bb`
- Local fixture HTML · `fece9e9dcddd40569f4bb79a44953a0071657597d7cd15cba30f81faf358e70a`
- Autosave fixture HTML · `f1f70e4324f9aaf3ab6af659387b711d54dbfdd74a3db16689a2096f781addfd`
- Local Wasm · `07c21cc7833943ad8c2fd5a2813db60cf45882528afc1633c5f4af139c8e025c`
- Shared Wasm · `2f84601520e68565bcb0b6788510223fd30aecc940688dda4c788b6d70009086`

## Hosted generation workload

The separately authenticated performance artifact at
`cbad829fd7e4064f66f755d7c141a72d86a2197e` used Chromium 151.0.7922.34 on a
four-vCPU Intel Xeon 6975P-C Linux runner. It completed 160 edit and Undo
cycles, ten seals across two writers, and ten exact IndexedDB reopens in
333.1 seconds. The final offline edit survived. Peak sampled renderer RSS
was 646.5 MiB, and Wasm linear memory after both editors closed was 222.3
MiB. This is one run on the recorded host configuration. Supported
document shapes and memory budgets still require qualification and approval.
[Hosted performance run](https://github.com/s9rg/breditor/actions/runs/46461267306)
