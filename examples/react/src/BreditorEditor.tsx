import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
} from "react";

import {
  type BreditorBrowserEditor,
  type BreditorBrowserEditorOpenError,
  type BreditorBrowserEditorPersistenceResult,
  type BreditorBrowserEditorPersistenceStatus,
  type BreditorBrowserEditorSnapshot,
} from "@breditor/browser";
import { createDemoProfile } from "./demoProfile.js";
import initializeWasm, {
  BreditorCompiledProfile,
  BreditorEngine,
  breditorVersion,
  breditorWasmAbiVersion,
} from "@breditor/wasm";
import { downloadSessionBackup } from "./downloadSessionBackup";

const breditorWasm = { BreditorCompiledProfile, BreditorEngine, breditorVersion, breditorWasmAbiVersion };
let wasmInitialization: Promise<unknown> | undefined;

/**
 * React cannot await an effect cleanup. Bound retirement so a broken storage
 * implementation cannot retain the editor host forever and block a restart.
 */
const RETIREMENT_FLUSH_TIMEOUT_MS = 5_000;
const CONTROLLED_NAVIGATION_FLUSH_TIMEOUT_MS = 15_000;

function ensureWasm(): Promise<unknown> {
  if (wasmInitialization === undefined) {
    const attempt = Promise.resolve().then(() => initializeWasm());
    let recoverable: Promise<unknown>;
    recoverable = attempt.catch((error: unknown) => {
      if (wasmInitialization === recoverable) wasmInitialization = undefined;
      throw error;
    });
    wasmInitialization = recoverable;
  }
  return wasmInitialization;
}

function noSubscription(): () => void {
  return () => {};
}

export interface BreditorEditorProps {
  readonly label: string;
  readonly primaryModifier: "control" | "meta";
  /** Explicit recovery source. This editor never attaches to autosave. */
  readonly initialSessionCheckpointJson?: string;
  /** Offer a backup during healthy editing as well as fault/recovery states. */
  readonly offerSessionBackup?: boolean;
}

export type BreditorNavigationFlushOutcome =
  | Readonly<{
      status: "settled";
      result: BreditorBrowserEditorPersistenceResult;
    }>
  | Readonly<{ status: "editor_unavailable" }>
  | Readonly<{ status: "timed_out" }>
  | Readonly<{ status: "unexpected_failure" }>;

/** Commands an application can use before it starts a controlled navigation. */
export interface BreditorEditorHandle {
  /**
   * Flushes the currently published editor without disposing it. Navigate only
   * after inspecting the returned outcome. This cannot protect page teardown.
   */
  flushBeforeNavigation(
    timeoutMs?: number,
  ): Promise<BreditorNavigationFlushOutcome>;
}

interface EditorConfiguration {
  readonly label: string;
  readonly primaryModifier: "control" | "meta";
  readonly startupAttempt: number;
  readonly initialSessionCheckpointJson: string | undefined;
}

type EditorLifecycle =
  | Readonly<EditorConfiguration & { phase: "starting" }>
  | Readonly<
      EditorConfiguration & {
        phase: "ready";
        editor: BreditorBrowserEditor;
      }
    >
  | Readonly<
      EditorConfiguration & {
        phase: "failed";
        error: BreditorBrowserEditorOpenError;
      }
    >;

function hasConfiguration(
  lifecycle: EditorLifecycle,
  label: string,
  primaryModifier: "control" | "meta",
  startupAttempt: number,
  initialSessionCheckpointJson: string | undefined,
): boolean {
  return (
    lifecycle.label === label &&
    lifecycle.primaryModifier === primaryModifier &&
    lifecycle.startupAttempt === startupAttempt &&
    lifecycle.initialSessionCheckpointJson === initialSessionCheckpointJson
  );
}

type BoundedSettlement<T> =
  | Readonly<{ status: "settled"; value: T }>
  | Readonly<{ status: "timed_out" }>
  | Readonly<{ status: "rejected" }>;

