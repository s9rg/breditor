/** Bind installed editor browser qualification to the full case inventory and its packaged inputs. */
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {existsSync,readFileSync,readdirSync} from "node:fs";
import {resolve} from "node:path";
import {relayNoticePaths} from "../build-relay-notices.mjs";
import {fileEvidence} from "./evidence.mjs";
import {validateSharedBrowserDiscovery,validateSharedBrowserReport} from "./shared-browser-report.mjs";

export const installedEditorBrowserStage="installed-editor-browser-matrix";
export const installedEditorReceiptPath="target/editor-installed-consumer.json";
export const installedEditorBrowserPath="target/installed-editor-browser-report.json";
export const installedEditorBrowserDiagnostics="target/installed-editor-browser-diagnostics";
export const installedEditorBrowserDiscoveryPath=`${installedEditorBrowserDiagnostics}/discovery.json`;
export const installedEditorBrowserResultPath=`${installedEditorBrowserDiagnostics}/result.json`;
export const installedEditorBrowserFormat="breditor/installed-editor-browser";
export const installedEditorBrowserFormatVersion=2;
const projects=Object.freeze(["chromium","firefox","webkit"]);
const network="shared-structural-network.spec.mjs";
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

export function installedEditorBrowserBatches(root){
 const runs=editorBrowserRuns(readdirSync(resolve(root,"experiments/editor-browser")).filter(name=>name.endsWith(".spec.mjs")));
 return runs.flatMap(files=>files[0]===network
  ?projects.map(project=>({files,projects:[project]}))
  :[{files,projects}]);
}

export function validateInstalledEditorBrowserBatch({files,projects},discovery,report){
 return validateSharedBrowserDiscovery(discovery,report,new Map(files.map(file=>[file,projects]))).length;
}

export function validateInstalledEditorNetworkParity(batches){
 const cases=batches.filter(({files})=>files[0]===network).map(({projects,report})=>
  validateSharedBrowserReport(report,new Map([[network,projects]])).get(network));
 for(const engineCases of cases.slice(1)){
  assert.deepEqual(engineCases,cases[0],"Installed network cases differ between browser projects");
 }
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

export function verifyInstalledEditorBrowserStage(root,directory,stage,preceding){
 if(stage.id!==installedEditorBrowserStage||!usesInstalledEditorBrowserEvidence(root))return;
 const evidence=JSON.parse(readRetained(directory,stage,installedEditorBrowserPath).bytes);
 assert.equal(evidence.format,installedEditorBrowserFormat);
 assert.equal(evidence.formatVersion,installedEditorBrowserFormatVersion);
 const installation=readRetained(directory,stage,installedEditorReceiptPath);
 assert.equal(evidence.installationSha256,installation.sha256,"Browser report belongs to another editor installation");
 const relayStage=preceding.find(producer=>producer.id==="relay-native-dependency-notices"&&producer.status==="passed");
 assert.ok(relayStage,"Missing preceding installed editor browser relay build");
 const relay=JSON.parse(readRetained(directory,relayStage,relayNoticePaths[0]).bytes);
 assert.match(evidence.relaySha256,/^[a-f0-9]{64}$/u);
 assert.equal(evidence.relaySha256,relay.nativeBuild.executableSha256,"Installed editor browser relay differs from the inventoried build");
 const batches=installedEditorBrowserBatches(root);
 assert.deepEqual(evidence.batches.map(({files,projects})=>({files,projects})),batches,"Installed editor browser batches differ from the candidate");
 for(const batch of evidence.batches)validateInstalledEditorBrowserBatch(batch,batch.discovery,batch.report);
 validateInstalledEditorNetworkParity(evidence.batches);
}
