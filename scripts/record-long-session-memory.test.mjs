import assert from "node:assert/strict";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,symlinkSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {expectedLargeParagraphObservation,largeParagraphCycle,largeParagraphTextAfter,longSessionWritingSuggestions,paste,selectLongSessionWorkload,sentence,textLeafLimitBytes} from "../experiments/editor-browser-long-session/workload.mjs";
import {attributeBrowserProcesses,openProcessTreeRss,parseProcessTable,processRole,verifyProcessTreeRss} from "../experiments/editor-browser-long-session/process-rss.mjs";
import {assessReferenceBudgets,assertReferenceHost,informationalBudgetComparison,inspectCadence,parseArguments,prepareReportDestination,publishVerifiedReport,readRawMeasurement,referenceChromiumVersion,slopePerMinute,summarize,verifyBehavior,verifyWorkload,verifyWritingSuggestions} from "./record-long-session-memory.mjs";

test("arguments default to a dated record and reject malformed options",()=>{
 const options=parseArguments([],"2026-12-02");
 assert.equal(options.minutes,30);assert.equal(options.sampleSeconds,60);
 assert.equal(options.rendererRss,false);
 assert.equal(options.workload,"standard");assert.equal(options.paragraphBytes,undefined);
 assert.ok(options.out.endsWith("target/qualification/2026-12-02-installed-chrome-long-session-memory.json"));
 assert.ok(options.receipt.endsWith("target/editor-installed-consumer.json"));
 assert.equal(parseArguments(["--minutes","2","--sample-seconds","10"]).minutes,2);
 assert.throws(()=>parseArguments(["--minutes","0"]),/positive number/);
 assert.throws(()=>parseArguments(["--bogus"]),/Unexpected argument/);
 assert.throws(()=>parseArguments(["--out","--minutes","2"]),/--out needs a path/);
 assert.throws(()=>parseArguments(["a.json","b.json"]),/Unexpected argument/);
});

test("renderer RSS is opt-in without changing standard workload defaults",()=>{
 const options=parseArguments(["--renderer-rss","--workload","large-paragraph"],"2026-12-05");
 assert.equal(options.rendererRss,true);
 assert.equal(options.minutes,30);
 assert.equal(options.sampleSeconds,60);
 assert.ok(options.out.endsWith("2026-12-05-installed-chrome-long-session-memory-large-paragraph-renderer-rss.json"));
 assert.throws(()=>parseArguments(["--renderer-rss","--renderer-rss"]),/Only one --renderer-rss/);
});

test("V1 reference mode fixes the duration, cadence and near-limit text and enables renderer RSS",()=>{
 const standard=parseArguments(["--v1-reference"],"2026-12-14");
 assert.equal(standard.minutes,30);
 assert.equal(standard.sampleSeconds,60);
 assert.equal(standard.rendererRss,false);
 assert.ok(standard.out.endsWith("2026-12-14-installed-chromium-v1-reference-long-session-memory.json"));
 const nearLimit=parseArguments(["--v1-reference","--workload","large-paragraph"],"2026-12-14");
 assert.equal(nearLimit.paragraphBytes,textLeafLimitBytes-8*1024);
 assert.equal(nearLimit.rendererRss,true);
 assert.ok(nearLimit.out.endsWith("-large-paragraph-renderer-rss.json"));
 assert.throws(()=>parseArguments(["--v1-reference","--minutes","1"]),/requires 30 minutes/);
 assert.throws(()=>parseArguments(["--v1-reference","--sample-seconds","10"]),/requires a 60-second/);
 assert.throws(()=>parseArguments(["--v1-reference","--workload","large-paragraph","--paragraph-bytes","1024"]),/default near-limit text leaf/);
});

test("V1 reference mode requires Apple M1 Pro macOS and the configured lock's Chromium 151",()=>{
 const host={platform:"darwin",arch:"arm64",cpu:"Apple M1 Pro"};
 assert.doesNotThrow(()=>assertReferenceHost(host));
 for(const changed of [{platform:"linux"},{arch:"x64"},{cpu:"Apple M1"}])
  assert.throws(()=>assertReferenceHost({...host,...changed}),/requires an Apple M1 Pro/);
 const browserVersion="151.0.7922.34",browsers=[{name:"chromium",browserVersion}];
 assert.equal(referenceChromiumVersion("1.62.1","1.62.1",browsers),browserVersion);
 assert.throws(()=>referenceChromiumVersion("1.62.1","1.63.0",browsers),/differs from the workspace lock/);
 assert.throws(()=>referenceChromiumVersion("1.62.1","1.62.1",[{name:"chromium",browserVersion:"159.0.1.2"}]),/requires locked Chromium 151/);
});

