/** Bind installed editor browser qualification to its selected cases and packaged inputs. */
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {existsSync,readFileSync,readdirSync} from "node:fs";
import {resolve} from "node:path";
import {fourPeerRelayAccounts,fourPeerRelayCases,fourPeerRelayMeasurement} from "../../experiments/editor-browser/relay-raster-workload.mjs";
import {relayNoticePaths} from "../build-relay-notices.mjs";
import {fileEvidence} from "./evidence.mjs";
import {usesInstalledEditorArchiveEvidence,verifyInstalledEditorArchives} from "./installed-editor-archives.mjs";
import {performanceReference} from "./performance-reference.mjs";
import {validateSharedBrowserDiscovery,validateSharedBrowserReport} from "./shared-browser-report.mjs";

export const installedEditorBrowserStage="installed-editor-browser-matrix";
export const installedEditorReceiptPath="target/editor-installed-consumer.json";
export const installedEditorBrowserPath="target/installed-editor-browser-report.json";
export const installedEditorBrowserDiagnostics="target/installed-editor-browser-diagnostics";
export const installedEditorBrowserDiscoveryPath=`${installedEditorBrowserDiagnostics}/discovery.json`;
export const installedEditorBrowserResultPath=`${installedEditorBrowserDiagnostics}/result.json`;
export const installedEditorBrowserFormat="breditor/installed-editor-browser";
export const installedEditorBrowserFormatVersion=2;
export const installedEditorFourPeer=Object.freeze({
 profile:"editor-four-peer-performance",stage:"installed-editor-four-peer-performance",
 path:"target/installed-editor-four-peer-report.json",format:"breditor/installed-editor-four-peer",formatVersion:1,
});
const projects=Object.freeze(["chromium","firefox","webkit"]);
const network="shared-structural-network.spec.mjs";
// Hosted runners vary by CPU generation, so they have their own limits (owner decision 2026-12-30).
const fourPeerBudgetsMs=Object.freeze({
 desktop:Object.freeze({offlineRasterCommitMs:300,offlineReplayMs:3_000,relayRestartMs:1_000}),
 hosted:Object.freeze({offlineRasterCommitMs:500,offlineReplayMs:5_000,relayRestartMs:1_500}),
});
const standaloneSpecs=new Set([
 "atom-edit.spec.mjs","code-exit.spec.mjs","flow-navigation.spec.mjs","general-range.spec.mjs",
 "selection-formatting.spec.mjs","shared-crash-profiles.spec.mjs","shared-lifecycle.spec.mjs",
 "shared-structural-v2.spec.mjs",
]);
const marker="scripts/candidate-release/installed-editor-browser-report.mjs";

export const usesInstalledEditorBrowserEvidence=root=>existsSync(resolve(root,marker));

/** Every discovered file appears once, with all three engines in each invocation. */
export function editorBrowserRuns(discovered){
 if(!Array.isArray(discovered)||!discovered.length||discovered.some(name=>typeof name!=="string"||!/^[a-z0-9-]+\.spec\.mjs$/.test(name))||new Set(discovered).size!==discovered.length)throw Error("Invalid installed SDK browser inventory");
 if(!discovered.includes(network)||discovered.length<2)throw Error("Missing installed SDK editing/network coverage");
 // Keep the original per-case and global deadlines while bounding each process.
 const standalone=discovered.filter(name=>standaloneSpecs.has(name)||name.startsWith("shared-typing-")||name.startsWith("layout-")).sort();
 const editing=discovered.filter(name=>name!==network&&!standalone.includes(name)).sort(),runs=[];
 for(let start=0;start<editing.length;start+=4)runs.push(editing.slice(start,start+4));
 return [...runs,...standalone.map(name=>[name]),[network]];
}

export function installedEditorBrowserBatches(root,{fourPeer=false}={}){
 const networkBatches=projects.map(project=>({files:[network],projects:[project]}));
 if(fourPeer)return networkBatches;
 const runs=editorBrowserRuns(readdirSync(resolve(root,"experiments/editor-browser")).filter(name=>name.endsWith(".spec.mjs")));
 return runs.flatMap(files=>files[0]===network?networkBatches:[{files,projects}]);
}

export function validateInstalledEditorBrowserBatch({files,projects},discovery,report,{fourPeer=false}={}){
 const cases=validateSharedBrowserDiscovery(discovery,report,new Map(files.map(file=>[file,projects])));
 if(fourPeer){
  const titles=Object.values(fourPeerRelayCases).sort();
  assert.equal(cases.length,titles.length,"Wrong number of focused four-peer cases");
  assert.deepEqual((report.suites[0].specs??[]).map(spec=>spec.title).sort(),titles,"Wrong focused four-peer cases");
 }
 return cases.length;
}

