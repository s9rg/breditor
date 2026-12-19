/**
 * Compare a fresh installed native fixture's measured screen flow with real printed PDF pages in Chromium (page.pdf),
 * Firefox (Firefox.app over WebDriver BiDi) and WebKit (the system WebKit print path), on macOS with PDFKit.
 * docs/PAGINATION_AND_PRINT.md#printed-output-tolerances states what must match exactly in each engine.
 */
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {createServer} from "node:http";
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync} from "node:fs";
import {join, relative} from "node:path";
import {fileURLToPath} from "node:url";
import {chromium} from "playwright";
import {rolldown} from "rolldown";
import {pixel,pixelAsset} from "./fixtures/interchange-consumer/pixel.mjs";
import {sourceEvidence} from "./candidate-release/evidence.mjs";
import {firefoxVersion,printWithFirefox,printWithWebKit,webkitVersion} from "./print-engines.mjs";

assert.equal(process.platform,"darwin","The optional PDF comparison uses macOS PDFKit");
const root = fileURLToPath(new URL("../",import.meta.url));
const target = join(root,"target");
const source = sourceEvidence(root);
const install = JSON.parse(readFileSync(join(target,"interchange-installed-consumer.json"),"utf8"));
assert.equal(install.format,"breditor/interchange-installed-consumer");
assert.equal(install.passed,true);
assert.equal(install.workspaceLinks,false);
assert.deepEqual(install.source,source,"Build the installed interchange consumer from this source first");
const consumer = realpathSync(install.consumer);
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const required = ["@breditor/browser","@breditor/editor","@breditor/experimental-rich-content"];
const archives = required.map(name=>{
  const archive = install.archives.find(candidate=>candidate.name===name);
  assert.ok(archive);
  assert.equal(digest(readFileSync(archive.path)),archive.sha256,`Installed archive changed: ${name}`);
  assert.ok(realpathSync(join(consumer,"node_modules",name)).startsWith(`${consumer}/node_modules/`));
  return {name,path:archive.path,sha256:archive.sha256};
});
const installedScope = join(consumer,"node_modules/@breditor");
const wasmPath = join(installedScope,"experimental-rich-content/dist/breditor_wasm_bg.wasm");
const wasm = readFileSync(wasmPath);
assert.equal(digest(wasm),install.functionalProbe.localWasmSha256);

const entry = join(consumer,"measured-print-output.mjs");
copyFileSync(join(root,"scripts/fixtures/interchange-consumer/measured-print-output.mjs"),entry);
const bundle = await rolldown({input:entry,platform:"browser",logLevel:"silent"});
const {output} = await bundle.generate({format:"esm",codeSplitting:false});
await bundle.close();
assert.equal(output.length,1);
const archiveProof = mkdtempSync(join(target,"print-archive-check-"));
try {
  const packed = new Map();
  for(const archive of archives){
    const name = archive.name.slice("@breditor/".length);
    const directory = join(archiveProof,name);
    mkdirSync(directory);
    execFileSync("/usr/bin/tar",["-xf",archive.path,"-C",directory],{timeout:10000});
    packed.set(name,join(directory,"package"));
  }
  const installedModules = Object.keys(output[0].modules).filter(path=>path!==entry&&path!=="\0rolldown/runtime.js");
  assert.ok(installedModules.every(path=>path.startsWith(`${installedScope}/`)),"Bundle used a module outside the installed archives");
  assert.ok(installedModules.includes(join(installedScope,"experimental-rich-content/dist/browser/print.js")));
  assert.ok(installedModules.includes(join(installedScope,"editor/dist/static_document.js")));
  for(const path of [...installedModules,wasmPath]){
    assert.equal(realpathSync(path),path,`Installed module is a symlink: ${path}`);
    const modulePath = relative(installedScope,path);
    const [name,...parts] = modulePath.split("/");
    assert.ok(packed.has(name),`Evidence uses an unpinned archive: ${name}`);
    assert.ok(readFileSync(path).equals(readFileSync(join(packed.get(name),...parts))),`Installed ${modulePath} differs from its archive`);
  }
} finally {rmSync(archiveProof,{recursive:true,force:true});}

const fixtureOrigin = "http://127.0.0.1:49839";
const style = `<style>
body{margin:0;font:14px/20px Menlo,monospace} p,figure{margin:0} table{width:100%;border-collapse:collapse}
tr{height:80px} figure img{display:block;object-fit:fill} .breditor-page-break{min-height:1px}
</style><main data-breditor-rich></main>`;
const html = `<!doctype html><meta charset="utf-8">${style}<script type="module" src="/fixture.mjs"></script>`;
const runningHeader = 'Release handoff "PDF" <proof>';
/**
 * Rich V6 running content stored on the V6 fixture's root (slice 10): a header with an escaped brace pair, a footer
 * with both page fields, and a different first page whose header counts pages and whose footer is blank.
 */