test("V1 memory budgets apply the two workload-specific peaks and refuse incomplete renderer coverage",()=>{
 const mib=1024*1024;
 const score=(profile,peak,rss)=>assessReferenceBudgets(profile,{peak},31,rss);
 const standard={wasmMemoryBytes:16*mib,usedHeapBytes:16*mib};
 assert.deepEqual(score("standard",standard).checks.map(({metric,limitBytes})=>[metric,limitBytes]),
  [["wasmMemoryBytes",16*mib],["usedHeapBytes",16*mib]]);
 assert.equal(score("standard",standard).passed,true);
 for(const field of ["wasmMemoryBytes","usedHeapBytes"])
  assert.equal(score("standard",{...standard,[field]:16*mib+1}).passed,false);
 const nearLimit={wasmMemoryBytes:160*mib,usedHeapBytes:60*mib},rss={availableSamples:31,missingSamples:0,peakBytes:512*mib};
 assert.equal(score("large-paragraph",nearLimit,rss).passed,true);
 assert.equal(score("large-paragraph",{...nearLimit,wasmMemoryBytes:160*mib+1},rss).passed,false);
 assert.equal(score("large-paragraph",nearLimit,{...rss,peakBytes:512*mib+1024}).passed,false);
 for(const unverified of [undefined,{...rss,availableSamples:30,missingSamples:1},{...rss,peakBytes:null}]){
  assert.deepEqual(score("large-paragraph",nearLimit,unverified).checks[1],
   {metric:"rendererRssBytes",peakBytes:null,limitBytes:512*mib,passed:false});
 }
});

test("large paragraph is opt-in and all allowed leaf sizes leave room for the paste",()=>{
 const options=parseArguments(["--workload","large-paragraph"],"2026-12-02");
 assert.equal(options.paragraphBytes,1_040_384);
 assert.equal(options.minutes,30);assert.equal(options.sampleSeconds,60);
 assert.ok(options.out.endsWith("target/qualification/2026-12-02-installed-chrome-long-session-memory-large-paragraph.json"));
 const maximum=textLeafLimitBytes-paste.length;
 assert.equal(parseArguments(["--paragraph-bytes",String(maximum),"--workload","large-paragraph"]).paragraphBytes,maximum);
 for(const invalid of [String(maximum+1),String(textLeafLimitBytes),"0","42.5","1e6","Infinity"]){
  assert.throws(()=>parseArguments(["--workload","large-paragraph","--paragraph-bytes",invalid]),/fits the 1 MiB limit/);
 }
 assert.throws(()=>parseArguments(["--paragraph-bytes","1024"]),/requires --workload large-paragraph/);
 assert.throws(()=>parseArguments(["--workload","other"]),/must be standard or large-paragraph/);
 assert.throws(()=>parseArguments(["--workload"]),/needs a value/);
 assert.throws(()=>parseArguments(["--workload","standard","--workload","large-paragraph"]),/Only one --workload/);
});

test("replacement, paste and Undo keep one bounded ASCII paragraph through repeated cycles",()=>{
 const selected=selectLongSessionWorkload("large-paragraph",textLeafLimitBytes-paste.length);
 assert.equal(Buffer.byteLength(selected.initialText),selected.largeParagraph.initialTextBytes);
 let recovered=selected.initialText;
 for(let cycle=0;cycle<100;cycle++){
  const operations=largeParagraphCycle(selected,cycle);
  assert.equal(operations.beforeTyping,recovered);
  assert.notEqual(operations.typing,recovered);
  assert.equal(operations.typing[0],"ABCD"[cycle%4]);
  assert.equal(operations.typing.slice(sentence.length),selected.initialText.slice(sentence.length));
  assert.equal(Buffer.byteLength(operations.typing),selected.largeParagraph.initialTextBytes);
  assert.equal(Buffer.byteLength(operations.paste),textLeafLimitBytes);
  assert.equal(operations.pasteUndo,operations.typing);
  if(cycle%4===3)assert.equal(operations.typingUndo,recovered);
  recovered=operations.typingUndo??operations.pasteUndo;
  assert.equal(largeParagraphTextAfter(selected,cycle+1),recovered);
 }
});

