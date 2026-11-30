import {expect} from "@playwright/test";

export async function reloadInstalledEditor(page, mode) {
 const ready = page.locator("#ready");
 await page.reload();
 // A cold shared reopen replays the persisted journal before mounting the editor.
 await expect(ready).toHaveText("Ready", mode === "shared" ? {timeout: 15_000} : undefined);
}
