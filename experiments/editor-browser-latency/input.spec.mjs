import {expect,test} from "@playwright/test";
import {createHash} from "node:crypto";
import {cpus,release,totalmem,version} from "node:os";
import {grayscalePng} from "./media-fixtures.mjs";
import {verifyExactTableBudget} from "./table-budget.mjs";
import {
 checkpointBoundaryDimensions,commandGroupBoundaryDimensions,documentEnvelopeDimensions,documentNodeSummary,
 documentPropertyCount,documentPropertyStringBytes,encodedDocumentBoundaryDimensions,encodedDocumentOverflow,fill,maxDepth,
 nodeBoundaryDimensions,nodeBoundaryOverflows,nodeDepthBoundaryDimensions,nodeDepthOverflow,pasteText,propertyBoundaryDimensions,
 propertyBoundaryDocuments,summarizeDocumentText,tableBoundaryDimensions,textLeafBoundaryDimensions,workloads,
 countImages,imageCountAsset,imageCountDimensions,imageNode,setMerges,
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
 // A workload in another rich language starts from that language's empty document, not the seed. Fixed
 // identities keep its bytes equal across engines.
 const {richLanguage}=workloads[workload];
 const start=richLanguage===undefined?initial:await page.evaluate(async language=>{
  const host=document.createElement("div");
  document.body.append(host);
  const editor=await window.sdk.openLocalEditor({host,history:"typing-v1",richLanguage:language,
   initial:{kind:"empty",documentId:"language-base",blockId:"language-base-paragraph"}});
  try{return editor.view().documentJson;}finally{editor.dispose();host.remove();}
 },richLanguage);
 const rows=[];
 for(const size of sizes){
  const content=JSON.parse(start);
  const {dimensions,...target}=prepare(content,size);
  const checkpoint=target.checkpoint?await buildBoundaryCheckpoint(page,content,target.block):undefined;
  // One host-resolved raster backs every added image node; the seed's own image keeps its unresolved asset.
  const raster=target.imageBoundary?{asset:imageCountAsset,base64:imageRaster.bytes.toString("base64")}:undefined;
  const fixture=await page.evaluate(async ({documentJson,block,writingPanel,richLanguage,commands,raster})=>{
   const {sdk}=window;
   window.inputTiming?.panel?.dispose();window.inputTiming?.editor.dispose();document.querySelector("#writing-panel")?.remove();
   const host=document.querySelector("#editor"),errors=[];
   let resolveAsset;
   if(raster){
    const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(raster.base64),character=>character.charCodeAt(0))],{type:"image/png"}));
    resolveAsset=binding=>Promise.resolve(binding.asset===raster.asset?url:undefined);
   }
   const start=performance.now();
   // A null document opens the boundary typing checkpoint the workload left in the page.
   const initial=documentJson===null?{kind:"typingCheckpoint",checkpointJson:window.boundaryCheckpoint}:{kind:"document",documentJson};
   const editor=await sdk.openLocalEditor({host,history:"typing-v1",...(richLanguage?{richLanguage}:{}),initial,...(resolveAsset?{resolveAsset}:{}),onError:error=>errors.push(error?.code??String(error))})
    .catch(error=>{throw Error(`Opening the input fixture at ${block}: ${error.code??error.message}`,{cause:error});});
   const openMs=performance.now()-start;
   // Editing commands reach shapes a document load cannot (the depth workload's last two blockquotes).
   const commandsStart=performance.now();
   for(const command of commands)editor.execute(command,false);
   const commandsMs=commands.length?performance.now()-commandsStart:undefined;
   // The vanilla writing panel reads counts and the outline from the same owner after each publication.
   let panel;
   if(writingPanel){const aside=document.createElement("aside");aside.id="writing-panel";host.after(aside);panel=sdk.mountWritingTools(aside,editor.writing(),{onError:error=>errors.push(String(error))});}
   const baseline=editor.view().documentJson;
   // Locate the measured paragraph in the published document: commands and checkpoints move or edit it.
   const locate=(node,path)=>{
    if(node.kind!=="element")return null;
    if(node.properties["breditor/block-id"]===block)return {path,text:node.children.map(child=>child.text??"").join("")};
    for(const [index,child] of node.children.entries()){const found=locate(child,[...path,index]);if(found)return found;}
    return null;
   };
   const {path,text}=locate(JSON.parse(baseline).root,[]);
   const selector=`[data-rich-text="${block}"]`;
   const makeGroup=blocks=>({kind:"commandGroup",data:{commands:blocks.map(target=>({kind:"replaceTextRange",
    data:{selection:sdk.range(target,0,5),text:"Fixed"}}))}});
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
   window.inputTiming={editor,panel,errors,baseline,block,text,path,arm,makeGroup,select:(end=0)=>{
    editor.focus();editor.execute({kind:"setSelection",selection:sdk.range(block,0,end)});
   }};
   const {undoDepth,redoDepth}=editor.view();
   return {baseline,openMs,commandsMs,path,text,undoDepth,redoDepth};
  },{documentJson:checkpoint?null:JSON.stringify(content),block:target.block,writingPanel:target.writingPanel,
   richLanguage,commands:target.commands??[],raster});
  Object.assign(target,{path:fixture.path,text:fixture.text});
  const checks={};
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
  if(workload==="encoded-document-boundary"){
   expect(Buffer.byteLength(fixture.baseline)).toBe(encodedDocumentBoundaryDimensions.encodedBytes);
   expect(dimensions.encodedBytes).toBe(encodedDocumentBoundaryDimensions.encodedBytes);
   refusals[`${encodedDocumentBoundaryDimensions.encodedBytes+1}-byte encoded document`]=encodedDocumentOverflow(fixture.baseline);
  }
  if(workload==="node-depth-boundary"){
   expect(maxDepth(content.root)).toBe(nodeDepthBoundaryDimensions.loadedTextDepth);
   expect(maxDepth(JSON.parse(fixture.baseline).root)).toBe(nodeDepthBoundaryDimensions.nodeDepth);
   expect(fixture.path).toHaveLength(nodeDepthBoundaryDimensions.nodeDepth-1);
   Object.assign(dimensions,{nodeDepth:maxDepth(JSON.parse(fixture.baseline).root),wrapCommandsMs:fixture.commandsMs});
  }
  if(workload==="property-boundary"){
   const {root}=JSON.parse(fixture.baseline);
   expect(documentPropertyStringBytes(root)).toBe(propertyBoundaryDimensions.propertyStringBytes);
   const documents=propertyBoundaryDocuments(fixture.baseline,initial);
   for(const [name,documentJson] of Object.entries(documents.limit))refusals[name]=documentJson;
   for(const [name,documentJson] of Object.entries(documents.schema))refusals[name]={documentJson,code:"breditor_rich.document_rejected"};
  }
  if(workload==="checkpoint-boundary"){
   expect(checkpoint.bytes).toBe(checkpointBoundaryDimensions.checkpointBytes);
   expect(fixture.undoDepth).toBe(checkpointBoundaryDimensions.historyEntries);
   Object.assign(dimensions,{checkpointBytes:checkpoint.bytes,baseDocumentBytes:Buffer.byteLength(checkpoint.baseDocument),
    restoredUndoDepth:fixture.undoDepth,firstExportBytes:checkpoint.firstBytes});
   refusals[`${checkpointBoundaryDimensions.checkpointBytes+1}-byte typing checkpoint`]={checkpointPlusOne:true,code:"breditor_rich.checkpoint_rejected"};
  }
  const undoKey=process.platform==="darwin"?"Meta+z":"Control+z";
  const samples=target.blocks?{group:[],undoGroup:[]}:{typing:[],undoTyping:[],paste:[],undoPaste:[]};
  if(target.blocks)for(let index=0;index<=sampleCount;index++){
   const {group,undoGroup}=await measureCommandGroup(page,undoKey,target.blocks);
   if(index>0){samples.group.push(group);samples.undoGroup.push(undoGroup);}
  }
  else for(let index=0;index<=sampleCount;index++){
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
  })).toEqual({undoDepth:fixture.undoDepth,redoDepth:1});
  if(workload==="node-depth-boundary")checks.depth=await test.step("A third blockquote is refused and the saved forms reopen",
   ()=>verifyDepthBoundary(page,target.overflowCommand,JSON.stringify(nodeDepthOverflow(content))));
  if(workload==="checkpoint-boundary")checks.checkpoint=await test.step("Undo walks the restored history back to the base document",
   ()=>verifyCheckpointHistory(page,checkpoint.baseDocument,fixture.undoDepth));
  if(target.blocks)checks.commandGroup=await test.step("A 65-step group is refused and changes nothing",
   ()=>verifyCommandGroupOverflow(page,target.blocks));
  if(workload==="encoded-document-boundary")checks.growth=await test.step("Typing one more byte at the encoded limit",
   ()=>observeEncodedGrowth(page,undoKey,encodedDocumentBoundaryDimensions.encodedBytes));
  rows.push({...dimensions,documentBytes:Buffer.byteLength(fixture.baseline),documentSha256:sha256(fixture.baseline),
   openMs:fixture.openMs,metrics:Object.fromEntries(Object.entries(samples).map(([key,values])=>[key,percentiles(values)])),
   ...(Object.keys(checks).length?{boundaryChecks:checks}:{})});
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

