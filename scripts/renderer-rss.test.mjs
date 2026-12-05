import assert from "node:assert/strict";
import {test} from "node:test";
import {parseRendererProcess,timestampRendererPid,verifyRendererRss} from "../experiments/editor-browser-long-session/renderer-rss.mjs";

test("macOS ps reading must name exactly the requested process and its start time",()=>{
 const valid="  1234 250000 Sat Dec  5 07:09:08 2026\n";
 assert.deepEqual(parseRendererProcess(valid,1234),{bytes:256_000_000,startedAt:"Sat Dec 5 07:09:08 2026"});
 assert.equal(parseRendererProcess(valid,4321),null);
 assert.equal(parseRendererProcess(valid+valid,1234),null);
 assert.equal(parseRendererProcess("1234 0 Sat Dec 5 07:09:08 2026",1234),null);
 assert.equal(parseRendererProcess("1234 250000",1234),null);
});

test("trace identity requires the exact marker and main frame and rejects multiple process IDs",()=>{
 const event=(pid,frame,message="reader-probe")=>({name:"TimeStamp",pid,args:{data:{frame,message}}});
 const selected=event(3510,"main-frame");
 const otherFrame=event(9567,"different-frame");
 const otherMarker=event(8888,"main-frame","unrelated");
 assert.equal(timestampRendererPid([otherFrame,otherMarker,selected],"reader-probe","main-frame"),3510);
 assert.equal(timestampRendererPid([otherFrame,otherMarker],"reader-probe","main-frame"),null);
 assert.equal(timestampRendererPid([selected,event(2487,"main-frame")],"reader-probe","main-frame"),null);
});

test("only an opt-in identity-bound renderer can contribute RSS readings",()=>{
 const withoutRss={platform:"darwin",samples:[{},{}],afterClose:{}};
 assert.equal(verifyRendererRss(withoutRss,false),undefined);
 assert.throws(()=>verifyRendererRss(withoutRss,true),/Expected scoped renderer RSS/);
 const identity={pid:3510,frameId:"main-frame",loaderId:"document",processStartedAt:"Sat Dec 5 07:09:08 2026"};
 const binding={scope:"main-frame-renderer-process",method:"chrome-frame-trace-and-macos-ps",
  initial:identity,final:{...identity},reason:null};
 const reading=(bytes,reason=null)=>({rendererRss:{bytes,reason}});
 const available={...withoutRss,rendererRss:binding,
  samples:[reading(1024),reading(null,"process-reading-unavailable"),reading(4096)],afterClose:reading(2048)};
 assert.deepEqual(verifyRendererRss(available,true),{availableSamples:2,missingSamples:1,peakBytes:4096,afterCloseBytes:2048});
 assert.throws(()=>verifyRendererRss(available,false),/Unexpected renderer RSS collection/);
 assert.throws(()=>verifyRendererRss({...available,platform:"linux"},true),/requires macOS/);
 assert.throws(()=>verifyRendererRss({...available,rendererRss:{...binding,final:{...identity,pid:4510}}},true),/identity changed/);
 assert.throws(()=>verifyRendererRss({...available,samples:[reading(0)]},true),/Invalid renderer RSS reading/);
 const unavailable={...withoutRss,rendererRss:{...binding,final:null,reason:"identity-changed"},
  samples:[reading(null,"identity-changed")],afterClose:reading(null,"identity-changed")};
 assert.deepEqual(verifyRendererRss(unavailable,true),{availableSamples:0,missingSamples:1,peakBytes:null,afterCloseBytes:null});
 assert.throws(()=>verifyRendererRss({...unavailable,samples:[reading(4096)]},true),/cannot contribute RSS/);
});