test("report preflight creates a missing parent and refuses occupied or invalid destinations",t=>{
 const directory=mkdtempSync(join(tmpdir(),"breditor-report-preflight-"));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const parent=join(directory,"missing","nested"),out=join(parent,"report.json");
 prepareReportDestination(out);
 assert.deepEqual(readdirSync(parent),[],"A preflight should leave the report path available");
 writeFileSync(out,"existing report");
 assert.throws(()=>prepareReportDestination(out),/already exists/);
 assert.throws(()=>prepareReportDestination(join(out,"nested.json")),/ENOTDIR/);
 assert.throws(()=>prepareReportDestination(parent),/already exists/);
 const link=join(parent,"dangling.json");
 symlinkSync(join(parent,"missing.json"),link,"file");
 assert.throws(()=>prepareReportDestination(link),/already exists/);
 assert.equal(readFileSync(out,"utf8"),"existing report");
});

test("publication cannot replace a competing report and retains the verified record after a late failure",t=>{
 const directory=mkdtempSync(join(tmpdir(),"breditor-report-publication-"));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const output=join(directory,"published.json"),run=join(directory,"run");
 mkdirSync(run);
 prepareReportDestination(output);
 publishVerifiedReport(output,{winner:1},run);
 assert.deepEqual(JSON.parse(readFileSync(output,"utf8")),{winner:1});
 assert.equal(existsSync(join(run,"verified-record.json")),false);
 assert.throws(()=>publishVerifiedReport(output,{winner:2},run),/Verified record retained/);
 assert.deepEqual(JSON.parse(readFileSync(output,"utf8")),{winner:1});
 assert.deepEqual(JSON.parse(readFileSync(join(run,"verified-record.json"),"utf8")),{winner:2});
});

test("the recorder requires one physical Playwright measurement matching the reported bytes",t=>{
 const directory=mkdtempSync(join(tmpdir(),"breditor-report-raw-"));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const raw='{"format":"breditor/installed-long-session-memory","formatVersion":1}';
 assert.throws(()=>readRawMeasurement(directory,raw),/Expected one raw Playwright measurement/);
 const testDirectory=join(directory,"long-session.spec");
 mkdirSync(testDirectory);
 writeFileSync(join(testDirectory,"measurement.json"),raw);
 assert.deepEqual(readRawMeasurement(directory,raw),JSON.parse(raw));
 assert.throws(()=>readRawMeasurement(directory,`${raw} `),/differs from console output/);
 writeFileSync(join(directory,"measurement.json"),raw);
 assert.throws(()=>readRawMeasurement(directory,raw),/Expected one raw Playwright measurement/);
});

test("the slope is a least-squares fit per minute",()=>{
 assert.equal(slopePerMinute([[0,100],[60,200],[120,300]]),100);
 assert.equal(slopePerMinute([[0,5],[60,5]]),0);
 // One spike does not dominate a flat series the way first-to-last would.
 assert.ok(Math.abs(slopePerMinute([[0,10],[60,10],[120,40],[180,10],[240,10]]))<6);
 assert.throws(()=>slopePerMinute([[0,1]]),/at least two/);
 assert.throws(()=>slopePerMinute([[60,1],[60,2]]),/span time/);
});

test("the summary excludes the warm-up and reports peaks, ends and the close release",()=>{
 const sample=(elapsedSeconds,heap)=>({elapsedSeconds,usedHeapBytes:heap,backingStorageBytes:2*heap,wasmMemoryBytes:65536,domNodes:100,documentBytes:1000+elapsedSeconds});
 const samples=[sample(0,1000),sample(60,9000),sample(300,5000),sample(360,5000),sample(420,5000)];
 const summary=summarize(samples,{usedHeapBytes:900},300);
 assert.equal(summary.steadySamples,3);
 assert.equal(summary.usedHeapBytesPerMinute,0);
 assert.equal(summary.peak.usedHeapBytes,9000);
 assert.equal(summary.start.usedHeapBytes,1000);assert.equal(summary.end.usedHeapBytes,5000);
 assert.equal(summary.documentBytesPerMinute,60);
 assert.deepEqual(summary.afterClose,{usedHeapBytes:900});
});

