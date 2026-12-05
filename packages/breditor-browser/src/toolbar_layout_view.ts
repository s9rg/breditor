import {
  MAX_TOOLBAR_LAYOUT_GROUPS,
  MAX_TOOLBAR_LAYOUT_PRIORITY,
  adoptLaidOutToolbarManifest,
  createToolbarManifest,
  isOwnedToolbarManifest,
  type ToolbarControlDeclaration,
  type ToolbarLayoutDeclaration,
  type ToolbarLayoutGroupDeclaration,
  type ToolbarManifest,
  validLabel,
} from "./toolbar_manifest.js";
import { computeToolbarOverflow } from "./toolbar_layout.js";
import {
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
  nativeParentElement,
  nativeRemoveAttribute,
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

/**
 * Manifest layout for `BreditorToolbar`: labelled groups, declared rows and a
 * priority overflow menu or group wrapping.
 *
 * This module is reached only through {@link withToolbarLayout}, so an
 * application whose toolbars have no layout does not bundle it.
 */

/** A form opened from a toolbar launcher, as the layout sees it. @internal */
export interface ToolbarLayoutForm {
  readonly isOpen: boolean;
  readonly panel: HTMLElement;
  close(restoreLauncherFocus: boolean, clearDraft: boolean): void;
}

/** One generated toolbar button, as the layout sees it. @internal */
export interface ToolbarLayoutRecord {
  readonly button: HTMLButtonElement;
  readonly form: ToolbarLayoutForm | undefined;
}

/** What `BreditorToolbar` lends its layout. @internal */
export interface ToolbarLayoutHost {
  readonly ownerDocument: Document;
  readonly host: HTMLElement;
  readonly root: HTMLElement;
  /** Live array; filled after the containers exist. */
  readonly records: readonly ToolbarLayoutRecord[];
  readonly forms: readonly ToolbarLayoutForm[];
  live(): boolean;
  guard(callback: () => void): void;
  fault(): void;
}

/** Observable arrangement of a laid-out toolbar. */
export interface ToolbarLayoutState {
  readonly mode: "overflow" | "wrap";
  readonly rows: readonly (readonly string[])[];
  readonly overflow: readonly string[];
  readonly open: boolean;
}

/** The hooks `BreditorToolbar` calls. @internal */
export interface ToolbarLayoutController {
  parent(index: number): HTMLElement;
  install(): void;
  start(): void;
  tabStop(index: number): boolean;
  activate(index: number, focus: boolean): void;
  key(current: number | "more", key: string): boolean;
  afterRun(index: number, keyboard: boolean): boolean;
  valid(rootChildren: readonly ChildNode[]): boolean;
  state(): ToolbarLayoutState;
  dispose(): void;
}

/** @internal */
export type ToolbarLayoutFactory = (
  host: ToolbarLayoutHost,
  manifest: ToolbarManifest,
) => ToolbarLayoutController;

const LAYOUT_GROUP_ID = /^[a-z][a-z0-9-]{0,63}$/u;
const PREVENT_SCROLL: FocusOptions = Object.freeze({ preventScroll: true });
const POPUP_VIEWPORT_MARGIN = 8;
const POPUP_ANCHOR_GAP = 4;
let nextOverflowIdentity = 1;

/**
 * Returns a copy of an owned toolbar manifest with a validated layout.
 *
 * Every control must name a declared group in its `group` field, each group
 * must be one contiguous run of controls, the runs must follow the declared
 * group order, and no group may be empty, so DOM and roving order always
 * equal manifest control order.
 */
export function withToolbarLayout(
  manifest: unknown,
  layout: unknown,
): ToolbarManifest {
  const base = isOwnedToolbarManifest(manifest)
    ? manifest
    : createToolbarManifest(manifest);
  if (base.layout !== undefined) {
    throw new TypeError("toolbar manifest already has a layout");
  }
  const safe = Object.freeze({
    label: base.label,
    controls: base.controls,
    layout: snapshotToolbarLayout(layout, base.controls),
  });
  adoptLaidOutToolbarManifest(safe, createToolbarLayoutController);
  return safe;
}

function own(record: object, key: string): unknown {
  let descriptor: PropertyDescriptor | undefined;
  try {
    descriptor = Object.getOwnPropertyDescriptor(record, key);
  } catch {
    throw new TypeError(`toolbar layout ${key} could not be inspected`);
  }
  if (descriptor !== undefined && !("value" in descriptor)) {
    throw new TypeError(`toolbar layout ${key} must be an own data property`);
  }
  return descriptor?.value;
}

function record(value: unknown, description: string): object {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError(`${description} must be an object`);
  }
  return value;
}

