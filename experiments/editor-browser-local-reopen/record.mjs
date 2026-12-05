import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {once} from "node:events";
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,symlinkSync,writeFileSync} from "node:fs";
import {arch,cpus,platform,release,tmpdir,totalmem} from "node:os";
import {basename,dirname,join,resolve} from "node:path";
import {chromium} from "playwright";
import {build,version as vite} from "vite";
import {
 installedEditorArchivePaths,verifyInstalledEditorArchives,
} from "../../scripts/candidate-release/installed-editor-archives.mjs";
import {documentEnvelopeDimensions,summarizeDocumentText,workloads} from "../editor-browser-latency/workloads.mjs";
import {createEditorBrowserServer,readEditorBrowserResources} from "../editor-browser/serve.mjs";

const [receiptPath,parse5Path,report]=process.argv.slice(2);
assert.equal(process.argv.length,5,"Usage: node record.mjs <exact-package-receipt.json> <installed-parse5-directory> <new-report.json>");
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const json=path=>JSON.parse(readFileSync(path,"utf8"));
const pin=json(receiptPath),archives=pin.archives;
assert.equal(pin.format,"breditor/exact-materialized-installed-archives");
assert.equal(pin.source.dirty,false);
assert.match(pin.source.commit,/^[a-f0-9]{40}$/u);
const pinsByPath=new Map(installedEditorArchivePaths.map((path,index)=>[path,archives[index]]));
const archiveBytes=new Map();
for(const [path,{filename}] of pinsByPath){
 assert.equal(filename,basename(filename));
 const bytes=readFileSync(resolve(dirname(receiptPath),filename));
 archiveBytes.set(path,bytes);
}
verifyInstalledEditorArchives({archiveEvidence:archives},path=>archiveBytes.get(path));

