import { test, expect, type Page } from "@playwright/test";

// Smoke coverage for the integration examples, served from their production
// builds. Each test checks mount, typing, live read-only policy and the lifecycle edge
// that example exists to demonstrate, and that no error reached the host.

interface EditorLike {
  view(): { documentJson: string; undoDepth: number; readOnly?: true };
  checkpointJson(): string;
}
interface Log { ready: number; changes: number; errors: string[] }
type DemoWindow = Window & {
  vanillaDemo: Log & { editor: EditorLike | null };
  webComponentDemo: Log & { editor: HTMLElement & { phase: string; editor: EditorLike | null; readOnly: boolean } };
  vueDemo: Log & { editors: EditorLike[] };
  before?: unknown;
};

const surface = (page: Page) => page.locator(".breditor-rich-surface");
const intro = (page: Page) => page.locator('[data-rich-text="intro"]');

async function typeAtEnd(page: Page, text: string) {
  await intro(page).click();
  await page.keyboard.press("End");
  await page.keyboard.type(text);
}

test("vanilla example opens, edits, enforces read-only and reopens from its exact checkpoint", { tag: "@vanilla" }, async ({ page }) => {
  await page.goto("http://127.0.0.1:4211/");
  await expect(page.locator("#status")).toHaveText("Ready");
  await expect(intro(page)).toHaveText("Hello from the vanilla example.");
  await typeAtEnd(page, " Typed");
  await expect(intro(page)).toHaveText("Hello from the vanilla example. Typed");
  expect(Number(await page.locator("#changes").textContent())).toBeGreaterThan(0);

  await page.locator("#read-only").check();
  await expect(surface(page)).toHaveAttribute("aria-readonly", "true");
  await typeAtEnd(page, "X");
  await expect(intro(page)).toHaveText("Hello from the vanilla example. Typed");
  await page.locator("#read-only").uncheck();
  await expect(surface(page)).toHaveAttribute("aria-readonly", "false");

  const checkpoint = await page.evaluate(() => (window as unknown as DemoWindow).vanillaDemo.editor!.checkpointJson());
  await page.locator("#close").click();
  await expect(page.locator("#status")).toHaveText("Closed");
  await expect(surface(page)).toHaveCount(0);
  await page.locator("#open").click();
  await expect(page.locator("#status")).toHaveText("Ready");
  await expect(intro(page)).toHaveText("Hello from the vanilla example. Typed");
  expect(await page.evaluate(() => (window as unknown as DemoWindow).vanillaDemo.editor!.checkpointJson())).toBe(checkpoint);

  // Close and reopen repeatedly in one task: every pending opening is cancelled first.
  await page.evaluate(() => { for (let i = 0; i < 3; i += 1) document.querySelector<HTMLButtonElement>("#restart")!.click(); });
  await expect(page.locator("#status")).toHaveText("Ready");
  await expect(surface(page)).toHaveCount(1);
  expect(await page.evaluate(() => (window as unknown as DemoWindow).vanillaDemo.editor!.view().undoDepth)).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as unknown as DemoWindow).vanillaDemo.errors)).toEqual([]);
});

