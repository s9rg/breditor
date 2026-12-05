import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {once} from "node:events";
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,statSync,symlinkSync,writeFileSync} from "node:fs";
import {arch,cpus,platform,release,tmpdir,totalmem} from "node:os";
import {basename,dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {parseArgs} from "node:util";
import {chromium,firefox,webkit} from "playwright";
import {build,version as vite} from "vite";
import {installedEditorArchivePaths,verifyInstalledEditorArchives} from "../../scripts/candidate-release/installed-editor-archives.mjs";
import {sourceEvidence} from "../../scripts/candidate-release/evidence.mjs";
import {summarizeDocumentText,workloads} from "../editor-browser-latency/workloads.mjs";
import {createEditorBrowserServer,readEditorBrowserResources} from "../editor-browser/serve.mjs";

const {positionals,values}=parseArgs({allowPositionals:true,options:{engine:{type:"string",default:"chromium"}}});
assert.equal(positionals.length,3,"Usage: node record.mjs <exact-package-receipt.json> <installed-parse5-directory> <new-report.json> [--engine chromium|firefox|webkit]");
const engines={
 chromium:{launcher:chromium,name:"Playwright Chromium"},
 firefox:{launcher:firefox,name:"Playwright Firefox"},
 webkit:{launcher:webkit,name:"Playwright WebKit"},
};
assert.ok(Object.hasOwn(engines,values.engine),"Expected --engine chromium, firefox or webkit");
const engine=engines[values.engine];
const [receiptPath,parse5Path,destination]=positionals;
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const json=path=>JSON.parse(readFileSync(path,"utf8"));
const repo=fileURLToPath(new URL("../../",import.meta.url));
const checkout=sourceEvidence(repo);
assert.ok(checkout.commit&&!checkout.dirty,"Run from a clean measurement revision");
assert.ok(statSync(dirname(resolve(destination))).isDirectory(),"Create the report directory first");
const pin=json(receiptPath);
assert.equal(pin.format,"breditor/exact-materialized-installed-archives");
assert.equal(pin.source.dirty,false);
const archives=new Map(installedEditorArchivePaths.map((path,index)=>{
 const entry=pin.archives[index];
 assert.equal(basename(entry.filename),entry.filename);
 return [path,{entry,bytes:readFileSync(resolve(dirname(receiptPath),entry.filename))}];
}));
verifyInstalledEditorArchives({archiveEvidence:pin.archives},path=>archives.get(path).bytes);

const scratch=mkdtempSync(join(realpathSync(tmpdir()),"breditor-writing-panel-"));
const consumer=join(scratch,"consumer");
const modules=join(consumer,"node_modules","@breditor");
const order=[false,true,true,false],cycles=5;
const inputs=["fixture.html","fixture.mjs","record.mjs","../editor-browser-latency/workloads.mjs","../editor-browser/serve.mjs"];
let server,browser;
try{
 mkdirSync(modules,{recursive:true});
 for(const {entry:{name,version,filename},bytes} of archives.values()){
  const packed=join(scratch,filename),installed=join(modules,name.split("/").at(-1));
  writeFileSync(packed,bytes,{flag:"wx"});
  mkdirSync(installed);
  execFileSync("tar",["-xzf",packed,"-C",installed,"--strip-components=1"],{timeout:10000});
  const metadata=json(join(installed,"package.json"));
  assert.equal(metadata.name,name);
  assert.equal(metadata.version,version);
 }
 const parse5=json(join(resolve(parse5Path),"package.json"));
 assert.equal(parse5.name,"parse5");
 assert.equal(parse5.version,json(join(modules,"browser","package.json")).dependencies.parse5);
 symlinkSync(resolve(parse5Path),join(consumer,"node_modules","parse5"));
 for(const file of inputs.slice(0,2))copyFileSync(new URL(file,import.meta.url),join(consumer,file));
 const packaged=new Set();
 await build({
  root:consumer,configFile:false,logLevel:"warn",appType:"mpa",
  build:{target:"es2022",modulePreload:{polyfill:false},rolldownOptions:{
   input:join(consumer,"fixture.html"),preserveEntrySignatures:"strict",output:{strictExecutionOrder:true},
  }},
  plugins:[{name:"record-installed-inputs",generateBundle(){
   for(const id of this.getModuleIds())if(id.includes("/node_modules/@breditor/"))packaged.add(id);
  }}],
 });
 assert.ok([...packaged].some(id=>id.startsWith(join(modules,"editor")+"/")));
 assert.ok([...packaged].every(id=>id.startsWith(modules+"/")));
 const resources=readEditorBrowserResources(consumer);
 const assets=Object.fromEntries([...resources].map(([path,[,bytes]])=>[path,{bytes:bytes.length,sha256:hash(bytes)}]));
 const wasm=Object.entries(assets).filter(([path])=>path.endsWith(".wasm"));
 assert.equal(wasm.length,1);
 assert.equal(wasm[0][1].sha256,pin.localWasmSha256);

 server=createEditorBrowserServer(consumer,{resources});
 server.listen(0,"127.0.0.1");
 await once(server,"listening");
 const origin=`http://127.0.0.1:${server.address().port}`;
 browser=await engine.launcher.launch({headless:true,timeout:20_000});
 const results=[];
 const undoKey=platform()==="darwin"?"Meta+z":"Control+z";
 let document,probe,counts,expectedEdited,accepted,selectedStates;
 for(const mounted of order){
  const context=await browser.newContext({viewport:{width:1280,height:900}});
  try{
   const page=await context.newPage();
   const errors=[],responses=new Map();
   page.on("pageerror",error=>errors.push(error.message));
   page.on("response",response=>{
    const url=new URL(response.url());
    if(url.origin===origin&&assets[url.pathname]&&response.ok())responses.set(url.pathname,response);
   });
   await page.goto(origin+"/fixture.html",{waitUntil:"domcontentloaded"});
   if(!document){
    document=JSON.parse(await page.evaluate(()=>window.writingTiming.emptyDocument()));
    const {dimensions,path,block,text}=workloads["document-envelope"].prepare(document,{paragraphs:1024,maxTextLeafBytes:4096});
    assert.deepEqual(dimensions,{paragraphs:1024,topLevelBlocks:1024,aggregateTextBytes:4194304,maxTextLeafBytes:4096});
    assert.deepEqual(summarizeDocumentText(document.root),{aggregateTextBytes:4194304,maxTextLeafBytes:4096});
    probe={block,text,space:text.indexOf(" ")};
    assert.equal(probe.space,9);
    const words=document.root.children.reduce((sum,node)=>sum+(node.children[0].text.match(/[A-Za-z0-9]+/gu)?.length??0),0);
    counts=Object.fromEntries(Object.entries({
     words,graphemes:4194304,unicodeScalars:4194304,utf16Units:4194304,utf8Bytes:4194304,textBlocks:1024,paragraphs:1024,
    }).map(([key,value])=>[key,String(value)]));
    const next=structuredClone(document);
    const leaf=next.root.children[path[0]].children[0];
    leaf.text=text.slice(0,probe.space)+"x"+text.slice(probe.space+1);
    expectedEdited=JSON.stringify(next);
   }
   const opened=await page.evaluate(options=>window.writingTiming.open(options),{documentJson:JSON.stringify(document),probe,counts,mounted});
   assert.equal(opened.documentJson,JSON.stringify(document));
   const samples=[];
   for(let cycle=0;cycle<cycles;cycle++){
    await page.evaluate(()=>window.writingTiming.arm(false));
    await page.keyboard.press("x");
    const typed=await page.evaluate(()=>window.writingTiming.result());
    assert.equal(typed.state.documentJson,expectedEdited);
    assert.deepEqual([typed.state.undoDepth,typed.state.redoDepth],[1,0]);
    await page.evaluate(()=>window.writingTiming.arm(true));
    await page.keyboard.press(undoKey);
    const undone=await page.evaluate(()=>window.writingTiming.result());
    assert.equal(undone.state.documentJson,opened.documentJson);
    assert.deepEqual([undone.state.undoDepth,undone.state.redoDepth],[0,1]);
    const selections=[typed.state.selection,undone.state.selection];
    selectedStates??=selections;
    assert.deepEqual(selections,selectedStates,"Each trial must have the same native selection");
    if(cycle>0)samples.push({type:typed.timing,undo:undone.timing});
   }
   assert.deepEqual(errors,[]);
   assert.deepEqual(await page.evaluate(()=>window.writingTiming.errors),[]);
   await page.evaluate(()=>window.writingTiming.close());
   for(const [path,asset] of Object.entries(assets)){
    assert.ok(responses.has(path),`Missing successful response for ${path}`);
    assert.equal(hash(await responses.get(path).body()),asset.sha256);
   }
   accepted??={baseline:{bytes:Buffer.byteLength(opened.documentJson),sha256:hash(opened.documentJson)},
    edited:{bytes:Buffer.byteLength(expectedEdited),sha256:hash(expectedEdited)},counts,wordCountAfterTyping:String(Number(counts.words)-1),
    undoAndRedoDepthAfterTyping:[1,0],undoAndRedoDepthAfterUndo:[0,1],typedSelection:selectedStates[0],undoSelection:selectedStates[1]};
   results.push({mounted,samples});
  }finally{await context.close();}
 }
 assert.deepEqual(sourceEvidence(repo),checkout);
 const report={
  format:"breditor/installed-writing-panel-typing-undo",formatVersion:1,recordedAt:new Date().toISOString(),checkout,
  inputs:Object.fromEntries(inputs.map(file=>[file,hash(readFileSync(new URL(file,import.meta.url)))])),
  packageInput:{source:pin.source,hosted:pin.hostedGenerationEvidence,materializedReceiptSha256:hash(readFileSync(receiptPath)),
   manifestSha256:pin.manifestSha256,installedConsumerReceiptSha256:pin.installedConsumerReceiptSha256,archives:pin.archives},
  assets,browser:{name:engine.name,version:browser.version(),headless:true,viewport:{width:1280,height:900}},
  host:{platform:platform(),architecture:arch(),cpu:cpus()[0].model,logicalCores:cpus().length,osRelease:release(),memoryBytes:totalmem(),
   ...(platform()==="darwin"?{macos:execFileSync("sw_vers",["-productVersion"],{encoding:"utf8"}).trim()}:{}),
   node:process.versions.node,vite,parse5:parse5.version},
  methodology:{paragraphs:1024,bytesPerParagraph:4096,warmupPairsPerTrial:1,timedPairsPerTrial:cycles-1,
   eventCadenceMs:320,minimumInterval:true,panelDebounceMs:120,aggregateHostedStageCredit:0,budgetApproval:false,
   editorBoundary:"Trusted input or Undo keydown to expected editable DOM mutation",
   panelBoundary:"Same trusted event to exact count DOM and native revision after default debounce"},
  accepted,results,
 };
 writeFileSync(destination,JSON.stringify(report,null,2)+"\n",{flag:"wx"});
 console.log(`Verified ${results.length} ordered typing/Undo trials in ${destination}`);
}finally{
 try{await browser?.close();}
 finally{
  try{if(server?.listening)await new Promise((done,reject)=>server.close(error=>error?reject(error):done()));}
  finally{rmSync(scratch,{force:true,recursive:true});}
 }
}
