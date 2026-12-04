/** Installed search geometry and Unicode checks using the production SDK bundles. */
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdirSync,realpathSync} from "node:fs";
import {createHash} from "node:crypto";
import {resolve,dirname,join} from "node:path";
import {fileURLToPath} from "node:url";
import {build,preview} from "vite";
import {chromium,firefox,webkit} from "playwright";
import {sourceEvidence} from "./candidate-release/evidence.mjs";
const root=resolve(dirname(fileURLToPath(import.meta.url)),".."),report=JSON.parse(readFileSync(join(root,"target/search-installed-consumer.json"),"utf8")),source=sourceEvidence(root),consumer=realpathSync(report.consumer),sha=bytes=>createHash("sha256").update(bytes).digest("hex");
assert.equal(report.passed,true);assert.equal(report.workspaceLinks,false);assert.equal(report.source.sha256,source.sha256,"Rebuild the installed consumer after source changes");assert.equal(report.source.commit,source.commit);
for(const file of ["search.html","search-visual.mjs","search-diagram.svg","coverage-seed.mjs"])assert.equal(sha(readFileSync(join(consumer,file))),sha(readFileSync(join(root,"scripts/fixtures/editor-consumer",file))),`${file} must match its source fixture`);
await build({configFile:false,root:consumer,logLevel:"error",build:{target:"es2022",outDir:"dist-search",modulePreload:{polyfill:false},rolldownOptions:{input:join(consumer,"search.html"),preserveEntrySignatures:"strict",output:{strictExecutionOrder:true}}}});
const server=await preview({configFile:false,root:consumer,logLevel:"error",build:{outDir:"dist-search"},preview:{host:"127.0.0.1",port:0,strictPort:true}});let browser;
const output=join(root,"target/search-browser-artifacts");mkdirSync(output,{recursive:true});
const expectedWasm=[report.probes["probe-search-ui"].localWasmSha256,report.probes["probe-search-ui"].sharedWasmSha256];

async function checkCanonicalSearch(engine,url){
 const browser=await engine.launch({headless:true});
 try{
  const page=await browser.newPage(),errors=[],wasm=new Set();
  page.on("pageerror",error=>errors.push(String(error)));
  page.on("response",response=>{
   const asset=new URL(response.url());
   if(asset.origin===new URL(url).origin&&asset.pathname.endsWith(".wasm")&&response.ok())wasm.add(asset.href);
  });
  await page.goto(url+"?canonical");
  await page.waitForFunction(()=>globalThis.searchExample?.localPanel.state().count==="2"&&globalThis.searchExample?.sharedPanel.state().count==="2");
  const primary=process.platform==="darwin"?"Meta":"Control";
  const cases={};
  for(const name of ["local","shared"]){
   const host=page.locator("#"+name),paragraph=host.locator("[data-rich-text=z-intro]");
   const state=()=>page.evaluate(name=>{
    const {documentJson,selection,undoDepth}=searchExample[name].view();
    return {documentJson,selection,undoDepth};
   },name);
   const waitForCount=count=>page.waitForFunction(({name,count})=>searchExample[name+"Panel"].state().count===count,{name,count});
   const before=await state();
   const original="Café🙂cafe\u0301",replacement="Found🙂Found";
   assert.equal(await paragraph.textContent(),original);
   assert.equal(await host.locator("img").getAttribute("alt"),"café","The same search term also appears outside the searchable text");

   await page.evaluate(name=>searchExample[name].setReadOnly(true),name);
   const replace=host.locator("[data-search-action=replaceAll]");
   await page.waitForFunction(name=>document.querySelector("#"+name+" [data-search-action=replaceAll]").disabled,name);
   assert.equal((await state()).documentJson,before.documentJson);
   await page.evaluate(name=>searchExample[name].setReadOnly(false),name);

   const next=host.locator("[data-search-action=next]");
   for(const index of ["0","1"]){
    await next.click();
    await page.waitForFunction(({name,index})=>searchExample[name+"Panel"].state().active===index,{name,index});
   }
   const {selection,undoDepth}=await state();
   assert.equal(selection.kind,"text");
   assert.deepEqual([selection.anchor.block,selection.anchor.offset,selection.focus.block,selection.focus.offset],["z-intro","6","z-intro","11"]);
   assert.equal(undoDepth,before.undoDepth);
   await replace.click();
   await waitForCount("0");
   const after=await state();
   assert.equal(after.undoDepth,before.undoDepth+1);
   assert.equal(await paragraph.textContent(),replacement);
   assert.equal(await host.locator("img").getAttribute("alt"),"café");
   await page.evaluate(name=>searchExample[name].focus(),name);
   await page.keyboard.press(primary+"+z");
   await waitForCount("2");
   assert.equal((await state()).documentJson,before.documentJson);
   await page.keyboard.press(primary+"+Shift+z");
   await waitForCount("0");
   assert.equal((await state()).documentJson,after.documentJson);
   cases[name]={matches:"2",secondMatchOffsets:["6","11"],metadataUntouched:true,replaceDisabledInReadOnly:true,oneUndoStep:true,exactUndoRedo:true};
  }
  const saved=await page.evaluate(async()=>{await searchExample.shared.flush();return searchExample.shared.checkpointJson();});
  await page.evaluate(()=>searchExample.close());
  await page.reload();
  await page.waitForFunction(()=>!!globalThis.searchExample&&searchExample.sharedPanel.state().count==="0");
  assert.equal(await page.evaluate(()=>searchExample.shared.checkpointJson()),saved);
  assert.deepEqual(await page.evaluate(()=>searchExample.errors),[]);
  assert.deepEqual(errors,[]);
  // WebKit can evict large response bodies from the inspection buffer. Hash the same
  // content-addressed assets from the local production preview after observing their URLs.
  const hashes=[];
  for(const asset of wasm){
   const response=await page.request.get(asset);
   try{assert.ok(response.ok());hashes.push(sha(await response.body()));}
   finally{await response.dispose();}
  }
  for(const expected of expectedWasm)assert.ok(hashes.includes(expected),"Canonical search must use the installed Wasm");
  await page.evaluate(()=>searchExample.close());
  return {engine:engine.name(),browserVersion:browser.version(),local:cases.local,shared:cases.shared,exactSharedReload:true,requestedWasmSha256:hashes};
 }finally{await browser.close();}
}

