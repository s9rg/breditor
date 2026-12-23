/**
 * Long-session memory measurements for the installed local editor.
 *
 *   node scripts/record-long-session-memory.mjs [--minutes 30] [--sample-seconds 60]
 *     [--workload standard|large-paragraph] [--paragraph-bytes N] [--renderer-rss]
 *     [--engine chrome|chromium|firefox|webkit] [--process-rss]
 *     [--v1-reference] [--out path.json] [installed-sdk-receipt.json]
 *
 * --engine runs Playwright-managed Chromium, Firefox or WebKit with a fresh profile instead of Google Chrome.
 * Firefox and WebKit expose no heap, DOM counter, garbage collection or renderer binding to automation; their
 * records carry Wasm linear memory (the same quantity in every engine) and, with --process-rss, the summed RSS of
 * the attributed browser processes, which is not comparable with Chromium's single renderer RSS.
 *
 * Runs experiments/editor-browser-long-session (scripted typing, paste and Undo for the given
 * elapsed minutes, sampling heap, backing storage and DOM counters after explicit garbage
 * collection), verifies the resulting text and exact installed bytes, and writes a dated
 * qualification record (default target/qualification/<today>-installed-chrome-long-session-memory.json,
 * never overwritten). Disrupted sample timing writes an invalid-cadence diagnostic report.
 * Each run retains measurement.json under target/installed-long-session-playwright. If publishing
 * the verified report fails, the recorder retains verified-record.json in the same run directory.
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash,randomUUID} from "node:crypto";
import {closeSync,fsyncSync,linkSync,lstatSync,mkdirSync,mkdtempSync,openSync,readFileSync,readdirSync,realpathSync,rmSync} from "node:fs";
import {cpus,loadavg} from "node:os";
import {basename,dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {verifyProcessTreeRss} from "../experiments/editor-browser-long-session/process-rss.mjs";
import {verifyRendererRss} from "../experiments/editor-browser-long-session/renderer-rss.mjs";
import {expectedLargeParagraphObservation,foregroundOperations,largeParagraphCycle,largeParagraphTextAfter,longSessionWritingSuggestions,paste,selectLongSessionWorkload,sentence} from "../experiments/editor-browser-long-session/workload.mjs";
import {saveEvidence,sourceEvidence} from "./candidate-release/evidence.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const digest=path=>sha(readFileSync(path));
const mib=1024*1024;
// Approved desktop limits in docs/SIZE_BUDGETS.md.
const referenceBudgets={
 standard:{wasmMemoryBytes:16*mib,usedHeapBytes:16*mib},
 "large-paragraph":{wasmMemoryBytes:160*mib,rendererRssBytes:512*mib},
};

export function parseArguments(args,today=new Date().toISOString().slice(0,10)){
 const options={minutes:30,sampleSeconds:60,out:undefined,receipt:undefined,rendererRss:false,processRss:false,engine:undefined};
 for(let index=0;index<args.length;index++){
  const arg=args[index];
  if(arg==="--minutes"||arg==="--sample-seconds"){
   const value=Number(args[++index]);
   assert.ok(Number.isFinite(value)&&value>0,`${arg} needs a positive number`);
   options[arg==="--minutes"?"minutes":"sampleSeconds"]=value;
  }else if(arg==="--out"){
   options.out=args[++index];
   assert.ok(options.out&&!options.out.startsWith("--"),"--out needs a path");
  }else if(arg==="--renderer-rss"){
   assert.ok(!options.rendererRss,"Only one --renderer-rss may be supplied");
   options.rendererRss=true;
  }else if(arg==="--process-rss"){
   assert.ok(!options.processRss,"Only one --process-rss may be supplied");
   options.processRss=true;
  }else if(arg==="--engine"){
   assert.equal(options.engine,undefined,"Only one --engine may be supplied");
   options.engine=args[++index];
   assert.ok(longSessionEngines.includes(options.engine),`--engine must be one of ${longSessionEngines.join(", ")}`);
  }else if(arg==="--v1-reference"){
   assert.ok(!options.reference,"Only one --v1-reference may be supplied");
   options.reference=true;
  }else if(arg==="--workload"||arg==="--paragraph-bytes"){
   const key=arg==="--workload"?"workload":"paragraphBytes";
   assert.equal(options[key],undefined,`Only one ${arg} may be supplied`);
   const value=args[++index];
   assert.ok(value&&!value.startsWith("--"),`${arg} needs a value`);
   options[key]=value;
  }else{
   assert.ok(!arg.startsWith("--")&&options.receipt===undefined,`Unexpected argument ${arg}`);
   options.receipt=arg;
  }
 }
 options.engine??="chrome";
 assert.ok(!options.rendererRss||devtoolsEngines.has(options.engine),"--renderer-rss needs chrome or chromium; use --process-rss");
 const {name,largeParagraph}=selectLongSessionWorkload(options.workload,options.paragraphBytes);
 options.workload=name;
 options.paragraphBytes=largeParagraph?.initialTextBytes;
 if(options.reference){
  assert.ok(devtoolsEngines.has(options.engine),"V1 reference measurement runs in locked Chromium");
  assert.equal(options.minutes,30,"V1 reference measurement requires 30 minutes");
  assert.equal(options.sampleSeconds,60,"V1 reference measurement requires a 60-second sample interval");
  if(largeParagraph){
   assert.equal(largeParagraph.initialTextBytes,selectLongSessionWorkload(name).largeParagraph.initialTextBytes,
    "V1 reference measurement requires the default near-limit text leaf");
   options.rendererRss=true;
  }
 }
 const suffix=(largeParagraph?"-large-paragraph":"")+(options.rendererRss?"-renderer-rss":"")+(options.processRss?"-process-rss":"");
 const browser=options.reference?"chromium-v1-reference":options.engine;
 options.out=resolve(root,options.out??`target/qualification/${today}-installed-${browser}-long-session-memory${suffix}.json`);
 options.receipt=resolve(options.receipt??join(root,"target/editor-installed-consumer.json"));
 return options;
}

export const longSessionEngines=Object.freeze(["chrome","chromium","firefox","webkit"]);
const devtoolsEngines=new Set(["chrome","chromium"]);

/**
 * Compare a non-reference run with the approved budgets for information only. Wasm linear memory is the same
 * quantity in every engine. Process RSS is not Chromium's renderer RSS, so it is reported beside the renderer
 * budget and never judged against it.
 */
