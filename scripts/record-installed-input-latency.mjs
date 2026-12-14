/** Collect event-to-DOM latency from the independently installed SDK consumer. */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename,dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {parseArgs} from "node:util";
import {fileEvidence,saveEvidence,sourceEvidence} from "./candidate-release/evidence.mjs";
import {candidateCoverage} from "./check-candidate-coverage.mjs";
import {captureInstalledInputBundle,installedInputBundle} from "./candidate-release/installed-input-bundle.mjs";
import {
 inputPlaywrightReport,installedInputReport,installedInputStage,installedInputWorkloads,readInputPlaywrightMeasurements,
 verifyInputBudgets,verifyInputMeasurements,verifyInstalledInputStage,
} from "./candidate-release/installed-input-report.mjs";
import {candidateInputEngines,workloads} from "../experiments/editor-browser-latency/workloads.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const {values,positionals}=parseArgs({options:{tables:{type:"boolean"},candidate:{type:"boolean"},replay:{type:"string"}},allowPositionals:true});
assert.ok(values.replay!==undefined?values.replay&&!positionals.length&&!values.tables&&!values.candidate:
 positionals.length<=1&&!(values.tables&&values.candidate),
 "Usage: node scripts/record-installed-input-latency.mjs [--tables | --candidate] [installed-sdk-receipt.json], or --replay <result.json>");
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const digest=path=>sha(readFileSync(path));
const source=sourceEvidence(root);
assert.ok(source.commit&&!source.dirty,"Check out one clean source for the installed input measurement");

function servedFiles(directory,prefix=""){
 return readdirSync(directory,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name)).flatMap(entry=>{
  const path=`${prefix}/${entry.name}`,local=join(directory,entry.name);
  if(entry.isDirectory())return servedFiles(local,path);
  return entry.isFile()&&/\.(?:html|js|css|wasm)$/u.test(entry.name)?[{path,sha256:digest(local)}]:[];
 });
}

function installedInput(receipt,candidate){
 const bytes=readFileSync(receipt),installed=JSON.parse(bytes),consumer=realpathSync(installed.consumer);
 assert.deepEqual(installed.archiveEvidence.map(archive=>archive.name),
  ["@breditor/browser","@breditor/experimental-rich-content","@breditor/collaboration","@breditor/editor"]);
 assert.equal(installed.archives.length,installed.archiveEvidence.length);
 const archives=installed.archiveEvidence.map(({name,filename,sha256},index)=>{
  const path=installed.archives[index];
  assert.equal(basename(path),filename);
  assert.equal(digest(path),sha256,`Installed archive changed: ${filename}`);
  return {name,filename,sha256};
 });
 const bundle=servedFiles(join(consumer,"dist"));
 const wasmSha256=digest(join(consumer,"node_modules/@breditor/experimental-rich-content/dist/breditor_wasm_bg.wasm"));
 if(candidate)assert.equal(wasmSha256,installed.localWasmSha256,"Installed local Wasm differs from the SDK build receipt");
 return {consumer,archives,bundle,receiptSha256:sha(bytes),wasmSha256};
}
function pinnedBrowserVersions(){
 const {browsers}=JSON.parse(readFileSync(join(root,"node_modules/playwright-core/browsers.json"),"utf8"));
 return Object.fromEntries(candidateInputEngines.map(engine=>{
  const pin=browsers.find(({name})=>name===engine);
  assert.ok(pin?.browserVersion,`Missing pinned browser version for ${engine}`);
  return [engine,pin.browserVersion];
 }));
}

function runInputMeasurement(workload,inputs,{candidate,versions,replay=false}){
 const {format}=workloads[workload];
 const engines=candidate?candidateInputEngines:workloads[workload].engines;
 const env={...process.env,FORCE_COLOR:"0",BREDITOR_EDITOR_CONSUMER:inputs.consumer,
  BREDITOR_INPUT_LATENCY_WORKLOAD:workload,BREDITOR_INPUT_LATENCY_CANDIDATE:candidate?"1":"0"};
 const reportPath=resolve(root,replay?`target/installed-input-${workload}-replay-playwright.json`:inputPlaywrightReport(workload));
 if(candidate){
  rmSync(reportPath,{force:true});
  env.PLAYWRIGHT_JSON_OUTPUT_FILE=reportPath;
 }
 const {status,stdout,stderr,error}=spawnSync(process.execPath,["node_modules/@playwright/test/cli.js","test","-c",
  "experiments/editor-browser-latency/playwright.config.mjs","experiments/editor-browser-latency/input.spec.mjs",
  candidate?"--reporter=line,json":"--reporter=line"],{
  // Playwright handles SIGINT by stopping its workers and loopback web server.
  cwd:root,env,encoding:"utf8",timeout:engines.length*240_000,killSignal:"SIGINT",maxBuffer:1024*1024,
 });
 if(stdout)process.stdout.write(stdout);
 if(stderr)process.stderr.write(stderr);
 if(error)throw error;
 assert.equal(status,0,`Installed ${workload} input measurement failed`);
 const records=candidate?readInputPlaywrightMeasurements(JSON.parse(readFileSync(reportPath,"utf8"))):
  stdout.split(/\r?\n/).filter(line=>line.startsWith(`{"format":"${format}",`)).map(line=>JSON.parse(line));
 verifyInputMeasurements(records,{workload,engines,wasmSha256:inputs.wasmSha256,versions});
 const files=new Map(inputs.bundle.map(({path,sha256})=>[path,sha256]));
 for(const measured of records){
  for(const {path,sha256} of measured.served){
   assert.equal(sha256,files.get(path==="/"?"/index.html":path),`${measured.engine??"chrome"} loaded different bytes for ${path}`);
  }
 }
 return records;
}

