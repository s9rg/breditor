import assert from "node:assert/strict";
import {test} from "node:test";
import {parseArguments,slopePerMinute,summarize} from "./record-long-session-memory.mjs";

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