/** Each entry is a document JSON string, or {documentJson|checkpointPlusOne, code} with its expected code. */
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
 const entries=Object.fromEntries(Object.entries(documents).map(([name,value])=>[name,typeof value==="string"?{documentJson:value}:value]));
 const results=await page.evaluate(async entries=>{
  const {sdk}=window,results={};
  for(const [name,{documentJson,checkpointPlusOne}] of Object.entries(entries)){
   let initial={kind:"document",documentJson},bytes;
   if(checkpointPlusOne){
    // One more letter inside a filler run of the exact 16 MiB checkpoint the workload restored.
    const exact=window.boundaryCheckpoint,at=exact.indexOf("xxxxxxxxxx");
    if(at<0)throw Error("No filler run in the boundary checkpoint");
    initial={kind:"typingCheckpoint",checkpointJson:exact.slice(0,at)+"x"+exact.slice(at)};
    bytes=new TextEncoder().encode(initial.checkpointJson).length;
   }
   const host=document.createElement("div"),sentinel=document.createElement("p");
   sentinel.textContent="Original host contents";
   host.append(sentinel);
   document.body.append(host);
   try{
    const code=await sdk.openLocalEditor({host,history:"typing-v1",initial})
     .then(owner=>{owner.dispose();return null;},error=>error.code??String(error));
    results[name]={code,hostUnchanged:host.firstChild===sentinel&&host.childNodes.length===1,...(bytes?{bytes}:{})};
   }finally{host.remove();}
  }
  return results;
 },entries);
 for(const [name,{code,hostUnchanged}] of Object.entries(results)){
  expect(code,name).toBe(entries[name].code??(name.includes("table")?"breditor_rich.table_limit":"breditor_rich.document_limit"));
  expect(hostUnchanged,name).toBe(true);
 }
 return results;
}

