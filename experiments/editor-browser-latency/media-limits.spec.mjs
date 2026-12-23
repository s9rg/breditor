// Image ingest limits and paste/command request limits from docs/SUPPORTED_LIMITS.md, against the installed SDK
// consumer. Each at-limit operation is accepted and timed; each one-past operation must be refused with its typed
// reason or code and leave the document, checkpoint and stored assets unchanged.
import {expect,test} from "@playwright/test";
import {createHash} from "node:crypto";
import {cpus,loadavg,release,totalmem,version} from "node:os";
import {decodeLimitCases,imageLimits,smallPngs,storeBudgetFiles} from "./media-fixtures.mjs";

const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");
const mib=1024*1024;
const end={parent:{kind:"document"},before:null};

// No Playwright trace here: the timed insertions load megabytes of image bytes, and recording a trace
// (the config's retain-on-failure) made WebKit's 100 MiB insertion about four times slower (2,144 against
// 476 ms on the same host), while Chromium and Firefox changed little. A failure still reports its assertion.
test.use({trace:"off"});

async function openFixture(page,baseURL,files){
 const observed=[];
 page.on("response",response=>{
  const url=new URL(response.url());
  if(response.ok()&&url.origin===new URL(baseURL).origin&&(url.pathname==="/"||/\.(?:html|js|css|wasm)$/u.test(url.pathname))){
   observed.push(response.body().then(bytes=>({path:url.pathname,sha256:sha256(bytes)})));
  }
 });
 // Generated fixtures are served to the page from the test process at a same-origin path; nothing is downloaded.
 await page.route("**/__limit-fixture/**",route=>{
  const name=decodeURIComponent(new URL(route.request().url()).pathname.split("/").at(-1));
  const file=files.get(name);
  return file?route.fulfill({status:200,contentType:file.metadata.mime,body:file.bytes}):route.fulfill({status:404,body:""});
 });
 await page.goto("/");
 await expect(page.locator("#ready")).toHaveText("Ready");
 expect(await page.evaluate(()=>window.sdk.assets.list())).toEqual([]);
 return observed;
}

function host(){
 return {cpu:cpus()[0]?.model??"unknown",logicalCpus:cpus().length,memoryBytes:totalmem(),osRelease:release(),osVersion:version()};
}

async function report(info,browser,observed,name,body){
 const record={format:"breditor/installed-media-request-limits",formatVersion:1,test:name,engine:info.project.name,
  browser:browser.version(),platform:process.platform,arch:process.arch,host:host(),served:await Promise.all(observed),...body};
 await info.attach(name,{contentType:"application/json",body:JSON.stringify(record)});
 console.log(JSON.stringify(record));
}

/**
 * Insert the named fixture files through LocalEditor.insertImageFiles on the page's owner. Accepted insertions
 * report the call-to-resolution time and the time until every inserted image has decoded in the editor surface;
 * refusals report the RichImageIngestError reason and code and whether the checkpoint, document and stored
 * assets are unchanged.
 */
function insertFiles(page,names){
 return page.evaluate(async names=>{
  const {sdk}=window,editor=sdk.editor;
  const files=await Promise.all(names.map(async name=>{
   const response=await fetch(`/__limit-fixture/${encodeURIComponent(name)}`);
   const blob=await response.blob();
   return new File([blob],name,{type:blob.type});
  }));
  const before={checkpoint:editor.checkpointJson(),document:editor.view().documentJson,assets:JSON.stringify(await sdk.assets.list())};
  const started=performance.now();
  try{
   const assets=await editor.insertImageFiles(sdk.assets,files,{parent:{kind:"document"},before:null});
   const insertMs=performance.now()-started;
   const selector=names.map(name=>`#editor [data-rich-image] img[alt=${JSON.stringify(name)}]`).join(",");
   for(;;){
    const images=[...document.querySelectorAll(selector)];
    if(images.length===names.length&&images.every(image=>image.complete&&image.naturalWidth>0))break;
    if(performance.now()-started>120_000)throw Error(`Inserted images did not decode: ${images.length}/${names.length}`);
    await new Promise(resolve=>requestAnimationFrame(resolve));
   }
   const decodedMs=performance.now()-started;
   const stored=(await sdk.assets.list()).reduce((sum,asset)=>sum+asset.bytes,0);
   return {accepted:true,insertMs,decodedMs,assets:assets.map(({mime,bytes,width,height})=>({mime,bytes,width,height})),storedBytes:stored};
  }catch(error){
   return {accepted:false,name:error?.name??null,reason:error?.reason??null,code:error?.code??null,
    checkpointUnchanged:editor.checkpointJson()===before.checkpoint,documentUnchanged:editor.view().documentJson===before.document,
    assetsUnchanged:JSON.stringify(await sdk.assets.list())===before.assets};
  }
 },names);
}