function snapshotToolbarLayout(
  value: unknown,
  controls: readonly ToolbarControlDeclaration[],
): ToolbarLayoutDeclaration {
  const layout = record(value, "toolbar layout");
  const mode = own(layout, "mode");
  const overflowLabel = own(layout, "overflowLabel") ?? "More";
  const groups = own(layout, "groups");
  if (mode !== "overflow" && mode !== "wrap") {
    throw new TypeError("toolbar layout mode is invalid");
  }
  if (!validLabel(overflowLabel)) {
    throw new TypeError("toolbar layout overflow label is invalid");
  }
  if (!Array.isArray(groups)) {
    throw new TypeError("toolbar layout groups must be an array");
  }
  const count = own(groups, "length");
  if (
    typeof count !== "number" ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > MAX_TOOLBAR_LAYOUT_GROUPS
  ) {
    throw new RangeError("toolbar layout group count is outside its fixed bounds");
  }
  const safeGroups: ToolbarLayoutGroupDeclaration[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < count; index += 1) {
    const group = record(own(groups, String(index)), "toolbar layout group");
    const id = own(group, "id");
    const label = own(group, "label");
    const priority = own(group, "priority") ?? 0;
    const rowBreakBefore = own(group, "rowBreakBefore") ?? false;
    if (typeof id !== "string" || !LAYOUT_GROUP_ID.test(id) || seen.has(id)) {
      throw new TypeError("toolbar layout group id is invalid or duplicated");
    }
    if (!validLabel(label)) {
      throw new TypeError("toolbar layout group label is invalid");
    }
    if (
      typeof priority !== "number" ||
      !Number.isSafeInteger(priority) ||
      priority < 0 ||
      priority > MAX_TOOLBAR_LAYOUT_PRIORITY
    ) {
      throw new RangeError("toolbar layout priority is outside its fixed bounds");
    }
    if (typeof rowBreakBefore !== "boolean" || (rowBreakBefore && index === 0)) {
      throw new TypeError("toolbar layout row break is invalid");
    }
    seen.add(id);
    safeGroups.push(Object.freeze({ id, label, priority, rowBreakBefore }));
  }
  let groupIndex = -1;
  for (const control of controls) {
    if (control.group === safeGroups[groupIndex]?.id) continue;
    if (control.group === undefined || control.group !== safeGroups[groupIndex + 1]?.id) {
      throw new TypeError(
        "toolbar layout requires every control in a declared group, in declared group order",
      );
    }
    groupIndex += 1;
  }
  if (groupIndex !== safeGroups.length - 1) {
    throw new TypeError("toolbar layout group is empty");
  }
  return Object.freeze({
    mode,
    overflowLabel,
    groups: Object.freeze(safeGroups),
  });
}

interface GroupView {
  readonly declaration: ToolbarLayoutGroupDeclaration;
  readonly element: HTMLDivElement;
  readonly row: number;
  readonly start: number;
  readonly end: number;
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

/** The inline `display` keeps host CSS from overriding `hidden`. */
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

function popupStyle(element: HTMLElement, property: string, value: number): void {
  const pixels = `${Math.round(value * 100) / 100}px`;
  if (element.style.getPropertyValue(property) !== pixels) {
    element.style.setProperty(property, pixels);
  }
}

function elementScale(renderedSize: number, layoutSize: number): number {
  return renderedSize > 0 && layoutSize > 0 ? renderedSize / layoutSize : 1;
}

function between(value: number, lower: number, upper: number): number {
  return Math.min(Math.max(lower, value), Math.max(lower, upper));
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
  if (!sameNodes(nativeChildNodes(parent), children)) {
    nativeReplaceChildren(parent, ...children);
  }
}

function createToolbarLayoutController(
  host: ToolbarLayoutHost,
  manifest: ToolbarManifest,
): ToolbarLayoutController {
  return new ToolbarLayoutView(host, manifest.layout!, manifest.controls);
}

class ToolbarLayoutView implements ToolbarLayoutController {
  readonly #host: ToolbarLayoutHost;
  readonly #declaration: ToolbarLayoutDeclaration;
  readonly #rows: HTMLDivElement[] = [];
  readonly #groups: GroupView[] = [];
  readonly #groupOf: number[] = [];
  readonly #widths: number[] = [];
  #more: HTMLButtonElement | undefined;
  #popup: HTMLDivElement | undefined;
  #popupId = "";
  #overflow: ReadonlySet<number> = new Set();
  #open = false;
  #activeIndex = 0;
  /** The roving tab stop is the "More" button. */
  #moreActive = false;
  #moreWidth = 0;
  #lastAvailable: number | undefined;
  #observer: ResizeObserver | undefined;
  #focusTimer: ReturnType<typeof setTimeout> | undefined;
  #frame: number | undefined;
  #popupFrame: number | undefined;
  #popupViewport: VisualViewport | undefined;
  #popupScrollRoot: Node | undefined;