export function informationalBudgetComparison(profile,engine,summary,processTree){
 const limits=referenceBudgets[profile],rows=[];
 rows.push({metric:"wasmMemoryBytes",peakBytes:summary.peak.wasmMemoryBytes,limitBytes:limits.wasmMemoryBytes,
  comparable:true,withinLimit:summary.peak.wasmMemoryBytes<=limits.wasmMemoryBytes});
 if(limits.usedHeapBytes)rows.push({metric:"usedHeapBytes",peakBytes:summary.peak.usedHeapBytes,limitBytes:limits.usedHeapBytes,
  comparable:devtoolsEngines.has(engine),withinLimit:summary.peak.usedHeapBytes===null?null:summary.peak.usedHeapBytes<=limits.usedHeapBytes});
 if(limits.rendererRssBytes&&processTree)rows.push({metric:"rendererRssBytes",limitBytes:limits.rendererRssBytes,comparable:false,
  processTreePeakTotalBytes:processTree.peakTotalBytes,largestContentProcessPeakBytes:processTree.peakLargestContentProcessBytes,
  note:"Summed or per-process RSS from ps is a different quantity from Chromium's frame-bound renderer RSS; no pass or fail is implied"});
 return {informationOnly:true,engine,rows};
}

export function assertReferenceHost({platform,arch,cpu}){
 assert.deepEqual([platform,arch,cpu],["darwin","arm64","Apple M1 Pro"],"V1 reference memory measurement requires an Apple M1 Pro running macOS");
}

export function referenceChromiumVersion(lockVersion,installedVersion,browsers){
 assert.ok(typeof lockVersion==="string"&&lockVersion===installedVersion,"Installed playwright-core differs from the workspace lock");
 const version=browsers.find(browser=>browser.name==="chromium")?.browserVersion;
 assert.match(version??"",/^151\.\d+\.\d+\.\d+$/u,"The V1 reference requires locked Chromium 151");
 return version;
}