const pageContent = {header:"StoredHeader {{draft}}",footer:"StoredFooter {page} of {pages}",firstPageDifferent:true,firstHeader:"StoredFirstHeader of {pages}"};
const fixtureArgs = {asset:pixelAsset,raster:`data:image/png;base64,${pixel.toString("base64")}`,runningHeader,pageContent};
/** One scenario rendered on load, for the engines printed outside Playwright (`/print?scenario=…`). */
const printHtml = `<!doctype html><meta charset="utf-8">${style}<script type="module">
await import("/fixture.mjs");
try{
  const {show,...native}=await globalThis.createMeasuredPrintFixture(${JSON.stringify(fixtureArgs).replace(/</g,"\\u003c")});
  const screen=await show(new URLSearchParams(location.search).get("scenario"));
  globalThis.printResult=JSON.stringify({native,screen});
}catch(error){globalThis.printResult=JSON.stringify({error:String(error?.message??error),code:error?.code??null});}
globalThis.printReady=true;
</script>`;
const serve = path => path==="/"?{type:"text/html",body:html}:path==="/print"?{type:"text/html",body:printHtml}:
  path==="/fixture.mjs"?{type:"text/javascript",body:output[0].code}:path==="/fixture.wasm"?{type:"application/wasm",body:wasm}:undefined;
const readPdfPages = `function run(args) {
  ObjC.import('PDFKit');
  const file = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(args[0]));
  const pages = [];
  for (let index=0; index<file.pageCount; index++) pages.push(ObjC.unwrap(file.pageAtIndex(index).string));
  return JSON.stringify(pages);
}`;
const pdfText = path => JSON.parse(execFileSync("/usr/bin/osascript",["-l","JavaScript","-e",readPdfPages,path],{encoding:"utf8",timeout:10000}));
/** V4 states, then the V6 document with stored running content and after its Undo (nothing stored: host fallback). */
const scenarios = ["initial","edited","undone","resized","reopened","stored","fallback"];
const expectedRows = Array.from({length:16},(_,index)=>String(index+1).padStart(2,"0"));
const expectedNative = {undone:true,reopened:true,journalExact:true,redoPreserved:true,edited:true,resized:true,hadHistory:true,
  v6Stored:true,v6OneStep:true,v6UndoClears:true};
/**
 * What every engine must print exactly (docs/PAGINATION_AND_PRINT.md#printed-output-tolerances): the forced break
 * on its own page boundary, every table row once in order with none before the break, and the last row on the last
 * page. Page-margin boxes and repeated header rows are engine features, recorded per page and checked per engine.
 */