function expectRefused(result,reason,label){
 expect(result,label).toEqual({accepted:false,name:"RichImageIngestError",reason,code:`breditor_rich.image_ingest.${reason}`,
  checkpointUnchanged:true,documentUnchanged:true,assetsUnchanged:true});
}

test("image decode and dimension limits are admitted at the limit and refused one past",async({page,browser,baseURL},info)=>{
 const cases=decodeLimitCases(),files=new Map();
 for(const [index,{atLimit,oneOver}] of cases.entries()){
  const extension=atLimit.metadata.mime==="image/gif"?"gif":"png";
  files.set(`limit-${index}-at.${extension}`,atLimit);files.set(`limit-${index}-over.${extension}`,oneOver);
 }
 const observed=await openFixture(page,baseURL,files);
 const loadAverageBefore=loadavg();
 const rows=[];
 for(const [index,{limit,atLimit,oneOver}] of cases.entries()){
  const extension=atLimit.metadata.mime==="image/gif"?"gif":"png";
  const accepted=await insertFiles(page,[`limit-${index}-at.${extension}`]);
  expect(accepted.accepted,`${limit} at the limit`).toBe(true);
  expect(accepted.assets).toEqual([{mime:atLimit.metadata.mime,bytes:atLimit.metadata.encodedBytes,
   width:atLimit.metadata.width,height:atLimit.metadata.height}]);
  const refused=await insertFiles(page,[`limit-${index}-over.${extension}`]);
  expectRefused(refused,"dimensions",`${limit} one past`);
  const {bytes:_a,...at}=atLimit,{bytes:_b,...over}=oneOver;
  rows.push({limit,atLimit:{...at.metadata,insertMs:accepted.insertMs,decodedMs:accepted.decodedMs},oneOver:{...over.metadata,...refused}});
 }
 expect(await page.evaluate(()=>window.sdk.errors)).toEqual([]);
 await report(info,browser,observed,"image-decode-limits",{loadAverageBeforeAndAfter:[loadAverageBefore,loadavg()],limits:imageLimits,rows});
});

test("one insertion admits 16 files and the store admits exactly 100 MiB",async({page,browser,baseURL},info)=>{
 test.setTimeout(900_000);
 const small=smallPngs(17),extra=smallPngs(1,17)[0];
 const smallBytes=small.slice(0,16).reduce((sum,file)=>sum+file.bytes.length,0);
 const large=storeBudgetFiles(smallBytes);
 const files=new Map([...small.map((file,index)=>[`small-${index}.png`,file]),["extra.png",extra],
  ...large.map((file,index)=>[`store-${index}.png`,file])]);
 const observed=await openFixture(page,baseURL,files);
 const loadAverageBefore=loadavg();
 const names=count=>Array.from({length:count},(_,index)=>`small-${index}.png`);
 const sixteen=await insertFiles(page,names(16));
 expect(sixteen.accepted).toBe(true);
 expect(sixteen.storedBytes).toBe(smallBytes);
 const seventeen=await insertFiles(page,names(17));
 expectRefused(seventeen,"count","17 files in one insertion");
 const budget=await insertFiles(page,large.map((_,index)=>`store-${index}.png`));
 expect(budget.accepted).toBe(true);
 expect(budget.storedBytes).toBe(imageLimits.maxStoredBytes);
 const over=await insertFiles(page,["extra.png"]);
 expectRefused(over,"budget","one more asset after 100 MiB");
 expect(await page.evaluate(()=>window.sdk.errors)).toEqual([]);
 const summary=({assets:_,...result})=>result;
 await report(info,browser,observed,"image-insertion-store-limits",{loadAverageBeforeAndAfter:[loadAverageBefore,loadavg()],
  filesPerInsertion:{atLimit:{files:16,encodedBytes:smallBytes,...summary(sixteen)},oneOver:{files:17,...seventeen}},
  storedAssetBytes:{atLimit:{files:large.length,encodedBytes:large.map(file=>file.bytes.length),sha256:large.map(file=>file.metadata.sha256),
   ...summary(budget)},oneOver:{encodedBytes:extra.bytes.length,storedBytesBefore:budget.storedBytes,...over}}});
});