/** Compare only the two approved counters for the named workload, including its complete RSS proof. */
export function assessReferenceBudgets(profile,summary,sampleCount,rendererRss){
 const rssComplete=rendererRss?.missingSamples===0&&rendererRss.availableSamples===sampleCount;
 const observed={...summary.peak,rendererRssBytes:rssComplete?rendererRss.peakBytes:null};
 const checks=Object.entries(referenceBudgets[profile]).map(([metric,limitBytes])=>{
  const value=observed[metric];
  const peakBytes=Number.isSafeInteger(value)&&value>0?value:null;
  return {metric,peakBytes,limitBytes,passed:peakBytes!==null&&peakBytes<=limitBytes};
 });
 return {passed:checks.every(check=>check.passed),checks};
}

function stagingReport(path,action){
 const directory=mkdtempSync(join(dirname(path),".breditor-memory-"));
 try{return action(join(directory,"report.json"));}
 finally{rmSync(directory,{recursive:true,force:true});}
}

/** Verify the same directory and publication operation that the final report will use. */
export function prepareReportDestination(path){
 assert.ok(!lstatSync(path,{throwIfNoEntry:false}),`${path} already exists; choose another --out`);
 mkdirSync(dirname(path),{recursive:true});
 stagingReport(path,staged=>{
  saveEvidence(staged,{});
  linkSync(staged,`${staged}.link`);
 });
}

function saveNewReport(path,value){
 stagingReport(path,staged=>{
  saveEvidence(staged,value);
  linkSync(staged,path); // Publish the complete file without replacing any existing destination.
  if(process.platform!=="win32"){
   const parent=openSync(dirname(path),"r");
   try{fsyncSync(parent);}finally{closeSync(parent);}
  }
 });
}

export function publishVerifiedReport(path,record,runDirectory){
 try{saveNewReport(path,record);}
 catch(error){
  const fallback=join(runDirectory,"verified-record.json");
  try{saveNewReport(fallback,record);}
  catch(failure){
   throw new AggregateError([error,failure],`Report publication failed. Raw Playwright output is in ${runDirectory}`);
  }
  throw Error(`Report publication failed. Verified record retained at ${fallback}`,{cause:error});
 }
}

export function readRawMeasurement(runDirectory,stdoutRecord){
 const files=readdirSync(runDirectory,{recursive:true,withFileTypes:true})
  .filter(entry=>entry.isFile()&&entry.name==="measurement.json");
 assert.equal(files.length,1,`Expected one raw Playwright measurement in ${runDirectory}`);
 const path=join(files[0].parentPath,files[0].name),body=readFileSync(path,"utf8");
 assert.ok(body===stdoutRecord,`Raw Playwright measurement differs from console output at ${path}`);
 return JSON.parse(body);
}

/** Least-squares slope of value over minutes, so a single noisy sample cannot decide growth. */
export function slopePerMinute(points){
 assert.ok(points.length>=2,"A slope needs at least two samples");
 const xs=points.map(([seconds])=>seconds/60),ys=points.map(([,value])=>value);
 const mx=xs.reduce((a,b)=>a+b)/xs.length,my=ys.reduce((a,b)=>a+b)/ys.length;
 const sxx=xs.reduce((sum,x)=>sum+(x-mx)**2,0);
 assert.ok(sxx>0,"Samples must span time");
 return xs.reduce((sum,x,i)=>sum+(x-mx)*(ys[i]-my),0)/sxx;
}

