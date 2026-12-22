import {expect,test} from "@playwright/test";
import {createHash} from "node:crypto";
import {cpus,release,totalmem,version} from "node:os";
import {grayscalePng} from "./media-fixtures.mjs";
import {verifyExactTableBudget} from "./table-budget.mjs";
import {
 countImages,documentEnvelopeDimensions,documentNodeSummary,documentPropertyCount,imageCountAsset,imageCountDimensions,imageNode,
 nodeBoundaryDimensions,nodeBoundaryOverflows,pasteText,setMerges,summarizeDocumentText,tableBoundaryDimensions,
 textLeafBoundaryDimensions,workloads,
} from "./workloads.mjs";

const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");
function percentiles(values){
 const sorted=[...values].sort((a,b)=>a-b);
 return {samples:sorted.length,p50:sorted[Math.ceil(sorted.length*.5)-1],p95:sorted[Math.ceil(sorted.length*.95)-1]};
}

test("measure installed local typing, paste and Undo through browser input",async({page,browser,baseURL},info)=>{
 const {workload,candidate}=info.config.metadata;
 const {format,sizes,samples:sampleCount,prepare,budgetMs,maxDocumentBytes,lengthPreserving}=workloads[workload];
 const envelope=workload==="document-envelope";
 const typingSpan=envelope||lengthPreserving?1:0,pasteSpan=envelope||lengthPreserving?pasteText.length:0;
 const refusals={};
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
  // One host-resolved raster backs every added image node; the seed's own image keeps its unresolved asset.
  const raster=target.imageBoundary?{asset:imageCountAsset,base64:imageRaster.bytes.toString("base64")}:undefined;
  const fixture=await page.evaluate(async ({documentJson,block,text,path,writingPanel,raster})=>{
   const {sdk}=window;
   window.inputTiming?.panel?.dispose();window.inputTiming?.editor.dispose();document.querySelector("#writing-panel")?.remove();
   const host=document.querySelector("#editor"),errors=[];
   let resolveAsset;
   if(raster){
    const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(raster.base64),character=>character.charCodeAt(0))],{type:"image/png"}));
    resolveAsset=binding=>Promise.resolve(binding.asset===raster.asset?url:undefined);
   }
   const start=performance.now();
   const editor=await sdk.openLocalEditor({host,history:"typing-v1",initial:{kind:"document",documentJson},...(resolveAsset?{resolveAsset}:{}),onError:error=>errors.push(String(error))})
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
  },{documentJson:JSON.stringify(content),...target,raster});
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
  if(workload==="text-leaf-boundary"){
   const {root}=JSON.parse(fixture.baseline);
   expect(summarizeDocumentText(root).maxTextLeafBytes).toBe(textLeafBoundaryDimensions.textLeafBytes);
   const over=JSON.parse(fixture.baseline),leaf=target.path.reduce((node,index)=>node.children[index],over.root).children[0];
   leaf.text+="x";
   refusals[`${dimensions.textLeafBytes+1}-byte text leaf`]=JSON.stringify(over);
  }
  if(workload==="node-boundary"){
   const {root}=JSON.parse(fixture.baseline);
   expect(documentNodeSummary(root)).toEqual(nodeBoundaryDimensions);
   const over=nodeBoundaryOverflows(fixture.baseline);
   refusals[`${nodeBoundaryDimensions.nodes+1} nodes`]=over.nodes;
   refusals[`${nodeBoundaryDimensions.maxChildrenPerElement+1} children of one element`]=over.children;
  }
  if(target.mergeBoundary){
   const grid=JSON.parse(fixture.baseline).root.children.find(block=>block.properties["breditor/table-id"]==="probe-grid");
   expect([grid.properties["breditor/merges"].length,grid.properties["breditor/retracted-merges"].length])
    .toEqual([dimensions.mergeRecords,dimensions.retractedMerges]);
   expect(dimensions.propertyValues).toBeLessThanOrEqual(10_000);
   // The active merge renders as one cell spanning both header columns.
   const span=await page.locator('#editor [data-rich-text="probe-text-0-0"]').evaluate(cell=>cell.closest("td,th")?.colSpan??null);
   dimensions.renderedFirstCellColumnSpan=span;
   expect(span).toBe(dimensions.activeMerges?2:1);
   const over=JSON.parse(initial),records=dimensions.mergeRecords+1;
   prepare(over,size);
   setMerges(over,records,dimensions.retractedMerges+1);
   refusals[`${records} table merge records with ${dimensions.retractedMerges+1} retractions`]=JSON.stringify(over);
  }
  if(target.imageBoundary){
   const {root}=JSON.parse(fixture.baseline);
   expect(countImages(root)).toBe(imageCountDimensions.images);
   const figures=page.locator("#editor [data-rich-image]");
   await expect(figures).toHaveCount(imageCountDimensions.images);
   await expect.poll(()=>page.locator("#editor [data-rich-image] img").evaluateAll(images=>
    images.filter(image=>image.complete&&image.naturalWidth>0).length),{timeout:60_000}).toBe(dimensions.hostResolvedImages);
   dimensions.renderedImageFigures=imageCountDimensions.images;
   dimensions.decodedImages=dimensions.hostResolvedImages;
  }
  if(workload==="table-shape-boundary"){
   const over=JSON.parse(initial);
   const wider=size.columns>size.rows;
   prepare(over,wider?{rows:size.rows,columns:size.columns+1}:{rows:size.rows+1,columns:size.columns});
   expect(documentPropertyCount(over.root)).toBeLessThanOrEqual(10_000);
   refusals[wider?`${size.columns+1} table columns`:`${size.rows+1} table rows`]=JSON.stringify(over);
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
  if(lengthPreserving)expect(await page.evaluate(()=>{
   const {undoDepth,redoDepth}=window.inputTiming.editor.view();
   return {undoDepth,redoDepth};
  })).toEqual({undoDepth:0,redoDepth:1});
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
 let growthRefusals;
 if(workload==="table-merge-boundary"){
  growthRefusals=await test.step("A merge past the record limit is refused and leaves the live table and history unchanged",
   ()=>verifyMergeCommandRefusal(page));
 }
 if(workload==="image-count-boundary"){
  growthRefusals=await test.step("Image growth past 1,024 is refused, and a saved 1,025-image document still opens",
   ()=>verifyImageGrowthRefusals(page,imageRaster));
 }
 let limitRefusals;
 if(Object.keys(refusals).length){
  await page.evaluate(()=>window.inputTiming.editor.dispose());
  limitRefusals=await test.step("Each one-past document is refused with a typed limit and leaves the host intact",
   ()=>verifyLimitRefusals(page,refusals));
 }
 const report={format,formatVersion:1,browser:browser.version(),platform:process.platform,arch:process.arch,
  ...(candidate||workload!=="paragraphs"?{engine:info.project.name}:{}),
  host:{cpu:cpus()[0]?.model??"unknown",logicalCpus:cpus().length,memoryBytes:totalmem(),osRelease:release(),osVersion:version()},
  pageReadyMs,pasteBytes:Buffer.byteLength(pasteText),wasmSha256,served:await Promise.all(observed),rows,
  ...(limitRefusals?{limitRefusals}:{}),...(growthRefusals?{growthRefusals}:{})};
 const body=JSON.stringify(report);
 await info.attach("installed-input-latency",{contentType:"application/json",body});
 console.log(body);
});