const destination=resolve(report);
const profileRoot=mkdtempSync(join(realpathSync(tmpdir()),"breditor-cold-reopen-"));
const consumer=join(profileRoot,"consumer");
const modules=join(consumer,"node_modules","@breditor");
const fixtureFiles=["fixture.html","fixture.mjs"];
let server;
try{
 mkdirSync(modules,{recursive:true});
 for(const [path,{name,version,filename}] of pinsByPath){
  const packed=join(profileRoot,filename),installed=join(modules,name.split("/").at(-1));
  writeFileSync(packed,archiveBytes.get(path),{flag:"wx"});
  mkdirSync(installed);
  execFileSync("tar",["-xzf",packed,"-C",installed,"--strip-components=1"]);
  const metadata=json(join(installed,"package.json"));
  assert.equal(metadata.name,name);
  assert.equal(metadata.version,version);
 }
 const external=json(join(resolve(parse5Path),"package.json"));
 const browserRuntime=json(join(modules,"browser","package.json"));
 assert.equal(external.name,"parse5");
 assert.equal(external.version,browserRuntime.dependencies.parse5);
 symlinkSync(resolve(parse5Path),join(consumer,"node_modules","parse5"));
 for(const file of fixtureFiles)copyFileSync(new URL(file,import.meta.url),join(consumer,file));
 const installedInputs=new Set();
 await build({
  root:consumer,configFile:false,logLevel:"warn",appType:"mpa",
  build:{target:"es2022",modulePreload:{polyfill:false},rolldownOptions:{
   input:join(consumer,"fixture.html"),preserveEntrySignatures:"strict",output:{strictExecutionOrder:true},
  }},
  plugins:[{name:"record-installed-inputs",generateBundle(){
   for(const id of this.getModuleIds())if(id.includes("/node_modules/@breditor/"))installedInputs.add(id);
  }}],
 });
 assert.ok([...installedInputs].some(id=>id.startsWith(join(modules,"editor")+"/")));
 assert.ok([...installedInputs].every(id=>id.startsWith(modules+"/")));
 const resources=readEditorBrowserResources(consumer);
 const assets=Object.fromEntries([...resources].map(([path,[,bytes]])=>[path,{bytes:bytes.length,sha256:hash(bytes)}]));
 const wasm=Object.keys(assets).filter(path=>path.endsWith(".wasm"));
 assert.equal(wasm.length,1);
 assert.equal(assets[wasm[0]].sha256,pin.localWasmSha256);

 server=createEditorBrowserServer(consumer,{resources});
 server.listen(0,"127.0.0.1");
 await once(server,"listening");
 const origin=`http://127.0.0.1:${server.address().port}`;
 const profile=join(profileRoot,"profile");
 let browserIdentity;
 async function freshBrowser(operation){
  const started=performance.now();
  const context=await chromium.launchPersistentContext(profile,{
   channel:"chrome",headless:true,timeout:30_000,viewport:{width:1280,height:900},
  });
  const launchMs=performance.now()-started;
  try{
   const page=context.pages()[0];
   assert.ok(page,"Expected the new persistent Chrome context to have a blank page");
   page.setDefaultTimeout(30_000);
   const responses=new Map(),pageErrors=[];
   page.on("response",response=>{
    const url=new URL(response.url());
    if(url.origin===origin&&assets[url.pathname]&&response.ok())responses.set(url.pathname,response);
   });
   page.on("pageerror",error=>pageErrors.push(error.message));
   const navigationStarted=performance.now();
   await page.goto(origin+"/fixture.html",{waitUntil:"domcontentloaded"});
   const result=await operation(page);
   const navigationToMountedMs=performance.now()-navigationStarted;
   const processLaunchToMountedMs=performance.now()-started;
   const cdp=await context.newCDPSession(page);
   try{
    const version=await cdp.send("Browser.getVersion");
    const identity={product:version.product,revision:version.revision};
    browserIdentity??=identity;
    assert.deepEqual(identity,browserIdentity);
   }finally{await cdp.detach();}
   for(const path of Object.keys(assets)){
    assert.ok(responses.has(path),`Missing successful response for ${path}`);
    assert.equal(hash(await responses.get(path).body()),assets[path].sha256);
   }
   assert.deepEqual(pageErrors,[]);
   assert.deepEqual(await page.evaluate(()=>window.localReopen.errors),[]);
   return {page,result,launchMs,navigationToMountedMs,processLaunchToMountedMs};
  }catch(error){
   await context.close();
   throw error;
  }
 }

 const seed=await freshBrowser(async page=>{
  const document=JSON.parse(await page.evaluate(()=>window.localReopen.emptyDocument()));
  const {block,dimensions}=workloads["document-envelope"].prepare(document,documentEnvelopeDimensions);
  assert.deepEqual(dimensions,documentEnvelopeDimensions);
  await page.evaluate(value=>window.localReopen.seed(value),JSON.stringify(document));
  const baseline=await page.evaluate(()=>window.localReopen.describe());
  for(const [target,letter] of [[block,"x"],["envelope-1025","y"]]){
   await page.evaluate(id=>window.localReopen.selectFirstCharacter(id),target);
   await page.keyboard.press(letter);
  }
  const redo=await page.evaluate(()=>window.localReopen.describe());
  await page.evaluate(()=>window.localReopen.undo());
  const current=await page.evaluate(()=>window.localReopen.describe());
  const edited=JSON.parse(await page.evaluate(()=>window.localReopen.document()));
  assert.deepEqual(summarizeDocumentText(edited.root),{
   aggregateTextBytes:dimensions.aggregateTextBytes,maxTextLeafBytes:dimensions.maxTextLeafBytes,
  });
  assert.equal(edited.root.children[1024].children[0].text,"x"+document.root.children[1024].children[0].text.slice(1));
  assert.equal(edited.root.children[1025].children[0].text,document.root.children[1025].children[0].text);
  assert.deepEqual([baseline.undoDepth,baseline.redoDepth,redo.undoDepth,redo.redoDepth,current.undoDepth,current.redoDepth],[0,0,2,0,1,1]);
  assert.equal(new Set([baseline,current,redo].map(state=>state.document.sha256)).size,3);
  const checkpoint=await page.evaluate(()=>window.localReopen.persist());
  return {dimensions,baseline,current,redo,checkpoint};
 });
 const expected=seed.result;
 try{await seed.page.evaluate(()=>window.localReopen.close());}
 finally{await seed.page.context().close();}

 const samples=[];
 for(let index=0;index<3;index++){
  const reopened=await freshBrowser(page=>page.evaluate(()=>window.localReopen.reopen()));
  try{
   const actual=await reopened.page.evaluate(()=>window.localReopen.prove());
   const {formatVersion,...checkpoint}=expected.checkpoint;
   assert.deepEqual(actual,{
    checkpoint,current:expected.current,paragraphs:expected.dimensions.paragraphs,
    redo:expected.redo,back:expected.current,undo:{...expected.baseline,redoDepth:2},
   });
   const {result,launchMs,navigationToMountedMs,processLaunchToMountedMs}=reopened;
   samples.push({launchMs,navigationToMountedMs,processLaunchToMountedMs,...result,proof:actual});
  }finally{
   try{await reopened.page.evaluate(()=>window.localReopen.close());}
   finally{await reopened.page.context().close();}
  }
 }
 const source=Object.fromEntries([...fixtureFiles,"record.mjs","../editor-browser-latency/workloads.mjs","../editor-browser/serve.mjs"]
  .map(file=>[file,hash(readFileSync(new URL(file,import.meta.url)))]));
 const evidence={
  format:"breditor/installed-local-document-cold-reopen",formatVersion:1,recordedAt:new Date().toISOString(),
  packageInput:{source:pin.source,hosted:pin.hostedGenerationEvidence,materializedReceiptSha256:hash(readFileSync(receiptPath)),
   manifestSha256:pin.manifestSha256,installedConsumerReceiptSha256:pin.installedConsumerReceiptSha256,archives},
  source,assets,hardware:{platform:platform(),architecture:arch(),processor:cpus()[0].model,logicalCores:cpus().length,
   memoryBytes:totalmem(),osRelease:release(),...(platform()==="darwin"?{productVersion:execFileSync("sw_vers",["-productVersion"],{encoding:"utf8"}).trim(),
    osBuild:execFileSync("sw_vers",["-buildVersion"],{encoding:"utf8"}).trim()}:{})},
  tools:{node:process.versions.node,vite,parse5:external.version,browser:browserIdentity},
  methodology:{headless:true,viewport:{width:1280,height:900},checkpointWriter:"mountLocalAutosave with RichLocalSessionStore",
   checkpointsPerRun:1,freshChromeProcessPerSample:true,reusedDisposableProfile:true,hostOsCachesCleared:false,
   pageResourcesCacheControl:"no-store",mountedBoundary:"openLocalEditor resolved with mounted surface; DOM and exact state verified afterward",
   budgetApproval:false,aggregateGateCredit:0},
  expected,samples,
 };
 writeFileSync(destination,JSON.stringify(evidence,null,2)+"\n",{flag:"wx"});
 console.log(`Verified ${samples.length} cold process reopens in ${destination}`);
}finally{
 if(server?.listening)await new Promise((done,reject)=>server.close(error=>error?reject(error):done()));
 rmSync(profileRoot,{force:true,recursive:true});
}
