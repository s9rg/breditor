/** Opens a deterministic conversion fixture with an independent EPUB reading system.
 * Run after npm run build with BREDITOR_EPUB_READER_MODULES pointing to a separately
 * installed node_modules containing epubjs 0.3.93 and jszip 3.10.1.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, firefox, webkit } from "@playwright/test";
import { conversionDocument, fixturePng } from "./conversion-fixture-document.mjs";
import { exportEpub } from "../packages/breditor-interchange/dist/epub.js";

const readerModules = process.env.BREDITOR_EPUB_READER_MODULES;
if (!readerModules) throw new Error("Set BREDITOR_EPUB_READER_MODULES to the standalone reader's node_modules directory");
const readerPackage = JSON.parse(readFileSync(join(readerModules,"epubjs/package.json"),"utf8"));
if (readerPackage.version !== "0.3.93") throw new Error("The recorded EPUB reader is EPUB.js 0.3.93");
const book = exportEpub(conversionDocument(), {
  title: "Breditor conversion fixture",
  language: "en",
  identifier: "urn:uuid:7d3c1c3e-2b1a-4f5e-9a59-0c7e3b6f2d10",
  modified: "2026-01-01T00:00:00Z",
  image: fixturePng,
});
if (!book.ok) throw new Error(book.error);
const main = '<html><head><script src="/jszip.js"></script><script src="/epub.js"></script></head><body><main id="reader"></main></body></html>';
const scripts = {
  "/jszip.js": readFileSync(join(readerModules,"jszip/dist/jszip.min.js")),
  "/epub.js": readFileSync(join(readerModules,"epubjs/dist/epub.min.js")),
};
const results = [];
for (const type of [chromium,firefox,webkit]) {
  const browser = await type.launch();
  try {
    const page = await browser.newPage();
    page.setDefaultNavigationTimeout(15_000);
    await page.route(/^https?:/,route => {
      const url = new URL(route.request().url());
      if (url.origin !== "http://epub-reader.test") return route.abort();
      if (url.pathname === "/") return route.fulfill({contentType:"text/html",body:main});
      if (url.pathname === "/fixture.epub") return route.fulfill({contentType:"application/epub+zip",body:Buffer.from(book.value)});
      const script = scripts[url.pathname];
      if (script) return route.fulfill({contentType:"text/javascript",body:script});
      return route.abort();
    });
    await page.goto("http://epub-reader.test/");
    const observed = await page.evaluate(async () => {
      const book = ePub(await (await fetch("/fixture.epub")).arrayBuffer());
      const renderer = book.renderTo("reader",{width:900,height:640,flow:"scrolled-doc"});
      const timed = (promise,label)=>new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(new Error(label+" timed out")),12000);
        promise.then(value=>{clearTimeout(timer);resolve(value);},error=>{clearTimeout(timer);reject(error);});
      });
      const metadata = await timed(book.loaded.metadata,"metadata");
      const navigation = await timed(book.loaded.navigation,"navigation");
      const headings = navigation.toc.flatMap(function items(entry) { return [entry,...entry.subitems.flatMap(items)]; });
      const target = headings.find(heading => heading.label.trim() === "Six");
      if (!target) throw new Error("Six heading absent from the EPUB reader navigation");
      await timed(renderer.display(target.href),"display");
      const { document } = renderer.getContents()[0];
      const heading = document.getElementById(target.href.split("#")[1]);
      const anchor = heading?.textContent;
      const linked = document.querySelector('a[href="https://example.com/"]')?.textContent;
      const firstImage = document.querySelector("img");
      if(firstImage)await timed(firstImage.decode(),"image");
      return {
        title: metadata.title, navigationEntries: headings.length, anchor, linked,
        image: firstImage && [firstImage.naturalWidth,firstImage.naturalHeight],
        spineSections: book.spine.spineItems.length,
      };
    });
    if (observed.title !== "Breditor conversion fixture" || observed.anchor !== "Six" || !observed.linked || String(observed.image) !== "4,2") {
      throw new Error(JSON.stringify(observed));
    }
    results.push({engine:type.name(),version:browser.version(),...observed});
  } finally {
    await browser.close();
  }
}
console.log(JSON.stringify({reader:"EPUB.js 0.3.93",bytes:book.value.length,sha256:createHash("sha256").update(book.value).digest("hex"),results},null,2));
