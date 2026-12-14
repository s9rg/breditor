/** Clean-installed SDK qualification for editing and network workloads. Never publishes. */
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdirSync,readFileSync,realpathSync,rmSync} from "node:fs";
import {resolve,dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {fourPeerRelayCases} from "../experiments/editor-browser/relay-raster-workload.mjs";
import {relayNoticePaths} from "./build-relay-notices.mjs";
import {fileEvidence,saveEvidence} from "./candidate-release/evidence.mjs";
import {copyInstalledEditorArchives} from "./candidate-release/installed-editor-archives.mjs";
import {
 installedEditorBrowserBatches,installedEditorBrowserDiagnostics,installedEditorBrowserDiscoveryPath,
 installedEditorBrowserFormat,installedEditorBrowserFormatVersion,installedEditorBrowserPath,
 installedEditorBrowserResultPath,installedEditorFourPeer,installedEditorReceiptPath,
 validateInstalledEditorBrowserBatch,validateInstalledEditorNetworkParity,
} from "./candidate-release/installed-editor-browser-report.mjs";

export {editorBrowserRuns} from "./candidate-release/installed-editor-browser-report.mjs";
const root=resolve(dirname(fileURLToPath(import.meta.url)),".."),configuration="experiments/editor-browser/playwright.config.mjs";
const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");
export function editorBrowserPlan({fourPeer=false}={}){
 const batches=installedEditorBrowserBatches(root,{fourPeer});
 const titles=Object.values(fourPeerRelayCases).map(title=>title.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"));
 const caseFlags=fourPeer?["--grep",`(?:${titles.join("|")})$`]:[];
 const runs=batches.map(({files,projects})=>{
  const filters=files.map(name=>`(^|[/\\\\])${name.replaceAll(".","\\.")}$`);
  const projectFlags=projects.length===1?["--project",projects[0]]:[];
  return [resolve(root,"node_modules/.bin/playwright"),["test","-c",configuration,...filters,...projectFlags,...caseFlags]];
 });
 return {batches,build:[process.execPath,["scripts/check-editor-package.mjs"]],runs};
}
export function installedBrowserEnvironment(report,environment=process.env){
 if(typeof report?.consumer!=="string"||!report.consumer)throw Error("Missing freshly installed editor consumer");
 return {...environment,BREDITOR_EDITOR_CONSUMER:realpathSync(report.consumer)};
}
export function candidateBrowserRelay(repository=root){
 const {nativeBuild}=JSON.parse(readFileSync(resolve(repository,relayNoticePaths[0]),"utf8"));
 const {target,profile,features,executableSha256}=nativeBuild??{};
 if(typeof target!=="string"||!/^[a-zA-Z0-9_]+(?:-[a-zA-Z0-9_]+)+$/.test(target)||
  profile!=="release"||!Array.isArray(features)||features.length!==1||features[0]!=="server"||
  typeof executableSha256!=="string"||!/^[a-f0-9]{64}$/.test(executableSha256)){
  throw Error("Invalid candidate relay build inventory");
 }
 const executable=process.platform==="win32"?"breditor-collab-relay.exe":"breditor-collab-relay";
 const path=resolve(repository,"target/owned-history-relay-native",target,"release",executable);
 if(sha256(readFileSync(path))!==executableSha256){
  throw Error("Candidate browser relay differs from its build inventory");
 }
 return path;
}
export function runInstalledEditorBrowserBatch(batch,[command,args],env,{fourPeer=false}={}){
 mkdirSync(resolve(root,installedEditorBrowserDiagnostics),{recursive:true});
 const discoveryPath=resolve(root,installedEditorBrowserDiscoveryPath);
 const resultPath=resolve(root,installedEditorBrowserResultPath);
 rmSync(resultPath,{force:true});
 rmSync(discoveryPath,{force:true});
 const invoke=(output,flags,stdio)=>execFileSync(command,[...args,...flags],{
  cwd:root,env:{...env,PLAYWRIGHT_JSON_OUTPUT_FILE:output},stdio,shell:false,
 });
 const readReport=path=>{
  const actual=fileEvidence(root,path),bytes=readFileSync(resolve(root,path));
  assert.equal(sha256(bytes),actual.sha256,"Installed editor browser report changed while reading it");
  return JSON.parse(bytes);
 };
 invoke(discoveryPath,["--list","--reporter=json"],["ignore","ignore","inherit"]);
 const discovery=readReport(installedEditorBrowserDiscoveryPath);
 invoke(resultPath,["--reporter=line,json"],"inherit");
 const report=readReport(installedEditorBrowserResultPath);
 validateInstalledEditorBrowserBatch(batch,discovery,report,{fourPeer});
 return {...batch,discovery,report};
}

if(process.argv[1]&&realpathSync(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2),dryRun=args.at(-1)==="--dry-run";
 if(dryRun)args.pop();
 const fourPeer=args.length===1&&args[0]==="--four-peer";
 const candidateRelay=fourPeer||(args.length===1&&args[0]==="--candidate-relay");
 if(args.length&&!candidateRelay)throw Error("Usage: node scripts/check-editor-browser.mjs [--candidate-relay | --four-peer] [--dry-run]");
 const plan=editorBrowserPlan({fourPeer});
 if(dryRun)console.log(JSON.stringify({executed:false,...plan},null,2));
 else {
  const relay=candidateRelay?candidateBrowserRelay():undefined;
  const options={cwd:root,stdio:"inherit",shell:false};
  execFileSync(...plan.build,options);
  const receipt=readFileSync(resolve(root,installedEditorReceiptPath));
  const installation=JSON.parse(receipt);
  const env=installedBrowserEnvironment(installation);
  if(relay){
   env.BREDITOR_BROWSER_RELAY_EXE=relay;
   const relaySha256=sha256(readFileSync(relay));
   const batches=plan.runs.map((run,index)=>runInstalledEditorBrowserBatch(plan.batches[index],run,env,{fourPeer}));
   validateInstalledEditorNetworkParity(batches);
   const installationSha256=sha256(receipt);
   assert.equal(fileEvidence(root,installedEditorReceiptPath).sha256,installationSha256,"Editor install report changed during its browser tests");
   assert.equal(sha256(readFileSync(relay)),relaySha256,"Native relay changed during the installed browser tests");
   copyInstalledEditorArchives(root,installation);
   saveEvidence(resolve(root,fourPeer?installedEditorFourPeer.path:installedEditorBrowserPath),{
    format:fourPeer?installedEditorFourPeer.format:installedEditorBrowserFormat,
    formatVersion:fourPeer?installedEditorFourPeer.formatVersion:installedEditorBrowserFormatVersion,installationSha256,relaySha256,batches,
   });
  }else{
   for(const [command,arguments_] of plan.runs)execFileSync(command,arguments_,{...options,env});
  }
 }
}
