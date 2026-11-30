import {
  createToolbarManifest,
  isOwnedToolbarManifest,
  snapshotToolbarCommandDeclaration,
  type ToolbarCommandDeclaration,
  type ToolbarControlDeclaration,
  type ToolbarLayoutDeclaration,
  type ToolbarLayoutGroupDeclaration,
  type ToolbarManifest,
} from "./toolbar_manifest.js";
import { computeToolbarOverflow } from "./toolbar_layout.js";
import {
  browserCommandJsonIsAdmissible,
  preserveSelectionSync,
  type EditorDeliveryToken,
  type EngineCommandRequest,
  type FlatListEditorDeliveryToken,
  type FlatListEditorCommandRequest,
  type NestedListEditorDeliveryToken,
  type NestedListEditorCommandRequest,
} from "./editor_command.js";
import { nativeCommandBuilder, type NativeDeliveryToken, type NativeCommandRequest } from "./native_command_builder.js";
import {
  isSafeFlowContainerHost,
  nativeAddEventListener,
  nativeAppendChild,
  nativeAttributeNames,
  nativeChildNodes,
  nativeContainsNode,
  nativeCreateHtmlElement,
  nativeDocumentDefaultView,
  nativeFocusHtmlElement,
  nativeGetAttribute,
  nativeHasAttribute,
  nativeHtmlHostFacts,
  nativeNodeType,
  nativeNodeValue,
  nativeParentElement,
  nativeParentNode,
  nativeRemoveAttribute,
  nativeRemoveElement,
  nativeRemoveEventListener,
  nativeReplaceChildren,
  nativeSetAttribute,
  nativeTreeRoot,
  nativeTreeRootActiveElement,
  nativeTreeRootGetElementById,
} from "./html_host.js";
import {
  preventDomEventDefault,
  readDomEventBase,
  readDomKeyboardEvent,
  readDomMouseEvent,
} from "./dom_event_intrinsics.js";
import {
  BreditorToolbarInlineFormatForm,
  type ToolbarInlineFormatFormActionState,
} from "./toolbar_inline_format_form.js";
import {
  compiledKeyboardShortcutBindingsForState,
  isOwnedBrowserCompiledKeyboardShortcuts,
  type BrowserCompiledKeyboardShortcuts,
} from "./keyboard_shortcut_profile_contract.js";

/** Maximum entries inspected from one browser action-state snapshot. */
export const MAX_TOOLBAR_STATE_ENTRIES = 514;

/** Maximum distinct lifecycle listeners retained by one mounted toolbar. */
export const MAX_TOOLBAR_LIFECYCLE_SUBSCRIBERS = 64;

const PREVENT_SCROLL_FOCUS_OPTIONS: FocusOptions = Object.freeze({
  preventScroll: true,
});

/** Action-state fields consumed by the presentation layer. */
export interface ToolbarActionStateEntry {
  readonly id: string;
  readonly availability:
    "enabled" | "disabled" | "blocked" | "unhandled" | "faulted";
  readonly activation:
    "stateless" | "inactive" | "active" | "mixed" | undefined;
  readonly reasonCode?: string | undefined;
  readonly value?: unknown;
}

/** Complete state read model needed by a toolbar refresh. */
export interface ToolbarActionStateSnapshot {
  readonly entries: readonly ToolbarActionStateEntry[];
}

/** Narrow structural view implemented by `BreditorActionStateStore`. */
export interface ToolbarActionStateStore {
  getSnapshot(): ToolbarActionStateSnapshot | undefined;
  getStatus(): Readonly<{
    readonly status: "unavailable" | "fresh" | "stale" | "disposed";
  }>;
  subscribe(listener: () => void): () => void;
}

/**
 * One presentation invocation. `preserve` requires the runtime to use its last
 * exact semantic editor selection even when keyboard focus is in the toolbar.
 */
export interface ToolbarJsonIntentCommand {
  readonly kind: "intentJson";
  readonly intentId: string;
  readonly inputJson: string;
}

/** One closed command emitted by either a button or a native typed form. */
export type ToolbarInvocationCommand =
  | ToolbarCommandDeclaration
  | ToolbarJsonIntentCommand;

export interface ToolbarCommandInvocation {
  readonly stateId: string;
  readonly selection: "preserve";
  readonly command: ToolbarInvocationCommand;
}

/** Closed synchronous outcome returned by a toolbar command dispatcher. */
export type ToolbarCommandDispatchResult = Readonly<{
  readonly status: "completed" | "rejected" | "failed";
}>;

const OWNED_TOOLBAR_DISPATCH_RESULTS = new WeakSet<object>();

/**
 * Mints one immutable dispatch outcome accepted by `BreditorToolbar`.
 *
 * `completed` means the requested target command finished synchronously,
 * `rejected` means that target was not applied, and `failed` means the runtime
 * can no longer prove a safe outcome. A rejected typed intent may still have
 * completed its explicitly requested history boundary before Rust reported a
 * blocked or unhandled target. Failed or malformed results fault the toolbar.
 */
export function toolbarCommandDispatchResult(
  status: ToolbarCommandDispatchResult["status"],
): ToolbarCommandDispatchResult {
  if (status !== "completed" && status !== "rejected" && status !== "failed") {
    throw new TypeError("toolbar dispatch status is invalid");
  }
  const result: ToolbarCommandDispatchResult = Object.freeze({ status });
  OWNED_TOOLBAR_DISPATCH_RESULTS.add(result);
  return result;
}

/** Synchronous semantic sink; queueing and stale-base checks remain runtime-owned. */
export interface ToolbarCommandDispatcher {
  dispatch(invocation: ToolbarCommandInvocation): ToolbarCommandDispatchResult;
}

/** Optional keyboard-shortcut metadata projected onto generated controls. */
export interface BreditorToolbarPresentationOptions {
  /** Descriptor-compiled shortcuts shared with the keyboard event controller. */
  readonly keyboardShortcuts?: BrowserCompiledKeyboardShortcuts;
  /** Host-selected primary modifier used by the active keyboard policy. */
  readonly primaryModifier?: "control" | "meta";
  /** Whether primary-modifier editing shortcuts are currently enabled. */
  readonly shortcutsEnabled?: boolean;
}

/**
 * Converts one declarative toolbar invocation into a guarded queue request.
 *
 * This function performs no dispatch. The runtime supplies its current exact
 * delivery token, receives an ordinary `EngineCommandRequest`, and submits it
 * through the editor's shared queue. Every branch uses `preserveSelectionSync`
 * so moving keyboard focus into the toolbar cannot clear the semantic range.
 */
export function toolbarCommandRequest(
  delivery: EditorDeliveryToken,
  invocation: ToolbarCommandInvocation,
): EngineCommandRequest {
  return buildToolbarCommand(delivery, invocation, false) as EngineCommandRequest;
}

/** Explicit list toolbar delivery, retaining the core's exact semantic selection. @internal */
export function flatListToolbarCommandRequest(delivery: FlatListEditorDeliveryToken,
  invocation: ToolbarCommandInvocation): FlatListEditorCommandRequest {
  return buildToolbarCommand(delivery, invocation, true) as FlatListEditorCommandRequest;
}

/** Explicit recursive-list toolbar request with preserved editor selection. @internal */
export function nestedListToolbarCommandRequest(delivery: NestedListEditorDeliveryToken,
  invocation: ToolbarCommandInvocation): NestedListEditorCommandRequest {
  return buildToolbarCommand(delivery, invocation, "nested") as NestedListEditorCommandRequest;
}

function buildToolbarCommand(delivery: NativeDeliveryToken, invocation: ToolbarCommandInvocation,
  flatLists: boolean | "nested"): NativeCommandRequest {
  const safeInvocation = snapshotToolbarInvocation(invocation);
  const stateId = safeInvocation?.stateId;
  const selection = safeInvocation?.selection;
  const command = safeInvocation?.command;
  if (
    selection !== "preserve" ||
    typeof stateId !== "string" ||
    stateId.length > 128 ||
    !/^[a-z][a-z0-9._-]*\/[a-z][a-z0-9._-]*$/u.test(stateId) ||
    typeof command !== "object" ||
    command === null
  ) {
    throw new TypeError("toolbar invocation is invalid");
  }
  const source = Object.freeze({ kind: "toolbar" as const, detail: stateId });
  const preserved = preserveSelectionSync();
  const builder = nativeCommandBuilder(flatLists, delivery, preserved);
  if (command.kind === "intent") {
    return builder.request(source, {kind: "intent", intentId: command.intentId, input: {kind: "none"}}, "closeBefore");
  }
  if (command.kind === "intentJson") {
    return builder.request(source, {kind: "intent", intentId: command.intentId, input: {kind: "json", value: command.inputJson}}, "closeBefore");
  }
  if (command.kind === "history") {
    return builder.request(source, {kind: "history", operation: command.operation});
  }
  if (command.kind !== "action") {
    throw new TypeError("toolbar command is invalid");
  }
  if (command.input.kind === "none") {
    return builder.request(source, {kind: "action", actionId: command.actionId, input: {kind: "none"}}, command.history);
  }
  if (command.input.kind === "string") {
    return builder.request(source, {kind: "action", actionId: command.actionId, input: {kind: "string", value: command.input.value}}, command.history);
  }
  throw new TypeError("toolbar command is invalid");
}

/** Copies one invocation before any queued command or application callback. @internal */
export function snapshotToolbarInvocation(
  value: unknown,
): ToolbarCommandInvocation | null {
  try {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return null;
    }
    const keys = Reflect.ownKeys(value);
    const expected = ["stateId", "selection", "command"] as const;
    if (
      keys.length !== expected.length ||
      keys.some(
        (key) =>
          typeof key !== "string" ||
          !expected.some((expectedKey) => expectedKey === key),
      )
    ) {
      return null;
    }
    const read = (key: (typeof expected)[number]): unknown => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor === undefined || !("value" in descriptor)) {
        throw new TypeError("toolbar invocation field is invalid");
      }
      return descriptor.value;
    };
    const stateId = read("stateId");
    const selection = read("selection");
    if (typeof stateId !== "string" || selection !== "preserve") {
      return null;
    }
    return Object.freeze({
      stateId,
      selection,
      command: snapshotToolbarInvocationCommand(read("command")),
    });
  } catch {
    return null;
  }
}

