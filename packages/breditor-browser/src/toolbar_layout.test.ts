import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  BreditorToolbar,
  toolbarCommandDispatchResult,
  type ToolbarActionStateEntry,
  type ToolbarActionStateSnapshot,
  type ToolbarCommandInvocation,
} from "./toolbar.js";
import { computeToolbarOverflow } from "./toolbar_layout.js";
import { withToolbarLayout } from "./toolbar_layout_view.js";
import {
  MAX_TOOLBAR_LAYOUT_GROUPS,
  MAX_TOOLBAR_LAYOUT_PRIORITY,
  createToolbarManifest,
} from "./toolbar_manifest.js";

const group = (id: string, row: number, priority: number, width: number) => ({
  id,
  row,
  priority,
  width,
});

describe("computeToolbarOverflow", () => {
  it("keeps everything when every row fits", () => {
    expect(
      computeToolbarOverflow({
        groups: [group("a", 0, 1, 100), group("b", 0, 1, 100)],
        available: 210,
        gap: 10,
        moreWidth: 40,
      }).overflow,
    ).toEqual([]);
  });

  it("moves the lowest priority first, later group on a tie, and reserves More", () => {
    const groups = [
      group("history", 0, 9, 80),
      group("text", 0, 5, 120),
      group("insert", 0, 1, 100),
      group("extra", 0, 1, 60),
    ];
    // 80+120+100+60 + 3 gaps = 372.
    expect(
      computeToolbarOverflow({ groups, available: 372, gap: 4, moreWidth: 40 })
        .overflow,
    ).toEqual([]);
    // Dropping "extra" (tie, later) leaves 80+120+100+40(More)+3 gaps = 352.
    expect(
      computeToolbarOverflow({ groups, available: 360, gap: 4, moreWidth: 40 })
        .overflow,
    ).toEqual(["extra"]);
    expect(
      computeToolbarOverflow({ groups, available: 300, gap: 4, moreWidth: 40 })
        .overflow,
    ).toEqual(["insert", "extra"]);
    // Priority beats order: "text" (5) leaves before "history" (9).
    expect(
      computeToolbarOverflow({ groups, available: 200, gap: 4, moreWidth: 40 })
        .overflow,
    ).toEqual(["text", "insert", "extra"]);
    expect(
      computeToolbarOverflow({ groups, available: 10, gap: 4, moreWidth: 40 })
        .overflow,
    ).toEqual(["history", "text", "insert", "extra"]);
  });

  it("checks rows independently and puts More on the last row only", () => {
    const groups = [
      group("a", 0, 1, 100),
      group("b", 0, 2, 100),
      group("c", 1, 1, 50),
      group("d", 1, 3, 50),
    ];
    // Row 0 is too wide; row 1 then also needs room for More (50+50+40).
    expect(
      computeToolbarOverflow({ groups, available: 150, gap: 0, moreWidth: 40 })
        .overflow,
    ).toEqual(["a"]);
    expect(
      computeToolbarOverflow({ groups, available: 120, gap: 0, moreWidth: 40 })
        .overflow,
    ).toEqual(["a", "c"]);
    // Only the last row overflowing never removes a group from another row.
    expect(
      computeToolbarOverflow({
        groups: [group("a", 0, 0, 50), group("b", 1, 5, 200)],
        available: 100,
        gap: 0,
        moreWidth: 40,
      }).overflow,
    ).toEqual(["b"]);
  });

  it("is deterministic, bounded and tolerant of hostile numbers", () => {
    const groups = Array.from({ length: 32 }, (_, index) =>
      group(`g${index}`, index % 3, index % 4, 30 + index),
    );
    const input = { groups, available: 333, gap: 3, moreWidth: 44 };
    const first = computeToolbarOverflow(input);
    expect(computeToolbarOverflow(input)).toEqual(first);
    expect(Object.isFrozen(first.overflow)).toBe(true);
    expect(
      computeToolbarOverflow({
        groups: [group("a", 0, 0, Number.NaN), group("b", 0, 0, 10)],
        available: Number.POSITIVE_INFINITY,
        gap: -5,
        moreWidth: Number.NaN,
      }).overflow,
    ).toEqual([]);
    // Sub-pixel rounding does not overflow.
    expect(
      computeToolbarOverflow({
        groups: [group("a", 0, 0, 100.4)],
        available: 100,
        gap: 0,
        moreWidth: 40,
      }).overflow,
    ).toEqual([]);
    // A More button wider than the row cannot loop: everything leaves once.
    expect(
      computeToolbarOverflow({
        groups: [group("a", 0, 0, 30)],
        available: 20,
        gap: 0,
        moreWidth: 40,
      }).overflow,
    ).toEqual(["a"]);
  });
});

