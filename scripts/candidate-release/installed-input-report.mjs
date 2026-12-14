/** Validate installed-editor input measurements and their candidate build receipts. */
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {candidateInputEngines,pasteText,workloads} from "../../experiments/editor-browser-latency/workloads.mjs";
import {installedInputBundle,readInstalledInputBundle} from "./installed-input-bundle.mjs";
import {performanceReference} from "./performance-reference.mjs";

export const installedInputStage="installed-input-latency";
export const installedInputReport="target/installed-input-performance.json";
export const installedInputWorkloads=Object.freeze(["paragraphs","tables","table-boundary","document-envelope"]);
export const inputPlaywrightReport=workload=>`target/installed-input-${workload}-playwright.json`;
const producerId="installed-editor-pairing";
const receiptPath="target/editor-installed-consumer.json";
const digest=/^[a-f0-9]{64}$/u;
const duration=value=>Number.isFinite(value)&&value>=0;

export function verifyInputBudgets(records,workload,options){
 for(const record of records){
  if(!performanceReference(record,options))continue;
  const {engine,rows}=record;
  const check=(metric,action,fixture,limit)=>{
   assert.ok(metric.p95<=limit,`${engine} ${fixture} ${action} p95 ${metric.p95} ms exceeds the V1 budget of ${limit} ms`);
  };
  if(workload==="paragraphs"){
   for(const row of rows){
    const fixture=`${row.paragraphs}-paragraph`;
    assert.ok(row.documentBytes<=64*1024,`${engine} ${fixture} fixture must be at most 64 KiB`);
    for(const [action,metric] of Object.entries(row.metrics))check(metric,action,fixture,50);
   }
  }
  if(workload==="tables"){
   const {metrics}=rows.find(row=>row.cells===1024);
   const limit=engine==="chromium"?120:300;
   for(const action of ["typing","undoTyping"])check(metrics[action],action,"1,024-cell table",limit);
  }
 }
}

export function verifyInputMeasurements(records,{workload,engines,wasmSha256,versions}){
 const {format,sizes,samples}=workloads[workload];
 assert.deepEqual(records.map(record=>record.engine??"chrome").sort(),[...engines].sort(),
  "Expected one installed input measurement for each selected engine");
 for(const record of records){
  const engine=record.engine??"chrome";
  assert.equal(record.format,format);
  assert.equal(record.formatVersion,1);
  assert.equal(record.pasteBytes,Buffer.byteLength(pasteText));
  assert.ok(duration(record.pageReadyMs),"Missing installed startup timing");
  assert.match(record.browser,/^\d+(?:\.\d+)+$/u);
  if(versions)assert.equal(record.browser,versions[engine],`${engine} differs from the pinned build`);
  assert.equal(record.wasmSha256,wasmSha256,`${engine} loaded different local Wasm bytes`);
  const {cpu,logicalCpus,memoryBytes,osRelease,osVersion}=record.host;
  assert.ok([cpu,osRelease,osVersion,record.platform,record.arch].every(value=>typeof value==="string"&&value.trim()));
  assert.ok([logicalCpus,memoryBytes].every(value=>Number.isSafeInteger(value)&&value>0));
  assert.ok(record.served.some(({path})=>path==="/")&&
   record.served.some(({path})=>path.endsWith(".js"))&&
   record.served.some(({path,sha256})=>path.endsWith(".wasm")&&sha256===wasmSha256),
  "Missing observed installed HTML, JavaScript or native runtime");
  assert.ok(record.served.every(({sha256})=>digest.test(sha256)));
  assert.equal(record.rows.length,sizes.length);
  for(const [index,size] of sizes.entries()){
   const row=record.rows[index];
   if(workload==="tables")assert.deepEqual([row.rows,row.columns,row.cells],[size,size,size*size]);
   else if(workload==="table-boundary"){
    assert.deepEqual({rows:row.rows,columns:row.columns,cells:row.cells,propertyValues:row.propertyValues},size,
     "Expected the exact table property boundary fixture");
   }else if(workload==="document-envelope"){
    assert.deepEqual({paragraphs:row.paragraphs,topLevelBlocks:row.topLevelBlocks,
     aggregateTextBytes:row.aggregateTextBytes,maxTextLeafBytes:row.maxTextLeafBytes},size,
    "Expected the exact aggregate document text fixture");
   }else{
    assert.equal(row.paragraphs,size);
    assert.ok(Number.isSafeInteger(row.topLevelBlocks)&&row.topLevelBlocks>=size);
   }
   assert.ok(duration(row.openMs));
   assert.ok(Number.isSafeInteger(row.documentBytes)&&row.documentBytes>0);
   assert.match(row.documentSha256,digest);
   assert.equal(row.documentSha256,records[0].rows[index].documentSha256,"Browsers admitted different fixture bytes");
   assert.equal(row.documentBytes,records[0].rows[index].documentBytes,"Browsers reported different fixture lengths");
   assert.deepEqual(Object.keys(row.metrics).sort(),["paste","typing","undoPaste","undoTyping"]);
   for(const metric of Object.values(row.metrics))assert.ok(metric.samples===samples&&
    duration(metric.p50)&&duration(metric.p95)&&metric.p95>=metric.p50);
  }
 }
}

