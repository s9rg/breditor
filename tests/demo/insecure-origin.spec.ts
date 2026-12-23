import { expect, test } from "@playwright/test";

const EDITOR_LABEL = "Breditor showcase document";
const SAMPLE_TEXT = "Breditor showcase";
const TYPED_TEXT = " over plain HTTP";
// A plain-HTTP origin that is not potentially trustworthy (not localhost,
// *.localhost or loopback), like a LAN address. Every request the page makes
// is answered by the local dev server, so no DNS or network is involved.
const INSECURE_ORIGIN = "http://breditor-lan.test:8080";

test("the reference app mounts and accepts typing on a plain-HTTP LAN-style origin", async ({ page, baseURL }) => {
  if (baseURL === undefined) throw new Error("baseURL is required");
  await page.route(`${INSECURE_ORIGIN}/**`, async route => {
    const url = new URL(route.request().url()), target = new URL(url.pathname + url.search, baseURL);
    // Some engines forward the page's Host header; the dev server checks it.
    const headers = { ...route.request().headers(), host: target.host };
    const response = await route.fetch({ url: target.href, headers });
    await route.fulfill({ response });
  });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(String(error)));

  await page.goto(`${INSECURE_ORIGIN}/`);
  expect(await page.evaluate(() => ({
    secure: globalThis.isSecureContext,
    randomUUID: typeof globalThis.crypto.randomUUID,
    subtle: typeof globalThis.crypto.subtle,
  }))).toEqual({ secure: false, randomUUID: "undefined", subtle: "undefined" });

  const shell = page.getByRole("region", { name: `${EDITOR_LABEL} editor` });
  const editor = page.getByRole("textbox", { name: EDITOR_LABEL });
  await expect(shell).toHaveAttribute("aria-busy", "false");
  await expect(shell.locator("details code")).toHaveCount(0);
  await expect(editor).toHaveAttribute("contenteditable", "true");
  // SubtleCrypto is missing, so the app opens without local autosave.
  await expect(shell.locator(".editor-status")).toHaveText("Autosave is off.");
  await expect(editor).toHaveText(SAMPLE_TEXT);

  await editor.evaluate(host => {
    const selection = host.ownerDocument.getSelection();
    if (selection === null) throw new Error("browser selection is unavailable");
    host.focus();
    selection.selectAllChildren(host);
    selection.collapseToEnd();
    host.ownerDocument.dispatchEvent(new Event("selectionchange"));
  });
  await page.keyboard.type(TYPED_TEXT, { delay: 25 });
  await expect(editor).toHaveText(SAMPLE_TEXT + TYPED_TEXT);
  expect(errors).toEqual([]);
});