test("paste and command request limits are admitted at the limit and refused one past",async({page,browser,baseURL},info)=>{
 const observed=await openFixture(page,baseURL,new Map());
 const loadAverageBefore=loadavg();
 const result=await page.evaluate(async limits=>{
  const {sdk}=window,encoder=new TextEncoder(),bytes=value=>encoder.encode(value).byteLength;
  const original=JSON.parse(sdk.editor.view().documentJson);
  sdk.dispose();
  const clipboardOf=(kind,children,schemaSource=original)=>JSON.stringify({format:"breditor/rich-clipboard",formatVersion:1,kind,document:{
   format:"breditor/document",formatVersion:2,schema:schemaSource.schema,schemaFingerprint:schemaSource.schemaFingerprint,
   root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"breditor-clipboard"},children}}});
  const paragraph=(block,runs)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":block},children:runs});
  const run=(text,strong=false)=>({kind:"text",text,formats:strong?[{type:"breditor/strong",properties:{}}]:[]});
  const outcome=(owner,action,expectedText)=>{
   const checkpoint=owner.checkpointJson(),documentJson=owner.view().documentJson,surface=owner.surface?.innerHTML;
   const started=performance.now();
   try{
    action();
    const elapsedMs=performance.now()-started;
    return {accepted:true,elapsedMs,documentChanged:owner.view().documentJson!==documentJson,
     ...(expectedText===undefined?{}:{textInDocument:owner.view().documentJson.includes(expectedText)})};
   }catch(error){
    return {accepted:false,code:error?.code??String(error),checkpointUnchanged:owner.checkpointJson()===checkpoint,
     documentUnchanged:owner.view().documentJson===documentJson,...(surface===undefined?{}:{surfaceUnchanged:owner.surface.innerHTML===surface})};
   }
  };
  // Time an accepted DOM owner command until the pasted text is rendered in the surface.
  const rendered=async(owner,action,marker)=>{
   let observer,resolveSeen;
   const seen=new Promise(resolve=>{resolveSeen=resolve;});
   const started=performance.now();
   observer=new MutationObserver(()=>{if(owner.surface.textContent.includes(marker))resolveSeen(performance.now()-started);});
   observer.observe(owner.surface,{subtree:true,childList:true,characterData:true});
   const result=outcome(owner,action,marker);
   if(!result.accepted){observer.disconnect();return result;}
   const renderedMs=await Promise.race([seen,new Promise(resolve=>setTimeout(()=>resolve(null),30_000))]);
   observer.disconnect();
   return {...result,renderedMs};
  };
  const results={};
  const host=document.querySelector("#editor");

  // 1. One execute request: a pasteFlowClipboard command whose JSON is exactly 1 MiB, then one byte more.
  {
   const owner=await sdk.openLocalEditor({host,history:"typing-v1",initial:{kind:"document",documentJson:JSON.stringify(original)}});
   const command=(text,prefix)=>({kind:"pasteFlowClipboard",data:{clipboardJson:clipboardOf("flow",[paragraph("request-limit",[run(text)])]),
    position:{parent:{kind:"document"},before:null},allocation:{prefix,replica:"1",counter:"1",lamport:"2"}}});
   const sized=(target,prefix)=>{
    const overhead=bytes(JSON.stringify(command("",prefix)));
    const text="R"+"equest limit text. ".repeat(Math.ceil(target/19)).slice(0,target-overhead-1);
    const value=command(text,prefix);
    return {value,text,requestBytes:bytes(JSON.stringify(value)),clipboardBytes:bytes(value.data.clipboardJson)};
   };
   const at=sized(limits.command,"request-at"),over=sized(limits.command+1,"request-over");
   results.executeRequest={atLimit:{requestBytes:at.requestBytes,clipboardBytes:at.clipboardBytes,
    ...await rendered(owner,()=>owner.execute(at.value,false),at.text.slice(0,64))},
   oneOver:{requestBytes:over.requestBytes,clipboardBytes:over.clipboardBytes,...outcome(owner,()=>owner.execute(over.value,false))}};
   owner.dispose();
  }

  // 2. The general inline paste payload: 1,000 runs and 64 KiB of text at the limit; one more run or byte past it.
  {
   const owner=await sdk.openLocalEditor({host,history:"typing-v1",richLanguage:3,rangeEditing:"general-v1",
    initial:{kind:"empty",documentId:"general-inline-limit",blockId:"target"}});
   const binding=JSON.parse(owner.view().documentJson);
   const payload=(runs,textBytes)=>{
    const base=Math.floor(textBytes/runs),extra=textBytes-base*runs;
    return Array.from({length:runs},(_,index)=>run(String.fromCharCode(97+index%26).repeat(base+(index<extra?1:0)),index%2===1));
   };
   const paste=(runs,textBytes,label)=>{
    const runList=payload(runs,textBytes),clipboardJson=clipboardOf("text",[paragraph("inline-limit",runList)],binding);
    return {runs:runList.length,textBytes:runList.reduce((sum,value)=>sum+bytes(value.text),0),clipboardBytes:bytes(clipboardJson),
     action:()=>owner.execute({kind:"pasteGeneralInlineClipboard",data:{selection:sdk.range("target",0),clipboardJson,prefix:`inline-${label}`}},false)};
   };
   const describe=({action:_,...value})=>value;
   const at=paste(limits.inlineRuns,limits.inlineBytes,"at"),runsOver=paste(limits.inlineRuns+1,limits.inlineBytes,"runs"),
    bytesOver=paste(limits.inlineRuns,limits.inlineBytes+1,"bytes");
   const surfaceBefore=owner.surface.textContent.length;
   const accepted=await rendered(owner,at.action,"a".repeat(Math.floor(limits.inlineBytes/limits.inlineRuns)));
   results.generalInlinePaste={atLimit:{...describe(at),...accepted,renderedTextGrowth:owner.surface.textContent.length-surfaceBefore},
    oneMoreRun:{...describe(runsOver),...outcome(owner,runsOver.action)},oneMoreByte:{...describe(bytesOver),...outcome(owner,bytesOver.action)}};
   owner.dispose();
  }

  // 3. The rich clipboard JSON (1 MiB) and the pasteDocumentClipboard request (2 MiB), on the native document owner.
  // The installed fixture exposes no DOM document-scope owner, so these run on the headless document editor created
  // by the same installed profile; the Wasm request is the one LocalDocumentEditor.pasteDocumentClipboard sends.
  {
   const profile=await sdk.createLocalProfile();
   // The headless owner reads its document with documentJson(); present it through the same view() shape.
   // Its checkpoint and document are read after selectDocument(), so a refusal must leave both unchanged.
   const fresh=()=>{
    const core=profile.createDocumentEditor(JSON.stringify(original));
    // Whole-document paste applies to an explicit document selection.
    core.selectDocument();
    return {checkpointJson:()=>core.checkpointJson(),view:()=>({documentJson:core.documentJson()}),
     pasteDocumentClipboard:(clipboardJson,prefix)=>core.pasteDocumentClipboard(clipboardJson,prefix),dispose:()=>core.dispose()};
   };
   // A text leaf of `count` backslashes escapes to 2 bytes per character in the clipboard JSON and 4 in the request.
   const clipboardWith=(plain,escaped)=>clipboardOf("flow",[paragraph("document-paste",[run("P".repeat(plain)+"\\".repeat(escaped))])]);
   const sizedClipboard=(target,escapedShare)=>{
    const overhead=bytes(clipboardWith(0,0)),escaped=Math.floor((target-overhead)*escapedShare/2);
    const plain=target-overhead-2*escaped;
    return clipboardWith(plain,escaped);
   };
   const request=(clipboardJson,prefix)=>({clipboardJson,prefix});
   const measure=(clipboardJson,prefix)=>{
    const editor=fresh();
    try{
     const requestBytes=bytes(JSON.stringify(request(clipboardJson,prefix)));
     return {clipboardBytes:bytes(clipboardJson),requestBytes,
      ...outcome(editor,()=>editor.pasteDocumentClipboard(clipboardJson,prefix),"PPPP")};
    }finally{editor.dispose();}
   };
   // Clipboard codec budget: plain text, exactly 1 MiB of clipboard JSON, then one byte more.
   results.richClipboardJson={atLimit:measure(sizedClipboard(limits.clipboard,0),"document-paste-at"),
    oneOver:measure(sizedClipboard(limits.clipboard+1,0),"document-paste-over")};
   // Request budget: the largest admitted request carries a 1 MiB clipboard of escaped text (about 2 MiB).
   const largest=sizedClipboard(limits.clipboard,1);
   const requestFor=(target,prefix)=>{
    // Grow the escaped text until the request reaches exactly `target` bytes.
    const overhead=bytes(JSON.stringify(request(clipboardWith(0,0),prefix)));
    const escaped=Math.floor((target-overhead)/4),plain=target-overhead-4*escaped;
    return clipboardWith(plain,escaped);
   };
   results.documentClipboardRequest={largestAdmitted:measure(largest,"document-request-largest"),
    exactlyAtLimit:measure(requestFor(limits.request,"document-request-at"),"document-request-at"),
    oneOver:measure(requestFor(limits.request+1,"document-request-over"),"document-request-over")};
   profile.dispose();
  }
  return results;
 },{command:mib,clipboard:mib,request:2*mib,inlineRuns:1000,inlineBytes:64*1024});

 const {executeRequest,generalInlinePaste,richClipboardJson,documentClipboardRequest}=result;
 expect(executeRequest.atLimit).toMatchObject({requestBytes:mib,accepted:true,documentChanged:true,textInDocument:true});
 expect(executeRequest.atLimit.renderedMs).toBeGreaterThan(0);
 expect(executeRequest.oneOver).toEqual({requestBytes:mib+1,clipboardBytes:executeRequest.oneOver.clipboardBytes,accepted:false,
  code:"breditor_rich.command_limit",checkpointUnchanged:true,documentUnchanged:true,surfaceUnchanged:true});
 expect(generalInlinePaste.atLimit).toMatchObject({runs:1000,textBytes:64*1024,accepted:true,documentChanged:true});
 expect(generalInlinePaste.atLimit.renderedMs).toBeGreaterThan(0);
 for(const key of ["oneMoreRun","oneMoreByte"])expect(generalInlinePaste[key],key).toMatchObject({accepted:false,
  code:"breditor_rich.command_json",checkpointUnchanged:true,documentUnchanged:true,surfaceUnchanged:true});
 expect(richClipboardJson.atLimit).toMatchObject({clipboardBytes:mib,accepted:true,documentChanged:true,textInDocument:true});
 expect(richClipboardJson.oneOver).toMatchObject({clipboardBytes:mib+1,accepted:false,code:"breditor_rich.document_limit",
  checkpointUnchanged:true,documentUnchanged:true});
 expect(documentClipboardRequest.largestAdmitted).toMatchObject({clipboardBytes:mib,accepted:true,documentChanged:true});
 expect(documentClipboardRequest.largestAdmitted.requestBytes).toBeLessThan(2*mib);
 // The request limit is bounded by the clipboard: a 2 MiB request of escaped text carries just over 1 MiB of
 // clipboard JSON, which the 1 MiB clipboard budget refuses first; one byte more is the request budget's refusal.
 expect(documentClipboardRequest.exactlyAtLimit).toMatchObject({requestBytes:2*mib,accepted:false,code:"breditor_rich.document_limit",
  checkpointUnchanged:true,documentUnchanged:true});
 expect(documentClipboardRequest.oneOver).toMatchObject({requestBytes:2*mib+1,accepted:false,
  code:"breditor_rich.document_clipboard_request_budget",checkpointUnchanged:true,documentUnchanged:true});
 await report(info,browser,observed,"paste-command-request-limits",{loadAverageBeforeAndAfter:[loadAverageBefore,loadavg()],...result});
});