const BOLD = "breditor/control-bold";
const ITALIC = "example/control-italic";
const CODE = "example/control-code";
const LINK = "example/control-link";
const CLEAR = "breditor/control-clear-inline-formatting";
const UNDO = "breditor/control-undo";
const REDO = "breditor/control-redo";

function button(stateId: string, label: string, groupId: string) {
  return {
    kind: "button",
    stateId,
    label,
    activation: "stateless",
    group: groupId,
    command: { kind: "intent", intentId: `${stateId}-intent` },
  };
}

function layoutManifest(
  layout: Record<string, unknown>,
  controls = [
    button(UNDO, "Undo", "history"),
    button(REDO, "Redo", "history"),
    button(BOLD, "Bold", "text"),
    button(ITALIC, "Italic", "text"),
    button(CODE, "Code", "insert"),
    button(LINK, "Link", "insert"),
    button(CLEAR, "Clear", "clear"),
  ],
) {
  return withToolbarLayout(
    createToolbarManifest({ label: "Editor controls", controls }),
    layout,
  );
}

const GROUPS = [
  { id: "history", label: "History", priority: 9 },
  { id: "text", label: "Text style", priority: 5 },
  { id: "insert", label: "Insert", priority: 1 },
  { id: "clear", label: "Clear", priority: 0 },
];

describe("toolbar manifest layout", () => {
  it("copies and freezes a valid layout with defaults", () => {
    const manifest = layoutManifest({
      mode: "overflow",
      groups: GROUPS.map((entry, index) =>
        index === 2 ? { ...entry, rowBreakBefore: true, extra: 1 } : entry,
      ),
      callback: () => undefined,
    });
    expect(manifest.layout).toEqual({
      mode: "overflow",
      overflowLabel: "More",
      groups: [
        { id: "history", label: "History", priority: 9, rowBreakBefore: false },
        { id: "text", label: "Text style", priority: 5, rowBreakBefore: false },
        { id: "insert", label: "Insert", priority: 1, rowBreakBefore: true },
        { id: "clear", label: "Clear", priority: 0, rowBreakBefore: false },
      ],
    });
    expect(Object.isFrozen(manifest.layout)).toBe(true);
    expect(Object.isFrozen(manifest.layout?.groups[0])).toBe(true);
    expect(
      createToolbarManifest({
        label: "x",
        controls: [button(BOLD, "Bold", "free form group")],
      }).layout,
    ).toBeUndefined();
    // Layout is opt-in through withToolbarLayout, so plain manifests never
    // pull the layout runtime into an application bundle.
    expect(() =>
      createToolbarManifest({
        label: "x",
        controls: [button(BOLD, "Bold", "g")],
        layout: { mode: "wrap", groups: [{ id: "g", label: "G" }] },
      }),
    ).toThrow(/withToolbarLayout/u);
    expect(() =>
      withToolbarLayout(manifest, { mode: "wrap", groups: GROUPS }),
    ).toThrow(/already/u);
  });

  it("rejects malformed layouts", () => {
    const reject = (layout: Record<string, unknown>, controls?: unknown[]) =>
      expect(() =>
        layoutManifest(layout, controls as ReturnType<typeof button>[]),
      ).toThrow();
    reject({ mode: "scroll", groups: GROUPS });
    reject({ mode: "wrap", groups: GROUPS, overflowLabel: " " });
    reject({ mode: "wrap", groups: [] });
    reject({
      mode: "wrap",
      groups: Array.from({ length: MAX_TOOLBAR_LAYOUT_GROUPS + 1 }, (_, i) => ({
        id: `g${i}`,
        label: "G",
      })),
    });
    reject({ mode: "wrap", groups: [...GROUPS, GROUPS[0]] });
    reject({ mode: "wrap", groups: GROUPS.map((g) => ({ ...g, id: "Bad Id" })) });
    reject({
      mode: "wrap",
      groups: GROUPS.map((g) => ({ ...g, priority: MAX_TOOLBAR_LAYOUT_PRIORITY + 1 })),
    });
    reject({ mode: "wrap", groups: GROUPS.map((g) => ({ ...g, priority: 1.5 })) });
    reject({
      mode: "wrap",
      groups: GROUPS.map((g, i) => (i === 0 ? { ...g, rowBreakBefore: true } : g)),
    });
    reject({
      mode: "wrap",
      groups: GROUPS.map((g, i) => (i === 1 ? { ...g, rowBreakBefore: "yes" } : g)),
    });
    // A declared group with no controls, an unknown control group, an
    // interleaved group and a group order differing from the declared order.
    reject({ mode: "wrap", groups: [...GROUPS, { id: "spare", label: "Spare" }] });
    reject({ mode: "wrap", groups: GROUPS }, [button(BOLD, "Bold", "nowhere")]);
    reject({ mode: "wrap", groups: GROUPS.slice(0, 2) }, [
      button(UNDO, "Undo", "history"),
      button(BOLD, "Bold", "text"),
      button(REDO, "Redo", "history"),
    ]);
    reject({ mode: "wrap", groups: [GROUPS[1], GROUPS[0]] }, [
      button(UNDO, "Undo", "history"),
      button(BOLD, "Bold", "text"),
    ]);
    // A control without a group.
    reject({ mode: "wrap", groups: GROUPS.slice(0, 1) }, [
      { ...button(UNDO, "Undo", "history"), group: undefined },
    ]);
  });
});

