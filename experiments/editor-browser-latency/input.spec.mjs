import {expect,test} from "@playwright/test";
import {createHash} from "node:crypto";
import {cpus,release,totalmem,version} from "node:os";
import {verifyExactTableBudget} from "./table-budget.mjs";
import {
 documentEnvelopeDimensions,documentPropertyCount,pasteText,summarizeDocumentText,tableBoundaryDimensions,workloads,
} from "./workloads.mjs";

const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");
function percentiles(values){
 const sorted=[...values].sort((a,b)=>a-b);
 return {samples:sorted.length,p50:sorted[Math.ceil(sorted.length*.5)-1],p95:sorted[Math.ceil(sorted.length*.95)-1]};
}

test("measure installed local typing, paste and Undo through browser input",async({page,browser,baseURL},info)=>{
 const {workload,candidate}=info.config.metadata;
 const {format,sizes,samples:sampleCount,prepare,budgetMs,maxDocumentBytes}=workloads[workload];
 const envelope=workload==="document-envelope";
 const typingSpan=envelope?1:0,pasteSpan=envelope?pasteText.length:0;
 const observed=[];
 page.on("response",response=>{
  const url=new URL(response.url());
  if(response.ok()&&url.origin===new URL(baseURL).origin&&(url.pathname==="/"||/\.(?:html|js|css|wasm)$/u.test(url.pathname))){
   observed.push(response.body().then(bytes=>({path:url.pathname,sha256:sha256(bytes)})));
  }
 });
 const wasmResponse=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith(".wasm")&&response.ok());
 const started=performance.now();
 await page.goto("/");
 await expect(page.locator("#ready")).toHaveText("Ready");
 const pageReadyMs=performance.now()-started;
 const wasmSha256=sha256(await (await wasmResponse).body());
 const initial=await page.evaluate(()=>{
  const {sdk}=window,documentJson=sdk.editor.view().documentJson;
  sdk.dispose();
  return documentJson;
 });
 const rows=[];
 for(const size of sizes){
  const content=JSON.parse(initial);
  const {dimensions,...target}=prepare(content,size);
  const fixture=await page.evaluate(async ({documentJson,block,text,path,writingPanel})=>{
   const {sdk}=window;
   window.inputTiming?.panel?.dispose();window.inputTiming?.editor.dispose();document.querySelector("#writing-panel")?.remove();
   const host=document.querySelector("#editor"),errors=[];
   const start=performance.now();
   const editor=await sdk.openLocalEditor({host,history:"typing-v1",initial:{kind:"document",documentJson},onError:error=>errors.push(String(error))})
    .catch(error=>{throw Error(`Opening the input fixture at ${block}: ${error.code??error.message}`,{cause:error});});
   const openMs=performance.now()-start;
   // The vanilla writing panel reads counts and the outline from the same owner after each publication.
   let panel;
   if(writingPanel){const aside=document.createElement("aside");aside.id="writing-panel";host.after(aside);panel=sdk.mountWritingTools(aside,editor.writing(),{onError:error=>errors.push(String(error))});}
   const baseline=editor.view().documentJson;
   const selector=`[data-rich-text="${block}"]`;
   const arm=(event,expected,trusted)=>new Promise((resolve,reject)=>{
    let began;
    const begin=value=>{
     if(value.isTrusted!==trusted||event==="beforeinput"&&value.inputType!=="insertText"||event==="keydown"&&value.key.toLowerCase()!=="z")return;
     began=performance.now();
    };
    const done=()=>{clearTimeout(timer);observer.disconnect();editor.surface.removeEventListener(event,begin,true);};
    const observer=new MutationObserver(()=>{
     if(began!==undefined&&editor.surface.querySelector(selector)?.textContent===expected){
      const duration=performance.now()-began;done();resolve(duration);
     }
    });
    const timer=setTimeout(()=>{done();reject(Error(`No accepted ${event} mutation`));},3000);
    editor.surface.addEventListener(event,begin,true);
    observer.observe(editor.surface,{subtree:true,childList:true,characterData:true});
   });
   window.inputTiming={editor,panel,errors,baseline,block,text,path,arm,select:(end=0)=>{
    editor.focus();editor.execute({kind:"setSelection",selection:sdk.range(block,0,end)});
   }};
   return {baseline,openMs};
  },{documentJson:JSON.stringify(content),...target});
  if(dimensions.cells!==undefined)await expect(page.locator('#editor [data-rich-text^="probe-text-"]')).toHaveCount(dimensions.cells);
  if(workload==="table-boundary"){
   expect(dimensions).toEqual(tableBoundaryDimensions);
   expect(documentPropertyCount(JSON.parse(fixture.baseline).root)).toBe(tableBoundaryDimensions.propertyValues);
  }
  if(envelope){
   expect(dimensions).toEqual(documentEnvelopeDimensions);
   const {root}=JSON.parse(fixture.baseline);
   expect(root.children).toHaveLength(documentEnvelopeDimensions.topLevelBlocks);
   expect(summarizeDocumentText(root)).toEqual({aggregateTextBytes:dimensions.aggregateTextBytes,
    maxTextLeafBytes:dimensions.maxTextLeafBytes});
   const wrapped=await page.locator(`#editor [data-rich-text="${target.block}"]`).evaluate(block=>{
    const range=document.createRange();
    range.selectNodeContents(block);
    return new Set(Array.from(range.getClientRects(),line=>line.top)).size>1;
   });
   expect(wrapped).toBe(true);
  }
  const undoKey=process.platform==="darwin"?"Meta+z":"Control+z";
  const samples={typing:[],undoTyping:[],paste:[],undoPaste:[]};
  for(let index=0;index<=sampleCount;index++){
   await page.evaluate(span=>{
    const timing=window.inputTiming;timing.select(span);
    timing.pending=timing.arm("beforeinput","x"+timing.text.slice(span),true);
   },typingSpan);
   await page.keyboard.press("x");
   const typing=await page.evaluate(()=>window.inputTiming.pending);
   const undoTyping=await undo(page,undoKey,"x",typingSpan);
   await page.evaluate(({text,span})=>{
    const timing=window.inputTiming;timing.select(span);
    timing.pending=timing.arm("paste",text+timing.text.slice(span),false);
    const event=new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:new DataTransfer()});
    // Firefox copies the supplied DataTransfer when constructing a ClipboardEvent.
    event.clipboardData.setData("text/plain",text);
    if(timing.editor.surface.dispatchEvent(event))throw Error("Paste was not consumed");
   },{text:pasteText,span:pasteSpan});
   const pasteMs=await page.evaluate(()=>window.inputTiming.pending);
   const undoPaste=await undo(page,undoKey,pasteText,pasteSpan);
   if(index>0){samples.typing.push(typing);samples.undoTyping.push(undoTyping);samples.paste.push(pasteMs);samples.undoPaste.push(undoPaste);}
  }
  expect(await page.evaluate(()=>window.inputTiming.errors)).toEqual([]);
  if(dimensions.writingPanel){
   // After the measured edits the panel settles on the owner's current revision and shows its counts.
   await expect.poll(()=>page.evaluate(()=>{
    const {editor,panel}=window.inputTiming,{metadata,error}=panel.state();
    if(error)return `panel error: ${error}`;
    if(!metadata||metadata.revision!==editor.writing().writingState().revision)return "stale";
    const shown=Object.entries(metadata.counts).every(([field,value])=>{const cell=document.querySelector(`#writing-panel [data-writing-count="${field}"]`);return !cell||cell.textContent===value;});
    return shown&&document.querySelector("#writing-panel [data-breditor-writing]")?.getAttribute("aria-busy")==="false"?"current":"pending";
   }),{timeout:5000}).toBe("current");
  }
  if(envelope)expect(await page.evaluate(()=>{
   const {undoDepth,redoDepth}=window.inputTiming.editor.view();
   return {undoDepth,redoDepth};
  })).toEqual({undoDepth:0,redoDepth:1});
  if(maxDocumentBytes!==undefined)expect(Buffer.byteLength(fixture.baseline)).toBeLessThanOrEqual(maxDocumentBytes);
  if(budgetMs!==undefined)for(const [key,values] of Object.entries(samples))expect(percentiles(values).p95,`${key} p95 (${dimensions.writingPanel?"panel on":"panel off"})`).toBeLessThanOrEqual(budgetMs);
  rows.push({...dimensions,documentBytes:Buffer.byteLength(fixture.baseline),documentSha256:sha256(fixture.baseline),
   openMs:fixture.openMs,metrics:Object.fromEntries(Object.entries(samples).map(([key,values])=>[key,percentiles(values)]))});
 }
 if(workload==="tables"){
  await test.step("The document limit preserves the live table and its saved Redo branch",async()=>{
   const overflow=JSON.parse(initial);
   prepare(overflow,sizes.at(-1)+1);
   await verifyTableBudget(page,JSON.stringify(overflow));
  });
  await page.evaluate(()=>window.inputTiming.editor.dispose());
  await test.step("The table admits exactly 10,000 property values",()=>verifyExactTableBudget(page,initial));
 }
 const report={format,formatVersion:1,browser:browser.version(),platform:process.platform,arch:process.arch,
  ...(candidate||workload!=="paragraphs"?{engine:info.project.name}:{}),
  host:{cpu:cpus()[0]?.model??"unknown",logicalCpus:cpus().length,memoryBytes:totalmem(),osRelease:release(),osVersion:version()},
  pageReadyMs,pasteBytes:Buffer.byteLength(pasteText),wasmSha256,served:await Promise.all(observed),rows};
 const body=JSON.stringify(report);
 await info.attach("installed-input-latency",{contentType:"application/json",body});
 console.log(body);
});