/** Growth after a warm-up, peaks and the close release, from the raw samples. */
export function summarize(samples,afterClose,warmupSeconds){
 const steady=samples.filter(sample=>sample.elapsedSeconds>=warmupSeconds);
 const use=steady.length>=2?steady:samples;
 // Engines without Chrome DevTools counters record null heap and DOM fields; their slopes and peaks stay null.
 const available=field=>samples.every(sample=>Number.isFinite(sample[field]));
 const series=field=>use.map(sample=>[sample.elapsedSeconds,sample[field]]);
 const slope=(field,digits)=>{
  if(!available(field))return null;
  const value=slopePerMinute(series(field));
  return digits===undefined?Math.round(value):Number(value.toFixed(digits));
 };
 const peak=field=>available(field)?Math.max(...samples.map(sample=>sample[field])):null;
 const first=samples[0],last=samples.at(-1);
 return {warmupSeconds,steadySamples:use.length,
  usedHeapBytesPerMinute:slope("usedHeapBytes"),
  backingStorageBytesPerMinute:slope("backingStorageBytes"),
  wasmMemoryBytesPerMinute:slope("wasmMemoryBytes"),
  domNodesPerMinute:slope("domNodes",2),
  documentBytesPerMinute:slope("documentBytes"),
  peak:{usedHeapBytes:peak("usedHeapBytes"),backingStorageBytes:peak("backingStorageBytes"),wasmMemoryBytes:peak("wasmMemoryBytes"),domNodes:peak("domNodes")},
  start:{usedHeapBytes:first.usedHeapBytes,backingStorageBytes:first.backingStorageBytes,wasmMemoryBytes:first.wasmMemoryBytes,domNodes:first.domNodes,documentBytes:first.documentBytes},
  end:{usedHeapBytes:last.usedHeapBytes,backingStorageBytes:last.backingStorageBytes,wasmMemoryBytes:last.wasmMemoryBytes,domNodes:last.domNodes,documentBytes:last.documentBytes},
  afterClose};
}

/** Check the time series before accepting it as performance evidence. */
export function inspectCadence({samples,workload}){
 const durationSeconds=workload.minutes*60,intervalSeconds=workload.sampleEverySeconds;
 assert.ok(Number.isFinite(durationSeconds)&&durationSeconds>0,"Expected a positive run duration");
 assert.ok(Number.isFinite(intervalSeconds)&&intervalSeconds>0,"Expected a positive sample interval");
 // Half an interval allows scheduling jitter while distinguishing one interval from two.
 const toleranceSeconds=intervalSeconds/2;
 const maxGapSeconds=intervalSeconds+toleranceSeconds;
 const issues=[];
 if(samples.length<3)issues.push({reason:"insufficient samples",count:samples.length});
 if(samples[0]?.elapsedSeconds!==0)issues.push({reason:"missing initial sample at zero"});
 for(const [index,sample] of samples.entries()){
  const {elapsedSeconds,wallElapsedSeconds}=sample;
  if(!Number.isFinite(elapsedSeconds)||elapsedSeconds<0){
   issues.push({reason:"invalid elapsed time",index,elapsedSeconds});
   continue;
  }
  const previous=samples[index-1]?.elapsedSeconds;
  if(Number.isFinite(previous)){
   const gapSeconds=elapsedSeconds-previous;
   if(gapSeconds<=0)issues.push({reason:"nonincreasing elapsed time",index,elapsedSeconds,gapSeconds});
   else if(gapSeconds>maxGapSeconds)issues.push({reason:"sample gap exceeds tolerance",index,elapsedSeconds,gapSeconds});
   else if(index<samples.length-1&&gapSeconds<toleranceSeconds){
    issues.push({reason:"scheduled samples too close together",index,elapsedSeconds,gapSeconds});
   }
  }
  // A suspend can advance wall time while a platform's monotonic clock stops.
  if(wallElapsedSeconds!==undefined&&(!Number.isFinite(wallElapsedSeconds)||wallElapsedSeconds-elapsedSeconds>toleranceSeconds)){
   issues.push({reason:"wall time exceeds monotonic time",index,elapsedSeconds,wallElapsedSeconds});
  }
 }
 const elapsedSeconds=samples.at(-1)?.elapsedSeconds;
 if(Number.isFinite(elapsedSeconds)&&(elapsedSeconds<durationSeconds||elapsedSeconds>durationSeconds+toleranceSeconds)){
  issues.push({reason:"final elapsed time outside run duration tolerance",elapsedSeconds});
 }
 return {durationSeconds,intervalSeconds,toleranceSeconds,maxGapSeconds,issues};
}

