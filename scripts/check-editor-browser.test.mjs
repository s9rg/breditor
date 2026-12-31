import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdirSync,mkdtempSync,readdirSync,readFileSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";
import {fileURLToPath} from "node:url";
import config from "../experiments/editor-browser/playwright.config.mjs";
import sharedToolbarConfig from "../experiments/editor-browser-shared-toolbar/playwright.config.mjs";
import {editorBrowserPort} from "../experiments/editor-browser/port.mjs";
import {fourPeerRelayAccounts,fourPeerRelayCases,fourPeerRelayMeasurement} from "../experiments/editor-browser/relay-raster-workload.mjs";
import {candidateBrowserRelay,editorBrowserRuns,editorBrowserPlan,installedBrowserEnvironment} from "./check-editor-browser.mjs";
import {copyInstalledEditorArchives,installedEditorArchivePaths} from "./candidate-release/installed-editor-archives.mjs";
import {
 installedEditorBrowserBatches,installedEditorBrowserFormat,installedEditorBrowserFormatVersion,installedEditorBrowserPath,installedEditorBrowserStage,
 installedEditorFourPeer,installedEditorReceiptPath,validateInstalledEditorBrowserBatch,validateInstalledEditorNetworkParity,verifyInstalledEditorBrowserStage,
} from "./candidate-release/installed-editor-browser-report.mjs";
import {relayNoticePaths} from "./build-relay-notices.mjs";

const browserProjects=["chromium","firefox","webkit"];
const sharedToolbarSpec="layout-shared-rtl-toolbar.spec.mjs";
const browserReport=(file,projects,titles)=>({
 errors:[],stats:{expected:projects.length*titles.length,skipped:0,unexpected:0,flaky:0},
 suites:[{file,title:file,specs:titles.flatMap((title,index)=>projects.map(project=>({file,title,
  id:`${project}-${index}`,line:index+1,column:1,tests:[{projectName:project,projectId:project,status:"expected",
   expectedStatus:"passed",results:[{status:"passed"}]}],
 })))}],
});

function networkReport(file,project,revise=sample=>sample){
 const report=browserReport(file,[project],Object.values(fourPeerRelayCases));
 for(const spec of report.suites[0].specs){
  const sample={
   format:fourPeerRelayMeasurement.format,formatVersion:fourPeerRelayMeasurement.formatVersion,
   browser:project,browserVersion:"123.0",peers:4,round:1,platform:"linux",arch:"x64",
   host:{cpu:"Example CPU",logicalCpus:4,memoryBytes:16_000_000_000,osRelease:"6.0"},
   raster:{width:2048,height:1536,encodedBytes:9_441_668,sha256:"a".repeat(64)},checkpointBytes:9201,
   initialConvergenceMs:120,offlineRasterCommitMs:24,offlineReopenMs:37,offlineReplayMs:82,relayRestartMs:45,
   exactOfflineReopen:true,exactRenderedRaster:true,exactRelayRasterAfterRestart:true,selectiveUndoRedo:true,
  };
  if(spec.title===fourPeerRelayCases.mixed){
   const engines=[project,...browserProjects.filter(browser=>browser!==project),project];
   sample.peerEngines=fourPeerRelayAccounts.map((principal,index)=>({principal,engine:engines[index],browserVersion:"123.0"}));
  }
  const measured=revise(sample),rasterQuarter=measured.offlineRasterCommitMs/4,replayQuarter=measured.offlineReplayMs/4;
  measured.offlineRasterCommitPhasesMs={admissionAndInsert:rasterQuarter*2,journalFlush:rasterQuarter,checkpointAndHistoryRead:rasterQuarter};
  measured.offlineReplayPhasesMs={reconnectAndUpload:replayQuarter,documentConvergence:replayQuarter,renderedRaster:replayQuarter,captionChecks:replayQuarter};
  spec.tests[0].results[0].attachments=[{
   name:fourPeerRelayMeasurement.attachment,contentType:"application/json",body:Buffer.from(JSON.stringify(measured)).toString("base64"),
  }];
 }
 return report;
}

