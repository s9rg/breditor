/** Open the generated EPUB in an offline EPUB.js reader across the pinned browsers. */
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {resolve} from "node:path";
import {chromium, firefox, webkit} from "@playwright/test";
import {exportEpub} from "../packages/breditor-interchange/dist/epub.js";
import {epubReaderDocument, epubReaderOptions, reflowText} from "./fixtures/epub-reader-document.mjs";

assert.ok(process.env.BREDITOR_EPUB_READER_DIR, "Set BREDITOR_EPUB_READER_DIR to an isolated install of epubjs@0.3.93 and jszip@3.10.1");
const dependencies = resolve(process.env.BREDITOR_EPUB_READER_DIR, "node_modules");
const scripts = new Map();
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const reader = [];
for (const [name, version, script] of [["jszip", "3.10.1", "jszip.min.js"], ["epubjs", "0.3.93", "epub.min.js"]]) {
  const metadata = JSON.parse(readFileSync(resolve(dependencies, name, "package.json"), "utf8"));
  assert.equal(metadata.version, version, `Unexpected ${name} version`);
  const bytes = readFileSync(resolve(dependencies, name, "dist", script));
  scripts.set(`/${script}`, bytes);
  reader.push({name, version, sha256: hash(bytes)});
}

const book = exportEpub(epubReaderDocument(), epubReaderOptions);
assert.ok(book.ok, `EPUB export failed: ${book.error}`);
assert.deepEqual(book.losses, [{code: "style-approximation", count: 1, effect: "loss"}]);
mkdirSync(new URL("../target/", import.meta.url), {recursive: true});
writeFileSync(new URL("../target/epub-reading-system.epub", import.meta.url), book.value);
const origin = "http://epub-reader.test";
const pageHtml = '<!doctype html><meta charset="utf-8"><title>Breditor EPUB reader check</title><script src="/jszip.min.js"></script><script src="/epub.min.js"></script><main id="reader"></main>';
const results = [];

for (const engine of [chromium, firefox, webkit]) {
  const browser = await engine.launch();
  try {
    const start = results.length;
    for (const width of [900, 360]) {
      const context = await browser.newContext({serviceWorkers: "block", viewport: {width, height: 720}});
      await context.route(/^https?:/, route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === "/") return route.fulfill({contentType: "text/html", body: pageHtml});
        if (url.pathname === "/fixture.epub") return route.fulfill({contentType: "application/epub+zip", body: Buffer.from(book.value)});
        const script = scripts.get(url.pathname);
        if (script) return route.fulfill({contentType: "text/javascript", body: script});
        return route.abort();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(12_000);
      await page.goto(origin);
      const navigation = await page.evaluate(async () => {
        const book = ePub(await (await fetch("/fixture.epub")).arrayBuffer());
        const rendition = book.renderTo("reader", {width: "100%", height: 640, flow: "scrolled-doc"});
        window.rehearsal = rendition;
        const timed = (promise, label) => new Promise((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error(`${label} timed out`)), 12_000);
          promise.then(value => { clearTimeout(timeout); resolve(value); }, error => { clearTimeout(timeout); reject(error); });
        });
        const metadata = await timed(book.loaded.metadata, "EPUB metadata");
        const toc = (await timed(book.loaded.navigation, "EPUB navigation")).toc;
        const headings = toc.flatMap(function entries(entry) {
          return [entry, ...entry.subitems.flatMap(entries)];
        }).map(({label, href}) => ({label: label.trim(), href}));
        await timed(rendition.display(), "EPUB opening page");
        return {title: metadata.title, headings, spineSections: book.spine.spineItems.length};
      });
      assert.equal(navigation.title, epubReaderOptions.title);
      assert.deepEqual(navigation.headings.map(entry => entry.label), ["Title", "Bold and italic", "Three", "Four", "Five", "Six", "Emoji 🎉 heading", "Illustration"]);
      assert.equal(navigation.spineSections, 3);
      const frame = page.frameLocator("#reader iframe");
      const display = href => page.evaluate(destination => new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("EPUB navigation timed out")), 12_000);
        window.rehearsal.display(destination).then(
          () => { clearTimeout(timeout); resolve(); },
          error => { clearTimeout(timeout); reject(error); },
        );
      }), href);
      const jump = frame.getByRole("link", {name: "Jump to the illustration", exact: true});
      const href = await jump.getAttribute("href");
      assert.equal(href, navigation.headings.find(entry => entry.label === "Illustration")?.href);
      // EPUB.js iframe clicks do not deliver a link event in WebKit with its publication sandbox.
      // Use its reader navigation API to confirm the linked target in the same sandbox.
      if (engine === webkit) await display(href);
      else await jump.click();
      const illustration = await frame.getByRole("heading", {name: "Illustration", exact: true}).textContent();
      assert.equal(illustration, "Illustration");
      const paragraph = await frame.getByText(reflowText, {exact: true}).evaluate(el => {
        const {width, height} = el.getBoundingClientRect();
        return {width, height, scrollWidth: el.scrollWidth};
      });
      assert.ok(paragraph.width > 0 && paragraph.scrollWidth <= Math.ceil(paragraph.width), "The reader paragraph overflows its viewport");
      const chart = frame.getByRole("img", {name: "A chart", exact: true});
      assert.ok(await chart.isVisible(), "The chart is not visible in the reader");
      const image = await chart.evaluate(async img => {
        let timeout;
        try {
          await Promise.race([img.decode(), new Promise((_, reject) => {
            timeout = setTimeout(() => reject(new Error("EPUB image decode timed out")), 12_000);
          })]);
          return [img.naturalWidth, img.naturalHeight];
        } finally {
          clearTimeout(timeout);
        }
      });
      assert.deepEqual(image, [4, 2]);
      const target = navigation.headings.find(entry => entry.label === "Six");
      assert.ok(target);
      await display(target.href);
      assert.equal(await frame.getByRole("heading", {name: "Six", exact: true}).textContent(), "Six");
      assert.equal(await frame.getByRole("link", {name: "example", exact: true}).getAttribute("href"), "https://example.com/");
      results.push({engine: engine.name(), version: browser.version(), ...navigation, internalLinkTarget: illustration,
        navigationTarget: "Six", internalLinkNavigation: engine === webkit ? "reader-api" : "click",
        image, width, paragraphHeight: paragraph.height});
      await context.close();
    }
    const [wide, narrow] = results.slice(start);
    assert.ok(narrow.paragraphHeight > wide.paragraphHeight, "The narrow EPUB reader did not reflow the text");
  } finally {
    await browser.close();
  }
}

const report = {
  format: "breditor/offline-epub-reader-check",
  formatVersion: 1,
  reader,
  epub: {bytes: book.value.byteLength, sha256: hash(book.value), losses: book.losses},
  results,
};
const json = JSON.stringify(report, null, 2) + "\n";
writeFileSync(new URL("../target/epub-reading-system.json", import.meta.url), json);
process.stdout.write(json);