/** Validate behavior evidence from the current runner before writing a new qualification record. */
export function verifyBehavior({counts,samples,workload,verifiedBehavior}){
 const {cycles}=counts;
 assert.ok(Number.isSafeInteger(cycles)&&cycles>0,"Expected completed edit cycles");
 assert.equal(counts.typedCharacters,cycles*workload.sentenceBytes,"Unexpected typing count");
 assert.equal(counts.pastes,cycles,"Unexpected paste count");
 assert.equal(counts.undos,cycles+Math.floor(cycles/4),"Unexpected Undo count");
 const final=samples.at(-1);
 for(const [action,count] of Object.entries(counts))assert.equal(final[action],count,`Final sample missed ${action}`);
 assert.ok(verifiedBehavior,"Expected observed behavior evidence");
 assert.equal(verifiedBehavior.documentSamples,samples.length,"Expected document verification in every sample");
 const {probedCycles}=verifiedBehavior;
 assert.ok(Array.isArray(probedCycles)&&probedCycles[0]===1&&probedCycles.every((cycle,index)=>
  Number.isSafeInteger(cycle)&&cycle<=cycles&&(index===0||cycle>probedCycles[index-1])),
 "Expected ordered probes from within this run");
 assert.ok(cycles<4||probedCycles.includes(4),"Expected a probe of the extra typing Undo");
 const probes=new Set(probedCycles),first=samples[0];
 const {historyCapacity,rootChildren}=first;
 assert.equal(first.cycles,0,"Expected an initial document and history sample");
 assert.ok(Number.isSafeInteger(rootChildren)&&rootChildren>0,"Expected the original root child count");
 assert.ok(Number.isSafeInteger(historyCapacity)&&historyCapacity>0,"Expected the editor's native history capacity");
 for(const [index,sample] of samples.entries()){
  const completed=sample.cycles;
  assert.ok(Number.isSafeInteger(completed)&&completed>=0&&completed<=cycles
   &&(index===0||completed>=samples[index-1].cycles),"Expected ordered sample cycles from within this run");
  if(completed<cycles)assert.ok(probes.has(completed+1),`Expected a probe immediately after sample at cycle ${completed}`);
  assert.equal(sample.rootChildren,rootChildren,"Sampled document root child count changed");
  assert.equal(sample.historyGrouping,"typing-v1","Expected the native typing history policy");
  assert.equal(sample.historyCapacity,historyCapacity,"Sampled history capacity changed");
  const {historyStepCount,undoDepth,redoDepth}=sample;
  // Capacity counts original native steps, while Undo/Redo depths count grouped units.
  // Even a single step per retained sentence reaches capacity once enough cycles complete.
  // The latest cycle's typed sentence and paste still count because Undo retains the redo entries.
  const minimumSteps=completed===0?0:Math.min(historyCapacity,completed+1-Math.floor((completed-1)/4));
  assert.ok(Number.isSafeInteger(historyStepCount)&&historyStepCount>=minimumSteps&&historyStepCount<=historyCapacity,
   `Expected ${minimumSteps}–${historyCapacity} retained history steps after ${completed} cycles, got ${historyStepCount}`);
  assert.equal(redoDepth,completed===0?0:1+Number(completed%4===0),`Expected redo history from the last cycle at ${completed}`);
  assert.ok(Number.isSafeInteger(undoDepth)&&undoDepth>=0&&undoDepth+redoDepth<=historyStepCount,
   `Inconsistent grouped Undo/Redo depth after ${completed} cycles`);
  if(completed===0)assert.equal(historyStepCount,0,"Expected an empty initial history");
  else if(completed%4!==0)assert.ok(undoDepth>0,"Expected the retained typing to remain undoable");
 }
 const peakRetainedSteps=Math.max(...samples.map(({historyStepCount})=>historyStepCount));
 return {capacity:historyCapacity,peakRetainedSteps,capacityReached:peakRetainedSteps===historyCapacity};
}

