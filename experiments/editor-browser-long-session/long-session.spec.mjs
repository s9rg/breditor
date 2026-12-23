// Long-session memory: scripted typing, paste and Undo against the installed local editor for a
// fixed elapsed duration, sampling Chrome's heap after explicit garbage collection.
import {expect,test} from "@playwright/test";
import {createHash} from "node:crypto";
import {writeFileSync} from "node:fs";
import {cpus,release,totalmem,version} from "node:os";
import {performance} from "node:perf_hooks";
import {openProcessTreeRss} from "./process-rss.mjs";
import {openRendererRss} from "./renderer-rss.mjs";
import {expectedLargeParagraphObservation,foregroundOperations,largeParagraphCycle,largeParagraphTextAfter,largeParagraphTypedPrefix,longSessionWritingSuggestions,paste,selectLongSessionWorkload,sentence} from "./workload.mjs";

const format="breditor/installed-long-session-memory";
const minutes=Number(process.env.BREDITOR_LONG_SESSION_MINUTES??"30");
const sampleEverySeconds=Number(process.env.BREDITOR_LONG_SESSION_SAMPLE_SECONDS??"60");
const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");
const workload=selectLongSessionWorkload(process.env.BREDITOR_LONG_SESSION_WORKLOAD,process.env.BREDITOR_LONG_SESSION_PARAGRAPH_BYTES);
const {paragraphCount,initialText,largeParagraph}=workload;
// chrome and chromium expose Chrome DevTools Protocol heap, DOM and renderer counters; Firefox and WebKit do not.
const engine=process.env.BREDITOR_LONG_SESSION_ENGINE??"chrome";
const devtools=engine==="chrome"||engine==="chromium";
const writingSuggestions=longSessionWritingSuggestions(engine);

test.setTimeout((minutes*60+600)*1000);