/**
 * Build a typing checkpoint of exactly 16 MiB: open the base document, make eight same-length edits in
 * the measured paragraph, export, then grow untouched filler runs by the shortfall and export again.
 */
async function buildBoundaryCheckpoint(page,content,block){
 const exportCheckpoint=documentJson=>page.evaluate(async ({documentJson,block,entries})=>{
  const {sdk}=window,host=document.createElement("div");
  document.body.append(host);
  try{
   const editor=await sdk.openLocalEditor({host,history:"typing-v1",initial:{kind:"document",documentJson}});
   try{
    for(let index=0;index<entries;index++){
     editor.execute({kind:"replaceTextRange",data:{selection:sdk.range(block,index*13,index*13+7),text:"Revised"}},false);
    }
    window.boundaryCheckpoint=editor.checkpointJson();
    return new TextEncoder().encode(window.boundaryCheckpoint).length;
   }finally{editor.dispose();}
  }finally{host.remove();}
 },{documentJson,block,entries:checkpointBoundaryDimensions.historyEntries});
 const firstBytes=await exportCheckpoint(JSON.stringify(content));
 const filler=content.root.children.filter(child=>/^checkpoint-\d+$/u.test(child.properties["breditor/block-id"]??"")).reverse();
 fill(filler,checkpointBoundaryDimensions.checkpointBytes-firstBytes);
 const baseDocument=JSON.stringify(content);
 const bytes=await exportCheckpoint(baseDocument);
 return {firstBytes,bytes,baseDocument};
}

