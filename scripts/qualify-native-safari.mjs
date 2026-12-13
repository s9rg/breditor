// Native Safari rehearsal for a pinned installed candidate or the archived trial.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,realpathSync} from "node:fs";
import {arch,platform} from "node:os";
import {basename,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {parseArgs} from "node:util";
import {createEditorBrowserServer,editorBrowserBundleSha256,readEditorBrowserResources} from "../experiments/editor-browser/serve.mjs";
import {installedEditorArchivePaths,verifyInstalledEditorArchives} from "./candidate-release/installed-editor-archives.mjs";
import {saveEvidence} from "./candidate-release/evidence.mjs";

const workspace=fileURLToPath(new URL("../",import.meta.url));
const directory=new URL("../experiments/editor-browser/native-safari/",import.meta.url);
const referencePath="docs/qualification/2026-12-04-integrated-native-safari.json";
const bundleReferencePath="docs/qualification/2026-12-04-integrated-performance-workloads.json";
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const digest=/^[a-f0-9]{64}$/u;
const routes=new Map([
 ["/native-safari/",["index.html","text/html; charset=utf-8"]],
 ...["run","clipboard","autosave"].map(name=>[`/native-safari/${name}.mjs`,[`${name}.mjs`,"text/javascript; charset=utf-8"]]),
]);
const limit=4096;
function verifiedBundle(consumer,wasmSha256,bundleSha256){
 const resources=readEditorBrowserResources(consumer);
 assert.match(bundleSha256,digest,"Expected the installed production bundle SHA-256");
 assert.equal(editorBrowserBundleSha256(resources),bundleSha256,"Installed production bundle changed");
 const wasm=[...resources].filter(([path,[,bytes]])=>
  /\/breditor_wasm_bg[^/]*\.wasm$/u.test(path)&&sha(bytes)===wasmSha256);
 assert.equal(wasm.length,1,"Expected the exact installed local Wasm");
 return {consumer,resources,wasmPath:wasm[0][0],wasmSha256};
}

export function verifyCandidateInstallation(receiptPath,{commit,receiptSha256}){
 assert.match(commit,/^[a-f0-9]{40}$/u,"Expected a full candidate commit SHA");
 assert.match(receiptSha256,digest,"Expected the retained installed receipt SHA-256");
 const receiptBytes=readFileSync(receiptPath);
 assert.equal(sha(receiptBytes),receiptSha256,"Installed SDK receipt changed");
 const installed=JSON.parse(receiptBytes);
 const source=installed.candidateSource;
 assert.ok(source?.commit===commit&&source.dirty===false,"Expected a clean build of the selected commit");
 assert.match(source.sha256,digest,"Expected the installed candidate source digest");
 assert.equal(installed.archives?.length,installedEditorArchivePaths.length,"Expected four installed SDK archive paths");
 let index=0;
 verifyInstalledEditorArchives(installed,()=>{
  const path=installed.archives[index];
  assert.equal(basename(path),installed.archiveEvidence[index].filename,"Installed SDK archive filename changed");
  const stat=lstatSync(path);
  assert.ok(stat.isFile()&&stat.size<=32*1024*1024,"Expected a bounded regular installed SDK archive");
  index++;
  return readFileSync(path);
 });
 const {consumer,localWasmSha256,productionBundleSha256}=installed;
 return {...verifiedBundle(consumer,localWasmSha256,productionBundleSha256),
  provenance:{source,archives:installed.archiveEvidence,
   installedReceiptSha256:receiptSha256,bundleSha256:productionBundleSha256}};
}

export function verifyInstallation(receiptPath){
 const receiptBytes=readFileSync(receiptPath);
 const installed=JSON.parse(receiptBytes);
 const referenceBytes=readFileSync(resolve(workspace,referencePath));
 const reference=JSON.parse(referenceBytes);
 const bundleBytes=readFileSync(resolve(workspace,bundleReferencePath));
 const {installedSdk}=JSON.parse(bundleBytes);
 if("source" in installed)assert.deepEqual(installed.source,reference.source,"Expected the integrated Safari candidate source");
 assert.deepEqual(installed.archiveEvidence.map(({name,filename,sha256})=>({name,filename,sha256})),reference.archives);
 assert.deepEqual(installedSdk.archives,reference.archives);
 assert.equal(installedSdk.integratedEditorRunId,reference.integratedEditorRunId);
 assert.equal(installedSdk.integratedEditorManifestSha256,reference.integratedEditorManifestSha256);
 assert.equal(installed.archives.length,reference.archives.length);
 for(const [index,path] of installed.archives.entries()){
  assert.equal(sha(readFileSync(path)),reference.archives[index].sha256,`Archive changed: ${reference.archives[index].filename}`);
 }
 assert.equal(installed.localWasmSha256,reference.localWasmSha256);
 return {...verifiedBundle(installed.consumer,reference.localWasmSha256,installedSdk.localBundleSha256),
  provenance:{source:reference.source,archives:reference.archives,integratedEditorRunId:reference.integratedEditorRunId,
   integratedEditorManifestSha256:reference.integratedEditorManifestSha256,installedReceiptSha256:sha(receiptBytes),
   referenceSha256:sha(referenceBytes),bundleReferenceSha256:sha(bundleBytes),bundleSha256:installedSdk.localBundleSha256}};
}

export function validateTrial(kind,proof,{wasmPath,wasmSha256}){
 const {browser,pageErrors,checkpointSha256}=proof;
 assert.ok(typeof browser==="string"&&browser.startsWith("Mozilla/5.0 (Macintosh;"),"Expected Safari on macOS");
 assert.match(browser,/Version\/[\d.]+ Safari\/[\d.]+$/u);
 assert.deepEqual(pageErrors,[]);
 assert.equal(proof.wasmPath,wasmPath);
 assert.equal(proof.wasmSha256,wasmSha256);
 assert.ok(typeof checkpointSha256==="string"&&digest.test(checkpointSha256),"Expected the saved checkpoint digest");
 const common={browser,wasmPath,wasmSha256,checkpointSha256,pageErrors};
 if(kind==="clipboard"){
  const {clipboardEvents,cutClipboardVerified,history,exactReload,exactUndoRedo}=proof;
  assert.deepEqual(clipboardEvents,["copy","paste","cut"].map(type=>({type,trusted:true})));
  assert.deepEqual(history,["undo","undo","redo","redo"]);
  assert.ok([cutClipboardVerified,exactReload,exactUndoRedo].every(value=>value===true));
  return {...common,clipboardEvents,cutClipboardVerified,history,exactReload,exactUndoRedo};
 }
 assert.equal(kind,"autosave");
 const {excludedConcurrentWriter,writerTabClosed,trustedTyping,history,exactReopen,exactSecondReload,exactUndoRedo,redoneCheckpointSha256}=proof;
 assert.deepEqual(history,["undo","redo"]);
 assert.ok([excludedConcurrentWriter,writerTabClosed,trustedTyping,exactReopen,exactSecondReload,exactUndoRedo].every(value=>value===true));
 assert.ok(typeof redoneCheckpointSha256==="string"&&digest.test(redoneCheckpointSha256),"Expected the post-Redo checkpoint digest");
 return {...common,excludedConcurrentWriter,writerTabClosed,trustedTyping,history,exactReopen,exactSecondReload,exactUndoRedo,redoneCheckpointSha256};
}

export function createTrialServer(installation,kind,retain){
 let accepted=false;
 const loaded=new Map([...routes].map(([path,[file,type]])=>[path,[type,readFileSync(new URL(file,directory))]]));
 const server=createEditorBrowserServer(installation.consumer,{resources:installation.resources,handle(request,response){
  const path=request.url?.split("?")[0];
  if(path==="/native-safari/result"){
   void receive(request,response);
   return true;
  }
  const asset=request.method==="GET"&&loaded.get(path);
  if(!asset)return false;
  const [type,bytes]=asset;
  response.writeHead(200,{"Content-Type":type,"Content-Length":bytes.length,"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});
  response.end(bytes);
  return true;
 }});
 async function receive(request,response){
  if(request.method!=="POST"){response.writeHead(405).end();return;}
  const origin=`http://127.0.0.1:${server.address().port}`;
  if(request.headers.origin!==origin){response.writeHead(403).end();return;}
  const chunks=[];
  let size=0;
  try{
   assert.equal(request.headers["content-type"],"application/json");
   for await(const chunk of request.iterator({destroyOnReturn:false})){
    size+=chunk.length;
    if(size>limit){
     response.writeHead(413,{Connection:"close"}).end("Trial receipt too large");
     return;
    }
    chunks.push(chunk);
   }
   const proof=JSON.parse(Buffer.concat(chunks).toString("utf8"));
   assert.equal(proof.browser,request.headers["user-agent"],"Browser identity differs from the request");
   const trial=validateTrial(kind,proof,installation);
   if(accepted){response.writeHead(409).end("Trial receipt already saved");return;}
   retain(trial);
   accepted=true;
   response.writeHead(204).end();
  }catch(error){
   response.writeHead(422,{"Content-Type":"text/plain"}).end(error.message);
  }
 }
 return server;
}

async function main(args){
 const {positionals:[receipt,output,...extra],values:{candidate,"receipt-sha256":receiptSha256}}=parseArgs({
  args,allowPositionals:true,options:{candidate:{type:"string"},"receipt-sha256":{type:"string"}},
 });
 assert.ok(receipt&&!extra.length,"Usage: node scripts/qualify-native-safari.mjs <installed-receipt.json> [output-parent] [--candidate <commit> --receipt-sha256 <sha256>]");
 assert.equal(candidate===undefined,receiptSha256===undefined,"Use --candidate and --receipt-sha256 together");
 assert.equal(platform(),"darwin","Run native Safari qualification on macOS");
 const installation=candidate===undefined?verifyInstallation(resolve(receipt)):
  verifyCandidateInstallation(resolve(receipt),{commit:candidate,receiptSha256});
 const parent=resolve(output??join(workspace,"target/native-safari-qualification"));
 mkdirSync(parent,{recursive:true});
 const out=mkdtempSync(join(parent,"run-"));
 const os=(flag)=>execFileSync("/usr/bin/sw_vers",[flag],{encoding:"utf8"}).trim();
 const host={platform:platform(),arch:arch(),macOS:os("-productVersion"),build:os("-buildVersion")};
 const testInputs=Object.fromEntries([...routes.values()].map(([file])=>[file,sha(readFileSync(new URL(file,directory)))]));
 const sourceFiles=["scripts/qualify-native-safari.mjs","experiments/editor-browser/serve.mjs"];
 for(const file of sourceFiles)testInputs[file]=sha(readFileSync(resolve(workspace,file)));
 const plans=[{kind:"clipboard",trial:1},{kind:"clipboard",trial:2},{kind:"clipboard",trial:3},{kind:"autosave",trial:1}];
 const servers=[];
 const results=new Map();
 const startedAt=new Date().toISOString();
 try{
  for(const {kind,trial} of plans){
   const name=`${kind}-${trial}`;
   const path=join(out,`${name}.json`);
   const server=createTrialServer(installation,kind,proof=>{
    const evidence={kind,trial,...proof};
    const previous=results.get(name);
    if(previous)assert.deepEqual(evidence,previous,"A saved trial cannot be replaced");
    else{
     saveEvidence(path,{...installation.provenance,host,testInputs,...evidence});
     results.set(name,evidence);
     console.log(`Saved ${path}`);
    }
    if(results.size===plans.length){
     const report=join(out,"report.json");
     saveEvidence(report,{format:"breditor/native-safari-qualification",formatVersion:1,
      ...installation.provenance,host,testInputs,startedAt,finishedAt:new Date().toISOString(),trials:plans.map(({kind,trial})=>results.get(`${kind}-${trial}`))});
     console.log(`Passed all native Safari trials. Report ${report}`);
    }
   });
   servers.push(server);
   await new Promise((ready,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",ready);});
   const query=kind==="autosave"?"?mode=writer":"";
   console.log(`${name} http://127.0.0.1:${server.address().port}/native-safari/${query}`);
  }
 }catch(error){
  for(const server of servers)server.close();
  throw error;
 }
 for(const signal of ["SIGINT","SIGTERM"])process.once(signal,()=>{for(const server of servers)server.close();});
}

const entry=process.argv[1];
if(entry&&existsSync(entry)&&realpathSync(entry)===realpathSync(fileURLToPath(import.meta.url)))await main(process.argv.slice(2));