test("Firefox and WebKit runs select their engine and process RSS, never the Chromium renderer binding",()=>{
 const firefox=parseArguments(["--engine","firefox","--process-rss","--workload","large-paragraph"],"2026-12-22");
 assert.equal(firefox.engine,"firefox");assert.equal(firefox.processRss,true);assert.equal(firefox.rendererRss,false);
 assert.ok(firefox.out.endsWith("2026-12-22-installed-firefox-long-session-memory-large-paragraph-process-rss.json"));
 assert.equal(parseArguments([],"2026-12-22").engine,"chrome");
 assert.throws(()=>parseArguments(["--engine","webkit","--renderer-rss"]),/--renderer-rss needs chrome or chromium/);
 assert.throws(()=>parseArguments(["--engine","safari"]),/--engine must be one of/);
 assert.throws(()=>parseArguments(["--engine","webkit","--v1-reference"]),/locked Chromium/);
 assert.throws(()=>parseArguments(["--process-rss","--process-rss"]),/Only one --process-rss/);
});

test("without heap and DOM counters the summary keeps those slopes and peaks null",()=>{
 const sample=(elapsedSeconds,wasm)=>({elapsedSeconds,usedHeapBytes:null,backingStorageBytes:null,wasmMemoryBytes:wasm,domNodes:null,documentBytes:1000});
 const summary=summarize([sample(0,8),sample(60,16),sample(120,16)],{wasmMemoryBytes:16},0);
 assert.equal(summary.usedHeapBytesPerMinute,null);assert.equal(summary.domNodesPerMinute,null);
 assert.equal(summary.peak.usedHeapBytes,null);assert.equal(summary.peak.wasmMemoryBytes,16);
 const mib=1024*1024;
 const comparison=informationalBudgetComparison("large-paragraph","webkit",{peak:{wasmMemoryBytes:13*mib,usedHeapBytes:null}},
  {peakTotalBytes:1300*mib,peakLargestContentProcessBytes:580*mib});
 assert.deepEqual(comparison.rows.map(({metric,comparable,withinLimit})=>({metric,comparable,withinLimit})),
  [{metric:"wasmMemoryBytes",comparable:true,withinLimit:true},{metric:"rendererRssBytes",comparable:false,withinLimit:undefined}]);
 const standard=informationalBudgetComparison("standard","firefox",{peak:{wasmMemoryBytes:5*mib,usedHeapBytes:null}});
 assert.deepEqual(standard.rows[1],{metric:"usedHeapBytes",peakBytes:null,limitBytes:16*mib,comparable:false,withinLimit:null});
});

test("process RSS attributes the worker's browser tree and WebKit's launchd services by build and start time",()=>{
 const table=[
  " 100     1  2048 Tue Dec 22 00:53:30 2026 node worker",
  " 200   100  1024 Tue Dec 22 00:53:38 2026 /bin/bash /cache/webkit-2336/pw_run.sh",
  " 201   200 409600 Tue Dec 22 00:53:38 2026 /cache/webkit-2336/Playwright.app/Contents/MacOS/Playwright --inspector-pipe",
  " 202     1 51200 Tue Dec 22 00:53:39 2026 /cache/webkit-2336/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent.Development",
  " 203     1 20480 Tue Dec 22 00:53:39 2026 /cache/webkit-2336/com.apple.WebKit.GPU.xpc/Contents/MacOS/com.apple.WebKit.GPU.Development",
  " 204     1 10240 Tue Dec 22 00:53:39 2026 /cache/webkit-2336/com.apple.WebKit.Networking.xpc/Contents/MacOS/com.apple.WebKit.Networking.Development",
  " 205     1 99999 Tue Dec 22 00:40:00 2026 /cache/webkit-2336/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent.Development",
  " 206   100  1500 Tue Dec 22 00:53:40 2026 /bin/ps -axo pid=,ppid=,rss=,lstart=,command=",
 ].join("\n");
 const rows=parseProcessTable(table);
 assert.equal(rows.length,8);assert.equal(rows[2].bytes,409600*1024);
 const attributed=attributeBrowserProcesses(rows,"webkit",100);
 assert.deepEqual(attributed.map(({pid})=>pid),[200,201,202,203,204]);
 assert.deepEqual(attributed.map(({command})=>processRole("webkit",command)),["launcher","UIProcess","WebContent","GPU","Networking"]);
 // A second WebContent process from the same build in the window makes attribution ambiguous.
 const ambiguous=parseProcessTable(`${table}\n 207     1 1 Tue Dec 22 00:53:50 2026 /cache/webkit-2336/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent.Development`);
 assert.equal(attributeBrowserProcesses(ambiguous,"webkit",100),null);
 assert.equal(processRole("firefox","/x/plugin-container.app/Contents/MacOS/plugin-container -profile /p org.mozilla.machname.1 4 tab"),"content:tab");
 assert.equal(processRole("chromium","/c/Google Chrome for Testing Helper (Renderer).app/Contents/MacOS/Google Chrome for Testing Helper (Renderer) --type=renderer --lang=en"),"renderer");
 assert.equal(processRole("chromium","/c/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing --headless"),"browser");
});