/** Time one 64-step group (first word of 64 paragraphs) to its DOM, then its keyboard Undo. */
async function measureCommandGroup(page,undoKey,blocks){
 const watch=(event,word)=>page.evaluate(({event,word,blocks})=>{
  const {editor}=window.inputTiming;
  window.inputTiming.pending=new Promise((resolve,reject)=>{
   let began;
   const begin=value=>{if(value.isTrusted&&value.key.toLowerCase()==="z")began=performance.now();};
   const done=()=>{clearTimeout(timer);observer.disconnect();editor.surface.removeEventListener("keydown",begin,true);};
   const settled=()=>blocks.every(block=>editor.surface.querySelector(`[data-rich-text="${block}"]`)?.textContent.startsWith(word));
   const observer=new MutationObserver(()=>{
    if(began!==undefined&&settled()){const duration=performance.now()-began;done();resolve(duration);}
   });
   const timer=setTimeout(()=>{done();reject(Error(`No settled ${event} mutation`));},5000);
   if(event==="keydown")editor.surface.addEventListener("keydown",begin,true);
   observer.observe(editor.surface,{subtree:true,childList:true,characterData:true});
   window.inputTiming.begin=()=>{began=performance.now();};
  });
 },{event,word,blocks});
 await watch("execute","Fixed");
 await page.evaluate(blocks=>{
  const {editor,begin}=window.inputTiming;
  begin();
  editor.execute(window.inputTiming.group??=window.inputTiming.makeGroup(blocks),false);
 },blocks);
 const group=await page.evaluate(()=>window.inputTiming.pending);
 await page.evaluate(()=>{const {editor,block}=window.inputTiming;editor.focus();editor.execute({kind:"setSelection",selection:window.sdk.range(block,0,0)});});
 await watch("keydown","Mixed");
 await page.keyboard.press(undoKey);
 const undoGroup=await page.evaluate(async()=>{
  const timing=window.inputTiming,duration=await timing.pending;
  if(timing.editor.view().documentJson!==timing.baseline)throw Error("Undo must restore the exact document before the group");
  return duration;
 });
 return {group,undoGroup};
}

async function verifyCommandGroupOverflow(page,blocks){
 const proof=await page.evaluate(blocks=>{
  const {editor,makeGroup}=window.inputTiming;
  const checkpoint=editor.checkpointJson(),surface=editor.surface.innerHTML,{undoDepth}=editor.view();
  const group=makeGroup([...blocks,"input-latency-64"]);
  let code=null;
  try{editor.execute(group,false);}catch(error){code=error.code??String(error);}
  return {steps:group.data.commands.length,code,nativeUnchanged:editor.checkpointJson()===checkpoint,
   surfaceUnchanged:editor.surface.innerHTML===surface,undoDepthUnchanged:editor.view().undoDepth===undoDepth};
 },blocks);
 expect(proof).toEqual({steps:commandGroupBoundaryDimensions.steps+1,code:"breditor_rich.command_group",
  nativeUnchanged:true,surfaceUnchanged:true,undoDepthUnchanged:true});
 return proof;
}

/**
 * A third wrap would put text at depth 65: it must be refused and change nothing. The depth-64 document
 * is then saved both ways and reopens exactly; a document with text at depth 65 is refused with the
 * typed document limit.
 */