/** Bind the named single-leaf workload and the browser observations to the selected payload. */
export function verifyWorkload(measured,selected){
 const {workload,samples,counts,verifiedBehavior}=measured;
 assert.equal(workload.profile??"standard",selected.name,"Chrome ran a different workload");
 if(!selected.largeParagraph)return;
 assert.deepEqual(workload.largeParagraph,selected.largeParagraph,"Chrome ran with different large-paragraph inputs");
 assert.equal(workload.sentenceBytes,sentence.length,"Chrome typed a different payload width");
 assert.equal(workload.pasteBytes,paste.length,"Chrome pasted a different payload width");
 const {initialTextBytes}=selected.largeParagraph;
 assert.ok(Number.isSafeInteger(workload.initialDocumentBytes)&&workload.initialDocumentBytes>initialTextBytes,
  "Expected the JSON document size to include the large text leaf");
 for(const sample of samples){
  assert.equal(sample.rootChildren,1,"Expected the large document to contain only one paragraph");
  assert.equal(sample.documentBytes,workload.initialDocumentBytes,"The large document changed size between cycles");
  assert.deepEqual(sample.largeParagraph,expectedLargeParagraphObservation(largeParagraphTextAfter(selected,sample.cycles)),
   `Large paragraph sample did not match its size, single leaf and text at cycle ${sample.cycles}`);
 }
 const probes=verifiedBehavior.largeParagraphProbes;
 assert.ok(Array.isArray(probes),"Expected foreground text and leaf observations for large-paragraph probes");
 assert.deepEqual(probes.map(({cycle})=>cycle),verifiedBehavior.probedCycles,"Large-paragraph observations missed a foreground probe");
 let peakTextLeafBytes=initialTextBytes;
 for(const {cycle,operations} of probes){
  const expected=Object.fromEntries(Object.entries(largeParagraphCycle(selected,cycle-1)).map(([operation,text])=>
   [operation,expectedLargeParagraphObservation(text)]));
  assert.deepEqual(operations,expected,`Large-paragraph foreground observations did not match cycle ${cycle}`);
  peakTextLeafBytes=Math.max(peakTextLeafBytes,operations.paste.textLeafBytes);
 }
 const timing=measured.foregroundOperations;
 assert.deepEqual(Object.keys(timing??{}).sort(),[...foregroundOperations].sort(),"Expected all large-paragraph foreground timings");
 for(const operation of foregroundOperations){
  const {count,totalMs,maxMs}=timing[operation];
  assert.equal(count,operation==="typingUndo"?Math.floor(counts.cycles/4):counts.cycles,`Wrong count for ${operation} timing`);
  assert.ok(Number.isFinite(totalMs)&&Number.isFinite(maxMs)&&maxMs<=totalMs
   &&(count>0?maxMs>0:totalMs===0&&maxMs===0),`Invalid ${operation} timing`);
 }
 return {initialTextBytes,peakTextLeafBytes,headroomAtPeakBytes:selected.largeParagraph.textLeafLimitBytes-peakTextLeafBytes};
}

/** WebKit runs must record that writing suggestions were off; other engines must not change the page. */
export function verifyWritingSuggestions(workload,engine){
 assert.equal(workload.writingSuggestions,longSessionWritingSuggestions(engine),
  `The ${engine} run recorded a different writing-suggestions setting`);
}

function servedFiles(directory,prefix=""){
 return readdirSync(directory,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name)).flatMap(entry=>{
  const path=`${prefix}/${entry.name}`,local=join(directory,entry.name);
  if(entry.isDirectory())return servedFiles(local,path);
  return entry.isFile()&&/\.(?:html|js|css|wasm)$/u.test(entry.name)?[{path,sha256:digest(local)}]:[];
 });
}

function installedInput(receipt,reference){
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
 const {candidateSource}=installed;
 if(reference){
  assert.ok(candidateSource?.dirty===false&&/^[a-f0-9]{40}$/u.test(candidateSource.commit)&&
   /^[a-f0-9]{64}$/u.test(candidateSource.sha256),"V1 reference measurement requires an installed receipt with a clean SDK source");
  assert.equal(wasmSha256,installed.localWasmSha256,"The installed local Wasm differs from the producer receipt");
  assert.equal(sha(JSON.stringify(bundle)),installed.productionBundleSha256,"The installed bundle differs from the producer receipt");
 }
 return {consumer,archives,bundle,receiptSha256:sha(bytes),wasmSha256,...(reference?{candidateSource}:{})};
}

