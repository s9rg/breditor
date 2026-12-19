import { expect, test, type Page } from "@playwright/test";

// Toolbar action-state reads rejected by a boundary validator are re-read once
// (docs/WEBKIT_FAULT_RECOVERY.md). The probe injects the JavaScriptCore
// misread's effect into real generated results; everything else is the real
// Wasm engine, browser editor and toolbar.
type Probe = typeof import("./harness/action_state_boundary_repair_probe");

type ProbeFunction = { [K in keyof Probe]: Probe[K] extends (...args: never[]) => unknown ? K : never }[keyof Probe];

async function call<K extends ProbeFunction>(page: Page, name: K, argument?: number): Promise<Awaited<ReturnType<Probe[K]>>> {
  return page.evaluate(async ({ name, argument }) => {
    const url = "/action_state_boundary_repair_probe.ts";
    const loaded = await import(url) as Record<string, (argument?: number) => unknown>;
    return loaded[name]!(argument);
  }, { name, argument }) as Promise<Awaited<ReturnType<Probe[K]>>>;
}

async function typeAtEnd(page: Page, text: string): Promise<void> {
  expect(await call(page, "focusActionStateRepairProbeEnd")).toBe(true);
  await page.keyboard.type(text);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("live");
});

test.afterEach(async ({ page }) => {
  await call(page, "disposeActionStateRepairProbe");
});

test("a one-shot rejected toolbar action-state read is repaired at startup and after typing", async ({ page }) => {
  const opened = await call(page, "openActionStateRepairProbe", 1);
  expect(opened).toMatchObject({
    phase: "live",
    actionState: "fresh",
    injected: 1,
    misreadsLeft: 0,
    repairs: { projectionUpdates: 0, selections: 0, actionStates: 1 },
  });

  await call(page, "setActionStateMisreads", 1);
  await typeAtEnd(page, "Q");

  await expect.poll(() => call(page, "actionStateRepairProbeState")).toMatchObject({
    phase: "live",
    actionState: "fresh",
    injected: 1,
    misreadsLeft: 0,
    repairs: { projectionUpdates: 0, selections: 0, actionStates: 2 },
  });
  expect((await call(page, "actionStateRepairProbeState")).text).toContain("Q");
});

test("a repeated action-state rejection stays contained as stale toolbar state", async ({ page }) => {
  expect(await call(page, "openActionStateRepairProbe", 0)).toMatchObject({
    phase: "live",
    actionState: "fresh",
    repairs: { actionStates: 0 },
  });

  await call(page, "setActionStateMisreads", 1_000_000);
  await typeAtEnd(page, "Q");

  await expect.poll(() => call(page, "actionStateRepairProbeState")).toMatchObject({
    phase: "live",
    actionState: "stale",
    repairs: { projectionUpdates: 0, selections: 0, actionStates: 0 },
  });
  const stale = await call(page, "actionStateRepairProbeState");
  expect(stale.text).toContain("Q");
  // Both the read and its one re-read were rejected for each refresh.
  expect(stale.injected % 2).toBe(0);
  expect(stale.injected).toBeGreaterThanOrEqual(2);

  // A later valid read restores fresh toolbar state without any repair.
  await call(page, "setActionStateMisreads", 0);
  await typeAtEnd(page, "R");
  await expect.poll(() => call(page, "actionStateRepairProbeState")).toMatchObject({
    phase: "live",
    actionState: "fresh",
    repairs: { actionStates: 0 },
  });
});