test("release review enforces each timing across all six four-peer measurements",()=>{
 const file="shared-structural-network.spec.mjs";
 const batches=revise=>browserProjects.map(project=>({files:[file],projects:[project],report:networkReport(file,project,revise)}));
 const hosted=sample=>({...sample,host:{...sample.host,cpu:"Intel(R) Xeon(R) 6975P-C"},
  offlineRasterCommitMs:500,offlineReplayMs:5_000,relayRestartMs:1_500});
 validateInstalledEditorNetworkParity(batches(hosted),{requireHosted:true});
 const slow=sample=>{
  const measured=hosted(sample);
  if(sample.browser==="webkit"&&sample.peerEngines)measured.offlineRasterCommitMs=500.1;
  if(sample.browser==="chromium"&&!sample.peerEngines)measured.offlineReplayMs=5_001;
  if(sample.browser==="firefox"&&sample.peerEngines)measured.relayRestartMs=1_501;
  return measured;
 };
 validateInstalledEditorNetworkParity(batches(slow));
 assert.throws(()=>validateInstalledEditorNetworkParity(batches(slow),{requireHosted:true}),error=>{
  assert.match(error.message,/webkit mixed-engine offlineRasterCommitMs 500\.1 ms exceeds 500 ms/u);
  assert.match(error.message,/chromium same-engine offlineReplayMs 5001 ms exceeds 5000 ms/u);
  assert.match(error.message,/firefox mixed-engine relayRestartMs 1501 ms exceeds 1500 ms/u);
  return true;
 });
 const ordinary=batches(sample=>({...slow(sample),host:sample.host}));
 validateInstalledEditorNetworkParity(ordinary,{checkPerformance:true});
 assert.throws(()=>validateInstalledEditorNetworkParity(ordinary,{requireHosted:true}),/requires a four-vCPU x86-64 Linux EPYC or Xeon runner/u);
 const onDesktop=timings=>batches(sample=>({...sample,...timings,platform:"darwin",arch:"arm64",host:{...sample.host,cpu:"Apple M1 Pro"}}));
 const desktop=onDesktop({offlineRasterCommitMs:300,offlineReplayMs:3_000,relayRestartMs:1_000});
 validateInstalledEditorNetworkParity(desktop,{checkPerformance:true});
 for(const [metric,value,message] of [
  ["offlineRasterCommitMs",300.1,/offlineRasterCommitMs 300\.1 ms exceeds 300 ms/u],
  ["offlineReplayMs",3_001,/offlineReplayMs 3001 ms exceeds 3000 ms/u],
  ["relayRestartMs",1_001,/relayRestartMs 1001 ms exceeds 1000 ms/u],
 ])assert.throws(()=>validateInstalledEditorNetworkParity(onDesktop({[metric]:value}),{checkPerformance:true}),message);
 assert.throws(()=>validateInstalledEditorNetworkParity(desktop,{requireHosted:true}),/requires a four-vCPU x86-64 Linux EPYC or Xeon runner/u);
});

test("four-peer phase receipts partition the existing raster commit and offline replay totals",()=>{
 const file="shared-structural-network.spec.mjs";
 const withSample=edit=>{
  const batches=browserProjects.map(project=>({files:[file],projects:[project],report:networkReport(file,project)}));
  const [attachment]=batches[0].report.suites[0].specs[0].tests[0].results[0].attachments;
  const sample=JSON.parse(Buffer.from(attachment.body,"base64"));
  edit(sample);
  attachment.body=Buffer.from(JSON.stringify(sample)).toString("base64");
  return batches;
 };
 validateInstalledEditorNetworkParity(withSample(sample=>{
  sample.offlineRasterCommitPhasesMs.admissionAndInsert+=sample.offlineRasterCommitPhasesMs.checkpointAndHistoryRead;
  sample.offlineRasterCommitPhasesMs.checkpointAndHistoryRead=0;
 }));
 for(const [edit,message] of [
  [sample=>delete sample.offlineRasterCommitPhasesMs,/phase fields for offlineRasterCommitMs/],
  [sample=>{sample.offlineReplayPhasesMs.extra=0;},/phase fields for offlineReplayMs/],
  [sample=>{sample.offlineRasterCommitPhasesMs.journalFlush=-1;},/phase durations for offlineRasterCommitMs/],
  [sample=>{sample.offlineReplayPhasesMs.captionChecks=null;},/phase durations for offlineReplayMs/],
  [sample=>{sample.offlineRasterCommitPhasesMs.admissionAndInsert+=0.001;},/phase sum differs from offlineRasterCommitMs/],
  [sample=>{sample.offlineReplayPhasesMs.renderedRaster+=0.001;},/phase sum differs from offlineReplayMs/],
 ])assert.throws(()=>validateInstalledEditorNetworkParity(withSample(edit)),message);
});

