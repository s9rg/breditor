/** Collect event-to-DOM latency from the independently installed SDK consumer. */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readFileSync,readdirSync,realpathSync} from "node:fs";
import {basename,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {parseArgs} from "node:util";
import {saveEvidence,sourceEvidence} from "./candidate-release/evidence.mjs";
import {pasteText,workloads} from "../experiments/editor-browser-latency/workloads.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const {values,positionals}=parseArgs({options:{tables:{type:"boolean"}},allowPositionals:true});
assert.ok(positionals.length<=1,"Usage: node scripts/record-installed-input-latency.mjs [--tables] [installed-sdk-receipt.json]");
const receipt=resolve(positionals[0]??join(root,"target/editor-installed-consumer.json"));
const workload=values.tables?"tables":"paragraphs";
const {format,sizes,samples,engines}=workloads[workload];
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
 return {consumer,archives,bundle,receiptSha256:sha(bytes),wasmSha256:digest(join(consumer,"node_modules/@breditor/experimental-rich-content/dist/breditor_wasm_bg.wasm"))};
}
const inputs=installedInput();
const {status,stdout,stderr,error}=spawnSync(process.execPath,["node_modules/@playwright/test/cli.js","test","-c",
 "experiments/editor-browser-latency/playwright.config.mjs","--reporter=line"],{
 cwd:root,env:{...process.env,FORCE_COLOR:"0",BREDITOR_EDITOR_CONSUMER:inputs.consumer,BREDITOR_INPUT_LATENCY_WORKLOAD:workload},
 encoding:"utf8",timeout:engines.length*240_000,maxBuffer:1024*1024,
});
if(stdout)process.stdout.write(stdout);
if(stderr)process.stderr.write(stderr);
if(error)throw error;
assert.equal(status,0,"Installed input measurement failed");
const files=new Map(inputs.bundle.map(({path,sha256})=>[path,sha256]));
const records=stdout.split(/\r?\n/).filter(line=>line.startsWith(`{"format":"${format}",`)).map(line=>JSON.parse(line));
assert.equal(records.length,engines.length,"Expected a complete input measurement from each requested engine");
if(values.tables)assert.deepEqual(records.map(record=>record.engine).sort(),[...engines].sort());

for(const measured of records){
 const engine=measured.engine??"chrome";
 assert.equal(measured.formatVersion,1);
 assert.equal(measured.wasmSha256,inputs.wasmSha256,`${engine} loaded different local Wasm bytes`);
 assert.ok(measured.served.some(({path})=>path==="/")&&measured.served.some(({path})=>path.endsWith(".js"))&&
  measured.served.some(({path})=>path.endsWith(".wasm")),"Missing observed installed assets");
 for(const {path,sha256} of measured.served){
  assert.equal(sha256,files.get(path==="/"?"/index.html":path),`${engine} loaded different bytes for ${path}`);
 }
 assert.equal(measured.pasteBytes,Buffer.byteLength(pasteText));
 assert.equal(measured.rows.length,sizes.length);
 for(const [index,size] of sizes.entries()){
  const row=measured.rows[index];
  if(values.tables){
   assert.equal(row.rows,size);
   assert.equal(row.columns,size);
   assert.equal(row.cells,size*size);
  }else{
   assert.equal(row.paragraphs,size);
   assert.ok(row.topLevelBlocks>=size);
  }
  assert.ok(Number.isFinite(row.openMs)&&row.openMs>=0);
  assert.ok(Number.isSafeInteger(row.documentBytes)&&row.documentBytes>0);
  assert.match(row.documentSha256,/^[a-f0-9]{64}$/u);
  assert.equal(row.documentSha256,records[0].rows[index].documentSha256,"Browsers admitted different fixture bytes");
  assert.deepEqual(Object.keys(row.metrics).sort(),["paste","typing","undoPaste","undoTyping"]);
  for(const metric of Object.values(row.metrics))assert.ok(metric.samples===samples&&Number.isFinite(metric.p50)&&
   Number.isFinite(metric.p95)&&metric.p50>=0&&metric.p95>=metric.p50);
 }
}
assert.deepEqual(installedInput(),inputs,"Installed input measurement changed its inputs");
assert.deepEqual(sourceEvidence(root),source,"Source changed during installed input measurement");
const installed={receiptSha256:inputs.receiptSha256,archives:inputs.archives,bundleSha256:sha(JSON.stringify(inputs.bundle))};
if(values.tables){
 const browsers=engines.map(engine=>records.find(record=>record.engine===engine));
 saveEvidence(resolve(root,"target/installed-table-input-latency.json"),{format,formatVersion:1,source,installed,browsers});
}else{
 saveEvidence(resolve(root,"target/installed-input-latency.json"),{...records[0],source,installed});
}