function analyze(engine,scenario,pages,screen){
  const label = `${engine} ${scenario}`;
  const flat = text => text.replace(/\s+/g," ");
  const forcedIndex = pages.findIndex(text=>text.includes("AfterForcedBreak"));
  assert.ok(forcedIndex>0,`${label}: forced break`);
  assert.ok(pages[0].includes("BeforeForcedBreak"),label);
  assert.ok(pages.slice(0,forcedIndex).every(text=>!text.includes("AfterForcedBreak")&&!/FixtureRow\d{2}/.test(text)),label);
  const rowsPerPage = pages.map(text=>[...text.matchAll(/FixtureRow(\d{2})/g)].map(match=>match[1]));
  assert.deepEqual(rowsPerPage.flat(),expectedRows,`${label}: table rows`);
  assert.equal(rowsPerPage.at(-1).at(-1),"16",label);
  const measuredForced = screen.measured.pages.findIndex(page=>page.reason==="forced");
  const count = (text,needle)=>flat(text).split(needle).length-1;
  const storedFooters = text=>[...flat(text).matchAll(/StoredFooter (\d+) of (\d+)/g)].map(match=>[Number(match[1]),Number(match[2])]);
  return {
    measuredPages:screen.measured.pages.length,measuredForcedPage:measuredForced+1,pdfPages:pages.length,forcedPage:forcedIndex+1,
    rowsPerPage:rowsPerPage.map(rows=>rows.length),
    runningHeaderPages:pages.filter(text=>flat(text).split(runningHeader).length===2).length,
    numberedPages:pages.filter((text,index)=>JSON.stringify([...text.matchAll(/\b(\d+)\s*\/\s*(\d+)\b/g)].map(match=>[Number(match[1]),Number(match[2])]))===JSON.stringify([[index+1,pages.length]])).length,
    repeatedHeaderPages:pages.slice(forcedIndex).filter(text=>text.includes("RepeatFixtureHeader")).length,
    // Stored running content, resolved as printed ({{draft}} prints as {draft}; {page} and {pages} as numbers).
    storedHeaderPages:pages.filter(text=>count(text,"StoredHeader {draft}")===1).length,
    storedFooterPages:pages.filter((text,index)=>JSON.stringify(storedFooters(text))===JSON.stringify([[index+1,pages.length]])).length,
    storedFirstHeaderPages:pages.filter(text=>count(text,`StoredFirstHeader of ${pages.length}`)===1).length,
    storedFirstPage:count(pages[0],`StoredFirstHeader of ${pages.length}`)===1&&!pages[0].includes("StoredHeader")&&!pages[0].includes("StoredFooter"),
    storedTextPages:pages.filter(text=>/Stored(First)?(Header|Footer)/.test(text)).length,
  };
}
const pdfRoot = mkdtempSync(join(target,"measured-print-output-"));
const server = createServer((request,response)=>{
  const found = serve(new URL(request.url,fixtureOrigin).pathname);
  if(!found){response.writeHead(404).end();return;}
  response.writeHead(200,{"content-type":found.type,"cache-control":"no-store"}).end(found.body);
});
await new Promise(resolve=>server.listen(Number(new URL(fixtureOrigin).port),"127.0.0.1",resolve));
const results = {chromium:{},firefox:{},webkit:{}};
let native,browser,browserVersion;
try {
  browser = await chromium.launch();
  browserVersion = browser.version();
  const page = await browser.newPage();
  await page.route("**/*",route=>{
    const {origin,pathname:path} = new URL(route.request().url());
    const found = origin===fixtureOrigin?serve(path):undefined;
    return found?route.fulfill({contentType:found.type,body:found.body}):route.abort();
  });
  await page.goto(fixtureOrigin);
  await page.waitForFunction(()=>typeof globalThis.createMeasuredPrintFixture==="function");
  native = await page.evaluate(async args=>{
    let fixture;
    try { fixture = await globalThis.createMeasuredPrintFixture(args); }
    catch(error){throw Error(`Native print fixture failed (${error.code??"unknown"}): ${error.message}`,{cause:error});}
    const {show,...native} = fixture;
    globalThis.showMeasuredPrintFixture = show;
    return native;
  },fixtureArgs);
  assert.deepEqual(native,expectedNative);
  for(const scenario of scenarios){
    const screen = await page.evaluate(name=>globalThis.showMeasuredPrintFixture(name),scenario);
    assert.equal(screen.measurementPreserved,true);
    const path = join(pdfRoot,`chromium-${scenario}.pdf`);
    const pdf = await page.pdf({path,preferCSSPageSize:true});
    results.chromium[scenario]={screen:screen.measured,rasterHeight:screen.rasterHeight,...analyze("chromium",scenario,pdfText(path),screen),
      pdfPath:relative(target,path),pdfSha256:digest(pdf)};
  }
  for(const engine of ["firefox","webkit"]){
    for(const scenario of scenarios){
      const path = join(pdfRoot,`${engine}-${scenario}.pdf`),url = `${fixtureOrigin}/print?scenario=${scenario}`,probe = {ready:"globalThis.printReady===true",result:"globalThis.printResult"};
      const reported = JSON.parse(engine==="firefox"?await printWithFirefox(url,path,probe):await printWithWebKit(root,target,url,path,probe));
      if(reported.error)throw Error(`${engine} print fixture failed (${reported.code??"unknown"}): ${reported.error}`);
      assert.deepEqual(reported.native,expectedNative,`${engine} native fixture`);
      assert.equal(reported.screen.measurementPreserved,true);
      results[engine][scenario]={screen:reported.screen.measured,rasterHeight:reported.screen.rasterHeight,
        ...analyze(engine,scenario,pdfText(path),reported.screen),pdfPath:relative(target,path),pdfSha256:digest(readFileSync(path))};
    }
  }
} finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
/**
 * Printed-output tolerances (docs/PAGINATION_AND_PRINT.md#printed-output-tolerances). For this pinned fixture every
 * engine's PDF has exactly the measured page count and forced page; rows on a page may differ from Chromium's by at
 * most one (row-height rounding moves at most one row across an automatic boundary). Page-margin boxes print only in
 * Chromium, and WebKit does not repeat <thead> rows; those are asserted too, so an engine that adds support fails
 * here until the document is updated. Stored V6 running content prints in place of the host header and counter,
 * with its own first page, wherever margin boxes print, and the host options print again once nothing is stored.
 */