export function readInputPlaywrightMeasurements(report){
 const {expected,skipped,unexpected,flaky}=report.stats;
 assert.deepEqual([expected,skipped,unexpected,flaky],[candidateInputEngines.length,0,0,0]);
 const tests=report.suites.flatMap(suite=>suite.specs.flatMap(spec=>spec.tests));
 assert.deepEqual(tests.map(test=>test.projectName).sort(),[...candidateInputEngines].sort());
 return candidateInputEngines.map(engine=>{
  const test=tests.find(test=>test.projectName===engine);
  assert.deepEqual(test.results.map(result=>[result.status,result.retry]),[["passed",0]],engine);
  const attachments=test.results[0].attachments.filter(item=>item.name==="installed-input-latency");
  assert.equal(attachments.length,1,`Missing ${engine} input measurement`);
  assert.equal(attachments[0].contentType,"application/json");
  const result=JSON.parse(Buffer.from(attachments[0].body,"base64"));
  assert.equal(result.engine,engine);
  return result;
 });
}

function readArtifact(directory,stage,path){
 const record=stage?.artifacts.find(item=>item.path===path);
 const retainedPath=`artifacts/${stage?.id}/${path}`;
 assert.equal(record?.retainedPath,retainedPath,`Missing retained installed input evidence for ${path}`);
 const bytes=readFileSync(resolve(directory,retainedPath));
 const sha256=createHash("sha256").update(bytes).digest("hex");
 assert.equal(sha256,record.sha256);
 return {sha256,value:JSON.parse(bytes)};
}

export function verifyInstalledInputStage(directory,stage,preceding,source,options){
 const {value:evidence}=readArtifact(directory,stage,installedInputReport);
 assert.equal(evidence.format,"breditor/installed-input-performance");
 assert.equal(evidence.formatVersion,1);
 assert.deepEqual(evidence.source,source);
 const producer=preceding.find(item=>item.id===producerId);
 assert.equal(producer?.status,"passed","Missing installed SDK producer for the input measurement");
 const {sha256,value:receipt}=readArtifact(directory,producer,receiptPath);
 assert.equal(evidence.installed.receiptSha256,sha256);
 assert.deepEqual(evidence.installed.archives,receipt.archiveEvidence.map(({name,filename,sha256})=>({name,filename,sha256})));
 assert.match(evidence.installed.bundleSha256,digest);
 assert.match(receipt.localWasmSha256,digest);
 assert.equal(evidence.installed.wasmSha256,receipt.localWasmSha256);
 assert.deepEqual(Object.keys(evidence.versions),candidateInputEngines);
 assert.deepEqual(Object.keys(evidence.workloads),installedInputWorkloads,"Missing or unexpected installed input workloads");
 for(const workload of installedInputWorkloads){
  const {value}=readArtifact(directory,stage,inputPlaywrightReport(workload));
  const measurements=readInputPlaywrightMeasurements(value);
  assert.deepEqual(evidence.workloads[workload],measurements,"Measurements differ from the Playwright run");
  verifyInputMeasurements(measurements,{workload,engines:candidateInputEngines,
   wasmSha256:receipt.localWasmSha256,versions:evidence.versions});
  verifyInputBudgets(measurements,workload,options);
 }
 const retainedBundle=readArtifact(directory,stage,installedInputBundle);
 assert.equal(evidence.replayBundleSha256,retainedBundle.sha256,"Input performance report names a different replay bundle");
 const assets=readInstalledInputBundle(retainedBundle.value,evidence.workloads);
 return {evidence,assets};
}
