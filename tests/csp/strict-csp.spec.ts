import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import {
  editingContentSecurityPolicy,
  literalTargetContentSecurityPolicy,
  strictContentSecurityPolicy,
  styleAttributeContentSecurityPolicy,
} from "./policy.mjs";

// Strict Content Security Policy gate (docs/CONTENT_SECURITY_POLICY.md). The fixture host serves a
// Vite production build of the installed-style editor with the documented header. Every test records
// `securitypolicyviolation` events, console errors and page errors from before the first script runs.

interface Violation {
  readonly directive: string;
  readonly blocked: string;
  readonly sample: string;
  readonly source: string;
}
interface Recorder {
  readonly consoleErrors: string[];
  readonly pageErrors: string[];
  violations(): Promise<Violation[]>;
}
declare global {
  interface Window {
    __cspViolations?: Violation[];
    __cspPwned?: unknown;
    __cspInlineScriptRan?: unknown;
    csp?: {
      editor: {
        surface: HTMLElement;
        execute(command: unknown): unknown;
        focus(): void;
        view(): { documentJson: string };
        insertImageFiles(store: unknown, files: readonly File[], position: unknown): Promise<unknown>;
      };
      assets: unknown;
      errors: string[];
      range(block: string, start: number, end?: number): unknown;
      renderStatic(documentJson?: unknown, options?: Record<string, unknown>): void;
    };
    cspShared?: { errors: string[] };
    cspStrict?: {
      editor: { surface: HTMLElement; execute(command: unknown): unknown; focus(): void };
      errors: string[];
      range(block: string, start: number, end?: number): unknown;
      exportSelection(): { html: string; markdown: string; plain: string };
    };
  }
}

async function record(page: Page): Promise<Recorder> {
  const consoleErrors: string[] = [], pageErrors: string[] = [];
  page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
  page.on("pageerror", error => { pageErrors.push(String(error)); });
  await page.addInitScript(() => {
    const violations: Violation[] = [];
    Object.defineProperty(window, "__cspViolations", { value: violations });
    document.addEventListener("securitypolicyviolation", event => {
      violations.push({
        directive: event.effectiveDirective || event.violatedDirective,
        blocked: event.blockedURI,
        sample: event.sample,
        source: event.sourceFile,
      });
    }, true);
  });
  return { consoleErrors, pageErrors, violations: () => page.evaluate(() => [...(window.__cspViolations ?? [])]) };
}

async function open(page: Page, path: string): Promise<void> {
  const response = await page.goto(path);
  const header = response?.headers()["content-security-policy"] ?? "";
  const nonce = /'nonce-([^']+)'/u.exec(header)?.[1] ?? "";
  const url = new URL(path, "http://fixture.invalid"), policy = url.searchParams.get("policy");
  // The served header is the documented one byte for byte; `control` never changes it.
  expect(header).toBe(url.pathname === "/strict.html"
    ? policy === "literal-target" ? literalTargetContentSecurityPolicy() : editingContentSecurityPolicy(nonce)
    : policy === "style-attributes" ? styleAttributeContentSecurityPolicy(nonce) : strictContentSecurityPolicy(nonce));
  await expect(page.locator("#ready")).toHaveText("Ready", { timeout: 15_000 });
}

async function expectClean(page: Page, recorder: Recorder): Promise<void> {
  expect(await recorder.violations()).toEqual([]);
  expect(recorder.pageErrors).toEqual([]);
  expect(recorder.consoleErrors).toEqual([]);
  // Every stylesheet the editor injected carries the published nonce and actually applied.
  const sheets = await page.evaluate(() => [...document.querySelectorAll("style")].map(style => ({
    applied: style.sheet !== null,
    nonce: style.nonce === document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]')?.nonce,
  })));
  expect(sheets.length).toBeGreaterThan(0);
  expect(sheets.every(sheet => sheet.applied && sheet.nonce)).toBe(true);
}

async function caretAtEnd(page: Page, surface: string, block: string): Promise<void> {
  await page.locator(surface).focus();
  await page.locator(`${surface} [data-rich-text="${block}"]`).evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    range.collapse(false);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
}

