import assert from "node:assert/strict";
import {test} from "node:test";
import {inspectCadence,parseArguments,slopePerMinute,summarize,verifyBehavior} from "./record-long-session-memory.mjs";

test("arguments default to a dated record and reject malformed options",()=>{
 const options=parseArguments([],"2026-12-02");
 assert.equal(options.minutes,30);assert.equal(options.sampleSeconds,60);
 assert.ok(options.out.endsWith("docs/qualification/2026-12-02-installed-chrome-long-session-memory.json"));
 assert.ok(options.receipt.endsWith("target/editor-installed-consumer.json"));
 assert.equal(parseArguments(["--minutes","2","--sample-seconds","10"]).minutes,2);
 assert.throws(()=>parseArguments(["--minutes","0"]),/positive number/);
 assert.throws(()=>parseArguments(["--bogus"]),/Unexpected argument/);
 assert.throws(()=>parseArguments(["a.json","b.json"]),/Unexpected argument/);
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