test("installed results must match discovery and pass once in every browser",()=>{
 const file="example.spec.mjs";
 const batch={files:[file],projects:browserProjects};
 const discovery=browserReport(file,browserProjects,["edited","reopened"]);
 assert.equal(validateInstalledEditorBrowserBatch(batch,discovery,discovery),6);
 assert.throws(()=>validateInstalledEditorBrowserBatch(batch,discovery,browserReport(file,browserProjects,["edited"])),/discovered case inventory/);
 const incomplete=browserReport(file,["chromium","webkit"],["edited","reopened"]);
 assert.throws(()=>validateInstalledEditorBrowserBatch(batch,incomplete,incomplete),/wrong project set/);
 assert.throws(()=>validateInstalledEditorBrowserBatch({...batch,files:[file,"omitted.spec.mjs"]},discovery,discovery),/omitted a planned spec file/);
 const retried=structuredClone(discovery);
 retried.suites[0].specs[0].tests[0].results.unshift({status:"failed"});
 assert.throws(()=>validateInstalledEditorBrowserBatch(batch,discovery,retried),/Missing passing shared browser result/);
});

test("focused discovery schedules exactly the established two cases for each engine",()=>{
 const {runs,batches}=editorBrowserPlan({fourPeer:true}),file="shared-structural-network.spec.mjs";
 assert.deepEqual(batches,browserProjects.map(project=>({files:[file],projects:[project]})));
 for(const [index,[,args]] of runs.entries()){
  const project=browserProjects[index],titles=Object.values(fourPeerRelayCases);
  assert.deepEqual(args.slice(4,7),["--project",project,"--grep"]);
  const filter=new RegExp(args[7]);
  assert.ok(titles.every(title=>filter.test(`${project} ${file} ${title}`)));
  assert.ok(!filter.test(`${project} ${file} reopens the original document`));
  const expected=browserReport(file,[project],titles);
  assert.equal(validateInstalledEditorBrowserBatch(batches[index],expected,expected,{fourPeer:true}),2);
  const extra=browserReport(file,[project],[...titles,"unrelated test"]);
  assert.throws(()=>validateInstalledEditorBrowserBatch(batches[index],extra,extra,{fourPeer:true}),/Wrong number of focused four-peer cases/);
  const renamed=browserReport(file,[project],[titles[0],"unrelated test"]);
  assert.throws(()=>validateInstalledEditorBrowserBatch(batches[index],renamed,renamed,{fourPeer:true}),/Wrong focused four-peer cases/);
 }
});