function validateTimingPhases(phases,fields,elapsedMs,metric){
 assert.deepEqual(Object.keys(phases??{}).sort(),[...fields].sort(),`Invalid four-peer phase fields for ${metric}`);
 const durations=fields.map(field=>phases[field]);
 assert.ok(durations.every(value=>Number.isFinite(value)&&value>=0),`Invalid four-peer phase durations for ${metric}`);
 // The phases share the aggregate clock. Allow floating-point subtraction and summation error.
 const total=durations.reduce((sum,duration)=>sum+duration,0);
 assert.ok(Math.abs(total-elapsedMs)<=1e-6,`Four-peer phase sum differs from ${metric}`);
}

function fourPeerMeasurement(batch,title){
 const [browser]=batch.projects;
 const suite=batch.report.suites.find(({file})=>file===network);
 const cases=suite.specs.filter(spec=>spec.title===title);
 assert.equal(cases.length,1,`Missing unique four-peer recovery case for ${browser}`);
 const attachments=(cases[0].tests[0].results[0].attachments??[]).filter(item=>item.name===fourPeerRelayMeasurement.attachment);
 assert.equal(attachments.length,1,`Missing unique four-peer recovery measurement for ${browser}`);
 const {body,contentType}=attachments[0];
 assert.ok(contentType==="application/json"&&typeof body==="string"&&body.length<=4096,"Invalid four-peer recovery attachment");
 const sample=JSON.parse(Buffer.from(body,"base64"));
 const {format,formatVersion,host,raster,checkpointBytes}=sample;
 assert.equal(format,fourPeerRelayMeasurement.format);
 assert.equal(formatVersion,fourPeerRelayMeasurement.formatVersion);
 assert.deepEqual([sample.browser,sample.peers,sample.round],[browser,fourPeerRelayAccounts.length,1]);
 assert.match(sample.browserVersion,/^\d+(?:\.\d+)+$/u);
 assert.ok([sample.platform,sample.arch,host.cpu,host.osRelease].every(value=>typeof value==="string"&&value.trim()),"Missing four-peer benchmark host identity");
 assert.ok([host.logicalCpus,host.memoryBytes,checkpointBytes].every(value=>Number.isSafeInteger(value)&&value>0),"Invalid four-peer host or checkpoint size");
 assert.deepEqual([raster.width,raster.height],[2048,1536]);
 assert.ok(Number.isSafeInteger(raster.encodedBytes)&&raster.encodedBytes>9*1024*1024&&raster.encodedBytes<=10*1024*1024,"Invalid four-peer raster size");
 assert.match(raster.sha256,/^[a-f0-9]{64}$/u);
 assert.ok([sample.initialConvergenceMs,sample.offlineRasterCommitMs,sample.offlineReopenMs,sample.offlineReplayMs,sample.relayRestartMs]
  .every(value=>Number.isFinite(value)&&value>0),"Invalid four-peer recovery timings");
 validateTimingPhases(sample.offlineRasterCommitPhasesMs,["admissionAndInsert","journalFlush","checkpointAndHistoryRead"],
  sample.offlineRasterCommitMs,"offlineRasterCommitMs");
 validateTimingPhases(sample.offlineReplayPhasesMs,["reconnectAndUpload","documentConvergence","renderedRaster","captionChecks"],
  sample.offlineReplayMs,"offlineReplayMs");
 assert.ok([sample.exactOfflineReopen,sample.exactRenderedRaster,sample.exactRelayRasterAfterRestart,sample.selectiveUndoRedo]
  .every(value=>value===true),"Incomplete four-peer recovery proof");
 return sample;
}

function verifyFourPeerBudgets(samples,{requireHosted}){
 const missed=[];
 for(const sample of samples){
  const reference=performanceReference(sample,{requireHosted});
  if(!reference)continue;
  const mode=sample.peerEngines?"mixed-engine":"same-engine";
  for(const [metric,limit] of Object.entries(fourPeerBudgetsMs[reference])){
   if(sample[metric]>limit)missed.push(`${sample.browser} ${mode} ${metric} ${sample[metric]} ms exceeds ${limit} ms`);
  }
 }
 assert.ok(missed.length===0,`Four-peer relay timings exceed the approved V1 budgets:\n${missed.join("\n")}`);
}

