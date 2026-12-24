// Live local Undo capacity and checkpoint history limits from docs/SUPPORTED_LIMITS.md#history, against the
// installed SDK consumer. Run with BREDITOR_INPUT_LATENCY_WORKLOAD=undo-capacity and this spec file.
//
// - Default capacity (100): a mounted editor reaches 100 Undo entries. Trusted keyboard Undo and Redo are timed at
//   full depth, Undo walks back to the exact original document, and the 101st edit evicts the oldest entry (a
//   documented non-refusal): Undo then walks back to the exact document after the first edit and no further.
// - Maximum capacity (10,000): an editor mounted from a capacity-10,000 checkpoint reaches 10,000 entries. Edit cost,
//   Wasm linear memory, keyboard Undo/Redo at full depth and the full Undo/Redo walk are measured; the 10,001st edit
//   evicts the oldest entry with the same exact walk; capacity 10,001 is refused with capacity_rejected.
// - Checkpoint history (1,000 entries): export and mounted restore are timed at exactly 1,000 entries, the restored
//   owner undoes back to the exact original document, and export at 1,001 entries is refused with checkpoint_read
//   and changes nothing.
// - Chromium only: retained JS heap, DOM nodes and Wasm memory after a forced garbage collection at each phase
//   boundary; past the 10,000 limit they must not grow beyond allocator noise. A renderer crash is annotated with
//   its phase.
import {expect,test} from "@playwright/test";
import {createHash} from "node:crypto";
import {cpus,loadavg,release,totalmem,version} from "node:os";
import {undoCapacityBlock,undoCapacityDimensions,undoCapacityDocument,workloads} from "./workloads.mjs";

const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");
const {format,samples:sampleCount}=workloads["undo-capacity"];
const undoKey=process.platform==="darwin"?"Meta+z":"Control+z";
const redoKey=process.platform==="darwin"?"Meta+Shift+z":"Control+Shift+z";

function percentiles(values){
 const sorted=[...values].sort((a,b)=>a-b),at=fraction=>Math.round(sorted[Math.ceil(sorted.length*fraction)-1]*100)/100;
 return {samples:sorted.length,p50:at(.5),p95:at(.95),max:at(1)};
}

