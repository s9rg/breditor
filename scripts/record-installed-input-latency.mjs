/** Collect event-to-DOM latency from the independently installed SDK consumer. */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readFileSync,readdirSync,realpathSync,rmSync} from "node:fs";
import {basename,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {parseArgs} from "node:util";
import {saveEvidence,sourceEvidence} from "./candidate-release/evidence.mjs";
import {inputPlaywrightReport,installedInputReport,installedInputWorkloads,readInputPlaywrightMeasurements,verifyInputMeasurements} from "./candidate-release/installed-input-report.mjs";
import {candidateInputEngines,workloads} from "../experiments/editor-browser-latency/workloads.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const {values,positionals}=parseArgs({options:{tables:{type:"boolean"},candidate:{type:"boolean"}},allowPositionals:true});
assert.ok(positionals.length<=1&&!(values.tables&&values.candidate),
 "Usage: node scripts/record-installed-input-latency.mjs [--tables | --candidate] [installed-sdk-receipt.json]");
const receipt=resolve(positionals[0]??join(root,"target/editor-installed-consumer.json"));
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

function installedInput(){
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
 if(values.candidate)assert.equal(wasmSha256,installed.localWasmSha256,"Installed local Wasm differs from the SDK build receipt");
 return {consumer,archives,bundle,receiptSha256:sha(bytes),wasmSha256};
}
const inputs=installedInput();
const installed={receiptSha256:inputs.receiptSha256,archives:inputs.archives,bundleSha256:sha(JSON.stringify(inputs.bundle))};
const versions=values.candidate?pinnedBrowserVersions():undefined;

function pinnedBrowserVersions(){
 const {browsers}=JSON.parse(readFileSync(join(root,"node_modules/playwright-core/browsers.json"),"utf8"));
 return Object.fromEntries(candidateInputEngines.map(engine=>{
  const pin=browsers.find(({name})=>name===engine);
  assert.ok(pin?.browserVersion,`Missing pinned browser version for ${engine}`);
  return [engine,pin.browserVersion];
 }));
}

function runInputMeasurement(workload){
 const {format}=workloads[workload];
 const engines=values.candidate?candidateInputEngines:workloads[workload].engines;
 const env={...process.env,FORCE_COLOR:"0",BREDITOR_EDITOR_CONSUMER:inputs.consumer,
  BREDITOR_INPUT_LATENCY_WORKLOAD:workload,BREDITOR_INPUT_LATENCY_CANDIDATE:values.candidate?"1":"0"};
 const reportPath=resolve(root,inputPlaywrightReport(workload));
 if(values.candidate){
  rmSync(reportPath,{force:true});
  env.PLAYWRIGHT_JSON_OUTPUT_FILE=reportPath;
 }
 const {status,stdout,stderr,error}=spawnSync(process.execPath,["node_modules/@playwright/test/cli.js","test","-c",
  "experiments/editor-browser-latency/playwright.config.mjs",values.candidate?"--reporter=line,json":"--reporter=line"],{
  cwd:root,env,encoding:"utf8",timeout:engines.length*240_000,maxBuffer:1024*1024,
 });
 if(stdout)process.stdout.write(stdout);
 if(stderr)process.stderr.write(stderr);
 if(error)throw error;
 assert.equal(status,0,`Installed ${workload} input measurement failed`);
 const records=values.candidate?readInputPlaywrightMeasurements(JSON.parse(readFileSync(reportPath,"utf8"))):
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

const measurements=Object.fromEntries((values.candidate?installedInputWorkloads:[values.tables?"tables":"paragraphs"])
 .map(workload=>[workload,runInputMeasurement(workload)]));
assert.deepEqual(installedInput(),inputs,"Installed input measurement changed its inputs");
assert.deepEqual(sourceEvidence(root),source,"Source changed during installed input measurement");
if(values.candidate){
 saveEvidence(resolve(root,installedInputReport),{format:"breditor/installed-input-performance",formatVersion:1,source,
  installed:{...installed,wasmSha256:inputs.wasmSha256},versions,workloads:measurements});
}else if(values.tables){
 const {format,engines}=workloads.tables;
 const browsers=engines.map(engine=>measurements.tables.find(record=>record.engine===engine));
 saveEvidence(resolve(root,"target/installed-table-input-latency.json"),{format,formatVersion:1,source,installed,browsers});
}else{
 saveEvidence(resolve(root,"target/installed-input-latency.json"),{...measurements.paragraphs[0],source,installed});
}