test("measure installed local editor memory during a long scripted session",async({page,browser,baseURL,browserName},info)=>{
 expect(browserName).toBe(devtools?"chromium":engine);
 expect(Number.isFinite(minutes)&&minutes>0).toBe(true);
 expect(Number.isFinite(sampleEverySeconds)&&sampleEverySeconds>0).toBe(true);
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
 const cdp=devtools?await page.context().newCDPSession(page):null;
 await cdp?.send("Performance.enable");
 // performance.measureUserAgentSpecificMemory needs cross-origin isolation, which the installed fixture server
 // does not enable; record whether this engine could provide it instead of assuming it.
 const userAgentSpecificMemory=await page.evaluate(()=>({
  api:typeof performance.measureUserAgentSpecificMemory==="function",crossOriginIsolated:globalThis.crossOriginIsolated===true}));

 const initialBytes=await page.evaluate(async({paragraphCount,initialText,selectedPrefixBytes,writingSuggestions})=>{
  const {sdk}=window,initial=JSON.parse(sdk.editor.view().documentJson);
  sdk.dispose();
  // See longSessionWritingSuggestions: set on the document element, outside the editor's own attributes.
  if(writingSuggestions==="off")window.document.documentElement.setAttribute("writingsuggestions","false");
  if(selectedPrefixBytes)initial.root.children=[];
  const first=initial.root.children.length;
  initial.root.children.push(...Array.from({length:paragraphCount},(_,index)=>({kind:"element",type:"breditor/paragraph",entityId:null,
   properties:{"breditor/block-id":`long-session-${index}`},children:[{kind:"text",text:initialText,formats:[]}]})));
  const host=document.querySelector("#editor"),errors=[];
  // The SDK's default local history capacity applies, so old entries keep being evicted.
  const editor=await sdk.openLocalEditor({host,history:"typing-v1",
   initial:{kind:"document",documentJson:JSON.stringify(initial)},onError:error=>errors.push(String(error))});
  const documentStructure=({root:{children,...root},...document})=>JSON.stringify({
   document,root,childCount:children.length,prefix:children.slice(0,first),
  });
  const initialDocumentJson=editor.view().documentJson;
  const initialStructure=documentStructure(JSON.parse(initialDocumentJson));
  // Rotate the edited paragraph so growth spreads across blocks, as in ordinary writing; editing
  // one block forever would measure that block's size times history instead of the document.
  const paragraphText=(document,index)=>{
   const block=document.root.children[first+index];
   if(block?.properties?.["breditor/block-id"]!==`long-session-${index}`
    ||block.type!=="breditor/paragraph"||block.children.some(child=>child.kind!=="text"))return null;
   return block.children.map(child=>child.text).join("");
  };
  const observeLargeParagraph=async document=>{
   const text=paragraphText(document,0);
   if(text===null)return null;
   const leaves=document.root.children[first].children;
   const bytes=new TextEncoder().encode(text);
   const digest=await crypto.subtle.digest("SHA-256",bytes);
   const sha256=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
   const singlePlainLeaf=leaves.length===1&&leaves[0].formats?.length===0;
   return {paragraphBytes:bytes.byteLength,textLeafBytes:singlePlainLeaf?bytes.byteLength:null,sha256};
  };
  // Track IME composition on the surface: a paste during an open composition is left to the browser.
  const composition={open:false,started:0};
  editor.surface.addEventListener("compositionstart",()=>{composition.open=true;composition.started++;});
  editor.surface.addEventListener("compositionend",()=>{composition.open=false;});
  window.longSession={composition,editor,errors,paragraphText,observeLargeParagraph,hasOriginalStructure:document=>documentStructure(document)===initialStructure,select:(cycle,caret)=>{
   const block=`long-session-${cycle%paragraphCount}`;
   editor.focus();editor.execute({kind:"setSelection",selection:caret===undefined?sdk.range(block,0,selectedPrefixBytes):sdk.range(block,caret)});
  }};
  return selectedPrefixBytes?new TextEncoder().encode(initialDocumentJson).byteLength:initialDocumentJson.length;
 },{paragraphCount,initialText,selectedPrefixBytes:largeParagraph?.selectedPrefixBytes,writingSuggestions});
 // The editing surface must inherit the setting, or the UI process keeps retaining paragraph copies.
 if(writingSuggestions)expect(await page.evaluate(()=>window.longSession.editor.surface.writingSuggestions)).toBe("false");

 const rendererRss=devtools&&process.env.BREDITOR_LONG_SESSION_RENDERER_RSS==="1"?await openRendererRss(browser,cdp,page):null;
 const processTreeRss=process.env.BREDITOR_LONG_SESSION_PROCESS_RSS==="1"?openProcessTreeRss(devtools?"chromium":engine):null;
 const undoKey=process.platform==="darwin"?"Meta+z":"Control+z";
 const counts={typedCharacters:0,pastes:0,undos:0,cycles:0};
 let caretCorrections=0,compositionWaits=0,compositionsStarted=0;
 const samples=[],probedCycles=[];
 const largeProbes=[];
 const timing=largeParagraph?Object.fromEntries(foregroundOperations.map(name=>[name,{count:0,totalMs:0,maxMs:0}])):null;
 const foreground=timing?async(name,action)=>{
  const started=performance.now();
  await action();
  const elapsed=performance.now()-started,operation=timing[name];
  operation.count++;
  operation.totalMs+=elapsed;
  operation.maxMs=Math.max(operation.maxMs,elapsed);
 }:(_name,action)=>action();

 async function failBehavior(message,details){
  const diagnostic={counts,probedCycles,lastSample:samples.at(-1),...details};
  await info.attach("long-session-behavior-mismatch",{contentType:"application/json",body:JSON.stringify(diagnostic)});
  throw Error(message);
 }

 async function verifyText(expected,actual,operation,paragraph){
  if(actual===expected)return;
  let mismatchAt=0;
  while(mismatchAt<expected.length&&expected[mismatchAt]===actual?.[mismatchAt])mismatchAt++;
  await failBehavior(`Long-session ${operation} mismatch in paragraph ${paragraph} after ${counts.cycles} cycles at offset ${mismatchAt}`,{
   operation,paragraph,
   mismatchAt,expectedLength:expected.length,actualLength:actual?.length??null,
   expectedExcerpt:expected.slice(mismatchAt,mismatchAt+80),actualExcerpt:actual?.slice(mismatchAt,mismatchAt+80)??null,
  });
 }

 async function readParagraph(index){
  return page.evaluate(index=>{
   const {editor,paragraphText}=window.longSession;
   return paragraphText(JSON.parse(editor.view().documentJson),index);
  },index);
 }

 async function verifyLargeParagraph(expected,actual,operation){
  const observation=expectedLargeParagraphObservation(expected);
  if(actual?.sha256!==observation.sha256)await verifyText(expected,await readParagraph(0),operation,0);
  if(actual?.paragraphBytes!==observation.paragraphBytes||actual.textLeafBytes!==observation.textLeafBytes||actual.sha256!==observation.sha256){
   await failBehavior(`Long-session ${operation} did not observe the expected single plain text leaf`,{operation,expected:observation,actual});
  }
 }

 async function probeText(expected,operation,paragraph,observations){
  if(!largeParagraph)return verifyText(expected,await readParagraph(paragraph),operation,paragraph);
  const actual=await page.evaluate(()=>{
   const {editor,observeLargeParagraph}=window.longSession;
   return observeLargeParagraph(JSON.parse(editor.view().documentJson));
  });
  await verifyLargeParagraph(expected,actual,operation);
  observations[operation]=actual;
 }

 function expectedCycle(cycle,extraUndo){
  if(largeParagraph)return largeParagraphCycle(workload,cycle);
  const beforeTyping=sentence.repeat(extraUndo?0:Math.floor(cycle/paragraphCount))+initialText;
  const typing=sentence+beforeTyping;
  return {beforeTyping,typing,paste:sentence+paste+beforeTyping,pasteUndo:typing,typingUndo:beforeTyping};
 }

 let started,wallStarted;
 async function sample(){
  // Only Chromium can force a collection from automation; other engines are sampled as they stand.
  await cdp?.send("HeapProfiler.collectGarbage");
  const heap=cdp?await cdp.send("Runtime.getHeapUsage"):{usedSize:null,totalSize:null,backingStorageSize:null,embedderHeapUsedSize:null};
  const rss=rendererRss&&await rendererRss.read();
  const treeRss=processTreeRss&&processTreeRss.read();
  const dom=cdp?await cdp.send("Memory.getDOMCounters"):{nodes:null,documents:null};
  const metrics=cdp?(await cdp.send("Performance.getMetrics")).metrics:[];
  const listeners=metrics.find(entry=>entry.name==="JSEventListeners")?.value??null;
  const {structureMatches,mismatch,...view}=await page.evaluate(async({cycles,paragraphCount,initialText,sentence,large})=>{
   const {editor,errors,paragraphText,observeLargeParagraph,hasOriginalStructure}=window.longSession,memories=window.__longSessionWasmMemories;
   const {documentJson,historyGrouping,historyCapacity,historyStepCount,undoDepth,redoDepth}=editor.view();
   const document=JSON.parse(documentJson),structureMatches=hasOriginalStructure(document);
   let mismatch=null;
   for(let paragraph=0;!large&&paragraph<paragraphCount;paragraph++){
    const visits=Math.max(0,Math.ceil((cycles-paragraph)/paragraphCount));
    const expected=sentence.repeat(paragraph%4===3?0:visits)+initialText;
    const actual=paragraphText(document,paragraph);
    if(actual!==expected){
     mismatch={expected,actual,paragraph};
     break;
    }
   }
   return {documentBytes:large?new TextEncoder().encode(documentJson).byteLength:documentJson.length,rootChildren:document.root.children.length,errors:errors.length,
    pageElements:window.document.getElementsByTagName("*").length,
    historyGrouping,historyCapacity,historyStepCount,undoDepth,redoDepth,wasmMemories:memories.length,
    wasmMemoryBytes:memories.reduce((sum,memory)=>sum+memory.buffer.byteLength,0),structureMatches,mismatch,
    ...(large?{largeParagraph:await observeLargeParagraph(document)}:{})};
  },{cycles:counts.cycles,paragraphCount,initialText:largeParagraph?undefined:initialText,sentence,large:!!largeParagraph});
  if(!structureMatches)await failBehavior(`Long-session seeded document structure changed after ${counts.cycles} cycles`,{
   operation:"sampled document structure",rootChildren:view.rootChildren,initialRootChildren:samples[0]?.rootChildren,
  });
  if(mismatch)await verifyText(mismatch.expected,mismatch.actual,"sampled document",mismatch.paragraph);
  if(largeParagraph)await verifyLargeParagraph(largeParagraphTextAfter(workload,counts.cycles),view.largeParagraph,"sampled document");
  const sampledAt=performance.now(),wallSampledAt=Date.now();
  started??=sampledAt;
  wallStarted??=wallSampledAt;
  samples.push({elapsedSeconds:(sampledAt-started)/1000,wallElapsedSeconds:(wallSampledAt-wallStarted)/1000,
   usedHeapBytes:heap.usedSize,totalHeapBytes:heap.totalSize,
   backingStorageBytes:heap.backingStorageSize,embedderHeapUsedBytes:heap.embedderHeapUsedSize,
   ...(rss?{rendererRss:rss}:{}),...(treeRss?{processTreeRss:treeRss}:{}),
   domNodes:dom.nodes,documents:dom.documents,jsEventListeners:listeners,...view,...counts});
 }

 await sample();
 const deadline=started+minutes*60_000,intervalMs=sampleEverySeconds*1000;
 let nextSample=started+intervalMs;
 let probeNextCycle=false;
 while(performance.now()<deadline){
  const cycle=counts.cycles,paragraph=cycle%paragraphCount;
  const extraUndo=cycle%4===3;
  // Exercise both cycle shapes at the start and probe one cycle after each later memory sample.
  // The other cycles continue to use the same actions without per-step document serialization.
  const probe=cycle===0||cycle===3||probeNextCycle;
  probeNextCycle=false;
  await page.evaluate(cycle=>window.longSession.select(cycle),cycle);
  const typed=largeParagraph?largeParagraphTypedPrefix(cycle):sentence;
  const expected=probe?expectedCycle(cycle,extraUndo):null;
  const observations={};
  if(expected)await probeText(expected.beforeTyping,"beforeTyping",paragraph,observations);
  await foreground("typing",()=>largeParagraph?page.keyboard.insertText(typed):page.keyboard.type(typed));
  counts.typedCharacters+=typed.length;
  if(expected)await probeText(expected.typing,"typing",paragraph,observations);
  // Firefox and WebKit leave the editor caret before the trailing space after a one-event text replacement
  // (keyboard.insertText); count each occurrence and restore the caret after the typed text, outside the timing.
  if(largeParagraph&&!devtools&&await page.evaluate(({cycle,width})=>{
   const {editor}=window.longSession,selection=editor.view().selection;
   if(selection?.kind==="text"&&selection.anchor.offset===String(width)&&selection.focus.offset===String(width))return false;
   window.longSession.select(cycle,width);
   return true;
  },{cycle,width:typed.length}))caretCorrections++;
  // Firefox can deliver keyboard.insertText as a composition; wait (untimed) until it has ended before pasting.
  const composition=devtools?null:await page.evaluate(()=>({...window.longSession.composition}));
  if(composition)compositionsStarted=composition.started;
  if(composition?.open){
   compositionWaits++;
   await page.waitForFunction(()=>!window.longSession.composition.open,undefined,{timeout:10_000});
  }
  await foreground("paste",()=>page.evaluate(text=>{
   const {editor}=window.longSession;
   const event=new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:new DataTransfer()});
   // Firefox copies the supplied DataTransfer when constructing a ClipboardEvent, so fill the event's own copy.
   event.clipboardData.setData("text/plain",text);
   if(editor.surface.dispatchEvent(event))throw Error("Paste was not consumed");
  },paste));
  counts.pastes++;
  if(expected)await probeText(expected.paste,"paste",paragraph,observations);
  await foreground("pasteUndo",()=>page.keyboard.press(undoKey));
  counts.undos++;
  if(expected)await probeText(expected.pasteUndo,"pasteUndo",paragraph,observations);
  if(extraUndo){
   await foreground("typingUndo",()=>page.keyboard.press(undoKey));
   counts.undos++;
   if(expected)await probeText(expected.typingUndo,"typingUndo",paragraph,observations);
  }
  if(probe){
   probedCycles.push(cycle+1);
   if(largeParagraph)largeProbes.push({cycle:cycle+1,operations:observations});
  }
  counts.cycles++;
  const now=performance.now();
  if(now>=nextSample&&now<deadline){
   await sample();
   // Resume the cadence from the actual observation and leave missed slots empty.
   nextSample=performance.now()+intervalMs;
   probeNextCycle=true;
  }
 }
 // Preserve the exact final state and avoid double-weighting nearby observations in the fit.
 await sample();
 if(samples.length>3&&samples.at(-1).elapsedSeconds-samples.at(-2).elapsedSeconds<sampleEverySeconds/4)samples.splice(-2,1);

 // Close the editor, drop every page reference to it, then sample once more. Wasm linear memory
 // never shrinks, so only JS heap and DOM can show a release.
 const counters=await page.evaluate(()=>{
  const {editor,errors}=window.longSession;
  editor.dispose();editor.surface?.remove?.();
  delete window.longSession;
  const memories=window.__longSessionWasmMemories;
  return {errors:errors.length,wasmMemoryBytes:memories.reduce((sum,memory)=>sum+memory.buffer.byteLength,0)};
 });
 await cdp?.send("HeapProfiler.collectGarbage");
 const closedHeap=cdp?await cdp.send("Runtime.getHeapUsage"):{usedSize:null,backingStorageSize:null};
 const closedDom=cdp?await cdp.send("Memory.getDOMCounters"):{nodes:null,documents:null};
 const afterClose={usedHeapBytes:closedHeap.usedSize,backingStorageBytes:closedHeap.backingStorageSize,
  domNodes:closedDom.nodes,documents:closedDom.documents,wasmMemoryBytes:counters.wasmMemoryBytes,errors:counters.errors};
 if(rendererRss)afterClose.rendererRss=await rendererRss.read();
 if(processTreeRss)afterClose.processTreeRss=processTreeRss.read();
 const rssBinding=rendererRss&&await rendererRss.finish([...samples,afterClose]);
 const treeBinding=processTreeRss&&processTreeRss.finish([...samples,afterClose]);

 expect(samples.every(entry=>entry.errors===0)).toBe(true);
 expect(counts.cycles).toBeGreaterThan(0);
 const report={format,formatVersion:1,browser:browser.version(),...(engine==="chrome"?{}:{engine}),platform:process.platform,arch:process.arch,
  metrics:{
   wasmMemoryBytes:"WebAssembly.Memory buffer byteLength of every exported memory, read in the page (same quantity in every engine)",
   heap:devtools?"Chrome DevTools Runtime.getHeapUsage after HeapProfiler.collectGarbage":null,
   domNodes:devtools?"Chrome DevTools Memory.getDOMCounters":null,
   pageElements:"document.getElementsByTagName('*').length in the page",
   garbageCollection:devtools?"forced through Chrome DevTools before each sample":"not forced; the engine exposes no collection control to automation",
   userAgentSpecificMemory,
   ...(rendererRss?{rendererRss:"macOS ps RSS of the Chromium renderer bound to the editor frame"}:{}),
   ...(processTreeRss?{processTreeRss:"macOS ps RSS summed over the attributed browser processes, with a per-process breakdown; shared pages count in every process"}:{}),
  },
  host:{cpu:cpus()[0]?.model??"unknown",logicalCpus:cpus().length,memoryBytes:totalmem(),osRelease:release(),osVersion:version()},
  workload:{minutes,sampleEverySeconds,history:"typing-v1, SDK default capacity",initialDocumentBytes:initialBytes,sentenceBytes:sentence.length,pasteBytes:paste.length,
   ...(writingSuggestions?{writingSuggestions}:{}),
   cycle:largeParagraph?"replace a fixed-width prefix with one browser text input, paste block, Undo paste, then Undo replacement every fourth cycle":
    "select the start of paragraph (cycle mod 64), type sentence, paste block, Undo paste; every fourth cycle also Undo the sentence",
   ...(largeParagraph?{profile:workload.name,largeParagraph}:{})},
  wasmSha256,served:await Promise.all(observed),counts,samples,afterClose,
  verifiedBehavior:{probedCycles,documentSamples:samples.length,...(largeParagraph?{largeParagraphProbes:largeProbes}:{})},
  ...(rssBinding?{rendererRss:rssBinding}:{}),...(treeBinding?{processTreeRss:treeBinding}:{}),
  ...(timing?{foregroundOperations:timing}:{}),...(largeParagraph&&!devtools?{caretCorrections}:{}),
  ...(!devtools?{compositionWaits,compositionsStarted}:{})};
 const body=JSON.stringify(report);
 const measurement=info.outputPath("measurement.json");
 writeFileSync(measurement,body,{flag:"wx",mode:0o600,flush:true});
 await info.attach(format,{contentType:"application/json",path:measurement});
 console.log(body);
});