test("retained installed browser coverage requires the planned batches and exact relay and install receipts",()=>{
 const fixture=mkdtempSync(join(tmpdir(),"breditor-editor-browser-coverage-"));
 try{
  const root=join(fixture,"source"),results=join(fixture,"run");
  const write=(path,bytes)=>{mkdirSync(dirname(path),{recursive:true});writeFileSync(path,bytes);};
  write(join(root,"scripts/candidate-release/installed-editor-browser-report.mjs"),"");
  for(const file of ["example.spec.mjs",sharedToolbarSpec,"shared-structural-network.spec.mjs"]){
   write(join(root,"experiments/editor-browser",file),"");
  }
  const retain=(stage,path,value)=>{
   const retainedPath=`artifacts/${stage}/${path}`,bytes=Buffer.isBuffer(value)?value:Buffer.from(JSON.stringify(value));
   write(join(results,retainedPath),bytes);
   return {path,retainedPath,bytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")};
  };
  const relayId="relay-native-dependency-notices",relaySha256="d".repeat(64);
  const relay=retain(relayId,relayNoticePaths[0],{nativeBuild:{executableSha256:relaySha256}});
  const install=retain(installedEditorBrowserStage,installedEditorReceiptPath,{consumer:"fresh"});
  const batches=installedEditorBrowserBatches(root).map(batch=>{
   const [file]=batch.files;
   const report=file==="shared-structural-network.spec.mjs"
    ?networkReport(file,batch.projects[0]):browserReport(file,batch.projects,["reopened"]);
   return {...batch,discovery:report,report};
  });
  const evidence={format:installedEditorBrowserFormat,formatVersion:installedEditorBrowserFormatVersion,relaySha256,installationSha256:install.sha256,batches};
  const review=(value,installation=install,archives=[],options)=>verifyInstalledEditorBrowserStage(root,results,{id:installedEditorBrowserStage,
   artifacts:[installation,retain(installedEditorBrowserStage,installedEditorBrowserPath,value),...archives]},[{id:relayId,status:"passed",artifacts:[relay]}],options);
  review(evidence);
  assert.throws(()=>review(evidence,install,[],{requireHosted:true}),/requires a four-vCPU x86-64 Linux EPYC or Xeon runner/u);
  const withoutSharedToolbar=batches.filter(batch=>!batch.files.includes(sharedToolbarSpec));
  assert.equal(withoutSharedToolbar.length,batches.length-1);
  assert.throws(()=>review({...evidence,batches:withoutSharedToolbar}),/batches differ from the candidate/);
  assert.throws(()=>review({...evidence,installationSha256:"0".repeat(64)}),/another editor installation/);
  assert.throws(()=>review({...evidence,relaySha256:"0".repeat(64)}),/differs from the inventoried build/);
  assert.throws(()=>review({...evidence,batches:batches.slice(0,1)}),/batches differ from the candidate/);
  assert.throws(()=>review({...evidence,batches:[...batches.slice(0,-1),batches.at(-2)]}),/batches differ from the candidate/);
  const webkit=batches.at(-1),different=browserReport(webkit.files[0],webkit.projects,["another network case"]);
  assert.throws(()=>review({...evidence,batches:[...batches.slice(0,-1),{...webkit,discovery:different,report:different}]}),
   /network cases differ between browser projects/);
  const missing=structuredClone(evidence);
  missing.batches.at(-1).report.suites[0].specs[0].tests[0].results[0].attachments=[];
  assert.throws(()=>review(missing),/Missing unique four-peer recovery measurement/);
  const incomplete=structuredClone(evidence);
  const [attachment]=incomplete.batches.at(-1).report.suites[0].specs[1].tests[0].results[0].attachments;
  const sample=JSON.parse(Buffer.from(attachment.body,"base64"));
  attachment.body=Buffer.from(JSON.stringify({...sample,offlineReopenMs:null})).toString("base64");
  assert.throws(()=>review(incomplete),/Invalid four-peer recovery timings/);
  attachment.body=Buffer.from(JSON.stringify({...sample,peerEngines:sample.peerEngines.slice(0,3)})).toString("base64");
  assert.throws(()=>review(incomplete),/Expected values to be strictly deep-equal/);

  write(join(root,"scripts/candidate-release/installed-editor-archives.mjs"),"");
  const consumer=join(fixture,"fresh","consumer"),archives=join(fixture,"fresh","archives");
  mkdirSync(consumer,{recursive:true});
  const archiveEvidence=["browser","experimental-rich-content","collaboration","editor"].map(name=>{
   const version="1.0.0-rc.2",filename=`breditor-${name}-${version}.tgz`,bytes=Buffer.from(name);
   write(join(archives,filename),bytes);
   return {name:`@breditor/${name}`,version,filename,bytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex"),
    integrity:`sha512-${createHash("sha512").update(bytes).digest("base64")}`};
  });
  const installation={consumer,archiveEvidence,archives:archiveEvidence.map(({filename})=>join(archives,filename))};
  copyInstalledEditorArchives(root,installation);
  const retainedInstall=retain(installedEditorBrowserStage,installedEditorReceiptPath,installation);
  const retainedArchives=installedEditorArchivePaths.map(path=>retain(installedEditorBrowserStage,path,readFileSync(join(root,path))));
  const archiveEvidenceReport={...evidence,installationSha256:retainedInstall.sha256};
  review(archiveEvidenceReport,retainedInstall,retainedArchives);
  assert.throws(()=>review(archiveEvidenceReport,retainedInstall,retainedArchives.slice(1)),/Missing retained installed editor browser evidence/);
  const differentArchive=retain(installedEditorBrowserStage,installedEditorArchivePaths[0],Buffer.from("browsEr"));
  assert.throws(()=>review(archiveEvidenceReport,retainedInstall,[differentArchive,...retainedArchives.slice(1)]),/Installed editor archive hash differs/);

  const focused=installedEditorFourPeer;
  const focusedInstall=retain(focused.stage,installedEditorReceiptPath,installation);
  const focusedArchives=installedEditorArchivePaths.map(path=>retain(focused.stage,path,readFileSync(join(root,path))));
  const focusedBatches=revise=>installedEditorBrowserBatches(root,{fourPeer:true}).map(batch=>{
   const report=networkReport(batch.files[0],batch.projects[0],sample=>revise({...sample,host:{...sample.host,cpu:"AMD EPYC 7763"}}));
   return {...batch,discovery:report,report};
  });
  const focusedEvidence={format:focused.format,formatVersion:focused.formatVersion,relaySha256,installationSha256:focusedInstall.sha256,
   batches:focusedBatches(sample=>sample)};
  const reviewFocused=(value,archives=focusedArchives)=>verifyInstalledEditorBrowserStage(root,results,{id:focused.stage,
   artifacts:[focusedInstall,retain(focused.stage,focused.path,value),...archives]},[{id:relayId,status:"passed",artifacts:[relay]}],{requireHosted:true});
  reviewFocused(focusedEvidence);
  assert.throws(()=>reviewFocused(focusedEvidence,focusedArchives.slice(1)),/Missing retained installed editor browser evidence/);
  assert.throws(()=>review({...focusedEvidence,installationSha256:retainedInstall.sha256},retainedInstall,retainedArchives),/Expected values to be strictly equal/);
  assert.throws(()=>reviewFocused({...focusedEvidence,batches}),/batches differ from the candidate/);
  assert.throws(()=>reviewFocused({...focusedEvidence,batches:focusedBatches(sample=>({...sample,offlineReplayMs:5_001}))}),/offlineReplayMs 5001 ms exceeds 5000 ms/);
 }finally{rmSync(fixture,{recursive:true,force:true});}
});
test("the installed consumer and Playwright use the same configurable loopback port",async()=>{
 const previous=process.env.BREDITOR_EDITOR_PORT;
 try{
  delete process.env.BREDITOR_EDITOR_PORT;
  assert.equal(editorBrowserPort(),49784);
  process.env.BREDITOR_EDITOR_PORT="50818";
  const {default:configured}=await import("../experiments/editor-browser/playwright.config.mjs?custom-port");
  assert.equal(configured.use.baseURL,"http://127.0.0.1:50818");
  assert.equal(configured.webServer.url,"http://127.0.0.1:50818/");
  assert.equal(editorBrowserPort(),50818);
  for(const value of ["", "invalid", "0", "65536", "50818.5"])assert.throws(()=>editorBrowserPort(value),/Invalid installed editor browser port/);
 }finally{
  if(previous===undefined)delete process.env.BREDITOR_EDITOR_PORT;
  else process.env.BREDITOR_EDITOR_PORT=previous;
 }
});
test("installed SDK matrices preserve the configured deadlines and retries",()=>{
 const names=readdirSync(new URL("../experiments/editor-browser",import.meta.url)).filter(n=>n.endsWith(".spec.mjs")),runs=editorBrowserRuns(names);
 assert.deepEqual(runs.flat().sort(),names.sort());assert.deepEqual(runs.at(-1),["shared-structural-network.spec.mjs"]);
 assert.ok(runs.slice(0,-1).every(run=>run.length<=4));
 assert.deepEqual(config.projects.map(project=>project.name),["chromium","firefox","webkit"]);assert.equal(config.retries,0);assert.equal(config.timeout,60_000);assert.equal(config.globalTimeout,600_000);
 for(const [_command,args]of editorBrowserPlan().runs)for(const flag of ["--timeout","--global-timeout","--retries"])assert.equal(args.includes(flag),false);
 const source=readFileSync(new URL("./check-editor-browser.mjs",import.meta.url),"utf8");assert.ok(source.includes("execFileSync(...plan.build,options)"));assert.ok(source.includes("shell:false"));
});
test("editing partition is deterministic and complete beyond one bounded batch",()=>{
 const names=["z.spec.mjs","a.spec.mjs","d.spec.mjs","b.spec.mjs","c.spec.mjs","shared-structural-network.spec.mjs"];
 assert.deepEqual(editorBrowserRuns(names),[["a.spec.mjs","b.spec.mjs","c.spec.mjs","d.spec.mjs"],["z.spec.mjs"],["shared-structural-network.spec.mjs"]]);
 assert.deepEqual(editorBrowserRuns([...names].reverse()),editorBrowserRuns(names));
});
test("an ambiguous or incomplete SDK matrix inventory rejects instead of hiding cases",()=>{
 for(const value of [[],["x.spec.mjs"],["shared-structural-network.spec.mjs"],["../x.spec.mjs"],["shared-structural-network.spec.mjs","x.spec.mjs","x.spec.mjs"]])assert.throws(()=>editorBrowserRuns(value));
});
test("shared typing matrices keep their own process budget without dropping other editing coverage",()=>{
 const names=["shared-typing-history.spec.mjs","shared-typing-boundaries.spec.mjs","a.spec.mjs","b.spec.mjs","shared-structural-network.spec.mjs"];
 assert.deepEqual(editorBrowserRuns(names),[["a.spec.mjs","b.spec.mjs"],["shared-typing-boundaries.spec.mjs"],["shared-typing-history.spec.mjs"],["shared-structural-network.spec.mjs"]]);
});
test("shared recovery and structural editing each receive the full three-engine process budget",()=>{
 const files=["shared-crash-profiles.spec.mjs","shared-lifecycle.spec.mjs","shared-structural-v2.spec.mjs"];
 const batches=installedEditorBrowserBatches(fileURLToPath(new URL("../",import.meta.url)));
 for(const file of files)assert.deepEqual(batches.find(batch=>batch.files.includes(file)),{files:[file],projects:browserProjects});
});
test("code-exit exact-replay checks use a dedicated complete three-engine process",()=>{
 const names=["code-exit.spec.mjs","a.spec.mjs","shared-structural-network.spec.mjs"];
 assert.deepEqual(editorBrowserRuns(names),[["a.spec.mjs"],["code-exit.spec.mjs"],["shared-structural-network.spec.mjs"]]);
});
test("native flow navigation has a separate complete three-engine process budget",()=>{
 const names=["flow-navigation.spec.mjs","code-exit.spec.mjs","a.spec.mjs","shared-structural-network.spec.mjs"];
 assert.deepEqual(editorBrowserRuns(names),[["a.spec.mjs"],["code-exit.spec.mjs"],["flow-navigation.spec.mjs"],["shared-structural-network.spec.mjs"]]);
});
test("dynamic SDK imports cannot execute another installed fixture page's bootstrap",()=>{
 const source=readFileSync(new URL("./fixtures/editor-consumer/vite.config.mjs",import.meta.url),"utf8");
 assert.ok(source.includes('preserveEntrySignatures:"strict"'));
 assert.ok(source.includes('strictExecutionOrder:true'));
});
test("native atom-edit checks retain a dedicated complete three-engine process",()=>{
 assert.deepEqual(editorBrowserRuns(["atom-edit.spec.mjs","a.spec.mjs","shared-structural-network.spec.mjs"]),[["a.spec.mjs"],["atom-edit.spec.mjs"],["shared-structural-network.spec.mjs"]]);
});
test("native selection formatting retains a dedicated complete three-engine process",()=>{
 assert.deepEqual(editorBrowserRuns(["selection-formatting.spec.mjs","a.spec.mjs","shared-structural-network.spec.mjs"]),[["a.spec.mjs"],["selection-formatting.spec.mjs"],["shared-structural-network.spec.mjs"]]);
});
test("native V3 layout and durable recovery retain every engine in a dedicated process",()=>{
 assert.deepEqual(editorBrowserRuns(["layout-headless.spec.mjs","a.spec.mjs","shared-structural-network.spec.mjs"]),[["a.spec.mjs"],["layout-headless.spec.mjs"],["shared-structural-network.spec.mjs"]]);
});
test("V3 visual and structure matrices have separate budgets without hiding any engine",()=>{
 assert.deepEqual(editorBrowserRuns(["layout-visual.spec.mjs","layout-structure.spec.mjs","a.spec.mjs","shared-structural-network.spec.mjs"]),[["a.spec.mjs"],["layout-structure.spec.mjs"],["layout-visual.spec.mjs"],["shared-structural-network.spec.mjs"]]);
});
test("the configured shared RTL toolbar has one complete installed batch and an exact focused entry point",()=>{
 const {batches}=editorBrowserPlan();
 assert.deepEqual(batches.filter(batch=>batch.files.includes(sharedToolbarSpec)),[
  {files:[sharedToolbarSpec],projects:browserProjects},
 ]);
 assert.equal(sharedToolbarConfig.testDir,"../editor-browser");
 assert.equal(sharedToolbarConfig.testMatch,sharedToolbarSpec);
 assert.deepEqual(sharedToolbarConfig.projects.map(project=>project.name),browserProjects);
});
test("durable general range editing retains a dedicated complete three-engine process",()=>{
 assert.deepEqual(editorBrowserRuns(["general-range.spec.mjs","a.spec.mjs","shared-structural-network.spec.mjs"]),[["a.spec.mjs"],["general-range.spec.mjs"],["shared-structural-network.spec.mjs"]]);
});

test("installed browser filters schedule each spec once per engine with bounded network runs",()=>{
 const names=readdirSync(new URL("../experiments/editor-browser",import.meta.url)).filter(name=>name.endsWith(".spec.mjs"));
 const {runs,batches}=editorBrowserPlan();
 const network="shared-structural-network.spec.mjs";
 assert.deepEqual(batches.slice(-3),browserProjects.map(project=>({files:[network],projects:[project]})));
 const filters=runs.flatMap(([,args],index)=>{
  const {files,projects}=batches[index];
  const end=3+files.length;
  assert.deepEqual(args.slice(end),files[0]===network?["--project",projects[0]]:[]);
  return args.slice(3,end).map(filter=>({pattern:new RegExp(filter),projects}));
 });
 for(const name of names){
  for(const path of [`/checkout/specs/${name}`,`C:\\checkout\\specs\\${name}`]){
   assert.deepEqual(filters.filter(({pattern})=>pattern.test(path)).flatMap(({projects})=>projects),browserProjects,path);
  }
 }
 const structural=filters.find(({pattern})=>pattern.test("/checkout/structural-v2.spec.mjs"))?.pattern;
 assert.ok(structural);
 assert.equal(structural.test("/checkout/shared-structural-v2.spec.mjs"),false);
 assert.equal(structural.test("/checkout/structural-v2_spec.mjs"),false);
});

test("qualification binds the fresh installation even with an inherited consumer override",()=>{
 const fixture=realpathSync(new URL("../experiments/editor-browser/",import.meta.url));
 const env={BREDITOR_EDITOR_CONSUMER:"/stale-install",BREDITOR_EDITOR_PORT:"50852"};
 const result=installedBrowserEnvironment({consumer:fixture},env);
 assert.equal(result.BREDITOR_EDITOR_CONSUMER,fixture);
 assert.equal(result.BREDITOR_EDITOR_PORT,"50852");
 assert.equal(env.BREDITOR_EDITOR_CONSUMER,"/stale-install");
 assert.throws(()=>installedBrowserEnvironment({}),/Missing freshly installed editor consumer/);
});

test("candidate browser relay requires the inventoried release executable instead of a debug fallback",()=>{
 const root=mkdtempSync(join(tmpdir(),"breditor-browser-relay-"));
 try{
  const target="aarch64-apple-darwin",executable=process.platform==="win32"?"breditor-collab-relay.exe":"breditor-collab-relay";
  const binary=join(root,"target/owned-history-relay-native",target,"release",executable);
  const debug=join(root,"target/relay-native/debug",executable);
  const receipt=join(root,"target/relay-native-notices/breditor_dependency_inventory.json");
  const bytes=Buffer.from("candidate executable");
  for(const path of [binary,debug,receipt])mkdirSync(dirname(path),{recursive:true});
  writeFileSync(debug,bytes);
  const nativeBuild={target,profile:"release",features:["server"],executableSha256:createHash("sha256").update(bytes).digest("hex")};
  writeFileSync(receipt,JSON.stringify({nativeBuild}));
  assert.throws(()=>candidateBrowserRelay(root),{code:"ENOENT"});
  writeFileSync(binary,bytes);
  assert.equal(candidateBrowserRelay(root),binary);
  writeFileSync(binary,"other executable");
  assert.throws(()=>candidateBrowserRelay(root),/differs from its build inventory/);
  writeFileSync(receipt,JSON.stringify({nativeBuild:{...nativeBuild,target:"../unrelated"}}));
  assert.throws(()=>candidateBrowserRelay(root),/Invalid candidate relay build inventory/);
 }finally{rmSync(root,{recursive:true,force:true});}
});
