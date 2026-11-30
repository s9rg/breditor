# Crash recovery

`crashRecovery` is an opt-in watchdog for the local SDK editors,
`openLocalEditor` and `openLocalDocumentEditor` in `@breditor/editor`. When the
native owner crashes, the watchdog freezes input. It then reopens a fresh owner
in the same host from the last exact checkpoint, after checking that the
checkpoint restores exactly. It never restarts from in-memory state that was not
read as a checkpoint, and it never loops: a restart budget ends in a frozen,
read-only failed state. Openings without the option behave as before and return
the same objects as before.

The shared (collaboration) editors have their own opt-in watchdog that restarts
from the durable shared journal instead of a local checkpoint; see
[Shared editors](#shared-editors).

## Use

```ts
import {openLocalEditor, RichLocalSessionStore} from '@breditor/editor';
import {mountLocalAutosave} from '@breditor/editor/autosave';

const store = await RichLocalSessionStore.open('my-document');
const saved = await store.load();
let autosave;
const editor = await openLocalEditor({
  host,
  initial: saved ? {kind: 'checkpoint', checkpointJson: saved} : {kind: 'empty'},
  crashRecovery: {
    maxRestarts: 3,      // default 3, integer 0..100
    windowMs: 60_000,    // default 60000
    onCrash(diagnostic) { report(diagnostic); },
    onRestarted(diagnostic) {
      // Ports borrowed from the old owner are closed: mount them again.
      autosave.dispose();
      autosave = mountLocalAutosave(editor, store);
    },
    onFailed(diagnostic) {
      // The error event. The editor stays frozen; offer a reload.
      void store.save(editor.keptCheckpointJson());
    },
  },
});
autosave = mountLocalAutosave(editor, store);
```

With `crashRecovery`, the openings return a `RecoverableLocalEditor` or a
`RecoverableLocalDocumentEditor`. Each is the usual editor interface plus:

- `recovery()`: `{phase, restarts, editsSinceCheckpoint, checkpoint}`. `phase`
  is `running`, `restarting`, `failed` or `disposed`. `editsSinceCheckpoint`
  counts the content-changing outcomes (`content`, `typing`, `undo`, `redo`)
  published since the kept checkpoint. A crash now would lose that many edits.
- `keptCheckpointJson()`: the kept checkpoint. You can read it in every
  phase, including `failed`, so the last good state is never thrown away. It
  is the last exact read; the byte-exact restore check runs only when a restart
  is attempted, so outside a restart or a `failed` state it has not been
  verified yet.

The editor object stays the same across restarts, and every call goes to the
current owner. `surface`, `toolbar` and `status` return the current owner's
elements, so after a restart they are new elements in the same host. Ports
borrowed from the old owner are closed after a restart: `search()`,
`writing()`, `fullscreen()`, `contextUi()`, `source()`, and the panels and
autosave mounted on them. Mount them again in `onRestarted`. Toolbar and
clipboard-interchange factories run again for the new owner, because they are
per-owner factories.

No `onChange` is emitted for the revert to the kept checkpoint. A host that
mirrors the document or selection must read `editor.view()` again in
`onRestarted`.

Each owner's callbacks are bound to that owner. A late failure from a replaced
owner, such as a pending `insertImageFiles()` that settles after the restart,
or a stale `onError` or `onChange`, still reaches the caller or the host's
`onError`. It never restarts the healthy successor, never counts its edits and
never uses budget.

## What counts as a crash

Only failures that leave the native owner unusable restart it:

| Reason | Detected from |
| --- | --- |
| `wasm-trap` | A `WebAssembly.RuntimeError`. Rust panics abort in the shipped Wasm profile and surface as traps, such as `unreachable`. |
| `poisoned-owner` | wasm-bindgen errors for a Rust object whose borrow or ownership was cut short by an aborted call, such as "recursive use of an object detected" or "null pointer passed to rust". |
| `invariant` | The SDK's own boundary check (`RichCommandError` code `breditor_rich.boundary`), raised when a native result is absent or malformed. |

The watchdog checks two paths:

- Every call on the editor object (`source: "api"`). The original error is still
  thrown to the caller.
- The editor's own command and input path (`source: "input"`). These are the
  errors the DOM coordinator reports through `onError`. The host's `onError` is
  called first.

A crash-class report while the first owner is still opening rejects the
opening with that error. The editor is never returned already `failed`. The
same report while a restart is reopening ends in `failure: "reopen"`.

Ordinary refusals never restart the owner. Examples are stale revisions,
read-only or restricted policy, unsupported capabilities, missing asset hosts,
and `TypeError` validation.

## Restart sequence

1. **Freeze.** The host gets `inert`, `aria-busy="true"` and
   `data-breditor-recovery="restarting"`. Editor calls throw
   `CrashRecoveryError` with code `restarting`. `onCrash` is called.
2. **Budget.** At most `maxRestarts` restarts may start in any sliding window of
   `windowMs`. When the budget is used up, the editor goes to the failed state
   (`failure: "budget"`). `maxRestarts: 0` fails on the first crash.
3. **Verify.** The watchdog leaves the failing call stack first. It then
   restores the kept checkpoint in a fresh headless owner of the same profile,
   using the same checkpoint family (explicit or natural typing history, and
   original or document scope). The fresh owner must re-export the checkpoint
   byte for byte. If the restore throws (for example on a second trap), or the
   re-export differs, no restart happens (`failure: "verification"`). The broken
   owner is not disposed and stays on screen, frozen.
4. **Dispose the broken owner.** Its DOM is released before the native object is
   freed, so a failing free cannot block the restart. That error is swallowed.
5. **Reopen.** The fresh owner opens in the same host from the kept checkpoint,
   with the original options. Undo/Redo history comes back because the
   checkpoint holds it. The live read-only and restricted-editing policies and
   the placeholder label are applied again, because restored owners start
   editable. If the reopen fails, or a policy cannot be applied again, the
   editor goes to the failed state (`failure: "reopen"`). The fresh opening's
   rollback leaves the host empty.
6. **Restore focus and selection, cheaply.** The checkpoint carries its own
   selection. If a later text, node or grid selection was published, the
   watchdog tries to apply it again and keeps the checkpoint's selection if
   that fails. If focus was inside the host when the crash happened, the new
   surface gets focus.
7. **Resume.** The freeze attributes are removed and `onRestarted` is called.
   No `onChange` is emitted for the revert; read `view()` again there.

### Failed state

`phase` is `failed`, `onFailed` is called, and the host keeps `inert` with
`data-breditor-recovery="failed"`. Calls throw `CrashRecoveryError` with code
`failed`, and no further restart is attempted, even after the window passes.
`keptCheckpointJson()` still returns the kept checkpoint. `dispose()`
releases everything and does not throw for a crashed owner.

### Dispose during a restart

`dispose()` at any point cancels the pending restart. During verification, the
broken owner is disposed and nothing reopens. During the reopen, the opening's
abort signal fires and its rollback runs. No `restarted` or `failed` event is
emitted after `dispose()`, and the freeze attributes are removed. Disposing from
inside `onCrash` also stops recovery.

## Which checkpoint is kept

The kept checkpoint is the last result of one of these reads:

- the checkpoint read right after opening (`checkpoint: "initial"`), or
- any later successful `editor.checkpointJson()` call (`checkpoint: "exact"`).
  This includes the reads that `mountLocalAutosave` makes before each durable
  save.

The watchdog never reads the crashed owner. Autosave writes only checkpoints it
has read, so the durable copy is never newer than the kept checkpoint, and a
restart never goes back past durable data. To lose fewer edits, attach autosave,
or read `checkpointJson()` at points that matter to your application.

## Diagnostics

Diagnostics carry no content. They hold no error message, document text, IDs or
checkpoint:

```ts
{
  format: 'breditor/crash-diagnostic', formatVersion: 1,
  reason: 'wasm-trap' | 'poisoned-owner' | 'invariant',
  errorName: 'RuntimeError',       // the thrown value's name only
  source: 'api' | 'input',
  restartsInWindow: 0,             // restarts already used in the window
  editsLost: 2,                    // edits after the kept checkpoint
  checkpoint: 'initial' | 'exact',
  // onRestarted adds `restarts`; onFailed adds
  // `failure: 'budget' | 'verification' | 'reopen'`.
}
```

The watchdog catches and ignores exceptions thrown by listeners.

## React editors

Pass the same options through `initialOptions.crashRecovery` on
`BreditorEditor` or `BreditorDocumentEditor`. The options apply for one
`sessionKey`. The React ref keeps the same editor object throughout a
successful restart, and `onReady` fires for the first owner in each session. Use `onRestarted`
to read the restored view and reattach autosave or borrowed panels.

During recovery the wrapper reports `data-breditor-phase="restarting"`
and `aria-busy="true"`. A live `readOnly` prop change during this phase
applies to the replacement before it accepts input. If the restart budget
or recovery fails, the wrapper announces the crash with an alert and keeps
the original checkpoint available. Read it with
`ref.current.getEditor().keptCheckpointJson()` after checking that the
editor exposes that method.

## Limitations

- **One Wasm instance per page.** The generated glue initializes the module once
  per page, so a restart reuses the same instance and its linear memory. A trap
  that corrupted memory outside the crashed owner usually makes the verification
  restore fail or trap. That ends in the failed state, not in a loop. Resetting
  the instance fully still needs a page reload. Reload with
  `keptCheckpointJson()` or the durable store.
- **Shared watchdogs in React hosts.** Open the shared editor imperatively in
  an effect and manage the relay, presence and asset adapters through the
  watchdog's `onClosing` and `onRestarted` callbacks. A restart replaces the
  writer and its `core` inside the stable editor object.
- **Edits since the kept checkpoint are lost** (local editors). `editsLost` and
  `editsSinceCheckpoint` count them; there is no replay of unverified edits.
  Shared editors lose only edits that never reached the durable journal; see
  [What a shared restart cannot recover](#what-a-shared-restart-cannot-recover).
- **Only the relay is watchdog-owned.** Presence and asset adapters, and the
  relay on the advanced path, are host-owned: stop them in `onClosing` and
  attach them again in `onRestarted`. A deterministic trap on a remote frame
  recurs on every reconnect; the budget ends that in the failed state.

## Shared editors

`openSharedEditor`, `openSharedSearchEditor`, `openSharedDocumentEditor` and
`openSharedDocumentSearchEditor` in `@breditor/editor/collaboration` accept the
same `crashRecovery` option. They then return a `RecoverableSharedEditorSession`
or a `RecoverableSharedDocumentEditorSession`. A shared writer's state is the
room's state, so the shared watchdog never restarts from a local snapshot.

### Recommended: a watchdog-owned relay

Pass `crashRecovery.relay`, a factory that returns the relay options for a
core. The watchdog builds the relay (`SharedRelaySync`, or
`createSharedDocumentRelaySync` for the document family) right after opening and
again for every restarted writer's new core, always with its own
`persistLocal: () => editor.flush()`. It disposes the relay synchronously when a
crash is detected, before `onClosing` and before the crashed writer is retired,
and when the editor closes. `editor.relay()` returns the current relay, or
`null` while restarting, after a failure or after closing; read it again after
`onRestarted` instead of keeping it.

```ts
import {openSharedEditor} from '@breditor/editor/collaboration';

const editor = await openSharedEditor({
  host, database, room, writer,
  crashRecovery: {
    relay: core => ({identity, getToken, onState: showSyncState}),
    onCrash(diagnostic) { report(diagnostic); },
    onRestarted(diagnostic) { editor.relay()?.subscribe(refreshPresence); },
    onFailed(diagnostic) { offerReload(diagnostic); },
  },
});
```

The factory's options must not set `persistLocal`; the watchdog refuses them
with a `TypeError`, and the type forbids it. The watchdog's `persistLocal`
makes the relay submit only groups already in the durable journal, so the room
never holds groups from this writer that a restarted writer lacks. A factory
that throws or returns invalid options fails the opening (its writer is
retired and its journal kept) or, after a restart, ends in `failure: "reopen"`.

A shared `crashRecovery` must have `relay` or `onRestarted`. Without either,
the opening throws a `TypeError` before any runtime work, and the types make
omitting both a compile error. A restart that nobody reconnects would silently
turn a collaborative editor into a local-only one: the user keeps typing into
the journal and nothing reaches the room.

### Advanced: host-owned adapters

Without `relay`, the host stops its own relay, presence and asset adapters in
`onClosing` (also called for a crashed writer) and attaches them to the new
`editor.core` in `onRestarted`, which is then required:

```ts
import {openSharedEditor,SharedRelaySync} from '@breditor/editor/collaboration';

let relay: SharedRelaySync;
const attach = () => {
  relay = new SharedRelaySync(editor.core, {
    identity, getToken,
    persistLocal: () => editor.flush(), // required: send only journaled groups
  });
};
const editor = await openSharedEditor({
  host, database, room, writer,
  onClosing() { relay.dispose(); },
  crashRecovery: {
    onRestarted() { attach(); }, // a new core: attach again
  },
});
attach();
```

Always pass `persistLocal: () => editor.flush()` on this path. Without it the
relay can submit groups the journal does not hold yet; after a crash the
restarted writer lacks them and the relay refuses to continue (for example
with `history_fork`) instead of syncing.

### Shared restart sequence

1. **Freeze.** The same host freeze, `CrashRecoveryError` refusals and
   `onCrash` as the local watchdog. Detection is the same, too (`wasm-trap`,
   `poisoned-owner`, `invariant`), plus the shared core's own native-result
   invariant (`SharedEditorError` code `owner_abi`). The `input` path also
   covers remote admission and the session's own journal saves, because the
   shared SDK reports those through `onError`.
2. **Retire the crashed writer without reading it.** The watchdog-owned relay
   was already disposed when the crash was detected. The host's `onClosing` is
   called with the editor object, so host-owned relay, presence and asset
   adapters stop next. The core is retired, so queued remote frames are
   refused. The journal writes it already captured are allowed to settle. Then
   its writer lease is released without deleting the journal
   (`discardAndClose()` of the crashed session). That call releases the lease
   even when the trapped native object fails to free. This is the same exact
   old-writer closure that a replacement waits for: nothing reopens before the
   old lease is released.
3. **Budget.** The same sliding window as the local watchdog. When it is used
   up, the editor goes to the failed state (`failure: "budget"`). The frozen DOM
   stays on screen, but the writer lease is already released and the journal is
   kept, so a reload in the same tab can resume it.
4. **Reopen from the durable journal.** The editor reopens in the same host
   through the normal durable opening, with the original options except
   `initial: {kind: "resume"}`. The stored journal is restored by exact native
   replay, as on any reload. If no journal is found, the opening refuses
   (`session_missing`) instead of seeding a new writer that could fork the
   room. The live `readOnly` policy and the placeholder label are applied
   again. If the reopen fails, the editor goes to the failed state
   (`failure: "reopen"`). If that failed opening could not close its own
   durable writer either, `close()` and `discardAndClose()` retry that closure.
5. **Resume.** The freeze is removed, focus comes back if it was inside the
   host, and `onRestarted` is called. `editor.core`, `surface`, `toolbar` and
   `status` are new. The watchdog-owned relay is rebuilt for the new
   `editor.core` before `onRestarted`; on the advanced path, attach your relay
   there. Its reconnect reads the room's acknowledged end for this writer and submits only
   the journal's later groups, so every unacknowledged local edit that reached
   the journal is delivered once. A group whose receipt was lost at the crash
   is answered as a duplicate, not admitted twice.

The relay's own checks stop a restored journal that disagrees with the room
(`history_fork`, `server_rollback`). They refuse to publish; they never
overwrite either side. The watchdog-owned relay always uses
`persistLocal: () => editor.flush()`, so it submits only groups that are already
in the durable journal.

### What a shared restart cannot recover

Edits are lost only when they never reached the durable journal, and the
watchdog reports them:

- The input that trapped never published, so it is neither applied nor counted.
  Type it again.
- A published edit whose staged journal write fails while the crashed writer
  settles (for example, storage quota) is lost. Its write failure still reaches
  `onError` and `onSaveState`. It is not a crash and never restarts.

`recovery().unconfirmedEdits` and the `onCrash` diagnostic count local content
edits that were published but not yet confirmed durable. `onRestarted` and
`onFailed` add `editsLost`, the final count after the staged writes settled.
Remote edits are not counted: the room already has them.

### Shared state, diagnostics and closing

`recovery()` returns `{phase, restarts, unconfirmedEdits}`. There is no
`keptCheckpointJson()`: the durable journal is the kept state.

```ts
{
  format: 'breditor/shared-crash-diagnostic', formatVersion: 1,
  reason: 'wasm-trap' | 'poisoned-owner' | 'invariant',
  errorName: 'RuntimeError', source: 'api' | 'input',
  restartsInWindow: 0, unconfirmedEdits: 1,
  // onRestarted adds `editsLost` and `restarts`; onFailed adds
  // `editsLost` and `failure: 'budget' | 'reopen'`.
}
```

Diagnostics carry no content, IDs or journal data.

Ordinary refusals never restart the writer. These include stale revisions,
read-only mode, permission errors, a writer already in use, storage version
changes and quota failures, and every relay or network error
(`SharedRelayError`, which the relay reports through its own `onError`).

`close()` while running is the writer's ordinary durable close. If it fails, the
writer is kept for retry, as before. `close()` during a restart waits for the
crashed writer's staged journal writes to settle and its lease to be released.
It then cancels the reopen (the opening's abort and rollback run). No
`restarted` or `failed` event follows, and the freeze attributes are removed.
Closing from `onCrash` works the same way. After a failure, `close()` releases
the frozen DOM. `discardAndClose()` discards unsaved memory only while running.
In every other phase it behaves like `close()`, because a crashed writer has no
readable memory. Neither call ever deletes the durable journal.

Late failures from a retired writer never restart its successor.

## Browser qualification

The installed-consumer Playwright matrix covers local crash recovery in
Chromium, Firefox and WebKit. A test-only Wasm trap at the generated owner
boundary during trusted keyboard input exercises the watchdog, the durable
checkpoint, focus restoration and native Undo/Redo. A second case checks that
startup refuses a truncated IndexedDB checkpoint, preserves its bytes and host
controls, and reopens from an intact checkpoint.

[`experiments/rich-browser/crash-recovery.spec.mjs`](../experiments/rich-browser/crash-recovery.spec.mjs)
adds three cases over the same generated owner, run from the package source
in Chromium, Firefox and WebKit after `node scripts/build-rich-runtime.mjs`.
It wraps the generated `BreditorRichEditor.prototype.execute` once, with no
product hook. One case cuts the owner's Rust pointer, so the generated shim
refuses the next keyboard edit (`poisoned-owner`, `source: "input"`). Another
calls an inline `unreachable` Wasm export from that wrapper during an API call,
a genuine engine trap (`wasm-trap`, `source: "api"`). A third sets a zero restart budget and checks
that the first trap ends in the frozen failed state.

The installed shared-editor Playwright suite also triggers an `unreachable`
Wasm trap at the generated typing boundary. It exercises the V2 shared writer,
IndexedDB and a Rust relay with peers in separate browser contexts. The tests
check byte-exact journal recovery, focus inside the replacement editor, relay
replacement, one acknowledged prefix after reconnect, and selective Undo/Redo.
With a zero restart budget, they check that the writer lease is released and
the same journal can reopen after discarding the failed host.

The [installed shared startup matrix](../experiments/editor-browser/shared-crash-profiles.spec.mjs)
covers `openSharedDocumentEditor`, `openSharedSearchEditor` and
`openSharedDocumentSearchEditor` in Chromium, Firefox and WebKit. It injects
Wasm traps during trusted typing and at the old native owner's `free()`
boundary. The replacement writer restores the exact IndexedDB journal and
retains focus, the range and search policy, and selective Undo/Redo across
reconnect and a clean reopen. Two browser writers exchange frames through a
host-owned adapter that reconnects in `onRestarted`. These tests and the
installed local watchdog tests enforce the same [strict CSP](CONTENT_SECURITY_POLICY.md)
and check for zero policy violations.