test("custom element keeps its owner across moves, survives detach/reattach and cancels a disconnected startup", { tag: "@web-component" }, async ({ page }) => {
  await page.goto("http://127.0.0.1:4212/");
  await expect(page.locator("#status")).toHaveText("ready");
  const element = page.locator("breditor-editor");
  await expect(element).toHaveAttribute("data-breditor-phase", "ready");
  await expect(intro(page)).toHaveText("Hello from a custom element.");
  await typeAtEnd(page, " Typed");
  await expect(intro(page)).toHaveText("Hello from a custom element. Typed");
  expect(await page.evaluate(() => (window as unknown as DemoWindow).webComponentDemo.changes)).toBeGreaterThan(0);

  await page.locator("#read-only").check();
  await expect(element).toHaveAttribute("read-only", "");
  await expect(surface(page)).toHaveAttribute("aria-readonly", "true");
  await page.locator("#read-only").uncheck();
  await expect(surface(page)).toHaveAttribute("aria-readonly", "false");

  // A synchronous DOM move keeps the same native owner and its history.
  await page.evaluate(() => { const w = window as unknown as DemoWindow; w.before = w.webComponentDemo.editor.editor; });
  await page.locator("#move").click();
  await expect(page.locator("#slot-b breditor-editor")).toHaveCount(1);
  expect(await page.evaluate(() => { const w = window as unknown as DemoWindow; return w.before === w.webComponentDemo.editor.editor; })).toBe(true);
  await typeAtEnd(page, "!");
  await expect(intro(page)).toHaveText("Hello from a custom element. Typed!");

  // Detach disposes after a microtask; reattach reopens from the exact checkpoint.
  const checkpoint = await page.evaluate(() => (window as unknown as DemoWindow).webComponentDemo.editor.editor!.checkpointJson());
  await page.locator("#detach").click();
  await expect(page.locator("#status")).toHaveText("idle");
  expect(await page.evaluate(() => { const w = window as unknown as DemoWindow; try { (w.before as EditorLike).view(); return "live"; } catch { return "disposed"; } })).toBe("disposed");
  await page.locator("#attach").click();
  await expect(page.locator("#status")).toHaveText("ready");
  await expect(intro(page)).toHaveText("Hello from a custom element. Typed!");
  expect(await page.evaluate(() => (window as unknown as DemoWindow).webComponentDemo.editor.editor!.checkpointJson())).toBe(checkpoint);

  // Disconnect during asynchronous startup, reconnect, disconnect again, reconnect later.
  await page.evaluate(async () => {
    const w = window as unknown as DemoWindow, element = w.webComponentDemo.editor, slot = document.querySelector("#slot-a")!;
    element.remove(); await new Promise((resolve) => setTimeout(resolve, 0));
    slot.append(element); element.remove(); await Promise.resolve();
    slot.append(element); await new Promise((resolve) => setTimeout(resolve, 0));
    element.remove(); await new Promise((resolve) => setTimeout(resolve, 0));
    slot.append(element);
  });
  await expect(element).toHaveAttribute("data-breditor-phase", "ready");
  await expect(surface(page)).toHaveCount(1);
  await expect(intro(page)).toHaveText("Hello from a custom element. Typed!");
  expect(await page.evaluate(() => (window as unknown as DemoWindow).webComponentDemo.errors)).toEqual([]);
});