/**
 * jsdom performs no layout. These tests give each group a width of 50px per
 * control, the "More" button 40px, and every row the current `toolbarWidth`.
 */
let toolbarWidth = 1000;
let resize: (() => void) | undefined;
let notify: ((entries: unknown[]) => void) | undefined;
let restoreObserver: () => void = () => undefined;

beforeEach(() => {
  document.body.replaceChildren();
  toolbarWidth = 1000;
  resize = undefined;
  class FakeResizeObserver {
    readonly #callback: (entries?: unknown[]) => void;
    constructor(callback: (entries?: unknown[]) => void) {
      this.#callback = callback;
    }
    observe(): void {
      resize = () => this.#callback();
      notify = (entries) => this.#callback(entries);
    }
    disconnect(): void {
      resize = undefined;
    }
  }
  // The toolbar reads the document's own window through the native
  // `defaultView` getter, which under jsdom is not the test global.
  const view = Object.getOwnPropertyDescriptor(
    Document.prototype,
    "defaultView",
  )?.get?.call(document) as Record<string, unknown>;
  const previous = view["ResizeObserver"];
  view["ResizeObserver"] = FakeResizeObserver;
  restoreObserver = () => {
    view["ResizeObserver"] = previous;
  };
  vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(
    function (this: Element) {
      return this.hasAttribute("data-breditor-toolbar-row") ? toolbarWidth : 0;
    },
  );
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(
    () => [{}] as unknown as DOMRectList,
  );
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      const width = this.hasAttribute("data-breditor-toolbar-group")
        ? this.children.length * 50
        : this.hasAttribute("data-breditor-toolbar-more")
          ? 40
          : 0;
      return { width, height: 20 } as DOMRect;
    },
  );
});

afterEach(() => {
  restoreObserver();
});

class Store {
  entries: ToolbarActionStateEntry[];
  readonly listeners = new Set<() => void>();
  constructor(entries: ToolbarActionStateEntry[]) {
    this.entries = entries;
  }
  getSnapshot(): ToolbarActionStateSnapshot {
    return Object.freeze({ entries: Object.freeze([...this.entries]) });
  }
  getStatus() {
    return Object.freeze({ status: "fresh" as const });
  }
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  publish(): void {
    for (const listener of this.listeners) listener();
  }
}