const features = {chromium:{marginBoxes:true,repeatedHeader:true},firefox:{marginBoxes:false,repeatedHeader:true},webkit:{marginBoxes:false,repeatedHeader:false}};
for(const [engine,byScenario] of Object.entries(results)){
  for(const scenario of scenarios){
    const result = byScenario[scenario],label = `${engine} ${scenario}`,{marginBoxes,repeatedHeader} = features[engine];
    assert.equal(result.pdfPages,result.measuredPages,`${label}: printed pages equal the measured preview`);
    assert.equal(result.forcedPage,result.measuredForcedPage,`${label}: forced page equals the measured preview`);
    const reference = results.chromium[scenario].rowsPerPage;
    assert.equal(result.rowsPerPage.length,reference.length,label);
    assert.ok(result.rowsPerPage.every((rows,index)=>Math.abs(rows-reference[index])<=1),`${label}: rows per page within one row of Chromium`);
    // Stored running content replaces the host runningHeader and pageNumbers; without it they are the fallback.
    const stored = scenario==="stored",hostBoxes = marginBoxes&&!stored,storedBoxes = marginBoxes&&stored,rest = result.pdfPages-1;
    assert.equal(result.runningHeaderPages,hostBoxes?result.pdfPages:0,`${label}: running header pages`);
    assert.equal(result.numberedPages,hostBoxes?result.pdfPages:0,`${label}: numbered pages`);
    assert.equal(result.storedFirstPage,storedBoxes,`${label}: stored first-page header, blank first-page footer`);
    assert.equal(result.storedFirstHeaderPages,storedBoxes?1:0,`${label}: stored first-page header pages`);
    assert.equal(result.storedHeaderPages,storedBoxes?rest:0,`${label}: stored header pages`);
    assert.equal(result.storedFooterPages,storedBoxes?rest:0,`${label}: stored footer pages`);
    assert.equal(result.storedTextPages,storedBoxes?result.pdfPages:0,`${label}: pages with stored running text`);
    assert.equal(result.repeatedHeaderPages,repeatedHeader?result.pdfPages-result.forcedPage+1:1,`${label}: header row pages`);
  }
  assert.deepEqual(byScenario.undone.screen,byScenario.initial.screen,`${engine}: Undo restores the measured flow`);
  assert.deepEqual(byScenario.reopened.screen,byScenario.initial.screen,`${engine}: a cold reopen restores the measured flow`);
  assert.ok(byScenario.edited.pdfPages>byScenario.initial.pdfPages,`${engine}: the edit adds pages`);
  assert.ok(byScenario.resized.rasterHeight>byScenario.initial.rasterHeight,engine);
  assert.deepEqual(byScenario.stored.screen,byScenario.fallback.screen,`${engine}: stored running content leaves the measured flow unchanged`);
  assert.deepEqual(byScenario.fallback.screen,byScenario.initial.screen,`${engine}: the V6 document measures like the V4 one`);
  assert.ok(byScenario.resized.screen.pages.find(page=>page.reason==="forced").topCssPx>
    byScenario.initial.screen.pages.find(page=>page.reason==="forced").topCssPx,`${engine}: the resize moves the forced boundary`);
}
assert.deepEqual(sourceEvidence(root),source);
const evidence={format:"breditor/measured-print-output",formatVersion:3,source,font:"Menlo 14px/20px",paper:"A4 portrait, 25.4 mm margins",
  os:execFileSync("/usr/bin/sw_vers",["-productVersion"],{encoding:"utf8"}).trim(),
  engines:{chromium:browserVersion,firefox:firefoxVersion(),webkit:webkitVersion()},features,runningHeader,pageContent,
  wasmSha256:digest(wasm),archives:archives.map(({name,sha256})=>({name,sha256})),native,results};
const pendingReceipt = join(pdfRoot,"measured-print-output.json");
writeFileSync(pendingReceipt,JSON.stringify(evidence,null,2)+"\n");
renameSync(pendingReceipt,join(target,"measured-print-output.json"));
console.log(JSON.stringify({...evidence,results:Object.fromEntries(Object.entries(results).map(([engine,byScenario])=>[engine,
  Object.fromEntries(Object.entries(byScenario).map(([scenario,{screen,...rest}])=>[scenario,rest]))]))},null,2));