test("process RSS readings stay bound to the first processes and are summarized without renderer claims",()=>{
 const original=process.platform;
 Object.defineProperty(process,"platform",{value:"darwin"});
 try{
  const row=(pid,ppid,kib,command)=>({pid,ppid,bytes:kib*1024,startedAt:"Tue Dec 22 00:53:38 2026",command});
  let rows=[row(10,1,1,"node"),row(11,10,100,"/f/firefox -no-remote"),row(12,11,50,"/f/plugin-container -p x 2 tab")];
  const tree=openProcessTreeRss("firefox",{worker:10,read:()=>rows});
  const first=tree.read();
  assert.deepEqual(first,{bytes:150*1024,processes:[{pid:11,role:"browser",bytes:100*1024},{pid:12,role:"content:tab",bytes:50*1024}],reason:null});
  const samples=[{processTreeRss:first}];
  rows=[...rows.slice(0,2),{...rows[2],startedAt:"Tue Dec 22 01:00:00 2026"}];
  const afterClose={processTreeRss:tree.read()};
  assert.deepEqual(afterClose.processTreeRss,{bytes:null,reason:"identity-changed"});
  const binding=tree.finish([...samples,afterClose]);
  assert.equal(binding.reason,"identity-changed");
  assert.deepEqual(samples[0].processTreeRss,{bytes:null,reason:"identity-changed"});
  assert.deepEqual(verifyProcessTreeRss({processTreeRss:binding,samples,afterClose},true),
   {availableSamples:0,missingSamples:1,peakTotalBytes:null,peakLargestContentProcessBytes:null,afterCloseTotalBytes:null});
  assert.equal(verifyProcessTreeRss({samples:[{}],afterClose:{}},false),undefined);
 }finally{Object.defineProperty(process,"platform",{value:original});}
});

test("regular observations and a shorter terminal interval qualify",()=>{
 const workload={minutes:0.5,sampleEverySeconds:5};
 const current=[0,5.16,10.24,15.37,20.45,25.64,30.1].map(elapsedSeconds=>({
  elapsedSeconds,wallElapsedSeconds:elapsedSeconds+0.001,
 }));
 assert.deepEqual(inspectCadence({workload,samples:current}).issues,[]);
 const historical=[0,5,10,15,20,25,30].map(elapsedSeconds=>({elapsedSeconds}));
 assert.deepEqual(inspectCadence({workload,samples:historical}).issues,[]);
 const shortTail=[0,4.8,9.8,10.1].map(elapsedSeconds=>({elapsedSeconds}));
 assert.deepEqual(inspectCadence({workload:{...workload,minutes:1/6},samples:shortTail}).issues,[]);
});

test("the observed 30-minute run with interruptions and catch-up samples fails the cadence check",()=>{
 const elapsed=[0,60,120,180,240,300,360,420,480,540,600,660,720,1037,1038,1038,1038,1038,1080,2094];
 const samples=elapsed.map(elapsedSeconds=>({elapsedSeconds}));
 const result=inspectCadence({workload:{minutes:30,sampleEverySeconds:60},samples});
 assert.equal(result.maxGapSeconds,90);
 assert.deepEqual(result.issues.filter(issue=>issue.reason==="sample gap exceeds tolerance").map(issue=>issue.gapSeconds),[317,1014]);
 assert.equal(result.issues.filter(issue=>issue.reason==="nonincreasing elapsed time").length,3);
 assert.ok(result.issues.some(issue=>issue.reason==="scheduled samples too close together"&&issue.gapSeconds===1));
 assert.ok(result.issues.some(issue=>issue.reason==="final elapsed time outside run duration tolerance"&&issue.elapsedSeconds===2094));
});