async function typeIntoLocal(page: Page, text: string): Promise<void> {
  await page.evaluate(() => {
    const t = window.csp!;
    t.editor.execute({ kind: "setSelection", selection: t.range("body", 0) });
    t.editor.focus();
  });
  await page.keyboard.type(text);
}

const surface = "#editor [contenteditable=true]";

test("the fixture enforces the policy it serves", async ({ page, browserName }) => {
  const recorder = await record(page);
  await open(page, "/");
  // Positive controls: a nonce-less style element and (where implemented) a raw HTML string sink are refused.
  const result = await page.evaluate(() => {
    const style = document.createElement("style");
    style.textContent = "body{outline:1px solid red}";
    document.head.append(style);
    const blockedStyle = style.sheet === null;
    style.remove();
    const trustedTypes = "trustedTypes" in window;
    let htmlRefused = false;
    try { document.createElement("div").innerHTML = "<b>x</b>"; } catch { htmlRefused = true; }
    return { blockedStyle, trustedTypes, htmlRefused };
  });
  expect(result.blockedStyle).toBe(true);
  // All three locked engines (Playwright 1.62.1) enforce Trusted Types; an engine without it fails here.
  expect(result.trustedTypes, `${browserName} implements Trusted Types`).toBe(true);
  expect(result.htmlRefused).toBe(true);
  await expect.poll(async () => (await recorder.violations()).map(v => v.directive).sort())
    .toEqual(["require-trusted-types-for", "style-src-elem"]);
});

test("local editing, paste, undo, images and static render raise no violation", async ({ page }) => {
  const recorder = await record(page);
  await open(page, "/");
  await typeIntoLocal(page, "Hello");
  await expect(page.locator(surface)).toContainText("Hello");

  // Foreign HTML is parsed into an inert tree (parse5), never a live DOM; handlers and scripts stay data.
  await page.evaluate(() => {
    const target = window.csp!.editor.surface;
    const html = '<p>Pasted <strong>bold</strong> <a href="https://example.test/">link</a></p>' +
      '<img src="https://example.invalid/x.png" onerror="window.__cspPwned=1"><script>window.__cspPwned=2</script>';
    const data = new DataTransfer();
    data.setData("text/html", html);
    data.setData("text/plain", "Pasted bold link");
    const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data });
    if (event.clipboardData !== data) {
      event.clipboardData!.setData("text/html", html);
      event.clipboardData!.setData("text/plain", "Pasted bold link");
    }
    target.dispatchEvent(event);
  });
  await expect(page.locator(surface)).toContainText("Pasted bold link");
  await expect(page.locator(`${surface} strong`)).toHaveText("bold");
  expect(await page.evaluate(() => window.__cspPwned)).toBeUndefined();

  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(surface)).not.toContainText("Pasted");
  await expect(page.locator(surface)).toContainText("Hello");

  // Image bytes become an object URL (img-src blob:) after native raster admission.
  await page.evaluate(async () => {
    const t = window.csp!;
    const canvas = document.createElement("canvas");
    canvas.width = 2;
    canvas.height = 2;
    canvas.getContext("2d")!.fillRect(0, 0, 2, 2);
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(Error("toBlob")), "image/png"));
    await t.editor.insertImageFiles(t.assets, [new File([blob], "pixel.png", { type: "image/png" })], { parent: { kind: "document" }, before: null });
  });
  const image = page.locator(`${surface} img`);
  await expect(image).toHaveCount(1);
  await expect(image).toHaveAttribute("src", /^blob:/u);
  await expect.poll(() => image.evaluate(element => (element as HTMLImageElement).complete && (element as HTMLImageElement).naturalWidth)).toBe(2);

  // The one HTML sink: static render output through the allowlisted Trusted Types policy.
  await page.evaluate(() => window.csp!.renderStatic());
  // With Trusted Types enforced (see the control test), a plain string here would have thrown.
  await expect(page.locator("#static")).toContainText("Hello");
  // Static stylesheets (print, legal lists, code colors) carry the nonce and apply.
  await page.evaluate(() => {
    const element = (type: string, properties: Record<string, unknown>, children: unknown[] = []) => ({
      kind: "element", type: `breditor/${type}`, entityId: null,
      properties: Object.fromEntries(Object.entries(properties).map(([key, value]) => [`breditor/${key}`, value])), children,
    });
    const text = (value: string) => ({ kind: "text", text: value, formats: [] });
    window.csp!.renderStatic({
      format: "breditor/document", formatVersion: 2, schema: { name: "breditor/csp-static", version: 1 },
      schemaFingerprint: `sha256:${"ab".repeat(32)}`,
      root: element("document", { "document-id": "static" }, [
        element("code-block", { "block-id": "code", language: "ts" }, [text("const tint = 1; // note")]),
        element("paragraph", { "block-id": "after" }, [text("Printed")]),
      ]),
    }, { print: true, legalListNumbering: true, codeHighlighting: true });
  });
  await expect(page.locator("#static")).toContainText("Printed");
  expect(await page.locator("#static style").evaluateAll(styles => styles.map(style => style.getAttributeNames().find(name => name.startsWith("data-breditor-"))))).toEqual([
    "data-breditor-print", "data-breditor-legal-lists", "data-breditor-code-highlighting",
  ]);
  await expect(page.locator('#static [data-breditor-code-token="keyword"]').first()).not.toHaveCSS("color", "rgb(0, 0, 0)");
  expect(await page.evaluate(() => window.csp!.errors)).toEqual([]);
  await expectClean(page, recorder);
});