async function verifyDepthBoundary(page,overflowCommand,overflowDocument){
 const proof=await page.evaluate(async ({overflowCommand,overflowDocument})=>{
  const {sdk,inputTiming:{editor}}=window;
  const checkpoint=editor.checkpointJson(),documentJson=editor.view().documentJson,surface=editor.surface.innerHTML;
  let wrapCode=null;
  try{editor.execute(overflowCommand,false);}catch(error){wrapCode=error.code??String(error);}
  const unchanged=editor.checkpointJson()===checkpoint&&editor.surface.innerHTML===surface;
  const host=document.createElement("div");
  document.body.append(host);
  const open=initial=>sdk.openLocalEditor({host,history:"typing-v1",richLanguage:2,initial})
   .then(owner=>{const exact=owner.view().documentJson===documentJson;owner.dispose();return exact?"exact":"different";},error=>error.code??String(error));
  try{
   return {wrapCode,unchanged,
    checkpointReopen:await open({kind:"typingCheckpoint",checkpointJson:checkpoint}),
    documentJsonReopen:await open({kind:"document",documentJson}),
    depth65DocumentLoad:await open({kind:"document",documentJson:overflowDocument})};
  }finally{host.remove();}
 },{overflowCommand,overflowDocument});
 expect({wrapCode:proof.wrapCode,unchanged:proof.unchanged,checkpointReopen:proof.checkpointReopen})
  .toEqual({wrapCode:"breditor_rich.document_limit",unchanged:true,checkpointReopen:"exact"});
 expect({documentJsonReopen:proof.documentJsonReopen,depth65DocumentLoad:proof.depth65DocumentLoad})
  .toEqual({documentJsonReopen:"exact",depth65DocumentLoad:"breditor_rich.document_limit"});
 return proof;
}

/** Undo every restored entry back to the base document, then Redo back to the restored document. */
async function verifyCheckpointHistory(page,baseDocument,entries){
 const proof=await page.evaluate(({baseDocument,entries})=>{
  const {editor,baseline}=window.inputTiming;
  for(let index=0;index<entries;index++)editor.execute({kind:"undo"},false);
  const atBase=editor.view().documentJson===baseDocument;
  for(let index=0;index<entries;index++)editor.execute({kind:"redo"},false);
  const {undoDepth,documentJson}=editor.view();
  return {atBase,backAtRestored:documentJson===baseline,undoDepth};
 },{baseDocument,entries});
 expect(proof).toEqual({atBase:true,backAtRestored:true,undoDepth:entries});
 return proof;
}

/**
 * Type one more character into the document at exactly 16 MiB. The keystroke is refused with the typed
 * document limit and changes nothing; the view, keyboard Undo and a later command keep working.
 */
async function observeEncodedGrowth(page,undoKey,encodedBytes){
 await page.evaluate(()=>{const timing=window.inputTiming;timing.errors.length=0;timing.select(0);});
 await page.keyboard.press("y");
 await page.waitForTimeout(1000);
 const afterTyping=await inspectEditor(page);
 await page.keyboard.press(undoKey);
 await page.waitForTimeout(1000);
 const afterUndo=await inspectEditor(page);
 const afterCommand=await page.evaluate(()=>{
  const {editor,block}=window.inputTiming;
  try{editor.execute({kind:"replaceTextRange",data:{selection:window.sdk.range(block,0,1),text:"Z"}},false);return "admitted";}
  catch(error){return error.code??String(error);}
 });
 const limit=["breditor_rich.document_limit"];
 expect(afterTyping).toEqual({errors:limit,viewBytes:encodedBytes,undoDepth:afterTyping.undoDepth,surface:"unchanged"});
 expect({errors:afterUndo.errors,viewCode:afterUndo.viewCode,viewBytes:afterUndo.viewBytes,undoDepth:afterUndo.undoDepth})
  .toEqual({errors:limit,viewCode:undefined,viewBytes:encodedBytes,undoDepth:Math.max(0,afterTyping.undoDepth-1)});
 expect(afterCommand).toBe("admitted");
 return {afterTyping,afterUndo,afterCommand};
}

function inspectEditor(page){
 return page.evaluate(()=>{
  const {editor,errors,block,text}=window.inputTiming,result={errors:[...new Set(errors)]};
  try{const view=editor.view();result.viewBytes=new TextEncoder().encode(view.documentJson).length;result.undoDepth=view.undoDepth;}
  catch(error){result.viewCode=error.code??String(error);}
  const shown=editor.surface.querySelector(`[data-rich-text="${block}"]`)?.textContent;
  result.surface=shown===text?"unchanged":shown==="y"+text?"shows the typed character":"other";
  return result;
 });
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