function allEnabled(): ToolbarActionStateEntry[] {
  return [UNDO, REDO, BOLD, ITALIC, CODE, LINK, CLEAR].map((id) => ({
    id,
    availability: "enabled",
    activation: "stateless",
  }));
}

function mount(layout: Record<string, unknown>) {
  const host = document.createElement("div");
  document.body.append(host);
  const store = new Store(allEnabled());
  const dispatched: ToolbarCommandInvocation[] = [];
  const toolbar = new BreditorToolbar(host, layoutManifest(layout), store, {
    dispatch: (invocation) => {
      dispatched.push(invocation);
      return toolbarCommandDispatchResult("completed");
    },
  });
  const more = () =>
    toolbar.element.querySelector<HTMLButtonElement>(
      "[data-breditor-toolbar-more]",
    );
  const control = (label: string) =>
    toolbar.element.querySelector<HTMLButtonElement>(
      `button[aria-label="${label}"]`,
    )!;
  const press = (target: HTMLElement, key: string) => {
    const event = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key,
    });
    target.dispatchEvent(event);
    return event;
  };
  const tabStops = () =>
    Array.from(toolbar.element.querySelectorAll("button"))
      .filter((node) => node.getAttribute("tabindex") === "0")
      .map((node) => node.getAttribute("aria-label"));
  const setWidth = (width: number) => {
    toolbarWidth = width;
    resize?.();
  };
  return { host, store, toolbar, dispatched, more, control, press, tabStops, setWidth };
}