test("two shared replicas over the in-page relay raise no violation", async ({ page }) => {
  const recorder = await record(page);
  await open(page, "/shared.html");
  const a = "#a [contenteditable=true]", b = "#b [contenteditable=true]";
  await caretAtEnd(page, a, "body");
  await page.keyboard.type(" from A");
  await expect(page.locator(b)).toContainText("Shared from A");
  await caretAtEnd(page, b, "body");
  await page.keyboard.type(" and B");
  await expect(page.locator(a)).toContainText("Shared from A and B");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(a)).toContainText("Shared from A");
  await expect(page.locator(a)).not.toContainText("and B");
  expect(await page.evaluate(() => window.cspShared!.errors)).toEqual([]);
  await expectClean(page, recorder);
});

for (const relaxed of [false, true]) {
  test(`text color ${relaxed ? "applies under the style-attribute relaxation" : "is the documented style-src-attr requirement"}`, async ({ page }) => {
    const recorder = await record(page);
    await open(page, relaxed ? "/?policy=style-attributes" : "/");
    await typeIntoLocal(page, "Tint");
    await page.evaluate(() => {
      const t = window.csp!;
      t.editor.execute({ kind: "setSelection", selection: t.range("body", 0, 4) });
    });
    await page.locator('[data-rich-control="text-color"] summary').click();
    await page.locator('[data-rich-field="text-color-value"]').fill("#336699");
    await page.locator('[data-rich-field="text-color-value"]').press("Enter");
    const span = page.locator(`${surface} .breditor-inline-text-color`);
    await expect(span).toHaveText("Tint");
    if (relaxed) {
      await expect(span).toHaveAttribute("style", "color:#336699");
      await expect(span).toHaveCSS("color", "rgb(51, 102, 153)");
      await expectClean(page, recorder);
    } else {
      // Chromium and WebKit keep the blocked attribute string; Firefox keeps the attribute empty.
      await expect(span).not.toHaveCSS("color", "rgb(51, 102, 153)");
      await expect.poll(async () => [...new Set((await recorder.violations()).map(v => v.directive))]).toEqual(["style-src-attr"]);
    }
  });
}

// The editing sample (strict.html): the hardened target with `trusted-types 'none'`. The editor creates
// no Trusted Types policy unless static render output is inserted, so a typing, formatting, pasting and
// exporting page allows none at all.
const strictSurface = "#editor [contenteditable=true]";

async function caretInStrict(page: Page, start: number, end = start): Promise<void> {
  await page.evaluate(([from, to]) => {
    const t = window.cspStrict!;
    t.editor.execute({ kind: "setSelection", selection: t.range("body", from!, to) });
    t.editor.focus();
  }, [start, end]);
}