function main(){
 const options=parseArguments(process.argv.slice(2));
 let expectedBrowserVersion;
 if(options.reference){
  assertReferenceHost({platform:process.platform,arch:process.arch,cpu:cpus()[0]?.model});
  const json=path=>JSON.parse(readFileSync(join(root,path),"utf8"));
  expectedBrowserVersion=referenceChromiumVersion(json("package-lock.json").packages["node_modules/playwright-core"]?.version,
   json("node_modules/playwright-core/package.json").version,json("node_modules/playwright-core/browsers.json").browsers);
 }
 prepareReportDestination(options.out);
 const source=sourceEvidence(root);
 assert.ok(source.commit&&!source.dirty,"Check out one clean source for the long-session measurement");
 const inputs=installedInput(options.receipt,options.reference);
 const selectedWorkload=selectLongSessionWorkload(options.workload,options.paragraphBytes);
 const playwrightOutput=join(root,"target/installed-long-session-playwright");
 mkdirSync(playwrightOutput,{recursive:true});
 const runDirectory=mkdtempSync(join(playwrightOutput,"run-"));
 console.log(`Raw Playwright output will be retained in ${runDirectory}`);
 const timeout=(options.minutes*60+900)*1000;
 // Other agents' builds and browser runs can share this host; record the load around the run.
 const loadAverage=()=>loadavg().map(value=>value.toFixed(2)).join(" ");
 const loadBefore=loadAverage();
 const {status,stdout,stderr,error}=spawnSync(process.execPath,["node_modules/@playwright/test/cli.js","test","-c",
  "experiments/editor-browser-long-session/playwright.config.mjs","--reporter=line","--output",runDirectory],{cwd:root,encoding:"utf8",timeout,maxBuffer:64*1024*1024,
  env:{...process.env,FORCE_COLOR:"0",BREDITOR_EDITOR_CONSUMER:inputs.consumer,
   BREDITOR_LONG_SESSION_MINUTES:String(options.minutes),BREDITOR_LONG_SESSION_SAMPLE_SECONDS:String(options.sampleSeconds),
   BREDITOR_LONG_SESSION_RENDERER_RSS:options.rendererRss?"1":undefined,
   BREDITOR_LONG_SESSION_PROCESS_RSS:options.processRss?"1":undefined,BREDITOR_LONG_SESSION_ENGINE:options.engine,
   BREDITOR_LONG_SESSION_PINNED_CHROMIUM:options.reference?"1":undefined,
   BREDITOR_LONG_SESSION_WORKLOAD:options.workload,BREDITOR_LONG_SESSION_PARAGRAPH_BYTES:options.paragraphBytes?.toString()}});
 const loadAfter=loadAverage();
 if(stderr)process.stderr.write(stderr);
 if(error)throw error;
 const records=stdout.split(/\r?\n/).filter(line=>line.startsWith('{"format":"breditor/installed-long-session-memory",'));
 if(status!==0||records.length!==1){process.stdout.write(stdout);assert.fail("Long-session measurement failed");}
 const measured=readRawMeasurement(runDirectory,records[0]);
 assert.equal(measured.formatVersion,1);
 if(options.reference){
  assertReferenceHost({platform:measured.platform,arch:measured.arch,cpu:measured.host.cpu});
  assert.equal(measured.browser,expectedBrowserVersion,"The V1 reference run loaded a different Chromium version");
 }
 assert.equal(measured.wasmSha256,inputs.wasmSha256,"The browser loaded different local Wasm bytes");
 assert.equal(measured.workload.minutes,options.minutes,"The spec ran a different duration");
 assert.equal(measured.workload.sampleEverySeconds,options.sampleSeconds,"The spec sampled at a different interval");
 assert.ok(measured.served.some(({path})=>path==="/")&&measured.served.some(({path})=>path.endsWith(".js"))&&
  measured.served.some(({path})=>path.endsWith(".wasm")),"Missing observed installed assets");
 const files=new Map(inputs.bundle.map(({path,sha256})=>[path,sha256]));
 for(const {path,sha256} of measured.served)assert.equal(sha256,files.get(path==="/"?"/index.html":path),`The browser loaded different bytes for ${path}`);
 const cadence=inspectCadence(measured);
 if(cadence.issues.length){
  const diagnosticPath=`${options.out}.invalid-cadence-${randomUUID()}.json`;
  saveNewReport(diagnosticPath,{format:"breditor/installed-long-session-memory-invalid-cadence",formatVersion:1,source,cadence,measurement:measured});
  throw Error(`Long-session memory cadence rejected (${cadence.issues[0].reason}). Diagnostics retained at ${diagnosticPath}`);
 }
 assert.ok(measured.samples.every(sample=>sample.errors===0),"Expected error-free samples");
 assert.ok(measured.samples.every(sample=>sample.wasmMemories>0&&sample.wasmMemoryBytes>0),"Expected the editor's Wasm memory in every sample");
 assert.equal(measured.afterClose.errors,0,"The editor reported errors before close");
 const history=verifyBehavior(measured);
 const largeParagraph=verifyWorkload(measured,selectedWorkload);
 const rendererRss=verifyRendererRss(measured,options.rendererRss);
 const processTree=verifyProcessTreeRss(measured,options.processRss);
 assert.equal(measured.engine??"chrome",options.engine,"The spec ran a different engine");
 verifyWritingSuggestions(measured.workload,options.engine);
 assert.deepEqual(installedInput(options.receipt,options.reference),inputs,"Installed inputs changed during the measurement");
 assert.deepEqual(sourceEvidence(root),source,"Source changed during the measurement");
 const warmup=Math.min(300,Math.floor(options.minutes*60/6));
 const summary=summarize(measured.samples,measured.afterClose,warmup);
 const reference=options.reference?{browser:"chromium",version:expectedBrowserVersion,
  ...assessReferenceBudgets(options.workload,summary,measured.samples.length,rendererRss)}:undefined;
 const budgetComparison=reference?undefined:informationalBudgetComparison(options.workload,options.engine,summary,processTree);
 const record={...measured,host:{...measured.host,loadAverageBeforeAndAfter:[loadBefore,loadAfter]},verifiedBehavior:{...measured.verifiedBehavior,history,...(largeParagraph?{largeParagraph}:{})},cadence,
  recordedAt:new Date().toISOString().slice(0,10),source,
  installed:{receiptSha256:inputs.receiptSha256,archives:inputs.archives,bundleSha256:sha(JSON.stringify(inputs.bundle)),
   ...(reference?{candidateSource:inputs.candidateSource}:{})},
  summary,...(reference?{reference}:{}),...(budgetComparison?{budgetComparison}:{}),
  ...(rendererRss?{rendererRss:{...measured.rendererRss,summary:rendererRss}}:{}),
  ...(processTree?{processTreeRss:{...measured.processTreeRss,summary:processTree}}:{}),
  scope:reference?"Installed local editor in locked Chromium on an Apple M1 Pro for the approved V1 30-minute memory workload.":
   !devtoolsEngines.has(options.engine)?`Installed local editor in Playwright-managed ${options.engine} (fresh profile). The engine exposes no heap, DOM counter, garbage collection or renderer binding to automation, so heap and DOM fields are null and samples are taken without forced collection. Wasm linear memory is the same quantity as in Chromium; process RSS is summed over attributed browser processes and is not comparable with Chromium's renderer RSS. Compared with the approved budgets for information only; sets no budget.${options.engine==="webkit"?" Writing suggestions are off on the document element (writingsuggestions=\"false\") because headless WebKit's UI process otherwise retains a copy of the edited paragraph for every text-candidate request.":""}`:largeParagraph?
   "Additional installed Chrome workload with one bounded text leaf, scripted prefix replacement, paste and Undo. Foreground timings are browser automation round trips. This observation sets no memory, throughput or product budget.":
   "One installed local rich editor in Google Chrome under a scripted typing, paste and Undo loop. Counters are Chrome's after explicit garbage collection. This records growth for review; it sets no memory budget and changes no size budget."};
 if(reference&&!reference.passed){
  const failed=reference.checks.filter(check=>!check.passed).map(check=>check.metric).join(", ");
  const diagnosticPath=`${options.out}.failed-budgets-${randomUUID()}.json`;
  saveNewReport(diagnosticPath,record);
  throw Error(`V1 reference memory budget failed for ${failed}. Diagnostics retained at ${diagnosticPath}`);
 }
 publishVerifiedReport(options.out,record,runDirectory);
 console.log(JSON.stringify({out:options.out,counts:measured.counts,verifiedBehavior:record.verifiedBehavior,summary,...(reference?{reference}:{})},null,2));
}

if(process.argv[1]&&realpathSync(process.argv[1])===fileURLToPath(import.meta.url))main();