  constructor(
    host: ToolbarLayoutHost,
    declaration: ToolbarLayoutDeclaration,
    controls: readonly ToolbarControlDeclaration[],
  ) {
    this.#host = host;
    this.#declaration = declaration;
    const wrap = declaration.mode === "wrap";
    let controlIndex = 0;
    for (const group of declaration.groups) {
      if (this.#rows.length === 0 || group.rowBreakBefore) {
        const row = nativeCreateHtmlElement(host.ownerDocument, "div");
        nativeSetAttribute(row, "data-breditor-toolbar-row", "");
        setLayoutStyle(row, {
          display: "flex",
          "flex-wrap": wrap ? "wrap" : "nowrap",
          "align-items": "center",
          "min-width": "0",
        });
        nativeAppendChild(host.root, row);
        this.#rows.push(row);
      }
      const element = nativeCreateHtmlElement(host.ownerDocument, "div");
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
      nativeAppendChild(this.#rows[this.#rows.length - 1]!, element);
      const start = controlIndex;
      while (controls[controlIndex]?.group === group.id) {
        this.#groupOf.push(this.#groups.length);
        controlIndex += 1;
      }
      this.#groups.push({
        declaration: group,
        element,
        row: this.#rows.length - 1,
        start,
        end: controlIndex,
      });
      this.#widths.push(0);
    }
    setLayoutStyle(host.root, { position: "relative" });
  }

  parent(index: number): HTMLElement {
    return this.#groups[this.#groupOf[index]!]?.element ?? this.#host.root;
  }