test("the editing policy refuses and reports an inline script, a nonce-less style and HTML strings", async ({ page, browserName }) => {
  const recorder = await record(page);
  // The server adds `<script>window.__cspInlineScriptRan=true</script>` to the markup; the header is unchanged.
  await open(page, "/strict.html?control=inline-script");
  expect(await page.evaluate(() => window.__cspInlineScriptRan)).toBeUndefined();
  const result = await page.evaluate(() => {
    const style = document.createElement("style");
    style.textContent = "body{outline:1px solid red}";
    document.head.append(style);
    const blockedStyle = style.sheet === null;
    style.remove();
    const factory = (window as { trustedTypes?: { createPolicy(name: string, rules: object): unknown } }).trustedTypes;
    let htmlRefused = false, policyRefused = false;
    try { document.createElement("div").innerHTML = "<img src=x onerror=alert(1)>"; } catch { htmlRefused = true; }
    // `trusted-types 'none'` refuses every policy name, including the editor's static one.
    try { factory?.createPolicy("breditor-static-html", { createHTML: (input: string) => input }); } catch { policyRefused = true; }
    return { blockedStyle, trustedTypes: factory !== undefined, htmlRefused, policyRefused };
  });
  expect(result.blockedStyle).toBe(true);
  expect(result.trustedTypes, `${browserName} implements Trusted Types`).toBe(true);
  expect(result.htmlRefused).toBe(true);
  expect(result.policyRefused).toBe(true);
  await expect.poll(async () => (await recorder.violations()).map(v => v.directive).sort())
    .toEqual(["require-trusted-types-for", "script-src-elem", "style-src-elem", "trusted-types"]);
  const inline = (await recorder.violations()).find(v => v.directive === "script-src-elem");
  expect(inline?.blocked).toBe("inline");
  // The editor itself still started under the same policy.
  expect(await page.evaluate(() => window.cspStrict!.errors)).toEqual([]);
  expect(recorder.pageErrors).toEqual([]);
});

test("typing, formatting, a malicious paste and export raise no violation under trusted-types 'none'", async ({ page }) => {
  const recorder = await record(page);
  await open(page, "/strict.html");
  await caretInStrict(page, 0);
  await page.keyboard.type("Hello world");
  await expect(page.locator(strictSurface)).toContainText("Hello world");

  // Format through the toolbar, as a user does.
  const toolbar = page.locator("#editor");
  await caretInStrict(page, 0, 5);
  await toolbar.getByRole("button", { name: "Bold", exact: true }).click();
  await caretInStrict(page, 6, 11);
  await toolbar.getByRole("button", { name: "Italic", exact: true }).click();
  await expect(page.locator(`${strictSurface} strong`)).toHaveText("Hello");
  await expect(page.locator(`${strictSurface} em`)).toHaveText("world");

  // A hostile clipboard: scripts, handlers, script URLs, frames, SVG, forms and a style element.
  await caretInStrict(page, 11);
  await page.evaluate(() => {
    const html = '<p>Pasted <strong>bold</strong> <a href="javascript:window.__cspPwned=3">js</a> <a href="https://example.test/">link</a></p>' +
      '<img src="x" onerror="window.__cspPwned=1"><script>window.__cspPwned=2</script>' +
      '<iframe src="javascript:parent.__cspPwned=4"></iframe><svg onload="window.__cspPwned=5"><script>window.__cspPwned=6</script></svg>' +
      '<form action="https://evil.example/"><button formaction="javascript:window.__cspPwned=7">go</button></form>' +
      '<style>@import url(https://evil.example/x.css); p::after{content:url(https://evil.example/x.png)}</style><p onclick="window.__cspPwned=8">Tail</p>';
    const plain = "Pasted bold js link Tail";
    const data = new DataTransfer();
    data.setData("text/html", html);
    data.setData("text/plain", plain);
    const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data });
    if (event.clipboardData !== data) {
      event.clipboardData!.setData("text/html", html);
      event.clipboardData!.setData("text/plain", plain);
    }
    window.cspStrict!.editor.surface.dispatchEvent(event);
  });
  await expect(page.locator(strictSurface)).toContainText("Pasted bold");
  await expect(page.locator(strictSurface)).toContainText("Tail");
  await expect(page.locator(`${strictSurface} strong`)).toHaveText(["Hello", "bold"]);
  const surfaceState = await page.locator(strictSurface).evaluate(element => ({
    active: element.querySelectorAll("script, iframe, svg, form, button, style, img").length,
    handlers: [...element.querySelectorAll("*")].flatMap(node => node.getAttributeNames().filter(name => name.startsWith("on"))),
    scriptUrls: [...element.querySelectorAll("a")].filter(link => /^\s*javascript:/iu.test(link.getAttribute("href") ?? "")).length,
  }));
  expect(surfaceState).toEqual({ active: 0, handlers: [], scriptUrls: 0 });
  expect(await page.evaluate(() => window.__cspPwned)).toBeUndefined();

  // Export the whole document through the editor's copy path and save it as a blob: download.
  await page.locator(strictSurface).focus();
  await page.keyboard.press("ControlOrMeta+a");
  const [download, exported] = await Promise.all([
    page.waitForEvent("download"),
    page.evaluate(() => window.cspStrict!.exportSelection()),
  ]);
  expect(exported.plain).toContain("Hello world");
  expect(exported.html).toMatch(/<strong>Hello<\/strong>/u);
  expect(exported.html).toMatch(/<em>world<\/em>/u);
  expect(exported.html).toContain("Tail");
  expect(exported.html).not.toMatch(/<script|<iframe|<svg|<form|<style|\son[a-z]+=|javascript:/iu);
  expect(exported.markdown).toContain("**Hello**");
  expect(download.suggestedFilename()).toBe("breditor-export.html");
  expect(await readFile(await download.path(), "utf8")).toBe(exported.html);

  expect(await page.evaluate(() => window.cspStrict!.errors)).toEqual([]);
  expect(await page.evaluate(() => window.__cspPwned)).toBeUndefined();
  await expectClean(page, recorder);
});

