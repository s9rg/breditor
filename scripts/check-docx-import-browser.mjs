/** Check native admission and durable undo/redo in the independently installed SDK. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, firefox, webkit } from "playwright";
import { build, preview } from "vite";
import { saveEvidence, sourceEvidence } from "./candidate-release/evidence.mjs";
import { interchangeConsumerLockEvidence } from "./interchange-consumer-lock.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const report = JSON.parse(readFileSync(join(root, "target/interchange-installed-consumer.json"), "utf8"));
const source = sourceEvidence(root);
assert.equal(report.passed, true);
assert.equal(report.workspaceLinks, false);
assert.deepEqual(report.source, source, "Rebuild the interchange consumer after changing the source");
const consumer = realpathSync(report.consumer);
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const fixtureDir = join(root, "scripts/fixtures/interchange-consumer");
const entry = "docx-import-browser.html";
const producers = ["libreoffice", "word"];
const expectedWasm = {
  local: report.functionalProbe.localWasmSha256,
  shared: report.functionalProbe.sharedWasmSha256,
};
const expectedLosses = [{ code: "table-cell-style", count: 4, effect: "loss" }];
const originalRasterSha256 = "3d107046d9cb7b247225fcbfaf33c27eabc944099e246d4f8c7a08a443a3f46e";
const primary = process.platform === "darwin" ? "Meta" : "Control";

assert.deepEqual(interchangeConsumerLockEvidence(root, consumer, report.archives), {
  registryArtifacts: report.registryArtifacts,
  consumerLockSha256: report.consumerLockSha256,
});
for (const archive of report.archives) {
  assert.equal(sha256(readFileSync(archive.path)), archive.sha256, `Installed archive differs: ${archive.name}`);
}
const files = [entry, "docx-import-browser.mjs", ...producers.map(name => `docx-producers/${name}.docx`)];
const digests = new Map(files.map(file => [file, sha256(readFileSync(join(fixtureDir, file)))]));
for (const [file, digest] of digests) {
  assert.equal(sha256(readFileSync(join(consumer, file))), digest, `Consumer fixture differs: ${file}`);
}

const options = { root: consumer, configFile: false, publicDir: join(consumer, "docx-producers"), logLevel: "error" };
const outDir = "dist-docx-import";
const built = await build({
  ...options,
  build: { outDir, target: "es2022", modulePreload: { polyfill: false }, rolldownOptions: { input: join(consumer, entry) } },
});
const outputs = (Array.isArray(built) ? built : [built]).flatMap(result => result.output);
const modules = outputs.filter(output => output.type === "chunk").flatMap(output => Object.keys(output.modules));
assert.ok(modules.length && !modules.some(id => id.startsWith(join(root, "packages") + "/")),
  "The production bundle must use installed SDK packages");

async function checkImport(browser, url, producer, owner) {
  const page = await browser.newPage();
  try {
    const assets = new Set();
    const errors = [];
    page.on("pageerror", error => errors.push(String(error)));
    page.on("response", response => {
      const asset = new URL(response.url());
      if (asset.origin === url.origin && asset.pathname.endsWith(".wasm") && response.ok()) assets.add(asset.href);
    });
    const ready = () => page.waitForFunction(() => !!window.docxImportReview);
    const input = { producer, owner };
    await page.goto(url.href);
    await ready();
    const imported = await page.evaluate(input => window.docxImportReview.paste(input), input);
    assert.equal(imported.documentSha256, digests.get(`docx-producers/${producer}.docx`));
    assert.equal(imported.after.undoDepth, imported.before.undoDepth + 1);
    assert.ok(imported.after.documentJson.includes("breditor/strong"), "The pasted document lost bold formatting");
    assert.ok(imported.plainText.includes("First imported item"), "The admitted clipboard lost list text");
    assert.deepEqual(imported.losses, expectedLosses);
    const host = page.locator("#editor");
    await host.getByRole("heading", { name: "Native DOCX Import", exact: true }).waitFor();
    await host.getByText("End of imported document", { exact: true }).waitFor();
    if (producer === "word") {
      assert.ok(imported.after.documentJson.includes("Added by Microsoft Word"), "The Word edit was lost");
    }
    const link = host.getByRole("link", { name: "Qualification link", exact: true });
    assert.equal(await link.getAttribute("href"), "https://example.com/breditor-qualification");
    const table = host.locator(".breditor-rich-surface table, .breditor-shared-surface table");
    assert.equal(await table.count(), 1);
    for (const text of ["North Cell", "South Cell"]) {
      const cell = table.getByText(text, { exact: true });
      assert.ok(await cell.evaluate(element => element.closest("td, th") !== null), `Missing table cell: ${text}`);
    }
    assert.equal(imported.images.length, 1);
    const [image] = imported.images;
    assert.equal(image.sha256, originalRasterSha256);
    const assetHash = () => page.evaluate(asset => window.docxImportReview.assetHash(asset), image.asset);
    assert.equal(await assetHash(), image.sha256);

    await page.evaluate(() => window.docxImportReview.focus());
    await page.keyboard.press(primary + "+z");
    const saved = await page.evaluate(() => window.docxImportReview.saveAndClose());
    assert.equal(saved.documentJson, imported.before.documentJson);
    assert.equal(saved.redoDepth, 1);
    await page.reload();
    await ready();
    const reopened = await page.evaluate(input => window.docxImportReview.restore(input), input);
    assert.equal(reopened.checkpoint, saved.checkpoint);
    assert.equal(reopened.documentJson, saved.documentJson);
    assert.equal(reopened.redoDepth, 1);
    await page.evaluate(() => window.docxImportReview.focus());
    await page.keyboard.press(primary + "+Shift+z");
    const redone = await page.evaluate(() => window.docxImportReview.snapshot());
    assert.equal(redone.documentJson, imported.after.documentJson);
    assert.equal(redone.undoDepth, imported.after.undoDepth);
    assert.equal(await assetHash(), image.sha256);
    await page.waitForFunction(() => {
      const image = document.querySelector("#editor [data-rich-image] img");
      return image?.complete && image.naturalWidth > 0;
    });
    await page.evaluate(() => window.docxImportReview.close());
    assert.deepEqual([...saved.errors, ...redone.errors, ...errors], []);

    // Large Wasm bodies can be evicted from the browser's response inspection buffer.
    // Read from the same static preview after observing the browser request.
    const hashes = [];
    for (const asset of assets) {
      const response = await page.request.get(asset);
      try {
        assert.ok(response.ok());
        hashes.push(sha256(await response.body()));
      } finally {
        await response.dispose();
      }
    }
    assert.ok(hashes.includes(expectedWasm[owner]), `Expected the installed ${owner} Wasm`);
    return {
      producer, owner, documentSha256: imported.documentSha256, requestedWasmSha256: hashes,
      rasterSha256: image.sha256, losses: imported.losses, reopenedCheckpointSha256: sha256(saved.checkpoint),
      isolatedAdmission: true, oneUndoStep: true, exactIndexedDbReopen: true, exactRedo: true, durableRaster: true,
    };
  } finally {
    await page.close();
  }
}

const server = await preview({
  ...options,
  build: { outDir },
  preview: { host: "127.0.0.1", port: 0, strictPort: true },
});
const cases = [];
try {
  const address = server.httpServer.address();
  assert.ok(address && typeof address === "object");
  const url = new URL(`http://127.0.0.1:${address.port}/${entry}`);
  for (const engine of [chromium, firefox, webkit]) {
    const browser = await engine.launch({ headless: true });
    try {
      for (const producer of producers) {
        for (const owner of ["local", "shared"]) {
          try {
            const result = await checkImport(browser, url, producer, owner);
            cases.push({ engine: engine.name(), browserVersion: browser.version(), ...result });
            console.log(`Passed DOCX import for ${producer}, ${owner}, ${engine.name()}`);
          } catch (error) {
            throw Error(`DOCX import failed for ${producer}, ${owner}, ${engine.name()}`, { cause: error });
          }
        }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await new Promise(done => server.httpServer.close(done));
}
assert.deepEqual(sourceEvidence(root), source, "Source changed during browser qualification");
saveEvidence(join(root, "target/docx-import-installed-browser.json"), {
  format: "breditor/docx-import-installed-browser", formatVersion: 1, passed: true,
  source, archiveHashes: report.archives.map(({ name, sha256 }) => ({ name, sha256 })),
  consumerLockSha256: report.consumerLockSha256, expectedWasm, productionBundle: true, cases,
});