function measure(workloadsToRun,inputs,options){
 return Object.fromEntries(workloadsToRun.map(workload=>[workload,runInputMeasurement(workload,inputs,options)]));
}

function replayInput(manifest){
 candidateCoverage(root,[manifest]);
 const run=JSON.parse(readFileSync(manifest,"utf8"));
 const index=run.stages.findIndex(stage=>stage.id===installedInputStage);
 assert.ok(index>=0,"The qualification manifest does not include installed input latency");
 const {evidence,assets}=verifyInstalledInputStage(dirname(manifest),run.stages[index],run.stages.slice(0,index),source);
 const versions=pinnedBrowserVersions();
 assert.deepEqual(versions,evidence.versions,"The replay must use the original Playwright browser versions");
 const consumer=mkdtempSync(join(tmpdir(),"breditor-input-replay-"));
 try{
  const directory=join(consumer,"dist");
  for(const {file,bytes} of assets){
   const output=join(directory,file);
   mkdirSync(dirname(output),{recursive:true});
   writeFileSync(output,bytes,{flag:"wx"});
  }
  const inputs={consumer,wasmSha256:evidence.installed.wasmSha256,bundle:servedFiles(directory)};
  const measurements=measure(installedInputWorkloads,inputs,{candidate:true,versions,replay:true});
  const resourceSet=record=>[...new Map(record.served.map(({path,sha256})=>[path,sha256])).entries()].sort();
  const documentSet=record=>record.rows.map(({documentBytes,documentSha256})=>[documentBytes,documentSha256]);
  for(const workload of installedInputWorkloads){
   for(const [index,record] of measurements[workload].entries()){
    const original=evidence.workloads[workload][index];
    assert.equal(record.engine,original.engine);
    assert.deepEqual(resourceSet(record),resourceSet(original),`Replayed ${workload} used different browser files`);
    assert.deepEqual(documentSet(record),documentSet(original),`Replayed ${workload} used different document bytes`);
   }
  }
  assert.deepEqual(servedFiles(directory),inputs.bundle,"The replay bundle changed during measurement");
  assert.deepEqual(sourceEvidence(root),source,"Source changed during input replay");
  saveEvidence(resolve(root,"target/installed-input-performance-replay.json"),{
   format:"breditor/installed-input-performance-replay",formatVersion:1,source,
   originalManifest:fileEvidence(dirname(manifest),basename(manifest)),installed:evidence.installed,
   replayBundleSha256:evidence.replayBundleSha256,versions,workloads:measurements,
  });
 }finally{rmSync(consumer,{recursive:true,force:true});}
}

function recordInput(){
 const candidate=values.candidate===true;
 const receipt=resolve(positionals[0]??join(root,"target/editor-installed-consumer.json"));
 const inputs=installedInput(receipt,candidate);
 const installed={receiptSha256:inputs.receiptSha256,archives:inputs.archives,bundleSha256:sha(JSON.stringify(inputs.bundle))};
 const versions=candidate?pinnedBrowserVersions():undefined;
 const measurements=measure(candidate?installedInputWorkloads:[values.tables?"tables":"paragraphs"],inputs,{candidate,versions});
 assert.deepEqual(installedInput(receipt,candidate),inputs,"Installed input measurement changed its inputs");
 assert.deepEqual(sourceEvidence(root),source,"Source changed during installed input measurement");
 if(candidate){
  const bundle=resolve(root,installedInputBundle);
  saveEvidence(bundle,captureInstalledInputBundle(inputs.consumer,measurements));
  saveEvidence(resolve(root,installedInputReport),{format:"breditor/installed-input-performance",formatVersion:1,source,
   installed:{...installed,wasmSha256:inputs.wasmSha256},versions,workloads:measurements,replayBundleSha256:digest(bundle)});
  for(const [workload,records] of Object.entries(measurements)){
   verifyInputBudgets(records,workload,{requireHosted:process.env.GITHUB_ACTIONS==="true"});
  }
 }else if(values.tables){
  const {format,engines}=workloads.tables;
  const browsers=engines.map(engine=>measurements.tables.find(record=>record.engine===engine));
  saveEvidence(resolve(root,"target/installed-table-input-latency.json"),{format,formatVersion:1,source,installed,browsers});
 }else{
  saveEvidence(resolve(root,"target/installed-input-latency.json"),{...measurements.paragraphs[0],source,installed});
 }
}

if(values.replay!==undefined)replayInput(resolve(values.replay));
else recordInput();