describe("BreditorToolbar manifest layout", () => {
  it("renders declared rows and labelled groups in manifest order", () => {
    const { toolbar, more } = mount({
      mode: "overflow",
      overflowLabel: "More tools",
      groups: GROUPS.map((g) =>
        g.id === "insert" ? { ...g, rowBreakBefore: true } : g,
      ),
    });
    const rows = Array.from(
      toolbar.element.querySelectorAll("[data-breditor-toolbar-row]"),
    );
    expect(rows).toHaveLength(2);
    expect(
      rows.map((row) =>
        Array.from(row.querySelectorAll("[role=group]")).map((node) =>
          node.getAttribute("aria-label"),
        ),
      ),
    ).toEqual([["History", "Text style"], ["Insert", "Clear"]]);
    expect(toolbar.layoutState).toEqual({
      mode: "overflow",
      rows: [["history", "text"], ["insert", "clear"]],
      overflow: [],
      open: false,
    });
    expect(more()?.hidden).toBe(true);
    expect(more()?.textContent).toBe("More tools");
    expect(more()?.getAttribute("aria-expanded")).toBe("false");
    const popup = toolbar.element.querySelector("[data-breditor-toolbar-overflow]");
    expect(more()?.getAttribute("aria-controls")).toBe(popup?.id);
    expect(popup?.getAttribute("role")).toBe("group");
    expect(toolbar.validateCanonicalDom()).toBe(true);
    toolbar.dispose();
    expect(toolbar.element.isConnected).toBe(false);
  });

  it("overflows by priority on resize and restores declared order when widened", () => {
    const { toolbar, more, setWidth } = mount({ mode: "overflow", groups: GROUPS });
    // history 100 + text 100 + insert 100 + clear 50 = 350.
    setWidth(350);
    expect(toolbar.layoutState?.overflow).toEqual([]);
    setWidth(349);
    expect(toolbar.layoutState?.overflow).toEqual(["clear"]);
    expect(more()?.hidden).toBe(false);
    setWidth(250);
    expect(toolbar.layoutState?.overflow).toEqual(["insert", "clear"]);
    setWidth(140);
    expect(toolbar.layoutState?.overflow).toEqual(["text", "insert", "clear"]);
    expect(toolbar.validateCanonicalDom()).toBe(true);
    setWidth(1000);
    expect(toolbar.layoutState).toMatchObject({
      rows: [["history", "text", "insert", "clear"]],
      overflow: [],
    });
    expect(more()?.hidden).toBe(true);
    expect(toolbar.validateCanonicalDom()).toBe(true);
    toolbar.dispose();
  });

  it("roves across the overflow boundary with a single tab stop", () => {
    const { toolbar, more, control, press, tabStops, setWidth, dispatched } =
      mount({ mode: "overflow", groups: GROUPS });
    setWidth(250);
    expect(tabStops()).toEqual(["Undo"]);
    control("Undo").focus();
    press(control("Undo"), "End");
    expect(document.activeElement).toBe(more());
    expect(tabStops()).toEqual(["More"]);
    press(more()!, "ArrowRight");
    expect(document.activeElement).toBe(control("Undo"));
    press(control("Undo"), "ArrowLeft");
    expect(document.activeElement).toBe(more());
    press(more()!, "ArrowLeft");
    expect(document.activeElement).toBe(control("Italic"));
    press(control("Italic"), "ArrowRight");
    expect(document.activeElement).toBe(more());
    // Down opens onto the first overflowed control; the tab stop stays on More.
    press(more()!, "ArrowDown");
    expect(more()?.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(control("Code"));
    expect(tabStops()).toEqual(["More"]);
    press(control("Code"), "ArrowDown");
    expect(document.activeElement).toBe(control("Link"));
    press(control("Link"), "End");
    expect(document.activeElement).toBe(control("Clear"));
    press(control("Clear"), "ArrowDown");
    expect(document.activeElement).toBe(control("Code"));
    press(control("Code"), "ArrowUp");
    expect(document.activeElement).toBe(control("Clear"));
    expect(toolbar.validateCanonicalDom()).toBe(true);
    // Escape closes back onto More.
    press(control("Clear"), "Escape");
    expect(more()?.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(more());
    // Up opens onto the last item; running it closes the menu and returns to More.
    press(more()!, "ArrowUp");
    expect(document.activeElement).toBe(control("Clear"));
    control("Clear").click();
    expect(dispatched.map((entry) => entry.stateId)).toEqual([CLEAR]);
    expect(more()?.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(more());
    expect(toolbar.validateCanonicalDom()).toBe(true);
    toolbar.dispose();
  });

  it("mirrors Left and Right under right-to-left chrome", () => {
    const { host, toolbar, control, press, more, setWidth } = mount({
      mode: "overflow",
      groups: GROUPS,
    });
    host.dir = "rtl";
    host.style.direction = "rtl";
    setWidth(250);
    control("Undo").focus();
    press(control("Undo"), "ArrowLeft");
    expect(document.activeElement).toBe(control("Redo"));
    press(control("Redo"), "ArrowRight");
    expect(document.activeElement).toBe(control("Undo"));
    press(control("Undo"), "ArrowRight");
    expect(document.activeElement).toBe(more());
    toolbar.dispose();
  });

  it("hands focus to More when the focused control overflows and keeps disabled controls reachable", () => {
    const { store, toolbar, control, press, more, tabStops, setWidth } = mount({
      mode: "overflow",
      groups: GROUPS,
    });
    control("Link").focus();
    expect(tabStops()).toEqual(["Link"]);
    setWidth(250);
    expect(document.activeElement).toBe(more());
    expect(tabStops()).toEqual(["More"]);
    // Enablement changes never move controls; disabled ones stay focusable.
    store.entries = store.entries.map((entry) =>
      entry.id === CODE ? { ...entry, availability: "disabled" } : entry,
    );
    store.publish();
    expect(toolbar.layoutState?.overflow).toEqual(["insert", "clear"]);
    press(more()!, "ArrowDown");
    expect(document.activeElement).toBe(control("Code"));
    expect(control("Code").getAttribute("aria-disabled")).toBe("true");
    // Widening while the menu is open closes it and restores the controls.
    setWidth(1000);
    expect(toolbar.layoutState).toMatchObject({ overflow: [], open: false });
    expect(more()?.hidden).toBe(true);
    // The focused control is back in its row, keeps focus and becomes the tab stop.
    expect(document.activeElement).toBe(control("Code"));
    expect(tabStops()).toEqual(["Code"]);
    expect(toolbar.validateCanonicalDom()).toBe(true);
    toolbar.dispose();
  });

  it("closes the menu on an outside pointer and leaves the editor selection on More pointer", () => {
    const { toolbar, more, setWidth } = mount({ mode: "overflow", groups: GROUPS });
    setWidth(250);
    const down = new MouseEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    more()!.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    more()!.click();
    expect(toolbar.layoutState?.open).toBe(true);
    document.body.dispatchEvent(
      new MouseEvent("pointerdown", { bubbles: true, button: 0 }),
    );
    expect(toolbar.layoutState?.open).toBe(false);
    toolbar.dispose();
  });

  it("wrap mode never overflows and has no More button", () => {
    const { toolbar, more, setWidth } = mount({
      mode: "wrap",
      groups: GROUPS.map((g) =>
        g.id === "clear" ? { ...g, rowBreakBefore: true } : g,
      ),
    });
    setWidth(10);
    expect(more()).toBeNull();
    expect(toolbar.layoutState).toEqual({
      mode: "wrap",
      rows: [["history", "text", "insert"], ["clear"]],
      overflow: [],
      open: false,
    });
    const row = toolbar.element.querySelector<HTMLElement>(
      "[data-breditor-toolbar-row]",
    );
    expect(row?.style.flexWrap).toBe("wrap");
    expect(toolbar.validateCanonicalDom()).toBe(true);
    toolbar.dispose();
  });

  it("keeps a typed-form launcher canonical in its group and in the overflow menu", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const manifest = createToolbarManifest({
      label: "Editor controls",
      controls: [
        button(UNDO, "Undo", "history"),
        {
          kind: "inlineFormatForm",
          stateId: "example/control-link-form",
          label: "Link",
          group: "insert",
          formatKind: "example/link",
          intentId: "example/set-link-intent",
          fields: [
            {
              kind: "string",
              propertyName: "example/href",
              label: "Link URL",
              presentation: "url",
              autocomplete: "url",
              minimumUtf8Bytes: 1,
              maximumUtf8Bytes: 2_048,
            },
          ],
          applyLabel: "Apply",
          removeLabel: "Remove",
          closeLabel: "Close",
        },
      ],
    });
    const laidOut = withToolbarLayout(manifest, {
      mode: "overflow",
      groups: [
        { id: "history", label: "History", priority: 1 },
        { id: "insert", label: "Insert", priority: 0 },
      ],
    });
    const toolbar = new BreditorToolbar(host, laidOut, new Store([]), {
      dispatch: () => toolbarCommandDispatchResult("completed"),
    });
    const launcher = toolbar.element.querySelector<HTMLButtonElement>(
      'button[aria-label="Link"]',
    );
    expect(launcher?.parentElement?.getAttribute("data-breditor-toolbar-group"))
      .toBe("insert");
    expect(toolbar.validateCanonicalDom()).toBe(true);
    toolbarWidth = 95;
    resize?.();
    expect(toolbar.layoutState?.overflow).toEqual(["insert"]);
    expect(
      launcher?.closest("[data-breditor-toolbar-overflow]"),
    ).not.toBeNull();
    expect(toolbar.validateCanonicalDom()).toBe(true);
    expect(toolbar.state).toBe("live");
    toolbar.dispose();
  });

  it("defers a group-only resize notification to the next frame", () => {
    const { toolbar, setWidth } = mount({ mode: "overflow", groups: GROUPS });
    const view = Object.getOwnPropertyDescriptor(
      Document.prototype,
      "defaultView",
    )?.get?.call(document) as Record<string, unknown>;
    const frames: (() => void)[] = [];
    const previous = view["requestAnimationFrame"];
    view["requestAnimationFrame"] = (callback: () => void) => frames.push(callback);
    try {
      setWidth(1000);
      toolbarWidth = 349;
      const group = toolbar.element.querySelector("[data-breditor-toolbar-group]");
      notify?.([{ target: group }, { target: group }]);
      expect(toolbar.layoutState?.overflow).toEqual([]);
      expect(frames).toHaveLength(1);
      frames.shift()?.();
      expect(toolbar.layoutState?.overflow).toEqual(["clear"]);
      // A root entry applies at once.
      toolbarWidth = 1000;
      notify?.([{ target: toolbar.element }]);
      expect(toolbar.layoutState?.overflow).toEqual([]);
      expect(frames).toHaveLength(0);
    } finally {
      view["requestAnimationFrame"] = previous;
      toolbar.dispose();
    }
  });
});