test("Vue example updates props live and disposes owners on unmount, key change and remount during startup", { tag: "@vue" }, async ({ page }) => {
  await page.goto("http://127.0.0.1:4213/");
  await expect(page.locator("#status")).toHaveText("ready");
  await expect(intro(page)).toHaveText("Hello from Vue document 1.");
  await typeAtEnd(page, " Typed");
  await expect(intro(page)).toHaveText("Hello from Vue document 1. Typed");
  expect(await page.evaluate(() => (window as unknown as DemoWindow).vueDemo.changes)).toBeGreaterThan(0);

  // A prop update goes through setReadOnly on the same owner.
  await page.locator("#read-only").check();
  await expect(surface(page)).toHaveAttribute("aria-readonly", "true");
  await page.locator("#read-only").uncheck();
  await expect(surface(page)).toHaveAttribute("aria-readonly", "false");
  expect(await page.evaluate(() => (window as unknown as DemoWindow).vueDemo.ready)).toBe(1);

  await page.locator("#toggle").click();
  await expect(surface(page)).toHaveCount(0);
  await page.locator("#toggle").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as DemoWindow).vueDemo.ready)).toBe(2);

  // The current read-only prop is the initial policy of a newly keyed owner.
  await page.locator("#read-only").check();
  await page.locator("#next").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as DemoWindow).vueDemo.ready)).toBe(3);
  await expect(intro(page)).toHaveText("Hello from Vue document 2.");
  await expect(surface(page)).toHaveAttribute("aria-readonly", "true");
  await page.locator("#read-only").uncheck();

  // Replace the keyed editor again before its opening can settle, then remount.
  const before = await page.evaluate(() => (window as unknown as DemoWindow).vueDemo.ready);
  await page.evaluate(async () => {
    const next = document.querySelector<HTMLButtonElement>("#next")!;
    next.click(); await Promise.resolve(); await Promise.resolve(); next.click();
    document.querySelector<HTMLButtonElement>("#remount")!.click();
  });
  await expect(page.locator("#document")).toHaveText("4");
  await expect(intro(page)).toHaveText("Hello from Vue document 4.");
  await expect(surface(page)).toHaveCount(1);
  const result = await page.evaluate(() => {
    const log = (window as unknown as DemoWindow).vueDemo;
    const live = log.editors.map((editor) => { try { editor.view(); return true; } catch { return false; } });
    return { live, errors: log.errors };
  });
  expect(result.errors).toEqual([]);
  // Only the newest owner is live; every earlier one was disposed exactly when unmounted.
  expect(result.live.slice(0, -1).every((value) => !value)).toBe(true);
  expect(result.live.at(-1)).toBe(true);
  expect(result.live.length).toBeGreaterThan(before);
});

test("React SDK example restores the exact checkpoint and future Redo after reload", { tag: "@react-sdk" }, async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("http://127.0.0.1:4214/");
  const controls = page.locator(".session-controls");
  const document = page.getByRole("textbox", { name: "Document", exact: true });
  const body = document.locator('[data-rich-text="body"]');
  const open = async () => {
    await controls.getByRole("button", { name: "Open editor" }).click();
    await expect(controls.getByRole("status")).toHaveText("Editor ready");
  };
  const save = async () => {
    await controls.getByRole("button", { name: "Save checkpoint" }).click();
    await expect(controls.getByRole("status")).toHaveText("Checkpoint saved");
    return page.evaluate(() => sessionStorage.getItem("breditor-react-sdk-example"));
  };
  await open();
  await body.click();
  await page.keyboard.type("A React draft!");
  await expect(body).toHaveText("A React draft!");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(body).toHaveText("A React draft");

  const readOnly = controls.getByRole("checkbox", { name: "Read only" });
  await readOnly.check();
  await expect(document).toHaveAttribute("aria-readonly", "true");
  await body.click();
  await page.keyboard.press("X");
  await expect(body).toHaveText("A React draft");
  await readOnly.uncheck();
  await expect(document).toHaveAttribute("aria-readonly", "false");
  const checkpoint = await save();
  expect(checkpoint).toBeTruthy();
  await controls.getByRole("button", { name: "Close editor" }).click();
  await expect(document).toHaveCount(0);

  await page.reload();
  await open();
  await expect(body).toHaveText("A React draft");
  expect(await save()).toBe(checkpoint);
  await document.focus();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(body).toHaveText("A React draft!");
  expect(errors).toEqual([]);
});