async function verifyTableBudget(page,oversizedDocument){
 const proof=await page.evaluate(async ({oversizedDocument,pasteText})=>{
  const {sdk,inputTiming}=window,{editor,block,path,text}=inputTiming;
  const checkpoint=editor.checkpointJson(),documentJson=editor.view().documentJson,surface=editor.surface.innerHTML;
  const table=editor.view().tables.find(table=>table.id==="probe-grid");
  const column="over-budget-column";
  let commandCode;
  try{
   editor.execute({kind:"insertTableColumn",data:{table:table.id,before:null,column:{id:column,width:120},
    cells:table.rows.map(row=>({row,cell:{block:`extra-cell-${row}`,column,header:false,
     body:[{kind:"paragraph",block:`extra-text-${row}`,text:"",formatsJson:"[]"}]}}))}},false);
  }catch(error){commandCode=error.code;}
  const nativeUnchanged=editor.checkpointJson()===checkpoint;
  const tableUnchanged=editor.surface.innerHTML===surface;

  const host=document.createElement("div"),sentinel=document.createElement("p");
  sentinel.textContent="Original host contents";
  host.append(sentinel);
  document.body.append(host);
  const options={host,history:"typing-v1"};
  try{
   const documentCode=await sdk.openLocalEditor({...options,initial:{kind:"document",documentJson:oversizedDocument}})
    .then(owner=>{owner.dispose();return null;},error=>error.code);
   const hostUnchanged=host.firstChild===sentinel&&host.childNodes.length===1;
   const restored=await sdk.openLocalEditor({...options,initial:{kind:"typingCheckpoint",checkpointJson:checkpoint}});
   try{
    const exactReopen=restored.checkpointJson()===checkpoint;
    restored.execute({kind:"redo"},false);
    const root=JSON.parse(restored.view().documentJson).root;
    const edited=path.reduce((node,index)=>node.children[index],root);
    const exactRedo=edited.properties["breditor/block-id"]===block&&edited.children.map(child=>child.text).join("")===pasteText+text;
    restored.execute({kind:"undo"},false);
    return {documentCode,commandCode,hostUnchanged,nativeUnchanged,tableUnchanged,exactReopen,exactRedo,
     exactUndo:restored.view().documentJson===documentJson};
   }finally{restored.dispose();}
  }finally{host.remove();}
 },{oversizedDocument,pasteText});
 expect(proof).toEqual({documentCode:"breditor_rich.document_limit",commandCode:"breditor_rich.document_limit",
  hostUnchanged:true,nativeUnchanged:true,tableUnchanged:true,exactReopen:true,exactRedo:true,exactUndo:true});
}

async function undo(page,key,inserted,span){
 await page.evaluate(({inserted,span})=>{
  const timing=window.inputTiming;
  const root=JSON.parse(timing.editor.view().documentJson).root;
  const edited=timing.path.reduce((node,index)=>node?.children[index],root);
  if(edited?.properties["breditor/block-id"]!==timing.block||
   edited.children.map(child=>child.text).join("")!==inserted+timing.text.slice(span))throw Error("The observed DOM edit did not commit in the native document");
  timing.pending=timing.arm("keydown",timing.text,true);
 },{inserted,span});
 await page.keyboard.press(key);
 return page.evaluate(async()=>{
  const timing=window.inputTiming,duration=await timing.pending;
  if(timing.editor.view().documentJson!==timing.baseline)throw Error("Undo must restore the exact measured document");
  return duration;
 });
}