function snapshotToolbarInvocationCommand(
  value: unknown,
): ToolbarInvocationCommand {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError("toolbar invocation command is invalid");
  }
  try {
    const kindDescriptor = Object.getOwnPropertyDescriptor(value, "kind");
    if (
      kindDescriptor !== undefined &&
      "value" in kindDescriptor &&
      kindDescriptor.value === "intentJson"
    ) {
      const keys = Reflect.ownKeys(value);
      const expected = ["kind", "intentId", "inputJson"] as const;
      if (
        keys.length !== expected.length ||
        keys.some(
          (key) =>
            typeof key !== "string" ||
            !expected.some((expectedKey) => expectedKey === key),
        )
      ) {
        throw new TypeError("toolbar JSON intent command is invalid");
      }
      const read = (key: (typeof expected)[number]): unknown => {
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (descriptor === undefined || !("value" in descriptor)) {
          throw new TypeError("toolbar JSON intent command is invalid");
        }
        return descriptor.value;
      };
      const intentId = read("intentId");
      const inputJson = read("inputJson");
      if (
        typeof intentId !== "string" ||
        intentId.length > 128 ||
        !/^[a-z][a-z0-9._-]*\/[a-z][a-z0-9._-]*$/u.test(intentId) ||
        !browserCommandJsonIsAdmissible(inputJson)
      ) {
        throw new TypeError("toolbar JSON intent command is invalid");
      }
      return Object.freeze({ kind: "intentJson", intentId, inputJson });
    }
  } catch {
    throw new TypeError("toolbar invocation command is invalid");
  }
  return snapshotToolbarCommandDeclaration(value);
}

/** Observable lifecycle of one mounted toolbar. */
export type BreditorToolbarState = "live" | "faulted" | "disposed";

/** One synchronous notification for the toolbar's terminal transition. */
export type BreditorToolbarSubscriber = (
  state: BreditorToolbarState,
) => unknown;

interface ButtonRecord {
  readonly declaration: ToolbarControlDeclaration;
  readonly button: HTMLButtonElement;
  readonly keyShortcuts: string | undefined;
  invocation: ToolbarCommandInvocation | undefined;
  form: BreditorToolbarInlineFormatForm | undefined;
  readonly onPointerDown: (event: PointerEvent) => void;
  readonly onMouseDown: (event: MouseEvent) => void;
  readonly onFocus: () => void;
  readonly onKeyDown: (event: KeyboardEvent) => void;
  readonly onClick: (event: MouseEvent) => void;
  enabled: boolean;
  pressed: "false" | "true" | "mixed" | undefined;
}

interface NormalizedActionState {
  readonly availability: ToolbarActionStateEntry["availability"];
  readonly activation: ToolbarActionStateEntry["activation"];
  readonly reasonCode: string | undefined;
  readonly value: unknown;
}

interface ToolbarSubscriberSlot {
  readonly listener: BreditorToolbarSubscriber;
  references: number;
}

interface ToolbarFormFocusRestore {
  readonly form: BreditorToolbarInlineFormatForm;
  readonly control: HTMLElement;
}

interface NormalizedShortcutPresentation {
  readonly keyboardShortcuts: BrowserCompiledKeyboardShortcuts;
  readonly primaryModifier: "control" | "meta";
}

interface LayoutGroupView {
  readonly declaration: ToolbarLayoutGroupDeclaration;
  readonly element: HTMLDivElement;
  readonly row: number;
  /** First button index (inclusive) and last button index (exclusive). */
  readonly start: number;
  readonly end: number;
}

interface LayoutState {
  readonly declaration: ToolbarLayoutDeclaration;
  readonly rows: readonly HTMLDivElement[];
  readonly groups: readonly LayoutGroupView[];
  /** Button index to group index. */
  readonly groupOf: readonly number[];
  readonly more: HTMLButtonElement | undefined;
  readonly popup: HTMLDivElement | undefined;
  readonly popupId: string | undefined;
  /** Group indices currently in the overflow menu. */
  overflow: ReadonlySet<number>;
  open: boolean;
  readonly widths: number[];
  moreWidth: number | undefined;
  lastAvailable: number | undefined;
  observer: ResizeObserver | undefined;
  focusTimer: ReturnType<typeof setTimeout> | undefined;
}

const TOOLBAR_HOSTS = new WeakMap<HTMLElement, BreditorToolbar>();
let nextOverflowIdentity = 1;
const NOOP_UNSUBSCRIBE = Object.freeze((): void => {});

function nodeSequenceHasPrefix(
  actual: readonly ChildNode[],
  prefix: readonly ChildNode[],
): boolean {
  if (actual.length < prefix.length) return false;
  for (let index = 0; index < prefix.length; index += 1) {
    if (actual[index] !== prefix[index]) return false;
  }
  return true;
}

function normalizeShortcutPresentation(
  value: BreditorToolbarPresentationOptions | undefined,
): NormalizedShortcutPresentation | undefined {
  if (value === undefined) return undefined;
  try {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new TypeError("toolbar presentation options are invalid");
    }
    const expected = new Set([
      "keyboardShortcuts",
      "primaryModifier",
      "shortcutsEnabled",
    ]);
    const keys = Reflect.ownKeys(value);
    if (
      keys.some((key) => typeof key !== "string" || !expected.has(key))
    ) {
      throw new TypeError("toolbar presentation options are invalid");
    }
    const read = (key: string): unknown => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor === undefined) return undefined;
      if (!("value" in descriptor)) {
        throw new TypeError("toolbar presentation options are invalid");
      }
      return descriptor.value;
    };
    const keyboardShortcuts = read("keyboardShortcuts");
    const primaryModifier = read("primaryModifier");
    const shortcutsEnabled = read("shortcutsEnabled");
    if (
      (keyboardShortcuts !== undefined &&
        !isOwnedBrowserCompiledKeyboardShortcuts(keyboardShortcuts)) ||
      (primaryModifier !== undefined &&
        primaryModifier !== "control" &&
        primaryModifier !== "meta") ||
      (shortcutsEnabled !== undefined &&
        typeof shortcutsEnabled !== "boolean")
    ) {
      throw new TypeError("toolbar presentation options are invalid");
    }
    if (shortcutsEnabled !== true) return undefined;
    if (
      !isOwnedBrowserCompiledKeyboardShortcuts(keyboardShortcuts) ||
      (primaryModifier !== "control" && primaryModifier !== "meta")
    ) {
      throw new TypeError("enabled toolbar shortcuts require presentation data");
    }
    return Object.freeze({ keyboardShortcuts, primaryModifier });
  } catch {
    throw new TypeError("toolbar presentation options are invalid");
  }
}

function toolbarKeyShortcuts(
  presentation: NormalizedShortcutPresentation | undefined,
  stateId: string,
): string | undefined {
  if (presentation === undefined) return undefined;
  const bindings = compiledKeyboardShortcutBindingsForState(
    presentation.keyboardShortcuts,
    stateId,
  );
  if (bindings.length === 0) return undefined;
  const primary =
    presentation.primaryModifier === "meta" ? "Meta" : "Control";
  return bindings
    .map(
      (binding) =>
        `${primary}+${binding.shift ? "Shift+" : ""}${binding.code.slice(3)}`,
    )
    .join(" ");
}

/**
 * Accessible native-button toolbar driven only by a frozen manifest and store.
 *
 * Pointer activation prevents the toolbar from taking focus, preserving the
 * browser selection. Keyboard activation keeps toolbar focus and dispatches an
 * explicit `selection: "preserve"` invocation, which lets the runtime reuse its
 * last exact semantic editor selection. Every click is still revalidated by the
 * command runtime; an action-state snapshot is display and admission guidance,
 * never an executable capability.
 */
export class BreditorToolbar {
  readonly #host: HTMLElement;
  readonly #ownerDocument: Document;
  readonly #baselineChildren!: readonly ChildNode[];
  readonly #element!: HTMLDivElement;
  readonly #manifest!: ToolbarManifest;
  readonly #readSnapshot!: () => ToolbarActionStateSnapshot | undefined;
  readonly #readStoreStatus!: () => unknown;
  readonly #dispatch!: (invocation: ToolbarCommandInvocation) => unknown;
  readonly #shortcutPresentation!: NormalizedShortcutPresentation | undefined;
  readonly #buttons: ButtonRecord[] = [];
  readonly #forms: BreditorToolbarInlineFormatForm[] = [];
  readonly #subscribers: ToolbarSubscriberSlot[] = [];
  #unsubscribe: (() => void) | undefined;
  #activeIndex = 0;
  /** The roving tab stop is the overflow "More" button. */
  #moreActive = false;
  #layout: LayoutState | undefined;
  #formDispatching = false;
  #state: BreditorToolbarState = "live";