test("React SDK example keeps the saved checkpoint through session storage failures", { tag: "@react-sdk" }, async ({ page }) => {
  const storageKey = "breditor-react-sdk-example";
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("http://127.0.0.1:4214/");
  const controls = page.locator(".session-controls");
  const open = controls.getByRole("button", { name: "Open editor", exact: true });
  const save = controls.getByRole("button", { name: "Save checkpoint" });
  const status = controls.getByRole("status");
  const body = page.getByRole("textbox", { name: "Document", exact: true }).locator('[data-rich-text="body"]');
  const savedCheckpoint = () => page.evaluate(key => sessionStorage.getItem(key), storageKey);

  await open.click();
  await expect(status).toHaveText("Editor ready");
  await body.click();
  await page.keyboard.type("Original draft");
  await save.click();
  await expect(status).toHaveText("Checkpoint saved");
  const original = await savedCheckpoint();
  expect(original).toBeTruthy();

  await page.getByRole("button", { name: "Close editor" }).click();
  await page.evaluate(key => {
    const read = Storage.prototype.getItem;
    Storage.prototype.getItem = function (name) {
      if (this !== sessionStorage || name !== key) return read.call(this, name);
      Storage.prototype.getItem = read;
      throw new DOMException("Session storage is unavailable", "SecurityError");
    };
  }, storageKey);
  await open.click();
  await expect(status).toHaveText("The saved checkpoint could not be read");
  await expect(body).toHaveCount(0);
  await page.getByRole("button", { name: "Open a blank editor" }).click();
  await expect(status).toHaveText("Editor ready");
  await expect(body).toHaveText("");
  expect(await savedCheckpoint()).toBe(original);

  await body.click();
  await page.keyboard.type("Replacement draft");
  await page.evaluate(key => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (this !== sessionStorage || name !== key) return write.call(this, name, value);
      Storage.prototype.setItem = write;
      throw new DOMException("Session storage is full", "QuotaExceededError");
    };
  }, storageKey);
  await save.click();
  await expect(status).toHaveText("The checkpoint could not be saved");
  await expect(body).toHaveText("Replacement draft");
  expect(await savedCheckpoint()).toBe(original);

  await save.click();
  await expect(status).toHaveText("Checkpoint saved");
  expect(await savedCheckpoint()).not.toBe(original);
  await page.reload();
  await open.click();
  await expect(status).toHaveText("Editor ready");
  await expect(body).toHaveText("Replacement draft");
  expect(errors).toEqual([]);
});

test("showcase loads its sample, keeps one toolbar row and drives the bubble, slash menu, theme and restore", { tag: "@showcase" }, async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.goto("http://127.0.0.1:4215/");
  const editor = page.locator("#editor");
  await expect(editor).not.toHaveAttribute("aria-busy", "true");
  // The hand-written sample is admitted by Rust (a rejected document would leave the error box and no title).
  await expect(page.locator('[data-rich-text="title"]')).toHaveText("Write without friction");
  await expect(page.locator("#error")).toBeHidden();
  await expect(page.locator(".breditor-rich-surface table")).toHaveCount(1);
  await expect(page.locator('.breditor-rich-surface figure img[src^="data:image/svg+xml"]')).toHaveCount(1);
  const row = await page.locator(".breditor-toolbar-row").boundingBox();
  expect(row!.height).toBeLessThan(48);

  // Selecting text shows the formatting bubble.
  await page.locator('[data-rich-text="intro"] strong').dblclick();
  await expect(page.locator('[data-breditor-context-ui="selection-toolbar"]')).toBeVisible();

  // "/" on a new empty line opens the slash menu.
  const outro = page.locator('[data-rich-text="outro"]');
  await outro.click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/");
  const slash = page.locator("[data-breditor-slash]");
  await expect(slash).toBeVisible();
  await expect(slash.locator('[data-slash-item="heading-1"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.type(" Showcase edit");
  await expect(page.locator(".breditor-rich-surface")).toContainText("Showcase edit");

  // The theme toggle flips and remembers the colour scheme.
  const before = await page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  await page.locator("#theme").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", before === "dark" ? "light" : "dark");
  expect(await page.evaluate(() => localStorage.getItem("breditor-showcase-theme"))).toBe(before === "dark" ? "light" : "dark");

  // Restore asks for a second click, then brings the sample back.
  const reset = page.locator("#reset");
  await reset.click();
  await expect(reset).toHaveAttribute("data-armed", "");
  await reset.click();
  await expect(page.locator('[data-rich-text="title"]')).toHaveText("Write without friction");
  await expect(page.locator(".breditor-rich-surface")).not.toContainText("Showcase edit");
  expect(errors).toEqual([]);
});