test("a paste whose content is all hidden says it had nothing to insert and changes nothing", async ({ page }) => {
  const recorder = await record(page);
  await open(page, "/strict.html");
  await caretInStrict(page, 0);
  await page.keyboard.type("Kept");
  await expect(page.locator(strictSurface)).toContainText("Kept");
  const message = "Clipboard html had nothing to insert: all of its content is hidden or removed";
  // A stylesheet hiding `body` hides everything, exactly like `hidden`: not a rejection, and not silent.
  for (const html of ["<style>body{display:none}</style><p>Hidden</p>", "<p hidden>Gone</p>"]) {
    await caretInStrict(page, 4);
    const before = await page.locator(strictSurface).innerHTML();
    await page.evaluate(source => {
      const data = new DataTransfer();
      data.setData("text/html", source);
      data.setData("text/plain", "must not be pasted");
      const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data });
      if (event.clipboardData !== data) {
        event.clipboardData!.setData("text/html", source);
        event.clipboardData!.setData("text/plain", "must not be pasted");
      }
      window.cspStrict!.editor.surface.dispatchEvent(event);
    }, html);
    await expect(page.locator("#editor .breditor-rich-status")).toHaveText(message);
    expect(await page.locator(strictSurface).innerHTML()).toBe(before);
    await expect(page.locator(strictSurface)).not.toContainText("must not be pasted");
  }
  expect(await page.evaluate(() => window.cspStrict!.errors)).toEqual([`Error: ${message}`, `Error: ${message}`]);
  await expectClean(page, recorder);
});

test("the literal target without a style nonce refuses only the editor's runtime stylesheets", async ({ page }) => {
  const recorder = await record(page);
  await open(page, "/strict.html?policy=literal-target");
  await caretInStrict(page, 0);
  await page.keyboard.type("Unstyled");
  await expect(page.locator(strictSurface)).toContainText("Unstyled");
  // Wasm, scripts and editing work; every refusal is an editor `<style>` element (its chrome CSS).
  await expect.poll(async () => [...new Set((await recorder.violations()).map(v => v.directive))]).toEqual(["style-src-elem"]);
  expect(await page.evaluate(() => [...document.querySelectorAll("style")].every(style => style.sheet === null))).toBe(true);
  expect(await page.evaluate(() => window.cspStrict!.errors)).toEqual([]);
  expect(recorder.pageErrors).toEqual([]);
});