try{
 const address=server.httpServer.address();assert.ok(address&&typeof address==="object");const url=`http://127.0.0.1:${address.port}/search.html`;
 browser=await chromium.launch({headless:true});const context=await browser.newContext({viewport:{width:1600,height:1150},deviceScaleFactor:1}),page=await context.newPage(),errors=[],wasm=[];
 page.on("pageerror",error=>errors.push(String(error)));page.on("response",response=>{if(new URL(response.url()).pathname.endsWith(".wasm"))wasm.push(response.body().then(bytes=>sha(bytes)));});
 await page.goto(url);await page.waitForFunction(()=>!!globalThis.searchExample);const local=page.locator("#local"),shared=page.locator("#shared");await page.waitForFunction(()=>[...document.querySelectorAll("[data-rich-image] img")].length===2&&[...document.querySelectorAll("[data-rich-image] img")].every(img=>img.complete&&img.naturalWidth>0));
 await page.waitForFunction(()=>globalThis.searchExample.localPanel.state().count==="13"&&globalThis.searchExample.sharedPanel.state().count==="13");
 const before=await page.evaluate(()=>({local:searchExample.local.checkpointJson(),localHtml:searchExample.local.surface.innerHTML,shared:searchExample.shared.checkpointJson(),sharedHtml:searchExample.shared.surface.innerHTML}));
 await page.waitForFunction(()=>document.querySelectorAll("[data-rich-search-overlay] [data-search-index]").length>0);
 const geometry=await page.evaluate(()=>{const surfaces=[searchExample.local.surface,searchExample.shared.surface],layers=[...document.querySelectorAll("[data-rich-search-overlay]")];return{outside:layers.every(layer=>surfaces.every(surface=>!surface.contains(layer))),markers:layers.map(layer=>layer.children.length),html:[searchExample.local.surface.innerHTML,searchExample.shared.surface.innerHTML]};});
 assert.equal(geometry.outside,true);assert.ok(geometry.markers.every(count=>count>0));assert.deepEqual(geometry.html,[before.localHtml,before.sharedHtml]);
 await local.locator("[data-search-action=next]").click();await page.waitForFunction(()=>searchExample.localPanel.state().active==="0");assert.equal(await page.evaluate(()=>searchExample.local.view().undoDepth),0);assert.equal(await local.locator("[data-search-field=pattern]").inputValue(),"a🙂b");
 await page.waitForFunction(()=>document.querySelector("[data-rich-search-overlay] [data-search-active=true]")?.getBoundingClientRect().width>0);
 const selected=await page.evaluate(()=>({selection:searchExample.local.view().selection,ownedFocus:searchExample.local.surface.contains(document.activeElement)}));assert.equal(selected.selection.kind,"text");assert.equal(selected.ownedFocus,false);
 await page.evaluate(()=>searchExample.local.execute({kind:"insertPlainText",text:"Z"},false));await page.waitForFunction(()=>searchExample.localPanel.state().count==="12");assert.equal(await local.locator("[data-rich-text=z-intro]").textContent(),"Z");
 await page.evaluate(()=>searchExample.local.execute({kind:"undo"},false));await page.waitForFunction(()=>searchExample.localPanel.state().count==="13");
 await shared.locator("[data-search-field=replacement]").fill("Found");await shared.locator("[data-search-action=replaceAll]").click();await page.waitForFunction(()=>searchExample.sharedPanel.state().count==="0");assert.equal(await page.evaluate(()=>searchExample.shared.view().undoDepth),1);assert.equal(await shared.locator("[data-rich-text=z-intro]").textContent(),"Found");
 await page.evaluate(()=>searchExample.shared.core.undo());await page.waitForFunction(()=>searchExample.sharedPanel.state().count==="13");
 await page.evaluate(()=>searchExample.shared.setReadOnly(true));await page.waitForFunction(()=>document.querySelector("#shared [data-search-action=replaceAll]").disabled);const readonly=await page.evaluate(()=>searchExample.shared.view().documentJson);await shared.locator("[data-search-action=next]").click();assert.equal(await page.evaluate(()=>searchExample.shared.view().documentJson),readonly);await page.evaluate(()=>searchExample.shared.setReadOnly(false));
 await local.locator("[data-search-field=regex]").check();await local.locator("[data-search-field=pattern]").fill("^");await page.waitForFunction(()=>searchExample.localPanel.state().query.pattern==="^"&&searchExample.localPanel.state().count!=="0");await local.locator("[data-search-action=next]").click();await page.waitForFunction(()=>{const marker=document.querySelectorAll("[data-rich-search-overlay]")[0]?.querySelector("[data-search-active=true]");return marker&&marker.getBoundingClientRect().width>=1;});
 const exact=await page.evaluate(()=>searchExample.local.checkpointJson());await local.locator("[data-search-action=close]").click();assert.equal(await local.locator("[data-breditor-search]").isVisible(),false);assert.equal(await page.evaluate(()=>searchExample.local.checkpointJson()),exact);await local.locator("[data-open-search]").click();assert.equal(await local.locator("[data-search-field=pattern]").inputValue(),"^");
 await local.locator("[data-search-field=regex]").uncheck();await local.locator("[data-search-field=pattern]").fill("a🙂b");await page.waitForFunction(()=>searchExample.localPanel.state().count==="13");await local.locator("[data-search-action=next]").click();
 const after=await page.evaluate(()=>({local:searchExample.local.view().documentJson,shared:searchExample.shared.view().documentJson,errors:searchExample.errors}));assert.equal(after.local,after.shared);assert.deepEqual(after.errors,[]);assert.deepEqual(errors,[]);
 const hashes=await Promise.all(wasm);for(const expected of expectedWasm)assert.ok(hashes.includes(expected),"Browser must execute the exact installed Wasm bytes");
 const screenshot=join(output,"installed_search_functional.png");await page.screenshot({path:screenshot,fullPage:false});await page.evaluate(()=>searchExample.close());
 const browserVersion=browser.version();await browser.close();browser=undefined;
 const canonicalSearch=[];
 for(const engine of [chromium,firefox,webkit])canonicalSearch.push(await checkCanonicalSearch(engine,url));
 const afterSource=sourceEvidence(root);assert.equal(afterSource.sha256,source.sha256);assert.equal(afterSource.commit,source.commit);
 const result={format:"breditor/search-installed-browser-functional",formatVersion:1,passed:true,source,sourceUnchanged:true,consumer,browser:browserVersion,productionBundle:true,actualWasmSha256:[...new Set(hashes)],nativeDomUnchangedByDecorations:true,viewportDecorationCounts:geometry.markers,outsideEditableDom:geometry.outside,selectedWithoutStealingEditorFocus:true,liveTypingUndoRefresh:true,atomicSharedReplaceUndo:true,readonlyNavigation:true,zeroWidthDecoration:true,closePreservesQueryAndCheckpoint:true,canonicalSearch,pageErrors:errors,screenshot:{path:screenshot,sha256:sha(readFileSync(screenshot))},scope:"Chromium search geometry and Chromium, Firefox and WebKit canonical search with installed production SDK bundles, paired Wasm, browser storage and keyboard input."};
 writeFileSync(join(root,"target/search-installed-browser.json"),JSON.stringify(result,null,2)+"\n");console.log(JSON.stringify(result,null,2));
}finally{await browser?.close();await new Promise(resolve=>server.httpServer.close(resolve));}