test("cadence detects backward timestamps, short runs, and suspend time hidden by the monotonic clock",()=>{
 const workload={minutes:0.5,sampleEverySeconds:10};
 const check=elapsed=>inspectCadence({workload,samples:elapsed.map(elapsedSeconds=>({elapsedSeconds}))}).issues;
 assert.ok(check([0,10,9,20,30]).some(issue=>issue.reason==="nonincreasing elapsed time"&&issue.gapSeconds===-1));
 assert.ok(check([0,10,20]).some(issue=>issue.reason==="final elapsed time outside run duration tolerance"));
 assert.ok(check([0,30]).some(issue=>issue.reason==="insufficient samples"));
 const samples=[{elapsedSeconds:0,wallElapsedSeconds:0},{elapsedSeconds:10,wallElapsedSeconds:10},
  {elapsedSeconds:20,wallElapsedSeconds:220},{elapsedSeconds:30,wallElapsedSeconds:230}];
 assert.equal(inspectCadence({workload,samples}).issues.filter(issue=>issue.reason==="wall time exceeds monotonic time").length,2);
});

const countsFor=cycles=>({cycles,typedCharacters:cycles*2,pastes:cycles,undos:cycles+Math.floor(cycles/4)});
const historySample=(cycles,historyStepCount,undoDepth,redoDepth,historyCapacity=10)=>({
 ...countsFor(cycles),historyGrouping:"typing-v1",rootChildren:68,historyCapacity,historyStepCount,undoDepth,redoDepth,
});

test("new evidence binds completed actions to a probe after every non-terminal document sample",()=>{
 const counts=countsFor(8),samples=[historySample(0,0,0,0),historySample(4,5,3,2),historySample(8,8,5,2)];
 const measured={counts,workload:{sentenceBytes:2},samples,
  verifiedBehavior:{probedCycles:[1,4,5],documentSamples:3}};
 assert.deepEqual(verifyBehavior(measured),{capacity:10,peakRetainedSteps:8,capacityReached:false});
 assert.throws(()=>verifyBehavior({...measured,counts:{...counts,undos:8}}),/Unexpected Undo count/);
 assert.throws(()=>verifyBehavior({...measured,samples:[...samples.slice(0,-1),{...samples.at(-1),cycles:7}]}),/Final sample missed cycles/);
 assert.throws(()=>verifyBehavior({...measured,verifiedBehavior:undefined}),/Expected observed behavior evidence/);
 for(const [verifiedBehavior,message] of [
  [{probedCycles:[1,4,5],documentSamples:2},/verification in every sample/],
  [{probedCycles:[1,4],documentSamples:3},/probe immediately after sample at cycle 4/],
  [{probedCycles:[1,4,4],documentSamples:3},/ordered probes/],
  [{probedCycles:[1,4,9],documentSamples:3},/ordered probes/],
  [{probedCycles:[1,5],documentSamples:3},/extra typing Undo/],
 ])assert.throws(()=>verifyBehavior({...measured,verifiedBehavior}),message);
 assert.throws(()=>verifyBehavior({...measured,samples:[samples[0],{...samples[1],rootChildren:69},samples[2]]}),
  /root child count changed/);
});

test("long evidence requires full native step capacity with grouped Undo and Redo",()=>{
 // The group count can be much smaller than the number of retained native steps.
 const counts=countsFor(160),samples=[historySample(0,0,0,0,100),historySample(140,100,2,2,100),historySample(160,100,1,2,100)];
 const measured={counts,workload:{sentenceBytes:2},samples,
  verifiedBehavior:{probedCycles:[1,4,141],documentSamples:3}};
 assert.deepEqual(verifyBehavior(measured),{capacity:100,peakRetainedSteps:100,capacityReached:true});
 for(const [changes,message] of [
  [{historyStepCount:60},/Expected 100–100 retained history steps after 160 cycles/],
  [{historyCapacity:60},/Sampled history capacity changed/],
  [{historyStepCount:101},/Expected 100–100 retained history steps after 160 cycles/],
  [{redoDepth:1},/Expected redo history from the last cycle/],
  [{undoDepth:100},/Inconsistent grouped Undo\/Redo depth/],
 ])assert.throws(()=>verifyBehavior({...measured,samples:[...samples.slice(0,-1),{...samples.at(-1),...changes}]}),message);
});