test("measure installed local Undo capacity and checkpoint history at their limits",async({page,browser,baseURL},info)=>{
 const observed=[];
 page.on("response",response=>{
  const url=new URL(response.url());
  if(response.ok()&&url.origin===new URL(baseURL).origin&&(url.pathname==="/"||/\.(?:html|js|css|wasm)$/u.test(url.pathname))){
   observed.push(response.body().then(bytes=>({path:url.pathname,sha256:sha256(bytes)})));
  }
 });
 // Record every exported WebAssembly.Memory as modules instantiate, as the long-session recorder does.
 await page.addInitScript(()=>{
  const memories=window.__undoCapacityWasmMemories=[];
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
 // A renderer crash fails the run; record the phase it happened in. In Chromium, retained memory after a
 // forced garbage collection is sampled at each phase boundary, so growth at or past the limit shows in the record.
 let phase="load";
 page.on("crash",()=>{
  info.annotations.push({type:"renderer crash",description:phase});
  console.error(`Renderer crashed during phase: ${phase}`);
 });
 const cdp=["chromium","chrome"].includes(info.project.name)?await page.context().newCDPSession(page):null;
 const memory=[];
 async function memoryAt(label){
  phase=label;
  if(!cdp)return;
  await cdp.send("HeapProfiler.collectGarbage");
  const heap=await cdp.send("Runtime.getHeapUsage"),dom=await cdp.send("Memory.getDOMCounters");
  memory.push({label,jsHeapBytes:heap.usedSize+(heap.backingStorageSize??0),domNodes:dom.nodes,jsEventListeners:dom.jsEventListeners,
   wasmBytes:await page.evaluate(()=>window.undoCapacity.wasmBytes())});
 }
 const loadBefore=loadavg().map(value=>value.toFixed(2)).join(" ");
 await page.goto("/");
 await expect(page.locator("#ready")).toHaveText("Ready");
 const seed=await page.evaluate(()=>{const {sdk}=window,documentJson=sdk.editor.view().documentJson;sdk.dispose();return documentJson;});
 const fixture=undoCapacityDocument(seed);

 // Page helpers: one replaceTextRange per edit (one Undo entry each), keyboard timing to the DOM, exact checks.
 await page.evaluate(({block})=>{
  const {sdk}=window,ordinal=value=>String(value).padStart(5,"0");
  const shown=editor=>editor.surface.querySelector(`[data-rich-text="${block}"]`)?.textContent.slice(0,5);
  const wasmBytes=()=>window.__undoCapacityWasmMemories.reduce((sum,memory)=>sum+memory.buffer.byteLength,0);
  const heapBytes=()=>performance.memory?.usedJSHeapSize??null;
  const edit=(editor,value)=>editor.execute({kind:"replaceTextRange",data:{selection:sdk.range(block,0,5),text:ordinal(value)}},false);
  const textAt=editor=>{
   const root=JSON.parse(editor.view().documentJson).root,node=root.children.find(child=>child.properties["breditor/block-id"]===block);
   return node.children.map(child=>child.text).join("").slice(0,5);
  };
  // Resolve with the time from a trusted keydown (or beforeinput) to the measured paragraph showing `expected`.
  const arm=(editor,event,expected)=>new Promise((resolve,reject)=>{
   let began;
   const begin=value=>{
    if(!value.isTrusted||event==="keydown"&&value.key.toLowerCase()!=="z"||event==="beforeinput"&&value.inputType!=="insertText")return;
    began=performance.now();
   };
   const done=()=>{clearTimeout(timer);observer.disconnect();editor.surface.removeEventListener(event,begin,true);};
   const observer=new MutationObserver(()=>{
    if(began!==undefined&&shown(editor)===expected){const duration=performance.now()-began;done();resolve(duration);}
   });
   const timer=setTimeout(()=>{done();reject(Error(`No ${event} mutation showing ${expected}; shown ${shown(editor)}, depths ${editor.view().undoDepth}/${editor.view().redoDepth}`));},30_000);
   editor.surface.addEventListener(event,begin,true);
   observer.observe(editor.surface,{subtree:true,childList:true,characterData:true});
  });
  // Long command runs yield to the event loop every 50 steps, as a user's inputs would, so the page's own
  // mutation observers and rendering keep up. Without it, one synchronous run queues a MutationRecord for every
  // re-render and WebKit then spends minutes wrapping them for JavaScript after the run.
  const settle=()=>new Promise(resolve=>setTimeout(resolve,0));
  // Undo (or Redo) `count` times through execute; check the ordinal every 250 steps and time the walk, yields included.
  const walk=async(editor,kind,count,first,step)=>{
   const started=performance.now();
   for(let index=1;index<=count;index++){
    editor.execute({kind},false);
    if(index%250===0||index===count){
     const expected=ordinal(first+step*index);
     if(textAt(editor)!==expected)throw Error(`${kind} ${index}: expected ${expected}, found ${textAt(editor)}`);
    }
    if(index%50===0)await settle();
   }
   await settle();
   return performance.now()-started;
  };
  // One more Undo (or Redo) past the end of history: the outcome and whether anything changed.
  const pastEnd=(editor,kind)=>{
   const before=editor.view().documentJson;
   let outcome,code=null;
   try{outcome=editor.execute({kind},false);}catch(error){code=error.code??String(error);}
   return {outcome:typeof outcome==="string"?outcome:outcome===undefined?null:JSON.stringify(outcome),code,unchanged:editor.view().documentJson===before};
  };
  window.undoCapacity={sdk,settle,ordinal,shown,wasmBytes,heapBytes,edit,textAt,arm,walk,pastEnd,errors:[]};
 },{block:undoCapacityBlock});

 // Trusted keyboard Undo then Redo at full depth; each sample returns to the same document and depth.
 async function keyboardUndoRedo(name,top){
  const undo=[],redo=[];
  for(let index=0;index<=sampleCount;index++){
   await page.evaluate(({name,expected})=>{
    const timing=window.undoCapacity,editor=timing[name];
    editor.focus();
    timing.pending=timing.arm(editor,"keydown",expected);
   },{name,expected:String(top-1).padStart(5,"0")});
   await page.keyboard.press(undoKey);
   const undoMs=await page.evaluate(()=>window.undoCapacity.pending);
   await page.evaluate(({name,expected})=>{
    const timing=window.undoCapacity,editor=timing[name];
    timing.pending=timing.arm(editor,"keydown",expected);
   },{name,expected:String(top).padStart(5,"0")});
   await page.keyboard.press(redoKey);
   const redoMs=await page.evaluate(()=>window.undoCapacity.pending);
   if(index>0){undo.push(undoMs);redo.push(redoMs);}
  }
  return {undo:percentiles(undo),redo:percentiles(redo)};
 }

 // Trusted typing at full history: each typed letter evicts the oldest entry; keyboard Undo removes it exactly.
 async function typingAtFullHistory(name,top){
  const typing=[],undo=[];
  for(let index=0;index<=sampleCount;index++){
   await page.evaluate(({name})=>{
    const timing=window.undoCapacity,editor=timing[name];
    editor.focus();editor.execute({kind:"setSelection",selection:timing.sdk.range("undo-capacity",0,0)});
    timing.before=editor.view().documentJson;
    timing.pending=timing.arm(editor,"beforeinput","x"+timing.shown(editor).slice(0,4));
   },{name});
   await page.keyboard.press("x");
   const typingMs=await page.evaluate(()=>window.undoCapacity.pending);
   // The DOM shows the letter before the owner commits it; wait until the native document has it too.
   await expect.poll(()=>page.evaluate(({name})=>{
    const timing=window.undoCapacity,editor=timing[name];
    return {committed:timing.textAt(editor).startsWith("x"),errors:timing.errors};
   },{name}),{timeout:30_000}).toEqual({committed:true,errors:[]});
   const depth=await page.evaluate(({name,expected})=>{
    const timing=window.undoCapacity,editor=timing[name];
    timing.pending=timing.arm(editor,"keydown",expected);
    return editor.view().undoDepth;
   },{name,expected:String(top).padStart(5,"0")});
   await page.keyboard.press(undoKey);
   const undoMs=await page.evaluate(({name})=>{
    const timing=window.undoCapacity,editor=timing[name];
    return timing.pending.then(duration=>{
     if(editor.view().documentJson!==timing.before)throw Error("Keyboard Undo must restore the exact document after a typed letter");
     return duration;
    });
   },{name});
   if(index>0){typing.push(typingMs);undo.push(undoMs);}
   if(index===0)expect(depth).toBeGreaterThan(0);
  }
  return {typing:percentiles(typing),undo:percentiles(undo)};
 }

 // Default capacity: 100 entries in a mounted editor.
 const defaultCapacity=await test.step("Default capacity: 100 entries, keyboard Undo/Redo, exact walk and eviction",async()=>{
  const setup=await page.evaluate(async({documentJson,capacity})=>{
   const timing=window.undoCapacity,{sdk}=timing,host=document.querySelector("#editor");
   const started=performance.now();
   const editor=timing.defaultEditor=await sdk.openLocalEditor({host,initial:{kind:"document",documentJson},onError:error=>timing.errors.push(error?.code??String(error))});
   const openMs=performance.now()-started,original=editor.view().documentJson,edits=[];
   for(let value=1;value<=capacity;value++){
    const at=performance.now();timing.edit(editor,value);edits.push(performance.now()-at);
    if(value%50===0)await timing.settle();
    if(value===1)timing.defaultFirst=editor.view().documentJson;
   }
   timing.defaultOriginal=original;timing.defaultTop=editor.view().documentJson;
   const {historyCapacity,undoDepth,redoDepth}=editor.view();
   return {openMs,historyCapacity,undoDepth,redoDepth,edits,documentBytes:new TextEncoder().encode(original).length};
  },{documentJson:fixture.documentJson,capacity:undoCapacityDimensions.defaultCapacity});
  expect(setup).toMatchObject({historyCapacity:100,undoDepth:100,redoDepth:0});
  await memoryAt("default: 100 entries");
  const keyboard=await keyboardUndoRedo("defaultEditor",100);
  const atLimit=await page.evaluate(async()=>{
   const timing=window.undoCapacity,editor=timing.defaultEditor;
   const undoWalkMs=await timing.walk(editor,"undo",100,100,-1);
   const exactOriginal=editor.view().documentJson===timing.defaultOriginal,depths=[editor.view().undoDepth,editor.view().redoDepth];
   const beyond=timing.pastEnd(editor,"undo");
   const redoWalkMs=await timing.walk(editor,"redo",100,0,1);
   return {undoWalkMs,redoWalkMs,exactOriginal,depthsAtOriginal:depths,undoPastOriginal:beyond,
    exactTop:editor.view().documentJson===timing.defaultTop};
  });
  expect(atLimit).toMatchObject({exactOriginal:true,depthsAtOriginal:[0,100],exactTop:true});
  expect(atLimit.undoPastOriginal.unchanged).toBe(true);
  const onePast=await page.evaluate(async()=>{
   const timing=window.undoCapacity,editor=timing.defaultEditor;
   const at=performance.now();timing.edit(editor,101);const editMs=performance.now()-at;
   const top=editor.view().documentJson,afterEdit=[editor.view().undoDepth,editor.view().redoDepth];
   const undoWalkMs=await timing.walk(editor,"undo",100,101,-1);
   const exactFirstEdit=editor.view().documentJson===timing.defaultFirst,depths=[editor.view().undoDepth,editor.view().redoDepth];
   const beyond=timing.pastEnd(editor,"undo");
   const redoWalkMs=await timing.walk(editor,"redo",100,1,1);
   return {editMs,depthsAfterEdit:afterEdit,undoWalkMs,redoWalkMs,exactFirstEdit,depthsAtOldest:depths,
    undoPastOldest:beyond,exactTop:editor.view().documentJson===top};
  });
  expect(onePast).toMatchObject({depthsAfterEdit:[100,0],exactFirstEdit:true,depthsAtOldest:[0,100],exactTop:true});
  expect(onePast.undoPastOldest.unchanged).toBe(true);
  const typing=await typingAtFullHistory("defaultEditor",101);
  await memoryAt("default: after one past and typing");
  const {edits,...opened}=setup;
  return {...opened,edit:percentiles(edits),keyboardAtFullDepth:keyboard,atLimit,onePast,typingAtFullHistory:typing};
 });

 // Maximum capacity: 10,000 entries, with the 1,000-entry checkpoint history measured on the way.
 const maximumCapacity=await test.step("Maximum capacity: 10,000 entries, the 1,000-entry checkpoint, exact walks and eviction",async()=>{
  phase="maximum: building 10,000 entries";
  const setup=await page.evaluate(async({documentJson,capacity,entries})=>{
   const timing=window.undoCapacity,{sdk}=timing;
   timing.defaultEditor.dispose();
   const profile=await sdk.createLocalProfile();
   let refused=null;
   try{profile.createEditor(documentJson,String(capacity+1)).dispose();}catch(error){refused=error.code??String(error);}
   const source=profile.createEditor(documentJson,String(capacity)),seedCheckpoint=source.checkpointJson();
   source.dispose();profile.dispose();
   const host=document.querySelector("#editor"),wasmBefore=timing.wasmBytes(),heapBefore=timing.heapBytes();
   let started=performance.now();
   const editor=timing.maximumEditor=await sdk.openLocalEditor({host,initial:{kind:"checkpoint",checkpointJson:seedCheckpoint},onError:error=>timing.errors.push(error?.code??String(error))});
   const openMs=performance.now()-started,original=editor.view().documentJson;
   timing.maximumOriginal=original;
   const edits=[];
   for(let value=1;value<=entries;value++){
    const at=performance.now();timing.edit(editor,value);edits.push(performance.now()-at);
    if(value%50===0)await timing.settle();
    if(value===1)timing.maximumFirst=editor.view().documentJson;
   }
   // Export and a mounted restore at exactly 1,000 retained entries.
   started=performance.now();
   const checkpoint=editor.checkpointJson();
   const exportMs=performance.now()-started,checkpointBytes=new TextEncoder().encode(checkpoint).length;
   const restoreHost=document.createElement("main");document.body.append(restoreHost);
   let restored,checkpointAtLimit;
   started=performance.now();
   try{
    restored=await sdk.openLocalEditor({host:restoreHost,initial:{kind:"checkpoint",checkpointJson:checkpoint}});
    const restoreMs=performance.now()-started;
    const exactCheckpoint=restored.checkpointJson()===checkpoint,exactDocument=restored.view().documentJson===editor.view().documentJson;
    const restoredDepths=[restored.view().historyCapacity,restored.view().undoDepth,restored.view().redoDepth];
    const restoredUndoWalkMs=await timing.walk(restored,"undo",entries,entries,-1);
    const restoredExactOriginal=restored.view().documentJson===original;
    checkpointAtLimit={entries,exportMs,checkpointBytes,restoreMs,exactCheckpoint,exactDocument,restoredDepths,restoredUndoWalkMs,restoredExactOriginal};
   }finally{restored?.dispose();restoreHost.remove();}
   // One past: export at 1,001 entries is refused and changes nothing.
   timing.edit(editor,entries+1);
   const before=JSON.stringify(editor.view());
   let checkpointCode=null;
   try{editor.checkpointJson();}catch(error){checkpointCode=error.code??String(error);}
   const checkpointOnePast={entries:entries+1,code:checkpointCode,viewUnchanged:JSON.stringify(editor.view())===before};
   for(let value=entries+2;value<=capacity;value++){
    const at=performance.now();timing.edit(editor,value);edits.push(performance.now()-at);
    if(value%50===0)await timing.settle();
   }
   timing.maximumTop=editor.view().documentJson;
   const {historyCapacity,undoDepth,redoDepth}=editor.view();
   // Edit cost per 1,000-entry window of retained history.
   const windows=[];
   for(let first=0;first<edits.length;first+=1000)windows.push(edits.slice(first,first+1000));
   return {refusedCapacity:{capacity:capacity+1,code:refused},openMs,historyCapacity,undoDepth,redoDepth,
    wasmBytesBefore:wasmBefore,wasmBytesAtLimit:timing.wasmBytes(),heapBytesBefore:heapBefore,heapBytesAtLimit:timing.heapBytes(),
    checkpointAtLimit,checkpointOnePast,windows};
  },{documentJson:fixture.documentJson,capacity:undoCapacityDimensions.maximumCapacity,entries:undoCapacityDimensions.checkpointEntries});
  expect(setup).toMatchObject({refusedCapacity:{code:"breditor_rich.capacity_rejected"},historyCapacity:10_000,undoDepth:10_000,redoDepth:0,
   checkpointAtLimit:{exactCheckpoint:true,exactDocument:true,restoredDepths:[10_000,1_000,0],restoredExactOriginal:true},
   checkpointOnePast:{code:"breditor_rich.checkpoint_read",viewUnchanged:true}});
  await memoryAt("maximum: 10,000 entries");
  const keyboard=await keyboardUndoRedo("maximumEditor",10_000);
  phase="maximum: 10,000-step Undo and Redo walks";
  const atLimit=await page.evaluate(async()=>{
   const timing=window.undoCapacity,editor=timing.maximumEditor;
   let code=null;
   try{editor.checkpointJson();}catch(error){code=error.code??String(error);}
   const undoWalkMs=await timing.walk(editor,"undo",10_000,10_000,-1);
   const exactOriginal=editor.view().documentJson===timing.maximumOriginal,depths=[editor.view().undoDepth,editor.view().redoDepth];
   const beyond=timing.pastEnd(editor,"undo");
   const redoWalkMs=await timing.walk(editor,"redo",10_000,0,1);
   return {checkpointExportCode:code,undoWalkMs,redoWalkMs,exactOriginal,depthsAtOriginal:depths,undoPastOriginal:beyond,
    exactTop:editor.view().documentJson===timing.maximumTop,wasmBytesAfterWalks:timing.wasmBytes()};
  });
  expect(atLimit).toMatchObject({checkpointExportCode:"breditor_rich.checkpoint_read",exactOriginal:true,depthsAtOriginal:[0,10_000],exactTop:true});
  expect(atLimit.undoPastOriginal.unchanged).toBe(true);
  await memoryAt("maximum: after the 10,000-step walks");
  phase="maximum: edit 10,001 and 10,000-step walks";
  const onePast=await page.evaluate(async()=>{
   const timing=window.undoCapacity,editor=timing.maximumEditor;
   const at=performance.now();timing.edit(editor,10_001);const editMs=performance.now()-at;
   const top=editor.view().documentJson,afterEdit=[editor.view().undoDepth,editor.view().redoDepth];
   const undoWalkMs=await timing.walk(editor,"undo",10_000,10_001,-1);
   const exactFirstEdit=editor.view().documentJson===timing.maximumFirst,depths=[editor.view().undoDepth,editor.view().redoDepth];
   const beyond=timing.pastEnd(editor,"undo");
   const redoWalkMs=await timing.walk(editor,"redo",10_000,1,1);
   return {editMs,depthsAfterEdit:afterEdit,undoWalkMs,redoWalkMs,exactFirstEdit,depthsAtOldest:depths,undoPastOldest:beyond,
    exactTop:editor.view().documentJson===top,wasmBytesAfter:timing.wasmBytes(),heapBytesAfter:timing.heapBytes()};
  });
  expect(onePast).toMatchObject({depthsAfterEdit:[10_000,0],exactFirstEdit:true,depthsAtOldest:[0,10_000],exactTop:true});
  expect(onePast.undoPastOldest.unchanged).toBe(true);
  await memoryAt("maximum: after one past");
  const typing=await typingAtFullHistory("maximumEditor",10_001);
  await memoryAt("maximum: after typing at full history");
  if(cdp){
   // Retained memory is bounded at the limit: two full walks, the evicting edit and typing at full history add
   // no lasting JS heap, DOM or Wasm growth beyond allocator noise.
   const at=memory.find(entry=>entry.label==="maximum: 10,000 entries"),walked=memory.find(entry=>entry.label==="maximum: after the 10,000-step walks"),end=memory.at(-1);
   expect(end.jsHeapBytes-at.jsHeapBytes).toBeLessThan(2*1024*1024);
   expect(Math.abs(end.domNodes-at.domNodes)).toBeLessThanOrEqual(16);
   expect(end.wasmBytes-walked.wasmBytes).toBeLessThanOrEqual(1024*1024);
  }
  const {windows,...rest}=setup;
  return {...rest,edit:percentiles(windows.flat()),editByRetainedEntries:windows.map((values,index)=>({entries:`${index*1000+1}-${index*1000+values.length}`,...percentiles(values)})),
   keyboardAtFullDepth:keyboard,atLimit,onePast,typingAtFullHistory:typing};
 });
 expect(await page.evaluate(()=>{const timing=window.undoCapacity;timing.maximumEditor.dispose();return timing.errors;})).toEqual([]);
 const record={format,formatVersion:1,engine:info.project.name,browser:browser.version(),platform:process.platform,arch:process.arch,
  host:{cpu:cpus()[0]?.model??"unknown",logicalCpus:cpus().length,memoryBytes:totalmem(),osRelease:release(),osVersion:version(),
   loadAverageBeforeAndAfter:[loadBefore,loadavg().map(value=>value.toFixed(2)).join(" ")]},
  fixture:{...fixture.dimensions,documentSha256:sha256(fixture.documentJson),measuredBlock:undoCapacityBlock,
   warmupPerAction:1,samplesPerAction:sampleCount},
  served:await Promise.all(observed),defaultCapacity,maximumCapacity,retainedMemoryAfterGc:cdp?memory:null};
 const body=JSON.stringify(record);
 await info.attach("installed-undo-capacity-latency",{contentType:"application/json",body});
 console.log(body);
});
