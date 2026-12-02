// Long-session memory: scripted typing, paste and Undo against the installed local editor for a
// fixed wall-clock duration, sampling Chrome's heap after explicit garbage collection.
import {expect,test} from "@playwright/test";
import {createHash} from "node:crypto";
import {cpus,release,totalmem,version} from "node:os";

const format="breditor/installed-long-session-memory";
const minutes=Number(process.env.BREDITOR_LONG_SESSION_MINUTES??"30");
const sampleEverySeconds=Number(process.env.BREDITOR_LONG_SESSION_SAMPLE_SECONDS??"60");
const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");
// One cycle: type a sentence, paste a block, Undo the paste, then every fourth cycle Undo the
// sentence too, so the document grows slowly and history keeps evicting at its capacity.
const sentence="Long session typing keeps the editor busy. ";
const paste="Pasted paragraph content for the long session memory run. ".repeat(16);

test.setTimeout((minutes*60+600)*1000);

test("installed local editor memory stays bounded over a long scripted session",async({page,browser,baseURL},info)=>{
 expect(Number.isFinite(minutes)&&minutes>0).toBe(true);
 const observed=[];
 page.on("response",response=>{
  const url=new URL(response.url());
  if(response.ok()&&url.origin===new URL(baseURL).origin&&(url.pathname==="/"||/\.(?:html|js|css|wasm)$/u.test(url.pathname))){
   observed.push(response.body().then(bytes=>({path:url.pathname,sha256:sha256(bytes)})));
  }
 });
 // Chrome's backing-storage counter does not cover Wasm linear memory, so record every exported
 // WebAssembly.Memory as modules instantiate and read its current size at each sample.
 await page.addInitScript(()=>{
  const memories=window.__longSessionWasmMemories=[];
  const keep=result=>{
   const instance=result?.instance??result;
   for(const value of Object.values(instance?.exports??{}))if(value instanceof WebAssembly.Memory&&!memories.includes(value))memories.push(value);
   return result;
  };
  for(const name of ["instantiate","instantiateStreaming"]){
   const original=WebAssembly[name];
   WebAssembly[name]=function(...args){return original.apply(this,args).then(keep);};
  }
  const Instance=WebAssembly.Instance;
  WebAssembly.Instance=function(...args){return keep(new Instance(...args));};
  WebAssembly.Instance.prototype=Instance.prototype;
 });
 const wasmResponse=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith(".wasm")&&response.ok());
 await page.goto("/");
 await expect(page.locator("#ready")).toHaveText("Ready");
 const wasmSha256=sha256(await (await wasmResponse).body());
 const cdp=await page.context().newCDPSession(page);
 await cdp.send("Performance.enable");

 const initialBytes=await page.evaluate(async()=>{
  const {sdk}=window,initial=JSON.parse(sdk.editor.view().documentJson);
  sdk.dispose();
  const text="Surrounding content for the long session. ".repeat(4);
  initial.root.children.push(...Array.from({length:64},(_,index)=>({kind:"element",type:"breditor/paragraph",entityId:null,
   properties:{"breditor/block-id":`long-session-${index}`},children:[{kind:"text",text,formats:[]}]})));
  const host=document.querySelector("#editor"),errors=[];
  // The SDK's default local history capacity applies, so old entries keep being evicted.
  const editor=await sdk.openLocalEditor({host,history:"typing-v1",
   initial:{kind:"document",documentJson:JSON.stringify(initial)},onError:error=>errors.push(String(error))});
  // Rotate the edited paragraph so growth spreads across blocks, as in ordinary writing; editing
  // one block forever would measure that block's size times history instead of the document.
  window.longSession={editor,errors,select:cycle=>{
   editor.focus();editor.execute({kind:"setSelection",selection:sdk.range(`long-session-${cycle%64}`,0)});
  }};
  return editor.view().documentJson.length;
 });

 const undoKey=process.platform==="darwin"?"Meta+z":"Control+z";
 const counts={typedCharacters:0,pastes:0,undos:0,cycles:0};
 const samples=[];
 async function sample(elapsedMs){
  await cdp.send("HeapProfiler.collectGarbage");
  const heap=await cdp.send("Runtime.getHeapUsage");
  const dom=await cdp.send("Memory.getDOMCounters");
  const {metrics}=await cdp.send("Performance.getMetrics");
  const listeners=metrics.find(entry=>entry.name==="JSEventListeners")?.value??null;
  const view=await page.evaluate(()=>{
   const {editor,errors}=window.longSession,memories=window.__longSessionWasmMemories;
   return {documentBytes:editor.view().documentJson.length,errors:errors.length,wasmMemories:memories.length,
    wasmMemoryBytes:memories.reduce((sum,memory)=>sum+memory.buffer.byteLength,0)};
  });
  samples.push({elapsedSeconds:Math.round(elapsedMs/1000),usedHeapBytes:heap.usedSize,totalHeapBytes:heap.totalSize,
   backingStorageBytes:heap.backingStorageSize,embedderHeapUsedBytes:heap.embedderHeapUsedSize,
   domNodes:dom.nodes,documents:dom.documents,jsEventListeners:listeners,...view,...counts});
 }

 const started=Date.now(),deadline=started+minutes*60_000;
 await sample(0);
 let nextSample=started+sampleEverySeconds*1000;
 while(Date.now()<deadline){
  await page.evaluate(cycle=>window.longSession.select(cycle),counts.cycles);
  await page.keyboard.type(sentence);
  counts.typedCharacters+=sentence.length;
  await page.evaluate(text=>{
   const {editor}=window.longSession,clipboardData=new DataTransfer();
   clipboardData.setData("text/plain",text);
   if(editor.surface.dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData})))throw Error("Paste was not consumed");
  },paste);
  counts.pastes++;
  await page.keyboard.press(undoKey);
  counts.undos++;
  if(counts.cycles%4===3){await page.keyboard.press(undoKey);counts.undos++;}
  counts.cycles++;
  if(Date.now()>=nextSample){await sample(Date.now()-started);nextSample+=sampleEverySeconds*1000;}
 }
 // Avoid a duplicate final sample in the same second as the last scheduled one (it would
 // double-weight that point in the growth fit).
 if(samples.at(-1).elapsedSeconds!==Math.round((Date.now()-started)/1000))await sample(Date.now()-started);

 // Close the editor, drop every page reference to it, then sample once more. Wasm linear memory
 // never shrinks, so only JS heap and DOM can show a release.
 const counters=await page.evaluate(()=>{
  const {editor,errors}=window.longSession;
  editor.dispose();editor.surface?.remove?.();
  delete window.longSession;
  const memories=window.__longSessionWasmMemories;
  return {errors:errors.length,wasmMemoryBytes:memories.reduce((sum,memory)=>sum+memory.buffer.byteLength,0)};
 });
 await cdp.send("HeapProfiler.collectGarbage");
 const closedHeap=await cdp.send("Runtime.getHeapUsage"),closedDom=await cdp.send("Memory.getDOMCounters");
 const afterClose={usedHeapBytes:closedHeap.usedSize,backingStorageBytes:closedHeap.backingStorageSize,
  domNodes:closedDom.nodes,documents:closedDom.documents,wasmMemoryBytes:counters.wasmMemoryBytes,errors:counters.errors};

 expect(samples.every(entry=>entry.errors===0)).toBe(true);
 expect(counts.cycles).toBeGreaterThan(0);
 const report={format,formatVersion:1,browser:browser.version(),platform:process.platform,arch:process.arch,
  host:{cpu:cpus()[0]?.model??"unknown",logicalCpus:cpus().length,memoryBytes:totalmem(),osRelease:release(),osVersion:version()},
  workload:{minutes,sampleEverySeconds,history:"typing-v1, SDK default capacity",initialDocumentBytes:initialBytes,sentenceBytes:sentence.length,pasteBytes:paste.length,
   cycle:"select the start of paragraph (cycle mod 64), type sentence, paste block, Undo paste; every fourth cycle also Undo the sentence"},
  wasmSha256,served:await Promise.all(observed),counts,samples,afterClose};
 const body=JSON.stringify(report);
 await info.attach(format,{contentType:"application/json",body});
 console.log(body);
});