export function validateInstalledEditorNetworkParity(batches,{checkPerformance=false,requireHosted=false}={}){
 const networkBatches=batches.filter(({files})=>files[0]===network);
 const cases=networkBatches.map(({projects,report})=>
  validateSharedBrowserReport(report,new Map([[network,projects]])).get(network));
 for(const engineCases of cases.slice(1)){
  assert.deepEqual(engineCases,cases[0],"Installed network cases differ between browser projects");
 }
 assert.deepEqual(networkBatches.flatMap(batch=>batch.projects),projects,"Missing four-peer browser projects");
 const single=networkBatches.map(batch=>fourPeerMeasurement(batch,fourPeerRelayCases.single));
 const mixed=networkBatches.map(batch=>fourPeerMeasurement(batch,fourPeerRelayCases.mixed));
 const versions=new Map(single.map(sample=>[sample.browser,sample.browserVersion]));
 for(const sample of single)assert.equal(sample.peerEngines,undefined,"Single-engine measurements must come from the single-engine case");
 for(const sample of mixed){
  assert.equal(sample.browserVersion,versions.get(sample.browser),"Mixed-engine measurement uses a different project browser build");
  const peers=sample.peerEngines;
  assert.ok(Array.isArray(peers),"Missing mixed-engine peer inventory");
  assert.deepEqual(peers.map(peer=>peer.principal),fourPeerRelayAccounts);
  assert.deepEqual(peers.map(peer=>peer.engine),[sample.browser,...projects.filter(project=>project!==sample.browser),sample.browser]);
  assert.deepEqual(peers.map(peer=>peer.browserVersion),peers.map(peer=>versions.get(peer.engine)),"Mixed-engine peers use different browser builds");
 }
 const samples=[...single,...mixed];
 for(const sample of samples)assert.deepEqual(sample.raster,single[0].raster,"Four-peer runs used different raster bytes");
 // The functional matrix retains all validated samples for the release coverage review.
 if(checkPerformance||requireHosted)verifyFourPeerBudgets(samples,{requireHosted});
}

function readRetained(directory,stage,path){
 const artifact=stage.artifacts.find(item=>item.path===path);
 const retained=`artifacts/${stage.id}/${path}`;
 assert.ok(artifact?.retainedPath===retained,`Missing retained installed editor browser evidence for ${path}`);
 const actual=fileEvidence(directory,retained);
 const bytes=readFileSync(resolve(directory,retained));
 const sha256=createHash("sha256").update(bytes).digest("hex");
 assert.ok(bytes.length===artifact.bytes&&sha256===actual.sha256&&sha256===artifact.sha256,
  `Retained installed editor browser evidence changed for ${path}`);
 return {bytes,sha256};
}

export function verifyInstalledEditorBrowserStage(root,directory,stage,preceding,options){
 const fourPeer=stage.id===installedEditorFourPeer.stage;
 if(!fourPeer&&(stage.id!==installedEditorBrowserStage||!usesInstalledEditorBrowserEvidence(root)))return;
 const evidence=JSON.parse(readRetained(directory,stage,fourPeer?installedEditorFourPeer.path:installedEditorBrowserPath).bytes);
 assert.equal(evidence.format,fourPeer?installedEditorFourPeer.format:installedEditorBrowserFormat);
 assert.equal(evidence.formatVersion,fourPeer?installedEditorFourPeer.formatVersion:installedEditorBrowserFormatVersion);
 const installation=readRetained(directory,stage,installedEditorReceiptPath);
 assert.equal(evidence.installationSha256,installation.sha256,"Browser report belongs to another editor installation");
 if(fourPeer||usesInstalledEditorArchiveEvidence(root)){
  verifyInstalledEditorArchives(JSON.parse(installation.bytes),path=>readRetained(directory,stage,path).bytes);
 }
 const relayStage=preceding.find(producer=>producer.id==="relay-native-dependency-notices"&&producer.status==="passed");
 assert.ok(relayStage,"Missing preceding installed editor browser relay build");
 const relay=JSON.parse(readRetained(directory,relayStage,relayNoticePaths[0]).bytes);
 assert.match(evidence.relaySha256,/^[a-f0-9]{64}$/u);
 assert.equal(evidence.relaySha256,relay.nativeBuild.executableSha256,"Installed editor browser relay differs from the inventoried build");
 const batches=installedEditorBrowserBatches(root,{fourPeer});
 assert.deepEqual(evidence.batches.map(({files,projects})=>({files,projects})),batches,"Installed editor browser batches differ from the candidate");
 for(const batch of evidence.batches)validateInstalledEditorBrowserBatch(batch,batch.discovery,batch.report,{fourPeer});
 validateInstalledEditorNetworkParity(evidence.batches,options);
}
