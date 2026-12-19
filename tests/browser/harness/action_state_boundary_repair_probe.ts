import initializeWasm, * as breditorWasm from "@breditor/wasm";
import {
  openBreditorBrowserEditor,
  type BreditorBrowserEditor,
} from "@breditor/browser";
import {
  REFERENCE_SIZE_SHOWCASE_LINEAGE_ID,
  REFERENCE_SIZE_SHOWCASE_PROFILE_BOOTSTRAP_JSON,
  REFERENCE_SIZE_SHOWCASE_RENDER_MANIFEST,
  REFERENCE_SIZE_SHOWCASE_SAMPLE_DOCUMENT_JSON,
  REFERENCE_SIZE_SHOWCASE_TOOLBAR_MANIFEST,
} from "@breditor/reference-highlight";

/**
 * Real-Wasm toolbar action-state repair probe (docs/WEBKIT_FAULT_RECOVERY.md).
 *
 * The JavaScriptCore misread cannot be triggered on demand, so the probe
 * injects its observable effect: the next `misreads` generated action-state
 * results expose an entry count of 2048 instead of the core's value. Every
 * other value, every handle and every `free` is the real generated one, so the
 * boundary validator, ownership cleanup, re-read and toolbar publication all
 * run against the shipped Wasm engine.
 */
export interface ActionStateRepairProbeState {
  readonly phase: string;
  readonly actionState: string;
  readonly repairs: Readonly<{ projectionUpdates: number; selections: number; actionStates: number }>;
  readonly misreadsLeft: number;
  readonly injected: number;
  readonly text: string;
}

interface ProbeGlobal {
  editor?: BreditorBrowserEditor;
  host?: HTMLElement;
  misreads: number;
  injected: number;
}

const probe: ProbeGlobal = { misreads: 0, injected: 0 };
let patched = false;

function misreadSnapshot(snapshot: object): object {
  return new Proxy(snapshot, {
    get(target, key) {
      if (key === "entryCount") return 2048;
      const value = Reflect.get(target, key, target) as unknown;
      // Bind generated methods to the real handle so its finalizer and
      // pointer bookkeeping are untouched.
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

function misreadResult(result: object): object {
  return new Proxy(result, {
    get(target, key) {
      const value = Reflect.get(target, key, target) as unknown;
      if (typeof value !== "function") return value;
      if (key !== "takeSnapshot") return value.bind(target);
      return () => {
        const snapshot = Reflect.apply(value, target, []) as unknown;
        return typeof snapshot === "object" && snapshot !== null ? misreadSnapshot(snapshot) : snapshot;
      };
    },
  });
}

function patchActionStates(): void {
  if (patched) return;
  patched = true;
  const prototype = breditorWasm.BreditorEngine.prototype as unknown as {
    actionStates(this: unknown, observation: unknown): object;
  };
  const original = prototype.actionStates;
  prototype.actionStates = function actionStates(this: unknown, observation: unknown): object {
    const result = Reflect.apply(original, this, [observation]) as object;
    if (probe.misreads <= 0) return result;
    probe.misreads -= 1;
    probe.injected += 1;
    return misreadResult(result);
  };
}

/** Opens the reference editor with `misreads` injected into its first reads. */
export async function openActionStateRepairProbe(misreads: number): Promise<ActionStateRepairProbeState> {
  await initializeWasm();
  patchActionStates();
  const host = document.createElement("div");
  const toolbarHost = document.createElement("div");
  document.body.append(toolbarHost, host);
  probe.misreads = misreads;
  probe.injected = 0;
  const opened = await openBreditorBrowserEditor({
    host,
    label: "Action-state repair probe",
    wasm: breditorWasm,
    initialDocument: {
      lineageId: REFERENCE_SIZE_SHOWCASE_LINEAGE_ID,
      documentJson: REFERENCE_SIZE_SHOWCASE_SAMPLE_DOCUMENT_JSON,
      historyCapacity: 100,
    },
    semanticProfile: { bootstrapJson: REFERENCE_SIZE_SHOWCASE_PROFILE_BOOTSTRAP_JSON, formatVersion: 2 },
    rendering: REFERENCE_SIZE_SHOWCASE_RENDER_MANIFEST,
    keyboard: { editing: "beforeinputPrimary", primaryModifier: "control", shortcuts: "enabled" },
    toolbar: { host: toolbarHost, manifest: REFERENCE_SIZE_SHOWCASE_TOOLBAR_MANIFEST },
  });
  if (!opened.ok) throw new Error(`${opened.error.code}: ${opened.error.causeCode ?? ""}`);
  probe.editor = opened.editor;
  probe.host = host;
  return actionStateRepairProbeState();
}

/** Injects the misread into the next `count` generated action-state reads. */
export function setActionStateMisreads(count: number): void {
  probe.misreads = count;
  probe.injected = 0;
}

/** Places the caret at the end of the editor's text and focuses it. */
export function focusActionStateRepairProbeEnd(): boolean {
  const host = probe.host;
  if (host === undefined || probe.editor?.focus() !== true) return false;
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  let last: Text | undefined;
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) last = node as Text;
  if (last === undefined) return false;
  const range = document.createRange();
  range.setStart(last, last.data.length);
  range.collapse(true);
  const selection = getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  return true;
}

export function actionStateRepairProbeState(): ActionStateRepairProbeState {
  const editor = probe.editor;
  if (editor === undefined) throw new Error("probe editor is not open");
  const snapshot = editor.getSnapshot();
  return {
    phase: snapshot.status.phase,
    actionState: snapshot.actionState.status,
    repairs: { ...editor.getEngineBoundaryRepairs() },
    misreadsLeft: probe.misreads,
    injected: probe.injected,
    text: probe.host?.textContent ?? "",
  };
}

export function disposeActionStateRepairProbe(): void {
  probe.editor?.dispose();
  probe.misreads = 0;
}