// A small RGB-like grayscale raster that every engine decodes.
const imageRaster=grayscalePng(96,64,row=>(row*4)%256);

async function verifyMergeCommandRefusal(page){
 const result=await page.evaluate(()=>{
  const {editor}=window.inputTiming;
  const cell=row=>({table:"probe-grid",row:"probe-row-1",column:`probe-col-${row}`});
  editor.execute({kind:"setSelection",selection:{kind:"grid",anchor:cell(0),focus:cell(1)}});
  const checkpoint=editor.checkpointJson(),surface=editor.surface.innerHTML;
  let code=null;
  try{editor.execute({kind:"mergeTableCells",data:{merge:"merge-overflow",replica:"1",counter:"9000",lamport:"9001"}},false);}
  catch(error){code=error.code??String(error);}
  return {code,checkpointUnchanged:editor.checkpointJson()===checkpoint,surfaceUnchanged:editor.surface.innerHTML===surface};
 });
 expect(result).toEqual({code:"breditor_rich.table_limit",checkpointUnchanged:true,surfaceUnchanged:true});
 return {"mergeTableCells at 256 merge records":result};
}

async function verifyImageGrowthRefusals(page,raster){
 const results=await page.evaluate(async ({asset,next})=>{
  const {sdk,inputTiming:{editor}}=window,results={};
  const document=JSON.parse(editor.view().documentJson);
  const unchanged=action=>{
   const checkpoint=editor.checkpointJson(),surface=editor.surface.innerHTML;
   let code=null;
   try{action();}catch(error){code=error.code??String(error);}
   return {code,checkpointUnchanged:editor.checkpointJson()===checkpoint,surfaceUnchanged:editor.surface.innerHTML===surface};
  };
  results["insertImage at 1,024 images"]=unchanged(()=>editor.execute({kind:"insertImage",data:{position:{parent:{kind:"document"},before:null},
   image:{block:"image-count-extra",image:"image-count-extra-image",asset,generation:"image-count-extra-generation",
    alt:{kind:"decorative"},size:null,caption:null}}},false));
  const clipboardJson=JSON.stringify({format:"breditor/rich-clipboard",formatVersion:1,kind:"flow",document:{
   format:document.format,formatVersion:document.formatVersion,schema:document.schema,schemaFingerprint:document.schemaFingerprint,
   root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"breditor-clipboard"},children:[next]}}});
  results["pasteFlowClipboard of one image at 1,024 images"]=unchanged(()=>editor.execute({kind:"pasteFlowClipboard",data:{clipboardJson,
   position:{parent:{kind:"document"},before:null},allocation:{prefix:"image-count-paste",replica:"1",counter:"1",lamport:"2"}}},false));
  // Load never refuses a saved document for its image count.
  document.root.children.push(next);
  const host=window.document.createElement("div");window.document.body.append(host);
  try{
   const owner=await sdk.openLocalEditor({host,history:"typing-v1",initial:{kind:"document",documentJson:JSON.stringify(document)}});
   try{
    const images=JSON.parse(owner.view().documentJson).root.children.filter(block=>block.type==="breditor/image").length;
    results["open a saved 1,025-image document"]={opened:true,topLevelImages:images,renderedFigures:host.querySelectorAll("[data-rich-image]").length};
   }finally{owner.dispose();}
  }finally{host.remove();}
  return results;
 },{asset:imageCountAsset,next:imageNode(imageCountDimensions.images,imageCountAsset)});
 const growth=Object.entries(results).filter(([name])=>!name.startsWith("open"));
 for(const [name,result] of growth)expect(result,name).toEqual({code:"breditor_rich.image_limit",checkpointUnchanged:true,surfaceUnchanged:true});
 expect(results["open a saved 1,025-image document"]).toEqual({opened:true,topLevelImages:imageCountDimensions.images,
  renderedFigures:imageCountDimensions.images+1});
 return {...results,rasterSha256:raster.metadata.sha256};
}

async function verifyLimitRefusals(page,documents){
 const results=await page.evaluate(async documents=>{
  const {sdk}=window,results={};
  for(const [name,documentJson] of Object.entries(documents)){
   const host=document.createElement("div"),sentinel=document.createElement("p");
   sentinel.textContent="Original host contents";
   host.append(sentinel);
   document.body.append(host);
   try{
    const code=await sdk.openLocalEditor({host,history:"typing-v1",initial:{kind:"document",documentJson}})
     .then(owner=>{owner.dispose();return null;},error=>error.code??String(error));
    results[name]={code,hostUnchanged:host.firstChild===sentinel&&host.childNodes.length===1};
   }finally{host.remove();}
  }
  return results;
 },documents);
 for(const [name,{code,hostUnchanged}] of Object.entries(results)){
  expect(code,name).toBe(name.includes("table")?"breditor_rich.table_limit":"breditor_rich.document_limit");
  expect(hostUnchanged,name).toBe(true);
 }
 return results;
}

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