  install(): void {
    if (this.#declaration.mode !== "overflow") return;
    const { ownerDocument, root, host } = this.#host;
    const label = this.#declaration.overflowLabel;
    const more = nativeCreateHtmlElement(ownerDocument, "button");
    nativeSetAttribute(more, "type", "button");
    nativeReplaceChildren(more, label);
    nativeSetAttribute(more, "aria-label", label);
    nativeSetAttribute(more, "aria-expanded", "false");
    nativeSetAttribute(more, "tabindex", "-1");
    nativeSetAttribute(more, "data-breditor-toolbar-more", "");
    setLayoutStyle(more, { flex: "none" });
    setShown(more, false);
    const popup = nativeCreateHtmlElement(ownerDocument, "div");
    const treeRoot = nativeTreeRoot(host);
    for (let attempt = 0; ; attempt += 1) {
      if (attempt >= 1_024) {
        throw new RangeError("toolbar overflow identity capacity is exhausted");
      }
      if (nextOverflowIdentity >= Number.MAX_SAFE_INTEGER) nextOverflowIdentity = 1;
      this.#popupId = `breditor-toolbar-overflow-${nextOverflowIdentity}`;
      nextOverflowIdentity += 1;
      if (nativeTreeRootGetElementById(treeRoot, this.#popupId) === null) break;
    }
    nativeSetAttribute(popup, "id", this.#popupId);
    nativeSetAttribute(popup, "role", "group");
    nativeSetAttribute(popup, "aria-label", label);
    nativeSetAttribute(popup, "data-breditor-toolbar-overflow", "");
    nativeSetAttribute(more, "aria-controls", this.#popupId);
    setLayoutStyle(popup, {
      position: "absolute",
      top: "0px",
      left: "0px",
      "z-index": "1",
      "flex-direction": "column",
      "align-items": "flex-start",
      width: "max-content",
      "box-sizing": "border-box",
      overflow: "auto",
    });
    setShown(popup, false);
    nativeAppendChild(this.#rows[this.#rows.length - 1]!, more);
    nativeAppendChild(root, popup);
    this.#more = more;
    this.#popup = popup;
    nativeAddEventListener(more, "pointerdown", this.#onMorePointerDown);
    nativeAddEventListener(more, "mousedown", this.#onMorePointerDown);
    nativeAddEventListener(more, "focus", this.#onMoreFocus);
    nativeAddEventListener(more, "keydown", this.#onMoreKeyDown);
    nativeAddEventListener(more, "click", this.#onMoreClick);
    nativeAddEventListener(ownerDocument, "pointerdown", this.#onDocumentPointerDown);
    nativeAddEventListener(host, "focusout", this.#onHostFocusOut);
  }

  start(): void {
    if (this.#declaration.mode !== "overflow") return;
    const view = nativeDocumentDefaultView(this.#host.ownerDocument);
    const Observer = view?.ResizeObserver;
    if (typeof Observer === "function") {
      // The root reports width changes; the groups report their own size
      // changes (for example web fonts arriving) at an unchanged width.
      this.#observer = new Observer(this.#onResize);
      this.#observer.observe(this.#host.root);
      for (const group of this.#groups) this.#observer.observe(group.element);
    } else if (view !== null) {
      nativeAddEventListener(view, "resize", this.#onWindowResize);
    }
    this.#arrange(true);
  }

  state(): ToolbarLayoutState {
    const ids = (keep: (group: GroupView, index: number) => boolean) =>
      Object.freeze(
        this.#groups.filter(keep).map((group) => group.declaration.id),
      );
    return Object.freeze({
      mode: this.#declaration.mode,
      rows: Object.freeze(
        this.#rows.map((_, row) =>
          ids((group, index) => group.row === row && !this.#overflow.has(index)),
        ),
      ),
      overflow: ids((_, index) => this.#overflow.has(index)),
      open: this.#open,
    });
  }

  /**
   * A notification that includes the root re-arranges at once: moving groups
   * only resizes deeper elements, which the observer delivers in the same
   * frame. One carrying only group entries waits for the next frame, because
   * resizing those groups again at their own depth would trip the browser's
   * ResizeObserver loop limit (an error event on `window`).
   */
  readonly #onResize = (entries?: readonly ResizeObserverEntry[]): void => {
    this.#host.guard(() => {
      if (
        !Array.isArray(entries) ||
        entries.some((entry) => entry.target === this.#host.root)
      ) {
        this.#arrange(true);
        return;
      }
      const view = nativeDocumentDefaultView(this.#host.ownerDocument);
      if (view === null || this.#frame !== undefined) return;
      this.#frame = view.requestAnimationFrame(() => {
        this.#frame = undefined;
        this.#host.guard(() => this.#arrange(true));
      });
    });
  };

  readonly #onWindowResize = (): void => {
    this.#host.guard(() => this.#arrange(false));
  };

  /**
   * One measurement pass: the first row's content width and gap, every
   * visible group's natural width (a group in the menu keeps its last width)
   * and the "More" width, then the pure arrangement, applied only when the
   * overflow set changes. Applying never changes the root's width or a row
   * group's natural width, so the next observation computes the same result.
   */
  #arrange(force: boolean): void {
    const view = nativeDocumentDefaultView(this.#host.ownerDocument);
    const firstRow = this.#rows[0];
    if (!this.#host.live() || view === null || firstRow === undefined) return;
    // A toolbar that is not rendered (display: none) has nothing to measure.
    if (firstRow.getClientRects().length === 0) return;
    const style = view.getComputedStyle(firstRow);
    const available =
      firstRow.clientWidth -
      cssPixels(style.paddingLeft) -
      cssPixels(style.paddingRight);
    if (!force && this.#lastAvailable === available) return;
    this.#lastAvailable = available;
    this.#groups.forEach((group, index) => {
      if (!this.#overflow.has(index)) {
        this.#widths[index] = group.element.getBoundingClientRect().width;
      }
    });
    const more = this.#more;
    if (more !== undefined && (this.#overflow.size > 0 || this.#moreWidth === 0)) {
      if (this.#overflow.size === 0) setShown(more, true);
      this.#moreWidth = more.getBoundingClientRect().width;
      if (this.#overflow.size === 0) setShown(more, false);
    }
    const { overflow } = computeToolbarOverflow({
      groups: this.#groups.map((group, index) => ({
        id: group.declaration.id,
        row: group.row,
        priority: group.declaration.priority,
        width: this.#widths[index]!,
      })),
      available,
      gap: cssPixels(style.columnGap),
      moreWidth: this.#moreWidth,
    });
    const next = new Set(
      overflow.map((id) =>
        this.#groups.findIndex((group) => group.declaration.id === id),
      ),
    );
    if (
      next.size !== this.#overflow.size ||
      [...next].some((index) => !this.#overflow.has(index))
    ) {
      this.#apply(next);
    } else if (this.#open) {
      this.#onPopupViewportChange();
    }
  }

  #apply(next: ReadonlySet<number>): void {
    const records = this.#host.records;
    const active = nativeTreeRootActiveElement(nativeTreeRoot(this.#host.root));
    const focused = records.findIndex((record) => record.button === active);
    const moreFocused = this.#more !== undefined && active === this.#more;
    if (this.#open) this.#close(false);
    // A form opened from a control about to move into the closed menu closes
    // first, so its focus restore never targets a hidden launcher.
    records.forEach((record, index) => {
      const group = this.#groupOf[index]!;
      if (next.has(group) && !this.#overflow.has(group) && record.form?.isOpen) {
        record.form.close(false, true);
      }
    });
    this.#overflow = next;
    this.#rows.forEach((row, rowIndex) => {
      const children: Node[] = this.#groups
        .filter((group, index) => group.row === rowIndex && !next.has(index))
        .map((group) => group.element);
      if (rowIndex === this.#rows.length - 1 && this.#more !== undefined) {
        children.push(this.#more);
      }
      replaceChildrenIfChanged(row, children);
    });
    if (this.#popup !== undefined) {
      replaceChildrenIfChanged(
        this.#popup,
        this.#groups
          .filter((_, index) => next.has(index))
          .map((group) => group.element),
      );
    }
    if (this.#more !== undefined) setShown(this.#more, next.size > 0);
    if (next.size === 0) this.#moreActive = false;
    if (this.#isOverflowed(this.#activeIndex)) this.#moreActive = true;
    this.#writeTabStops();
    // Moving nodes blurs them. A focused control still in a row keeps focus;
    // focus on a control that left for the menu, or on a "More" button that
    // disappeared, moves to the roving stop.
    if (focused !== -1 && !this.#isOverflowed(focused)) {
      this.#focus(records[focused]!.button);
    } else if (focused !== -1 || moreFocused) {
      this.#focus(
        this.#moreActive && this.#more !== undefined
          ? this.#more
          : records[this.#activeIndex]!.button,
      );
    }
  }

  #isOverflowed(index: number): boolean {
    return this.#overflow.has(this.#groupOf[index]!);
  }

  tabStop(index: number): boolean {
    return !this.#moreActive && index === this.#activeIndex;
  }

  #writeTabStops(): void {
    this.#host.records.forEach((record, index) =>
      nativeSetAttribute(record.button, "tabindex", this.tabStop(index) ? "0" : "-1"),
    );
    if (this.#more !== undefined) {
      nativeSetAttribute(this.#more, "tabindex", this.#moreActive ? "0" : "-1");
    }
  }

  #focus(element: HTMLElement): void {
    if (!this.#host.live()) return;
    if (!nativeContainsNode(this.#host.root, element)) {
      this.#host.fault();
      return;
    }
    nativeFocusHtmlElement(element, PREVENT_SCROLL);
    if (nativeTreeRootActiveElement(nativeTreeRoot(element)) !== element) {
      this.#host.fault();
      return;
    }
    this.#revealPopupControl(element);
  }

  /** A control in the menu keeps "More" as the single tab stop. */
  activate(index: number, focus: boolean): void {
    const record = this.#host.records[index];
    if (record === undefined) return;
    if (this.#isOverflowed(index)) {
      this.#moreActive = true;
    } else {
      this.#activeIndex = index;
      this.#moreActive = false;
    }
    this.#writeTabStops();
    if (focus) this.#focus(record.button);
  }

  #stops(inMenu: boolean): number[] {
    const stops: number[] = [];
    this.#host.records.forEach((_, index) => {
      if (this.#isOverflowed(index) === inMenu) stops.push(index);
    });
    return stops;
  }

  /** WAI-ARIA toolbar keys; false leaves the key's native behavior. */
  key(current: number | "more", key: string): boolean {
    let rtl = false;
    try {
      rtl =
        nativeDocumentDefaultView(this.#host.ownerDocument)?.getComputedStyle(
          this.#host.root,
        ).direction === "rtl";
    } catch {
      // Direction is presentation only; default to left-to-right.
    }
    const forward = rtl ? "ArrowLeft" : "ArrowRight";
    const backward = rtl ? "ArrowRight" : "ArrowLeft";
    const pick = <T>(stops: readonly T[], position: number, vertical: boolean) =>
      key === forward || (vertical && key === "ArrowDown")
        ? stops[(position + 1) % stops.length]
        : key === backward || (vertical && key === "ArrowUp")
          ? stops[(position - 1 + stops.length) % stops.length]
          : key === "Home"
            ? stops[0]
            : key === "End"
              ? stops[stops.length - 1]
              : undefined;
    if (current !== "more" && this.#isOverflowed(current)) {
      if (key === "Escape") {
        this.#close(true);
        return true;
      }
      const stops = this.#stops(true);
      const target = pick(stops, stops.indexOf(current), true);
      if (target === undefined) return false;
      this.#focus(this.#host.records[target]!.button);
      return true;
    }
    if (current === "more") {
      if (key === "ArrowDown" || key === "ArrowUp") {
        this.#openMenu();
        const stops = this.#stops(true);
        const target = key === "ArrowDown" ? stops[0] : stops[stops.length - 1];
        if (target !== undefined) this.#focus(this.#host.records[target]!.button);
        return true;
      }
      if (key === "Escape" && this.#open) {
        this.#close(true);
        return true;
      }
    }
    const stops: (number | "more")[] = this.#stops(false);
    if (this.#overflow.size > 0) stops.push("more");
    const target = pick(stops, stops.indexOf(current), current !== "more");
    if (target === undefined) return false;
    if (this.#open) this.#close(false);
    if (target === "more") {
      this.#moreActive = true;
      this.#writeTabStops();
      this.#focus(this.#more!);
    } else {
      this.activate(target, true);
    }
    return true;
  }

  /** A command run from the menu closes it; keyboard focus returns to More. */
  afterRun(index: number, keyboard: boolean): boolean {
    if (!this.#isOverflowed(index)) return false;
    this.#close(keyboard);
    return true;
  }

  /** Keep the popup in its owned DOM, translating viewport coordinates into the toolbar's box. */
  #placePopup(): void {
    const popup = this.#popup;
    const { ownerDocument, root } = this.#host;
    const view = nativeDocumentDefaultView(ownerDocument);
    if (!this.#open || popup === undefined || view === null) return;
    const anchor = this.#more!.getBoundingClientRect();
    if (!Number.isFinite(anchor.top) || anchor.width === 0 || anchor.height === 0) return;
    const viewport = view.visualViewport;
    const viewportWidth = viewport?.width ?? (ownerDocument.documentElement.clientWidth || view.innerWidth);
    const viewportHeight = viewport?.height ?? (ownerDocument.documentElement.clientHeight || view.innerHeight);
    const margin = Math.min(POPUP_VIEWPORT_MARGIN, viewportWidth / 4, viewportHeight / 4);
    const left = (viewport?.offsetLeft ?? 0) + margin;
    const top = (viewport?.offsetTop ?? 0) + margin;
    const right = left + viewportWidth - 2 * margin;
    const bottom = top + viewportHeight - 2 * margin;
    const rootBox = root.getBoundingClientRect();
    const scaleX = elementScale(rootBox.width, root.offsetWidth);
    const scaleY = elementScale(rootBox.height, root.offsetHeight);

    popupStyle(popup, "max-width", Math.min(root.clientWidth || viewportWidth, (right - left) / scaleX));
    const above = Math.max(0, Math.min(bottom, anchor.top - POPUP_ANCHOR_GAP) - top);
    const below = Math.max(0, bottom - Math.max(top, anchor.bottom + POPUP_ANCHOR_GAP));
    // scrollHeight retains the full content height even after the popup has been constrained.
    const naturalHeight = (popup.scrollHeight + popup.offsetHeight - popup.clientHeight) * scaleY;
    const openBelow = naturalHeight <= below || below >= above;
    popupStyle(popup, "max-height", (openBelow ? below : above) / scaleY);
    const box = popup.getBoundingClientRect();
    const rtl = view.getComputedStyle(root).direction === "rtl";
    const x = between(rtl ? anchor.left : anchor.right - box.width, left, right - box.width);
    const y = between(openBelow ? anchor.bottom + POPUP_ANCHOR_GAP : anchor.top - POPUP_ANCHOR_GAP - box.height,
      top, bottom - box.height);
    popupStyle(popup, "left", Number.parseFloat(popup.style.left) + (x - box.left) / scaleX);
    popupStyle(popup, "top", Number.parseFloat(popup.style.top) + (y - box.top) / scaleY);

    const focused = nativeTreeRootActiveElement(nativeTreeRoot(root));
    if (focused !== null) this.#revealPopupControl(focused);
  }

  /** Roving focus uses preventScroll, so reveal the target inside this scroll box only. */
  #revealPopupControl(control: Element): void {
    const popup = this.#popup;
    if (!this.#open || popup === undefined || !nativeContainsNode(popup, control)) return;
    const box = popup.getBoundingClientRect();
    const target = control.getBoundingClientRect();
    const xScale = elementScale(box.width, popup.offsetWidth);
    const yScale = elementScale(box.height, popup.offsetHeight);
    const left = box.left + popup.clientLeft * xScale;
    const top = box.top + popup.clientTop * yScale;
    const right = left + popup.clientWidth * xScale;
    const bottom = top + popup.clientHeight * yScale;
    if (target.top < top) popup.scrollTop += (target.top - top) / yScale;
    else if (target.bottom > bottom) popup.scrollTop += (target.bottom - bottom) / yScale;
    if (target.left < left) popup.scrollLeft += (target.left - left) / xScale;
    else if (target.right > right) popup.scrollLeft += (target.right - right) / xScale;
  }

  readonly #onPopupViewportChange = (event?: Event): void => {
    this.#host.guard(() => {
      const view = nativeDocumentDefaultView(this.#host.ownerDocument);
      if (!this.#open || view === null || this.#popupFrame !== undefined ||
        (event !== undefined && readDomEventBase(event)?.target === this.#popup)) return;
      this.#popupFrame = view.requestAnimationFrame(() => {
        this.#popupFrame = undefined;
        this.#host.guard(() => this.#placePopup());
      });
    });
  };

  #trackPopup(): void {
    const view = nativeDocumentDefaultView(this.#host.ownerDocument);
    if (view === null) return;
    nativeAddEventListener(view, "resize", this.#onPopupViewportChange);
    nativeAddEventListener(view, "scroll", this.#onPopupViewportChange, true);
    const tree = nativeTreeRoot(this.#host.root);
    if (tree !== this.#host.ownerDocument) {
      this.#popupScrollRoot = tree;
      nativeAddEventListener(tree, "scroll", this.#onPopupViewportChange, true);
    }
    const viewport = view.visualViewport;
    if (viewport !== null && viewport !== undefined) {
      this.#popupViewport = viewport;
      nativeAddEventListener(viewport, "scroll", this.#onPopupViewportChange);
      nativeAddEventListener(viewport, "resize", this.#onPopupViewportChange);
    }
  }

  #untrackPopup(): void {
    const view = nativeDocumentDefaultView(this.#host.ownerDocument);
    if (view !== null) {
      nativeRemoveEventListener(view, "resize", this.#onPopupViewportChange);
      nativeRemoveEventListener(view, "scroll", this.#onPopupViewportChange, true);
      if (this.#popupFrame !== undefined) view.cancelAnimationFrame(this.#popupFrame);
    }
    this.#popupFrame = undefined;
    if (this.#popupScrollRoot !== undefined) {
      nativeRemoveEventListener(this.#popupScrollRoot, "scroll", this.#onPopupViewportChange, true);
      this.#popupScrollRoot = undefined;
    }
    if (this.#popupViewport !== undefined) {
      nativeRemoveEventListener(this.#popupViewport, "scroll", this.#onPopupViewportChange);
      nativeRemoveEventListener(this.#popupViewport, "resize", this.#onPopupViewportChange);
      this.#popupViewport = undefined;
    }
  }

  #openMenu(): void {
    if (this.#popup === undefined || this.#open || this.#overflow.size === 0) {
      return;
    }
    this.#open = true;
    setShown(this.#popup, true, "flex");
    nativeSetAttribute(this.#more!, "aria-expanded", "true");
    this.#placePopup();
    this.#trackPopup();
  }

  #close(focusMore: boolean): void {
    const more = this.#more;
    if (this.#popup === undefined || more === undefined) return;
    if (this.#open) {
      this.#untrackPopup();
      this.#host.records.forEach((record, index) => {
        if (this.#isOverflowed(index) && record.form?.isOpen) {
          record.form.close(false, true);
        }
      });
    }
    this.#open = false;
    setShown(this.#popup, false);
    nativeSetAttribute(more, "aria-expanded", "false");
    if (focusMore && this.#overflow.size > 0) {
      this.#moreActive = true;
      this.#writeTabStops();
      this.#focus(more);
    }
  }

  readonly #onMorePointerDown = (event: Event): void => {
    this.#host.guard(() => {
      const snapshot = readDomMouseEvent(event);
      if (snapshot?.button === 0 && !snapshot.base.defaultPrevented) {
        // Keep the editor focus and selection, as toolbar buttons do.
        if (!preventDomEventDefault(event).ok) this.#host.fault();
      }
    });
  };

  readonly #onMoreFocus = (): void => {
    this.#host.guard(() => {
      this.#moreActive = true;
      this.#writeTabStops();
    });
  };

  readonly #onMoreKeyDown = (event: KeyboardEvent): void => {
    this.#host.guard(() => {
      const base = readDomEventBase(event);
      const key = readDomKeyboardEvent(event);
      if (
        base?.type === "keydown" &&
        key !== null &&
        !base.defaultPrevented &&
        !key.altKey &&
        !key.ctrlKey &&
        !key.metaKey &&
        !key.shiftKey &&
        this.key("more", key.key) &&
        !preventDomEventDefault(event).ok
      ) {
        this.#host.fault();
      }
    });
  };

  readonly #onMoreClick = (event: MouseEvent): void => {
    this.#host.guard(() => {
      const more = this.#more!;
      if (readDomMouseEvent(event)?.base.type !== "click") return;
      if (!preventDomEventDefault(event).ok) {
        this.#host.fault();
        return;
      }
      if (this.#open) {
        this.#close(false);
        return;
      }
      // Keyboard activation (More has focus) moves into the menu; pointer
      // activation leaves focus, and the editor selection, in place.
      const keyboard = nativeTreeRootActiveElement(nativeTreeRoot(more)) === more;
      this.#openMenu();
      const first = this.#stops(true)[0];
      if (keyboard && first !== undefined) {
        this.#focus(this.#host.records[first]!.button);
      }
    });
  };

  #inside(node: unknown): boolean {
    if (typeof node !== "object" || node === null) return false;
    try {
      return (
        nativeContainsNode(this.#host.root, node as Node) ||
        this.#host.forms.some((form) => nativeContainsNode(form.panel, node as Node))
      );
    } catch {
      return false;
    }
  }

  readonly #onDocumentPointerDown = (event: Event): void => {
    this.#host.guard(() => {
      if (this.#open && !this.#inside(readDomEventBase(event)?.target)) {
        this.#close(false);
      }
    });
  };

  readonly #onHostFocusOut = (): void => {
    const view = nativeDocumentDefaultView(this.#host.ownerDocument);
    if (!this.#open || view === null) return;
    // Focus lands after focusout (and microtasks run between listeners), so
    // check on the next task whether it left the toolbar and its forms.
    if (this.#focusTimer !== undefined) view.clearTimeout(this.#focusTimer);
    this.#focusTimer = view.setTimeout(() => {
      this.#focusTimer = undefined;
      this.#host.guard(() => {
        const active = nativeTreeRootActiveElement(nativeTreeRoot(this.#host.root));
        if (this.#open && !this.#inside(active)) this.#close(false);
      });
    }, 0);
  };

  valid(rootChildren: readonly ChildNode[]): boolean {
    const root = this.#host.root;
    const more = this.#more;
    const popup = this.#popup;
    const expectedRoot: Node[] = [...this.#rows];
    if (popup !== undefined) expectedRoot.push(popup);
    return (
      nativeAttributeNames(root).length === 5 &&
      sameNodes(rootChildren, expectedRoot) &&
      this.#rows.every((row, rowIndex) => {
        const expected: Node[] = this.#groups
          .filter((group, index) => group.row === rowIndex && !this.#overflow.has(index))
          .map((group) => group.element);
        if (rowIndex === this.#rows.length - 1 && more !== undefined) {
          expected.push(more);
        }
        return (
          nativeHasAttribute(row, "data-breditor-toolbar-row") &&
          sameNodes(nativeChildNodes(row), expected)
        );
      }) &&
      this.#groups.every(
        (group, index) =>
          nativeParentElement(group.element) ===
            (this.#overflow.has(index) ? popup : this.#rows[group.row]) &&
          nativeGetAttribute(group.element, "role") === "group" &&
          nativeGetAttribute(group.element, "aria-label") === group.declaration.label &&
          nativeGetAttribute(group.element, "data-breditor-toolbar-group") ===
            group.declaration.id &&
          sameNodes(
            nativeChildNodes(group.element),
            this.#host.records
              .slice(group.start, group.end)
              .map((record) => record.button),
          ),
      ) &&
      (more === undefined || popup === undefined
        ? this.#declaration.mode === "wrap"
        : nativeGetAttribute(more, "aria-expanded") === String(this.#open) &&
          nativeGetAttribute(more, "aria-controls") === this.#popupId &&
          nativeGetAttribute(more, "tabindex") === (this.#moreActive ? "0" : "-1") &&
          nativeHasAttribute(more, "hidden") === (this.#overflow.size === 0) &&
          nativeHasAttribute(popup, "hidden") === !this.#open &&
          nativeGetAttribute(popup, "id") === this.#popupId &&
          nativeTreeRootGetElementById(nativeTreeRoot(popup), this.#popupId) === popup)
    );
  }

  dispose(): void {
    const quietly = (callback: () => void) => {
      try {
        callback();
      } catch {
        // Disposal completes even over damaged application DOM.
      }
    };
    quietly(() => this.#untrackPopup());
    quietly(() => this.#observer?.disconnect());
    this.#observer = undefined;
    const view = nativeDocumentDefaultView(this.#host.ownerDocument);
    if (view !== null) {
      quietly(() => nativeRemoveEventListener(view, "resize", this.#onWindowResize));
      const timer = this.#focusTimer;
      if (timer !== undefined) quietly(() => view.clearTimeout(timer));
      const frame = this.#frame;
      if (frame !== undefined) quietly(() => view.cancelAnimationFrame(frame));
    }
    this.#focusTimer = undefined;
    this.#frame = undefined;
    quietly(() =>
      nativeRemoveEventListener(
        this.#host.ownerDocument,
        "pointerdown",
        this.#onDocumentPointerDown,
      ),
    );
    quietly(() =>
      nativeRemoveEventListener(this.#host.host, "focusout", this.#onHostFocusOut),
    );
    const more = this.#more;
    if (more !== undefined) {
      for (const [type, listener] of [
        ["pointerdown", this.#onMorePointerDown],
        ["mousedown", this.#onMorePointerDown],
        ["focus", this.#onMoreFocus],
        ["keydown", this.#onMoreKeyDown],
        ["click", this.#onMoreClick],
      ] as const) {
        quietly(() =>
          nativeRemoveEventListener(more, type, listener as (event: Event) => void),
        );
      }
    }
  }
}