function boundedSettlement<T>(
  operation: PromiseLike<T>,
  timeoutMs: number,
): Promise<BoundedSettlement<T>> {
  return new Promise((resolve) => {
    let complete = false;
    const finish = (outcome: BoundedSettlement<T>): void => {
      if (complete) return;
      complete = true;
      globalThis.clearTimeout(timeout);
      resolve(outcome);
    };
    const timeout = globalThis.setTimeout(
      () => finish(Object.freeze({ status: "timed_out" })),
      timeoutMs,
    );
    Promise.resolve(operation).then(
      (value) => finish(Object.freeze({ status: "settled", value })),
      () => finish(Object.freeze({ status: "rejected" })),
    );
  });
}

function validTimeout(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

function setMountsRetiring(
  editorHost: HTMLDivElement,
  toolbarHost: HTMLDivElement,
  retiring: boolean,
): void {
  try {
    editorHost.inert = retiring;
  } catch {
    // A missing platform `inert` implementation cannot break lifecycle cleanup.
  }
  try {
    toolbarHost.inert = retiring;
  } catch {
    // The contenteditable host is still independently quiesced below.
  }
  if (!retiring) return;
  try {
    editorHost.setAttribute("contenteditable", "false");
  } catch {
    // The runtime owns and restores this attribute during eventual disposal.
  }
  try {
    editorHost.blur();
  } catch {
    // Losing focus is defense in depth; `inert` and contenteditable are primary.
  }
}

async function retireEditor(
  editor: BreditorBrowserEditor,
  editorHost: HTMLDivElement,
  toolbarHost: HTMLDivElement,
): Promise<void> {
  setMountsRetiring(editorHost, toolbarHost, true);
  try {
    await boundedSettlement(
      editor.flushPersistence(),
      RETIREMENT_FLUSH_TIMEOUT_MS,
    );
  } catch {
    // Includes a hostile thenable or unexpected synchronous implementation bug.
  } finally {
    try {
      editor.dispose();
    } catch {
      // Retirement must settle so a replacement is never blocked indefinitely.
    }
  }
}

function persistenceMessage(
  persistence: BreditorBrowserEditorPersistenceStatus,
): string {
  switch (persistence.phase) {
    case "disabled":
      return "Autosave is off.";
    case "idle":
      return "All changes saved.";
    case "scheduled":
      return "Unsaved changes; save scheduled.";
    case "saving":
      return "Saving changes…";
    case "paused":
      return "Autosave paused; changes are not saved.";
    case "disposed":
      return persistence.dirty
        ? "Persistence stopped with unsaved changes."
        : "Persistence stopped.";
  }
}

/**
 * React owns the two empty mounts and surrounding status UI. Breditor
 * exclusively owns every child installed beneath the editor and declarative
 * toolbar mounts, including typed inline-format forms.
 */
export const BreditorEditor = forwardRef<
  BreditorEditorHandle,
  BreditorEditorProps
>(function BreditorEditor(
  { label, primaryModifier, initialSessionCheckpointJson, offerSessionBackup = false }: BreditorEditorProps,
  ref,
): ReactElement {
  const [editorHost, setEditorHost] = useState<HTMLDivElement | null>(null);
  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);
  const [startupAttempt, setStartupAttempt] = useState(0);
  const [persistenceRetryPending, setPersistenceRetryPending] = useState(false);
  const [persistenceRetryFailed, setPersistenceRetryFailed] = useState(false);
  const [backupFeedback, setBackupFeedback] = useState("");
  const [lifecycle, setLifecycle] = useState<EditorLifecycle>(() => ({
    phase: "starting",
    label,
    primaryModifier,
    startupAttempt: 0,
    initialSessionCheckpointJson,
  }));
  const generation = useRef(0);
  const activeEditor = useRef<BreditorBrowserEditor | undefined>(undefined);
  const persistenceRetryEditor = useRef<BreditorBrowserEditor | undefined>(
    undefined,
  );
  const ownershipLane = useRef<Promise<void>>(Promise.resolve());

  const retryStartup = useCallback(() => {
    setPersistenceRetryFailed(false);
    setStartupAttempt((attempt) =>
      attempt === Number.MAX_SAFE_INTEGER ? 0 : attempt + 1,
    );
  }, []);

  const downloadBackup = useCallback(() => {
    const target = activeEditor.current;
    if (target === undefined) return;
    try {
      const exported = target.exportContent("sessionCheckpointJson");
      if (activeEditor.current !== target) return;
      setBackupFeedback(exported.ok && downloadSessionBackup(exported.value)
        ? "Backup download requested. Confirm the file was saved; autosave status is unchanged."
        : "Session backup is unavailable right now. Keep this editor open and try again.");
    } catch {
      if (activeEditor.current === target) {
        setBackupFeedback("Session backup is unavailable right now. Keep this editor open and try again.");
      }
    }
  }, []);

  const retryPersistence = useCallback(() => {
    const target = activeEditor.current;
    if (target === undefined || persistenceRetryEditor.current === target) return;

    persistenceRetryEditor.current = target;
    setPersistenceRetryPending(true);
    setPersistenceRetryFailed(false);
    void Promise.resolve()
      .then(() => target.retryPersistence())
      .then(
        (result) => {
          if (
            activeEditor.current === target &&
            result.status !== "committed" &&
            result.status !== "disabled"
          ) {
            setPersistenceRetryFailed(true);
          }
        },
        () => {
          if (activeEditor.current === target) {
            setPersistenceRetryFailed(true);
          }
        },
      )
      .finally(() => {
        if (persistenceRetryEditor.current === target) {
          persistenceRetryEditor.current = undefined;
        }
        if (activeEditor.current === target) {
          setPersistenceRetryPending(false);
        }
      });
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      async flushBeforeNavigation(
        timeoutMs = CONTROLLED_NAVIGATION_FLUSH_TIMEOUT_MS,
      ): Promise<BreditorNavigationFlushOutcome> {
        const editor = activeEditor.current;
        if (editor === undefined) {
          return Object.freeze({ status: "editor_unavailable" });
        }
        if (!validTimeout(timeoutMs)) {
          return Object.freeze({ status: "unexpected_failure" });
        }
        try {
          // A faulted editor can still have a valid committed Rust revision that
          // persistence should capture. Only a disposed owner is unavailable.
          if (editor.getStatus().phase === "disposed") {
            return Object.freeze({ status: "editor_unavailable" });
          }
          const outcome = await boundedSettlement(
            editor.flushPersistence(),
            timeoutMs,
          );
          if (outcome.status === "timed_out") {
            return Object.freeze({ status: "timed_out" });
          }
          if (outcome.status === "rejected") {
            return Object.freeze({ status: "unexpected_failure" });
          }
          return Object.freeze({
            status: "settled",
            result: outcome.value,
          });
        } catch {
          return Object.freeze({ status: "unexpected_failure" });
        }
      },
    }),
    [],
  );

  useEffect(() => {
    if (editorHost === null || toolbarHost === null) return;
    const currentGeneration = generation.current + 1;
    generation.current = currentGeneration;
    const abort = new AbortController();
    let owned: BreditorBrowserEditor | undefined;

    setPersistenceRetryPending(false);
    setPersistenceRetryFailed(false);
    setBackupFeedback("");
    setLifecycle({ phase: "starting", label, primaryModifier, startupAttempt, initialSessionCheckpointJson });

    const opening = ownershipLane.current.then(async () => {
      try {
        await ensureWasm();
        if (abort.signal.aborted || generation.current !== currentGeneration) {
          return;
        }
        setMountsRetiring(editorHost, toolbarHost, false);
        const profile = createDemoProfile(breditorWasm);
        const open = () => profile.openEditor({
          host: editorHost,
          label,
          wasm: breditorWasm,
          ...(initialSessionCheckpointJson === undefined
            ? {
                initialDocument: {
                  lineageId: profile.lineageId,
                  documentJson: profile.documentJson,
                  historyCapacity: 100,
                },
                // Plain-HTTP LAN pages have no SubtleCrypto: open with
                // autosave off instead of failing startup.
                ...(window.crypto.subtle && {
                  persistence: {
                    indexedDB: window.indexedDB,
                    crypto: window.crypto.subtle,
                    scope: { kind: "slot" as const, name: profile.persistenceSlot },
                  },
                }),
              }
            : { initialSessionCheckpointJson }),
          rendering: profile.rendering,
          keyboardShortcuts: profile.keyboardShortcuts,
          keyboard: {
            editing: "beforeinputPrimary",
            primaryModifier,
            shortcuts: "enabled",
          },
          toolbar: {
            host: toolbarHost,
            manifest: profile.toolbar,
          },
          signal: abort.signal,
        });
        let result = await open();
        // A rejected projection leaves no owner. Try one fresh open against
        // the same startup source after the first attempt has cleaned up.
        if (!result.ok &&
          result.error.code === "browser_editor.engine_bootstrap_failed" &&
          result.error.causeCode === "engine_bootstrap.invalid_initial_projection" &&
          !abort.signal.aborted && generation.current === currentGeneration) {
          result = await open();
        }
        if (!result.ok) {
          if (
            !abort.signal.aborted &&
            generation.current === currentGeneration
          ) {
            setLifecycle({
              phase: "failed",
              label,
              primaryModifier,
              startupAttempt,
              initialSessionCheckpointJson,
              error: result.error,
            });
          }
          return;
        }
        if (abort.signal.aborted || generation.current !== currentGeneration) {
          await retireEditor(result.editor, editorHost, toolbarHost);
          return;
        }
        owned = result.editor;
        activeEditor.current = owned;
        setLifecycle({
          phase: "ready",
          label,
          primaryModifier,
          startupAttempt,
          initialSessionCheckpointJson,
          editor: owned,
        });
        owned.focus();
      } catch {
        if (owned !== undefined) {
          const retiring = owned;
          // Clear local ownership before the first await so a React cleanup
          // cannot observe and enqueue a second retirement for this editor.
          owned = undefined;
          if (activeEditor.current === retiring)
            activeEditor.current = undefined;
          await retireEditor(retiring, editorHost, toolbarHost);
        }
        if (!abort.signal.aborted && generation.current === currentGeneration) {
          setLifecycle({
            phase: "failed",
            label,
            primaryModifier,
            startupAttempt,
            initialSessionCheckpointJson,
            error: {
              code: "browser_editor.setup_failed",
              message: "The Breditor example could not start the editor.",
            },
          });
        }
      }
    });
    // Both branches settle the lane. No rejected lifecycle promise is ever left
    // unobserved, and every later configuration queues behind this one.
    ownershipLane.current = opening.then(
      () => undefined,
      () => undefined,
    );

    return () => {
      abort.abort();
      if (generation.current === currentGeneration) generation.current += 1;
      const retiring = owned;
      if (retiring !== undefined) {
        if (activeEditor.current === retiring) activeEditor.current = undefined;
        setMountsRetiring(editorHost, toolbarHost, true);
        const retirement = ownershipLane.current.then(() =>
          retireEditor(retiring, editorHost, toolbarHost),
        );
        ownershipLane.current = retirement.then(
          () => undefined,
          () => undefined,
        );
      }
      owned = undefined;
    };
  }, [editorHost, label, primaryModifier, startupAttempt, toolbarHost, initialSessionCheckpointJson]);

  const currentLifecycle = hasConfiguration(
    lifecycle,
    label,
    primaryModifier,
    startupAttempt,
    initialSessionCheckpointJson,
  )
    ? lifecycle
    : undefined;
  const editor =
    currentLifecycle?.phase === "ready" ? currentLifecycle.editor : undefined;
  const openError =
    currentLifecycle?.phase === "failed" ? currentLifecycle.error : undefined;

  const subscribe = useCallback(
    (listener: () => void) => editor?.subscribe(listener) ?? noSubscription(),
    [editor],
  );
  const getSnapshot = useCallback(
    (): BreditorBrowserEditorSnapshot | undefined => editor?.getSnapshot(),
    [editor],
  );
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const runtimeFaulted = snapshot?.status.phase === "faulted";
  const pausedPersistence =
    snapshot?.persistence.phase === "paused"
      ? snapshot.persistence
      : undefined;
  const statusMessage =
    openError !== undefined
      ? openError.message
      : snapshot === undefined
        ? "Starting editor…"
        : snapshot.status.phase === "live"
          ? persistenceRetryFailed && pausedPersistence !== undefined
            ? "Autosave remains paused; the retry did not complete."
            : persistenceMessage(snapshot.persistence)
          : snapshot.status.phase === "faulted"
            ? `Editor state: faulted (${snapshot.status.reason}).`
            : `Editor state: ${snapshot.status.phase}`;

  return (
    <section
      className="editor-shell"
      aria-busy={currentLifecycle?.phase !== "failed" && editor === undefined}
      aria-label={`${label} editor`}
    >
      <div className="toolbar-mount" ref={setToolbarHost} />
      <div className="editor-mount" ref={setEditorHost} />
      <div className="editor-footer">
        <p className="editor-status" role="status">
          {statusMessage}
        </p>
        {openError !== undefined ? (
          <button
            className="editor-retry"
            type="button"
            onClick={retryStartup}
          >
            Retry editor
          </button>
        ) : null}
        {pausedPersistence !== undefined ? (
          <button
            className="editor-retry"
            type="button"
            disabled={persistenceRetryPending}
            onClick={retryPersistence}
          >
            {persistenceRetryPending ? "Retrying save…" : "Retry saving"}
          </button>
        ) : null}
      </div>
      {openError !== undefined ? (
        <details className="editor-details">
          <summary>Startup details</summary>
          <dl>
            <div>
              <dt>Error code</dt>
              <dd>
                <code>{openError.code}</code>
              </dd>
            </div>
            {openError.causeCode === undefined ? null : (
              <div>
                <dt>Cause code</dt>
                <dd>
                  <code>{openError.causeCode}</code>
                </dd>
              </div>
            )}
          </dl>
        </details>
      ) : null}
      {runtimeFaulted || pausedPersistence !== undefined || ((initialSessionCheckpointJson !== undefined || offerSessionBackup) && editor !== undefined) ? (
        <div className="editor-details editor-details--warning">
          {runtimeFaulted ? <p>Editing stopped. Download a backup before reloading,
            then use Recover a session backup to continue in a separate editor.</p> : null}
          <p>Keep this editor open. A session backup includes formatting, selection,
            and Undo/Redo history, including deleted text. Store it privately.</p>
          <button className="editor-retry" type="button" onClick={downloadBackup}>
            Download session backup
          </button>
          <p role="status">{backupFeedback}</p>
        </div>
      ) : null}
      {pausedPersistence !== undefined ? (
        <details className="editor-details editor-details--warning">
          <summary>Autosave details</summary>
          <dl>
            <div>
              <dt>Error code</dt>
              <dd>
                <code>{pausedPersistence.failure.code}</code>
              </dd>
            </div>
            {pausedPersistence.failure.causeCode === undefined ? null : (
              <div>
                <dt>Cause code</dt>
                <dd>
                  <code>{pausedPersistence.failure.causeCode}</code>
                </dd>
              </div>
            )}
          </dl>
        </details>
      ) : null}
    </section>
  );
});