  constructor(
    host: HTMLElement,
    manifest: ToolbarManifest,
    stateStore: ToolbarActionStateStore,
    dispatcher: ToolbarCommandDispatcher,
    presentation?: BreditorToolbarPresentationOptions,
  ) {
    requireToolbarHost(host);
    const hostFacts = nativeHtmlHostFacts(host);
    if (hostFacts === undefined) {
      throw new TypeError("toolbar host is invalid");
    }
    if (TOOLBAR_HOSTS.has(host)) {
      throw new TypeError("toolbar host already has a live Breditor toolbar");
    }
    this.#host = host;
    this.#ownerDocument = hostFacts.ownerDocument;
    // Reserve before inspecting any application-controlled dependency. A
    // descriptor/proxy trap may reenter construction, but it cannot create a
    // second live toolbar for this mount while the outer constructor is open.
    TOOLBAR_HOSTS.set(host, this);

    try {
      this.#baselineChildren = nativeChildNodes(host);
      this.#manifest = isOwnedToolbarManifest(manifest)
        ? manifest
        : createToolbarManifest(manifest);
      this.#shortcutPresentation = normalizeShortcutPresentation(presentation);

      const store = requireObject(stateStore, "toolbar action-state store");
      const getSnapshot = store["getSnapshot"];
      const getStatus = store["getStatus"];
      const subscribe = store["subscribe"];
      if (
        typeof getSnapshot !== "function" ||
        typeof getStatus !== "function" ||
        typeof subscribe !== "function"
      ) {
        throw new TypeError("toolbar action-state store is invalid");
      }
      this.#readSnapshot = () =>
        Reflect.apply(getSnapshot, stateStore, []) as
          ToolbarActionStateSnapshot | undefined;
      this.#readStoreStatus = () =>
        Reflect.apply(getStatus, stateStore, []) as unknown;

      const dispatchTarget = requireObject(
        dispatcher,
        "toolbar command dispatcher",
      );
      const dispatch = dispatchTarget["dispatch"];
      if (typeof dispatch !== "function") {
        throw new TypeError("toolbar command dispatcher is invalid");
      }
      this.#dispatch = (invocation) =>
        Reflect.apply(dispatch, dispatcher, [invocation]);

      const element = nativeCreateHtmlElement(this.#ownerDocument, "div");
      nativeSetAttribute(element, "data-breditor-toolbar-root", "");
      nativeSetAttribute(element, "role", "toolbar");
      nativeSetAttribute(element, "aria-label", this.#manifest.label);
      nativeSetAttribute(element, "aria-orientation", "horizontal");
      this.#element = element;
      const currentHostChildren = nativeChildNodes(host);
      if (
        currentHostChildren.length !== this.#baselineChildren.length ||
        !nodeSequenceHasPrefix(currentHostChildren, this.#baselineChildren)
      ) {
        throw new TypeError("toolbar host changed during construction");
      }
      nativeAppendChild(host, element);
      this.#installButtons();
      const unsubscribe = Reflect.apply(subscribe, stateStore, [
        this.#refreshFromStore,
      ]);
      if (typeof unsubscribe !== "function") {
        throw new TypeError("toolbar action-state subscription is invalid");
      }
      this.#unsubscribe = unsubscribe;
      if (this.#state === "live") {
        this.#refreshFromStore();
        if (this.#state === "live" && !this.validateCanonicalDom()) {
          throw new TypeError("toolbar host changed during construction");
        }
        if (this.#state === "live") this.#startLayout();
      } else {
        this.#releaseSubscription();
      }
    } catch (error) {
      // A broken subscriber can retain the callback before throwing or
      // returning an invalid unsubscribe value. Make every retained callback
      // inert before rolling back the owned DOM and mount registration.
      this.#state = "disposed";
      this.#releaseSubscription();
      if (this.#element !== undefined) {
        this.#disposeInstalledDom();
      }
      if (TOOLBAR_HOSTS.get(host) === this) {
        TOOLBAR_HOSTS.delete(host);
      }
      throw error;
    }
  }

  /** Owned element carrying `role="toolbar"` and the generated native buttons. */
  get element(): HTMLElement {
    return this.#element;
  }

  /** Frozen presentation manifest captured by this toolbar. */
  get manifest(): ToolbarManifest {
    return this.#manifest;
  }

  /** Current lifecycle; callback contract violations fail the toolbar closed. */
  get state(): BreditorToolbarState {
    return this.#state;
  }

  /** Proves the exact startup-owned toolbar DOM before its owner escapes. @internal */
  validateCanonicalDom(): boolean {
    if (this.#state !== "live") return false;
    try {
      const hostFacts = nativeHtmlHostFacts(this.#host);
      const rootFacts = nativeHtmlHostFacts(this.#element);
      const hostChildren = nativeChildNodes(this.#host);
      const rootChildren = nativeChildNodes(this.#element);
      const rootAttributeNames = nativeAttributeNames(this.#element);
      return (
        hostFacts !== undefined &&
        hostFacts.isConnected &&
        isSafeToolbarHost(this.#host) &&
        rootFacts !== undefined &&
        rootFacts.isConnected &&
        rootFacts.ownerDocument === this.#ownerDocument &&
        rootFacts.tagName === "DIV" &&
        nativeParentElement(this.#element) === this.#host &&
        hostChildren.length ===
          this.#baselineChildren.length + 1 + this.#forms.length &&
        nodeSequenceHasPrefix(hostChildren, this.#baselineChildren) &&
        hostChildren[this.#baselineChildren.length] === this.#element &&
        rootAttributeNames.length === (this.#layout === undefined ? 4 : 5) &&
        nativeHasAttribute(this.#element, "data-breditor-toolbar-root") &&
        nativeGetAttribute(this.#element, "data-breditor-toolbar-root") === "" &&
        nativeGetAttribute(this.#element, "role") === "toolbar" &&
        nativeGetAttribute(this.#element, "aria-label") === this.#manifest.label &&
        nativeGetAttribute(this.#element, "aria-orientation") === "horizontal" &&
        (this.#layout === undefined
          ? rootChildren.length === this.#buttons.length &&
            this.#buttons.every(
              (record, index) => rootChildren[index] === record.button,
            )
          : this.#validLayoutDom(rootChildren)) &&
        this.#buttons.every((record, index) =>
          isCanonicalToolbarButton(
            record,
            this.#buttonParent(index),
            this.#ownerDocument,
            !this.#moreActive && index === this.#activeIndex,
          ),
        ) &&
        this.#forms.every(
          (form, index) =>
            hostChildren[this.#baselineChildren.length + index + 1] ===
              form.panel &&
            form.validateCanonicalDom(this.#launcherParent(form)),
        )
      );
    } catch {
      return false;
    }
  }

  /** The element that owns one generated button: the root or its group. */
  #buttonParent(index: number): HTMLElement {
    const group = this.#layout?.groupOf[index];
    if (group === undefined) return this.#element;
    return this.#layout?.groups[group]?.element ?? this.#element;
  }

  #launcherParent(form: BreditorToolbarInlineFormatForm): HTMLElement {
    const index = this.#buttons.findIndex((record) => record.form === form);
    return this.#buttonParent(index);
  }

  /**
   * Subscribes to the single terminal lifecycle transition.
   *
   * Duplicate functions share one delivery while retaining independent,
   * idempotent unsubscribe closures. Subscriber failures are listener-local.
   */
  subscribe(listener: BreditorToolbarSubscriber): () => void {
    if (typeof listener !== "function") {
      throw new TypeError("toolbar subscriber must be callable");
    }
    if (this.#state !== "live") return NOOP_UNSUBSCRIBE;
    let slot = this.#subscribers.find(
      (candidate) => candidate.listener === listener,
    );
    if (slot === undefined) {
      if (this.#subscribers.length >= MAX_TOOLBAR_LIFECYCLE_SUBSCRIBERS) {
        throw new RangeError("toolbar subscriber capacity is exhausted");
      }
      slot = { listener, references: 0 };
      this.#subscribers.push(slot);
    }
    slot.references += 1;
    let active = true;
    return Object.freeze((): void => {
      if (!active) return;
      active = false;
      slot.references -= 1;
      if (slot.references !== 0) return;
      const index = this.#subscribers.indexOf(slot);
      if (index !== -1) this.#subscribers.splice(index, 1);
    });
  }

  /** Re-reads the latest published action-state snapshot and updates ARIA state. */
  refresh(): void {
    this.#refreshFromStore();
  }

  /** Removes subscriptions, listeners, generated controls, and installed attributes. */
  dispose(): void {
    if (this.#state === "disposed") return;
    this.#state = "disposed";
    this.#releaseSubscription();
    this.#disposeInstalledDom();
    if (TOOLBAR_HOSTS.get(this.#host) === this) {
      TOOLBAR_HOSTS.delete(this.#host);
    }
    this.#notifyTerminal("disposed");
  }

  #installButtons(): void {
    const groupElements = this.#installLayoutContainers();
    for (let index = 0; index < this.#manifest.controls.length; index += 1) {
      const declaration = this.#manifest.controls[index];
      if (declaration === undefined) continue;
      const button = nativeCreateHtmlElement(this.#ownerDocument, "button");
      nativeSetAttribute(button, "type", "button");
      nativeReplaceChildren(button, declaration.label);
      nativeSetAttribute(button, "aria-label", declaration.label);
      nativeSetAttribute(button, "aria-disabled", "true");
      nativeSetAttribute(button, "tabindex", index === 0 ? "0" : "-1");
      nativeSetAttribute(button, "data-breditor-state-id", declaration.stateId);
      if (declaration.group !== undefined) {
        nativeSetAttribute(button, "data-breditor-group", declaration.group);
      }
      if (
        declaration.kind === "button" &&
        declaration.activation === "tracked"
      ) {
        nativeSetAttribute(button, "aria-pressed", "false");
      }
      const keyShortcuts = toolbarKeyShortcuts(
        this.#shortcutPresentation,
        declaration.stateId,
      );
      if (keyShortcuts !== undefined) {
        nativeSetAttribute(button, "aria-keyshortcuts", keyShortcuts);
      }

      const invocation: ToolbarCommandInvocation | undefined =
        declaration.kind === "button"
          ? Object.freeze({
              stateId: declaration.stateId,
              selection: "preserve",
              command: declaration.command,
            })
          : undefined;
      const record = {} as ButtonRecord;
      const onPointerDown = (event: PointerEvent) => {
        this.#guardEvent(() => this.#handlePointerDown(index, event));
      };
      const onMouseDown = (event: MouseEvent) => {
        this.#guardEvent(() => this.#handleMouseDown(index, event));
      };
      const onFocus = () => {
        this.#guardEvent(() => this.#handleFocus(index));
      };
      const onKeyDown = (event: KeyboardEvent) => {
        this.#guardEvent(() => this.#handleKeyDown(index, event));
      };
      const onClick = (event: MouseEvent) => {
        this.#guardEvent(() => this.#handleClick(record, event));
      };
      Object.assign(record, {
        declaration,
        button,
        keyShortcuts,
        invocation,
        form: undefined,
        onPointerDown,
        onMouseDown,
        onFocus,
        onKeyDown,
        onClick,
        enabled: false,
        pressed:
          declaration.kind === "button" && declaration.activation === "tracked"
            ? "false"
            : undefined,
      });
      this.#buttons.push(record);
      nativeAddEventListener(button, "pointerdown", onPointerDown);
      nativeAddEventListener(button, "mousedown", onMouseDown);
      nativeAddEventListener(button, "focus", onFocus);
      nativeAddEventListener(button, "keydown", onKeyDown);
      nativeAddEventListener(button, "click", onClick);
      const groupIndex = this.#layout?.groupOf[index];
      nativeAppendChild(
        groupIndex === undefined
          ? this.#element
          : (groupElements[groupIndex] ?? this.#element),
        button,
      );
      if (declaration.kind === "inlineFormatForm") {
        const form = new BreditorToolbarInlineFormatForm(
          this.#ownerDocument,
          this.#host,
          button,
          declaration,
          (operation, inputJson) =>
            this.#dispatchInlineFormatForm(record, operation, inputJson),
          (callback) => this.#guardEvent(callback),
          (opening) => this.#closeOtherForms(opening),
          this.#refreshFromStore,
        );
        record.form = form;
        this.#forms.push(form);
      }
    }
    this.#installOverflowControls();
  }

  /**
   * Builds rows and group containers for a manifest layout. Layout-critical
   * properties use CSSOM (not style attributes), so a strict `style-src` CSP
   * still applies them; colors, gaps and padding stay host CSS.
   */
  #installLayoutContainers(): HTMLDivElement[] {
    const declaration = this.#manifest.layout;
    if (declaration === undefined) return [];
    const wrap = declaration.mode === "wrap";
    const rows: HTMLDivElement[] = [];
    const groups: LayoutGroupView[] = [];
    const groupOf: number[] = [];
    let controlIndex = 0;
    for (const group of declaration.groups) {
      if (rows.length === 0 || group.rowBreakBefore) {
        const row = nativeCreateHtmlElement(this.#ownerDocument, "div");
        nativeSetAttribute(row, "data-breditor-toolbar-row", "");
        setLayoutStyle(row, {
          display: "flex",
          "flex-wrap": wrap ? "wrap" : "nowrap",
          "align-items": "center",
          "min-width": "0",
        });
        nativeAppendChild(this.#element, row);
        rows.push(row);
      }
      const element = nativeCreateHtmlElement(this.#ownerDocument, "div");
      nativeSetAttribute(element, "role", "group");
      nativeSetAttribute(element, "aria-label", group.label);
      nativeSetAttribute(element, "data-breditor-toolbar-group", group.id);
      setLayoutStyle(element, {
        display: "flex",
        "flex-wrap": "wrap",
        "align-items": "center",
        flex: wrap ? "0 1 auto" : "none",
        "min-width": "0",
      });
      nativeAppendChild(rows[rows.length - 1]!, element);
      const start = controlIndex;
      while (
        controlIndex < this.#manifest.controls.length &&
        this.#manifest.controls[controlIndex]?.group === group.id
      ) {
        groupOf.push(groups.length);
        controlIndex += 1;
      }
      groups.push({
        declaration: group,
        element,
        row: rows.length - 1,
        start,
        end: controlIndex,
      });
    }
    setLayoutStyle(this.#element, { position: "relative" });
    this.#layout = {
      declaration,
      rows,
      groups,
      groupOf,
      more: undefined,
      popup: undefined,
      popupId: undefined,
      overflow: new Set(),
      open: false,
      widths: groups.map(() => 0),
      moreWidth: undefined,
      lastAvailable: undefined,
      observer: undefined,
      focusTimer: undefined,
    };
    return groups.map((group) => group.element);
  }

  #installOverflowControls(): void {
    const layout = this.#layout;
    if (layout === undefined || layout.declaration.mode !== "overflow") return;
    const label = layout.declaration.overflowLabel;
    const more = nativeCreateHtmlElement(this.#ownerDocument, "button");
    nativeSetAttribute(more, "type", "button");
    nativeReplaceChildren(more, label);
    nativeSetAttribute(more, "aria-label", label);
    nativeSetAttribute(more, "aria-expanded", "false");
    nativeSetAttribute(more, "tabindex", "-1");
    nativeSetAttribute(more, "data-breditor-toolbar-more", "");
    setLayoutStyle(more, { flex: "none" });
    setShown(more, false);
    const popup = nativeCreateHtmlElement(this.#ownerDocument, "div");
    const popupId = nextAvailableOverflowId(nativeTreeRoot(this.#host));
    nativeSetAttribute(popup, "id", popupId);
    nativeSetAttribute(popup, "role", "group");
    nativeSetAttribute(popup, "aria-label", label);
    nativeSetAttribute(popup, "data-breditor-toolbar-overflow", "");
    nativeSetAttribute(more, "aria-controls", popupId);
    setLayoutStyle(popup, {
      position: "absolute",
      top: "100%",
      "inset-inline-end": "0",
      "z-index": "1",
      "flex-direction": "column",
      "align-items": "flex-start",
      "max-width": "100%",
      "box-sizing": "border-box",
    });
    setShown(popup, false, "flex");
    nativeAppendChild(layout.rows[layout.rows.length - 1]!, more);
    nativeAppendChild(this.#element, popup);
    Object.assign(layout, { more, popup, popupId });
    nativeAddEventListener(more, "pointerdown", this.#onMorePointerDown);
    nativeAddEventListener(more, "mousedown", this.#onMorePointerDown);
    nativeAddEventListener(more, "focus", this.#onMoreFocus);
    nativeAddEventListener(more, "keydown", this.#onMoreKeyDown);
    nativeAddEventListener(more, "click", this.#onMoreClick);
    nativeAddEventListener(this.#ownerDocument, "pointerdown", this.#onDocumentPointerDown);
    nativeAddEventListener(this.#host, "focusout", this.#onHostFocusOut);
  }

  /** Current layout arrangement, or `undefined` without a manifest layout. */
  get layoutState():
    | Readonly<{
        mode: "overflow" | "wrap";
        rows: readonly (readonly string[])[];
        overflow: readonly string[];
        open: boolean;
      }>
    | undefined {
    const layout = this.#layout;
    if (layout === undefined) return undefined;
    const rows = layout.rows.map((_, row) =>
      Object.freeze(
        layout.groups
          .filter(
            (group, index) => group.row === row && !layout.overflow.has(index),
          )
          .map((group) => group.declaration.id),
      ),
    );
    return Object.freeze({
      mode: layout.declaration.mode,
      rows: Object.freeze(rows),
      overflow: Object.freeze(
        layout.groups
          .filter((_, index) => layout.overflow.has(index))
          .map((group) => group.declaration.id),
      ),
      open: layout.open,
    });
  }

  #startLayout(): void {
    const layout = this.#layout;
    if (layout === undefined || layout.declaration.mode !== "overflow") return;
    const view = nativeDocumentDefaultView(this.#ownerDocument);
    const Observer = view?.ResizeObserver;
    if (typeof Observer === "function") {
      // The root reports width changes; the groups report their own size
      // changes (for example web fonts arriving) while the width is unchanged.
      layout.observer = new Observer(this.#onResize);
      layout.observer.observe(this.#element);
      for (const group of layout.groups) layout.observer.observe(group.element);
    } else if (view !== null && view !== undefined) {
      nativeAddEventListener(view, "resize", this.#onWindowResize);
    }
    this.#arrange(true);
  }

  readonly #onResize = (): void => {
    this.#guardEvent(() => this.#arrange(true));
  };

  readonly #onWindowResize = (): void => {
    this.#guardEvent(() => this.#arrange(false));
  };

  /**
   * One measurement pass: reads the row's content width, the gap and the
   * natural width of every visible group (overflowed groups keep their last
   * measured width), then applies the pure arrangement only when it differs.
   * Applying never changes the root's inline size or a row group's natural
   * width, so the next observation computes the same arrangement and stops.
   */
  #arrange(force: boolean): void {
    const layout = this.#layout;
    if (layout === undefined || layout.declaration.mode !== "overflow") return;
    if (this.#state !== "live") return;
    const view = nativeDocumentDefaultView(this.#ownerDocument);
    const firstRow = layout.rows[0];
    if (view === null || view === undefined || firstRow === undefined) return;
    // A toolbar that is not rendered (display: none) has nothing to measure.
    if (firstRow.getClientRects().length === 0) return;
    const style = view.getComputedStyle(firstRow);
    const available =
      firstRow.clientWidth -
      cssPixels(style.paddingLeft) -
      cssPixels(style.paddingRight);
    if (!force && layout.lastAvailable === available) return;
    layout.lastAvailable = available;
    const gap = cssPixels(style.columnGap);
    layout.groups.forEach((group, index) => {
      if (!layout.overflow.has(index)) {
        layout.widths[index] = group.element.getBoundingClientRect().width;
      }
    });
    const more = layout.more;
    if (more !== undefined) {
      if (layout.overflow.size > 0) {
        layout.moreWidth = more.getBoundingClientRect().width;
      } else if (layout.moreWidth === undefined || layout.moreWidth === 0) {
        setShown(more, true);
        layout.moreWidth = more.getBoundingClientRect().width;
        setShown(more, false);
      }
    }
    const arrangement = computeToolbarOverflow({
      groups: layout.groups.map((group, index) => ({
        id: group.declaration.id,
        row: group.row,
        priority: group.declaration.priority,
        width: layout.widths[index] ?? 0,
      })),
      available,
      gap,
      moreWidth: layout.moreWidth ?? 0,
    });
    const next = new Set<number>();
    for (const id of arrangement.overflow) {
      const index = layout.groups.findIndex(
        (group) => group.declaration.id === id,
      );
      if (index !== -1) next.add(index);
    }
    if (
      next.size === layout.overflow.size &&
      [...next].every((index) => layout.overflow.has(index))
    ) {
      return;
    }
    this.#applyOverflow(next);
  }

  #applyOverflow(next: ReadonlySet<number>): void {
    const layout = this.#layout;
    if (layout === undefined) return;
    const active = nativeTreeRootActiveElement(nativeTreeRoot(this.#element));
    const focusedIndex = this.#buttons.findIndex(
      (record) => record.button === active,
    );
    const moreFocused = layout.more !== undefined && active === layout.more;
    if (layout.open) this.#closeOverflow(false);
    // Forms launched from a control that is about to move into the closed
    // menu close first, so a later focus restore never targets a hidden button.
    this.#buttons.forEach((record, index) => {
      const group = layout.groupOf[index];
      if (
        group !== undefined &&
        next.has(group) &&
        !layout.overflow.has(group) &&
        record.form?.isOpen === true
      ) {
        record.form.close(false, true);
      }
    });
    layout.overflow = next;
    layout.rows.forEach((row, rowIndex) => {
      const children: Node[] = layout.groups
        .filter((group, index) => group.row === rowIndex && !next.has(index))
        .map((group) => group.element);
      if (rowIndex === layout.rows.length - 1 && layout.more !== undefined) {
        children.push(layout.more);
      }
      replaceChildrenIfChanged(row, children);
    });
    if (layout.popup !== undefined) {
      replaceChildrenIfChanged(
        layout.popup,
        layout.groups
          .filter((_, index) => next.has(index))
          .map((group) => group.element),
      );
    }
    if (layout.more !== undefined) setShown(layout.more, next.size > 0);
    if (this.#moreActive && next.size === 0) this.#moreActive = false;
    if (!this.#moreActive && this.#isOverflowed(this.#activeIndex)) {
      this.#moreActive = true;
    }
    this.#writeTabStops();
    // Moving nodes blurs them. Focus that was on a control that stayed in a row
    // returns to it; focus on a control that left for the menu, or on a "More"
    // button that disappeared, moves to the current roving stop.
    if (focusedIndex !== -1 || moreFocused) {
      if (focusedIndex !== -1 && !this.#isOverflowed(focusedIndex)) {
        this.#focusElement(this.#buttons[focusedIndex]!.button);
      } else {
        this.#focusRovingStop();
      }
    }
  }

  #isOverflowed(index: number): boolean {
    const layout = this.#layout;
    if (layout === undefined) return false;
    const group = layout.groupOf[index];
    return group !== undefined && layout.overflow.has(group);
  }

  #writeTabStops(): void {
    for (let candidate = 0; candidate < this.#buttons.length; candidate += 1) {
      const button = this.#buttons[candidate]?.button;
      if (button !== undefined) {
        nativeSetAttribute(
          button,
          "tabindex",
          !this.#moreActive && candidate === this.#activeIndex ? "0" : "-1",
        );
      }
    }
    const more = this.#layout?.more;
    if (more !== undefined) {
      nativeSetAttribute(more, "tabindex", this.#moreActive ? "0" : "-1");
    }
  }

  #focusElement(element: HTMLElement): void {
    if (this.#state !== "live") return;
    if (!nativeContainsNode(this.#element, element)) {
      this.#fault();
      return;
    }
    nativeFocusHtmlElement(element, PREVENT_SCROLL_FOCUS_OPTIONS);
    if (nativeTreeRootActiveElement(nativeTreeRoot(element)) !== element) {
      this.#fault();
    }
  }

  #focusRovingStop(): void {
    const more = this.#layout?.more;
    if (this.#moreActive && more !== undefined) {
      this.#focusElement(more);
      return;
    }
    const button = this.#buttons[this.#activeIndex]?.button;
    if (button !== undefined) this.#focusElement(button);
  }

  /** Top-level roving order: visible controls, then "More" when shown. */
  #topLevelStops(): (number | "more")[] {
    const stops: (number | "more")[] = [];
    for (let index = 0; index < this.#buttons.length; index += 1) {
      if (!this.#isOverflowed(index)) stops.push(index);
    }
    if ((this.#layout?.overflow.size ?? 0) > 0) stops.push("more");
    return stops;
  }

  #overflowStops(): number[] {
    const stops: number[] = [];
    for (let index = 0; index < this.#buttons.length; index += 1) {
      if (this.#isOverflowed(index)) stops.push(index);
    }
    return stops;
  }

  #moveToStop(stop: number | "more"): void {
    if (stop === "more") {
      this.#moreActive = true;
      this.#writeTabStops();
      const more = this.#layout?.more;
      if (more !== undefined) this.#focusElement(more);
      return;
    }
    this.#setActiveIndex(stop, true);
  }

  #isRightToLeft(): boolean {
    try {
      const view = nativeDocumentDefaultView(this.#ownerDocument);
      return view?.getComputedStyle(this.#element).direction === "rtl";
    } catch {
      return false;
    }
  }

  /**
   * WAI-ARIA toolbar keys for a laid-out toolbar. Returns false for keys it
   * does not own, which then keep their native behavior.
   */
  #handleLayoutKey(current: number | "more", key: string): boolean {
    const layout = this.#layout;
    if (layout === undefined) return false;
    const rtl = this.#isRightToLeft();
    const forward = rtl ? "ArrowLeft" : "ArrowRight";
    const backward = rtl ? "ArrowRight" : "ArrowLeft";
    if (current !== "more" && this.#isOverflowed(current)) {
      const stops = this.#overflowStops();
      const position = stops.indexOf(current);
      let target: number | undefined;
      if (key === "ArrowDown" || key === forward) {
        target = stops[(position + 1) % stops.length];
      } else if (key === "ArrowUp" || key === backward) {
        target = stops[(position - 1 + stops.length) % stops.length];
      } else if (key === "Home") {
        target = stops[0];
      } else if (key === "End") {
        target = stops[stops.length - 1];
      } else if (key === "Escape") {
        this.#closeOverflow(true);
        return true;
      } else {
        return false;
      }
      if (target !== undefined) {
        this.#focusElement(this.#buttons[target]!.button);
      }
      return true;
    }
    if (current === "more") {
      if (key === "ArrowDown" || key === "ArrowUp") {
        this.#openOverflow();
        const stops = this.#overflowStops();
        const target =
          key === "ArrowDown" ? stops[0] : stops[stops.length - 1];
        if (target !== undefined) {
          this.#focusElement(this.#buttons[target]!.button);
        }
        return true;
      }
      if (key === "Escape" && layout.open) {
        this.#closeOverflow(true);
        return true;
      }
    }
    const stops = this.#topLevelStops();
    const position = stops.indexOf(current);
    let target: number | "more" | undefined;
    if (key === forward || (current !== "more" && key === "ArrowDown")) {
      target = stops[(position + 1) % stops.length];
    } else if (key === backward || (current !== "more" && key === "ArrowUp")) {
      target = stops[(position - 1 + stops.length) % stops.length];
    } else if (key === "Home") {
      target = stops[0];
    } else if (key === "End") {
      target = stops[stops.length - 1];
    } else {
      return false;
    }
    if (layout.open) this.#closeOverflow(false);
    if (target !== undefined) this.#moveToStop(target);
    return true;
  }

  #openOverflow(): void {
    const layout = this.#layout;
    if (
      layout?.popup === undefined ||
      layout.more === undefined ||
      layout.open ||
      layout.overflow.size === 0
    ) {
      return;
    }
    layout.open = true;
    setShown(layout.popup, true, "flex");
    nativeSetAttribute(layout.more, "aria-expanded", "true");
  }

  #closeOverflow(focusMore: boolean): void {
    const layout = this.#layout;
    if (layout?.popup === undefined || layout.more === undefined) return;
    if (layout.open) {
      this.#buttons.forEach((record, index) => {
        if (this.#isOverflowed(index) && record.form?.isOpen === true) {
          record.form.close(false, true);
        }
      });
    }
    layout.open = false;
    setShown(layout.popup, false, "flex");
    nativeSetAttribute(layout.more, "aria-expanded", "false");
    if (focusMore && layout.overflow.size > 0) {
      this.#moreActive = true;
      this.#writeTabStops();
      this.#focusElement(layout.more);
    }
  }

  readonly #onMorePointerDown = (event: Event): void => {
    this.#guardEvent(() => {
      const snapshot = readDomMouseEvent(event);
      if (
        snapshot === null ||
        snapshot.button !== 0 ||
        snapshot.base.defaultPrevented
      ) {
        return;
      }
      if (!preventDomEventDefault(event).ok) this.#fault();
    });
  };

  readonly #onMoreFocus = (): void => {
    this.#guardEvent(() => {
      this.#moreActive = true;
      this.#writeTabStops();
    });
  };

  readonly #onMoreKeyDown = (event: KeyboardEvent): void => {
    this.#guardEvent(() => {
      const base = readDomEventBase(event);
      const key = readDomKeyboardEvent(event);
      if (
        base?.type !== "keydown" ||
        key === null ||
        base.defaultPrevented ||
        key.altKey ||
        key.ctrlKey ||
        key.metaKey ||
        key.shiftKey
      ) {
        return;
      }
      if (this.#handleLayoutKey("more", key.key)) {
        if (!preventDomEventDefault(event).ok) this.#fault();
      }
    });
  };

  readonly #onMoreClick = (event: MouseEvent): void => {
    this.#guardEvent(() => {
      const layout = this.#layout;
      const snapshot = readDomMouseEvent(event);
      if (layout?.more === undefined || snapshot?.base.type !== "click") return;
      if (!preventDomEventDefault(event).ok) {
        this.#fault();
        return;
      }
      if (layout.open) {
        this.#closeOverflow(false);
        return;
      }
      // A keyboard activation (the button has focus) moves into the menu; a
      // pointer activation leaves focus, and the editor selection, in place.
      const keyboard =
        nativeTreeRootActiveElement(nativeTreeRoot(layout.more)) ===
        layout.more;
      this.#openOverflow();
      const first = this.#overflowStops()[0];
      if (keyboard && first !== undefined) {
        this.#focusElement(this.#buttons[first]!.button);
      }
    });
  };

  #insideToolbarOrForms(node: unknown): boolean {
    if (typeof node !== "object" || node === null) return false;
    try {
      if (nativeContainsNode(this.#element, node as Node)) return true;
      return this.#forms.some((form) =>
        nativeContainsNode(form.panel, node as Node),
      );
    } catch {
      return false;
    }
  }

  readonly #onDocumentPointerDown = (event: Event): void => {
    this.#guardEvent(() => {
      if (this.#layout?.open !== true) return;
      const target = readDomEventBase(event)?.target;
      if (!this.#insideToolbarOrForms(target)) this.#closeOverflow(false);
    });
  };

  readonly #onHostFocusOut = (): void => {
    const layout = this.#layout;
    const view = nativeDocumentDefaultView(this.#ownerDocument);
    if (layout === undefined || !layout.open || view === null || view === undefined) {
      return;
    }
    // Focus lands after focusout (and microtasks run between listeners), so
    // check on the next task whether it left the toolbar and its forms.
    if (layout.focusTimer !== undefined) view.clearTimeout(layout.focusTimer);
    layout.focusTimer = view.setTimeout(() => {
      layout.focusTimer = undefined;
      this.#guardEvent(() => {
        if (!layout.open) return;
        const active = nativeTreeRootActiveElement(
          nativeTreeRoot(this.#element),
        );
        if (!this.#insideToolbarOrForms(active)) this.#closeOverflow(false);
      });
    }, 0);
  };

  #validLayoutDom(rootChildren: readonly ChildNode[]): boolean {
    const layout = this.#layout;
    if (layout === undefined) return false;
    const expectedRoot: Node[] = [...layout.rows];
    if (layout.popup !== undefined) expectedRoot.push(layout.popup);
    if (
      nativeAttributeNames(this.#element).length !== 5 ||
      !sameNodes(rootChildren, expectedRoot)
    ) {
      return false;
    }
    const rowsValid = layout.rows.every((row, rowIndex) => {
      const expected: Node[] = layout.groups
        .filter(
          (group, index) =>
            group.row === rowIndex && !layout.overflow.has(index),
        )
        .map((group) => group.element);
      if (rowIndex === layout.rows.length - 1 && layout.more !== undefined) {
        expected.push(layout.more);
      }
      return (
        nativeHasAttribute(row, "data-breditor-toolbar-row") &&
        sameNodes(nativeChildNodes(row), expected)
      );
    });
    const groupsValid = layout.groups.every(
      (group, index) =>
        nativeParentElement(group.element) ===
          (layout.overflow.has(index)
            ? layout.popup
            : layout.rows[group.row]) &&
        nativeGetAttribute(group.element, "role") === "group" &&
        nativeGetAttribute(group.element, "aria-label") ===
          group.declaration.label &&
        nativeGetAttribute(group.element, "data-breditor-toolbar-group") ===
          group.declaration.id &&
        sameNodes(
          nativeChildNodes(group.element),
          this.#buttons
            .slice(group.start, group.end)
            .map((record) => record.button),
        ),
    );
    const more = layout.more;
    const popup = layout.popup;
    const popupId = layout.popupId;
    const overflowValid =
      more === undefined || popup === undefined || popupId === undefined
        ? layout.declaration.mode === "wrap"
        : nativeGetAttribute(more, "aria-expanded") ===
            (layout.open ? "true" : "false") &&
          nativeGetAttribute(more, "aria-controls") === popupId &&
          nativeGetAttribute(more, "tabindex") ===
            (this.#moreActive ? "0" : "-1") &&
          nativeHasAttribute(more, "hidden") === (layout.overflow.size === 0) &&
          nativeHasAttribute(popup, "hidden") === !layout.open &&
          nativeGetAttribute(popup, "id") === popupId &&
          nativeTreeRootGetElementById(nativeTreeRoot(popup), popupId) ===
            popup;
    return rowsValid && groupsValid && overflowValid;
  }

  #disposeLayout(): void {
    const layout = this.#layout;
    if (layout === undefined) return;
    bestEffort(() => layout.observer?.disconnect());
    layout.observer = undefined;
    const view = nativeDocumentDefaultView(this.#ownerDocument);
    if (view !== null && view !== undefined) {
      bestEffort(() =>
        nativeRemoveEventListener(view, "resize", this.#onWindowResize),
      );
      const timer = layout.focusTimer;
      if (timer !== undefined) bestEffort(() => view.clearTimeout(timer));
    }
    layout.focusTimer = undefined;
    bestEffort(() =>
      nativeRemoveEventListener(
        this.#ownerDocument,
        "pointerdown",
        this.#onDocumentPointerDown,
      ),
    );
    bestEffort(() =>
      nativeRemoveEventListener(this.#host, "focusout", this.#onHostFocusOut),
    );
    const more = layout.more;
    if (more !== undefined) {
      bestEffort(() =>
        nativeRemoveEventListener(more, "pointerdown", this.#onMorePointerDown),
      );
      bestEffort(() =>
        nativeRemoveEventListener(more, "mousedown", this.#onMorePointerDown),
      );
      bestEffort(() =>
        nativeRemoveEventListener(more, "focus", this.#onMoreFocus),
      );
      bestEffort(() =>
        nativeRemoveEventListener(more, "keydown", this.#onMoreKeyDown),
      );
      bestEffort(() =>
        nativeRemoveEventListener(more, "click", this.#onMoreClick),
      );
    }
  }

  readonly #refreshFromStore = (): void => {
    if (this.#state !== "live") return;
    let snapshot: ToolbarActionStateSnapshot | undefined;
    let storeStatus: unknown;
    try {
      snapshot = this.#readSnapshot();
      storeStatus = this.#readStoreStatus();
    } catch {
      this.#fault();
      return;
    }
    let states: ReadonlyMap<string, NormalizedActionState> | null;
    try {
      const freshness = readToolbarStoreFreshness(storeStatus);
      if (freshness === null) {
        this.#fault();
        return;
      }
      states =
        freshness === "fresh" ? normalizeActionStates(snapshot) : new Map();
    } catch {
      states = null;
    }
    try {
      for (const record of this.#buttons) {
        const entry = states?.get(record.declaration.stateId);
        this.#renderButtonState(record, entry);
      }
    } catch {
      this.#fault();
    }
  };

  #renderButtonState(
    record: ButtonRecord,
    entry: NormalizedActionState | undefined,
  ): void {
    if (record.declaration.kind === "inlineFormatForm") {
      nativeRemoveAttribute(record.button, "aria-pressed");
      record.pressed = undefined;
      record.form?.renderState(entry);
      record.enabled =
        this.#state === "live" && record.form?.formReady === true;
      nativeSetAttribute(
        record.button,
        "aria-disabled",
        record.enabled ? "false" : "true",
      );
      return;
    }
    let contractMatches = false;
    if (record.declaration.activation === "tracked") {
      const pressed =
        entry?.activation === "active"
          ? "true"
          : entry?.activation === "mixed"
            ? "mixed"
            : "false";
      nativeSetAttribute(record.button, "aria-pressed", pressed);
      record.pressed = pressed;
      contractMatches =
        entry?.activation === "inactive" ||
        entry?.activation === "active" ||
        entry?.activation === "mixed";
    } else {
      nativeRemoveAttribute(record.button, "aria-pressed");
      record.pressed = undefined;
      contractMatches = entry?.activation === "stateless";
    }
    record.enabled =
      this.#state === "live" &&
      entry?.availability === "enabled" &&
      contractMatches;
    nativeSetAttribute(
      record.button,
      "aria-disabled",
      record.enabled ? "false" : "true",
    );
  }

  #handlePointerDown(index: number, event: PointerEvent): void {
    const snapshot = readDomMouseEvent(event);
    if (
      this.#state !== "live" ||
      snapshot?.base.type !== "pointerdown" ||
      snapshot.button !== 0 ||
      snapshot.base.defaultPrevented
    ) {
      return;
    }
    if (!preventDomEventDefault(event).ok) {
      this.#fault();
      return;
    }
    this.#setActiveIndex(index, false);
  }

  #handleMouseDown(index: number, event: MouseEvent): void {
    const snapshot = readDomMouseEvent(event);
    if (
      this.#state !== "live" ||
      snapshot?.base.type !== "mousedown" ||
      snapshot.button !== 0 ||
      snapshot.base.defaultPrevented
    ) {
      return;
    }
    // Pointer Events normally suppress this compatibility focus step already;
    // the mouse fallback covers older or synthetic hosts without moving focus.
    if (!preventDomEventDefault(event).ok) {
      this.#fault();
      return;
    }
    this.#setActiveIndex(index, false);
  }

  #handleFocus(index: number): void {
    if (this.#state !== "live") return;
    this.#setActiveIndex(index, false);
  }

  #handleKeyDown(index: number, event: KeyboardEvent): void {
    const base = readDomEventBase(event);
    const key = readDomKeyboardEvent(event);
    if (
      this.#state !== "live" ||
      base?.type !== "keydown" ||
      key === null ||
      base.source !== key.source ||
      base.defaultPrevented ||
      key.altKey ||
      key.ctrlKey ||
      key.metaKey ||
      key.shiftKey
    ) {
      return;
    }
    if (this.#layout !== undefined) {
      if (this.#handleLayoutKey(index, key.key)) {
        if (!preventDomEventDefault(event).ok) this.#fault();
      }
      return;
    }
    let next: number | undefined;
    switch (key.key) {
      case "ArrowRight":
      case "ArrowDown":
        next = (index + 1) % this.#buttons.length;
        break;
      case "ArrowLeft":
      case "ArrowUp":
        next = (index - 1 + this.#buttons.length) % this.#buttons.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = this.#buttons.length - 1;
        break;
      default:
        return;
    }
    if (!preventDomEventDefault(event).ok) {
      this.#fault();
      return;
    }
    this.#setActiveIndex(next, true);
  }

  #setActiveIndex(index: number, focus: boolean): void {
    if (index < 0 || index >= this.#buttons.length) return;
    // A control inside the overflow menu keeps the "More" button as the
    // toolbar's single tab stop.
    if (this.#isOverflowed(index)) {
      this.#moreActive = true;
    } else {
      this.#activeIndex = index;
      this.#moreActive = false;
    }
    this.#writeTabStops();
    if (focus && this.#state === "live") {
      const button = this.#buttons[index]?.button;
      if (button === undefined) return;
      if (!isMountedToolbarButton(button, this.#buttonParent(index))) {
        this.#fault();
        return;
      }
      nativeFocusHtmlElement(button);
      if (!toolbarButtonHasFocus(button)) this.#fault();
    }
  }

  #guardEvent(callback: () => void): void {
    if (this.#state !== "live") return;
    try {
      callback();
    } catch {
      this.#fault();
    }
  }

  #handleClick(record: ButtonRecord, event: MouseEvent): void {
    const snapshot = readDomMouseEvent(event);
    if (snapshot?.base.type !== "click") {
      if (this.#state === "live") this.#fault();
      return;
    }
    if (snapshot.base.defaultPrevented) return;
    if (!preventDomEventDefault(event).ok) {
      this.#fault();
      return;
    }
    const recordIndex = this.#buttons.indexOf(record);
    if (
      this.#state !== "live" ||
      !isMountedToolbarButton(record.button, this.#buttonParent(recordIndex))
    ) {
      return;
    }
    const restoreToolbarFocus = toolbarButtonHasFocus(record.button);
    const restoreFormFocus = restoreToolbarFocus
      ? undefined
      : this.#captureOpenFormFocus();
    this.#refreshFromStore();
    if (this.#state !== "live") return;
    if (!this.validateCanonicalDom()) {
      this.#fault();
      return;
    }
    if (!record.enabled) return;
    if (record.form !== undefined) {
      record.form.toggle();
      return;
    }
    const invocation = record.invocation;
    if (invocation === undefined) {
      this.#fault();
      return;
    }
    try {
      const result = this.#dispatch(invocation);
      if (isPromiseLike(result)) {
        void Promise.resolve(result).catch(() => undefined);
        this.#fault();
        return;
      }
      if (!isOwnedToolbarDispatchResult(result) || result.status === "failed") {
        this.#fault();
        return;
      }
      if (this.#isOverflowed(recordIndex) && this.#state === "live") {
        // A command run from the overflow menu closes it; keyboard focus
        // returns to "More", the toolbar's tab stop.
        this.#closeOverflow(restoreToolbarFocus);
        return;
      }
      if (restoreToolbarFocus && this.#state === "live") {
        if (
          !isMountedToolbarButton(record.button, this.#buttonParent(recordIndex))
        ) {
          this.#fault();
          return;
        }
        nativeFocusHtmlElement(record.button, PREVENT_SCROLL_FOCUS_OPTIONS);
        if (!toolbarButtonHasFocus(record.button)) {
          this.#fault();
        }
      } else if (restoreFormFocus !== undefined && this.#state === "live") {
        restoreFormFocus.form.restoreFocusedControl(restoreFormFocus.control);
      }
    } catch {
      this.#fault();
    }
  }

  #dispatchInlineFormatForm(
    record: ButtonRecord,
    operation: "set" | "remove",
    inputJson: string,
  ): "completed" | "rejected" | "failed" {
    if (
      this.#state !== "live" ||
      record.declaration.kind !== "inlineFormatForm" ||
      record.form === undefined ||
      this.#formDispatching
    ) {
      return "rejected";
    }
    this.#formDispatching = true;
    try {
      this.#refreshFromStore();
      if (
        this.#state !== "live" ||
        !record.form.isOpen ||
        !record.form.formReady ||
        (operation === "remove" && !record.form.removeReady) ||
        !this.validateCanonicalDom()
      ) {
        return "rejected";
      }
      const invocation: ToolbarCommandInvocation = Object.freeze({
        stateId: record.declaration.stateId,
        selection: "preserve",
        command: Object.freeze({
          kind: "intentJson",
          intentId: record.declaration.intentId,
          inputJson,
        }),
      });
      const result = this.#dispatch(invocation);
      if (isPromiseLike(result)) {
        void Promise.resolve(result).catch(() => undefined);
        this.#fault();
        return "failed";
      }
      if (!isOwnedToolbarDispatchResult(result) || result.status === "failed") {
        this.#fault();
        return "failed";
      }
      if (this.#state !== "live") {
        return this.#state === "faulted" ? "failed" : "rejected";
      }
      return result.status;
    } catch {
      this.#fault();
      return "failed";
    } finally {
      this.#formDispatching = false;
    }
  }

  #closeOtherForms(opening: BreditorToolbarInlineFormatForm): void {
    for (const form of this.#forms) {
      if (form !== opening && form.isOpen) form.close(false, true);
    }
  }

  #captureOpenFormFocus(): ToolbarFormFocusRestore | undefined {
    for (const form of this.#forms) {
      const control = form.captureFocusedControl();
      if (control !== undefined) return Object.freeze({ form, control });
    }
    return undefined;
  }

  #fault(): void {
    if (this.#state !== "live") return;
    this.#state = "faulted";
    this.#releaseSubscription();
    bestEffort(() => this.#disposeLayout());
    for (const record of this.#buttons) {
      record.enabled = false;
      if (record.form !== undefined) {
        bestEffort(() => record.form?.close(false, true));
      }
      try {
        nativeSetAttribute(record.button, "aria-disabled", "true");
      } catch {
        // The logical terminal state does not depend on damaged application DOM.
      }
    }
    this.#notifyTerminal("faulted");
  }

  #releaseSubscription(): void {
    const unsubscribe = this.#unsubscribe;
    this.#unsubscribe = undefined;
    if (unsubscribe !== undefined) {
      try {
        unsubscribe();
      } catch {
        // Disposal/fail-stop still completes when an application callback errs.
      }
    }
  }

  #disposeInstalledDom(): void {
    this.#disposeLayout();
    for (const form of this.#forms) bestEffort(() => form.dispose());
    this.#forms.splice(0, this.#forms.length);
    for (const record of this.#buttons) {
      bestEffort(() =>
        nativeRemoveEventListener(
          record.button,
          "pointerdown",
          record.onPointerDown,
        ),
      );
      bestEffort(() =>
        nativeRemoveEventListener(
          record.button,
          "mousedown",
          record.onMouseDown,
        ),
      );
      bestEffort(() =>
        nativeRemoveEventListener(record.button, "focus", record.onFocus),
      );
      bestEffort(() =>
        nativeRemoveEventListener(record.button, "keydown", record.onKeyDown),
      );
      bestEffort(() =>
        nativeRemoveEventListener(record.button, "click", record.onClick),
      );
      bestEffort(() => nativeRemoveElement(record.button));
    }
    this.#buttons.splice(0, this.#buttons.length);
    bestEffort(() => nativeRemoveElement(this.#element));
  }

  #notifyTerminal(state: Exclude<BreditorToolbarState, "live">): void {
    const subscribers = this.#subscribers.slice();
    this.#subscribers.length = 0;
    for (const slot of subscribers) {
      try {
        containAsyncRejection(Reflect.apply(slot.listener, undefined, [state]));
      } catch {
        // Subscriber-local failure cannot affect sibling delivery or lifecycle.
      }
    }
  }
}

function isMountedToolbarButton(
  button: HTMLButtonElement,
  toolbarRoot: HTMLElement,
): boolean {
  const facts = nativeHtmlHostFacts(button);
  return (
    facts !== undefined &&
    facts.isConnected &&
    nativeParentElement(button) === toolbarRoot
  );
}

function isCanonicalToolbarButton(
  record: ButtonRecord,
  toolbarRoot: HTMLElement,
  ownerDocument: Document,
  tabStop: boolean,
): boolean {
  const { button, declaration } = record;
  const facts = nativeHtmlHostFacts(button);
  if (
    facts === undefined ||
    !facts.isConnected ||
    facts.ownerDocument !== ownerDocument ||
    facts.tagName !== "BUTTON" ||
    nativeParentElement(button) !== toolbarRoot
  ) {
    return false;
  }
  const children = nativeChildNodes(button);
  const tracked =
    declaration.kind === "button" && declaration.activation === "tracked";
  const expectedAttributeCount =
    5 +
    (declaration.group === undefined ? 0 : 1) +
    (tracked ? 1 : 0) +
    (record.keyShortcuts === undefined ? 0 : 1) +
    (declaration.kind === "inlineFormatForm" ? 4 : 0);
  return (
    children.length === 1 &&
    nativeNodeType(children[0]!) === 3 &&
    nativeNodeValue(children[0]!) === declaration.label &&
    nativeParentNode(children[0]!) === button &&
    nativeAttributeNames(button).length === expectedAttributeCount &&
    nativeGetAttribute(button, "type") === "button" &&
    nativeGetAttribute(button, "aria-label") === declaration.label &&
    nativeGetAttribute(button, "aria-disabled") ===
      (record.enabled ? "false" : "true") &&
    nativeGetAttribute(button, "tabindex") === (tabStop ? "0" : "-1") &&
    nativeGetAttribute(button, "data-breditor-state-id") ===
      declaration.stateId &&
    (record.keyShortcuts === undefined
      ? !nativeHasAttribute(button, "aria-keyshortcuts")
      : nativeGetAttribute(button, "aria-keyshortcuts") ===
        record.keyShortcuts) &&
    (declaration.group === undefined
      ? !nativeHasAttribute(button, "data-breditor-group")
      : nativeGetAttribute(button, "data-breditor-group") ===
        declaration.group) &&
    (tracked
      ? record.pressed !== undefined &&
        nativeGetAttribute(button, "aria-pressed") === record.pressed
      : !nativeHasAttribute(button, "aria-pressed")) &&
    (declaration.kind === "inlineFormatForm"
      ? record.form !== undefined &&
        nativeGetAttribute(button, "data-breditor-control-kind") ===
          "inline-format-form" &&
        nativeGetAttribute(button, "data-breditor-activation") !== null &&
        nativeGetAttribute(button, "aria-controls") ===
          nativeGetAttribute(record.form.panel, "id") &&
        nativeGetAttribute(button, "aria-expanded") ===
          (record.form.isOpen ? "true" : "false")
      : !nativeHasAttribute(button, "data-breditor-control-kind") &&
        !nativeHasAttribute(button, "data-breditor-activation") &&
        !nativeHasAttribute(button, "aria-controls") &&
        !nativeHasAttribute(button, "aria-expanded"))
  );
}

/** Applies layout-critical CSS through CSSOM, which `style-src` does not govern. */
function setLayoutStyle(
  element: HTMLElement,
  properties: Readonly<Record<string, string>>,
): void {
  for (const [name, value] of Object.entries(properties)) {
    element.style.setProperty(name, value);
  }
}

/**
 * Shows or hides a layout element. The inline `display` keeps host CSS such
 * as `button { display: inline-flex }` from overriding the `hidden` attribute.
 */
function setShown(element: HTMLElement, shown: boolean, display = ""): void {
  if (shown) {
    nativeRemoveAttribute(element, "hidden");
    if (display === "") element.style.removeProperty("display");
    else element.style.setProperty("display", display);
  } else {
    nativeSetAttribute(element, "hidden", "");
    element.style.setProperty("display", "none");
  }
}

function cssPixels(value: string): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function sameNodes(actual: readonly Node[], expected: readonly Node[]): boolean {
  return (
    actual.length === expected.length &&
    actual.every((node, index) => node === expected[index])
  );
}

/** Rewrites children only when they differ: moving a node blurs it. */
function replaceChildrenIfChanged(
  parent: HTMLElement,
  children: readonly Node[],
): void {
  if (sameNodes(nativeChildNodes(parent), children)) return;
  nativeReplaceChildren(parent, ...children);
}

function nextAvailableOverflowId(treeRoot: Document | ShadowRoot): string {
  for (let attempt = 0; attempt < 1_024; attempt += 1) {
    if (nextOverflowIdentity >= Number.MAX_SAFE_INTEGER) {
      nextOverflowIdentity = 1;
    }
    const id = `breditor-toolbar-overflow-${nextOverflowIdentity}`;
    nextOverflowIdentity += 1;
    if (nativeTreeRootGetElementById(treeRoot, id) === null) return id;
  }
  throw new RangeError("toolbar overflow identity capacity is exhausted");
}

function toolbarButtonHasFocus(button: HTMLButtonElement): boolean {
  return nativeTreeRootActiveElement(nativeTreeRoot(button)) === button;
}

function normalizeActionStates(
  snapshot: ToolbarActionStateSnapshot | undefined,
): ReadonlyMap<string, NormalizedActionState> | null {
  if (snapshot === undefined) return new Map();
  if (typeof snapshot !== "object" || snapshot === null) return null;
  const entries = (snapshot as unknown as Readonly<Record<string, unknown>>)[
    "entries"
  ];
  if (!Array.isArray(entries)) return null;
  const entryCount = entries.length;
  if (entryCount > MAX_TOOLBAR_STATE_ENTRIES) return null;

  const normalized = new Map<string, NormalizedActionState>();
  // Index the captured array bound instead of consulting an application-owned
  // iterator, which could yield more entries than `length` advertised.
  for (let index = 0; index < entryCount; index += 1) {
    const rawEntry = (entries as readonly unknown[])[index];
    if (typeof rawEntry !== "object" || rawEntry === null) return null;
    const entry = rawEntry as Readonly<Record<string, unknown>>;
    const id = entry["id"];
    const availability = entry["availability"];
    const activation = entry["activation"];
    const reasonCode = entry["reasonCode"];
    const valueDescriptor = Object.getOwnPropertyDescriptor(entry, "value");
    if (valueDescriptor !== undefined && !("value" in valueDescriptor)) {
      return null;
    }
    const value = valueDescriptor?.value;
    if (
      typeof id !== "string" ||
      id.length > 128 ||
      !/^[a-z][a-z0-9._-]*\/[a-z][a-z0-9._-]*$/u.test(id) ||
      !isAvailability(availability) ||
      !isActivation(activation) ||
      (reasonCode !== undefined &&
        (typeof reasonCode !== "string" ||
          reasonCode.length > 128 ||
          !/^[a-z][a-z0-9._-]*\/[a-z][a-z0-9._-]*$/u.test(reasonCode))) ||
      normalized.has(id)
    ) {
      return null;
    }
    normalized.set(
      id,
      Object.freeze({ availability, activation, reasonCode, value }),
    );
  }
  return normalized;
}

function isAvailability(
  value: unknown,
): value is ToolbarActionStateEntry["availability"] {
  return (
    value === "enabled" ||
    value === "disabled" ||
    value === "blocked" ||
    value === "unhandled" ||
    value === "faulted"
  );
}

function isActivation(
  value: unknown,
): value is ToolbarActionStateEntry["activation"] {
  return (
    value === undefined ||
    value === "stateless" ||
    value === "inactive" ||
    value === "active" ||
    value === "mixed"
  );
}

function readToolbarStoreFreshness(
  value: unknown,
): "unavailable" | "fresh" | "stale" | "disposed" | null {
  if (typeof value !== "object" || value === null) return null;
  const status = (value as Readonly<Record<string, unknown>>)["status"];
  return status === "unavailable" ||
    status === "fresh" ||
    status === "stale" ||
    status === "disposed"
    ? status
    : null;
}

function requireToolbarHost(host: unknown): asserts host is HTMLElement {
  if (!isSafeToolbarHost(host)) {
    throw new TypeError("toolbar host is invalid");
  }
}

/** Internal shared admission check for the high-level runtime and toolbar. */
export function isSafeToolbarHost(host: unknown): host is HTMLElement {
  try {
    if (
      !isSafeFlowContainerHost(host) ||
      hasInteractiveMountSemantics(host) ||
      isInsideEditableRegion(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

const SAFE_TOOLBAR_MOUNT_ROLES: ReadonlySet<string> = new Set([
  "",
  "banner",
  "complementary",
  "contentinfo",
  "form",
  "generic",
  "group",
  "main",
  "navigation",
  "none",
  "presentation",
  "region",
  "search",
]);

function hasInteractiveMountSemantics(host: HTMLElement): boolean {
  if (nativeHasAttribute(host, "tabindex")) return true;
  const role = nativeGetAttribute(host, "role");
  if (role === null) return false;
  const tokens = role.trim().toLowerCase().split(/\s+/u);
  return tokens.some((token) => !SAFE_TOOLBAR_MOUNT_ROLES.has(token));
}

function isInsideEditableRegion(host: HTMLElement): boolean {
  let candidate: HTMLElement | null = host;
  while (candidate !== null) {
    const raw = nativeGetAttribute(candidate, "contenteditable");
    if (raw !== null) {
      const value = raw.trim().toLowerCase();
      if (value === "false") return false;
      if (value === "" || value === "true" || value === "plaintext-only") {
        return true;
      }
    }
    candidate = nativeParentElement(candidate);
  }
  return false;
}

function requireObject(
  value: unknown,
  description: string,
): Readonly<Record<string, unknown>> {
  try {
    if (typeof value !== "object" || value === null) {
      throw new TypeError(`${description} is invalid`);
    }
    return value as Readonly<Record<string, unknown>>;
  } catch {
    throw new TypeError(`${description} is invalid`);
  }
}

function isPromiseLike(value: unknown): boolean {
  try {
    return (
      ((typeof value === "object" && value !== null) ||
        typeof value === "function") &&
      typeof (value as Readonly<{ then?: unknown }>).then === "function"
    );
  } catch {
    return true;
  }
}

function isOwnedToolbarDispatchResult(
  value: unknown,
): value is ToolbarCommandDispatchResult {
  try {
    return (
      typeof value === "object" &&
      value !== null &&
      OWNED_TOOLBAR_DISPATCH_RESULTS.has(value)
    );
  } catch {
    return false;
  }
}

function containAsyncRejection(value: unknown): void {
  if (!(
    (typeof value === "object" && value !== null) ||
    typeof value === "function"
  )) {
    return;
  }
  try {
    const then = (value as Readonly<{ then?: unknown }>).then;
    if (typeof then === "function")
      void Promise.resolve(value).catch(() => undefined);
  } catch {
    // A hostile thenable is subscriber-local failure too.
  }
}

function bestEffort(callback: () => void): void {
  try {
    callback();
  } catch {
    // Logical toolbar ownership does not depend on damaged application DOM.
  }
}