test("large paragraph evidence requires the selected bytes, observed text and foreground timings",()=>{
 const selected=selectLongSessionWorkload("large-paragraph",1024),documentBytes=1400,cycles=8;
 const workload={profile:selected.name,largeParagraph:selected.largeParagraph,initialDocumentBytes:documentBytes,
  sentenceBytes:sentence.length,pasteBytes:paste.length};
 const samples=[0,4,8].map(cycles=>({cycles,rootChildren:1,documentBytes,
  largeParagraph:expectedLargeParagraphObservation(largeParagraphTextAfter(selected,cycles))}));
 const probedCycles=[1,4,5];
 const largeParagraphProbes=probedCycles.map(cycle=>({cycle,operations:Object.fromEntries(
  Object.entries(largeParagraphCycle(selected,cycle-1)).map(([operation,text])=>[operation,expectedLargeParagraphObservation(text)]),
 )}));
 const action=count=>({count,totalMs:count,maxMs:1});
 const measured={workload,samples,counts:{cycles},verifiedBehavior:{probedCycles,largeParagraphProbes},
  foregroundOperations:{typing:action(cycles),paste:action(cycles),pasteUndo:action(cycles),typingUndo:action(2)}};
 assert.deepEqual(verifyWorkload(measured,selected),{initialTextBytes:1024,peakTextLeafBytes:1024+paste.length,
  headroomAtPeakBytes:textLeafLimitBytes-1024-paste.length});

 assert.throws(()=>verifyWorkload(measured,selectLongSessionWorkload()),/ran a different workload/);
 assert.throws(()=>verifyWorkload({...measured,workload:{...workload,profile:undefined}},selected),/ran a different workload/);
 assert.throws(()=>verifyWorkload(measured,selectLongSessionWorkload("large-paragraph",1025)),/different large-paragraph inputs/);
 assert.throws(()=>verifyWorkload({...measured,samples:[{...samples[0],rootChildren:2},...samples.slice(1)]},selected),/only one paragraph/);
 assert.throws(()=>verifyWorkload({...measured,samples:[{...samples[0],documentBytes:1300},...samples.slice(1)]},selected),/changed size/);
 assert.throws(()=>verifyWorkload({...measured,samples:[samples[0],{...samples[1],largeParagraph:samples[0].largeParagraph},samples[2]]},selected),
  /did not match its size, single leaf and text/);

 const withProbes=largeParagraphProbes=>({...measured,verifiedBehavior:{probedCycles,largeParagraphProbes}});
 assert.throws(()=>verifyWorkload(withProbes(largeParagraphProbes.slice(1)),selected),/missed a foreground probe/);
 const [first,...rest]=largeParagraphProbes;
 for(const [operation,change] of [
  ["typing",{sha256:first.operations.beforeTyping.sha256}],
  ["paste",{textLeafBytes:null}],
  ["pasteUndo",{sha256:first.operations.paste.sha256}],
 ])assert.throws(()=>verifyWorkload(withProbes([{...first,operations:{...first.operations,[operation]:{...first.operations[operation],...change}}},...rest]),selected),
  /foreground observations did not match/);
 assert.throws(()=>verifyWorkload({...measured,foregroundOperations:{...measured.foregroundOperations,typingUndo:action(0)}},selected),
  /Wrong count for typingUndo timing/);
 assert.throws(()=>verifyWorkload({...measured,foregroundOperations:{...measured.foregroundOperations,typing:{count:cycles,totalMs:0,maxMs:0}}},selected),
  /Invalid typing timing/);
});

test("only WebKit runs turn writing suggestions off, and the recorder requires the matching record",()=>{
 assert.equal(longSessionWritingSuggestions("webkit"),"off");
 for(const engine of ["chrome","chromium","firefox"])assert.equal(longSessionWritingSuggestions(engine),undefined);
 verifyWritingSuggestions({writingSuggestions:"off"},"webkit");
 verifyWritingSuggestions({},"firefox");
 assert.throws(()=>verifyWritingSuggestions({},"webkit"),/different writing-suggestions setting/);
 assert.throws(()=>verifyWritingSuggestions({writingSuggestions:"off"},"chromium"),/different writing-suggestions setting/);
});
